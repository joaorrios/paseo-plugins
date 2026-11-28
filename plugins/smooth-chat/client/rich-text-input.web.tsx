import React, {
  forwardRef,
  useEffect,
  useLayoutEffect,
  useImperativeHandle,
  useRef,
  useMemo,
  useState,
  useCallback,
  lazy,
  Suspense,
} from "react";
import {
  StyleSheet,
  type NativeSyntheticEvent,
  type TextInputKeyPressEventData,
  type TextInputSelectionChangeEventData,
} from "react-native";
import { EditorState, TextSelection, type Transaction, type Selection } from "prosemirror-state";
import { EditorView } from "prosemirror-view";
import {
  Slice,
  Fragment,
  type MarkType,
  type NodeType,
  type Attrs,
  type Node as ProseMirrorNode,
  type ResolvedPos,
} from "prosemirror-model";
import { canSplit, canJoin, findWrapping } from "prosemirror-transform";
import {
  baseKeymap,
  chainCommands,
  exitCode,
  lift,
  setBlockType,
  toggleMark,
  wrapIn,
} from "prosemirror-commands";
import { InputRule, inputRules, undoInputRule } from "prosemirror-inputrules";
import { keymap } from "prosemirror-keymap";
import { closeHistory, history, redo, undo } from "prosemirror-history";
import {
  documentPosition,
  linkAtCursor,
  markdownSnapshot,
  parseRichMarkdown,
  richSchema,
  richSerializer,
  serializeRichMarkdown,
} from "./rich-markdown";
import { findActiveFileMention } from "./file-mention-autocomplete";
import { splitComments } from "../shared/comments";
import {
  findActiveSlashCommand,
  appendTokenTransaction,
  restoreTokens,
  restoreTokensIn,
  savedTokens,
  saveTokens,
  tokenNode,
  tokensOf,
  type ComposerToken,
  type TokenChoice,
} from "./composer-tokens";
import { icon, type IconName } from "./icons.web";
import type { ComposerTextInputHandle } from "./editor-types";
import type { EditingTextInputProps } from "./input-types";
import {
  backspaceIntoStructure,
  backspaceStructure,
  backspaceToken,
  indent,
  outdent,
  paragraphBreak,
  selectionSpansLines,
  toggleCodeBlock,
  toggleRichList,
} from "./editor-commands";
import { formattingToolbar, FORMATTING_CSS } from "./formatting-toolbar.web";
import { editorKeyboardScope } from "./keyboard.web";
const LinkEditor = lazy(() =>
  import("./link-editor.web").then((module) => ({ default: module.LinkEditor })),
);
const MOUNT_STYLE = { flex: 1, minHeight: 0, position: "relative" as const };
const RICH_CLIPBOARD_MARKER = "data-paseo-rich-clipboard";
import type { MarkdownAction } from "./markdown";

const CSS = `
.paseo-rich-editor { display: flow-root; outline: none; min-height: 22px; padding-inline-end:var(--psc-composer-trailing,32px); box-sizing:border-box; white-space: pre-wrap; overflow-wrap: anywhere; }
.paseo-rich-editor p { margin: 0; }
.paseo-rich-editor > * + * { margin-top: 8px; }
.paseo-rich-editor ul, .paseo-rich-editor ol { padding-left: 24px; margin-bottom: 0; }
.paseo-rich-editor li { padding-left: 2px; }
.paseo-rich-editor blockquote { border-left: 3px solid currentColor; margin-left: 0; margin-right: 0; padding-left: 12px; }
.paseo-rich-editor pre { font-family: monospace; white-space: pre-wrap; padding: 8px; background: rgba(128,128,128,.12); border-radius: 6px; }
.paseo-rich-editor code { font-family: monospace; background: rgba(128,128,128,.12); border-radius: 3px; }
.paseo-rich-editor pre code { background: none; }
.paseo-rich-editor [data-editor-link] { text-decoration: underline; }
.paseo-rich-editor h1,.paseo-rich-editor h2,.paseo-rich-editor h3,.paseo-rich-editor h4,.paseo-rich-editor h5,.paseo-rich-editor h6 { line-height:1.4; margin-top:8px; margin-bottom:0; }
.paseo-rich-editor :is(h1,h2,h3,h4,h5,h6):first-child { margin-top:0; }
.paseo-rich-editor h1 { font-size:1.4em; } .paseo-rich-editor h2 { font-size:1.25em; }
.paseo-rich-editor h3 { font-size:1.15em; } .paseo-rich-editor h4 { font-size:1.05em; }
.paseo-rich-editor h5 { font-size:1em; } .paseo-rich-editor h6 { font-size:.95em; }
.paseo-rich-editor[data-empty=true]::before { content: attr(data-placeholder); color: var(--psc-editor-placeholder, currentColor); opacity: var(--psc-editor-placeholder-opacity, .5); pointer-events: none; position: absolute; left:0; right:var(--psc-composer-trailing,32px); overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
/* Only atoms show a node selection. A selected paragraph drew a box clipped to its bottom and right edges. */
.paseo-rich-editor [contenteditable="false"].ProseMirror-selectednode { outline: 1px solid currentColor; }
.paseo-rich-editor [data-composer-token] { display: inline; padding: 1px 5px; margin: 0 1px; border-radius: 5px; background: color-mix(in srgb, var(--psc-accent,#3b82f6) 16%, transparent); color: var(--psc-accent,#3b82f6); font-weight: 500; white-space: nowrap; cursor: default; box-decoration-break: clone; -webkit-box-decoration-break: clone; }
.paseo-rich-editor [data-composer-token] svg { vertical-align: -0.125em; margin-right: 3px; }
.paseo-rich-editor [data-composer-token].ProseMirror-selectednode { outline: none; box-shadow: 0 0 0 1.5px var(--psc-accent,#3b82f6); }
`;

