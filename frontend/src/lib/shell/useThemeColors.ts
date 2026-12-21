import { useEffect, useState } from "react";

import { useOptionalTheme } from "@/components/providers/ThemeProvider";

import { themeColor } from "./colors";

/**
 * A piece's colours, as `read` takes them from the page's theme (with
 * `themeColor`) for the appearance shown now. Null until read, where not
 * `wanted`, or where `read` gives none; the same object while the values hold.
 */
export function useThemeColors<Colors>(
  wanted: boolean,
  read: () => Colors | null,
): Colors | null {
  const themed = useOptionalTheme();
  const theme = themed?.theme;
  const effectiveTheme = themed?.effectiveTheme;
  // A custom theme's stylesheet arrives after its variables; it may still
  // change what the page shows.
  const themeReady = themed?.isThemeReady;
  const [colors, setColors] = useState<Colors | null>(null);
  // The theme writes its variables in an effect after the render that
  // changes it, and then sets `theme`: a read keyed on that sees them.
  useEffect(() => {
    if (!wanted) return;
    const next = read();
    setColors((before) =>
      JSON.stringify(before) === JSON.stringify(next) ? before : next,
    );
  }, [wanted, read, theme, effectiveTheme, themeReady]);
  return wanted ? colors : null;
}

/**
 * The theme's accent and the colour on it, for the appearance the page shows
 * now: a piece's round button, a badge. Null until read, or where the theme
 * gives none, and the page's own piece then shows.
 */
export function useAccentColors(wanted: boolean): AccentColors | null {
  return useThemeColors(wanted, readAccentColors);
}

export interface AccentColors {
  accent: string;
  onAccent: string;
}

export function readAccentColors(): AccentColors | null {
  const accent = themeColor("--theme-action-primary-bg");
  const onAccent = themeColor("--theme-action-primary-fg");
  return accent && onAccent ? { accent, onAccent } : null;
}
