// Jumps a chat to a cited message, loading it first when it is further up than what the chat
// has loaded, and leaves a "Back" pill that returns the chat to where it was before the jump.
import { translate } from "../shared/i18n";

export interface TimelineItem {
  id: string;
  kind: string;
  seq: number;
}

export interface LoadedTimeline {
  epoch: string;
  /** In seq order. */
  items: TimelineItem[];
  /** The seq ranges the chat holds, inclusive; null when the build does not say. */
  ranges: (readonly [number, number])[] | null;
}

/** Paseo's loaded timeline for a chat, and its chat outline fetch (`host-contracts.ts`). */
export interface TimelineAccess {
  /** Null before the chat has synced. */
  items(serverId: string, agentId: string): LoadedTimeline | null;
  /** Loads the timeline around `seq` next to what is loaded. */
  loadAround(serverId: string, agentId: string, epoch: string, seq: number): Promise<void>;
}

export interface JumpTarget {
  serverId: string;
  agentId: string;
  /** The message's timeline seq (`m<seq>` in Context); null when unknown. */
  seq: number | null;
  role: "user" | "assistant";
  /** Plain text the message shows, to land on the right paragraph. */
  needle: string;
  /** How many later messages show the same needle, for the search without a timeline. */
  fromEnd: number;
}

const SCROLL = '[data-testid="agent-chat-scroll"]';
const ROW = "[data-history-row-id]";
/** How long a loaded window may take to show up in the chat. */
const RENDER_WAIT_MS = 6000;
/** Without the timeline, how many times the chat is scrolled to its top to load more. */
const CLIMB_STEPS = 40;
const CLIMB_WAIT_MS = 700;

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function rowFor(scroll: HTMLElement, id: string): HTMLElement | null {
  return scroll.querySelector<HTMLElement>(`[data-history-row-id="${CSS.escape(id)}"]`);
}

/** Drawn on screen: text in a folded comment chip is in the page but has no box. */
function shown(element: HTMLElement): boolean {
  return element.getClientRects().length > 0;
}

/** The first shown element under `root` whose own text shows the needle. */
function textHit(root: HTMLElement, needle: string): HTMLElement | null {
  if (!needle) return null;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const parent = node.parentElement;
    if (parent && node.textContent?.includes(needle) && shown(parent)) return parent;
  }
  return null;
}

/**
 * The items that show the message, in order: for a sent message its own item; for the agent,
 * its turn's replies from that seq on, since Paseo folds a short reply between tool calls into
 * their group and draws no row for it.
 */
export function citedItemIds(
  items: readonly TimelineItem[],
  target: Pick<JumpTarget, "seq" | "role">,
): string[] {
  const seq = target.seq;
  if (seq === null) return [];
  const start = items.findIndex((item) => item.seq >= seq);
  if (start < 0 || (target.role === "user" && items[start]!.seq !== seq)) return [];
  const ids: string[] = [];
  for (const item of items.slice(start)) {
    if (target.role === "user") {
      if (item.seq !== seq) break;
      ids.push(item.id);
    } else if (item.kind === "user_message") break;
    else if (item.kind === "assistant_message") ids.push(item.id);
  }
  return ids;
}

/**
 * Whether the chat holds `seq`. Loading a cited part merges it apart from the rest, so a seq
 * between two loaded parts is still missing; a needle found elsewhere may be another message
 * quoting the same words.
 */
export function holdsSeq(loaded: Pick<LoadedTimeline, "items" | "ranges">, seq: number): boolean {
  if (loaded.ranges) return loaded.ranges.some(([start, end]) => seq >= start && seq <= end);
  return loaded.items.some((item) => item.seq === seq);
}

function messageRows(scroll: HTMLElement, items: TimelineItem[], target: JumpTarget) {
  return citedItemIds(items, target).flatMap((id) => rowFor(scroll, id) ?? []);
}

/** The `fromEnd`-th last element of the chat that shows the needle. */
function searchNeedle(scroll: HTMLElement, needle: string, fromEnd: number): HTMLElement | null {
  if (!needle) return null;
  const hits: HTMLElement[] = [];
  const walker = document.createTreeWalker(scroll, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const parent = node.parentElement;
    if (parent && node.textContent?.includes(needle) && hits.at(-1) !== parent && shown(parent))
      hits.push(parent);
  }
  return hits.length ? hits[Math.max(0, hits.length - 1 - (fromEnd % hits.length))]! : null;
}

