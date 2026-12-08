// The comment sheet on the phone. The desktop comments a selection; the app has no selection a
// plugin can read, so the sheet lists the agent's latest reply in passages. One tap on a passage
// opens a short form with the comment field focused and its attach button beside it, so both stay
// above the keyboard. The draft holds every comment in one pill; tapping that pill opens the
// sheet on their list, to edit or remove each. The draft's text is never touched.
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactElement,
} from "react";
import { Pressable, Text, View, type TextInput as NativeTextInput } from "react-native";
import type { PluginButtonContentProps, PluginClientContext } from "@getpaseo/plugin/client";
import { Icon, ScrollView, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import {
  EmptyState,
  KitProvider,
  LoadingLine,
  Notice,
  fontSize,
  radius,
  space,
  useKit,
  withAlpha,
} from "../kit";
import type { SentComment } from "../../shared/comments";
import {
  currentLocale,
  subscribeLocale,
  translate,
  type MessageKey,
  type Vars,
} from "../../shared/i18n";
import { plainPassage, repliesRpc, splitPassages, type Reply } from "../../shared/replies";
import { useLiveComposers } from "../composers";
import type { AppBridge, SheetRequest } from "./app";

/** Android's minimum comfortable touch target. */
const TOUCH = 44;

function useText() {
  const locale = useSyncExternalStore(subscribeLocale, currentLocale);
  return (key: MessageKey, vars?: Vars) => translate(key, vars, locale);
}

// Replies by agent, kept for the app's lifetime: a sheet opened again shows them at once and
// refreshes behind them. Agent IDs are unique across hosts.
const replyCache = new Map<string, Reply[]>();
const inFlight = new Map<string, Promise<Reply[]>>();

function fetchReplies(client: PluginClientContext, agentId: string): Promise<Reply[]> {
  const running = inFlight.get(agentId);
  if (running) return running;
  const request = client
    .rpc(repliesRpc, { agentId })
    .then(({ replies }) => {
      replyCache.set(agentId, replies);
      return replies;
    })
    .finally(() => inFlight.delete(agentId));
  inFlight.set(agentId, request);
  return request;
}

/** Refreshes an agent's replies after its turn, when its sheet was opened before. */
export function refreshCachedReplies(client: PluginClientContext, agentId: string): void {
  if (replyCache.has(agentId)) fetchReplies(client, agentId).catch(() => {});
}

function useReplies(client: PluginClientContext, agentId: string) {
  const [state, setState] = useState<{ replies: Reply[] | null; error: string | null }>(() => ({
    replies: replyCache.get(agentId) ?? null,
    error: null,
  }));
  useEffect(() => {
    let cancelled = false;
    fetchReplies(client, agentId)
      .then((replies) => {
        if (!cancelled) setState({ replies, error: null });
        return undefined;
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        // Cached replies stay on screen; only an empty sheet shows the failure.
        setState((current) =>
          current.replies
            ? current
            : { replies: null, error: error instanceof Error ? error.message : String(error) },
        );
      });
    return () => {
      cancelled = true;
    };
  }, [client, agentId]);
  return state;
}

/**
 * The comments in the draft, live. On Paseo 0.16 the sheet follows the agent's composer through
 * `useComposers` and renders on each change; before it, the bridge polls.
 */
function useDraftComments(bridge: AppBridge, serverId: string, agentId: string): SentComment[] {
  const live = useLiveComposers({ agentId }) !== undefined;
  const subscribe = useCallback(
    (listener: () => void) => bridge.subscribeDrafts(listener, live),
    [bridge, live],
  );
  const snapshot = useSyncExternalStore(subscribe, () =>
    JSON.stringify(bridge.draftComments(serverId, agentId)),
  );
  return useMemo(() => JSON.parse(snapshot) as SentComment[], [snapshot]);
}

function IconButton({
  icon,
  label,
  disabled,
  primary,
  onPress,
}: {
  icon: string;
  label: string;
  disabled?: boolean;
  primary?: boolean;
  onPress(): void;
}): ReactElement {
  const { colors } = useKit();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      hitSlop={2}
      style={({ pressed }) => ({
        width: TOUCH,
        height: TOUCH,
        borderRadius: radius.full,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: primary ? colors.accent : pressed ? colors.interaction : "transparent",
        opacity: disabled ? 0.35 : pressed && primary ? 0.8 : 1,
      })}
    >
      <Icon name={icon} size={20} color={primary ? colors.accentForeground : colors.foreground} />
    </Pressable>
  );
}

