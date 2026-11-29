import { useEffect, useState } from "react";

import { useOptionalTheme } from "@/components/providers/ThemeProvider";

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
  const [colors, setColors] = useState<Colors | null>(null);
  // The theme writes its variables in an effect after the render that
  // changes it, and then sets `theme`: a read keyed on that sees them.
  useEffect(() => {
    if (!wanted) return;
    const next = read();
    setColors((before) =>
      JSON.stringify(before) === JSON.stringify(next) ? before : next,
    );
  }, [wanted, read, theme, effectiveTheme]);
  return wanted ? colors : null;
}
