// Mention previews on the phone: the hooks of Paseo's Markdown renderer
// (packages/app/src/components/markdown/renderer.tsx, 0.16) are swapped on their modules, so the
// first tap on a file or GitHub link in an agent's reply shows a card instead of opening it.
// Plugins get no API for links in messages; this reaches the app's modules by ID, like the comment
// sheet (`./app`). Each module is checked by shape first; if one fails, nothing is swapped and
// links open as before.
//
// The renderer calls these hooks on every render, so a wrapper never adds a hook of its own: the
// plugin can load while messages are on screen, and a different hook count would crash them.
import { NATIVE_CODE_MENTION, NATIVE_TEXT_MENTION } from "../../shared/mentions";
import { guardedRequire, modulesForBuild } from "./modules";

export interface MentionModuleIds {
  /** `useAssistantFileLinkActions` (assistant-file-links/use-file-link), by assignment. */
  fileLinks: number;
  /** `useMarkdownSource` (components/markdown/images), by assignment. */
  markdownSource: number;
  /** `useAgentCommandHints` (agent-commands), by assignment. */
  commandHints: number;
  /** `MarkdownBlockStack` (components/markdown/block-stack), by assignment. */
  blockStack: number;
  /** react-native-unistyles, for the theme; optional. */
  unistyles?: number;
}

/**
 * Found with `plugins/host-tabs/scripts/android/hbc_find_module.py` in the 0.16.0, 0.16.1 and
 * 0.16.2 APKs from the GitHub releases: the same IDs in all three
 * (docs/qa-evidence/session-comments/1.19.0/android-modules.txt). Newest last.
 */
const IDS_0160: MentionModuleIds = {
  fileLinks: 4729,
  markdownSource: 4926,
  commandHints: 4734,
  blockStack: 4764,
  unistyles: 592,
};
// 0.17.0-beta.1 to 0.17.3 GitHub APKs (docs/qa-evidence/android/017x-apk-keys.txt); 592 is still react-native-unistyles.
const MIDS_0170b1: MentionModuleIds = {
  fileLinks: 4736,
  markdownSource: 4933,
  commandHints: 4741,
  blockStack: 4771,
  unistyles: 592,
};
const MIDS_0171: MentionModuleIds = {
  fileLinks: 4760,
  markdownSource: 4957,
  commandHints: 4765,
  blockStack: 4795,
  unistyles: 592,
};
const MIDS_0172: MentionModuleIds = {
  fileLinks: 4787,
  markdownSource: 4981,
  commandHints: 4792,
  blockStack: 4819,
  unistyles: 592,
};
const MIDS_0173: MentionModuleIds = {
  fileLinks: 4787,
  markdownSource: 4981,
  commandHints: 4792,
  blockStack: 4819,
  unistyles: 592,
};
// 0.17.5 GitHub APK (docs/qa-evidence/paseo-0.17.5/android-0175-apk-keys.txt).
const MIDS_0175: MentionModuleIds = {
  fileLinks: 4795,
  markdownSource: 4989,
  commandHints: 4800,
  blockStack: 4827,
  unistyles: 592,
};
const MIDS_0176: MentionModuleIds = {
  fileLinks: 4796,
  markdownSource: 4990,
  commandHints: 4801,
  blockStack: 4828,
  unistyles: 592,
};
const MIDS_0180: MentionModuleIds = {
  fileLinks: 4814,
  markdownSource: 5008,
  commandHints: 4819,
  blockStack: 4846,
  unistyles: 592,
};
const MIDS_0182: MentionModuleIds = {
  fileLinks: 4796,
  markdownSource: 5138,
  commandHints: 4904,
  blockStack: 4943,
  unistyles: 599,
};
const MIDS_0200: MentionModuleIds = {
  fileLinks: 4984,
  markdownSource: 5260,
  commandHints: 5226,
  blockStack: 5224,
  unistyles: 672,
};
const MIDS_0190: MentionModuleIds = {
  fileLinks: 4868,
  markdownSource: 5194,
  commandHints: 4976,
  blockStack: 5013,
  unistyles: 679,
};
export const ANDROID_MENTION_MODULES: Record<string, MentionModuleIds> = {
  "98:4991190": IDS_0160,
  "98:4990694": IDS_0160,
  "98:4994682": IDS_0160,
  "98:5001568": MIDS_0170b1,
  "98:5037006": MIDS_0171,
  "98:5045721": MIDS_0172,
  "98:5046428": MIDS_0173,
  // 0.17.4: the 0.17.3 IDs (docs/qa-evidence/paseo-0.17.4/android-0174-apk-keys.txt).
  "98:5048616": MIDS_0173,
  "98:5046133": MIDS_0175,
  // 0.17.6 and 0.18.0 (docs/qa-evidence/paseo-0.18.0/android-apk-keys.txt).
  "98:5051782": MIDS_0176,
  "98:5098152": MIDS_0180,
  // 0.18.1 and 0.18.2 (docs/qa-evidence/paseo-0.18.2/android-apk-keys.txt).
  "98:5099951": MIDS_0180,
  "98:5142682": MIDS_0182,
  // 0.19.0 and 0.19.1 share one key (docs/qa-evidence/paseo-0.19.1/android-apk-keys.txt).
  "98:5290583": MIDS_0190,
  // 0.19.2 and 0.19.3 keep the 0.19.1 IDs; 0.20.0 moves them all (docs/qa-evidence/paseo-0.20.0/android-apk-keys.txt).
  "98:5293268": MIDS_0190,
  "98:5293303": MIDS_0190,
  "98:4437183": MIDS_0200,
};

