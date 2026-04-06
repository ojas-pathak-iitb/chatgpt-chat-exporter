# ChatGPT Chat Exporter

A Chrome extension that exports complete ChatGPT conversations to a structured JSON file — every message word-for-word, all code blocks with language detection and exact formatting, auto-scroll for long chats, individual file downloads per code block, and a code evolution diff across the conversation.

## Features

- **Complete conversation capture** — every user and assistant message with role labels, in order
- **Code block extraction** — reads visual rows from `<pre><code>` elements, preserving indentation and line breaks exactly, with language detection
- **Auto-scroll** — automatically scrolls the chat to load all virtualised messages before extraction
- **Individual file downloads** — saves each code block as its own `.py`, `.js`, `.html` etc. file, with `_v2`, `_v3` suffixes for multiple versions of the same file
- **Code evolution diff** — tracks all versions of each code file across the conversation with line-level diff stats (added / removed / unchanged)
- **UI noise removal** — strips button labels, language tags, and other ChatGPT chrome from extracted content
- **One master JSON** — everything consolidated into a single exportable file

## Installation

1. Open Chrome and navigate to `chrome://extensions/`
2. Enable **Developer mode** (toggle in the top-right corner)
3. Click **Load unpacked**
4. Select the `gpt_chat_extractor` folder (the one containing `manifest.json`)

## Usage

1. Open any conversation on [chat.openai.com](https://chat.openai.com) or [chatgpt.com](https://chatgpt.com)
2. Click the extension icon in the Chrome toolbar
3. Choose export options using the checkboxes
4. Click **Export Chat**
5. Wait for the progress bar to complete — the extension auto-scrolls to load the full chat
6. Your JSON file downloads automatically, along with individual code files

## Output Format

### Master JSON (`<chat_title>_export.json`)

```json
{
  "metadata": {
    "title": "Chat title",
    "url": "https://chatgpt.com/c/...",
    "extractedAt": "2026-04-01T...",
    "exporterVersion": "2.0",
    "stats": { }
  },
  "messages": [
    {
      "id": 0,
      "role": "user",
      "content": [
        { "type": "text", "content": "message text" }
      ]
    },
    {
      "id": 1,
      "role": "assistant",
      "content": [
        { "type": "text", "content": "response text" },
        { "type": "code", "language": "python", "content": "print('Hello')" }
      ]
    }
  ],
  "all_code_blocks": [ ],
  "code_evolution":  { }
}
```

### Content Part Types

| Type | When it appears | Key fields |
|------|----------------|------------|
| `text` | Every prose paragraph | `content` (full text) |
| `code` | Inline ` ``` ` code blocks | `language`, `content` |

### Individual Files

Each code block is also saved as its own file:
- `solution.py`, `app.js`, `index.html` — first version
- `solution_v2.py`, `app_v2.js` — subsequent versions of the same filename

## How It Works

### Phase 1 — Find Scroll Container
Identifies the scrollable chat feed using GPT-specific selectors (`react-scroll-to-bottom`, `overflow-y-auto`, `main`), falling back to the tallest scrollable element on the page.

### Phase 2 — Auto-Scroll
Scrolls from top to bottom to force all virtualised messages into the DOM. ChatGPT uses a virtual list — messages not in the viewport may not exist in the DOM until scrolled into view.

### Phase 3 — Extract Messages
Scans all `div[data-message-author-role]` elements (stable across ChatGPT's DOM versions). For each message:

- **Code blocks** (`<pre><code>`) are extracted first, preserving exact indentation and language class
- **Remaining text** is extracted from the surrounding prose elements
- UI labels such as "Run", "Copy", and language tags are stripped out

### Phase 4 — Individual File Downloads & Code Evolution Diff
Each code block is saved as a standalone file with the correct extension. All versions of the same filename are grouped and compared with a line-level diff, recording lines added, removed, and unchanged between consecutive versions.

## File Structure

```
gpt_chat_extractor/
├── manifest.json   — Extension metadata and permissions
├── popup.html      — Extension popup UI
├── popup.js        — Popup logic: reads options, injects content script
└── content.js      — Core extractor logic (all phases above)
```

## Limitations

| Limitation | Reason |
|-----------|--------|
| **DOM dependency** | Relies on ChatGPT's current DOM structure — may break if OpenAI updates the UI |
| **Canvas mode** | GPT's newer "canvas" editing mode uses a separate panel; code in that panel may not be captured |
| **Server-side files** | Files processed entirely server-side (e.g. uploaded PDFs) are not accessible to a browser extension |
| **Rare UI artifacts** | Some button text or UI labels may appear in edge-case message layouts |

## Troubleshooting

**"Could not find any messages"**
Make sure you are on an actual conversation page (`chatgpt.com/c/...`), not the homepage. Check the browser console (F12 → Console) for `[GPT-EXP]` log lines.

**Code blocks show wrong language**
The language is read from the `<code>` element's class attribute (`language-xxx`). If ChatGPT does not annotate a block, the language will be `unknown`.

**Export stops partway through**
Chrome may close the popup after a minute. The content script continues running in the page. Re-open the popup or keep it pinned.

## Version History

| Version | Key change |
|---------|-----------|
| v1.x | Core message and code block extraction, no auto-scroll |
| v2.0 | Auto-scroll for virtualised chats, individual file downloads, code evolution diff |