// Vendored from ui-kit/ in paseo-plugins. Edit there, then run `npm run sync:ui-kit`.
// Controls drawn the way Paseo 0.15.2 draws its own (components/ui/button.tsx, switch.tsx,
// segmented-control.tsx, icon-button-chrome.ts). See docs/settings-ui.md for when to use each.
import { Icon } from "@getpaseo/plugin/client/ui";
import { useEffect, useRef, useState, type ReactElement, type ReactNode } from "react";
import {
  ActivityIndicator,
  Animated,
  Modal,
  Pressable,
  ScrollView,
  Text,
  View,
  type PressableStateCallbackType,
} from "react-native";
import { useKit } from "./theme";
import { controlHeight, fontSize, iconButtonSize, iconSize, radius, space } from "./tokens";
import type { ControlSize } from "./tokens";

type PressState = PressableStateCallbackType & { hovered?: boolean };

export function Spinner({ color, size = 14 }: { color?: string; size?: number }): ReactElement {
  const { colors } = useKit();
  return (
    <ActivityIndicator
      size={size > 20 ? "large" : "small"}
      color={color ?? colors.foregroundMuted}
      style={size <= 20 ? { width: size, height: size, transform: [{ scale: size / 20 }] } : null}
    />
  );
}

export type ButtonVariant = "primary" | "secondary" | "outline" | "ghost" | "destructive";

/**
 * primary: the one main action of a surface (at most one per page).
 * secondary: an action paired with another of equal weight.
 * outline: a low-frequency action in a row's trailing slot (Update, Restart, Remove).
 * ghost: chrome, not a decision (Load more, Show log).
 * destructive: only the confirm button inside a confirmation.
 */
export function Button({
  label,
  onPress,
  variant = "secondary",
  size = "md",
  icon,
  busy,
  disabled,
  accessibilityLabel,
}: {
  label: string;
  onPress(): void;
  variant?: ButtonVariant;
  size?: ControlSize;
  icon?: string;
  busy?: boolean;
  disabled?: boolean;
  accessibilityLabel?: string;
}): ReactElement {
  const { colors, compact } = useKit();
  const inactive = !!disabled || !!busy;
  const fill = {
    primary: colors.accent,
    secondary: colors.surface3,
    outline: "transparent",
    ghost: "transparent",
    destructive: colors.statusDanger,
  }[variant];
  const border = {
    primary: colors.accent,
    secondary: colors.surface3,
    outline: colors.border,
    ghost: "transparent",
    destructive: colors.statusDanger,
  }[variant];
  const ink =
    variant === "primary"
      ? colors.accentForeground
      : variant === "destructive"
        ? "#ffffff"
        : variant === "ghost"
          ? colors.foregroundMuted
          : colors.foreground;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled: inactive, busy: !!busy }}
      disabled={inactive}
      onPress={onPress}
      style={({ pressed, hovered }: PressState) => ({
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        gap: space[2],
        minHeight: controlHeight(size, compact),
        paddingHorizontal: size === "sm" ? space[3] : compact ? space[6] : space[4],
        borderRadius: radius.full,
        borderWidth: 1,
        borderColor: border,
        backgroundColor:
          hovered && (variant === "outline" || variant === "ghost") ? colors.interaction : fill,
        opacity: disabled ? 0.5 : pressed ? 0.85 : 1,
      })}
    >
      {busy ? (
        <Spinner color={ink} size={size === "sm" ? iconSize.xs : iconSize.sm} />
      ) : icon ? (
        <Icon name={icon} size={size === "sm" ? iconSize.xs : iconSize.sm} color={ink} />
      ) : null}
      <Text
        numberOfLines={1}
        style={{
          color: ink,
          fontSize: size === "sm" ? fontSize.sm : fontSize.base,
          fontWeight: "500",
        }}
      >
        {label}
      </Text>
    </Pressable>
  );
}

/** An icon-only action in a header or toolbar: Reload, More. The label is read by screen readers. */
export function IconButton({
  icon,
  label,
  onPress,
  busy,
  disabled,
  active,
}: {
  icon: string;
  label: string;
  onPress(): void;
  busy?: boolean;
  disabled?: boolean;
  active?: boolean;
}): ReactElement {
  const { colors, compact } = useKit();
  const box = iconButtonSize(compact);
  const glyph = compact ? 18 : iconSize.md;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled, busy: !!busy }}
      disabled={disabled || busy}
      onPress={onPress}
      style={({ pressed, hovered }: PressState) => ({
        width: box,
        height: box,
        borderRadius: radius.md,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: active || hovered || pressed ? colors.interaction : "transparent",
        opacity: disabled ? 0.5 : 1,
      })}
    >
      {({ hovered }: PressState) =>
        busy ? (
          <Spinner size={glyph} />
        ) : (
          <Icon
            name={icon}
            size={glyph}
            color={hovered || active ? colors.foreground : colors.foregroundMuted}
          />
        )
      }
    </Pressable>
  );
}

