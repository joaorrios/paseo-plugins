// Comments on the phone: the app has no text selection a plugin can read, so the comment sheet
// lists a reply's passages to tap instead. The host reads the replies; the split is pure so it
// can be tested.
import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

const reply = z.object({
  /** Sequence of the reply's first entry, stable while the timeline epoch lasts. */
  id: z.string(),
  at: z.string(),
  text: z.string(),
});
export type Reply = z.infer<typeof reply>;

export const repliesRpc = defineRpc({
  name: "comments.replies",
  input: z.object({ agentId: z.string() }),
  output: z.object({ replies: z.array(reply) }),
});

interface TimelineEntry {
  seqStart: number;
  timestamp: string;
  item: { type: string; text?: unknown };
}

/**
 * The agent's replies, oldest first. Consecutive assistant entries are one reply; anything
 * else in between (a tool call, the user's message) starts the next one.
 */
export function collectReplies(entries: readonly TimelineEntry[]): Reply[] {
  const replies: Reply[] = [];
  let open = false;
  for (const entry of entries) {
    if (entry.item.type !== "assistant_message") {
      open = false;
      continue;
    }
    const text = typeof entry.item.text === "string" ? entry.item.text : "";
    if (open) replies[replies.length - 1].text += text;
    else replies.push({ id: String(entry.seqStart), at: entry.timestamp, text });
    open = true;
  }
  return replies.filter((each) => each.text.trim());
}

const FENCE = /^\s*(```|~~~)/;
const LIST_ITEM = /^\s*(?:[-*+]|\d+[.)])\s+/;
const HEADING = /^\s{0,3}#{1,6}\s/;
const RULE = /^\s{0,3}(?:[-*_]\s*){3,}$/;
const TABLE_ROW = /^\s*\|/;

/**
 * Markdown split into the passages a finger can pick: each paragraph, heading, list item, quote,
 * table and code block. The text stays as written, so a quote keeps list numbers and headings.
 */
export function splitPassages(markdown: string): string[] {
  const passages: string[] = [];
  let current: string[] = [];
  type Kind = "text" | "item" | "quote" | "table";
  let kind = null as Kind | null;
  const flush = () => {
    const text = current.join("\n").trim();
    if (text) passages.push(text);
    current = [];
    kind = null;
  };
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  let afterBlank = false;
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const blankBefore = afterBlank;
    afterBlank = !line.trim();
    const fence = FENCE.exec(line);
    if (fence) {
      flush();
      const block = [line];
      while (++index < lines.length) {
        block.push(lines[index]);
        if (lines[index].trim().startsWith(fence[1])) break;
      }
      passages.push(block.join("\n").trim());
      continue;
    }
    if (!line.trim()) {
      // A blank line ends a paragraph; list items and quotes end on their own.
      if (kind === "item") current.push("");
      else flush();
      continue;
    }
    if (HEADING.test(line) || RULE.test(line)) {
      flush();
      if (!RULE.test(line)) passages.push(line.trim());
      continue;
    }
    if (LIST_ITEM.test(line)) {
      flush();
      current.push(line);
      kind = "item";
      continue;
    }
    const quote = /^\s*>/.test(line);
    const table = TABLE_ROW.test(line);
    // An item goes on over wrapped lines, and over indented ones after a blank line.
    const continues: boolean = kind === "item" && (!blankBefore || /^\s/.test(line));
    const next: Kind = continues ? "item" : quote ? "quote" : table ? "table" : "text";
    if (kind !== null && kind !== next) flush();
    current.push(line);
    kind = next;
  }
  flush();
  return passages;
}

/**
 * A passage as it reads on screen, without Markdown's marks: the quote a desktop selection would
 * copy. Bullets become "•"; numbers, tables and code stay as written.
 */
export function plainPassage(passage: string): string {
  if (FENCE.test(passage))
    return passage
      .split("\n")
      .filter((line) => !FENCE.test(line))
      .join("\n");
  if (TABLE_ROW.test(passage)) return passage;
  return passage
    .split("\n")
    .map((line) =>
      line
        .replace(/^\s{0,3}#{1,6}\s+/, "")
        .replace(/^(\s*)>\s?/, "$1")
        .replace(/^(\s*)[-*+]\s+/, "$1• "),
    )
    .join("\n")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/(\*\*|__)(?=\S)([\s\S]*?\S)\1/g, "$2")
    .replace(/(^|[^\w*])([*_])(?=\S)([^*_\n]*?\S)\2(?!\w)/g, "$1$3")
    .replace(/`([^`\n]+)`/g, "$1");
}
