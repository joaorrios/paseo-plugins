import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { PluginSettings } from "@getpaseo/plugin/server";
import {
  comments,
  PLUGIN_ID,
  pruneComments,
  type CommentSubmission,
  type CommentValues,
  type SessionComment,
} from "../shared/comments";
import { agentSendTimes, createCommentStore } from "../server/comment-store";
import { AddonState } from "../client/state";
import { trackSubmissions, type NativeClient } from "../client/submission.web";

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.parse("2026-11-16T12:00:00Z");
const record = (id: string, agentId = "agent"): SessionComment => ({
  id,
  source: { serverId: "srv", agentId, messageId: "m" },
  quote: "passage",
  comment: `note ${id}`,
  anchors: [],
});
const sent = (
  id: string,
  ids: string[],
  sentAt?: number,
  agentId = "agent",
): CommentSubmission => ({
  agentId,
  clientMessageId: id,
  text: "message",
  comments: ids.map((comment) => record(comment, agentId)),
  ...(sentAt === undefined ? {} : { sentAt: new Date(sentAt).toISOString() }),
});

test("sent comments older than 30 days go; unsent ones and recent messages stay", () => {
  const values: CommentValues = {
    records: {
      old: record("old"),
      shared: record("shared"),
      recent: record("recent"),
      unsent: record("unsent"),
    },
    messages: {
      m1: sent("m1", ["old", "shared"], NOW - 31 * DAY),
      m2: sent("m2", ["shared", "recent"], NOW - 2 * DAY),
    },
  };
  const result = pruneComments(values, NOW, () => undefined);
  assert.deepEqual(Object.keys(result.values.messages), ["m2"]);
  // `shared` is still held by a recent message; `unsent` was never sent.
  assert.deepEqual(Object.keys(result.values.records).sort(), ["recent", "shared", "unsent"]);
  assert.equal(result.messages, 1);
  assert.equal(result.records, 1);
});

test("an undated message is dated by its agent's last message, never earlier", () => {
  const values: CommentValues = {
    records: { a: record("a", "quiet"), b: record("b", "busy"), c: record("c", "gone") },
    messages: {
      quiet: sent("quiet", ["a"], undefined, "quiet"),
      busy: sent("busy", ["b"], undefined, "busy"),
      gone: sent("gone", ["c"], undefined, "gone"),
    },
  };
  const last = new Map([
    ["quiet", NOW - 40 * DAY],
    ["busy", NOW - 3 * DAY],
  ]);
  const result = pruneComments(values, NOW, (agentId) => last.get(agentId));
  assert.deepEqual(Object.keys(result.values.messages).sort(), ["busy", "gone"]);
  assert.deepEqual(Object.keys(result.values.records).sort(), ["b", "c"]);
  assert.equal(result.values.messages.busy.sentAt, new Date(NOW - 3 * DAY).toISOString());
  // No agent record: dated now, so it goes 30 days from now at the earliest.
  assert.equal(result.values.messages.gone.sentAt, new Date(NOW).toISOString());
  assert.equal(result.dated, 3);
  // Dated once: a second run leaves the dates alone.
  assert.equal(pruneComments(result.values, NOW + DAY, () => undefined).dated, 0);
});

const sha = (raw: string) => createHash("sha256").update(raw).digest("hex");
function settingsAt(file: string): PluginSettings<typeof comments.schema> {
  return {
    async read() {
      const raw = await readFile(file, "utf8");
      return {
        status: "ready",
        revision: sha(raw),
        values: comments.schema.parse(JSON.parse(raw).values),
      };
    },
    subscribe: () => () => {},
  };
}

test("the host prunes its store file, dating messages from Paseo's agent list", async () => {
  const home = await mkdtemp(path.join(tmpdir(), "psc-prune-"));
  try {
    const file = path.join(home, "plugin-settings", PLUGIN_ID, "comments.json");
    await mkdir(path.dirname(file), { recursive: true });
    const pages = [
      {
        entries: [
          {
            agent: {
              id: "old-agent",
              lastUserMessageAt: new Date(NOW - 45 * DAY).toISOString(),
              updatedAt: new Date(NOW - 1 * DAY).toISOString(),
            },
          },
        ],
        pageInfo: { hasMore: true, nextCursor: "2" },
      },
      { entries: [{ agent: { id: "undated" } }], pageInfo: { hasMore: false, nextCursor: null } },
    ];
    const asked: unknown[] = [];
    const paseo = {
      agents: {
        list: async (options: { page?: { cursor?: string } }) => {
          asked.push(options);
          return pages[options.page?.cursor ? 1 : 0];
        },
      },
    } as never;
    const values: CommentValues = {
      records: { a: record("a", "old-agent"), draft: record("draft", "old-agent") },
      messages: { m: sent("m", ["a"], undefined, "old-agent") },
    };
    await writeFile(file, JSON.stringify({ version: 1, values }));
    const times = await agentSendTimes(paseo);
    assert.deepEqual([...times.entries()], [["old-agent", NOW - 45 * DAY]]);
    assert.equal(asked.length, 2, "every page of the list");
    assert.deepEqual((asked[0] as { filter: unknown }).filter, {
      includeArchived: true,
      includeBackground: true,
    });
    const store = createCommentStore(settingsAt(file), () => [file]);
    const report = await store.prune(times, NOW);
    assert.equal(report.status, "pruned");
    assert.equal(report.messages, 1);
    assert.equal(report.records, 1);
    assert.ok(report.bytesAfter! < report.bytesBefore!);
    const saved = JSON.parse(await readFile(file, "utf8"));
    assert.deepEqual(saved.values.messages, {});
    assert.deepEqual(Object.keys(saved.values.records), ["draft"]);
    assert.equal((await store.prune(times, NOW)).status, "unchanged");
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});

test("a chip being removed is left out of the message sent meanwhile", async () => {
  const state = new AddonState();
  state.bindHost("srv", { rpc: (async () => ({ status: "saved" })) as never });
  const host = state.hosts.get("srv")!;
  host.records = { keep: record("keep"), going: record("going") };
  state.pending.set("going", { status: "removing" });
  const attachment = (id: string) => ({
    type: "text",
    text: `### Selected text\n\n> passage\n\n### User comment\n\nnote ${id}`,
    externalResource: { provider: PLUGIN_ID, id },
  });
  const other = { type: "image" };
  const sentCalls: { text: string; attachments?: unknown[] }[] = [];
  const prototype: NativeClient = {
    lastServerInfoMessage: { serverId: "srv" },
    async sendAgentMessage(_agentId, text, options) {
      sentCalls.push({ text, attachments: options?.attachments });
    },
  };
  trackSubmissions(state, prototype);
  await prototype.sendAgentMessage("agent", "hello", {
    attachments: [attachment("keep"), attachment("going"), other],
  });
  assert.equal(sentCalls.length, 1);
  assert.match(sentCalls[0].text, /note keep/);
  assert.doesNotMatch(sentCalls[0].text, /note going/);
  assert.deepEqual(sentCalls[0].attachments, [other]);
  const remembered = Object.values(host.messages)[0];
  assert.deepEqual(
    remembered.comments.map((comment) => comment.id),
    ["keep"],
  );
  assert.ok(remembered.sentAt && Math.abs(Date.parse(remembered.sentAt) - Date.now()) < 60_000);
});
