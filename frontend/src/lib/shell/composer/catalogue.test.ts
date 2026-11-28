import { describe, expect, it } from "vitest";

import { schemaChecks } from "@/lib/shell/catalogue/schemaChecks";
import schema from "@/lib/shell/contract/composerBar.v1.schema.json";
import { menuRuleViolations } from "@/lib/shell/menus/menuRules";

import {
  COMPOSER_BAR_FIXTURES,
  COMPOSER_BAR_STATE_KEYS,
} from "./__fixtures__/composerBar.fixtures";
import { buildComposerBarCatalogue } from "./catalogue";

import type { ShellComposerBar } from "@/lib/shell/contract/composerBar";

const checks = schemaChecks(schema);
const catalogue = buildComposerBarCatalogue();
const { fixtures } = catalogue.index;

const barOf = (document: unknown): ShellComposerBar | undefined => {
  const { method, params } = document as { method?: string; params?: unknown };
  return method === "composerBar.set"
    ? (params as ShellComposerBar)
    : undefined;
};

describe("the composerBar catalogue", () => {
  it.each(catalogue.documents.map(({ name, document }) => [name, document]))(
    "%s fits the schema",
    (_name, document) => {
      expect(checks.errors(document)).toEqual([]);
    },
  );

  it("holds the + menus to the rules the schema cannot say", () => {
    const breaches = catalogue.documents.flatMap(({ name, document }) => {
      const items = barOf(document)?.add?.items;
      return items ? menuRuleViolations(items).map((v) => `${name}: ${v}`) : [];
    });
    expect(breaches).toEqual([]);
  });

  it("names each chip and notice once", () => {
    for (const { name, document } of catalogue.documents) {
      const bar = barOf(document);
      for (const list of [bar?.chips ?? [], bar?.notices ?? []]) {
        const ids = list.map(({ id }) => id);
        expect(new Set(ids).size, name).toBe(ids.length);
      }
    }
  });

  it("uses every property, value and alternative of the schema", () => {
    const documents = catalogue.documents.map(({ document }) => document);
    expect(checks.unused(documents)).toEqual([]);
  });

  it("describes every fixture, or keeps the web composer", () => {
    expect(Object.keys(fixtures).sort()).toEqual(
      Object.keys(COMPOSER_BAR_FIXTURES).sort(),
    );
    for (const name of Object.values(fixtures)) {
      if (name === null) continue;
      const document = catalogue.documents.find((d) => d.name === name);
      expect(barOf(document?.document)?.buttons.length, name).toBeGreaterThan(
        0,
      );
    }
    expect(fixtures.hostAddContent).toBeNull();
    expect(fixtures["webOnly-mentionPicker"]).toBeNull();
    expect(fixtures.noticeTooBusy).toBeNull();
    expect(fixtures.manyFiles).toBeNull();
  });

  it("names each document once", () => {
    const names = catalogue.documents.map(({ name }) => name);
    expect(new Set(names).size).toBe(names.length);
  });
});

describe("the composer bar fixtures", () => {
  it.each(COMPOSER_BAR_STATE_KEYS)("vary %s", (key) => {
    const values = new Set(
      Object.values(COMPOSER_BAR_FIXTURES).map((state) =>
        JSON.stringify(state[key]),
      ),
    );
    expect(values.size).toBeGreaterThan(1);
  });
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

  it("refuses a text event without its caret", () => {
    expect(
      checks.errors({ event: "composerBar.text", payload: { text: "a" } }),
    ).not.toEqual([]);
  });
});
