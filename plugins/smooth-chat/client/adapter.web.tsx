import React from "react";
import { decorateQueuedComments } from "./queued-comments.web";
import type { RefObject } from "react";
import type { PluginClientContext } from "@getpaseo/plugin/client";
import {
  attachmentForComment,
  blockFile,
  commentAttachment,
  commentSource,
  isCommentAttachment,
  renumberComments,
  type SessionComment,
} from "../shared/comments";
import {
  agentComposer,
  appendToPrompt,
  focusedAgentAmong,
  hasComposers,
  replaceAttachments,
} from "./composers";
import { captureCommentCandidate, captureCommentRange } from "./selection.web";
import { createEditorBridge, type BridgeRegistry } from "./editor-bridge.web";
import type { Release } from "./compatibility";
import {
  requireHostModules,
  type AutocompleteInput,
  type ComposerContextValue,
  type HostModules,
  type NativeInput,
} from "./host-contracts";
import { appendedCommand, chooseToken, withTokenChoice } from "./composer-tokens";
import { openCommentPopup, STYLES } from "./popover.web";
import { icon } from "./icons.web";
import { browserClipboard, writeMarkdownToRichClipboard } from "./rich-clipboard";
import { composerForNode, configureComposerIdentity } from "./composer-context.web";
import { SuggestionStore, type WaitForSuggestion } from "./prompt-suggestions.web";
import { decorateAttachments } from "./attachments.web";
import { trackSubmissions } from "./submission.web";
import {
  exposeCommentBridge,
  type CommentBridge,
  type ExternalComment,
  type PendingComment,
} from "./comment-bridge";
import { decorateHistory } from "./history.web";
import { AddonState } from "./state";
import {
  COMMENT_SHORTCUT_LABEL,
  isCommentShortcut,
  isSideChatShortcut,
  isContextShortcut,
  CONTEXT_SHORTCUT_LABEL,
  reserveCommentShortcut,
  reserveEditorOutdent,
  reserveKeybindings,
  SIDE_CHAT_SHORTCUT_LABEL,
  type KeybindingRegistry,
} from "./keyboard.web";
import { askSideChat, sideChatAvailable } from "./side-chat.web";
import { currentLocale, subscribeLocale, translate } from "../shared/i18n";
import { settledSelection } from "./selection-events.web";
import { commentMarkers } from "./comment-markers.web";
import { CONTEXT_STYLES, contextLayer } from "./context.web";
import { BACK_PILL_STYLES, hideBackPill, jumpToMessage } from "./message-jump.web";
import { installLinkBrowser } from "./link-browser.web";
import { installMentionPreviews } from "./mentions.web";
import { mentionPreviewRpc } from "../shared/mentions";
import { installRunInTerminal } from "./run-terminal.web";
import { terminalLaunch } from "../shared/run-terminal";

function captureNativeInput(
  input: NativeInput | null | undefined,
  node: HTMLTextAreaElement | null | undefined,
  text: string,
) {
  return {
    text,
    start: node?.selectionStart ?? 0,
    end: node?.selectionEnd ?? 0,
    focused: input?.isFocused() ?? false,
  };
}

interface ShownSelection {
  range: Range;
  owner: object;
  scope: HTMLElement;
}
function matchesSelection(
  shown: ShownSelection | null,
  owner: object,
  scope: HTMLElement,
  range: Range,
): boolean {
  if (!shown || shown.owner !== owner || shown.scope !== scope) return false;
  const previous = shown.range;
  return (
    previous.startContainer === range.startContainer &&
    previous.startOffset === range.startOffset &&
    previous.endContainer === range.endContainer &&
    previous.endOffset === range.endOffset
  );
}
/** Lays the selection actions out in a row, kept inside the window. */
function positionSelectionButtons(
  group: HTMLElement,
  position: { left: number; top: number; above: number },
) {
  const width = group.offsetWidth || 160;
  const x = Math.max(12, Math.min(position.left, innerWidth - width - 12));
  const y = position.top + 42 < innerHeight ? position.top + 6 : Math.max(12, position.above - 40);
  Object.assign(group.style, { left: `${x}px`, top: `${y}px` });
}

function transcriptScope(root: HTMLElement | null): HTMLElement | null {
  let scope = root?.parentElement ?? null;
  while (scope && !scope.querySelector('[data-testid="agent-chat-scroll"]'))
    scope = scope.parentElement;
  return scope;
}

/**
 * Each visible composer with the transcript it belongs to. Paseo keeps composers it is not
 * showing mounted but hidden, like the one for a new workspace. Such a composer has no
 * transcript of its own, so walking up from it reaches an ancestor that holds another pane's
 * transcript, and a comment on that transcript went to the hidden draft. Hidden composers are
 * left out, and a scope that holds another composer's scope belongs to neither.
 */
function composerScopes<Entry extends { root: HTMLElement | null }>(
  entries: Iterable<Entry>,
): Array<{ entry: Entry; root: HTMLElement; scope: HTMLElement }> {
  const found: Array<{ entry: Entry; root: HTMLElement; scope: HTMLElement }> = [];
  for (const entry of entries) {
    const root = entry.root;
    if (!root?.isConnected || !root.getClientRects().length) continue;
    const scope = transcriptScope(root);
    if (scope) found.push({ entry, root, scope });
  }
  return found.filter(
    ({ scope }) => !found.some((other) => other.scope !== scope && scope.contains(other.scope)),
  );
}

function isStaleLabel(attachment: unknown): boolean {
  return (
    isCommentAttachment(attachment) &&
    (attachment.sourceTitle !== translate("sourceTitle") ||
      !/\d+$/.test(attachment.item.identifier) ||
      attachment.item.identifier !==
        translate("commentNumber", { number: Number(/\d+$/.exec(attachment.item.identifier)![0]) }))
  );
}

