import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { PluginSettings } from "@getpaseo/plugin/server";
import {
  applyCommentChanges,
  comments,
  type CommentValues,
  type SessionComment,
} from "../shared/comments";
import { createCommentStore, storeCandidates } from "../server/comment-store";
import { AddonState } from "../client/state";

const record = (id: string, comment = "note"): SessionComment => ({
  id,
  source: { serverId: "srv", agentId: "agent", messageId: "m" },
  quote: "passage",
  comment,
  anchors: [],
});
const empty: CommentValues = { records: {}, messages: {} };
const sha = (raw: string) => createHash("sha256").update(raw).digest("hex");

/** Paseo's settings store as the plugin process sees it: reads the file, revision = SHA-256. */
function settingsAt(file: string): PluginSettings<typeof comments.schema> {
  return {
    async read() {
      try {
        const raw = await readFile(file, "utf8");
        const values = comments.schema.parse(JSON.parse(raw).values);
        return { status: "ready", revision: sha(raw), values };
      } catch {
        return { status: "ready", revision: "missing", values: empty };
      }
    },
    subscribe: () => () => {},
  };
}

async function storeFile(values?: CommentValues) {
  const home = await mkdtemp(path.join(tmpdir(), "psc-store-"));
  const file = path.join(home, "plugin-settings", "smooth-chat", "comments.json");
  if (values) {
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, JSON.stringify({ version: 1, values }));
  }
  return { home, file, cleanup: () => rm(home, { recursive: true, force: true }) };
}

test("changes apply in order and applying them twice changes nothing more", () => {
  const changes = [
    { type: "save", record: record("a") },
    { type: "save", record: record("b") },
    { type: "discard", id: "a" },
  ] as const;
  const once = applyCommentChanges(empty, [...changes]);
  assert.deepEqual(Object.keys(once.records), ["b"]);
  assert.deepEqual(applyCommentChanges(once, [...changes]), once);
});

test("the host applies a change to the file Paseo reads, in Paseo's format", async () => {
  const { file, cleanup } = await storeFile({ records: { a: record("a") }, messages: {} });
  try {
    const store = createCommentStore(settingsAt(file), () => ["/nowhere/comments.json", file]);
    assert.deepEqual(await store.change([{ type: "save", record: record("b", "second") }]), {
      status: "saved",
    });
    const saved = JSON.parse(await readFile(file, "utf8"));
    assert.equal(saved.version, comments.version);
    assert.deepEqual(Object.keys(saved.values.records), ["a", "b"]);
    assert.equal(saved.values.records.b.comment, "second");
  } finally {
    await cleanup();
  }
});

test("with no store file yet, or none matching what Paseo read, the host declines", async () => {
  const missing = await storeFile();
  const elsewhere = await storeFile({ records: { a: record("a") }, messages: {} });
  try {
    const change = [{ type: "discard", id: "a" }] as const;
    assert.deepEqual(
      await createCommentStore(settingsAt(missing.file), () => [missing.file]).change([...change]),
      { status: "unsupported", reason: "missing" },
    );
    // Paseo reads one file; the plugin finds only another one.
    const other = await storeFile({ records: {}, messages: {} });
    try {
      assert.deepEqual(
        await createCommentStore(settingsAt(elsewhere.file), () => [other.file]).change([
          ...change,
        ]),
        { status: "unsupported", reason: "location" },
      );
      assert.ok(JSON.parse(await readFile(elsewhere.file, "utf8")).values.records.a);
    } finally {
      await other.cleanup();
    }
    assert.deepEqual(await createCommentStore(undefined).change([...change]), {
      status: "unsupported",
      reason: "location",
    });
  } finally {
    await missing.cleanup();
    await elsewhere.cleanup();
  }
});

test("a write by another client between the read and the write is kept", async () => {
  const { file, cleanup } = await storeFile({ records: { a: record("a") }, messages: {} });
  try {
    const settings = settingsAt(file);
    let first = true;
    const racing: typeof settings = {
      ...settings,
      async read() {
        const state = await settings.read();
        if (first) {
          first = false;
          await writeFile(
            file,
            JSON.stringify({
              version: 1,
              values: { records: { a: record("a"), c: record("c") }, messages: {} },
            }),
          );
        }
        return state;
      },
    };
    const store = createCommentStore(racing, () => [file]);
    assert.deepEqual(await store.change([{ type: "save", record: record("b") }]), {
      status: "saved",
    });
    const saved = JSON.parse(await readFile(file, "utf8"));
    assert.deepEqual(Object.keys(saved.values.records).sort(), ["a", "b", "c"]);
  } finally {
    await cleanup();
  }
});

test("the store is looked for under PASEO_HOME, then ~/.paseo", () => {
  assert.deepEqual(storeCandidates({ PASEO_HOME: "/beta/home", HOME: "/Users/me" }), [
    "/beta/home/plugin-settings/smooth-chat/comments.json",
    "/Users/me/.paseo/plugin-settings/smooth-chat/comments.json",
  ]);
  assert.deepEqual(storeCandidates({ HOME: "/Users/me" }), [
    "/Users/me/.paseo/plugin-settings/smooth-chat/comments.json",
  ]);
});

type Rpc = (contract: { name: string }, input: unknown) => Promise<unknown>;
function hostWith(rpc: Rpc) {
  const calls: string[] = [];
  const state = new AddonState();
  const client = {
    rpc: (async (contract: { name: string }, input: unknown) => {
      calls.push(contract.name);
      return rpc(contract, input);
    }) as never,
  };
  return { state, client, calls };
}
const settingsRead = { status: "ready", revision: "r1", values: empty };

