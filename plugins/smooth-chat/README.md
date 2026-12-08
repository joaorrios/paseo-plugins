# Smooth Chat

**Comment on any excerpt. Write in Markdown. Preview every mention.**

[![Smooth Chat preview video](media/poster.png)](https://cdn.jsdelivr.net/gh/joaorrios/paseo-plugins@smooth-chat-v1.0.0/plugins/smooth-chat/media/preview.mp4)

## Reading replies

- **Context:** select an excerpt and press ⌥⌘L. A card explains what it refers to, with numbers that jump to the messages it comes from.

  ![The Context card](media/feature-context.png)

- **Mention previews:** hover a GitHub pull request or issue for its state, author and comments, or a file path such as `cart.ts:14` for the lines around it.

  ![A pull request preview](media/preview-pr.png)

  ![An issue preview](media/preview-issue.png)

  ![A code preview](media/preview-code.png)

- **Links in Paseo's browser:** ⌘-click a web link in a reply to open it in Paseo's browser, in a split beside the chat.

  ![A link opened in Paseo's browser](media/feature-links.png)

- **Library:** a side panel tab with the chat's media, documents and links, marked by what the agent did with each. Open, copy or attach any item to your next message.

  ![The Library tabs](media/library.png)

## Writing messages

- **Comment on an excerpt:** select text in a reply or in a message you sent and press ⌘L. The comment gets a number in the text and a chip in the composer, and goes in your next message as quote plus note.

  ![Commenting on an excerpt](media/feature-comment.png)

- **Comment from your phone:** the Comment pill splits the latest reply into excerpts; tap one, write, attach. Android only.

  ![The comment sheet on Android](media/feature-android.png)

- **Markdown as you type:** lists, bold, inline code and code blocks, and links render while you write or paste. Floating controls and the **Aa** button format a selection; Tab and Shift+Tab indent lists and quotes.

  ![Markdown in the composer](media/feature-markdown.png)

- **Blocks:** commands, skills, files and folders picked from the / and @ lists become highlighted blocks. The agent gets the same text as before.

  ![A skill picked from the / list as a block](media/feature-blocks-skill.png)

  ![A file picked from the @ list as a block](media/feature-blocks-file.png)

- **Prompt suggestions:** turns on Claude Code's own prompt suggestions, the same feature the Claude Code CLI shows in the terminal. After a turn, Claude Code suggests your next message; press Tab in the empty composer to use it.

  ![A prompt suggestion](media/feature-suggestions.png)

## Running commands

- **Run in terminal:** a button under each `bash`, `sh`, `shell` or `zsh` code block of a finished agent reply. A click opens a terminal beside the chat and runs that block in the chat's workspace. It has its own switch.

## Creating a workspace

- **Host first:** in **New workspace**, choose the host before the project, since it decides which projects are available.

  ![Choosing the host before the project](media/feature-host-first.png)

## Settings

- **One switch per feature:** every feature has its own switch in **Settings → Plugins → Smooth Chat**. Keep the ones you use and turn the rest off. All start on except Prompt suggestions. A switch is kept per app: each browser, desktop window and phone has its own.

  ![Settings, Plugins, Smooth Chat](media/settings.png)

## Install

Install once on a host and every app connected to it gets Smooth Chat: desktop, web and phone.

```sh
paseo plugin install git:joaorrios/paseo-plugins:plugins/smooth-chat
```

Then reload the window. The host needs Git, Node.js 22.13 or later and npm. Update with `paseo plugin update smooth-chat --yes`. Some features turn off on Paseo builds the plugin does not recognize yet.

As an alternative, the [releases page](https://github.com/joaorrios/paseo-plugins/releases) has a ZIP for macOS: extract it and open `Instalar.command` with Paseo running. A ZIP install does not update by itself, so the Git install above is the one to use.

## Data and limits

- **Stored on the host:** comments in the plugin's settings on the chat's host; records of sent comments are removed after 30 days, while their text stays in the message. Context answers, up to 200 per chat, in the plugin's data folder.
- **Context:** Claude Haiku 5.5 by default (about US$ 0.004 a use); Claude Sonnet 5.5 or the chat's own model in settings. When you ask for Context, the excerpt and the chat's history around it (up to about 70,000 characters) go to that model's provider: Anthropic by default, or the chat's provider with the chat's own model.
- **Files:** the Library previews a file only where Paseo itself would open it for the chat: its workspace, Paseo's worktrees and the folders of pasted images and attachments. Images outside those folders show by name, without a preview.
- **GitHub previews:** use the host's signed-in `gh`, or GitHub's public API without it.
- **Prompt suggestions:** Claude Code only, on macOS and Linux hosts. Turning it on points the host's Claude command at a small launcher named `claude` that adds `--prompt-suggestions`, so Paseo still shows Claude's usage. Turning it off, or disabling or removing the plugin, gives the previous command back; to undo it by hand, remove `agents.providers.claude.command` from the host's Paseo `config.json`.
- **Run in terminal:** runs a block only when you click, on the chat's host, as your user there; macOS and Linux hosts, Paseo 0.16 or later.
- **Android:** no Markdown composer, Context, iframe annotation or Run in terminal.
- **iPhone:** not tested yet.

Full details: [OVERVIEW.md](OVERVIEW.md) ([Português](OVERVIEW.pt-BR.md), [简体中文](OVERVIEW.zh-CN.md)).

## License

MIT. Parts adapted from Paseo stay under Apache-2.0; both texts are in [LICENSE](LICENSE).
