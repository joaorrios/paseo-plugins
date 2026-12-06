import { diffChars } from "diff";
import MarkdownIt from "markdown-it";
import { Schema, type Node } from "prosemirror-model";
import {
  schema as commonMarkSchema,
  MarkdownParser,
  MarkdownSerializer,
  defaultMarkdownParser,
  defaultMarkdownSerializer,
} from "prosemirror-markdown";
import { EditorState, TextSelection } from "prosemirror-state";

export const richSchema = new Schema({
  nodes: commonMarkSchema.spec.nodes
    .update("code_block", {
      ...commonMarkSchema.spec.nodes.get("code_block"),
      toDOM: () => ["pre", { "data-pmono": "" }, ["code", 0]],
    })
    .update("image", {
      ...commonMarkSchema.spec.nodes.get("image"),
      toDOM: (node) => [
        "span",
        {
          contenteditable: "false",
          title: node.attrs.src,
          "data-editor-image": node.attrs.src,
          "data-editor-image-alt": node.attrs.alt ?? "",
          "data-editor-image-title": node.attrs.title ?? "",
        },
        `![${node.attrs.alt ?? ""}]`,
      ],
      parseDOM: [
        {
          tag: "span[data-editor-image]",
          getAttrs: (element) => ({
            src: element.getAttribute("data-editor-image"),
            alt: element.getAttribute("data-editor-image-alt"),
            title: element.getAttribute("data-editor-image-title") || null,
          }),
        },
      ],
    })
    // An autocomplete choice. It serializes to exactly the text Paseo inserted.
    .addToEnd("composer_token", {
      group: "inline",
      inline: true,
      atom: true,
      selectable: true,
      attrs: { kind: {}, text: {}, label: {}, title: { default: "" } },
      leafText: (node) => node.attrs.text,
      toDOM: (node) => [
        "span",
        {
          contenteditable: "false",
          title: node.attrs.title || node.attrs.text,
          "data-composer-token": node.attrs.kind,
          "data-token-text": node.attrs.text,
          "data-token-title": node.attrs.title,
        },
        node.attrs.label,
      ],
      parseDOM: [
        {
          tag: "span[data-composer-token]",
          getAttrs: (element) => ({
            kind: element.getAttribute("data-composer-token"),
            text: element.getAttribute("data-token-text"),
            label: element.textContent,
            title: element.getAttribute("data-token-title") ?? "",
          }),
        },
      ],
    })
    .addBefore("code_block", "raw_block", {
      group: "block",
      content: "text*",
      marks: "",
      code: true,
      defining: true,
      toDOM: () => ["pre", { "data-markdown-source": "", "data-pmono": "" }, 0],
      parseDOM: [{ tag: "pre[data-markdown-source]", preserveWhitespace: "full" }],
    }),
  marks: commonMarkSchema.spec.marks
    .update("code", {
      ...commonMarkSchema.spec.marks.get("code"),
      toDOM: () => ["code", { "data-pmono": "" }, 0],
    })
    .update("link", {
      ...commonMarkSchema.spec.marks.get("link"),
      toDOM: (mark) => ["span", { "data-editor-link": mark.attrs.href, title: mark.attrs.href }, 0],
      parseDOM: [
        {
          tag: "span[data-editor-link]",
          getAttrs: (element) => ({ href: element.getAttribute("data-editor-link") }),
        },
        ...(commonMarkSchema.spec.marks.get("link")?.parseDOM ?? []),
      ],
    })
    .addToEnd("strike", {
      toDOM: () => ["s", 0],
      parseDOM: [{ tag: "s" }, { tag: "del" }, { tag: "strike" }],
    }),
});

