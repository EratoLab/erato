import { act, render } from "@testing-library/react";
import { useRef } from "react";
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
  tick = 0,
}: {
  wanted: boolean;
  seen: (slot: ShellComposerSlot | undefined) => void;
  /** Changes to render again, as a layout switch does. */
  tick?: number;
}) {
  const shell = useRef<HTMLDivElement>(null);
  seen(useComposerSlot(wanted, shell));
  return <div ref={shell} data-tick={tick} />;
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

  it("gives the box in whole CSS pixels once it has stood still", () => {
    const seen = vi.fn();
    render(<Composer wanted seen={seen} />);
    expect(seen).toHaveBeenLastCalledWith(undefined);
    flushFrames();
    expect(seen).toHaveBeenLastCalledWith({
      x: 16,
      y: 412,
      width: 361,
      height: 58,
    });
  });

  it("follows a render that moves the box, keeping its place while the bottom holds", () => {
    const seen = vi.fn();
    const { rerender } = render(<Composer wanted seen={seen} />);
    flushFrames();
    const centered = seen.mock.lastCall?.[0] as ShellComposerSlot;

    // Taller by a line, the bottom where it was: the bar's place holds.
    box = { ...box, y: 391.6, height: 78.2 };
    rerender(<Composer wanted seen={seen} tick={1} />);
    flushFrames();
    expect(seen.mock.lastCall?.[0]).toBe(centered);

    // The conversation starts: the composer goes to the foot, with no event
    // but the render.
    box = { ...box, y: 742, height: 58 };
    rerender(<Composer wanted seen={seen} tick={2} />);
    flushFrames();
    expect(seen).toHaveBeenLastCalledWith({
      x: 16,
      y: 742,
      width: 361,
      height: 58,
    });
  });

  it("follows a sideways slide every frame, and any other move once it stands", () => {
    const seen = vi.fn();
    const { rerender } = render(<Composer wanted seen={seen} />);
    flushFrames();
    const runFrame = () =>
      act(() => {
        const next = frames;
        frames = [];
        for (const frame of next) frame(0);
      });

    // The page makes room for the app's chat list column: its margin slides,
    // and the composer with it, over several frames.
    box = { ...box, x: 120, width: 300 };
    rerender(<Composer wanted seen={seen} tick={1} />);
    runFrame();
    expect(seen).toHaveBeenLastCalledWith(
      expect.objectContaining({ x: 120, width: 300 }),
    );
    box = { ...box, x: 240, width: 250 };
    runFrame();
    expect(seen).toHaveBeenLastCalledWith(
      expect.objectContaining({ x: 240, width: 250 }),
    );

    // Up the page (a scroll, the keyboard): told only once it stands.
    box = { ...box, y: 300 };
    runFrame();
    expect(seen).toHaveBeenLastCalledWith(
      expect.objectContaining({ x: 240, y: 412 }),
    );
    flushFrames();
    expect(seen).toHaveBeenLastCalledWith(
      expect.objectContaining({ x: 240, y: 300 }),
    );
  });

  it("starts over once it is wanted again, from where the box stands then", () => {
    const seen = vi.fn();
    const { rerender } = render(<Composer wanted seen={seen} />);
    flushFrames();
    rerender(<Composer wanted={false} seen={seen} />);
    expect(seen).toHaveBeenLastCalledWith(undefined);

    box = { ...box, x: 300 };
    rerender(<Composer wanted seen={seen} />);
    expect(seen).toHaveBeenLastCalledWith(undefined);
    flushFrames();
    expect(seen).toHaveBeenLastCalledWith(
      expect.objectContaining({ x: 300, y: 412 }),
    );
  });

  it("measures nothing where no bar takes the composer's place", () => {
    const seen = vi.fn();
    render(<Composer wanted={false} seen={seen} />);
    flushFrames();
    expect(seen).toHaveBeenLastCalledWith(undefined);
    expect(HTMLElement.prototype.getBoundingClientRect).not.toHaveBeenCalled();
  });
});
