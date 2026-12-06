// The Library panel: media, documents and links of the chat on screen, in three tabs, like a
// messaging app's "media, links and docs" view. It lives in the explorer's "+" menu. The web
// addon supplies the bridge to the page (which chat is on screen, its composer, its transcript,
// Paseo's tab opener); the host's server reads the conversation.
import {
  createContext,
  memo,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactElement,
} from "react";
import { Image, PixelRatio, Platform, Pressable, Text, View } from "react-native";
import type { PluginWorkspacePanelProps } from "@getpaseo/plugin/client";
import { openExternalUrl, useRpc } from "@getpaseo/plugin/client";
import { Icon, Modal, ScrollView, copyText, useToast } from "@getpaseo/plugin/client/ui";
import {
  Button,
  EmptyState,
  IconButton,
  KitProvider,
  LoadingLine,
  Notice,
  SegmentedControl,
  fontSize,
  radius,
  space,
  useKit,
} from "./kit";
import {
  THUMBNAIL_PREVIEW,
  libraryRpc,
  libraryThumbnailRpc,
  thumbnailSize,
  type LibraryItem,
  type LibrarySection,
  type MentionAction,
} from "../shared/library";
import { translate, type MessageKey } from "../shared/i18n";
import { useLiveComposers } from "./composers";

export const LIBRARY_PANEL_ID = "library";

export interface LibraryBridge {
  /** The chat beside the panel; the phone reads it from the panel's workspace. */
  focusedChat(hostId: string, workspaceId: string): { serverId: string; agentId: string } | null;
  /** Resolves false when the chat has no composer to take the text. */
  insertIntoComposer(agentId: string, text: string): boolean | Promise<boolean>;
  revealInChat(agentId: string, needle: string, fromEnd: number): boolean;
  openBeside(
    serverId: string,
    workspaceId: string,
    target: { link?: string; file?: string },
  ): boolean;
  /** Phone only: attaches the item to the chat's draft as a pill; the text stays as typed. */
  attach?(serverId: string, agentId: string, item: LibraryItem): Promise<void>;
}

/** The phone has no hover and no pointer: a tap opens a sheet with the item's actions. */
const TOUCH = Platform.OS !== "web";

const REFRESH_MS = 6000;
const WATCH_MS = 1000;
/** Rechecks after a focus change, while the newly focused chat comes on screen. */
const SETTLE_MS = [100, 300, 1000];
/** Drawn at first, then more on request: a long session names hundreds of items. */
const PAGE_TILES = 60;
const PAGE_ROWS = 80;
/** A media tile's side, and its box with the hover border. */
const TILE = 92;
const TILE_BOX = TILE + 4;
/** The hover popover under a tile: name, how the chat used it, and its actions. */
const POPOVER_WIDTH = 220;

const ACTION_LABEL: Record<MentionAction, MessageKey> = {
  mentioned: "libraryMentioned",
  read: "libraryRead",
  fetched: "libraryFetched",
  used: "libraryUsed",
  edited: "libraryEdited",
  created: "libraryCreated",
};

const SECTION_LABEL: Record<LibrarySection, MessageKey> = {
  media: "libraryMedia",
  documents: "libraryDocuments",
  links: "libraryLinks",
};

const EMPTY_LABEL: Record<LibrarySection, MessageKey> = {
  media: "libraryEmptyMedia",
  documents: "libraryEmptyDocuments",
  links: "libraryEmptyLinks",
};

/**
 * The chat on screen. On Paseo 0.16 it is rechecked when this host's focused composer changes
 * (`useComposers({ focused: true })`); the composer carries no agent id, so the bridge still names
 * the agent. Before 0.16, or while no chat of this host is focused (the focus may be on another
 * host, whose changes this host is not told of), it is rechecked every second.
 */
