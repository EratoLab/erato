import { act, render } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { installHostShell, removeHostShell } from "@/test/hostShellStub";

import { useColumnRoom } from "./columnRoom";

let frames: FrameRequestCallback[] = [];
const flushFrames = () =>
  act(() => {
    for (let i = 0; frames.length > 0 && i < 100; i += 1) {
      const next = frames;
      frames = [];
      for (const frame of next) frame(0);
    }
  });

let resized: (() => void) | undefined;
let left = 0;

function Page({ drawn }: { drawn: boolean }) {
  const page = useRef<HTMLDivElement>(null);
  useColumnRoom(page, drawn);
  return <div ref={page} />;
}

const roomsTold = (request: ReturnType<typeof installHostShell>) =>
  request.mock.calls
    .filter(([method]) => method === "chatListPanel.room")
    .map(([, params]) => (params as { width: number }).width);

describe("useColumnRoom", () => {
  beforeEach(() => {
    frames = [];
    left = 0;
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
      () => DOMRect.fromRect({ x: left, y: 0, width: 951 - left, height: 669 }),
    );
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((frame) => {
      frames.push(frame);
      return frames.length;
    });
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: () => void) {
          resized = callback;
        }
        observe() {}
        disconnect() {
          resized = undefined;
        }
      },
    );
  });
  afterEach(() => {
    removeHostShell();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("tells the room once drawn and every frame while the page moves aside", () => {
    const request = installHostShell({ chatListPanel: 5 });
    render(<Page drawn />);
    flushFrames();
    expect(roomsTold(request)).toEqual([0]);

    // The margin's transition narrows the page; each frame moves its edge.
    left = 40;
    act(() => resized?.());
    for (const next of [120.4, 250, 317]) {
      left = next;
      act(() => {
        const frame = frames.shift();
        frame?.(0);
      });
    }
    flushFrames();
    expect(roomsTold(request)).toEqual([0, 40, 120, 250, 317]);
  });

  it("tells nothing to an app before version 5, or while no column is drawn", () => {
    const older = installHostShell({ chatListPanel: 4 });
    const { unmount } = render(<Page drawn />);
    flushFrames();
    expect(roomsTold(older)).toEqual([]);
    unmount();

    const current = installHostShell({ chatListPanel: 5 });
    render(<Page drawn={false} />);
    flushFrames();
    expect(roomsTold(current)).toEqual([]);
  });
});
