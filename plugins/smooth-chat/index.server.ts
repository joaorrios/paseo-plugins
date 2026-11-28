import type { PluginServerContext } from "@getpaseo/plugin/server";
import { attachmentSearchRpc, commentChangeRpc, commentReadRpc, comments } from "./shared/comments";
import { createCommentStore } from "./server/comment-store";
import { migrateLegacyData } from "./server/legacy";
import { libraryRpc, libraryThumbnailRpc } from "./shared/library";
import { libraryThumbnail, listLibrary } from "./server/library";
import { mentionPreviewRpc } from "./shared/mentions";
import { mentionPreview } from "./server/mentions";
import { repliesRpc } from "./shared/replies";
import { listReplies } from "./server/replies";
import {
  contextConfigRpc,
  contextListRpc,
  contextRemoveRpc,
  contextStartRpc,
  contextStatusRpc,
} from "./shared/context";
import {
  configure as configureContext,
  createContextJobs,
  explainAndSave,
  listExplanations,
  reapContextAgents,
  removeExplanation,
  retireRunners,
} from "./server/context";
import { suggestionConfigureRpc, suggestionWaitRpc } from "./shared/prompt-suggestions";
import {
  configureSuggestions,
  startSuggestions,
  waitForSuggestion,
} from "./server/prompt-suggestions";

export default function contribute(server: PluginServerContext) {
  // Data saved under the old ID (Chat Plus, `session-comments`) moves over before anything reads it.
  try {
    for (const report of migrateLegacyData())
      console.info("[smooth-chat] migrated from", report.from, JSON.stringify(report));
  } catch (error) {
    console.error("[smooth-chat] migration from the old ID", error);
  }
  const store = createCommentStore(server.registerSettings(comments) ?? undefined);
  server.handle(commentChangeRpc, ({ changes }) => store.change(changes));
  server.handle(commentReadRpc, ({ agentId }) => store.read(agentId));
  // Sent comments older than 30 days leave the store: soon after start, then once a day.
  const prune = () =>
    void store.prune().then(
      (report) => console.info("[smooth-chat] comment store prune", JSON.stringify(report)),
      (error: unknown) => console.error("[smooth-chat] comment store prune", error),
    );
  const firstPrune = setTimeout(prune, 30_000);
  const dailyPrune = setInterval(prune, 24 * 60 * 60 * 1000);
  firstPrune.unref?.();
  dailyPrune.unref?.();
  server.handle(attachmentSearchRpc, async () => ({ items: [] }));
  server.handle(libraryRpc, ({ agentId }, { paseo }) => listLibrary(paseo, agentId));
  server.handle(libraryThumbnailRpc, async ({ agentId, path, size }, { paseo }) => ({
    uri: await libraryThumbnail(paseo, agentId, path, size),
  }));
  server.handle(mentionPreviewRpc, (input, { paseo }) => mentionPreview(paseo, input));
  server.handle(repliesRpc, async ({ agentId }, { paseo }) => ({
    replies: await listReplies(paseo, agentId),
  }));
  server.handle(suggestionConfigureRpc, ({ enabled }, { paseo }) =>
    configureSuggestions(paseo, enabled),
  );
  server.handle(suggestionWaitRpc, (input) => waitForSuggestion(input));
  // Context: start answers with a job; the card asks for its status (RPCs stop at 30 s).
  // Runners left by an earlier run of the plugin go before the first new one starts.
  let reaped: Promise<number> | null = null;
  const contextJobs = createContextJobs(async (paseo, request, onPartial) => {
    reaped ??= reapContextAgents(paseo).catch(() => 0);
    await reaped;
    return explainAndSave(paseo, request, onPartial);
  });
  server.handle(contextStartRpc, (input, { paseo }) => contextJobs.start(paseo, input));
  server.handle(contextStatusRpc, ({ jobId }) => contextJobs.status(jobId));
  server.handle(contextListRpc, async ({ agentId }) => ({
    items: await listExplanations(agentId),
  }));
  server.handle(contextRemoveRpc, ({ agentId, id }) => removeExplanation(agentId, id));
  server.handle(contextConfigRpc, ({ model }) => configureContext(model));
  void startSuggestions().catch((error: unknown) =>
    console.error("[smooth-chat] prompt suggestions", error),
  );
  return () => {
    clearTimeout(firstPrune);
    clearInterval(dailyPrune);
    void retireRunners();
  };
}
