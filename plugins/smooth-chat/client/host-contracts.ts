import type { TimelineAccess, TimelineItem } from "./message-jump.web";
import type { SessionStore } from "./queued-comments.web";
import type { ComponentType, ReactNode, ForwardRefRenderFunction } from "react";
import type { EditingTextInputProps } from "./input-types";
import type { ModuleSpec } from "./module-discovery";
import { translate } from "../shared/i18n";

export interface ComposerContextValue {
  serverId: string;
  agentId: string;
  workspaceId?: string | null;
  inputMode?: string;
  readOnly?: boolean;
  isSubmitLoading?: boolean;
  textSource: { getSnapshot(): string; subscribe(callback: () => void): () => void };
  onChangeText(text: string): void;
  textReplacement: { key: string; text: string };
  attachments: unknown[];
  onChangeAttachments(updater: (attachments: unknown[]) => unknown[]): void;
}
export interface NativeInput {
  focus(): void;
  blur(): void;
  isFocused(): boolean;
  getText(): string;
  reset(): void;
  replaceText(
    text: string,
    selection?: { start: number; end: number },
    mode?: "replace" | "edit",
  ): void;
  /** Called by the 0.12.0 composer when it restores a retained caret. */
  setSelection?(selection: { start: number; end: number }): void;
  getNativeRef(): unknown;
}
export interface PillProps {
  attachment: unknown;
  index: number;
  disabled: boolean;
  onRemove(index: number): void;
}
export interface MessageProps {
  serverId?: string;
  agentId?: string;
  messageId?: string;
  message: string;
  attachments?: {
    externalResource?: { provider: string; id: string; title?: string; identifier?: string };
    [key: string]: unknown;
  }[];
}
export interface HostModules {
  /** Paseo 0.19 and earlier. */
  shortcuts?: import("./keyboard.web").NativeShortcutRouter;
  /** Paseo 0.20.0 and later: the hook that returns the app's keybinding registry. */
  keybindings?: { useKeybindingRegistry(): import("./keyboard.web").KeybindingRegistry };
  hostIdFor(client: import("@getpaseo/plugin/client").PluginClientContext): string;
  /** Loaded plugin clients of every host, as Paseo's registry lists them. */
  installedPlugins(): readonly import("./side-chat.web").InstalledPlugin[];
  /** Runs a plugin's agent slash command the way Paseo's composer does, or null. */
  runSlashCommand: import("./side-chat.web").SlashCommandRunner | null;
  client: import("./submission.web").NativeClient;
  images: {
    collectImageFilesFromClipboardData(data: DataTransfer): { file: File; mimeType: string }[];
    filesToImageAttachments(files: { file: File; mimeType: string }[]): Promise<unknown[]>;
  };
  refresh(): void;
  input: { render: ForwardRefRenderFunction<NativeInput, EditingTextInputProps> };
  composer: (props: Record<string, unknown>) => ReactNode;
  pill: { PluginResourceAttachmentPill: ComponentType<PillProps> };
  message: { type: (props: MessageProps) => ReactNode };
  draft: {
    useAgentInputDraft: (input: { draftKey: string | ((serverId: string | null) => string) }) => {
      textSource: ComposerContextValue["textSource"];
      replaceText(text: string): void;
      composerState: { selectedServerId: string | null } | null;
    };
    __private__: {
      resolveDraftKey(input: {
        draftKey: string | ((id: string | null) => string);
        selectedServerId: string | null;
      }): string;
    };
  };
  /** Paseo 0.12.0 and later; absent where its module ID is unknown. */
  autocomplete?: {
    useAgentAutocomplete: (input: AutocompleteInput) => { options: readonly unknown[] };
  };
  commands?: {
    useAgentCommandsQuery: (input: unknown) => {
      commands?: readonly { name?: unknown; kind?: unknown }[];
    };
  };
  /** Paseo 0.15.0 and later: a command clicked in a reply goes into the composer. */
  editingSession?: {
    ComposerEditingSession: { prototype: { insertCommand?: (command: string) => void } };
  };
  /** Paseo 0.12.0 and later; absent where any of its three module IDs is unknown. */
  linkBrowser?: LinkBrowserModules;
  /** Paseo's session store, for the queued messages; absent where its module ID is unknown. */
  sessionStore?: SessionStore;
  /** The chat's loaded timeline and Paseo's outline fetch; absent where a module is unknown. */
  timeline?: TimelineAccess;
}

