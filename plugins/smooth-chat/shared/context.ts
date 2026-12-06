// Context: select a passage in a chat and get a few lines on what it is about, each line citing
// the messages it comes from. The host runs a short-lived, tool-free agent on a fast model; the
// helpers here (transcript, prompt, citation check) are pure so they can be tested.
import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

export const DEFAULT_CONTEXT_MODEL = "claude/claude-haiku-5-5";
/** The model choices offered in settings; "chat" runs the chat's own provider and model. */
export const CONTEXT_MODELS = [
  "claude/claude-haiku-5-5",
  "claude/claude-sonnet-5-5",
  "chat",
] as const;

const anchor = z.object({
  blockId: z.string(),
  start: z.number(),
  end: z.number(),
  text: z.string(),
});

export const CitationSchema = z.object({
  /** The message's timeline position, as the model saw it (`m412`). */
  id: z.string(),
  role: z.enum(["user", "assistant"]),
  /** Plain text from the message that the chat shows in one piece, to find it on screen. */
  needle: z.string(),
  /** How many later messages show the same needle, so the jump skips them. */
  fromEnd: z.number().int().min(0),
});
export type Citation = z.infer<typeof CitationSchema>;

export const ExplanationSchema = z.object({
  id: z.string().min(1),
  agentId: z.string().min(1),
  quote: z.string(),
  anchors: z.array(anchor),
  /** False when the model could not place the passage; `lines` then says so. */
  found: z.boolean(),
  /** Each line with the 1-based numbers of the citations it ends with. */
  lines: z.array(z.object({ text: z.string(), cites: z.array(z.number().int().min(1)) })),
  citations: z.array(CitationSchema),
  model: z.string(),
  createdAt: z.string(),
  elapsedMs: z.number(),
});
export type Explanation = z.infer<typeof ExplanationSchema>;

export const contextStartRpc = defineRpc({
  name: "context.start",
  input: z.object({
    agentId: z.string().min(1),
    quote: z.string().min(1).max(4000),
    anchors: z.array(anchor),
    /** The app's language, for the card's own words when the chat's language is unclear. */
    locale: z.string().max(20),
  }),
  output: z.union([
    z.object({ ok: z.literal(true), jobId: z.string() }),
    z.object({ ok: z.literal(false), detail: z.string() }),
  ]),
});

export const contextStatusRpc = defineRpc({
  name: "context.status",
  input: z.object({ jobId: z.string().min(1) }),
  output: z.union([
    z.object({
      state: z.literal("running"),
      elapsedMs: z.number(),
      /** The answer's lines so far, without citations, while the model writes them. */
      partial: z.array(z.string()).optional(),
    }),
    z.object({ state: z.literal("done"), explanation: ExplanationSchema }),
    z.object({ state: z.literal("failed"), detail: z.string() }),
  ]),
});

export const contextListRpc = defineRpc({
  name: "context.list",
  input: z.object({ agentId: z.string().min(1) }),
  output: z.object({ items: z.array(ExplanationSchema) }),
});

export const contextRemoveRpc = defineRpc({
  name: "context.remove",
  input: z.object({ agentId: z.string().min(1), id: z.string().min(1) }),
  output: z.object({ ok: z.boolean() }),
});

export const contextConfigRpc = defineRpc({
  name: "context.config",
  /** Without `model` it only reads. */
  input: z.object({ model: z.enum(CONTEXT_MODELS).optional() }),
  output: z.object({ model: z.enum(CONTEXT_MODELS) }),
});

// ---------------------------------------------------------------------------------------------
// Transcript

export interface TranscriptMessage {
  id: string;
  /**
   * "report" is what another agent (a worker the chat's agent started) sent the chat. The person
   * did not write it and may not have read it: it is background, never a citation.
   */
  role: "user" | "assistant" | "report";
  text: string;
  /** The worker's title, for a report. */
  from?: string;
}

interface TimelineEntry {
  seqStart?: number;
  item: {
    type: string;
    text?: unknown;
    messageId?: unknown;
    name?: unknown;
    agentMessage?: { text?: unknown; sender?: { id?: unknown; title?: unknown } | null } | null;
  };
}

