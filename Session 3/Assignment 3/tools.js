// Tools the agent can call. Each tool describes its own arguments. Every problem
// comes back as { error, hint } so the LLM can correct its next call.

const NEWS_LIMIT = 5;
const DAY_SECONDS = 24 * 60 * 60;
const TICKER_PATTERN = /^[A-Z0-9.^=-]{1,12}$/;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const NEW_YORK_DAY = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/New_York",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

// A problem the LLM can fix: bad arguments, or a data source that did not answer.
class ToolError extends Error {
  constructor(message, hint) {
    super(message);
    this.hint = hint;
  }
}

const fail = (error, hint) => ({ error, hint });

// Calendar day (YYYY-MM-DD) in New York time, the time zone of US market sessions.
export function marketDay(ms) {
  return NEW_YORK_DAY.format(new Date(ms));
}

function round(value, places = 2) {
  const factor = 10 ** places;
  return Math.round(value * factor) / factor;
}

// ---------- Argument checks ----------

function parseTicker(raw) {
  const ticker = String(raw).trim().toUpperCase();
  if (!TICKER_PATTERN.test(ticker)) {
    throw new ToolError(
      `"${raw}" is not a valid ticker symbol.`,
      'Use the exchange symbol, for example "TSLA", "AAPL" or "BRK-B".'
    );
  }
  return ticker;
}

function parseDays(raw) {
  if (raw === undefined || raw === null) return 30;
  const days = Number(raw);
  if (!Number.isInteger(days) || days < 1 || days > 90) {
    throw new ToolError(
      `"days" must be a whole number from 1 to 90, got ${JSON.stringify(raw)}.`,
      "Use 30 for one month or 90 for three months."
    );
  }
  return days;
}

function parseDate(raw) {
  const text = String(raw).trim();
  if (!DATE_PATTERN.test(text)) {
    throw new ToolError(`"${raw}" is not in YYYY-MM-DD format.`, 'Example: "2026-12-18".');
  }
  const [year, month, day] = text.split("-").map(Number);
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (probe.getUTCMonth() !== month - 1 || probe.getUTCDate() !== day) {
    throw new ToolError(`"${text}" is not a real calendar date.`, "Check the day and the month, for example 2026-02-28.");
  }
  if (text > marketDay(Date.now())) {
    throw new ToolError(`${text} is in the future, so no closing price exists yet.`, "Use today's date or an earlier one.");
  }
  return text;
}

async function fetchFrom(url, service) {
  let response;
  try {
    response = await fetch(url);
  } catch (error) {
    throw new ToolError(`Could not reach ${service} (${error.message}).`, "Check the internet connection and try again.");
  }
  if (response.status === 429) {
    throw new ToolError(`${service} is rate-limiting requests (HTTP 429).`, "Wait a minute, then try again.");
  }
  return response;
}

// ---------- Tool 1: news headlines (Google News RSS, no API key) ----------

export function parseRss(xml) {
  const items = [];
  for (const match of xml.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const block = match[1];
    const rawTitle = readTag(block, "title");
    const source = readTag(block, "source");
    const link = readTag(block, "link");
    const timestamp = Date.parse(readTag(block, "pubDate"));
    if (!rawTitle || !link || Number.isNaN(timestamp)) continue;
    // Google News titles end with " - Source Name". The source is kept in its own field.
    const title = source && rawTitle.endsWith(` - ${source}`) ? rawTitle.slice(0, -(source.length + 3)) : rawTitle;
    items.push({ title, source, link, timestamp });
  }
  return items;
}