export interface LinkBrowserModules {
  createWorkspaceBrowser(input?: { initialUrl?: string }): { browserId: string };
  /** Opens the target in the workspace's remembered side pane, splitting once if needed. */
  openWorkspaceTargetBeside(input: {
    workspaceKey: string | null;
    target:
      | { kind: "browser"; browserId: string }
      | { kind: "file"; path: string }
      | { kind: "terminal"; terminalId: string };
  }): string | null;
  parseHostWorkspaceRouteFromPathname(
    pathname: string,
  ): { serverId: string; workspaceId: string } | null;
}

export interface AutocompleteInput {
  userInput: string;
  cursorIndex: number;
  setUserInput(text: string): void;
  [key: string]: unknown;
}
// Metro module IDs per approved release; each entry was checked against that tag's source.
export const MODULE_IDS = {
  "0.11.2": {
    runtime: 56,
    registry: 3677,
    shortcuts: 4032,
    images: 4729,
    client: 3679,
    input: 3931,
    composer: 4648,
    pill: 4773,
    message: 4880,
    draft: 4776,
  },
  "0.11.4": {
    runtime: 56,
    registry: 3677,
    shortcuts: 4032,
    images: 4729,
    client: 3679,
    input: 3931,
    composer: 4648,
    pill: 4773,
    message: 4880,
    draft: 4776,
  },
  "0.12.0": {
    runtime: 58,
    registry: 3680,
    shortcuts: 4056,
    images: 4935,
    client: 3682,
    input: 3943,
    composer: 4851,
    pill: 4978,
    message: 4727,
    draft: 4984,
    autocomplete: 4948,
    commands: 4949,
    browser: 3806,
    beside: 5005,
    routes: 3913,
  },
  "0.13.0": {
    runtime: 160,
    registry: 3401,
    shortcuts: 4345,
    images: 4754,
    client: 3417,
    input: 3916,
    composer: 4672,
    pill: 4806,
    message: 4916,
    draft: 4809,
    autocomplete: 4771,
    commands: 4772,
    browser: 3563,
    beside: 5099,
    routes: 4217,
  },
  "0.14.0": {
    runtime: 160,
    registry: 3403,
    shortcuts: 4355,
    images: 4767,
    client: 3419,
    input: 3922,
    composer: 4685,
    pill: 4820,
    message: 5112,
    draft: 4823,
    autocomplete: 4784,
    commands: 4785,
    browser: 3566,
    beside: 5088,
    routes: 4227,
  },
  "0.15.0": {
    runtime: 160,
    registry: 3417,
    shortcuts: 4365,
    images: 4779,
    client: 3463,
    input: 3930,
    composer: 4697,
    pill: 4832,
    message: 5120,
    draft: 4835,
    autocomplete: 4796,
    commands: 4019,
    browser: 3585,
    beside: 5098,
    routes: 4238,
    actions: 3657,
    pluginState: 3660,
    navigation: 3665,
  },
  // Same module IDs as 0.15.0, checked with scripts/check-module-discovery.mjs.
  "0.15.1": {
    runtime: 160,
    registry: 3417,
    shortcuts: 4365,
    images: 4779,
    client: 3463,
    input: 3930,
    composer: 4697,
    pill: 4832,
    message: 5120,
    draft: 4835,
    autocomplete: 4796,
    commands: 4019,
    browser: 3585,
    beside: 5098,
    routes: 4238,
    actions: 3657,
    pluginState: 3660,
    navigation: 3665,
  },
  "0.15.2": {
    runtime: 160,
    registry: 3417,
    shortcuts: 4365,
    images: 4850,
    client: 3463,
    input: 3930,
    composer: 4768,
    pill: 4903,
    message: 5187,
    draft: 4906,
    autocomplete: 4867,
    commands: 4019,
    browser: 3585,
    beside: 5165,
    routes: 4238,
    actions: 3657,
    pluginState: 3660,
    navigation: 3665,
    session: 3402,
    attachments: 3592,
  },
  "0.16.0": {
    runtime: 160,
    registry: 3851,
    shortcuts: 4018,
    images: 4983,
    client: 3719,
    input: 3652,
    composer: 4898,
    pill: 5114,
    message: 5404,
    draft: 5117,
    autocomplete: 5075,
    commands: 4073,
    browser: 3833,
    beside: 5382,
    routes: 3905,
    actions: 3922,
    pluginState: 3911,
    navigation: 3956,
    session: 3795,
    attachments: 4309,
  },
} as const;

