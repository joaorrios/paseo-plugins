import { Plugin } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import { outdent } from "./editor-commands";

export interface NativeShortcutRouter {
  resolveKeyboardShortcut(input: {
    event: Pick<
      KeyboardEvent,
      "key" | "code" | "repeat" | "shiftKey" | "metaKey" | "ctrlKey" | "altKey"
    > &
      Partial<Pick<KeyboardEvent, "target" | "isComposing" | "keyCode">>;
    chordState: { step: number };
  }): {
    match: { action: string; payload: unknown } | null;
    nextChordState: unknown;
    preventDefault: boolean;
  };
}

const editors = new WeakMap<HTMLElement, EditorView>();

function isModeCycle(
  match: ReturnType<NativeShortcutRouter["resolveKeyboardShortcut"]>["match"],
): boolean {
  const payload = match?.payload;
  return (
    match?.action === "message-input.action" &&
    typeof payload === "object" &&
    payload !== null &&
    "kind" in payload &&
    payload.kind === "mode-cycle"
  );
}

/** The rich editor whose root is `element`, if it is one of ours. */
export const editorView = (element: Element | null | undefined): EditorView | undefined =>
  element instanceof HTMLElement ? editors.get(element) : undefined;

export function editorKeyboardScope(): Plugin {
  return new Plugin({
    view(view) {
      editors.set(view.dom, view);
      return {
        destroy() {
          editors.delete(view.dom);
        },
      };
    },
  });
}

type ShortcutKey = Pick<
  KeyboardEvent,
  "key" | "code" | "shiftKey" | "metaKey" | "ctrlKey" | "altKey"
> &
  Partial<Pick<KeyboardEvent, "isComposing" | "keyCode">>;

/**
 * Shift+Tab in one of our rich editors that can reduce structure (a list item, a quote).
 * The host captures Shift+Tab before the editor to cycle agent modes; this exact editor
 * gets it only when it has something to outdent.
 */
function editorTakesShiftTab(event: ShortcutKey, target: unknown): boolean {
  if (
    event.key !== "Tab" ||
    !event.shiftKey ||
    event.metaKey ||
    event.ctrlKey ||
    event.altKey ||
    event.isComposing ||
    event.keyCode === 229 ||
    !(target instanceof HTMLElement)
  )
    return false;
  const element = target.closest<HTMLElement>("[data-rich-composer]");
  const view = element && editors.get(element);
  return !!view?.editable && !view.composing && outdent(view.state);
}

export function reserveEditorOutdent(router: NativeShortcutRouter): () => void {
  const original = router.resolveKeyboardShortcut;
  const resolve: NativeShortcutRouter["resolveKeyboardShortcut"] = (input) => {
    const result = original(input);
    const { event, chordState } = input;
    if (
      isModeCycle(result.match) &&
      chordState.step === 0 &&
      editorTakesShiftTab(event, event.target)
    )
      return { ...result, match: null, preventDefault: false };
    return result;
  };
  router.resolveKeyboardShortcut = resolve;
  return () => {
    if (router.resolveKeyboardShortcut === resolve) router.resolveKeyboardShortcut = original;
  };
}

/**
 * Paseo 0.20.0's keybinding registry. Its window listener hands `dispatchKeyDown` a copy of
 * the key fields without the target, so the focused element stands in for it.
 */
export interface KeybindingRegistry {
  dispatchKeyDown(event: ShortcutKey, context: unknown): unknown;
  getChordState?(): { step: number };
}

// What the registry returns for a key no binding takes: the event goes on untouched.
const UNHANDLED = {
  handled: false,
  chordPending: false,
  preventDefault: false,
  stopPropagation: false,
  binding: null,
};

/**
 * The 0.20.0 form of `reserveEditorOutdent` and `reserveCommentShortcut`: before the registry
 * matches a binding, Shift+Tab goes to an editor that can outdent and Cmd+L (Ctrl+L) to a
 * shown commentable selection.
 */
