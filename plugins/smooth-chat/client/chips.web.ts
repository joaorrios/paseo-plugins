// One chip for every comment Smooth Chat draws: in the composer, in the queued-message bar and in
// the sent bubble. The numbers are Paseo's own attachment pill, kept in `shared/chips.ts` with the
// phone's chip (`client/sent-comments.tsx`). Colors come from the app's theme variables, so
// light, dark and custom themes match the native pills next to it.
import { CHIP, chipSubtitle, type ChipKind } from "../shared/chips";
import { icon, type IconName } from "./icons.web";

export { chipSubtitle, type ChipKind };

const ICONS: Record<ChipKind, IconName> = {
  comment: "message-square-quote",
  question: "message-circle-question",
};

/** The pill's body: icon, title and subtitle. The caller picks the element (button or div). */
export function fillChip<T extends HTMLElement>(
  frame: T,
  kind: ChipKind,
  title: string,
  subtitle: string,
): T {
  frame.classList.add("psc-chip-frame");
  const slot = document.createElement("span");
  slot.className = "psc-chip-icon";
  slot.append(icon(ICONS[kind], CHIP.iconSize, CHIP.iconStroke));
  const text = document.createElement("span");
  text.className = "psc-chip-text";
  const name = document.createElement("span");
  name.className = "psc-chip-title";
  name.textContent = title;
  const type = document.createElement("span");
  type.className = "psc-chip-subtitle";
  type.textContent = subtitle;
  text.append(name, type);
  frame.append(slot, text);
  frame.title = `${title}\n${subtitle}`;
  return frame;
}

/**
 * Paseo's labels take the user's font size setting, which has no CSS variable. A native pill's
 * text carries it, so the chips read it from there when one is on screen.
 */
export function syncChipType(): void {
  const label = document.querySelector<HTMLElement>(
    '[data-testid="composer-plugin-resource-attachment-pill"]',
  );
  const texts = label ? [...label.querySelectorAll<HTMLElement>("[dir]")] : [];
  if (texts.length < 2) return;
  const root = document.documentElement.style;
  const title = getComputedStyle(texts[0]).fontSize;
  const subtitle = getComputedStyle(texts[1]).fontSize;
  if (root.getPropertyValue("--psc-chip-title-size") !== title)
    root.setProperty("--psc-chip-title-size", title);
  if (root.getPropertyValue("--psc-chip-subtitle-size") !== subtitle)
    root.setProperty("--psc-chip-subtitle-size", subtitle);
}

/**
 * A sent comment: the chip, and a card with the whole quote and comment. A mouse over the chip
 * opens the card; a click or tap keeps it open until Escape, another click or a click outside.
 */
