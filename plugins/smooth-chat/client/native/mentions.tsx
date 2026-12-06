// Mention previews on the phone (Android). The first tap on a file or GitHub link in an agent's
// reply shows a card at the tap: a thumbnail or the first lines of a file of the workspace, or what
// a GitHub link says it opens (repository, kind, path or number, branch), plus the title and state
// of a pull request, issue or commit. Tapping the card, its Open button or the link again
// opens it as Paseo would; tapping anywhere else closes the card. Paseo's own link handling is
// reached through `./mention-patches`; without those modules links open as before.
import {
  createElement,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactElement,
} from "react";
import {
  ActivityIndicator,
  Appearance,
  Image,
  Modal,
  PixelRatio,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
  type GestureResponderEvent,
  type LayoutChangeEvent,
} from "react-native";
import type { PluginClientContext } from "@getpaseo/plugin/client";
import { translate, type MessageKey } from "../../shared/i18n";
import {
  classifyMention,
  mentionPreviewRpc,
  type FileMention,
  type FilePreview,
  type GitHubMention,
  type GitHubPreview,
  type Mention,
  type MentionPreview,
  type TextPreview,
} from "../../shared/mentions";
import { Icon } from "@getpaseo/plugin/client/ui";
import {
  fileCaption,
  GITHUB_MARK,
  githubHasDetails,
  githubHeader,
  githubMeta,
  hitOf,
  stateKey,
} from "../mention-format";
import { TOKEN_COLORS, tokenize } from "../mention-highlight";
import {
  installMentionPatches,
  mentionModules,
  type MentionPress,
  type MentionModules,
} from "./mention-patches";

const CACHE_TTL = 60_000;
/** A tap this close to the link, while its card is up, opens it. */
const SAME_TAP = 32;
const CARD_WIDTH = 340;
const MARGIN = 12;
/** Kept clear at the top, for the status bar. */
const TOP_CLEAR = 40;

interface Card {
  id: number;
  host: number;
  press: MentionPress;
  mention: Mention;
  anchor: { x: number; y: number } | null;
  preview: MentionPreview | null;
  failed: boolean;
}

interface Touch {
  host: number;
  x: number;
  y: number;
  at: number;
  /** The touch event's own time, the same for every stack it passes. */
  stamp: number;
}

interface Palette {
  card: string;
  inset: string;
  text: string;
  muted: string;
  border: string;
  accent: string;
  open: string;
  merged: string;
  closed: string;
  add: string;
  remove: string;
  tone: "light" | "dark";
}

function luminance(color: string): number | null {
  const hex = /^#([0-9a-f]{6})/i.exec(color)?.[1];
  if (!hex) return null;
  const [r, g, b] = [0, 2, 4].map((at) => parseInt(hex.slice(at, at + 2), 16));
  return 0.299 * r! + 0.587 * g! + 0.114 * b!;
}

/** Paseo's current theme, read from the app's Unistyles runtime; a plain one without it. */
function palette(unistyles: Record<string, unknown> | null): Palette {
  let colors: Record<string, string> = {};
  try {
    const runtime = unistyles?.UnistylesRuntime as { getTheme?: () => unknown } | undefined;
    const theme = runtime?.getTheme?.() as { colors?: Record<string, string> } | undefined;
    if (theme?.colors && typeof theme.colors.foreground === "string") colors = theme.colors;
  } catch {
    // The plain palette below.
  }
  const dark =
    colors.surface0 !== undefined
      ? (luminance(colors.surface0) ?? 255) < 128
      : Appearance.getColorScheme() === "dark";
  const plain = dark
    ? { surface0: "#18181b", surface2: "#27272a", foreground: "#fafafa", muted: "#a1a1aa" }
    : { surface0: "#ffffff", surface2: "#f4f4f5", foreground: "#18181b", muted: "#71717a" };
  return {
    card: colors.popover ?? colors.surface0 ?? plain.surface0,
    inset: colors.surface2 ?? plain.surface2,
    text: colors.popoverForeground ?? colors.foreground ?? plain.foreground,
    muted: colors.foregroundMuted ?? plain.muted,
    border: colors.border ?? (dark ? "#3f3f46" : "#e4e4e7"),
    accent: colors.accent ?? (dark ? "#60a5fa" : "#2563eb"),
    open: colors.statusSuccess ?? (dark ? "#6cb17b" : "#3e704a"),
    merged: colors.statusMerged ?? (dark ? "#a890d5" : "#7347af"),
    closed: colors.statusDanger ?? (dark ? "#d8847b" : "#9d433b"),
    add: colors.diffAddition ?? (dark ? "#4ade80" : "#16a34a"),
    remove: colors.diffDeletion ?? (dark ? "#ef4444" : "#dc2626"),
    tone: dark ? "dark" : "light",
  };
}

