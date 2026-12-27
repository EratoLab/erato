import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { schemaChecks } from "@/lib/shell/catalogue/schemaChecks";
import schema from "@/lib/shell/contract/composerBar.v1.schema.json";
import {
  emitHostShellEvent,
  installHostShell,
  removeHostShell,
  shellAnswers,
} from "@/test/hostShellStub";

import { COMPOSER_BAR_FIXTURES } from "./__fixtures__/composerBar.fixtures";
import { describeComposerBar } from "./describeComposerBar";
import { appKeyboard } from "./keyboardLift";
import { useComposerBar } from "./useComposerBar";

import type { ComposerBarHandlers, ComposerBarOptions } from "./useComposerBar";

vi.mock("@/lib/shell/icons/drawShellIcon", () => ({
  ICON_WAIT_MS: 0,
  drawnShellIcon: () => ({ png: "iVBORw0KGgo" }),
  drawShellIcon: () => Promise.resolve({ png: "iVBORw0KGgo" }),
  drawShellIcons: () => Promise.resolve(),
}));

const checks = schemaChecks(schema);
const typed = describeComposerBar(COMPOSER_BAR_FIXTURES.typed);
const dictating = describeComposerBar(COMPOSER_BAR_FIXTURES.dictationWave);
const streaming = describeComposerBar(COMPOSER_BAR_FIXTURES.streaming);

const handlers = (): ComposerBarHandlers => ({
  text: vi.fn(),
  send: vi.fn(),
  stop: vi.fn(),
  audio: vi.fn(),
  dictation: vi.fn(),
  mute: vi.fn(),
  chosen: vi.fn(),
  audioModeChosen: vi.fn(),
  toggled: vi.fn(),
  chipRemoved: vi.fn(),
  chipAction: vi.fn(),
  noticeAction: vi.fn(),
  noticeDismissed: vi.fn(),
});

/** The "+" menu's entries: a pick is taken from them. */
const ADD_ENTRIES = [{ id: "upload:computer", label: "Upload from Computer" }];

type Options = Omit<ComposerBarOptions, "addEntries">;
const render = (initial: Options) =>
  renderHook(
    (options: Options) =>
      useComposerBar({ addEntries: ADD_ENTRIES, ...options }),
    { initialProps: initial },
  );

const shellDrawing = () =>
  installHostShell(
    { composerBar: 1, systemMenus: 1 },
    shellAnswers({
      "composerBar.set": { set: true },
      "composerBar.setText": { set: true },
      "composerBar.focus": { focused: true },
      "composerBar.hide": null,
    }),
  );

const shellHighlighting = () =>
  installHostShell(
    { composerBar: 4, systemMenus: 1 },
    shellAnswers({
      "composerBar.set": { set: true },
      "composerBar.setText": { set: true },
      "composerBar.setHighlights": { set: true },
      "composerBar.focus": { focused: true },
      "composerBar.hide": null,
    }),
  );

const calls = (request: ReturnType<typeof shellDrawing>, method: string) =>
  request.mock.calls.filter(([name]) => name === method);