function readTag(block, name) {
  const match = block.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`));
  if (!match) return "";
  const text = match[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1");
  return decodeXml(text).trim();
}

const XML_ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

function decodeXml(text) {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (entity, name) => {
    if (name[0] === "#") {
      const code = name[1].toLowerCase() === "x" ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
      return String.fromCodePoint(code);
    }
    return XML_ENTITIES[name.toLowerCase()] ?? entity;
  });
}

async function searchNews({ ticker: rawTicker, days: rawDays }, ctx) {
  const ticker = parseTicker(rawTicker);
  const days = parseDays(rawDays);
  const query = encodeURIComponent(`${ticker} stock when:${days}d`);
  const response = await fetchFrom(
    `https://news.google.com/rss/search?q=${query}&hl=en-US&gl=US&ceid=US:en`,
    "Google News"
  );
  if (!response.ok) {
    throw new ToolError(`Google News returned HTTP ${response.status}.`, "Try again in a minute.");
  }

  const sorted = parseRss(await response.text()).sort((a, b) => b.timestamp - a.timestamp);
  // The same story often comes from several outlets. Keep the newest copy only.
  const seen = new Set();
  const items = sorted
    .filter((item) => {
      const key = item.title.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, NEWS_LIMIT);

  if (items.length === 0) {
    throw new ToolError(
      `No headlines found for ${ticker} in the last ${days} days.`,
      "Check the ticker symbol, or try a longer window of up to 90 days."
    );
  }

  return {
    ticker,
    days,
    date_timezone: "America/New_York",
    headlines: items.map((item) => {
      ctx.seenLinks?.add(item.link); // remember the link so open_news_tab may open it
      return { date: marketDay(item.timestamp), title: item.title, source: item.source, link: item.link };
    }),
  };
}

// ---------- Tool 2: price move on a date (Yahoo Finance chart data, no API key) ----------

async function getPriceMove({ ticker: rawTicker, date: rawDate }) {
  const ticker = parseTicker(rawTicker);
  const date = parseDate(rawDate);
  const dayStart = Date.parse(`${date}T00:00:00Z`) / 1000;
  // Ask for 10 days before the date, so the previous trading day is always in the data.
  const period1 = dayStart - 10 * DAY_SECONDS;
  const period2 = Math.min(dayStart + 7 * DAY_SECONDS, Math.floor(Date.now() / 1000) + DAY_SECONDS);
  const url =
    `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}` +
    `?period1=${period1}&period2=${period2}&interval=1d`;

  const response = await fetchFrom(url, "Yahoo Finance");
  const body = await response.json().catch(() => null);
  const result = body?.chart?.result?.[0];
  if (!result) {
    if (response.status === 404 || body?.chart?.error?.code === "Not Found") {
      throw new ToolError(`Yahoo Finance has no price data for "${ticker}".`, 'Check the ticker symbol, for example "AAPL" or "TSLA".');
    }
    throw new ToolError(`Yahoo Finance gave no price data for "${ticker}" (HTTP ${response.status}).`, "Try again in a minute.");
  }

  const closes = result.indicators?.quote?.[0]?.close ?? [];
  const days = (result.timestamp ?? [])
    .map((seconds, index) => ({ day: marketDay(seconds * 1000), close: closes[index] }))
    .filter((row) => typeof row.close === "number");

  // The move is for the first trading day on or after the date (weekends and holidays roll forward).
  const index = days.findIndex((row) => row.day >= date);
  if (index === -1) {
    throw new ToolError(`No trading data on or after ${date} yet.`, "Use an earlier date.");
  }
  if (index === 0) {
    throw new ToolError(`Not enough price history before ${days[0].day} to compute a change.`, "Use a later date.");
  }

  const current = days[index];
  const previous = days[index - 1];
  const change = ((current.close - previous.close) / previous.close) * 100;
  const output = {
    ticker,
    news_date: date,
    trading_day: current.day,
    previous_close: round(previous.close),
    close: round(current.close),
    change_percent: round(change),
    currency: result.meta?.currency ?? null,
  };
  const notes = [];
  if (current.day !== date) {
    notes.push(`${date} is not a trading day, so the move shown is for the next trading day, ${current.day}.`);
  }
  if (current.day === marketDay(Date.now())) {
    notes.push("This is today's price, which may still change before the market closes.");
  }
  if (notes.length > 0) output.note = notes.join(" ");
  return output;
}

// ---------- Tool 3: calculator (a small parser, so no eval) ----------

