import { defineRpc, defineSettings, settingsRpc } from "@getpaseo/plugin";
import { z } from "zod";
import { translate } from "./i18n";

export const PLUGIN_ID = "smooth-chat";
/**
 * IDs this plugin had before. Smooth Chat was Chat Plus (`session-comments`) until Smooth Chat 1.0.0: drafts,
 * sent messages and stored data made then still carry the old ID, and stay this plugin's.
 */
export const LEGACY_PLUGIN_IDS: readonly string[] = ["session-comments"];
export const isOwnPluginId = (id: unknown): boolean =>
  id === PLUGIN_ID || (typeof id === "string" && LEGACY_PLUGIN_IDS.includes(id));
export const CommentSchema = z.object({
  id: z.string().min(1),
  source: z.object({ serverId: z.string(), agentId: z.string(), messageId: z.string() }),
  quote: z.string().min(1),
  comment: z.string().trim().min(1),
  anchors: z.array(
    z.object({ blockId: z.string(), start: z.number(), end: z.number(), text: z.string() }),
  ),
  /** The file the quote came from, for a comment made outside a chat (Markdown Plus). */
  file: z.string().min(1).optional(),
});
export type SessionComment = z.infer<typeof CommentSchema>;
export const SubmissionSchema = z.object({
  agentId: z.string(),
  clientMessageId: z.string(),
  text: z.string(),
  comments: z.array(CommentSchema),
  /** When it was sent (ISO). Missing on messages sent before 1.17.1 until the host dates them. */
  sentAt: z.string().optional(),
});
export type CommentSubmission = z.infer<typeof SubmissionSchema>;
export const comments = defineSettings({
  id: "comments",
  scope: "host",
  version: 1,
  schema: z.object({
    records: z.record(z.string(), CommentSchema).default({}),
    messages: z.record(z.string(), SubmissionSchema).default({}),
  }),
});
export const commentRpc = settingsRpc(comments.id);
export type CommentValues = z.output<typeof comments.schema>;

/** One change to the comment store: what an action on the client asks the host to do. */
export const CommentChangeSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("save"), record: CommentSchema }),
  z.object({ type: z.literal("discard"), id: z.string().min(1) }),
  z.object({ type: z.literal("remember"), submission: SubmissionSchema }),
]);
export type CommentChange = z.infer<typeof CommentChangeSchema>;

/** The store after `changes`, in order. Applying the same changes twice gives the same store. */
export function applyCommentChanges(
  values: CommentValues,
  changes: readonly CommentChange[],
): CommentValues {
  let { records, messages } = values;
  for (const change of changes) {
    if (change.type === "save") records = { ...records, [change.record.id]: change.record };
    else if (change.type === "discard") {
      if (!(change.id in records)) continue;
      records = { ...records };
      delete records[change.id];
    } else messages = { ...messages, [change.submission.clientMessageId]: change.submission };
  }
  return { ...values, records, messages };
}

export const PRUNE_AFTER_MS = 30 * 24 * 60 * 60 * 1000;

export interface PruneResult {
  values: CommentValues;
  /** Sent messages older than the limit, removed with the records only they held. */
  messages: number;
  records: number;
  /** Messages that got a `sentAt` now. */
  dated: number;
}

/**
 * Removes sent messages older than `maxAge` and the comment records only they held. A record that
 * no message holds was never sent (a chip in a composer, or one still saving) and always stays.
 * A message without `sentAt` is dated with `latestSend(agentId)`, the agent's last user message,
 * which is never earlier than the real send; with no such date, with `now`. Either way a message
 * goes only once it is surely older than `maxAge`.
 */