const tokenizer = new MarkdownIt("commonmark", { html: false }).enable("strikethrough");
// Keep extension syntax editable in the same surface when there is no rich
// node for it. CommonMark would otherwise flatten GFM table line breaks.
tokenizer.core.ruler.after("block", "composer_source_blocks", (state) => {
  for (let index = 0; index < state.tokens.length; index++) {
    const token = state.tokens[index];
    if (token.type !== "paragraph_open" || !token.map) continue;
    const source = state.tokens[index + 1]?.content ?? "";
    if (!/\n\s*\|?\s*:?-{3,}:?\s*\|/.test(source)) continue;
    token.type = "raw_block";
    token.content = source;
    token.nesting = 0;
    state.tokens.splice(index + 1, 2);
  }
});
const parser = new MarkdownParser(richSchema, tokenizer, {
  ...defaultMarkdownParser.tokens,
  s: { mark: "strike" },
  softbreak: { node: "hard_break" },
  raw_block: { block: "raw_block", noCloseToken: true },
});
export const richSerializer = new MarkdownSerializer(
  {
    ...defaultMarkdownSerializer.nodes,
    text: (state, node, parent, index) => {
      // The default intraword underscore exception treats adjacent underscores
      // as word characters. Escape every literal underscore in filename runs.
      const escape = state.esc;
      let line = 0;
      const afterBreak = index > 0 && parent.child(index - 1).type.name === "hard_break";
      state.esc = (value, start) => {
        const escaped = escape
          .call(state, value, start || afterBreak || line++ > 0)
          .replace(/(\\*)_/g, (match, slashes: string, offset: number, source: string) => {
            const intraword =
              slashes.length <= 1 &&
              /[\p{L}\p{N}]/u.test(source[offset - 1] ?? "") &&
              /[\p{L}\p{N}]/u.test(source[offset + match.length] ?? "");
            if (intraword) return "_";
            return slashes.length % 2 ? match : "\\" + match;
          });
        return escaped;
      };
      try {
        defaultMarkdownSerializer.nodes.text(state, node, parent, index);
      } finally {
        state.esc = escape;
      }
    },
    hard_break: (state) => state.write("\n"),
    composer_token: (state, node) => state.text(node.attrs.text, false),
    raw_block: (state, node) => {
      state.text(node.textContent, false);
      state.closeBlock(node);
    },
  },
  { ...defaultMarkdownSerializer.marks, strike: { open: "~~", close: "~~", mixable: true } },
);
export function parseRichMarkdown(text: string): Node {
  const doc = parser.parse(text);
  const trailing = /\n+$/.exec(text)?.[0].length ?? 0;
  if (!trailing) return doc;
  const preserveEnd = (node: Node): Node => {
    if (node.type === richSchema.nodes.paragraph) {
      let content = node.content;
      for (let index = 0; index < trailing; index++)
        content = content.addToEnd(richSchema.nodes.hard_break.create());
      return node.copy(content);
    }
    if (!node.lastChild || node.type.spec.code) return node;
    return node.copy(node.content.replaceChild(node.childCount - 1, preserveEnd(node.lastChild)));
  };
  return preserveEnd(doc);
}

// Canonical Markdown is the persisted and transmitted representation. Escapes
// keep literal characters stable when that representation is reopened.
const serializedDocs = new WeakMap<Node, string>();
export function serializeRichMarkdown(doc: Node): string {
  const cached = serializedDocs.get(doc);
  if (cached !== undefined) return cached;
  const text = richSerializer.serialize(doc);
  serializedDocs.set(doc, text);
  return text;
}

/** Align positions when serialization normalizes reference links or fences. */
function translateOffset(from: string, to: string, offset: number): number {
  if (from === to) return offset;
  let source = 0;
  let target = 0;
  for (const change of diffChars(from, to)) {
    if (change.added) target += change.value.length;
    else if (change.removed) {
      if (offset <= source + change.value.length) return target;
      source += change.value.length;
    } else {
      if (offset <= source + change.value.length) return target + offset - source;
      source += change.value.length;
      target += change.value.length;
    }
  }
  return to.length;
}

let markerSequence = 0;
function serializedPosition(doc: Node, position: number, canonical: string): number {
  let marker = `paseoCursorMarker${++markerSequence}X`;
  while (doc.textContent.includes(marker)) marker += "X";
  // Serialize a temporary document. The editor's state, DOM and undo stack
  // never receive these markers. Diff alignment handles mark/link boundaries.
  const state = EditorState.create({ doc });
  const resolved = doc.resolve(position);
  const selection = TextSelection.near(resolved);
  const probe = state.tr.setSelection(selection).insertText(marker);
  const marked = richSerializer.serialize(probe.doc);
  const index = marked.indexOf(marker);
  if (index < 0) return canonical.length;
  return translateOffset(marked.replace(marker, ""), canonical, index);
}

export function markdownSnapshot(
  doc: Node,
  from: number,
  to: number,
  original?: { doc: Node; text: string },
) {
  const canonical = serializeRichMarkdown(doc);
  const text = original && doc.eq(original.doc) ? original.text : canonical;
  const start = translateOffset(canonical, text, serializedPosition(doc, from, canonical));
  return {
    text,
    selection: {
      start,
      end:
        from === to
          ? start
          : translateOffset(canonical, text, serializedPosition(doc, to, canonical)),
    },
  };
}

export function documentPosition(doc: Node, text: string, offset: number): number {
  const canonical = serializeRichMarkdown(doc);
  const target = translateOffset(text, canonical, offset);
  const positions: number[] = [];
  doc.descendants((node, position) => {
    if (!node.isTextblock) return;
    for (let index = 0; index <= node.content.size; index++) positions.push(position + 1 + index);
  });
  let low = 0;
  let high = positions.length - 1;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (serializedPosition(doc, positions[middle], canonical) < target) low = middle + 1;
    else high = middle;
  }
  return positions[low] ?? 0;
}

export function linkAtCursor(
  doc: Node,
  position: number,
): { from: number; to: number; href: string } | null {
  const resolved = doc.resolve(position);
  const ranges: { from: number; to: number; href: string }[] = [];
  resolved.parent.forEach((child, offset) => {
    const link = child.marks.find((mark) => mark.type.name === "link");
    if (!link) return;
    const from = resolved.start() + offset;
    const to = from + child.nodeSize;
    const previous = ranges[ranges.length - 1];
    if (previous?.to === from && previous.href === link.attrs.href) previous.to = to;
    else ranges.push({ from, to, href: link.attrs.href });
  });
  return ranges.find((range) => position >= range.from && position <= range.to) ?? null;
}