const MONO = Platform.select({ ios: "Menlo", default: "monospace" });

// ---- Cards ----

function Note({ text, colors }: { text: MessageKey; colors: Palette }): ReactElement {
  return (
    <Text style={[styles.note, { color: colors.muted, borderColor: colors.border }]}>
      {translate(text)}
    </Text>
  );
}

function Code({
  text,
  hit,
  colors,
}: {
  text: TextPreview;
  hit: { start?: number; end?: number };
  colors: Palette;
}): ReactElement {
  const lines = useMemo(() => {
    const result: { text: string; kind?: string }[][] = [[]];
    for (const token of tokenize(text.head, text.language))
      token.text.split("\n").forEach((part, index) => {
        if (index > 0) result.push([]);
        if (part) result.at(-1)!.push({ text: part, kind: token.kind ?? undefined });
      });
    return result;
  }, [text]);
  const tokens = TOKEN_COLORS[colors.tone] as Record<string, string>;
  return (
    <View style={[styles.code, { backgroundColor: colors.inset, borderColor: colors.border }]}>
      {lines.map((line, index) => {
        const number = text.firstLine + index;
        const marked = !!hit.start && number >= hit.start && number <= (hit.end ?? hit.start);
        return (
          <View
            key={number}
            style={[styles.codeLine, marked && { backgroundColor: `${colors.accent}24` }]}
          >
            <Text style={[styles.codeNumber, { color: colors.muted }]}>{number}</Text>
            <Text numberOfLines={1} style={[styles.codeText, { color: colors.text }]}>
              {line.length
                ? line.map((token, at) =>
                    token.kind ? (
                      <Text key={at} style={{ color: tokens[token.kind] }}>
                        {keepSpaces(token.text)}
                      </Text>
                    ) : (
                      keepSpaces(token.text)
                    ),
                  )
                : " "}
            </Text>
          </View>
        );
      })}
    </View>
  );
}

function Media({ uri, colors }: { uri: string; colors: Palette }): ReactElement {
  return (
    <View style={[styles.media, { backgroundColor: colors.inset, borderColor: colors.border }]}>
      <Image source={{ uri }} style={styles.image} resizeMode="contain" />
    </View>
  );
}

function Caption({
  title,
  details,
  colors,
  onOpen,
}: {
  title: string;
  details: string;
  colors: Palette;
  onOpen(): void;
}): ReactElement {
  return (
    <View style={styles.caption}>
      <View style={styles.captionWords}>
        <Text numberOfLines={1} style={[styles.captionTitle, { color: colors.text }]}>
          {title}
        </Text>
        {details ? (
          <Text
            numberOfLines={1}
            ellipsizeMode="head"
            style={[styles.captionDetails, { color: colors.muted }]}
          >
            {details}
          </Text>
        ) : null}
      </View>
      <OpenButton colors={colors} onOpen={onOpen} />
    </View>
  );
}

function OpenButton({ colors, onOpen }: { colors: Palette; onOpen(): void }): ReactElement {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onOpen}
      hitSlop={8}
      style={({ pressed }) => [
        styles.open,
        { borderColor: colors.border },
        pressed && { backgroundColor: colors.inset },
      ]}
    >
      <Text style={[styles.openText, { color: colors.text }]}>{translate("mentionOpen")}</Text>
    </Pressable>
  );
}

function FileBody({
  preview,
  hit,
  colors,
  onOpen,
}: {
  preview: FilePreview;
  hit: { start?: number; end?: number };
  colors: Palette;
  onOpen(): void;
}): ReactElement {
  const { title, details } = fileCaption(preview);
  return (
    <>
      {preview.image ? (
        <Media uri={preview.image.uri} colors={colors} />
      ) : preview.text ? (
        <Code text={preview.text} hit={hit} colors={colors} />
      ) : (
        <Note text="mentionNoPreview" colors={colors} />
      )}
      <Caption title={title} details={details} colors={colors} onOpen={onOpen} />
    </>
  );
}

