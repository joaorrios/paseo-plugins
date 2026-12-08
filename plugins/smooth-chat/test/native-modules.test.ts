import assert from "node:assert/strict";
import { test } from "node:test";
import { holdAttachmentSeparatorById } from "../client/attachment-separator";
import { ANDROID_APP_MODULES, appBridge, rawPopoverCanvas } from "../client/native/app";
import { guardedRequire, modulesForBuild } from "../client/native/modules";
import { ANDROID_FORM_MODULES, installPickerOrderNative } from "../client/picker-order.native";

type Scope = { __r?: unknown; ErrorUtils?: unknown; __smoothChatAppV2?: unknown };
const scope = globalThis as Scope;

/** Runs `body` with a fake Metro loader and ErrorUtils, then puts the globals back. */
function withApp(
  modules: Record<number, () => unknown>,
  body: (state: { required: number[]; fatal: unknown[] }) => void,
) {
  const saved = { r: scope.__r, utils: scope.ErrorUtils, app: scope.__smoothChatAppV2 };
  const required: number[] = [];
  const fatal: unknown[] = [];
  let handler = (error: unknown) => fatal.push(error);
  // Metro's production `__r`: a module runs once and keeps its exports; a throw while loading goes
  // to the fatal handler, not the caller.
  const loaded = new Map<number, unknown>();
  scope.__r = (id: number) => {
    required.push(id);
    if (loaded.has(id)) return loaded.get(id);
    const factory = modules[id];
    try {
      if (!factory) throw new Error(`Requiring unknown module "${id}".`);
      const exports = factory();
      loaded.set(id, exports);
      return exports;
    } catch (error) {
      handler(error);
      return undefined;
    }
  };
  scope.ErrorUtils = {
    getGlobalHandler: () => handler,
    setGlobalHandler: (next: typeof handler) => {
      handler = next;
    },
  };
  scope.__smoothChatAppV2 = undefined;
  try {
    body({ required, fatal });
  } finally {
    scope.__r = saved.r;
    scope.ErrorUtils = saved.utils;
    scope.__smoothChatAppV2 = saved.app;
  }
}

const store = <T>(state: T) => ({ getState: () => state, subscribe: () => () => {} });
const fn = () => {};
/** The modules of one build (0.15.3 by default) as the app exports them. */
function appModules(build = "98:4863180"): Record<number, () => unknown> {
  const ids = ANDROID_APP_MODULES[build];
  return {
    [ids.draftStore]: () => ({
      useDraftStore: store({
        drafts: {},
        getDraftInput: fn,
        hydrateDraftInput: fn,
        saveDraftInput: fn,
        attachWorkspaceFile: fn,
      }),
    }),
    [ids.layoutStore]: () => ({ useWorkspaceLayoutStore: store({ layoutByWorkspace: {} }) }),
    [ids.focusedChat]: () => ({ resolveFocusedChatTarget: fn }),
    [ids.navigation]: () => ({ revealWorkspaceTab: fn }),
    [ids.submit]: () => ({ submitAgentInput: fn }),
    [ids.actions]: () => ({ openComposerAttachment: fn }),
    [ids.buttons!]: () => ({ pluginButtonStore: { getSnapshot: () => [], setOpen: fn } }),
    [ids.attachments!]: () => ({ splitComposerAttachmentsForSubmit: () => ({ attachments: [] }) }),
    [ANDROID_FORM_MODULES[build]]: () => ({ useNewWorkspaceForm: fn }),
  };
}

test("0.15.4 has its own entry with the 0.15.3 module IDs", () => {
  assert.deepEqual(ANDROID_APP_MODULES["98:4863176"], ANDROID_APP_MODULES["98:4863180"]);
  assert.equal(ANDROID_FORM_MODULES["98:4863176"], ANDROID_FORM_MODULES["98:4863180"]);
});

test("0.16.0 has its own entry with the IDs from the APK", () => {
  // docs/qa-evidence/android/0160-apk-keys.txt; unverified on a phone.
  assert.deepEqual(ANDROID_APP_MODULES["98:4991190"], {
    draftStore: 4578,
    layoutStore: 4450,
    focusedChat: 6686,
    navigation: 4548,
    submit: 5839,
    actions: 4957,
    buttons: 4617,
    attachments: 4960,
  });
  assert.equal(ANDROID_FORM_MODULES["98:4991190"], 6804);
  withApp(appModules("98:4991190"), ({ fatal }) => {
    assert.ok(appBridge(ANDROID_APP_MODULES["98:4991190"]), "comments and Library writes on");
    assert.deepEqual(fatal, []);
  });
});

