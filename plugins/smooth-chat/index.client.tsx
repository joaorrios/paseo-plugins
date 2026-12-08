import { Platform } from "react-native";
import type { PluginClientContext } from "@getpaseo/plugin/client";
import addonSource from "./client/addon.cjs";
import { createChatFeatures, type ChatFeatures } from "./client/features";
import {
  ANDROID_FORM_MODULES,
  androidBuildKey,
  installPickerOrderNative,
} from "./client/picker-order.native";
import { installSentComments } from "./client/sent-comments";
import { createSettingsScreen, createStatusStore, type StatusStore } from "./client/settings";
import { createLibraryPanel, LIBRARY_PANEL_ID, type LibraryBridge } from "./client/library";
import { holdAttachmentSeparatorById } from "./client/attachment-separator";
import {
  ANDROID_APP_MODULES,
  appBridge,
  holdCommentPatches,
  rawPopoverCanvas,
} from "./client/native/app";
import { modulesForBuild } from "./client/native/modules";
import { openCommentList } from "./client/native/comment-menu";
import { registerCommentPills } from "./client/native/comment-pills";
import { createNativeLibraryBridge } from "./client/native/library-bridge";
import { composerBridge } from "./client/native/official";
import { installNativeMentions } from "./client/native/mentions";
import { appThemeColors } from "./client/native/mention-patches";
import { hasComposers } from "./client/composers";
import { label } from "./client/labels.web";
import { currentLocale, installLocale, subscribeLocale } from "./shared/i18n";
import { contextConfigRpc } from "./shared/context";
import { useSyncExternalStore, type ComponentType } from "react";
import type { PluginWorkspacePanelProps } from "@getpaseo/plugin/client";

// The plugin bundle's own `require`, which resolves Paseo's shared modules.
declare const require: (name: string) => unknown;

export interface AddonOptions {
  features: ChatFeatures;
  status: StatusStore;
  /** The Library panel, built here where the SDK's UI and the kit load; the addon gives the page bridge. */
  libraryPanel(bridge: LibraryBridge): ComponentType<PluginWorkspacePanelProps>;
}

const useLocale = () => useSyncExternalStore(subscribeLocale, currentLocale);

/**
 * The web editor ships as source text. The mobile app parses the whole plugin bundle with
 * Hermes, which rejects the class syntax in the editor's libraries; as a string it is
 * evaluated only on the web.
 */
function loadAddon(): (client: PluginClientContext, options: AddonOptions) => () => void {
  const module = { exports: {} as unknown };
  new Function("module", "exports", "require", addonSource)(module, module.exports, require);
  return module.exports as (client: PluginClientContext, options: AddonOptions) => () => void;
}

// One set of switches for every host this client is connected to.
const shared = globalThis as typeof globalThis & { smoothChatFeatures?: ChatFeatures };

export default function contribute(client: PluginClientContext) {
  // Read now: the build key comes from the app's call into this entry, still on the stack.
  // A build missing from the tables tries the newest entry; each module is checked before use.
  const android = Platform.OS === "android";
  const buildKey = android ? androidBuildKey() : null;
  const formModule = android ? modulesForBuild(ANDROID_FORM_MODULES, buildKey) : undefined;
  const appModules = android ? modulesForBuild(ANDROID_APP_MODULES, buildKey) : undefined;
  const features = (shared.smoothChatFeatures ??= createChatFeatures());
  const status = createStatusStore();
  const removeLocale = installLocale(client);
  const removeSettings = client.addSettingsScreen({
    id: "status",
    title: "Smooth Chat",
    icon: "MessageSquare",
    Component: createSettingsScreen(
      features,
      status,
      {
        web: Platform.OS === "web",
        knownApp: Platform.OS === "web" || appBridge(appModules) !== null || hasComposers(client),
      },
      {
        get: async () => (await client.rpc(contextConfigRpc, {})).model,
        set: async (model) => (await client.rpc(contextConfigRpc, { model })).model,
      },
    ),
  });
  const stops = [
    features.mount("comments", () =>
      installSentComments(client, android ? appThemeColors(buildKey) : undefined),
    ),
  ];
  if (Platform.OS === "web" && typeof document !== "undefined")
    stops.push(
      loadAddon()(client, {
        features,
        status,
        libraryPanel: (bridge) => createLibraryPanel(bridge, useLocale),
      }),
    );
  else stops.push(...installNative(client, features, appModules, formModule, buildKey));
  return () => {
    for (const stop of stops.splice(0).reverse()) stop();
    removeSettings();
    removeLocale();
  };
}

/**
 * The phone: no web editor, so comments are made from a sheet and attached as pills, and the
 * Library opens as a tab of its own with a sheet per item (docs/android.md).
 */
function installNative(
  client: PluginClientContext,
  features: ChatFeatures,
  appModules: (typeof ANDROID_APP_MODULES)[string] | undefined,
  formModule: number | undefined,
  buildKey: string | null,
): (() => void)[] {
  const modules = appBridge(appModules);
  // Paseo 0.16's composer API takes the comments and attachments; the modules keep the rest.
  const [bridge, releaseClient] = composerBridge(client, modules);
  return [
    releaseClient,
    // Not a feature with a switch: the agent tells the message from its attachments.
    holdAttachmentSeparatorById(appModules?.attachments),
    features.mount("host-first", () => installPickerOrderNative(formModule)),
    // Android only: the app's modules are found by build (docs/android.md).
    features.mount("mentions", () =>
      Platform.OS === "android"
        ? (installNativeMentions(client, buildKey) ?? (() => {}))
        : () => {},
    ),
    features.mount("comments", () => {
      if (!bridge) return () => {};
      const release = holdCommentPatches(appModules, (attachment) =>
        openCommentList(bridge, attachment),
      );
      const removePills = registerCommentPills(client, bridge, rawPopoverCanvas(buildKey));
      return () => {
        removePills();
        release();
      };
    }),
    features.mount("library", () => {
      const native = createNativeLibraryBridge(client, bridge, modules);
      const removePanel = client.addWorkspacePanel({
        id: LIBRARY_PANEL_ID,
        title: label("libraryTitle"),
        icon: "LibraryBig",
        // On the phone it also opens from the tab bar's "+", as a full tab.
        locations: ["workspace", "explorer"],
        Component: createLibraryPanel(native.bridge, useLocale),
      });
      return () => {
        void removePanel();
        native.stop();
      };
    }),
  ];
}
