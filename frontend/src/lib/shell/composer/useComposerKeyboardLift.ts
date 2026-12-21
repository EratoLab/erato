import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { useKeyboardCoversPage } from "@/hooks/ui/useVirtualKeyboardViewport";

import { appKeyboard, barLift, setKeyboardLift } from "./keyboardLift";

import type { RefObject } from "react";

const editable = (element: Element | null): boolean =>
  element instanceof HTMLElement &&
  (element.isContentEditable ||
    element.tagName === "INPUT" ||
    element.tagName === "TEXTAREA" ||
    element.tagName === "SELECT");

/** Whether a field of the page has the keyboard, not the app's bar; read while `watch`. */
function usePageFieldFocused(watch: boolean): boolean {
  const [focused, setFocused] = useState(() =>
    editable(document.activeElement),
  );
  useEffect(() => {
    if (!watch) return;
    const update = () => setFocused(editable(document.activeElement));
    update();
    document.addEventListener("focusin", update);
    document.addEventListener("focusout", update);
    return () => {
      document.removeEventListener("focusin", update);
      document.removeEventListener("focusout", update);
    };
  }, [watch]);
  return focused;
}

/**
 * While `wanted`, the page keeps its size under the app's keyboard and lifts
 * what stands with the composer as the bar is lifted, starting as the
 * keyboard does: WebKit reports the keyboard only after it has stopped. A
 * field of the page takes the keyboard back to the page's own resizing.
 * `slotBottom` is where the slot ends as last sent to the app: a slot that
 * moves without changing size lifts anew.
 */
export function useComposerKeyboardLift(
  slot: RefObject<HTMLElement | null>,
  wanted: boolean,
  slotBottom?: number,
): void {
  const pageField = usePageFieldFocused(wanted);
  const lifting = wanted && !pageField;
  useKeyboardCoversPage(lifting);
  const relift = useRef<(() => void) | null>(null);

  useLayoutEffect(() => {
    relift.current?.();
  }, [slotBottom]);

  useLayoutEffect(() => {
    const element = slot.current;
    if (!lifting || !element) return;
    const update = (duration: number) => {
      const { overlap } = appKeyboard.get();
      const bottom = element.getBoundingClientRect().bottom;
      setKeyboardLift({
        lift: barLift(bottom, window.innerHeight, overlap),
        duration,
      });
    };
    update(0);
    const stop = appKeyboard.subscribe(() =>
      update(appKeyboard.get().duration),
    );
    const again = () => update(0);
    relift.current = again;
    const moved = new ResizeObserver(again);
    moved.observe(element);
    window.addEventListener("resize", again);
    return () => {
      relift.current = null;
      stop();
      moved.disconnect();
      window.removeEventListener("resize", again);
      setKeyboardLift({ lift: 0, duration: 0 });
    };
  }, [lifting, slot]);
}