function Passage({
  text,
  code,
  onPress,
}: {
  text: string;
  code: boolean;
  onPress(): void;
}): ReactElement {
  const { colors } = useKit();
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: TOUCH,
        justifyContent: "center",
        paddingHorizontal: space[3],
        paddingVertical: space[2],
        borderRadius: radius.lg,
        borderWidth: 1,
        borderColor: pressed ? colors.accent : colors.border,
        backgroundColor: pressed ? withAlpha(colors.accent, 0.12) : "transparent",
      })}
    >
      <Text
        numberOfLines={8}
        style={{
          color: colors.foreground,
          fontSize: code ? fontSize.sm : 15,
          lineHeight: code ? 18 : 21,
          fontFamily: code ? "monospace" : undefined,
        }}
      >
        {text}
      </Text>
    </Pressable>
  );
}

function Quote({ text, lines }: { text: string; lines: number }): ReactElement {
  const { colors } = useKit();
  return (
    <Text
      numberOfLines={lines}
      style={{
        color: colors.foregroundMuted,
        fontSize: fontSize.sm,
        lineHeight: 19,
        paddingLeft: space[2],
        borderLeftWidth: 2,
        borderLeftColor: colors.accent,
      }}
    >
      {text}
    </Text>
  );
}

function fieldStyle(colors: ReturnType<typeof useKit>["colors"]) {
  return {
    minHeight: TOUCH,
    paddingHorizontal: space[3],
    paddingVertical: space[2],
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface1,
    color: colors.foreground,
    fontSize: 15,
  } as const;
}

/** The passages of one reply; a tap starts a comment on that passage. */
function PickPassage({
  replies,
  count,
  onPick,
  onList,
}: {
  replies: Reply[];
  count: number;
  onPick(quote: string): void;
  onList(): void;
}): ReactElement {
  const t = useText();
  const { colors } = useKit();
  // From the end: 0 is the latest reply.
  const [back, setBack] = useState(0);
  const reply = replies[replies.length - 1 - back];
  const passages = useMemo(
    () =>
      splitPassages(reply.text).map((raw) => ({
        text: plainPassage(raw),
        code: raw.startsWith("```") || raw.startsWith("~~~"),
      })),
    [reply],
  );
  return (
    <View style={{ gap: space[2] }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: space[1] }}>
        <IconButton
          icon="ChevronLeft"
          label={t("commentOlder")}
          disabled={back >= replies.length - 1}
          onPress={() => setBack(back + 1)}
        />
        <Text
          style={{
            flex: 1,
            textAlign: "center",
            color: colors.foregroundMuted,
            fontSize: fontSize.sm,
          }}
        >
          {t("commentReplyOf", { index: replies.length - back, count: replies.length })}
        </Text>
        <IconButton
          icon="ChevronRight"
          label={t("commentNewer")}
          disabled={back === 0}
          onPress={() => setBack(back - 1)}
        />
      </View>
      {count ? (
        <Pressable
          accessibilityRole="button"
          onPress={onList}
          style={({ pressed }) => ({
            minHeight: TOUCH,
            flexDirection: "row",
            alignItems: "center",
            gap: space[2],
            paddingHorizontal: space[3],
            borderRadius: radius.lg,
            backgroundColor: pressed ? colors.interaction : colors.surface1,
          })}
        >
          <Icon name="MessageSquareQuote" size={18} color={colors.foregroundMuted} />
          <Text style={{ flex: 1, color: colors.foreground, fontSize: 15 }}>
            {t(count === 1 ? "commentCountOne" : "commentCount", { count })}
          </Text>
          <Icon name="ChevronRight" size={18} color={colors.foregroundMuted} />
        </Pressable>
      ) : null}
      <Text style={{ color: colors.foregroundMuted, fontSize: fontSize.sm }}>
        {t("commentPickHint")}
      </Text>
      {passages.map((passage, index) => (
        <Passage
          key={`${reply.id}:${index}`}
          text={passage.text}
          code={passage.code}
          onPress={() => onPick(passage.text)}
        />
      ))}
    </View>
  );
}

/**
 * One comment: the passage, short, over the comment field and its button. Short on purpose: the
 * sheet rises with the keyboard, and the whole form stays in view while typing.
 */