export class RuntimeAdapter implements BridgeRegistry {
  state = new AddonState();
  bindings: BridgeRegistry["bindings"] = new WeakMap();
  inputs: BridgeRegistry["inputs"] = new Set();
  images: ReturnType<typeof requireHostModules>["images"];
  private leases = new Set<PluginClientContext>();
  /** Each connected host's client, for Paseo's composer API (0.16+). */
  private hostClients = new Map<string, PluginClientContext>();
  private restorations: (() => void)[] = [];
  private keybindings: HostModules["keybindings"];
  private reservedRegistries = new WeakSet<KeybindingRegistry>();
  private stopAttachments: (() => void) | null = null;
  private pillIdentity: unknown;
  private stopHistory: (() => void) | null = null;
  private refresh: () => void;
  private messageIdentity: unknown;
  private hostIdFor: ReturnType<typeof requireHostModules>["hostIdFor"];
  private stopSelection: (() => void) | null = null;
  private stopBridge: (() => void) | null = null;
  // Set while the "Comment" button is shown for a commentable selection.
  private selectionButton: HTMLButtonElement | null = null;
  private installedPlugins: HostModules["installedPlugins"];
  private runSlashCommand: HostModules["runSlashCommand"];
  private closePopup: ReturnType<typeof openCommentPopup> | null = null;
  private editingRecord: SessionComment | null = null;
  private style: HTMLStyleElement;
  private markers: ReturnType<typeof commentMarkers> | null = null;
  private linkBrowser: HostModules["linkBrowser"];
  private stopLinks: (() => void) | null = null;
  private stopQueued: (() => void) | null = null;
  private sessionStore: HostModules["sessionStore"];
  private timeline: HostModules["timeline"];
  private context: ReturnType<typeof contextLayer> | null = null;
  private contextLeases = 0;
  /** Checks the selection bar again, e.g. when Context turns on or off. */
  private selectionSchedule: (() => void) | null = null;

  constructor(readonly release: Release) {
    const modules = requireHostModules(release.ids);
    configureComposerIdentity(modules.composer);
    this.refresh = modules.refresh;
    this.images = modules.images;
    this.messageIdentity = modules.message.type;
    this.pillIdentity = modules.pill.PluginResourceAttachmentPill;
    this.hostIdFor = modules.hostIdFor;
    this.installedPlugins = modules.installedPlugins;
    this.runSlashCommand = modules.runSlashCommand;
    this.linkBrowser = modules.linkBrowser;
    this.sessionStore = modules.sessionStore;
    this.timeline = modules.timeline;
    if (
      typeof modules.input.render !== "function" ||
      typeof modules.draft.useAgentInputDraft !== "function" ||
      typeof modules.message.type !== "function"
    )
      throw new Error(translate("integrationChanged"));
    this.restorations.push(trackSubmissions(this.state, modules.client));
    if (modules.shortcuts) {
      this.restorations.push(reserveEditorOutdent(modules.shortcuts));
      this.restorations.push(
        reserveCommentShortcut(modules.shortcuts, () => !!this.selectionButton?.isConnected),
      );
    }
    // Paseo 0.20.0 keeps its keybinding registry in React context; each composer editor
    // reaches it through `useHostKeybindings` below.
    this.keybindings = modules.keybindings;
    this.style = document.createElement("style");
    this.style.textContent = STYLES + CONTEXT_STYLES + BACK_PILL_STYLES;
    document.head.append(this.style);
    const Bridge = createEditorBridge(this, modules.input.render);
    const originalInput = modules.input.render;
    const shell: typeof originalInput = (props, ref) => {
      if (!props.dataSet || !Object.hasOwn(props.dataSet, "composerInput"))
        return originalInput(props, ref);
      const existing = (ref as RefObject<NativeInput | null> | null)?.current;
      const text = existing?.getText() ?? props.initialValue;
      const nativeElement = existing?.getNativeRef() as HTMLTextAreaElement | null | undefined;
      const activationSnapshot = captureNativeInput(existing, nativeElement, text ?? "");
      // Preserve the hooks on an already mounted native input. Its DOM is owned by Bridge.
      originalInput(props, null);
      return (
        <Bridge {...props} initialValue={text} activationSnapshot={activationSnapshot} ref={ref} />
      );
    };
    modules.input.render = shell;
    this.restorations.push(() => {
      if (modules.input.render === shell) modules.input.render = originalInput;
    });

    const originalDraft = modules.draft.useAgentInputDraft;
    const observedDraft: typeof originalDraft = (input) => {
      const result = originalDraft(input);
      this.bindings.set(result.textSource, {
        key: modules.draft.__private__.resolveDraftKey({
          draftKey: input.draftKey,
          selectedServerId: result.composerState?.selectedServerId ?? null,
        }),
        replaceText: result.replaceText,
      });
      return result;
    };
    modules.draft.useAgentInputDraft = observedDraft;
    this.observeAutocomplete(modules);
    this.observeCommandInsert(modules);
    this.restorations.push(() => {
      if (modules.draft.useAgentInputDraft === observedDraft)
        modules.draft.useAgentInputDraft = originalDraft;
    });

    this.state.status = release.version
      ? { key: "statusActive", vars: { version: release.version } }
      : { key: "statusActiveUnknown" };
    // Labels drawn into Paseo's own views follow a language change on the next render.
    this.restorations.push(
      subscribeLocale(() => {
        this.refresh();
        this.state.notify();
      }),
    );
  }

  // Each provider command's kind ("command" or "skill"), as the commands query last listed it.
  private readonly commandKinds = new Map<string, string>();

  // Paseo 0.15.0: a known command clicked in a reply is appended to the draft through
  // `ComposerEditingSession.insertCommand`. Marking that write lets the editor show the command
  // as a block. The prototype is read at click time, so replies rendered earlier are covered.
  private observeCommandInsert(modules: HostModules): void {
    const prototype = modules.editingSession?.ComposerEditingSession?.prototype;
    const original = prototype?.insertCommand;
    if (!prototype || typeof original !== "function") return;
    const { state, commandKinds } = this;
    const observed = function (this: unknown, command: string) {
      withTokenChoice(
        state.enabled && state.editor && typeof command === "string"
          ? appendedCommand(command, commandKinds.get(command.slice(1)))
          : null,
        () => original.call(this, command),
      );
    };
    prototype.insertCommand = observed;
    this.restorations.push(() => {
      if (prototype.insertCommand === observed) prototype.insertCommand = original;
    });
  }

