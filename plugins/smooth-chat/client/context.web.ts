// Context on the web: the card that explains a selected passage, with numbered citations that
// jump to their messages, and the dotted underline that reopens it on hover. The host does the
// reading (server/context.ts); answers come back from the host after a reload.
import type { PluginClientContext } from "@getpaseo/plugin/client";
import {
  contextListRpc,
  contextRemoveRpc,
  contextStartRpc,
  contextStatusRpc,
  type Explanation,
} from "../shared/context";
import { currentLocale, errorMessage, translate } from "../shared/i18n";
import type { ComposerContextValue } from "./host-contracts";
import { icon } from "./icons.web";
import { scrollChatBy } from "./message-jump.web";
import type { PopupPosition } from "./popover.web";
import { blockText, commentAnchorRange, commentBlock } from "./selection.web";

interface Binding {
  context: ComposerContextValue;
  scope: HTMLElement;
}

interface PassageHighlight {
  add(range: Range): void;
  clear(): void;
}
type HighlightWindow = typeof globalThis & {
  Highlight?: new (...ranges: Range[]) => PassageHighlight;
  CSS: typeof CSS & { highlights?: Map<string, unknown> };
};

const HIGHLIGHT = "psc-context";
const HIGHLIGHT_HOVER = "psc-context-hover";
const POLL_MS = 400;
const GIVE_UP_MS = 3 * 60_000;
/** How long the pointer may be off the passage and the card before a hover card closes. */
const HOVER_GRACE_MS = 280;
/**
 * A hover card opens only once the pointer has been nearly still over an underline for
 * HOVER_CALM_MS: slower than HOVER_CALM_SPEED, measured over the last HOVER_SPEED_WINDOW_MS. A
 * pointer on its way somewhere else (from the composer up to select text) moves faster than
 * that while it crosses an underline, so the card stays shut.
 */
const HOVER_CALM_MS = 200;
/** Pixels per millisecond. */
const HOVER_CALM_SPEED = 0.1;
const HOVER_SPEED_WINDOW_MS = 100;
const SCROLL = '[data-testid="agent-chat-scroll"]';
/** Room under the "Context ready" pill for Paseo's own controls at the bottom of the chat. */
const READY_BOTTOM_GAP = 104;

export interface ContextDeps {
  bindings(): Binding[];
  client(serverId: string): PluginClientContext | null;
  /**
   * Scrolls the chat to a cited message and flashes it, loading it first when it is further up
   * than what the chat has loaded; `onLoading` runs when that starts. False when not found.
   */
  reveal(
    context: ComposerContextValue,
    citation: Explanation["citations"][number],
    onLoading: () => void,
  ): Promise<boolean>;
  /** Opens Side Chat Plus with the passage and a question; null where there is none. */
  sideChat(
    context: ComposerContextValue,
    /** Runs once when the answer was unknown (the chat's labels had not arrived). */
    onResolved: () => void,
  ): ((quote: string, question: string) => Promise<void>) | null;
}

export interface Selected extends PopupPosition {
  anchors: Explanation["anchors"];
  quote: string;
}

/** "claude/claude-haiku-5-5" as "Haiku 5.5". */
export function modelName(model: string): string {
  const found = /claude-([a-z]+)-(\d+)(?:-(\d+))?/.exec(model);
  if (!found) return model.split("/").at(-1) ?? model;
  const name = found[1]!.charAt(0).toUpperCase() + found[1]!.slice(1);
  return `${name} ${found[2]}${found[3] ? `.${found[3]}` : ""}`;
}

