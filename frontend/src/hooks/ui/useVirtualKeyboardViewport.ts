import { useEffect, useLayoutEffect } from "react";

import { createValueStore } from "@/utils/chat/valueStore";

/** A keyboard covers more than this; a scrollbar or a rounding error less. */
const MIN_KEYBOARD_HEIGHT = 100;

/** How many places want the keyboard to cover the page (useKeyboardCoversPage). */
const coverClaims = createValueStore(0);

/**
 * While `covers`, an on-screen keyboard covers the page's lower part instead
 * of resizing it, so nothing on the page moves; dialogs and toasts still keep
 * above the keyboard. For a composer that stays visible where it is, such as
 * the host app's bar over a centered composer. Claimed with the commit that
 * shows such a composer: a keyboard opening right then covers the page too.
 */
export function useKeyboardCoversPage(covers: boolean): void {
  useLayoutEffect(() => {
    if (!covers) return;
    coverClaims.set(coverClaims.get() + 1);
    return () => coverClaims.set(coverClaims.get() - 1);
  }, [covers]);
}

export interface VisibleBox {
  /** From the top of the layout viewport: where a fixed layer starts. */
  offsetTop: number;
  /** From the top of the page: where a box in the page's flow starts. */
  pageTop: number;
  height: number;
}

/**
 * The part of the page an on-screen keyboard leaves visible, or null when
 * none is open. A zoomed page also has a small visual viewport, so only an
 * unzoomed one counts.
 */
export function visibleBoxAboveKeyboard(
  layoutHeight: number,
  viewport: Pick<VisualViewport, "height" | "offsetTop" | "pageTop" | "scale">,
): VisibleBox | null {
  if (Math.abs(viewport.scale - 1) > 0.01) {
    return null;
  }
  if (layoutHeight - viewport.height < MIN_KEYBOARD_HEIGHT) {
    return null;
  }
  return {
    offsetTop: viewport.offsetTop,
    pageTop: viewport.pageTop,
    height: viewport.height,
  };
}

/**
 * Reports the box an on-screen keyboard leaves visible to the stylesheet
 * (`data-virtual-keyboard` in globals.css): `open` resizes the page to it,
 * `covers` (useKeyboardCoversPage) only the layers over the page.
 *
 * A phone browser does not resize the page for its keyboard. It slides the
 * page up, which pushes the top of the app off screen and can leave the
 * composer behind the keyboard.
 */
export function useVirtualKeyboardViewport(): void {
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) {
      return;
    }
    const root = document.documentElement;

    const clear = () => {
      delete root.dataset.virtualKeyboard;
      root.style.removeProperty("--visual-viewport-offset-top");
      root.style.removeProperty("--visual-viewport-page-top");
      root.style.removeProperty("--visual-viewport-height");
    };
    const update = () => {
      const box = visibleBoxAboveKeyboard(root.clientHeight, viewport);
      if (!box) {
        clear();
        return;
      }
      root.dataset.virtualKeyboard = coverClaims.get() > 0 ? "covers" : "open";
      root.style.setProperty(
        "--visual-viewport-offset-top",
        `${box.offsetTop}px`,
      );
      root.style.setProperty("--visual-viewport-page-top", `${box.pageTop}px`);
      root.style.setProperty("--visual-viewport-height", `${box.height}px`);
    };

    update();
    viewport.addEventListener("resize", update);
    viewport.addEventListener("scroll", update);
    const stopClaims = coverClaims.subscribe(update);
    return () => {
      viewport.removeEventListener("resize", update);
      viewport.removeEventListener("scroll", update);
      stopClaims();
      clear();
    };
  }, []);
}
