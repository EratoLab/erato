import { act, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { appKeyboard, currentKeyboardLift } from "./keyboardLift";
import { useComposerKeyboardLift } from "./useComposerKeyboardLift";

const Composer = ({
  wanted,
  slotBottom,
}: {
  wanted: boolean;
  slotBottom?: number;
}) => {
  const slot = { current: document.getElementById("slot") };
  useComposerKeyboardLift(slot, wanted, slotBottom);
  return <input aria-label="search" />;
};

beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.stubGlobal("innerHeight", 874);
  const slot = document.createElement("div");
  slot.id = "slot";
  slot.getBoundingClientRect = () => ({ bottom: 832 }) as DOMRect;
  document.body.append(slot);
});

afterEach(() => {
  act(() => appKeyboard.set({ overlap: 0, duration: 0 }));
  document.getElementById("slot")?.remove();
  vi.unstubAllGlobals();
});

describe("useComposerKeyboardLift", () => {
  it("lifts as the app's keyboard starts to move, and back", () => {
    render(<Composer wanted />);
    act(() => appKeyboard.set({ overlap: 335, duration: 0.38 }));
    expect(currentKeyboardLift()).toEqual({ lift: 301, duration: 0.38 });
    act(() => appKeyboard.set({ overlap: 0, duration: 0.38 }));
    expect(currentKeyboardLift()).toEqual({ lift: 0, duration: 0.38 });
  });

  it("starts lifted where the keyboard is already up", () => {
    act(() => appKeyboard.set({ overlap: 335, duration: 0.38 }));
    render(<Composer wanted />);
    expect(currentKeyboardLift()).toEqual({ lift: 301, duration: 0 });
  });

  it("lifts anew when the slot moves without changing size", () => {
    act(() => appKeyboard.set({ overlap: 335, duration: 0.38 }));
    const { rerender } = render(<Composer wanted slotBottom={832} />);
    const slot = document.getElementById("slot")!;
    slot.getBoundingClientRect = () => ({ bottom: 792 }) as DOMRect;
    rerender(<Composer wanted slotBottom={792} />);
    expect(currentKeyboardLift()).toEqual({ lift: 261, duration: 0 });
  });

  it("lets go at once where it is not wanted or a page field has the keyboard", () => {
    act(() => appKeyboard.set({ overlap: 335, duration: 0.38 }));
    const { rerender, getByLabelText } = render(<Composer wanted />);
    act(() => getByLabelText("search").focus());
    expect(currentKeyboardLift().lift).toBe(0);
    act(() => getByLabelText("search").blur());
    expect(currentKeyboardLift().lift).toBe(301);
    rerender(<Composer wanted={false} />);
    expect(currentKeyboardLift()).toEqual({ lift: 0, duration: 0 });
  });
});