test("an action is on screen at once and costs one small host call", async () => {
  let release!: () => void;
  const { state, client, calls } = hostWith(async (contract) => {
    if (contract.name === "comments.change") {
      await new Promise<void>((resolve) => (release = resolve));
      return { status: "saved" };
    }
    return settingsRead;
  });
  state.bindHost("srv", client);
  const saving = state.save(record("a"));
  assert.ok(state.hosts.get("srv")!.records.a, "shown before the host answers");
  await new Promise((resolve) => setTimeout(resolve, 0));
  release();
  await saving;
  assert.deepEqual(calls, ["comments.change"]);
});

test("a host without the change call gets the settings write, and keeps getting it", async () => {
  const written: unknown[] = [];
  const { state, client, calls } = hostWith(async (contract, input) => {
    if (contract.name === "comments.change") throw new Error("Unknown RPC method: comments.change");
    if (contract.name.endsWith(".write")) {
      written.push(input);
      return { status: "saved", revision: "r2", values: empty };
    }
    return settingsRead;
  });
  state.bindHost("srv", client);
  await state.save(record("a"));
  await state.save(record("b"));
  assert.equal(calls.filter((name) => name === "comments.change").length, 1);
  assert.equal(written.length, 2);
});

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

test("a failed delete puts the record back; the chip shows the error and retries", async () => {
  let fail = true;
  const { state, client } = hostWith(async (contract) => {
    if (contract.name === "comments.change")
      return fail ? { status: "failed", error: "disk full" } : { status: "saved" };
    return { status: "ready", values: { records: { a: record("a") }, messages: {} } };
  });
  state.bindHost("srv", client);
  state.loadAgent("srv", "agent");
  await tick();
  assert.ok(state.hosts.get("srv")!.records.a);
  let removed = 0;
  state.track(
    "a",
    "removing",
    () => state.discard("srv", "a"),
    () => (removed += 1),
  );
  assert.equal(state.pending.get("a")?.status, "removing");
  await tick();
  assert.equal(state.pending.get("a")?.status, "error");
  assert.equal(state.pending.get("a")?.failed, "removing");
  assert.ok(state.hosts.get("srv")!.records.a, "the record came back");
  fail = false;
  state.pending.get("a")!.retry!();
  await tick();
  assert.equal(state.pending.has("a"), false);
  assert.equal(removed, 1);
  assert.equal(state.hosts.get("srv")!.records.a, undefined);
});

test("an agent's comments are read once, and actions taken meanwhile survive the read", async () => {
  let deliver!: (value: unknown) => void;
  const { state, client, calls } = hostWith((contract) =>
    contract.name === "comments.change"
      ? Promise.resolve({ status: "saved" })
      : new Promise((resolve) => (deliver = resolve)),
  );
  state.bindHost("srv", client);
  state.loadAgent("srv", "agent");
  state.loadAgent("srv", "agent");
  await tick();
  const saving = state.save(record("new"));
  const discarding = state.discard("srv", "gone");
  deliver({
    status: "ready",
    values: { records: { old: record("old"), gone: record("gone") }, messages: {} },
  });
  await Promise.all([saving, discarding]);
  assert.deepEqual(Object.keys(state.hosts.get("srv")!.records).sort(), ["new", "old"]);
  assert.equal(calls.filter((name) => name === "comments.read").length, 1);
});

test("a host without the per-agent read gets one whole read", async () => {
  const { state, client, calls } = hostWith(async (contract) => {
    if (contract.name === "comments.read") throw new Error("Unknown RPC method: comments.read");
    return { ...settingsRead, values: { records: { a: record("a") }, messages: {} } };
  });
  state.bindHost("srv", client);
  state.loadAgent("srv", "agent");
  await tick();
  await tick();
  state.loadAgent("srv", "other");
  assert.ok(state.hosts.get("srv")!.records.a);
  assert.deepEqual(calls, ["comments.read", calls[1]]);
  assert.match(calls[1], /read/);
});

test("a change call that breaks on the host falls back to the settings write", async () => {
  let writes = 0;
  const { state, client } = hostWith(async (contract) => {
    if (contract.name === "comments.change")
      throw new Error(
        "Request failed: boom requestType=plugin.rpc.invoke.request code=handler_error",
      );
    if (contract.name.endsWith(".write")) {
      writes += 1;
      return { status: "saved", revision: "r2", values: empty };
    }
    return settingsRead;
  });
  state.bindHost("srv", client);
  await state.save(record("a"));
  assert.equal(writes, 1);
  // Only for that action: the next one tries the change call again.
  assert.notEqual(state.hosts.get("srv")?.direct, false);
});

test("a disk the host cannot write shows the error at once, without the settings write", async () => {
  const { state, client, calls } = hostWith(async (contract) => {
    if (contract.name === "comments.change")
      throw new Error(
        "Request failed: EACCES: permission denied, open '/x/comments.json.tmp' requestType=plugin.rpc.invoke.request code=handler_error",
      );
    return settingsRead;
  });
  state.bindHost("srv", client);
  await assert.rejects(state.save(record("a")), /EACCES/);
  assert.deepEqual(calls, ["comments.change"]);
  // The text stays on screen for a retry.
  assert.equal(state.hosts.get("srv")?.records.a?.comment, "note");
});

test("the host answers an agent's read with that agent's comments only", async () => {
  const other = { ...record("b"), source: { ...record("b").source, agentId: "other" } };
  const { file, cleanup } = await storeFile({
    records: { a: record("a"), b: other },
    messages: {},
  });
  try {
    const result = await createCommentStore(settingsAt(file), () => [file]).read("agent");
    assert.equal(result.status, "ready");
    assert.deepEqual(result.status === "ready" && Object.keys(result.values.records), ["a"]);
  } finally {
    await cleanup();
  }
});
