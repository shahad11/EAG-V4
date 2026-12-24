// Options page: stores the API key, model and delay, and can test the key.

import { DEFAULT_SETTINGS, callGemini, loadSettings, saveSettings } from "./gemini.js";

const apiKey = document.getElementById("apiKey");
const model = document.getElementById("model");
const delaySeconds = document.getElementById("delaySeconds");
const message = document.getElementById("message");

function readForm() {
  return {
    apiKey: apiKey.value.trim(),
    model: model.value.trim() || DEFAULT_SETTINGS.model,
    delaySeconds: Math.min(60, Math.max(0, Number(delaySeconds.value) || 0)),
  };
}

async function load() {
  const settings = await loadSettings();
  apiKey.value = settings.apiKey;
  model.value = settings.model;
  delaySeconds.value = settings.delaySeconds;
}

document.getElementById("settingsForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  await saveSettings(readForm());
  message.textContent = "Saved.";
});

document.getElementById("test").addEventListener("click", async () => {
  message.textContent = "Testing...";
  try {
    const reply = await callGemini(readForm(), "Reply with the single word: OK", { json: false });
    message.textContent = `The key works. The model replied: ${reply.slice(0, 80)}`;
  } catch (error) {
    message.textContent = error.hint ? `${error.message} ${error.hint}` : error.message;
  }
});

load();
