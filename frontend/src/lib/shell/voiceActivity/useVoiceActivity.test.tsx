import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  emitHostShellEvent,
  installHostShell,
  removeHostShell,
  shellAnswers,
} from "@/test/hostShellStub";

import { useVoiceActivity } from "./useVoiceActivity";

import type { VoiceActivityInput } from "./useVoiceActivity";

const input = (more: Partial<VoiceActivityInput> = {}): VoiceActivityInput => ({
  active: true,
  name: "Assistant",
  status: "listening",
  muted: false,
  onMute: vi.fn(),
  onUnmute: vi.fn(),
  onEnd: vi.fn(),
  ...more,
});

const calls = (request: ReturnType<typeof shellAnswers>) =>
  request.mock.calls.map(([method, params]) => [method, params]);

const methods = (request: ReturnType<typeof shellAnswers>) =>
  request.mock.calls.map(([method]) => method);

describe("useVoiceActivity", () => {
  afterEach(() => {
    removeHostShell();
  });

  it("asks nothing of a page without the capability", () => {
    const request = shellAnswers({});
    installHostShell({}, request);
    const { result } = renderHook(() => useVoiceActivity(input()));
    expect(result.current).toBe(false);
    expect(request).not.toHaveBeenCalled();
  });

  it("starts the activity with the conversation, tells each change, and ends it with the conversation", async () => {
    const request = shellAnswers({
      "voiceActivity.start": { started: true },
      "voiceActivity.update": null,
      "voiceActivity.end": null,
    });
    installHostShell({ voiceActivity: 1 }, request);
    const before = Date.now();
    const { result, rerender } = renderHook(
      (props: VoiceActivityInput) => useVoiceActivity(props),
      { initialProps: input() },
    );
    expect(result.current).toBe(false);
    await waitFor(() => {
      expect(result.current).toBe(true);
    });
    expect(methods(request)).toEqual(["voiceActivity.start"]);
    const [, activity] = request.mock.calls[0] as [
      string,
      { name: string; startedAt: number; status: unknown; labels: unknown },
    ];
    expect(activity.name).toBe("Assistant");
    expect(activity.startedAt).toBeGreaterThanOrEqual(before);
    expect(activity.status).toEqual({ state: "Listening", muted: false });
    expect(activity.labels).toEqual({
      mute: "Mute",
      unmute: "Unmute",
      end: "End conversation",
    });

    rerender(input({ status: "speaking" }));
    // The same status again tells nothing.
    rerender(input({ status: "speaking" }));
    rerender(input({ status: "muted", muted: true }));
    await waitFor(() => {
      expect(calls(request).slice(1)).toEqual([
        ["voiceActivity.update", { state: "Speaking", muted: false }],
        ["voiceActivity.update", { state: "Muted", muted: true }],
      ]);
    });

    rerender(input({ active: false }));
    await waitFor(() => {
      expect(methods(request).at(-1)).toBe("voiceActivity.end");
    });
  });

  it("tells nothing more where the app shows nothing", async () => {
    const request = shellAnswers({ "voiceActivity.start": { started: false } });
    installHostShell({ voiceActivity: 1 }, request);
    const { rerender } = renderHook(
      (props: VoiceActivityInput) => useVoiceActivity(props),
      { initialProps: input() },
    );
    await waitFor(() => {
      expect(methods(request)).toEqual(["voiceActivity.start"]);
    });
    rerender(input({ status: "speaking" }));
    rerender(input({ active: false }));
    await act(async () => {
      await Promise.resolve();
    });
    expect(methods(request)).toEqual(["voiceActivity.start"]);
  });

  it("tells a change made while the app answered the start", async () => {
    let answer: (value: unknown) => void = () => undefined;
    const request = vi.fn((method: string) =>
      method === "voiceActivity.start"
        ? new Promise<unknown>((resolve) => {
            answer = resolve;
          })
        : Promise.resolve(null),
    );
    installHostShell({ voiceActivity: 1 }, request);
    const { rerender } = renderHook(
      (props: VoiceActivityInput) => useVoiceActivity(props),
      { initialProps: input() },
    );
    await waitFor(() => {
      expect(request).toHaveBeenCalledOnce();
    });
    rerender(input({ status: "speaking" }));
    await act(async () => {
      answer({ started: true });
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(request).toHaveBeenLastCalledWith("voiceActivity.update", {
        state: "Speaking",
        muted: false,
      });
    });
  });

  it("ends an activity the app started after the conversation ended", async () => {
    let answer: (value: unknown) => void = () => undefined;
    const request = vi.fn((method: string) =>
      method === "voiceActivity.start"
        ? new Promise<unknown>((resolve) => {
            answer = resolve;
          })
        : Promise.resolve(null),
    );
    installHostShell({ voiceActivity: 1 }, request);
    const { rerender } = renderHook(
      (props: VoiceActivityInput) => useVoiceActivity(props),
      { initialProps: input() },
    );
    await waitFor(() => {
      expect(request).toHaveBeenCalledOnce();
    });
    rerender(input({ active: false }));
    await act(async () => {
      answer({ started: true });
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(request).toHaveBeenLastCalledWith("voiceActivity.end");
    });
  });

  it("sends one request at a time, each after the answer to the one before", async () => {
    let answerUpdate: (value: unknown) => void = () => undefined;
    const request = vi.fn((method: string) =>
      method === "voiceActivity.update"
        ? new Promise<unknown>((resolve) => {
            answerUpdate = resolve;
          })
        : Promise.resolve(
            method === "voiceActivity.start" ? { started: true } : null,
          ),
    );
    installHostShell({ voiceActivity: 1 }, request);
    const { result, rerender } = renderHook(
      (props: VoiceActivityInput) => useVoiceActivity(props),
      { initialProps: input() },
    );
    await waitFor(() => {
      expect(result.current).toBe(true);
    });
    rerender(input({ status: "speaking" }));
    await waitFor(() => {
      expect(methods(request)).toEqual([
        "voiceActivity.start",
        "voiceActivity.update",
      ]);
    });
    rerender(input({ active: false }));
    await act(async () => {
      await Promise.resolve();
    });
    expect(methods(request)).toHaveLength(2);
    await act(async () => {
      answerUpdate(null);
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(methods(request).at(-1)).toBe("voiceActivity.end");
    });
  });

  it("hands the app's buttons to the conversation, only while it runs", () => {
    installHostShell(
      { voiceActivity: 1 },
      shellAnswers({ "voiceActivity.start": { started: true } }),
    );
    const handlers = input();
    const { rerender } = renderHook(
      (props: VoiceActivityInput) => useVoiceActivity(props),
      { initialProps: handlers },
    );
    emitHostShellEvent("voiceActivity.mute", {});
    emitHostShellEvent("voiceActivity.unmute", {});
    emitHostShellEvent("voiceActivity.end", {});
    expect(handlers.onMute).toHaveBeenCalledOnce();
    expect(handlers.onUnmute).toHaveBeenCalledOnce();
    expect(handlers.onEnd).toHaveBeenCalledOnce();

    const idle = input({ active: false });
    rerender(idle);
    emitHostShellEvent("voiceActivity.end", {});
    expect(idle.onEnd).not.toHaveBeenCalled();
  });
});