export const CONTEXT_STYLES = `
::highlight(${HIGHLIGHT}) { text-decoration: underline dotted 1.5px; text-decoration-color: color-mix(in srgb, var(--psc-fg,#202024) 55%, transparent); text-underline-offset: 4px; }
::highlight(${HIGHLIGHT_HOVER}) { text-decoration: underline dotted 1.5px; text-decoration-color: var(--psc-fg,#202024); text-underline-offset: 4px; background: color-mix(in srgb, var(--psc-fg,#202024) 7%, transparent); }
.psc-context { position:fixed; z-index:2147483000; box-sizing:border-box; width:min(400px,calc(100vw - 24px)); max-height:min(420px,calc(100vh - 24px)); display:flex; flex-direction:column; overflow:hidden; padding:10px 12px 10px; color:var(--psc-fg,#202024); background:var(--psc-card,#fff); border:1px solid var(--psc-border,#8884); border-radius:10px; box-shadow:0 8px 24px #00000026; font:14px/1.5 system-ui,sans-serif; animation:psc-context-in 120ms ease-out; }
@keyframes psc-context-in { from { opacity:0; transform:translateY(-3px); } }
@media (prefers-reduced-motion: reduce) { .psc-context { animation:none; } }
.psc-context-header { flex:none; display:flex; align-items:center; gap:6px; margin-bottom:6px; color:var(--psc-muted,#6b6b70); font-size:12px; font-weight:500; letter-spacing:.01em; }
.psc-context-header svg { flex:none; }
.psc-context-title { flex:1; min-width:0; }
.psc-context button { cursor:pointer; font:inherit; color:inherit; }
.psc-context .psc-context-icon { display:flex; align-items:center; justify-content:center; width:22px; height:22px; padding:0; border:0; border-radius:6px; background:transparent; color:var(--psc-muted,#6b6b70); }
.psc-context .psc-context-icon:hover { color:var(--psc-fg,#202024); background:color-mix(in srgb,var(--psc-fg,#202024) 8%,transparent); }
/* Only the explanation scrolls: the footer line, which shows the loading status, stays in view. */
.psc-context-body { flex:0 1 auto; min-height:0; display:flex; flex-direction:column; }
.psc-context-lines { flex:0 1 auto; min-height:0; overflow:auto; overscroll-behavior:contain; margin:0; padding:0; list-style:none; display:flex; flex-direction:column; gap:6px; }
.psc-context-lines li { margin:0; text-wrap:pretty; }
.psc-context-lines code { font-family:ui-monospace,SFMono-Regular,Menlo,monospace; font-size:.9em; padding:0 3px; border-radius:4px; background:rgba(127,127,127,.16); overflow-wrap:anywhere; }
.psc-context[data-found=false] .psc-context-lines li { color:var(--psc-muted,#6b6b70); }
.psc-context .psc-cite { display:inline-flex; align-items:center; justify-content:center; min-width:17px; height:17px; margin:0 0 0 3px; padding:0 4px; box-sizing:border-box; border:0; border-radius:5px; vertical-align:1px; font:600 10.5px/1 system-ui,sans-serif; font-variant-numeric:tabular-nums; color:var(--psc-accent,#16794f); background:color-mix(in srgb,var(--psc-accent,#16794f) 14%,transparent); }
.psc-context .psc-cite:hover { color:var(--psc-accent-fg,#fff); background:var(--psc-accent,#16794f); }
.psc-context .psc-cite:focus-visible { outline:2px solid var(--psc-accent,#16794f); outline-offset:1px; }
.psc-context .psc-cite + .psc-cite { margin-left:2px; }
.psc-context-footer { flex:none; display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:8px; margin-top:10px; }
.psc-context-meta { min-width:0; color:var(--psc-muted,#6b6b70); font-size:12px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.psc-context .psc-context-action { display:inline-flex; align-items:center; gap:6px; flex:none; min-height:26px; padding:0 10px; border:1px solid var(--psc-border,#8885); border-radius:13px; background:transparent; font-size:13px; }
.psc-context .psc-context-action:hover { background:color-mix(in srgb,var(--psc-fg,#202024) 7%,transparent); }
.psc-context .psc-context-action:disabled { opacity:.5; cursor:default; }
.psc-context-note { flex:none; margin-top:8px; color:var(--psc-muted,#6b6b70); font-size:12px; }
.psc-context-note:empty { display:none; }
.psc-context-skeleton { display:flex; flex-direction:column; gap:8px; padding:2px 0 4px; }
.psc-context-skeleton span { display:block; height:10px; border-radius:5px; background:linear-gradient(90deg,color-mix(in srgb,var(--psc-fg,#202024) 7%,transparent) 0%,color-mix(in srgb,var(--psc-fg,#202024) 14%,transparent) 50%,color-mix(in srgb,var(--psc-fg,#202024) 7%,transparent) 100%); background-size:200% 100%; animation:psc-context-shimmer 1.2s linear infinite; }
.psc-context-skeleton span:nth-child(2) { width:86%; } .psc-context-skeleton span:nth-child(3) { width:64%; }
@keyframes psc-context-shimmer { from { background-position:100% 0; } to { background-position:-100% 0; } }
@media (prefers-reduced-motion: reduce) { .psc-context-skeleton span { animation:none; } }
.psc-context-lines[data-partial] li:last-child::after { content:""; display:inline-block; width:6px; height:1em; margin-left:2px; vertical-align:-2px; border-radius:1px; background:color-mix(in srgb,var(--psc-fg,#202024) 35%,transparent); animation:psc-context-caret 1s steps(2) infinite; }
@keyframes psc-context-caret { 50% { opacity:0; } }
@media (prefers-reduced-motion: reduce) { .psc-context-lines[data-partial] li:last-child::after { animation:none; } }
.psc-ready { position:fixed; z-index:2147483001; display:flex; align-items:center; gap:2px; padding:3px; box-sizing:border-box; color:var(--psc-fg,#202024); background:var(--psc-card,#fff); border:1px solid var(--psc-border,#8884); border-radius:999px; box-shadow:0 6px 18px #00000024; font:13px/1 system-ui,sans-serif; animation:psc-ready-in 160ms ease-out; }
.psc-ready[data-side=up] { animation-name:psc-ready-in-up; }
@keyframes psc-ready-in { from { opacity:0; transform:translateY(4px); } }
@keyframes psc-ready-in-up { from { opacity:0; transform:translateY(-4px); } }
@media (prefers-reduced-motion: reduce) { .psc-ready { animation:none; } }
.psc-ready button { display:inline-flex; align-items:center; justify-content:center; gap:6px; margin:0; border:0; background:transparent; color:inherit; font:inherit; cursor:pointer; }
.psc-ready .psc-ready-go { height:26px; padding:0 10px 0 8px; border-radius:999px; font-weight:500; }
.psc-ready .psc-ready-go svg { color:var(--psc-accent,#16794f); }
.psc-ready .psc-ready-close { width:26px; height:26px; padding:0; border-radius:999px; color:var(--psc-muted,#6b6b70); }
.psc-ready button:hover { background:color-mix(in srgb,var(--psc-fg,#202024) 8%,transparent); }
.psc-ready .psc-ready-close:hover { color:var(--psc-fg,#202024); }
.psc-ready button:focus-visible { outline:2px solid var(--psc-accent,#16794f); outline-offset:1px; }
`;

