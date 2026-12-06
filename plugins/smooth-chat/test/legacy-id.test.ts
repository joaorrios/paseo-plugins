// Smooth Chat was Chat Plus (`session-comments`): what the old ID saved must keep working.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  isCommentAttachment,
  isLegacyCommentAttachment,
  isOwnPluginId,
  PLUGIN_ID,
  withCurrentPluginId,
} from "../shared/comments";
import { migrateLegacyData } from "../server/legacy";
import { migrateLegacyStorage, renamedKey } from "../client/legacy-storage";
import { holdComposerRender, legacyAddonLoaded } from "../client/legacy-addon";

const pill = (pluginId: string, id = "c1") => ({
  kind: "plugin_resource" as const,
  pluginId,
  sourceId: "comments" as const,
  sourceTitle: "Comments",
  sourceIcon: "MessageSquare",
  item: {
    id,
    identifier: id,
    title: "1",
    subtitle: "passage",
    url: `https://paseo.sh/#c=${id}`,
    text: "note",
    resourceType: "comment",
  },
});

test("the new ID is smooth-chat and the old one is still ours", () => {
  assert.equal(PLUGIN_ID, "smooth-chat");
  assert.ok(isOwnPluginId("smooth-chat"));
  assert.ok(isOwnPluginId("session-comments"));
  assert.ok(!isOwnPluginId("side-chat-plus"));
  assert.ok(!isOwnPluginId(undefined));
});

test("a pill saved by Chat Plus is a comment pill, and a legacy one", () => {
  assert.ok(isCommentAttachment(pill("session-comments")));
  assert.ok(isLegacyCommentAttachment(pill("session-comments")));
  assert.ok(isCommentAttachment(pill("smooth-chat")));
  assert.ok(!isLegacyCommentAttachment(pill("smooth-chat")));
  assert.ok(!isCommentAttachment(pill("other-plugin")));
});

test("moving pills to the new ID changes only pluginId, in the same order", () => {
  const other = { kind: "image", id: "img" };
  const foreign = pill("other-plugin", "x");
  const before = [pill("session-comments", "a"), other, pill("smooth-chat", "b"), foreign];
  const after = withCurrentPluginId(before);
  assert.equal(after.length, 4);
  assert.deepEqual(after[0], { ...before[0], pluginId: "smooth-chat" });
  assert.equal(after[1], other);
  assert.equal(after[2], before[2]);
  assert.equal(after[3], foreign);
  assert.equal((before[0] as { pluginId: string }).pluginId, "session-comments");
});

async function home(): Promise<string> {
  return mkdtemp(path.join(tmpdir(), "smooth-chat-legacy-"));
}

const settings = (values: unknown) => `${JSON.stringify({ version: 1, values })}\n`;

