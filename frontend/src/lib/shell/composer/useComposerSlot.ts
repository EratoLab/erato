import { useEffect, useLayoutEffect, useRef, useState } from "react";

import type { ShellComposerSlot } from "@/lib/shell/contract/composerBar";

/** Frames a moving box is followed before its place is taken as it stands. */
const SETTLE_FRAMES = 60;

const boxOf = (element: Element): ShellComposerSlot => {
  const { x, y, width, height } = element.getBoundingClientRect();
  return {
    x: Math.round(x),
    y: Math.round(y),
    width: Math.round(width),
    height: Math.round(height),
  };
};

const sameBox = (a: ShellComposerSlot, b: ShellComposerSlot) =>
  a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;

/**
 * Where the page's own composer is, for the host app's bar to take its place:
 * the box of the element `ref` is put on, in whole CSS pixels of the
 * viewport, while `wanted`. The same object while the box holds.
 */
export function useComposerSlot(wanted: boolean): {
  ref: (element: HTMLElement | null) => void;
  slot: ShellComposerSlot | undefined;
} {
  const [element, setElement] = useState<HTMLElement | null>(null);
  const [slot, setSlot] = useState<ShellComposerSlot>();
  const settle = useRef<() => void>(() => {});

  // A render can move the box (the layout switching from an empty chat's to a
  // conversation's) without anything around it changing size.
  useLayoutEffect(() => {
    settle.current();
  });

  useEffect(() => {
    if (!wanted || !element) return;
    const commit = (box: ShellComposerSlot) =>
      setSlot((before) => (before && sameBox(before, box) ? before : box));
    let frame = 0;
    // Each place sent moves the app's bar, so a box that is still moving
    // (a transition, a scroll) is followed until it stands.
    settle.current = () => {
      if (frame) return;
      let last = boxOf(element);
      let frames = 0;
      const check = () => {
        const box = boxOf(element);
        frames += 1;
        if (sameBox(box, last) || frames >= SETTLE_FRAMES) {
          frame = 0;
          commit(box);
          return;
        }
        last = box;
        frame = requestAnimationFrame(check);
      };
      frame = requestAnimationFrame(check);
    };
    commit(boxOf(element));

    const onChange = () => settle.current();
    // Content above or below the composer moves it by resizing something
    // around it, not the composer itself.
    const resizes = new ResizeObserver(onChange);
    for (let node: Element | null = element; node; node = node.parentElement) {
      resizes.observe(node);
    }
    window.addEventListener("resize", onChange);
    window.visualViewport?.addEventListener("resize", onChange);
    document.addEventListener("scroll", onChange, {
      capture: true,
      passive: true,
    });
    return () => {
      cancelAnimationFrame(frame);
      settle.current = () => {};
      resizes.disconnect();
      window.removeEventListener("resize", onChange);
      window.visualViewport?.removeEventListener("resize", onChange);
      document.removeEventListener("scroll", onChange, { capture: true });
    };
  }, [wanted, element]);

  return { ref: setElement, slot: wanted ? slot : undefined };
}
