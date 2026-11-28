import assert from "node:assert/strict";
import { test } from "node:test";
import type { PluginAttachmentItem } from "@getpaseo/plugin";
import type { PluginComposer } from "@getpaseo/plugin/client";
import {
  addAttachments,
  appendToPrompt,
  focusedAgentAmong,
  hasComposers,
  replaceAttachments,
  useLiveComposers,
  type ComposerClient,
} from "../client/composers";
import { composerBridge } from "../client/native/official";
import { groupAttachment } from "../client/native/app";

interface Attachment {
  kind: string;
  pluginId: string;
  sourceId: string;
  sourceTitle: string;
  item: PluginAttachmentItem;
}

/**
 * A host app with Paseo 0.16's composer API, behaving as packages/app/src/plugins/composer-items
 * does at v0.16.0-beta.1: `addAttachment` throws for a source that is not registered and skips an
 * item id it already holds; one composer object per agent state; insertText at the cursor.
 */
function fakeApp(agents: string[]) {
  const sources = new Map<string, { title: string }>();
  const registrations: string[] = [];
  const state = new Map<
    string,
    { prompt: string; cursor: number; attachments: Attachment[]; version: number }
  >();
  for (const id of agents)
    state.set(id, {
      prompt: "",
      cursor: 0,
      attachments: [
        {
          kind: "image",
          pluginId: "",
          sourceId: "",
          sourceTitle: "",
          item: { id: "img" } as PluginAttachmentItem,
        },
      ],
      version: 0,
    });
  const handles = new Map<string, { version: number; composer: PluginComposer }>();
  let focused: string | null = null;
  const composerOf = (agentId: string): PluginComposer => {
    const current = state.get(agentId)!;
    const cached = handles.get(agentId);
    if (cached && cached.version === current.version) return cached.composer;
    const bump = () => (current.version += 1);
    const composer = {
      context: "agent",
      prompt: current.prompt,
      attachments: current.attachments
        .filter((each) => each.pluginId === "smooth-chat")
        .map((each) => ({ sourceId: each.sourceId, item: each.item })),
      insertText(text: string) {
        current.prompt =
          current.prompt.slice(0, current.cursor) + text + current.prompt.slice(current.cursor);
        current.cursor += text.length;
        bump();
      },
      async focus(options?: { selection?: { start: number; end: number } }) {
        if (options?.selection)
          current.cursor = Math.min(options.selection.start, current.prompt.length);
      },
      addAttachment({ sourceId, item }: { sourceId: string; item: PluginAttachmentItem }) {
        const source = sources.get(sourceId);
        if (!source) throw new Error(`Unknown attachment source: ${sourceId}`);
        if (
          current.attachments.some((each) => each.sourceId === sourceId && each.item.id === item.id)
        )
          return;
        current.attachments = [
          ...current.attachments,
          {
            kind: "plugin_resource",
            pluginId: "smooth-chat",
            sourceId,
            sourceTitle: source.title,
            item: { ...item },
          },
        ];
        bump();
      },
      removeAttachment({ sourceId, itemId }: { sourceId: string; itemId: string }) {
        current.attachments = current.attachments.filter(
          (each) => !(each.sourceId === sourceId && each.item.id === itemId),
        );
        bump();
      },
    } as unknown as PluginComposer;
    handles.set(agentId, { version: current.version, composer });
    return composer;
  };
  const client: ComposerClient = {
    composers(selector) {
      const agentId = "focused" in selector ? focused : selector.agentId;
      return agentId && state.has(agentId) ? [composerOf(agentId)] : [];
    },
    addAttachmentSource(contribution) {
      if (sources.has(contribution.id))
        throw new Error(`Duplicate attachment source: ${contribution.id}`);
      sources.set(contribution.id, { title: String(contribution.title) });
      registrations.push(contribution.id);
      return () => {
        sources.delete(contribution.id);
      };
    },
  };
  return {
    client,
    state,
    sources,
    registrations,
    focus: (agentId: string | null) => (focused = agentId),
    type: (agentId: string, text: string) => {
      const current = state.get(agentId)!;
      current.prompt += text;
      current.cursor = current.prompt.length;
      current.version += 1;
    },
  };
}

const item = (id: string, title = id): PluginAttachmentItem => ({
  id,
  identifier: id,
  title,
  subtitle: "",
  url: `https://paseo.sh/#${id}`,
  text: title,
  resourceType: "session-comment",
});
const source = { id: "comments", title: "Comments", icon: "MessageSquare" };

test("an app without the composer API is detected", () => {
  assert.equal(hasComposers({}), false);
  assert.equal(replaceAttachments({}, "a", source, [item("x")]), false);
  assert.equal(hasComposers(fakeApp(["a"]).client), true);
});

test("replacing keeps the order asked for, other attachments and the prompt", () => {
  const app = fakeApp(["a"]);
  app.type("a", "typed");
  assert.ok(replaceAttachments(app.client, "a", source, [item("1"), item("2")]));
  // An edit of the first keeps it first, although Paseo never replaces an item in place.
  assert.ok(replaceAttachments(app.client, "a", source, [item("1", "edited"), item("2")]));
  const current = app.state.get("a")!;
  assert.deepEqual(
    current.attachments.map((each) => `${each.item.id}:${each.item.title}`),
    ["img:undefined", "1:edited", "2:2"],
  );
  assert.equal(current.prompt, "typed");
  // The source lived only during each call.
  assert.equal(app.sources.size, 0);
  assert.deepEqual(app.registrations, ["comments", "comments"]);
});