test("host data: copied when the new ID has none, old copy kept", async () => {
  const dir = await home();
  try {
    const oldStore = path.join(dir, "plugin-settings", "session-comments", "comments.json");
    await mkdir(path.dirname(oldStore), { recursive: true });
    await writeFile(oldStore, settings({ comments: { a: [1] } }));
    const oldContext = path.join(dir, "plugin-data", "session-comments", "context", "agent.json");
    await mkdir(path.dirname(oldContext), { recursive: true });
    await writeFile(oldContext, '{"items":[]}');

    const [report] = migrateLegacyData(dir);
    assert.deepEqual(report?.copied.sort(), [
      "plugin-data/context",
      "plugin-settings/comments.json",
    ]);
    const newStore = path.join(dir, "plugin-settings", "smooth-chat", "comments.json");
    assert.equal(await readFile(newStore, "utf8"), await readFile(oldStore, "utf8"));
    assert.equal(
      await readFile(path.join(dir, "plugin-data", "smooth-chat", "context", "agent.json"), "utf8"),
      '{"items":[]}',
    );
    assert.ok(existsSync(oldStore));
    assert.ok(existsSync(oldContext));

    // A second start copies nothing.
    const [again] = migrateLegacyData(dir);
    assert.deepEqual(again?.copied, []);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("host data: the new ID's own data wins; empty settings are filled", async () => {
  const dir = await home();
  try {
    const write = async (id: string, values: unknown) => {
      const file = path.join(dir, "plugin-settings", id, "comments.json");
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, settings(values));
      return file;
    };
    await write("session-comments", { comments: { old: [1] } });
    const fresh = await write("smooth-chat", { comments: { fresh: [2] } });
    assert.deepEqual(migrateLegacyData(dir)[0]?.kept, ["plugin-settings/comments.json"]);
    assert.match(await readFile(fresh, "utf8"), /fresh/);

    await write("smooth-chat", { comments: {} });
    assert.deepEqual(migrateLegacyData(dir)[0]?.copied, ["plugin-settings/comments.json"]);
    assert.match(await readFile(fresh, "utf8"), /old/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("host data: nothing to do on a host that never had Chat Plus", async () => {
  const dir = await home();
  try {
    assert.deepEqual(migrateLegacyData(dir), []);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

class MemoryStorage {
  readonly values = new Map<string, string>();
  get length() {
    return this.values.size;
  }
  key(index: number) {
    return [...this.values.keys()][index] ?? null;
  }
  getItem(key: string) {
    return this.values.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    this.values.set(key, value);
  }
}

test("client keys: old switches and draft blocks copied, new values kept", () => {
  assert.equal(
    renamedKey("paseo-plugin:session-comments:features"),
    "paseo-plugin:smooth-chat:features",
  );
  assert.equal(renamedKey("session-comments:composer-tokens"), "smooth-chat:composer-tokens");
  assert.equal(renamedKey("session-comments:side-chat-drafts"), null);
  assert.equal(renamedKey("paseo-plugin:host-tabs:x"), null);

  const store = new MemoryStorage();
  store.setItem("paseo-plugin:session-comments:features", '{"suggestions":true}');
  store.setItem("paseo-plugin:session-comments:tab", '"a"');
  store.setItem("paseo-plugin:smooth-chat:tab", '"b"');
  store.setItem("session-comments:composer-tokens", '{"draft":[]}');
  store.setItem("paseo-plugin:host-tabs:x", "1");

  const copied = migrateLegacyStorage(store);
  assert.deepEqual(copied.sort(), [
    "paseo-plugin:smooth-chat:features",
    "smooth-chat:composer-tokens",
  ]);
  assert.equal(store.getItem("paseo-plugin:smooth-chat:features"), '{"suggestions":true}');
  assert.equal(store.getItem("paseo-plugin:smooth-chat:tab"), '"b"');
  assert.equal(store.getItem("session-comments:composer-tokens"), '{"draft":[]}');
  assert.deepEqual(migrateLegacyStorage(store), []);
  assert.deepEqual(migrateLegacyStorage(null), []);
});

test("the composer stays Smooth Chat's when Chat Plus from another host loads after it", () => {
  const paseo = (props: { dataSet?: object }) => props;
  const target = { render: paseo as (props: { dataSet?: object }) => unknown };
  const smooth = (props: { dataSet?: object }) =>
    props.dataSet && Object.hasOwn(props.dataSet, "composerInput") ? "smooth" : paseo(props);
  target.render = smooth;
  const scope: Record<string, unknown> = {};
  const release = holdComposerRender(target, smooth, scope);
  const legacy = (props: { dataSet?: object }) =>
    props.dataSet && Object.hasOwn(props.dataSet, "composerInput") ? "chat plus" : smooth(props);
  // No Chat Plus in the window: another wrap goes through as before.
  const other = (props: { dataSet?: object }) => smooth(props);
  target.render = other;
  assert.equal(target.render, other);
  target.render = smooth;
  // Chat Plus started: its composer wrap is refused, other wraps still go through.
  scope.sessionCommentsFeatures = {};
  assert.equal(legacyAddonLoaded(scope), true);
  target.render = legacy;
  assert.equal(target.render, smooth);
  assert.equal(target.render({ dataSet: { composerInput: "" } }), "smooth");
  target.render = other;
  assert.equal(target.render, other);
  // The restore leaves a plain property with the value it holds.
  release();
  assert.equal(Object.getOwnPropertyDescriptor(target, "render")?.value, other);
  target.render = legacy;
  assert.equal(target.render, legacy);
});
