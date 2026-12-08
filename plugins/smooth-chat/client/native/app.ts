// The Android app's own stores, reached by Metro module ID. Plugins get no API for the composer's
// draft or for which chat is on screen, so the comment sheet and the Library read Paseo's stores
// directly, as `useAddFileToChat` does (packages/app/src/panels/use-add-file-to-chat.ts, 0.15.3).
// IDs differ per app build; a build missing from the table tries the newest entry (`./modules`), and
// a module that fails its check leaves the features that need it off.
import {
  PLUGIN_ID,
  appendComments,
  isCommentAttachment,
  splitComments,
  type CommentAttachment,
  type SentComment,
} from "../../shared/comments";
import { currentLocale, translate } from "../../shared/i18n";
import { guardedRequire } from "./modules";

/**
 * Module IDs by Android build key (`androidBuildKey` in `../picker-order.native`), found with
 * `plugins/host-tabs/scripts/android/hbc_find_module.py` in the 0.15.3 and 0.15.4 APK
 * disassemblies. Newest last: a build missing here tries the last entry.
 */
const IDS_0153: AppModuleIds = {
  draftStore: 4437,
  layoutStore: 4148,
  focusedChat: 6527,
  navigation: 4147,
  submit: 5705,
  actions: 4396,
  buttons: 4578,
  attachments: 4399,
};
// 0.16.0 GitHub APK (docs/qa-evidence/android/0160-apk-keys.txt): every ID changed. Of the two
// `pluginButtonStore` modules, 4617 is the store (it depends on 4618 and 4633, as 4578 did in
// 0.15.4); 4616 only re-exports it. Not yet confirmed on a phone.
const IDS_0160: AppModuleIds = {
  draftStore: 4578,
  layoutStore: 4450,
  focusedChat: 6686,
  navigation: 4548,
  submit: 5839,
  actions: 4957,
  buttons: 4617,
  attachments: 4960,
};
// 0.17.0-beta.1 to 0.17.3 GitHub APKs (docs/qa-evidence/android/017x-apk-keys.txt); `buttons` is again the store, the factory with two
// deps. Not yet confirmed on a phone.
const IDS_0170b1: AppModuleIds = {
  draftStore: 4585,
  layoutStore: 4454,
  focusedChat: 6701,
  navigation: 4555,
  submit: 5851,
  actions: 4964,
  buttons: 4624,
  attachments: 4967,
};
const IDS_0171: AppModuleIds = {
  draftStore: 4604,
  layoutStore: 4473,
  focusedChat: 6743,
  navigation: 4574,
  submit: 5892,
  actions: 4988,
  buttons: 4643,
  attachments: 4991,
};
const IDS_0172: AppModuleIds = {
  draftStore: 4607,
  layoutStore: 4476,
  focusedChat: 6751,
  navigation: 4577,
  submit: 5903,
  actions: 5012,
  buttons: 4646,
  attachments: 5015,
};
const IDS_0173: AppModuleIds = {
  draftStore: 4607,
  layoutStore: 4476,
  focusedChat: 6752,
  navigation: 4577,
  submit: 5904,
  actions: 5012,
  buttons: 4646,
  attachments: 5015,
};
// 0.17.5 GitHub APK (docs/qa-evidence/paseo-0.17.5/android-0175-apk-keys.txt): every ID moved,
// same shapes. Not yet confirmed on a phone.
const IDS_0175: AppModuleIds = {
  draftStore: 4554,
  layoutStore: 4422,
  focusedChat: 6792,
  navigation: 4524,
  submit: 5944,
  actions: 5021,
  buttons: 4593,
  attachments: 5024,
};
const IDS_0176: AppModuleIds = {
  draftStore: 4555,
  layoutStore: 4423,
  focusedChat: 6797,
  navigation: 4525,
  submit: 5947,
  actions: 5022,
  buttons: 4594,
  attachments: 5025,
};
const IDS_0180: AppModuleIds = {
  draftStore: 4573,
  layoutStore: 4441,
  focusedChat: 6818,
  navigation: 4543,
  submit: 5966,
  actions: 5040,
  buttons: 4612,
  attachments: 5043,
};
const IDS_0182: AppModuleIds = {
  draftStore: 4589,
  layoutStore: 4457,
  focusedChat: 6876,
  navigation: 4559,
  submit: 6095,
  actions: 5169,
  buttons: 4627,
  attachments: 5171,
};
const IDS_0200: AppModuleIds = {
  draftStore: 4633,
  layoutStore: 910,
  focusedChat: 6701,
  navigation: 2612,
  submit: 5850,
  actions: 5816,
  buttons: 5571,
  attachments: 5670,
};
const IDS_0190: AppModuleIds = {
  draftStore: 4618,
  layoutStore: 4486,
  focusedChat: 6943,
  navigation: 4589,
  submit: 6154,
  actions: 6129,
  buttons: 4699,
  attachments: 6138,
};
// Builds from Paseo 0.20.0 (#12088) on give plugin popovers a raw canvas: no padding and no
// scroll of their own. Add each new key here; a key missing from the table is newer, so raw.
const RAW_POPOVER_KEYS = new Set(["98:4437183"]);