function promptOf(item: TimelineEntry["item"]): Omit<TranscriptMessage, "id"> | null {
  if (item.type === "user_message" && typeof item.text === "string")
    return { role: "user", text: item.text };
  // A prompt sent by another agent or the CLI shows as an `agent_message` tool call; one with a
  // sender is a worker's report.
  if (item.type === "tool_call" && item.name === "agent_message") {
    const text = item.agentMessage?.text;
    if (typeof text !== "string") return null;
    const sender = item.agentMessage?.sender;
    if (!sender?.id) return { role: "user", text };
    const from = typeof sender.title === "string" && sender.title.trim() ? sender.title : null;
    return { role: "report", text, ...(from ? { from } : {}) };
  }
  return null;
}

/**
 * User, assistant and report messages, oldest first. Each reply the Agent writes between tool
 * calls is its own message, as the chat shows it; only pieces with nothing between them join.
 * A whole turn read as one message hid most of a long turn behind the per-message limit (seen:
 * one 55-reply turn became 18k characters cut to 4k, losing the reply the passage pointed back
 * to) and sent every citation to the turn's first reply.
 */
export function transcriptMessages(entries: readonly TimelineEntry[]): TranscriptMessage[] {
  const messages: TranscriptMessage[] = [];
  /** The assistant message the next piece may join, and the provider's ID for it. */
  let open: { message: TranscriptMessage; messageId: unknown } | null = null;
  for (const { item, seqStart } of entries) {
    if (typeof seqStart !== "number") continue;
    const prompt = promptOf(item);
    if (prompt) {
      open = null;
      if (prompt.text.trim()) messages.push({ id: `m${seqStart}`, ...prompt });
    } else if (item.type === "assistant_message" && typeof item.text === "string") {
      const same =
        open &&
        (open.messageId === undefined ||
          item.messageId === undefined ||
          open.messageId === item.messageId);
      if (open && same) {
        open.message.text += `\n\n${item.text}`;
        if (item.messageId !== undefined) open.messageId = item.messageId;
      } else {
        const message: TranscriptMessage = {
          id: `m${seqStart}`,
          role: "assistant",
          text: item.text,
        };
        messages.push(message);
        open = { message, messageId: item.messageId };
      }
    } else open = null;
  }
  return messages.filter((message) => message.text.trim());
}

/** Whether the card may cite the message: the person and their agent, not a worker's report. */
export const citable = (message: TranscriptMessage) => message.role !== "report";

