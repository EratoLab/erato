import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { useThemeColors } from "./useThemeColors";

const themed = vi.hoisted(() => ({
  current: { theme: {}, effectiveTheme: "light" },
}));
vi.mock("@/components/providers/ThemeProvider", () => ({
  useOptionalTheme: () => themed.current,
}));

describe("useThemeColors", () => {
  it("reads again once the theme is written, keeping the object while its values hold", () => {
    let accent = "#111111";
    const read = vi.fn(() => ({ accent }));
    const { result, rerender } = renderHook(() => useThemeColors(true, read));
    const first = result.current;
    expect(first).toEqual({ accent: "#111111" });

    themed.current = { theme: {}, effectiveTheme: "light" };
    rerender();
    expect(read).toHaveBeenCalledTimes(2);
    expect(result.current).toBe(first);

    accent = "#222222";
    themed.current = { theme: {}, effectiveTheme: "dark" };
    rerender();
    expect(result.current).toEqual({ accent: "#222222" });
  });

  it("reads nothing where the piece is not wanted", () => {
    const read = vi.fn(() => ({ accent: "#111111" }));
    const { result } = renderHook(() => useThemeColors(false, read));
    expect(result.current).toBeNull();
    expect(read).not.toHaveBeenCalled();
  });
});
