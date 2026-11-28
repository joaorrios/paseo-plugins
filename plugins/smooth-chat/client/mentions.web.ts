// Mention previews in agent chats (web). A file of the workspace or a GitHub link in a message
// shows a card on hover, or on the first tap on a touch screen; a click opens it.
//
// Two kinds of mention:
// - links Paseo already draws (`<a>`): paths it recognizes and every URL;
// - file names Paseo leaves as text (images, a path with one slash), found here and marked with
//   a CSS highlight, so the DOM React owns is never changed.
// Nothing is read until a hover: the host reads the file (`mentions.preview`). A GitHub card shows
// what its link says, so it names what a click opens; for a pull request, issue, commit or
// repository the host adds the title and state it can read.

import {
  classifyMention,
  findTextMentions,
  type FilePreview,
  type GitHubMention,
  type GitHubPreview,
  type MentionPreview,
  type TextPreview,
} from "../shared/mentions";
import { translate, type MessageKey } from "../shared/i18n";
import {
  baseName,
  fileCaption,
  GITHUB_MARK,
  githubHasDetails,
  githubHeader,
  githubMeta,
  hitOf,
  stateKey,
} from "./mention-format";
import { icon } from "./icons.web";
import { TOKEN_COLORS, tokenize } from "./mention-highlight";

const CHAT = '[data-testid="agent-chat-scroll"]';
const MESSAGES = '[data-testid="assistant-message"], [data-testid="user-message"]';
const HIGHLIGHT = "psc-mention";
const SHOW_DELAY = 300;
const HIDE_DELAY = 220;
const CACHE_TTL = 60_000;
const SCAN_DELAY = 250;

export interface MentionHost {
  /** The chat a node of the page belongs to. */
  chatAt(node: Node): { serverId: string; agentId: string } | null;
  preview(
    serverId: string,
    input: { agentId: string; target: string; size?: number },
  ): Promise<MentionPreview>;
  /** Opens a file of the host in Paseo, beside the chat; false where that is not possible. */
  openFile(serverId: string, absolute: string): boolean;
}

type Found =
  | { kind: "link"; element: HTMLAnchorElement; target: string }
  | { kind: "text"; range: Range; target: string };