  // Paseo applies a list choice through setUserInput. Seeing the listed options at
  // that moment tells a choice from typed text, and which kind of entry it was.
  private observeAutocomplete(modules: HostModules): void {
    const { autocomplete, commands } = modules;
    if (!autocomplete || typeof autocomplete.useAgentAutocomplete !== "function") return;
    const kinds = this.commandKinds;
    if (commands && typeof commands.useAgentCommandsQuery === "function") {
      const originalCommands = commands.useAgentCommandsQuery;
      const observedCommands: typeof originalCommands = (input) => {
        const result = originalCommands(input);
        for (const command of result?.commands ?? [])
          if (typeof command?.name === "string" && typeof command.kind === "string")
            kinds.set(command.name, command.kind);
        return result;
      };
      commands.useAgentCommandsQuery = observedCommands;
      this.restorations.push(() => {
        if (commands.useAgentCommandsQuery === observedCommands)
          commands.useAgentCommandsQuery = originalCommands;
      });
    }
    interface Observed {
      userInput: string;
      cursorIndex: number;
      options: readonly unknown[];
      setUserInput(text: string): void;
    }
    // Keyed by Paseo's setter, so the wrapper keeps its identity across renders.
    const observed = new WeakMap<AutocompleteInput["setUserInput"], Observed>();
    const originalAutocomplete = autocomplete.useAgentAutocomplete;
    const observedAutocomplete: typeof originalAutocomplete = (input) => {
      const setter = input.setUserInput;
      if (typeof setter !== "function") return originalAutocomplete(input);
      let entry = observed.get(setter);
      if (!entry) {
        const created: Observed = {
          userInput: "",
          cursorIndex: 0,
          options: [],
          setUserInput: (text) =>
            withTokenChoice(
              this.state.enabled && this.state.editor
                ? chooseToken(
                    created.userInput,
                    created.cursorIndex,
                    text,
                    created.options,
                    (name) => kinds.get(name),
                  )
                : null,
              () => setter(text),
            ),
        };
        observed.set(setter, created);
        entry = created;
      }
      entry.userInput = input.userInput;
      entry.cursorIndex = input.cursorIndex;
      const result = originalAutocomplete({ ...input, setUserInput: entry.setUserInput });
      entry.options = Array.isArray(result?.options) ? result.options : [];
      return result;
    };
    autocomplete.useAgentAutocomplete = observedAutocomplete;
    this.restorations.push(() => {
      if (autocomplete.useAgentAutocomplete === observedAutocomplete)
        autocomplete.useAgentAutocomplete = originalAutocomplete;
    });
  }

  /**
   * Binds the host and keeps the shared layers (styles, Paseo hooks) alive. The editor and the
   * comments each take this connection; returns the stop.
   */
  connect(client: PluginClientContext): () => void {
    const hostId = this.hostIdFor(client);
    const needsRefresh = this.leases.size === 0;
    this.leases.add(client);
    this.hostClients.set(hostId, client);
    void this.state.bindHost(hostId, client);
    this.state.enabled = true;
    this.state.notify();
    this.stopBridge ??= exposeCommentBridge({
      version: 1,
      add: (input) => this.addExternalComment(input),
      pending: (input) => this.pendingExternalComments(input),
      subscribe: (listener) => this.state.subscribe(listener),
      edit: (input) => this.editExternalComment(input),
    });
    if (!this.style.isConnected) document.head.append(this.style);
    if (needsRefresh) this.refresh();
    return () => {
      this.leases.delete(client);
      if (this.hostClients.get(hostId) === client) this.hostClients.delete(hostId);
      this.state.unbind(client);
      if (this.leases.size) return;
      this.stopBridge?.();
      this.stopBridge = null;
      this.stopEditor();
      this.state.enabled = false;
      this.state.notify();
      this.stopCommentLayers();
      this.stopFocusWatch?.();
      this.stopFocusWatch = null;
      this.onInstancesChanged();
    };
  }

  suggestions: SuggestionStore | null = null;
  private suggestionHosts = 0;

  /**
   * Claude Code's next-prompt suggestion in this host's composers, read through `wait`. Needs
   * `connect`; returns the stop.
   */
  connectSuggestions(client: PluginClientContext, wait: WaitForSuggestion): () => void {
    this.suggestions ??= new SuggestionStore();
    this.suggestionHosts += 1;
    const removeHost = this.suggestions.addHost(this.hostIdFor(client), wait);
    this.state.notify();
    let stopped = false;
    return () => {
      if (stopped) return;
      stopped = true;
      removeHost();
      this.suggestionHosts -= 1;
      if (this.suggestionHosts === 0) this.suggestions = null;
      this.state.notify();
    };
  }

  private editorLeases = 0;

  /** The Markdown editor in the composer and its link handling. Needs `connect`; returns the stop. */
  connectEditor(): () => void {
    this.editorLeases += 1;
    this.state.editor = true;
    this.state.notify();
    if (!this.stopLinks && this.linkBrowser) this.stopLinks = installLinkBrowser(this.linkBrowser);
    this.refresh();
    let stopped = false;
    return () => {
      if (stopped) return;
      stopped = true;
      this.editorLeases -= 1;
      if (this.editorLeases > 0) return;
      this.stopEditor();
      this.refresh();
    };
  }

  private stopEditor(): void {
    if (!this.state.editor) return;
    // Keep dormant shells until their fibers unmount: replacing a live render function loses hooks.
    for (const input of this.inputs) {
      const context = input.context;
      if (context)
        this.bindings
          .get(context.textSource)
          ?.replaceText(input.current?.getText() ?? context.textSource.getSnapshot());
    }
    this.state.editor = false;
    this.state.notify();
    this.stopLinks?.();
    this.stopLinks = null;
  }

  private lastFocused = new WeakMap<object, number>();
  private focusClock = 0;
  private stopFocusWatch: (() => void) | null = null;

  /** Remembers which composer had focus last, so the Library follows the chat in use. */
  private watchFocus(): void {
    if (this.stopFocusWatch) return;
    const onFocus = (event: FocusEvent) => {
      for (const entry of this.inputs)
        if (entry.root?.contains(event.target as Node))
          this.lastFocused.set(entry, ++this.focusClock);
    };
    document.addEventListener("focusin", onFocus, true);
    this.stopFocusWatch = () => document.removeEventListener("focusin", onFocus, true);
  }

  /** Visible chat composers outside the explorer panel, the last focused first. */
  private chatComposers() {
    this.watchFocus();
    return composerScopes(this.inputs)
      .filter(({ root }) => !root.closest('[data-testid="workspace-explorer-sidebar"]'))
      .flatMap(({ entry, root, scope }) => {
        const context = composerForNode(root);
        return context ? [{ entry, root, scope, context }] : [];
      })
      .sort((a, b) => (this.lastFocused.get(b.entry) ?? 0) - (this.lastFocused.get(a.entry) ?? 0));
  }

  /**
   * The chat on screen: on Paseo 0.16 the agent Paseo calls focused, among the visible composers;
   * otherwise, or when none of them is, the agent of the last focused visible composer.
   */
  focusedChat(): { serverId: string; agentId: string } | null {
    const visible = this.chatComposers();
    for (const [serverId, client] of this.hostClients) {
      if (!hasComposers(client)) continue;
      const agentId = focusedAgentAmong(
        client,
        visible
          .filter(({ context }) => context.serverId === serverId)
          .map(({ context }) => context.agentId),
      );
      if (agentId) return { serverId, agentId };
    }
    const found = visible[0]?.context;
    return found ? { serverId: found.serverId, agentId: found.agentId } : null;
  }

