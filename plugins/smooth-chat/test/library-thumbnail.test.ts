import assert from "node:assert/strict";
import { copyFile, mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { libraryThumbnail } from "../server/library";
import { thumbnailSize } from "../shared/library";
import { samplePngPath } from "./sample-image";

// A 1400 px wide PNG made for the test.
const SOURCE = samplePngPath();

/** A host whose session wrote `named` in `cwd`. */
function fakePaseo(cwd: string, named: string) {
  const page = {
    epoch: "e1",
    entries: [
      {
        seqStart: 1,
        timestamp: "2026-11-13T12:00:00.000Z",
        item: { type: "tool_call", detail: { type: "write", filePath: named } },
      },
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
