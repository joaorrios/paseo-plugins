import type { Node } from "prosemirror-model";
import { closeHistory } from "prosemirror-history";
import { EditorState, Selection, TextSelection, type Transaction } from "prosemirror-state";
import {
  findActiveFileMention,
  formatQuotedFileMentionPath,
  type FileMentionRange,
} from "./file-mention-autocomplete";
import { richSchema, serializeRichMarkdown } from "./rich-markdown";
import { PLUGIN_ID } from "../shared/comments";

export type TokenKind = "command" | "skill" | "file" | "directory";

export interface ComposerToken {
  kind: TokenKind;
  /** Exactly what Paseo inserted and what the agent receives. */
  text: string;
  label: string;
  title: string;
}

/** An autocomplete choice applied by Paseo, waiting for the editor to show it. */
export interface TokenChoice {
  before: string;
  after: string;
  start: number;
  end: number;
  token: ComposerToken;
  /** A command clicked in a reply: Paseo adds it at the end of the draft, then a space. */
  append?: boolean;
}

/** The option shapes of Paseo 0.12.0 and 0.13.0 `useAgentAutocomplete`. */
interface AutocompleteOption {
  type?: string;
  id?: string;
  kind?: string;
  entryPath?: string;
  mention?: FileMentionRange;
}