  /**
   * Adds text at the end of the agent's draft, after a space, and puts the cursor after it; the
   * draft itself stays. Paseo 0.16 does it through its composer API.
   */
  insertIntoComposer(agentId: string, text: string): boolean | Promise<boolean> {
    const target = this.chatComposers().find(({ context }) => context.agentId === agentId);
    const client = target && this.hostClients.get(target.context.serverId);
    if (client && hasComposers(client)) return appendToPrompt(client, agentId, text);
    const input = target?.entry.current;
    if (!target || !input) return false;
    const draft = input.getText();
    const separator = !draft ? "" : draft.endsWith("\n") ? "" : /\s$/.test(draft) ? "" : " ";
    const next = `${draft}${separator}${text} `;
    input.replaceText(next, { start: next.length, end: next.length }, "edit");
    input.focus();
    return true;
  }

  /**
   * Scrolls the agent's transcript to the `fromEnd`-th last place that shows `needle`, and
   * flashes it. False when the transcript has not loaded that part.
   */
  revealInChat(agentId: string, needle: string, fromEnd: number): boolean {
    const target = this.chatComposers().find(({ context }) => context.agentId === agentId);
    const transcript = target?.scope.querySelector<HTMLElement>(
      '[data-testid="agent-chat-scroll"]',
    );
    if (!transcript || !needle) return false;
    const hits: HTMLElement[] = [];
    const walker = document.createTreeWalker(transcript, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const parent = node.parentElement;
      if (parent && node.textContent?.includes(needle) && hits.at(-1) !== parent) hits.push(parent);
    }
    // Links render as anchors whose text may differ from the URL.
    for (const anchor of transcript.querySelectorAll<HTMLAnchorElement>("a[href]"))
      if (anchor.href === needle || anchor.getAttribute("href") === needle) hits.push(anchor);
    if (!hits.length) return false;
    hits.sort((a, b) =>
      a === b ? 0 : a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1,
    );
    const hit = hits[Math.max(0, hits.length - 1 - (fromEnd % hits.length))];
    hit.scrollIntoView({ block: "center", behavior: "smooth" });
    hit.animate(
      [
        { backgroundColor: "color-mix(in srgb, var(--psc-accent,#3b82f6) 35%, transparent)" },
        { backgroundColor: "transparent" },
      ],
      { duration: 1600, easing: "ease-out" },
    );
    return true;
  }

  /** Opens a file tab or a browser tab beside the chat. False where Paseo's opener is unknown. */
  openBeside(
    serverId: string,
    workspaceId: string,
    target: { link?: string; file?: string; terminal?: string },
  ): boolean {
    const modules = this.linkBrowser;
    if (!modules) return false;
    const workspaceKey = `${serverId}:${workspaceId}`;
    if (target.terminal) {
      modules.openWorkspaceTargetBeside({
        workspaceKey,
        target: { kind: "terminal", terminalId: target.terminal },
      });
      return true;
    }
    if (target.link) {
      const { browserId } = modules.createWorkspaceBrowser({ initialUrl: target.link });
      modules.openWorkspaceTargetBeside({ workspaceKey, target: { kind: "browser", browserId } });
      return true;
    }
    if (!target.file) return false;
    modules.openWorkspaceTargetBeside({
      workspaceKey,
      target: { kind: "file", path: target.file },
    });
    return true;
  }

  /** The chat a node of the page belongs to, side chats included: its host and agent. */
  chatAt(node: Node): { serverId: string; agentId: string } | null {
    for (const { root, scope } of composerScopes(this.inputs)) {
      if (!scope.contains(node)) continue;
      const context = composerForNode(root);
      if (context) return { serverId: context.serverId, agentId: context.agentId };
    }
    return null;
  }

  private runLeases = 0;
  private stopRun: (() => void) | null = null;

  /**
   * Run in terminal: a button under the shell fences of finished replies, on chats whose host
   * can open terminals (Paseo 0.16's `paseo.terminals`). Needs `connect`; returns the stop.
   */
  connectRunInTerminal(): () => void {
    this.runLeases += 1;
    this.stopRun ??= installRunInTerminal({
      chatAt: (node) => {
        const chat = this.chatAt(node);
        const client = chat && this.hostClients.get(chat.serverId);
        return client && canOpenTerminals(client) ? chat : null;
      },
      run: (chat, script, shell) => this.runInTerminal(chat, script, shell),
    });
    let stopped = false;
    return () => {
      if (stopped) return;
      stopped = true;
      this.runLeases -= 1;
      if (this.runLeases > 0) return;
      this.stopRun?.();
      this.stopRun = null;
    };
  }

  /** Opens a terminal in the chat's workspace on the chat's host, beside the chat, running the block. */
  private async runInTerminal(
    chat: { serverId: string; agentId: string },
    script: string,
    shell: string,
  ): Promise<void> {
    const client = this.hostClients.get(chat.serverId);
    if (!client || !canOpenTerminals(client)) throw new Error(translate("conversationChanged"));
    const composer = this.chatComposers().find(
      ({ context }) => context.serverId === chat.serverId && context.agentId === chat.agentId,
    );
    let workspaceId = composer?.context.workspaceId ?? null;
    if (!workspaceId) {
      const agent = client.paseo.agents.ref(chat.agentId);
      await agent.refresh();
      workspaceId = agent.workspaceId;
    }
    if (!workspaceId) throw new Error(translate("runInTerminalNoWorkspace"));
    const launch = terminalLaunch(script, shell);
    const terminal = await client.paseo.terminals.create({ workspaceId, ...launch });
    // Where Paseo's opener is unknown, Paseo itself shows the new terminal among the tabs.
    this.openBeside(chat.serverId, workspaceId, { terminal: terminal.id });
  }

  private mentionLeases = 0;
  private stopMentions: (() => void) | null = null;

  /**
   * Previews of files and GitHub links in chat messages, read from the chat's host. One install
   * for every connected host; needs `connect`, returns the stop.
   */
  connectMentions(): () => void {
    this.mentionLeases += 1;
    this.stopMentions ??= installMentionPreviews({
      // Only chats whose host runs this plugin: the preview is read there.
      chatAt: (node) => {
        const chat = this.chatAt(node);
        return chat && this.hostClients.has(chat.serverId) ? chat : null;
      },
      preview: async (serverId, input) => {
        const client = this.hostClients.get(serverId);
        if (!client) throw new Error(`Smooth Chat is not connected to ${serverId}`);
        return client.rpc(mentionPreviewRpc, input);
      },
      openFile: (serverId, file) => {
        const route = this.linkBrowser?.parseHostWorkspaceRouteFromPathname(location.pathname);
        return route?.serverId === serverId
          ? this.openBeside(serverId, route.workspaceId, { file })
          : false;
      },
    });
    let stopped = false;
    return () => {
      if (stopped) return;
      stopped = true;
      this.mentionLeases -= 1;
      if (this.mentionLeases > 0) return;
      this.stopMentions?.();
      this.stopMentions = null;
    };
  }

