// Unit tests for the tools. Network calls are replaced with fakes, so these run offline.
import { test } from "node:test";
import assert from "node:assert/strict";
import { runTool, parseRss, marketDay } from "../tools.js";

// Yahoo bars are stamped at 9:30 a.m. New York time (14:30 UTC in December).
const bar = (year, month, day) => Date.UTC(year, month - 1, day, 14, 30) / 1000;
const TRADING_DAYS = [bar(2024, 12, 18), bar(2024, 12, 19), bar(2024, 12, 20), bar(2024, 12, 23)];
const CLOSES = [100, 101, 102, 105]; // Wed 18, Thu 19, Fri 20, Mon 23

const yahooBody = (timestamps, closes) => ({
  chart: {
    result: [{ meta: { currency: "USD" }, timestamp: timestamps, indicators: { quote: [{ close: closes }] } }],
    error: null,
  },
});

const jsonReply = (body, status = 200) => ({
  ok: status < 300,
  status,
  json: async () => body,
  text: async () => JSON.stringify(body),
});

const textReply = (text) => ({ ok: true, status: 200, json: async () => null, text: async () => text });

const RSS = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel>
  <item>
    <title>Tesla jumps &amp; rallies - Reuters</title>
    <link>https://news.google.com/rss/articles/A1</link>
    <pubDate>Thu, 19 Dec 2024 15:00:00 GMT</pubDate>
    <source url="https://www.reuters.com">Reuters</source>
  </item>
  <item>
    <title><![CDATA[Tesla shares slide - CNBC]]></title>
    <link>https://news.google.com/rss/articles/B2</link>
    <pubDate>Mon, 16 Dec 2024 12:00:00 GMT</pubDate>
    <source url="https://www.cnbc.com">CNBC</source>
  </item>
