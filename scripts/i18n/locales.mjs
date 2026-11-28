// Loads each plugin's locale tables, whatever shape its i18n file has, by bundling
// the file with esbuild and reading the tables named in `sources` below.
// SDK and React Native imports are stubbed, so only the tables are evaluated.
import { build } from "esbuild";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

export const root = fileURLToPath(new URL("../../", import.meta.url));
export const LOCALES = ["en", "pt-BR", "zh-CN"];

const own = '{ en, "pt-BR": ptBR, ...(typeof zhCN === "undefined" ? {} : { "zh-CN": zhCN }) }';
const sdk = "messages.resources";

/** One entry per plugin with UI text. `tables` is evaluated inside the i18n module. */
const allSources = [
  {
    plugin: "Smooth Chat",
    id: "smooth-chat",
    file: "plugins/smooth-chat/shared/i18n.ts",
    tables: own,
  },
  {
    plugin: "Sidebar Plus",
    id: "host-tabs",
    file: "plugins/host-tabs/client/i18n.ts",
    tables: '{ en, "pt-BR": pt, ...(typeof zhCN === "undefined" ? {} : { "zh-CN": zhCN }) }',
  },
  {
    plugin: "Side Chat Plus",
    id: "side-chat-plus",
    file: "plugins/side-chat-plus/shared/i18n.ts",
    tables: own,
  },
  {
    plugin: "Media Plus",
    id: "media-viewer",
    file: "plugins/media-viewer/shared/i18n.ts",
    tables: own,
  },
  {
    plugin: "Hosts Plus",
    id: "hosts-manager",
    file: "plugins/hosts-manager/client/i18n.ts",
    tables: sdk,
  },
  {
    plugin: "Storage Plus",
    id: "storage-cleanup",
    file: "plugins/storage-cleanup/client/i18n.ts",
    tables: sdk,
  },
  {
    plugin: "Workspace Plus",
    id: "project-plus",
    file: "plugins/project-plus/shared/i18n.ts",
    tables: own,
  },
  {
    plugin: "Cloud Plus",
    id: "cloud-plus",
    file: "plugins/cloud-plus/client/i18n.ts",
    tables: sdk,
  },
];
/** Only plugins present in this tree (the public tree ships a subset). */
export const sources = allSources.filter((entry) => existsSync(path.join(root, entry.file)));

/** Plugins without a locale table today, and why. */
const allWithoutTables = [
  {
    plugin: "Markdown Plus",
    id: "markdown-editor",
    folder: "plugins/markdown-editor",
    note: "Portuguese strings are inline in client/panel.tsx and client/settings.tsx; move them to a table first",
  },
  {
    plugin: "Remote MCP Plus",
    id: "remote-mcp-plus",
    folder: "plugins/remote-mcp-plus",
    note: "server only; tool text is read by agents and stays English",
  },
  {
    plugin: "Claude Code Light",
    id: "paseo-theme-claude",
    folder: "plugins/claude-code-light",
    note: "theme; only the manifest name and description",
  },
];
export const withoutTables = allWithoutTables.filter((entry) =>
  existsSync(path.join(root, entry.folder, "paseo-plugin.json")),
);

const stubs = {
  name: "stubs",
  setup(b) {
    b.onResolve({ filter: /^(@getpaseo\/plugin(\/.*)?|react-native|react)$/ }, (args) => ({
      path: args.path,
      namespace: "stub",
    }));
    b.onLoad({ filter: /.*/, namespace: "stub" }, () => ({
      contents:
        "export const defineTranslations = (x) => x; export const useTranslation = () => ({}); export const Platform = { OS: 'web' }; export default {};",
      loader: "js",
    }));
  },
};

/** The plugin folder (where paseo-plugin.json lives) of a source entry. */
export const folderOf = (entry) =>
  entry.folder ??
  (entry.file.startsWith("plugins/") ? entry.file.split("/").slice(0, 2).join("/") : ".");

/** Flattens nested tables to dot keys: { a: { b: "x" } } becomes { "a.b": "x" }. */
export function flatten(table, prefix = "", out = {}) {
  for (const [key, value] of Object.entries(table ?? {})) {
    const name = prefix ? `${prefix}.${key}` : key;
    if (value && typeof value === "object") flatten(value, name, out);
    else if (typeof value === "string") out[name] = value;
  }
  return out;
}

/** Bundles one TypeScript module with `footer` appended and returns its exports. */
export async function evaluate(
  file,
  footer,
  { resolveDir = path.dirname(file), plugins = [stubs] } = {},
) {
  const source = await readFile(file, "utf8");
  const result = await build({
    stdin: { contents: `${source}\n${footer}`, resolveDir, sourcefile: file, loader: "ts" },
    bundle: true,
    write: false,
    format: "esm",
    platform: "node",
    logLevel: "silent",
    plugins,
  });
  const code = result.outputFiles[0].text;
  return import(`data:text/javascript;base64,${Buffer.from(code).toString("base64")}`);
}

/** Returns { [locale]: { key: text } } for one source entry. */
export async function loadTables(entry) {
  const file = path.join(root, entry.file);
  const module = await evaluate(file, `export const __tables = ${entry.tables};`);
  const tables = {};
  for (const [locale, table] of Object.entries(module.__tables)) tables[locale] = flatten(table);
  return tables;
}