/** A link as Paseo's renderer hands it to its file link actions. */
export interface LinkSource {
  href: string;
  text?: string;
  title?: string;
  markup?: string;
  sourceType?: string;
}

/** Where a reply's links point: what the renderer knows of the chat. */
export interface ReplyChat {
  serverId?: string;
  workspaceRoot?: string;
}

export interface LinkActions {
  open(source: LinkSource, disposition: string): void;
  canOpen(source: LinkSource): boolean;
  canResolveFile(source: LinkSource): boolean;
}

export interface MentionPress {
  source: LinkSource;
  chat: ReplyChat;
  /** True when Paseo would not treat the link as a file (a name this plugin linked). */
  ours: boolean;
  /** Opens the link as Paseo would have. */
  open(): void;
  /** Opens another source the same way, such as the file's absolute path. */
  openSource(source: LinkSource): void;
}

export interface MentionHandlers {
  /** True when the press shows a card; false lets Paseo open the link. */
  press(press: MentionPress): boolean;
  /** Paseo's `MarkdownBlockStack` with what the card needs around it. */
  wrapStack(original: StackComponent): StackComponent;
}

type StackComponent = (props: { children?: unknown; imageSources?: unknown }) => unknown;

interface Swappable {
  module: Record<string, unknown>;
  name: string;
  original: unknown;
}

export interface MentionModules {
  fileLinks: Record<string, unknown>;
  markdownSource: Record<string, unknown>;
  commandHints: Record<string, unknown>;
  blockStack: Record<string, unknown>;
  unistyles: Record<string, unknown> | null;
}

/**
 * The app's current theme colors, read from its Unistyles runtime on each call, for colors the
 * plugin theme lacks (`borderAccent`). Null without the module or when it changed shape.
 */
export function appThemeColors(
  key: string | null,
  load: (id: number) => Record<string, unknown> | undefined = guardedRequire,
): () => Record<string, string> | null {
  const ids = modulesForBuild(ANDROID_MENTION_MODULES, key);
  const unistyles = ids?.unistyles === undefined ? null : (load(ids.unistyles) ?? null);
  return () => {
    try {
      const runtime = unistyles?.UnistylesRuntime as { getTheme?: () => unknown } | undefined;
      const theme = runtime?.getTheme?.() as { colors?: Record<string, unknown> } | undefined;
      const colors = theme?.colors;
      return colors && typeof colors.foreground === "string"
        ? (colors as Record<string, string>)
        : null;
    } catch {
      return null;
    }
  };
}

/** The app's modules for this build, each checked; null when one is missing or changed. */
export function mentionModules(
  key: string | null,
  load: (id: number) => Record<string, unknown> | undefined = guardedRequire,
): MentionModules | null {
  const ids = modulesForBuild(ANDROID_MENTION_MODULES, key);
  if (!ids) return null;
  const fileLinks = load(ids.fileLinks);
  if (typeof fileLinks?.useAssistantFileLinkActions !== "function") return null;
  const markdownSource = load(ids.markdownSource);
  if (typeof markdownSource?.useMarkdownSource !== "function") return null;
  const commandHints = load(ids.commandHints);
  if (typeof commandHints?.useAgentCommandHints !== "function") return null;
  const blockStack = load(ids.blockStack);
  if (typeof blockStack?.MarkdownBlockStack !== "function") return null;
  const unistyles = ids.unistyles === undefined ? null : (load(ids.unistyles) ?? null);
  return { fileLinks, markdownSource, commandHints, blockStack, unistyles };
}