function Compose({
  initial,
  editing,
  onBack,
  onDone,
}: {
  initial: SentComment;
  editing: boolean;
  onBack(): void;
  onDone(comment: SentComment): Promise<void>;
}): ReactElement {
  const t = useText();
  const { colors } = useKit();
  const toast = useToast();
  const [quote, setQuote] = useState(initial.quote);
  const [note, setNote] = useState(initial.comment);
  const [editQuote, setEditQuote] = useState(false);
  const [busy, setBusy] = useState(false);
  const field = useRef<NativeTextInput>(null);
  useEffect(() => {
    // After the sheet has laid out the form; focusing during its resize can be dropped.
    const timer = setTimeout(() => field.current?.focus(), 80);
    return () => clearTimeout(timer);
  }, []);
  const ready = quote.trim() !== "" && note.trim() !== "" && !busy;
  const submit = async () => {
    if (!ready) return;
    setBusy(true);
    try {
      await onDone({ quote: quote.trim(), comment: note.trim() });
    } catch (failure) {
      toast.error?.(failure instanceof Error ? failure.message : String(failure));
      setBusy(false);
    }
  };
  return (
    <View style={{ gap: space[3] }}>
      <View style={{ flexDirection: "row", alignItems: "flex-start", gap: space[1] }}>
        <IconButton icon="ChevronLeft" label={t("commentBack")} onPress={onBack} />
        <View style={{ flex: 1, paddingTop: space[2] }}>
          {editQuote ? (
            <TextInput
              value={quote}
              onChangeText={setQuote}
              multiline
              textAlignVertical="top"
              accessibilityLabel={t("commentQuoteLabel")}
              style={{ ...fieldStyle(colors), maxHeight: 120 }}
            />
          ) : (
            <Quote text={quote} lines={3} />
          )}
        </View>
        {editQuote ? null : (
          <IconButton
            icon="Pencil"
            label={t("commentEditPassage")}
            onPress={() => setEditQuote(true)}
          />
        )}
      </View>
      <View style={{ flexDirection: "row", alignItems: "flex-end", gap: space[2] }}>
        <TextInput
          ref={field}
          value={note}
          onChangeText={setNote}
          placeholder={t("commentNotePlaceholder")}
          placeholderTextColor={colors.foregroundMuted}
          multiline
          textAlignVertical="top"
          accessibilityLabel={t("commentNoteLabel")}
          style={{ ...fieldStyle(colors), flex: 1, maxHeight: 120 }}
        />
        <IconButton
          icon={editing ? "Check" : "Paperclip"}
          label={editing ? t("saveComment") : t("commentAdd")}
          primary
          disabled={!ready}
          onPress={() => void submit()}
        />
      </View>
    </View>
  );
}

