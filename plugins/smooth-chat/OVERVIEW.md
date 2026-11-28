# Smooth Chat

Smooth Chat lets you comment on any passage of an agent's reply, ask what a passage is about, and write prompts in Markdown, right in the Paseo chat. Comments travel inside your next message as numbered blocks, so the agent reads each quote beside your note.

## Setup

- **Requirements:** Paseo 0.11.2 or later. Installing from Git needs Git, Node.js 22.13 or later and npm on the host. Reload the window after installing or updating.
- **Settings:** each feature has its own switch in Settings → Plugins → Smooth Chat. All start on except Prompt suggestions. A switch is kept per app (this browser, this window, this phone).
- **Where it works:** desktop app and web. On Android: comments, Library and Host before project.
- **Coming from Chat Plus:** Smooth Chat was Chat Plus (ID `session-comments`). Turn the old plugin off before installing. On its first start Smooth Chat copies the old comments, context answers, switches and draft blocks; drafts keep their comments, and the old data stays as a way back.

## Comments on passages

- **Comment:** select text in a reply or in a message you sent and choose **Comment**, or press ⌘L (Ctrl+L). Each comment gets a numbered marker in the text and a compact attachment in the composer.
- **Edit:** click the marker or the attachment to edit or remove the comment; the passage is highlighted, and your draft is kept while you edit.
- **Send:** comments go in the message after what you typed, as `## Comment N` blocks with the quote and your note. Every client shows them folded under their number in the sent bubble.
- **Ask in side chat:** with a side chat plugin on the host, ⇧⌘L sends a question about the passage straight to the side chat, leaving your composer as it was.
- **Android:** the **Comment** pill opens the latest reply split into passages; tap one, write, attach. Several comments share one attachment you can review.

## Context

- **Get context:** select a passage and press ⌥⌘L (Ctrl+Alt+L). A card explains in a few lines what the passage refers to, why it came up and what is still open.
- **Citations:** each line ends with numbers that jump to the message it comes from, even far above what the chat has loaded. **Back** returns you to where you were.
- **Keeps working:** lines stream in while you scroll or click elsewhere; a **Context ready** pill points to the passage when the answer is done. The passage keeps a dotted underline that reopens the card.
- **Model:** Claude Haiku 5.5 by default (about US$ 0.004 a use, 5 to 13 seconds); Claude Sonnet 5.5 or the chat's own model in settings.

## Writing

- **Markdown in the composer:** bold, italic, headings, lists, quotes, code and links as you type or paste, with floating controls and an **Aa** button. Tab and Shift+Tab indent lists and quotes.
- **Blocks:** commands, skills, files and folders picked from the / and @ lists become highlighted blocks; the agent gets the same text as before.
- **Links:** ⌘-click on a web link in a reply opens it in Paseo's browser beside the chat.
- **Prompt suggestions:** off by default. Claude Code suggests your next message after a turn; Tab in the empty composer uses it.

## Reading

- **Mention previews:** hover a workspace file or GitHub link in a message for a preview: an image thumbnail, the first or cited lines of code, a pull request or issue with its state and author, a commit or a repository.
- **Library:** a side panel tab with the chat's media, documents and links, marked by what the agent did with each. Open, copy or attach an item to your next message.
- **Annotate in iframes:** Annotate element in the Paseo browser also picks elements inside same-site iframes.
- **Host before project:** the new workspace screen asks for the host first, since it decides which projects exist.

## Data access

- **Stored on the host:** comments in the plugin's settings on the chat's host; records of sent comments are removed after 30 days, while their text stays in the message. Context answers, up to 200 per chat, in the plugin's data folder.
- **Sent to the agent provider:** your comments, inside the message you send. Context runs a short-lived, tool-free agent on the host with the host's provider login; it reads that chat only.
- **Network:** previews of GitHub links use the host's signed-in `gh`, or GitHub's public API without it. No token leaves the host. Nothing is fetched before you hover.
- **Claude command:** turning Prompt suggestions on points the host's Claude command at a small launcher that adds `--prompt-suggestions` and keeps the last suggestion per chat. Turning it off gives the previous command back.

## Limits

- **Internal parts:** Paseo's plugin API cannot replace the composer, so Smooth Chat adapts internal app modules in memory, without changing app files. It checks each module first; on a Paseo version it does not recognize, it keeps Paseo's own editor and your drafts, and the settings screen says so.
- **Android:** no Markdown composer, Context or iframe annotation.
- **One host, every app:** the host serves the plugin to each app connected to it, so Markdown can appear on every computer linked to that host.
- **Prompt suggestions:** Claude Code only, on macOS and Linux hosts; it changes the Claude command for the whole host.
