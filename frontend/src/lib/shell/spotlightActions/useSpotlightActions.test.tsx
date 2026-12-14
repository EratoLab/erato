import { act, renderHook, waitFor } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  emitHostShellEvent,
  installHostShell,
  removeHostShell,
  shellAnswers,
} from "@/test/hostShellStub";

import { dropComposerStart, useComposerStartStore } from "./composerStart";
import {
  clearSpotlightActionsThen,
  useSpotlightActions,
} from "./useSpotlightActions";

import type { SpotlightActionsInput } from "./useSpotlightActions";

const input = (
  more: Partial<SpotlightActionsInput> = {},
): SpotlightActionsInput => ({
  features: { voice: true, dictate: false, transcribe: true },
  openNewChat: vi.fn(() => Promise.resolve()),
  ...more,
});

const answers = (take: unknown = { id: null }) =>
  shellAnswers({
    "spotlightActions.take": take,
    "spotlightActions.set": { set: true },
    "spotlightActions.clear": null,
  });

type Request = ReturnType<typeof shellAnswers>;

const methods = (request: Request) =>
  request.mock.calls.map(([method]) => method);

const setIds = (request: Request) =>
  request.mock.calls
    .filter(([method]) => method === "spotlightActions.set")
    .map(([, params]) =>
      (params as { actions: { id: string }[] }).actions.map(({ id }) => id),
    );

const pendingStart = () => useComposerStartStore.getState().pending?.start;

/** Renders the hook and waits until its first `set` went out. */
async function listening(request: Request, props = input()) {
  const hook = renderHook(
    (current: SpotlightActionsInput) => useSpotlightActions(current),
    { initialProps: props },
  );
  await waitFor(() => {
    expect(methods(request)).toContain("spotlightActions.set");
  });
  return { ...hook, props };
}

describe("useSpotlightActions", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    removeHostShell();
    dropComposerStart();
  });

  it("asks nothing of a page without the capability", () => {
    const request = answers();
    installHostShell({}, request);
    renderHook(() => useSpotlightActions(input()));
    const then = vi.fn();
    clearSpotlightActionsThen(then);
    expect(then).toHaveBeenCalledTimes(1);
    expect(request).not.toHaveBeenCalled();
  });

  it("takes a held choice first, then sets the starts the server has on", async () => {
    const request = answers();
    installHostShell({ spotlightActions: 1 }, request);
    await listening(request);
    expect(methods(request)).toEqual([
      "spotlightActions.take",
      "spotlightActions.set",
    ]);
    expect(setIds(request)).toEqual([["voice", "transcribe"]]);
  });

  it("sets again only when the server's settings change", async () => {
    const request = answers();
    installHostShell({ spotlightActions: 1 }, request);
    const { rerender } = await listening(request);
    rerender(input());
    rerender(
      input({ features: { voice: false, dictate: true, transcribe: false } }),
    );
    await waitFor(() => {
      expect(setIds(request)).toEqual([["voice", "transcribe"], ["dictate"]]);
    });
  });

  it("opens a new chat and asks its composer to start a held start", async () => {
    const request = answers({ id: "voice" });
    installHostShell({ spotlightActions: 1 }, request);
    const { props } = await listening(request);
    await waitFor(() => {
      expect(props.openNewChat).toHaveBeenCalledTimes(1);
    });
    expect(pendingStart()).toBe("voice");
  });

  it("keeps a held choice through StrictMode's second mount", async () => {
    // As the app's: a held choice is given once.
    let held: string | null = "voice";
    const request = answers(() => {
      const id = held;
      held = null;
      return { id };
    });
    installHostShell({ spotlightActions: 1 }, request);
    const props = input();
    renderHook(() => useSpotlightActions(props), { wrapper: StrictMode });
    await waitFor(() => {
      expect(props.openNewChat).toHaveBeenCalledTimes(1);
    });
    expect(pendingStart()).toBe("voice");
    expect(methods(request)).toEqual([
      "spotlightActions.take",
      "spotlightActions.set",
    ]);
  });

  it("keeps a held choice that arrives after its layout went, for the next one", async () => {
    let answerTake: (answer: unknown) => void = () => {};
    const request = answers(
      () => new Promise((resolve) => (answerTake = resolve)),
    );
    installHostShell({ spotlightActions: 1 }, request);
    const first = input();
    const { unmount } = renderHook(() => useSpotlightActions(first));
    await waitFor(() => {
      expect(methods(request)).toEqual(["spotlightActions.take"]);
    });
    unmount();
    await act(async () => answerTake({ id: "transcribe" }));

    const next = input();
    renderHook(() => useSpotlightActions(next));
    await waitFor(() => {
      expect(next.openNewChat).toHaveBeenCalledTimes(1);
    });
    expect(first.openNewChat).not.toHaveBeenCalled();
    expect(pendingStart()).toBe("transcribe");
  });

  it("sends nothing new when a layout mounts it again", async () => {
    const request = answers();
    installHostShell({ spotlightActions: 1 }, request);
    const { unmount } = await listening(request);
    unmount();
    renderHook(() => useSpotlightActions(input()));
    await act(async () => {});
    expect(methods(request)).toEqual([
      "spotlightActions.take",
      "spotlightActions.set",
    ]);
  });

  it("acts on a choice made while no layout listened, if it is recent", async () => {
    const request = answers();
    installHostShell({ spotlightActions: 1 }, request);
    const { unmount } = await listening(request);
    unmount();

    emitHostShellEvent("spotlightActions.chosen", { id: "newChat" });
    const next = input();
    renderHook(() => useSpotlightActions(next));
    expect(next.openNewChat).toHaveBeenCalledTimes(1);
  });

  it("forgets a choice that waited too long for a layout", async () => {
    const request = answers();
    installHostShell({ spotlightActions: 1 }, request);
    const { unmount } = await listening(request);
    unmount();

    const now = Date.now();
    vi.spyOn(Date, "now").mockReturnValue(now);
    emitHostShellEvent("spotlightActions.chosen", { id: "newChat" });
    vi.spyOn(Date, "now").mockReturnValue(now + 30_001);
    const next = input();
    renderHook(() => useSpotlightActions(next));
    expect(next.openNewChat).not.toHaveBeenCalled();
  });

  it("does nothing for a held start the server no longer has on", async () => {
    const request = answers({ id: "dictate" });
    installHostShell({ spotlightActions: 1 }, request);
    const { props } = await listening(request);
    await act(async () => {});
    expect(props.openNewChat).not.toHaveBeenCalled();
    expect(pendingStart()).toBeUndefined();
  });

  it("acts on each choice the app tells while it listens", async () => {
    const request = answers();
    installHostShell({ spotlightActions: 1 }, request);
    const { props } = await listening(request);

    act(() => emitHostShellEvent("spotlightActions.chosen", { id: "newChat" }));
    expect(props.openNewChat).toHaveBeenCalledTimes(1);
    expect(pendingStart()).toBeUndefined();

    act(() =>
      emitHostShellEvent("spotlightActions.chosen", { id: "transcribe" }),
    );
    expect(pendingStart()).toBe("transcribe");
    expect(props.openNewChat).toHaveBeenCalledTimes(2);
  });

  it("drops the start when the new chat does not open", async () => {
    const request = answers();
    installHostShell({ spotlightActions: 1 }, request);
    const { props } = await listening(
      request,
      input({ openNewChat: vi.fn(() => Promise.reject(new Error("no"))) }),
    );
    act(() => emitHostShellEvent("spotlightActions.chosen", { id: "voice" }));
    await waitFor(() => {
      expect(pendingStart()).toBeUndefined();
    });
    expect(props.openNewChat).toHaveBeenCalledTimes(1);
  });

  it("does nothing for an id it does not know", async () => {
    const request = answers();
    installHostShell({ spotlightActions: 1 }, request);
    const { props } = await listening(request);
    act(() =>
      emitHostShellEvent("spotlightActions.chosen", { id: "settings" }),
    );
    act(() => emitHostShellEvent("spotlightActions.chosen", {}));
    expect(props.openNewChat).not.toHaveBeenCalled();
    expect(pendingStart()).toBeUndefined();
  });
});

