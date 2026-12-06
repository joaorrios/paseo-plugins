import assert from "node:assert/strict";
import { test } from "node:test";
import {
  EDGE_MARKER_SIZE,
  layoutMarkers,
  MARKER_SIZE,
  type MarkerInput,
} from "../client/marker-layout";

// A desktop pane: the reply column ends at 800, the pane at 1000.
const CLIP = { top: 50, bottom: 850, left: 40, right: 1000 };
const LINE = 24;

function marker(key: string, number: number, lineTop: number, columnRight = 800): MarkerInput {
  return { key, number, line: { top: lineTop, height: LINE }, column: { right: columnRight } };
}

function textOverlap(place: { left: number; top: number; size: number }, columnRight: number) {
  return place.left < columnRight;
}

test("a passage in a long reply gets its number in the margin, level with its line", () => {
  const place = layoutMarkers([marker("a", 1, 400)], CLIP).get("a")!;
  assert.equal(place.mode, "margin");
  assert.equal(place.left, 808, "just past the reply column");
  assert.equal(place.top + place.size / 2, 400 + LINE / 2, "centered on the passage's line");
  assert.equal(textOverlap(place, 800), false, "never over the reply's text");
});

test("a short line and a passage at the end of a line both land in the same margin", () => {
  // The line box of a short line ends early; one ending at the column edge ends at 800. The
  // number follows the column, not the line's end, so neither moves it or covers text.
  const places = layoutMarkers([marker("short", 1, 200), marker("end", 2, 300)], CLIP);
  assert.equal(places.get("short")!.left, places.get("end")!.left);
  assert.ok(places.get("end")!.top > places.get("short")!.top);
});

test("two comments on one line sit side by side, in order, without touching", () => {
  const places = layoutMarkers([marker("b", 2, 400), marker("a", 1, 400)], CLIP);
  const first = places.get("a")!;
  const second = places.get("b")!;
  assert.equal(first.top, second.top, "same line");
  assert.ok(second.left >= first.left + MARKER_SIZE, "number 2 to the right of number 1");
});

test("numbers that do not fit the margin side by side go to the next row", () => {
  const narrow = { ...CLIP, right: 800 + 8 + MARKER_SIZE + 10 };
  const places = layoutMarkers([marker("a", 1, 400), marker("b", 2, 400)], narrow);
  assert.equal(places.get("a")!.left, places.get("b")!.left);
  assert.ok(places.get("b")!.top >= places.get("a")!.top + MARKER_SIZE);
});

test("comments on neighbouring lines keep one column", () => {
  const places = layoutMarkers([marker("a", 1, 400), marker("b", 2, 400 + LINE - 2)], CLIP);
  assert.equal(places.get("a")!.left, places.get("b")!.left);
});

test("without a margin (a phone), a smaller number sits at the pane's edge", () => {
  const phone = { top: 50, bottom: 850, left: 0, right: 390 };
  const place = layoutMarkers([marker("a", 1, 400, 380)], phone).get("a")!;
  assert.equal(place.mode, "edge");
  assert.equal(place.size, EDGE_MARKER_SIZE);
  assert.equal(place.left + place.size, 390);
});

test("a passage on the top line stays inside the pane", () => {
  const place = layoutMarkers([marker("a", 1, 40)], CLIP).get("a")!;
  assert.ok(place.top >= CLIP.top);
});
