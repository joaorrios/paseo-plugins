import assert from "node:assert/strict";
import { test } from "node:test";
import { extract, group, pathsIn, urlsIn } from "../shared/library";

const at = "2026-11-09T12:00:00.000Z";
const entry = (seqStart: number, item: Record<string, unknown>) => ({
  seqStart,
  timestamp: at,
  item: item as { type: string },
});

test("urls drop trailing punctuation and keep balanced parentheses", () => {
  assert.deepEqual(urlsIn("see https://a.dev/x. and (https://b.dev/y) or https://w.org/A_(b)!"), [
    "https://a.dev/x",
    "https://b.dev/y",
    "https://w.org/A_(b)",
  ]);
});

test("paths need a folder, backticks or a Markdown link; words with dots are not paths", () => {
  assert.deepEqual(
    pathsIn(
      "Saved docs/qa/shot.png and ~/Movies/rec.mp4, see `notes.md` and [r](report.pdf). e.g. v1.2 example.com",
    ),
    ["docs/qa/shot.png", "~/Movies/rec.mp4", "notes.md", "report.pdf"],
  );
  assert.deepEqual(pathsIn("https://x.dev/a/b.png"), []);
});

test("sections, actions and one mention per entry with the strongest action", () => {
  const items = group(
    extract([
      entry(1, { type: "user_message", text: "Look at https://paseo.sh and docs/spec.md" }),
      entry(2, { type: "tool_call", detail: { type: "read", filePath: "/r/docs/spec.md" } }),
      entry(3, { type: "tool_call", detail: { type: "write", filePath: "/r/out/shot.png" } }),
      entry(4, {
        type: "tool_call",
        detail: { type: "shell", command: "ffmpeg -i a.mov out/clip.mp4", output: "" },
      }),
      entry(5, { type: "assistant_message", text: "Done: out/shot.png and `out/shot.png`" }),
      entry(6, { type: "tool_call", detail: { type: "fetch", url: "https://api.dev/v1" } }),
      entry(7, { type: "tool_call", agentMessage: { text: "see https://agent.dev" }, detail: {} }),
    ]),
    (found) => ({
      target: found.kind === "link" ? found.value : `/r/${found.value.replace(/^\/r\//, "")}`,
      name: found.value.split("/").pop()!,
      detail: "",
    }),
  );
  const byName = Object.fromEntries(items.map((item) => [item.name, item]));
  assert.equal(byName["spec.md"].section, "documents");
  // A tool read of a document is not a mention; the user's message is.
  assert.deepEqual(
    byName["spec.md"].mentions.map((m) => m.action),
    ["mentioned"],
  );
  assert.equal(byName["shot.png"].section, "media");
  assert.deepEqual(
    byName["shot.png"].mentions.map((m) => [m.seq, m.action]),
    [
      [3, "created"],
      [5, "mentioned"],
    ],
  );
  assert.equal(byName["clip.mp4"].kind, "video");
  assert.equal(byName["v1"].section, "links");
  assert.equal(byName["v1"].mentions[0].action, "fetched");
  assert.equal(byName["agent.dev"].mentions[0].role, "user");
  // Newest first.
  assert.equal(items[0].name, "agent.dev");
});
