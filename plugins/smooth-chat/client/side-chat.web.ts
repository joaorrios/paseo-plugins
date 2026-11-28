// "Ask in side chat": hands a selected passage and a question typed in our popover to a
// side chat plugin, Side Chat Plus (`side-chat-plus`) first and Side Chat (`paseo-sidechat`)
// otherwise, which answers without touching the main agent. The question runs through that
// plugin's own `/btw` handler, with the action context Paseo's composer would give it, so
// the composer, its draft and its attachments are never touched. Inside a Side Chat Plus
// side chat the option is not offered: asking there would open a side chat of a side chat.

import type { ComposerContextValue, NativeInput } from "./host-contracts";
import { translate } from "../shared/i18n";
import { commentBlock } from "../shared/comments";

/** In order of preference. */
export const SIDE_CHAT_PLUGIN_IDS = ["side-chat-plus", "paseo-sidechat"] as const;
const COMMAND = "btw";
/** Side Chat Plus marks its side agents with this label; Paseo sets the parent label. */
const SIDE_LABEL = "side-chat-plus";
const PARENT_LABEL = "paseo.parent-agent-id";
/** Where 1.6.0 put a draft aside while `/btw` filled the composer. */
const LEGACY_STORE_KEY = "session-comments:side-chat-drafts";

export interface PluginSlashCommand {
  name?: unknown;
  onSubmit(context: Record<string, unknown>): Promise<void> | void;
}

export interface InstalledPlugin {
  id?: unknown;
  serverId?: unknown;
  clientSlashCommands?: unknown;
  /** The installation's Paseo API, as the plugin registry holds it. */
  paseo?: unknown;
}

export type SlashCommandRunner = (options: {
  plugin: InstalledPlugin;
  command: PluginSlashCommand;
  serverId: string;
  workspaceId: string;
  agentId: string;
  args: string;
}) => Promise<void>;

function findCommand(
  plugins: readonly InstalledPlugin[],
  serverId: string,
): { plugin: InstalledPlugin; command: PluginSlashCommand } | null {
  for (const id of SIDE_CHAT_PLUGIN_IDS) {
    for (const plugin of plugins) {
      if (plugin?.id !== id || plugin.serverId !== serverId) continue;
      if (!Array.isArray(plugin.clientSlashCommands)) continue;
      const command = (plugin.clientSlashCommands as (PluginSlashCommand | null)[]).find(
        (entry) => entry?.name === COMMAND && typeof entry.onSubmit === "function",
      );
      if (command) return { plugin, command };
    }
  }
  return null;
}

interface AgentHandle {
  refresh(): Promise<{ agent?: { labels?: Record<string, string> } } | null>;
}
interface AgentsApi {
  agents?: { ref(id: string): AgentHandle };
}

/** Labels per `serverId agentId`; null while the lookup runs. */
/**
 * A label lookup that never settles would hide the button for good, so after this long the
 * conversation counts as a main one.
 */
const LABELS_TIMEOUT_MS = 8000;
/**
 * Side Chat Plus answers `/btw` once the side agent exists, and the daemon gives a plugin RPC
 * 30 seconds; a provider that starts slowly can take longer. Past this the popover shows an
 * error instead of spinning.
 */
export const ASK_TIMEOUT_MS = 45000;

class TimeoutError extends Error {}
function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new TimeoutError()), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

const agentLabels = new Map<string, Record<string, string> | null>();

export const isSideChatAgent = (labels: Record<string, string> | null | undefined) =>
  labels?.[SIDE_LABEL] === "1" && !!labels[PARENT_LABEL];

/**
 * Whether this agent is a Side Chat Plus side chat: true, false, or null until its labels
 * arrive, after which `onResolved` runs once. Without Side Chat Plus there is nothing to ask.
 */
function sideChatAgent(
  plugins: readonly InstalledPlugin[],
  serverId: string,
  agentId: string,
  onResolved?: () => void,
): boolean | null {
  const owner = plugins.find(
    (plugin) => plugin?.id === SIDE_CHAT_PLUGIN_IDS[0] && plugin.serverId === serverId,
  );
  const agents = (owner?.paseo as AgentsApi | undefined)?.agents;
  if (!agents) return false;
  const key = `${serverId}\u0000${agentId}`;
  if (agentLabels.has(key)) {
    const labels = agentLabels.get(key);
    return labels === null ? null : isSideChatAgent(labels);
  }
  agentLabels.set(key, null);
  withTimeout(agents.ref(agentId).refresh(), LABELS_TIMEOUT_MS)
    .then((result) => agentLabels.set(key, result?.agent?.labels ?? {}))
    .catch(() => agentLabels.set(key, {}))
    .finally(() => onResolved?.());
  return null;
}