test("0.16.1, 0.16.2 and 0.17.x have entries with the IDs from the APKs", () => {
  // docs/qa-evidence/android/0161-0162-apk-keys.txt and 017x-apk-keys.txt; unverified on a phone.
  assert.deepEqual(ANDROID_APP_MODULES["98:4990694"], ANDROID_APP_MODULES["98:4991190"]);
  assert.deepEqual(ANDROID_APP_MODULES["98:4994682"], ANDROID_APP_MODULES["98:4991190"]);
  assert.equal(ANDROID_FORM_MODULES["98:4994682"], 6804);
  assert.deepEqual(ANDROID_APP_MODULES["98:5046428"], {
    draftStore: 4607,
    layoutStore: 4476,
    focusedChat: 6752,
    navigation: 4577,
    submit: 5904,
    actions: 5012,
    buttons: 4646,
    attachments: 5015,
  });
  assert.equal(ANDROID_FORM_MODULES["98:5001568"], 6820);
  assert.equal(ANDROID_FORM_MODULES["98:5046428"], 6871);
  // 0.17.4 keeps the 0.17.3 IDs; 0.17.5 moves every one (docs/qa-evidence/paseo-0.17.5/).
  assert.deepEqual(ANDROID_APP_MODULES["98:5048616"], ANDROID_APP_MODULES["98:5046428"]);
  assert.equal(ANDROID_FORM_MODULES["98:5048616"], 6871);
  assert.deepEqual(ANDROID_APP_MODULES["98:5046133"], {
    draftStore: 4554,
    layoutStore: 4422,
    focusedChat: 6792,
    navigation: 4524,
    submit: 5944,
    actions: 5021,
    buttons: 4593,
    attachments: 5024,
  });
  assert.equal(ANDROID_FORM_MODULES["98:5046133"], 6911);
  // 0.17.6 and 0.18.0 move every one again (docs/qa-evidence/paseo-0.18.0/android-apk-keys.txt).
  assert.deepEqual(ANDROID_APP_MODULES["98:5098152"], {
    draftStore: 4573,
    layoutStore: 4441,
    focusedChat: 6818,
    navigation: 4543,
    submit: 5966,
    actions: 5040,
    buttons: 4612,
    attachments: 5043,
  });
  assert.equal(ANDROID_FORM_MODULES["98:5051782"], 6916);
  assert.equal(ANDROID_FORM_MODULES["98:5098152"], 6937);
  // 0.18.1 keeps the 0.18.0 IDs; 0.18.2 moves every one (docs/qa-evidence/paseo-0.18.2/android-apk-keys.txt).
  assert.deepEqual(ANDROID_APP_MODULES["98:5099951"], ANDROID_APP_MODULES["98:5098152"]);
  assert.equal(ANDROID_FORM_MODULES["98:5099951"], 6937);
  assert.deepEqual(ANDROID_APP_MODULES["98:5142682"], {
    draftStore: 4589,
    layoutStore: 4457,
    focusedChat: 6876,
    navigation: 4559,
    submit: 6095,
    actions: 5169,
    buttons: 4627,
    attachments: 5171,
  });
  assert.equal(ANDROID_FORM_MODULES["98:5142682"], 6998);
  // 0.19.0 and 0.19.1 share one key and move every one (docs/qa-evidence/paseo-0.19.1/android-apk-keys.txt).
  assert.deepEqual(ANDROID_APP_MODULES["98:5290583"], {
    draftStore: 4618,
    layoutStore: 4486,
    focusedChat: 6943,
    navigation: 4589,
    submit: 6154,
    actions: 6129,
    buttons: 4699,
    attachments: 6138,
  });
  assert.equal(ANDROID_FORM_MODULES["98:5290583"], 7061);
  // 0.19.2 and 0.19.3 keep them under their own keys; 0.20.0 moves every one
  // (docs/qa-evidence/paseo-0.20.0/android-apk-keys.txt).
  assert.equal(ANDROID_APP_MODULES["98:5293268"], ANDROID_APP_MODULES["98:5290583"]);
  assert.equal(ANDROID_APP_MODULES["98:5293303"], ANDROID_APP_MODULES["98:5290583"]);
  assert.deepEqual(ANDROID_APP_MODULES["98:4437183"], {
    draftStore: 4633,
    layoutStore: 910,
    focusedChat: 6701,
    navigation: 2612,
    submit: 5850,
    actions: 5816,
    buttons: 5571,
    attachments: 5670,
  });
  assert.equal(ANDROID_FORM_MODULES["98:4437183"], 7142);
  const keys = Object.keys(ANDROID_APP_MODULES);
  assert.equal(keys[keys.length - 1], "98:4437183", "0.20.0 is the newest entry");
  const formKeys = Object.keys(ANDROID_FORM_MODULES);
  assert.equal(formKeys[formKeys.length - 1], "98:4437183", "0.20.0 is the newest form entry");
  for (const key of [
    "98:5046428",
    "98:5048616",
    "98:5046133",
    "98:5051782",
    "98:5098152",
    "98:5099951",
    "98:5142682",
    "98:5290583",
    "98:5293268",
    "98:5293303",
    "98:4437183",
  ])
    withApp(appModules(key), ({ fatal }) => {
      assert.ok(appBridge(ANDROID_APP_MODULES[key]), `comments and Library writes on for ${key}`);
      assert.deepEqual(fatal, []);
    });
});