/** Whether the build's plugin popovers leave padding and scrolling to the plugin. */
export function rawPopoverCanvas(buildKey: string | null): boolean {
  return (
    !buildKey || !Object.hasOwn(ANDROID_APP_MODULES, buildKey) || RAW_POPOVER_KEYS.has(buildKey)
  );
}

export const ANDROID_APP_MODULES: Record<string, AppModuleIds> = {
  "98:4863180": IDS_0153,
  "98:4863176": IDS_0153,
  "98:4991190": IDS_0160,
  // 0.16.1 and 0.16.2: the same IDs as 0.16.0 (docs/qa-evidence/android/0161-0162-apk-keys.txt).
  "98:4990694": IDS_0160,
  "98:4994682": IDS_0160,
  "98:5001568": IDS_0170b1,
  "98:5037006": IDS_0171,
  "98:5045721": IDS_0172,
  "98:5046428": IDS_0173,
  // 0.17.4: the 0.17.3 IDs (docs/qa-evidence/paseo-0.17.4/android-0174-apk-keys.txt).
  "98:5048616": IDS_0173,
  "98:5046133": IDS_0175,
  // 0.17.6 and 0.18.0 (docs/qa-evidence/paseo-0.18.0/android-apk-keys.txt).
  "98:5051782": IDS_0176,
  "98:5098152": IDS_0180,
  // 0.18.1 and 0.18.2 (docs/qa-evidence/paseo-0.18.2/android-apk-keys.txt).
  "98:5099951": IDS_0180,
  "98:5142682": IDS_0182,
  // 0.19.0 and 0.19.1 share one key and the same IDs (docs/qa-evidence/paseo-0.19.1/android-apk-keys.txt).
  "98:5290583": IDS_0190,
  // 0.19.2 and 0.19.3 keep the 0.19.1 IDs; 0.20.0 moves them all (docs/qa-evidence/paseo-0.20.0/android-apk-keys.txt).
  "98:5293268": IDS_0190,
  "98:5293303": IDS_0190,
  "98:4437183": IDS_0200,
};

export interface AppModuleIds {
  /** `useDraftStore` (stores/draft-store). */
  draftStore: number;
  /** `useWorkspaceLayoutStore` (stores/workspace-layout-store). */
  layoutStore: number;
  /** `resolveFocusedChatTarget` (composer/focused-chat-target). */
  focusedChat: number;
  /** `revealWorkspaceTab` (workspace-tabs/navigation). */
  navigation: number;
  /** `submitAgentInput` (composer/submit), exported by assignment and read at every call. */
  submit: number;
  /** `openComposerAttachment` (composer/actions), exported the same way. */
  actions: number;
  /** `pluginButtonStore` (plugins/buttons/store); without it the comment list cannot open. */
  buttons?: number;
  /** `splitComposerAttachmentsForSubmit` (composer/attachments/submit), for the separator. */
  attachments?: number;
}

export interface DraftInput {
  text: string;
  attachments: unknown[];
}