/** Paseo's switch: 34×20 track (44×26 on compact), accent when on. */
export function Switch({
  value,
  onValueChange,
  label,
  disabled,
}: {
  value: boolean;
  onValueChange(value: boolean): void;
  label: string;
  disabled?: boolean;
}): ReactElement {
  const { colors, compact } = useKit();
  const [trackWidth, trackHeight, thumb] = compact ? [44, 26, 22] : [34, 20, 16];
  const inset = (trackHeight - thumb) / 2;
  const travel = trackWidth - thumb - inset * 2;
  const progress = useRef(new Animated.Value(value ? 1 : 0)).current;
  useEffect(() => {
    Animated.timing(progress, {
      toValue: value ? 1 : 0,
      duration: 180,
      useNativeDriver: false,
    }).start();
  }, [value, progress]);
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityLabel={label}
      accessibilityState={{ checked: value, disabled: !!disabled }}
      {...{ "aria-checked": value }}
      disabled={disabled}
      hitSlop={8}
      onPress={(event) => {
        event.stopPropagation();
        onValueChange(!value);
      }}
      style={{
        justifyContent: "center",
        minHeight: controlHeight("md", compact),
        opacity: disabled ? 0.5 : 1,
      }}
    >
      <Animated.View
        style={{
          width: trackWidth,
          height: trackHeight,
          borderRadius: trackHeight / 2,
          padding: inset,
          justifyContent: "center",
          backgroundColor: progress.interpolate({
            inputRange: [0, 1],
            outputRange: [colors.surface3, colors.accent],
          }),
        }}
      >
        <Animated.View
          style={{
            width: thumb,
            height: thumb,
            borderRadius: thumb / 2,
            backgroundColor: progress.interpolate({
              inputRange: [0, 1],
              outputRange: ["#ffffff", colors.accentForeground],
            }),
            shadowColor: "rgba(0, 0, 0, 0.25)",
            shadowOffset: { width: 0, height: 1 },
            shadowRadius: 2,
            shadowOpacity: 1,
            elevation: 2,
            transform: [
              {
                translateX: progress.interpolate({ inputRange: [0, 1], outputRange: [0, travel] }),
              },
            ],
          }}
        />
      </Animated.View>
    </Pressable>
  );
}

