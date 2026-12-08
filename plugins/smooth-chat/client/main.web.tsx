import { useCallback, useEffect, useMemo, useSyncExternalStore } from "react";
import { Text } from "react-native";
import type { PluginClientContext, PluginSidebarItemProps } from "@getpaseo/plugin/client";
import type { ChatFeatures } from "./features";
import type { StatusStore } from "./settings";
import type { LibraryBridge } from "./library";

const LIBRARY_PANEL_ID = "library";
import type { ComponentType } from "react";
import type { PluginWorkspacePanelProps } from "@getpaseo/plugin/client";
import { holdAttachmentSeparatorById } from "./attachment-separator";
import { startFramePicker } from "./frame-picker.web";
import { identifyRelease, type Release } from "./compatibility";
import { getRuntime, type RuntimeAdapter } from "./adapter.web";
import { AddonState, statusText } from "./state";
import { label } from "./labels.web";
import { installPickerOrder } from "./picker-order.web";
import { suggestionConfigureRpc, suggestionWaitRpc } from "../shared/prompt-suggestions";
import { currentLocale, installLocale, subscribeLocale, translate } from "../shared/i18n";

/** Re-renders on a language change; the locale argument keeps each render consistent. */
function useLocale(): string {
  return useSyncExternalStore(subscribeLocale, currentLocale);
}

