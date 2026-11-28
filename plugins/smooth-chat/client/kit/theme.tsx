// Vendored from ui-kit/ in paseo-plugins. Edit there, then run `npm run sync:ui-kit`.
import type { PluginTheme } from "@getpaseo/plugin";
import { createContext, useContext, useMemo, type ReactNode } from "react";
import { palette, type Palette } from "./tokens";

interface Kit {
  colors: Palette;
  compact: boolean;
}

const KitContext = createContext<Kit | null>(null);

/**
 * Wrap a screen, panel or settings screen once with the `theme` and `layout.compact` Paseo
 * passes it. Every kit component below reads both from here.
 */
export function KitProvider({
  theme,
  compact,
  children,
}: {
  theme: PluginTheme;
  compact: boolean;
  children: ReactNode;
}) {
  const value = useMemo(() => ({ colors: palette(theme), compact }), [theme, compact]);
  return <KitContext.Provider value={value}>{children}</KitContext.Provider>;
}

export function useKit(): Kit {
  const value = useContext(KitContext);
  if (!value) throw new Error("Kit components need a KitProvider above them");
  return value;
}
