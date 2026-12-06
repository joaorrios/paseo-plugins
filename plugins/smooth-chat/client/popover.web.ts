import { icon } from "./icons.web";
import { CHIP_STYLES } from "./chips.web";
import { errorMessage, translate } from "../shared/i18n";

export interface PopupPosition {
  left: number;
  top: number;
  above: number;
}
export function openCommentPopup(options: {
  quote: string;
  comment?: string;
  title?: string;
  /** The title as shown, when it holds more than text (a `titleTag`); `title` still names the card. */
  heading?: readonly (string | Node)[];
  inputLabel?: string;
  placeholder?: string;
  submitLabel?: string;
  singleLine?: boolean;
  allowEmpty?: boolean;
  /** Message for a failed `onSave`; defaults to the attach failure. */
  failedLabel?(error: string): string;
  restoreFocus?: boolean;
  keepOpenOnScroll?: boolean;
  anchor?(): PopupPosition | null;
  position: PopupPosition;
  onSave(comment: string, signal: AbortSignal): Promise<void>;
  onDelete?(signal: AbortSignal): Promise<void>;
  onClose?(): void;
}) {
  const panel = document.createElement("form");
  panel.className = "psc-popup";
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-label", options.title ?? translate("commentPassage"));
  panel.dataset.sessionCommentEditor = "";
  const title = document.createElement("strong");
  title.textContent = options.title ?? translate("commentPassage");
  if (options.heading) {
    title.className = "psc-popup-title";
    title.replaceChildren(...options.heading);
  }
  const header = document.createElement("div");
  header.className = "psc-popup-header";
  const remove = document.createElement("button");
  remove.type = "button";
  remove.className = "psc-popup-icon";
  remove.setAttribute("aria-label", translate("removeComment"));
  remove.title = translate("removeComment");
  remove.append(icon("trash", 16));
  // Same anatomy as Paseo's browser "Anotar elemento" card: title, close, then ghost and
  // primary actions.
  const dismiss = document.createElement("button");
  dismiss.type = "button";
  dismiss.className = "psc-popup-icon";
  dismiss.setAttribute("aria-label", translate("close"));
  dismiss.title = translate("close");
  dismiss.append(icon("x", 16));
  const tools = document.createElement("div");
  tools.className = "psc-popup-tools";
  if (options.onDelete) tools.append(remove);
  tools.append(dismiss);
  header.append(title, tools);
  const quote = document.createElement("blockquote");
  quote.textContent = options.quote;
  const input = options.singleLine
    ? document.createElement("input")
    : document.createElement("textarea");
  input.value = options.comment ?? "";
  input.placeholder = options.placeholder ?? translate("yourCommentPlaceholder");
  input.setAttribute("aria-label", options.inputLabel ?? translate("yourComment"));
  const error = document.createElement("div");
  error.setAttribute("role", "alert");
  const actions = document.createElement("div");
  actions.className = "psc-popup-actions";
  const cancel = document.createElement("button");
  cancel.type = "button";
  cancel.className = "psc-popup-ghost";
  cancel.textContent = translate("cancel");
  const save = document.createElement("button");
  save.type = "submit";
  save.className = "psc-popup-primary";
  save.textContent = options.submitLabel ?? translate("attachComment");
  actions.append(cancel, save);
  panel.append(header, quote, input, error, actions);
  if (!options.quote) quote.remove();
  const previousFocus = document.activeElement;
  const events = new AbortController();
  let closed = false;
  let saving = false;
  let moveFrame = 0;
  const close = (restoreFocus = false) => {
    if (closed) return;
    closed = true;
    events.abort();
    cancelAnimationFrame(moveFrame);
    panel.remove();
    options.onClose?.();
    if (
      restoreFocus &&
      options.restoreFocus !== false &&
      previousFocus instanceof HTMLElement &&
      previousFocus.isConnected
    )
      previousFocus.focus({ preventScroll: true });
  };
  const reposition = () => {
    moveFrame = 0;
    const position = options.anchor?.() ?? options.position;
    const bounds = panel.getBoundingClientRect();
    panel.style.left = `${Math.max(12, Math.min(position.left, innerWidth - bounds.width - 12))}px`;
    const below = position.top + 8;
    const top =
      below + bounds.height <= innerHeight - 12 ? below : position.above - bounds.height - 8;
    panel.style.top = `${Math.max(12, Math.min(top, innerHeight - bounds.height - 12))}px`;
  };
  document.body.append(panel);
  reposition();
  input.focus();
  document.addEventListener(
    "focusin",
    (event) => {
      if (!panel.contains(event.target as Node)) close();
    },
    { capture: true, signal: events.signal },
  );
  document.addEventListener(
    "pointerdown",
    (event) => {
      if (!panel.contains(event.target as Node)) close();
    },
    { capture: true, signal: events.signal },
  );
  document.addEventListener(
    "keydown",
    (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        close(true);
      }
    },
    { capture: true, signal: events.signal },
  );
  const move = () => {
    if (!moveFrame) moveFrame = requestAnimationFrame(reposition);
  };
  window.addEventListener("resize", move, { signal: events.signal });
  window.addEventListener(
    "scroll",
    (event) => {
      if (event.target instanceof Node && !panel.contains(event.target)) {
        if (options.keepOpenOnScroll) move();
        else close();
      }
    },
    { capture: true, signal: events.signal },
  );
  cancel.addEventListener("click", () => close(true), { signal: events.signal });
  dismiss.addEventListener("click", () => close(true), { signal: events.signal });
  remove.addEventListener(
    "click",
    () => {
      if (saving || !options.onDelete) return;
      saving = true;
      remove.disabled = true;
      save.disabled = true;
      error.textContent = "";
      void options.onDelete(events.signal).then(
        () => close(true),
        (reason) => {
          saving = false;
          remove.disabled = false;
          save.disabled = false;
          error.textContent = translate("deleteFailed", { error: errorMessage(reason) });
        },
      );
    },
    { signal: events.signal },
  );
  panel.addEventListener(
    "submit",
    (event) => {
      event.preventDefault();
      if (saving || (!input.value.trim() && !options.allowEmpty)) return;
      saving = true;
      save.disabled = true;
      remove.disabled = true;
      cancel.disabled = false;
      error.textContent = "";
      void options.onSave(input.value.trim(), events.signal).then(
        () => close(true),
        (reason) => {
          saving = false;
          save.disabled = false;
          remove.disabled = false;
          cancel.disabled = false;
          error.textContent =
            options.failedLabel?.(errorMessage(reason)) ??
            translate("attachFailed", { error: errorMessage(reason) });
        },
      );
    },
    { signal: events.signal },
  );
  input.addEventListener(
    "keydown",
    (event) => {
      if (
        event instanceof KeyboardEvent &&
        (event.metaKey || event.ctrlKey) &&
        event.key === "Enter" &&
        !event.isComposing
      ) {
        event.preventDefault();
        panel.requestSubmit();
      }
    },
    { signal: events.signal },
  );
  return Object.assign(() => close(), {
    setQuote(text: string) {
      if (closed) return;
      quote.textContent = text;
      if (text) header.after(quote);
      else quote.remove();
      reposition();
    },
  });
}

