import assert from "node:assert/strict";
import { test } from "node:test";
import { EditorState } from "prosemirror-state";
import {
  appendTokenTransaction,
  appendedCommand,
  takeTokenChoice,
  tokensOf,
  withTokenChoice,
} from "../client/composer-tokens";
import { parseRichMarkdown, serializeRichMarkdown } from "../client/rich-markdown";

// Paseo 0.15.0 `ComposerEditingSession.insertCommand`, as of 0.17.5.
function paseoInsert(text: string, command: string): string {
  return `${text}${text && !/\s$/.test(text) ? " " : ""}${command} `;
}

function append(draft: string, command: string, kind?: string) {
  const state = EditorState.create({ doc: parseRichMarkdown(draft) });
  const text = paseoInsert(serializeRichMarkdown(state.doc), command);
  let choice = null;
  withTokenChoice(appendedCommand(command, kind), () => {
    choice = takeTokenChoice(text);
  });
  assert.ok(choice, "the write Paseo makes is recognized");
  const tr = appendTokenTransaction(state, choice);
  return { text, tr };
}

test("a command clicked into an empty draft becomes a command block", () => {
  const { text, tr } = append("", "/simplify");
  assert.ok(tr);
  assert.equal(serializeRichMarkdown(tr.doc), text);
  assert.deepEqual(tokensOf(tr.doc), [
    { kind: "command", text: "/simplify", label: "/simplify", title: "" },
  ]);
  assert.equal(tr.selection.from, tr.doc.content.size - 1, "the caret follows the block");
});

test("a command added after text keeps Paseo's text and shows as a skill, as typed mid-draft", () => {
  const { text, tr } = append("Please run", "/code-review");
  assert.ok(tr);
  assert.equal(text, "Please run /code-review ");
  assert.equal(serializeRichMarkdown(tr.doc), text);
  assert.equal(tokensOf(tr.doc)[0]?.kind, "skill");
});

test("a second click adds a second block", () => {
  const first = append("", "/simplify");
  const state = EditorState.create({ doc: first.tr!.doc });
  const text = paseoInsert(serializeRichMarkdown(state.doc), "/code-review");
  let choice = null;
  withTokenChoice(appendedCommand("/code-review", "command"), () => {
    choice = takeTokenChoice(text);
  });
  const tr = appendTokenTransaction(state, choice!);
  assert.ok(tr);
  assert.equal(serializeRichMarkdown(tr.doc), "/simplify /code-review ");
  assert.equal(tokensOf(tr.doc).length, 2);
});

test("a skill keeps its kind", () => {
  const { tr } = append("", "/animate", "skill");
  assert.equal(tokensOf(tr!.doc)[0]?.kind, "skill");
});

test("a draft ending in a code block falls back to plain text", () => {
  const state = EditorState.create({ doc: parseRichMarkdown("```\ncode\n```") });
  const text = paseoInsert(serializeRichMarkdown(state.doc), "/simplify");
  let choice = null;
  withTokenChoice(appendedCommand("/simplify", "command"), () => {
    choice = takeTokenChoice(text);
  });
  assert.equal(appendTokenTransaction(state, choice!), null);
});

test("any other write is not taken for the clicked command", () => {
  let choice: unknown = "unset";
  withTokenChoice(appendedCommand("/simplify", "command"), () => {
    choice = takeTokenChoice("something else");
  });
  assert.equal(choice, null);
  assert.equal(takeTokenChoice("/simplify "), null, "the choice lasts only for Paseo's write");
});
