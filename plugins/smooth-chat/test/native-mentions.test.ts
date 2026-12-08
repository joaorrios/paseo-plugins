import assert from "node:assert/strict";
import { test } from "node:test";
import {
  installMentionPatches,
  mentionModules,
  withMentionLinks,
  type LinkActions,
  type LinkSource,
  type MentionPress,
} from "../client/native/mention-patches";
import { NATIVE_CODE_MENTION, NATIVE_TEXT_MENTION } from "../shared/mentions";

/** The four modules as the 0.16 app has them, with calls recorded. */
function fakeApp() {
  const opened: LinkSource[] = [];
  const actions: LinkActions = {
    open: (source) => opened.push(source),
    canOpen: () => true,
    canResolveFile: (source) => source.href.endsWith(".ts"),
  };
  // Paseo's patterns, shortened: a URL or a known file name.
  const recognition = { text: /https?:\/\/\S+|[\w/]+\.ts/g, inlineCode: /^(?:https?:\/\/\S+)$/ };
  const useMarkdownSource = (
    _text: string,
    _context?: unknown,
    _links?: { commandNames?: ReadonlySet<string> },
  ) => ({ markdown: "md", linkRecognition: recognition });
  const Stack = () => null;
  const modules = {
    fileLinks: { useAssistantFileLinkActions: () => actions } as Record<string, unknown>,
    markdownSource: { useMarkdownSource } as Record<string, unknown>,
    commandHints: { useAgentCommandHints: () => null } as Record<string, unknown>,
    blockStack: { MarkdownBlockStack: Stack } as Record<string, unknown>,
    unistyles: null,
  };
  return { modules, opened, recognition, Stack, useMarkdownSource };
}

/** One render of Paseo's `MarkdownPart`: the hooks in its order. */
function render(
  modules: ReturnType<typeof fakeApp>["modules"],
  reply: boolean,
): { actions: LinkActions; source: { linkRecognition: { text: RegExp; inlineCode: RegExp } } } {
  const actions = (modules.fileLinks.useAssistantFileLinkActions as () => LinkActions)();
  const hints = reply
    ? (modules.commandHints.useAgentCommandHints as () => { names: ReadonlySet<string> })()
    : null;
  const source = (modules.markdownSource.useMarkdownSource as (...args: unknown[]) => never)(
    "text",
    { serverId: "srv_1", workspaceRoot: "/repo" },
    { commandNames: hints?.names },
  );
  return { actions, source };
}

test("finds the 0.16, 0.17.3, 0.17.5 and 0.18.0 modules by shape and refuses a changed one", () => {
  const { modules } = fakeApp();
  const byId: Record<number, Record<string, unknown> | undefined> = {
    4729: modules.fileLinks,
    4926: modules.markdownSource,
    4734: modules.commandHints,
    4764: modules.blockStack,
    // 0.17.3 (docs/qa-evidence/android/017x-apk-keys.txt).
    4787: modules.fileLinks,
    4981: modules.markdownSource,
    4792: modules.commandHints,
    4819: modules.blockStack,
    // 0.17.5 (docs/qa-evidence/paseo-0.17.5/android-0175-apk-keys.txt).
    4795: modules.fileLinks,
    4989: modules.markdownSource,
    4800: modules.commandHints,
    4827: modules.blockStack,
  };
  const found = mentionModules("98:4994682", (id) => byId[id]);
  assert.equal(found?.fileLinks, modules.fileLinks);
  assert.equal(mentionModules("98:5046428", (id) => byId[id])?.blockStack, modules.blockStack);
  assert.equal(mentionModules("98:5048616", (id) => byId[id])?.blockStack, modules.blockStack);
  assert.equal(mentionModules("98:5046133", (id) => byId[id])?.fileLinks, modules.fileLinks);
  // 0.18.0 (docs/qa-evidence/paseo-0.18.0/android-apk-keys.txt) moves commandHints onto 4819,
  // the 0.17.3 blockStack, so it gets its own map.
  const byId0180: Record<number, Record<string, unknown> | undefined> = {
    4814: modules.fileLinks,
    5008: modules.markdownSource,
    4819: modules.commandHints,
    4846: modules.blockStack,
  };
  assert.equal(mentionModules("98:5098152", (id) => byId0180[id])?.blockStack, modules.blockStack);
  assert.equal(mentionModules("98:5099951", (id) => byId0180[id])?.blockStack, modules.blockStack);
  // 0.18.2 (docs/qa-evidence/paseo-0.18.2/android-apk-keys.txt) moves every one again.
  const byId0182: Record<number, Record<string, unknown> | undefined> = {
    4796: modules.fileLinks,
    5138: modules.markdownSource,
    4904: modules.commandHints,
    4943: modules.blockStack,
  };
  assert.equal(mentionModules("98:5142682", (id) => byId0182[id])?.blockStack, modules.blockStack);
  assert.equal(
    mentionModules("98:5142682", (id) => byId0180[id]),
    null,
  );
  // 0.19.0 and 0.19.1 (docs/qa-evidence/paseo-0.19.1/android-apk-keys.txt) move every one again.
  const byId0190: Record<number, Record<string, unknown> | undefined> = {
    4868: modules.fileLinks,
    5194: modules.markdownSource,
    4976: modules.commandHints,
    5013: modules.blockStack,
  };
  assert.equal(mentionModules("98:5290583", (id) => byId0190[id])?.blockStack, modules.blockStack);
  assert.equal(
    mentionModules("98:5290583", (id) => byId0182[id]),
    null,
  );
  // 0.19.2 and 0.19.3 keep them; 0.20.0 moves every one again
  // (docs/qa-evidence/paseo-0.20.0/android-apk-keys.txt).
  assert.equal(mentionModules("98:5293303", (id) => byId0190[id])?.blockStack, modules.blockStack);
  const byId0200: Record<number, Record<string, unknown> | undefined> = {
    4984: modules.fileLinks,
    5260: modules.markdownSource,
    5226: modules.commandHints,
    5224: modules.blockStack,
  };
  assert.equal(mentionModules("98:4437183", (id) => byId0200[id])?.blockStack, modules.blockStack);
  assert.equal(
    mentionModules("98:4437183", (id) => byId0190[id]),
    null,
  );
  // An unknown build tries the newest IDs (0.20.0), checked the same way.
  assert.ok(mentionModules("98:1", (id) => byId0200[id]));
  assert.equal(
    mentionModules("98:1", (id) => byId[id]),
    null,
  );
  byId[4764] = { Other: () => null };
  assert.equal(
    mentionModules("98:4994682", (id) => byId[id]),
    null,
  );
});

