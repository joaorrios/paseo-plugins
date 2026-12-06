import type { PluginClientContext } from "@getpaseo/plugin/client";
import {
  applyCommentChanges,
  comments,
  commentChangeRpc,
  commentReadRpc,
  commentRpc,
  type CommentChange,
  type CommentSubmission,
  type CommentValues,
  type SessionComment,
} from "../shared/comments";
import { errorMessage, translate, type MessageKey, type Vars } from "../shared/i18n";

/** Kept as a key, so the status shows in the app's current language. */
export interface StatusText {
  key: MessageKey;
  vars?: Vars;
}
export const statusText = (status: StatusText, locale?: string) =>
  translate(status.key, status.vars, locale);

export interface HostSession {
  client: Pick<PluginClientContext, "rpc">;
  records: Record<string, SessionComment>;
  messages: Record<string, CommentSubmission>;
  alive: boolean;
  /** False once the host showed it has no `comments.change`: the settings RPCs then. */
  direct?: boolean;
  /** Per agent: its comments are being read, or were. */
  agents: Map<string, "loading" | "ready">;
  /** The whole store, read once on a host without `comments.read`. */
  whole?: "loading" | "ready";
  /** Changes made while a read runs, applied again over its result; empty with no read running. */
  journal: CommentChange[];
  reading: number;
  /** Host calls run one at a time, in the order the user acted. */
  queue?: Promise<unknown>;
}

/** What a comment chip shows while its host write runs, and after it failed. */
export interface PendingComment {
  status: "saving" | "removing" | "error";
  /** With `error`: the action that failed. */
  failed?: "saving" | "removing";
  error?: string;
  /** Runs the failed action again. */
  retry?: () => void;
}

/**
 * The host has no `comments.change` (an older Smooth Chat there), or it broke on this Paseo. Either
 * way the settings RPCs still work. A lost connection is not one of these.
 */
const changeUnavailable = (error: unknown) =>
  /Unknown RPC method|handler_error/i.test(errorMessage(error));
/** The host has no `comments.change` at all: an older Smooth Chat there. */
const changeMissing = (error: unknown) => /Unknown RPC method/i.test(errorMessage(error));
/**
 * The host's disk refused the write (permissions, read-only, full). The settings write would hit
 * the same disk, after moving the whole store twice, so the chip shows the error at once.
 */
const diskRefused = (error: unknown) =>
  /\b(EACCES|EPERM|EROFS|ENOSPC|EDQUOT)\b/.test(errorMessage(error));

export class AddonState {
  version = 0;
  status: StatusText = { key: "statusChecking" };
  enabled = true;
  /** The Markdown editor replaces the plain composer input; off keeps Paseo's own input. */
  editor = false;
  hosts = new Map<string, HostSession>();
  timelineMessages = new Map<string, string>();
  /** By comment id: chips with a host write still running or failed. */
  pending = new Map<string, PendingComment>();
  private listeners = new Set<() => void>();
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  snapshot = () => this.version;
  notify = () => {
    this.version += 1;
    for (const listener of this.listeners) listener();
  };

  /** Binds the host. Its comments are read per agent, on first use (`loadAgent`). */
  bindHost(id: string, client: Pick<PluginClientContext, "rpc">) {
    const previous = this.hosts.get(id);
    if (previous?.client === client && previous.alive) return;
    this.hosts.set(id, {
      client,
      records: {},
      messages: {},
      alive: true,
      agents: new Map(),
      journal: [],
      reading: 0,
    });
    this.notify();
  }

  /**
   * Reads the comments of `agentId` once, behind the host calls already queued. Called whenever
   * a composer or a sent message of that agent is drawn; cheap after the first time.
   */
  loadAgent(serverId: string | undefined, agentId: string | undefined): void {
    const host = serverId ? this.hosts.get(serverId) : undefined;
    if (!host?.alive || !agentId || host.whole || host.agents.has(agentId)) return;
    host.agents.set(agentId, "loading");
    void this.read(host, async () => {
      try {
        const result = await host.client.rpc(commentReadRpc, { agentId });
        if (result.status !== "ready") throw new Error(result.error);
        host.agents.set(agentId, "ready");
        return result.values;
      } catch (error) {
        if (!changeUnavailable(error)) {
          // Try again on a later draw, not on every frame.
          setTimeout(() => host.agents.delete(agentId), 10_000);
          throw error;
        }
        host.whole = "loading";
        try {
          const values = await this.readWhole(host);
          host.whole = "ready";
          return values;
        } catch (failure) {
          setTimeout(() => {
            host.whole = undefined;
            host.agents.delete(agentId);
          }, 10_000);
          throw failure;
        }
      }
    });
  }

