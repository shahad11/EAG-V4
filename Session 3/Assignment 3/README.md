# Stock News Agent (Chrome extension)

A Gemini agent that finds recent headlines about a stock and links each headline's date to that day's price move. It runs in a Chrome side panel.

## Install

1. Open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked**, and select this folder.
2. Click the extension's icon to open the side panel.
3. Right-click the icon and choose **Options**. Paste your `GEMINI_API_KEY`, keep the model as `gemini-3.5-flash-lite`, click **Save**, then click **Test key**.

The key is saved in Chrome's local storage for this profile. The `.env` file is not used by the extension.

## Use



Type a request in the side panel and click **Run**. Each step appears as a card:

- **Query N**: the prompt sent to Gemini. Expand it to see the full history.
- **LLM reply N**: what Gemini answered.
- **Tool call**: the tool name and arguments.
- **Tool result**: what the tool returned, or the error and hint if it failed.
- **Final answer**: one line per headline with the date, headline, close and change.

## Tools

| Tool | What it does | Data source |
| --- | --- | --- |
| `search_news(ticker, days)` | Up to 5 headlines from the last 1 to 90 days, newest first | Google News RSS (no key) |
| `get_price_move(ticker, date)` | Close on the date and % change from the previous trading day. Weekends and holidays use the next trading day. | Yahoo Finance chart data (no key) |
| `calculate(expression)` | Arithmetic such as `exp(1)+exp(2)` (parsed by a small evaluator, not `eval`) | Built in |
| `open_news_tab(url)` | Opens a headline from `search_news` in a background tab. Only links from this run are allowed. | Chrome tabs |

## Notes

- Yahoo Finance's chart endpoint is unofficial. It can rate-limit or change without notice. Tool errors say so and suggest what to do.
- Each Gemini call waits the delay set in Settings (default 7 seconds) to respect free-tier limits.
- The agent handles at most 12 steps per request.

## Tests

```powershell
npm test
```

These tests use fake network responses, so they run offline.

```powershell
npm run live
```

This makes real calls to Gemini, Yahoo Finance and Google News. It reads `GEMINI_API_KEY` and `GEMINI_MODEL` from `.env` and never prints the key. Run it only after the `.env` file is in this folder.