const CALC_FUNCTIONS = {
  sqrt: Math.sqrt,
  exp: Math.exp,
  log: Math.log,
  abs: Math.abs,
  round: (x, digits = 0) => round(x, digits),
  min: Math.min,
  max: Math.max,
  pow: Math.pow,
};
const CALC_CONSTANTS = { pi: Math.PI, e: Math.E };

function tokenize(source) {
  const pattern = /\s*(?:(\d+\.?\d*(?:e[+-]?\d+)?|\.\d+)|([A-Za-z_]\w*)|(\*\*|[-+*/%^(),]))/y;
  const tokens = [];
  let position = 0;
  while (source.slice(position).trim() !== "") {
    pattern.lastIndex = position;
    const match = pattern.exec(source);
    if (!match) throw new Error(`"${source.slice(position).trim()[0]}" is not allowed`);
    position = pattern.lastIndex;
    if (match[1] !== undefined) tokens.push({ type: "number", value: Number(match[1]) });
    else if (match[2] !== undefined) tokens.push({ type: "name", value: match[2] });
    else tokens.push({ type: "op", value: match[3] === "**" ? "^" : match[3] });
  }
  return tokens;
}

// Grammar: expression -> term (+|- term)*; term -> unary (*|/|% unary)*;
// unary -> (-|+) unary | power; power -> primary (^ unary)?; primary -> number | constant | fn(args) | (expression)
function evaluate(source) {
  const tokens = tokenize(source);
  let i = 0;
  const isOp = (value) => tokens[i]?.type === "op" && tokens[i].value === value;

  function expression() {
    let value = term();
    while (isOp("+") || isOp("-")) {
      const op = tokens[i++].value;
      const right = term();
      value = op === "+" ? value + right : value - right;
    }
    return value;
  }

  function term() {
    let value = unary();
    while (isOp("*") || isOp("/") || isOp("%")) {
      const op = tokens[i++].value;
      const right = unary();
      if ((op === "/" || op === "%") && right === 0) throw new Error("division by zero");
      value = op === "*" ? value * right : op === "/" ? value / right : value % right;
    }
    return value;
  }

  function unary() {
    if (isOp("-")) {
      i++;
      return -unary();
    }
    if (isOp("+")) {
      i++;
      return unary();
    }
    return power();
  }

  function power() {
    const base = primary();
    if (isOp("^")) {
      i++;
      return base ** unary();
    }
    return base;
  }

  function primary() {
    const token = tokens[i++];
    if (!token) throw new Error("the expression ends too early");
    if (token.type === "number") return token.value;

    if (token.type === "op" && token.value === "(") {
      const value = expression();
      if (!isOp(")")) throw new Error('missing ")"');
      i++;
      return value;
    }

    if (token.type === "name") {
      if (isOp("(")) {
        i++;
        if (!Object.hasOwn(CALC_FUNCTIONS, token.value)) throw new Error(`unknown function "${token.value}"`);
        const args = [expression()];
        while (isOp(",")) {
          i++;
          args.push(expression());
        }
        if (!isOp(")")) throw new Error('missing ")"');
        i++;
        return CALC_FUNCTIONS[token.value](...args);
      }
      if (Object.hasOwn(CALC_CONSTANTS, token.value)) return CALC_CONSTANTS[token.value];
      throw new Error(`unknown name "${token.value}"`);
    }

    throw new Error(`unexpected "${token.value}"`);
  }

  const value = expression();
  if (i < tokens.length) throw new Error(`unexpected "${tokens[i].value}"`);
  if (!Number.isFinite(value)) throw new Error("the result is not a finite number");
  return value;
}

function calculate({ expression }) {
  const source = String(expression).trim();
  if (source.length > 200) {
    throw new ToolError("The expression is longer than 200 characters.", "Split it into smaller calculations.");
  }
  try {
    return { expression: source, result: round(evaluate(source), 10) };
  } catch (error) {
    throw new ToolError(
      `Could not calculate "${source}": ${error.message}.`,
      "Use numbers, + - * / % ^, parentheses, and the functions sqrt, exp, log, abs, round, min, max, pow. Constants: pi, e."
    );
  }
}

