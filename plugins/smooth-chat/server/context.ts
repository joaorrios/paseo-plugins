// Context for a selected passage. A short-lived background agent (tool-free, Claude Haiku 5.5 by
// default) reads the chat's transcript and answers in a few cited lines; it is archived as soon
// as it answers. Paseo's own one-shot agents are not in the plugin API, and an agent keeps the
// host's provider setup (login, command, model names) without an API key of our own. Plugin RPCs
// stop at 30 s, so `start` answers with a job and the card asks for its status. Answers are kept
// per chat in this plugin's data folder: the underline and the card come back without a call.
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import type { PluginHandlerContext } from "@getpaseo/plugin/server";
import {
  CONTEXT_MODELS,
  CONTEXT_SYSTEM_PROMPT,
  DEFAULT_CONTEXT_MODEL,
  ExplanationSchema,
  buildTranscript,
  contextPrompt,
  earlierMentions,
  followUpPrompt,
  looksComplete,
  partialLines,
  transcriptSince,
  type Transcript,
  type TranscriptMessage,
  numberCitations,
  parseAnswer,
  transcriptMessages,
  type Explanation,
} from "../shared/context";
import { LEGACY_PLUGIN_IDS, PLUGIN_ID } from "../shared/comments";
import { pluginDataDir } from "./legacy";

type Paseo = PluginHandlerContext["paseo"];
type Agent = NonNullable<ReturnType<ReturnType<Paseo["agents"]["ref"]>["current"]>>;
type ContextModel = (typeof CONTEXT_MODELS)[number];

export const CONTEXT_LABEL = `${PLUGIN_ID}.context`;
const IN_PLACE_LABEL = `${PLUGIN_ID}.context-in-place`;
/** Labels of helpers started under an earlier plugin ID, still cleaned up as ours. */
const CONTEXT_LABELS = [PLUGIN_ID, ...LEGACY_PLUGIN_IDS].map((id) => ({
  context: `${id}.context`,
  inPlace: `${id}.context-in-place`,
}));
const PAGE = 500;
const MAX_ENTRIES = 3000;
const RUN_TIMEOUT_MS = 2 * 60_000;
const KEEP_FINISHED_MS = 10 * 60_000;
/** Answers kept per chat; the oldest go first. */
const KEEP_PER_AGENT = 200;
const AGENT_ID = /^[A-Za-z0-9_-]{1,128}$/;

export function contextDir(): string {
  return pluginDataDir("context");
}