// Paseo 0.20.0 replaced the shortcut resolver with a keybinding registry: `shortcuts` is
// optional, and `keybindings` reaches the registry from inside the composer.
type RequiredModule = Exclude<keyof (typeof MODULE_IDS)["0.11.2"], "shortcuts">;
// Autocomplete tokens need the first two, a command clicked in a reply the third, and links
// opened in Paseo's browser the next three; without them the composer still works, minus that
// feature.
// The last three run another plugin's slash command, as the composer does.
type OptionalModule =
  | "shortcuts"
  | "keybindings"
  | "inputShell"
  | "autocomplete"
  | "commands"
  | "editingSession"
  | "browser"
  | "beside"
  | "routes"
  | "actions"
  | "pluginState"
  | "navigation"
  | "session"
  | "attachments"
  | "timelinePlan"
  | "hostRuntime";
export type ModuleIds = Record<RequiredModule, number> & Partial<Record<OptionalModule, number>>;

// How `module-discovery.ts` finds the same modules in a build missing from MODULE_IDS.
// Checked to reproduce the 0.12.0 and 0.13.0 rows exactly. Names that repeat need more:
// the Unistyles entry re-exports the runtime, and the yaml library also exports `Composer`.
export const MODULE_SPECS: Record<RequiredModule, ModuleSpec> = {
  runtime: { exports: ["UnistylesRuntime", "useUnistyles"], reexport: true },
  registry: { exports: ["pluginRegistry"] },
  images: { exports: ["collectImageFilesFromClipboardData", "filesToImageAttachments"] },
  client: { exports: ["DaemonClient"] },
  input: { exports: ["EditingTextInput"] },
  composer: { exports: ["Composer"], marker: "composer-attachment-tray" },
  pill: { exports: ["PluginResourceAttachmentPill"] },
  message: { exports: ["UserMessage"] },
  draft: { exports: ["useAgentInputDraft"] },
};
// Paseo 0.20.0 adds a styled `EditingTextInput` around the real one, so the plain spec finds
// two; the real one is the one that listens for IME composition.
export const INPUT_MARKED_SPEC: ModuleSpec = {
  exports: ["EditingTextInput"],
  marker: "compositionstart",
};
export const OPTIONAL_MODULE_SPECS: Record<OptionalModule, ModuleSpec> = {
  shortcuts: { exports: ["resolveKeyboardShortcut"] },
  keybindings: { exports: ["useKeybindingRegistry", "useKeybindings"] },
  // The styled input the 0.20.0 composer renders, so the composer's own ref reaches the shell.
  inputShell: { exports: ["EditingTextInput"], marker: "extraMuted" },
  autocomplete: { exports: ["useAgentAutocomplete"] },
  commands: { exports: ["useAgentCommandsQuery"] },
  editingSession: { exports: ["ComposerEditingSession", "ComposerEditingSessions"] },
  browser: { exports: ["createWorkspaceBrowser"] },
  beside: { exports: ["openWorkspaceTargetBeside"] },
  routes: { exports: ["parseHostWorkspaceRouteFromPathname"] },
  actions: { exports: ["createPluginAgentActionContext", "createPluginWorkspaceActionContext"] },
  pluginState: { exports: ["createPluginClientStateSource"] },
  navigation: { exports: ["createPluginNavigation"] },
  session: { exports: ["useSessionStore"] },
  // The separator between the message and each attachment (`attachment-separator.ts`).
  attachments: {
    exports: ["splitComposerAttachmentsForSubmit", "resolveComposerAttachmentSubmitFormat"],
  },
  // A citation in Context loads its message the way Paseo's chat outline jumps to a prompt.
  timelinePlan: { exports: ["planTimelinePromptJump"] },
  hostRuntime: { exports: ["getHostRuntimeStore"] },
};

