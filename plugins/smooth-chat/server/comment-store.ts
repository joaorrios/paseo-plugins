// Applies comment changes on the host. The plugin API lets the server only read its settings, so
// this writes the settings file itself, in the format Paseo's settings store keeps
// (`{ version, values }`, replaced through a temporary file). It writes only to a file whose
// SHA-256 equals the revision Paseo just read: on a Paseo that keeps the store elsewhere or in
// another format, nothing matches and the client goes back to the settings RPCs.
import { createHash, randomUUID } from "node:crypto";
import { readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import type { PluginSettings } from "@getpaseo/plugin/server";
import { z } from "zod";
import {
  agentComments,
  applyCommentChanges,
  commentChangeRpc,
  commentReadRpc,
  comments,
  PLUGIN_ID,
  pruneComments,
  type CommentChange,
  type CommentValues,
} from "../shared/comments";

type Result = z.output<typeof commentChangeRpc.output>;
type ReadResult = z.output<typeof commentReadRpc.output>;
type Settings = PluginSettings<typeof comments.schema>;

const revisionOf = (raw: string) => createHash("sha256").update(raw).digest("hex");

/**
 * Where Paseo keeps this plugin's settings: `<PASEO_HOME>/plugin-settings/<id>/<settings>.json`.
 * The plugin process gets the daemon's environment, so `PASEO_HOME` is set when the daemon runs
 * from another home.
 */
export function storeCandidates(env: Record<string, string | undefined> = process.env): string[] {
  const homes = [env.PASEO_HOME, path.join(env.HOME || homedir(), ".paseo")];
  const files = homes
    .filter((home): home is string => !!home)
    .map((home) => path.join(home, "plugin-settings", PLUGIN_ID, `${comments.id}.json`));
  return [...new Set(files)];
}

/** What a prune did, for the daemon log: counts and the store file size around it. */
export interface PruneReport {
  status: "pruned" | "unchanged" | "skipped";
  messages: number;
  records: number;
  dated: number;
  bytesBefore?: number;
  bytesAfter?: number;
  reason?: string;
}

/**
 * The last time each agent got a user message, from Paseo's agent records
 * (`<PASEO_HOME>/agents/<project>/<agent>.json`), the home that also holds the comment store.
 * Any field there is at least as late as the last message sent, so a message dated by it is never
 * younger than it looks. An agent without a record gets no date.
 */
export async function agentSendTimes(storeFile: string): Promise<Map<string, number>> {
  const agents = path.join(path.dirname(storeFile), "..", "..", "agents");
  const times = new Map<string, number>();
  let projects: string[] = [];
  try {
    projects = await readdir(agents);
  } catch {
    return times;
  }
  for (const project of projects) {
    let files: string[] = [];
    try {
      files = (await readdir(path.join(agents, project))).filter((name) => name.endsWith(".json"));
    } catch {
      continue;
    }
    for (const name of files) {
      try {
        const agent = JSON.parse(await readFile(path.join(agents, project, name), "utf8")) as {
          id?: unknown;
          lastUserMessageAt?: unknown;
          lastActivityAt?: unknown;
          updatedAt?: unknown;
        };
        const at = [agent.lastUserMessageAt, agent.lastActivityAt, agent.updatedAt]
          .map((value) => (typeof value === "string" ? Date.parse(value) : NaN))
          .find((value) => Number.isFinite(value));
        if (typeof agent.id === "string" && at !== undefined) times.set(agent.id, at);
      } catch {
        // A record being written or in another format: that agent's messages wait for a later run.
      }
    }
  }
  return times;
}

async function revisionAt(file: string): Promise<string | null> {
  try {
    return revisionOf(await readFile(file, "utf8"));
  } catch {
    return null;
  }
}

export function createCommentStore(
  settings: Settings | undefined,
  candidates: () => string[] = storeCandidates,
) {
  let located: string | null = null;
  let queue: Promise<unknown> = Promise.resolve();
  const serial = <T>(work: () => Promise<T>): Promise<T> => {
    const pending = queue.then(work);
    queue = pending.catch(() => undefined);
    return pending;
  };
  const locate = async (revision: string): Promise<string | null> => {
    if (located && (await revisionAt(located)) === revision) return located;
    for (const file of candidates())
      if ((await revisionAt(file)) === revision) return (located = file);
    return null;
  };
  /**
   * Writes `transform(values)` to the store file. `transform` gets the file it will write, and
   * returns null to leave the store as it is.
   */
  const update = async (
    transform: (values: CommentValues, file: string) => Promise<CommentValues | null>,
  ): Promise<Result | { status: "unchanged" }> => {
    if (!settings) return { status: "unsupported", reason: "location" };
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const state = await settings.read();
      if (state.status !== "ready") return { status: "failed", error: state.error };
      const file = await locate(state.revision);
      // The store changed between Paseo's read and the lookup: read again.
      if (!file && (await settings.read()).revision !== state.revision) continue;
      if (!file)
        return {
          status: "unsupported",
          reason: (await Promise.all(candidates().map(revisionAt))).some(Boolean)
            ? "location"
            : "missing",
        };
      const next = await transform(state.values, file);
      if (!next) return { status: "unchanged" };
      const values = comments.schema.parse(next);
      const raw = JSON.stringify({ version: comments.version, values });
      // A write through the settings RPCs between the read and here wins; read again.
      if ((await revisionAt(file)) !== state.revision) continue;
      const temporary = `${file}.${randomUUID()}.tmp`;
      try {
        await writeFile(temporary, raw, { mode: 0o600 });
        await rename(temporary, file);
      } finally {
        await rm(temporary, { force: true });
      }
      return { status: "saved" };
    }
    return { status: "conflict" };
  };
  const apply = async (changes: CommentChange[]): Promise<Result> => {
    const result = await update(async (values) => applyCommentChanges(values, changes));
    return result.status === "unchanged" ? { status: "saved" } : result;
  };
  const prune = async (now: number): Promise<PruneReport> => {
    let report: PruneReport = { status: "unchanged", messages: 0, records: 0, dated: 0 };
    let storeFile: string | undefined;
    // Read before the write starts, so a slow scan never holds the store between read and write.
    let guess = located;
    for (const file of candidates()) if (!guess && (await revisionAt(file))) guess = file;
    const times = guess ? await agentSendTimes(guess) : new Map<string, number>();
    const result = await update(async (values, file) => {
      storeFile = file;
      const sizeBefore = (await stat(file)).size;
      const pruned = pruneComments(values, now, (agentId) => times.get(agentId));
      report = {
        status: pruned.messages || pruned.dated ? "pruned" : "unchanged",
        messages: pruned.messages,
        records: pruned.records,
        dated: pruned.dated,
        bytesBefore: sizeBefore,
      };
      return report.status === "pruned" ? pruned.values : null;
    });
    if (result.status === "saved" && storeFile)
      return { ...report, bytesAfter: (await stat(storeFile)).size };
    if (result.status === "unchanged") return { ...report, bytesAfter: report.bytesBefore };
    return {
      status: "skipped",
      messages: 0,
      records: 0,
      dated: 0,
      reason: result.status === "failed" ? result.error : result.status,
    };
  };
  const read = async (agentId: string): Promise<ReadResult> => {
    if (!settings) return { status: "failed", error: "Settings are unavailable on this host." };
    const state = await settings.read();
    if (state.status !== "ready") return { status: "failed", error: state.error };
    return { status: "ready", values: agentComments(state.values, agentId) };
  };
  return {
    change: (changes: CommentChange[]) => serial(() => apply(changes)),
    // Behind the writes already asked for, so a read never misses one.
    read: (agentId: string) => serial(() => read(agentId)),
    /** Removes sent comments older than 30 days; unsent ones are never touched. */
    prune: (now = Date.now()) => serial(() => prune(now)),
  };
}
