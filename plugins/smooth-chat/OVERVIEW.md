# Smooth Chat

**Comment on any excerpt. Write in Markdown. Preview every mention.**

Smooth Chat lets you reply to an agent point by point, ask what any excerpt means and write prompts in Markdown, right in the Paseo chat. Comments travel inside your next message as numbered blocks, so the agent reads each quote beside your note.

## Settings

- **One switch per feature:** Settings → Plugins → Smooth Chat lists every feature with its own switch. Keep the ones you use and turn the rest off. All start on except Prompt suggestions.
- **Per app:** a switch is kept by each app (this browser, this window, this phone), not by the host.
- **One host, every app:** the host serves the plugin to every app connected to it, so desktop, web and phone all get it from one install.
- **Requirements:** Paseo 0.11.2 or later. The host needs Git, Node.js 22.13 or later and npm. Reload the window after installing or updating.

## Reading replies

- **Context:** select an excerpt and press ⌥⌘L (Ctrl+Alt+L). A card explains in a few lines what the excerpt refers to, why it came up and what is still open. Each line ends with numbers that jump to the message it comes from, even far above what the chat has loaded; **Back** returns you to where you were. The excerpt keeps a dotted underline that reopens the card.
- **Mention previews:** hover a GitHub pull request or issue for its state, author and comments; a commit or repository for its summary; a workspace file for an image thumbnail or the first or cited lines of code.
- **Links in Paseo's browser:** ⌘-click (Ctrl-click) a web link in a reply to open it in Paseo's browser, in a split beside the chat.
- **Library:** a side panel tab with the chat's media, documents and links, marked by what the agent did with each. Open, copy or attach an item to your next message.
- **Ask in side chat:** with a side chat plugin on the host, ⇧⌘L sends a question about the excerpt straight to the side chat, leaving your composer as it was.

## Writing messages

- **Comment on an excerpt:** select text in a reply or in a message you sent and choose **Comment**, or press ⌘L (Ctrl+L). Each comment gets a numbered marker in the text and a compact attachment in the composer. Click either to edit or remove it.
- **Send:** comments go in the message after what you typed, as `## Comment N` blocks with the quote and your note. Every client shows them folded under their number in the sent bubble.
- **Comment from your phone:** the **Comment** pill opens the latest reply split into excerpts; tap one, write, attach. Several comments share one attachment you can review. Android only.
- **Annotate in iframes:** Annotate element in Paseo's browser also picks elements inside same-site iframes.
- **Markdown as you type:** lists, bold, inline code and code blocks, and links render while you write or paste, along with italic, quotes and headings. Floating controls and the **Aa** button format a selection; Tab and Shift+Tab indent lists and quotes.
- **Blocks:** commands, skills, files and folders picked from the / and @ lists become highlighted blocks. The agent gets the same text as before.
- **Prompt suggestions:** after a turn, Claude Code suggests your next message; Tab in the empty composer uses it.

## Creating a workspace

- **Host first:** in **New workspace**, choose the host before the project, since it decides which projects are available.

## Data on the host

- **Comments:** kept in the plugin's settings on the chat's host. Records of sent comments are removed after 30 days, while their text stays in the message.
- **Context:** Claude Haiku 5.5 by default (about US$ 0.004 a use, 5 to 13 seconds); Claude Sonnet 5.5 or the chat's own model in settings. Answers, up to 200 per chat, stay in the plugin's data folder.
- **GitHub previews:** use the host's signed-in `gh`, or GitHub's public API without it.
- **Claude command:** turning Prompt suggestions on points the host's Claude command at a small launcher that adds `--prompt-suggestions` and keeps the last suggestion per chat. Turning it off gives the previous command back.

## Limits

- **Android:** no Markdown composer, Context or iframe annotation.
- **iPhone:** not tested yet.
- **Prompt suggestions:** Claude Code only, on macOS and Linux hosts; the launcher applies to the whole host.