export function sentChip(
  kind: ChipKind,
  label: string,
  quote: string,
  comment: string,
  /** The file a comment from Markdown Plus came from. */
  file?: string,
): { element: HTMLElement; dispose: () => void } {
  const wrapper = document.createElement("div");
  wrapper.className = "psc-chip";
  const button = fillChip(
    document.createElement("button"),
    kind,
    comment,
    chipSubtitle(label, quote, file),
  );
  button.type = "button";
  button.removeAttribute("title");
  button.setAttribute("aria-expanded", "false");
  button.setAttribute("aria-label", `${label}: ${comment}`);
  wrapper.append(button);

  const card = document.createElement("div");
  card.className = "psc-chip-card";
  card.dataset.pscDecoration = "";
  card.setAttribute("role", "region");
  card.setAttribute("aria-label", label);
  card.hidden = true;
  const heading = document.createElement("strong");
  heading.textContent = label;
  const cited = document.createElement("blockquote");
  cited.textContent = quote;
  const note = document.createElement("p");
  note.textContent = comment;
  card.append(heading);
  if (file) {
    const source = document.createElement("span");
    source.className = "psc-chip-card-file";
    source.textContent = file;
    card.append(source);
  }
  card.append(cited, note);
  const id = `psc-chip-card-${Math.random().toString(36).slice(2)}`;
  card.id = id;
  button.setAttribute("aria-controls", id);

  let pinned = false;
  let timer = 0;
  const events = new AbortController();
  const place = () => {
    const anchor = button.getBoundingClientRect();
    const width = card.offsetWidth;
    const height = card.offsetHeight;
    const left = Math.max(12, Math.min(anchor.left, innerWidth - width - 12));
    const below = anchor.bottom + 6;
    const top = below + height <= innerHeight - 12 ? below : Math.max(12, anchor.top - 6 - height);
    card.style.left = `${left}px`;
    card.style.top = `${top}px`;
  };
  const show = () => {
    clearTimeout(timer);
    if (!card.isConnected) document.body.append(card);
    card.hidden = false;
    button.setAttribute("aria-expanded", "true");
    place();
  };
  const hide = () => {
    clearTimeout(timer);
    pinned = false;
    card.hidden = true;
    button.setAttribute("aria-expanded", "false");
  };
  const hideSoon = () => {
    if (pinned) return;
    clearTimeout(timer);
    timer = window.setTimeout(hide, 150);
  };
  const signal = events.signal;
  for (const target of [button, card]) {
    target.addEventListener(
      "pointerenter",
      (event) => {
        if ((event as PointerEvent).pointerType === "mouse") show();
      },
      { signal },
    );
    target.addEventListener(
      "pointerleave",
      (event) => {
        if ((event as PointerEvent).pointerType === "mouse") hideSoon();
      },
      { signal },
    );
  }
  button.addEventListener(
    "click",
    (event) => {
      event.stopPropagation();
      if (pinned) hide();
      else {
        pinned = true;
        show();
      }
    },
    { signal },
  );
  document.addEventListener(
    "pointerdown",
    (event) => {
      const target = event.target as Node | null;
      if (pinned && target && !wrapper.contains(target) && !card.contains(target)) hide();
    },
    { capture: true, signal },
  );
  document.addEventListener(
    "keydown",
    (event) => {
      if (event.key !== "Escape" || card.hidden) return;
      const inside =
        wrapper.contains(document.activeElement) || card.contains(document.activeElement);
      hide();
      if (inside) button.focus();
    },
    { signal },
  );
  // The transcript scrolls under a fixed card: follow the chip, or close once it is gone.
  addEventListener(
    "scroll",
    () => {
      if (card.hidden) return;
      if (!button.isConnected) hide();
      else place();
    },
    { capture: true, passive: true, signal },
  );
  addEventListener("resize", () => !card.hidden && place(), { signal });
  return {
    element: wrapper,
    dispose: () => {
      clearTimeout(timer);
      events.abort();
      card.remove();
    },
  };
}

const BORDER = "var(--colors-border-accent,var(--psc-border,#e4e4e7))";
const DANGER = "var(--colors-destructive,var(--colors-palette-red-500,#dc2626))";
const FONT =
  "var(--fontFamily-ui,system-ui,-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif)";

