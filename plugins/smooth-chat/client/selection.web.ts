import {
  HIDDEN_MESSAGE_CHROME,
  createAssistantRangeClipboardContent,
  getAssistantRangeParts,
} from "./selection-content.web";
import type { SessionComment } from "../shared/comments";

export type CommentSelection = Pick<SessionComment, "anchors" | "quote"> & {
  messageId: string;
  left: number;
  top: number;
  above: number;
};

export interface CommentSelectionCandidate {
  range: Range;
  messageId: string;
  left: number;
  top: number;
  above: number;
}

export function captureCommentCandidate(
  root: HTMLElement,
  selection: Selection | null,
): CommentSelectionCandidate | null {
  if (!selection || selection.rangeCount !== 1 || selection.isCollapsed) return null;
  return commentRangeCandidate(root, selection.getRangeAt(0).cloneRange());
}

const MESSAGE_SELECTOR = '[data-testid="assistant-message"], [data-testid="user-message"]';

const elementOf = (node: Node) => (node instanceof Element ? node : node.parentElement);

/** Whether a text node is part of what the user sees in a message, not our chrome. */
function isVisibleMessageText(node: Node): boolean {
  return !elementOf(node)?.closest(HIDDEN_MESSAGE_CHROME);
}

function visibleTextWalker(block: HTMLElement): TreeWalker {
  return document.createTreeWalker(block, NodeFilter.SHOW_TEXT, {
    acceptNode: (node) =>
      isVisibleMessageText(node) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT,
  });
}

/**
 * The text anchors are measured against. In an assistant message it is the whole
 * `textContent`; in a sent message it leaves out the hidden source and the comment list.
 */
export function blockText(block: HTMLElement): string {
  const walker = visibleTextWalker(block);
  let text = "";
  let node: Node | null;
  while ((node = walker.nextNode())) text += node.textContent ?? "";
  return text;
}

function rangeText(range: Range): string {
  const container = document.createElement("div");
  container.append(range.cloneContents());
  for (const chrome of container.querySelectorAll(HIDDEN_MESSAGE_CHROME)) chrome.remove();
  return container.textContent ?? "";
}

function normalizeCommentRange(root: HTMLElement, range: Range): Range | null {
  // A selection that starts or ends in the comment list is about the comments, not the text.
  if (!isVisibleMessageText(range.startContainer) || !isVisibleMessageText(range.endContainer))
    return null;
  const inMessage = (node: Node) => elementOf(node)?.closest(MESSAGE_SELECTOR);
  if (inMessage(range.startContainer) && inMessage(range.endContainer)) return range;
  // Whole-paragraph selection can anchor on the outer row rather than its text element.
  const parts: Range[] = [];
  for (const message of root.querySelectorAll(MESSAGE_SELECTOR)) {
    if (!range.intersectsNode(message)) continue;
    const part = document.createRange();
    part.selectNodeContents(message);
    if (part.compareBoundaryPoints(Range.START_TO_START, range) < 0)
      part.setStart(range.startContainer, range.startOffset);
    if (part.compareBoundaryPoints(Range.END_TO_END, range) > 0)
      part.setEnd(range.endContainer, range.endOffset);
    if (!part.collapsed && rangeText(part).trim()) parts.push(part);
  }
  const first = parts[0];
  const last = parts.at(-1);
  if (!first || !last) return null;
  const before = range.cloneRange();
  before.setEnd(first.startContainer, first.startOffset);
  const after = range.cloneRange();
  after.setStart(last.endContainer, last.endOffset);
  if (rangeText(before).trim() || rangeText(after).trim()) return null;
  const normalized = range.cloneRange();
  normalized.setStart(first.startContainer, first.startOffset);
  normalized.setEnd(last.endContainer, last.endOffset);
  return normalized;
}

function commentRangeCandidate(
  root: HTMLElement,
  selected: Range,
): CommentSelectionCandidate | null {
  if (
    !root.isConnected ||
    selected.collapsed ||
    !root.contains(selected.startContainer) ||
    !root.contains(selected.endContainer)
  )
    return null;
  const range = normalizeCommentRange(root, selected);
  if (!range) return null;
  const parts = getAssistantRangeParts(range, "transcript");
  const start = parts?.[0]?.message;
  const messageId = start?.closest<HTMLElement>("[data-message-id]")?.dataset.messageId;
  if (!messageId || !start) return null;
  const position = rangePopupPosition(range, start);
  return position ? { range, messageId, ...position } : null;
}