/** Hints for replies whose chat has no command list, so the renderer still marks them as replies. */
const NO_HINTS = Object.freeze({ names: new Set<string>() as ReadonlySet<string>, insert() {} });

interface LinkRecognition {
  text?: RegExp;
  inlineCode?: RegExp;
}

const widened = new WeakMap<object, LinkRecognition>();

/** Paseo's link patterns plus file names it leaves as text, such as images; the same each time. */
export function withMentionLinks(recognition: LinkRecognition): LinkRecognition {
  let known = widened.get(recognition);
  if (!known) {
    const { text, inlineCode } = recognition;
    known = {
      ...recognition,
      ...(text instanceof RegExp
        ? { text: new RegExp(`${text.source}|${NATIVE_TEXT_MENTION}`, text.flags) }
        : {}),
      ...(inlineCode instanceof RegExp
        ? {
            inlineCode: new RegExp(`${inlineCode.source}|${NATIVE_CODE_MENTION}`, inlineCode.flags),
          }
        : {}),
    };
    widened.set(recognition, known);
  }
  return known;
}

type Actions = LinkActions & { chat: ReplyChat | null };

/**
 * Swaps the renderer's hooks and block stack; returns the undo. Replies are told from other
 * Markdown by the command hints only replies ask for (`agentCommands` in `AssistantMessage`).
 */
export function installMentionPatches(
  modules: MentionModules,
  handlers: MentionHandlers,
): () => void {
  const swapped: Swappable[] = [];
  const swap = (module: Record<string, unknown>, name: string, next: unknown) => {
    swapped.push({ module, name, original: module[name] });
    module[name] = next;
  };

  const useActions = modules.fileLinks.useAssistantFileLinkActions as () => LinkActions;
  const useSource = modules.markdownSource.useMarkdownSource as (
    text: string,
    context?: { serverId?: string; workspaceRoot?: string },
    links?: { commandNames?: ReadonlySet<string>; external?: boolean },
  ) => { linkRecognition?: LinkRecognition } & Record<string, unknown>;
  const useHints = modules.commandHints.useAgentCommandHints as () => unknown;
  const Stack = modules.blockStack.MarkdownBlockStack as StackComponent;

  const wrapped = new WeakMap<LinkActions, Actions>();
  // The actions of the renderer being rendered; its `useMarkdownSource` call, later in the same
  // render, says whether it is a reply.
  let rendering: Actions | null = null;

  const wrap = (actions: LinkActions): Actions => {
    const next: Actions = {
      chat: null,
      open(source, disposition) {
        const chat = next.chat;
        if (chat && source?.href) {
          const shown = handlers.press({
            source,
            chat,
            ours: !actions.canResolveFile(source),
            open: () => actions.open(source, disposition),
            openSource: (other) => actions.open(other, disposition),
          });
          if (shown) return;
        }
        actions.open(source, disposition);
      },
      canOpen: (source) => actions.canOpen(source),
      canResolveFile: (source) => actions.canResolveFile(source),
    };
    return next;
  };

  swap(modules.fileLinks, "useAssistantFileLinkActions", function useMentionLinkActions() {
    const actions = useActions();
    if (!actions || typeof actions !== "object") return actions;
    let next = wrapped.get(actions);
    if (!next) {
      next = wrap(actions);
      wrapped.set(actions, next);
    }
    rendering = next;
    return next;
  });

  swap(
    modules.markdownSource,
    "useMarkdownSource",
    function useMentionMarkdownSource(
      text: string,
      context?: { serverId?: string; workspaceRoot?: string },
      links?: { commandNames?: ReadonlySet<string>; external?: boolean },
    ) {
      const result = useSource(text, context, links);
      const actions = rendering;
      rendering = null;
      const reply = links?.commandNames !== undefined && !links.external;
      if (actions)
        actions.chat = reply
          ? { serverId: context?.serverId, workspaceRoot: context?.workspaceRoot }
          : null;
      if (!reply || !result?.linkRecognition) return result;
      return { ...result, linkRecognition: withMentionLinks(result.linkRecognition) };
    },
  );

  swap(modules.commandHints, "useAgentCommandHints", function useMentionCommandHints() {
    return useHints() ?? NO_HINTS;
  });

  swap(modules.blockStack, "MarkdownBlockStack", handlers.wrapStack(Stack));

  return () => {
    for (const { module, name, original } of swapped.splice(0).reverse()) module[name] = original;
  };
}
