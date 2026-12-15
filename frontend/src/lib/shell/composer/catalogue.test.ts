import { describe, expect, it } from "vitest";

import { schemaChecks } from "@/lib/shell/catalogue/schemaChecks";
import { COMPOSER_BAR_METHOD } from "@/lib/shell/contract/composerBar";
import schema from "@/lib/shell/contract/composerBar.v1.schema.json";
import { describeCatalogue, expectFixturesVary } from "@/test/shellCatalogue";

import {
  COMPOSER_BAR_FIXTURES,
  COMPOSER_BAR_STATE_KEYS,
} from "./__fixtures__/composerBar.fixtures";
import { buildCatalogue } from "./catalogue";

import type { ShellComposerBar } from "@/lib/shell/contract/composerBar";

const checks = schemaChecks(schema);
const catalogue = buildCatalogue();
const { fixtures } = catalogue.index;

const barOf = (document: unknown): ShellComposerBar | undefined => {
  const { method, params } = document as { method?: string; params?: unknown };
  return method === COMPOSER_BAR_METHOD.set
    ? (params as ShellComposerBar)
    : undefined;
};

describeCatalogue(catalogue, schema);

describe("the composerBar catalogue's bars", () => {
  it("draws a button in every bar, and keeps the web composer where it must", () => {
    for (const name of Object.values(fixtures)) {
      if (name === null) continue;
      const document = catalogue.documents.find((d) => d.name === name);
      expect(barOf(document?.document)?.buttons.length, name).toBeGreaterThan(
        0,
      );
    }
    expect(fixtures.hostAddContent).toBeNull();
    expect(fixtures["webOnly-editingMessage"]).toBeNull();
    expect(fixtures.noticeTooBusy).toBeNull();
    expect(fixtures.manyFiles).toBeNull();
  });
});

describe("the composer bar fixtures", () => {
  expectFixturesVary(COMPOSER_BAR_FIXTURES, COMPOSER_BAR_STATE_KEYS);
});

describe("the composerBar schema", () => {
  const set = (bar: object) => ({ method: "composerBar.set", params: bar });
  const base = {
    field: { placeholder: "Type a message" },
    buttons: [{ kind: "send", label: "Send message" }],
    colors: { accent: "#1f6feb", onAccent: "#ffffff" },
  };

  it("takes the smallest bar", () => {
    expect(checks.errors(set(base))).toEqual([]);
  });

  it.each([
    ["an unknown field", { ...base, badge: 3 }],
    ["no buttons", { ...base, buttons: [] }],
    [
      "four buttons",
      { ...base, buttons: Array.from({ length: 4 }, () => base.buttons[0]) },
    ],
    [
      "an audio button without its state",
      { ...base, buttons: [{ kind: "audio", label: "Start audio mode" }] },
    ],
    [
      "a send button with a state",
      { ...base, buttons: [{ kind: "send", label: "Send", on: true }] },
    ],
    [
      "a reason on a field that is not locked",
      { ...base, field: { placeholder: "x", lockedReason: "Uploading" } },
    ],
    [
      "a reason on a field that is unlocked",
      {
        ...base,
        field: { placeholder: "x", locked: false, lockedReason: "Uploading" },
      },
    ],
    [
      "a colour that is not #rrggbb",
      { ...base, colors: { accent: "blue", onAccent: "#ffffff" } },
    ],
    [
      "a notice with three actions",
      {
        ...base,
        notices: [
          {
            id: "n",
            tone: "info",
            text: "x",
            actions: ["a", "b", "c"].map((id) => ({ id, label: id })),
          },
        ],
      },
    ],
    [
      "a highlight colour without its line",
      {
        ...base,
        colors: { ...base.colors, highlight: "#f3f4f6" },
      },
    ],
    ["a chip without a label", { ...base, chips: [{ id: "c" }] }],
    [
      "a + menu that systemMenus would refuse",
      { ...base, add: { label: "Add", items: [{ id: "a" }] } },
    ],
  ])("refuses %s", (_case, bar) => {
    expect(checks.errors(set(bar))).not.toEqual([]);
  });

  it.each([
    ["without the draft it belongs to", { text: "" }],
    [
      "with a caret that is not a count",
      { text: "a", draftId: "d", selection: { start: -1, end: 0 } },
    ],
  ])("refuses setText %s", (_case, params) => {
    expect(
      checks.errors({ method: "composerBar.setText", params }),
    ).not.toEqual([]);
  });

  it.each([
    ["without the highlights", { text: "a", draftId: "d" }],
    [
      "with a highlight without its end",
      { text: "a", draftId: "d", highlights: [{ start: 0 }] },
    ],
  ])("refuses setHighlights %s", (_case, params) => {
    expect(
      checks.errors({ method: "composerBar.setHighlights", params }),
    ).not.toEqual([]);
  });

  it.each([
    ["above the loudest", { level: 1.2 }],
    ["below silence", { level: -0.1 }],
    ["without its level", {}],
  ])("refuses a level %s", (_case, params) => {
    expect(checks.errors({ method: "composerBar.level", params })).not.toEqual(
      [],
    );
  });

  it("refuses a wave beside audio mode's status", () => {
    expect(checks.errors(set({ ...base, wave: true }))).toEqual([]);
    expect(
      checks.errors(set({ ...base, wave: true, status: "Listening" })),
    ).not.toEqual([]);
  });

  it("refuses a text event without its caret", () => {
    expect(
      checks.errors({ event: "composerBar.text", payload: { text: "a" } }),
    ).not.toEqual([]);
  });
});