function rangePopupPosition(
  range: Range,
  start: Element,
): Pick<CommentSelectionCandidate, "left" | "top" | "above"> | null {
  const rect = range.getBoundingClientRect();
  const scroll = start.closest('[data-testid="agent-chat-scroll"]')?.getBoundingClientRect();
  const top = Math.max(0, scroll?.top ?? 0);
  const bottom = Math.min(window.innerHeight, scroll?.bottom ?? window.innerHeight);
  if (rect.bottom <= top || rect.top >= bottom || rect.right <= 0 || rect.left >= window.innerWidth)
    return null;
  return { left: rect.left, top: Math.min(rect.bottom, bottom), above: Math.max(rect.top, top) };
}

export function captureCommentSelection(
  root: HTMLElement,
  selection: Selection | null,
): CommentSelection | null {
  if (!selection || selection.rangeCount !== 1 || selection.isCollapsed) return null;
  return captureCommentRange(root, selection.getRangeAt(0));
}

// Paseo marks each transcript row with `data-history-row-id`. Plugins that draw several
// messages inside one row, like turn-digest, mark each of them with
// `data-comment-block-id` instead, since Paseo measures every element carrying the
// row attribute. A row that holds such blocks is anchored through them, never as a whole.
const BLOCK_SELECTOR = "[data-message-id][data-history-row-id], [data-comment-block-id]";

export function commentBlock(root: ParentNode, blockId: string): NodeListOf<HTMLElement> {
  const id = CSS.escape(blockId);
  return root.querySelectorAll<HTMLElement>(
    `[data-history-row-id="${id}"], [data-comment-block-id="${id}"]`,
  );
}

export function captureCommentRange(root: HTMLElement, range: Range): CommentSelection | null {
  const candidate = commentRangeCandidate(root, range);
  if (!candidate) return null;
  const quote =
    hostSelectionMarkdown(candidate.range) ??
    createAssistantRangeClipboardContent(candidate.range, "transcript")?.plainText;
  if (!quote) return null;
  const { messageId, left, top, above } = candidate;
  const anchors: SessionComment["anchors"] = [];
  for (const block of root.querySelectorAll<HTMLElement>(BLOCK_SELECTOR)) {
    if (block.querySelector("[data-comment-block-id]")) continue;
    const anchor = selectedBlockAnchor(block, candidate.range);
    if (anchor) anchors.push(anchor);
  }
  if (anchors.length === 0) return null;
  return { anchors, quote, messageId, left, top, above };
}

export function commentAnchorRange(
  root: HTMLElement,
  anchor: SessionComment["anchors"][number],
): Range | null {
  const block = commentBlock(root, anchor.blockId)[0];
  if (!block || blockText(block).slice(anchor.start, anchor.end) !== anchor.text) return null;
  const walker = visibleTextWalker(block);
  const range = document.createRange();
  let node: Node | null;
  let offset = 0;
  let hasStart = false;
  while ((node = walker.nextNode())) {
    const length = node.textContent?.length ?? 0;
    if (!hasStart && anchor.start < offset + length) {
      range.setStart(node, anchor.start - offset);
      hasStart = true;
    }
    if (hasStart && anchor.end <= offset + length) {
      range.setEnd(node, anchor.end - offset);
      return range;
    }
    offset += length;
  }
  return null;
}

function selectedBlockAnchor(
  block: HTMLElement,
  range: Range,
): SessionComment["anchors"][number] | null {
  const walker = visibleTextWalker(block);
  let node: Node | null;
  let offset = 0;
  let start: number | null = null;
  let end = 0;
  while ((node = walker.nextNode())) {
    const length = node.textContent?.length ?? 0;
    if (range.intersectsNode(node)) {
      const localStart = node === range.startContainer ? range.startOffset : 0;
      const localEnd = node === range.endContainer ? range.endOffset : length;
      if (localEnd > localStart) {
        start ??= offset + localStart;
        end = offset + localEnd;
      }
    }
    offset += length;
  }
  const blockId = block.dataset.commentBlockId ?? block.dataset.historyRowId;
  if (start !== null && blockId) {
    return { blockId, start, end, text: blockText(block).slice(start, end) };
  }
  return null;
}

