import { Plugin, type EditorState } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import type { MarkdownAction } from "./markdown";
import { applyHeading, setCodeBlock, toggleRichList, type HeadingLevel } from "./editor-commands";
import { icon, type IconName } from "./icons.web";
import { translate, type MessageKey } from "../shared/i18n";

export const FORMATTING_CSS = `
.psc-format-trigger { position:absolute; top:0; right:2px; z-index:2; width:26px; height:24px; padding:0; border:0; border-radius:5px; color:var(--psc-fg,#202024); background:var(--psc-card,#fff); font:12px system-ui,sans-serif; opacity:.65; cursor:pointer; }
.psc-format-trigger:hover,.psc-format-trigger[aria-expanded=true] { opacity:1; background:#8882; }
.psc-format-panel { position:fixed; z-index:2147482998; display:flex; align-items:center; flex-wrap:wrap; gap:3px; max-width:calc(100vw - 16px); box-sizing:border-box; padding:5px; border:1px solid #8884; border-radius:9px; background:var(--psc-card,#fff); color:var(--psc-fg,#202024); box-shadow:0 4px 18px #0002; font:14px system-ui,sans-serif; }
.psc-format-panel[hidden] { display:none; }
.psc-format-panel button,.psc-format-panel select { min-height:28px; border:0; border-radius:5px; padding:4px 7px; background:transparent; color:inherit; font:inherit; cursor:pointer; }
.psc-format-panel button:hover:not(:disabled),.psc-format-panel button:focus-visible { background:#8882; }
.psc-format-panel button:disabled { opacity:.4; cursor:default; }
.psc-format-panel button { display:inline-flex; align-items:center; justify-content:center; min-width:28px; }
.psc-format-panel svg { display:block; pointer-events:none; }
.psc-format-panel option { background:var(--psc-card,#fff); color:var(--psc-fg,#202024); }
`;

const ACTIONS: [MarkdownAction, IconName, MessageKey][] = [
  ["bold", "bold", "bold"],
  ["italic", "italic", "italic"],
  ["code", "code", "code"],
  ["quote", "quote", "quote"],
  ["link", "link", "link"],
];

/** A button an editor adds after the shared ones. */
export interface ToolbarButton {
  icon(): SVGSVGElement;
  /** Read when the panel is built. */
  label(): string;
  /** Read each time the panel updates; a disabled button stays in place. */
  enabled?(): boolean;
  run(): void;
}

export interface ToolbarOptions {
  buttons?: readonly ToolbarButton[];
  /** False keeps the panel from opening on its own for this selection; the trigger still opens it. */
  showFor?(state: EditorState): boolean;
  /** Adds "Code block" to the paragraph style menu. */
  codeBlock?: boolean;
}

