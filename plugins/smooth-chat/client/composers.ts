// Paseo 0.16's composer API: a running agent's composer by reference (`client.composers`), with
// its prompt, this plugin's attachments, insertText and focus. Older apps have none of it; every
// caller keeps its earlier path for them (docs/research/paseo-0.15.4-plugins.md). Used by the web
// addon and by the phone, so no DOM and no class syntax here.
import type { PluginAttachmentItem } from "@getpaseo/plugin";
import * as sdk from "@getpaseo/plugin/client";
import type {
  PluginClientContext,
  PluginComposer,
  PluginComposerSelector,
} from "@getpaseo/plugin/client";
import { attachmentSearchRpc } from "../shared/comments";

/** The parts of the client context the composer API needs; `composers` is absent before 0.16. */
export type ComposerClient = Partial<
  Pick<PluginClientContext, "composers" | "addAttachmentSource">
>;

/** True when this app has Paseo's composer API (0.16 and later). */
export function hasComposers(client: ComposerClient): boolean {
  return typeof client.composers === "function" && typeof client.addAttachmentSource === "function";
}

type UseComposers = (selector: PluginComposerSelector) => readonly PluginComposer[];
/** Paseo's `useComposers` hook, absent before 0.16; fixed for the life of the app. */
const officialUseComposers = (sdk as { useComposers?: UseComposers }).useComposers;

/**
 * The composers `selector` names, live: the component renders again when they change. Undefined
 * where Paseo has no `useComposers` (before 0.16) or no composer source for this component, so
 * the caller keeps its polling. A React hook; which path it takes never changes between renders.
 */
export function useLiveComposers(
  selector: PluginComposerSelector,
  hook: UseComposers | undefined = officialUseComposers,
): readonly PluginComposer[] | undefined {
  if (typeof hook !== "function") return undefined;
  try {
    return hook(selector);
  } catch {
    // No composer source above this component: the same on every render.
    return undefined;
  }
}

/** The running agent's composer, tab open or not; null before 0.16 or for an unknown agent. */
export function agentComposer(client: ComposerClient, agentId: string): PluginComposer | null {
  if (!agentId || typeof client.composers !== "function") return null;
  try {
    return client.composers({ agentId })[0] ?? null;
  } catch {
    return null;
  }
}

/** The composer of the agent focused on screen, as the Command Center names it; or null. */
export function focusedComposer(client: ComposerClient): PluginComposer | null {
  if (typeof client.composers !== "function") return null;
  try {
    return client.composers({ focused: true })[0] ?? null;
  } catch {
    return null;
  }
}

/**
 * Which of `agentIds` is focused. The composer carries no agent id, but Paseo hands out one
 * composer object per agent state, so the focused composer is the same object as that agent's.
 */
export function focusedAgentAmong(
  client: ComposerClient,
  agentIds: Iterable<string>,
): string | null {
  const focused = focusedComposer(client);
  if (!focused) return null;
  for (const agentId of agentIds) if (agentComposer(client, agentId) === focused) return agentId;
  return null;
}

/** How a source's pills are labeled: Paseo draws `<title> <item identifier>`. */
export interface SourceLabel {
  id: string;
  title: string;
  icon: string;
}

/**
 * Makes `items` the composer's attachments from `source`, in this order. Paseo adds only items of
 * a registered source and never replaces an item with the same id, so the source is registered
 * for this call alone (it never reaches the attach menu) and the old items leave before the new
 * ones come. The prompt and every other attachment stay as they are. False when Paseo refused.
 */
export function replaceAttachments(
  client: ComposerClient,
  agentId: string,
  source: SourceLabel,
  items: readonly PluginAttachmentItem[],
  /** Replace even when the items are the same, for a new source title. */
  force = false,
): boolean {
  const composer = agentComposer(client, agentId);
  if (!composer || typeof client.addAttachmentSource !== "function") return false;
  const current = composer.attachments.filter((each) => each.sourceId === source.id);
  if (
    !force &&
    current.length === items.length &&
    current.every((each, index) => JSON.stringify(each.item) === JSON.stringify(items[index]))
  )
    return true;
  let stop: (() => void | Promise<void>) | null = null;
  try {
    stop = client.addAttachmentSource({
      id: source.id,
      title: source.title,
      icon: source.icon,
      pickerTitle: source.title,
      searchPlaceholder: source.title,
      search: attachmentSearchRpc,
    });
    for (const each of current)
      composer.removeAttachment({ sourceId: source.id, itemId: each.item.id });
    for (const item of items) composer.addAttachment({ sourceId: source.id, item });
    return true;
  } catch {
    return false;
  } finally {
    void Promise.resolve(stop?.()).catch(() => undefined);
  }
}

/** Adds `items` after the composer's attachments from `source`; see `replaceAttachments`. */
export function addAttachments(
  client: ComposerClient,
  agentId: string,
  source: SourceLabel,
  items: readonly PluginAttachmentItem[],
): boolean {
  const composer = agentComposer(client, agentId);
  if (!composer) return false;
  const kept = composer.attachments
    .filter((each) => each.sourceId === source.id)
    .map((each) => each.item)
    .filter((item) => !items.some((added) => added.id === item.id));
  return replaceAttachments(client, agentId, source, [...kept, ...items]);
}

/**
 * Appends `text` at the end of the agent's prompt, on its own word, and puts the cursor after it.
 * The cursor goes to the end first, so the text lands there even when the user's cursor was
 * elsewhere; Paseo inserts into the live input, so nothing typed is lost. Resolves false when
 * there is no composer for the agent.
 */
export async function appendToPrompt(
  client: ComposerClient,
  agentId: string,
  text: string,
): Promise<boolean> {
  const composer = agentComposer(client, agentId);
  if (!composer) return false;
  // Offsets are clamped to the live text, so a large one is its end.
  const end = { start: Number.MAX_SAFE_INTEGER, end: Number.MAX_SAFE_INTEGER };
  // A composer that cannot come on screen still takes the text: Paseo appends it to the saved prompt.
  await composer.focus({ selection: end }).catch(() => undefined);
  const live = agentComposer(client, agentId) ?? composer;
  const draft = live.prompt;
  const separator = !draft || /\s$/.test(draft) ? "" : " ";
  live.insertText(`${separator}${text} `);
  return true;
}