/**
 * The selection as Markdown from Paseo's own copy handler, the one behind ⌘C in the chat
 * (`assistant-selection-copy` in the app). A synthetic `copy` event with a private
 * `DataTransfer` runs it without touching the clipboard. The handler reads the window
 * selection, so the range is selected for the duration of the call and the user's selection
 * is put back.
 *
 * It answers only for a selection inside one assistant message; across messages, on Paseo
 * versions without it or anywhere else it leaves the event alone and our copy of the converter
 * (`selection-content.web.ts`) answers instead. Plugin blocks with `data-comment-block-id`
 * always use ours: the host takes only the first message of each row, and turn-digest draws
 * several in one.
 */
function hostSelectionMarkdown(range: Range): string | null {
  const start =
    range.startContainer instanceof Element
      ? range.startContainer
      : range.startContainer.parentElement;
  const common =
    range.commonAncestorContainer instanceof Element
      ? range.commonAncestorContainer
      : range.commonAncestorContainer.parentElement;
  if (
    !start ||
    // Sent messages hold our hidden source and comment list, which the host would copy too.
    start.closest('[data-testid="user-message"]') ||
    common?.closest('[data-testid="user-message"]') ||
    common?.querySelector('[data-testid="user-message"]') ||
    common?.closest("[data-comment-block-id]") ||
    common?.querySelector("[data-comment-block-id]") ||
    typeof ClipboardEvent !== "function" ||
    typeof DataTransfer !== "function"
  )
    return null;
  const selection = window.getSelection();
  if (!selection) return null;
  const previous = Array.from({ length: selection.rangeCount }, (_, index) =>
    selection.getRangeAt(index),
  );
  const same =
    previous.length === 1 &&
    previous[0].compareBoundaryPoints(Range.START_TO_START, range) === 0 &&
    previous[0].compareBoundaryPoints(Range.END_TO_END, range) === 0;
  try {
    if (!same) {
      selection.removeAllRanges();
      selection.addRange(range);
    }
    const clipboardData = new DataTransfer();
    const event = new ClipboardEvent("copy", { bubbles: true, cancelable: true, clipboardData });
    start.dispatchEvent(event);
    if (!event.defaultPrevented) return null;
    const text = normalizeHostMarkdown(clipboardData.getData("text/plain"));
    // An ordered item the host could not number comes out as `null.`; ours counts it.
    return text && !/^\s*null\. /m.test(text) ? text : null;
  } catch {
    return null;
  } finally {
    if (!same) {
      selection.removeAllRanges();
      for (const saved of previous) selection.addRange(saved);
    }
  }
}

/**
 * Paseo's converter underlines level 1 and 2 headings (`===`, `---`), which reads as noise in
 * a quote, and escapes a number that opens a heading (`2\.`). Both become what our converter
 * writes: `## 2. Title`. Fenced code is left as it is.
 */
export function normalizeHostMarkdown(markdown: string): string {
  const lines = markdown.split("\n");
  const result: string[] = [];
  let fence: string | null = null;
  for (const line of lines) {
    const marker = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence) {
      if (marker && marker[0] === fence[0] && marker.length >= fence.length) fence = null;
      result.push(line);
      continue;
    }
    if (marker) {
      fence = marker;
      result.push(line);
      continue;
    }
    const previous = result.at(-1);
    const underline = /^(=+|-+)$/.exec(line)?.[1];
    if (underline && previous?.trim() && !/^\s*([-*+>]|\d+[.)]|#)/.test(previous)) {
      result[result.length - 1] = `${underline[0] === "=" ? "#" : "##"} ${previous}`;
      continue;
    }
    result.push(line);
  }
  return result
    .join("\n")
    .replace(/^(#{1,6} +\d+)\\\./gm, "$1.")
    .trim();
}
