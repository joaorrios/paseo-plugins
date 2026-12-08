// Runs the run-time module search of Composer Plus and host-tabs on Paseo web bundles and
// compares it with the approved tables. Usage:
//   node scripts/check-module-discovery.mjs /Applications/Paseo.app/.../index-<hash>.js ...
// For a bundle in the tables, every ID must match; for a new one, it prints what was found.
import { build } from "esbuild";
import { createHash } from "node:crypto";
import { readFile, rm, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const files = process.argv.slice(2);
if (files.length === 0) {
  process.stderr.write("Usage: node scripts/check-module-discovery.mjs <bundle.js>...\n");
  process.exit(1);
}

const entry = `
export { findModuleIds as rootFind } from "./plugins/smooth-chat/client/module-discovery";
export { findModuleIds as tabsFind } from "./plugins/host-tabs/client/module-discovery";
export {
  INPUT_MARKED_SPEC,
  MODULE_IDS,
  MODULE_SPECS,
  OPTIONAL_MODULE_SPECS,
} from "./plugins/smooth-chat/client/host-contracts";
export { RELEASES } from "./plugins/smooth-chat/client/compatibility";
export { RELEASES as TAB_RELEASES } from "./plugins/host-tabs/client/compatibility.web";
`;
const result = await build({
  stdin: { contents: entry, resolveDir: root, loader: "ts" },
  bundle: true,
  write: false,
  format: "esm",
  platform: "node",
  external: ["react", "react-native", "@getpaseo/*"],
  logLevel: "error",
});
// A file in the repo, not a data: URL, so the externals resolve from its node_modules.
const bundled = new URL(`../.check-module-discovery-${process.pid}.mjs`, import.meta.url);
await writeFile(bundled, result.outputFiles[0].text);
let lib;
try {
  lib = await import(bundled.href);
} finally {
  await rm(bundled, { force: true });
}

let failed = false;
for (const file of files) {
  const bytes = await readFile(file);
  const hash = createHash("sha256").update(bytes).digest("hex");
  const source = bytes.toString("utf8");
  const required =
    lib.rootFind(source, lib.MODULE_SPECS) ??
    lib.rootFind(source, { ...lib.MODULE_SPECS, input: lib.INPUT_MARKED_SPEC });
  const found = required && { ...required };
  for (const [key, spec] of Object.entries(lib.OPTIONAL_MODULE_SPECS))
    if (found) Object.assign(found, lib.rootFind(source, { [key]: spec }));
  const tabs = lib.tabsFind(source, { sidebarViewStore: { exports: ["useSidebarViewStore"] } });
  const version = lib.RELEASES[hash];
  const expected = version ? lib.MODULE_IDS[version] : null;
  const expectedTabs = lib.TAB_RELEASES[hash]?.sidebarViewStore ?? null;
  const ok =
    found !== null &&
    tabs !== null &&
    (!expected || JSON.stringify(found) === JSON.stringify(expected)) &&
    (expectedTabs === null || tabs.sidebarViewStore === expectedTabs);
  failed ||= !ok;
  process.stdout.write(
    `${ok ? "ok" : "FAIL"} ${version ?? "unknown build"} ${hash}\n` +
      `  Composer Plus: ${JSON.stringify(found)}${expected ? ` (table ${JSON.stringify(expected)})` : ""}\n` +
      `  host-tabs: ${JSON.stringify(tabs)}${expectedTabs === null ? "" : ` (table ${expectedTabs})`}\n`,
  );
}
process.exitCode = failed ? 1 : 0;
