import { i18n } from "@lingui/core";
import { beforeAll, describe, expect, it } from "vitest";

import { COMPOSER_BAR_FIXTURES } from "./__fixtures__/composerBar.fixtures";
import { composerControls } from "./composerControls";
import {
  chipChoice,
  describeComposerBar,
  toShellComposerBar,
} from "./describeComposerBar";

import type { ComposerControlsState } from "./composerControls";

beforeAll(() => {
  i18n.load("en", {});
  i18n.activate("en");
});

const idle: ComposerControlsState = {
  replyPending: false,
  hasContent: false,
  canQueue: false,
  audioMode: { on: false },
  dictation: { phase: "off" },
  recording: { phase: "off" },
};

describe("composerControls", () => {
  it.each<[string, Partial<ComposerControlsState>, string[]]>([
    ["nothing typed", {}, ["dictation", "audio"]],
    ["a draft", { hasContent: true }, ["dictation", "send"]],
    ["no audio offered", { audioMode: undefined }, ["dictation", "send"]],
    [
      "no microphone at all",
      { audioMode: undefined, dictation: undefined },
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
      {
        replyPending: true,
        hasContent: true,
        dictation: { phase: "capturing" },
      },
      ["dictation", "stop"],
    ],
    [
      "dictation starting",
      { dictation: { phase: "starting" } },
      ["dictation", "send"],
    ],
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

describe("describeComposerBar", () => {
  it("lets the person end audio mode where the field was", () => {
    const bar = describeComposerBar(COMPOSER_BAR_FIXTURES["audio-listening"]);
    expect(bar?.status).toBe("Listening");
    expect(bar?.buttons).toEqual([
      expect.objectContaining({ kind: "audio", on: true }),
    ]);
  });

  it("keeps the queued message with its edit and its cancel", () => {
    const bar = describeComposerBar(COMPOSER_BAR_FIXTURES["queued-decision"]);
    expect(bar?.notices).toEqual([
      {
        id: "queued",
        tone: "info",
        text: "Queued — sends after you respond to the confirmation",
        actions: [{ id: "edit", label: "And the second quarter?" }],
        dismissLabel: "Cancel queued message",
      },
    ]);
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

  it("sends an icon only where the page could draw it", () => {
    const bar = describeComposerBar(COMPOSER_BAR_FIXTURES.typed);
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
