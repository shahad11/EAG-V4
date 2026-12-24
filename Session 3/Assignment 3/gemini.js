// Gemini REST client and settings storage. Used by the agent loop and the options page.

export const DEFAULT_SETTINGS = {
  apiKey: "",
  model: "gemini-3.5-flash-lite",
  delaySeconds: 7, // pause before each LLM call, to stay under free-tier rate limits
};

const API_BASE = "https://generativelanguage.googleapis.com/v1beta/models";

export class GeminiError extends Error {
  constructor(message, hint = "") {
    super(message);
    this.name = "GeminiError";
    this.hint = hint;
  }
}

export async function loadSettings() {
  const stored = await chrome.storage.local.get("settings");
  return { ...DEFAULT_SETTINGS, ...(stored.settings ?? {}) };
}

export async function saveSettings(settings) {
  await chrome.storage.local.set({ settings });
}

// Sends one prompt to Gemini and returns the text of the reply.
// json: true asks Gemini for a JSON-only reply.
export async function callGemini(settings, prompt, { json = true, signal } = {}) {
  if (!settings.apiKey) {
    throw new GeminiError("No Gemini API key set.", "Open Settings and paste your GEMINI_API_KEY.");
  }

  const generationConfig = { temperature: 0.2 };
  if (json) generationConfig.responseMimeType = "application/json";

  let response;
  try {
    response = await fetch(`${API_BASE}/${encodeURIComponent(settings.model)}:generateContent`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": settings.apiKey,
      },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        generationConfig,
      }),
      signal,
    });
  } catch (error) {
    if (error.name === "AbortError") throw error;
    throw new GeminiError(`Could not reach the Gemini API: ${error.message}`, "Check your internet connection.");
  }

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const apiMessage = data?.error?.message ?? `HTTP ${response.status}`;
    throw new GeminiError(`Gemini returned an error: ${apiMessage}`, hintForStatus(response.status, settings.model));
  }

  // Skip "thought" parts, which some Gemini models return alongside the answer.
  const parts = data?.candidates?.[0]?.content?.parts ?? [];
  const text = parts
    .filter((part) => !part.thought)
    .map((part) => part.text ?? "")
    .join("")
    .trim();

  if (!text) {
    const reason = data?.candidates?.[0]?.finishReason ?? data?.promptFeedback?.blockReason ?? "unknown";
    throw new GeminiError(`Gemini sent an empty reply (reason: ${reason}).`, "Try the request again.");
  }
  return text;
}

function hintForStatus(status, model) {
  if (status === 429) {
    return "Rate limit reached. Wait a minute, or raise the delay between calls in Settings.";
  }
  if (status === 404) {
    return `Model "${model}" was not found. Check the model name in Settings.`;
  }
  if (status === 400 || status === 401 || status === 403) {
    return "The request was refused. Check the API key and model name in Settings.";
  }
  return "Try again in a moment.";
}
