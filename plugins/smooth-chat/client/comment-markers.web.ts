import { isCommentAttachment, type SessionComment } from "../shared/comments";
import type { AddonState } from "./state";
import type { ComposerContextValue } from "./host-contracts";
import type { PopupPosition } from "./popover.web";
import { blockText, commentAnchorRange, commentBlock } from "./selection.web";
import { translate } from "../shared/i18n";

interface Binding {
  context: ComposerContextValue;
  scope: HTMLElement;
}
interface Candidate extends Binding {
  record: SessionComment;
  number: number;
}
interface PassageHighlight {
  add(range: Range): void;
  clear(): void;
}
type HighlightWindow = typeof globalThis & {
  Highlight?: new (...ranges: Range[]) => PassageHighlight;
  CSS: typeof CSS & { highlights?: Map<string, unknown> };
};
/** The passage being edited, stronger than the others. */
const ACTIVE_HIGHLIGHT = "paseo-session-comments";
/** Every passage with a comment attached to the composer. */
const ATTACHED_HIGHLIGHT = "paseo-session-comments-attached";
const SIZE = 26;
const rangeCache = new WeakMap<
  SessionComment["anchors"],
  { scope: HTMLElement; selected: Range[] }
>();

function ranges(binding: Binding, record: SessionComment): Range[] {
  if (
    record.source.serverId !== binding.context.serverId ||
    record.source.agentId !== binding.context.agentId
  )
    return [];
  if (
    record.anchors.some((anchor) => {
      const blocks = commentBlock(binding.scope, anchor.blockId);
      return (
        blocks.length !== 1 || blockText(blocks[0]).slice(anchor.start, anchor.end) !== anchor.text
      );
    })
  )
    return [];
  const cached = rangeCache.get(record.anchors);
  if (
    cached?.scope === binding.scope &&
    cached.selected.length === record.anchors.length &&
    cached.selected.every(
      (range, index) =>
        range.startContainer.isConnected &&
        range.endContainer.isConnected &&
        range.toString() === record.anchors[index].text,
    )
  )
    return cached.selected;
  const selected = record.anchors
    .map((anchor) => commentAnchorRange(binding.scope, anchor))
    .filter((range): range is Range => range !== null);
  rangeCache.set(record.anchors, { scope: binding.scope, selected });
  return selected;
}
function visibleRects(binding: Binding, selected: Range[]) {
  const scroll = binding.scope.querySelector('[data-testid="agent-chat-scroll"]') ?? binding.scope;
  const bounds = scroll.getBoundingClientRect();
  const clip = {
    top: Math.max(8, bounds.top),
    bottom: Math.min(innerHeight - 8, bounds.bottom),
    left: Math.max(8, bounds.left),
    right: Math.min(innerWidth - 8, bounds.right),
  };
  const rects = selected
    .flatMap((range) => Array.from(range.getClientRects()))
    .filter(
      (rect) =>
        rect.width > 0 &&
        rect.height > 0 &&
        rect.bottom > clip.top &&
        rect.top < clip.bottom &&
        rect.right > clip.left &&
        rect.left < clip.right,
    );
  return { rects, clip };
}