export function requireHostModules(ids: ModuleIds): HostModules {
  const requireModule = (
    globalThis as typeof globalThis & { __r?: (id: number) => Record<string, unknown> }
  ).__r;
  if (!requireModule) throw new Error(translate("loaderUnavailable"));
  const runtime = requireModule(ids.runtime).UnistylesRuntime as {
    themeName: string;
    updateTheme(
      name: string,
      update: (theme: Record<string, unknown>) => Record<string, unknown>,
    ): void;
  };
  const registry = requireModule(ids.registry).pluginRegistry as {
    getSnapshot(): ({
      serverId: string;
      paseo: unknown;
    } & import("./side-chat.web").InstalledPlugin)[];
  };
  return {
    shortcuts:
      ids.shortcuts === undefined
        ? undefined
        : (requireModule(ids.shortcuts) as unknown as HostModules["shortcuts"]),
    keybindings:
      ids.keybindings === undefined
        ? undefined
        : (requireModule(ids.keybindings) as unknown as HostModules["keybindings"]),
    hostIdFor(client) {
      // The registry owns this exact API instance, even when no sidebar is mounted.
      const installation = registry.getSnapshot().find((entry) => entry.paseo === client.paseo);
      if (!installation) throw new Error(translate("installationUnavailable"));
      return installation.serverId;
    },
    installedPlugins() {
      const snapshot = registry.getSnapshot();
      return Array.isArray(snapshot) ? snapshot : [];
    },
    images: requireModule(ids.images) as unknown as HostModules["images"],
    client: (requireModule(ids.client).DaemonClient as { prototype: HostModules["client"] })
      .prototype,
    refresh: () => runtime.updateTheme(runtime.themeName, (theme) => ({ ...theme })),
    input: requireModule(ids.inputShell ?? ids.input).EditingTextInput as HostModules["input"],
    composer: requireModule(ids.composer).Composer as HostModules["composer"],
    pill: requireModule(ids.pill) as unknown as HostModules["pill"],
    message: requireModule(ids.message).UserMessage as HostModules["message"],
    draft: requireModule(ids.draft) as unknown as HostModules["draft"],
    autocomplete:
      ids.autocomplete === undefined
        ? undefined
        : (requireModule(ids.autocomplete) as unknown as HostModules["autocomplete"]),
    commands:
      ids.commands === undefined
        ? undefined
        : (requireModule(ids.commands) as unknown as HostModules["commands"]),
    editingSession:
      ids.editingSession === undefined
        ? undefined
        : (requireModule(ids.editingSession) as unknown as HostModules["editingSession"]),
    linkBrowser: requireLinkBrowser(requireModule, ids),
    sessionStore: requireSessionStore(requireModule, ids),
    timeline: requireTimeline(requireModule, ids),
    runSlashCommand: requireSlashCommandRunner(requireModule, ids),
  };
}

type Factory = (...args: unknown[]) => unknown;

/**
 * Mirrors `run` in Paseo 0.15.0's `usePluginClientSlashCommands`: the command's
 * `onSubmit` gets the same agent action context (`rpc` bound to its own plugin,
 * `openPanel`, `agent` and the rest) the composer would give it for `/name args`.
 */
function requireSlashCommandRunner(
  requireModule: (id: number) => Record<string, unknown>,
  ids: ModuleIds,
): import("./side-chat.web").SlashCommandRunner | null {
  if (ids.actions === undefined || ids.pluginState === undefined || ids.navigation === undefined)
    return null;
  const createAction = requireModule(ids.actions).createPluginAgentActionContext as Factory;
  const createState = requireModule(ids.pluginState).createPluginClientStateSource as Factory;
  const createNavigation = requireModule(ids.navigation).createPluginNavigation as Factory;
  if (![createAction, createState, createNavigation].every((value) => typeof value === "function"))
    return null;
  return async ({ plugin, command, serverId, workspaceId, agentId, args }) => {
    const state = createState(serverId);
    const navigation = createNavigation({ serverId, workspaceId });
    const action = createAction({ plugin, navigation, state, workspaceId, agentId }) as {
      context?: unknown;
    } | null;
    if (action?.context !== "agent") throw new Error(translate("conversationChanged"));
    await command.onSubmit({ ...action, args });
  };
}

