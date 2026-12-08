import assert from "node:assert/strict";
import { copyFile, mkdir, mkdtemp, rm, stat, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { libraryThumbnail, listLibrary } from "../server/library";
import { thumbnailSize } from "../shared/library";
import { samplePngPath } from "./sample-image";

// A 1400 px wide PNG made for the test.
const SOURCE = samplePngPath();

/** A host whose session wrote `named` in `cwd`, and whose replies named `said`. */
function fakePaseo(cwd: string, named: string, said: string[] = []) {
  const page = {
    epoch: "e1",
    entries: [
      {
        seqStart: 1,
        timestamp: "2026-11-13T12:00:00.000Z",
        item: { type: "tool_call", detail: { type: "write", filePath: named } },
      },
      ...said.map((text, index) => ({
        seqStart: index + 2,
        timestamp: "2026-11-13T12:00:00.000Z",
        item: { type: "assistant_message", text: `See ${text} for it.` },
      })),
    ],
    startCursor: { epoch: "e1", seq: 1 },
    endCursor: { epoch: "e1", seq: 1 },
    hasOlder: false,
    hasNewer: false,
    agent: { cwd },
  };
  return { agents: { ref: () => ({ timeline: { refetch: async () => page } }) } } as never;
}

test("thumbnail sizes: the smallest standard size that covers the request", () => {
  assert.equal(thumbnailSize(undefined), 192);
  assert.equal(thumbnailSize(64), 64);
  assert.equal(thumbnailSize(184), 192);
  assert.equal(thumbnailSize(276), 288);
  assert.equal(thumbnailSize(2000), 720);
});

test("a named image comes back scaled down; other files do not come back", async () => {
  const folder = await mkdtemp(path.join(tmpdir(), "library-thumb-test-"));
  try {
    const shot = path.join(folder, "shot.png");
    const other = path.join(folder, "other.png");
    await copyFile(SOURCE, shot);
    await copyFile(SOURCE, other);
    const paseo = fakePaseo(folder, "shot.png");
    const uri = await libraryThumbnail(paseo, "agent-thumb", shot, 184);
    assert.ok(uri?.startsWith("data:image/"), String(uri));
    if (!uri) return;
    const bytes = Buffer.from(uri.split(",")[1]!, "base64").length;
    if (process.platform === "darwin") {
      // Scaled to 192 px by sips: a few dozen KB instead of the whole file.
      assert.ok(bytes < (await stat(SOURCE)).size / 4, `thumbnail of ${bytes} bytes`);
      assert.equal(await libraryThumbnail(paseo, "agent-thumb", shot, 184), uri);
      // The first pass is a few KB.
      const preview = await libraryThumbnail(paseo, "agent-thumb", shot, 64);
      assert.ok(
        preview && preview.length < uri.length && preview.length < 16_000,
        `preview of ${preview?.length} chars, thumbnail of ${uri.length}`,
      );
    }
    assert.equal(await libraryThumbnail(paseo, "agent-thumb", other, 184), null);
    assert.equal(await libraryThumbnail(paseo, "agent-thumb", path.join(folder, "a.txt")), null);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});

test("only images inside the workspace come back, whatever the chat names", async () => {
  const base = await mkdtemp(path.join(tmpdir(), "library-scope-test-"));
  const home = process.env.HOME;
  const paseoHome = process.env.PASEO_HOME;
  try {
    const workspace = path.join(base, "workspace");
    const outside = path.join(base, "outside");
    const fakeHome = path.join(base, "home");
    const paseoDir = path.join(fakeHome, ".paseo");
    const attachments = path.join(paseoDir, "paseo-attachments", "a1");
    await Promise.all(
      [workspace, outside, attachments].map((folder) => mkdir(folder, { recursive: true })),
    );
    process.env.HOME = fakeHome;
    process.env.PASEO_HOME = paseoDir;
    const inner = path.join(workspace, "inner.png");
    const secret = path.join(outside, "secret.png");
    const homeShot = path.join(fakeHome, "home.png");
    const pasted = path.join(attachments, "pasted.png");
    const daemonImage = path.join(paseoDir, "state.png");
    await Promise.all(
      [inner, secret, homeShot, pasted, daemonImage].map((file) => copyFile(SOURCE, file)),
    );
    // A link inside the workspace that points out of it.
    const escape = path.join(workspace, "escape.png");
    await symlink(secret, escape);
    const paseo = fakePaseo(workspace, "inner.png", [
      secret,
      "~/home.png",
      "escape.png",
      "../outside/secret.png",
      pasted,
      daemonImage,
    ]);
    const agent = "agent-scope";
    const uri = await libraryThumbnail(paseo, agent, inner, 64);
    assert.ok(uri?.startsWith("data:image/"), "the image inside the workspace");
    assert.equal(await libraryThumbnail(paseo, agent, secret, 64), null, "absolute path outside");
    assert.equal(await libraryThumbnail(paseo, agent, homeShot, 64), null, "a ~/ path");
    assert.equal(await libraryThumbnail(paseo, agent, escape, 64), null, "a symlink out");
    assert.equal(
      await libraryThumbnail(paseo, agent, path.join(workspace, "../outside/secret.png"), 64),
      null,
      "a .. traversal",
    );
    assert.equal(
      await libraryThumbnail(paseo, agent, path.join(outside, "secret.png"), 64),
      null,
      "the resolved traversal",
    );
    assert.ok(
      (await libraryThumbnail(paseo, agent, pasted, 64))?.startsWith("data:image/"),
      "an image pasted into the chat (Paseo's attachments folder)",
    );
    assert.equal(await libraryThumbnail(paseo, agent, daemonImage, 64), null, "other daemon state");
    // The Library still lists a file outside the workspace by name, only without a preview.
    const { items } = await listLibrary(paseo, agent);
    const names = items.map((item) => item.name);
    for (const name of ["inner.png", "secret.png"])
      assert.ok(names.includes(name), `${name} in ${names.join(", ")}`);
  } finally {
    if (home === undefined) delete process.env.HOME;
    else process.env.HOME = home;
    if (paseoHome === undefined) delete process.env.PASEO_HOME;
    else process.env.PASEO_HOME = paseoHome;
    await rm(base, { recursive: true, force: true });
  }
});