function locate(
  scroll: HTMLElement,
  target: JumpTarget,
  timeline: TimelineAccess | undefined,
): HTMLElement | null {
  const loaded = timeline?.items(target.serverId, target.agentId);
  if (loaded && target.seq !== null) {
    if (!holdsSeq(loaded, target.seq)) return null;
    const rows = messageRows(scroll, loaded.items, target);
    for (const row of rows) {
      const hit = textHit(row, target.needle);
      if (hit) return hit;
    }
    const row = rows.find(shown);
    if (row) return row;
    // The cited seq is loaded but shows no row of its own: the needle decides.
    return searchNeedle(scroll, target.needle, target.fromEnd);
  }
  return searchNeedle(scroll, target.needle, target.fromEnd);
}

async function until<T>(find: () => T | null, ms: number): Promise<T | null> {
  const end = Date.now() + ms;
  for (;;) {
    const found = find();
    if (found || Date.now() >= end) return found;
    await wait(150);
  }
}

/**
 * Paseo keeps a chat pinned to its end while replies arrive, and lets go only when the user
 * scrolled up in the last 100 ms (a wheel, a key or the scrollbar). A scroll made here counts
 * as the user's only with that sign, or the next reply pulls the chat back down.
 */
function scrollAsUser(scroll: HTMLElement, move: () => void) {
  scroll.dispatchEvent(new WheelEvent("wheel", { deltaY: -1, bubbles: true }));
  move();
}

/** Scrolls the chat by `top` pixels as the user would, so Paseo does not pull it back down. */
export function scrollChatBy(scroll: HTMLElement, top: number, smooth: boolean) {
  scrollAsUser(scroll, () => scroll.scrollBy({ top, behavior: smooth ? "smooth" : "auto" }));
}

/** Without Paseo's timeline: scroll to the top so the chat loads older entries, until found. */
async function climb(scroll: HTMLElement, find: () => HTMLElement | null) {
  let still = 0;
  let height = scroll.scrollHeight;
  for (let step = 0; step < CLIMB_STEPS && scroll.isConnected; step += 1) {
    scrollAsUser(scroll, () => (scroll.scrollTop = 0));
    await wait(CLIMB_WAIT_MS);
    const found = find();
    if (found) return found;
    still = scroll.scrollHeight === height ? still + 1 : 0;
    height = scroll.scrollHeight;
    if (still >= 3) return null;
  }
  return null;
}

/** Waits until the chat's height stops changing: Paseo lays out and re-anchors a loaded part. */
async function settle(scroll: HTMLElement) {
  let height = -1;
  for (let still = 0, step = 0; still < 3 && step < 30; step += 1) {
    still = scroll.scrollHeight === height ? still + 1 : 0;
    height = scroll.scrollHeight;
    await wait(100);
  }
}

/** Room above a message brought into view, so its first line is not under the chat's edge. */
const LAND_MARGIN = 16;

/** The element whose top lands at the top: a sent message's whole bubble. */
function landing(hit: HTMLElement, role: JumpTarget["role"]): HTMLElement {
  return role === "user" ? (hit.closest<HTMLElement>('[data-testid="user-message"]') ?? hit) : hit;
}

function inView(scroll: HTMLElement, element: HTMLElement): boolean {
  const view = scroll.getBoundingClientRect();
  const box = element.getBoundingClientRect();
  return box.height > 0 && box.top >= view.top && box.top < view.bottom - 40;
}

function scrollTo(scroll: HTMLElement, element: HTMLElement, smooth: boolean) {
  const top =
    element.getBoundingClientRect().top - scroll.getBoundingClientRect().top - LAND_MARGIN;
  scrollAsUser(scroll, () => scroll.scrollBy({ top, behavior: smooth ? "smooth" : "auto" }));
}

/**
 * Brings the message into view and flashes it. Paseo may draw the loaded part again and move
 * the chat while it settles, so the element is looked up again and the place checked a few times.
 */