test("a build missing from the table gets the newest entry", () => {
  const table = { "98:1": 1, "98:2": 2 };
  assert.equal(modulesForBuild(table, "98:1"), 1);
  assert.equal(modulesForBuild(table, "98:9999999"), 2);
  assert.equal(modulesForBuild(table, null), 2, "no key");
  assert.equal(modulesForBuild({}, "98:1"), undefined);
  assert.equal(modulesForBuild(table, "toString"), 2, "not an inherited property");
});

test("a simulated new build with the same modules gets comments, Library writes and host-first", () => {
  // A build missing from the table tries the newest entry, so it runs with that build's modules.
  const keys = Object.keys(ANDROID_APP_MODULES);
  withApp(appModules(keys[keys.length - 1]), ({ fatal }) => {
    const ids = modulesForBuild(ANDROID_APP_MODULES, "98:1234567");
    assert.ok(appBridge(ids), "comments and Library writes on");
    const before = scope.__r as (id: number) => { useNewWorkspaceForm: unknown };
    const formId = modulesForBuild(ANDROID_FORM_MODULES, "98:1234567")!;
    const original = before(formId).useNewWorkspaceForm;
    const stop = installPickerOrderNative(formId);
    assert.notEqual(before(formId).useNewWorkspaceForm, original, "host-first wrapped");
    stop();
    assert.deepEqual(fatal, []);
  });
});

test("a moved module turns off only what needs it, and the check stops at it", () => {
  const ids = ANDROID_APP_MODULES["98:4863180"];
  const modules = appModules();
  // The layout store's ID now holds an unrelated module; the form module's ID holds nothing.
  modules[ids.layoutStore] = () => ({ somethingElse: fn });
  delete modules[ANDROID_FORM_MODULES["98:4863180"]];
  withApp(modules, ({ required, fatal }) => {
    assert.equal(appBridge(ids), null, "comments off");
    assert.deepEqual(required, [ids.draftStore, ids.layoutStore], "nothing required after it");
    const stop = installPickerOrderNative(ANDROID_FORM_MODULES["98:4863180"]);
    stop();
    assert.deepEqual(fatal, [], "an unknown module ID does not reach the app's fatal handler");
    const release = holdAttachmentSeparatorById(ids.attachments);
    release();
  });
});

test("a module whose code throws is skipped without a fatal error", () => {
  withApp(
    {
      7: () => ({ ok: true }),
      8: () => {
        throw new Error("boom");
      },
    },
    ({ fatal }) => {
      assert.deepEqual(guardedRequire(7), { ok: true });
      assert.equal(guardedRequire(8), undefined);
      assert.equal(guardedRequire(9), undefined, "no such module");
      assert.deepEqual(fatal, []);
      const handler = (scope.ErrorUtils as { getGlobalHandler(): unknown }).getGlobalHandler();
      assert.equal(typeof handler, "function");
      // The app's handler is back: a later fatal error reaches it.
      (handler as (error: unknown) => void)(new Error("later"));
      assert.equal(fatal.length, 1);
    },
  );
});

test("a module that installs its own error handler while loading keeps it", () => {
  let installed: unknown;
  withApp({}, () => {
    const utils = scope.ErrorUtils as { setGlobalHandler(handler: unknown): void };
    const own = () => {};
    (scope.__r as unknown) = () => {
      utils.setGlobalHandler(own);
      return { ok: true };
    };
    guardedRequire(1);
    installed = (scope.ErrorUtils as { getGlobalHandler(): unknown }).getGlobalHandler();
    assert.equal(installed, own);
  });
});

test("without a Metro loader nothing is required", () => {
  const saved = scope.__r;
  scope.__r = undefined;
  try {
    assert.equal(guardedRequire(1), undefined);
  } finally {
    scope.__r = saved;
  }
});

test("0.20.0 and builds missing from the table give popovers a raw canvas", () => {
  assert.equal(rawPopoverCanvas("98:4437183"), true);
  assert.equal(rawPopoverCanvas("98:1"), true, "a newer build");
  assert.equal(rawPopoverCanvas(null), true);
  for (const key of ["98:5290583", "98:5293303", "98:5142682", "98:4863180"])
    assert.equal(rawPopoverCanvas(key), false, key);
});