const STYLES = `
::highlight(${HIGHLIGHT}) { color: var(--psc-mention-link); text-decoration: var(--psc-mention-decoration, underline dotted 1px); text-underline-offset: 3px; }
::highlight(${HIGHLIGHT}-hover) { color: var(--psc-mention-link); text-decoration: underline; text-underline-offset: 3px; }
html[data-psc-mention-hover] :is(${MESSAGES}) { cursor: pointer; }
html[data-psc-mention-open] [role="tooltip"] { visibility: hidden !important; }
.psc-mention { position: fixed; z-index: 2147483000; width: 320px; max-width: calc(100vw - 16px); box-sizing: border-box; display: flex; flex-direction: column; overflow: hidden; color: var(--psc-fg, #202024); background: var(--psc-card, #fff); border: 1px solid var(--psc-border, #8884); border-radius: 10px; box-shadow: 0 8px 24px #00000033; font: 13px/1.4 system-ui, -apple-system, sans-serif; cursor: pointer; opacity: 0; transform: translateY(var(--psc-mention-shift, 4px)); transition: opacity 120ms ease-out, transform 120ms ease-out; }
.psc-mention[data-shown] { opacity: 1; transform: none; }
@media (prefers-reduced-motion: reduce) { .psc-mention { transition: none; transform: none; } }
.psc-mention:focus-visible { outline: 2px solid var(--psc-accent, #4c8bf5); outline-offset: 1px; }
.psc-mention-media { display: flex; align-items: center; justify-content: center; height: 180px; background: var(--psc-surface1, #8881); border-bottom: 1px solid var(--psc-border, #8884); }
.psc-mention-media img { max-width: 100%; max-height: 100%; object-fit: contain; display: block; }
.psc-mention-code { margin: 0; padding: 8px 0; max-height: 220px; overflow: hidden; background: var(--psc-surface1, #8881); border-bottom: 1px solid var(--psc-border, #8884); font: 11.5px/1.5 ui-monospace, SFMono-Regular, Menlo, monospace; white-space: pre; display: grid; grid-template-columns: auto 1fr; column-gap: 10px; }
.psc-mention-code .n { padding-left: 10px; color: var(--psc-muted, #6b6b70); text-align: right; user-select: none; opacity: .7; }
.psc-mention-code .l { overflow: hidden; text-overflow: ellipsis; padding-right: 10px; }
.psc-mention-code .l[data-hit] { background: color-mix(in srgb, var(--psc-accent, #4c8bf5) 14%, transparent); }
.psc-mention-gh { display: flex; flex-direction: column; gap: 6px; padding: 10px 12px 12px; min-width: 0; }
.psc-mention-gh .r { display: flex; align-items: center; gap: 6px; min-width: 0; }
.psc-mention-gh .r > svg { flex: none; }
.psc-mention-gh .o { flex: 1; min-width: 0; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.psc-mention-gh .k { display: flex; align-items: center; gap: 8px; min-width: 0; }
.psc-mention-kind { flex: none; padding: 1px 6px; border-radius: 5px; font-size: 11.5px; font-weight: 500; color: var(--psc-muted, #6b6b70); background: var(--psc-control, #8882); }
.psc-mention-gh .p { flex: 1; min-width: 0; font: 12.5px/1.4 ui-monospace, SFMono-Regular, Menlo, monospace; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; direction: rtl; text-align: left; }
.psc-mention-gh .p > bdi { direction: ltr; unicode-bidi: isolate; }
.psc-mention-gh .f { display: flex; align-items: center; gap: 4px; min-width: 0; color: var(--psc-muted, #6b6b70); font: 12px/1.4 ui-monospace, SFMono-Regular, Menlo, monospace; white-space: nowrap; overflow: hidden; }
.psc-mention-gh .f > svg { flex: none; }
.psc-mention-gh .t { margin-top: 2px; font-weight: 600; font-size: 14px; line-height: 1.35; display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; overflow-wrap: anywhere; }
.psc-mention-gh .d { color: var(--psc-muted, #6b6b70); display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }
.psc-mention-gh .m { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 10px; color: var(--psc-muted, #6b6b70); font-size: 12px; }
.psc-mention-state { display: inline-flex; align-items: center; padding: 1px 8px; border-radius: 999px; font-size: 12px; font-weight: 500; color: #fff; }
.psc-mention-state[data-state="open"] { background: #1f883d; }
.psc-mention-state[data-state="merged"] { background: #8250df; }
.psc-mention-state[data-state="closed"] { background: #cf222e; }
.psc-mention-state[data-state="draft"] { background: #6e7781; }
.psc-mention-add { color: #1a7f37; }
.psc-mention-del { color: #cf222e; }
.psc-mention[data-tone="dark"] .psc-mention-add { color: #3fb950; }
.psc-mention[data-tone="dark"] .psc-mention-del { color: #f85149; }
.psc-mention-caption { display: flex; align-items: center; gap: 10px; padding: 8px 12px; min-width: 0; }
.psc-mention-caption .x { flex: 1; min-width: 0; display: flex; flex-direction: column; }
.psc-mention-caption .a { font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.psc-mention-caption .b { color: var(--psc-muted, #6b6b70); font-size: 12px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; direction: rtl; text-align: left; }
.psc-mention-caption .b > bdi { direction: ltr; unicode-bidi: isolate; }
.psc-mention-open { flex: none; padding: 2px 8px; border-radius: 6px; color: var(--psc-muted, #6b6b70); font-size: 12px; border: 1px solid var(--psc-border, #8884); }
.psc-mention:hover .psc-mention-open { color: var(--psc-fg, #202024); background: var(--psc-control, #8882); }
.psc-mention-note { padding: 10px 12px; color: var(--psc-muted, #6b6b70); font-size: 12px; border-bottom: 1px solid var(--psc-border, #8884); }
.psc-mention-wait { display: block; height: 3px; background: linear-gradient(90deg, transparent, var(--psc-accent, #4c8bf5), transparent); background-size: 200% 100%; animation: psc-mention-wait 1s linear infinite; }
@keyframes psc-mention-wait { from { background-position: 200% 0 } to { background-position: -200% 0 } }
${(["light", "dark"] as const)
  .map((tone) =>
    Object.entries(TOKEN_COLORS[tone])
      .map(([kind, color]) => `.psc-mention[data-tone="${tone}"] .k-${kind} { color: ${color}; }`)
      .join("\n"),
  )
  .join("\n")}
`;

