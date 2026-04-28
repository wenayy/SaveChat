# Saved Replies for AI Chats

A small Chrome extension for saving the best answers inside long AI chats.

## What it does

- Adds a `Save` pill beside detected AI responses.
- Stores saved items per chat URL.
- Shows a floating `Saved from this chat` drawer on the page.
- Clicking a saved item jumps back to the exact saved response.
- `Show only saved` hides the rest of the chat while keeping the matching prompt and response visible.

## Supported sites

- ChatGPT
- Claude
- Gemini
- Perplexity
- Poe
- Microsoft Copilot
- DeepSeek
- Grok
- Meta AI
- Le Chat

The script uses site-specific selectors where possible and a generic fallback for similar chat UIs.

## Load it in Chrome

1. Open `chrome://extensions`
2. Turn on `Developer mode`
3. Click `Load unpacked`
4. Select `/Users/vinay/Desktop/quickNOTES/chat-saver-extension`

After loading it, open a supported chat and refresh the page once.
