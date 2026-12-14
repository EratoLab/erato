import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  NEW_CHAT_PATH,
  dropComposerStart,
  followComposerStartRoute,
  requestComposerStart,
  takeComposerStart,
  useComposerStart,
  useComposerStartStore,
} from "./composerStart";

import type { ComposerStartInput } from "./composerStart";

const pending = () => useComposerStartStore.getState().pending;

describe("composerStart", () => {
  afterEach(() => {
    dropComposerStart();
  });

  it("belongs to the new chat opened for it, once that chat is on screen", () => {
    requestComposerStart("voice", 1_000);
    // No composer takes it before the new chat opens.
    expect(takeComposerStart(1_000)).toBeNull();
    expect(pending()?.start).toBe("voice");

    followComposerStartRoute(NEW_CHAT_PATH, "opened");
    expect(takeComposerStart(2_000)).toBe("voice");
    expect(takeComposerStart(2_000)).toBeNull();
  });

  it("goes once the person leaves that new chat", () => {
    requestComposerStart("voice", 1_000);
    followComposerStartRoute(NEW_CHAT_PATH, "opened");
    followComposerStartRoute(NEW_CHAT_PATH, "opened");
    expect(pending()).not.toBeNull();

    // Another New chat is a new navigation to the same path.
    followComposerStartRoute(NEW_CHAT_PATH, "anotherNewChat");
    expect(pending()).toBeNull();

    requestComposerStart("dictate", 1_000);
    followComposerStartRoute(NEW_CHAT_PATH, "opened");
    followComposerStartRoute("/a/assistant", "assistant");
    expect(pending()).toBeNull();
  });

  it("goes when the navigation after it is not to a new chat", () => {
    requestComposerStart("transcribe", 1_000);
    followComposerStartRoute("/search", "search");
    expect(pending()).toBeNull();
  });

  it("drops a start that waited too long", () => {
    requestComposerStart("transcribe", 1_000);
    followComposerStartRoute(NEW_CHAT_PATH, "opened");
    expect(takeComposerStart(1_000 + 30_001)).toBeNull();
    expect(pending()).toBeNull();
  });
});

describe("useComposerStart", () => {
  afterEach(() => {
    dropComposerStart();
  });

  const input = (
    more: Partial<ComposerStartInput> = {},
  ): ComposerStartInput => ({
    chatId: null,
    ready: true,
    microphoneOff: true,
    startConversation: vi.fn(),
    startDictation: vi.fn(),
    startTranscript: vi.fn(),
    ...more,
  });

  const waitingStart = (start: "voice" | "dictate" | "transcribe") => {
    requestComposerStart(start);
    followComposerStartRoute(NEW_CHAT_PATH, "opened");
  };

  it("starts once the composer could start it by hand", () => {
    const props = input({ ready: false });
    const { rerender } = renderHook(
      (current: ComposerStartInput) => useComposerStart(current),
      { initialProps: props },
    );
    act(() => waitingStart("voice"));
    expect(props.startConversation).not.toHaveBeenCalled();
    expect(pending()).not.toBeNull();

    rerender({ ...props, ready: true });
    expect(props.startConversation).toHaveBeenCalledTimes(1);
    expect(pending()).toBeNull();
    rerender({ ...props, ready: true });
    expect(props.startConversation).toHaveBeenCalledTimes(1);
  });

  it("leaves it to a new chat's composer", () => {
    const props = input({ chatId: "chat-1" });
    renderHook(() => useComposerStart(props));
    act(() => waitingStart("transcribe"));
    expect(props.startTranscript).not.toHaveBeenCalled();
    expect(pending()).not.toBeNull();
  });

  it("starts a transcript", () => {
    const props = input();
    renderHook(() => useComposerStart(props));
    act(() => waitingStart("transcribe"));
    expect(props.startTranscript).toHaveBeenCalledTimes(1);
    expect(props.startConversation).not.toHaveBeenCalled();
  });

  it("starts dictation only while the microphone is off", () => {
    const off = input();
    const { unmount } = renderHook(() => useComposerStart(off));
    act(() => waitingStart("dictate"));
    expect(off.startDictation).toHaveBeenCalledTimes(1);
    unmount();

    const on = input({ microphoneOff: false });
    renderHook(() => useComposerStart(on));
    act(() => waitingStart("dictate"));
    expect(on.startDictation).not.toHaveBeenCalled();
    // Taken all the same: dictation already runs.
    expect(pending()).toBeNull();
  });
});