/**
 * A side chat plugin is loaded on this host, registered `/btw`, we can run it, and this
 * conversation is not itself a side chat.
 */
export function sideChatAvailable(
  plugins: readonly InstalledPlugin[],
  run: SlashCommandRunner | null,
  context: Pick<ComposerContextValue, "serverId" | "workspaceId" | "agentId">,
  onResolved?: () => void,
): boolean {
  if (!run || !context.workspaceId || findCommand(plugins, context.serverId) === null) return false;
  return sideChatAgent(plugins, context.serverId, context.agentId, onResolved) === false;
}

/**
 * Side Chat shows the question as plain text inside its own quote bar, so Markdown quote
 * marks would show as literal `>` there. The passage goes in quotation marks after the
 * question instead.
 */
export const sideChatQuestion = (quote: string, question: string) =>
  `${question.trim()}\n\n“${quote.trim()}”`;

/**
 * What Side Chat Plus gets as the `/btw` argument, and so as the side agent's first prompt: a
 * `## Question 1` block, which Composer Plus shows in the side chat's bubble as a "Question 1"
 * chip, like a comment. More questions queued later would be numbered 2, 3 and so on.
 */
export const sideChatPlusQuestion = (quote: string, question: string) =>
  commentBlock(1, { quote: quote.trim(), comment: question.trim(), kind: "question" });

/** Sends the question to the side chat, which runs its RPC and opens its panel. */
export async function askSideChat(
  plugins: readonly InstalledPlugin[],
  run: SlashCommandRunner | null,
  context: Pick<ComposerContextValue, "serverId" | "workspaceId" | "agentId">,
  quote: string,
  question: string,
  timeoutMs = ASK_TIMEOUT_MS,
): Promise<void> {
  const found = findCommand(plugins, context.serverId);
  if (!run || !found || !context.workspaceId) throw new Error(translate("sideChatUnavailable"));
  // paseo-sidechat draws the question as plain text in its own UI, not in a Paseo bubble.
  const args =
    found.plugin.id === SIDE_CHAT_PLUGIN_IDS[0]
      ? sideChatPlusQuestion(quote, question)
      : sideChatQuestion(quote, question);
  try {
    await withTimeout(
      run({
        ...found,
        serverId: context.serverId,
        workspaceId: context.workspaceId,
        agentId: context.agentId,
        args,
      }),
      timeoutMs,
    );
  } catch (error) {
    if (error instanceof TimeoutError)
      throw new Error(translate("sideChatTimedOut", { seconds: Math.round(timeoutMs / 1000) }));
    throw error;
  }
}

interface Stash {
  text: string;
  attachments: unknown[];
}

function readStore(): Record<string, Stash> {
  try {
    const value = JSON.parse(localStorage.getItem(LEGACY_STORE_KEY) ?? "{}") as unknown;
    return value && typeof value === "object" ? (value as Record<string, Stash>) : {};
  } catch {
    return {};
  }
}
function writeStore(store: Record<string, Stash>): void {
  try {
    if (Object.keys(store).length) localStorage.setItem(LEGACY_STORE_KEY, JSON.stringify(store));
    else localStorage.removeItem(LEGACY_STORE_KEY);
  } catch {
    // Nothing else to do: the draft stays in memory until the window closes.
  }
}

const keyOf = (context: Pick<ComposerContextValue, "serverId" | "agentId">) =>
  `${context.serverId}\u0000${context.agentId}`;

/**
 * Drafts 1.6.0 put aside for a `/btw` question and had not restored yet. They come back
 * the way 1.6.0 brought them back: once their composer is empty, after the question is
 * sent (Paseo clears it) or cleared. Nothing new is ever stored here.
 */
export class LegacySideChatDrafts {
  private store = readStore();

  pending(): boolean {
    return Object.keys(this.store).length > 0;
  }

  check(context: ComposerContextValue, input: NativeInput | null): void {
    const key = keyOf(context);
    const stash = this.store[key];
    if (!stash) return;
    const text = input?.getText() ?? context.textSource.getSnapshot();
    if (text.trim()) return;
    delete this.store[key];
    writeStore(this.store);
    // Paseo clears text and attachments together; restore after it settles.
    setTimeout(() => {
      if (Array.isArray(stash.attachments) && stash.attachments.length)
        context.onChangeAttachments((items) => [...stash.attachments, ...items]);
      if (typeof stash.text === "string" && stash.text) {
        if (input) input.replaceText(stash.text);
        else context.onChangeText(stash.text);
      }
    }, 0);
  }
}