async function reveal(
  scroll: HTMLElement,
  find: () => HTMLElement | null,
  role: JumpTarget["role"],
  smooth: boolean,
): Promise<boolean> {
  let hit = find();
  if (!hit) return false;
  scrollTo(scroll, landing(hit, role), smooth);
  for (let attempt = 0; attempt < 10; attempt += 1) {
    await wait(smooth && attempt === 0 ? 700 : 200);
    if (!hit?.isConnected) hit = find();
    if (!hit) return false;
    if (inView(scroll, landing(hit, role))) {
      if (attempt >= 2) break;
      continue;
    }
    scrollTo(scroll, landing(hit, role), false);
  }
  flash(landing(hit, role));
  return inView(scroll, landing(hit, role));
}

/** A sent message flashes as a whole: a message of comment chips shows the needle small. */
function flash(element: HTMLElement) {
  element.animate(
    [
      { backgroundColor: "color-mix(in srgb, var(--psc-accent,#3b82f6) 35%, transparent)" },
      { backgroundColor: "transparent" },
    ],
    { duration: 1600, easing: "ease-out" },
  );
}

/** True when the chat is somewhere else than `before`: a few pixels of layout do not count. */
export function movedFrom(
  before: Pick<Place, "rowId" | "offset" | "fromEnd">,
  after: Pick<Place, "rowId" | "offset" | "fromEnd"> | null,
): boolean {
  if (!after) return false;
  if (before.rowId && before.rowId === after.rowId)
    return Math.abs(before.offset - after.offset) > 4;
  return Math.abs(before.fromEnd - after.fromEnd) > 4;
}

/**
 * Scrolls the chat under `scope` to the target message and flashes it, loading it first when
 * needed (`onLoading` runs then). The first jump from a place remembers it for the Back pill.
 * False when the message could not be found.
 */
export async function jumpToMessage(
  scope: HTMLElement,
  target: JumpTarget,
  timeline: TimelineAccess | undefined,
  onLoading: () => void,
): Promise<boolean> {
  const scroll = scope.querySelector<HTMLElement>(SCROLL);
  if (!scroll) return false;
  const find = () => locate(scroll, target, timeline);
  const place = capturePlace(scroll);
  let hit = find();
  const loading = !hit;
  if (!hit) {
    onLoading();
    const loaded = target.seq === null ? null : timeline?.items(target.serverId, target.agentId);
    if (loaded && target.seq !== null) {
      if (!holdsSeq(loaded, target.seq))
        await timeline!.loadAround(target.serverId, target.agentId, loaded.epoch, target.seq);
      hit = await until(find, RENDER_WAIT_MS);
    } else hit = await climb(scroll, find);
    if (hit) {
      await settle(scroll);
      hit = find();
    }
  }
  if (!hit) {
    if (place) restorePlace(scroll, place);
    return false;
  }
  // Already in view: it only flashes, and there is no place to go back to.
  if (!loading && inView(scroll, landing(hit, target.role))) {
    flash(landing(hit, target.role));
    return true;
  }
  const revealed = await reveal(scroll, find, target.role, !loading);
  // The Back pill only after a real move.
  if (place && movedFrom(place, capturePlace(scroll))) backPill.remember(scroll, place);
  return revealed;
}

interface Place {
  /** The topmost row in view and how far its top was below the chat's top. */
  rowId: string | null;
  offset: number;
  /** Distance from the end, for when that row is gone; loading older parts keeps it. */
  fromEnd: number;
}

function capturePlace(scroll: HTMLElement): Place | null {
  if (!scroll.isConnected) return null;
  const top = scroll.getBoundingClientRect().top;
  for (const row of scroll.querySelectorAll<HTMLElement>(ROW)) {
    const box = row.getBoundingClientRect();
    if (box.height > 0 && box.bottom > top)
      return {
        rowId: row.getAttribute("data-history-row-id"),
        offset: box.top - top,
        fromEnd: scroll.scrollHeight - scroll.scrollTop,
      };
  }
  return { rowId: null, offset: 0, fromEnd: scroll.scrollHeight - scroll.scrollTop };
}

function restorePlace(scroll: HTMLElement, place: Place) {
  const row = place.rowId ? rowFor(scroll, place.rowId) : null;
  const top = row
    ? scroll.scrollTop +
      row.getBoundingClientRect().top -
      scroll.getBoundingClientRect().top -
      place.offset
    : scroll.scrollHeight - place.fromEnd;
  scrollAsUser(scroll, () => (scroll.scrollTop = top));
}