  /**
   * Context for a selected passage: a button in the selection bar, the card with its cited
   * lines, and the dotted underline of passages already explained. Needs `connect`; the button
   * rides on the comments' selection bar. Returns the stop.
   */
  connectContext(): () => void {
    this.contextLeases += 1;
    this.context ??= contextLayer({
      bindings: () =>
        composerScopes(this.inputs).flatMap(({ root, scope }) => {
          const context = composerForNode(root);
          return context && context.inputMode !== "terminal" ? [{ context, scope }] : [];
        }),
      client: (serverId) => this.hostClients.get(serverId) ?? null,
      reveal: (context, citation, onLoading) => {
        const target = this.chatComposers().find(
          (composer) =>
            composer.context.agentId === context.agentId &&
            composer.context.serverId === context.serverId,
        );
        if (!target) return Promise.resolve(false);
        const seq = /^m(\d+)$/.exec(citation.id);
        return jumpToMessage(
          target.scope,
          {
            serverId: context.serverId,
            agentId: context.agentId,
            seq: seq ? Number(seq[1]) : null,
            role: citation.role,
            needle: citation.needle,
            fromEnd: citation.fromEnd,
          },
          this.timeline,
          onLoading,
        );
      },
      sideChat: (context, onResolved) =>
        sideChatAvailable(this.installedPlugins(), this.runSlashCommand, context, onResolved)
          ? async (quote, question) => {
              const current = this.currentContext(context);
              if (!current) throw new Error(translate("conversationChanged"));
              await askSideChat(
                this.installedPlugins(),
                this.runSlashCommand,
                current,
                quote,
                question,
              );
            }
          : null,
    });
    this.selectionSchedule?.();
    let stopped = false;
    return () => {
      if (stopped) return;
      stopped = true;
      this.contextLeases -= 1;
      if (this.contextLeases > 0) return;
      this.context?.dispose();
      this.context = null;
      hideBackPill();
      this.selectionSchedule?.();
    };
  }

  private commentLeases = 0;

  /**
   * Comments on passages: the selection buttons, the highlights, the comment pills and the
   * Comment and Question cards in sent messages. Needs `connect`, not the editor; returns the stop.
   */
  connectComments(): () => void {
    this.commentLeases += 1;
    if (!this.stopSelection) this.stopSelection = this.installSelection();
    if (!this.stopAttachments)
      this.stopAttachments = decorateAttachments(
        this.state,
        this.pillIdentity,
        (context, record, position) => this.editComment(context, record, position),
        (context, itemId) => this.removeComment(context, itemId),
      );
    if (!this.stopHistory) this.stopHistory = decorateHistory(this.state, this.messageIdentity);
    if (!this.stopQueued && this.sessionStore)
      this.stopQueued = decorateQueuedComments(this.sessionStore, () =>
        composerScopes(this.inputs).flatMap(({ root }) => {
          const context = composerForNode(root);
          return context ? [{ root, serverId: context.serverId, agentId: context.agentId }] : [];
        }),
      );
    this.refresh();
    let stopped = false;
    return () => {
      if (stopped) return;
      stopped = true;
      this.commentLeases -= 1;
      if (this.commentLeases > 0) return;
      this.stopCommentLayers();
      this.refresh();
    };
  }

  private stopCommentLayers(): void {
    this.stopQueued?.();
    this.stopQueued = null;
    this.stopAttachments?.();
    this.stopAttachments = null;
    this.stopHistory?.();
    this.stopHistory = null;
    this.stopSelection?.();
    this.stopSelection = null;
    this.closePopup?.();
    this.closePopup = null;
  }

  /**
   * A hook every composer editor calls. On Paseo 0.20.0 it finds the app's keybinding
   * registry in React context and reserves Shift+Tab and Cmd+L on it once.
   */
  useHostKeybindings = (): void => {
    let registry: KeybindingRegistry | null = null;
    try {
      registry = this.keybindings?.useKeybindingRegistry() ?? null;
    } catch {
      // Outside Paseo's keybinding provider: the hook throws after reading the context.
    }
    React.useEffect(() => {
      if (!registry || this.reservedRegistries.has(registry)) return;
      this.reservedRegistries.add(registry);
      this.restorations.push(
        reserveKeybindings(registry, () => !!this.selectionButton?.isConnected),
      );
    }, [registry]);
  };

  onInstancesChanged = () => {
    if (this.leases.size || this.inputs.size) return;
    queueMicrotask(() => {
      if (this.leases.size || this.inputs.size) return;
      for (const restore of this.restorations.splice(0).toReversed()) restore();
      this.style.remove();
      if (runtimeGlobal.smoothChatRuntime === this) delete runtimeGlobal.smoothChatRuntime;
    });
  };

  /**
   * The comment popover in side chat mode: the question goes straight to Side Chat with
   * the passage, and the composer, its draft and its attachments stay as they are.
   */
  private askSideChat(
    context: ComposerContextValue,
    quote: string,
    position: { left: number; top: number; above: number },
  ) {
    this.closePopup?.();
    window.getSelection()?.removeAllRanges();
    this.closePopup = openCommentPopup({
      quote,
      title: translate("askSideChat"),
      inputLabel: translate("yourQuestion"),
      placeholder: translate("yourQuestionPlaceholder"),
      submitLabel: translate("ask"),
      failedLabel: (error) => translate("askFailed", { error }),
      position,
      onClose: () => {
        this.closePopup = null;
      },
      onSave: async (question) => {
        const current = this.currentContext(context);
        if (!current) throw new Error(translate("conversationChanged"));
        await askSideChat(this.installedPlugins(), this.runSlashCommand, current, quote, question);
      },
    });
  }

