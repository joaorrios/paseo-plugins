// The phone's comments and Library attachments through Paseo 0.16's composer API: the agent's
// composer by reference, tab open or not, with this plugin's attachments. It replaces the draft
// store for reading and writing them. What the API does not cover stays with the app's modules
// (`./app`) when this build has them: folding comments into the sent text, the tap on a comment
// pill, opening the sheet from it, the chat beside the Library and Paseo's own file pill.
import type { PluginAttachmentItem } from "@getpaseo/plugin";
import { isOwnPluginId, PLUGIN_ID, type SentComment } from "../../shared/comments";
import { currentLocale, translate } from "../../shared/i18n";
import {
  agentComposer,
  appendToPrompt,
  addAttachments,
  hasComposers,
  replaceAttachments,
  type ComposerClient,
} from "../composers";
import {
  GROUP_ITEM,
  gatherComments,
  groupAttachment,
  groupId,
  type AppBridge,
  type SheetRequest,
} from "./app";

// The plugin runs once per host; a composer belongs to one host's run. Every run adds its client,
// and an agent's composer is found by asking each (agent ids are unique across hosts).
const scope = globalThis as typeof globalThis & {
  __smoothChatComposerClients?: Set<ComposerClient>;
};
const clients = (scope.__smoothChatComposerClients ??= new Set());

function clientFor(agentId: string): ComposerClient | null {
  for (const client of clients) if (agentComposer(client, agentId)) return client;
  return null;
}

/** This plugin's attachments in the agent's composer, as whole attachments; null without one. */
function ownAttachments(agentId: string): unknown[] | null {
  const client = clientFor(agentId);
  const composer = client && agentComposer(client, agentId);
  if (!composer) return null;
  return composer.attachments.map((each) => ({
    kind: "plugin_resource",
    pluginId: PLUGIN_ID,
    sourceId: each.sourceId,
    sourceTitle: "",
    sourceIcon: "",
    item: { ...each.item, subtitle: each.item.subtitle ?? "" },
  }));
}

interface PluginAttachment {
  kind: "plugin_resource";
  pluginId: string;
  sourceId: string;
  sourceTitle: string;
  sourceIcon: string;
  item: PluginAttachmentItem;
}

const isOwnAttachment = (value: unknown): value is PluginAttachment => {
  const candidate = value as Partial<PluginAttachment> | null;
  return (
    candidate?.kind === "plugin_resource" &&
    isOwnPluginId(candidate.pluginId) &&
    typeof candidate.sourceId === "string" &&
    typeof candidate.item?.id === "string"
  );
};

// Polling, for a sheet that lists the draft's comments where it cannot follow `useComposers`: the
// API tells only React hooks of a change.
const POLL_MS = 400;

/**
 * The bridge the phone uses: `modules` (the app's stores by module ID, or null on a build without
 * them) with comments and plugin attachments moved to the composer API when the app has it.
 * Returns `modules` as it is on an app before 0.16. Registers `client`; the second value releases it.
 */
export function composerBridge(
  client: ComposerClient,
  modules: AppBridge | null,
): [AppBridge | null, () => void] {
  if (!hasComposers(client)) return [modules, () => {}];
  clients.add(client);
  const release = () => {
    clients.delete(client);
  };
  const attachOfficially = (agentId: string, attachments: unknown[]): boolean => {
    const target = clientFor(agentId);
    if (!target || !attachments.every(isOwnAttachment)) return false;
    return attachments.every((each) =>
      addAttachments(
        target,
        agentId,
        { id: each.sourceId, title: each.sourceTitle, icon: each.sourceIcon },
        [each.item],
      ),
    );
  };
  const bridge: AppBridge = {
    focusedChat: (serverId, workspaceId) => modules?.focusedChat(serverId, workspaceId) ?? null,
    subscribeLayout: (listener) => modules?.subscribeLayout(listener) ?? (() => {}),
    async attach(serverId, agentId, attachments) {
      if (attachOfficially(agentId, attachments)) return;
      if (!modules) throw new Error(translate("libraryNoComposer"));
      await modules.attach(serverId, agentId, attachments);
    },
    async attachFile(serverId, agentId, path) {
      // Paseo's file pill is the app's own; the API only adds this plugin's attachments.
      if (modules) return modules.attachFile(serverId, agentId, path);
      const target = clientFor(agentId);
      if (!target || !(await appendToPrompt(target, agentId, `@${path}`)))
        throw new Error(translate("libraryNoComposer"));
    },
    showChat: (serverId, workspaceId, tabId) => modules?.showChat(serverId, workspaceId, tabId),
    draftComments(serverId, agentId) {
      const own = ownAttachments(agentId);
      if (own) return gatherComments(own).comments;
      return modules?.draftComments(serverId, agentId) ?? [];
    },
    async setComments(serverId, agentId, comments: SentComment[]) {
      const target = clientFor(agentId);
      const group = groupAttachment(comments, currentLocale(), groupId(serverId, agentId));
      const done =
        !!target &&
        replaceAttachments(
          target,
          agentId,
          { id: group.sourceId, title: group.sourceTitle, icon: group.sourceIcon },
          comments.length ? [group.item] : [],
        );
      if (done) return;
      if (!modules) throw new Error(translate("libraryNoComposer"));
      await modules.setComments(serverId, agentId, comments);
    },
    subscribeDrafts(listener, live) {
      const stopModules = modules?.subscribeDrafts(listener);
      // A sheet that follows the composer through `useComposers` renders on each change itself.
      const timer = live ? null : setInterval(listener, POLL_MS);
      return () => {
        if (timer) clearInterval(timer);
        stopModules?.();
      };
    },
    findChat(itemId) {
      const own = GROUP_ITEM.exec(itemId);
      if (own) return { serverId: own[1], agentId: own[2] };
      return modules?.findChat(itemId) ?? null;
    },
    openSheet: (chat, request: SheetRequest) => modules?.openSheet(chat, request) ?? false,
    takeRequest: (serverId, agentId) => modules?.takeRequest(serverId, agentId) ?? null,
  };
  return [bridge, release];
}
