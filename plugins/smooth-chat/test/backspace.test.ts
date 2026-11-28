import assert from "node:assert/strict";
import { test } from "node:test";
import { EditorState, TextSelection, type Command } from "prosemirror-state";
import { chainCommands, baseKeymap } from "prosemirror-commands";
import { undoInputRule } from "prosemirror-inputrules";
import {
  backspaceIntoStructure,
  backspaceStructure,
  backspaceToken,
} from "../client/editor-commands";
import { parseRichMarkdown } from "../client/rich-markdown";

const backspace: Command = chainCommands(
  backspaceToken,
  backspaceStructure,
  backspaceIntoStructure,
  undoInputRule,
  baseKeymap.Backspace,
);

/** Puts the cursor at the end of the textblock whose text is `marker`, then clears it. */
function emptied(markdown: string, marker: string): EditorState {
  const doc = parseRichMarkdown(markdown);
  let at = -1;
  doc.descendants((node, pos) => {
    if (node.isTextblock && node.textContent === marker) at = pos + 1;
  });
  assert.ok(at > 0, `no line ${marker}`);
  let state = EditorState.create({ doc, selection: TextSelection.create(doc, at + marker.length) });
  state = state.apply(state.tr.delete(at, at + marker.length));
  return state;
}

function press(state: EditorState, times: number): EditorState {
  for (let i = 0; i < times; i++) {
    let next = state;
    assert.ok(
      backspace(state, (tr) => (next = state.apply(tr))),
      "backspace did nothing",
    );
    state = next;
  }
  return state;
}

const lineBefore = (state: EditorState) => state.selection.$from.parent.textContent;

for (const [name, markdown, previous] of [
  ["bullet list", "- one\n- two", "one"],
  ["numbered list", "1. one\n2. two", "one"],
  ["quote", "> one\n>\n> two", "one"],
] as const) {
  test(`${name}: clear, outdent, then join into the previous line`, () => {
    let state = press(emptied(`intro\n\n${markdown}`, "two"), 1);
    // After the outdent the empty line is a top-level paragraph, outside the structure.
    assert.equal(state.selection.$from.depth, 1);
    const blocks = state.doc.childCount;
    state = press(state, 1);
    assert.equal(state.doc.childCount, blocks - 1);
    assert.equal(state.selection.$from.depth > 1, true);
    assert.equal(lineBefore(state), previous);
    assert.equal(state.selection.$from.parentOffset, previous.length);
    assert.equal(state.doc.textContent, `intro${previous}`);
  });
}

test("a line with text after an outdent joins its text to the previous line", () => {
  const doc = parseRichMarkdown("- one\n- two");
  let at = -1;
  doc.descendants((node, pos) => {
    if (node.isTextblock && node.textContent === "two") at = pos + 1;
  });
  let state = EditorState.create({ doc, selection: TextSelection.create(doc, at) });
  state = press(state, 2);
  assert.equal(lineBefore(state), "onetwo");
  assert.equal(state.selection.$from.parentOffset, 3);
});

test("heading: backspace steps the level down, then joins the previous line", () => {
  let state = emptied("intro\n\n## two", "two");
  state = press(state, 2);
  assert.equal(state.selection.$from.parent.type.name, "paragraph");
  state = press(state, 1);
  assert.equal(lineBefore(state), "intro");
});

test("code block after a list: empty block joins up without re-wrapping", () => {
  let state = emptied("- one\n\n```\ntwo\n```", "two");
  state = press(state, 1);
  assert.equal(lineBefore(state), "one");
});

test("an emptied middle line rejoins the list or quote it split", () => {
  for (const markdown of ["1. one\n2. two\n3. three", "> one\n>\n> two\n>\n> three"]) {
    let state = press(emptied(`intro\n\n${markdown}`, "two"), 2);
    assert.equal(lineBefore(state), "one");
    assert.equal(state.doc.childCount, 2, markdown);
    state = state.apply(state.tr.insertText("X"));
    assert.equal(lineBefore(state), "oneX");
  }
});