const INVALID_SLASH_QUERY = /[/\s"']/;

// Same rules as Paseo's `findActiveSlashCommand`.
export function findActiveSlashCommand(text: string, cursorIndex: number) {
  const cursor = Math.max(0, Math.min(cursorIndex, text.length));
  const beforeCursor = text.slice(0, cursor);
  for (
    let slash = beforeCursor.lastIndexOf("/");
    slash >= 0;
    slash = slash === 0 ? -1 : beforeCursor.lastIndexOf("/", slash - 1)
  ) {
    const previous = slash > 0 ? text[slash - 1] : "";
    if (previous && !/\s/.test(previous)) continue;
    if (INVALID_SLASH_QUERY.test(beforeCursor.slice(slash + 1))) continue;
    return { start: slash, end: cursor, inline: slash > 0 };
  }
  return null;
}

function baseName(path: string): string {
  return path.replace(/\/+$/, "").split("/").pop() || path;
}

/**
 * Finds which listed option produced `next`. Returns null for anything else,
 * so typed, pasted or dictated text never becomes a token.
 */
export function chooseToken(
  previous: string,
  cursorIndex: number,
  next: string,
  options: readonly unknown[],
  commandKind: (name: string) => string | undefined,
): TokenChoice | null {
  const slash = findActiveSlashCommand(previous, cursorIndex);
  const mention = findActiveFileMention({ text: previous, cursorIndex });
  for (const candidate of options as AutocompleteOption[]) {
    if (!candidate || typeof candidate !== "object") continue;
    if (candidate.type === "workspace_entry" && typeof candidate.entryPath === "string") {
      const range = mention ?? candidate.mention;
      if (!range) continue;
      const text = formatQuotedFileMentionPath(candidate.entryPath);
      const after = previous.slice(0, range.start) + text + previous.slice(range.end);
      if (after !== next) continue;
      const kind = candidate.kind === "directory" ? "directory" : "file";
      return {
        before: previous,
        after,
        start: range.start,
        end: range.end,
        token: {
          kind,
          text,
          label: `@${baseName(candidate.entryPath)}`,
          title: candidate.entryPath,
        },
      };
    }
    if (!candidate.type?.endsWith("_command") || typeof candidate.id !== "string") continue;
    if (!slash) continue;
    const text = `/${candidate.id}`;
    const joined = previous.slice(0, slash.start) + text + previous.slice(slash.end);
    const after = slash.end === previous.length ? `${joined} ` : joined;
    if (after !== next) continue;
    const skill =
      candidate.type === "provider_command" &&
      (slash.inline || commandKind(candidate.id) === "skill");
    return {
      before: previous,
      after,
      start: slash.start,
      end: slash.end,
      token: { kind: skill ? "skill" : "command", text, label: text, title: "" },
    };
  }
  return null;
}

/**
 * A command clicked in a reply (Paseo 0.15.0 `insertCommand`). Its text is known only when
 * Paseo writes it, so `takeTokenChoice` fills in `before` and `after`.
 */
export function appendedCommand(command: string, kind: string | undefined): TokenChoice {
  return {
    before: "",
    after: "",
    start: 0,
    end: 0,
    append: true,
    token: {
      kind: kind === "skill" ? "skill" : "command",
      text: command,
      label: command,
      title: "",
    },
  };
}

/**
 * Adds an appended command's block after the last line, as Paseo appends its text. Null when
 * the result would differ from Paseo's text, so the caller falls back to plain text.
 */
export function appendTokenTransaction(
  state: EditorState,
  choice: TokenChoice,
): Transaction | null {
  const { schema } = state;
  const current = serializeRichMarkdown(state.doc);
  if (!choice.after.startsWith(current)) return null;
  const lead = choice.after.slice(current.length, -choice.token.text.length - 1);
  if (lead !== "" && lead !== " ") return null;
  const end = Selection.atEnd(state.doc);
  if (!(end instanceof TextSelection) || end.$from.parent.type.spec.code) return null;
  // Typed mid-draft, Paseo lists a provider command as a skill; keep that look.
  const token = current.trim() ? { ...choice.token, kind: "skill" as const } : choice.token;
  const tr = closeHistory(state.tr);
  let position = end.from;
  if (lead) {
    tr.insert(position, schema.text(lead));
    position += lead.length;
  }
  tr.insert(position, tokenNode(token));
  position += 1;
  tr.insert(position, schema.text(" "));
  position += 1;
  tr.setSelection(TextSelection.create(tr.doc, position));
  return serializeRichMarkdown(tr.doc) === choice.after ? tr : null;
}

export function tokenNode(token: ComposerToken, marks?: Node["marks"]): Node {
  return richSchema.nodes.composer_token.create(token, null, marks);
}

export function tokensOf(doc: Node): ComposerToken[] {
  const tokens: ComposerToken[] = [];
  doc.descendants((node) => {
    if (node.type === richSchema.nodes.composer_token)
      tokens.push({ ...node.attrs } as ComposerToken);
  });
  return tokens;
}

function boundaryAfter(token: ComposerToken, next: string | undefined): boolean {
  if (!next) return true;
  // A quoted path closes itself; a command name must not continue.
  return token.text.endsWith('"') || !/[\p{L}\p{N}_\-:./]/u.test(next);
}

/**
 * Turns saved tokens back into nodes, in order, where their text still stands
 * alone. A token whose text was edited away stays plain text.
 */
export function restoreTokens(doc: Node, tokens: readonly ComposerToken[]): Node {
  return restoreTokensIn(EditorState.create({ doc }).tr, tokens).doc;
}

/** Same as restoreTokens, as steps on `tr`, so an open editor keeps its selection. */
export function restoreTokensIn(tr: Transaction, tokens: readonly ComposerToken[]): Transaction {
  const doc = tr.doc;
  if (!tokens.length) return tr;
  const ranges: { from: number; to: number; token: ComposerToken; marks: Node["marks"] }[] = [];
  let index = 0;
  doc.descendants((node, position, parent) => {
    if (index >= tokens.length) return false;
    if (parent?.type.spec.code) return false;
    if (!node.isText || node.marks.some((mark) => mark.type === richSchema.marks.code)) return true;
    const value = node.text ?? "";
    let offset = 0;
    while (index < tokens.length) {
      const token = tokens[index]!;
      const found = value.indexOf(token.text, offset);
      if (found < 0) break;
      const previous = value[found - 1];
      const startsAlone = token.text.startsWith('"') || !previous || /\s/.test(previous);
      if (startsAlone && boundaryAfter(token, value[found + token.text.length])) {
        ranges.push({
          from: position + found,
          to: position + found + token.text.length,
          token,
          marks: node.marks,
        });
        index++;
      }
      offset = found + 1;
    }
    return false;
  });
  for (const range of ranges.reverse())
    tr.replaceWith(range.from, range.to, tokenNode(range.token, range.marks));
  return tr;
}

// Tokens per draft key, so a reopened draft shows its blocks again.
const STORE_KEY = `${PLUGIN_ID}:composer-tokens`;
const STORE_LIMIT = 200;

function readStore(): Record<string, ComposerToken[]> {
  try {
    const value = JSON.parse(localStorage.getItem(STORE_KEY) ?? "{}") as unknown;
    return value && typeof value === "object" ? (value as Record<string, ComposerToken[]>) : {};
  } catch {
    return {};
  }
}

export function savedTokens(key: string | null): ComposerToken[] {
  if (!key) return [];
  const tokens = readStore()[key];
  return Array.isArray(tokens) ? tokens : [];
}

export function saveTokens(key: string | null, tokens: readonly ComposerToken[]): void {
  if (!key) return;
  const store = readStore();
  if (JSON.stringify(store[key] ?? []) === JSON.stringify(tokens)) return;
  delete store[key];
  if (tokens.length) store[key] = [...tokens];
  const keys = Object.keys(store);
  for (const stale of keys.slice(0, Math.max(0, keys.length - STORE_LIMIT))) delete store[stale];
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(store));
  } catch {
    // Storage can be full or disabled; blocks then last only while the editor is open.
  }
}

// Paseo applies a choice by calling the composer's replaceText synchronously
// from setUserInput. The choice waits here only for that call.
let pending: TokenChoice | null = null;

export function withTokenChoice(choice: TokenChoice | null, apply: () => void): void {
  pending = choice;
  try {
    apply();
  } finally {
    pending = null;
  }
}

/**
 * Whether Paseo's write of a choice leaves the caret where the block would put it. An appended
 * command comes with the caret after it. A list choice comes with no caret up to Paseo 0.17;
 * from 0.18 Paseo's MessageInput adds one at the end of the text when the caller gave none.
 */
export function tokenChoiceSelectionFits(
  choice: TokenChoice,
  text: string,
  selection: { start: number; end: number } | undefined,
): boolean {
  const caretAtEnd = selection?.start === text.length && selection.end === text.length;
  return caretAtEnd || (!choice.append && !selection);
}

export function takeTokenChoice(text: string): TokenChoice | null {
  let choice: TokenChoice | null = null;
  if (pending?.append) {
    const tail = `${pending.token.text} `;
    if (text.endsWith(tail))
      choice = { ...pending, before: text.slice(0, -tail.length), after: text };
  } else if (pending?.after === text) choice = pending;
  pending = null;
  return choice;
}
