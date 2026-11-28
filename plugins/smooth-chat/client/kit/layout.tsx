// Vendored from ui-kit/ in paseo-plugins. Edit there, then run `npm run sync:ui-kit`.
// Page, section, card and row shapes from Paseo 0.15.2 (styles/settings.ts, page-layout,
// settings-section.tsx, status-badge.tsx, alert.tsx). See docs/settings-ui.md.
import { Icon, ScrollView } from "@getpaseo/plugin/client/ui";
import { Children, Fragment, isValidElement, type ReactElement, type ReactNode } from "react";
import { Pressable, Text, View, type PressableStateCallbackType } from "react-native";
import { Spinner } from "./controls";
import { useKit } from "./theme";
import { fontSize, iconSize, PAGE_MAX_WIDTH, radius, space } from "./tokens";

type PressState = PressableStateCallbackType & { hovered?: boolean };

/** A scrolling page with Paseo's centered 720 column. `header` stays above the scroll. */
export function Page({
  children,
  header,
  footer,
}: {
  children: ReactNode;
  header?: ReactNode;
  footer?: ReactNode;
}): ReactElement {
  const { colors, compact } = useKit();
  const column = {
    width: "100%" as const,
    maxWidth: PAGE_MAX_WIDTH,
    alignSelf: "center" as const,
    paddingHorizontal: space[4],
  };
  return (
    <View style={{ flex: 1, backgroundColor: colors.surface0 }}>
      {header ? (
        <View style={{ ...column, paddingTop: compact ? space[4] : space[6] }}>{header}</View>
      ) : null}
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{
          ...column,
          paddingTop: header ? space[4] : compact ? space[4] : space[6],
          paddingBottom: space[8],
        }}
      >
        {children}
      </ScrollView>
      {footer}
    </View>
  );
}

/**
 * The title row of a page: a large title inset 4 points to sit on the section titles' rail,
 * and actions at the end. Skip the title inside Paseo screens that already show one.
 */
export function PageHeader({
  title,
  badge,
  actions,
}: {
  title?: string;
  badge?: ReactNode;
  actions?: ReactNode;
}): ReactElement {
  const { colors, compact } = useKit();
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: space[3],
        minHeight: 32,
        marginBottom: space[6],
      }}
    >
      {title ? (
        <Text
          numberOfLines={1}
          style={{
            marginLeft: space[1],
            color: colors.foreground,
            fontSize: compact ? fontSize.xl : fontSize.title,
            fontWeight: "500",
            flexShrink: 1,
          }}
        >
          {title}
        </Text>
      ) : null}
      {badge}
      <View style={{ flex: 1 }} />
      {actions ? (
        <View style={{ flexDirection: "row", alignItems: "center", gap: space[2] }}>{actions}</View>
      ) : null}
    </View>
  );
}

/** Muted section title above its cards; `trailing` holds a small action such as Refresh. */
export function Section({
  title,
  trailing,
  children,
  flush,
}: {
  title?: string;
  trailing?: ReactNode;
  children: ReactNode;
  flush?: boolean;
}): ReactElement {
  const { colors } = useKit();
  return (
    <View style={{ marginBottom: flush ? 0 : space[6] }}>
      {title || trailing ? (
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            gap: space[2],
            minHeight: 20,
            marginBottom: space[3],
            marginLeft: space[1],
          }}
        >
          <Text style={{ color: colors.foregroundMuted, fontSize: fontSize.sm }}>{title}</Text>
          {trailing}
        </View>
      ) : null}
      <View style={{ gap: space[3] }}>{children}</View>
    </View>
  );
}

