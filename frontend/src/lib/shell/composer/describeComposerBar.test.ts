import { i18n } from "@lingui/core";
import { beforeAll, describe, expect, it } from "vitest";

import { ADD_MENU_FIXTURES } from "@/lib/shell/menus/__fixtures__/addMenu.fixtures";

import { COMPOSER_BAR_FIXTURES } from "./__fixtures__/composerBar.fixtures";
import {
  composerControls,
  composerPhases,
  selectedToolCount,
} from "./composerControls";
import { chipChoice, describeComposerBar } from "./describeComposerBar";

import type {
  ComposerControlsState,
  ComposerRecorderFlags,
} from "./composerControls";
import type { ComposerBarState } from "./describeComposerBar";

beforeAll(() => {
  i18n.load("en", {});
  i18n.activate("en");
});

const idle: ComposerControlsState = {
  replyPending: false,
  hasContent: false,
  canQueue: false,
  audioMode: { on: false },
  recording: { phase: "off" },
  microphone: "off",
  dictation: true,
};

describe("composerControls", () => {
  it.each<[string, Partial<ComposerControlsState>, string[]]>([
    ["nothing typed", {}, ["dictation", "audio"]],
    ["a draft", { hasContent: true }, ["dictation", "send"]],
    ["no audio offered", { audioMode: undefined }, ["dictation", "send"]],
    [
      "no microphone at all",
      { audioMode: undefined, dictation: false },
      ["send"],
    ],
    [
      "audio mode ended, its recorder still finishing, dictation off",
      { dictation: false, microphone: "finishing" },
      ["send"],
    ],
    ["a reply coming", { replyPending: true }, ["dictation", "stop"]],
    [
      "a draft while a reply comes",
      { replyPending: true, hasContent: true, canQueue: true },
      ["queue", "stop"],
    ],
    [
      "dictating while a reply comes",
      { replyPending: true, hasContent: true, microphone: "capturing" },
      ["dictation", "stop"],
    ],
    ["dictation starting", { microphone: "starting" }, ["dictation", "send"]],
    ["audio mode on", { audioMode: { on: true } }, ["mute", "audio"]],
    [
      "audio mode while a reply comes",
      { audioMode: { on: true }, replyPending: true },
      ["mute", "audioWhileReply", "stop"],
    ],
    [
      "audio mode while a reply comes, with a draft that could be queued",
      { audioMode: { on: true }, replyPending: true, canQueue: true },
      ["mute", "audioWhileReply", "stop"],
    ],
    [
      "a transcript recording",
      { recording: { phase: "capturing" } },
      ["recording", "send"],
    ],
    [
      "a transcript finishing while a reply comes",
      { recording: { phase: "finishing" }, replyPending: true },
      ["recording", "stop"],
    ],
  ])("%s", (_case, change, expected) => {
    expect(composerControls({ ...idle, ...change })).toEqual(expected);
  });
});

const quiet: ComposerRecorderFlags = {
  isDictating: false,
  isDictationStarting: false,
  isDictationCompleting: false,
  isCapturingAudio: false,
  isRecording: false,
  isRecordingCapturingAudio: false,
  isRecordingUpload: false,
};

describe("composerPhases", () => {
  it.each<[string, Partial<ComposerRecorderFlags>, string, string]>([
    ["nothing runs", {}, "off", "off"],
    ["dictation waits for audio", { isDictating: true }, "starting", "off"],
    ["dictation starts up", { isDictationStarting: true }, "starting", "off"],
    [
      "audio mode's recorder hears, dictation off",
      { isCapturingAudio: true },
      "starting",
      "off",
    ],
    [
      "dictation hears the person",
      { isDictating: true, isCapturingAudio: true },
      "capturing",
      "off",
    ],
    [
      "audio mode's recorder still finishing",
      { isDictationCompleting: true },
      "finishing",
      "off",
    ],
    ["a recording waits for audio", { isRecording: true }, "off", "starting"],
    [
      "a recording hears the person",
      { isRecording: true, isRecordingCapturingAudio: true },
      "off",
      "capturing",
    ],
    ["a recording uploads", { isRecordingUpload: true }, "off", "finishing"],
  ])("%s", (_case, flags, microphone, recording) => {
    expect(composerPhases({ ...quiet, ...flags })).toEqual({
      microphone,
      recording,
    });
  });
});

describe("selectedToolCount", () => {
  it("counts only the selected tools the server still offers", () => {
    expect(
      selectedToolCount({
        facets: ADD_MENU_FIXTURES.tools.facets,
        selectedFacetIds: ["web_search", "image_generation", "retired_tool"],
      }),
    ).toBe(2);
  });
});

const named = (name: string): ComposerBarState => {
  const fixtures: Partial<Record<string, ComposerBarState>> =
    COMPOSER_BAR_FIXTURES;
  const state = fixtures[name];
  if (!state) throw new Error(`no fixture ${name}`);
  return state;
};