const GITHUB_ICON = {
  svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><path fill="currentColor" d="${GITHUB_MARK}"/></svg>`,
};

/**
 * A GitHub link's card. The top comes from the link alone, so it names what a tap opens; a pull
 * request, issue, commit or repository adds its title and state when the host can read them.
 */
function GitHubBody({
  mention,
  details,
  waiting,
  colors,
  onOpen,
}: {
  mention: GitHubMention;
  details: GitHubPreview | null;
  waiting: boolean;
  colors: Palette;
  onOpen(): void;
}): ReactElement {
  const head = githubHeader(mention);
  const meta = details ? githubMeta(details) : null;
  const stateColor =
    details?.state === "open"
      ? colors.open
      : details?.state === "merged"
        ? colors.merged
        : details?.state === "closed"
          ? colors.closed
          : colors.muted;
  return (
    <View style={styles.github}>
      <View style={styles.githubTop}>
        <Icon icon={GITHUB_ICON} size={16} color={colors.text} />
        <Text numberOfLines={1} style={[styles.githubRepo, { color: colors.text }]}>
          {head.repo}
        </Text>
        <OpenButton colors={colors} onOpen={onOpen} />
      </View>
      <View style={styles.githubKind}>
        <Text style={[styles.kind, { color: colors.muted, backgroundColor: colors.inset }]}>
          {head.type}
        </Text>
        {head.target ? (
          <Text
            numberOfLines={1}
            ellipsizeMode="head"
            style={[styles.githubTarget, { color: colors.text }]}
          >
            {head.target}
          </Text>
        ) : null}
      </View>
      {head.ref || head.lines ? (
        <View style={styles.githubWhere}>
          {head.ref ? <Icon name="GitBranch" size={12} color={colors.muted} /> : null}
          <Text numberOfLines={1} style={[styles.githubWhereText, { color: colors.muted }]}>
            {[head.ref, head.lines].filter(Boolean).join(" · ")}
          </Text>
        </View>
      ) : null}
      {details?.title && details.title !== head.repo ? (
        <Text numberOfLines={3} style={[styles.githubTitle, { color: colors.text }]}>
          {details.title}
        </Text>
      ) : null}
      {details?.description ? (
        <Text numberOfLines={3} style={{ color: colors.muted, fontSize: 13 }}>
          {details.description}
        </Text>
      ) : null}
      {meta && details ? (
        <View style={styles.meta}>
          {details.state ? (
            <Text style={[styles.state, { backgroundColor: stateColor, color: colors.card }]}>
              {translate(stateKey(details.state))}
            </Text>
          ) : null}
          {[meta.author, meta.date].map((text, at) =>
            text ? (
              <Text key={at} style={[styles.metaText, { color: colors.muted }]}>
                {text}
              </Text>
            ) : null,
          )}
          {meta.additions && meta.deletions ? (
            <Text style={styles.metaText}>
              <Text style={{ color: colors.add }}>{meta.additions}</Text>{" "}
              <Text style={{ color: colors.remove }}>{meta.deletions}</Text>
            </Text>
          ) : null}
          {meta.comments ? (
            <Text style={[styles.metaText, { color: colors.muted }]}>{meta.comments}</Text>
          ) : null}
          {details.unavailable ? (
            <Text style={[styles.metaText, { color: colors.muted }]}>
              {translate("mentionUnavailable")}
            </Text>
          ) : null}
        </View>
      ) : null}
      {waiting ? <ActivityIndicator size="small" color={colors.muted} style={styles.wait} /> : null}
    </View>
  );
}

function waitingTitle(mention: FileMention, href: string): string {
  return mention.path.slice(mention.path.lastIndexOf("/") + 1) || href;
}

// ---- The installation ----

interface Store {
  card: Card | null;
  touch: Touch | null;
  hosts: Set<number>;
  listeners: Set<() => void>;
}

/** Turns mention previews on for this app; returns the stop. Null when the app's modules differ. */
export function installNativeMentions(
  client: PluginClientContext,
  buildKey: string | null,
  load?: (id: number) => Record<string, unknown> | undefined,
): (() => void) | null {
  const state = (shared.smoothChatMentions ??= createShared());
  if (!state.modules) {
    const modules = mentionModules(buildKey, load);
    if (!modules) return null;
    state.modules = modules;
  }
  state.clients.add(client);
  if (state.clients.size === 1) state.restore = installMentionPatches(state.modules, state.ui);
  return () => {
    state.clients.delete(client);
    for (const [serverId, known] of state.hostClients)
      if (known === client) state.hostClients.delete(serverId);
    if (state.clients.size) return;
    state.restore?.();
    state.restore = null;
    state.close();
  };
}

// One installation for every host the phone is connected to: the app's modules are shared.
const shared = globalThis as typeof globalThis & { smoothChatMentions?: Shared };
interface Shared {
  modules: MentionModules | null;
  clients: Set<PluginClientContext>;
  /** The client that answered for a server's workspaces before. */
  hostClients: Map<string, PluginClientContext>;
  restore: (() => void) | null;
  ui: Parameters<typeof installMentionPatches>[1];
  close(): void;
}

function createShared(): Shared {
  const store: Store = { card: null, touch: null, hosts: new Set(), listeners: new Set() };
  const emit = () => {
    for (const listener of store.listeners) listener();
  };
  const subscribe = (listener: () => void) => {
    store.listeners.add(listener);
    return () => store.listeners.delete(listener);
  };
  const cache = new Map<string, { at: number; value: Promise<MentionPreview> }>();
  const missing = new Set<string>();
  let nextCard = 0;
  let nextHost = 0;

  const self: Shared = {
    modules: null,
    clients: new Set(),
    hostClients: new Map(),
    restore: null,
    ui: { press, wrapStack },
    close() {
      store.card = null;
      cache.clear();
      emit();
    },
  };

  /** Asks the host that knows the workspace; the phone cannot tell which host a client is. */
  async function ask(
    serverId: string,
    input: { workspace: string; target: string; size: number },
  ): Promise<MentionPreview> {
    const known = self.hostClients.get(serverId);
    if (known && self.clients.has(known)) {
      const answer = await known.rpc(mentionPreviewRpc, input);
      if (answer.kind !== "foreign") return answer;
    }
    const clients = [...self.clients];
    let failure: unknown = null;
    const answers = await Promise.all(
      clients.map((candidate) =>
        candidate.rpc(mentionPreviewRpc, input).catch((error: unknown) => {
          failure = error;
          return null;
        }),
      ),
    );
    const at = answers.findIndex((answer) => answer && answer.kind !== "foreign");
    if (at >= 0) {
      self.hostClients.set(serverId, clients[at]!);
      return answers[at]!;
    }
    if (failure) throw failure;
    return { kind: "foreign" };
  }

  function previewOf(press: MentionPress, serverId: string, workspace: string) {
    const size = Math.min(720, Math.round(180 * Math.max(1, PixelRatio.get())));
    const target = press.source.href;
    const key = `${serverId}\0${workspace}\0${target}\0${size}`;
    const known = cache.get(key);
    if (known && Date.now() - known.at < CACHE_TTL) return known.value;
    const value = ask(serverId, { workspace, target, size });
    cache.set(key, { at: Date.now(), value });
    value.catch(() => cache.delete(key));
    if (cache.size > 300) cache.delete(cache.keys().next().value!);
    return value;
  }

  function close() {
    if (!store.card) return;
    store.card = null;
    emit();
  }

  function openCard(card: Card) {
    close();
    const { preview, press } = card;
    // A file opens by its real path, which Paseo reads as a file of the workspace whatever its kind.
    if (preview?.kind === "file") press.openSource({ href: preview.absolute, text: preview.path });
    else press.open();
  }

  function press(press: MentionPress): boolean {
    const mention = classifyMention(press.source.href);
    const { serverId = "", workspaceRoot } = press.chat;
    if (!mention || !workspaceRoot) return false;
    const missingKey = `${serverId}\0${workspaceRoot}\0${press.source.href}`;
    if (missing.has(missingKey)) return false;
    const touch = store.touch && Date.now() - store.touch.at < 2_000 ? store.touch : null;
    const host = touch?.host ?? [...store.hosts].at(-1);
    if (host === undefined) return false;
    const card: Card = {
      id: (nextCard += 1),
      host,
      press,
      mention,
      anchor: touch && { x: touch.x, y: touch.y },
      preview: null,
      failed: false,
    };
    store.card = card;
    emit();
    // A file or folder on GitHub shows what its link says; nothing is read for it.
    if (mention.type === "github" && !githubHasDetails(mention)) return true;
    previewOf(press, serverId, workspaceRoot).then(
      (preview) => {
        if (store.card?.id !== card.id) return;
        if (preview.kind === "missing" && press.ours) {
          // A name that only looked like a file: no card, and later taps leave it to Paseo.
          missing.add(missingKey);
          return close();
        }
        store.card = { ...card, preview };
        emit();
      },
      () => {
        if (store.card?.id !== card.id) return;
        store.card = { ...card, failed: true };
        emit();
      },
    );
    return true;
  }

  function useCard(host: number): Card | null {
    return useSyncExternalStore(subscribe, () => (store.card?.host === host ? store.card : null));
  }

  function Popover({ card }: { card: Card }): ReactElement {
    const { width, height } = useWindowDimensions();
    const [size, setSize] = useState<number | null>(null);
    const colors = useMemo(() => palette(self.modules?.unistyles ?? null), []);
    const cardWidth = Math.min(CARD_WIDTH, width - MARGIN * 2);
    const anchor = card.anchor ?? { x: width / 2, y: height / 2 };
    const left = Math.max(MARGIN, Math.min(anchor.x - 32, width - cardWidth - MARGIN));
    const below = anchor.y + 18;
    const top =
      size === null
        ? below
        : below + size + MARGIN <= height || anchor.y - 18 - size < TOP_CLEAR
          ? Math.min(below, Math.max(TOP_CLEAR, height - size - MARGIN))
          : anchor.y - 18 - size;
    const open = () => openCard(card);
    const tapOutside = (event: GestureResponderEvent) => {
      const { pageX, pageY } = event.nativeEvent;
      const again =
        card.anchor &&
        Math.abs(pageX - card.anchor.x) < SAME_TAP &&
        Math.abs(pageY - card.anchor.y) < SAME_TAP;
      if (again) open();
      else close();
    };
    const { preview, mention, press } = card;
    let content: ReactElement;
    if (mention.type === "github") {
      const details = preview?.kind === "github" ? preview : null;
      content = (
        <GitHubBody
          mention={mention}
          details={details}
          waiting={!details && !card.failed && githubHasDetails(mention)}
          colors={colors}
          onOpen={open}
        />
      );
    } else if (card.failed)
      content = (
        <>
          <Note text="mentionFailed" colors={colors} />
          <Caption
            title={waitingTitle(mention, press.source.href)}
            details=""
            colors={colors}
            onOpen={open}
          />
        </>
      );
    else if (!preview)
      content = (
        <>
          <View style={[styles.loading, { borderColor: colors.border }]}>
            <ActivityIndicator size="small" color={colors.muted} />
            <Text style={{ color: colors.muted, fontSize: 13 }}>{translate("mentionLoading")}</Text>
          </View>
          <Caption
            title={waitingTitle(mention, press.source.href)}
            details=""
            colors={colors}
            onOpen={open}
          />
        </>
      );
    else if (preview.kind === "file")
      content = <FileBody preview={preview} hit={hitOf(mention)} colors={colors} onOpen={open} />;
    else
      content = (
        <>
          <Note
            text={preview.kind === "missing" ? "mentionMissing" : "mentionNoPreview"}
            colors={colors}
          />
          <Caption
            title={waitingTitle(mention, press.source.href)}
            details=""
            colors={colors}
            onOpen={open}
          />
        </>
      );
    return (
      <Modal
        transparent
        visible
        animationType="fade"
        statusBarTranslucent
        navigationBarTranslucent
        onRequestClose={close}
      >
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={tapOutside}
          accessibilityLabel={translate("close")}
        />
        <Pressable
          testID="psc-mention-card"
          accessibilityRole="button"
          onPress={open}
          onLayout={(event: LayoutChangeEvent) => setSize(event.nativeEvent.layout.height)}
          style={[
            styles.card,
            {
              top,
              left,
              width: cardWidth,
              opacity: size === null ? 0 : 1,
              backgroundColor: colors.card,
              borderColor: colors.border,
            },
          ]}
        >
          {content}
        </Pressable>
      </Modal>
    );
  }

  function wrapStack(Original: (props: never) => unknown) {
    return function MentionStack(props: Record<string, unknown>): ReactElement {
      const [host] = useState(() => (nextHost += 1));
      useEffect(() => {
        store.hosts.add(host);
        return () => {
          store.hosts.delete(host);
        };
      }, [host]);
      const card = useCard(host);
      const touched = (event: GestureResponderEvent) => {
        const touch = touchOf(event);
        if (!touch) return;
        // A nested stack saw this touch first; it holds the link.
        if (store.touch?.stamp === touch.stamp) return;
        store.touch = { host, ...touch, at: Date.now() };
      };
      return (
        <View onTouchStart={touched}>
          {createElement(Original as never, props as never)}
          {card ? <Popover card={card} /> : null}
        </View>
      );
    } as never;
  }

  return self;
}

/** A code line's spaces as non-breaking ones, so a one-line Text keeps the indentation. */
function keepSpaces(text: string): string {
  return text.replace(/\t/g, "  ").replace(/ /g, "\u00a0");
}

/**
 * Where and when a touch began. React Native gives the page position and time on the event;
 * react-native-web passes the DOM event, with them on its first touch and as `timeStamp`.
 */
function touchOf(event: GestureResponderEvent): { x: number; y: number; stamp: number } | null {
  const native = event.nativeEvent as Partial<GestureResponderEvent["nativeEvent"]> & {
    timeStamp?: number;
  };
  const first = native.touches?.[0] ?? native.changedTouches?.[0];
  const x = native.pageX ?? first?.pageX;
  const y = native.pageY ?? first?.pageY;
  const stamp = native.timestamp ?? native.timeStamp;
  if (typeof x !== "number" || typeof y !== "number" || typeof stamp !== "number") return null;
  return { x, y, stamp };
}

const styles = StyleSheet.create({
  card: {
    position: "absolute",
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 12,
    overflow: "hidden",
    elevation: 8,
    shadowColor: "#000",
    shadowOpacity: 0.2,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 6 },
  },
  media: {
    height: 180,
    alignItems: "center",
    justifyContent: "center",
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  image: { width: "100%", height: "100%" },
  code: { paddingVertical: 8, borderBottomWidth: StyleSheet.hairlineWidth },
  codeLine: { flexDirection: "row", paddingRight: 10 },
  codeNumber: {
    width: 38,
    paddingRight: 8,
    textAlign: "right",
    fontFamily: MONO,
    fontSize: 11.5,
    lineHeight: 17,
    opacity: 0.7,
  },
  codeText: { flex: 1, fontFamily: MONO, fontSize: 11.5, lineHeight: 17 },
  github: { padding: 12, gap: 6 },
  githubTop: { flexDirection: "row", alignItems: "center", gap: 8 },
  githubRepo: { flex: 1, minWidth: 0, fontSize: 14, fontWeight: "600" },
  githubKind: { flexDirection: "row", alignItems: "center", gap: 8 },
  kind: {
    fontSize: 12,
    fontWeight: "500",
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 5,
    overflow: "hidden",
  },
  githubTarget: { flex: 1, minWidth: 0, fontFamily: MONO, fontSize: 13 },
  githubWhere: { flexDirection: "row", alignItems: "center", gap: 4 },
  githubWhereText: { flexShrink: 1, fontFamily: MONO, fontSize: 12 },
  githubTitle: { fontSize: 15, fontWeight: "600", lineHeight: 20, marginTop: 2 },
  wait: { alignSelf: "flex-start" },
  meta: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: 10, rowGap: 4 },
  metaText: { fontSize: 12 },
  state: {
    fontSize: 12,
    fontWeight: "500",
    paddingHorizontal: 8,
    paddingVertical: 1,
    borderRadius: 999,
    overflow: "hidden",
  },
  note: { padding: 12, fontSize: 13, borderBottomWidth: StyleSheet.hairlineWidth },
  loading: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    padding: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  caption: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  captionWords: { flex: 1, minWidth: 0 },
  captionTitle: { fontSize: 14, fontWeight: "600" },
  captionDetails: { fontSize: 12, marginTop: 1 },
  open: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  openText: { fontSize: 13, fontWeight: "500" },
});
