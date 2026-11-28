import React, {
  createContext,
  forwardRef,
  useCallback,
  useContext,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { ForwardRefRenderFunction } from "react";
import type { EditingTextInputProps } from "./input-types";
import type { ComposerTextInputHandle } from "./editor-types";
import type { ComposerContextValue, NativeInput } from "./host-contracts";
import type { AddonState } from "./state";
import { composerForNode } from "./composer-context.web";
import { RichTextInput } from "./rich-text-input.web";
import { takeTokenChoice } from "./composer-tokens";
import type { SuggestionStore } from "./prompt-suggestions.web";

export const ComposerContext = createContext<ComposerContextValue | null>(null);
export interface DraftBinding {
  key: string;
  replaceText(text: string): void;
}
export interface BridgeRegistry {
  state: AddonState;
  images?: import("./host-contracts").HostModules["images"];
  bindings: WeakMap<ComposerContextValue["textSource"], DraftBinding>;
  /** Claude Code's next-prompt suggestions, while that feature is on. */
  suggestions?: SuggestionStore | null;
  inputs: Set<{
    current: NativeInput | null;
    context: ComposerContextValue | null;
    root: HTMLElement | null;
  }>;
  onInstancesChanged(): void;
}
interface ActivationSnapshot {
  text: string;
  start: number;
  end: number;
  focused: boolean;
}
interface BridgeProps extends EditingTextInputProps {
  activationSnapshot?: ActivationSnapshot;
}
const ROOT_STYLE = {
  flex: 1,
  minWidth: 0,
  color: "inherit",
  position: "relative" as const,
  // Paseo 0.17.4 styles its input through a `> *` rule that reaches this element: width 100%
  // plus a right padding as wide as the "⌘L to focus" hint. With content-box sizing that pushed
  // this element, and the "Aa" button and the hint placed from its edge, past the composer's
  // border. The editor keeps its own room for both (`--psc-composer-trailing`).
  boxSizing: "border-box" as const,
  paddingRight: 0,
};
const HINT_STYLE = {
  position: "absolute" as const,
  // Left of the trailing controls the formatting toolbar reserves.
  right: "calc(var(--psc-composer-trailing, 32px) + 6px)",
  top: 3,
  pointerEvents: "none" as const,
  font: "11px/16px system-ui, sans-serif",
  padding: "0 5px",
  borderRadius: 4,
  border: "1px solid var(--psc-border, rgba(127,127,127,.4))",
  color: "var(--psc-muted, #6b6b70)",
};
const noSubscribe = () => () => {};
const noSnapshot = () => 0;
const SCROLL_STYLE = {
  maxHeight: "min(320px,45vh)",
  overflowY: "auto" as const,
};

function addPastedImages(context: ComposerContextValue, metadata: unknown[]) {
  const attachments = metadata.map((item) => ({ kind: "image", metadata: item }));
  context.onChangeAttachments((previous) => [...previous, ...attachments]);
}

export function createEditorBridge(
  registry: BridgeRegistry,
  original: ForwardRefRenderFunction<NativeInput, EditingTextInputProps>,
) {
  const PlainInput = forwardRef(original);
  return forwardRef<NativeInput, BridgeProps>(function EditorBridge(allProps, forwardedRef) {
    const { activationSnapshot, ...props } = allProps;
    const inherited = useContext(ComposerContext);
    const [owner, setOwner] = useState<ComposerContextValue | null>(null);
    const context = inherited ?? owner;
    useSyncExternalStore(registry.state.subscribe, registry.state.snapshot);
    const suggestions = registry.suggestions ?? null;
    useSyncExternalStore(
      suggestions?.subscribe ?? noSubscribe,
      suggestions?.snapshot ?? noSnapshot,
    );
    const serverId = context?.serverId?.trim() || null;
    const agentId = context?.agentId?.trim() || null;
    useEffect(
      () => (suggestions && serverId && agentId ? suggestions.watch(serverId, agentId) : undefined),
      [suggestions, serverId, agentId],
    );
    const [hasText, setHasText] = useState(Boolean(props.initialValue));
    const suggestion =
      suggestions && serverId && agentId && context?.inputMode !== "terminal"
        ? suggestions.get(serverId, agentId)
        : null;
    const offered = suggestion !== null && !hasText;
    const wantsRich =
      registry.state.enabled &&
      registry.state.editor &&
      context !== null &&
      context.inputMode !== "terminal";
    const [rich, setRich] = useState(wantsRich);
    const current = useRef<ComposerTextInputHandle | null>(null);
    const currentProps = useRef(props);
    currentProps.current = props;
    const composing = useRef(false);
    const root = useRef<HTMLDivElement>(null);
    const snapshot = useRef(
      activationSnapshot ?? { text: props.initialValue ?? "", start: 0, end: 0, focused: false },
    );
    const [seed, setSeed] = useState(props.initialValue ?? "");
    const pendingRestore = useRef(Boolean(activationSnapshot));
    const edited = useRef(false);
    const entry = useRef({
      current: null as NativeInput | null,
      context,
      root: null as HTMLElement | null,
    });
    entry.current.context = context;
    useLayoutEffect(() => {
      const resolved = composerForNode(root.current);
      if (resolved) setOwner(resolved);
      entry.current.root = root.current;
    }, [allProps]);
    const capture = useCallback(() => {
      const input = current.current;
      if (!input) return;
      const native = input.getNativeRef() as HTMLTextAreaElement | null;
      const selected = input.getSnapshot?.().selection;
      snapshot.current = {
        text: input.getText(),
        start: selected?.start ?? native?.selectionStart ?? 0,
        end: selected?.end ?? native?.selectionEnd ?? 0,
        focused: input.isFocused(),
      };
    }, []);
    useLayoutEffect(() => {
      if (wantsRich === rich || composing.current) return;
      capture();
      if (edited.current || !context) {
        const binding = context && registry.bindings.get(context.textSource);
        binding?.replaceText(snapshot.current.text);
      } else {
        // An untouched input only holds its seed. After a remount that seed can lag
        // behind the draft owner, so the owner's text wins and is not written back.
        const text = context.textSource.getSnapshot();
        snapshot.current = {
          ...snapshot.current,
          text,
          start: Math.min(snapshot.current.start, text.length),
          end: Math.min(snapshot.current.end, text.length),
        };
      }
      edited.current = false;
      setSeed(snapshot.current.text);
      pendingRestore.current = true;
      setRich(wantsRich);
    }, [wantsRich, rich, context, capture]);
    useLayoutEffect(() => {
      if (!pendingRestore.current) return;
      pendingRestore.current = false;
      const saved = snapshot.current;
      current.current?.replaceText(saved.text, { start: saved.start, end: saved.end });
      if (
        saved.focused &&
        (document.activeElement === document.body || root.current?.contains(document.activeElement))
      )
        current.current?.focus();
    }, [rich]);
    useLayoutEffect(() => {
      const mounted = entry.current;
      registry.inputs.add(mounted);
      registry.onInstancesChanged();
      return () => {
        registry.inputs.delete(mounted);
        registry.onInstancesChanged();
      };
    }, []);
    const selectionOf = () => current.current?.getSnapshot?.().selection ?? { start: 0, end: 0 };
    const select = (start: number, end: number) => {
      const active = current.current;
      const selected = selectionOf();
      if (!active || (selected.start === start && selected.end === end)) return;
      active.replaceText(active.getText(), { start, end }, "edit");
    };
    const facade = useRef<NativeInput | null>(null);
    if (!facade.current)
      facade.current = {
        focus: () => current.current?.focus(),
        blur: () => current.current?.blur(),
        isFocused: () => current.current?.isFocused() ?? false,
        getText: () => current.current?.getText() ?? snapshot.current.text,
        reset: () => {
          snapshot.current.text = "";
          setHasText(false);
          // Paseo clears the composer after a send: the suggestion it showed is spent.
          const owner = entry.current.context;
          if (owner?.serverId && owner.agentId)
            registry.suggestions?.consume(owner.serverId.trim(), owner.agentId.trim());
          current.current?.reset();
        },
        replaceText: (text, selection, mode) => {
          snapshot.current.text = text;
          setHasText(text.length > 0);
          const choice = takeTokenChoice(text);
          // Paseo puts the caret after an appended command; any other choice comes without one.
          const caretAtEnd = selection?.start === text.length && selection.end === text.length;
          if (choice && (choice.append ? caretAtEnd : !selection)) {
            if (current.current?.applyToken?.(choice)) return;
          }
          current.current?.replaceText(text, selection, mode ?? (selection ? "edit" : "replace"));
        },
        setSelection: (selection) => {
          const active = current.current;
          if (!active) return;
          if (active.setSelection) active.setSelection(selection);
          else active.replaceText(active.getText(), selection, "edit");
        },
        getNativeRef: () => {
          const input = current.current;
          const element = input?.getNativeRef() as HTMLTextAreaElement | null;
          if (!element || element.tagName === "TEXTAREA") return element;
          // The released MessageInput reads textarea-style offsets for mentions and voice insertion.
          // They must be offsets in serialized Markdown, rather than DOM text positions.
          if (!Object.hasOwn(element, "pscInput")) {
            Object.defineProperties(element, {
              pscInput: { value: true },
              value: {
                get: () => current.current?.getText() ?? "",
                set: (text: string) => current.current?.replaceText(text, undefined, "edit"),
              },
              // React restores selection after a commit by assigning both offsets, one at a time.
              selectionStart: {
                get: () => current.current?.getSnapshot?.().selection.start ?? 0,
                set: (start: number) => select(start, Math.max(start, selectionOf().end)),
              },
              selectionEnd: {
                get: () => current.current?.getSnapshot?.().selection.end ?? 0,
                set: (end: number) => select(Math.min(selectionOf().start, end), end),
              },
            });
            element.setSelectionRange = (start, end) => select(start ?? 0, end ?? 0);
          }
          return element;
        },
      };
    entry.current.current = facade.current;
    // Reattach when the inner editor changes: the 0.12.0 composer reads the native
    // element only when it receives the handle, to measure lines for fullscreen.
    useImperativeHandle(forwardedRef, () => facade.current!, [rich]);
    const common = {
      ...props,
      ...(offered ? { placeholder: suggestion } : {}),
      initialValue: seed,
      onChangeText: (text: string) => {
        edited.current = true;
        snapshot.current.text = text;
        setHasText(text.length > 0);
        currentProps.current.onChangeText?.(text);
      },
    };
    const tokenKey = useCallback(() => {
      const owner = entry.current.context;
      if (!owner) return null;
      // A composer mounted before the plugin loaded has no binding until Paseo re-renders
      // its draft owner, so an agent's key is built like Paseo's `buildDraftStoreKey`.
      if (owner.agentId?.trim() && owner.serverId?.trim())
        return `agent:${owner.serverId.trim()}:${owner.agentId.trim()}`;
      return registry.bindings.get(owner.textSource)?.key ?? null;
    }, []);
    const compositionStart = useCallback(() => {
      composing.current = true;
    }, []);
    const compositionEnd = useCallback(() => {
      composing.current = false;
      if (wantsRich !== rich)
        queueMicrotask(() => {
          capture();
          setSeed(snapshot.current.text);
          pendingRestore.current = true;
          setRich(wantsRich);
        });
    }, [wantsRich, rich, capture]);
    const pasteImages = useCallback((event: React.ClipboardEvent<HTMLDivElement>) => {
      const images = registry.images;
      const selectedContext = composerForNode(root.current);
      if (!images || !selectedContext || currentProps.current.editable === false) return;
      const files = images.collectImageFilesFromClipboardData(event.clipboardData);
      if (!files.length) return;
      event.preventDefault();
      event.stopPropagation();
      void images
        .filesToImageAttachments(files)
        .then((metadata) => {
          const live = composerForNode(root.current);
          if (live?.textSource === selectedContext.textSource) addPastedImages(live, metadata);
          return undefined;
        })
        .catch((error) => currentProps.current.onPasteError?.(String(error)));
    }, []);
    // Tab in an empty composer takes the suggestion, as in Claude Code.
    const takeSuggestion = (event: React.KeyboardEvent<HTMLDivElement>) => {
      if (event.key !== "Tab" || event.shiftKey || event.altKey || event.metaKey || event.ctrlKey)
        return;
      const input = facade.current;
      if (!suggestion || !serverId || !agentId || !input || input.getText()) return;
      event.preventDefault();
      event.stopPropagation();
      input.replaceText(suggestion, { start: suggestion.length, end: suggestion.length }, "edit");
      setHasText(true);
      suggestions?.consume(serverId, agentId);
    };
    return (
      <div
        ref={root}
        data-session-comments-input=""
        data-psc-suggestion={offered ? "" : undefined}
        style={offered ? { ...ROOT_STYLE, paddingRight: 44 } : ROOT_STYLE}
        onKeyDownCapture={takeSuggestion}
        onPasteCapture={pasteImages}
        onCompositionStart={compositionStart}
        onCompositionEnd={compositionEnd}
      >
        <div data-session-comments-scroll="" style={SCROLL_STYLE}>
          {rich ? (
            <RichTextInput {...common} tokenKey={tokenKey} ref={current} />
          ) : (
            <PlainInput {...common} ref={current} />
          )}
        </div>
        {offered ? (
          <span aria-hidden style={HINT_STYLE}>
            Tab
          </span>
        ) : null}
      </div>
    );
  });
}
