import { readFileSync } from "node:fs";
import { join } from "node:path";

import { renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  useKeyboardCoversPage,
  useVirtualKeyboardViewport,
  visibleBoxAboveKeyboard,
} from "../useVirtualKeyboardViewport";

describe("visibleBoxAboveKeyboard", () => {
  it("is null while nothing covers the page", () => {
    expect(
      visibleBoxAboveKeyboard(852, {
        height: 852,
        offsetTop: 0,
        pageTop: 0,
        scale: 1,
      }),
    ).toBeNull();
  });

  it("is the visual viewport while a keyboard covers the page", () => {
    expect(
      visibleBoxAboveKeyboard(852, {
        height: 456,
        offsetTop: 150,
        pageTop: 150,
        scale: 1,
      }),
    ).toEqual({ offsetTop: 150, pageTop: 150, height: 456 });
  });

  it("ignores a zoomed page, whose visual viewport is small too", () => {
    expect(
      visibleBoxAboveKeyboard(852, {
        height: 426,
        offsetTop: 100,
        pageTop: 100,
        scale: 2,
      }),
    ).toBeNull();
  });
});

describe("useVirtualKeyboardViewport", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("marks <html> while the keyboard is open and clears it afterwards", () => {
    const viewport = Object.assign(new EventTarget(), {
      height: 852,
      offsetTop: 0,
      pageTop: 0,
      scale: 1,
    });
    vi.stubGlobal("visualViewport", viewport);
    const root = document.documentElement;
    vi.spyOn(root, "clientHeight", "get").mockReturnValue(852);

    const { unmount } = renderHook(() => useVirtualKeyboardViewport());
    expect(root.dataset.virtualKeyboard).toBeUndefined();

    const openKeyboard = () => {
      viewport.height = 456;
      viewport.offsetTop = 68;
      viewport.pageTop = 68;
      viewport.dispatchEvent(new Event("resize"));
    };
    openKeyboard();
    expect(root.dataset.virtualKeyboard).toBe("open");
    expect(root.style.getPropertyValue("--visual-viewport-height")).toBe(
      "456px",
    );
    expect(root.style.getPropertyValue("--visual-viewport-offset-top")).toBe(
      "68px",
    );
    expect(root.style.getPropertyValue("--visual-viewport-page-top")).toBe(
      "68px",
    );

    viewport.height = 852;
    viewport.offsetTop = 0;
    viewport.pageTop = 0;
    viewport.dispatchEvent(new Event("resize"));
    expect(root.dataset.virtualKeyboard).toBeUndefined();
    expect(root.style.getPropertyValue("--visual-viewport-height")).toBe("");

    openKeyboard();
    unmount();
    expect(root.dataset.virtualKeyboard).toBeUndefined();
    openKeyboard();
    expect(root.dataset.virtualKeyboard).toBeUndefined();
  });

  it("marks only the layers over the page while the keyboard covers it", () => {
    const viewport = Object.assign(new EventTarget(), {
      height: 852,
      offsetTop: 0,
      pageTop: 0,
      scale: 1,
    });
    vi.stubGlobal("visualViewport", viewport);
    const root = document.documentElement;
    vi.spyOn(root, "clientHeight", "get").mockReturnValue(852);
    const page = renderHook(() => useVirtualKeyboardViewport());
    const claim = renderHook(({ covers }) => useKeyboardCoversPage(covers), {
      initialProps: { covers: true },
    });

    viewport.height = 456;
    viewport.dispatchEvent(new Event("resize"));
    expect(root.dataset.virtualKeyboard).toBe("covers");
    expect(root.style.getPropertyValue("--visual-viewport-height")).toBe(
      "456px",
    );

    // The composer moves to the foot (a first message): the page resizes.
    claim.rerender({ covers: false });
    expect(root.dataset.virtualKeyboard).toBe("open");
    claim.rerender({ covers: true });
    expect(root.dataset.virtualKeyboard).toBe("covers");
    claim.unmount();
    expect(root.dataset.virtualKeyboard).toBe("open");
    page.unmount();
  });
});

describe("the stylesheet's keyboard rules", () => {
  const css = readFileSync(
    join(process.cwd(), "src/styles/globals.css"),
    "utf8",
  ).replace(/\/\*[\s\S]*?\*\//g, " ");
  const selectors = [
    ...css.matchAll(/([^{}]*\[data-virtual-keyboard[^{}]*)\{/g),
  ].map((match) => match[1].trim());

  it("resize the page and its bottom safe area only while it is open", () => {
    const pageRules = selectors.filter(
      (selector) =>
        selector.endsWith(".app-viewport") ||
        selector === ":root[data-virtual-keyboard]" ||
        selector === ':root[data-virtual-keyboard="open"]',
    );
    expect(pageRules).toEqual([
      ':root[data-virtual-keyboard="open"]',
      ':root[data-virtual-keyboard="open"] .app-viewport',
    ]);
  });

  it("keep the layers over the page above the keyboard either way", () => {
    for (const layer of [
      ".viewport-layer)",
      ".viewport-layer-top",
      ".viewport-layer-bottom",
    ]) {
      const rule = selectors.find((selector) => selector.endsWith(layer));
      expect(rule, layer).toMatch(/^:root\[data-virtual-keyboard\] /);
    }
  });
});