type CardState =
  /** `partial`: the answer's lines so far, while the model writes them. */
  | { kind: "loading"; startedAt: number; partial?: string[] }
  | { kind: "failed"; error: string }
  | { kind: "done"; explanation: Explanation };

const LIST_RETRY_MS = 3000;

/** A line of the answer as text, with `code` spans set as code and bold marks dropped. */
export function inlineNodes(text: string): (string | HTMLElement)[] {
  return text.split(/`([^`\n]+)`/).map((part, index) => {
    if (index % 2 === 0) return part.replace(/\*\*(.+?)\*\*/g, "$1");
    const code = document.createElement("code");
    code.textContent = part;
    return code;
  });
}

export function contextLayer(deps: ContextDeps) {
  const events = new AbortController();
  const api = globalThis as HighlightWindow;
  const highlight = api.Highlight && api.CSS.highlights ? new api.Highlight() : null;
  if (highlight) api.CSS.highlights?.set(HIGHLIGHT, highlight);
  const stores = new Map<string, { items: Explanation[]; loading: boolean }>();
  const rangeCache = new Map<string, { scope: HTMLElement; ranges: Range[] }>();
  let frame = 0;
  /** Passages drawn in the last frame, for hover. */
  let drawn: { binding: Binding; explanation: Explanation; ranges: Range[] }[] = [];
  let card: {
    element: HTMLElement;
    owner: Binding["context"]["textSource"];
    explanationId: string | null;
    hover: boolean;
    anchor(): DOMRect | null;
    scope: HTMLElement;
    close(): void;
    render(state: CardState): void;
  } | null = null;
  let leaveTimer = 0;

  const keyOf = (context: Pick<ComposerContextValue, "serverId" | "agentId">) =>
    `${context.serverId}:${context.agentId}`;

  function load(context: ComposerContextValue) {
    const key = keyOf(context);
    if (stores.has(key)) return;
    const client = deps.client(context.serverId);
    if (!client) return;
    const store = { items: [] as Explanation[], loading: true };
    stores.set(key, store);
    fetchList(context, client, store);
  }

  function fetchList(
    context: ComposerContextValue,
    client: NonNullable<ReturnType<ContextDeps["client"]>>,
    store: { items: Explanation[]; loading: boolean },
  ) {
    store.loading = true;
    void client
      .rpc(contextListRpc, { agentId: context.agentId })
      .then(({ items }) => {
        // Answers that arrived meanwhile stay.
        const known = new Set(store.items.map((item) => item.id));
        store.items = [...items.filter((item) => !known.has(item.id)), ...store.items];
        schedule();
      })
      .catch((error: unknown) => {
        console.warn("[smooth-chat] context list", error);
        // The plugin may still be connecting right after a reload: ask again in a moment.
        setTimeout(() => {
          if (!events.signal.aborted && stores.get(keyOf(context)) === store)
            fetchList(context, client, store);
        }, LIST_RETRY_MS);
      })
      .finally(() => {
        store.loading = false;
      });
  }

  function ranges(binding: Binding, explanation: Explanation): Range[] {
    if (
      !explanation.anchors.length ||
      explanation.anchors.some((anchor) => {
        const blocks = commentBlock(binding.scope, anchor.blockId);
        return (
          blocks.length !== 1 ||
          blockText(blocks[0]).slice(anchor.start, anchor.end) !== anchor.text
        );
      })
    )
      return [];
    const cached = rangeCache.get(explanation.id);
    if (
      cached?.scope === binding.scope &&
      cached.ranges.length === explanation.anchors.length &&
      cached.ranges.every(
        (range, index) =>
          range.startContainer.isConnected &&
          range.endContainer.isConnected &&
          range.toString() === explanation.anchors[index]!.text,
      )
    )
      return cached.ranges;
    const found = explanation.anchors
      .map((anchor) => commentAnchorRange(binding.scope, anchor))
      .filter((range): range is Range => range !== null);
    rangeCache.set(explanation.id, { scope: binding.scope, ranges: found });
    return found;
  }

  function update() {
    frame = 0;
    const next: typeof drawn = [];
    highlight?.clear();
    for (const binding of deps.bindings()) {
      if (!binding.context.agentId || !deps.client(binding.context.serverId)) continue;
      load(binding.context);
      for (const explanation of stores.get(keyOf(binding.context))?.items ?? []) {
        if (!explanation.found) continue;
        const found = ranges(binding, explanation);
        if (!found.length) continue;
        for (const range of found) highlight?.add(range);
        next.push({ binding, explanation, ranges: found });
      }
    }
    drawn = next;
    followReady();
    if (card) {
      const box = card.anchor();
      if (box) place(card.element, box);
      else if (card.hover) closeCard();
      else dock(card.element, card.scope);
    }
  }

  function schedule() {
    if (!frame) frame = requestAnimationFrame(update);
  }

  function place(element: HTMLElement, box: Pick<DOMRect, "left" | "top" | "bottom">) {
    const bounds = element.getBoundingClientRect();
    element.style.left = `${Math.max(12, Math.min(box.left, innerWidth - bounds.width - 12))}px`;
    const below = box.bottom + 6;
    const top = below + bounds.height <= innerHeight - 12 ? below : box.top - bounds.height - 6;
    element.style.top = `${Math.max(12, Math.min(top, innerHeight - bounds.height - 12))}px`;
  }

  /**
   * A pinned card whose passage left the screen (after a citation jump) waits in the chat's
   * lower right corner, off the middle where the jump puts the cited message.
   */
  function dock(element: HTMLElement, scope: HTMLElement) {
    const area = (
      scope.querySelector('[data-testid="agent-chat-scroll"]') ?? scope
    ).getBoundingClientRect();
    const bounds = element.getBoundingClientRect();
    element.style.left = `${Math.max(12, area.right - bounds.width - 16)}px`;
    element.style.top = `${Math.max(12, Math.min(area.bottom, innerHeight) - bounds.height - 16)}px`;
  }

  /** The last line box of the passage, where the card hangs. */
  function lastRect(found: Range[]): DOMRect | null {
    const rects = found
      .flatMap((range) => Array.from(range.getClientRects()))
      .filter((rect) => rect.width > 0 && rect.height > 0);
    const last = rects.at(-1);
    if (!last || last.bottom < 0 || last.top > innerHeight) return null;
    const first = rects[0]!;
    return new DOMRect(first.left, last.top, last.right - first.left, last.height);
  }

  /** True when the passage's text is what shows at (x, y), not the composer or a panel over it. */
  function topmost(range: Range, x: number, y: number): boolean {
    const top = document.elementFromPoint(x, y);
    const node = range.commonAncestorContainer;
    const holder = node instanceof Element ? node : node.parentElement;
    return !!top && !!holder && (holder.contains(top) || top.contains(holder));
  }

  /** The passage's last line box when it shows in the chat, uncovered; null otherwise. */
  function shownRect(found: Range[]): DOMRect | null {
    const box = lastRect(found);
    const range = found.at(-1);
    if (!box || !range) return null;
    const x = box.right - Math.min(8, box.width / 2);
    const y = box.top + box.height / 2;
    return topmost(range, x, y) ? box : null;
  }

  function cancelLeave() {
    clearTimeout(leaveTimer);
    leaveTimer = 0;
  }

  function closeCard() {
    clearTimeout(leaveTimer);
    card?.close();
    card = null;
    api.CSS.highlights?.delete(HIGHLIGHT_HOVER);
  }

  function setHoverHighlight(found: Range[] | null) {
    if (!api.Highlight || !api.CSS.highlights) return;
    if (found?.length) api.CSS.highlights.set(HIGHLIGHT_HOVER, new api.Highlight(...found));
    else api.CSS.highlights.delete(HIGHLIGHT_HOVER);
  }

  function openCard(
    binding: Binding,
    options: {
      quote: string;
      state: CardState;
      hover: boolean;
      anchor(): DOMRect | null;
      fallback: Pick<DOMRect, "left" | "top" | "bottom">;
      retry?(): void;
    },
  ) {
    closeCard();
    const { context } = binding;
    const element = document.createElement("section");
    element.className = "psc-context";
    element.dataset.pscDecoration = "";
    element.setAttribute("role", "dialog");
    element.setAttribute("aria-label", translate("contextTitle"));
    const local = new AbortController();
    let closed = false;
    const header = document.createElement("div");
    header.className = "psc-context-header";
    const title = document.createElement("span");
    title.className = "psc-context-title";
    title.textContent = translate("contextTitle");
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "psc-context-icon";
    remove.title = translate("contextRemove");
    remove.setAttribute("aria-label", translate("contextRemove"));
    remove.append(icon("trash", 14));
    const dismiss = document.createElement("button");
    dismiss.type = "button";
    dismiss.className = "psc-context-icon";
    dismiss.title = translate("close");
    dismiss.setAttribute("aria-label", translate("close"));
    dismiss.append(icon("x", 14));
    header.append(icon("sparkles", 13), title, remove, dismiss);
    const body = document.createElement("div");
    body.className = "psc-context-body";
    const note = document.createElement("div");
    note.className = "psc-context-note";
    note.setAttribute("role", "status");
    element.append(header, body, note);
    dismiss.addEventListener("click", () => closeCard(), {
      signal: local.signal,
    });

    let current: Explanation | null = null;
    remove.addEventListener(
      "click",
      () => {
        if (!current) return;
        const target = current;
        const store = stores.get(keyOf(context));
        if (store) store.items = store.items.filter((item) => item.id !== target.id);
        rangeCache.delete(target.id);
        closeCard();
        schedule();
        void deps
          .client(context.serverId)
          ?.rpc(contextRemoveRpc, { agentId: target.agentId, id: target.id })
          .catch((error: unknown) => console.warn("[smooth-chat] context remove", error));
      },
      { signal: local.signal },
    );

    let tick = 0;
    const render = (state: CardState) => {
      if (closed) return;
      clearInterval(tick);
      note.textContent = "";
      element.removeAttribute("data-found");
      remove.hidden = !(state.kind === "done" && state.explanation.found);
      current = state.kind === "done" ? state.explanation : null;
      if (state.kind === "loading") {
        const skeleton = document.createElement("div");
        skeleton.className = "psc-context-skeleton";
        skeleton.setAttribute("aria-hidden", "true");
        skeleton.append(...[0, 1, 2].map(() => document.createElement("span")));
        const meta = document.createElement("div");
        meta.className = "psc-context-meta";
        const show = () => {
          const seconds = Math.round((Date.now() - state.startedAt) / 1000);
          meta.textContent =
            seconds >= 2
              ? translate("contextReadingFor", { seconds })
              : translate("contextReading");
        };
        if (state.partial?.length) {
          const list = document.createElement("ul");
          list.className = "psc-context-lines";
          list.dataset.partial = "";
          for (const line of state.partial) {
            const item = document.createElement("li");
            item.append(...inlineNodes(line));
            list.append(item);
          }
          const footer = document.createElement("div");
          footer.className = "psc-context-footer";
          meta.textContent = translate("contextWriting");
          footer.append(meta);
          body.replaceChildren(list, footer);
        } else {
          show();
          tick = window.setInterval(show, 1000);
          body.replaceChildren(skeleton, meta);
        }
      } else if (state.kind === "failed") {
        const message = document.createElement("div");
        message.setAttribute("role", "alert");
        message.textContent = translate("contextFailed", {
          error: state.error,
        });
        const footer = document.createElement("div");
        footer.className = "psc-context-footer";
        const retry = document.createElement("button");
        retry.type = "button";
        retry.className = "psc-context-action";
        retry.textContent = translate("contextRetry");
        retry.addEventListener("click", () => options.retry?.(), {
          signal: local.signal,
        });
        footer.append(document.createElement("span"), retry);
        body.replaceChildren(message, ...(options.retry ? [footer] : []));
      } else {
        const { explanation } = state;
        element.dataset.found = String(explanation.found);
        const list = document.createElement("ul");
        list.className = "psc-context-lines";
        const meta = document.createElement("span");
        meta.className = "psc-context-meta";
        let metaText = "";
        let jumping = false;
        for (const line of explanation.lines) {
          const item = document.createElement("li");
          item.append(...inlineNodes(line.text));
          for (const number of line.cites) {
            const citation = explanation.citations[number - 1];
            if (!citation) continue;
            const chip = document.createElement("button");
            chip.type = "button";
            chip.className = "psc-cite";
            chip.textContent = String(number);
            const who = translate(
              citation.role === "user" ? "contextYourMessage" : "contextAgentMessage",
            );
            chip.title = citation.needle ? `${who}: “${citation.needle}…”` : who;
            chip.setAttribute("aria-label", translate("contextGoTo", { number, who }));
            chip.addEventListener(
              "click",
              () => {
                if (jumping) return;
                jumping = true;
                note.textContent = "";
                // While the message loads, the footer line says so.
                deps
                  .reveal(context, citation, () => {
                    meta.textContent = translate("contextLoadingMessage");
                  })
                  .catch(() => false)
                  .then((shown) => {
                    jumping = false;
                    meta.textContent = metaText;
                    if (!shown && !closed) note.textContent = translate("contextJumpFailed");
                  });
              },
              { signal: local.signal },
            );
            item.append(chip);
          }
          list.append(item);
        }
        const footer = document.createElement("div");
        footer.className = "psc-context-footer";
        if (explanation.found) {
          const vars = {
            model: modelName(explanation.model),
            seconds: Math.max(1, Math.round(explanation.elapsedMs / 1000)),
          };
          metaText = translate("contextMeta", vars);
          meta.textContent = metaText;
          meta.title = translate("contextMetaHint", vars);
        }
        footer.append(meta);
        const ask = deps.sideChat(context, () => {
          if (!closed && current) render({ kind: "done", explanation: current });
        });
        if (ask && explanation.found) {
          const go = document.createElement("button");
          go.type = "button";
          go.className = "psc-context-action";
          go.append(icon("message-circle-question", 14), translate("contextSideChat"));
          go.addEventListener(
            "click",
            () => {
              go.disabled = true;
              const question = `${translate("contextSideChatQuestion")}\n\n${explanation.lines
                .map((line) => `- ${line.text}`)
                .join("\n")}`;
              ask(explanation.quote, question).then(
                () => closeCard(),
                (error: unknown) => {
                  go.disabled = false;
                  note.textContent = translate("askFailed", {
                    error: errorMessage(error),
                  });
                },
              );
            },
            { signal: local.signal },
          );
          footer.append(go);
        }
        body.replaceChildren(list, footer);
      }
      const box = options.anchor();
      if (box) place(element, box);
      else if (state.kind === "loading" || options.hover) place(element, options.fallback);
      else dock(element, binding.scope);
    };

    document.body.append(element);
    // Escape and a click elsewhere close it; a hover card also closes when the pointer leaves.
    document.addEventListener(
      "keydown",
      (event) => {
        if (event.key === "Escape" && !event.defaultPrevented) closeCard();
      },
      { signal: local.signal },
    );
    document.addEventListener(
      "pointerdown",
      (event) => {
        if (!element.contains(event.target as Node)) closeCard();
      },
      { capture: true, signal: local.signal },
    );
    element.addEventListener("pointerenter", cancelLeave, {
      signal: local.signal,
    });
    card = {
      element,
      owner: context.textSource,
      explanationId: options.state.kind === "done" ? options.state.explanation.id : null,
      hover: options.hover,
      anchor: options.anchor,
      scope: binding.scope,
      close: () => {
        if (closed) return;
        closed = true;
        clearInterval(tick);
        local.abort();
        element.remove();
      },
      render: (state) => {
        if (card?.element === element && state.kind === "done")
          card.explanationId = state.explanation.id;
        render(state);
      },
    };
    render(options.state);
  }

  /**
   * A run that ended while its passage was out of sight (an answer, "nothing found" or a
   * failure): a pill on the chat's edge, on the side where the passage is, points to it. A click
   * scrolls there; once the passage shows, the pill goes and the card opens beside it. Only the
   * latest run waits.
   */
  let ready: {
    key: string;
    quote: string;
    state: Exclude<CardState, { kind: "loading" }>;
    /** The passage's ranges, found again if the chat drew it anew. */
    ranges(): Range[];
    retry?: () => void;
    side: "up" | "down";
    element: HTMLElement | null;
    scroll: HTMLElement | null;
  } | null = null;

  function clearReady() {
    ready?.element?.remove();
    ready = null;
  }

  function waitReady(next: Omit<NonNullable<typeof ready>, "element" | "scroll">) {
    clearReady();
    ready = { ...next, element: null, scroll: null };
    schedule();
  }

  /** Each frame: open the card once the passage shows, or keep the pill on the right edge. */
  function followReady() {
    if (!ready) return;
    const binding = deps.bindings().find((each) => keyOf(each.context) === ready!.key);
    const scroll = binding?.scope.querySelector<HTMLElement>(SCROLL) ?? null;
    const area = scroll?.getBoundingClientRect();
    if (!binding || !scroll || !area || area.width === 0) {
      if (ready.element) ready.element.style.visibility = "hidden";
      return;
    }
    const found = ready.ranges();
    if (found.length) {
      const box = shownRect(found);
      if (box && box.top >= area.top && box.bottom <= area.bottom) {
        const { quote, state, ranges: passage, retry } = ready;
        clearReady();
        openCard(binding, {
          quote,
          state,
          hover: false,
          anchor: () => lastRect(passage()),
          fallback: box,
          retry,
        });
        setHoverHighlight(found);
        return;
      }
      const first = found[0]?.getBoundingClientRect();
      if (first && first.height > 0)
        ready.side = first.bottom < area.top + area.height / 2 ? "up" : "down";
    }
    ready.scroll = scroll;
    const element = ready.element ?? readyPill();
    element.dataset.side = ready.side;
    element.style.visibility = "";
    const arrow = element.querySelector<HTMLElement>(".psc-ready-arrow");
    if (arrow) arrow.replaceChildren(icon(ready.side === "up" ? "arrow-up" : "arrow-down", 14));
    const pill = element.getBoundingClientRect();
    const left = area.left + (area.width - pill.width) / 2;
    const top =
      ready.side === "up"
        ? Math.max(area.top, 0) + 12
        : Math.min(area.bottom, innerHeight) - pill.height - READY_BOTTOM_GAP;
    element.style.left = `${Math.round(left)}px`;
    element.style.top = `${Math.round(top)}px`;
  }

  function readyPill(): HTMLElement {
    const element = document.createElement("div");
    element.className = "psc-ready";
    element.dataset.pscDecoration = "";
    element.setAttribute("role", "status");
    const go = document.createElement("button");
    go.type = "button";
    go.className = "psc-ready-go";
    go.title = translate("contextReadyHint");
    const arrow = document.createElement("span");
    arrow.className = "psc-ready-arrow";
    arrow.style.display = "inline-flex";
    go.append(
      arrow,
      translate(ready!.state.kind === "failed" ? "contextReadyFailed" : "contextReady"),
    );
    go.addEventListener("click", () => {
      const current = ready;
      if (!current?.scroll) return;
      const found = current.ranges();
      const area = current.scroll.getBoundingClientRect();
      const box = lastRect(found);
      const first = found[0]?.getBoundingClientRect();
      // The passage's first line a third of the way down; one screen toward it when unknown.
      const top = first?.height
        ? first.top - area.top - area.height / 3
        : box
          ? box.top - area.top - area.height / 3
          : (current.side === "up" ? -1 : 1) * area.height * 0.8;
      scrollChatBy(current.scroll, top, true);
    });
    const close = document.createElement("button");
    close.type = "button";
    close.className = "psc-ready-close";
    close.title = translate("close");
    close.setAttribute("aria-label", translate("close"));
    close.append(icon("x", 14));
    close.addEventListener("click", clearReady);
    element.append(go, close);
    document.body.append(element);
    ready!.element = element;
    return element;
  }

  /** Starts a run on the host and follows it; the answer joins the chat's underlines. */
  async function run(
    context: ComposerContextValue,
    selected: Selected,
    onState: (state: CardState) => void,
  ) {
    const client = deps.client(context.serverId);
    const startedAt = Date.now();
    let shownPartial = "[]";
    onState({ kind: "loading", startedAt });
    try {
      if (!client) throw new Error(translate("conversationChanged"));
      const started = await client.rpc(contextStartRpc, {
        agentId: context.agentId,
        quote: selected.quote.slice(0, 4000),
        anchors: selected.anchors,
        locale: currentLocale(),
      });
      if (!started.ok) throw new Error(started.detail);
      while (Date.now() - startedAt < GIVE_UP_MS) {
        await new Promise((resolve) => setTimeout(resolve, POLL_MS));
        if (events.signal.aborted) return;
        const status = await client.rpc(contextStatusRpc, {
          jobId: started.jobId,
        });
        if (status.state === "running") {
          const partial = JSON.stringify(status.partial ?? []);
          if (status.partial?.length && partial !== shownPartial) {
            shownPartial = partial;
            onState({ kind: "loading", startedAt, partial: status.partial });
          }
          continue;
        }
        if (status.state === "failed") throw new Error(status.detail);
        const { explanation } = status;
        if (explanation.found) {
          load(context);
          const store = stores.get(keyOf(context))!;
          store.items = [...store.items.filter((item) => item.id !== explanation.id), explanation];
          schedule();
        }
        onState({ kind: "done", explanation });
        return;
      }
      throw new Error(translate("contextTimedOut"));
    } catch (error) {
      onState({ kind: "failed", error: errorMessage(error) });
    }
  }

  /** The selection bar's Context button: the card opens at once and fills when the host answers. */
  function explain(context: ComposerContextValue, selected: Selected) {
    const binding = deps.bindings().find((each) => each.context.textSource === context.textSource);
    if (!binding) return;
    window.getSelection()?.removeAllRanges();
    clearReady();
    const fallback = {
      left: selected.left,
      top: selected.above,
      bottom: selected.top,
    };
    let liveRanges: Range[] = selected.anchors
      .map((anchor) => commentAnchorRange(binding.scope, anchor))
      .filter((range): range is Range => range !== null);
    setHoverHighlight(liveRanges);
    const anchor = () => {
      if (!liveRanges.every((range) => range.startContainer.isConnected))
        liveRanges = selected.anchors
          .map((each) => commentAnchorRange(binding.scope, each))
          .filter((range): range is Range => range !== null);
      return lastRect(liveRanges);
    };
    let owner: HTMLElement | null = null;
    const start = () => {
      openCard(binding, {
        quote: selected.quote,
        state: { kind: "loading", startedAt: Date.now() },
        hover: false,
        anchor,
        fallback,
        retry: start,
      });
      setHoverHighlight(liveRanges);
      const mine = card;
      owner = mine?.element ?? null;
      void run(context, selected, (state) => {
        // The run goes on whatever happens to its card: a click elsewhere, a scroll, a new chat.
        const live = card !== null && card === mine && card.element === owner;
        if (state.kind === "loading") {
          if (live) card!.render(state);
          return;
        }
        const scroll = binding.scope.querySelector<HTMLElement>(SCROLL);
        const area = scroll?.getBoundingClientRect();
        anchor(); // Finds the passage again if the chat drew it anew.
        const box = shownRect(liveRanges);
        const inSight = box && area && box.top >= area.top && box.bottom <= area.bottom;
        if (live && inSight) return card!.render(state);
        if (live) closeCard();
        if (inSight) {
          // The card was closed meanwhile and the passage still shows: it opens there again.
          openCard(binding, {
            quote: selected.quote,
            state,
            hover: false,
            anchor,
            fallback: box,
            retry: start,
          });
          setHoverHighlight(liveRanges);
          return;
        }
        const first = liveRanges[0]?.getBoundingClientRect();
        const side =
          first && area && first.height > 0 && first.bottom < area.top + area.height / 2
            ? "up"
            : first && first.height > 0
              ? "down"
              : "up";
        waitReady({
          key: keyOf(context),
          quote: selected.quote,
          state,
          ranges: () => {
            anchor();
            return liveRanges;
          },
          retry: start,
          side,
        });
      });
    };
    start();
  }

  /** The stored passage under the pointer, if any. */
  function hit(x: number, y: number) {
    for (const entry of drawn)
      for (const range of entry.ranges)
        for (const rect of Array.from(range.getClientRects()))
          if (
            x >= rect.left - 1 &&
            x <= rect.right + 1 &&
            y >= rect.top - 1 &&
            y <= rect.bottom + 3 &&
            // An underline scrolled under the composer stays still.
            topmost(
              range,
              Math.min(Math.max(x, rect.left), rect.right),
              Math.min(Math.max(y, rect.top), rect.bottom),
            )
          )
            return entry;
    return null;
  }

  let pointerFrame = 0;
  let pointer = { x: 0, y: 0 };
  let buttons = 0;
  /** Recent pointer positions, for its speed. */
  let samples: { x: number; y: number; t: number }[] = [];
  /** Since when the pointer has moved slower than HOVER_CALM_SPEED. */
  let calmSince = 0;
  let dwell: { id: string; timer: number } | null = null;
  const cancelDwell = () => {
    if (dwell) clearTimeout(dwell.timer);
    dwell = null;
  };
  const selecting = () => {
    const selection = window.getSelection();
    return buttons !== 0 || (!!selection && !selection.isCollapsed);
  };

  /** Records a pointer position; a fast move restarts the calm period. */
  function sample(x: number, y: number, t: number) {
    const previous = samples.at(-1);
    samples = samples.filter((each) => t - each.t <= HOVER_SPEED_WINDOW_MS);
    samples.push({ x, y, t });
    // The path over the window; after a rest, the step from the last known position.
    const from = samples.length > 1 ? samples[0]! : previous;
    if (!from) return;
    let path = 0;
    const points = samples.length > 1 ? samples : [from, { x, y, t }];
    for (let index = 1; index < points.length; index += 1)
      path += Math.hypot(
        points[index]!.x - points[index - 1]!.x,
        points[index]!.y - points[index - 1]!.y,
      );
    const span = Math.max(16, t - points[0]!.t);
    if (path / span >= HOVER_CALM_SPEED) calmSince = t;
  }

  function openHover(entry: (typeof drawn)[number]) {
    const { binding, explanation } = entry;
    openCard(binding, {
      quote: explanation.quote,
      state: { kind: "done", explanation },
      hover: true,
      anchor: () => lastRect(ranges(binding, explanation)),
      fallback: lastRect(entry.ranges) ?? new DOMRect(pointer.x, pointer.y, 0, 0),
    });
    setHoverHighlight(entry.ranges);
  }

  document.addEventListener(
    "pointerdown",
    (event) => {
      buttons = event.buttons;
      cancelDwell();
    },
    { capture: true, passive: true, signal: events.signal },
  );
  document.addEventListener(
    "pointerup",
    (event) => {
      buttons = event.buttons;
    },
    { capture: true, passive: true, signal: events.signal },
  );
  document.addEventListener(
    "pointermove",
    (event) => {
      if (event.pointerType === "touch") return;
      pointer = { x: event.clientX, y: event.clientY };
      buttons = event.buttons;
      sample(event.clientX, event.clientY, event.timeStamp);
      if (pointerFrame) return;
      pointerFrame = requestAnimationFrame(() => {
        pointerFrame = 0;
        const target = document.elementFromPoint(pointer.x, pointer.y);
        if (card?.element.contains(target)) {
          cancelLeave();
          cancelDwell();
          return;
        }
        // No hover card while a button is held or text is being selected.
        if (selecting()) return cancelDwell();
        const entry = hit(pointer.x, pointer.y);
        if (entry) {
          cancelLeave();
          if (card?.explanationId === entry.explanation.id) return cancelDwell();
          if (card && !card.hover) return;
          // Opens HOVER_CALM_MS after the pointer slowed down; each fast move puts it off.
          const id = entry.explanation.id;
          const check = () => {
            if (dwell?.id !== id) return;
            const left = calmSince + HOVER_CALM_MS - performance.now();
            if (left > 0) {
              dwell.timer = window.setTimeout(check, left);
              return;
            }
            dwell = null;
            if (selecting() || (card && !card.hover)) return;
            const still = hit(pointer.x, pointer.y);
            if (still?.explanation.id === id) openHover(still);
          };
          if (dwell?.id === id) return;
          cancelDwell();
          dwell = { id, timer: 0 };
          check();
          return;
        }
        cancelDwell();
        if (card?.hover && !leaveTimer) {
          leaveTimer = window.setTimeout(() => {
            leaveTimer = 0;
            if (card?.hover) closeCard();
          }, HOVER_GRACE_MS);
        }
      });
    },
    { passive: true, signal: events.signal },
  );
  // A click on an underlined passage pins its card, so it stays while the pointer moves away.
  document.addEventListener(
    "click",
    (event) => {
      const selection = window.getSelection();
      if (selection && !selection.isCollapsed) return;
      const entry = hit(event.clientX, event.clientY);
      if (!entry) return;
      cancelDwell();
      if (card?.explanationId === entry.explanation.id) {
        card.hover = false;
        cancelLeave();
        return;
      }
      const { binding, explanation } = entry;
      openCard(binding, {
        quote: explanation.quote,
        state: { kind: "done", explanation },
        hover: false,
        anchor: () => lastRect(ranges(binding, explanation)),
        fallback: new DOMRect(event.clientX, event.clientY, 0, 0),
      });
      setHoverHighlight(entry.ranges);
    },
    { capture: true, signal: events.signal },
  );

  const observer = new MutationObserver((mutations) => {
    if (
      mutations.some((mutation) => {
        const target =
          mutation.target instanceof Element ? mutation.target : mutation.target.parentElement;
        return !target?.closest("[data-psc-decoration],.psc-popup,.psc-selection-group");
      })
    )
      schedule();
  });
  observer.observe(document.body, {
    childList: true,
    subtree: true,
    characterData: true,
  });
  document.addEventListener("scroll", schedule, {
    capture: true,
    signal: events.signal,
  });
  window.addEventListener("resize", schedule, { signal: events.signal });
  schedule();

  return {
    explain,
    schedule,
    dispose() {
      events.abort();
      observer.disconnect();
      cancelAnimationFrame(frame);
      cancelAnimationFrame(pointerFrame);
      cancelDwell();
      clearReady();
      closeCard();
      if (highlight && api.CSS.highlights?.get(HIGHLIGHT) === highlight)
        api.CSS.highlights.delete(HIGHLIGHT);
      api.CSS.highlights?.delete(HIGHLIGHT_HOVER);
    },
  };
}
