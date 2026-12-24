// The agent loop. Each step sends the full history to Gemini, runs the tool the
// reply asks for, and adds the reply and the tool result to the history.

import { callGemini } from "./gemini.js";
import { TOOLS, runTool } from "./tools.js";

export const MAX_STEPS = 12;

export function describeTools() {
  return Object.entries(TOOLS)
    .map(([name, tool], index) => {
      const args = Object.entries(tool.parameters)
        .map(([key, spec]) => `   - ${key} (${spec.type}, ${spec.required ? "required" : "optional"}): ${spec.description}`)
        .join("\n");
      const example = JSON.stringify({ tool_name: name, tool_arguments: tool.example });
      return `${index + 1}. ${name}\n   ${tool.description}\n   Arguments:\n${args}\n   Example: ${example}`;
    })
    .join("\n\n");
}

export function buildSystemPrompt() {
  return `You are a stock news research agent. You answer the user's request by calling tools.
You cannot know recent news or closing prices without tools, so never guess them.

You have access to these tools:

${describeTools()}

Reply with ONLY one JSON object, in one of these two forms:
{"tool_name": "<name>", "tool_arguments": {"<argument>": "<value>"}}
{"answer": "<your final answer>"}

Rules:
- Make one tool call per reply.
- If a tool returns an error, read its hint, fix the arguments, and try again.
- For each headline, look up the price move on its date with get_price_move. Never invent prices.
- Final answer: plain text with one line per headline: date | headline | close | change %. If a headline has no matching price, say so on its line.
- Do not use markdown, code fences, or any text outside the JSON.`;
}

// One prompt for one LLM call: the rules, then every earlier message in order.
export function buildPrompt(systemPrompt, history) {
  let prompt = `${systemPrompt}\n\n`;
  for (const message of history) {
    if (message.role === "user") prompt += `User: ${message.content}\n\n`;
    else if (message.role === "assistant") prompt += `Assistant: ${message.content}\n\n`;
    else if (message.role === "tool") prompt += `Tool Result (${message.tool_name}): ${message.content}\n\n`;
  }
  return prompt;
}

// Accepts plain JSON, JSON in a code fence, or JSON surrounded by extra text.
export function parseLlmReply(text) {
  let body = text.trim();
  const fenced = body.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  if (fenced) body = fenced[1];

  const candidates = [body];
  const braces = body.match(/\{[\s\S]*\}/);
  if (braces) candidates.push(braces[0]);

  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed;
    } catch {
      // try the next candidate
    }
  }
  throw new Error("the reply is not a JSON object");
}

// Runs the loop. onEvent receives each step so the UI can show the reasoning chain.
// Resolves to the final answer, or null if MAX_STEPS passes without one.
export async function runAgent({ query, settings, onEvent = () => {}, signal }) {
  const systemPrompt = buildSystemPrompt();
  const history = [{ role: "user", content: query }];
  const ctx = { seenLinks: new Set() };

  for (let step = 1; step <= MAX_STEPS; step++) {
    if (signal?.aborted) throw abortError();

    if (settings.delaySeconds > 0) {
      onEvent({ type: "wait", step, seconds: settings.delaySeconds });
      await sleep(settings.delaySeconds * 1000, signal);
    }

    // Every call carries the whole history, so the LLM sees all earlier steps.
    const prompt = buildPrompt(systemPrompt, history);
    onEvent({ type: "query", step, historyCount: history.length, prompt });
    const reply = await callGemini(settings, prompt, { signal });
    onEvent({ type: "reply", step, text: reply });

    let problem;
    try {
      const parsed = parseLlmReply(reply);

      if (typeof parsed.answer === "string") {
        onEvent({ type: "final", step, answer: parsed.answer });
        return parsed.answer;
      }

      if (typeof parsed.tool_name === "string") {
        const name = parsed.tool_name;
        const args = parsed.tool_arguments ?? {};
        onEvent({ type: "tool_call", step, tool: name, args });
        const result = await runTool(name, args, ctx);
        onEvent({ type: "tool_result", step, tool: name, result, isError: Boolean(result.error) });
        history.push({ role: "assistant", content: reply });
        history.push({ role: "tool", tool_name: name, content: JSON.stringify(result) });
        continue;
      }

      problem = 'the JSON has neither "answer" nor "tool_name"';
    } catch (error) {
      problem = error.message;
    }

    // The reply could not be used: show it, then ask the LLM to answer again.
    onEvent({ type: "parse_error", step, message: problem });
    history.push({ role: "assistant", content: reply });
    history.push({
      role: "user",
      content: `Your last reply could not be used (${problem}). Reply with ONLY one JSON object in one of the two forms.`,
    });
  }

  onEvent({ type: "stopped", reason: `No final answer after ${MAX_STEPS} steps.` });
  return null;
}

function abortError() {
  return new DOMException("Stopped by user.", "AbortError");
}

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        reject(abortError());
      },
      { once: true }
    );
  });
}
