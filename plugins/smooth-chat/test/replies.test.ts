import assert from "node:assert/strict";
import { test } from "node:test";
import { collectReplies, plainPassage, splitPassages } from "../shared/replies";

const at = "2026-11-09T12:00:00.000Z";
const entry = (seqStart: number, type: string, text?: string) => ({
  seqStart,
  timestamp: at,
  item: { type, text },
});

test("consecutive assistant entries are one reply; anything between starts another", () => {
  assert.deepEqual(
    collectReplies([
      entry(1, "user_message", "hi"),
      entry(2, "assistant_message", "Hello, "),
      entry(3, "assistant_message", "there."),
      entry(4, "tool_call"),
      entry(5, "assistant_message", "  "),
      entry(6, "reasoning", "thinking"),
      entry(7, "assistant_message", "Done."),
    ]),
    [
      { id: "2", at, text: "Hello, there." },
      { id: "7", at, text: "Done." },
    ],
  );
});

test("paragraphs, headings, items, quotes, tables and code blocks are passages", () => {
  const markdown = [
    "## Plan",
    "",
    "First paragraph",
    "wraps here.",
    "",
    "1. One",
    "   still one",
    "2. Two",
    "",
    "   two, indented after a blank",
    "",
    "After the list.",
    "> quoted",
    "> more",
    "",
    "| a | b |",
    "| - | - |",
    "",
    "```ts",
    "const x = 1;",
    "",
    "const y = 2;",
    "```",
    "---",
    "End.",
  ].join("\n");
  assert.deepEqual(splitPassages(markdown), [
    "## Plan",
    "First paragraph\nwraps here.",
    "1. One\n   still one",
    "2. Two\n\n   two, indented after a blank",
    "After the list.",
    "> quoted\n> more",
    "| a | b |\n| - | - |",
    "```ts\nconst x = 1;\n\nconst y = 2;\n```",
    "End.",
  ]);
});

test("an unclosed fence runs to the end", () => {
  assert.deepEqual(splitPassages("Text\n```\ncode"), ["Text", "```\ncode"]);
});

test("a passage reads without Markdown's marks", () => {
  assert.equal(plainPassage("# Tea"), "Tea");
  assert.equal(plainPassage("- **Black:** *fully* oxidised"), "• Black: fully oxidised");
  assert.equal(plainPassage("See [the docs](https://x.y) and `npm i`"), "See the docs and npm i");
  assert.equal(plainPassage("> quoted"), "quoted");
  assert.equal(plainPassage("1. snake_case_name stays"), "1. snake_case_name stays");
  assert.equal(plainPassage("```ts\nconst a = 1;\n```"), "const a = 1;");
});
