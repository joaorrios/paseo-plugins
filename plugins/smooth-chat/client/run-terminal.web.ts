// Run in terminal (web): a small button under each `bash`, `sh`, `shell` or `zsh` fence of a
// finished agent reply. A click opens a terminal beside the chat, in the chat's workspace on the
// chat's host, and runs the block there (`shared/run-terminal.ts` says how).
//
// Paseo draws a fence as `[data-paseo-markdown-tag="pre"][data-paseo-markdown-language=…]`. The
// button goes right after it, marked `data-paseo-markdown-ignore` like Paseo's own Copy button,
// so copying the reply leaves it out. A reply counts as finished once Paseo draws, after it, the
// footer of an ended turn ("Worked for 3s") or the next user message. A running turn has a footer
// too, with the working indicator, and an empty one before the reply starts; neither counts. While
// the reply is streaming the fence has no button, and a footer Paseo renames means no button.

import { cleanScript, shellFor } from "../shared/run-terminal";
import { subscribeLocale, translate } from "../shared/i18n";
import { icon } from "./icons.web";

const CHAT = '[data-testid="agent-chat-scroll"]';
const REPLY = '[data-testid="assistant-message"]';
const FENCE = '[data-paseo-markdown-tag="pre"][data-paseo-markdown-language]';
const CODE = '[data-paseo-markdown-tag="code"]';
const FOOTER = '[data-testid="turn-footer"]';
const WORKING = '[data-testid="turn-working-indicator"]';
const NEXT_PROMPT = '[data-testid="user-message"]';
const SCAN_DELAY = 200;
const CLASS = "psc-run";

const STYLES = `
.${CLASS} { display: flex; justify-content: flex-end; margin-top: 4px; }
.${CLASS} button { display: inline-flex; align-items: center; gap: 6px; padding: 3px 8px; border: 1px solid transparent; border-radius: 6px; background: transparent; color: var(--psc-muted, #6b6b70); font: 12px/1.4 system-ui, -apple-system, sans-serif; cursor: pointer; }
.${CLASS} button:hover:not(:disabled) { color: var(--psc-fg, #202024); background: var(--psc-control, #8882); }
.${CLASS} button:focus-visible { outline: 2px solid var(--psc-accent, #4c8bf5); outline-offset: 1px; }
.${CLASS} button:disabled { cursor: default; opacity: .7; }
.${CLASS} button[data-state="failed"] { color: #cf222e; }
`;

export interface RunTerminalHost {
  /** The chat a node belongs to, when its host can open terminals. */
  chatAt(node: Node): { serverId: string; agentId: string } | null;
  /** Opens a terminal beside the chat and runs the block; rejects with what went wrong. */
  run(chat: { serverId: string; agentId: string }, script: string, shell: string): Promise<void>;
}

/** True once the turn the reply belongs to has ended: Paseo drew a turn footer or a later prompt. */
export function replyFinished(reply: Element, chat: Element): boolean {
  const after = (marker: Element) =>
    (reply.compareDocumentPosition(marker) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
  for (const prompt of chat.querySelectorAll(NEXT_PROMPT)) if (after(prompt)) return true;
  for (const footer of chat.querySelectorAll(FOOTER))
    if (after(footer) && !footer.querySelector(WORKING) && footer.querySelector("[data-testid]"))
      return true;
  return false;
}

export function installRunInTerminal(host: RunTerminalHost): () => void {
  const style = document.createElement("style");
  style.textContent = STYLES;
  document.head.append(style);
  // Each fence's button row; a row whose fence React replaced or dropped is removed on the next scan.
  const rows = new Map<Element, HTMLElement>();
  let timer: ReturnType<typeof setTimeout> | null = null;

  function rowFor(fence: Element, shell: string): HTMLElement {
    const row = document.createElement("div");
    row.className = CLASS;
    row.dataset.paseoMarkdownIgnore = "true";
    row.contentEditable = "false";
    const button = document.createElement("button");
    button.type = "button";
    const caption = document.createElement("span");
    const setCaption = (key: "runInTerminal" | "runInTerminalOpening" | "runInTerminalFailed") => {
      caption.textContent = translate(key);
      button.setAttribute("aria-label", caption.textContent);
    };
    setCaption("runInTerminal");
    button.append(icon("square-terminal", 13), caption);
    button.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      const chat = host.chatAt(fence);
      const script = cleanScript(fence.querySelector(CODE)?.textContent ?? "");
      if (!chat || !script) return;
      button.disabled = true;
      delete button.dataset.state;
      button.title = "";
      setCaption("runInTerminalOpening");
      host.run(chat, script, shell).then(
        () => {
          button.disabled = false;
          setCaption("runInTerminal");
        },
        (error: unknown) => {
          console.error("[smooth-chat] run in terminal", error);
          button.disabled = false;
          button.dataset.state = "failed";
          button.title = error instanceof Error ? error.message : String(error);
          setCaption("runInTerminalFailed");
        },
      );
    });
    row.append(button);
    return row;
  }

  function scan() {
    timer = null;
    const seen = new Set<Element>();
    for (const chat of document.querySelectorAll(CHAT))
      for (const reply of chat.querySelectorAll(REPLY)) {
        if (!replyFinished(reply, chat)) continue;
        for (const fence of reply.querySelectorAll(FENCE)) {
          const shell = shellFor(fence.getAttribute("data-paseo-markdown-language"));
          if (shell === null || !host.chatAt(fence)) continue;
          seen.add(fence);
          const existing = rows.get(fence);
          if (existing && existing.previousElementSibling === fence) continue;
          existing?.remove();
          const row = rowFor(fence, shell);
          fence.after(row);
          rows.set(fence, row);
        }
      }
    for (const [fence, row] of rows)
      if (!seen.has(fence)) {
        row.remove();
        rows.delete(fence);
      }
  }

  const schedule = () => {
    timer ??= setTimeout(scan, SCAN_DELAY);
  };
  const observer = new MutationObserver((records) => {
    // Our own rows going in or out would rescan forever.
    if (
      records.every((record) =>
        [...record.addedNodes, ...record.removedNodes].every(
          (node) => node instanceof HTMLElement && node.classList.contains(CLASS),
        ),
      )
    )
      return;
    schedule();
  });
  observer.observe(document.body, { childList: true, subtree: true });
  // A new language redraws every row with its captions.
  const stopLocale = subscribeLocale(() => {
    for (const row of rows.values()) row.remove();
    rows.clear();
    schedule();
  });
  schedule();
  return () => {
    stopLocale();
    observer.disconnect();
    if (timer) clearTimeout(timer);
    for (const row of rows.values()) row.remove();
    rows.clear();
    style.remove();
  };
}
