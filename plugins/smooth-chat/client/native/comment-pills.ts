// "Comment" above the composer of every chat on this host, on the phone only. Composer pills are
// registered per agent, so the agent list is followed as Project Plus does
// (plugins/project-plus/client/pill.ts). The pill opens the comment sheet as a bottom sheet.
import type { PluginText } from "@getpaseo/plugin";
import type { PluginButtonRegistration, PluginClientContext } from "@getpaseo/plugin/client";
import { label } from "../labels.web";
import type { AppBridge } from "./app";
import { createCommentSheet, refreshCachedReplies } from "./comment-sheet";

interface AgentLike {
  id: string;
  workspaceId?: string | null;
  archivedAt?: string | null;
  internal?: boolean;
  /** Paseo 0.16: an agent a plugin runs out of sight (no tab, not a chat). */
  background?: boolean;
  status?: string;
}

export function registerCommentPills(
  client: PluginClientContext,
  bridge: AppBridge,
  rawPopover: boolean,
): () => void {
  const Content = createCommentSheet(client, bridge, rawPopover);
  const pills = new Map<
    string,
    { workspaceId: string; pill: PluginButtonRegistration<PluginText> }
  >();
  let disposed = false;
  // A finished turn refreshes the replies of a sheet opened before, so it opens current.
  const statuses = new Map<string, string | undefined>();
  const watchTurn = (agent: AgentLike) => {
    const before = statuses.get(agent.id);
    statuses.set(agent.id, agent.status);
    if (before === "running" && agent.status !== "running") refreshCachedReplies(client, agent.id);
  };

  const drop = (agentId: string) => {
    pills.get(agentId)?.pill.remove();
    pills.delete(agentId);
  };

  const track = (agent: AgentLike) => {
    if (disposed) return;
    if (!agent.workspaceId || agent.archivedAt || agent.internal === true || agent.background) {
      drop(agent.id);
      return;
    }
    const known = pills.get(agent.id);
    if (known?.workspaceId === agent.workspaceId) return;
    if (known) drop(agent.id);
    const pill = client.addComposerPill({
      id: `comment-${agent.id}`,
      workspaceId: agent.workspaceId,
      agentId: agent.id,
      button: {
        title: label("commentSheetTitle"),
        label: label("commentPill"),
        icon: "MessageSquareQuote",
        behavior: { kind: "popover", Content },
      },
    });
    pills.set(agent.id, { workspaceId: agent.workspaceId, pill });
  };

  const unsubscribe = client.paseo.agents.subscribe((update) => {
    const payload = update as { kind?: string; agentId?: string; agent?: AgentLike };
    if (payload.kind === "remove" && payload.agentId) {
      statuses.delete(payload.agentId);
      drop(payload.agentId);
    } else if (payload.agent) {
      watchTurn(payload.agent);
      track(payload.agent);
    }
  });
  // Updates only flow while a list subscription is open; its first page seeds the pills.
  const listing = client.paseo.agents.list({
    page: { limit: 200 },
    sort: [{ key: "updated_at", direction: "desc" }],
    subscribe: {},
  } as never) as Promise<{
    entries: unknown[];
    subscription?: { release(): Promise<void> };
  }>;
  listing
    .then((result) => {
      for (const entry of result.entries)
        track(((entry as { agent?: AgentLike }).agent ?? entry) as AgentLike);
      return undefined;
    })
    .catch((error: unknown) => console.warn("[smooth-chat] agent updates failed", error));

  return () => {
    disposed = true;
    unsubscribe();
    listing.then((result) => result.subscription?.release()).catch(() => {});
    for (const agentId of [...pills.keys()]) drop(agentId);
  };
}
