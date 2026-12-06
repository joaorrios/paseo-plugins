# Paseo plugins

Each folder with a `paseo-plugin.json` is an independent Paseo plugin. Read its README before changing it. The plugin ID is a data contract: it stays fixed when the display name changes, since settings and stored data are keyed by it.

| Plugin      | ID            | Folder                |
| ----------- | ------------- | --------------------- |
| Smooth Chat | `smooth-chat` | `plugins/smooth-chat` |

## Paseo

- Keep the official Paseo intact: build these plugins and install them outside `Paseo.app`.
- Do not restart the Paseo daemon to test a plugin. Installing or reloading a plugin and reloading the window are enough.

## Checks

- After changing code, run `npm run typecheck` and `npm run lint`. Format and build through the npm scripts.
- Each plugin installs from its own folder, with its own dependencies and runtime entries. After a packaging change, run `npm run package`; the ZIP in `dist/` must install on a host without this tree.
- User-facing text lives in each plugin's locale tables (English, Brazilian Portuguese, Simplified Chinese). Text sent to agents stays English.
