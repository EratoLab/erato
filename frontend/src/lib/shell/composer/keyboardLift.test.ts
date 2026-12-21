import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  barLift,
  currentKeyboardLift,
  followKeyboardLift,
  setKeyboardLift,
} from "./keyboardLift";

const root = document.documentElement;

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  setKeyboardLift({ lift: 0, duration: 0 });
  vi.runOnlyPendingTimers();
  vi.useRealTimers();
});

describe("barLift", () => {
  it("is how far the bar stands above its slot, 8 points over the keyboard", () => {
    // An iPhone 17: the slot ends 42 above the foot, the keyboard covers 335.
    expect(barLift(832, 874, 335)).toBe(301);
  });

  it("is 0 without a keyboard, or where the slot stands higher", () => {
    expect(barLift(832, 874, 0)).toBe(0);
    expect(barLift(400, 874, 335)).toBe(0);
  });
});

describe("setKeyboardLift", () => {
  it("lifts through the stylesheet, and slides back before letting go", () => {
    setKeyboardLift({ lift: 301, duration: 0.38 });
    expect(root.style.getPropertyValue("--chat-keyboard-lift")).toBe("301px");
    expect(root.style.getPropertyValue("--chat-keyboard-lift-duration")).toBe(
      "0.38s",
    );
    expect(root.dataset.keyboardLift).toBe("");

    setKeyboardLift({ lift: 0, duration: 0.38 });
    expect(root.style.getPropertyValue("--chat-keyboard-lift")).toBe("0px");
    expect(root.dataset.keyboardLift).toBe("");
    vi.advanceTimersByTime(380);
    expect(root.dataset.keyboardLift).toBeUndefined();
    expect(root.style.getPropertyValue("--chat-keyboard-lift")).toBe("");
  });

  it("tells followers before and after the stylesheet changes", () => {
    const seen: string[] = [];
    const stop = followKeyboardLift({
      before: () =>
        seen.push(
          `before ${root.style.getPropertyValue("--chat-keyboard-lift")}`,
        ),
      after: ({ lift }, previous) => seen.push(`after ${previous}→${lift}`),
    });
    setKeyboardLift({ lift: 120, duration: 0 });
    setKeyboardLift({ lift: 120, duration: 0.2 });
    stop();
    setKeyboardLift({ lift: 0, duration: 0 });
    expect(seen).toEqual(["before ", "after 0→120"]);
    expect(currentKeyboardLift().lift).toBe(0);
  });
});