describe("describeComposerBar", () => {
  it("lets the person mute and end audio mode where the field was", () => {
    const bar = describeComposerBar(named("audio-listening"));
    expect(bar?.status).toBe("Listening");
    expect(bar?.buttons).toEqual([
      expect.objectContaining({ kind: "mute", label: "Mute", on: false }),
      expect.objectContaining({ kind: "audio", on: true }),
    ]);
    expect(describeComposerBar(named("audio-muted"))?.buttons[0]).toEqual(
      expect.objectContaining({ kind: "mute", on: true }),
    );
  });

  it("asks which audio mode in a menu from the audio button, only where the app's bar opens one", () => {
    const audio = (name: string) =>
      describeComposerBar(named(name))?.buttons.find(
        (button) => button.kind === "audio",
      );
    expect(audio("audioChoice")).toEqual(
      expect.objectContaining({
        on: false,
        menu: {
          title: "Choose audio mode",
          items: [
            {
              id: "conversation",
              label: "Conversational",
              subtitle: "Auto-send after a pause",
            },
            {
              id: "transcript",
              label: "Transcript",
              subtitle: "Manual audio attachment",
            },
          ],
        },
      }),
    );
    expect(audio("empty")?.menu).toBeUndefined();
  });

  it("ends a conversation with the × and stops an answer with the square", () => {
    const buttons = describeComposerBar(named("audioWithStagedFile"))?.buttons;
    expect(buttons?.map((button) => [button.kind, button.icon])).toEqual([
      ["mute", { name: "mute" }],
      ["audio", { name: "end" }],
      ["stop", { name: "stop" }],
    ]);
  });

  it("keeps the square for what stops a recording or dictation", () => {
    const audio = (state: ComposerBarState) =>
      describeComposerBar(state)?.buttons.find(
        (button) => button.kind === "audio",
      );
    expect(audio(named("recordingDisabled"))?.icon).toEqual({ name: "stop" });
    expect(
      describeComposerBar({
        ...named("empty"),
        microphone: "capturing",
      })?.buttons.find((button) => button.kind === "dictation")?.icon,
    ).toEqual({ name: "stop" });
  });

  it("runs dictation's sound through the field only once audio flows, where the app's bar draws it", () => {
    const wave = (state: Partial<ComposerBarState>) =>
      describeComposerBar({ ...named("empty"), ...state })?.wave;
    expect(wave({ microphone: "capturing", waveDrawn: true })).toBe(true);
    expect(wave({ microphone: "starting", waveDrawn: true })).toBeUndefined();
    expect(wave({ microphone: "finishing", waveDrawn: true })).toBeUndefined();
    expect(wave({ microphone: "capturing" })).toBeUndefined();
    // Audio mode's shared recorder shows its status there instead.
    const listening = describeComposerBar({
      ...named("audio-listening"),
      waveDrawn: true,
    });
    expect(listening?.status).toBeDefined();
    expect(listening?.wave).toBeUndefined();
  });

  it("keeps the page's own composer, which has the mute, for a conversation where the app's bar draws none", () => {
    expect(describeComposerBar(named("audioWithoutMute"))).toBeNull();
  });

  it("keeps the queued message with its edit and its cancel", () => {
    const bar = describeComposerBar(named("queued-decision"));
    expect(bar?.notices).toEqual([
      {
        id: "queued",
        tone: "info",
        text: "Queued — sends after you respond to the confirmation",
        actions: [
          {
            id: "edit",
            label: "And the second quarter?",
            spokenLabel: "Edit queued message",
          },
        ],
        dismissLabel: "Cancel queued message",
      },
    ]);
  });

  it("shows a long queued message as the start of its first line", () => {
    const bar = describeComposerBar(COMPOSER_BAR_FIXTURES.queuedLong);
    const label = bar?.notices?.[0]?.actions?.[0]?.label ?? "";
    expect(Array.from(label)).toHaveLength(120);
    expect(label).not.toContain("\n");
  });

  it("names chips so a removal finds its file or mode", () => {
    const bar = describeComposerBar(COMPOSER_BAR_FIXTURES.files);
    const readOnly = describeComposerBar(COMPOSER_BAR_FIXTURES.readOnlyMode);
    expect(chipChoice(bar?.chips?.[0]?.id ?? "")).toEqual({ file: "f-1" });
    expect(chipChoice(readOnly?.chips?.[0]?.id ?? "")).toEqual({
      mode: "connectors.read-only",
    });
    expect(chipChoice("other")).toBeNull();
  });

  it("offers a failed recording's retry on its chip", () => {
    const failed = describeComposerBar(COMPOSER_BAR_FIXTURES.files)?.chips?.[2];
    expect(failed).toMatchObject({
      tone: "error",
      action: { label: "Retry transcription" },
    });
  });

  it("leaves out a + with nothing in it", () => {
    expect(
      describeComposerBar(COMPOSER_BAR_FIXTURES.addMenuEmpty)?.add,
    ).toBeUndefined();
  });

  it("gives a file chip its type's icon, with the plain file behind it", () => {
    const chip = describeComposerBar(COMPOSER_BAR_FIXTURES.files)?.chips?.[0];
    expect(chip?.icon).toEqual({ iconId: "Page", fallback: "file" });
  });

  it("counts the tools on as the web + does", () => {
    const state = COMPOSER_BAR_FIXTURES.toolsOn;
    const add = state.add;
    if (!add) throw new Error("no +");
    const bar = describeComposerBar({
      ...state,
      add: {
        ...add,
        menu: {
          ...add.menu,
          selectedFacetIds: [...add.menu.selectedFacetIds, "retired_tool"],
        },
      },
    });
    expect(bar?.add?.count).toBe(2);
  });
});
