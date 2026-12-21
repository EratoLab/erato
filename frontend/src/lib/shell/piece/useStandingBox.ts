import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { shellAnchor } from "@/lib/hostShell";
import { observePopoverViewport } from "@/lib/popoverViewport";

import type { Box } from "@/lib/shell/contract/shapes.v1.generated";
import type { RefObject } from "react";

/** Frames in a row a box must hold before it counts as standing. */
const STILL_FRAMES = 3;
/** Frames a moving box is followed before its place is taken as it is. */
const SETTLE_FRAMES = 60;

/**
 * Where the element shows: a keyboard over a field of the page scrolls what
 * is visible, which the element's own box does not count.
 */
const boxOf = (element: Element): Box => {
  const { x, y, width, height } = shellAnchor(element);
  const visible = window.visualViewport;
  return {
    x: Math.round(x - (visible?.offsetLeft ?? 0)),
    y: Math.round(y - (visible?.offsetTop ?? 0)),
    width: Math.round(width),
    height: Math.round(height),
  };
};

const sameBox = (a: Box, b: Box) =>
  a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;

/** Moved or resized sideways only: its top and height hold. */
const sideways = (a: Box, b: Box) => a.y === b.y && a.height === b.height;

/**
 * Where an element of the page stands, for the host app to draw something
 * of its own in its place: its box, in whole CSS pixels of the viewport,
 * while `wanted`; undefined until it has stood still once. The same object
 * while `samePlace` holds, so the app is told only of a move that matters.
 * A box sliding sideways (the page making room for the app's chat list
 * column) is told every frame, so that what the app draws there slides with
 * the page instead of following once the page has stopped; any other move is
 * told once it has stood still.
 */
export function useStandingBox(
  wanted: boolean,
  element: RefObject<HTMLElement | null>,
  samePlace: (a: Box, b: Box) => boolean = sameBox,
): Box | undefined {
  const [box, setBox] = useState<Box>();
  const committed = useRef<Box>(undefined);
  const settle = useRef<() => void>(() => {});
  const same = useRef(samePlace);
  useLayoutEffect(() => {
    same.current = samePlace;
  });

  // A render can move the box (the layout switching from an empty chat's to a
  // conversation's) without anything around it changing size.
  useLayoutEffect(() => {
    settle.current();
  });

  useEffect(() => {
    const node = element.current;
    if (!wanted || !node) return;
    let frame = 0;
    // Each place sent moves what the app draws, so a box still moving (a
    // transition, a drawer sliding back, a scroll) is followed until it has
    // held for a few frames; a transform's first frame can read as still.
    settle.current = () => {
      if (frame) return;
      let last = boxOf(node);
      let still = 0;
      let frames = 0;
      const check = () => {
        const next = boxOf(node);
        frames += 1;
        still = sameBox(next, last) ? still + 1 : 0;
        if (still < STILL_FRAMES && frames < SETTLE_FRAMES) {
          const from = committed.current;
          if (from && sideways(from, next) && !same.current(from, next)) {
            committed.current = next;
            setBox(next);
          }
          last = next;
          frame = window.requestAnimationFrame(check);
          return;
        }
        frame = 0;
        if (committed.current && same.current(committed.current, next)) return;
        committed.current = next;
        setBox(next);
      };
      frame = window.requestAnimationFrame(check);
    };
    settle.current();

    const onChange = () => settle.current();
    // Content around the element moves it by resizing something around it,
    // not the element itself; a transform only by a transition.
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
      setBox(undefined);
    };
  }, [wanted, element]);

  return wanted ? box : undefined;
}