function createToolbar(
  view: EditorView,
  format: (action: MarkdownAction) => void,
  options: ToolbarOptions,
) {
  const events = new AbortController();
  const owner =
    view.dom.closest<HTMLElement>("[data-session-comments-input]") ?? view.dom.parentElement!;
  const trigger = document.createElement("button");
  trigger.type = "button";
  trigger.className = "psc-format-trigger";
  trigger.textContent = "Aa";
  trigger.setAttribute("aria-label", translate("formatText"));
  trigger.setAttribute("aria-expanded", "false");
  trigger.setAttribute("aria-haspopup", "true");
  owner.append(trigger);
  const panel = document.createElement("div");
  panel.className = "psc-format-panel";
  panel.setAttribute("role", "toolbar");
  panel.setAttribute("aria-label", translate("formattingToolbar"));
  panel.hidden = true;
  document.body.append(panel);
  let pinned = false;
  let frame = 0;
  let observedHint: Element | null = null;
  let hintStyle: { right: string; top: string } | null = null;
  const restoreHint = () => {
    if (observedHint instanceof HTMLElement && hintStyle) {
      observedHint.style.right = hintStyle.right;
      observedHint.style.top = hintStyle.top;
    }
    hintStyle = null;
  };
  let controls = owner.parentElement;
  while (controls && getComputedStyle(controls).display === "contents")
    controls = controls.parentElement;
  const resize = new ResizeObserver(() => schedule());
  if (controls) resize.observe(controls);
  const siblings = new MutationObserver(() => schedule());
  if (controls) siblings.observe(controls, { childList: true });
  function layoutTrigger() {
    const bounds = owner.getBoundingClientRect();
    let trailing = 32;
    let hint: Element | null = null;
    // The released composer renders its focus shortcut as an absolute sibling.
    // Measure it instead of depending on its translated text or font width.
    for (const sibling of controls?.children ?? []) {
      if (!(sibling instanceof HTMLElement) || sibling.contains(owner)) continue;
      if (getComputedStyle(sibling).position !== "absolute") continue;
      const box = sibling.getBoundingClientRect();
      if (!box.width || !box.height || box.top >= bounds.top + 24 || box.bottom <= bounds.top)
        continue;
      trailing = Math.max(trailing, box.width + 42);
      hint = sibling;
    }
    if (hint !== observedHint) {
      restoreHint();
      if (observedHint) resize.unobserve(observedHint);
      if (hint) resize.observe(hint);
      observedHint = hint;
      if (hint instanceof HTMLElement) hintStyle = { right: hint.style.right, top: hint.style.top };
    }
    if (hint instanceof HTMLElement) {
      const parent = controls!.getBoundingClientRect();
      hint.style.right = `${parent.right - bounds.right + 34}px`;
      hint.style.top = `${bounds.top - parent.top + (24 - hint.getBoundingClientRect().height) / 2}px`;
    }
    trigger.style.right = "2px";
    owner.style.setProperty("--psc-composer-trailing", `${trailing}px`);
  }
  const heading = document.createElement("select");
  heading.setAttribute("aria-label", translate("paragraphStyle"));
  for (let level = 0; level <= 6; level++) {
    const option = document.createElement("option");
    option.value = String(level);
    option.textContent = level ? translate("heading", { level }) : translate("normalText");
    heading.append(option);
  }
  if (options.codeBlock) {
    const option = document.createElement("option");
    option.value = "code";
    option.textContent = translate("codeBlock");
    heading.append(option);
  }
  const hide = () => {
    pinned = false;
    panel.hidden = true;
    trigger.setAttribute("aria-expanded", "false");
  };
  function button(name: IconName | SVGSVGElement, title: string, action: () => void) {
    const element = document.createElement("button");
    element.type = "button";
    element.append(typeof name === "string" ? icon(name) : name);
    element.setAttribute("aria-label", title);
    element.title = title;
    element.addEventListener("pointerdown", (event) => event.preventDefault(), {
      signal: events.signal,
    });
    element.addEventListener("click", action, { signal: events.signal });
    panel.append(element);
    return element;
  }
  panel.append(heading);
  for (const [action, label, title] of ACTIONS)
    button(label, translate(title), () => format(action));
  button("list", translate("bulletList"), () => {
    toggleRichList(view);
    view.focus();
  });
  button("list-ordered", translate("numberedList"), () => {
    toggleRichList(view, true);
    view.focus();
  });
  const extraButtons = (options.buttons ?? []).map((extra) => ({
    extra,
    element: button(extra.icon(), extra.label(), () => {
      if (extra.enabled?.() !== false) extra.run();
    }),
  }));
  heading.addEventListener(
    "change",
    () => {
      if (heading.value !== "code")
        return applyHeading(view, Number(heading.value) as HeadingLevel);
      if (!view.editable || view.composing) return;
      setCodeBlock(view.state, view.dispatch, view);
      view.focus();
    },
    { signal: events.signal },
  );

  const update = () => {
    frame = 0;
    trigger.disabled = !view.editable;
    layoutTrigger();
    if (!owner.isConnected || !view.editable || view.composing) {
      hide();
      return;
    }
    const focused = panel.contains(document.activeElement);
    if (
      !pinned &&
      (!view.hasFocus() || view.state.selection.empty || options.showFor?.(view.state) === false) &&
      !focused
    ) {
      hide();
      return;
    }
    const scroll = view.dom.closest<HTMLElement>("[data-session-comments-scroll]") ?? view.dom;
    const bounds = scroll.getBoundingClientRect();
    const from = view.coordsAtPos(view.state.selection.from);
    const to = view.coordsAtPos(view.state.selection.to);
    const selection = {
      left: Math.min(from.left, to.left),
      top: Math.min(from.top, to.top),
      bottom: Math.max(from.bottom, to.bottom),
    };
    if (!pinned && (selection.bottom <= bounds.top || selection.top >= bounds.bottom)) {
      hide();
      return;
    }
    selection.top = Math.max(selection.top, bounds.top);
    selection.bottom = Math.min(selection.bottom, bounds.bottom);
    const anchor = pinned ? trigger.getBoundingClientRect() : selection;
    panel.hidden = false;
    trigger.setAttribute("aria-expanded", "true");
    const size = panel.getBoundingClientRect();
    const above = anchor.top - size.height - 8;
    const top = above >= 8 ? above : anchor.bottom + 8;
    panel.style.left = `${Math.max(8, Math.min(anchor.left, innerWidth - size.width - 8))}px`;
    panel.style.top = `${Math.max(8, Math.min(top, innerHeight - size.height - 8))}px`;
    for (const { extra, element } of extraButtons) element.disabled = extra.enabled?.() === false;
    const block = view.state.selection.$from.parent;
    heading.value =
      options.codeBlock && block.type.name === "code_block"
        ? "code"
        : String(block.type.name === "heading" ? block.attrs.level : 0);
  };
  const schedule = () => {
    if (!frame) frame = requestAnimationFrame(update);
  };
  trigger.addEventListener("pointerdown", (event) => event.preventDefault(), {
    signal: events.signal,
  });
  trigger.addEventListener(
    "click",
    () => {
      pinned = !pinned;
      if (pinned) update();
      else hide();
    },
    { signal: events.signal },
  );
  document.addEventListener("selectionchange", schedule, { signal: events.signal });
  document.addEventListener(
    "focusin",
    (event) => {
      if (
        event.target instanceof Node &&
        !owner.contains(event.target) &&
        !panel.contains(event.target)
      )
        hide();
      else schedule();
    },
    { signal: events.signal },
  );
  document.addEventListener(
    "pointerdown",
    (event) => {
      if (
        event.target instanceof Node &&
        !owner.contains(event.target) &&
        !panel.contains(event.target)
      )
        hide();
    },
    { capture: true, signal: events.signal },
  );
  panel.addEventListener(
    "keydown",
    (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        hide();
        view.focus();
      }
    },
    { signal: events.signal },
  );
  document.addEventListener("scroll", schedule, { capture: true, signal: events.signal });
  window.addEventListener("resize", schedule, { signal: events.signal });
  schedule();
  return {
    update: schedule,
    destroy() {
      events.abort();
      resize.disconnect();
      siblings.disconnect();
      restoreHint();
      owner.style.removeProperty("--psc-composer-trailing");
      cancelAnimationFrame(frame);
      panel.remove();
      trigger.remove();
    },
  };
}

export function formattingToolbar(
  format: (action: MarkdownAction) => void,
  options: ToolbarOptions = {},
): Plugin {
  return new Plugin({ view: (view) => createToolbar(view, format, options) });
}