function markRule(pattern: RegExp, type: MarkType): InputRule {
  return new InputRule(pattern, (state, match, start, end) => {
    const text = match[1];
    const tr = state.tr
      .insertText(text, start, end)
      .addMark(start, start + text.length, type.create());
    return tr
      .setSelection(TextSelection.create(tr.doc, start + text.length))
      .removeStoredMark(type);
  });
}
function prepareLine(state: EditorState, start: number, end: number) {
  const tr = state.tr;
  const initial = state.doc.resolve(start);
  if (start !== initial.start()) {
    const preceding = state.doc.resolve(start - 1).nodeAfter;
    if (preceding?.type !== richSchema.nodes.hard_break && preceding?.text?.[0] !== "\n")
      return null;
    tr.delete(start - 1, start);
    if (!canSplit(tr.doc, start - 1, 1)) return null;
    tr.split(start - 1, 1);
  }
  const from = tr.mapping.map(start, 1);
  const to = tr.mapping.map(end, 1);
  const resolved = tr.doc.resolve(from);
  let nextBreak: number | null = null;
  resolved.parent.forEach((child, offset) => {
    const position = resolved.start() + offset;
    if (nextBreak === null && child.type === richSchema.nodes.hard_break && position >= to)
      nextBreak = position;
  });
  if (nextBreak !== null) {
    tr.delete(nextBreak, nextBreak + 1);
    if (!canSplit(tr.doc, nextBreak, 1)) return null;
    tr.split(nextBreak, 1);
  }
  return { tr, from, to };
}

function changeBlock(tr: Transaction, position: number, type: NodeType, attrs: Attrs) {
  const resolved = tr.doc.resolve(position);
  const parent = resolved.node(-1);
  const index = resolved.index(resolved.depth - 1);
  if (parent.canReplaceWith(index, index + 1, type)) {
    tr.setBlockType(position, position, type, attrs);
    return tr;
  }
  if (
    type === richSchema.nodes.code_block &&
    parent.type === richSchema.nodes.list_item &&
    index === 0 &&
    canSplit(tr.doc, position, 1, [{ type, attrs }])
  ) {
    tr.split(position, 1, [{ type, attrs }]);
    return tr.setSelection(TextSelection.create(tr.doc, position + 2));
  }
  return null;
}

function blockRule(
  pattern: RegExp,
  type: NodeType,
  attrs: (match: RegExpMatchArray) => Attrs = () => ({}),
  wrap = false,
) {
  return new InputRule(pattern, (state, match, start, end) => {
    const prepared = prepareLine(state, start, end);
    if (!prepared) return null;
    const { tr, from, to } = prepared;
    tr.delete(from, to);
    const attributes = attrs(match);
    if (!wrap) return changeBlock(tr, from, type, attributes);
    const resolved = tr.doc.resolve(from);
    const range = resolved.blockRange();
    const wrapping = range && findWrapping(range, type, attributes);
    if (!range || !wrapping) return null;
    const before = resolved.before();
    tr.wrap(range, wrapping);
    const previous = tr.doc.resolve(before).nodeBefore;
    if (
      previous?.type === type &&
      (type !== richSchema.nodes.ordered_list ||
        previous.attrs.order + previous.childCount === attributes.order) &&
      canJoin(tr.doc, before)
    )
      tr.join(before);
    return tr;
  });
}