</channel></rss>`;

// ---------- Calculator ----------

const calc = async (expression) => (await runTool("calculate", { expression })).result;

test("calculator evaluates arithmetic, powers, functions and constants", async () => {
  assert.equal(await calc("(112.5-100)/100*100"), 12.5);
  assert.equal(await calc("2^10"), 1024);
  assert.equal(await calc("2**3**2"), 512); // right-associative: 2^(3^2)
  assert.equal(await calc("-2^2"), -4); // power binds tighter than unary minus
  assert.equal(await calc("2^-1"), 0.5);
  assert.equal(await calc("1 - -1"), 2);
  assert.equal(await calc("sqrt(144)+exp(0)"), 13);
  assert.equal(await calc("max(1, 7, 3)"), 7);
  assert.equal(await calc("round(2.6)"), 3);
  assert.equal(await calc("pi*2"), 6.2831853072);
});

test("calculator handles the assignment example: sum of e^x for Fibonacci 1, 1, 2, 3, 5, 8", async () => {
  const value = await calc("exp(1)+exp(1)+exp(2)+exp(3)+exp(5)+exp(8)");
  assert.ok(Math.abs(value - 3162.2823028) < 1e-6, `got ${value}`);
});

test("calculator rejects anything that is not plain arithmetic, with a hint", async () => {
  for (const bad of ["1/0", "constructor", "import('fs')", "2 +", "process.exit()", "2 3", "toString(1)"]) {
    const result = await runTool("calculate", { expression: bad });
    assert.ok(result.error, `expected an error for ${bad}`);
    assert.match(result.hint, /Use numbers/);
  }
});

// ---------- Argument checks ----------

test("a missing required argument names the argument and gives an example", async () => {
  const result = await runTool("get_price_move", { ticker: "TSLA" });
  assert.match(result.error, /Missing required argument "date"/);
  assert.match(result.hint, /"tool_name":"get_price_move"/);
});

test("a free-text number of days gets a hint to use a whole number", async () => {
  const result = await runTool("search_news", { ticker: "TSLA", days: "a month" });
  assert.match(result.error, /"days" must be a whole number from 1 to 90/);
  assert.match(result.hint, /Use 30/);
});

test("bad dates are rejected before any network call", async (t) => {
  const fetchMock = t.mock.method(globalThis, "fetch", async () => {
    throw new Error("network should not be called");
  });
  const wrongFormat = await runTool("get_price_move", { ticker: "TSLA", date: "18/12/2024" });
  assert.match(wrongFormat.error, /YYYY-MM-DD/);

  const notReal = await runTool("get_price_move", { ticker: "TSLA", date: "2024-02-30" });
  assert.match(notReal.error, /not a real calendar date/);

  const future = await runTool("get_price_move", { ticker: "TSLA", date: "2999-01-01" });
  assert.match(future.error, /in the future/);

  assert.equal(fetchMock.mock.callCount(), 0);
});

test("an invalid ticker is rejected with a hint", async () => {
  const result = await runTool("get_price_move", { ticker: "APPL$", date: "2024-12-19" });
  assert.match(result.error, /not a valid ticker symbol/);
});

test("an unknown tool lists the tools that exist", async () => {
  const result = await runTool("get_weather", { city: "Mumbai" });
  assert.match(result.error, /Unknown tool "get_weather"/);
  assert.match(result.hint, /search_news, get_price_move, calculate, open_news_tab/);
});

test("unknown arguments and non-object arguments are reported", async () => {
  const extra = await runTool("calculate", { expression: "1+1", units: "usd" });
  assert.match(extra.error, /Unknown argument\(s\) for calculate: units/);

  const notObject = await runTool("calculate", "1+1");
  assert.match(notObject.error, /must be a JSON object/);
});

// ---------- Price move ----------

test("get_price_move on a weekend uses the next trading day and says so", async (t) => {
  t.mock.method(globalThis, "fetch", async () => jsonReply(yahooBody(TRADING_DAYS, CLOSES)));
  const result = await runTool("get_price_move", { ticker: "tsla", date: "2024-12-21" });
  assert.equal(result.ticker, "TSLA");
  assert.equal(result.trading_day, "2024-12-23");
  assert.equal(result.previous_close, 102);
  assert.equal(result.close, 105);
  assert.equal(result.change_percent, 2.94);
  assert.match(result.note, /next trading day/);
});

test("get_price_move on a trading day compares it with the day before", async (t) => {
  t.mock.method(globalThis, "fetch", async () => jsonReply(yahooBody(TRADING_DAYS, CLOSES)));
  const result = await runTool("get_price_move", { ticker: "TSLA", date: "2024-12-19" });
  assert.equal(result.trading_day, "2024-12-19");
  assert.equal(result.previous_close, 100);
  assert.equal(result.close, 101);
  assert.equal(result.change_percent, 1);
  assert.equal(result.note, undefined);
});

test("get_price_move warns when the price is today's, which may still change", async (t) => {
  const today = marketDay(Date.now());
  const todayBar = Math.floor(Date.now() / 1000);
  const timestamps = [...TRADING_DAYS, todayBar - 86400, todayBar];
  const closes = [...CLOSES, 110, 111];
  t.mock.method(globalThis, "fetch", async () => jsonReply(yahooBody(timestamps, closes)));
  const result = await runTool("get_price_move", { ticker: "TSLA", date: today });
  assert.equal(result.trading_day, today);
  assert.match(result.note, /today's price, which may still change/);
});

test("get_price_move explains when there is not enough history", async (t) => {
  t.mock.method(globalThis, "fetch", async () => jsonReply(yahooBody(TRADING_DAYS, CLOSES)));
  const result = await runTool("get_price_move", { ticker: "TSLA", date: "2024-12-01" });
  assert.match(result.error, /Not enough price history before 2024-12-18/);
});

test("get_price_move reports an unknown ticker", async (t) => {
  t.mock.method(globalThis, "fetch", async () =>
    jsonReply({ chart: { result: null, error: { code: "Not Found", description: "No data" } } }, 404)
  );
  const result = await runTool("get_price_move", { ticker: "XYZQ", date: "2024-12-19" });
  assert.match(result.error, /no price data for "XYZQ"/);
  assert.match(result.hint, /Check the ticker symbol/);
});

test("get_price_move reports rate limiting with a hint", async (t) => {
  t.mock.method(globalThis, "fetch", async () => jsonReply({}, 429));
  const result = await runTool("get_price_move", { ticker: "TSLA", date: "2024-12-19" });
  assert.match(result.error, /rate-limiting/);
  assert.match(result.hint, /Wait a minute/);
});

// ---------- News ----------

test("parseRss reads titles, sources, links and dates", () => {
  const items = parseRss(RSS);
  assert.equal(items.length, 2);
  assert.equal(items[0].title, "Tesla jumps & rallies");
  assert.equal(items[0].source, "Reuters");
  assert.equal(items[0].link, "https://news.google.com/rss/articles/A1");
  assert.equal(items[1].title, "Tesla shares slide"); // CDATA title with the source removed
  assert.equal(marketDay(items[0].timestamp), "2024-12-19");
});

test("search_news returns headlines newest first, with New York dates", async (t) => {
  t.mock.method(globalThis, "fetch", async () => textReply(RSS));
  const ctx = { seenLinks: new Set() };
  const result = await runTool("search_news", { ticker: "tsla" }, ctx);
  assert.equal(result.ticker, "TSLA");
  assert.equal(result.days, 30);
  assert.deepEqual(
    result.headlines.map((h) => [h.date, h.title]),
    [
      ["2024-12-19", "Tesla jumps & rallies"],
      ["2024-12-16", "Tesla shares slide"],
    ]
  );
  assert.ok(ctx.seenLinks.has("https://news.google.com/rss/articles/A1"));
});

test("search_news keeps one copy of a story that several outlets published", async (t) => {
  const repeated = `<rss><channel>
    <item><title>Tesla recall announced - Yahoo Finance</title><link>https://news.google.com/rss/articles/R1</link><pubDate>Thu, 19 Dec 2024 15:00:00 GMT</pubDate><source url="https://finance.yahoo.com">Yahoo Finance</source></item>
    <item><title>Tesla recall announced - The Globe and Mail</title><link>https://news.google.com/rss/articles/R2</link><pubDate>Thu, 19 Dec 2024 16:00:00 GMT</pubDate><source url="https://www.theglobeandmail.com">The Globe and Mail</source></item>
  </channel></rss>`;
  t.mock.method(globalThis, "fetch", async () => textReply(repeated));
  const result = await runTool("search_news", { ticker: "TSLA" });
  assert.equal(result.headlines.length, 1);
  assert.equal(result.headlines[0].source, "The Globe and Mail"); // the newer copy is kept
});

test("search_news says so when nothing matches", async (t) => {
  t.mock.method(globalThis, "fetch", async () => textReply("<rss><channel></channel></rss>"));
  const result = await runTool("search_news", { ticker: "TSLA", days: 7 });
  assert.match(result.error, /No headlines found for TSLA in the last 7 days/);
});

// ---------- Opening a tab ----------

test("open_news_tab only opens links that search_news returned in this run", async (t) => {
  const link = "https://news.google.com/rss/articles/A1";
  const opened = [];
  globalThis.chrome = { tabs: { create: async (options) => opened.push(options) } };
  t.after(() => delete globalThis.chrome);

  const refused = await runTool("open_news_tab", { url: "https://evil.example/login" }, { seenLinks: new Set([link]) });
  assert.match(refused.error, /was not returned by search_news/);
  assert.equal(opened.length, 0);

  const allowed = await runTool("open_news_tab", { url: link }, { seenLinks: new Set([link]) });
  assert.equal(allowed.opened, link);
  assert.deepEqual(opened, [{ url: link, active: false }]);
});
