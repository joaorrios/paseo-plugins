// The agent's latest replies, for the comment sheet on the phone.
import type { PluginHandlerContext } from "@getpaseo/plugin/server";
import { collectReplies, type Reply } from "../shared/replies";

type PaseoApi = PluginHandlerContext["paseo"];

const ENTRIES = 300;
const REPLIES = 20;

export async function listReplies(paseo: PaseoApi, agentId: string): Promise<Reply[]> {
  const page = await paseo.agents
    .ref(agentId)
    .timeline.refetch({ direction: "tail", limit: ENTRIES, projection: "projected" });
  return collectReplies(page.entries as Parameters<typeof collectReplies>[0]).slice(-REPLIES);
}