function requireLinkBrowser(
  requireModule: (id: number) => Record<string, unknown>,
  ids: ModuleIds,
): LinkBrowserModules | undefined {
  if (ids.browser === undefined || ids.beside === undefined || ids.routes === undefined)
    return undefined;
  const modules = {
    createWorkspaceBrowser: requireModule(ids.browser).createWorkspaceBrowser,
    openWorkspaceTargetBeside: requireModule(ids.beside).openWorkspaceTargetBeside,
    parseHostWorkspaceRouteFromPathname: requireModule(ids.routes)
      .parseHostWorkspaceRouteFromPathname,
  };
  return Object.values(modules).every((value) => typeof value === "function")
    ? (modules as LinkBrowserModules)
    : undefined;
}

function requireSessionStore(
  requireModule: (id: number) => Record<string, unknown>,
  ids: ModuleIds,
): SessionStore | undefined {
  if (ids.session === undefined) return undefined;
  try {
    const store = requireModule(ids.session).useSessionStore as SessionStore | undefined;
    return typeof store?.getState === "function" && typeof store.subscribe === "function"
      ? store
      : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The chat's loaded items as Paseo's session store holds them, and the fetch its chat outline
 * runs to jump to an old prompt (Paseo 0.17): a window of the timeline around a seq, merged
 * next to what is loaded, so the place the chat was at stays.
 */
interface TimelineRange {
  epoch?: unknown;
  startSeq?: unknown;
  endSeq?: unknown;
  /** Parts loaded apart from the tail, such as one the chat outline jumped to. */
  retainedRanges?: { startSeq?: unknown; endSeq?: unknown }[];
}

/** The seq ranges a chat holds, or null when the build's range has another shape. */
export function loadedRanges(
  range: TimelineRange | null | undefined,
): (readonly [number, number])[] | null {
  const parts = [range, ...(Array.isArray(range?.retainedRanges) ? range.retainedRanges : [])];
  const ranges: (readonly [number, number])[] = [];
  for (const part of parts) {
    if (typeof part?.startSeq !== "number" || typeof part.endSeq !== "number") return null;
    ranges.push([part.startSeq, part.endSeq]);
  }
  return ranges;
}

function requireTimeline(
  requireModule: (id: number) => Record<string, unknown>,
  ids: ModuleIds,
): TimelineAccess | undefined {
  if (ids.session === undefined || ids.timelinePlan === undefined || ids.hostRuntime === undefined)
    return undefined;
  try {
    const session = requireModule(ids.session);
    const store = session.useSessionStore as { getState(): { sessions: Record<string, unknown> } };
    const select = session.selectAgentTimelineState as (
      session: unknown,
      agentId: string,
    ) => {
      status?: string;
      items?: {
        id?: unknown;
        kind?: unknown;
        timelineCursor?: { epoch?: unknown; seq?: unknown };
      }[];
      range?: TimelineRange | null;
    };
    const plan = requireModule(ids.timelinePlan).planTimelinePromptJump as (cursor: {
      epoch: string;
      seq: number;
    }) => unknown;
    const runtime = requireModule(ids.hostRuntime).getHostRuntimeStore as () => {
      fetchAgentTimeline(serverId: string, agentId: string, options: unknown): Promise<unknown>;
    };
    if (
      typeof store?.getState !== "function" ||
      ![select, plan, runtime].every((value) => typeof value === "function")
    )
      return undefined;
    return {
      items(serverId, agentId) {
        const state = select(store.getState().sessions[serverId], agentId);
        const epoch = state?.range?.epoch;
        if (state?.status !== "synced" || typeof epoch !== "string") return null;
        const items: TimelineItem[] = [];
        for (const item of state.items ?? []) {
          const cursor = item.timelineCursor;
          if (cursor?.epoch === epoch && typeof cursor.seq === "number")
            items.push({ id: String(item.id), kind: String(item.kind), seq: cursor.seq });
        }
        return {
          epoch,
          items: items.sort((a, b) => a.seq - b.seq),
          ranges: loadedRanges(state.range),
        };
      },
      async loadAround(serverId, agentId, epoch, seq) {
        await runtime().fetchAgentTimeline(serverId, agentId, plan({ epoch, seq }));
      },
    };
  } catch {
    return undefined;
  }
}