function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/** Dark when the card's background is dark, read from the theme Paseo gives the plugin. */
function toneOf(card: HTMLElement): "light" | "dark" {
  const [r = 255, g = 255, b = 255] = (
    getComputedStyle(card).backgroundColor.match(/[\d.]+/g) ?? []
  )
    .slice(0, 3)
    .map(Number);
  return 0.299 * r + 0.587 * g + 0.114 * b < 128 ? "dark" : "light";
}

function codeBlock(text: TextPreview, hit?: { start?: number; end?: number }): HTMLElement {
  const pre = element("pre", "psc-mention-code");
  const lines: HTMLElement[] = [];
  let current = element("span", "l");
  lines.push(current);
  for (const token of tokenize(text.head, text.language)) {
    const parts = token.text.split("\n");
    parts.forEach((part, index) => {
      if (index > 0) {
        current = element("span", "l");
        lines.push(current);
      }
      if (!part) return;
      if (token.kind) current.append(element("span", `k-${token.kind}`, part));
      else current.append(part);
    });
  }
  lines.forEach((line, index) => {
    const number = text.firstLine + index;
    if (!line.childNodes.length) line.textContent = " ";
    if (hit?.start && number >= hit.start && number <= (hit.end ?? hit.start))
      line.dataset.hit = "";
    pre.append(element("span", "n", String(number)), line);
  });
  return pre;
}

function caption(title: string, detail: string): HTMLElement {
  const row = element("div", "psc-mention-caption");
  const words = element("div", "x");
  words.append(element("span", "a", title));
  if (detail) {
    // Right to left with an isolated run: a long path loses its start, not its file name.
    const line = element("span", "b");
    line.append(element("bdi", undefined, detail));
    line.title = detail;
    words.append(line);
  }
  row.append(words, element("span", "psc-mention-open", translate("mentionOpen")));
  return row;
}

function note(key: MessageKey): HTMLElement {
  return element("div", "psc-mention-note", translate(key));
}

function fileCard(preview: FilePreview, hit: { start?: number; end?: number }): HTMLElement[] {
  const parts: HTMLElement[] = [];
  if (preview.image) {
    const media = element("div", "psc-mention-media");
    const image = element("img");
    image.src = preview.image.uri;
    image.alt = baseName(preview.path);
    media.append(image);
    parts.push(media);
  } else if (preview.text) parts.push(codeBlock(preview.text, hit));
  else parts.push(note("mentionNoPreview"));
  const { title, details } = fileCaption(preview);
  parts.push(caption(title, details));
  return parts;
}

function githubMark(): SVGSVGElement {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  for (const [key, value] of Object.entries({
    width: "16",
    height: "16",
    viewBox: "0 0 16 16",
    fill: "currentColor",
    "aria-hidden": "true",
    focusable: "false",
  }))
    svg.setAttribute(key, value);
  const path = document.createElementNS(svg.namespaceURI, "path");
  path.setAttribute("d", GITHUB_MARK);
  svg.append(path);
  return svg;
}

/**
 * A GitHub link's card. The top comes from the link alone, so it names what a click opens; a pull
 * request, issue, commit or repository adds its title and state when the host can read them.
 */