function useFocusedChat(bridge: LibraryBridge, hostId: string, workspaceId: string) {
  const [chat, setChat] = useState(() => bridge.focusedChat(hostId, workspaceId));
  const focused = useLiveComposers({ focused: true });
  const following = focused !== undefined && focused.length > 0;
  const focusedComposer = focused?.[0];
  useEffect(() => {
    const check = () => {
      const next = bridge.focusedChat(hostId, workspaceId);
      setChat((current) =>
        current?.agentId === next?.agentId && current?.serverId === next?.serverId ? current : next,
      );
    };
    check();
    if (following) {
      // The chat that just took focus may reach the screen a moment after its composer does.
      const settles = SETTLE_MS.map((ms) => setTimeout(check, ms));
      return () => settles.forEach(clearTimeout);
    }
    const timer = setInterval(check, WATCH_MS);
    return () => clearInterval(timer);
  }, [bridge, hostId, workspaceId, following, focusedComposer]);
  return chat;
}

function useLibrary(agentId: string | null) {
  const list = useRpc(libraryRpc);
  const [state, setState] = useState<{
    agentId: string | null;
    items: LibraryItem[] | null;
    error: string | null;
    /** The items as JSON: a refresh that returns the same list changes nothing on screen. */
    signature?: string;
  }>({ agentId: null, items: null, error: null });
  useEffect(() => {
    if (!agentId) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    setState((current) =>
      current.agentId === agentId ? current : { agentId, items: null, error: null },
    );
    const load = () => {
      list({ agentId })
        .then((result) => {
          if (cancelled) return undefined;
          const signature = JSON.stringify(result.items);
          setState((current) =>
            current.agentId === agentId && current.signature === signature && !current.error
              ? current
              : { agentId, items: result.items, error: null, signature },
          );
          return undefined;
        })
        .catch((error: unknown) => {
          if (!cancelled)
            setState((current) => ({
              ...current,
              error: error instanceof Error ? error.message : String(error),
            }));
        })
        .finally(() => {
          if (!cancelled) timer = setTimeout(load, REFRESH_MS);
        });
    };
    load();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
    // `list` is a stable RPC binding for this host.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [agentId]);
  return state.agentId === agentId ? state : { agentId, items: null, error: null };
}

/** Thumbnails by file and size, for the app's life; null when the host has none for it. */
const thumbnails = new Map<string, string | null>();
// At most this many thumbnail requests at once, in the order the tiles were drawn, first passes
// before second ones: the host reads and scales each image, and a tile that leaves the screen
// before its turn asks for nothing.
const THUMBNAILS_AT_ONCE = 3;
let fetching = 0;
const waitingTiles: [(() => void)[], (() => void)[]] = [[], []];
function thumbnailTurn(pass: 0 | 1): Promise<() => void> {
  const release = () => {
    fetching -= 1;
    (waitingTiles[0].shift() ?? waitingTiles[1].shift())?.();
  };
  if (fetching < THUMBNAILS_AT_ONCE) {
    fetching += 1;
    return Promise.resolve(release);
  }
  return new Promise((resolve) =>
    waitingTiles[pass].push(() => {
      fetching += 1;
      resolve(release);
    }),
  );
}

/**
 * An image's thumbnail in two passes: a small one first (a few KB, so every tile fills fast),
 * then one that covers the box at the screen's pixel ratio. Videos and audio keep an icon.
 */
const Thumbnail = memo(function Thumbnail({
  agentId,
  item,
  size,
}: {
  agentId: string;
  item: LibraryItem;
  size: number;
}) {
  const { colors } = useKit();
  const fetchThumbnail = useRpc(libraryThumbnailRpc);
  const sharp = thumbnailSize(Math.ceil(size * PixelRatio.get()));
  const sharpKey = `${item.target}\0${sharp}`;
  const previewKey = `${item.target}\0${THUMBNAIL_PREVIEW}`;
  const [uri, setUri] = useState(() => thumbnails.get(sharpKey) ?? thumbnails.get(previewKey));
  useEffect(() => {
    if (item.kind !== "image" || thumbnails.has(sharpKey)) return;
    let cancelled = false;
    /** The thumbnail, null when the host has none, undefined when the request failed. */
    const load = async (pixels: number, key: string, pass: 0 | 1) => {
      const release = await thumbnailTurn(pass);
      try {
        if (cancelled) return undefined;
        const result = await fetchThumbnail({ agentId, path: item.target, size: pixels });
        thumbnails.set(key, result.uri);
        return result.uri;
      } catch {
        // Not kept: a host that was busy may answer on the next visit.
        return undefined;
      } finally {
        release();
      }
    };
    void (async () => {
      let first = thumbnails.get(previewKey);
      if (first === undefined) {
        first = await load(THUMBNAIL_PREVIEW, previewKey, 0);
        if (cancelled || !first) return;
        setUri(first);
      }
      if (!first || sharp === THUMBNAIL_PREVIEW) return;
      const better = await load(sharp, sharpKey, 1);
      if (!cancelled && better) setUri(better);
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [agentId, sharpKey]);
  // The same source object across renders, so the image is not decoded again.
  const source = useMemo(() => (uri ? { uri } : null), [uri]);
  const box = {
    width: size,
    height: size,
    borderRadius: radius.md,
    backgroundColor: colors.surface2,
    alignItems: "center" as const,
    justifyContent: "center" as const,
    overflow: "hidden" as const,
  };
  if (source) return <Image source={source} style={box} resizeMode="cover" />;
  const icon = item.kind === "video" ? "Film" : item.kind === "audio" ? "Music" : "Image";
  return (
    <View style={box}>
      <Icon name={icon} size={20} color={colors.foregroundMuted} />
    </View>
  );
});

function summary(item: LibraryItem, locale: string): string {
  const strongest = item.mentions.reduce<MentionAction>((best, mention) => {
    const order: MentionAction[] = ["mentioned", "read", "fetched", "used", "edited", "created"];
    return order.indexOf(mention.action) > order.indexOf(best) ? mention.action : best;
  }, "mentioned");
  const parts = [translate(ACTION_LABEL[strongest], undefined, locale)];
  if (item.mentions.length > 1)
    parts.push(translate("libraryTimes", { count: item.mentions.length }, locale));
  return parts.join(" · ");
}

interface Actions {
  open(item: LibraryItem): void;
  copy(item: LibraryItem): void;
  insert(item: LibraryItem): void;
  jump(item: LibraryItem): void;
  /** Touch: opens the item's action sheet. */
  pick(item: LibraryItem): void;
}

function ItemActions({
  item,
  actions,
  locale,
  withOpen = true,
}: {
  item: LibraryItem;
  actions: Actions;
  locale: string;
  /** False where a click on the item already opens it. */
  withOpen?: boolean;
}) {
  const t = (key: MessageKey) => translate(key, undefined, locale);
  return (
    <View style={{ flexDirection: "row", gap: space[1] }}>
      {withOpen ? (
        <IconButton
          icon="ExternalLink"
          label={t("libraryOpen")}
          onPress={() => actions.open(item)}
        />
      ) : null}
      <IconButton icon="Copy" label={t("libraryCopy")} onPress={() => actions.copy(item)} />
      <IconButton
        icon="CornerDownLeft"
        label={t("libraryInsert")}
        onPress={() => actions.insert(item)}
      />
      <IconButton
        icon="MessageSquareText"
        label={t("libraryJump")}
        onPress={() => actions.jump(item)}
      />
    </View>
  );
}

const ItemRow = memo(function ItemRow({
  agentId,
  item,
  actions,
  locale,
}: {
  agentId: string;
  item: LibraryItem;
  actions: Actions;
  locale: string;
}) {
  const [hovered, setHovered] = useState(false);
  const { colors } = useKit();
  const icon = item.kind === "link" ? "Link" : "FileText";
  // Pressable's hover ends when the pointer crosses the row's own text, which hid the actions
  // before they could be clicked; pointer enter and leave on a wrapper count the whole row.
  return (
    <View
      {...({
        onPointerEnter: () => setHovered(true),
        onPointerLeave: () => setHovered(false),
      } as object)}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={item.name}
        onPress={() => (TOUCH ? actions.pick(item) : actions.open(item))}
        style={({ pressed }: { pressed: boolean }) => ({
          flexDirection: "row",
          alignItems: "center",
          gap: space[3],
          minHeight: TOUCH ? 56 : undefined,
          paddingVertical: space[2],
          paddingHorizontal: space[3],
          borderRadius: radius.md,
          backgroundColor: hovered || (TOUCH && pressed) ? colors.interaction : "transparent",
        })}
      >
        {item.section === "media" ? (
          <Thumbnail agentId={agentId} item={item} size={40} />
        ) : (
          <View
            style={{
              width: 40,
              height: 40,
              borderRadius: radius.md,
              backgroundColor: colors.surface2,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Icon name={icon} size={18} color={colors.foregroundMuted} />
          </View>
        )}
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text numberOfLines={1} style={{ color: colors.foreground, fontSize: fontSize.base }}>
            {item.name}
          </Text>
          <Text numberOfLines={1} style={{ color: colors.foregroundMuted, fontSize: fontSize.sm }}>
            {item.detail ? `${item.detail} · ` : ""}
            {summary(item, locale)}
          </Text>
        </View>
        {!TOUCH && hovered ? (
          <View
            style={{
              position: "absolute",
              right: space[2],
              top: 0,
              bottom: 0,
              justifyContent: "center",
            }}
          >
            <View
              style={{
                backgroundColor: colors.surface1,
                borderRadius: radius.md,
                padding: 2,
              }}
              // A button's click would also reach the row and open the item.
              {...({
                onClick: (event: { stopPropagation(): void }) => event.stopPropagation(),
              } as object)}
            >
              <ItemActions item={item} actions={actions} locale={locale} />
            </View>
          </View>
        ) : null}
      </Pressable>
    </View>
  );
});

/**
 * A media tile: a click opens it beside the chat, like a document's row. Hovering shows a small
 * popover under the tile with its name and the other actions. On the phone a tap opens the
 * item's sheet, which shows the image larger with its actions: the app has no file view a
 * plugin can open there.
 */
const Tile = memo(function Tile({
  agentId,
  item,
  hovered,
  popoverLeft,
  popoverWidth,
  onHover,
  actions,
  locale,
}: {
  agentId: string;
  item: LibraryItem;
  hovered: boolean;
  /** Where the popover starts, from the tile's left edge, so it stays inside the panel. */
  popoverLeft: number;
  popoverWidth: number;
  onHover(itemId: string, inside: boolean): void;
  actions: Actions;
  locale: string;
}) {
  const { colors } = useKit();
  return (
    <View
      style={{ zIndex: hovered ? 2 : 0 }}
      {...({
        onPointerEnter: () => onHover(item.id, true),
        onPointerLeave: () => onHover(item.id, false),
      } as object)}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={item.name}
        onPress={() => (TOUCH ? actions.pick(item) : actions.open(item))}
        style={{
          borderRadius: radius.md + 2,
          borderWidth: 2,
          borderColor: hovered ? colors.accent : "transparent",
        }}
      >
        <Thumbnail agentId={agentId} item={item} size={TILE} />
      </Pressable>
      {!TOUCH && hovered ? (
        <View
          // Overlaps the tile's border, so the pointer never crosses a gap on its way down.
          style={{
            position: "absolute",
            top: TILE_BOX - 2,
            left: popoverLeft,
            width: popoverWidth,
            gap: space[1],
            padding: space[2],
            borderRadius: radius.lg,
            borderWidth: 1,
            borderColor: colors.border,
            backgroundColor: colors.surface1,
            shadowColor: "#000",
            shadowOpacity: 0.16,
            shadowRadius: 12,
            shadowOffset: { width: 0, height: 4 },
          }}
        >
          <Text numberOfLines={1} style={{ color: colors.foreground, fontSize: fontSize.base }}>
            {item.name}
          </Text>
          <Text numberOfLines={1} style={{ color: colors.foregroundMuted, fontSize: fontSize.sm }}>
            {summary(item, locale)}
          </Text>
          <ItemActions item={item} actions={actions} locale={locale} withOpen={false} />
        </View>
      ) : null}
    </View>
  );
});

/** "Show earlier" under a list drawn in pages, newest first. */
function MoreButton({
  hidden,
  onPress,
  locale,
}: {
  hidden: number;
  onPress(): void;
  locale: string;
}): ReactElement | null {
  if (hidden <= 0) return null;
  return (
    <View style={{ alignItems: "center", paddingTop: space[3], paddingBottom: space[4] }}>
      <Button
        label={translate("libraryShowEarlier", undefined, locale)}
        variant="ghost"
        size="sm"
        onPress={onPress}
      />
    </View>
  );
}

/** Tiles in rows as wide as the panel; the row under the pointer stacks above the next ones. */
function MediaGrid({
  agentId,
  items,
  actions,
  locale,
}: {
  agentId: string;
  items: LibraryItem[];
  actions: Actions;
  locale: string;
}) {
  const [hovered, setHovered] = useState<string | null>(null);
  const [width, setWidth] = useState(0);
  const [limit, setLimit] = useState(PAGE_TILES);
  const gap = space[2];
  const columns = Math.max(1, Math.floor((width + gap) / (TILE_BOX + gap)));
  const drawn = items.slice(0, limit);
  const rows: LibraryItem[][] = [];
  for (let index = 0; index < drawn.length; index += columns)
    rows.push(drawn.slice(index, index + columns));
  const onHover = useCallback(
    (itemId: string, inside: boolean) =>
      setHovered((current) => (inside ? itemId : current === itemId ? null : current)),
    [],
  );
  const popoverWidth = Math.min(POPOVER_WIDTH, width || POPOVER_WIDTH);
  return (
    <View style={{ gap }} onLayout={(event) => setWidth(event.nativeEvent.layout.width)}>
      {rows.map((row, index) => (
        <View
          key={index}
          style={{
            flexDirection: "row",
            gap,
            zIndex: row.some((item) => item.id === hovered) ? 1 : 0,
          }}
        >
          {row.map((item, column) => {
            const left = column * (TILE_BOX + gap);
            const start = Math.max(0, Math.min(left, (width || popoverWidth) - popoverWidth));
            return (
              <Tile
                key={item.id}
                agentId={agentId}
                item={item}
                hovered={item.id === hovered}
                popoverLeft={start - left}
                popoverWidth={popoverWidth}
                onHover={onHover}
                actions={actions}
                locale={locale}
              />
            );
          })}
        </View>
      ))}
      <MoreButton
        hidden={items.length - drawn.length}
        onPress={() => setLimit((current) => current + PAGE_TILES)}
        locale={locale}
      />
    </View>
  );
}

function ItemList({
  agentId,
  items,
  actions,
  locale,
}: {
  agentId: string;
  items: LibraryItem[];
  actions: Actions;
  locale: string;
}) {
  const [limit, setLimit] = useState(PAGE_ROWS);
  return (
    <View style={{ gap: space[1] }}>
      {items.slice(0, limit).map((item) => (
        <ItemRow key={item.id} agentId={agentId} item={item} actions={actions} locale={locale} />
      ))}
      <MoreButton
        hidden={items.length - limit}
        onPress={() => setLimit((current) => current + PAGE_ROWS)}
        locale={locale}
      />
    </View>
  );
}

function LibraryBody({
  bridge,
  workspaceId,
  hostId,
  locale,
}: {
  bridge: LibraryBridge;
  workspaceId: string;
  hostId: string;
  locale: string;
}): ReactElement {
  const t = (key: MessageKey, vars?: Record<string, string | number>) =>
    translate(key, vars, locale);
  const toast = useToast();
  const chat = useFocusedChat(bridge, hostId, workspaceId);
  const [picked, setPicked] = useState<LibraryItem | null>(null);
  const sameHost = chat !== null && chat.serverId === hostId;
  const { items, error } = useLibrary(sameHost ? chat.agentId : null);
  const [section, setSection] = useState<LibrarySection>("media");
  const jumps = useRef(new Map<string, number>());
  const counts = useMemo(() => {
    const result: Record<LibrarySection, number> = {
      media: 0,
      documents: 0,
      links: 0,
    };
    for (const item of items ?? []) result[item.section] += 1;
    return result;
  }, [items]);
  const agentId = chat?.agentId ?? "";
  const actions: Actions = useMemo(
    () => ({
      open: (item) => {
        const opened = bridge.openBeside(
          hostId,
          workspaceId,
          item.kind === "link" ? { link: item.target } : { file: item.target },
        );
        if (opened || item.kind !== "link") return;
        if (TOUCH) void openExternalUrl(item.target);
        else globalThis.open?.(item.target, "_blank", "noopener");
      },
      copy: (item) => {
        void copyText(item.target).then(() => toast.show?.(t("libraryCopied")));
      },
      insert: (item) => {
        const text = item.kind === "link" ? item.target : `@${item.detail || item.target}`;
        void Promise.resolve(bridge.insertIntoComposer(agentId, text))
          .catch(() => false)
          .then((inserted) =>
            toast.show?.(inserted ? t("libraryInserted") : t("libraryNoComposer")),
          );
      },
      jump: (item) => {
        const tried = jumps.current.get(item.id) ?? 0;
        const mention = item.mentions[item.mentions.length - 1 - (tried % item.mentions.length)];
        const found =
          bridge.revealInChat(agentId, mention?.needle ?? item.name, tried) ||
          (item.kind !== "link" && bridge.revealInChat(agentId, item.name, tried));
        jumps.current.set(item.id, tried + 1);
        if (!found) toast.show?.(t("libraryNotOnScreen"));
      },
      pick: setPicked,
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [bridge, hostId, workspaceId, agentId, locale],
  );
  const shown = useMemo(
    () => (items ?? []).filter((item) => item.section === section),
    [items, section],
  );
  if (!chat) return <EmptyState title={t("libraryNoSession")} />;
  if (!sameHost) return <EmptyState title={t("libraryOtherHost")} />;
  return (
    <View style={{ gap: space[4] }}>
      <SegmentedControl
        value={section}
        options={(["media", "documents", "links"] as const).map((value) => ({
          value,
          label: counts[value]
            ? `${t(SECTION_LABEL[value])} ${counts[value]}`
            : t(SECTION_LABEL[value]),
        }))}
        onValueChange={(value) => setSection(value as LibrarySection)}
      />
      {error ? <Notice tone="danger" title={t("libraryFailed")} description={error} /> : null}
      {items === null && !error ? <LoadingLine label={t("libraryLoading")} /> : null}
      {items !== null && shown.length === 0 ? <EmptyState title={t(EMPTY_LABEL[section])} /> : null}
      {/* Keyed by chat and tab, so each starts on its first page. */}
      {section === "media" && shown.length ? (
        <MediaGrid
          key={`${agentId}:media`}
          agentId={agentId}
          items={shown}
          actions={actions}
          locale={locale}
        />
      ) : (
        <ItemList
          key={`${agentId}:${section}`}
          agentId={agentId}
          items={shown}
          actions={actions}
          locale={locale}
        />
      )}
      {TOUCH ? (
        <ItemSheet
          item={picked}
          agentId={agentId}
          hostId={hostId}
          bridge={bridge}
          actions={actions}
          locale={locale}
          onClose={() => setPicked(null)}
        />
      ) : null}
    </View>
  );
}

/** One full-width action in the item sheet, a comfortable touch target. */
function SheetAction({
  icon,
  label,
  onPress,
}: {
  icon: string;
  label: string;
  onPress(): void;
}): ReactElement {
  const { colors } = useKit();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }: { pressed: boolean }) => ({
        flexDirection: "row",
        alignItems: "center",
        gap: space[3],
        minHeight: 48,
        paddingHorizontal: space[3],
        borderRadius: radius.lg,
        backgroundColor: pressed ? colors.interaction : "transparent",
      })}
    >
      <Icon name={icon} size={20} color={colors.foreground} />
      <Text style={{ color: colors.foreground, fontSize: fontSize.lg }}>{label}</Text>
    </Pressable>
  );
}

/** The phone's actions for one item: a sheet instead of the desktop's hover buttons. */
/**
 * The panel's theme, for surfaces that leave its tree: Paseo renders a modal's children in their
 * own root on the phone, where the panel's KitProvider does not reach.
 */
const PanelTheme = createContext<Pick<PluginWorkspacePanelProps, "theme" | "layout"> | null>(null);

function ItemSheet({
  item,
  agentId,
  hostId,
  bridge,
  actions,
  locale,
  onClose,
}: {
  item: LibraryItem | null;
  agentId: string;
  hostId: string;
  bridge: LibraryBridge;
  actions: Actions;
  locale: string;
  onClose(): void;
}): ReactElement {
  const { colors } = useKit();
  const toast = useToast();
  const t = (key: MessageKey) => translate(key, undefined, locale);
  const run = (action: () => void) => () => {
    onClose();
    action();
  };
  const attach = bridge.attach;
  const panel = useContext(PanelTheme)!;
  return (
    <Modal
      title={item?.name ?? ""}
      open={item !== null}
      onOpenChange={(open) => !open && onClose()}
    >
      <Modal.Content contentContainerStyle={{ padding: space[4], gap: space[1] }}>
        <KitProvider theme={panel.theme} compact={panel.layout.compact}>
          {item ? (
            <>
              {item.kind === "image" ? (
                <View style={{ alignItems: "center", paddingBottom: space[3] }}>
                  <Thumbnail agentId={agentId} item={item} size={240} />
                </View>
              ) : null}
              <Text
                selectable
                numberOfLines={3}
                style={{
                  color: colors.foregroundMuted,
                  fontSize: fontSize.sm,
                  paddingBottom: space[2],
                }}
              >
                {item.kind === "link" ? item.target : item.detail || item.target}
              </Text>
              {item.kind === "link" ? (
                <SheetAction
                  icon="ExternalLink"
                  label={t("libraryOpen")}
                  onPress={run(() => actions.open(item))}
                />
              ) : null}
              {attach ? (
                <SheetAction
                  icon="Paperclip"
                  label={t("libraryAttach")}
                  onPress={run(() => {
                    attach(hostId, agentId, item)
                      .then(() => toast.show?.(t("libraryAttached")))
                      .catch((error: unknown) =>
                        toast.error?.(error instanceof Error ? error.message : String(error)),
                      );
                  })}
                />
              ) : null}
              <SheetAction
                icon="Copy"
                label={t("libraryCopy")}
                onPress={run(() => actions.copy(item))}
              />
            </>
          ) : null}
        </KitProvider>
      </Modal.Content>
    </Modal>
  );
}

export function createLibraryPanel(bridge: LibraryBridge, useLocale: () => string) {
  return function LibraryPanel({ workspaceId, theme, layout, host }: PluginWorkspacePanelProps) {
    const locale = useLocale();
    return (
      <KitProvider theme={theme} compact={layout.compact}>
        <PanelTheme.Provider value={{ theme, layout }}>
          <ScrollView
            style={{ flex: 1, backgroundColor: theme.colors.surface0 }}
            contentContainerStyle={{
              padding: layout.compact ? space[4] : space[4],
            }}
          >
            <LibraryBody
              bridge={bridge}
              workspaceId={workspaceId}
              hostId={host.id}
              locale={locale}
            />
          </ScrollView>
        </PanelTheme.Provider>
      </KitProvider>
    );
  };
}