  /**
   * Runs a host read in the queue and merges what it returns with what changed meanwhile; a
   * discard made meanwhile does not come back with the read.
   */
  private async read(host: HostSession, load: () => Promise<CommentValues>): Promise<void> {
    host.reading += 1;
    const from = host.journal.length;
    const turn = (host.queue ?? Promise.resolve()).catch(() => undefined).then(load);
    host.queue = turn;
    try {
      const values = applyCommentChanges(await turn, host.journal.slice(from));
      host.records = { ...host.records, ...values.records };
      host.messages = { ...host.messages, ...values.messages };
      this.notify();
    } catch (error) {
      this.status = { key: "statusLoadFailed", vars: { error: errorMessage(error) } };
      this.notify();
    } finally {
      host.reading -= 1;
      if (!host.reading) host.journal = [];
    }
  }

  private async readWhole(host: HostSession): Promise<CommentValues> {
    const result = await host.client.rpc(commentRpc.read, {});
    if (result.status !== "ready") throw new Error(result.error);
    return comments.schema.parse(result.values);
  }

  unbind(client: PluginClientContext) {
    for (const host of this.hosts.values()) if (host.client === client) host.alive = false;
    this.notify();
  }

  save(record: SessionComment): Promise<void> {
    return this.change(record.source.serverId, [{ type: "save", record }]);
  }

  remember(serverId: string, submission: CommentSubmission): Promise<void> {
    return this.change(serverId, [{ type: "remember", submission }]);
  }

  discard(serverId: string, id: string): Promise<void> {
    return this.change(serverId, [{ type: "discard", id }]);
  }

  /**
   * Runs `work` for the chip of comment `id`, showing `status` meanwhile. On failure the chip
   * shows the error with a retry that runs the same work. Resolves once it succeeded.
   */
  track(
    id: string,
    status: "saving" | "removing",
    work: () => Promise<void>,
    done?: () => void,
  ): void {
    const run = () => {
      this.pending.set(id, { status });
      this.notify();
      work().then(
        () => {
          if (this.pending.get(id)?.status === status) this.pending.delete(id);
          done?.();
          this.notify();
        },
        (error: unknown) => {
          this.pending.set(id, {
            status: "error",
            failed: status,
            error: errorMessage(error),
            retry: run,
          });
          this.notify();
        },
      );
    };
    run();
  }

  /** Forgets the chip state of comment `id`, as when its chip leaves the composer. */
  settle(id: string): void {
    if (this.pending.delete(id)) this.notify();
  }

  observe(messageId?: string, clientMessageId?: string) {
    if (!messageId || !clientMessageId || this.timelineMessages.get(messageId) === clientMessageId)
      return;
    this.timelineMessages.set(messageId, clientMessageId);
    queueMicrotask(this.notify);
  }

  /**
   * Shows `changes` at once and sends them to the host behind the earlier ones. A discard that
   * fails puts the record back; saved text stays on screen, so the user can retry.
   */
  private change(serverId: string, changes: CommentChange[]): Promise<void> {
    const host = this.hosts.get(serverId);
    if (!host?.alive) return Promise.reject(new Error(translate("hostDisconnected")));
    const removed = changes.flatMap((change) =>
      change.type === "discard" && host.records[change.id] ? [host.records[change.id]] : [],
    );
    this.applyLocally(host, changes);
    if (host.reading) host.journal.push(...changes);
    const write = (host.queue ?? Promise.resolve())
      .catch(() => undefined)
      .then(() => this.write(host, changes));
    host.queue = write;
    return write.catch((error: unknown) => {
      if (removed.length)
        this.applyLocally(
          host,
          removed.map((record) => ({ type: "save", record })),
        );
      throw error;
    });
  }

  private applyLocally(host: HostSession, changes: CommentChange[]) {
    const values = applyCommentChanges({ records: host.records, messages: host.messages }, changes);
    host.records = values.records;
    host.messages = values.messages;
    this.notify();
  }

  private async write(host: HostSession, changes: CommentChange[]): Promise<void> {
    if (!host.alive) throw new Error(translate("hostDisconnected"));
    if (host.direct !== false) {
      try {
        const result = await host.client.rpc(commentChangeRpc, { changes });
        if (result.status === "saved") return;
        if (result.status === "conflict") throw new Error(translate("commentsChangedElsewhere"));
        if (result.status === "failed") throw new Error(result.error);
        // No store file yet: the settings write creates it, and the next action goes direct.
        if (result.reason === "location") host.direct = false;
      } catch (error) {
        if (!changeUnavailable(error) || diskRefused(error)) throw error;
        // A host without the call keeps the settings RPCs; one that broke on this action gets
        // them for this action only, and the next one tries the call again.
        if (changeMissing(error)) host.direct = false;
      }
    }
    await this.update(host, (values) => applyCommentChanges(values, changes));
  }

  /** The settings RPCs: reads the whole store and writes it back. */
  private async update(
    host: HostSession,
    change: (values: CommentValues) => CommentValues,
  ): Promise<void> {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const current = await host.client.rpc(commentRpc.read, {});
      if (current.status !== "ready") throw new Error(current.error);
      const result = await host.client.rpc(commentRpc.write, {
        revision: current.revision,
        values: change(comments.schema.parse(current.values)),
      });
      if (result.status === "conflict") continue;
      if (result.status !== "saved") throw new Error(result.error);
      return;
    }
    throw new Error(translate("commentsChangedElsewhere"));
  }
}
