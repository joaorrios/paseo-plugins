import { NodeRange, type Node as ProseMirrorNode } from "prosemirror-model";
import {
  NodeSelection,
  TextSelection,
  type Command,
  type EditorState,
  type Transaction,
} from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import {
  baseKeymap,
  chainCommands,
  lift,
  newlineInCode,
  setBlockType,
  wrapIn,
} from "prosemirror-commands";
import { liftListItem, sinkListItem, splitListItem, wrapInList } from "prosemirror-schema-list";
import { closeHistory } from "prosemirror-history";
import { richSchema } from "./rich-markdown";

export type HeadingLevel = 0 | 1 | 2 | 3 | 4 | 5 | 6;

// Commands read node types from the state, so an editor whose schema extends richSchema (the
// Markdown Plus file editor adds tables) can use them too.
export const paragraphBreak = chainCommands(
  newlineInCode,
  (state, dispatch, view) => splitListItem(state.schema.nodes.list_item)(state, dispatch, view),
  baseKeymap.Enter,
);

function inStructure(state: Parameters<Command>[0], name: string): boolean {
  const { $from } = state.selection;
  for (let depth = $from.depth - 1; depth > 0; depth--)
    if ($from.node(depth).type.name === name) return true;
  return false;
}

export const outdent: Command = (state, dispatch, view) => {
  const { $from, empty } = state.selection;
  const { nodes } = state.schema;
  if (empty && $from.parentOffset === 0 && $from.parent.type === nodes.heading) {
    const level = $from.parent.attrs.level - 1;
    return setBlockType(level ? nodes.heading : nodes.paragraph, { level })(state, dispatch, view);
  }
  if (inStructure(state, "list_item")) return liftListItem(nodes.list_item)(state, dispatch, view);
  if (inStructure(state, "blockquote")) return lift(state, dispatch, view);
  return false;
};

export const backspaceStructure: Command = (state, dispatch, view) => {
  if (!state.selection.empty || state.selection.$from.parentOffset !== 0) return false;
  return outdent(state, dispatch, view);
};

/**
 * Backspace at the start of a line that follows a list or quote joins the line into the end of
 * that structure's last line. ProseMirror's own join wraps the line back into the list or quote,
 * which undid the outdent the previous Backspace just made.
 */
export const backspaceIntoStructure: Command = (state, dispatch) => {
  const { $from, empty } = state.selection;
  if (!empty || $from.parentOffset !== 0 || !$from.parent.isTextblock) return false;
  const depth = $from.depth - 1;
  const index = $from.index(depth);
  if (index === 0) return false;
  const before = $from.node(depth).child(index - 1);
  const { nodes } = state.schema;
  if (![nodes.bullet_list, nodes.ordered_list, nodes.blockquote].includes(before.type))
    return false;
  const start = $from.before();
  const end = TextSelection.findFrom(state.doc.resolve(start), -1, true);
  if (!end || !end.$from.parent.isTextblock) return false;
  if (dispatch) {
    const line = $from.parent;
    const tr = closeHistory(state.tr).delete(start, start + line.nodeSize);
    const target = end.from;
    if (line.content.size) tr.insert(target, line.content);
    // The line split a list or quote in two; with it gone, make them one again.
    const $join = tr.doc.resolve(tr.mapping.map(start));
    const after = $join.nodeAfter;
    if (after && $join.nodeBefore?.type === after.type && after.type === before.type)
      tr.join($join.pos);
    dispatch(
      tr.setSelection(TextSelection.create(tr.doc, tr.mapping.map(target, -1))).scrollIntoView(),
    );
  }
  return true;
};

/** Backspace removes a whole token and leaves its trigger, reopening Paseo's list. */
export const backspaceToken: Command = (state, dispatch) => {
  const { selection } = state;
  const node =
    selection instanceof NodeSelection
      ? selection.node
      : selection.empty
        ? selection.$from.nodeBefore
        : null;
  if (node?.type !== richSchema.nodes.composer_token) return false;
  const from = selection instanceof NodeSelection ? selection.from : selection.from - node.nodeSize;
  const trigger = node.attrs.kind === "file" || node.attrs.kind === "directory" ? "@" : "/";
  if (dispatch) {
    const tr = closeHistory(state.tr).replaceWith(
      from,
      from + node.nodeSize,
      richSchema.text(trigger, node.marks),
    );
    dispatch(tr.setSelection(TextSelection.create(tr.doc, from + 1)).scrollIntoView());
  }
  return true;
};

export const indent: Command = (state, dispatch, view) => {
  const { nodes } = state.schema;
  if (inStructure(state, "list_item")) return sinkListItem(nodes.list_item)(state, dispatch, view);
  if (inStructure(state, "blockquote")) return wrapIn(nodes.blockquote)(state, dispatch, view);
  return false;
};

export function applyHeading(view: EditorView, level: HeadingLevel): void {
  if (!view.editable || view.composing) return;
  view.dispatch(closeHistory(view.state.tr));
  // A code block becomes one line per paragraph first; setBlockType alone would keep its
  // newlines inside a single paragraph.
  if (selectedCodeBlocks(view.state).length) unwrapCodeBlocks(view.state, view.dispatch);
  const { nodes } = view.state.schema;
  setBlockType(level ? nodes.heading : nodes.paragraph, { level })(view.state, view.dispatch);
  view.focus();
}

