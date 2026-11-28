import assert from "node:assert/strict";
import { test } from "node:test";
import {
  foldCommentsOnSubmit,
  gatherComments,
  groupAttachment,
  interceptCommentPills,
  withComments,
} from "../client/native/app";
import { attachmentForComment, splitComments } from "../shared/comments";

const comment = (number: number, quote: string, note: string) =>
  attachmentForComment(
    {
      id: `c${number}`,
      source: { serverId: "s", agentId: "a", messageId: "" },
      quote,
      comment: note,
      anchors: [],
    },
    number,
  );
const file = { kind: "workspace_file", path: "a.ts", selection: { kind: "whole_file" } };

function submitter(outcome: "ok" | "fail") {
  const calls: { message: string; attachments: unknown[] }[] = [];
  const module: Record<string, unknown> = {
    async submitAgentInput(input: {
      message: string;
      attachments: unknown[];
      setUserInput(text: string): void;
      setAttachments(next: unknown[]): void;
    }) {
      calls.push({ message: input.message, attachments: input.attachments });
      input.setUserInput("");
      input.setAttachments([]);
      if (outcome === "fail") {
        input.setUserInput(input.message.trim());
        input.setAttachments(input.attachments);
      }
    },
  };
  return { module, calls };
}

test("comment pills fold into the message text; other attachments stay", async () => {
  const { module, calls } = submitter("ok");
  const stop = foldCommentsOnSubmit(module);
  const typed: string[] = [];
  await (module.submitAgentInput as (input: unknown) => Promise<void>)({
    message: "Fix it ",
    attachments: [comment(1, "a passage", "too long"), file],
    setUserInput: (text: string) => typed.push(text),
    setAttachments: () => {},
  });
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].attachments, [file]);
  assert.deepEqual(splitComments(calls[0].message), {
    text: "Fix it",
    comments: [{ quote: "a passage", comment: "too long" }],
  });
  assert.deepEqual(typed, [""]);
  stop();
  assert.equal(typeof module.submitAgentInput, "function");
});

test("a failed send gives the draft back as typed, with its pills", async () => {
  const { module } = submitter("fail");
  foldCommentsOnSubmit(module);
  const original = [comment(1, "q", "c"), file];
  const restored: { text?: string; attachments?: unknown[] } = {};
  await (module.submitAgentInput as (input: unknown) => Promise<void>)({
    message: "Typed",
    attachments: original,
    setUserInput: (text: string) => (restored.text = text),
    setAttachments: (next: unknown[]) => (restored.attachments = next),
  });
  assert.equal(restored.text, "Typed");
  assert.equal(restored.attachments, original);
});

test("without comments the call passes through untouched", async () => {
  const { module, calls } = submitter("ok");
  foldCommentsOnSubmit(module);
  const input = {
    message: "Hi",
    attachments: [file],
    setUserInput: () => {},
    setAttachments: () => {},
  };
  await (module.submitAgentInput as (input: unknown) => Promise<void>)(input);
  assert.equal(calls[0].message, "Hi");
  assert.equal(calls[0].attachments, input.attachments);
});

test("a tap on a comment pill goes to the menu; other pills open", () => {
  const opened: unknown[] = [];
  const module: Record<string, unknown> = {
    openComposerAttachment: (input: { attachment: unknown }) => opened.push(input.attachment),
  };
  const tapped: unknown[] = [];
  const stop = interceptCommentPills(module, (attachment) => tapped.push(attachment));
  const open = module.openComposerAttachment as (input: { attachment: unknown }) => void;
  const note = comment(1, "q", "c");
  open({ attachment: note });
  open({ attachment: file });
  assert.deepEqual(opened, [file]);
  assert.deepEqual(tapped, [note]);
  stop();
  assert.notEqual(module.openComposerAttachment, open);
});

test("comments gather into one pill where the first sat; [] removes it", () => {
  const legacy = [comment(1, "q1", "c1"), file, comment(2, "q2", "c2")];
  const gathered = gatherComments(legacy);
  assert.deepEqual(gathered.comments, [
    { quote: "q1", comment: "c1" },
    { quote: "q2", comment: "c2" },
  ]);
  assert.deepEqual(gathered.rest, [file]);
  assert.equal(gathered.at, 0);
  const grouped = withComments(legacy, [...gathered.comments, { quote: "q3", comment: "c3" }]);
  assert.equal(grouped.length, 2);
  assert.equal(grouped[1], file);
  const pill = grouped[0] as ReturnType<typeof groupAttachment>;
  assert.equal(pill.item.title, "3 comments");
  assert.equal(pill.item.identifier, "");
  // Paseo draws "<source title> <identifier>": one label, no "Comments Comment 1".
  assert.equal(`${pill.sourceTitle} ${pill.item.identifier}`.trim(), "Tap to review");
  assert.deepEqual(gatherComments(grouped).comments.length, 3);
  assert.deepEqual(splitComments(pill.item.text)?.comments.length, 3);
  assert.deepEqual(withComments(grouped, []), [file]);
  assert.equal(groupAttachment([{ quote: "q", comment: "c" }]).item.title, "1 comment");
});