describe("useComposerBar", () => {
  afterEach(() => removeHostShell());

  it("keeps the web composer where the app offers no bar", () => {
    const { result } = render({
      bar: typed,
      text: "",
      draftId: "chat-1",
      handlers: handlers(),
    });
    expect(result.current.active).toBe(false);
  });

  it("sends a bar the schema takes, and the draft once it is drawn", async () => {
    const request = shellDrawing();
    const { result } = render({
      bar: typed,
      text: "Hello",
      draftId: "chat-1",
      handlers: handlers(),
    });
    await waitFor(() => expect(result.current.active).toBe(true));
    const [[, bar]] = calls(request, "composerBar.set");
    expect(checks.errors({ method: "composerBar.set", params: bar })).toEqual(
      [],
    );
    await waitFor(() =>
      expect(calls(request, "composerBar.setText")).toEqual([
        ["composerBar.setText", { text: "Hello", draftId: "chat-1" }],
      ]),
    );
  });

  it("hears what the person types and does not put it back", async () => {
    const request = shellDrawing();
    const heard = handlers();
    const { result, rerender } = render({
      bar: typed,
      text: "",
      draftId: "chat-1",
      handlers: heard,
    });
    await waitFor(() => expect(result.current.active).toBe(true));
    await waitFor(() =>
      expect(calls(request, "composerBar.setText")).toHaveLength(1),
    );

    act(() =>
      emitHostShellEvent("composerBar.text", {
        text: "Hi @",
        draftId: "chat-1",
        selection: { start: 4, end: 4 },
      }),
    );
    expect(heard.text).toHaveBeenCalledWith("Hi @", { start: 4, end: 4 });
    rerender({ bar: typed, text: "Hi @", draftId: "chat-1", handlers: heard });
    // Typed under another chat's draft: dropped.
    act(() =>
      emitHostShellEvent("composerBar.text", {
        text: "old",
        draftId: "chat-0",
        selection: { start: 3, end: 3 },
      }),
    );
    expect(heard.text).toHaveBeenCalledTimes(1);

    // The page's own change, after the send, goes into the field.
    rerender({ bar: typed, text: "", draftId: "chat-1", handlers: heard });
    await waitFor(() =>
      expect(calls(request, "composerBar.setText")).toHaveLength(2),
    );
    expect(calls(request, "composerBar.setText")[1]).toEqual([
      "composerBar.setText",
      { text: "", draftId: "chat-1" },
    ]);
  });

  it("hands each tap to the page", async () => {
    shellDrawing();
    const heard = handlers();
    const { result } = render({
      bar: streaming,
      text: "",
      draftId: "chat-1",
      handlers: heard,
    });
    await waitFor(() => expect(result.current.active).toBe(true));
    act(() => {
      emitHostShellEvent("composerBar.send", { text: "Go", draftId: "chat-1" });
      emitHostShellEvent("composerBar.stop", {});
      emitHostShellEvent("composerBar.audio", { on: true });
      emitHostShellEvent("composerBar.dictation", { on: false });
      emitHostShellEvent("composerBar.mute", { on: true });
      emitHostShellEvent("composerBar.chosen", {
        menu: "add",
        itemId: "upload:computer",
      });
      emitHostShellEvent("composerBar.toggled", {
        menu: "add",
        itemId: "tool:web_search",
        on: true,
      });
      emitHostShellEvent("composerBar.chosen", {
        menu: "audio",
        itemId: "transcript",
      });
      // Not a mode: the audio menu's picks are only these.
      emitHostShellEvent("composerBar.chosen", {
        menu: "audio",
        itemId: "upload:computer",
      });
      emitHostShellEvent("composerBar.chipRemoved", { chipId: "file:f-1" });
      emitHostShellEvent("composerBar.chipAction", { chipId: "file:f-3" });
      emitHostShellEvent("composerBar.noticeAction", {
        noticeId: "queued",
        actionId: "edit",
      });
      emitHostShellEvent("composerBar.noticeDismissed", { noticeId: "queued" });
      emitHostShellEvent("composerBar.height", { height: 64 });
      emitHostShellEvent("composerBar.keyboard", {
        overlap: 335,
        duration: 0.38,
      });
    });
    expect(heard.send).toHaveBeenCalledWith("Go");
    expect(heard.stop).toHaveBeenCalled();
    expect(heard.audio).toHaveBeenCalledWith(true);
    expect(heard.dictation).toHaveBeenCalledWith(false);
    expect(heard.mute).toHaveBeenCalledWith(true);
    await waitFor(() =>
      expect(heard.chosen).toHaveBeenCalledWith("upload:computer"),
    );
    expect(heard.toggled).toHaveBeenCalledWith("tool:web_search", true);
    expect(heard.audioModeChosen).toHaveBeenCalledTimes(1);
    expect(heard.audioModeChosen).toHaveBeenCalledWith("transcript");
    expect(heard.chosen).toHaveBeenCalledTimes(1);
    expect(heard.chipRemoved).toHaveBeenCalledWith("file:f-1");
    expect(heard.chipAction).toHaveBeenCalledWith("file:f-3");
    expect(heard.noticeAction).toHaveBeenCalledWith("queued", "edit");
    expect(heard.noticeDismissed).toHaveBeenCalledWith("queued");
    expect(result.current.height).toBe(64);
    expect(appKeyboard.get()).toEqual({ overlap: 335, duration: 0.38 });
  });

  it("steps aside while the web composer shows, and for good when unsupported", async () => {
    const request = shellDrawing();
    const { result, rerender } = render({
      bar: typed,
      text: "",
      draftId: "chat-1",
      handlers: handlers(),
    });
    await waitFor(() => expect(result.current.active).toBe(true));
    rerender({ bar: null, text: "", draftId: "chat-1", handlers: handlers() });
    await waitFor(() => expect(result.current.active).toBe(false));
    expect(calls(request, "composerBar.hide")).toHaveLength(1);

    request.mockImplementation((method: string) =>
      Promise.resolve(
        method === "composerBar.set"
          ? { set: false, unsupported: ["chips[0].badge"] }
          : null,
      ),
    );
    rerender({
      bar: streaming,
      text: "",
      draftId: "chat-1",
      handlers: handlers(),
    });
    await waitFor(() =>
      expect(calls(request, "composerBar.set")).toHaveLength(2),
    );
    expect(result.current.active).toBe(false);
    // The page keeps its web composer: later bars are not sent.
    rerender({ bar: typed, text: "", draftId: "chat-1", handlers: handlers() });
    await act(async () => {});
    expect(calls(request, "composerBar.set")).toHaveLength(2);
  });

  it("puts the caret in the bar's field while it is drawn", async () => {
    shellDrawing();
    const { result } = render({
      bar: typed,
      text: "",
      draftId: "chat-1",
      handlers: handlers(),
    });
    await waitFor(() => expect(result.current.active).toBe(true));
    await expect(result.current.focus()).resolves.toBe(true);
  });

  it("puts a caret the page placed with the text it puts in, and only with that text", async () => {
    const request = shellDrawing();
    const heard = handlers();
    const { result, rerender } = render({
      bar: typed,
      text: "Ask @Re",
      draftId: "chat-1",
      handlers: heard,
    });
    await waitFor(() => expect(result.current.active).toBe(true));
    await waitFor(() =>
      expect(calls(request, "composerBar.setText")).toHaveLength(1),
    );

    act(() => result.current.placeCaret("Ask @Researcher now", 16));
    rerender({
      bar: typed,
      text: "Ask @Researcher now!",
      draftId: "chat-1",
      handlers: heard,
    });
    act(() => result.current.placeCaret("Ask @Researcher  now", 16));
    rerender({
      bar: typed,
      text: "Ask @Researcher  now",
      draftId: "chat-1",
      handlers: heard,
    });

    await waitFor(() =>
      expect(calls(request, "composerBar.setText")).toHaveLength(3),
    );
    expect(calls(request, "composerBar.setText").slice(1)).toEqual([
      [
        "composerBar.setText",
        { text: "Ask @Researcher now!", draftId: "chat-1" },
      ],
      [
        "composerBar.setText",
        {
          text: "Ask @Researcher  now",
          draftId: "chat-1",
          selection: { start: 16, end: 16 },
        },
      ],
    ]);
  });

  it("puts a caret at once when the field already holds the text", async () => {
    const request = shellDrawing();
    const { result } = render({
      bar: typed,
      text: "Ask @Researcher now",
      draftId: "chat-1",
      handlers: handlers(),
    });
    await waitFor(() => expect(result.current.active).toBe(true));
    await waitFor(() =>
      expect(calls(request, "composerBar.setText")).toHaveLength(1),
    );

    act(() => result.current.placeCaret("Ask @Researcher now", 16));

    expect(calls(request, "composerBar.setText")[1]).toEqual([
      "composerBar.setText",
      {
        text: "Ask @Researcher now",
        draftId: "chat-1",
        selection: { start: 16, end: 16 },
      },
    ]);
  });

  it("marks the page's highlights with its text, and again as the person types", async () => {
    const request = shellHighlighting();
    const heard = handlers();
    const at = { start: 4, end: 15 };
    const { result, rerender } = render({
      bar: typed,
      text: "Ask @Researcher now",
      draftId: "chat-1",
      highlights: [at],
      handlers: heard,
    });
    await waitFor(() => expect(result.current.active).toBe(true));
    await waitFor(() =>
      expect(calls(request, "composerBar.setText")).toHaveLength(1),
    );
    expect(calls(request, "composerBar.setText")[0]?.[1]).toEqual({
      text: "Ask @Researcher now",
      draftId: "chat-1",
      highlights: [at],
    });

    // Typed before the name: the page's reading of the new text.
    const type = async (
      text: string,
      highlights: { start: number; end: number }[],
    ) => {
      act(() =>
        emitHostShellEvent("composerBar.text", {
          text,
          draftId: "chat-1",
          selection: { start: 1, end: 1 },
        }),
      );
      rerender({
        bar: typed,
        text,
        draftId: "chat-1",
        highlights,
        handlers: heard,
      });
      // The app's answer.
      await act(async () => {});
    };
    await type("XAsk @Researcher now", [{ start: 5, end: 16 }]);
    expect(calls(request, "composerBar.setHighlights")).toEqual([
      [
        "composerBar.setHighlights",
        {
          text: "XAsk @Researcher now",
          draftId: "chat-1",
          highlights: [{ start: 5, end: 16 }],
        },
      ],
    ]);
    // Into the name: the mark goes.
    await type("XAsk @Researche now", []);
    expect(calls(request, "composerBar.setHighlights")[1]?.[1]).toEqual({
      text: "XAsk @Researche now",
      draftId: "chat-1",
      highlights: [],
    });
    // No mark then or now: nothing to send.
    await type("XAsk @Researche no", []);
    expect(calls(request, "composerBar.setHighlights")).toHaveLength(2);
    expect(calls(request, "composerBar.setText")).toHaveLength(1);
  });

  it("takes highlights away again when the app held other text as they came", async () => {
    let held = "";
    const request = installHostShell(
      { composerBar: 4, systemMenus: 1 },
      vi.fn((method: string, params?: unknown) => {
        if (method === "composerBar.set") return Promise.resolve({ set: true });
        if (method === "composerBar.hide") return Promise.resolve(null);
        const text = (params as { text: string }).text;
        if (method === "composerBar.setText") held = text;
        return Promise.resolve({ set: text === held });
      }),
    );
    const heard = handlers();
    const { result, rerender } = render({
      bar: typed,
      text: "Ask @Researcher",
      draftId: "chat-1",
      highlights: [{ start: 4, end: 15 }],
      handlers: heard,
    });
    await waitFor(() => expect(result.current.active).toBe(true));
    await waitFor(() =>
      expect(calls(request, "composerBar.setText")).toHaveLength(1),
    );
    const type = async (text: string, appHolds = text) => {
      held = appHolds;
      act(() =>
        emitHostShellEvent("composerBar.text", {
          text,
          draftId: "chat-1",
          selection: { start: text.length, end: text.length },
        }),
      );
      rerender({
        bar: typed,
        text,
        draftId: "chat-1",
        highlights: [],
        handlers: heard,
      });
      await act(async () => {});
    };
    // "s" after the name ends the mention; "t" reaches the app before the
    // page's empty set does, so the app refuses it.
    await type("Ask @Researchers", "Ask @Researcherst");
    await type("Ask @Researcherst");
    await act(async () => {});
    expect(
      calls(request, "composerBar.setHighlights").map(([, params]) => params),
    ).toEqual([
      { text: "Ask @Researchers", draftId: "chat-1", highlights: [] },
      { text: "Ask @Researcherst", draftId: "chat-1", highlights: [] },
    ]);
    // Taken, the app holds none: no more sends for text without highlights.
    await type("Ask @Researcherstx");
    expect(calls(request, "composerBar.setHighlights")).toHaveLength(2);
  });

  it("sends no highlights where the page has none to send", async () => {
    const request = shellDrawing();
    const { result } = render({
      bar: typed,
      text: "Ask @Researcher now",
      draftId: "chat-1",
      handlers: handlers(),
    });
    await waitFor(() => expect(result.current.active).toBe(true));
    await waitFor(() =>
      expect(calls(request, "composerBar.setText")).toHaveLength(1),
    );
    expect(calls(request, "composerBar.setText")[0]?.[1]).toEqual({
      text: "Ask @Researcher now",
      draftId: "chat-1",
    });
    expect(calls(request, "composerBar.setHighlights")).toEqual([]);
  });

  it("sends the microphone's level on its own as it changes, only while the bar draws the wave", async () => {
    const request = installHostShell(
      { composerBar: 6, systemMenus: 1 },
      shellAnswers({
        "composerBar.set": { set: true },
        "composerBar.setText": { set: true },
        "composerBar.level": null,
        "composerBar.hide": null,
      }),
    );
    const levels = () =>
      calls(request, "composerBar.level").map(([, params]) => params);
    const options = {
      bar: dictating,
      text: "",
      draftId: "chat-1",
      handlers: handlers(),
    };
    const { result, rerender } = render({ ...options, level: 0 });
    await waitFor(() => expect(result.current.active).toBe(true));
    await waitFor(() => expect(levels()).toEqual([{ level: 0 }]));
    for (const level of [0.5, 0.501, 2, 0.333333]) {
      rerender({ ...options, level });
    }
    await waitFor(() => expect(levels()).toHaveLength(4));
    expect(levels()).toEqual([
      { level: 0 },
      { level: 0.5 },
      { level: 1 },
      { level: 0.33 },
    ]);
    for (const level of levels()) {
      expect(
        checks.errors({ method: "composerBar.level", params: level }),
      ).toEqual([]);
    }
    expect(calls(request, "composerBar.set")).toHaveLength(1);

    rerender({ ...options, bar: typed, level: 0.8 });
    await waitFor(() =>
      expect(calls(request, "composerBar.set")).toHaveLength(2),
    );
    expect(levels()).toHaveLength(4);
  });
});
