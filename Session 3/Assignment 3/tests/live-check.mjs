// Manual check against the real Gemini, Yahoo Finance and Google News services.
// Reads GEMINI_API_KEY and GEMINI_MODEL from the .env file in the Assignment 3 folder.
// Run with: npm run live
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { callGemini, DEFAULT_SETTINGS } from "../gemini.js";
import { marketDay, runTool } from "../tools.js";
import { runAgent } from "../agent.js";

const folder = join(dirname(fileURLToPath(import.meta.url)), "..");
const envPath = join(folder, ".env");
if (!existsSync(envPath)) {
  console.error("No .env file found in the Assignment 3 folder.");
  process.exit(1);
}

function parseEnv(text) {
  const values = {};
  for (const line of text.split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (match) values[match[1]] = match[2].replace(/^(['"])(.*)\1$/, "$2");
  }
  return values;
}

const env = parseEnv(readFileSync(envPath, "utf8"));
if (!env.GEMINI_API_KEY) {
  console.error("GEMINI_API_KEY is missing from .env.");
  process.exit(1);
}

// The key is never printed.
const settings = {
  ...DEFAULT_SETTINGS,
  apiKey: env.GEMINI_API_KEY,
  model: env.GEMINI_MODEL || DEFAULT_SETTINGS.model,
};
console.log(`Model: ${settings.model}`);

console.log("\n1) Gemini ping");
console.log(await callGemini({ ...settings, delaySeconds: 0 }, "Reply with the single word: OK", { json: false }));

const weekAgo = marketDay(Date.now() - 7 * 24 * 60 * 60 * 1000);
console.log(`\n2) get_price_move TSLA ${weekAgo}`);
console.log(JSON.stringify(await runTool("get_price_move", { ticker: "TSLA", date: weekAgo }), null, 2));

console.log("\n3) search_news AAPL, 30 days");
console.log(JSON.stringify(await runTool("search_news", { ticker: "AAPL", days: 30 }), null, 2));

console.log("\n4) Full agent run");
const query = "Find TSLA news from the last 30 days and the price move on each headline's date.";
const answer = await runAgent({
  query,
  settings,
  onEvent: (event) => {
    if (event.type === "query") console.log(`\n[query ${event.step}] ${event.historyCount} message(s) of history`);
    else if (event.type === "reply") console.log(`[reply ${event.step}] ${event.text}`);
    else if (event.type === "tool_call") console.log(`[tool] ${event.tool} ${JSON.stringify(event.args)}`);
    else if (event.type === "tool_result") console.log(`[result] ${JSON.stringify(event.result)}`);
    else if (event.type === "parse_error") console.log(`[parse problem] ${event.message}`);
    else if (event.type === "stopped") console.log(`[stopped] ${event.reason}`);
  },
});
console.log(`\nFinal answer:\n${answer}`);
