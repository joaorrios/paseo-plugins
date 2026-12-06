import { build } from "esbuild";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { readFile, readdir, writeFile, stat } from "node:fs/promises";

const root = fileURLToPath(new URL("../", import.meta.url));
const result = await build({
  metafile: true,
  absWorkingDir: root,
  entryPoints: ["client/main.web.tsx"],
  outfile: "client/addon.cjs",
  write: false,
  bundle: true,
  platform: "browser",
  format: "cjs",
  target: "es2022",
  external: [
    "react",
    "react/jsx-runtime",
    "react-native",
    "@getpaseo/plugin",
    "@getpaseo/plugin/client",
    "zod",
  ],
  alias: {
    punycode: "punycode/",
    // The browser already knows the HTML5 entity table; see client/html-entities.web.cjs.
    // prosemirror-markdown brings its own markdown-it 14 only for its default parser, whose
    // token table is all the editor reads; one copy (10, pinned) is enough.
    "markdown-it": "./node_modules/markdown-it/index.js",
    "entities/lib/maps/entities.json": "./client/html-entities.web.cjs",
  },
  banner: { js: "/* eslint-disable -- Generated bundle; lint the TypeScript sources. */" },
  footer: { js: "module.exports = module.exports.default;" },
  minify: true,
  legalComments: "eof",
  logLevel: "info",
});

// The mobile app's Hermes rejects class syntax anywhere in a plugin bundle, so the web editor
// ships as a string that `index.client.tsx` evaluates only on the web.
await writeFile(
  path.join(root, "client/addon.cjs"),
  `module.exports = ${JSON.stringify(result.outputFiles[0].text)};\n`,
);

// Keep the notices for every package whose code is included in the ready-to-install bundle.
const packages = new Set();
for (const input of Object.keys(result.metafile.inputs)) {
  let directory = path.dirname(path.resolve(root, input));
  while (directory !== path.dirname(directory)) {
    try {
      await stat(path.join(directory, "package.json"));
      packages.add(directory);
      break;
    } catch {
      directory = path.dirname(directory);
    }
  }
}
const notices = [
  "Includes code adapted from getpaseo/paseo, licensed under Apache-2.0. See LICENSE.\n",
  `Lucide icon data — ISC\n${await readFile(path.join(root, "client/lucide.LICENSE"), "utf8")}`,
];
for (const directory of [...packages].sort()) {
  if (directory === root.replace(/\/$/, "")) continue;
  const pkg = JSON.parse(await readFile(path.join(directory, "package.json"), "utf8"));
  const names = (await readdir(directory)).filter((name) =>
    /^(licen[cs]e|notice|copying)(?:[-.].*)?$/i.test(name),
  );
  for (const name of names)
    notices.push(
      `${pkg.name}@${pkg.version} — ${name}\n${await readFile(path.join(directory, name), "utf8")}`,
    );
}
await writeFile(path.join(root, "THIRD_PARTY_NOTICES.txt"), notices.join("\n\n"));
