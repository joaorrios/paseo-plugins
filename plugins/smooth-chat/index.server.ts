import type { PluginHandlerContext, PluginServerContext } from "@getpaseo/plugin/server";

type PaseoApi = PluginHandlerContext["paseo"];

const RELEASE_TIMEOUT_MS = 3_000;
import { attachmentSearchRpc, commentChangeRpc, commentReadRpc, comments } from "./shared/comments";
import { agentSendTimes, createCommentStore } from "./server/comment-store";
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
  markStopped,
  releaseCommand,
  startSuggestions,
  syncSuggestions,
  waitForSuggestion,
} from "./server/prompt-suggestions";

export default function contribute(server: PluginServerContext) {
  // Refreshes the launcher and marks the plugin running, before any request can sync the command.
  const started = startSuggestions().catch((error: unknown) =>
    console.error("[smooth-chat] prompt suggestions", error),
  );
  const store = createCommentStore(server.registerSettings(comments) ?? undefined);
  // Sent comments older than 30 days leave the store, dated by Paseo's agent list. The SDK hands
  // `paseo` to handlers only, so the first comment RPC (a client opening a chat) starts the
  // schedule: soon after, then once a day.
  let paseoApi: PaseoApi | null = null;
  let firstPrune: ReturnType<typeof setTimeout> | undefined;
  let dailyPrune: ReturnType<typeof setInterval> | undefined;
  const prune = () => {
    const paseo = paseoApi;
    if (!paseo) return;
    void agentSendTimes(paseo)
      .then((times) => store.prune(times))
      .then(
        (report) => console.info("[smooth-chat] comment store prune", JSON.stringify(report)),
        (error: unknown) => console.error("[smooth-chat] comment store prune", error),
      );
  };
  const withPaseo = (paseo: PaseoApi) => {
    if (paseoApi) return;
    paseoApi = paseo;
    // Prompt suggestions: the stop below gave Claude its own command back; take the launcher again
    // if they are on.
    void started
      .then(() => syncSuggestions(paseo))
      .catch((error: unknown) => console.error("[smooth-chat] prompt suggestions", error));
    firstPrune = setTimeout(prune, 30_000);
    dailyPrune = setInterval(prune, 24 * 60 * 60 * 1000);
    firstPrune.unref?.();
    dailyPrune.unref?.();
  };
  server.handle(commentChangeRpc, ({ changes }, { paseo }) => {
    withPaseo(paseo);
    return store.change(changes);
  });
  server.handle(commentReadRpc, ({ agentId }, { paseo }) => {
    withPaseo(paseo);
    return store.read(agentId);
  });
  server.handle(attachmentSearchRpc, async () => ({ items: [] }));
  server.handle(libraryRpc, ({ agentId }, { paseo }) => listLibrary(paseo, agentId));
  server.handle(libraryThumbnailRpc, async ({ agentId, path, size }, { paseo }) => ({
    uri: await libraryThumbnail(paseo, agentId, path, size),
  }));
  server.handle(mentionPreviewRpc, (input, { paseo }) => mentionPreview(paseo, input));
  server.handle(repliesRpc, async ({ agentId }, { paseo }) => ({
    replies: await listReplies(paseo, agentId),
  }));
  server.handle(suggestionConfigureRpc, ({ enabled }, { paseo }) => {
    withPaseo(paseo);
    return configureSuggestions(paseo, enabled);
  });
  server.handle(suggestionWaitRpc, (input, { paseo }) => {
    withPaseo(paseo);
    return waitForSuggestion(input);
  });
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
  return async () => {
    clearTimeout(firstPrune);
    clearInterval(dailyPrune);
    void retireRunners();
    // A stopped plugin leaves nothing pointing at its launcher: the tap stops capturing at once,
    // and Claude gets its own command back while the daemon still answers.
    markStopped();
    if (paseoApi)
      await Promise.race([
        releaseCommand(paseoApi).catch((error: unknown) =>
          console.error("[smooth-chat] prompt suggestions release", error),
        ),
        new Promise((resolve) => setTimeout(resolve, RELEASE_TIMEOUT_MS).unref?.()),
      ]);
  };
}