function githubCard(
  mention: GitHubMention,
  details: GitHubPreview | null,
  waiting: boolean,
): HTMLElement[] {
  const head = githubHeader(mention);
  const body = element("div", "psc-mention-gh");
  const top = element("div", "r");
  top.append(
    githubMark(),
    element("span", "o", head.repo),
    element("span", "psc-mention-open", translate("mentionOpen")),
  );
  const kind = element("div", "k");
  kind.append(element("span", "psc-mention-kind", head.type));
  if (head.target) {
    // Right to left with an isolated run: a long path loses its start, not its file name.
    const target = element("span", "p");
    target.append(element("bdi", undefined, head.target));
    target.title = head.target;
    kind.append(target);
  }
  body.append(top, kind);
  if (head.ref || head.lines) {
    const where = element("div", "f");
    if (head.ref) where.append(icon("git-branch", 12), element("span", undefined, head.ref));
    if (head.lines)
      where.append(element("span", undefined, head.ref ? `· ${head.lines}` : head.lines));
    body.append(where);
  }
  if (details?.title && details.title !== head.repo)
    body.append(element("div", "t", details.title));
  if (details?.description) body.append(element("div", "d", details.description));
  const meta = element("div", "m");
  if (details?.state) {
    const state = element("span", "psc-mention-state", translate(stateKey(details.state)));
    state.dataset.state = details.state;
    meta.append(state);
  }
  if (details) {
    const { author, date, additions, deletions, comments } = githubMeta(details);
    for (const text of [author, date]) if (text) meta.append(element("span", undefined, text));
    if (additions && deletions) {
      const diff = element("span");
      diff.append(
        element("span", "psc-mention-add", additions),
        " ",
        element("span", "psc-mention-del", deletions),
      );
      meta.append(diff);
    }
    if (comments) meta.append(element("span", undefined, comments));
    if (details.unavailable)
      meta.append(element("span", undefined, translate("mentionUnavailable")));
  }
  if (meta.childNodes.length) body.append(meta);
  return waiting ? [element("span", "psc-mention-wait"), body] : [body];
}