  private editComment(
    context: ComposerContextValue,
    record: SessionComment,
    position: { left: number; top: number; above: number },
  ) {
    this.closePopup?.();
    this.editingRecord = record;
    const highlighted = this.markers?.setActive(context, record) ?? false;
    if (highlighted) window.getSelection()?.removeAllRanges();
    const attached = context.attachments.some(
      (item) => isCommentAttachment(item) && item.item.id === record.id,
    );
    this.closePopup = openCommentPopup({
      quote: highlighted ? "" : record.quote,
      comment: record.comment,
      submitLabel: translate(attached ? "saveComment" : "attachComment"),
      keepOpenOnScroll: true,
      anchor: () => this.markers?.position(context, record) ?? null,
      position,
      onClose: () => {
        this.closePopup = null;
        this.editingRecord = null;
        this.markers?.setActive();
      },
      // Delete and save return at once: the chip shows the host write, so closing the card
      // or clicking elsewhere never cancels a confirmed action.
      onDelete: attached
        ? async () => {
            if (!this.currentContext(context)) throw new Error(translate("conversationChanged"));
            this.removeComment(context, record.id);
          }
        : undefined,
      onSave: async (comment) => this.saveComment(context, record, comment),
    });
  }

  /**
   * Puts the comment, or its new text, in the composer as a chip right away, then saves it on
   * the host. The chip shows the save; if it fails, the chip keeps the text and offers a retry.
   * Throws only when the composer is no longer the one the comment was made in.
   */
  private saveComment(context: ComposerContextValue, record: SessionComment, comment: string) {
    // Never retarget a selection after a navigation or a queued-message edit.
    if (
      !this.state.enabled ||
      ![...this.inputs].some(
        (entry) =>
          composerForNode(entry.root)?.serverId === context.serverId &&
          composerForNode(entry.root)?.agentId === context.agentId &&
          composerForNode(entry.root)?.textSource === context.textSource,
      )
    )
      throw new Error(translate("conversationChangedReselect"));
    const next = { ...record, comment };
    this.changeComments(context, (current) => {
      const exists = current.some(
        (item) => isCommentAttachment(item) && item.item.id === record.id,
      );
      return exists
        ? current.map((item) =>
            isCommentAttachment(item) && item.item.id === record.id
              ? attachmentForComment(next, 1)
              : item,
          )
        : [...current, attachmentForComment(next, 1)];
    });
    this.state.track(next.id, "saving", () => this.state.save(next));
  }

  /**
   * A comment from another plugin (`comment-bridge.ts`): a chip at the end of the agent's
   * composer through Paseo's composer API, saved on the host like one made in the chat. It has
   * no anchors, as a chip made in the composer, and names its file.
   */
  private addExternalComment(input: ExternalComment): string | false {
    const quote = input.quote.trim() ? input.quote : "";
    const comment = input.comment.trim();
    if (!this.state.enabled || !quote || !comment || !input.serverId || !input.agentId)
      return false;
    const record: SessionComment = {
      id: crypto.randomUUID(),
      source: { serverId: input.serverId, agentId: input.agentId, messageId: "" },
      quote,
      comment,
      anchors: [],
      ...(input.file?.trim() ? { file: input.file.trim() } : {}),
    };
    const added = this.changeCommentsOfficially(input, (current) => [
      ...current,
      attachmentForComment(record, 1),
    ]);
    if (!added) return false;
    this.state.loadAgent(input.serverId, input.agentId);
    this.state.track(record.id, "saving", () => this.state.save(record));
    return record.id;
  }

  /** The comment chips of the agent's composer that name a file, numbered as the chips are. */
  private pendingExternalComments(input: { serverId: string; agentId: string }): PendingComment[] {
    const client = this.hostClients.get(input.serverId);
    if (!this.state.enabled || !client || !hasComposers(client) || !input.agentId) return [];
    const composer = agentComposer(client, input.agentId);
    if (!composer) return [];
    const records = this.state.hosts.get(input.serverId)?.records ?? {};
    return composer.attachments
      .filter((each) => each.sourceId === commentSource().id)
      .flatMap((each, index) => {
        const { item } = each;
        const file = records[item.id]?.file ?? blockFile(item.text ?? "");
        if (!file) return [];
        const quote = records[item.id]?.quote ?? item.subtitle ?? "";
        return [{ id: item.id, number: index + 1, quote, comment: item.title, file }];
      });
  }

  /**
   * The card of a comment from another plugin, opened from that plugin's marker: edits or
   * removes the chip through Paseo's composer API, as the chip's own card does.
   */
  private editExternalComment(input: Parameters<NonNullable<CommentBridge["edit"]>>[0]): boolean {
    const found = this.pendingExternalComments(input).find((each) => each.id === input.id);
    if (!found) return false;
    const target = { serverId: input.serverId, agentId: input.agentId };
    const record: SessionComment = this.state.hosts.get(input.serverId)?.records[input.id] ?? {
      id: found.id,
      source: { ...target, messageId: "" },
      quote: found.quote,
      comment: found.comment,
      anchors: [],
      ...(found.file ? { file: found.file } : {}),
    };
    const still = () => {
      if (!this.pendingExternalComments(target).some((each) => each.id === input.id))
        throw new Error(translate("conversationChanged"));
    };
    this.closePopup?.();
    this.closePopup = openCommentPopup({
      // The plugin highlights the passage beside its marker.
      quote: "",
      comment: found.comment,
      submitLabel: translate("saveComment"),
      keepOpenOnScroll: true,
      anchor: input.anchor,
      position: input.position,
      onClose: () => {
        this.closePopup = null;
        input.onClose?.();
      },
      onDelete: async () => {
        still();
        this.state.track(
          record.id,
          "removing",
          () => this.state.discard(input.serverId, record.id),
          () => {
            this.state.settle(record.id);
            this.changeCommentsOfficially(target, (items) =>
              items.filter((item) => !isCommentAttachment(item) || item.item.id !== record.id),
            );
          },
        );
      },
      onSave: async (comment) => {
        still();
        const next = { ...record, comment };
        if (
          !this.changeCommentsOfficially(target, (items) =>
            items.map((item) =>
              isCommentAttachment(item) && item.item.id === record.id
                ? attachmentForComment(next, 1)
                : item,
            ),
          )
        )
          throw new Error(translate("conversationChanged"));
        this.state.track(next.id, "saving", () => this.state.save(next));
      },
    });
    return true;
  }

  /**
   * Deletes the comment on the host, then takes its chip out of the composer. Meanwhile the chip
   * shows it is going; if the host fails, the chip stays with the error and a retry.
   */
  removeComment(context: ComposerContextValue, id: string): void {
    this.state.track(
      id,
      "removing",
      () => this.state.discard(context.serverId, id),
      () => {
        this.state.settle(id);
        const keep = (items: unknown[]) =>
          items.filter((item) => !isCommentAttachment(item) || item.item.id !== id);
        // The composer may have changed meanwhile: only its own setter, or Paseo's composer API
        // by agent, ever touches a draft.
        const live = this.currentContext(context);
        if (live) this.changeComments(live, keep);
        else this.changeCommentsOfficially(context, keep);
      },
    );
  }

