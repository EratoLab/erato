import { describe, expect, it, vi } from "vitest";

import {
  EDGE_OPEN_PX,
  attachEdgeOpen,
  dragDirection,
  settlesOpen,
} from "./useSidebarDrawerSwipe";

describe("dragDirection", () => {
  it("waits until the finger has moved a little", () => {
    expect(dragDirection(4, 5)).toBeNull();
  });

  it("goes by the larger movement", () => {
    expect(dragDirection(12, 5)).toBe("horizontal");
    expect(dragDirection(-12, 5)).toBe("horizontal");
    expect(dragDirection(6, -12)).toBe("vertical");
  });
});

describe("settlesOpen", () => {
  it("goes by distance on a slow release", () => {
    expect(settlesOpen(0.4, 0)).toBe(false);
    expect(settlesOpen(0.6, 0)).toBe(true);
  });

  it("follows a flick, however short", () => {
    expect(settlesOpen(0.1, 0.5)).toBe(true);
    expect(settlesOpen(0.9, -0.5)).toBe(false);
  });

  it("does not take a slow drift for a flick", () => {
    expect(settlesOpen(0.6, -0.2)).toBe(true);
    expect(settlesOpen(0.4, 0.2)).toBe(false);
  });
});

/** A touch event as the edge strip gets it, at a time in ms. */
function touch(
  edge: HTMLElement,
  type: "touchstart" | "touchmove" | "touchend" | "touchcancel",
  at: { x: number; y: number; t: number } | null,
): Event {
  const event = new Event(type, { cancelable: true });
  const touches =
    at && type !== "touchend" ? [{ clientX: at.x, clientY: at.y }] : [];
  Object.defineProperty(event, "touches", { value: touches });
  Object.defineProperty(event, "timeStamp", { value: at?.t ?? 0 });
  edge.dispatchEvent(event);
  return event;
}

describe("attachEdgeOpen", () => {
  const setUp = () => {
    const edge = document.createElement("div");
    const onOpen = vi.fn();
    const detach = attachEdgeOpen(edge, onOpen);
    return { edge, onOpen, detach };
  };

  it("opens once a drag to the right has gone far enough", () => {
    const { edge, onOpen } = setUp();
    touch(edge, "touchstart", { x: 2, y: 300, t: 0 });
    const early = touch(edge, "touchmove", { x: 20, y: 302, t: 200 });
    expect(onOpen).not.toHaveBeenCalled();
    // The page does not scroll under a sideways drag.
    expect(early.defaultPrevented).toBe(true);
    touch(edge, "touchmove", { x: 2 + EDGE_OPEN_PX, y: 303, t: 400 });
    touch(edge, "touchmove", { x: 120, y: 303, t: 500 });
    touch(edge, "touchend", { x: 120, y: 303, t: 520 });
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it("opens on a short flick to the right", () => {
    const { edge, onOpen } = setUp();
    touch(edge, "touchstart", { x: 2, y: 300, t: 0 });
    touch(edge, "touchmove", { x: 14, y: 300, t: 10 });
    touch(edge, "touchmove", { x: 30, y: 300, t: 30 });
    touch(edge, "touchend", { x: 30, y: 300, t: 31 });
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it("leaves a vertical drag and a slow short one alone", () => {
    const { edge, onOpen } = setUp();
    touch(edge, "touchstart", { x: 2, y: 300, t: 0 });
    const vertical = touch(edge, "touchmove", { x: 6, y: 340, t: 100 });
    touch(edge, "touchmove", { x: 80, y: 360, t: 300 });
    touch(edge, "touchend", { x: 80, y: 360, t: 320 });
    expect(vertical.defaultPrevented).toBe(false);

    touch(edge, "touchstart", { x: 2, y: 300, t: 1000 });
    touch(edge, "touchmove", { x: 20, y: 300, t: 1400 });
    touch(edge, "touchend", { x: 20, y: 300, t: 1800 });

    touch(edge, "touchstart", { x: 2, y: 300, t: 2000 });
    touch(edge, "touchmove", { x: 20, y: 300, t: 2010 });
    touch(edge, "touchcancel", { x: 30, y: 300, t: 2020 });
    expect(onOpen).not.toHaveBeenCalled();
  });

  it("stops listening when detached", () => {
    const { edge, onOpen, detach } = setUp();
    detach();
    touch(edge, "touchstart", { x: 2, y: 300, t: 0 });
    touch(edge, "touchmove", { x: 120, y: 300, t: 100 });
    expect(onOpen).not.toHaveBeenCalled();
  });
});
