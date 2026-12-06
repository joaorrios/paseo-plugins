// Where each comment's number goes (docs/research/smooth-chat-comment-markers.md): in the margin
// right of the reply, level with the first line of its passage, as document editors place
// comments. It never covers the reply's text. Numbers that land on the same line sit side by
// side in the margin, in order; a margin too narrow for them (a phone) takes a smaller number at
// the pane's edge instead.

export interface Box {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

export interface MarkerInput {
  key: string;
  number: number;
  /** The first visible line box of the passage. */
  line: { top: number; height: number };
  /** The message the passage is in; the margin starts at its right edge. */
  column: { right: number };
}

export interface MarkerPlacement {
  left: number;
  top: number;
  size: number;
  /** "margin" beside the reply; "edge" when the margin is too narrow and the number shrinks. */
  mode: "margin" | "edge";
}

// No taller than a line of reply text, so numbers on neighbouring lines stay in one column.
export const MARKER_SIZE = 20;
export const EDGE_MARKER_SIZE = 16;
const OFFSET = 8;
/** Between numbers side by side; numbers on neighbouring lines may touch. */
const GAP = 4;

export function layoutMarkers(
  items: readonly MarkerInput[],
  clip: Box,
): Map<string, MarkerPlacement> {
  const result = new Map<string, MarkerPlacement>();
  const placed: { left: number; top: number; size: number }[] = [];
  const overlaps = (left: number, top: number, size: number) =>
    placed.some(
      (other) =>
        left < other.left + other.size + GAP &&
        other.left < left + size + GAP &&
        top < other.top + other.size &&
        other.top < top + size,
    );
  for (const item of [...items].sort((first, second) => first.number - second.number)) {
    const marginLeft = item.column.right + OFFSET;
    const fitsMargin = marginLeft + MARKER_SIZE <= clip.right;
    const size = fitsMargin ? MARKER_SIZE : EDGE_MARKER_SIZE;
    const start = fitsMargin ? marginLeft : clip.right - size;
    const clampTop = (top: number) => Math.max(clip.top, Math.min(top, clip.bottom - size));
    let left = start;
    let top = clampTop(item.line.top + (item.line.height - size) / 2);
    // Side by side along the line while the margin has room, then the next row down.
    for (let attempt = 0; attempt <= items.length && overlaps(left, top, size); attempt++) {
      const next = left + size + GAP;
      if (fitsMargin && next + size <= clip.right) left = next;
      else {
        left = start;
        top = clampTop(top + size);
      }
    }
    placed.push({ left, top, size });
    result.set(item.key, { left, top, size, mode: fitsMargin ? "margin" : "edge" });
  }
  return result;
}
