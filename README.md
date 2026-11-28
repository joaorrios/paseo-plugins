# Smooth plugins for Paseo

Plugins for [Paseo](https://paseo.sh) that keep the chat calm and clear. Each plugin installs on its own; more join as each one is ready.

## Smooth Chat

**Comment on any passage, see what it means, write in Markdown, right in the Paseo chat.**

![Smooth Chat](plugins/smooth-chat/media/thumbnail.png)

Smooth Chat turns a long agent reply into something you can answer point by point: select a passage, add a note, and it travels in your next message as a numbered block beside the quote.

- **Answering a long reply?** Select any passage and press ⌘L. Each comment gets a number in the text and a chip in the composer, and goes in the message as quote plus note.
- **Lost in a long chat?** Select a passage and press ⌥⌘L. A card explains what it refers to, with numbers that jump to the messages it comes from.
- **Writing long prompts in a plain box?** The composer formats Markdown as you type, with floating controls and list shortcuts.
- **Is `cart.ts:40` the line you think?** Hover a file or GitHub link in a message for a preview: code around the line, an image, or a pull request with its state.
- **Reviewing from your phone?** On Android the Comment pill splits the last reply into passages; tap one, write, attach.

![The chat with two comments](plugins/smooth-chat/media/hero.png)

### Get started

In Paseo, open **Settings → Plugins** and install from Git, or run on the host:

```sh
paseo plugin install git:joaorrios/paseo-plugins:plugins/smooth-chat
```

Then reload the window. The host needs Git, Node.js 22.13 or later and npm: the install runs `npm ci --ignore-scripts` from the lockfile and builds the plugin. Each feature has its own switch in **Settings → Plugins → Smooth Chat**.

Coming from Chat Plus (`session-comments`)? Turn it off first (`paseo plugin disable session-comments`), install, reload. Your comments, drafts and settings come along, and the old data stays as a way back.

A ready ZIP for macOS is on the [releases page](https://github.com/joaorrios/paseo-plugins/releases): extract it and open `Instalar.command` with Paseo running.

### Comments on passages

![Commenting on a passage](plugins/smooth-chat/media/comments.png)

### Context

![The Context card](plugins/smooth-chat/media/context.png)

### Markdown in the composer

![Markdown in the composer](plugins/smooth-chat/media/markdown.png)

### Mention previews and Library

![A mention preview](plugins/smooth-chat/media/previews.png)

![The Library panel](plugins/smooth-chat/media/library.png)

See [plugins/smooth-chat/OVERVIEW.md](plugins/smooth-chat/OVERVIEW.md) for every feature, what it stores and its limits ([Português](plugins/smooth-chat/OVERVIEW.pt-BR.md), [简体中文](plugins/smooth-chat/OVERVIEW.zh-CN.md)).

## Development

```sh
npm ci --ignore-scripts
npm --prefix plugins/smooth-chat ci --ignore-scripts
npm run typecheck && npm test && npm run lint && npm run check:i18n
npm run package
```

`npm run package` writes the ready ZIP to `plugins/smooth-chat/dist/`. Plugins run trusted code on the host and in the app.

## License

MIT. Parts adapted from Paseo stay under Apache-2.0; both texts are in [LICENSE](LICENSE).
