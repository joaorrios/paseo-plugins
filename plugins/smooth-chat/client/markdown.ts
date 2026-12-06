import { createMarkdownParser } from "./markdown-parser";

const markdownParser = createMarkdownParser({ linkify: false });
const delimiterPositions = new WeakMap<object, Map<number, number>>();
interface EmphasisSpan {
  start: number;
  end: number;
  marker: string;
  action: "bold" | "italic";
}
const emphasisMatches = new WeakMap<object, { source: string; spans: EmphasisSpan[] }>();

// Record source positions before markdown-it creates delimiters, then use its
// actual matching decisions rather than guessing whether adjacent markers pair.
markdownParser.inline.ruler.before("emphasis", "composer_marker_positions", (state, silent) => {
  const target = emphasisMatches.get(state.env);
  if (silent || !target || state.src !== target.source || !"*_".includes(state.src[state.pos]))
    return false;
  const positions = delimiterPositions.get(state.delimiters) ?? new Map<number, number>();
  const run = state.scanDelims(state.pos, state.src[state.pos] === "*");
  for (let index = 0; index < run.length; index++) {
    positions.set(state.delimiters.length + index, state.pos + index);
  }
  delimiterPositions.set(state.delimiters, positions);
  return false;
});
markdownParser.inline.ruler2.after("emphasis", "composer_marker_pairs", (state) => {
  const target = emphasisMatches.get(state.env);
  if (!target || state.src !== target.source) return false;
  const collections = [state.delimiters];
  for (const meta of state.tokens_meta) {
    if (meta?.delimiters) collections.push(meta.delimiters);
  }
  for (const delimiters of collections) {
    const positions = delimiterPositions.get(delimiters);
    if (!positions) continue;
    for (const [index, delimiter] of delimiters.entries()) {
      const token = state.tokens[delimiter.token];
      if (delimiter.end < 0 || (token.type !== "em_open" && token.type !== "strong_open")) continue;
      const opening = positions.get(index - token.markup.length + 1);
      const closing = positions.get(delimiter.end);
      if (opening !== undefined && closing !== undefined)
        target.spans.push({
          start: opening,
          end: closing,
          marker: token.markup,
          action: token.type === "strong_open" ? "bold" : "italic",
        });
    }
  }
  return true;
});
export type MarkdownAction = "bold" | "italic" | "code" | "heading" | "list" | "quote" | "link";

interface MarkdownEdit {
  text: string;
  selection: { start: number; end: number };
}

export function formatMarkdown(input: MarkdownEdit & { action: MarkdownAction }): MarkdownEdit {
  const { text, selection, action } = input;
  const selected = text.slice(selection.start, selection.end);
  if (action === "heading" || action === "list" || action === "quote") {
    const start = selection.start === 0 ? 0 : text.lastIndexOf("\n", selection.start - 1) + 1;
    const selectedEnd = selection.end > selection.start ? selection.end - 1 : selection.end;
    const nextNewline = text.indexOf("\n", selectedEnd);
    const end = nextNewline === -1 ? text.length : nextNewline;
    const prefix = { heading: "## ", list: "- ", quote: "> " }[action];
    const lines = text.slice(start, end).split("\n");
    const remove = lines.every((line) => line.startsWith(prefix));
    const replacement = lines
      .map((line) => (remove ? line.slice(prefix.length) : prefix + line))
      .join("\n");
    return {
      text: text.slice(0, start) + replacement + text.slice(end),
      selection: { start, end: start + replacement.length },
    };
  }
  return formatInlineMarkdown({ text, selection, action, selected });
}

function formatInlineMarkdown(
  input: MarkdownEdit & {
    action: Exclude<MarkdownAction, "heading" | "list" | "quote">;
    selected: string;
  },
): MarkdownEdit {
  const { text, selection, action, selected } = input;
  const toggled = toggleEmphasis(text, selection, action);
  if (toggled) return toggled;
  const delimiters = { bold: "**", italic: "*", code: "`", link: "[" };
  const before = action === "code" && selected.includes("\n") ? "```\n" : delimiters[action];
  let after = before;
  if (action === "link") after = "](https://)";
  if (action === "code" && selected.includes("\n")) after = "\n```";
  const hasSurroundingMarkers =
    action === "code" &&
    text.slice(selection.start - before.length, selection.start) === before &&
    text.slice(selection.end, selection.end + after.length) === after &&
    (before === "```\n" || isSimpleCodePair(text, selection));
  if (hasSurroundingMarkers) {
    const start = selection.start - before.length;
    return {
      text: text.slice(0, start) + selected + text.slice(selection.end + after.length),
      selection: { start, end: start + selected.length },
    };
  }
  const emphasis = action === "bold" || action === "italic";
  const leading = emphasis ? (selected.match(/^\s+/u)?.[0] ?? "") : "";
  const trailing = emphasis ? (selected.slice(leading.length).match(/\s+$/u)?.[0] ?? "") : "";
  const body = selected.slice(leading.length, selected.length - trailing.length);
  const replacement = leading + before + body + after + trailing;
  return {
    text: text.slice(0, selection.start) + replacement + text.slice(selection.end),
    selection: {
      start: selection.start + leading.length + before.length,
      end: selection.start + leading.length + before.length + body.length,
    },
  };
}

function toggleEmphasis(
  text: string,
  selection: MarkdownEdit["selection"],
  action: MarkdownAction,
): MarkdownEdit | null {
  if (action !== "bold" && action !== "italic") return null;
  const span = matchingEmphasisSpan(text, selection, action);
  if (!span) return null;
  return {
    text:
      text.slice(0, span.start) +
      text.slice(span.start + span.marker.length, span.end) +
      text.slice(span.end + span.marker.length),
    selection: {
      start: selection.start - span.marker.length,
      end: selection.end - span.marker.length,
    },
  };
}

function matchingEmphasisSpan(
  text: string,
  selection: MarkdownEdit["selection"],
  action: "bold" | "italic",
): EmphasisSpan | undefined {
  const environment = {};
  const spans: EmphasisSpan[] = [];
  emphasisMatches.set(environment, { source: text, spans });
  markdownParser.inline.parse(text, markdownParser, environment, []);
  return spans.find(
    (span) =>
      span.action === action &&
      span.start + span.marker.length <= selection.start &&
      span.end >= selection.end &&
      /^[*_]*$/.test(text.slice(span.start + span.marker.length, selection.start)) &&
      /^[*_]*$/.test(text.slice(selection.end, span.end)),
  );
}

function isSimpleCodePair(text: string, selection: MarkdownEdit["selection"]): boolean {
  const marker = "`";
  const start = selection.start - marker.length;
  const end = selection.end;
  if (start < 0 || text.slice(selection.start, end).includes(marker)) return false;
  const character = marker[0]!;
  for (const position of [start, end]) {
    if (text[position - 1] === character || text[position + marker.length] === character)
      return false;
    let escapes = 0;
    for (let cursor = position - 1; text[cursor] === "\\"; cursor--) escapes++;
    if (escapes % 2 !== 0) return false;
  }
  return true;
}

export function hasMarkdownFormatting(text: string): boolean {
  return /(^|\n)(?:#{1,6} |>|[-*] |\d+\. |```)|\*\*|_[^_]+_|`[^`]+`|\[[^\]]+\]\(/.test(text);
}
