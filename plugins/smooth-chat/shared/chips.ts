// The one look every comment chip our plugins draw shares, web and phone: Paseo's own attachment
// pill (`AttachmentPill` and `AttachmentLabel`, components/attachment-pill.tsx), the same in
// 0.15.4 and 0.17.4. A 48 px body inside a 1 px borderAccent frame (50 px in all), 6 px radius,
// surface1, 12 px side padding, 8 px gap, a 14 px icon at stroke 1.5 in an 18 px slot, a 14 px
// title over a 12 px subtitle in foregroundMuted, at most 260 px wide. The remove button is a
// 24 px circle on the top-left corner (-8, -8), surface2 with a 1 px border and a 12 px X, shown
// on hover, always on touch and narrow screens. The frame has no hover or pressed color.
// Only the icon and what a click does belong to each chip. See docs/chips.md.

export const CHIP = {
  bodyHeight: 48,
  borderWidth: 1,
  radius: 6,
  maxBodyWidth: 260,
  paddingX: 12,
  gap: 8,
  iconSlot: 18,
  iconSize: 14,
  iconStroke: 1.5,
  titleSize: 14,
  subtitleSize: 12,
  remove: { size: 24, offset: -8, iconSize: 12 },
} as const;

export type ChipKind = "comment" | "question";

// Lucide 1.50.0 (client/lucide.LICENSE): message-square-quote and message-circle-question.
const PATHS: Record<ChipKind, readonly string[]> = {
  comment: [
    "M14 14a2 2 0 0 0 2-2V8h-2",
    "M22 17a2 2 0 0 1-2 2H6.828a2 2 0 0 0-1.414.586l-2.202 2.202A.71.71 0 0 1 2 21.286V5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2z",
    "M8 14a2 2 0 0 0 2-2V8H8",
  ],
  question: [
    "M2.992 16.342a2 2 0 0 1 .094 1.167l-1.065 3.29a1 1 0 0 0 1.236 1.168l3.413-.998a2 2 0 0 1 1.099.092 10 10 0 1 0-4.777-4.719",
    "M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3",
    "M12 17h.01",
  ],
};

/** The chip's icon as SVG markup in `currentColor`, for Paseo's plugin `Icon` on the phone. */
export function chipIconSvg(kind: ChipKind): string {
  const paths = PATHS[kind].map((d) => `<path d="${d}"/>`).join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${CHIP.iconStroke}" stroke-linecap="round" stroke-linejoin="round">${paths}</svg>`;
}

/** "Comment 1 · “quote”", or "Comment 1 · plan.md · “quote”" for a file: the chip's subtitle. */
export function chipSubtitle(label: string, quote: string, file?: string): string {
  const flat = quote.replace(/\s+/g, " ").trim();
  const name = file?.split(/[\\/]/).pop();
  return [label, name, flat && `“${flat}”`].filter(Boolean).join(" · ");
}

/** `#rrggbb` mixed toward `toward` by `share` (0 to 1); `color` as it is when either is not hex. */
export function mixHex(color: string, toward: string, share: number): string {
  const parse = (value: string) =>
    /^#[0-9a-f]{6}$/i.test(value)
      ? [1, 3, 5].map((at) => parseInt(value.slice(at, at + 2), 16))
      : null;
  const from = parse(color);
  const to = parse(toward);
  if (!from || !to) return color;
  return `#${from
    .map((channel, at) => Math.round(channel + (to[at]! - channel) * share))
    .map((channel) => channel.toString(16).padStart(2, "0"))
    .join("")}`;
}

/**
 * The fill of the phone's sent bubble. Paseo's user bubble uses `surface3`; the plugin theme stops
 * at `surface2`, which in the light theme (`#f4f4f5` on white) leaves the bubble almost invisible.
 * So it comes from the app's own theme; without it, `surface2` a step toward the text color comes
 * close to `surface3`.
 */
export function bubbleFill(
  colors: { surface2: string; foreground: string },
  app: Record<string, string> | null | undefined,
): string {
  return app?.surface3 ?? mixHex(colors.surface2, colors.foreground, 0.08);
}
