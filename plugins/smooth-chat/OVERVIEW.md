Smooth Chat lets you reply to an agent point by point, ask what any excerpt means and write prompts in Markdown, right in the Paseo chat. Comments travel inside your next message as numbered blocks, so the agent reads each quote beside your note.

## How it works

Smooth Chat works inside Paseo's own chat, on the host that runs the chat. Each feature has its own switch in **Settings → Plugins → Smooth Chat**, and all start on except Prompt suggestions.

### Reading replies

- **Context:** select an excerpt and press ⌥⌘L (Ctrl+Alt+L). A card explains in a few lines what the excerpt refers to, why it came up and what is still open. Each line ends with numbers that jump to the message it comes from, even far above what the chat has loaded; **Back** returns you to where you were. The excerpt keeps a dotted underline that reopens the card.
- **Mention previews:** hover a GitHub pull request or issue for its state, author and comments; a commit or repository for its summary; a workspace file for an image thumbnail or the first or cited lines of code.
- **Links in Paseo's browser:** ⌘-click (Ctrl-click) a web link in a reply to open it in Paseo's browser, in a split beside the chat.
- **Library:** a side panel tab with the chat's media, documents and links, marked by what the agent did with each. Open, copy or attach an item to your next message.
- **Ask in side chat:** with a side chat plugin on the host, ⇧⌘L sends a question about the excerpt straight to the side chat, leaving your composer as it was.

### Writing messages

- **Comment on an excerpt:** select text in a reply or in a message you sent and choose **Comment**, or press ⌘L (Ctrl+L). Each comment gets a numbered marker in the text and a compact attachment in the composer. Click either to edit or remove it.
- **Send:** comments go in the message after what you typed, as `## Comment N` blocks with the quote and your note. Every client shows them folded under their number in the sent bubble.
- **Comment from your phone:** the **Comment** pill opens the latest reply split into excerpts; tap one, write, attach. Several comments share one attachment you can review. Android only.
- **Annotate in iframes:** Annotate element in Paseo's browser also picks elements inside same-site iframes.
- **Markdown as you type:** lists, bold, inline code and code blocks, and links render while you write or paste, along with italic, quotes and headings. Floating controls and the **Aa** button format a selection; Tab and Shift+Tab indent lists and quotes.
- **Blocks:** commands, skills, files and folders picked from the / and @ lists become highlighted blocks. The agent gets the same text as before.
- **Prompt suggestions:** turns on Claude Code's own prompt suggestions, the same feature the Claude Code CLI shows in the terminal, which works the same way there. After a turn, Claude Code suggests your next message; Tab in the empty composer uses it.

### Running commands

- **Run in terminal:** a button under each `bash`, `sh`, `shell` or `zsh` code block of a finished agent reply. A click opens a terminal beside the chat and runs that block in the chat's workspace, on the chat's host, as your user there. The terminal shows what ran and the exit code, then stays open with your shell in the workspace folder. It has its own switch.

### Creating a workspace

- **Host first:** in **New workspace**, choose the host before the project, since it decides which projects are available.

## Setup

- **Requirements:** Paseo 0.11.2 or later, on a host with Git, Node.js 22.13 or later and npm. Reload the window after installing or updating.
- **One host, every app:** the host serves the plugin to every app connected to it, so desktop, web and phone all get it from one install.
- **Per app:** a switch is kept by each app (this browser, this window, this phone), not by the host.
- **Paseo versions:** some features turn off on Paseo builds the plugin does not recognize yet.

## Data

- **Comments:** kept in the plugin's settings on the chat's host. Records of sent comments are removed after 30 days, while their text stays in the message.
- **Context:** Claude Haiku 5.5 by default (about US$ 0.004 a use, 5 to 13 seconds); Claude Sonnet 5.5 or the chat's own model in settings. Answers, up to 200 per chat, stay in the plugin's data folder.
- **What Context sends:** only when you ask for Context, the excerpt you selected and the chat's history around it (your messages, the agent's replies and its workers' reports, up to about 70,000 characters, plus a few older messages that share the excerpt's words) go to the model provider chosen in settings, through that provider's setup on the host. By default that is Anthropic (Claude); with the chat's own model, it is the chat's provider. Its own terms apply to that data.
- **Files:** the Library previews a file only where Paseo itself would open it for this chat: its workspace, Paseo's worktrees and the folders of pasted images and attachments. It shows images outside those folders by name, without a preview. Mention previews read files of the chat's workspace only.
- **GitHub previews:** use the host's signed-in `gh`, or GitHub's public API without it.
- **Claude command:** turning Prompt suggestions on points the host's Claude command at a small launcher in the plugin's data folder; it starts Claude Code with `--prompt-suggestions` and keeps the last suggestion per chat. Turning it off, or disabling or removing the plugin, gives the previous command back. If the plugin is gone, the launcher runs Claude Code as before. To undo it by hand, remove `agents.providers.claude.command` from the host's Paseo `config.json`.

## Limits

- **Android:** no Markdown composer, Context, iframe annotation or Run in terminal.
- **iPhone:** not tested yet.
- **Run in terminal:** needs Paseo 0.16 or later and a macOS or Linux host. A `cd` in the block does not carry over to the shell that stays open.
- **Prompt suggestions:** Claude Code only, on macOS and Linux hosts; the launcher applies to the whole host.
