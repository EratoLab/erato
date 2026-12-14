import { afterEach, describe, expect, it, vi } from "vitest";

import { observePopoverViewport } from "./popoverViewport";

describe("observePopoverViewport", () => {
  const observers: { cb: ResizeObserverCallback; observed: Element[] }[] = [];
  const realResizeObserver = global.ResizeObserver;

  afterEach(() => {
    global.ResizeObserver = realResizeObserver;
    observers.length = 0;
  });

  const fakeResizeObserver = () => {
    global.ResizeObserver = class {
      observed: Element[] = [];
      constructor(public cb: ResizeObserverCallback) {
        observers.push(this);
      }
      observe(element: Element) {
        this.observed.push(element);
      }
      unobserve() {}
      disconnect() {}
    };
  };

  it("tells of a safe area changing without the window changing size", () => {
    fakeResizeObserver();
    const first = vi.fn();
    const second = vi.fn();
    const stopFirst = observePopoverViewport(first);
    const stopSecond = observePopoverViewport(second);

    // One pair of hidden boxes, sized by the insets, for every listener.
    const probes = document.querySelectorAll<HTMLElement>(
      "[data-safe-area-probe]",
    );
    expect(probes).toHaveLength(2);
    expect(probes[0].style.width).toBe(
      "calc(1px + var(--safe-area-left, 0px))",
    );
    expect(probes[1].style.height).toBe(
      "calc(1px + var(--safe-area-bottom, 0px))",
    );
    expect(observers).toHaveLength(1);
    expect(observers[0].observed).toEqual([...probes]);

    observers[0].cb([], {} as ResizeObserver);
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(1);

    stopFirst();
    observers[0].cb([], {} as ResizeObserver);
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(2);

    // The boxes go with the last listener.
    stopSecond();
    expect(document.querySelectorAll("[data-safe-area-probe]")).toHaveLength(0);
  });

  it("still tells of a resize", () => {
    const onChange = vi.fn();
    const stop = observePopoverViewport(onChange);
    window.dispatchEvent(new Event("resize"));
    expect(onChange).toHaveBeenCalledTimes(1);
    stop();
  });
});
