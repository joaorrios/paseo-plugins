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

export function reserveEditorOutdent(router: NativeShortcutRouter): () => void {
  const original = router.resolveKeyboardShortcut;
  const resolve: NativeShortcutRouter["resolveKeyboardShortcut"] = (input) => {
    const result = original(input);
    const { event, chordState } = input;
    if (
      isModeCycle(result.match) &&
      event.key === "Tab" &&
      event.shiftKey &&
      !event.metaKey &&
      !event.ctrlKey &&
      !event.altKey &&
      !event.isComposing &&
      event.keyCode !== 229 &&
      chordState.step === 0 &&
      event.target instanceof HTMLElement
    ) {
      const element = event.target.closest<HTMLElement>("[data-rich-composer]");
      const view = element && editors.get(element);
      // The host captures Shift+Tab before the editor to cycle agent modes.
      // Leave it to ProseMirror only when this exact editor can reduce structure.
      if (view?.editable && !view.composing && outdent(view.state))
        return { ...result, match: null, preventDefault: false };
    }
    return result;
  };
  router.resolveKeyboardShortcut = resolve;
  return () => {
    if (router.resolveKeyboardShortcut === resolve) router.resolveKeyboardShortcut = original;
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
    isCommentShortcut({ key, code, metaKey, ctrlKey, altKey, isComposing, shiftKey: false })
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
