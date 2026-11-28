import { mkdir, readFile, rm, cp, writeFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = fileURLToPath(new URL("../", import.meta.url));
const pkg = JSON.parse(await readFile(path.join(root, "package.json"), "utf8"));
const dist = path.join(root, "dist");
const directory = path.join(dist, "smooth-chat");
await rm(directory, { recursive: true, force: true });
await mkdir(directory, { recursive: true });
const files = [
  "paseo-plugin.json",
  "package.json",
  "index.client.tsx",
  "index.server.ts",
  "client/addon.cjs",
  "client/addon.d.cts",
  "client/sent-comments.tsx",
  "client/features.ts",
  "client/legacy-storage.ts",
  "client/settings.tsx",
  "client/picker-order.native.ts",
  "client/library.tsx",
  "client/attachment-separator.ts",
  "client/composers.ts",
  "client/labels.web.ts",
  "client/native/app.ts",
  "client/native/comment-menu.ts",
  "client/native/comment-pills.ts",
  "client/native/comment-sheet.tsx",
  "client/native/library-bridge.ts",
  "client/native/modules.ts",
  "client/native/official.ts",
  "client/native/mentions.tsx",
  "client/native/mention-patches.ts",
  "client/mention-format.ts",
  "client/mention-highlight.ts",
  "client/kit/controls.tsx",
  "client/kit/features.tsx",
  "client/kit/index.ts",
  "client/kit/layout.tsx",
  "client/kit/store.ts",
  "client/kit/theme.tsx",
  "client/kit/tokens.ts",
  "shared/comments.ts",
  "shared/i18n.ts",
  "shared/library.ts",
  "shared/replies.ts",
  "shared/prompt-suggestions.ts",
  "shared/mentions.ts",
  "shared/chips.ts",
  "shared/context.ts",
  "server/comment-store.ts",
  "server/library.ts",
  "server/replies.ts",
  "server/claude-tap.ts",
  "server/prompt-suggestions.ts",
  "server/mentions.ts",
  "server/context.ts",
  "server/legacy.ts",
  "OVERVIEW.md",
  "OVERVIEW.pt-BR.md",
  "OVERVIEW.zh-CN.md",
  "LICENSE",
  "THIRD_PARTY_NOTICES.txt",
  "media/icon.png",
];
const hashes = {};
for (const file of files) {
  // The license lives once, at the repository root.
  const source = file === "LICENSE" ? path.join(root, "../../LICENSE") : path.join(root, file);
  const target = path.join(directory, file);
  await mkdir(path.dirname(target), { recursive: true });
  await cp(source, target);
  // Git preparation is unnecessary in the self-contained ready archive, and the
  // screenshots are for the registry, which reads them from the Git commit.
  if (file === "paseo-plugin.json") {
    const manifest = JSON.parse(await readFile(target, "utf8"));
    delete manifest.build;
    delete manifest.media;
    await writeFile(target, JSON.stringify(manifest, null, 2) + "\n");
  }
  hashes[file] = createHash("sha256")
    .update(await readFile(target))
    .digest("hex");
}
await writeFile(
  path.join(dist, "manifest.json"),
  JSON.stringify({ version: pkg.version, files: hashes }, null, 2) + "\n",
);
const archive = path.join(dist, `paseo-smooth-chat-${pkg.version}.zip`);
const installer = path.join(dist, "Instalar.command");
await writeFile(installer, await readFile(path.join(root, "scripts/installer.command")), {
  mode: 0o755,
});
await rm(archive, { force: true });
execFileSync("zip", ["-q", "-r", archive, "smooth-chat", "Instalar.command"], { cwd: dist });
process.stdout.write(`${archive}\n`);