export function pruneComments(
  values: CommentValues,
  now: number,
  latestSend: (agentId: string) => number | undefined,
  maxAge = PRUNE_AFTER_MS,
): PruneResult {
  const kept: CommentValues["messages"] = {};
  const removed: CommentSubmission[] = [];
  let dated = 0;
  for (const [key, message] of Object.entries(values.messages)) {
    let sentAt = message.sentAt ? Date.parse(message.sentAt) : NaN;
    let next = message;
    if (Number.isNaN(sentAt)) {
      const bound = latestSend(message.agentId);
      sentAt = Math.min(bound !== undefined && Number.isFinite(bound) ? bound : now, now);
      next = { ...message, sentAt: new Date(sentAt).toISOString() };
      dated += 1;
    }
    if (now - sentAt > maxAge) removed.push(message);
    else kept[key] = next;
  }
  const stillHeld = new Set(
    Object.values(kept).flatMap((message) => message.comments.map((comment) => comment.id)),
  );
  const gone = new Set(
    removed.flatMap((message) =>
      message.comments.map((comment) => comment.id).filter((id) => !stillHeld.has(id)),
    ),
  );
  const records = Object.fromEntries(
    Object.entries(values.records).filter(([id]) => !gone.has(id)),
  );
  return {
    values: { ...values, records, messages: kept },
    messages: removed.length,
    records: Object.keys(values.records).length - Object.keys(records).length,
    dated,
  };
}

/** The part of the store about one agent: its comments and its sent messages. */
export function agentComments(values: CommentValues, agentId: string): CommentValues {
  return {
    records: Object.fromEntries(
      Object.entries(values.records).filter(([, record]) => record.source.agentId === agentId),
    ),
    messages: Object.fromEntries(
      Object.entries(values.messages).filter(([, message]) => message.agentId === agentId),
    ),
  };
}

/**
 * Reads the comments of one agent. Reading the whole store took seconds on a remote host each
 * time the app opened, and grows with every comment ever made.
 */
export const commentReadRpc = defineRpc({
  name: "comments.read",
  input: z.object({ agentId: z.string().min(1) }),
  output: z.discriminatedUnion("status", [
    z.object({ status: z.literal("ready"), values: comments.schema }),
    z.object({ status: z.literal("failed"), error: z.string() }),
  ]),
});

/**
 * Applies changes on the host, which answers in a few bytes. With the settings RPCs, every action
 * read the whole store and wrote it back, so a remote host moved the store three times per action.
 * `unsupported` means the host cannot do it here (no store file yet, or not where it looks), and
 * the client then uses the settings RPCs.
 */
export const commentChangeRpc = defineRpc({
  name: "comments.change",
  input: z.object({ changes: z.array(CommentChangeSchema).min(1) }),
  output: z.discriminatedUnion("status", [
    z.object({ status: z.literal("saved") }),
    z.object({ status: z.literal("unsupported"), reason: z.enum(["missing", "location"]) }),
    z.object({ status: z.literal("conflict") }),
    z.object({ status: z.literal("failed"), error: z.string() }),
  ]),
});

/**
 * The search of the attachment sources this plugin registers for a moment to attach through
 * Paseo's composer API (`client/composers.ts`). They never reach the attach menu, so it finds nothing.
 */
export const attachmentSearchRpc = defineRpc({
  name: "attachments.search",
  input: z.object({ query: z.string() }),
  output: z.object({
    items: z.array(
      z.object({
        id: z.string(),
        identifier: z.string(),
        title: z.string(),
        subtitle: z.string().optional(),
        url: z.string().url(),
        text: z.string(),
        resourceType: z.string(),
      }),
    ),
  }),
});

export interface CommentAttachment {
  kind: "plugin_resource";
  /** `PLUGIN_ID`, or a legacy ID in a draft saved before Smooth Chat 1.0.0. */
  pluginId: string;
  sourceId: "comments";
  sourceTitle: string;
  sourceIcon: string;
  item: {
    id: string;
    identifier: string;
    title: string;
    subtitle: string;
    url: string;
    text: string;
    resourceType: string;
  };
}

export function isCommentAttachment(value: unknown): value is CommentAttachment {
  const candidate = value as Partial<CommentAttachment> | null;
  return (
    candidate?.kind === "plugin_resource" &&
    isOwnPluginId(candidate.pluginId) &&
    candidate.sourceId === "comments"
  );
}

/** A comment pill saved under a legacy ID, which `withCurrentPluginId` moves to this one. */
export function isLegacyCommentAttachment(value: unknown): boolean {
  return isCommentAttachment(value) && value.pluginId !== PLUGIN_ID;
}