/** Tabs of a screen, or a short choice in a row. Selected segment: surface3 fill. */
export function SegmentedControl<Value extends string>({
  value,
  options,
  onValueChange,
  size = "md",
  label,
}: {
  value: Value;
  options: ReadonlyArray<{ value: Value; label: string; icon?: string; disabled?: boolean }>;
  onValueChange(value: Value): void;
  size?: ControlSize;
  label?: string;
}): ReactElement {
  const { colors, compact } = useKit();
  const height = controlHeight(size, compact);
  return (
    <View
      accessibilityRole="tablist"
      accessibilityLabel={label}
      style={{ flexDirection: "row", alignItems: "center", gap: space[1], minHeight: height }}
    >
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <Pressable
            key={option.value}
            accessibilityRole="tab"
            accessibilityState={{ selected, disabled: !!option.disabled }}
            {...{ "aria-selected": selected }}
            disabled={option.disabled}
            onPress={() => !selected && onValueChange(option.value)}
            style={({ hovered, pressed }: PressState) => ({
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "center",
              gap: space[1],
              minHeight: height - 4,
              paddingHorizontal: size === "sm" ? space[2] : space[3],
              borderRadius: radius.full,
              backgroundColor: selected
                ? colors.surface3
                : pressed
                  ? colors.surface3
                  : hovered
                    ? colors.surface2
                    : "transparent",
              opacity: option.disabled ? 0.5 : 1,
            })}
          >
            {option.icon ? (
              <Icon
                name={option.icon}
                size={size === "sm" ? iconSize.xs : iconSize.sm}
                color={selected ? colors.foreground : colors.foregroundMuted}
              />
            ) : null}
            <Text
              numberOfLines={1}
              style={{
                color: selected ? colors.foreground : colors.foregroundMuted,
                fontSize: size === "sm" ? fontSize.sm : fontSize.base,
              }}
            >
              {option.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export interface MenuOption<Value extends string> {
  value: Value;
  label: string;
  detail?: string;
  disabled?: boolean;
}

/**
 * A value shown as plain text with a chevron; pressing it opens a menu anchored below. Use it
 * for a picker that heads a screen (the host picker), where an outlined dropdown would read as
 * a form field. In a settings row use the SDK's SettingsSelect instead.
 */
export function TextPicker<Value extends string>({
  value,
  options,
  onValueChange,
  label,
  leading,
}: {
  value: Value;
  options: ReadonlyArray<MenuOption<Value>>;
  onValueChange(value: Value): void;
  label: string;
  leading?: ReactNode;
}): ReactElement {
  const { colors, compact } = useKit();
  const anchor = useRef<View>(null);
  const [open, setOpen] = useState<{ x: number; y: number; width: number } | null>(null);
  const selected = options.find((option) => option.value === value);
  const show = () => {
    anchor.current?.measureInWindow((x, y, width, height) => {
      setOpen({ x, y: y + height + space[1], width });
    });
  };
  return (
    <>
      <Pressable
        ref={anchor}
        accessibilityRole="button"
        accessibilityLabel={`${label}: ${selected?.label ?? value}`}
        onPress={show}
        style={({ hovered, pressed }: PressState) => ({
          flexDirection: "row",
          alignItems: "center",
          gap: space[1],
          minHeight: iconButtonSize(compact),
          paddingHorizontal: space[1.5],
          marginHorizontal: -space[1.5],
          borderRadius: radius.md,
          backgroundColor: hovered || pressed || open ? colors.interaction : "transparent",
        })}
      >
        {leading}
        <Text numberOfLines={1} style={{ color: colors.foreground, fontSize: fontSize.base }}>
          {selected?.label ?? value}
        </Text>
        <Icon name="ChevronDown" size={iconSize.sm} color={colors.foregroundMuted} />
      </Pressable>
      <Modal transparent visible={open !== null} onRequestClose={() => setOpen(null)}>
        <Pressable accessibilityLabel="Close" style={{ flex: 1 }} onPress={() => setOpen(null)}>
          {open ? (
            <View
              style={{
                position: "absolute",
                left: open.x - space[1.5],
                top: open.y,
                minWidth: Math.max(220, open.width),
                maxHeight: 360,
                borderRadius: radius.lg,
                borderWidth: 1,
                borderColor: colors.border,
                backgroundColor: colors.surface0,
                paddingVertical: space[1],
                shadowColor: "rgba(0, 0, 0, 0.18)",
                shadowOffset: { width: 0, height: 6 },
                shadowRadius: 16,
                shadowOpacity: 1,
                elevation: 8,
              }}
            >
              <ScrollView>
                {options.map((option) => (
                  <Pressable
                    key={option.value}
                    accessibilityRole="menuitem"
                    accessibilityState={{
                      selected: option.value === value,
                      disabled: !!option.disabled,
                    }}
                    disabled={option.disabled}
                    onPress={() => {
                      setOpen(null);
                      if (option.value !== value) onValueChange(option.value);
                    }}
                    style={({ hovered }: PressState) => ({
                      flexDirection: "row",
                      alignItems: "center",
                      gap: space[2],
                      minHeight: compact ? 44 : 32,
                      paddingHorizontal: space[3],
                      marginHorizontal: space[1],
                      borderRadius: radius.md,
                      backgroundColor: hovered ? colors.interaction : "transparent",
                      opacity: option.disabled ? 0.5 : 1,
                    })}
                  >
                    <View style={{ width: iconSize.sm }}>
                      {option.value === value ? (
                        <Icon name="Check" size={iconSize.sm} color={colors.foreground} />
                      ) : null}
                    </View>
                    <Text
                      numberOfLines={1}
                      style={{ flex: 1, color: colors.foreground, fontSize: fontSize.base }}
                    >
                      {option.label}
                    </Text>
                    {option.detail ? (
                      <Text style={{ color: colors.foregroundMuted, fontSize: fontSize.sm }}>
                        {option.detail}
                      </Text>
                    ) : null}
                  </Pressable>
                ))}
              </ScrollView>
            </View>
          ) : null}
        </Pressable>
      </Modal>
    </>
  );
}