export function reserveKeybindings(
  registry: KeybindingRegistry,
  hasSelection: () => boolean,
): () => void {
  const original = registry.dispatchKeyDown;
  const dispatch: KeybindingRegistry["dispatchKeyDown"] = function (this: unknown, event, context) {
    if ((registry.getChordState?.().step ?? 0) === 0) {
      if (editorTakesShiftTab(event, document.activeElement)) return UNHANDLED;
      if (isCommentShortcut(event) && hasSelection()) return UNHANDLED;
    }
    return original.call(this, event, context);
  };
  registry.dispatchKeyDown = dispatch;
  return () => {
    if (registry.dispatchKeyDown === dispatch) registry.dispatchKeyDown = original;
  };
}

const isMac = () => /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

/** Cmd+L on macOS, Ctrl+L elsewhere: the same keys Paseo binds to focus the composer. */
export function isCommentShortcut(
  event: Pick<KeyboardEvent, "key" | "code" | "shiftKey" | "metaKey" | "ctrlKey" | "altKey"> &
    Partial<Pick<KeyboardEvent, "isComposing">>,
): boolean {
  const mac = isMac();
  return (
    (event.key?.toLowerCase() === "l" || event.code === "KeyL") &&
    !event.shiftKey &&
    !event.altKey &&
    !event.isComposing &&
    (mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey)
  );
}

export const COMMENT_SHORTCUT_LABEL = () => (isMac() ? "⌘L" : "Ctrl+L");

/** Cmd+Shift+L (Ctrl+Shift+L off macOS): ask the side chat about the selection. Paseo binds none. */
export function isSideChatShortcut(
  event: Pick<KeyboardEvent, "key" | "code" | "shiftKey" | "metaKey" | "ctrlKey" | "altKey"> &
    Partial<Pick<KeyboardEvent, "isComposing">>,
): boolean {
  // KeyboardEvent fields are prototype getters, so copy them by name.
  const { key, code, metaKey, ctrlKey, altKey, isComposing } = event;
  return (
    event.shiftKey &&
    isCommentShortcut({
      key,
      code,
      metaKey,
      ctrlKey,
      altKey,
      isComposing,
      shiftKey: false,
    })
  );
}

export const SIDE_CHAT_SHORTCUT_LABEL = () => (isMac() ? "⇧⌘L" : "Ctrl+Shift+L");

/**
 * Paseo resolves Cmd+L (Ctrl+L) to "focus message input" in a capturing window listener.
 * While a commentable selection is shown, the host lets the key go so the selection's
 * own handler opens the comment box; otherwise its result is untouched.
 */
export function reserveCommentShortcut(
  router: NativeShortcutRouter,
  hasSelection: () => boolean,
): () => void {
  const original = router.resolveKeyboardShortcut;
  const resolve: NativeShortcutRouter["resolveKeyboardShortcut"] = (input) => {
    const result = original(input);
    if (
      result.match &&
      input.chordState.step === 0 &&
      isCommentShortcut(input.event) &&
      hasSelection()
    )
      return { ...result, match: null, preventDefault: false };
    return result;
  };
  router.resolveKeyboardShortcut = resolve;
  return () => {
    if (router.resolveKeyboardShortcut === resolve) router.resolveKeyboardShortcut = original;
  };
}

/**
 * Option+Cmd+L (Ctrl+Alt+L off macOS): Context for the selection. Paseo binds none. Option
 * changes the key's character on macOS, so the physical key decides.
 */
export function isContextShortcut(
  event: Pick<KeyboardEvent, "key" | "code" | "shiftKey" | "metaKey" | "ctrlKey" | "altKey"> &
    Partial<Pick<KeyboardEvent, "isComposing">>,
): boolean {
  const mac = isMac();
  return (
    (event.code === "KeyL" || event.key?.toLowerCase() === "l") &&
    event.altKey &&
    !event.shiftKey &&
    !event.isComposing &&
    (mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey)
  );
}

export const CONTEXT_SHORTCUT_LABEL = () => (isMac() ? "⌥⌘L" : "Ctrl+Alt+L");
