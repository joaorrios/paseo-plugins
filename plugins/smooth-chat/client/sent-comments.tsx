import { useState, useSyncExternalStore } from "react";
import { Platform, Pressable, Text, View } from "react-native";
import type { PluginClientContext, PluginTimelineItemProps } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import { z } from "zod";
import { bubbleFill, CHIP, chipIconSvg, chipSubtitle, type ChipKind } from "../shared/chips";
import { blockNumbers, splitComments, type SentComment } from "../shared/comments";
import { currentLocale, subscribeLocale, translate } from "../shared/i18n";

// The mobile app runs no part of the web editor, so a sent message with comments is redrawn
// here through the official timeline API: each comment as a chip above the text the user typed,
// like the desktop does. On the web the editor decorates Paseo's own bubble.

const KIND = "sent-comments";
const VERSION = 1;
const DataSchema = z.object({
  text: z.string(),
  comments: z.array(
    z.object({
      quote: z.string(),
      comment: z.string(),
      kind: z.enum(["comment", "question"]).optional(),
    }),
  ),
});
type Data = z.infer<typeof DataSchema>;
type Theme = PluginTimelineItemProps["theme"];

// The same icons as the web chips, as inline SVG so the stroke matches Paseo's pills.
const ICONS: Record<ChipKind, { svg: string }> = {
  comment: { svg: chipIconSvg("comment") },
  question: { svg: chipIconSvg("question") },
};

/** `appColors` gives the app's own theme, for the borderAccent the plugin theme lacks. */
export function installSentComments(
  client: PluginClientContext,
  appColors?: () => Record<string, string> | null,
): () => void {
  if (Platform.OS === "web") return () => {};
  const removeRenderer = client.addTimelineRenderer({
    kind: KIND,
    version: VERSION,
    schema: DataSchema,
    Component: (props: PluginTimelineItemProps<Data>) => (
      <SentMessage {...props} appColors={appColors} />
    ),
  });
  const removeTransformer = client.addTimelineTransformer({
    id: "sent-comments",
    query: { itemType: "user_message" },
    transform: ({ item }: { item: { text?: string } }) => {
      const sent = splitComments(item.text ?? "");
      if (!sent) return undefined;
      const data: Data = { text: sent.text.trim(), comments: sent.comments };
      return { items: [{ type: "plugin" as const, kind: KIND, version: VERSION, data }] };
    },
  } as Parameters<typeof client.addTimelineTransformer>[0]);
  return () => {
    void removeTransformer();
    void removeRenderer();
  };
}

/** Paseo's user bubble (`components/message.tsx`). */
function SentMessage({
  item,
  theme,
  appColors,
}: PluginTimelineItemProps<Data> & { appColors?: () => Record<string, string> | null }) {
  const colors = theme.colors;
  const numbers = blockNumbers(item.data.comments);
  const app = appColors?.();
  const frame = app?.borderAccent ?? colors.border;
  return (
    <View style={{ flexDirection: "row", justifyContent: "flex-end", marginVertical: 16 }}>
      <View
        style={{
          backgroundColor: bubbleFill(colors, app),
          borderRadius: 16,
          borderTopRightRadius: 2,
          paddingHorizontal: 16,
          paddingVertical: 16,
          minWidth: 0,
          flexShrink: 1,
        }}
      >
        {/* Above the text, like Paseo's own attachment row. */}
        <View
          style={{
            flexDirection: "row",
            flexWrap: "wrap",
            gap: CHIP.gap,
            marginBottom: item.data.text ? 8 : 0,
          }}
        >
          {item.data.comments.map((comment, index) => (
            <Comment
              key={index}
              number={numbers[index]}
              comment={comment}
              theme={theme}
              frame={frame}
            />
          ))}
        </View>
        {item.data.text ? (
          <Text selectable style={{ color: colors.foreground, fontSize: 15 }}>
            {item.data.text}
          </Text>
        ) : null}
      </View>
    </View>
  );
}

/**
 * Paseo's attachment pill (`shared/chips.ts`) with the web chip's icon, framed in the app's
 * borderAccent (border without it). A tap opens the quote and the comment inside the frame.
 */
function Comment({
  number,
  comment,
  theme,
  frame,
}: {
  number: number;
  comment: SentComment;
  theme: Theme;
  frame: string;
}) {
  const [open, setOpen] = useState(false);
  const locale = useSyncExternalStore(subscribeLocale, currentLocale);
  const colors = theme.colors;
  const kind = comment.kind ?? "comment";
  const label = translate(
    kind === "question" ? "questionNumber" : "commentNumber",
    { number },
    locale,
  );
  return (
    <View
      style={{
        maxWidth: open ? "100%" : CHIP.maxBodyWidth,
        width: open ? "100%" : undefined,
        borderRadius: CHIP.radius,
        borderWidth: CHIP.borderWidth,
        borderColor: frame,
        backgroundColor: colors.surface1,
        overflow: "hidden",
      }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${label}: ${comment.comment}`}
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen(!open)}
        style={{
          height: CHIP.bodyHeight,
          flexDirection: "row",
          alignItems: "center",
          gap: CHIP.gap,
          paddingHorizontal: CHIP.paddingX,
        }}
      >
        <View style={{ width: CHIP.iconSlot, alignItems: "center", justifyContent: "center" }}>
          <Icon icon={ICONS[kind]} size={CHIP.iconSize} color={colors.foregroundMuted} />
        </View>
        <View style={{ minWidth: 0, flexShrink: 1 }}>
          <Text numberOfLines={1} style={{ color: colors.foreground, fontSize: CHIP.titleSize }}>
            {comment.comment}
          </Text>
          <Text
            numberOfLines={1}
            style={{ color: colors.foregroundMuted, fontSize: CHIP.subtitleSize }}
          >
            {chipSubtitle(label, comment.quote, comment.file)}
          </Text>
        </View>
      </Pressable>
      {open ? (
        <View style={{ gap: 6, paddingHorizontal: CHIP.paddingX, paddingBottom: 12 }}>
          {comment.file ? (
            <Text selectable style={{ color: colors.foregroundMuted, fontSize: 12 }}>
              {comment.file}
            </Text>
          ) : null}
          <View style={{ borderLeftWidth: 2, borderLeftColor: colors.border, paddingLeft: 8 }}>
            <Text selectable style={{ color: colors.foregroundMuted, fontSize: 13 }}>
              {comment.quote}
            </Text>
          </View>
          <Text selectable style={{ color: colors.foreground, fontSize: 14 }}>
            {comment.comment}
          </Text>
        </View>
      ) : null}
    </View>
  );
}
