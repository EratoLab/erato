import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { shellAnchor } from "@/lib/hostShell";
import { observePopoverViewport } from "@/lib/popoverViewport";

import type { ShellComposerSlot } from "@/lib/shell/contract/composerBar";
import type { RefObject } from "react";

/** Frames in a row a box must hold before it counts as standing. */
const STILL_FRAMES = 3;
/** Frames a moving box is followed before its place is taken as it is. */
const SETTLE_FRAMES = 60;

const boxOf = (element: Element): ShellComposerSlot => {
  const { x, y, width, height } = shellAnchor(element);
  return {
    x: Math.round(x),
    y: Math.round(y),
    width: Math.round(width),
    height: Math.round(height),
  };
};

const sameBox = (a: ShellComposerSlot, b: ShellComposerSlot) =>
  a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;

/** The app places the bar by the box's sides and bottom edge only. */
const samePlace = (a: ShellComposerSlot, b: ShellComposerSlot) =>
  a.x === b.x && a.width === b.width && a.y + a.height === b.y + b.height;

/**
 * Where the page's own composer is, for the host app's bar to take its place:
 * the box of `element`, in whole CSS pixels of the viewport, while `wanted`;
 * undefined until it has stood still once. The same object while the bar's
 * place holds.
 */
export function useComposerSlot(
  wanted: boolean,
  element: RefObject<HTMLElement | null>,
): ShellComposerSlot | undefined {
  const [slot, setSlot] = useState<ShellComposerSlot>();
  const committed = useRef<ShellComposerSlot>(undefined);
  const settle = useRef<() => void>(() => {});

  // A render can move the box (the layout switching from an empty chat's to a
  // conversation's) without anything around it changing size.
  useLayoutEffect(() => {
    settle.current();
  });

  useEffect(() => {
    const node = element.current;
    if (!wanted || !node) return;
    let frame = 0;
    // Each place sent moves the app's bar, so a box still moving (a
    // transition, a drawer sliding back, a scroll) is followed until it has
    // held for a few frames; a transform's first frame can read as still.
    settle.current = () => {
      if (frame) return;
      let last = boxOf(node);
      let still = 0;
      let frames = 0;
      const check = () => {
        const box = boxOf(node);
        frames += 1;
        still = sameBox(box, last) ? still + 1 : 0;
        if (still < STILL_FRAMES && frames < SETTLE_FRAMES) {
          last = box;
          frame = window.requestAnimationFrame(check);
          return;
        }
        frame = 0;
        if (committed.current && samePlace(committed.current, box)) return;
        committed.current = box;
        setSlot(box);
      };
      frame = window.requestAnimationFrame(check);
    };
    settle.current();

    const onChange = () => settle.current();
    // Content above or below the composer moves it by resizing something
    // around it, not the composer itself; a transform only by a transition.
    const resizes = new ResizeObserver(onChange);
    for (let at: Element | null = node; at; at = at.parentElement) {
      resizes.observe(at);
    }
    const stopViewport = observePopoverViewport(onChange);
    document.addEventListener("transitionend", onChange, true);
    document.addEventListener("transitioncancel", onChange, true);
    return () => {
      window.cancelAnimationFrame(frame);
      settle.current = () => {};
      resizes.disconnect();
      stopViewport();
      document.removeEventListener("transitionend", onChange, true);
      document.removeEventListener("transitioncancel", onChange, true);
      committed.current = undefined;
      setSlot(undefined);
    };
  }, [wanted, element]);

  return wanted ? slot : undefined;
}