export function commentMarkers(options: {
  state: AddonState;
  bindings(): Binding[];
  edit(context: ComposerContextValue, record: SessionComment, position: PopupPosition): void;
  onHighlightChange?(visible: boolean): void;
}) {
  const events = new AbortController();
  const mounted = new Map<string, { button: HTMLButtonElement; candidate: Candidate }>();
  let active: { owner: ComposerContextValue["textSource"]; record: SessionComment } | null = null;
  let frame = 0;
  let wasVisible = false;
  const api = globalThis as HighlightWindow;
  // Commented passages are tinted through the CSS Custom Highlight API, which paints ranges
  // without touching Paseo's markup. Without it (older WebViews) only the bubbles show.
  const attached = api.Highlight && api.CSS.highlights ? new api.Highlight() : null;
  if (attached) api.CSS.highlights?.set(ATTACHED_HIGHLIGHT, attached);
  function highlight(bindings: Binding[]): boolean {
    api.CSS.highlights?.delete(ACTIVE_HIGHLIGHT);
    if (!active || !api.Highlight || !api.CSS.highlights) return false;
    const binding = bindings.find((entry) => entry.context.textSource === active!.owner);
    if (!binding || !options.state.hosts.get(binding.context.serverId)?.alive) {
      active = null;
      return false;
    }
    const selected = ranges(binding, active.record);
    if (selected.length) api.CSS.highlights.set(ACTIVE_HIGHLIGHT, new api.Highlight(...selected));
    return (
      selected.length > 0 &&
      selected.length === active.record.anchors.length &&
      selected.every((range) => {
        const { clip } = visibleRects(binding, [range]);
        const rects = Array.from(range.getClientRects()).filter(
          (rect) => rect.width > 0 && rect.height > 0,
        );
        return (
          rects.length > 0 &&
          rects.every(
            (rect) =>
              rect.top >= clip.top &&
              rect.bottom <= clip.bottom &&
              rect.left >= clip.left &&
              rect.right <= clip.right,
          )
        );
      })
    );
  }
  function candidates(bindings: Binding[]): Map<string, Candidate> {
    const result = new Map<string, Candidate>();
    for (const binding of bindings) {
      const { context } = binding;
      if (!options.state.hosts.get(context.serverId)?.alive || context.readOnly) continue;
      options.state.loadAgent(context.serverId, context.agentId);
      const attachments = context.attachments.filter(isCommentAttachment);
      attachments.forEach((attachment, index) => {
        const record = options.state.hosts.get(context.serverId)?.records[attachment.item.id];
        if (!record) return;
        const key = `${context.serverId}:${context.agentId}:${record.id}`;
        if (!result.has(key))
          result.set(key, {
            ...binding,
            record: { ...record, quote: attachment.item.subtitle, comment: attachment.item.title },
            number: index + 1,
          });
      });
    }
    return result;
  }
  const update = () => {
    frame = 0;
    const bindings = options.bindings();
    const visible = highlight(bindings);
    const current = candidates(bindings);
    const placed: { left: number; top: number }[] = [];
    attached?.clear();
    for (const [key, entry] of mounted)
      if (!current.has(key)) {
        entry.button.remove();
        mounted.delete(key);
      }
    for (const [key, candidate] of current) {
      const selected = ranges(candidate, candidate.record);
      // The passage being edited takes the active tint alone, so the two do not mix.
      const editing =
        active?.record.id === candidate.record.id && active.owner === candidate.context.textSource;
      if (!editing) for (const range of selected) attached?.add(range);
      const { rects, clip } = visibleRects(candidate, selected);
      const last = rects.at(-1);
      if (!last || clip.right - clip.left < SIZE || clip.bottom - clip.top < SIZE) {
        mounted.get(key)?.button.remove();
        mounted.delete(key);
        continue;
      }
      const initialLeft = Math.max(clip.left, Math.min(last.right + 8, clip.right - SIZE));
      let left = initialLeft;
      let top = Math.max(clip.top, Math.min(last.top - SIZE + 4, clip.bottom - SIZE));
      for (
        let attempt = 0;
        attempt < current.size &&
        placed.some(
          (point) => Math.abs(point.left - left) < SIZE + 4 && Math.abs(point.top - top) < SIZE + 4,
        );
        attempt++
      ) {
        left -= SIZE + 6;
        if (left < clip.left) {
          left = initialLeft;
          top = Math.max(clip.top, top - SIZE - 6);
        }
      }
      placed.push({ left, top });
      let entry = mounted.get(key);
      if (!entry) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "psc-comment-marker";
        button.dataset.pscDecoration = "";
        button.addEventListener("pointerdown", (event) => event.preventDefault(), {
          signal: events.signal,
        });
        button.addEventListener(
          "click",
          () => {
            const latest = candidates(options.bindings()).get(key);
            if (!latest) return;
            const box = button.getBoundingClientRect();
            options.edit(latest.context, latest.record, {
              left: box.left,
              top: box.bottom,
              above: box.top,
            });
          },
          { signal: events.signal },
        );
        entry = { button, candidate };
        const next = [...mounted.values()]
          .filter(
            (existing) =>
              existing.button.isConnected && existing.candidate.number > candidate.number,
          )
          .sort((first, second) => first.candidate.number - second.candidate.number)[0];
        mounted.set(key, entry);
        if (next) next.button.before(button);
        else document.body.append(button);
      }
      entry.candidate = candidate;
      entry.button.textContent = String(candidate.number);
      entry.button.setAttribute(
        "aria-label",
        translate("editMarker", { number: candidate.number }),
      );
      entry.button.setAttribute(
        "aria-expanded",
        String(
          active?.record.id === candidate.record.id &&
            active.owner === candidate.context.textSource,
        ),
      );
      entry.button.style.left = `${left}px`;
      entry.button.style.top = `${top}px`;
    }
    if (visible !== wasVisible) {
      wasVisible = visible;
      options.onHighlightChange?.(visible);
    }
  };
  const schedule = () => {
    if (!frame) frame = requestAnimationFrame(update);
  };
  const observer = new MutationObserver((mutations) => {
    if (
      mutations.some((mutation) => {
        const target =
          mutation.target instanceof Element ? mutation.target : mutation.target.parentElement;
        if (
          target?.closest(
            "[data-psc-decoration],.psc-popup,.psc-selection-group,.psc-selection-button",
          )
        )
          return false;
        return (
          [...mutation.addedNodes, ...mutation.removedNodes].some(
            (node) =>
              !(
                node instanceof Element &&
                node.matches(
                  "[data-psc-decoration],.psc-popup,.psc-selection-group,.psc-selection-button",
                )
              ),
          ) || mutation.type !== "childList"
        );
      })
    )
      schedule();
  });
  observer.observe(document.body, {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
    attributeFilter: ["class", "style"],
  });
  document.addEventListener("scroll", schedule, { capture: true, signal: events.signal });
  window.addEventListener("resize", schedule, { signal: events.signal });
  const unsubscribe = options.state.subscribe(schedule);
  schedule();
  return {
    setActive(context?: ComposerContextValue, record?: SessionComment): boolean {
      active = context && record ? { owner: context.textSource, record } : null;
      const visible = highlight(options.bindings());
      wasVisible = visible;
      schedule();
      return visible;
    },
    position(context: ComposerContextValue, record: SessionComment): PopupPosition | null {
      const entry = mounted.get(`${context.serverId}:${context.agentId}:${record.id}`);
      if (!entry || entry.candidate.context.textSource !== context.textSource) return null;
      const box = entry.button.getBoundingClientRect();
      return { left: box.left, top: box.bottom, above: box.top };
    },
    dispose() {
      events.abort();
      observer.disconnect();
      unsubscribe();
      cancelAnimationFrame(frame);
      for (const { button } of mounted.values()) button.remove();
      mounted.clear();
      api.CSS.highlights?.delete(ACTIVE_HIGHLIGHT);
      if (attached && api.CSS.highlights?.get(ATTACHED_HIGHLIGHT) === attached)
        api.CSS.highlights.delete(ATTACHED_HIGHLIGHT);
    },
  };
}
