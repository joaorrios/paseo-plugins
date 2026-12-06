import assert from "node:assert/strict";
import { test } from "node:test";
import { AllSelection, EditorState, TextSelection, type Command } from "prosemirror-state";
import { selectionSpansLines, setCodeBlock, toggleCodeBlock } from "../client/editor-commands";
import { parseRichMarkdown, serializeRichMarkdown } from "../client/rich-markdown";

/** Selects from the start of the textblock `first` to the end of the textblock `last`. */
function select(markdown: string, first: string, last = first, caret?: number): EditorState {
  const doc = parseRichMarkdown(markdown);
  let from = -1;
  let to = -1;
  doc.descendants((node, position) => {
    if (!node.isTextblock) return true;
    if (from < 0 && node.textContent.startsWith(first)) from = position + 1;
    if (node.textContent.endsWith(last)) to = position + 1 + node.content.size;
    return false;
  });
  assert.ok(from > 0 && to > 0, `no lines ${first} to ${last}`);
  const selection =
    caret === undefined
      ? TextSelection.create(doc, from, to)
      : TextSelection.create(doc, from + caret);
  return EditorState.create({ doc, selection });
}

function run(state: EditorState, command: Command): EditorState {
  let next = state;
  assert.ok(
    command(state, (tr) => (next = state.apply(tr))),
    "command did nothing",
  );
  return next;
}

test("two selected lines become one fenced block", () => {
  const state = select("before\n\nline one\n\nline two\n\nafter", "line one", "line two");
  assert.equal(selectionSpansLines(state), true);
  const next = run(state, toggleCodeBlock);
  assert.equal(serializeRichMarkdown(next.doc), "before\n\n```\nline one\nline two\n```\n\nafter");
  assert.equal(next.selection.$from.parent.type.name, "code_block");
});

test("formatting inside the lines is kept as plain code text", () => {
  const state = select("**bold** text\n\nuse `npm test`", "bold", "npm test");
  const next = run(state, toggleCodeBlock);
  assert.equal(serializeRichMarkdown(next.doc), "```\nbold text\nuse npm test\n```");
});

test("a selection inside one line is not a block", () => {
  assert.equal(selectionSpansLines(select("just one line", "just", "line")), false);
});

test("the code button inside a code block turns it back into lines, caret kept", () => {
  const state = select("```\nfirst\nsecond\n```", "first", "second", "first\nsec".length);
  const next = run(state, toggleCodeBlock);
  assert.equal(serializeRichMarkdown(next.doc), "first\n\nsecond");
  const { $from } = next.selection;
  assert.equal($from.parent.textContent, "second");
  assert.equal($from.parentOffset, "sec".length);
});

test("the menu turns the current line into a code block", () => {
  const next = run(select("plain line", "plain", "line", 2), setCodeBlock);
  assert.equal(serializeRichMarkdown(next.doc), "```\nplain line\n```");
});

test("lines across list items take the whole list into the block", () => {
  const state = select("- one\n- two\n- three", "one", "two");
  const next = run(state, toggleCodeBlock);
  assert.equal(serializeRichMarkdown(next.doc), "```\none\ntwo\nthree\n```");
});

test("lines inside a quote stay in the quote", () => {
  const state = select("> one\n>\n> two", "one", "two");
  const next = run(state, toggleCodeBlock);
  assert.equal(serializeRichMarkdown(next.doc), "> ```\n> one\n> two\n> ```");
});

test("select-all over two lines is a block", () => {
  const doc = parseRichMarkdown("npm run build\n\nnpm test");
  const state = EditorState.create({ doc, selection: new AllSelection(doc) });
  assert.equal(selectionSpansLines(state), true);
  const next = run(state, toggleCodeBlock);
  assert.equal(serializeRichMarkdown(next.doc), "```\nnpm run build\nnpm test\n```");
});