/** The comments attached to the draft: tap one to edit it, or remove it. */
function AttachedList({
  comments,
  onEdit,
  onRemove,
  onMore,
}: {
  comments: SentComment[];
  onEdit(index: number): void;
  onRemove(index: number): void;
  onMore(): void;
}): ReactElement {
  const t = useText();
  const { colors } = useKit();
  return (
    <View style={{ gap: space[2] }}>
      {comments.map((comment, index) => (
        <View
          key={`${index}:${comment.quote}`}
          style={{
            flexDirection: "row",
            alignItems: "center",
            borderRadius: radius.lg,
            borderWidth: 1,
            borderColor: colors.border,
          }}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${t("commentEdit")} ${t("commentNumber", { number: index + 1 })}`}
            onPress={() => onEdit(index)}
            style={({ pressed }) => ({
              flex: 1,
              minHeight: TOUCH,
              gap: space[1],
              paddingHorizontal: space[3],
              paddingVertical: space[2],
              borderTopLeftRadius: radius.lg,
              borderBottomLeftRadius: radius.lg,
              backgroundColor: pressed ? colors.interaction : "transparent",
            })}
          >
            <Quote text={comment.quote} lines={2} />
            <Text numberOfLines={3} style={{ color: colors.foreground, fontSize: 15 }}>
              {comment.comment}
            </Text>
          </Pressable>
          <IconButton
            icon="Trash2"
            label={`${t("commentRemove")} ${t("commentNumber", { number: index + 1 })}`}
            onPress={() => onRemove(index)}
          />
        </View>
      ))}
      <Pressable
        accessibilityRole="button"
        onPress={onMore}
        style={({ pressed }) => ({
          minHeight: TOUCH,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "center",
          gap: space[2],
          borderRadius: radius.lg,
          backgroundColor: pressed ? colors.interaction : colors.surface1,
        })}
      >
        <Icon name="Plus" size={18} color={colors.foreground} />
        <Text style={{ color: colors.foreground, fontSize: 15 }}>{t("commentMore")}</Text>
      </Pressable>
    </View>
  );
}

type Screen =
  | { kind: "pick" }
  | { kind: "compose"; comment: SentComment; index: number | null; from: "pick" | "list" }
  | { kind: "list" };

function firstScreen(request: SheetRequest | null, comments: SentComment[]): Screen {
  if (request?.mode === "edit" && comments[request.index])
    return {
      kind: "compose",
      comment: comments[request.index],
      index: request.index,
      from: "list",
    };
  if (request?.mode === "list" && comments.length) return { kind: "list" };
  return { kind: "pick" };
}

function CommentSheet({
  client,
  bridge,
  props,
}: {
  client: PluginClientContext;
  bridge: AppBridge;
  props: PluginButtonContentProps;
}): ReactElement {
  const t = useText();
  const toast = useToast();
  const serverId = props.host.id;
  const agentId = props.context === "agent" ? props.agentId : "";
  const comments = useDraftComments(bridge, serverId, agentId);
  // Read once: closing and reopening the sheet starts on the replies.
  const [screen, setScreen] = useState<Screen>(() =>
    firstScreen(bridge.takeRequest(serverId, agentId), bridge.draftComments(serverId, agentId)),
  );
  const { replies, error } = useReplies(client, agentId);
  const save = (next: SentComment[]) => bridge.setComments(serverId, agentId, next);

  if (screen.kind === "compose") {
    const { index, from } = screen;
    return (
      <Compose
        key={index ?? "new"}
        initial={screen.comment}
        editing={index !== null}
        onBack={() => setScreen({ kind: from })}
        onDone={async (comment) => {
          const latest = bridge.draftComments(serverId, agentId);
          const next =
            index === null
              ? [...latest, comment]
              : latest.map((each, at) => (at === index ? comment : each));
          await save(next);
          const number = index === null ? next.length : index + 1;
          const name = t("commentNumber", { number });
          toast.show?.(
            index === null ? t("commentAdded", { number }) : t("commentSaved", { name }),
          );
          if (from === "list") setScreen({ kind: "list" });
          else props.close();
        }}
      />
    );
  }
  if (screen.kind === "list" && comments.length)
    return (
      <AttachedList
        comments={comments}
        onEdit={(index) =>
          setScreen({ kind: "compose", comment: comments[index], index, from: "list" })
        }
        onRemove={(index) => void save(comments.filter((_, at) => at !== index))}
        onMore={() => setScreen({ kind: "pick" })}
      />
    );
  if (error) return <Notice tone="danger" title={t("commentFailed")} description={error} />;
  if (!replies) return <LoadingLine label={t("commentLoading")} />;
  if (!replies.length) return <EmptyState title={t("commentNoReplies")} />;
  return (
    <PickPassage
      replies={replies}
      count={comments.length}
      onPick={(quote) =>
        setScreen({ kind: "compose", comment: { quote, comment: "" }, index: null, from: "pick" })
      }
      onList={() => setScreen({ kind: "list" })}
    />
  );
}

/**
 * The popover content of the "Comment" pill; a bottom sheet on the phone. Up to Paseo 0.19 the
 * surface scrolls itself (the sheet up to 80% of the screen, the popover up to 440), so the
 * content does not. From 0.20.0 (`rawPopover`) the surface is a raw canvas and the content
 * brings its own scroll view, as Paseo's plugin reference asks.
 */
export function createCommentSheet(
  client: PluginClientContext,
  bridge: AppBridge,
  rawPopover: boolean,
) {
  return function CommentSheetContent(props: PluginButtonContentProps): ReactElement {
    const body = <CommentSheet client={client} bridge={bridge} props={props} />;
    return (
      <KitProvider theme={props.theme} compact={props.layout.compact}>
        {rawPopover ? (
          <View style={{ flex: 1, minHeight: 0 }}>
            <ScrollView
              style={{ flex: 1 }}
              contentContainerStyle={{ padding: space[4], gap: space[3] }}
              keyboardShouldPersistTaps="handled"
            >
              {body}
            </ScrollView>
          </View>
        ) : (
          <View style={{ padding: space[4], gap: space[3] }}>{body}</View>
        )}
      </KitProvider>
    );
  };
}
