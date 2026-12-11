import { renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { resetStartHolds, startHolds, useStartHold } from "./startHolds";
import {
  expectStartReport,
  markStartOver,
  resetStartPhase,
} from "./startPhase";

describe("useStartHold", () => {
  afterEach(() => {
    resetStartHolds();
    resetStartPhase();
  });

  it("takes no hold where no covering app waits for a report", () => {
    renderHook(() => useStartHold("models", true));
    expect(startHolds()).toEqual([]);
  });

  it("holds a covering app's start while the essential is missing", () => {
    expectStartReport();
    const hook = renderHook(
      ({ holding }: { holding: boolean }) => useStartHold("models", holding),
      { initialProps: { holding: true } },
    );
    expect(startHolds()).toEqual(["models"]);

    hook.rerender({ holding: false });
    expect(startHolds()).toEqual([]);
  });

  it("lets go when the part that holds goes away", () => {
    expectStartReport();
    const hook = renderHook(() => useStartHold("messages", true));
    expect(startHolds()).toEqual(["messages"]);
    hook.unmount();
    expect(startHolds()).toEqual([]);
  });

  it("takes no hold once the start is over", () => {
    expectStartReport();
    markStartOver();
    renderHook(() => useStartHold("assistant", true));
    expect(startHolds()).toEqual([]);
  });
});