export function installMentionPreviews(host: MentionHost): () => void {
  const style = element("style");
  style.textContent = STYLES;
  document.head.append(style);

  // ---- Text mentions, marked without touching the DOM ----
  const api = globalThis as typeof globalThis & {
    Highlight?: new () => Set<Range>;
    CSS?: { highlights?: Map<string, unknown> };
  };
  const highlight = api.Highlight && api.CSS?.highlights ? new api.Highlight() : null;
  const hovered = api.Highlight && api.CSS?.highlights ? new api.Highlight() : null;
  if (highlight) api.CSS!.highlights!.set(HIGHLIGHT, highlight);
  if (hovered) api.CSS!.highlights!.set(`${HIGHLIGHT}-hover`, hovered);
  // Text mentions take the color of Paseo's links in the chat, so both read as links. Read again
  // on each scan and hover: the theme can change without touching the messages.
  const root = document.documentElement;
  function matchLinks(near: Node) {
    const chat = (near instanceof Element ? near : near.parentElement)?.closest(CHAT);
    const link = chat?.querySelector<HTMLElement>("a[href]");
    if (!link) return;
    const color = getComputedStyle(link).color;
    if (root.style.getPropertyValue("--psc-mention-link") === color) return;
    root.style.setProperty("--psc-mention-link", color);
    root.style.setProperty("--psc-mention-decoration", "none");
  }
  function markHover(found: Found | null) {
    hovered?.clear();
    if (found?.kind === "text") {
      matchLinks(found.range.startContainer);
      hovered?.add(found.range);
      root.dataset.pscMentionHover = "";
    } else delete root.dataset.pscMentionHover;
  }
  const ranges = new Map<Element, { range: Range; target: string }[]>();
  /** Text mentions the host did not find, by chat; they lose the mark. */
  const missing = new Set<string>();

  function scan(message: Element) {
    for (const { range } of ranges.get(message) ?? []) highlight?.delete(range);
    if (!message.isConnected) {
      ranges.delete(message);
      return;
    }
    const chat = host.chatAt(message);
    const found: { range: Range; target: string }[] = [];
    const walker = document.createTreeWalker(message, NodeFilter.SHOW_TEXT, {
      acceptNode: (node) =>
        node.parentElement?.closest("a, pre, textarea, [contenteditable='true']")
          ? NodeFilter.FILTER_REJECT
          : NodeFilter.FILTER_ACCEPT,
    });
    for (
      let node = walker.nextNode() as Text | null;
      node;
      node = walker.nextNode() as Text | null
    ) {
      for (const mention of findTextMentions(node.data)) {
        if (chat && missing.has(`${chat.serverId}\0${chat.agentId}\0${mention.text}`)) continue;
        const range = document.createRange();
        range.setStart(node, mention.start);
        range.setEnd(node, mention.end);
        found.push({ range, target: mention.text });
        highlight?.add(range);
      }
    }
    if (found.length) {
      ranges.set(message, found);
      matchLinks(message);
    } else ranges.delete(message);
  }

  const pending = new Set<Element>();
  let scanTimer: ReturnType<typeof setTimeout> | null = null;
  function flush() {
    scanTimer = null;
    for (const message of ranges.keys()) if (!message.isConnected) pending.add(message);
    for (const message of pending) scan(message);
    pending.clear();
  }
  function queue(message: Element) {
    pending.add(message);
    scanTimer ??= setTimeout(flush, SCAN_DELAY);
  }
  const observer = new MutationObserver((records) => {
    for (const record of records) {
      const target =
        record.target.nodeType === Node.ELEMENT_NODE
          ? (record.target as Element)
          : record.target.parentElement;
      const message = target?.closest(MESSAGES);
      if (message) {
        queue(message);
        continue;
      }
      for (const node of record.addedNodes) {
        if (!(node instanceof Element)) continue;
        if (node.matches(MESSAGES)) queue(node);
        else if (node.firstElementChild) node.querySelectorAll(MESSAGES).forEach(queue);
      }
      if (record.removedNodes.length && ranges.size) scanTimer ??= setTimeout(flush, SCAN_DELAY);
    }
  });
  observer.observe(document.body, { childList: true, subtree: true, characterData: true });
  document.querySelectorAll(MESSAGES).forEach(queue);

  function caretAt(x: number, y: number): { node: Node; offset: number } | null {
    const doc = document as Document & {
      caretPositionFromPoint?(x: number, y: number): { offsetNode: Node; offset: number } | null;
      caretRangeFromPoint?(x: number, y: number): Range | null;
    };
    const position = doc.caretPositionFromPoint?.(x, y);
    if (position) return { node: position.offsetNode, offset: position.offset };
    const range = doc.caretRangeFromPoint?.(x, y);
    return range ? { node: range.startContainer, offset: range.startOffset } : null;
  }

  function within(rects: DOMRectList, x: number, y: number): boolean {
    for (const rect of rects)
      if (x >= rect.left - 1 && x <= rect.right + 1 && y >= rect.top - 1 && y <= rect.bottom + 1)
        return true;
    return false;
  }

  /** The mention under a point of the chat, if any. */
  function mentionAt(target: EventTarget | null, x: number, y: number): Found | null {
    if (!(target instanceof Element) || !target.closest(CHAT)) return null;
    const anchor = target.closest<HTMLAnchorElement>("a[href]");
    if (anchor) {
      // The raw attribute: Paseo's file links are relative paths, not URLs of the app.
      const href = anchor.getAttribute("href") ?? "";
      return classifyMention(href) ? { kind: "link", element: anchor, target: href } : null;
    }
    const message = target.closest(MESSAGES);
    const marks = message && ranges.get(message);
    if (!marks) return null;
    const caret = caretAt(x, y);
    if (!caret) return null;
    for (const mark of marks) {
      const { range } = mark;
      if (range.startContainer !== caret.node) continue;
      if (caret.offset < range.startOffset || caret.offset > range.endOffset) continue;
      if (within(range.getClientRects(), x, y)) return { kind: "text", range, target: mark.target };
    }
    return null;
  }

  // ---- Previews, cached a minute per chat ----
  const cache = new Map<string, { at: number; value: Promise<MentionPreview> }>();
  function previewOf(serverId: string, agentId: string, target: string): Promise<MentionPreview> {
    const size = Math.min(720, Math.round(180 * Math.max(1, window.devicePixelRatio || 1)));
    const key = `${serverId}\0${agentId}\0${target}\0${size}`;
    const known = cache.get(key);
    if (known && Date.now() - known.at < CACHE_TTL) return known.value;
    const value = host.preview(serverId, { agentId, target, size });
    cache.set(key, { at: Date.now(), value });
    value.catch(() => cache.delete(key));
    if (cache.size > 300) cache.delete(cache.keys().next().value!);
    return value;
  }

  // ---- The card ----
  interface Shown {
    found: Found;
    card: HTMLDivElement;
    chat: { serverId: string; agentId: string };
    preview: MentionPreview | null;
    /** The host could not answer; a GitHub card stays as its link says. */
    failed: boolean;
    point: { x: number; y: number };
  }
  let shown: Shown | null = null;
  let showTimer: ReturnType<typeof setTimeout> | null = null;
  let hideTimer: ReturnType<typeof setTimeout> | null = null;
  let waiting: { found: Found; x: number; y: number } | null = null;

  function same(a: Found | null | undefined, b: Found | null | undefined): boolean {
    if (!a || !b || a.kind !== b.kind) return false;
    return a.kind === "link"
      ? a.element === (b as typeof a).element
      : a.range === (b as typeof a).range;
  }

  function anchorRect(found: Found, point: { x: number; y: number }): DOMRect | null {
    const rects =
      found.kind === "link" ? found.element.getClientRects() : found.range.getClientRects();
    let best: DOMRect | null = null;
    for (const rect of rects) {
      if (!rect.width && !rect.height) continue;
      if (point.y >= rect.top && point.y <= rect.bottom) return rect;
      best ??= rect;
    }
    return best;
  }

  function place(current: Shown) {
    const rect = anchorRect(current.found, current.point);
    if (!rect) return hide();
    const { card } = current;
    const width = card.offsetWidth;
    const height = card.offsetHeight;
    const margin = 8;
    const below = rect.bottom + 6;
    const fitsBelow = below + height + margin <= window.innerHeight;
    const top = fitsBelow || rect.top - 6 - height < margin ? below : rect.top - 6 - height;
    const left = Math.min(
      Math.max(margin, Math.min(current.point.x - 24, rect.left)),
      window.innerWidth - width - margin,
    );
    card.style.top = `${Math.max(margin, top)}px`;
    card.style.left = `${Math.max(margin, left)}px`;
    card.style.setProperty("--psc-mention-shift", top >= rect.bottom ? "4px" : "-4px");
  }

  function fill(current: Shown) {
    const { card, found, preview } = current;
    card.replaceChildren();
    const mention = classifyMention(found.target);
    if (mention?.type === "github") {
      const details = preview?.kind === "github" ? preview : null;
      const waiting = !details && !current.failed && githubHasDetails(mention);
      card.append(...githubCard(mention, details, waiting));
      card.toggleAttribute("aria-busy", waiting);
      const head = githubHeader(mention);
      card.setAttribute(
        "aria-label",
        [head.type, head.target, head.repo].filter(Boolean).join(" "),
      );
      return place(current);
    }
    if (!preview) {
      const title = mention?.type === "file" ? baseName(mention.path) : found.target;
      card.append(element("span", "psc-mention-wait"), note("mentionLoading"), caption(title, ""));
      card.setAttribute("aria-busy", "true");
    } else {
      card.removeAttribute("aria-busy");
      if (preview.kind === "file") card.append(...fileCard(preview, hitOf(mention)));
      else card.append(note("mentionMissing"), caption(found.target, ""));
    }
    card.setAttribute(
      "aria-label",
      card.querySelector(".psc-mention-caption .a")?.textContent ?? "",
    );
    place(current);
  }

  function show(found: Found, point: { x: number; y: number }) {
    const node = found.kind === "link" ? found.element : found.range.startContainer;
    const chat = host.chatAt(node);
    if (!chat) return;
    hide();
    const card = element("div", "psc-mention");
    card.setAttribute("role", "group");
    card.tabIndex = -1;
    document.body.append(card);
    card.dataset.tone = toneOf(card);
    const current: Shown = { found, card, chat, preview: null, failed: false, point };
    shown = current;
    document.documentElement.dataset.pscMentionOpen = "";
    fill(current);
    requestAnimationFrame(() => {
      if (shown === current) card.dataset.shown = "";
    });
    card.addEventListener("pointerenter", () => cancelHide());
    card.addEventListener("pointerleave", (event) => {
      if (event.pointerType !== "touch") scheduleHide();
    });
    card.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      open(current);
    });
    const mention = classifyMention(found.target);
    // A file or folder on GitHub shows what its link says; nothing is read for it.
    if (mention?.type === "github" && !githubHasDetails(mention)) return;
    previewOf(chat.serverId, chat.agentId, found.target).then(
      (preview) => {
        if (shown !== current) return;
        if (preview.kind === "missing" && found.kind === "text") {
          // A name that only looked like a file: it loses its mark and shows nothing.
          missing.add(`${chat.serverId}\0${chat.agentId}\0${found.target}`);
          highlight?.delete(found.range);
          return hide();
        }
        current.preview = preview;
        fill(current);
      },
      () => {
        if (shown !== current) return;
        if (mention?.type === "github") {
          current.failed = true;
          return fill(current);
        }
        current.card.replaceChildren(note("mentionFailed"), caption(found.target, ""));
        place(current);
      },
    );
  }

  function hide() {
    cancelHide();
    if (!shown) return;
    shown.card.remove();
    shown = null;
    delete document.documentElement.dataset.pscMentionOpen;
  }

  function cancelHide() {
    if (hideTimer) clearTimeout(hideTimer);
    hideTimer = null;
  }

  function scheduleHide() {
    if (!shown || hideTimer) return;
    hideTimer = setTimeout(hide, HIDE_DELAY);
  }

  function cancelShow() {
    if (showTimer) clearTimeout(showTimer);
    showTimer = null;
    waiting = null;
  }

  /** Opens what the card shows: links as Paseo opens them, text mentions in Paseo's file pane. */
  function open(current: Shown) {
    hide();
    const { found, preview, chat } = current;
    if (found.kind === "link") {
      passThrough = true;
      try {
        found.element.click();
      } finally {
        passThrough = false;
      }
      return;
    }
    if (preview?.kind === "file") host.openFile(chat.serverId, preview.absolute);
  }

  // ---- Events ----
  let passThrough = false;
  let touch = false;
  let frame = 0;
  let last: { target: EventTarget | null; x: number; y: number } | null = null;

  function track() {
    frame = 0;
    if (!last) return;
    const { target, x, y } = last;
    if (shown && target instanceof Node && shown.card.contains(target)) return cancelHide();
    const found = mentionAt(target, x, y);
    markHover(found);
    if (found && shown && same(found, shown.found)) return cancelHide();
    if (!found) {
      cancelShow();
      return scheduleHide();
    }
    if (waiting && same(waiting.found, found)) return;
    cancelShow();
    waiting = { found, x, y };
    showTimer = setTimeout(
      () => {
        const next = waiting;
        cancelShow();
        if (next) show(next.found, { x: next.x, y: next.y });
      },
      shown ? 80 : SHOW_DELAY,
    );
  }

  function onPointerMove(event: PointerEvent) {
    if (event.pointerType === "touch") return;
    touch = false;
    // Selecting text, or dragging: no cards.
    if (event.buttons) {
      cancelShow();
      return;
    }
    last = { target: event.target, x: event.clientX, y: event.clientY };
    frame ||= requestAnimationFrame(track);
  }

  function onPointerDown(event: PointerEvent) {
    touch = event.pointerType === "touch";
    if (!touch && shown && !(event.target instanceof Node && shown.card.contains(event.target)))
      hide();
  }

  function onClick(event: MouseEvent) {
    if (passThrough || event.button !== 0) return;
    if (shown && event.target instanceof Node && shown.card.contains(event.target)) return;
    const found = mentionAt(event.target, event.clientX, event.clientY);
    if (!found) {
      if (shown) hide();
      return;
    }
    if (touch && !(shown && same(found, shown.found))) {
      // The first tap shows the card; a tap on the card, or a second tap, opens it.
      event.preventDefault();
      event.stopImmediatePropagation();
      cancelShow();
      show(found, { x: event.clientX, y: event.clientY });
      return;
    }
    if (found.kind === "link") {
      hide();
      return;
    }
    // A text mention opens like a link.
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    if (window.getSelection()?.isCollapsed === false) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    const current = shown && same(found, shown.found) ? shown : null;
    if (current?.preview) return open(current);
    const chat = host.chatAt(found.range.startContainer);
    if (!chat) return;
    void previewOf(chat.serverId, chat.agentId, found.target).then((preview) => {
      if (preview.kind === "file") host.openFile(chat.serverId, preview.absolute);
    });
  }

  function onFocusIn(event: FocusEvent) {
    const target = event.target;
    if (!(target instanceof HTMLAnchorElement) || !target.matches(":focus-visible")) return;
    const found = mentionAt(target, 0, 0);
    if (!found) return;
    const rect = target.getBoundingClientRect();
    show(found, { x: rect.left, y: rect.top + rect.height / 2 });
  }

  function onKeyDown(event: KeyboardEvent) {
    if (event.key === "Escape" && shown) hide();
  }

  // The chat scrolls while the agent writes: the card follows its mention, and closes when the
  // mention leaves the screen.
  let scrollFrame = 0;
  function onScroll(event: Event) {
    if (!shown || (event.target instanceof Node && shown.card.contains(event.target))) return;
    scrollFrame ||= requestAnimationFrame(() => {
      scrollFrame = 0;
      if (!shown) return;
      const rect = anchorRect(shown.found, shown.point);
      if (!rect || rect.bottom < 0 || rect.top > window.innerHeight) return hide();
      shown.point = { x: shown.point.x, y: rect.top + rect.height / 2 };
      place(shown);
    });
  }

  function onLeave(event: PointerEvent) {
    if (!event.relatedTarget) {
      cancelShow();
      scheduleHide();
    }
  }

  document.addEventListener("pointermove", onPointerMove, { passive: true });
  document.addEventListener("pointerdown", onPointerDown, true);
  document.addEventListener("pointerout", onLeave);
  window.addEventListener("click", onClick, true);
  document.addEventListener("focusin", onFocusIn);
  document.addEventListener("keydown", onKeyDown, true);
  window.addEventListener("scroll", onScroll, true);
  window.addEventListener("blur", hide);

  return () => {
    observer.disconnect();
    if (scanTimer) clearTimeout(scanTimer);
    if (frame) cancelAnimationFrame(frame);
    if (scrollFrame) cancelAnimationFrame(scrollFrame);
    cancelShow();
    hide();
    document.removeEventListener("pointermove", onPointerMove);
    document.removeEventListener("pointerdown", onPointerDown, true);
    document.removeEventListener("pointerout", onLeave);
    window.removeEventListener("click", onClick, true);
    document.removeEventListener("focusin", onFocusIn);
    document.removeEventListener("keydown", onKeyDown, true);
    window.removeEventListener("scroll", onScroll, true);
    window.removeEventListener("blur", hide);
    if (highlight) api.CSS?.highlights?.delete(HIGHLIGHT);
    if (hovered) api.CSS?.highlights?.delete(`${HIGHLIGHT}-hover`);
    delete root.dataset.pscMentionHover;
    root.style.removeProperty("--psc-mention-link");
    root.style.removeProperty("--psc-mention-decoration");
    ranges.clear();
    style.remove();
  };
}