export default function contribute(
  client: PluginClientContext,
  {
    features,
    status: report,
    libraryPanel,
  }: {
    features: ChatFeatures;
    status: StatusStore;
    libraryPanel(bridge: LibraryBridge): ComponentType<PluginWorkspacePanelProps>;
  },
) {
  const removeLocale = installLocale(client);
  // Independent of the release check: it needs only Paseo's test IDs.
  const removePickerOrder = features.mount("host-first", installPickerOrder);
  const removeFramePicker = features.mount("iframes", startFramePicker);
  const status = new AddonState();
  let runtime: RuntimeAdapter | null = null;
  let cancelled = false;
  let stopFeatures: (() => void) | undefined;
  function HostBinding({ theme }: PluginSidebarItemProps) {
    useSyncExternalStore(status.subscribe, status.snapshot);
    const locale = useLocale();
    const current = runtime;
    const openStatus = useCallback(() => client.openSettings("status"), []);
    const style = useMemo(
      () => ({ color: theme.colors.foregroundMuted, padding: 8 }),
      [theme.colors.foregroundMuted],
    );
    useEffect(() => {
      document.documentElement.style.setProperty("--psc-card", theme.colors.surface0);
      document.documentElement.style.setProperty("--psc-fg", theme.colors.foreground);
      document.documentElement.style.setProperty("--psc-control", theme.colors.surface2);
      document.documentElement.style.setProperty("--psc-accent", theme.colors.accent);
      document.documentElement.style.setProperty("--psc-accent-fg", theme.colors.accentForeground);
      document.documentElement.style.setProperty("--psc-muted", theme.colors.foregroundMuted);
      document.documentElement.style.setProperty("--psc-border", theme.colors.border);
      document.documentElement.style.setProperty("--psc-surface1", theme.colors.surface1);
    }, [
      theme.colors.surface0,
      theme.colors.foreground,
      theme.colors.surface2,
      theme.colors.accent,
      theme.colors.accentForeground,
      theme.colors.foregroundMuted,
      theme.colors.border,
      theme.colors.surface1,
    ]);
    const quiet = ["statusChecking", "statusOff"].includes(status.status.key);
    if (current || quiet) return null;
    return (
      <Text style={style} onPress={openStatus}>
        {translate("sidebarStatus", { status: statusText(status.status, locale) }, locale)}
      </Text>
    );
  }
  const removeBinding = client.addSidebarFooterItem({
    id: "host-binding",
    title: label("pluginName"),
    Component: HostBinding,
  });
  const removeCommand = client.addCommandCenterItem({
    id: "status",
    title: label("commandCenterTitle"),
    icon: "MessageSquare",
    context: "global",
    onSelect: () => client.openSettings("status"),
  });
  const publish = () => {
    report.set(status.status);
    status.notify();
  };
  // Markdown and comments are independent; while either is on they share one connection to the
  // runtime, which binds the host and patches Paseo. Each starts and stops live with its switch.
  let connections = 0;
  let disconnect: (() => void) | undefined;
  const acquire = (release: Release): RuntimeAdapter => {
    if (connections++ === 0) {
      const active = getRuntime(release);
      runtime = active;
      const stopConnection = active.connect(client);
      status.status = active.state.status;
      const stopStatus = active.state.subscribe(() => {
        status.status = active.state.status;
        publish();
      });
      publish();
      disconnect = () => {
        stopStatus();
        stopConnection();
        if (runtime === active) runtime = null;
        status.status = { key: "statusOff" };
        publish();
      };
    }
    return runtime!;
  };
  const release = () => {
    if (--connections === 0) disconnect?.();
  };
  const startMarkdown = (identified: Release) => {
    const stopEditor = acquire(identified).connectEditor();
    return () => {
      stopEditor();
      release();
    };
  };
  const startComments = (identified: Release) => {
    const active = acquire(identified);
    const stopDecorations = active.connectComments();
    const stopTransformer = client.addTimelineTransformer({
      id: "comment-associations",
      query: { itemType: "user_message" },
      transform: ({ item }) => {
        active.state.observe(item.messageId, item.clientMessageId);
        return undefined;
      },
    });
    return () => {
      stopTransformer();
      stopDecorations();
      release();
    };
  };
  // The Library reads which chat is on screen through the runtime, so it holds a connection too.
  const startLibrary = (identified: Release) => {
    const active = acquire(identified);
    const bridge: LibraryBridge = {
      focusedChat: () => active.focusedChat(),
      insertIntoComposer: (agentId, text) => active.insertIntoComposer(agentId, text),
      revealInChat: (agentId, needle, fromEnd) => active.revealInChat(agentId, needle, fromEnd),
      openBeside: (serverId, workspaceId, target) =>
        active.openBeside(serverId, workspaceId, target),
    };
    const removePanel = client.addWorkspacePanel({
      id: LIBRARY_PANEL_ID,
      title: label("libraryTitle"),
      icon: "LibraryBig",
      locations: ["explorer"],
      Component: libraryPanel(bridge),
    });
    return () => {
      removePanel();
      release();
    };
  };
  // Mention previews read through the runtime which chat a message belongs to, and its host.
  const startMentions = (identified: Release) => {
    const stopMentions = acquire(identified).connectMentions();
    return () => {
      stopMentions();
      release();
    };
  };
  // Context for a selected passage: the card, its citations and the underlines.
  const startContext = (identified: Release) => {
    const stopContext = acquire(identified).connectContext();
    return () => {
      stopContext();
      release();
    };
  };
  // Run in terminal: a button under the shell fences of finished replies.
  const startRunTerminal = (identified: Release) => {
    const stopRun = acquire(identified).connectRunInTerminal();
    return () => {
      stopRun();
      release();
    };
  };
  // Claude Code's next-prompt suggestions: this host starts Claude through the tap while on.
  const startSuggestions = (identified: Release) => {
    const active = acquire(identified);
    const configure = (enabled: boolean) =>
      client
        .rpc(suggestionConfigureRpc, { enabled })
        .then((result) => {
          if (result.error) console.error("[smooth-chat] prompt suggestions", result.error);
          return undefined;
        })
        .catch((error: unknown) => console.error("[smooth-chat] prompt suggestions", error));
    void configure(true);
    const stopStore = active.connectSuggestions(client, (agentId, known) =>
      client.rpc(suggestionWaitRpc, { agentId, known, timeoutMs: 20_000 }),
    );
    return () => {
      stopStore();
      release();
      // Turned off with its switch, not unloaded: the host gets its Claude command back.
      if (!features.isOn("suggestions")) void configure(false);
    };
  };
  void identifyRelease()
    .then((identified) => {
      if (cancelled) return;
      if (identified?.kind !== "release") {
        status.status = {
          key: identified?.kind === "incompatible" ? "statusIncompatible" : "statusUnsupported",
        };
        publish();
        return;
      }
      // Not a feature with a switch: the agent tells the message from its attachments.
      const stopSeparator = holdAttachmentSeparatorById(identified.release.ids.attachments);
      const stopEditor = features.mount("markdown", () => startMarkdown(identified.release));
      const stopComments = features.mount("comments", () => startComments(identified.release));
      const stopLibrary = features.mount("library", () => startLibrary(identified.release));
      const stopMentions = features.mount("mentions", () => startMentions(identified.release));
      const stopContext = features.mount("context", () => startContext(identified.release));
      const stopRunTerminal = features.mount("run-terminal", () =>
        startRunTerminal(identified.release),
      );
      const stopSuggestions = features.mount("suggestions", () =>
        startSuggestions(identified.release),
      );
      stopFeatures = () => {
        stopSuggestions();
        stopRunTerminal();
        stopContext();
        stopMentions();
        stopLibrary();
        stopComments();
        stopEditor();
        stopSeparator();
      };
      return undefined;
    })
    .catch((error) => {
      if (cancelled) return;
      console.error("[smooth-chat] Activation failed", error);
      status.status = { key: "statusFailed" };
      publish();
    });
  return () => {
    cancelled = true;
    stopFeatures?.();
    removeCommand();
    removeBinding();
    removePickerOrder();
    removeFramePicker();
    report.set(null);
    removeLocale();
  };
}