/**
 * An object named in a card's title, such as the conversation a comment goes to: its icon and
 * name in a tag, drawn with the comment chips' frame, so it reads as a thing and not as words.
 */
export function titleTag(label: string, iconNode?: Node | null): HTMLElement {
  const tag = document.createElement("span");
  tag.className = "psc-popup-tag";
  tag.title = label;
  if (iconNode) {
    const slot = document.createElement("span");
    slot.className = "psc-popup-tag-icon";
    slot.append(iconNode);
    tag.append(slot);
  }
  const name = document.createElement("span");
  name.className = "psc-popup-tag-name";
  name.textContent = label;
  tag.append(name);
  return tag;
}

export const STYLES = `
[data-psc-hidden] { display:none!important; }
${CHIP_STYLES}
.psc-popup { position:fixed; z-index:2147483000; display:flex; flex-direction:column; gap:8px; box-sizing:border-box; width:min(420px,calc(100vw - 24px)); max-height:calc(100vh - 24px); overflow:auto; padding:12px; margin:0; color:var(--psc-fg,#202024); background:var(--psc-card,#fff); border:1px solid var(--psc-border,#8884); border-radius:8px; box-shadow:0 6px 16px #0000002e; font:14px/1.5 system-ui,sans-serif; }
.psc-popup strong { flex:1; min-width:0; font-weight:600; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.psc-popup .psc-popup-title { display:flex; align-items:center; gap:6px; white-space:nowrap; }
.psc-popup-tag { display:inline-flex; align-items:center; gap:6px; flex:0 1 auto; min-width:0; box-sizing:border-box; height:24px; padding:0 8px; border:1px solid var(--colors-border-accent,var(--psc-border,#e4e4e7)); border-radius:6px; background:var(--colors-surface1,var(--psc-surface1,#fafafa)); color:var(--colors-foreground,var(--psc-fg,#1a1a1e)); font-size:13px; font-weight:500; }
.psc-popup-tag-icon { flex:none; display:flex; align-items:center; justify-content:center; width:14px; height:14px; color:var(--colors-foreground-muted,var(--psc-muted,#71717a)); }
.psc-popup-tag-icon svg { display:block; width:14px; height:14px; }
.psc-popup-tag-name { min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.psc-popup blockquote { white-space:pre-wrap; overflow:auto; max-height:130px; border-left:2px solid var(--psc-border,#8885); margin:0 0 8px; padding-left:8px; color:var(--psc-muted,#6b6b70); font-size:13px; }
.psc-popup textarea,.psc-popup input { box-sizing:border-box; width:100%; min-height:64px; padding:8px; resize:vertical; border:1px solid var(--psc-border,#8885); border-radius:6px; background:var(--psc-surface1,#8881); color:inherit; font:inherit; outline-offset:2px; }
html .psc-popup :is(textarea,input):is(:focus,:focus-visible) { outline:none; border-color:color-mix(in srgb,var(--psc-border,#8885) 80%,var(--psc-fg,#202024)); }
.psc-popup textarea::placeholder,.psc-popup input::placeholder { color:var(--psc-muted,#6b6b70); }
.psc-popup input { min-height:36px; }
.psc-popup-actions { display:flex; justify-content:flex-end; gap:8px; }
.psc-popup-header { display:flex; align-items:center; justify-content:space-between; gap:8px; }
.psc-popup-tools { display:flex; align-items:center; gap:2px; }
.psc-popup button { cursor:pointer; font:inherit; color:inherit; }
.psc-popup .psc-popup-icon { display:flex; align-items:center; justify-content:center; width:24px; height:24px; padding:0; border:0; border-radius:6px; background:transparent; color:var(--psc-muted,#6b6b70); }
.psc-popup .psc-popup-icon:hover { color:var(--psc-fg,#202024); background:var(--psc-surface1,#8882); }
.psc-popup .psc-popup-ghost,.psc-popup .psc-popup-primary { min-height:28px; padding:0 12px; border:1px solid transparent; border-radius:12px; }
.psc-popup .psc-popup-ghost { background:transparent; color:var(--psc-muted,#6b6b70); }
.psc-popup .psc-popup-ghost:hover { color:var(--psc-fg,#202024); }
.psc-popup .psc-popup-primary { background:var(--psc-accent,#16794f); border-color:var(--psc-accent,#16794f); color:var(--psc-accent-fg,#fff); }
.psc-popup .psc-popup-primary:active { opacity:.85; }
.psc-popup button:disabled { opacity:.5; cursor:default; }
/* Selection bar: buttons inset by 3px, their corners concentric with the bar's (10 - 3 = 7). */
.psc-selection-group { position:fixed; z-index:2147482999; display:flex; align-items:stretch; gap:2px; padding:3px; overflow:hidden; border:1px solid #8884; border-radius:10px; background:var(--colors-surface0,var(--psc-card,#fff)); box-shadow:0 2px 8px #0002; }
.psc-selection-button { position:relative; cursor:pointer; border:0; border-radius:7px; margin:0; padding:4px 9px; font:14px/1.4 system-ui,sans-serif; color:var(--colors-foreground,var(--psc-fg,#202024)); background:transparent; outline:none; transition:background-color 80ms ease-out; }
.psc-selection-button + .psc-selection-button::before { content:""; position:absolute; left:-1.5px; top:7px; bottom:7px; width:1px; background:#8883; pointer-events:none; }
/* The text color over the bar, not surface tokens: themes such as Claude Code Light keep surface2 and surface3 so close to surface0 that a fill made of them did not show. */
.psc-selection-button:hover { background:color-mix(in srgb,var(--colors-foreground,var(--psc-fg,#202024)) 10%,transparent); }
.psc-selection-button:is(:hover,:active,:focus-visible)::before,.psc-selection-button:is(:hover,:active,:focus-visible) + .psc-selection-button::before { opacity:0; }
.psc-selection-button:active { background:color-mix(in srgb,var(--colors-foreground,var(--psc-fg,#202024)) 16%,transparent); }
.psc-selection-button:focus-visible { box-shadow:inset 0 0 0 2px var(--colors-accent,var(--psc-accent,#16794f)); }
.psc-selection-icon { display:flex; align-items:center; justify-content:center; padding:0 7px; color:var(--colors-foreground-muted,var(--psc-muted,#6b6b70)); }
.psc-selection-icon:hover,.psc-selection-icon:focus-visible { color:var(--colors-foreground,var(--psc-fg,#202024)); }
.psc-selection-icon svg { display:block; }
.psc-comment-marker { position:fixed; z-index:2147482997; display:flex; align-items:center; justify-content:center; box-sizing:border-box; width:20px; height:20px; margin:0; padding:0; border:0; border-radius:50% 50% 50% 4px; background:var(--psc-accent,#16794f); color:var(--psc-accent-fg,#fff); font:600 11px/1 system-ui,sans-serif; cursor:pointer; box-shadow:0 1px 3px #0002; }
.psc-comment-marker:hover,.psc-comment-marker[aria-expanded=true] { filter:brightness(.9); }
.psc-comment-marker[data-mode=edge] { font-size:10px; }
.psc-comment-marker:focus-visible { outline:2px solid var(--psc-accent,#16794f); outline-offset:3px; }
/* Sent comments: a row of chips above the text, like Paseo's own attachment row. */
.psc-sent-comments { display:flex; flex-direction:row; flex-wrap:wrap; gap:8px; min-width:0; margin:0; }
.psc-sent-comments[data-psc-before-text] { margin-bottom:8px; }
/* A long unbroken token (a base64 link) must wrap: its min-content width would otherwise widen Paseo's bubble past the pane, which right-aligns it and cuts the text on the left. */
.psc-message-markdown { color:var(--psc-fg,#202024); min-width:0; max-width:100%; overflow-wrap:anywhere; } .psc-message-markdown p { margin:0; } .psc-message-markdown > * + * { margin-top:8px; } .psc-message-markdown > :first-child { margin-top:0; } .psc-message-markdown > :last-child { margin-bottom:0; }
.psc-message-markdown pre { white-space:pre-wrap; overflow-wrap:anywhere; background:#8881; padding:8px; border-radius:6px; }
.psc-message-markdown blockquote { border-left:3px solid currentColor; margin-left:0; margin-right:0; padding-left:12px; }
.psc-message-markdown ul, .psc-message-markdown ol { padding-left:24px; margin-bottom:0; } .psc-message-markdown li { padding-left:2px; }
.psc-message-markdown code { font-family:monospace; background:#8881; border-radius:3px; } .psc-message-markdown pre code { background:none; }
.psc-message-markdown :is(h1,h2,h3,h4,h5,h6) { line-height:1.4; margin-bottom:0; }
::highlight(paseo-session-comments-attached) { background:#16794f24; background:color-mix(in srgb,var(--psc-accent,#16794f) 16%,transparent); }
::highlight(paseo-session-comments) { background:#e8bb4370; }
::highlight(paseo-session-comments-hover) { background:#16794f40; background:color-mix(in srgb,var(--psc-accent,#16794f) 30%,transparent); }
`;