interface DraftStore {
  subscribe(listener: () => void): () => void;
  getState(): {
    drafts: Record<string, { lifecycle?: string } | undefined>;
    getDraftInput(draftKey: string): DraftInput | undefined;
    hydrateDraftInput(input: { draftKey: string }): Promise<DraftInput | undefined>;
    saveDraftInput(input: { draftKey: string; draft: DraftInput }): void;
    attachWorkspaceFile(input: { draftKey: string; attachment: unknown }): Promise<void>;
  };
}

interface LayoutStore {
  getState(): { layoutByWorkspace: Record<string, unknown> };
  subscribe(listener: () => void): () => void;
}

type FocusedChat = { tabId: string; draftKey: string };

interface ButtonStore {
  getSnapshot(): readonly {
    key: number;
    id: string;
    placement: string;
    installation: { id: string; serverId: string };
    open: boolean;
  }[];
  setOpen(key: number, open: boolean): void;
}

/** The chat whose draft a comment pill sits in. */
export interface DraftChat {
  serverId: string;
  agentId: string;
}

/** What the Comment sheet opens on: the attached comments, or one of them to edit. */
export type SheetRequest = { mode: "list" } | { mode: "edit"; index: number };

interface SubmitInput {
  message: string;
  attachments: unknown[];
  setUserInput(text: string): void;
  setAttachments(attachments: unknown[]): void;
  [key: string]: unknown;
}

export interface AppBridge {
  /** The chat beside the workspace's explorer, as Paseo's "Add to chat" resolves it. */
  focusedChat(serverId: string, workspaceId: string): { agentId: string; tabId: string } | null;
  subscribeLayout(listener: () => void): () => void;
  /** Adds attachments to the agent's draft; the text the user typed stays as it is. */
  attach(serverId: string, agentId: string, attachments: unknown[]): Promise<void>;
  attachFile(serverId: string, agentId: string, path: string): Promise<void>;
  showChat(serverId: string, workspaceId: string, tabId: string): void;
  /** The comments in the agent's draft, in order. */
  draftComments(serverId: string, agentId: string): SentComment[];
  /** Puts these comments in the draft as one pill, where the first one was; [] removes it. */
  setComments(serverId: string, agentId: string, comments: SentComment[]): Promise<void>;
  /**
   * Runs on every draft change; for the sheet's list of attached comments. `live`: the caller
   * already renders on each composer change (Paseo 0.16 `useComposers`), so no polling.
   */
  subscribeDrafts(listener: () => void, live?: boolean): () => void;
  /** The chat whose draft holds the comment pill with this item id. */
  findChat(itemId: string): DraftChat | null;
  /** Opens the chat's "Comment" sheet on a request; false on a build without it. */
  openSheet(chat: DraftChat, request: SheetRequest): boolean;
  /** The request the sheet opens on, once; null opens it on the replies. */
  takeRequest(serverId: string, agentId: string): SheetRequest | null;
}

type Loaded = {
  drafts: DraftStore;
  layouts: LayoutStore;
  resolve: (input: { serverId: string; layout: unknown }) => FocusedChat | null;
  reveal: (workspaceKey: string, tabId: string | null) => unknown;
  submitModule: Record<string, unknown>;
  actionsModule: Record<string, unknown>;
  buttons: ButtonStore | null;
};

/**
 * The app's modules, each checked by its exports right after it is required, so a build whose IDs
 * moved stops at the first wrong one; nothing of a failed module is called.
 */