async function writeJson(file: string, value: unknown): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
  await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`);
  await rename(temporary, file);
}

// ---------------------------------------------------------------------------------------------
// Settings and stored answers

export async function readModel(dir = contextDir()): Promise<ContextModel> {
  try {
    const parsed = JSON.parse(await readFile(path.join(dir, "config.json"), "utf8")) as {
      model?: unknown;
    };
    return CONTEXT_MODELS.includes(parsed.model as ContextModel)
      ? (parsed.model as ContextModel)
      : DEFAULT_CONTEXT_MODEL;
  } catch {
    return DEFAULT_CONTEXT_MODEL;
  }
}

export async function configure(
  model: ContextModel | undefined,
  dir = contextDir(),
): Promise<{ model: ContextModel }> {
  if (model) await writeJson(path.join(dir, "config.json"), { model });
  return { model: await readModel(dir) };
}

const agentFile = (dir: string, agentId: string) => {
  if (!AGENT_ID.test(agentId)) throw new Error("invalid agent id");
  return path.join(dir, "agents", `${agentId}.json`);
};

// One write at a time per chat, so two answers arriving together both stay.
const writes = new Map<string, Promise<unknown>>();
function serial<T>(key: string, task: () => Promise<T>): Promise<T> {
  const next = (writes.get(key) ?? Promise.resolve()).then(task, task);
  writes.set(
    key,
    next.catch(() => {}),
  );
  return next;
}

export async function listExplanations(
  agentId: string,
  dir = contextDir(),
): Promise<Explanation[]> {
  try {
    const parsed = JSON.parse(await readFile(agentFile(dir, agentId), "utf8")) as {
      items?: unknown[];
    };
    return (parsed.items ?? []).flatMap((item) => {
      const result = ExplanationSchema.safeParse(item);
      return result.success ? [result.data] : [];
    });
  } catch {
    return [];
  }
}

export function saveExplanation(explanation: Explanation, dir = contextDir()): Promise<void> {
  return serial(explanation.agentId, async () => {
    const items = (await listExplanations(explanation.agentId, dir)).filter(
      (item) => item.id !== explanation.id,
    );
    items.push(explanation);
    await writeJson(agentFile(dir, explanation.agentId), {
      version: 1,
      items: items.slice(-KEEP_PER_AGENT),
    });
  });
}

export function removeExplanation(
  agentId: string,
  id: string,
  dir = contextDir(),
): Promise<{ ok: boolean }> {
  return serial(agentId, async () => {
    const items = await listExplanations(agentId, dir);
    const kept = items.filter((item) => item.id !== id);
    if (kept.length === items.length) return { ok: false };
    await writeJson(agentFile(dir, agentId), { version: 1, items: kept });
    return { ok: true };
  });
}

// ---------------------------------------------------------------------------------------------
// The run

async function readTranscript(paseo: Paseo, agentId: string) {
  const timeline = paseo.agents.ref(agentId).timeline;
  let page = await timeline.refetch({
    direction: "tail",
    limit: PAGE,
    projection: "projected",
  });
  const pages = [page.entries];
  let total = page.entries.length;
  while (page.hasOlder && page.startCursor && total < MAX_ENTRIES) {
    page = await timeline.refetch({
      direction: "before",
      cursor: page.startCursor,
      limit: Math.min(PAGE, MAX_ENTRIES - total),
      projection: "projected",
    });
    if (!page.entries.length) break;
    pages.unshift(page.entries);
    total += page.entries.length;
  }
  return transcriptMessages(pages.flat() as Parameters<typeof transcriptMessages>[0]);
}

async function load(paseo: Paseo, agentId: string): Promise<Agent | null> {
  try {
    return (await paseo.agents.ref(agentId).refresh())?.agent ?? null;
  } catch {
    return null;
  }
}

/**
 * Claude Code without the person's settings: their hooks and plugins added 8 to 12 s to a
 * runner's first turn and 3 to 7 s to each later one (measured on 27/11/2026). A setup that
 * needs those settings to sign in fails once, and later runners keep them.
 */
let lean = true;

/** The provider and model to run, and the options that take its tools away. */
function runConfig(
  model: ContextModel,
  main: Agent,
): { provider: string; key: string; lean: boolean; options?: Record<string, unknown> } {
  const provider =
    model === "chat" ? (main.model ? `${main.provider}/${main.model}` : main.provider) : model;
  const claude = provider === "claude" || provider.startsWith("claude/");
  const thin = claude && lean;
  return {
    provider,
    key: `${provider}${thin ? " lean" : ""}`,
    lean: thin,
    ...(claude
      ? {
          options: {
            extraArgs: {
              tools: "",
              "strict-mcp-config": null,
              ...(thin ? { "setting-sources": "" } : {}),
            },
            disallowedTools: ["mcp__paseo"],
          },
        }
      : main.provider === "codex" && model === "chat"
        ? { options: { sandbox_mode: "read-only", web_search: "disabled" } }
        : {}),
  };
}

async function drop(paseo: Paseo, agentId: string | null, workspaceId: string | null) {
  if (agentId)
    await paseo.agents
      .ref(agentId)
      .archive()
      .catch(() => {});
  if (workspaceId) await paseo.workspaces.archive(workspaceId).catch(() => {});
}

/** Context agents a crash or a daemon stop left behind. */
export async function reapContextAgents(paseo: Paseo): Promise<number> {
  let count = 0;
  for (const labels of CONTEXT_LABELS) {
    const result = await paseo.agents
      .list({
        includeBackground: true,
        filter: { labels: { [labels.context]: "1" }, includeBackground: true },
      })
      .catch(() => ({ entries: [] }));
    const left = (result.entries as unknown[])
      .map((entry) => (entry as { agent?: Agent }).agent ?? (entry as Agent))
      .filter((agent) => agent && !agent.archivedAt && agent.labels?.[labels.context] === "1");
    await Promise.all(
      left.map((agent) =>
        drop(
          paseo,
          agent.id,
          agent.labels?.[labels.inPlace] === "1" ? null : (agent.workspaceId ?? null),
        ),
      ),
    );
    count += left.length;
  }
  return count;
}

export interface ContextRequest {
  agentId: string;
  quote: string;
  anchors: Explanation["anchors"];
  locale: string;
}

const NOT_FOUND: Record<string, string> = {
  en: "I could not find what this excerpt refers to in this chat.",
  pt: "Não encontrei nesta conversa a que este trecho se refere.",
};
const notFound = (locale: string) => NOT_FOUND[locale.slice(0, 2)] ?? NOT_FOUND.en!;

type Handle = Awaited<ReturnType<ReturnType<Paseo["workspaces"]["ref"]>["agents"]["create"]>>;

/**
 * A runner kept per chat after it answers, so the next question on that chat skips the start
 * (a few seconds) and reads the transcript from the provider's cache: it gets only the new
 * messages and the question.
 */
interface Runner {
  paseo: Paseo;
  chatId: string;
  /** The provider and setup it runs with; a question for another setup starts a new runner. */
  provider: string;
  handle: Handle;
  workspaceId: string | null;
  /** The first and last message it read, and every message ID it may cite. */
  first: string;
  last: string;
  ids: Set<string>;
  /** Messages from before its window that it has read, citable or not. */
  seen: Set<string>;
  turns: number;
  busy: boolean;
  /** Taken by a question that waits for the current turn to end. */
  reserved: boolean;
  /** Resolves when the provider ends the current turn. */
  free: Promise<void>;
  idle: ReturnType<typeof setTimeout> | null;
  /** The turn being written: its text so far, and who waits for it. */
  turn: Turn | null;
  stop: () => void;
}

interface Turn {
  text: Map<string, string>;
  onText: (text: string) => void;
  settle: (result: { ok: true; text: string } | { ok: false; error: string }) => void;
  quiet: ReturnType<typeof setTimeout> | null;
  ended: () => void;
  /** Set once the caller has its answer; the provider's own end of turn may still come. */
  answered: boolean;
}

const WARM_IDLE_MS = 10 * 60_000;
const WARM_TURNS = 8;
/** Silence after a line that closes with citations: the answer is complete. */
const QUIET_MS = 900;
const warm = new Map<string, Runner>();
const seq = (id: string) => Number(id.slice(1));

const turnText = (turn: Turn) => [...turn.text.values()].join("\n").trim();

function endTurn(runner: Runner, result: { ok: true } | { ok: false; error: string }) {
  const turn = runner.turn;
  if (!turn) return;
  if (turn.quiet) clearTimeout(turn.quiet);
  runner.turn = null;
  runner.busy = false;
  turn.ended();
  turn.settle(result.ok ? { ok: true, text: turnText(turn) } : result);
  if (result.ok && warm.get(runner.chatId) === runner) idleTimer(runner);
}

function idleTimer(runner: Runner) {
  if (runner.idle) clearTimeout(runner.idle);
  runner.idle = setTimeout(() => void retire(runner), WARM_IDLE_MS);
  runner.idle.unref?.();
}

async function retire(runner: Runner) {
  if (warm.get(runner.chatId) === runner) warm.delete(runner.chatId);
  if (runner.idle) clearTimeout(runner.idle);
  runner.stop();
  if (runner.turn) endTurn(runner, { ok: false, error: "runner stopped" });
  await drop(runner.paseo, runner.handle.id, runner.workspaceId);
}

/** Archives every kept runner; for the plugin's unload. */
export async function retireRunners(): Promise<void> {
  await Promise.all([...warm.values()].map(retire));
}

/** Follows a runner's timeline: the answer's text as it arrives, and the end of each turn. */
function watch(runner: Runner) {
  const subscription = runner.handle.timeline.subscribe((update) => {
    const event = (update as { event?: Record<string, unknown> }).event;
    const turn = runner.turn;
    if (!event || !turn) return;
    if (event.type === "timeline") {
      const item = event.item as { type?: string; text?: string; messageId?: string };
      if (item?.type !== "assistant_message" || typeof item.text !== "string") return;
      const key = item.messageId ?? "";
      turn.text.set(key, (turn.text.get(key) ?? "") + item.text);
      if (turn.answered) return;
      const text = turnText(turn);
      turn.onText(text);
      if (turn.quiet) clearTimeout(turn.quiet);
      // The provider ends its turn seconds after the last word; a line that closes with its
      // citations and then a pause is the whole answer.
      if (looksComplete(text))
        turn.quiet = setTimeout(() => {
          if (turn.answered || runner.turn !== turn) return;
          turn.answered = true;
          turn.settle({ ok: true, text: turnText(turn) });
        }, QUIET_MS);
    } else if (event.type === "turn_completed") endTurn(runner, { ok: true });
    else if (event.type === "turn_failed" || event.type === "turn_canceled") {
      // After an answer was given, a failed end still says the session is not fit to keep.
      const answered = turn.answered;
      endTurn(runner, { ok: false, error: String(event.error ?? event.type) });
      if (answered) void retire(runner);
    }
  });
  runner.stop = () => (subscription as unknown as () => void)();
  return (subscription as unknown as { ready?: Promise<void> }).ready ?? Promise.resolve();
}

/** Sends a prompt and resolves with the answer's text, as soon as it reads complete. */
function ask(runner: Runner, prompt: string, onText: (text: string) => void): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    let settled = false;
    const timeout = setTimeout(() => {
      if (runner.turn) endTurn(runner, { ok: false, error: "timed out" });
    }, RUN_TIMEOUT_MS);
    let ended = () => {};
    runner.free = new Promise<void>((done) => {
      ended = done;
    });
    runner.busy = true;
    runner.turn = {
      ended,
      text: new Map(),
      onText,
      quiet: null,
      answered: false,
      settle: (result) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        if (result.ok) resolve(result.text);
        else reject(new Error(result.error));
      },
    };
    runner.handle
      .send(prompt)
      .catch((error: unknown) =>
        endTurn(runner, {
          ok: false,
          error: error instanceof Error ? error.message : String(error),
        }),
      );
  });
}

async function startRunner(
  paseo: Paseo,
  main: Agent,
  config: ReturnType<typeof runConfig>,
  thinking: string | undefined,
): Promise<Runner> {
  const create = {
    config: {
      provider: config.provider,
      systemPrompt: CONTEXT_SYSTEM_PROMPT,
      ...(thinking ? { thinkingOptionId: thinking } : {}),
      ...(config.options ? { options: config.options } : {}),
    },
    title: "Context",
  };
  const labels = { [CONTEXT_LABEL]: "1" };
  let handle: Handle | null = null;
  let workspaceId: string | null = null;
  // Paseo 0.16+: a background agent in the chat's own workspace, hidden from tabs and lists.
  // Older hosts reject that and get a background workspace of their own.
  if (("metadata" in main || "background" in main) && main.workspaceId) {
    handle = await paseo.workspaces
      .ref(main.workspaceId)
      .agents.create({
        ...create,
        background: true,
        labels: { ...labels, [IN_PLACE_LABEL]: "1" },
      })
      .catch(() => null);
  }
  if (!handle) {
    const workspace = await paseo.workspaces.create({
      source: { kind: "directory", path: main.cwd },
      background: true,
      title: "Context",
    });
    workspaceId = workspace.id;
    handle = await paseo.workspaces.ref(workspace.id).agents.create({ ...create, labels });
  }
  const runner: Runner = {
    paseo,
    chatId: main.id,
    provider: config.key,
    handle,
    workspaceId,
    first: "",
    last: "",
    ids: new Set(),
    seen: new Set(),
    turns: 0,
    busy: false,
    reserved: false,
    free: Promise.resolve(),
    idle: null,
    turn: null,
    stop: () => {},
  };
  try {
    await watch(runner);
  } catch (error) {
    await retire(runner);
    throw error;
  }
  return runner;
}

/**
 * The chat's kept runner, when it has read up to the passage and is free or only finishing a
 * turn whose answer is already out (a few seconds, less than starting a new one).
 */
async function warmRunner(
  chatId: string,
  provider: string,
  transcript: Transcript,
): Promise<Runner | null> {
  const runner = warm.get(chatId);
  if (!runner || runner.provider !== provider || runner.reserved) return null;
  if (runner.turns >= WARM_TURNS || seq(transcript.target) < seq(runner.first)) return null;
  if (runner.busy && !runner.turn?.answered) return null;
  runner.reserved = true;
  await Promise.race([runner.free, new Promise((done) => setTimeout(done, 15_000))]);
  runner.reserved = false;
  return runner.busy || warm.get(chatId) !== runner ? null : runner;
}

export async function explain(
  paseo: Paseo,
  request: ContextRequest,
  options: {
    dir?: string;
    now?: () => number;
    trace?: (mark: string, data?: unknown) => void;
    /** For measurements: the runner's thinking level, in place of the default. */
    thinking?: string;
    /** The answer's lines so far, while the model writes them. */
    onPartial?: (lines: string[]) => void;
  } = {},
): Promise<Explanation> {
  const now = options.now ?? Date.now;
  const started = now();
  const trace = options.trace ?? (() => {});
  const model = await readModel(options.dir);
  const main = await load(paseo, request.agentId);
  if (!main || main.archivedAt) throw new Error("chat not found");
  trace("chat loaded");
  const messages = await readTranscript(paseo, request.agentId);
  trace("timeline read", { messages: messages.length });
  const transcript = buildTranscript(messages, request.quote);
  trace("transcript built", { chars: transcript?.text.length ?? 0 });
  const base = {
    id: `ctx-${started.toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    agentId: request.agentId,
    quote: request.quote,
    anchors: request.anchors,
    createdAt: new Date(started).toISOString(),
  };
  const empty = (used: string): Explanation => ({
    ...base,
    found: false,
    lines: [{ text: notFound(request.locale), cites: [] }],
    citations: [],
    model: used,
    elapsedMs: now() - started,
  });
  // A passage the transcript does not hold: no model call, nothing to invent from.
  if (!transcript) return empty("");

  const config = runConfig(model, main);
  let used: Asked;
  try {
    used = await askRunner(paseo, main, request, messages, transcript, config, options, trace);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    const fresh = (error as { fresh?: boolean }).fresh === true;
    // A kept runner that broke gets one new runner. A new runner without the person's settings
    // that failed at once may need them to sign in: later runners keep them.
    if (detail === "timed out" || (fresh && !config.lean)) throw error;
    if (fresh) lean = false;
    trace("runner failed, one more try", { detail, fresh });
    used = await askRunner(
      paseo,
      main,
      request,
      messages,
      transcript,
      runConfig(model, main),
      options,
      trace,
    );
  }
  let parsed = parseAnswer(used.answer, used.known);
  if (!parsed.found && used.reused) {
    // A kept runner can lose its way after several questions (seen: a passage it had explained
    // came back NO_CONTEXT); a new runner reads the chat afresh.
    trace("kept runner found nothing, one new runner", { answer: used.answer.slice(0, 300) });
    used = await askRunner(
      paseo,
      main,
      request,
      messages,
      transcript,
      runConfig(model, main),
      { ...options, fresh: true },
      trace,
    );
    parsed = parseAnswer(used.answer, used.known);
  }
  if (!parsed.found) {
    trace("nothing usable in the answer", { answer: used.answer.slice(0, 300) });
    return empty(config.provider);
  }
  const numbered = numberCitations(parsed.lines, messages);
  return {
    ...base,
    found: true,
    lines: numbered.lines,
    citations: numbered.citations,
    model: config.provider,
    elapsedMs: now() - started,
  };
}

