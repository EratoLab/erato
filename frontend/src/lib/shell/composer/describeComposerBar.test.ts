import { i18n } from "@lingui/core";
import { beforeAll, describe, expect, it } from "vitest";

import {
  COMPOSER_BAR_COLORS,
  COMPOSER_BAR_FIXTURES,
} from "./__fixtures__/composerBar.fixtures";
import { composerControls } from "./composerControls";
import {
  chipChoice,
  describeComposerBar,
  toShellComposerBar,
} from "./describeComposerBar";

import type { ComposerControlsState } from "./composerControls";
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
    ["audio mode on", { audioMode: { on: true } }, ["audio"]],
    [
      "audio mode while a reply comes",
      { audioMode: { on: true }, replyPending: true },
      ["audioWhileReply", "stop"],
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

const describe_ = (state: ComposerBarState) =>
  describeComposerBar(state, COMPOSER_BAR_COLORS.light);

const named = (name: string): ComposerBarState => {
  const fixtures: Partial<Record<string, ComposerBarState>> =
    COMPOSER_BAR_FIXTURES;
  const state = fixtures[name];
  if (!state) throw new Error(`no fixture ${name}`);
  return state;
};

describe("describeComposerBar", () => {
  it("lets the person end audio mode where the field was", () => {
    const bar = describe_(named("audio-listening"));
    expect(bar?.status).toBe("Listening");
    expect(bar?.buttons).toEqual([
      expect.objectContaining({ kind: "audio", on: true }),
    ]);
  });

  it("keeps the queued message with its edit and its cancel", () => {
    const bar = describe_(named("queued-decision"));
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
    const bar = describe_(COMPOSER_BAR_FIXTURES.queuedLong);
    const label = bar?.notices?.[0]?.actions?.[0]?.label ?? "";
    expect(Array.from(label)).toHaveLength(120);
    expect(label).not.toContain("\n");
  });

  it("names chips so a removal finds its file or mode", () => {
    const bar = describe_(COMPOSER_BAR_FIXTURES.files);
    const readOnly = describe_(COMPOSER_BAR_FIXTURES.readOnlyMode);
    expect(chipChoice(bar?.chips?.[0]?.id ?? "")).toEqual({ file: "f-1" });
    expect(chipChoice(readOnly?.chips?.[0]?.id ?? "")).toEqual({
      mode: "connectors.read-only",
    });
    expect(chipChoice("other")).toBeNull();
  });

  it("offers a failed recording's retry on its chip", () => {
    const failed = describe_(COMPOSER_BAR_FIXTURES.files)?.chips?.[2];
    expect(failed).toMatchObject({
      tone: "error",
      action: { label: "Retry transcription" },
    });
  });

  it("leaves out a + with nothing in it", () => {
    expect(describe_(COMPOSER_BAR_FIXTURES.addMenuEmpty)?.add).toBeUndefined();
  });

  it("sends an icon only where the page could draw it", () => {
    const bar = describe_(COMPOSER_BAR_FIXTURES.typed);
    if (!bar) throw new Error("no bar");
    const shell = toShellComposerBar(bar, (icon) =>
      "name" in icon && icon.name === "send"
        ? { png: "iVBORw0KGgoAA" }
        : undefined,
    );
    expect(shell.add?.icon).toBeUndefined();
    expect(shell.add?.items.length).toBeGreaterThan(0);
    expect(shell.buttons.map((b) => b.icon?.png)).toEqual([
      undefined,
      "iVBORw0KGgoAA",
    ]);
    expect(JSON.stringify(shell)).not.toContain("entries");
  });
});