function load(ids: AppModuleIds | undefined): Loaded | null {
  if (!ids) return null;
  try {
    const drafts = guardedRequire(ids.draftStore)?.useDraftStore as DraftStore | undefined;
    if (typeof drafts?.getState !== "function" || typeof drafts.subscribe !== "function")
      return null;
    const state = drafts.getState();
    if (
      typeof state?.saveDraftInput !== "function" ||
      typeof state.getDraftInput !== "function" ||
      typeof state.hydrateDraftInput !== "function" ||
      typeof state.attachWorkspaceFile !== "function"
    )
      return null;
    const layouts = guardedRequire(ids.layoutStore)?.useWorkspaceLayoutStore as
      | LayoutStore
      | undefined;
    if (typeof layouts?.getState !== "function" || typeof layouts.subscribe !== "function")
      return null;
    const resolve = guardedRequire(ids.focusedChat)?.resolveFocusedChatTarget;
    if (typeof resolve !== "function") return null;
    const reveal = guardedRequire(ids.navigation)?.revealWorkspaceTab;
    if (typeof reveal !== "function") return null;
    const submitModule = guardedRequire(ids.submit);
    if (typeof submitModule?.submitAgentInput !== "function") return null;
    const actionsModule = guardedRequire(ids.actions);
    if (typeof actionsModule?.openComposerAttachment !== "function") return null;
    const buttons =
      ids.buttons === undefined
        ? undefined
        : (guardedRequire(ids.buttons)?.pluginButtonStore as ButtonStore | undefined);
    return {
      buttons:
        typeof buttons?.getSnapshot === "function" && typeof buttons.setOpen === "function"
          ? buttons
          : null,
      drafts,
      layouts,
      resolve: resolve as Loaded["resolve"],
      reveal: reveal as Loaded["reveal"],
      submitModule,
      actionsModule,
    };
  } catch {
    return null;
  }
}

const draftKey = (serverId: string, agentId: string) => `agent:${serverId}:${agentId}`;
const AGENT_DRAFT = /^agent:[^:]+:(.+)$/;
const DRAFT_KEY = /^agent:([^:]+):(.+)$/;

interface Shared {
  app: Loaded | null | undefined;
  bridge: AppBridge | null;
  patches: { users: number; stop: () => void } | null;
}
// The plugin runs once per host, each run with its own module scope; the stores and the patches
// are one per app, so they live on the global object. The name carries a version: an updated
// plugin loads beside the old one's leftovers until the app restarts.
const scope = globalThis as typeof globalThis & { __smoothChatAppV2?: Shared };

function shared(ids: AppModuleIds | undefined): Shared {
  if (!scope.__smoothChatAppV2 || scope.__smoothChatAppV2.app === null) {
    const app = load(ids);
    scope.__smoothChatAppV2 = { app, bridge: app ? createBridge(app) : null, patches: null };
  }
  return scope.__smoothChatAppV2;
}

/** The bridge for this build; null when its modules are not found or fail their checks. */
export function appBridge(ids: AppModuleIds | undefined): AppBridge | null {
  return shared(ids).bridge;
}

/**
 * While held, comment attachments fold into the message text on send and a tap on a comment pill
 * stays in the app. One set of patches for every host's run; returns the release.
 */
export function holdCommentPatches(
  ids: AppModuleIds | undefined,
  onCommentTap: (attachment: CommentAttachment) => void,
): () => void {
  const state = shared(ids);
  const app = state.app;
  if (!app) return () => {};
  if (!state.patches) {
    const unfold = foldCommentsOnSubmit(app.submitModule);
    const unquiet = interceptCommentPills(app.actionsModule, onCommentTap);
    state.patches = {
      users: 0,
      stop: () => {
        unquiet();
        unfold();
      },
    };
  }
  const patches = state.patches;
  patches.users += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    if (--patches.users === 0 && state.patches === patches) {
      patches.stop();
      state.patches = null;
    }
  };
}

