# Smooth plugins for Paseo

Plugins that fit into [Paseo](https://paseo.sh) as if they were built in.

## Smooth Chat

[![Smooth Chat preview video](plugins/smooth-chat/media/poster.png)](https://cdn.jsdelivr.net/gh/joaorrios/paseo-plugins@smooth-chat-v1.0.0/plugins/smooth-chat/media/preview.mp4)

**Comment on any excerpt. Write in Markdown. Preview every mention.**

- **Comments on passages:** select text in a reply, press ⌘L, add a note; it goes in your next message beside its quote.
- **Context:** ⌥⌘L explains what a passage refers to, with links to the messages it comes from.
- **Markdown and blocks:** lists, bold, code and links as you type; commands, skills and files as highlighted blocks.
- **Prompt suggestions:** Claude Code proposes your next message; Tab uses it.
- **Mention previews and Library:** pull requests, issues and code on hover; the chat's media, documents and links in one tab.

```sh
paseo plugin install git:joaorrios/paseo-plugins:plugins/smooth-chat
```

[Every feature, with screenshots](plugins/smooth-chat/README.md)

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