  /**
   * "Yes" or "no" on a passage in one click: an ordinary comment with that word, attached
   * without the popover. If the composer changed meanwhile, the popover opens with the word.
   */
  private quickComment(
    context: ComposerContextValue,
    record: SessionComment,
    position: { left: number; top: number; above: number },
  ): void {
    window.getSelection()?.removeAllRanges();
    try {
      this.saveComment(context, record, record.comment);
    } catch {
      this.editComment(context, record, position);
    }
  }

  /**
   * Changes the comment pills of the context's composer, then numbers them again. `change` gets
   * and returns attachments and touches only comment pills. Paseo 0.16 makes the change through
   * its composer API (`changeCommentsOfficially`); older apps, or a refusal, go through the
   * composer's own setter, which keeps every pill in place.
   */
  changeComments(
    context: ComposerContextValue,
    change: (attachments: unknown[]) => unknown[],
    force = false,
  ): void {
    if (this.changeCommentsOfficially(context, change, force)) return;
    context.onChangeAttachments((items) => renumberComments(change(items)));
  }

  /**
   * The change through Paseo's composer API, where the comment pills end up after the other
   * attachments. False on an app without it, or when Paseo refused; nothing changed then.
   */
  changeCommentsOfficially(
    context: Pick<ComposerContextValue, "serverId" | "agentId">,
    change: (attachments: unknown[]) => unknown[],
    force = false,
  ): boolean {
    const client = this.hostClients.get(context.serverId);
    if (!client || !hasComposers(client) || !context.agentId) return false;
    const composer = agentComposer(client, context.agentId);
    if (!composer) return false;
    const current = composer.attachments
      .filter((each) => each.sourceId === commentSource().id)
      .map((each) => commentAttachment(each.item));
    const next = renumberComments(change(current)).filter(isCommentAttachment);
    return replaceAttachments(
      client,
      context.agentId,
      commentSource(),
      next.map((each) => each.item),
      force,
    );
  }

  // Composers whose comment pills were relabeled for a language, so a label Paseo keeps from
  // its source never sends the composer API into a loop.
  private relabeled = new Map<object, string>();

  /** Comment pills keep the label of the language they were attached in; this renews it. */
  private relabelComments(context: ComposerContextValue): void {
    const key = `${currentLocale()}:${JSON.stringify(
      context.attachments.filter(isCommentAttachment).map((each) => each.item.id),
    )}`;
    if (this.relabeled.get(context.textSource) === key) return;
    this.relabeled.set(context.textSource, key);
    this.changeComments(context, (items) => items, true);
  }

  private currentContext(context: ComposerContextValue): ComposerContextValue | null {
    for (const entry of this.inputs) {
      const current = composerForNode(entry.root);
      if (
        current?.serverId === context.serverId &&
        current.agentId === context.agentId &&
        current.textSource === context.textSource
      )
        return current;
    }
    return null;
  }