function createBridge(app: Loaded): AppBridge {
  /** The draft as the composer shows it: an inactive record is an empty composer. */
  const active = (key: string): DraftInput => {
    const store = app.drafts.getState();
    const input = store.drafts[key]?.lifecycle === "active" ? store.getDraftInput(key) : undefined;
    return { text: input?.text ?? "", attachments: [...(input?.attachments ?? [])] };
  };
  /**
   * Rewrites the draft's attachments. The text is read right before writing, after any await,
   * so what the user typed meanwhile stays.
   */
  const update = async (key: string, change: (attachments: unknown[]) => unknown[]) => {
    await app.drafts.getState().hydrateDraftInput({ draftKey: key });
    const draft = active(key);
    app.drafts.getState().saveDraftInput({
      draftKey: key,
      draft: { text: draft.text, attachments: change(draft.attachments) },
    });
  };
  let request: (DraftChat & { request: SheetRequest }) | null = null;
  return {
    focusedChat(serverId, workspaceId) {
      const layout = app.layouts.getState().layoutByWorkspace[`${serverId}:${workspaceId}`];
      const found = layout ? app.resolve({ serverId, layout }) : null;
      const agentId = found ? AGENT_DRAFT.exec(found.draftKey)?.[1] : undefined;
      return found && agentId ? { agentId, tabId: found.tabId } : null;
    },
    subscribeLayout: (listener) => app.layouts.subscribe(listener),
    attach: (serverId, agentId, attachments) =>
      update(draftKey(serverId, agentId), (existing) => [...existing, ...attachments]),
    attachFile: (serverId, agentId, path) =>
      app.drafts.getState().attachWorkspaceFile({
        draftKey: draftKey(serverId, agentId),
        attachment: { kind: "workspace_file", path, selection: { kind: "whole_file" } },
      }),
    showChat(serverId, workspaceId, tabId) {
      app.reveal(`${serverId}:${workspaceId}`, tabId);
    },
    draftComments: (serverId, agentId) =>
      gatherComments(active(draftKey(serverId, agentId)).attachments).comments,
    setComments: (serverId, agentId, comments) =>
      update(draftKey(serverId, agentId), (existing) =>
        withComments(existing, comments, groupId(serverId, agentId)),
      ),
    subscribeDrafts: (listener) => app.drafts.subscribe(listener),
    findChat(itemId) {
      const own = GROUP_ITEM.exec(itemId);
      if (own) return { serverId: own[1], agentId: own[2] };
      for (const key of Object.keys(app.drafts.getState().drafts)) {
        const match = DRAFT_KEY.exec(key);
        if (!match) continue;
        const found = active(key).attachments.some(
          (each) => isCommentAttachment(each) && each.item.id === itemId,
        );
        if (found) return { serverId: match[1], agentId: match[2] };
      }
      return null;
    },
    openSheet(chat, next) {
      const pill = app.buttons
        ?.getSnapshot()
        .find(
          (entry) =>
            entry.placement === "composer" &&
            entry.id === `comment-${chat.agentId}` &&
            entry.installation.id === PLUGIN_ID &&
            entry.installation.serverId === chat.serverId,
        );
      if (!pill) return false;
      request = { ...chat, request: next };
      app.buttons!.setOpen(pill.key, true);
      return true;
    },
    takeRequest(serverId, agentId) {
      const pending = request;
      if (!pending || pending.serverId !== serverId || pending.agentId !== agentId) return null;
      request = null;
      return pending.request;
    },
  };
}

export const COMMENT_GROUP = "session-comment-group";
const GROUP_ID = "native-comments";
// A pill's item id names its chat, so a tap on it finds the right sheet when several drafts hold
// comments. Server IDs carry no colon (see the draft key).
export const groupId = (serverId: string, agentId: string) => `${GROUP_ID}:${serverId}:${agentId}`;
export const GROUP_ITEM = /^native-comments:([^:]+):(.+)$/;
const GROUP_URL = "https://paseo.sh/#session-comments=";

/**
 * All of a draft's comments as one pill: a pill each filled the composer and left no room to type
 * (six of them hid the text field). The pill's title counts them; its URL keeps them exactly, so
 * they can be listed and edited; its text is what the agent would read if the pill were sent as
 * it is, which the submit patch prevents by moving them into the message.
 */
export function groupAttachment(
  comments: readonly SentComment[],
  locale?: string,
  id = GROUP_ID,
): CommentAttachment {
  const count = comments.length;
  return {
    kind: "plugin_resource",
    pluginId: PLUGIN_ID,
    sourceId: "comments",
    // Paseo draws the subtitle as "<source title> <identifier>"; the hint fills it alone.
    sourceTitle: translate("commentGroupHint", undefined, locale),
    sourceIcon: "MessageSquareQuote",
    item: {
      id,
      identifier: "",
      title: translate(count === 1 ? "commentCountOne" : "commentCount", { count }, locale),
      subtitle: "",
      url: `${GROUP_URL}${encodeURIComponent(JSON.stringify(comments.map(plain)))}`,
      text: appendComments("", comments),
      resourceType: COMMENT_GROUP,
    },
  };
}

