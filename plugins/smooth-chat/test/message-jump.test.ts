import assert from "node:assert/strict";
import { test } from "node:test";
import { loadedRanges } from "../client/host-contracts";
import { citedItemIds, holdsSeq, movedFrom, type TimelineItem } from "../client/message-jump.web";

const items: TimelineItem[] = [
  { id: "u1", kind: "user_message", seq: 10 },
  { id: "a1", kind: "assistant_message", seq: 11 },
  { id: "t1", kind: "tool_call", seq: 12 },
  { id: "th", kind: "thought", seq: 13 },
  { id: "a2", kind: "assistant_message", seq: 14 },
  { id: "u2", kind: "user_message", seq: 15 },
  { id: "a3", kind: "assistant_message", seq: 16 },
];

test("an agent citation takes the turn's replies from its seq on, up to the next sent message", () => {
  assert.deepEqual(citedItemIds(items, { seq: 11, role: "assistant" }), ["a1", "a2"]);
  assert.deepEqual(citedItemIds(items, { seq: 14, role: "assistant" }), ["a2"]);
  // A seq that names a step inside the turn starts at the next reply.
  assert.deepEqual(citedItemIds(items, { seq: 12, role: "assistant" }), ["a2"]);
});

test("a sent message is its own item, and only when that seq is loaded", () => {
  assert.deepEqual(citedItemIds(items, { seq: 15, role: "user" }), ["u2"]);
  assert.deepEqual(citedItemIds(items, { seq: 9, role: "user" }), []);
  assert.deepEqual(citedItemIds(items, { seq: 99, role: "assistant" }), []);
  assert.deepEqual(citedItemIds(items, { seq: null, role: "assistant" }), []);
});

test("a seq between two loaded parts is not held, even with items on both sides", () => {
  const ranges = loadedRanges({
    startSeq: 6662,
    endSeq: 7359,
    retainedRanges: [{ startSeq: 6570, endSeq: 6630 }],
  });
  assert.deepEqual(ranges, [
    [6662, 7359],
    [6570, 6630],
  ]);
  const loaded = { items: [{ id: "x", kind: "user_message", seq: 6600 }], ranges };
  assert.equal(holdsSeq(loaded, 6631), false);
  assert.equal(holdsSeq(loaded, 6630), true);
  assert.equal(holdsSeq(loaded, 6746), true);
});

test("without readable ranges, only a loaded item at that seq counts", () => {
  assert.equal(loadedRanges({ epoch: "e" }), null);
  assert.equal(loadedRanges({ startSeq: 1, endSeq: 2, retainedRanges: [{ startSeq: 3 }] }), null);
  const loaded = { items: items.slice(), ranges: null };
  assert.equal(holdsSeq(loaded, 15), true);
  assert.equal(holdsSeq(loaded, 17), false);
});

test("the chat moved only when its top row or its distance from the end changed by more than a few pixels", () => {
  const place = { rowId: "r1", offset: 10, fromEnd: 900 };
  assert.equal(movedFrom(place, { rowId: "r1", offset: 12, fromEnd: 902 }), false);
  assert.equal(movedFrom(place, { rowId: "r1", offset: -300, fromEnd: 600 }), true);
  assert.equal(movedFrom(place, { rowId: "r7", offset: 0, fromEnd: 600 }), true);
  assert.equal(
    movedFrom({ rowId: null, offset: 0, fromEnd: 900 }, { rowId: null, offset: 0, fromEnd: 901 }),
    false,
  );
  assert.equal(movedFrom(place, null), false);
});
