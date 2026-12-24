// Side panel: sends the user's request to the agent and shows every step.

import { runAgent } from "./agent.js";
import { loadSettings } from "./gemini.js";

const form = document.getElementById("askForm");
const queryBox = document.getElementById("query");
const runButton = document.getElementById("run");
const stopButton = document.getElementById("stop");
const clearButton = document.getElementById("clear");
const statusLine = document.getElementById("status");
const trace = document.getElementById("trace");

let controller = null;

document.getElementById("openSettings").addEventListener("click", () => {
  chrome.runtime.openOptionsPage();
});

clearButton.addEventListener("click", () => {
  trace.replaceChildren();
  statusLine.textContent = "";
});

stopButton.addEventListener("click", () => controller?.abort());

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const query = queryBox.value.trim();
  if (!query || controller) return;

  const settings = await loadSettings();
  if (!settings.apiKey) {
    statusLine.textContent = "No Gemini API key yet. Open Settings and paste your key.";
    return;
  }

  controller = new AbortController();
  runButton.disabled = true;
  stopButton.disabled = false;
  trace.replaceChildren();
  addCard("user", "Your request", query);

  try {
    const answer = await runAgent({ query, settings, signal: controller.signal, onEvent: showEvent });
    if (answer === null) {
      statusLine.textContent = "Stopped without a final answer.";
    } else {
      addCard("final", "Final answer", answer);
      statusLine.textContent = "Done.";
    }
  } catch (error) {
    if (error.name === "AbortError") {
      addCard("error", "Stopped", "You stopped the run.");
      statusLine.textContent = "Stopped.";
    } else {
      const detail = error.hint ? `${error.message}\n\nHint: ${error.hint}` : error.message;
      addCard("error", "Error", detail);
      statusLine.textContent = "The run failed.";
    }
  } finally {
    controller = null;
    runButton.disabled = false;
    stopButton.disabled = true;
  }
});

function showEvent(event) {
  switch (event.type) {
    case "wait":
      statusLine.textContent = `Waiting ${event.seconds}s before step ${event.step} (rate limits)...`;
      break;
    case "query":
      statusLine.textContent = `Step ${event.step}: sending ${event.historyCount} message(s) to Gemini...`;
      addCard(
        "query",
        `Query ${event.step}: full history, ${event.historyCount} message(s)`,
        event.prompt,
        { collapsed: true }
      );
      break;
    case "reply":
      addCard("llm", `LLM reply ${event.step}`, event.text);
      break;
    case "parse_error":
      addCard("error", `Reply ${event.step} could not be used`, `${event.message}\nAsking the LLM to try again.`);
      break;
    case "tool_call":
      addCard("tool", `Tool call: ${event.tool}`, JSON.stringify(event.args, null, 2));
      break;
    case "tool_result":
      addCard(
        event.isError ? "error" : "result",
        `Tool result: ${event.tool}${event.isError ? " (error)" : ""}`,
        JSON.stringify(event.result, null, 2)
      );
      break;
    case "stopped":
      addCard("error", "Stopped", event.reason);
      break;
    default:
      // "final" is shown once runAgent returns, so it is not repeated here.
      break;
  }
}

// Every piece of text goes in with textContent, never innerHTML, because headlines
// and model replies are untrusted.
function addCard(kind, title, body, { collapsed = false } = {}) {
  const card = document.createElement("section");
  card.className = `card ${kind}`;

  const heading = document.createElement("h3");
  heading.textContent = title;

  const text = document.createElement("pre");
  text.textContent = body;

  if (collapsed) {
    const details = document.createElement("details");
    const summary = document.createElement("summary");
    summary.textContent = "Show full prompt";
    details.append(summary, text);
    card.append(heading, details);
  } else {
    card.append(heading, text);
  }

  trace.append(card);
  card.scrollIntoView({ block: "end" });
}
