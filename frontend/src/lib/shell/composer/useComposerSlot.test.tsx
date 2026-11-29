import { act, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useComposerSlot } from "./useComposerSlot";

import type { ShellComposerSlot } from "@/lib/shell/contract/composerBar";

let box = { x: 16.4, y: 411.6, width: 361, height: 58.2 };
let frames: FrameRequestCallback[] = [];

/** Runs the frames asked for, and those they ask for in turn. */
const flushFrames = () =>
  act(() => {
    for (let i = 0; frames.length > 0 && i < 100; i += 1) {
      const next = frames;
      frames = [];
      for (const frame of next) frame(0);
    }
  });

function Composer({
  wanted,
  seen,
}: {
  wanted: boolean;
  seen: (slot: ShellComposerSlot | undefined) => void;
}) {
  const { ref, slot } = useComposerSlot(wanted);
  seen(slot);
  return <div ref={ref} />;
}

describe("useComposerSlot", () => {
  beforeEach(() => {
    box = { x: 16.4, y: 411.6, width: 361, height: 58.2 };
    frames = [];
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
      () => DOMRect.fromRect(box),
    );
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((frame) => {
      frames.push(frame);
      return frames.length;
    });
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

  it("gives the composer's box in whole CSS pixels", () => {
    const seen = vi.fn();
    render(<Composer wanted seen={seen} />);
    expect(seen).toHaveBeenLastCalledWith({
      x: 16,
      y: 412,
      width: 361,
      height: 58,
    });
  });

  it("follows the box once it stands, keeping the same object while it holds", () => {
    const seen = vi.fn();
    render(<Composer wanted seen={seen} />);
    const first = seen.mock.lastCall?.[0] as ShellComposerSlot;

    act(() => window.dispatchEvent(new Event("resize")));
    flushFrames();
    expect(seen.mock.lastCall?.[0]).toBe(first);

    // The conversation starts: the composer goes to the foot.
    box = { ...box, y: 600 };
    act(() => window.dispatchEvent(new Event("resize")));
    box = { ...box, y: 742 };
    flushFrames();
    expect(seen).toHaveBeenLastCalledWith({
      x: 16,
      y: 742,
      width: 361,
      height: 58,
    });
    expect(seen).not.toHaveBeenCalledWith(expect.objectContaining({ y: 600 }));
  });

  it("measures nothing where no bar takes the composer's place", () => {
    const seen = vi.fn();
    render(<Composer wanted={false} seen={seen} />);
    expect(seen).toHaveBeenLastCalledWith(undefined);
    expect(HTMLElement.prototype.getBoundingClientRect).not.toHaveBeenCalled();
  });
});
