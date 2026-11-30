import { act, render } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useStandingBox } from "./useStandingBox";

let frames: FrameRequestCallback[] = [];
const flushFrames = () =>
  act(() => {
    for (let i = 0; frames.length > 0 && i < 100; i += 1) {
      const next = frames;
      frames = [];
      for (const frame of next) frame(0);
    }
  });

function Measured({ seen }: { seen: (box: unknown) => void }) {
  const element = useRef<HTMLDivElement>(null);
  seen(useStandingBox(true, element));
  return <div ref={element} />;
}

describe("useStandingBox", () => {
  beforeEach(() => {
    frames = [];
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
      () => DOMRect.fromRect({ x: 16, y: 367, width: 40, height: 40 }),
    );
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((frame) => {
      frames.push(frame);
      return frames.length;
    });
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("gives the box where it shows while a keyboard has scrolled what is visible", () => {
    // A field of the page has the keyboard up: what shows starts 300 px down.
    vi.stubGlobal(
      "visualViewport",
      Object.assign(new EventTarget(), {
        offsetLeft: 0,
        offsetTop: 300,
        width: 393,
        height: 400,
        scale: 1,
      }),
    );
    const seen = vi.fn();
    render(<Measured seen={seen} />);
    flushFrames();
    expect(seen).toHaveBeenLastCalledWith({
      x: 16,
      y: 67,
      width: 40,
      height: 40,
    });
  });
});