  private installSelection(): () => void {
    this.markers = commentMarkers({
      state: this.state,
      bindings: () =>
        composerScopes(this.inputs).flatMap(({ root, scope }) => {
          const context = composerForNode(root);
          return context && context.inputMode !== "terminal" ? [{ context, scope }] : [];
        }),
      edit: (context, record, position) => this.editComment(context, record, position),
      onHighlightChange: (visible) => {
        if (this.editingRecord) this.closePopup?.setQuote(visible ? "" : this.editingRecord.quote);
      },
    });
    let button: HTMLButtonElement | null = null;
    let sideButton: HTMLButtonElement | null = null;
    let contextButton: HTMLButtonElement | null = null;
    // One box holds the buttons, so the group casts a single shadow.
    let group: HTMLDivElement | null = null;
    let shown: ShownSelection | null = null;
    let buttonEvents: AbortController | null = null;
    const removeButton = () => {
      buttonEvents?.abort();
      buttonEvents = null;
      shown = null;
      button?.remove();
      button = null;
      sideButton?.remove();
      sideButton = null;
      contextButton?.remove();
      contextButton = null;
      group?.remove();
      group = null;
      this.selectionButton = null;
    };
    const update = () => {
      if (this.closePopup) return;
      const selection = window.getSelection();
      if (!selection?.rangeCount || selection.isCollapsed) {
        removeButton();
        return;
      }
      const range = selection.getRangeAt(0);
      for (const { root, scope } of composerScopes(this.inputs)) {
        const context = composerForNode(root);
        if (!context) continue;
        if (
          !context.agentId ||
          context.inputMode === "terminal" ||
          context.readOnly ||
          !this.state.hosts.get(context.serverId)?.alive
        )
          continue;
        if (!scope.contains(range.startContainer) || !scope.contains(range.endContainer)) continue;
        const candidate = captureCommentCandidate(scope, selection);
        if (!candidate) continue;
        // A side chat's labels arrive once; the selection is checked again when they do.
        const sideChat = sideChatAvailable(
          this.installedPlugins(),
          this.runSlashCommand,
          context,
          schedule,
        );
        if (
          button &&
          !!sideButton === sideChat &&
          !!contextButton === !!this.context &&
          matchesSelection(shown, context.textSource, scope, candidate.range)
        ) {
          positionSelectionButtons(group!, candidate);
          return;
        }
        removeButton();
        buttonEvents = new AbortController();
        const buttonSignal = buttonEvents.signal;
        const captured = candidate.range.cloneRange();
        shown = { range: captured, owner: context.textSource, scope };
        const sourceRoot = scope;
        button = document.createElement("button");
        button.type = "button";
        button.className = "psc-selection-button";
        button.textContent = translate("comment");
        button.title = translate("commentShortcut", { shortcut: COMMENT_SHORTCUT_LABEL() });
        button.addEventListener("pointerdown", (event) => event.preventDefault(), {
          signal: buttonSignal,
        });
        // The selection as a new comment record, with `comment` as its text.
        const newRecord = (
          selected: NonNullable<ReturnType<typeof captureCommentRange>>,
          comment: string,
        ): SessionComment => ({
          id: crypto.randomUUID(),
          source: {
            serverId: context.serverId,
            agentId: context.agentId,
            messageId: selected.messageId,
          },
          anchors: selected.anchors,
          quote: selected.quote,
          comment,
        });
        button.addEventListener(
          "click",
          () => {
            const selected = captureCommentRange(sourceRoot, captured);
            removeButton();
            if (!selected) return;
            this.editComment(context, newRecord(selected, ""), selected);
          },
          { signal: buttonSignal },
        );
        group = document.createElement("div");
        group.className = "psc-selection-group";
        group.append(button);
        document.body.append(group);
        const layer = this.context;
        if (layer) {
          contextButton = document.createElement("button");
          contextButton.type = "button";
          contextButton.className = "psc-selection-button";
          contextButton.textContent = translate("contextButton");
          contextButton.title = translate("contextShortcut", {
            shortcut: CONTEXT_SHORTCUT_LABEL(),
          });
          contextButton.addEventListener("pointerdown", (event) => event.preventDefault(), {
            signal: buttonSignal,
          });
          contextButton.addEventListener(
            "click",
            () => {
              const selected = captureCommentRange(sourceRoot, captured);
              removeButton();
              if (!selected) return;
              layer.explain(context, selected);
            },
            { signal: buttonSignal },
          );
          group.append(contextButton);
        }
        if (sideChat) {
          sideButton = document.createElement("button");
          sideButton.type = "button";
          sideButton.className = "psc-selection-button";
          sideButton.textContent = translate("askSideChat");
          sideButton.title = translate("askSideChatShortcut", {
            shortcut: SIDE_CHAT_SHORTCUT_LABEL(),
          });
          sideButton.addEventListener("pointerdown", (event) => event.preventDefault(), {
            signal: buttonSignal,
          });
          sideButton.addEventListener(
            "click",
            () => {
              const selected = captureCommentRange(sourceRoot, captured);
              removeButton();
              if (!selected) return;
              this.askSideChat(context, selected.quote, selected);
            },
            { signal: buttonSignal },
          );
          group.append(sideButton);
        }
        // Thumbs rather than check and X: an X in a floating bar reads as "close".
        const quickButtons = (
          [
            ["thumbs-up", "quickYes", "quickYesLabel"],
            ["thumbs-down", "quickNo", "quickNoLabel"],
          ] as const
        ).map(([name, word, label]) => {
          const quick = document.createElement("button");
          quick.type = "button";
          quick.className = "psc-selection-button psc-selection-icon";
          quick.append(icon(name, 16, 1.75));
          quick.setAttribute("aria-label", translate(label));
          quick.title = translate(label);
          quick.addEventListener("pointerdown", (event) => event.preventDefault(), {
            signal: buttonSignal,
          });
          quick.addEventListener(
            "click",
            () => {
              const selected = captureCommentRange(sourceRoot, captured);
              removeButton();
              if (!selected) return;
              this.quickComment(context, newRecord(selected, translate(word)), selected);
            },
            { signal: buttonSignal },
          );
          return quick;
        });
        // Copy sits with the other icon buttons. It keeps the selection and the bar, and shows
        // a check for a moment.
        const copy = document.createElement("button");
        copy.type = "button";
        copy.className = "psc-selection-button psc-selection-icon";
        let copiedTimer = 0;
        const showCopy = (copied: boolean) => {
          const label = translate(copied ? "selectionCopied" : "copySelection");
          copy.replaceChildren(icon(copied ? "check" : "copy", 16, 1.75));
          copy.setAttribute("aria-label", label);
          copy.title = label;
        };
        showCopy(false);
        copy.addEventListener("pointerdown", (event) => event.preventDefault(), {
          signal: buttonSignal,
        });
        copy.addEventListener(
          "click",
          () => {
            // The quote is the Markdown of Paseo's own ⌘C handler, ours where it has none.
            const selected = captureCommentRange(sourceRoot, captured);
            if (!selected) return;
            writeMarkdownToRichClipboard(selected.quote, browserClipboard()).then(
              () => {
                showCopy(true);
                clearTimeout(copiedTimer);
                copiedTimer = window.setTimeout(() => showCopy(false), 1500);
              },
              (error: unknown) => console.warn("[smooth-chat] copy", error),
            );
          },
          { signal: buttonSignal },
        );
        buttonSignal.addEventListener("abort", () => clearTimeout(copiedTimer));
        // Simplest first: yes, no, copy, comment, ask in side chat.
        group.prepend(...quickButtons, copy);
        positionSelectionButtons(group!, candidate);
        this.selectionButton = button;
        return;
      }
      removeButton();
    };
    const { schedule, dispose } = settledSelection({ update, hide: removeButton });
    this.selectionSchedule = schedule;
    // Bubbling, so Paseo's capturing shortcut handler has already let the key go.
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat) return;
      const target = isCommentShortcut(event)
        ? button
        : isSideChatShortcut(event)
          ? sideButton
          : isContextShortcut(event)
            ? contextButton
            : null;
      if (!target?.isConnected) return;
      event.preventDefault();
      event.stopPropagation();
      target.click();
    };
    // A draft 1.6.0 put aside for a side chat question returns once its composer is empty.
    let checkFrame = 0;
    const checkDrafts = () => {
      checkFrame = 0;
      for (const entry of this.inputs) {
        const context = composerForNode(entry.root);
        if (!context) continue;
        // Comment pills take their label from the attachment, saved in the language it was
        // attached in; relabel them in the current one.
        if (context.attachments.some(isStaleLabel)) this.relabelComments(context);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    const observer = new MutationObserver((mutations) => {
      const relevant = mutations.some((mutation) =>
        [...mutation.addedNodes, ...mutation.removedNodes].some(
          (node) =>
            !(
              node instanceof Element &&
              (node.classList.contains("psc-selection-group") ||
                node.classList.contains("psc-selection-button") ||
                node.classList.contains("psc-popup") ||
                node.hasAttribute("data-psc-decoration"))
            ),
        ),
      );
      if (relevant) {
        schedule();
      }
      if (!checkFrame) checkFrame = requestAnimationFrame(checkDrafts);
    });
    observer.observe(document.body, { childList: true, subtree: true });
    return () => {
      dispose();
      window.removeEventListener("keydown", onKeyDown);
      observer.disconnect();
      cancelAnimationFrame(checkFrame);
      this.markers?.dispose();
      this.markers = null;
      this.selectionSchedule = null;
      removeButton();
    };
  }
}

const runtimeGlobal = globalThis as typeof globalThis & { smoothChatRuntime?: RuntimeAdapter };
/** Paseo 0.16+ gives plugins `paseo.terminals`; earlier hosts get no Run button. */
function canOpenTerminals(client: PluginClientContext): boolean {
  const paseo = (client as { paseo?: { terminals?: { create?: unknown } } }).paseo;
  return typeof paseo?.terminals?.create === "function";
}

export function getRuntime(release: Release): RuntimeAdapter {
  return (
    runtimeGlobal.smoothChatRuntime ??
    (runtimeGlobal.smoothChatRuntime = new RuntimeAdapter(release))
  );
}