export const CHIP_STYLES = `
.psc-chip { position:relative; display:inline-flex; flex-direction:column; min-width:0; max-width:100%; }
.psc-chip-frame { display:flex; align-items:center; gap:${CHIP.gap}px; box-sizing:border-box; height:${CHIP.bodyHeight + 2 * CHIP.borderWidth}px; max-width:${CHIP.maxBodyWidth + 2 * CHIP.borderWidth}px; min-width:0; margin:0; padding:0 ${CHIP.paddingX}px; border:${CHIP.borderWidth}px solid ${BORDER}; border-radius:${CHIP.radius}px; background:var(--colors-surface1,var(--psc-surface1,#fafafa)); color:var(--colors-foreground,var(--psc-fg,#1a1a1e)); font-family:${FONT}; font-weight:normal; line-height:normal; text-align:left; overflow:hidden; }
button.psc-chip-frame { cursor:pointer; }
button.psc-chip-frame:disabled { cursor:default; }
button.psc-chip-frame:focus-visible { outline:2px solid var(--colors-accent,var(--psc-accent,#20744a)); outline-offset:2px; }
.psc-chip-frame * { pointer-events:none; }
.psc-chip-icon { flex:none; display:flex; align-items:center; justify-content:center; width:${CHIP.iconSlot}px; color:var(--colors-foreground-muted,var(--psc-muted,#71717a)); }
.psc-chip-icon svg { display:block; }
.psc-chip-text { display:flex; flex-direction:column; min-width:0; flex-shrink:1; }
.psc-chip-title, .psc-chip-subtitle { display:block; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.psc-chip-title { font-size:var(--psc-chip-title-size,${CHIP.titleSize}px); color:var(--colors-foreground,var(--psc-fg,#1a1a1e)); }
.psc-chip-subtitle { font-size:var(--psc-chip-subtitle-size,${CHIP.subtitleSize}px); color:var(--colors-foreground-muted,var(--psc-muted,#71717a)); }
.psc-chip .psc-chip-remove { position:absolute; z-index:1; top:${CHIP.remove.offset}px; left:${CHIP.remove.offset}px; display:flex; align-items:center; justify-content:center; box-sizing:border-box; width:${CHIP.remove.size}px; height:${CHIP.remove.size}px; margin:0; padding:0; cursor:pointer; border:${CHIP.borderWidth}px solid var(--colors-border,var(--psc-border,#e4e4e7)); border-radius:${CHIP.remove.size / 2}px; background:var(--colors-surface2,var(--psc-control,#f4f4f5)); color:var(--colors-foreground-muted,var(--psc-muted,#71717a)); }
.psc-chip-remove * { pointer-events:none; }
.psc-chip-remove svg { display:block; }
/* Like Paseo's pill: the remove button shows on hover, always on narrow screens. */
.psc-chip .psc-chip-remove { opacity:0; pointer-events:none; }
.psc-chip:hover .psc-chip-remove, .psc-chip:focus-within .psc-chip-remove { opacity:1; pointer-events:auto; }
@media (max-width:719px), (hover:none) { .psc-chip .psc-chip-remove { opacity:1; pointer-events:auto; } }
.psc-chip-error { max-width:260px; padding:4px 2px 0; font:12px/1.3 ${FONT}; color:var(--colors-foreground,var(--psc-fg,#1a1a1e)); }
.psc-chip-error[hidden] { display:none; }
/* A host write in progress: a small spinner in place of the icon; a removal also fades. */
.psc-chip[data-psc-pending="saving"] .psc-chip-icon svg, .psc-chip[data-psc-pending="removing"] .psc-chip-icon svg { display:none; }
.psc-chip[data-psc-pending="saving"] .psc-chip-icon::after, .psc-chip[data-psc-pending="removing"] .psc-chip-icon::after { content:""; box-sizing:border-box; width:12px; height:12px; border:1.5px solid currentColor; border-right-color:transparent; border-radius:50%; animation:psc-chip-spin .8s linear infinite; }
.psc-chip[data-psc-pending="removing"] { opacity:.5; }
.psc-chip[data-psc-pending="error"] .psc-chip-frame { border-color:${DANGER}; }
.psc-chip[data-psc-pending="error"] .psc-chip-icon { color:${DANGER}; }
.psc-chip-retry { margin:0; padding:0; border:0; background:none; font:inherit; font-weight:500; color:var(--colors-accent,var(--psc-accent,#20744a)); text-decoration:underline; cursor:pointer; }
@keyframes psc-chip-spin { to { transform:rotate(360deg); } }
@media (prefers-reduced-motion:reduce) { .psc-chip .psc-chip-icon::after { animation-duration:2.4s; } }
.psc-chip-card { position:fixed; z-index:2147482998; box-sizing:border-box; width:max-content; max-width:min(360px,calc(100vw - 24px)); max-height:min(320px,calc(100vh - 24px)); overflow:auto; margin:0; padding:10px 12px; border:1px solid var(--colors-border,var(--psc-border,#e4e4e7)); border-radius:8px; background:var(--colors-surface0,var(--psc-card,#fff)); color:var(--colors-foreground,var(--psc-fg,#1a1a1e)); box-shadow:0 6px 16px #0000002e; font:14px/1.5 ${FONT}; overflow-wrap:anywhere; }
.psc-chip-card[hidden] { display:none; }
.psc-chip-card strong { display:block; font-size:12px; font-weight:500; color:var(--colors-foreground-muted,var(--psc-muted,#71717a)); }
.psc-chip-card-file { display:block; margin-top:2px; font:12px/1.4 ui-monospace,SFMono-Regular,Menlo,monospace; color:var(--colors-foreground-muted,var(--psc-muted,#71717a)); }
.psc-chip-card blockquote { white-space:pre-wrap; margin:6px 0 8px; padding-left:8px; border-left:2px solid var(--colors-border,var(--psc-border,#e4e4e7)); color:var(--colors-foreground-muted,var(--psc-muted,#71717a)); font-size:13px; }
.psc-chip-card p { white-space:pre-wrap; margin:0; }
`;