// ---------- Tool 4: open a headline in a Chrome tab ----------

async function openNewsTab({ url: rawUrl }, ctx) {
  const url = String(rawUrl).trim();
  // Only links that search_news returned in this run may be opened. Headline text is
  // written by third parties, so this stops the LLM from being steered to other sites.
  if (!ctx.seenLinks?.has(url)) {
    throw new ToolError(
      "That link was not returned by search_news in this run.",
      "Only headline links from search_news can be opened. Copy a link exactly as search_news returned it."
    );
  }
  if (!globalThis.chrome?.tabs) {
    throw new ToolError("Opening tabs only works inside Chrome.", "Run the agent from the extension's side panel.");
  }
  await chrome.tabs.create({ url, active: false });
  return { opened: url, note: "Opened in a background tab." };
}

// ---------- Registry ----------

export const TOOLS = {
  search_news: {
    description:
      "Find recent news headlines about a stock from Google News. Returns up to 5 headlines, newest first, each with date, title, source and link.",
    parameters: {
      ticker: { type: "string", required: true, description: 'Stock ticker symbol, for example "TSLA" or "AAPL".' },
      days: { type: "integer", required: false, description: "How many days back to search, from 1 to 90. Default 30." },
    },
    example: { ticker: "TSLA", days: 30 },
    run: searchNews,
  },
  get_price_move: {
    description:
      "Get a stock's closing price on a date and its percent change from the previous trading day. If the date is a weekend or holiday, the next trading day is used and the result says so.",
    parameters: {
      ticker: { type: "string", required: true, description: 'Stock ticker symbol, for example "TSLA".' },
      date: { type: "string", required: true, description: "Date in YYYY-MM-DD format, for example 2026-12-18." },
    },
    example: { ticker: "TSLA", date: "2026-12-18" },
    run: getPriceMove,
  },
  calculate: {
    description:
      "Evaluate arithmetic. Supports + - * / % ^ and parentheses, plus sqrt, exp, log, abs, round, min, max, pow, and the constants pi and e.",
    parameters: {
      expression: { type: "string", required: true, description: 'Arithmetic, for example "(112.5 - 100) / 100 * 100".' },
    },
    example: { expression: "(112.5 - 100) / 100 * 100" },
    run: calculate,
  },
  open_news_tab: {
    description:
      "Open one headline link from search_news in a new background Chrome tab. Only links that search_news returned in this run can be opened.",
    parameters: {
      url: { type: "string", required: true, description: "The exact link value from a search_news headline." },
    },
    example: { url: "https://news.google.com/rss/articles/EXAMPLE" },
    run: openNewsTab,
  },
};

// Checks the tool name and arguments, then runs the tool. Never throws.
export async function runTool(name, args, ctx = {}) {
  if (!Object.hasOwn(TOOLS, name)) {
    return fail(`Unknown tool "${name}".`, `Use one of these tools: ${Object.keys(TOOLS).join(", ")}.`);
  }
  const tool = TOOLS[name];
  const example = JSON.stringify({ tool_name: name, tool_arguments: tool.example });

  if (typeof args !== "object" || args === null || Array.isArray(args)) {
    return fail(`"tool_arguments" for ${name} must be a JSON object.`, `Example: ${example}`);
  }

  const allowed = Object.keys(tool.parameters);
  const unknown = Object.keys(args).filter((key) => !allowed.includes(key));
  if (unknown.length > 0) {
    return fail(`Unknown argument(s) for ${name}: ${unknown.join(", ")}.`, `Allowed arguments: ${allowed.join(", ")}.`);
  }

  for (const [key, spec] of Object.entries(tool.parameters)) {
    if (spec.required && (args[key] === undefined || args[key] === null || args[key] === "")) {
      return fail(`Missing required argument "${key}" for ${name}.`, `Example: ${example}`);
    }
  }

  try {
    return await tool.run(args, ctx);
  } catch (error) {
    if (error instanceof ToolError) return fail(error.message, error.hint);
    return fail(`${name} failed unexpectedly: ${error.message}.`, "Try again, or use a different tool.");
  }
}