interface Asked {
  answer: string;
  known: string[];
  /** True when the chat's kept runner answered. */
  reused: boolean;
}

/** One question on the chat's kept runner, or on a new one; returns the raw answer. */
async function askRunner(
  paseo: Paseo,
  main: Agent,
  request: ContextRequest,
  messages: TranscriptMessage[],
  transcript: Transcript,
  config: ReturnType<typeof runConfig>,
  options: { thinking?: string; onPartial?: (lines: string[]) => void; fresh?: boolean },
  trace: (mark: string, data?: unknown) => void,
): Promise<Asked> {
  if (options.fresh) {
    // The kept runner takes no more questions; it goes now, or when its turn ends.
    const kept = warm.get(request.agentId);
    if (kept) kept.turns = WARM_TURNS;
    if (kept && !kept.busy && !kept.reserved) await retire(kept);
  }
  let runner = options.fresh ? null : await warmRunner(request.agentId, config.key, transcript);
  const reused = runner !== null;
  let prompt: string;
  let known: string[];
  if (runner) {
    const since = transcriptSince(messages, runner.last);
    const before = messages.findIndex((message) => message.id === runner!.first);
    const earlier = earlierMentions(
      messages,
      before,
      request.quote,
      new Set([...runner.ids, ...runner.seen]),
    );
    for (const id of earlier?.sent ?? []) runner.seen.add(id);
    prompt = followUpPrompt(since, transcript, request.quote, earlier);
    known = [...runner.ids, ...(earlier?.ids ?? []), ...(since?.ids ?? [])];
    runner.busy = true;
    if (runner.idle) clearTimeout(runner.idle);
    if (since) runner.last = since.last;
    trace("runner reused", { turns: runner.turns, newChars: since?.text.length ?? 0 });
  } else {
    runner = await startRunner(paseo, main, config, options.thinking);
    prompt = contextPrompt(transcript, request.quote);
    known = transcript.ids;
    for (const id of transcript.earlier) runner.seen.add(id);
    runner.first = transcript.first;
    runner.last = transcript.last;
    trace("runner created");
  }
  for (const id of known) runner.ids.add(id);
  runner.turns += 1;
  let keep = false;
  try {
    const answer = await ask(runner, prompt, (text) => options.onPartial?.(partialLines(text)));
    trace("answer complete");
    // The chat keeps one runner for its next question: this one, unless the kept one is still
    // good (busy with another question, or with turns left).
    const kept = warm.get(request.agentId);
    if (!kept || kept === runner || (!kept.busy && kept.turns >= WARM_TURNS)) {
      if (kept && kept !== runner) void retire(kept);
      warm.set(request.agentId, runner);
      keep = true;
      if (!runner.turn) idleTimer(runner);
    }
    return { answer, known, reused };
  } catch (error) {
    if (error instanceof Error) Object.assign(error, { fresh: !reused });
    throw error;
  } finally {
    if (!keep) await retire(runner);
  }
}