/** One border around a group of rows; rows after the first get a top divider. */
export function Card({ children }: { children: ReactNode }): ReactElement {
  const { colors } = useKit();
  const rows = Children.toArray(children).filter(Boolean);
  return (
    <View
      style={{
        backgroundColor: colors.surface1,
        borderRadius: radius.lg,
        borderWidth: 1,
        borderColor: colors.border,
        overflow: "hidden",
      }}
    >
      {rows.map((row, index) => (
        <View
          key={isValidElement(row) && row.key != null ? row.key : index}
          style={index ? { borderTopWidth: 1, borderTopColor: colors.border } : undefined}
        >
          {row}
        </View>
      ))}
    </View>
  );
}

/**
 * A settings row: optional leading icon, label with a muted hint below, and a trailing slot for
 * one control. With `onPress` the whole row is pressable and shows a chevron.
 */
export function Row({
  label,
  hint,
  error,
  icon,
  trailing,
  onPress,
  dim,
  children,
}: {
  label: string;
  hint?: ReactNode;
  error?: string | null;
  icon?: string;
  trailing?: ReactNode;
  onPress?(): void;
  dim?: boolean;
  children?: ReactNode;
}): ReactElement {
  const { colors, compact } = useKit();
  const body = (hovered: boolean) => (
    <>
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          flexWrap: compact ? "wrap" : "nowrap",
          gap: space[3],
          paddingVertical: space[4],
          paddingHorizontal: space[4],
          backgroundColor: hovered ? colors.interaction : "transparent",
          opacity: dim ? 0.5 : 1,
        }}
      >
        {icon ? <Icon name={icon} size={iconSize.md} color={colors.foregroundMuted} /> : null}
        <View style={{ flexGrow: 1, flexShrink: 1, flexBasis: 160 }}>
          <Text style={{ color: colors.foreground, fontSize: fontSize.base }}>{label}</Text>
          {typeof hint === "string" ? (
            <Text
              style={{ color: colors.foregroundMuted, fontSize: fontSize.sm, marginTop: space[1] }}
            >
              {hint}
            </Text>
          ) : (
            hint
          )}
          {error ? (
            <Text
              accessibilityRole="alert"
              style={{ color: colors.statusDanger, fontSize: fontSize.sm, marginTop: space[1] }}
            >
              {error}
            </Text>
          ) : null}
        </View>
        {trailing ? (
          <View
            style={{ flexDirection: "row", alignItems: "center", gap: space[3], flexShrink: 0 }}
          >
            {trailing}
          </View>
        ) : null}
        {onPress ? (
          <Icon name="ChevronRight" size={iconSize.sm} color={colors.foregroundMuted} />
        ) : null}
      </View>
      {children}
    </>
  );
  if (!onPress) return <View>{body(false)}</View>;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress}>
      {({ hovered }: PressState) => body(!!hovered)}
    </Pressable>
  );
}

export type Tone = "neutral" | "success" | "warning" | "danger";

/** Paseo's status pill: status color text on its tint, or muted text on surface3. */
export function StatusBadge({
  label,
  tone = "neutral",
  icon,
  busy,
}: {
  label: string;
  tone?: Tone;
  icon?: string;
  busy?: boolean;
}): ReactElement {
  const { colors } = useKit();
  const ink = {
    neutral: colors.foregroundMuted,
    success: colors.statusSuccess,
    warning: colors.statusWarning,
    danger: colors.statusDanger,
  }[tone];
  const fill = {
    neutral: colors.surface3,
    success: colors.successTint,
    warning: colors.warningTint,
    danger: colors.dangerTint,
  }[tone];
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        alignSelf: "flex-start",
        gap: space[1.5],
        borderRadius: radius.full,
        borderWidth: 1,
        borderColor: tone === "neutral" ? colors.border : "transparent",
        backgroundColor: fill,
        paddingHorizontal: space[2],
        paddingVertical: 3,
      }}
    >
      {busy ? <Spinner color={ink} size={iconSize.xs} /> : null}
      {!busy && icon ? <Icon name={icon} size={iconSize.xs} color={ink} /> : null}
      <Text numberOfLines={1} style={{ color: ink, fontSize: fontSize.sm }}>
        {label}
      </Text>
    </View>
  );
}