test("the first tap on a link in a reply goes to the card; other Markdown opens as before", () => {
  const app = fakeApp();
  const presses: MentionPress[] = [];
  const restore = installMentionPatches(app.modules, {
    press: (press) => {
      presses.push(press);
      return press.source.href !== "skip.ts";
    },
    wrapStack: (Stack) => Stack,
  });

  const reply = render(app.modules, true);
  reply.actions.open({ href: "docs/shot.png", markup: "linkify" }, "preferred");
  assert.equal(presses.length, 1);
  assert.deepEqual(presses[0]!.chat, { serverId: "srv_1", workspaceRoot: "/repo" });
  assert.equal(presses[0]!.ours, true, "Paseo would not open a .png as a file");
  assert.equal(app.opened.length, 0);
  // The card's Open runs Paseo's own handling, with the original or another source.
  presses[0]!.openSource({ href: "/repo/docs/shot.png" });
  assert.deepEqual(app.opened, [{ href: "/repo/docs/shot.png" }]);
  // A press the card declines opens at once.
  reply.actions.open({ href: "skip.ts" }, "preferred");
  assert.equal(presses[1]!.ours, false);
  assert.equal(app.opened.at(-1)?.href, "skip.ts");

  // A plan or a file preview: no command hints, so no card.
  const other = render(app.modules, false);
  other.actions.open({ href: "src/a.ts" }, "preferred");
  assert.equal(presses.length, 2);
  assert.equal(app.opened.at(-1)?.href, "src/a.ts");
  assert.equal(other.source.linkRecognition, app.recognition);

  restore();
  assert.equal(app.modules.markdownSource.useMarkdownSource, app.useMarkdownSource);
  assert.equal(app.modules.blockStack.MarkdownBlockStack, app.Stack);
  assert.equal((app.modules.commandHints.useAgentCommandHints as () => unknown)(), null);
});

test("replies link file names Paseo leaves as text, with the same patterns each render", () => {
  const app = fakeApp();
  installMentionPatches(app.modules, { press: () => true, wrapStack: (Stack) => Stack });
  const first = render(app.modules, true).source.linkRecognition;
  const second = render(app.modules, true).source.linkRecognition;
  assert.equal(first, second);
  assert.equal(first.text.flags, "g");
  const text = "Saved docs/shot.png and LOGO.PNG; see https://x.dev/a/b.png and src/app.ts:40.";
  assert.deepEqual(text.match(first.text), [
    "docs/shot.png",
    "LOGO.PNG",
    "https://x.dev/a/b.png",
    "src/app.ts",
  ]);
  assert.ok(first.inlineCode.test("docs/shot.png"));
  assert.ok(first.inlineCode.test("https://github.com/a/b"));
  assert.ok(!first.inlineCode.test("not a path"));
  assert.equal(withMentionLinks(app.recognition), first);
});

test("the phone's patterns find what the web finds", () => {
  const text = new RegExp(NATIVE_TEXT_MENTION, "g");
  const sample =
    "Saved docs/qa/shot.png and logo.svg; see https://x.dev/a/b.png, Node.js, v1.2.3, a-b.ts and src/app.tsx:40-42.";
  assert.deepEqual(sample.match(text), [
    "docs/qa/shot.png",
    "logo.svg",
    "Node.js",
    "a-b.ts",
    "src/app.tsx:40-42",
  ]);
  // No `+` inside the lookbehind, which the native engine refuses.
  const lookbehind = /\(\?<[=!](.*?)\)/.exec(NATIVE_TEXT_MENTION)?.[1] ?? "";
  assert.ok(!/[*+{]/.test(lookbehind), lookbehind);
  assert.ok(new RegExp(NATIVE_CODE_MENTION).test("src/a.ts:12"));
  assert.ok(!new RegExp(NATIVE_CODE_MENTION).test("src/a.ts more"));
});