function plugins(format: (action: MarkdownAction) => void) {
  const { nodes, marks } = richSchema;
  return [
    inputRules({
      rules: [
        blockRule(/(?:^|(?<=[\ufffc\n]))>\s$/, nodes.blockquote, undefined, true),
        blockRule(
          /(?:^|(?<=[\ufffc\n]))[-+*]\s$/,
          nodes.bullet_list,
          () => ({ tight: true }),
          true,
        ),
        blockRule(
          /(?:^|(?<=[\ufffc\n]))(\d+)\.\s$/,
          nodes.ordered_list,
          (match) => ({ order: Number(match[1]), tight: true }),
          true,
        ),
        blockRule(/(?:^|(?<=[\ufffc\n]))(#{1,6})\s$/, nodes.heading, (match) => ({
          level: match[1].length,
        })),
        blockRule(/(?:^|(?<=[\ufffc\n]))```([\w-]*)\s$/, nodes.code_block, (match) => ({
          params: match[1],
        })),
        markRule(/(?:^|(?<=[\s([{\ufffc]))\*\*(\S(?:[^*\n]*\S)?)\*\*$/, marks.strong),
        markRule(/(?:^|(?<=[\s([{\ufffc]))__(\S(?:[^_\n]*\S)?)__$/, marks.strong),
        markRule(/(?:^|(?<=[\s([{\ufffc]))\*([^*\s](?:[^*\n]*[^*\s])?)\*$/, marks.em),
        markRule(/(?:^|(?<=[\s([{\ufffc]))_([^_\s](?:[^_\n]*[^_\s])?)_$/, marks.em),
        markRule(/`([^`]+)`$/, marks.code),
        markRule(/~~([^~]+)~~$/, marks.strike),
        new InputRule(
          /(?:^|(?<=[\s([{\ufffc]))\[[^\]\n]+\]\([^\n)]+\)$/,
          (state, match, start, end) => {
            const paragraph = parseRichMarkdown(match[0]).firstChild;
            if (
              !paragraph ||
              paragraph.type !== nodes.paragraph ||
              !paragraph.firstChild?.marks.some((mark) => mark.type === marks.link)
            )
              return null;
            const tr = state.tr.replaceWith(start, end, paragraph.content);
            return tr
              .setSelection(TextSelection.create(tr.doc, start + paragraph.content.size))
              .removeStoredMark(marks.link);
          },
        ),
        new InputRule(
          /(?:^|(?<=[\s([{\ufffc]))!\[[^\]\n]*\]\([^\n)]+\)$/,
          (state, match, start, end) => {
            const image = parseRichMarkdown(match[0]).firstChild?.firstChild;
            if (image?.type !== nodes.image) return null;
            const tr = state.tr.replaceWith(start, end, image);
            return tr.setSelection(TextSelection.near(tr.doc.resolve(start + image.nodeSize)));
          },
        ),
        new InputRule(/(?:^|(?<=[\ufffc\n]))(?:---|___|\*\*\*)\s$/, (state, _match, start, end) => {
          const prepared = prepareLine(state, start, end);
          if (!prepared) return null;
          const { tr, from, to } = prepared;
          tr.delete(from, to);
          const position = tr.doc.resolve(from);
          if (
            position.depth !== 1 ||
            !tr.doc.canReplaceWith(position.index(0), position.index(0), nodes.horizontal_rule)
          )
            return null;
          const before = position.before();
          tr.insert(before, nodes.horizontal_rule.create());
          return tr.setSelection(TextSelection.create(tr.doc, before + 2));
        }),
      ],
    }),
    history(),
    editorKeyboardScope(),
    formattingToolbar(format, { codeBlock: true }),
    keymap({
      "Mod-z": undo,
      "Shift-Mod-z": redo,
      "Mod-y": redo,
      "Mod-b": toggleMark(marks.strong),
      "Mod-i": toggleMark(marks.em),
      Backspace: chainCommands(
        backspaceToken,
        backspaceStructure,
        backspaceIntoStructure,
        undoInputRule,
      ),
      Enter: paragraphBreak,
      "Shift-Enter": paragraphBreak,
      Tab: indent,
      "Shift-Tab": outdent,
      "Mod-Enter": exitCode,
    }),
    keymap(baseKeymap),
  ];
}

function inlineMarkdownPasteSlice(paragraph: ProseMirrorNode, text: string): Slice {
  let content = paragraph.content;
  const leading = /^[ \t]+/.exec(text)?.[0];
  const trailing = /[ \t]+$/.exec(text)?.[0];
  // Markdown trims paragraph edges; retain spaces separating the pasted
  // fragment from existing text on either side of the selection.
  if (leading) content = content.addToStart(richSchema.text(leading));
  if (trailing) content = content.addToEnd(richSchema.text(trailing));
  return new Slice(content, 0, 0);
}

function markdownPasteSlice(doc: ProseMirrorNode, selection: Selection, text: string): Slice {
  const source = doc.childCount === 1 ? doc.child(0) : null;
  if (source?.type === richSchema.nodes.paragraph) return inlineMarkdownPasteSlice(source, text);
  if (
    !source ||
    ![richSchema.nodes.bullet_list, richSchema.nodes.ordered_list].includes(source.type)
  )
    return new Slice(doc.content, 0, 0);
  const { $from, $to } = selection;
  const listDepth = $from.depth - 2;
  const mergeList =
    listDepth >= 0 &&
    $from.depth === $to.depth &&
    $from.parent.type === richSchema.nodes.paragraph &&
    $to.parent.type === richSchema.nodes.paragraph &&
    $from.node(listDepth) === $to.node(listDepth) &&
    source.type === $from.node(listDepth).type &&
    source.firstChild?.firstChild?.type === richSchema.nodes.paragraph &&
    source.lastChild?.lastChild?.type === richSchema.nodes.paragraph;
  // Only open through list/item/paragraph when joining a compatible list.
  // Deeper opening can unwrap code or a nested list at the clipboard edge.
  return new Slice(doc.content, mergeList ? 3 : 0, mergeList ? 3 : 0);
}

function literalCodePaste(state: EditorState, text: string): Transaction {
  const transaction = closeHistory(state.tr);
  if (state.selection.$from.parent.type.spec.code) return transaction.insertText(text);
  const marks = state.storedMarks ?? state.selection.$from.marks();
  const nodes: ProseMirrorNode[] = [];
  text.split("\n").forEach((line, index) => {
    if (index) nodes.push(richSchema.nodes.hard_break.create());
    if (line) nodes.push(richSchema.text(line, marks));
  });
  // CommonMark normalizes newlines within one code span to spaces. Separate
  // spans with hard breaks so a multiline literal paste survives reopening.
  return transaction.replaceSelection(new Slice(Fragment.fromArray(nodes), 0, 0));
}

function copyRichSelection(view: EditorView, event: ClipboardEvent): boolean {
  if (!event.clipboardData || view.state.selection.empty) return false;
  const { dom, text } = view.serializeForClipboard(view.state.selection.content());
  dom.firstElementChild?.setAttribute(RICH_CLIPBOARD_MARKER, "true");
  event.clipboardData.clearData();
  event.clipboardData.setData("text/html", dom.innerHTML);
  event.clipboardData.setData("text/plain", text);
  event.preventDefault();
  if (event.type === "cut")
    view.dispatch(view.state.tr.deleteSelection().setMeta("uiEvent", "cut"));
  return true;
}

function formatRichEditor(view: EditorView, action: Exclude<MarkdownAction, "link">) {
  const { nodes, marks } = richSchema;
  const state = view.state;
  const mark = { bold: marks.strong, italic: marks.em, code: marks.code }[
    action as "bold" | "italic" | "code"
  ];
  view.dispatch(closeHistory(view.state.tr));
  // Code over several lines, or inside a code block, is a block: a mark per line would split it.
  if (
    action === "code" &&
    (selectionSpansLines(state) || state.selection.$from.parent.type === nodes.code_block)
  )
    toggleCodeBlock(view.state, view.dispatch);
  else if (mark) toggleMark(mark)(state, view.dispatch);
  else if (action === "heading")
    setBlockType(
      state.selection.$from.parent.type === nodes.heading ? nodes.paragraph : nodes.heading,
      { level: 2 },
    )(state, view.dispatch);
  else if (action === "list") toggleRichList(view);
  else if (action === "quote") {
    if (state.selection.$from.depth > 1 && state.selection.$from.node(-1).type === nodes.blockquote)
      lift(state, view.dispatch);
    else wrapIn(nodes.blockquote)(state, view.dispatch);
  }
}

/** Text before the caret since the last token, break or image: offsets equal positions. */
function textBeforeCaret($from: ResolvedPos): { text: string; from: number } {
  let text = "";
  let from = $from.start();
  $from.parent.forEach((child, offset) => {
    if (offset >= $from.parentOffset) return;
    if (child.isText) text += (child.text ?? "").slice(0, $from.parentOffset - offset);
    else {
      text = "";
      from = $from.start() + offset + child.nodeSize;
    }
  });
  return { text, from };
}

const TOKEN_ICONS: Record<ComposerToken["kind"], IconName> = {
  command: "square-slash",
  skill: "sparkles",
  file: "file",
  directory: "folder",
};

function tokenView(node: ProseMirrorNode) {
  const dom = document.createElement("span");
  dom.contentEditable = "false";
  dom.setAttribute("data-composer-token", node.attrs.kind);
  dom.title = node.attrs.title || node.attrs.text;
  const name = TOKEN_ICONS[node.attrs.kind as ComposerToken["kind"]];
  if (name) dom.append(icon(name, 12));
  dom.append(node.attrs.label);
  return { dom, ignoreMutation: () => true };
}

interface RichTextInputProps extends EditingTextInputProps {
  /** Draft key under which tokens are kept across remounts. */
  tokenKey?: () => string | null;
}

export const RichTextInput = forwardRef<ComposerTextInputHandle, RichTextInputProps>(
  function RichTextInput(props, ref) {
    const mountRef = useRef<HTMLDivElement>(null);
    const viewRef = useRef<EditorView | null>(null);
    const focusMount = useCallback((event: React.MouseEvent<HTMLDivElement>) => {
      if (event.target === event.currentTarget) viewRef.current?.focus();
    }, []);
    const propsRef = useRef(props);
    propsRef.current = props;
    const [initial] = useState(() => ({
      doc: restoreTokens(
        parseRichMarkdown(props.initialValue ?? ""),
        savedTokens(props.tokenKey?.() ?? null),
      ),
      text: props.initialValue ?? "",
    }));
    const savedRef = useRef("");
    // The draft key can arrive after mount; tokens are restored once it is known.
    const keyRef = useRef(props.tokenKey?.() ?? null);
    const originalRef = useRef(initial);
    const liveStateRef = useRef<EditorState | null>(null);
    const snapshotRef = useRef<{
      state: EditorState;
      value: ReturnType<NonNullable<ComposerTextInputHandle["getSnapshot"]>>;
    } | null>(null);
    const publishedRef = useRef(originalRef.current.text);
    const [link, setLink] = useState<{
      from: number;
      to: number;
      href: string;
      doc: EditorState["doc"];
    } | null>(null);
    const closeLink = useCallback(() => setLink(null), []);
    const saveLink = useCallback(
      (href: string) => {
        const view = viewRef.current;
        if (!view || !link || view.state.doc !== link.doc || propsRef.current.editable === false) {
          setLink(null);
          return;
        }
        const tr = closeHistory(view.state.tr).setSelection(
          TextSelection.create(view.state.doc, link.from, link.to),
        );
        if (!href) tr.removeMark(link.from, link.to, richSchema.marks.link);
        else {
          if (link.from === link.to) tr.insertText(href);
          tr.addMark(
            link.from,
            link.from === link.to ? link.from + href.length : link.to,
            richSchema.marks.link.create({
              ...view.state.doc
                .resolve(link.from)
                .nodeAfter?.marks.find((mark) => mark.type === richSchema.marks.link)?.attrs,
              href,
            }),
          );
        }
        view.dispatch(tr);
        setLink(null);
        view.focus();
      },
      [link],
    );
    const snapshot = () => {
      const state = viewRef.current?.state;
      if (!state) return { text: originalRef.current.text, selection: { start: 0, end: 0 } };
      if (snapshotRef.current?.state === state) return snapshotRef.current.value;
      const value = markdownSnapshot(
        state.doc,
        state.selection.from,
        state.selection.to,
        originalRef.current,
      );
      const { $from, empty } = state.selection;
      const typed = textBeforeCaret($from);
      const mention =
        empty && !$from.parent.type.spec.code
          ? findActiveFileMention({ text: typed.text, cursorIndex: typed.text.length })
          : null;
      const fileMention = mention
        ? {
            ...mention,
            start: markdownSnapshot(
              state.doc,
              typed.from + mention.start,
              state.selection.from,
              originalRef.current,
            ).selection.start,
            end: value.selection.start,
          }
        : null;
      const result = { ...value, fileMention };
      snapshotRef.current = { state, value: result };
      return result;
    };
    /** Restores saved tokens when the draft key first appears; true if it dispatched. */
    const syncTokenKey = (view: EditorView): boolean => {
      const key = propsRef.current.tokenKey?.() ?? null;
      if (!key || key === keyRef.current) return false;
      keyRef.current = key;
      if (tokensOf(view.state.doc).length) return false;
      const tr = restoreTokensIn(view.state.tr, savedTokens(key));
      if (!tr.docChanged) return false;
      view.dispatch(tr.setMeta("addToHistory", false));
      return true;
    };
    const publish = () => {
      const view = viewRef.current;
      if (!view) return;
      const next = snapshot();
      view.dom.setAttribute(
        "data-empty",
        String(
          view.state.doc.childCount === 1 &&
            view.state.doc.firstChild?.type.name === "paragraph" &&
            view.state.doc.textContent.length === 0,
        ),
      );
      if (view.composing) return;
      if (syncTokenKey(view)) return;
      if (publishedRef.current !== next.text) {
        publishedRef.current = next.text;
        propsRef.current.onChangeText?.(next.text);
      }
      const key = propsRef.current.tokenKey?.() ?? null;
      const tokens = tokensOf(view.state.doc);
      const saved = `${key}\n${JSON.stringify(tokens)}`;
      if (key && key === keyRef.current && savedRef.current !== saved) {
        savedRef.current = saved;
        saveTokens(key, tokens);
      }
      propsRef.current.onSelectionChange?.({
        nativeEvent: { selection: next.selection },
      } as NativeSyntheticEvent<TextInputSelectionChangeEventData>);
    };
    /**
     * Paseo 0.14 recalls a sent message with Up/Down in an empty composer. A message
     * sent with comments carries `## Comment N` (or, before 1.6.1, `## Comentário N`) blocks after the typed text; the
     * editor shows only the typed text, and while that stays untouched it answers
     * Paseo's recall with the whole message, so Up and Down keep walking the history.
     */
    const recalledRef = useRef<{ raw: string; doc: EditorState["doc"] } | null>(null);
    const recallKeyRef = useRef<{ raw: string; key: string } | null>(null);
    const replacedRef = useRef<string | null>(null);
    const recallSnapshot = () => {
      const value = snapshot();
      const recalled = recallKeyRef.current;
      if (!recalled) return value;
      const { start, end } = value.selection;
      // The typed text is a prefix of the message, so offsets carry over, except
      // that the typed text's last line must count as the message's last line.
      const lastLine =
        recalled.key === "ArrowDown" && start === end && !value.text.slice(start).includes("\n");
      const caret = lastLine ? recalled.raw.length : start;
      return {
        ...value,
        text: recalled.raw,
        selection: lastLine ? { start: caret, end: caret } : value.selection,
      };
    };
    const replace = (
      text: string,
      selection?: { start: number; end: number },
      mode: "replace" | "edit" = "replace",
      literal = false,
    ) => {
      recallKeyRef.current = null;
      replacedRef.current = text;
      const view = viewRef.current;
      if (!view) {
        // Hidden: the text Paseo sets now is what the editor shows when it returns.
        if (liveStateRef.current && serializeRichMarkdown(liveStateRef.current.doc) !== text) {
          const doc = parseRichMarkdown(text);
          originalRef.current = { doc, text };
          publishedRef.current = text;
          liveStateRef.current = null;
        }
        return;
      }
      if (mode === "edit") {
        const current = snapshot();
        const before = current.text;
        let start = 0;
        while (start < before.length && start < text.length && before[start] === text[start])
          start++;
        let oldEnd = before.length;
        let newEnd = text.length;
        while (oldEnd > start && newEnd > start && before[oldEnd - 1] === text[newEnd - 1]) {
          oldEnd--;
          newEnd--;
        }
        const state = view.state;
        const typed = textBeforeCaret(state.selection.$from);
        const literalMention = current.fileMention
          ? findActiveFileMention({ text: typed.text, cursorIndex: typed.text.length })
          : null;
        const oldPosition = (offset: number) => {
          if (offset === 0) return TextSelection.atStart(state.doc).from;
          if (offset === before.length) return TextSelection.atEnd(state.doc).from;
          if (offset === current.selection.start) return state.selection.from;
          if (offset === current.selection.end) return state.selection.to;
          if (literalMention && offset === current.fileMention?.start)
            return typed.from + literalMention.start;
          return documentPosition(state.doc, before, offset);
        };
        const from = oldPosition(start);
        const to = oldPosition(oldEnd);
        const tr = closeHistory(view.state.tr).insertText(text.slice(start, newEnd), from, to);
        if (selection) {
          const nextPosition = (offset: number) => {
            if (offset === text.length) return TextSelection.atEnd(tr.doc).from;
            if (offset === newEnd) return tr.selection.from;
            return documentPosition(tr.doc, text, offset);
          };
          const selectionFrom = nextPosition(selection.start);
          const selectionTo =
            selection.start === selection.end ? selectionFrom : nextPosition(selection.end);
          tr.setSelection(TextSelection.create(tr.doc, selectionFrom, selectionTo));
        }
        view.dispatch(tr);
      } else {
        const key = propsRef.current.tokenKey?.() ?? null;
        keyRef.current = key;
        const doc = restoreTokens(
          literal
            ? richSchema.nodes.doc.create(
                null,
                richSchema.nodes.paragraph.create(null, text ? richSchema.text(text) : null),
              )
            : parseRichMarkdown(text),
          key ? savedTokens(key) : tokensOf(view.state.doc),
        );
        const source = literal ? serializeRichMarkdown(doc) : text;
        const from = selection
          ? documentPosition(doc, text, selection.start)
          : TextSelection.atEnd(doc).from;
        const to =
          !selection || selection.start === selection.end
            ? from
            : documentPosition(doc, text, selection.end);
        originalRef.current = { doc, text: source };
        publishedRef.current = source;
        view.updateState(
          EditorState.create({
            doc,
            selection: TextSelection.create(doc, from, to),
            plugins: plugins(format),
          }),
        );
        publish();
      }
    };
    const applyToken = (choice: TokenChoice): boolean => {
      const view = viewRef.current;
      if (!view || view.composing || propsRef.current.editable === false) return false;
      if (choice.append) {
        const appended = appendTokenTransaction(view.state, choice);
        if (!appended) return false;
        view.dispatch(appended.scrollIntoView());
        return true;
      }
      const { state } = view;
      const { $from, empty } = state.selection;
      if (!empty || $from.parent.type.spec.code) return false;
      const typed = textBeforeCaret($from);
      const range =
        choice.token.kind === "file" || choice.token.kind === "directory"
          ? findActiveFileMention({ text: typed.text, cursorIndex: typed.text.length })
          : findActiveSlashCommand(typed.text, typed.text.length);
      if (!range) return false;
      const from = typed.from + range.start;
      const tr = closeHistory(state.tr).replaceWith(
        from,
        $from.pos,
        tokenNode(choice.token, state.doc.resolve(from + 1).marks()),
      );
      const trailing =
        choice.after.length -
        (choice.before.length - (choice.end - choice.start) + choice.token.text.length);
      if (trailing > 0)
        tr.insertText(
          choice.after.slice(choice.after.length - trailing),
          tr.mapping.map($from.pos),
        );
      // Keep Paseo's text exact: anything else falls back to plain replacement.
      if (serializeRichMarkdown(tr.doc) !== choice.after) return false;
      view.dispatch(tr.scrollIntoView());
      return true;
    };
    const format = useCallback((action: MarkdownAction) => {
      const view = viewRef.current;
      if (!view || propsRef.current.editable === false || view.composing) return;
      const { from, to, $from } = view.state.selection;
      if (action === "link") {
        const current = $from.marks().find((candidate) => candidate.type === richSchema.marks.link);
        const range = from === to ? linkAtCursor(view.state.doc, from) : null;
        setLink({
          from: range?.from ?? from,
          to: range?.to ?? to,
          href: range?.href ?? current?.attrs.href ?? "",
          doc: view.state.doc,
        });
        return;
      }
      formatRichEditor(view, action);
      view.focus();
    }, []);
    useImperativeHandle(ref, () => ({
      focus: () => viewRef.current?.focus(),
      blur: () => viewRef.current?.dom.blur(),
      isFocused: () => viewRef.current?.hasFocus() ?? false,
      getText: () => {
        if (recallKeyRef.current) return recallKeyRef.current.raw;
        const doc = viewRef.current?.state.doc;
        return !doc || doc.eq(originalRef.current.doc)
          ? originalRef.current.text
          : serializeRichMarkdown(doc);
      },
      getSnapshot: recallSnapshot,
      getNativeRef: () => viewRef.current?.dom,
      replaceText: replace,
      applyToken,
      restoreText: (text, inputFormat) =>
        replace(text, undefined, "replace", inputFormat !== "markdown"),
      reset: () => replace(""),
      format,
    }));
    // The composer measures this element in its parent layout phase.
    useLayoutEffect(() => {
      const mount = mountRef.current;
      if (!mount) return;
      const view = new EditorView(mount, {
        state:
          liveStateRef.current?.reconfigure({ plugins: plugins(format) }) ??
          EditorState.create({ doc: originalRef.current.doc, plugins: plugins(format) }),
        editable: () => propsRef.current.editable !== false,
        nodeViews: { composer_token: tokenView },
        attributes: {
          class: "paseo-rich-editor ProseMirror",
          role: "textbox",
          "aria-multiline": "true",
          "aria-label": propsRef.current.accessibilityLabel ?? "",
          "data-testid": propsRef.current.testID ?? "composer-input",
          "data-composer-input": "",
          "data-rich-composer": "",
          "data-placeholder": propsRef.current.placeholder ?? "",
        },
        dispatchTransaction(transaction) {
          const next = view.state.applyTransaction(transaction);
          view.updateState(next.state);
          publish();
        },
        handleKeyDown(editor, event) {
          if (event.isComposing || event.keyCode === 229 || editor.composing) return false;
          const { $from, empty } = editor.state.selection;
          const line =
            $from.parent
              .textBetween(0, $from.parentOffset, "", "\ufffc")
              .split(/[\ufffc\n]/)
              .pop() ?? "";
          const fence = /^```([\w-]*)$/.exec(line);
          // A line holding only a fence starts a code block on Enter too: sending "```" alone
          // is never what the user meant.
          if (
            event.key === "Enter" &&
            !event.metaKey &&
            !event.ctrlKey &&
            !event.altKey &&
            empty &&
            $from.parent.type === richSchema.nodes.paragraph &&
            fence
          ) {
            const prepared = prepareLine(
              editor.state,
              editor.state.selection.from - line.length,
              editor.state.selection.from,
            );
            if (prepared) {
              prepared.tr.delete(prepared.from, prepared.to);
              const tr = changeBlock(prepared.tr, prepared.from, richSchema.nodes.code_block, {
                params: fence[1],
              });
              if (tr) {
                event.preventDefault();
                editor.dispatch(tr);
                return true;
              }
            }
          }
          // The host owns Enter for submission; Shift+Enter is a structural editor break.
          if (event.key === "Enter" && event.shiftKey && !event.metaKey && !event.ctrlKey) {
            event.preventDefault();
            paragraphBreak(editor.state, editor.dispatch, editor);
            return true;
          }
          const arrow =
            (event.key === "ArrowUp" || event.key === "ArrowDown") &&
            !event.shiftKey &&
            !event.metaKey &&
            !event.ctrlKey &&
            !event.altKey;
          const recalled = recalledRef.current;
          recallKeyRef.current =
            arrow && recalled?.doc === editor.state.doc
              ? { raw: recalled.raw, key: event.key }
              : null;
          replacedRef.current = null;
          try {
            propsRef.current.onKeyPress?.({
              nativeEvent: {
                key: event.key,
                metaKey: event.metaKey,
                ctrlKey: event.ctrlKey,
                shiftKey: event.shiftKey,
                altKey: event.altKey,
                isComposing: event.isComposing,
                keyCode: event.keyCode,
              },
              preventDefault: () => event.preventDefault(),
            } as unknown as NativeSyntheticEvent<TextInputKeyPressEventData>);
          } finally {
            recallKeyRef.current = null;
          }
          const raw = replacedRef.current;
          replacedRef.current = null;
          if (arrow && raw !== null && event.defaultPrevented) {
            // Paseo has just recalled `raw`; keep only what the user typed.
            const typed = splitComments(raw)?.text ?? "";
            if (typed.trim() && typed !== raw) {
              replace(typed);
              propsRef.current.onChangeText?.(typed);
              recalledRef.current = viewRef.current
                ? { raw, doc: viewRef.current.state.doc }
                : null;
            } else recalledRef.current = null;
          }
          return event.defaultPrevented;
        },
        clipboardTextSerializer(slice) {
          if (view.state.selection.$from.parent.type.spec.code)
            return slice.content.textBetween(0, slice.content.size, "\n", "\n");
          return richSerializer.serialize(richSchema.nodes.doc.create(null, slice.content));
        },
        handlePaste(editor, event) {
          if (propsRef.current.editable === false || event.clipboardData?.files.length)
            return false;
          const text = event.clipboardData?.getData("text/plain").replace(/\r\n?/g, "\n");
          if (!text) return false;
          const marks = editor.state.storedMarks ?? editor.state.selection.$from.marks();
          const inCode =
            editor.state.selection.$from.parent.type.spec.code ||
            marks.some((mark) => mark.type === richSchema.marks.code);
          if (inCode) {
            editor.dispatch(
              literalCodePaste(editor.state, text)
                .setMeta("paste", true)
                .setMeta("uiEvent", "paste")
                .scrollIntoView(),
            );
            return true;
          }
          // ProseMirror's own HTML clipboard slice retains rich structure.
          if (event.clipboardData?.getData("text/html").includes(RICH_CLIPBOARD_MARKER))
            return false;
          const doc = parseRichMarkdown(text);
          const inline = doc.childCount === 1 && doc.child(0).type === richSchema.nodes.paragraph;
          const plain =
            text.trim().length === 0 ||
            (inline &&
              doc
                .child(0)
                .textBetween(0, doc.child(0).content.size, "\n", "\n")
                .replace(/\s/g, "") === text.replace(/\s/g, ""));
          const transaction = closeHistory(editor.state.tr);
          // Preserve unfenced code/log indentation without changing Markdown
          // lists or quotes into code. Those already have parsed block structure.
          if (plain && /\n[ \t]+\S/.test(text))
            transaction.replaceSelection(
              new Slice(
                Fragment.from(richSchema.nodes.code_block.create(null, richSchema.text(text))),
                0,
                0,
              ),
            );
          else if (plain) transaction.insertText(text);
          else transaction.replaceSelection(markdownPasteSlice(doc, editor.state.selection, text));
          editor.dispatch(
            transaction.setMeta("paste", true).setMeta("uiEvent", "paste").scrollIntoView(),
          );
          return true;
        },
        // ProseMirror turns Cmd+click (Ctrl+click off macOS) on text into a node
        // selection of the paragraph or list around it: the caret disappears and
        // the next keystroke replaces the whole block. Place the caret instead;
        // atoms (tokens, images, rules) keep their node selection.
        handleClick: (editor, pos, event) => {
          if (!event.metaKey && !event.ctrlKey) return false;
          if (propsRef.current.editable === false) return false;
          if (event.target instanceof Element && event.target.closest('[contenteditable="false"]'))
            return false;
          editor.dispatch(
            editor.state.tr.setSelection(TextSelection.near(editor.state.doc.resolve(pos))),
          );
          return true;
        },
        handleDOMEvents: {
          copy: copyRichSelection,
          cut: (editor, event) =>
            propsRef.current.editable === false ? false : copyRichSelection(editor, event),
          paste: (_view, event) => {
            if (
              !(event instanceof ClipboardEvent) ||
              !Array.from(event.clipboardData?.files ?? []).some((file) =>
                file.type.startsWith("image/"),
              )
            )
              return false;
            // The composer shell owns file/image attachments; keep the rich
            // editor from also inserting the clipboard HTML into its document.
            event.preventDefault();
            return true;
          },
          focus: (_view, event) => {
            propsRef.current.onFocus?.(
              event as unknown as Parameters<NonNullable<EditingTextInputProps["onFocus"]>>[0],
            );
            return false;
          },
          blur: (_view, event) => {
            propsRef.current.onBlur?.(
              event as unknown as Parameters<NonNullable<EditingTextInputProps["onBlur"]>>[0],
            );
            return false;
          },
          compositionend: () => {
            queueMicrotask(publish);
            return false;
          },
        },
      });
      viewRef.current = view;
      publish();
      if (propsRef.current.autoFocus) view.focus();
      return () => {
        // Paseo 0.13.0 keeps a hidden composer in React Activity: effects rerun on return
        // without a render. Rebuilding from the first document would publish stale text.
        liveStateRef.current = view.state;
        viewRef.current = null;
        view.destroy();
      };
    }, [format]);
    // The bridge re-renders once it resolves its composer, which gives the draft key.
    useLayoutEffect(() => {
      const view = viewRef.current;
      if (view && !view.composing) syncTokenKey(view);
    });
    useEffect(() => {
      const view = viewRef.current;
      if (!view) return;
      view.setProps({ editable: () => props.editable !== false });
      view.dom.setAttribute("aria-label", props.accessibilityLabel ?? "");
      view.dom.setAttribute("aria-disabled", String(props.editable === false));
      view.dom.setAttribute("data-placeholder", props.placeholder ?? "");
    }, [props.editable, props.accessibilityLabel, props.placeholder]);
    const flat = StyleSheet.flatten(props.style);
    // Paseo gives its input the theme's text and placeholder colors; without them the editor
    // inherited the page's black, unreadable on a dark theme. The theme's CSS variable covers a
    // Paseo that passes no text color.
    const textColor = typeof flat?.color === "string" ? flat.color : undefined;
    const placeholderColor =
      typeof props.placeholderTextColor === "string" ? props.placeholderTextColor : undefined;
    const wrapperStyle = useMemo(
      () =>
        ({
          fontFamily: flat?.fontFamily,
          color: textColor ?? "var(--colors-foreground, inherit)",
          // Paseo's placeholder color as given; without one, the text color at half opacity.
          ...(placeholderColor
            ? {
                "--psc-editor-placeholder": placeholderColor,
                "--psc-editor-placeholder-opacity": "1",
              }
            : {}),
          overflowY: "auto" as const,
          boxSizing: "border-box" as const,
          display: "flex",
          flexDirection: "column" as const,
        }) as React.CSSProperties,
      [flat?.fontFamily, textColor, placeholderColor],
    );
    return (
      <div style={wrapperStyle} data-rich-composer-frame="">
        <style>{CSS + FORMATTING_CSS}</style>
        <div ref={mountRef} style={MOUNT_STYLE} onClick={focusMount} />
        {link && (
          <Suspense fallback={null}>
            <LinkEditor href={link.href} onSave={saveLink} onClose={closeLink} />
          </Suspense>
        )}
      </div>
    );
  },
);