test("the same items change nothing unless forced, for a new source title", () => {
  const app = fakeApp(["a"]);
  replaceAttachments(app.client, "a", source, [item("1")]);
  const version = app.state.get("a")!.version;
  assert.ok(replaceAttachments(app.client, "a", source, [item("1")]));
  assert.equal(app.state.get("a")!.version, version);
  assert.ok(
    replaceAttachments(app.client, "a", { ...source, title: "Comentários" }, [item("1")], true),
  );
  assert.equal(app.state.get("a")!.attachments.at(-1)!.sourceTitle, "Comentários");
});

test("adding keeps what the source already holds", () => {
  const app = fakeApp(["a"]);
  addAttachments(app.client, "a", source, [item("1")]);
  addAttachments(app.client, "a", source, [item("2")]);
  assert.deepEqual(
    app.state
      .get("a")!
      .attachments.slice(1)
      .map((each) => each.item.id),
    ["1", "2"],
  );
});

test("an unknown agent is refused and nothing registers", () => {
  const app = fakeApp(["a"]);
  assert.equal(replaceAttachments(app.client, "b", source, [item("1")]), false);
  assert.deepEqual(app.registrations, []);
});

test("text goes at the end of the prompt, after a space, wherever the cursor was", async () => {
  const app = fakeApp(["a"]);
  app.type("a", "draft");
  app.state.get("a")!.cursor = 2;
  assert.ok(await appendToPrompt(app.client, "a", "@notes.md"));
  assert.equal(app.state.get("a")!.prompt, "draft @notes.md ");
  assert.equal(await appendToPrompt(app.client, "missing", "x"), false);
});

test("the focused agent is found among candidates by its composer", () => {
  const app = fakeApp(["a", "b"]);
  assert.equal(focusedAgentAmong(app.client, ["a", "b"]), null);
  app.focus("b");
  assert.equal(focusedAgentAmong(app.client, ["a", "b"]), "b");
  assert.equal(focusedAgentAmong(app.client, ["a"]), null);
});

test("the phone keeps its comments as one pill through the composer API", async () => {
  const app = fakeApp(["a"]);
  app.type("a", "typed on the phone");
  const [bridge, release] = composerBridge(app.client, null);
  try {
    assert.ok(bridge);
    await bridge.setComments("srv", "a", [{ quote: "q1", comment: "c1" }]);
    await bridge.setComments("srv", "a", [
      { quote: "q1", comment: "c1" },
      { quote: "q2", comment: "c2" },
    ]);
    const pills = app.state.get("a")!.attachments.filter((each) => each.sourceId === "comments");
    assert.equal(pills.length, 1);
    assert.equal(pills[0].item.id, "native-comments:srv:a");
    assert.equal(pills[0].sourceTitle, groupAttachment([], "en").sourceTitle);
    assert.deepEqual(bridge.draftComments("srv", "a"), [
      { quote: "q1", comment: "c1" },
      { quote: "q2", comment: "c2" },
    ]);
    assert.deepEqual(bridge.findChat("native-comments:srv:a"), { serverId: "srv", agentId: "a" });
    await bridge.setComments("srv", "a", []);
    assert.deepEqual(bridge.draftComments("srv", "a"), []);
    assert.equal(app.state.get("a")!.prompt, "typed on the phone");
    // Without the app's modules a file goes in as a mention; a link as a plugin pill.
    await bridge.attachFile("srv", "a", "docs/a.md");
    assert.equal(app.state.get("a")!.prompt, "typed on the phone @docs/a.md ");
  } finally {
    release();
  }
});

test("an app before 0.16 keeps the modules bridge as it is", () => {
  const [bridge] = composerBridge({}, null);
  assert.equal(bridge, null);
});

test("useLiveComposers follows Paseo's hook, and falls back without it or its source", () => {
  const composer = { prompt: "" } as unknown as PluginComposer;
  const seen: unknown[] = [];
  const hook = (selector: unknown) => {
    seen.push(selector);
    return [composer];
  };
  assert.deepEqual(useLiveComposers({ focused: true }, hook), [composer]);
  assert.deepEqual(seen, [{ focused: true }]);
  assert.equal(useLiveComposers({ agentId: "a" }, undefined), undefined, "before 0.16");
  const noSource = () => {
    throw new Error("useComposers must run inside a plugin component");
  };
  assert.equal(useLiveComposers({ agentId: "a" }, noSource), undefined, "no composer source");
});

test("the sheet polls the draft only when it cannot follow useComposers", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const app = fakeApp(["a"]);
  const [bridge, release] = composerBridge(app.client, null);
  try {
    assert.ok(bridge);
    let polled = 0;
    const stopLive = bridge.subscribeDrafts(() => polled++, true);
    t.mock.timers.tick(2000);
    assert.equal(polled, 0, "live: no timer");
    stopLive();
    const stopPolling = bridge.subscribeDrafts(() => polled++);
    t.mock.timers.tick(2000);
    assert.equal(polled, 5, "fallback: every 400 ms");
    stopPolling();
    t.mock.timers.tick(2000);
    assert.equal(polled, 5, "stopped");
  } finally {
    release();
  }
});
