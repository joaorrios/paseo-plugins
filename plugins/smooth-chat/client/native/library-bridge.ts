// The Library's bridge on the phone. The chat on screen comes from Paseo's layout store when this
// app build is known; otherwise from Paseo 0.16's focused composer, and failing that the
// workspace's most recently active chat stands in. Without the store or the composer API the
// Library is read-only (no attaching). Links attach as a plugin pill whose tap opens the link;
// files attach as Paseo's own file pill, or as an @mention in the prompt where only the API is.
import type { PluginClientContext } from "@getpaseo/plugin/client";
import { PLUGIN_ID } from "../../shared/comments";
import { translate } from "../../shared/i18n";
import type { LibraryItem } from "../../shared/library";
import type { LibraryBridge } from "../library";
import { focusedAgentAmong, hasComposers } from "../composers";
import type { AppBridge } from "./app";

interface AgentLike {
  id: string;
  workspaceId?: string | null;
  archivedAt?: string | null;
  internal?: boolean;
  /** Paseo 0.16: an agent a plugin runs out of sight (no tab, not a chat). */
  background?: boolean;
  parentAgentId?: string | null;
  lastActivityAt?: string | null;
  updatedAt?: string | null;
}

export function linkAttachment(item: LibraryItem) {
  return {
    kind: "plugin_resource" as const,
    pluginId: PLUGIN_ID,
    sourceId: "library",
    sourceTitle: translate("libraryTitle"),
    sourceIcon: "Link",
    item: {
      id: item.target,
      identifier: translate("link"),
      title: item.name,
      subtitle: item.target,
      url: item.target,
      text: item.target,
      resourceType: "link",
    },
  };
}

/** The latest active root chat of each workspace, from the agent list; for unknown builds. */
function followLatestChats(client: PluginClientContext) {
  const agents = new Map<string, AgentLike>();
  const track = (agent: AgentLike) => {
    if (
      !agent.workspaceId ||
      agent.archivedAt ||
      agent.internal ||
      agent.background ||
      agent.parentAgentId
    )
      agents.delete(agent.id);
    else agents.set(agent.id, agent);
  };
  const unsubscribe = client.paseo.agents.subscribe((update) => {
    const payload = update as { kind?: string; agentId?: string; agent?: AgentLike };
    if (payload.kind === "remove" && payload.agentId) agents.delete(payload.agentId);
    else if (payload.agent) track(payload.agent);
  });
  const listing = client.paseo.agents.list({
    page: { limit: 200 },
    sort: [{ key: "updated_at", direction: "desc" }],
    subscribe: {},
  } as never) as Promise<{ entries: unknown[]; subscription?: { release(): Promise<void> } }>;
  listing
    .then((result) => {
      for (const entry of result.entries)
        track(((entry as { agent?: AgentLike }).agent ?? entry) as AgentLike);
      return undefined;
    })
    .catch(() => {});
  return {
    /** The workspace's root chats. */
    inWorkspace(workspaceId: string): string[] {
      return [...agents.values()]
        .filter((agent) => agent.workspaceId === workspaceId)
        .map((agent) => agent.id);
    },
    latest(workspaceId: string): string | null {
      let best: AgentLike | null = null;
      const when = (agent: AgentLike) => agent.lastActivityAt ?? agent.updatedAt ?? "";
      for (const agent of agents.values())
        if (agent.workspaceId === workspaceId && (!best || when(agent) > when(best))) best = agent;
      return best?.id ?? null;
    },
    stop() {
      unsubscribe();
      listing.then((result) => result.subscription?.release()).catch(() => {});
    },
  };
}

/**
 * `app` attaches (the app's modules, the composer API or both); `modules` is the app's stores
 * alone, which know the chat beside the panel.
 */
export function createNativeLibraryBridge(
  client: PluginClientContext,
  app: AppBridge | null,
  modules: AppBridge | null,
): { bridge: LibraryBridge; stop: () => void } {
  const fallback = modules ? null : followLatestChats(client);
  const official = hasComposers(client);
  const bridge: LibraryBridge = {
    focusedChat(hostId, workspaceId) {
      const agentId = modules
        ? (modules.focusedChat(hostId, workspaceId)?.agentId ?? null)
        : ((official ? focusedAgentAmong(client, fallback!.inWorkspace(workspaceId)) : null) ??
          fallback!.latest(workspaceId));
      return agentId ? { serverId: hostId, agentId } : null;
    },
    insertIntoComposer: () => false,
    revealInChat: () => false,
    openBeside: () => false,
    attach:
      app && (modules || official)
        ? (serverId, agentId, item) =>
            item.kind === "link"
              ? app.attach(serverId, agentId, [linkAttachment(item)])
              : app.attachFile(serverId, agentId, item.target)
        : undefined,
  };
  return { bridge, stop: () => fallback?.stop() };
}
