import assert from "node:assert/strict";
import { test } from "node:test";
import { chipSubtitle } from "../shared/chips";
import {
  appendComments,
  blockFile,
  commentBlock,
  CommentSchema,
  splitComments,
} from "../shared/comments";

const onFile = { quote: "first line\nsecond line", comment: "Too long?", file: "docs/plan.md" };

test("a comment on a file names the file between the quote and the note", () => {
  assert.equal(
    commentBlock(1, onFile),
    "## Comment 1\n\n### Selected text\n\n> first line\n> second line\n\n### File\n\ndocs/plan.md\n\n### User comment\n\nToo long?",
  );
});

test("a sent message gives back the file, the quote and the comment", () => {
  const text = appendComments("Look at these", [onFile, { quote: "chat", comment: "ok" }]);
  assert.deepEqual(splitComments(text), {
    text: "Look at these",
    comments: [onFile, { quote: "chat", comment: "ok" }],
  });
});

test("a quote line that reads like the file heading stays in the quote", () => {
  const tricky = { quote: "### File\n\nnot a file", comment: "hm" };
  assert.deepEqual(splitComments(appendComments("", [tricky]))?.comments, [tricky]);
});

test("the pill's text tells which file it came from", () => {
  assert.equal(blockFile(commentBlock(1, onFile)), "docs/plan.md");
  assert.equal(blockFile(commentBlock(1, { quote: "q", comment: "c" })), undefined);
});

test("the chip's type line shows the file name before the quote", () => {
  assert.equal(chipSubtitle("Comment 1", "a  b", "docs/plan.md"), "Comment 1 · plan.md · “a b”");
});

test("records keep the file; older records without it still parse", () => {
  const base = {
    id: "c1",
    source: { serverId: "s", agentId: "a", messageId: "" },
    quote: "q",
    comment: "c",
    anchors: [],
  };
  assert.equal(CommentSchema.parse({ ...base, file: "a.md" }).file, "a.md");
  assert.equal(CommentSchema.parse(base).file, undefined);
});

test("the bridge is on the page while Chat Plus runs, and only its own copy is taken down", async () => {
  const { COMMENT_BRIDGE_KEY, exposeCommentBridge } = await import("../client/comment-bridge");
  const scope = globalThis as unknown as Record<symbol, unknown>;
  const first = { version: 1 as const, add: () => "c1" as const };
  const stopFirst = exposeCommentBridge(first);
  assert.equal(scope[COMMENT_BRIDGE_KEY], first);
  const second = { version: 1 as const, add: () => false as const };
  const stopSecond = exposeCommentBridge(second);
  stopFirst();
  assert.equal(scope[COMMENT_BRIDGE_KEY], second);
  stopSecond();
  assert.equal(scope[COMMENT_BRIDGE_KEY], undefined);
  // Markdown Plus looks for it under the same registry key.
  assert.equal(COMMENT_BRIDGE_KEY, Symbol.for("paseo-plugins.session-comments.comments"));
});
