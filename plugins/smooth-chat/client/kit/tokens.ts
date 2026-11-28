// Vendored from ui-kit/ in paseo-plugins. Edit there, then run `npm run sync:ui-kit`.
// Paseo's settings scales (packages/app/src/styles/theme.ts and control-geometry.ts, Paseo
// 0.15.2), so plugin screens line up with the app's own. Colors come from the plugin theme only.
import type { PluginTheme } from "@getpaseo/plugin";

export const space = {
  0.5: 2,
  1: 4,
  1.5: 6,
  2: 8,
  3: 12,
  4: 16,
  6: 24,
  8: 32,
} as const;

export const fontSize = { sm: 12, base: 14, lg: 16, xl: 18, title: 26 } as const;

export const radius = { md: 6, lg: 8, xl: 12, full: 999 } as const;

export const iconSize = { xs: 12, sm: 14, md: 16, lg: 20 } as const;

export type ControlSize = "sm" | "md";

/** Height of buttons, segmented controls and selects. `md` grows to a touch target on compact. */
export function controlHeight(size: ControlSize, compact: boolean): number {
  if (size === "sm") return 28;
  return compact ? 44 : 32;
}

/** The header icon button: 26 on desktop, 32 on compact. */
export function iconButtonSize(compact: boolean): number {
  return compact ? 32 : 26;
}

/** Content column of a settings-like page. */
export const PAGE_MAX_WIDTH = 720;

function parseHex(color: string): [number, number, number] | null {
  const match = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(color);
  if (!match) return null;
  const value = Number.parseInt(match[1]!, 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

function toHex([r, g, b]: [number, number, number]): string {
  return `#${[r, g, b].map((part) => Math.round(part).toString(16).padStart(2, "0")).join("")}`;
}

/** `amount` of `top` over `base`, for colors the plugin theme does not carry. */
export function mix(base: string, top: string, amount: number): string {
  const a = parseHex(base);
  const b = parseHex(top);
  if (!a || !b) return base;
  return toHex([0, 1, 2].map((i) => a[i]! + (b[i]! - a[i]!) * amount) as [number, number, number]);
}

/** A color at `alpha` (0 to 1). Non-hex colors pass through. */
export function withAlpha(color: string, alpha: number): string {
  const rgb = parseHex(color);
  if (!rgb) return color;
  return `${toHex(rgb)}${Math.round(alpha * 255)
    .toString(16)
    .padStart(2, "0")}`;
}

/**
 * The plugin theme carries eleven colors. Paseo's settings also use `surface3` (selected
 * segment, switch track, secondary button), a translucent hover fill and status tints; these
 * are derived from the eleven so they follow every theme, including contributed ones.
 */
export function palette(theme: PluginTheme) {
  const c = theme.colors;
  return {
    ...c,
    surface3: mix(c.surface2, c.foreground, 0.09),
    interaction: withAlpha(c.foreground, 0.07),
    successTint: withAlpha(c.statusSuccess, 0.14),
    warningTint: withAlpha(c.statusWarning, 0.14),
    dangerTint: withAlpha(c.statusDanger, 0.14),
  };
}

export type Palette = ReturnType<typeof palette>;
