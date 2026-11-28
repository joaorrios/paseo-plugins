// Paseo's queued-message bar (a message sent while the turn runs) shows only the text. The
// comments ride along as attachments and are sent with it, but looked lost. This shows them
// under the text with the same chip as the composer (`chips.web.ts`).
import { blockFile, isCommentAttachment } from "../shared/comments";
import { chipSubtitle, fillChip } from "./chips.web";

interface QueuedMessage {
  id: string;
  text: string;
  attachments?: unknown[];
}
export interface SessionStore {
  getState(): {
    sessions: Record<string, { queuedMessages?: Map<string, QueuedMessage[]> } | undefined>;
  };
  subscribe(listener: () => void): () => void;
}

const MARK = "data-psc-queued-comments";
// Sent messages show the same text; the bar is outside the transcript.
const TRANSCRIPT = '[data-testid="agent-chat-scroll"]';
const CSS = `
[${MARK}] { display:flex; flex-wrap:wrap; gap:8px; margin-top:8px; flex-basis:100%; order:3; }
`;

/** The element showing a queued text: the deepest node under `root` whose text is exactly it. */
function textElement(root: HTMLElement, text: string): HTMLElement | null {
  const wanted = text.trim();
  let found: HTMLElement | null = null;
  for (const element of root.querySelectorAll<HTMLElement>("div[dir], span, div")) {
    if (element.closest(`[${MARK}], ${TRANSCRIPT}`) || element.isContentEditable) continue;
    if (element.childElementCount === 0 && element.textContent?.trim() === wanted) found = element;
  }
  return found;
}

export function decorateQueuedComments(
  store: SessionStore,
  composers: () => Array<{ root: HTMLElement; serverId: string; agentId: string }>,
): () => void {
  const style = document.createElement("style");
  style.textContent = CSS;
  document.head.append(style);
  let scheduled = false;

  const render = () => {
    scheduled = false;
    const live = new Set<Element>();
    const sessions = store.getState().sessions;
    for (const { root, serverId, agentId } of composers()) {
      const queued = sessions[serverId]?.queuedMessages?.get(agentId) ?? [];
      for (const message of queued) {
        const comments = (message.attachments ?? []).filter(isCommentAttachment);
        if (!comments.length || !message.text.trim()) continue;
        // The bar sits above the input in the composer; climb until it is in view.
        let text: HTMLElement | null = null;
        let scope: HTMLElement | null = root.parentElement;
        for (let depth = 0; depth < 24 && scope && !text; depth++) {
          if (scope.querySelector(TRANSCRIPT)) break;
          text = textElement(scope, message.text);
          scope = scope.parentElement;
        }
        if (!text || root.contains(text)) continue;
        const key = `${message.id}:${comments.map((comment) => comment.item.id).join(",")}`;
        let box = text.nextElementSibling as HTMLElement | null;
        if (box?.getAttribute(MARK) !== key) {
          if (box?.hasAttribute(MARK)) box.remove();
          box = document.createElement("div");
          box.setAttribute(MARK, key);
          for (const comment of comments) {
            const pill = fillChip(
              document.createElement("div"),
              "comment",
              comment.item.title,
              chipSubtitle(
                comment.item.identifier,
                comment.item.subtitle,
                blockFile(comment.item.text),
              ),
            );
            box.append(pill);
          }
          text.after(box);
          // The row lays text and buttons side by side; let the comments take a line below.
          if (text.parentElement) text.parentElement.style.flexWrap = "wrap";
        }
        live.add(box);
      }
    }
    for (const stale of document.querySelectorAll(`[${MARK}]`))
      if (!live.has(stale)) stale.remove();
  };
  const schedule = () => {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(render);
  };
  const stopStore = store.subscribe(schedule);
  const observer = new MutationObserver((records) => {
    if (records.some((record) => !(record.target as Element).closest?.(`[${MARK}]`))) schedule();
  });
  observer.observe(document.body, { childList: true, subtree: true, characterData: true });
  schedule();
  return () => {
    stopStore();
    observer.disconnect();
    for (const box of document.querySelectorAll(`[${MARK}]`)) box.remove();
    style.remove();
  };
}
