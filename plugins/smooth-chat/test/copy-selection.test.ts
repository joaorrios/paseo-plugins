import assert from "node:assert/strict";
import { test } from "node:test";
import { writeMarkdownToRichClipboard } from "../client/rich-clipboard";

test("the copy button writes the Markdown as text and its HTML", async () => {
  const written: Record<string, string> = {};
  await writeMarkdownToRichClipboard("Use **npm test**", {
    richWriter: {
      supportsHtml: () => true,
      write: async (data) => {
        for (const [type, blob] of Object.entries(data)) written[type] = await blob.text();
      },
    },
    writePlainText: async () => assert.fail("plain text used"),
  });
  assert.equal(written["text/plain"], "Use **npm test**");
  assert.match(written["text/html"], /<strong>npm test<\/strong>/);
});

test("a refused rich write falls back to the Markdown as text", async () => {
  let plain = "";
  await writeMarkdownToRichClipboard("> quoted", {
    richWriter: {
      supportsHtml: () => true,
      write: async () => Promise.reject(new Error("denied")),
    },
    writePlainText: async (text) => (plain = text),
  });
  assert.equal(plain, "> quoted");
});
