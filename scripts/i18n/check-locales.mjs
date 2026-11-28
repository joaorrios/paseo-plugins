#!/usr/bin/env node
// Locale parity: every locale table a plugin ships has every English key, no
// extra keys, and the same placeholders ({{count}}, {name}). A locale the plugin
// does not ship yet (zh-CN today) is listed as missing, not failed.
//
//   node scripts/i18n/check-locales.mjs
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { LOCALES, folderOf, loadTables, root, sources, withoutTables } from "./locales.mjs";

const placeholders = (text) =>
  [...text.matchAll(/\{\{?\s*([\w.]+)\s*\}?\}/g)]
    .map((m) => m[1])
    .sort()
    .join(",");

let failures = 0;
const rows = [];
for (const entry of sources) {
  let tables;
  try {
    tables = await loadTables(entry);
  } catch (error) {
    failures += 1;
    console.error(`${entry.plugin}: could not load ${entry.file}: ${error.message}`);
    continue;
  }
  const en = tables.en;
  const keys = Object.keys(en);
  const row = { plugin: entry.plugin, en: keys.length };
  for (const locale of LOCALES.slice(1)) {
    const table = tables[locale];
    if (!table) {
      row[locale] = "not shipped";
      continue;
    }
    const problems = [];
    for (const key of keys) {
      if (!(key in table)) problems.push(`missing ${key}`);
      else if (placeholders(en[key]) !== placeholders(table[key]))
        problems.push(`placeholders differ in ${key}`);
    }
    for (const key of Object.keys(table)) if (!(key in en)) problems.push(`extra ${key}`);
    row[locale] = problems.length ? `${problems.length} problems` : "ok";
    for (const problem of problems) console.error(`${entry.plugin} ${locale}: ${problem}`);
    failures += problems.length;
  }
  rows.push(row);
}

console.table(rows);
for (const { plugin, note } of withoutTables) console.log(`${plugin}: no locale table (${note})`);

// Listing texts: manifest name and description translations, and OVERVIEW.<tag>.md files.
const listing = [];
for (const entry of [...sources, ...withoutTables]) {
  const folder = path.join(root, folderOf(entry));
  const manifest = JSON.parse(await readFile(path.join(folder, "paseo-plugin.json"), "utf8"));
  const row = { plugin: entry.plugin };
  for (const locale of LOCALES.slice(1)) {
    const name = manifest.translations?.[locale] ? "manifest" : "-";
    const overview = existsSync(path.join(folder, `OVERVIEW.${locale}.md`)) ? "overview" : "-";
    row[locale] = `${name} / ${overview}`;
  }
  listing.push(row);
}
console.log("Listing translations (paseo-plugin.json translations / OVERVIEW.<tag>.md):");
console.table(listing);
process.exit(failures ? 1 : 0);