/** The text of a textblock as code: breaks become newlines, tokens their text. */
function codeText(node: ProseMirrorNode): string {
  return node.textBetween(0, node.content.size, "\n", (leaf) => {
    if (leaf.type.name === "hard_break") return "\n";
    if (leaf.type.name === "image") return `![${leaf.attrs.alt ?? ""}](${leaf.attrs.src})`;
    return leaf.type.spec.leafText?.(leaf) ?? "";
  });
}

/** Positions of the code blocks the selection touches. */
function selectedCodeBlocks(state: EditorState): number[] {
  const { from, to } = state.selection;
  const found: number[] = [];
  state.doc.nodesBetween(from, to, (node, position) => {
    if (node.type === state.schema.nodes.code_block) found.push(position);
    return !node.isTextblock;
  });
  return found;
}

/** The selection covers more than one line: several blocks, or a line break inside one. */
export function selectionSpansLines(state: EditorState): boolean {
  const { from, to, empty } = state.selection;
  if (empty) return false;
  // Counted, not compared by parent: select-all has the document itself as both parents.
  let blocks = 0;
  let broken = false;
  state.doc.nodesBetween(from, to, (node) => {
    if (node.isTextblock) blocks += 1;
    if (node.type.name === "hard_break" || (node.isText && node.text?.includes("\n")))
      broken = true;
  });
  return blocks > 1 || broken;
}

/** Every code block the selection touches becomes paragraphs, one per line. */
function unwrapCodeBlocks(state: EditorState, dispatch?: (tr: Transaction) => void): boolean {
  const positions = selectedCodeBlocks(state);
  if (!positions.length) return false;
  if (dispatch) {
    const { nodes } = state.schema;
    const tr = state.tr;
    const { from, empty } = state.selection;
    let start = Infinity;
    let end = -Infinity;
    let caret: number | null = null;
    // From the last block back, so earlier positions stay valid.
    for (const position of [...positions].reverse()) {
      const block = state.doc.nodeAt(position)!;
      const lines = block.textContent.split("\n");
      const paragraphs = lines.map((line) =>
        nodes.paragraph.create(null, line ? state.schema.text(line) : null),
      );
      tr.replaceWith(position, position + block.nodeSize, paragraphs);
      start = Math.min(start, position);
      end = Math.max(end, tr.mapping.map(position + block.nodeSize));
      if (empty && from > position && from < position + block.nodeSize) {
        // The caret keeps its line and column: each newline before it (one position) becomes
        // a paragraph boundary (two).
        const breaks = block.textContent.slice(0, from - position - 1).split("\n").length - 1;
        caret = from + breaks;
      }
    }
    tr.setSelection(
      caret !== null
        ? TextSelection.create(tr.doc, caret)
        : TextSelection.between(tr.doc.resolve(start + 1), tr.doc.resolve(end - 1)),
    );
    dispatch(tr.scrollIntoView());
  }
  return true;
}

/**
 * Turns the blocks the selection touches into one code block, keeping their text as lines. In a
 * list or quote that cannot hold a code block there, the whole structure becomes the block.
 */
export const setCodeBlock: Command = (state, dispatch) => {
  const { nodes } = state.schema;
  const { $from, $to } = state.selection;
  let range = $from.blockRange($to);
  while (range && !range.parent.canReplaceWith(range.startIndex, range.endIndex, nodes.code_block))
    range = range.depth > 0 ? new NodeRange($from, $to, range.depth - 1) : null;
  if (!range) return false;
  const lines: string[] = [];
  let allCode = true;
  state.doc.nodesBetween(range.start, range.end, (node) => {
    if (!node.isTextblock) return true;
    if (node.type !== nodes.code_block) allCode = false;
    lines.push(node.type.spec.code ? node.textContent : codeText(node));
    return false;
  });
  if (allCode && range.endIndex - range.startIndex === 1) return false;
  if (dispatch) {
    const text = lines.join("\n");
    const block = nodes.code_block.create(null, text ? state.schema.text(text) : null);
    const tr = closeHistory(state.tr).replaceWith(range.start, range.end, block);
    tr.setSelection(TextSelection.create(tr.doc, range.start + 1, range.start + 1 + text.length));
    dispatch(tr.scrollIntoView());
  }
  return true;
};

/**
 * The code button on a selection of several lines, or inside a code block: makes the lines one
 * code block, or turns the block back into paragraphs.
 */
export const toggleCodeBlock: Command = (state, dispatch, view) => {
  if (selectedCodeBlocks(state).length) {
    const { $from, $to } = state.selection;
    const inside = $from.parent.type.spec.code && $from.sameParent($to);
    // A selection reaching past the code joins the rest in; otherwise the block goes back.
    if (inside || !selectionSpansLines(state)) return unwrapCodeBlocks(state, dispatch);
    return setCodeBlock(state, dispatch, view) || unwrapCodeBlocks(state, dispatch);
  }
  return setCodeBlock(state, dispatch, view);
};

export function toggleRichList(view: EditorView, ordered = false): void {
  if (!view.editable || view.composing) return;
  const { nodes } = view.state.schema;
  const type = ordered ? nodes.ordered_list : nodes.bullet_list;
  const { $from } = view.state.selection;
  if (inStructure(view.state, "list_item")) {
    for (let depth = $from.depth - 1; depth > 0; depth--) {
      const node = $from.node(depth);
      if (node.type !== nodes.bullet_list && node.type !== nodes.ordered_list) continue;
      if (node.type === type) liftListItem(nodes.list_item)(view.state, view.dispatch);
      else
        view.dispatch(
          view.state.tr.setNodeMarkup($from.before(depth), type, { tight: true, order: 1 }),
        );
      return;
    }
  }
  wrapInList(type, { tight: true, order: 1 })(view.state, view.dispatch);
}