// ---------------------------------------------------------------------------------------------
// Jobs

interface Job {
  key: string;
  startedAt: number;
  finishedAt: number | null;
  result: { ok: true; explanation: Explanation } | { ok: false; detail: string } | null;
  partial: string[];
}

export function createContextJobs(
  run: (
    paseo: Paseo,
    request: ContextRequest,
    onPartial: (lines: string[]) => void,
  ) => Promise<Explanation>,
  options: { now?: () => number } = {},
) {
  const now = options.now ?? Date.now;
  const jobs = new Map<string, Job>();
  const prune = () => {
    for (const [id, job] of jobs)
      if (job.finishedAt !== null && now() - job.finishedAt > KEEP_FINISHED_MS) jobs.delete(id);
  };
  return {
    start(paseo: Paseo, request: ContextRequest): { ok: true; jobId: string } {
      prune();
      // The same passage asked twice while it runs joins the first run.
      const key = `${request.agentId}\n${request.quote}`;
      for (const [id, job] of jobs)
        if (job.key === key && !job.result) return { ok: true, jobId: id };
      const jobId = `ctxjob-${now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
      const job: Job = {
        key,
        startedAt: now(),
        finishedAt: null,
        result: null,
        partial: [],
      };
      jobs.set(jobId, job);
      void run(paseo, request, (lines) => {
        job.partial = lines;
      })
        .then(
          (explanation) => ({ ok: true as const, explanation }),
          (error: unknown) => ({
            ok: false as const,
            detail: error instanceof Error ? error.message : String(error),
          }),
        )
        .then((result) => {
          job.result = result;
          job.finishedAt = now();
        });
      return { ok: true, jobId };
    },
    status(jobId: string) {
      prune();
      const job = jobs.get(jobId);
      if (!job)
        return {
          state: "failed" as const,
          detail: "job lost (the plugin reloaded)",
        };
      if (!job.result)
        return {
          state: "running" as const,
          elapsedMs: now() - job.startedAt,
          ...(job.partial.length ? { partial: job.partial } : {}),
        };
      if (!job.result.ok) return { state: "failed" as const, detail: job.result.detail };
      return { state: "done" as const, explanation: job.result.explanation };
    },
  };
}

/** Runs and keeps the answer; one that found nothing is not kept, so a retry can call again. */
export async function explainAndSave(
  paseo: Paseo,
  request: ContextRequest,
  onPartial?: (lines: string[]) => void,
): Promise<Explanation> {
  const explanation = await explain(paseo, request, { onPartial });
  if (explanation.found) await saveExplanation(explanation);
  return explanation;
}