export const BACK_PILL_STYLES = `
.psc-back { position:fixed; z-index:2147483001; display:flex; align-items:center; gap:2px; padding:3px; box-sizing:border-box; color:var(--psc-fg,#202024); background:var(--psc-card,#fff); border:1px solid var(--psc-border,#8884); border-radius:999px; box-shadow:0 6px 18px #00000024; font:13px/1 system-ui,sans-serif; animation:psc-back-in 140ms ease-out; }
@keyframes psc-back-in { from { opacity:0; transform:translateY(4px); } }
@media (prefers-reduced-motion: reduce) { .psc-back { animation:none; } }
.psc-back button { display:inline-flex; align-items:center; justify-content:center; gap:6px; margin:0; border:0; background:transparent; color:inherit; font:inherit; cursor:pointer; }
.psc-back .psc-back-go { height:26px; padding:0 10px 0 8px; border-radius:999px; font-weight:500; }
.psc-back .psc-back-close { width:26px; height:26px; padding:0; border-radius:999px; color:var(--psc-muted,#6b6b70); }
.psc-back button:hover { background:color-mix(in srgb,var(--psc-fg,#202024) 8%,transparent); }
.psc-back .psc-back-close:hover { color:var(--psc-fg,#202024); }
.psc-back button:focus-visible { outline:2px solid var(--psc-accent,#16794f); outline-offset:1px; }
`;

const ICON_BACK =
  '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/></svg>';
const ICON_CLOSE =
  '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>';

/** Room left under the pill for Paseo's own controls at the bottom of the chat (the "latest" arrow). */
const PILL_BOTTOM_GAP = 104;

/** One pill for the page: the place before the first of a series of jumps in one chat. */
const backPill = (() => {
  let state: { scroll: HTMLElement; place: Place; element: HTMLElement; timer: number } | null =
    null;

  function hide() {
    if (!state) return;
    clearInterval(state.timer);
    state.element.remove();
    state = null;
  }

  function position() {
    if (!state) return;
    if (!state.scroll.isConnected) return hide();
    const area = state.scroll.getBoundingClientRect();
    const pill = state.element.getBoundingClientRect();
    if (area.width === 0) {
      state.element.style.visibility = "hidden";
      return;
    }
    state.element.style.visibility = "";
    let left = area.left + (area.width - pill.width) / 2;
    const top = Math.min(area.bottom, innerHeight) - pill.height - PILL_BOTTOM_GAP;
    // A Context card docked in the corner keeps the pill beside it, not under it.
    const card = document.querySelector<HTMLElement>(".psc-context")?.getBoundingClientRect();
    if (
      card &&
      left + pill.width > card.left - 8 &&
      left < card.right &&
      top + pill.height > card.top &&
      top < card.bottom
    )
      left = Math.max(area.left + 12, card.left - pill.width - 12);
    state.element.style.left = `${Math.round(left)}px`;
    state.element.style.top = `${Math.round(top)}px`;
  }

  function remember(scroll: HTMLElement, place: Place | null) {
    if (state?.scroll === scroll || !place) return;
    hide();
    const element = document.createElement("div");
    element.className = "psc-back";
    element.dataset.pscDecoration = "";
    element.setAttribute("role", "group");
    const go = document.createElement("button");
    go.type = "button";
    go.className = "psc-back-go";
    go.title = translate("contextBackHint");
    go.innerHTML = ICON_BACK;
    go.append(translate("contextBack"));
    go.addEventListener("click", () => {
      if (state) restorePlace(state.scroll, state.place);
      hide();
    });
    const close = document.createElement("button");
    close.type = "button";
    close.className = "psc-back-close";
    close.title = translate("contextBackClose");
    close.setAttribute("aria-label", translate("contextBackClose"));
    close.innerHTML = ICON_CLOSE;
    close.addEventListener("click", hide);
    element.append(go, close);
    document.body.append(element);
    // The chat's box moves with panes and window size; a light poll follows it.
    state = { scroll, place, element, timer: window.setInterval(position, 250) };
    position();
  }

  return { remember, hide };
})();

export function hideBackPill() {
  backPill.hide();
}
