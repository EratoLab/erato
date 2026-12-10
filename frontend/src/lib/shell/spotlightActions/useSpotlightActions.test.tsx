import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  emitHostShellEvent,
  installHostShell,
  removeHostShell,
  shellAnswers,
} from "@/test/hostShellStub";

import { useComposerStartStore } from "./composerStart";
import {
  clearSpotlightActions,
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

const methods = (request: ReturnType<typeof shellAnswers>) =>
  request.mock.calls.map(([method]) => method);

const setIds = (request: ReturnType<typeof shellAnswers>) =>
  request.mock.calls
    .filter(([method]) => method === "spotlightActions.set")
    .map(([, params]) =>
      (params as { actions: { id: string }[] }).actions.map(({ id }) => id),
    );

const pendingStart = () => useComposerStartStore.getState().pending?.start;

describe("useSpotlightActions", () => {
  afterEach(() => {
    removeHostShell();
    useComposerStartStore.setState({ pending: null });
  });

  it("asks nothing of a page without the capability", () => {
    const request = answers();
    installHostShell({}, request);
    renderHook(() => useSpotlightActions(input()));
    clearSpotlightActions();
    expect(request).not.toHaveBeenCalled();
  });

  it("takes a held choice first, then sets the starts the server has on", async () => {
    const request = answers();
    installHostShell({ spotlightActions: 1 }, request);
    renderHook(() => useSpotlightActions(input()));
    await waitFor(() => {
      expect(methods(request)).toEqual([
        "spotlightActions.take",
        "spotlightActions.set",
      ]);
    });
    expect(setIds(request)).toEqual([["voice", "transcribe"]]);
  });

  it("sets again when the server's settings change", async () => {
    const request = answers();
    installHostShell({ spotlightActions: 1 }, request);
    const { rerender } = renderHook(
      (props: SpotlightActionsInput) => useSpotlightActions(props),
      { initialProps: input() },
    );
    const openNewChat = vi.fn();
    // The same settings again set nothing.
    rerender(input({ openNewChat }));
    rerender(
      input({
        openNewChat,
        features: { voice: false, dictate: true, transcribe: false },
      }),
    );
    await waitFor(() => {
      expect(setIds(request)).toEqual([["voice", "transcribe"], ["dictate"]]);
    });
  });

  it("opens a new chat and asks its composer to start a held start", async () => {
    const request = answers({ id: "voice" });
    installHostShell({ spotlightActions: 1 }, request);
    const props = input();
    renderHook(() => useSpotlightActions(props));
    await waitFor(() => {
      expect(pendingStart()).toBe("voice");
    });
    expect(props.openNewChat).toHaveBeenCalledTimes(1);
  });

  it("does nothing for a held start the server no longer has on", async () => {
    const request = answers({ id: "dictate" });
    installHostShell({ spotlightActions: 1 }, request);
    const props = input();
    renderHook(() => useSpotlightActions(props));
    await waitFor(() => {
      expect(methods(request)).toContain("spotlightActions.set");
    });
    expect(props.openNewChat).not.toHaveBeenCalled();
    expect(pendingStart()).toBeUndefined();
  });

  it("acts on each choice the app tells while it listens", async () => {
    const request = answers();
    installHostShell({ spotlightActions: 1 }, request);
    const props = input();
    renderHook(() => useSpotlightActions(props));
    await waitFor(() => {
      expect(methods(request)).toContain("spotlightActions.set");
    });

    act(() => emitHostShellEvent("spotlightActions.chosen", { id: "newChat" }));
    await waitFor(() => {
      expect(props.openNewChat).toHaveBeenCalledTimes(1);
    });
    expect(pendingStart()).toBeUndefined();

    act(() =>
      emitHostShellEvent("spotlightActions.chosen", { id: "transcribe" }),
    );
    await waitFor(() => {
      expect(pendingStart()).toBe("transcribe");
    });
    expect(props.openNewChat).toHaveBeenCalledTimes(2);
  });

  it("does nothing for an id it does not know", async () => {
    const request = answers();
    installHostShell({ spotlightActions: 1 }, request);
    const props = input();
    renderHook(() => useSpotlightActions(props));
    await waitFor(() => {
      expect(methods(request)).toContain("spotlightActions.set");
    });
    act(() =>
      emitHostShellEvent("spotlightActions.chosen", { id: "settings" }),
    );
    act(() => emitHostShellEvent("spotlightActions.chosen", {}));
    await Promise.resolve();
    expect(props.openNewChat).not.toHaveBeenCalled();
    expect(pendingStart()).toBeUndefined();
  });

  it("stops listening when it goes", async () => {
    const request = answers();
    installHostShell({ spotlightActions: 1 }, request);
    const props = input();
    const { unmount } = renderHook(() => useSpotlightActions(props));
    await waitFor(() => {
      expect(methods(request)).toContain("spotlightActions.set");
    });
    unmount();
    emitHostShellEvent("spotlightActions.chosen", { id: "newChat" });
    expect(props.openNewChat).not.toHaveBeenCalled();
  });

  it("clears the actions on sign-out", () => {
    const request = answers();
    installHostShell({ spotlightActions: 1 }, request);
    clearSpotlightActions();
    expect(request.mock.calls).toEqual([["spotlightActions.clear"]]);
  });
});