test("a send folds the grouped pill into the message", async () => {
  const { module, calls } = submitter("ok");
  foldCommentsOnSubmit(module);
  const pill = groupAttachment([
    { quote: "a", comment: "x" },
    { quote: "b", comment: "y" },
  ]);
  await (module.submitAgentInput as (input: unknown) => Promise<void>)({
    message: "Look",
    attachments: [file, pill],
    setUserInput: () => {},
    setAttachments: () => {},
  });
  assert.deepEqual(calls[0].attachments, [file]);
  assert.deepEqual(splitComments(calls[0].message), {
    text: "Look",
    comments: [
      { quote: "a", comment: "x" },
      { quote: "b", comment: "y" },
    ],
  });
});

test("the bridge keeps the typed text and opens the sheet on a request", async () => {
  const drafts: Record<string, { text: string; attachments: unknown[] }> = {
    "agent:s:a": { text: "typed", attachments: [comment(1, "q1", "c1"), file] },
  };
  const listeners = new Set<() => void>();
  const state = {
    drafts: { "agent:s:a": { lifecycle: "active" } },
    getDraftInput: (key: string) => drafts[key],
    hydrateDraftInput: async () => {
      // The user types while the draft loads; the write must keep it.
      drafts["agent:s:a"] = { ...drafts["agent:s:a"], text: "typed more" };
      return undefined;
    },
    saveDraftInput: ({ draftKey, draft }: { draftKey: string; draft: (typeof drafts)[string] }) => {
      drafts[draftKey] = draft;
      for (const listener of listeners) listener();
    },
    attachWorkspaceFile: async () => undefined,
  };
  const opened: [number, boolean][] = [];
  const modules: Record<number, Record<string, unknown>> = {
    1: {
      useDraftStore: {
        getState: () => state,
        subscribe: (listener: () => void) => {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
      },
    },
    2: { useWorkspaceLayoutStore: { getState: () => ({}), subscribe: () => () => {} } },
    3: { resolveFocusedChatTarget: () => null },
    4: { revealWorkspaceTab: () => {} },
    5: { submitAgentInput: async () => {} },
    6: { openComposerAttachment: () => {} },
    7: {
      pluginButtonStore: {
        getSnapshot: () => [
          {
            key: 9,
            id: "comment-a",
            placement: "composer",
            installation: { id: "smooth-chat", serverId: "s" },
            open: false,
          },
        ],
        setOpen: (key: number, open: boolean) => opened.push([key, open]),
      },
    },
  };
  Reflect.set(globalThis, "__r", (id: number) => modules[id]);
  try {
    const { appBridge } = await import("../client/native/app");
    const bridge = appBridge({
      draftStore: 1,
      layoutStore: 2,
      focusedChat: 3,
      navigation: 4,
      submit: 5,
      actions: 6,
      buttons: 7,
    })!;
    let changes = 0;
    const stop = bridge.subscribeDrafts(() => changes++);
    const existing = bridge.draftComments("s", "a");
    await bridge.setComments("s", "a", [...existing, { quote: "q2", comment: "c2" }]);
    stop();
    assert.equal(changes, 1);
    const draft = drafts["agent:s:a"];
    assert.equal(draft.text, "typed more");
    assert.equal(draft.attachments.length, 2);
    assert.equal(draft.attachments[1], file);
    assert.deepEqual(bridge.draftComments("s", "a"), [
      { quote: "q1", comment: "c1" },
      { quote: "q2", comment: "c2" },
    ]);
    const pill = draft.attachments[0] as ReturnType<typeof groupAttachment>;
    const chat = bridge.findChat(pill.item.id)!;
    assert.deepEqual(chat, { serverId: "s", agentId: "a" });
    assert.equal(bridge.openSheet(chat, { mode: "list" }), true);
    assert.deepEqual(opened, [[9, true]]);
    assert.equal(bridge.takeRequest("s", "other"), null);
    assert.deepEqual(bridge.takeRequest("s", "a"), { mode: "list" });
    assert.equal(bridge.takeRequest("s", "a"), null);
    assert.equal(bridge.openSheet({ serverId: "s", agentId: "nobody" }, { mode: "list" }), false);
    await bridge.setComments("s", "a", []);
    assert.deepEqual(drafts["agent:s:a"], { text: "typed more", attachments: [file] });
  } finally {
    Reflect.deleteProperty(globalThis, "__r");
  }
});