/**
 * A page-level notice (Paseo's Alert): 1px border tinted by tone, transparent fill, title in the
 * tone color, description muted, actions as outline buttons in `children`.
 */
export function Notice({
  title,
  description,
  tone = "neutral",
  icon,
  busy,
  children,
}: {
  title: string;
  description?: ReactNode;
  tone?: Tone | "info";
  icon?: string;
  busy?: boolean;
  children?: ReactNode;
}): ReactElement {
  const { colors } = useKit();
  const accent = {
    neutral: null,
    info: colors.accent,
    success: colors.statusSuccess,
    warning: colors.statusWarning,
    danger: colors.statusDanger,
  }[tone];
  const glyph =
    icon ??
    {
      neutral: null,
      info: "Info",
      success: "CircleCheck",
      warning: "TriangleAlert",
      danger: "CircleAlert",
    }[tone];
  return (
    <View
      accessibilityRole={tone === "danger" ? "alert" : undefined}
      style={{
        gap: space[1],
        paddingVertical: space[3],
        paddingHorizontal: space[4],
        borderRadius: radius.xl,
        borderWidth: 1,
        borderColor: accent && tone !== "success" ? `${accent}80` : colors.border,
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: space[3] }}>
        {busy ? (
          <Spinner color={accent ?? colors.foregroundMuted} size={iconSize.sm} />
        ) : glyph ? (
          <Icon name={glyph} size={iconSize.sm} color={accent ?? colors.foreground} />
        ) : null}
        <Text style={{ flex: 1, color: accent ?? colors.foreground, fontSize: fontSize.base }}>
          {title}
        </Text>
      </View>
      {description != null && description !== "" ? (
        <View style={{ marginLeft: busy || glyph ? iconSize.sm + space[3] : 0 }}>
          {typeof description === "string" ? (
            <Text style={{ color: colors.foregroundMuted, fontSize: fontSize.base }}>
              {description}
            </Text>
          ) : (
            description
          )}
        </View>
      ) : null}
      {children ? (
        <View
          style={{
            flexDirection: "row",
            flexWrap: "wrap",
            gap: space[2],
            marginTop: space[2],
            marginLeft: busy || glyph ? iconSize.sm + space[3] : 0,
          }}
        >
          {children}
        </View>
      ) : null}
    </View>
  );
}

/** Card-level loading: one short muted line with an inline spinner. */
export function LoadingLine({ label }: { label: string }): ReactElement {
  const { colors } = useKit();
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: space[2], padding: space[4] }}>
      <Spinner />
      <Text style={{ color: colors.foregroundMuted, fontSize: fontSize.base }}>{label}</Text>
    </View>
  );
}

/** Screen-level empty state: a centered muted phrase and at most one action. */
export function EmptyState({ title, action }: { title: string; action?: ReactNode }): ReactElement {
  const { colors } = useKit();
  return (
    <View style={{ alignItems: "center", gap: space[3], paddingVertical: space[8] }}>
      <Text style={{ color: colors.foregroundMuted, fontSize: fontSize.base, textAlign: "center" }}>
        {title}
      </Text>
      {action}
    </View>
  );
}

/** Muted text for a cell, a hint or a timestamp. */
export function Muted({ children, small }: { children: ReactNode; small?: boolean }): ReactElement {
  const { colors } = useKit();
  return (
    <Text style={{ color: colors.foregroundMuted, fontSize: small ? fontSize.sm : fontSize.base }}>
      {children}
    </Text>
  );
}

/** Lays children in a row with Paseo's 8 point gap; use for action groups. */
export function Inline({
  children,
  gap = space[2],
}: {
  children: ReactNode;
  gap?: number;
}): ReactElement {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap }}>
      {Children.toArray(children).map((child, index) => (
        <Fragment key={index}>{child}</Fragment>
      ))}
    </View>
  );
}