/** Text as the chat shows it, for matching: no Markdown marks, one space between words. */
export function plain(text: string): string {
  return text
    .replace(/```[^\n]*\n?/g, " ")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[*_`#>|~]+/g, " ")
    .replace(/^\s*(?:[-+]|\d+[.)])\s+/gm, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/**
 * The newest message that holds the passage: whole, else its longest line, else its first 60
 * characters. -1 when none does.
 */
export function findPassage(messages: readonly TranscriptMessage[], quote: string): number {
  const lines = quote
    .split("\n")
    .map(plain)
    .filter((line) => line.length >= 3)
    .sort((a, b) => b.length - a.length);
  const whole = plain(quote);
  const probes = [whole, lines[0] ?? "", whole.slice(0, 60)].filter((probe) => probe.length >= 3);
  const texts = messages.map((message) => plain(message.text));
  for (const probe of probes)
    for (let index = texts.length - 1; index >= 0; index -= 1)
      if (texts[index]!.includes(probe)) return index;
  return -1;
}

/** The text cut in the middle to `max` characters. */
export function clip(text: string, max: number): string {
  const trimmed = text.trim();
  if (trimmed.length <= max) return trimmed;
  const head = Math.ceil(max * 0.6);
  const tail = max - head;
  return `${trimmed.slice(0, head)}\n[… ${trimmed.length - max} characters left out …]\n${trimmed.slice(-tail)}`;
}

export const LIMITS = {
  /** Characters of the whole transcript the model reads, about 18k tokens. */
  total: 70_000,
  /** Characters of one message from the person or their agent, and of one worker report. */
  message: 4_000,
  report: 1_200,
  /** Characters around the passage, sent with the question when its message was cut. */
  around: 3_000,
  /** Messages after the passage, when the transcript cannot reach the chat's end. */
  after: 6,
  /**
   * Older messages that use the passage's rare words, sent before the recent window: the chat
   * may have defined what the passage leans on days before. How many, and characters of each.
   */
  earlier: 10,
  earlierMessage: 1_500,
  /**
   * The transcript starts on a multiple of this many timeline positions, so its start stays put
   * while the chat grows and a warm runner can take only the new messages.
   */
  grid: 100,
};

const seqOf = (message: TranscriptMessage) => Number(message.id.slice(1));

/** One message as the model reads it; a report has no ID, so it cannot be cited. */
export function messageBlock(message: TranscriptMessage, limits = LIMITS): string {
  if (message.role === "report")
    return `(Report to the Agent from worker${message.from ? ` "${message.from}"` : ""}; background, not citable)\n${clip(message.text, limits.report)}`;
  return `[${message.id}] ${message.role === "user" ? "User" : "Agent"}\n${clip(message.text, limits.message)}`;
}

/** The first index of a window that ends before `end` and fits the limit, moved up to the grid. */
function windowStart(
  messages: readonly TranscriptMessage[],
  end: number,
  limits: typeof LIMITS,
  onGrid = true,
) {
  let used = 0;
  let start = end;
  for (let index = end - 1; index >= 0; index -= 1) {
    const size = messageBlock(messages[index]!, limits).length + 2;
    if (used + size > limits.total && start < end) break;
    used += size;
    start = index;
  }
  if (start === 0 || !onGrid) return start;
  const boundary = Math.ceil(seqOf(messages[start]!) / limits.grid) * limits.grid;
  let aligned = start;
  while (aligned < end - 1 && seqOf(messages[aligned]!) < boundary) aligned += 1;
  return aligned;
}

/**
 * Words of the passage that few messages use: the names it leans on. Common words, which many
 * messages share, say nothing about where the passage's subject began.
 */
export function rareTerms(
  messages: readonly TranscriptMessage[],
  quote: string,
  max = 6,
): string[] {
  const words = [...new Set(plain(quote).match(/[\p{L}\p{N}][\p{L}\p{N}._/+-]{2,}/gu) ?? [])];
  const texts = messages.map((message) => message.text.toLowerCase());
  const most = Math.max(3, Math.round(messages.length * 0.08));
  return words
    .map((word) => ({ word, count: texts.filter((text) => text.includes(word)).length }))
    .filter((each) => each.count > 0 && each.count <= most)
    .sort((a, b) => a.count - b.count)
    .slice(0, max)
    .map((each) => each.word);
}

/**
 * For each rare word of the passage, the first and the last message before `before` that use
 * it, cut around the word, oldest first. Messages in `skip` were sent already.
 */
export function earlierMentions(
  messages: readonly TranscriptMessage[],
  before: number,
  quote: string,
  skip: ReadonlySet<string> = new Set(),
  limits = LIMITS,
): { text: string; ids: string[]; sent: string[] } | null {
  if (!limits.earlier || before <= 0) return null;
  const older = messages.slice(0, before);
  const picked = new Map<number, string>();
  for (const term of rareTerms(messages, quote)) {
    const hits = older.flatMap((message, index) =>
      message.text.toLowerCase().includes(term) && !skip.has(message.id) ? [index] : [],
    );
    for (const index of [hits[0], hits.at(-1)])
      if (index !== undefined && !picked.has(index)) picked.set(index, term);
  }
  const chosen = [...picked].sort((a, b) => a[0] - b[0]).slice(-limits.earlier);
  if (!chosen.length) return null;
  const blocks = chosen.map(([index, term]) => {
    const message = older[index]!;
    const at = message.text.toLowerCase().indexOf(term);
    const from = Math.max(0, at - Math.floor(limits.earlierMessage / 2));
    const text =
      message.text.length <= limits.earlierMessage
        ? message.text
        : `${from > 0 ? "[…] " : ""}${message.text.slice(from, from + limits.earlierMessage).trim()} […]`;
    return messageBlock({ ...message, text }, { ...limits, message: limits.earlierMessage + 20 });
  });
  const sent = chosen.map(([index]) => older[index]!);
  return {
    text: blocks.join("\n\n"),
    ids: sent.filter(citable).map((message) => message.id),
    sent: sent.map((message) => message.id),
  };
}

export interface Transcript {
  /** Every message in the window, oldest first, as the model reads them. */
  text: string;
  /** The IDs the answer may cite. */
  ids: string[];
  /** Every message sent from before the window, citable or not. */
  earlier: string[];
  /** The first and the last message in the window. */
  first: string;
  last: string;
  /** The message that holds the passage, and its role. */
  target: string;
  targetRole: TranscriptMessage["role"];
  /** The text around the passage when the transcript cuts its message short. */
  around: string | null;
}

/**
 * The transcript the model reads: the chat's newest messages within the limits, starting on the
 * grid, so two questions on the same chat share it. When the passage is older than that window,
 * the window ends a few messages after the passage instead. Null when the passage is not found.
 */
export function buildTranscript(
  messages: readonly TranscriptMessage[],
  quote: string,
  limits = LIMITS,
): Transcript | null {
  const target = findPassage(messages, quote);
  if (target < 0) return null;
  let end = messages.length;
  let start = windowStart(messages, end, limits);
  if (target < start) {
    end = Math.min(messages.length, target + 1 + limits.after);
    // No warm runner follows this window, so it keeps every message that fits.
    start = Math.min(windowStart(messages, end, limits, false), target);
  }
  const window = messages.slice(start, end);
  const message = messages[target]!;
  const recent = window.map((each) => messageBlock(each, limits)).join("\n\n");
  const earlier = earlierMentions(messages, start, quote, new Set(), limits);
  return {
    text: earlier
      ? `${EARLIER_HEADING}\n\n${earlier.text}\n\n${RECENT_HEADING}\n\n${recent}`
      : recent,
    ids: [...(earlier?.ids ?? []), ...window.filter(citable).map((each) => each.id)],
    earlier: earlier?.sent ?? [],
    first: window[0]!.id,
    last: window.at(-1)!.id,
    target: message.id,
    targetRole: message.role,
    around: aroundPassage(message, quote, limits),
  };
}

export const EARLIER_HEADING =
  "Earlier messages that use words of the passage (the chat between them is left out):";
const RECENT_HEADING = "--- The chat from here on, complete:";
const FOLLOW_UP_EARLIER_HEADING =
  "Background: older messages, from before the chat you have, that use words of the passage (the chat between them is left out):";

/** The passage's surroundings in its message, when the transcript cuts that message short. */
export function aroundPassage(
  message: TranscriptMessage,
  quote: string,
  limits = LIMITS,
): string | null {
  const max = message.role === "report" ? limits.report : limits.message;
  if (message.text.trim().length <= max) return null;
  const words = plain(quote).split(" ").slice(0, 5).join(" ");
  const lower = message.text.toLowerCase();
  let at = lower.indexOf(words);
  // Markdown marks between the words: try the first two words alone.
  if (at < 0) at = lower.indexOf(words.split(" ").slice(0, 2).join(" "));
  if (at < 0) return clip(message.text, limits.around);
  const from = Math.max(0, at - Math.floor(limits.around / 2));
  return message.text.slice(from, from + limits.around).trim();
}

/** New messages for a runner that already read the transcript up to `after` (exclusive). */
export function transcriptSince(
  messages: readonly TranscriptMessage[],
  after: string,
  limits = LIMITS,
): { text: string; ids: string[]; last: string } | null {
  const from = messages.findIndex(
    (message) => seqOf(message) > seqOf({ id: after } as TranscriptMessage),
  );
  if (from < 0) return null;
  const window = messages.slice(from);
  return {
    text: window.map((each) => messageBlock(each, limits)).join("\n\n"),
    ids: window.filter(citable).map((each) => each.id),
    last: window.at(-1)!.id,
  };
}

// ---------------------------------------------------------------------------------------------
// Prompt and answer

export const NO_CONTEXT = "NO_CONTEXT";

export const CONTEXT_SYSTEM_PROMPT = `You explain a passage of a long chat to the person who took part in it. The chat is between them (User) and their main AI agent (Agent). The Agent also receives reports from worker agents it started; the person may never have read those. The person just read the passage and lost the thread: they need what it points to, which they no longer remember, not what it says.

Steps:
1. Find what the passage leans on: the plugin, skill, file, review, decision, question or number it mentions without explaining. When it points back to something said or sent before ("as I said", "the link I sent before", "the plan above"), that earlier message is what it leans on.
2. Find where the chat introduced each of those, and what came of it later. That is usually a message before the passage's own; a line that cites only the passage's message usually just rewords it.
3. Write the answer.

Answer:
- 2 to 4 lines, one sentence each, in the language of the chat, speaking to the person as "you" and calling the Agent "the agent" in that language. No headings, no bullets, no preamble.
- Start with the thing the passage leans on most. Name it with the name the chat uses and say in one clause what it is; if the chat defined it earlier, give that definition first.
- Then what came of it: what was found, decided or done, with the names and numbers from the chat.
- End with what is still open, and who it waits on, only when something is. If a later message settles it, say so.
- End every line with the IDs of the messages it rests on, like [m120] or [m120, m134], and put IDs nowhere else: the person never sees them, so a sentence must read whole without them (not "the list the agent sent in [m52]"). Only User and Agent messages have IDs and can be cited. A worker report can inform a line; cite the Agent message that passed it on.
- Use only the transcript. When it does not explain the passage, answer exactly ${NO_CONTEXT}.

The person read the passage seconds ago, so a line that repeats or rewords it tells them nothing. Example, for the passage "Still open: whether to apply the 12 fixes to the export script.":
Wrong: "You still have not answered whether to apply the 12 fixes to the export script. [m40]"
Right: "The 12 fixes come from the audit of export.py that the Agent asked for after the CSV dates came out wrong, the worst being that time zones are dropped. [m31, m38]"
Right: "The Agent asked whether to apply them now or after the release, and you have not answered. [m40]"

Another, for the passage "Server app: the pairing link I sent before should still work; open it in the app on your laptop and phone.", from the list of what the Agent still needs from you in [m90]:
Wrong: "The agent said the pairing link should still work and you must open it in both apps. [m90]"
Right: "The pairing link is item 2 of the first list of logins the agent sent, which pairs the app on your laptop and phone with the daemon it installed on the server. [m52]"
Right: "That list also said where to get the daemon password if the app asks for it. [m52]"`;

export function contextPrompt(transcript: Transcript, quote: string): string {
  return `Chat transcript, oldest first. Each User and Agent message starts with its ID.

${transcript.text}

${questionFor(transcript, quote)}`;
}

/** The part of the prompt that changes with each passage; a warm runner gets only this. */
export function questionFor(
  transcript: Pick<Transcript, "target" | "targetRole" | "around">,
  quote: string,
): string {
  const from =
    transcript.targetRole === "report"
      ? `a worker report the Agent received (near [${transcript.target}])`
      : `[${transcript.target}], a${transcript.targetRole === "user" ? " User" : "n Agent"} message`;
  const around = transcript.around
    ? `\n\nThe transcript cuts that message short. The text around the passage:\n"""\n${transcript.around}\n"""`
    : "";
  return `---
Selected passage, from ${from}:
"""
${quote.trim()}
"""${around}

Explain what it points to, following the rules.`;
}

/** The prompt for a runner that already read the transcript: only what is new, then the question. */
export function followUpPrompt(
  since: { text: string } | null,
  transcript: Pick<Transcript, "target" | "targetRole" | "around">,
  quote: string,
  earlier: { text: string } | null = null,
): string {
  const news = since
    ? `New messages in the chat since your last answer, oldest first:\n\n${since.text}\n\n`
    : "";
  const old = earlier ? `${FOLLOW_UP_EARLIER_HEADING}\n\n${earlier.text}\n\n` : "";
  return `${old}${news}A new question about the same chat, answered on its own with the same rules. The passage is in the chat you already have.\n\n${questionFor(transcript, quote)}`;
}

const CITE = /\s*\[((?:m\d+)(?:\s*[,;]\s*m\d+)*)\]/g;

/** An answer still being written, as the card shows it: lines without citations or a cut one. */
export function partialLines(text: string): string[] {
  const trimmed = text.trim();
  if (!trimmed || NO_CONTEXT.startsWith(trimmed.slice(0, NO_CONTEXT.length))) return [];
  return trimmed
    .split("\n")
    .map((raw) =>
      raw
        .replace(/^\s*(?:[-*•]|\d+[.)])\s+/, "")
        .replace(CITE, "")
        .replace(/\s*\[(?:m\d*(?:\s*[,;]\s*m?\d*)*)?$/, "")
        .replace(/\s+([.,;:!?])/g, "$1")
        .trim(),
    )
    .map(closeMarks)
    .filter((line) => /[\p{L}\p{N}]/u.test(line));
}

/** Drops a bold or code mark the line has opened but not closed yet, so it never shows raw. */
function closeMarks(line: string): string {
  let text = line;
  if ((text.match(/\*\*/g)?.length ?? 0) % 2) {
    const at = text.lastIndexOf("**");
    text = text.slice(0, at) + text.slice(at + 2);
  }
  if ((text.match(/`/g)?.length ?? 0) % 2) {
    const at = text.lastIndexOf("`");
    text = text.slice(0, at) + text.slice(at + 1);
  }
  return text;
}

/** True when the text reads as a whole answer: the last line closes with its citations. */
export function looksComplete(text: string): boolean {
  const trimmed = text.trim();
  return trimmed === NO_CONTEXT || /\[m\d+(?:\s*[,;]\s*m\d+)*\]\.?$/.test(trimmed);
}

/**
 * The model's answer as lines with their citations. A citation must name a message the model
 * was given; a line left with none is dropped, so nothing reaches the card without a source.
 */
export function parseAnswer(
  answer: string,
  known: readonly string[],
): { found: boolean; lines: { text: string; ids: string[] }[] } {
  const text = answer.trim();
  if (!text || text.includes(NO_CONTEXT)) return { found: false, lines: [] };
  const allowed = new Set(known);
  const lines: { text: string; ids: string[] }[] = [];
  for (const raw of text.split("\n")) {
    const line = raw.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, "").trim();
    if (!line) continue;
    const ids: string[] = [];
    for (const match of line.matchAll(CITE))
      for (const id of match[1]!.split(/[,;]/).map((each) => each.trim()))
        if (allowed.has(id) && !ids.includes(id)) ids.push(id);
    const clean = line
      .replace(CITE, "")
      .replace(/\s+([.,;:!?])/g, "$1")
      .trim();
    if (clean && ids.length) lines.push({ text: clean, ids });
  }
  return { found: lines.length > 0, lines };
}

/**
 * A stretch of the message's own words that the chat renders in one text node: the longest
 * run between Markdown marks near the start, cut to whole words.
 */
export function needleFor(text: string): string {
  const runs = text
    .slice(0, 1500)
    // Images show no text; a link shows its own text in one node; a bare URL may be cut.
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "\n")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "\n$1\n")
    .replace(/[a-z][a-z0-9+.-]*:\/\/\S+/gi, "\n")
    .split(/[\n*_`#>|[\]()<]+/)
    .map((run) => run.replace(/\s+/g, " ").trim())
    .filter((run) => run.length >= 8);
  // The first run of a few words, so the jump lands near the top of the message.
  const best =
    runs.find((run) => run.length >= 24 && run.split(" ").length >= 4) ??
    runs.reduce((a, b) => (b.length > a.length ? b : a), "");
  if (best.length <= 60) return best;
  const cut = best.slice(0, 60);
  const space = cut.lastIndexOf(" ");
  return space > 30 ? cut.slice(0, space) : cut;
}

/** The citations of the lines, numbered in order of first use. */
export function numberCitations(
  lines: readonly { text: string; ids: string[] }[],
  messages: readonly TranscriptMessage[],
): { lines: Explanation["lines"]; citations: Citation[] } {
  const order: string[] = [];
  for (const line of lines) for (const id of line.ids) if (!order.includes(id)) order.push(id);
  const index = new Map(messages.map((message, position) => [message.id, position]));
  const citations = order.map((id): Citation => {
    const position = index.get(id) ?? -1;
    const message = messages[position];
    const needle = message ? needleFor(message.text) : "";
    const fromEnd = message
      ? messages.slice(position + 1).filter((later) => needle && later.text.includes(needle)).length
      : 0;
    return { id, role: message?.role === "user" ? "user" : "assistant", needle, fromEnd };
  });
  return {
    lines: lines.map((line) => ({
      text: line.text,
      cites: line.ids.map((id) => order.indexOf(id) + 1),
    })),
    citations,
  };
}