const plain = ({ quote, comment }: SentComment): SentComment => ({ quote, comment });

function groupComments(attachment: CommentAttachment): SentComment[] {
  const url = attachment.item.url;
  if (url.startsWith(GROUP_URL)) {
    try {
      const parsed = JSON.parse(decodeURIComponent(url.slice(GROUP_URL.length))) as unknown;
      if (Array.isArray(parsed))
        return parsed
          .filter(
            (each): each is SentComment =>
              typeof each?.quote === "string" && typeof each?.comment === "string",
          )
          .map(plain);
    } catch {
      // Falls back to the text below.
    }
  }
  return splitComments(attachment.item.text)?.comments.map(plain) ?? [];
}

/**
 * The comments among a draft's attachments, in order: the grouped pill and single ones left by
 * 1.11, which attached a pill per comment. `at` is where the first of them sat.
 */
export function gatherComments(attachments: readonly unknown[]): {
  comments: SentComment[];
  rest: unknown[];
  at: number;
} {
  const comments: SentComment[] = [];
  const rest: unknown[] = [];
  let at = -1;
  for (const attachment of attachments) {
    if (!isCommentAttachment(attachment)) {
      rest.push(attachment);
      continue;
    }
    if (at < 0) at = rest.length;
    if (attachment.item.resourceType === COMMENT_GROUP) comments.push(...groupComments(attachment));
    else comments.push({ quote: attachment.item.subtitle, comment: attachment.item.title });
  }
  return { comments, rest, at: at < 0 ? rest.length : at };
}

/** The attachments with their comments replaced by one pill holding `comments`. */
export function withComments(
  attachments: readonly unknown[],
  comments: readonly SentComment[],
  id = GROUP_ID,
) {
  const { rest, at } = gatherComments(attachments);
  if (!comments.length) return rest;
  return [...rest.slice(0, at), groupAttachment(comments, currentLocale(), id), ...rest.slice(at)];
}

/**
 * Comments travel in the message text, so every client shows them in the sent bubble (see
 * `appendComments`). On the phone the draft holds them as attachments; this moves them into the
 * text as the message leaves, queued or sent. A failed send gives the draft back as it was.
 */
export function foldCommentsOnSubmit(module: Record<string, unknown>): () => void {
  const original = module.submitAgentInput as (input: SubmitInput) => Promise<unknown>;
  const wrapped = function (this: unknown, input: SubmitInput) {
    const { comments, rest } = gatherComments(input?.attachments ?? []);
    if (!comments.length) return original.call(this, input);
    const typed = input.message.trim();
    const message = appendComments(typed, comments);
    return original.call(this, {
      ...input,
      message,
      attachments: rest,
      setUserInput: (text: string) =>
        input.setUserInput(text === message || text === message.trim() ? typed : text),
      setAttachments: (next: unknown[]) =>
        input.setAttachments(next === rest ? input.attachments : next),
    });
  };
  module.submitAgentInput = wrapped;
  return () => {
    if (module.submitAgentInput === wrapped) module.submitAgentInput = original;
  };
}

/**
 * Paseo opens a plugin attachment's URL when its pill is tapped. A comment's URL only identifies
 * it, so a tap on a comment goes to `onTap` (the list of attached comments) instead of a browser.
 */
export function interceptCommentPills(
  module: Record<string, unknown>,
  onTap: (attachment: CommentAttachment) => void,
): () => void {
  const original = module.openComposerAttachment as (input: { attachment: unknown }) => void;
  const wrapped = function (this: unknown, input: { attachment: unknown }) {
    if (isCommentAttachment(input?.attachment)) {
      onTap(input.attachment);
      return;
    }
    return original.call(this, input);
  };
  module.openComposerAttachment = wrapped;
  return () => {
    if (module.openComposerAttachment === wrapped) module.openComposerAttachment = original;
  };
}