describe("clearSpotlightActionsThen", () => {
  afterEach(() => {
    vi.useRealTimers();
    removeHostShell();
  });

  it("leaves the page only once the app cleared the actions", async () => {
    let answerClear: () => void = () => {};
    const request = shellAnswers({
      "spotlightActions.clear": () =>
        new Promise<null>((resolve) => (answerClear = () => resolve(null))),
    });
    installHostShell({ spotlightActions: 1 }, request);
    const leave = vi.fn();
    clearSpotlightActionsThen(leave);
    expect(request.mock.calls).toEqual([["spotlightActions.clear"]]);
    await act(async () => {});
    expect(leave).not.toHaveBeenCalled();
    await act(async () => answerClear());
    expect(leave).toHaveBeenCalledTimes(1);
  });

  it("leaves after a short wait when the app does not answer", async () => {
    vi.useFakeTimers();
    const request = shellAnswers({
      "spotlightActions.clear": () => new Promise(() => {}),
    });
    installHostShell({ spotlightActions: 1 }, request);
    const leave = vi.fn();
    clearSpotlightActionsThen(leave);
    await vi.advanceTimersByTimeAsync(499);
    expect(leave).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(leave).toHaveBeenCalledTimes(1);
  });

  it("sets the actions again after a clear", async () => {
    const request = answers();
    installHostShell({ spotlightActions: 1 }, request);
    const { unmount } = await listening(request);
    unmount();
    clearSpotlightActionsThen(() => {});
    renderHook(() => useSpotlightActions(input()));
    await waitFor(() => {
      expect(setIds(request)).toEqual([
        ["voice", "transcribe"],
        ["voice", "transcribe"],
      ]);
    });
    expect(methods(request)).toEqual([
      "spotlightActions.take",
      "spotlightActions.set",
      "spotlightActions.clear",
      "spotlightActions.set",
    ]);
  });
});
