// Tests for the agent loop. Gemini, Google News and Yahoo are replaced with fakes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { runAgent, parseLlmReply, MAX_STEPS } from "../agent.js";
import { callGemini, GeminiError } from "../gemini.js";

const SETTINGS = { apiKey: "test-key", model: "gemini-3.5-flash-lite", delaySeconds: 0 };

const bar = (year, month, day) => Date.UTC(year, month - 1, day, 14, 30) / 1000;
const TRADING_DAYS = [bar(2024, 12, 18), bar(2024, 12, 19), bar(2024, 12, 20), bar(2024, 12, 23)];
const CLOSES = [100, 101, 102, 105];

const RSS = `<rss><channel><item>
  <title>Tesla jumps &amp; rallies - Reuters</title>
  <link>https://news.google.com/rss/articles/A1</link>
  <pubDate>Thu, 19 Dec 2024 15:00:00 GMT</pubDate>
  <source url="https://www.reuters.com">Reuters</source>
</item></channel></rss>`;

const reply = (body, status = 200) => ({
  ok: status < 300,
  status,
  json: async () => body,
  text: async () => JSON.stringify(body),
});

const geminiSays = (text) => reply({ candidates: [{ content: { parts: [{ text }] }, finishReason: "STOP" }] });

// Serves scripted Gemini replies in order, plus fake news and price data.
function fakeApis(t, scripted) {
  const prompts = [];
  const requests = [];
  const queue = [...scripted];
  t.mock.method(globalThis, "fetch", async (url, options = {}) => {
    const href = String(url);
    if (href.includes("generativelanguage.googleapis.com")) {
      const body = JSON.parse(options.body);
      requests.push({ url: href, headers: options.headers, body });
      prompts.push(body.contents[0].parts[0].text);
      if (queue.length === 0) throw new Error("no scripted Gemini reply left");
      return queue.shift();
    }
    if (href.includes("news.google.com")) return { ok: true, status: 200, text: async () => RSS };
    if (href.includes("query1.finance.yahoo.com")) {
      return reply({
        chart: {
          result: [{ timestamp: TRADING_DAYS, indicators: { quote: [{ close: CLOSES }] } }],
          error: null,
        },
      });
    }
    throw new Error(`unexpected request: ${href}`);
  });
  return { prompts, requests };
}

test("the loop runs tools, recovers from bad JSON and bad arguments, then answers", async (t) => {
  const { prompts } = fakeApis(t, [
    geminiSays('{"tool_name":"search_news","tool_arguments":{"ticker":"TSLA","days":30}}'),
    geminiSays("Sure! Here are the results."),
    geminiSays('{"tool_name":"get_price_move","tool_arguments":{"ticker":"TSLA"}}'),
    geminiSays('```json\n{"tool_name":"get_price_move","tool_arguments":{"ticker":"TSLA","date":"2024-12-19"}}\n```'),
    geminiSays('{"answer":"2024-12-19 | Tesla jumps & rallies | 101 | +1.00%"}'),
  ]);
  const events = [];
  const answer = await runAgent({
    query: "Find TSLA news and the price move on each headline's date.",
    settings: SETTINGS,
    onEvent: (event) => events.push(event),
  });

  assert.equal(answer, "2024-12-19 | Tesla jumps & rallies | 101 | +1.00%");
  assert.equal(prompts.length, 5, "one Gemini call per step");

  // Every call carries the whole history.
  for (const prompt of prompts) {
    assert.match(prompt, /User: Find TSLA news and the price move/);
  }
  assert.match(prompts[1], /Tool Result \(search_news\)/);
  assert.match(prompts[4], /Assistant: Sure! Here are the results\./);
  assert.match(prompts[4], /Tool Result \(get_price_move\)/);

  const parseError = events.find((e) => e.type === "parse_error");
  assert.equal(parseError.step, 2);

  const badCall = events.find((e) => e.type === "tool_result" && e.step === 3);
  assert.equal(badCall.isError, true);
  assert.match(badCall.result.error, /Missing required argument "date"/);

  const goodCall = events.find((e) => e.type === "tool_result" && e.step === 4);
  assert.equal(goodCall.isError, false);
  assert.equal(goodCall.result.change_percent, 1);
});

test("the loop stops after MAX_STEPS when no final answer comes", async (t) => {
  const scripted = Array.from({ length: MAX_STEPS }, () =>
    geminiSays('{"tool_name":"calculate","tool_arguments":{"expression":"1+1"}}')
  );
  const { prompts } = fakeApis(t, scripted);
  const events = [];
  const answer = await runAgent({ query: "Loop forever", settings: SETTINGS, onEvent: (e) => events.push(e) });

  assert.equal(answer, null);
  assert.equal(prompts.length, MAX_STEPS);
  assert.equal(events.at(-1).type, "stopped");
});

test("each Gemini call uses the model, the key header and JSON output", async (t) => {
  const { requests } = fakeApis(t, [geminiSays('{"answer":"ok"}')]);
  await runAgent({ query: "hi", settings: SETTINGS });

  assert.match(requests[0].url, /models\/gemini-3\.5-flash-lite:generateContent$/);
  assert.equal(requests[0].headers["x-goog-api-key"], "test-key");
  assert.equal(requests[0].body.generationConfig.responseMimeType, "application/json");
});

test("a rate-limit error from Gemini stops the run with a hint", async (t) => {
  fakeApis(t, [reply({ error: { message: "Quota exceeded" } }, 429)]);
  await assert.rejects(
    runAgent({ query: "hi", settings: SETTINGS }),
    (error) => error instanceof GeminiError && /Quota exceeded/.test(error.message) && /Rate limit/.test(error.hint)
  );
});

test("callGemini refuses to run without a key", async () => {
  await assert.rejects(callGemini({ apiKey: "", model: "x" }, "hi"), (error) => /No Gemini API key/.test(error.message));
});

test("parseLlmReply accepts plain JSON, fenced JSON and JSON inside extra text", () => {
  assert.deepEqual(parseLlmReply('{"answer":"a"}'), { answer: "a" });
  assert.deepEqual(parseLlmReply('```json\n{"answer":"b"}\n```'), { answer: "b" });
  assert.deepEqual(parseLlmReply('Here you go: {"answer":"c"} thanks'), { answer: "c" });
  assert.throws(() => parseLlmReply("no json here"), /not a JSON object/);
  assert.throws(() => parseLlmReply("[1,2,3]"), /not a JSON object/);
});