/** The same attachments, with every legacy comment pill moved to `PLUGIN_ID`; order kept. */
export function withCurrentPluginId<T>(attachments: T[]): T[] {
  return attachments.map((attachment) =>
    isLegacyCommentAttachment(attachment) ? { ...attachment, pluginId: PLUGIN_ID } : attachment,
  );
}

/** How comment pills are labeled, as an attachment source of Paseo's composer API. */
export function commentSource() {
  return { id: "comments", title: translate("sourceTitle"), icon: "MessageSquare" } as const;
}

/** A comment pill as the composer API lists it (source and item), as the whole attachment. */
export function commentAttachment(item: {
  id: string;
  identifier: string;
  title: string;
  subtitle?: string;
  url: string;
  text: string;
  resourceType: string;
}): CommentAttachment {
  const source = commentSource();
  return {
    kind: "plugin_resource",
    pluginId: PLUGIN_ID,
    sourceId: source.id,
    sourceTitle: source.title,
    sourceIcon: source.icon,
    item: { ...item, subtitle: item.subtitle ?? "" },
  };
}

export function attachmentForComment(record: SessionComment, number: number): CommentAttachment {
  return {
    kind: "plugin_resource",
    pluginId: PLUGIN_ID,
    sourceId: "comments",
    sourceTitle: translate("sourceTitle"),
    sourceIcon: "MessageSquare",
    item: {
      id: record.id,
      identifier: translate("commentNumber", { number }),
      title: record.comment,
      subtitle: record.quote,
      resourceType: "session-comment",
      url: `https://paseo.sh/#session-comment=${encodeURIComponent(record.id)}`,
      text: commentBlock(number, record),
    },
  };
}

/**
 * One numbered block of a sent message. `question` blocks are side chat questions asked from
 * a selection (`## Question N`); a missing kind is a comment, as before 1.7.0.
 */
export type SentComment = Pick<SessionComment, "quote" | "comment" | "file"> & { kind?: SentKind };
export type SentKind = "comment" | "question";

/**
 * The agent-facing format is fixed in every language. Since 1.6.1 new messages use
 * `## Comment N`; `## Comentário N`, sent by earlier versions, is still read, also mixed
 * with the new heading in one message. Plugin versions before 1.6.0 read only the old one.
 * Since 1.7.0 a side chat question uses `## Question N` with `### User question`; comments
 * and questions are numbered separately, so a message can carry several of each.
 */
const BLOCKS: Record<SentKind, { headings: readonly string[]; note: string }> = {
  comment: { headings: ["Comment", "Comentário"], note: "\n\n### User comment\n\n" },
  question: { headings: ["Question"], note: "\n\n### User question\n\n" },
};
const KINDS = Object.keys(BLOCKS) as SentKind[];
/**
 * Since 1.23.0 a comment on a file names it between the quote and the note. Quote lines all start
 * with `> `, so this heading never comes from the quote. Earlier versions read it as quote lines.
 */
const FILE_NOTE = "\n\n### File\n\n";
const SELECTED_HEAD = "### Selected text\n\n";
const blockHead = (number: number, heading: string) =>
  `## ${heading} ${number}\n\n${SELECTED_HEAD}`;
/** Length of the `kind` block `number` heading at `cursor`, or -1. */
function headAt(text: string, cursor: number, kind: SentKind, number: number): number {
  for (const heading of BLOCKS[kind].headings) {
    const head = blockHead(number, heading);
    if (text.startsWith(head, cursor)) return head.length;
  }
  return -1;
}
/** Where the next `\n\n` plus a heading for one of `next` starts, from `from`, or -1. */
function findHead(text: string, next: Record<SentKind, number>, from: number): number {
  let found = -1;
  for (const kind of KINDS)
    for (const heading of BLOCKS[kind].headings) {
      const index = text.indexOf(`\n\n${blockHead(next[kind], heading)}`, from);
      if (index >= 0 && (found < 0 || index < found)) found = index;
    }
  return found;
}

/** What the agent reads for one block; every quote line starts with `> `. */
export function commentBlock(number: number, { quote, comment, kind, file }: SentComment): string {
  const block = BLOCKS[kind ?? "comment"];
  const quoted = quote
    .split("\n")
    .map((line) => `> ${line}`)
    .join("\n");
  const source = file ? `${FILE_NOTE}${file}` : "";
  return `${blockHead(number, block.headings[0])}${quoted}${source}${block.note}${comment}`;
}

/** The quote and the file of a block, from what lies between its head and its note. */
export function readQuote(raw: string): { quote: string; file?: string } {
  const at = raw.indexOf(FILE_NOTE);
  const file = at < 0 ? "" : raw.slice(at + FILE_NOTE.length).trim();
  const quote = (at < 0 ? raw : raw.slice(0, at))
    .split("\n")
    .map((line) => line.replace(/^> ?/, ""))
    .join("\n");
  return file ? { quote, file } : { quote };
}

/** The file a comment pill's text names, or undefined. */
export function blockFile(text: string): string | undefined {
  const start = text.indexOf(SELECTED_HEAD);
  const end = text.indexOf(BLOCKS.comment.note);
  if (start < 0 || end < start) return undefined;
  return readQuote(text.slice(start + SELECTED_HEAD.length, end)).file;
}

/**
 * Comments travel in the message text, after what the user typed, so every client shows them:
 * a plugin only sees a sent message's text, never its attachments. Each kind counts from 1.
 */
export function appendComments(text: string, comments: readonly SentComment[]): string {
  const counts: Record<SentKind, number> = { comment: 0, question: 0 };
  const blocks = comments.map((comment) =>
    commentBlock(++counts[comment.kind ?? "comment"], comment),
  );
  return [text.trimEnd(), ...blocks].filter(Boolean).join("\n\n");
}

/** Number of each block in `comments`, counted per kind, for labels. */
export function blockNumbers(comments: readonly SentComment[]): number[] {
  const counts: Record<SentKind, number> = { comment: 0, question: 0 };
  return comments.map((comment) => ++counts[comment.kind ?? "comment"]);
}

/** Splits a sent message into what the user typed and its blocks; null without any. */
export function splitComments(text: string): { text: string; comments: SentComment[] } | null {
  const next: Record<SentKind, number> = { comment: 1, question: 1 };
  const startsWithBlock = KINDS.some((kind) => headAt(text, 0, kind, 1) >= 0);
  const first = startsWithBlock ? 0 : findHead(text, next, 0);
  if (first < 0) return null;
  const comments: SentComment[] = [];
  let cursor = first === 0 ? 0 : first + 2;
  while (cursor < text.length) {
    let kind: SentKind | null = null;
    let head = -1;
    for (const candidate of KINDS) {
      head = headAt(text, cursor, candidate, next[candidate]);
      if (head >= 0) {
        kind = candidate;
        break;
      }
    }
    if (!kind) return null;
    const quoteStart = cursor + head;
    const noteHead = BLOCKS[kind].note;
    const noteStart = text.indexOf(noteHead, quoteStart);
    if (noteStart < 0) return null;
    next[kind] += 1;
    const following = findHead(text, next, noteStart);
    const end = following < 0 ? text.length : following;
    const { quote, file } = readQuote(text.slice(quoteStart, noteStart));
    const comment = text.slice(noteStart + noteHead.length, end).trimEnd();
    comments.push({
      quote,
      comment,
      ...(file ? { file } : {}),
      ...(kind === "comment" ? {} : { kind }),
    });
    cursor = following < 0 ? text.length : following + 2;
  }
  return { text: text.slice(0, first), comments };
}

export function renumberComments<T>(attachments: T[]): T[] {
  let number = 0;
  return attachments.map((attachment) => {
    if (!isCommentAttachment(attachment)) return attachment;
    number += 1;
    return {
      ...attachment,
      pluginId: PLUGIN_ID,
      sourceTitle: translate("sourceTitle"),
      item: {
        ...attachment.item,
        identifier: translate("commentNumber", { number }),
        text: attachment.item.text.replace(
          /^## (?:Comentário|Comment) \d+\n/,
          `## ${BLOCKS.comment.headings[0]} ${number}\n`,
        ),
      },
    } as T;
  });
}
