import { i18n } from "@lingui/core";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import { BOARD, editDeck } from "../../../test/mocks/powerpoint/boardDeck";
import {
  issueCodes,
  receiptOf,
  stageAndApply,
  submitChange,
} from "../../../test/mocks/powerpoint/changeRun";
import { removeFakePowerPoint } from "../../../test/mocks/powerpoint/fakePowerPoint";
import { forgetPowerPointChangesForTests } from "../powerpointAcceptedChanges";
import { resetPowerPointApplyForTests } from "../powerpointApplyCall";
import { forgetLayoutAnalysesForTests } from "../powerpointLayouts";

import type { FakeDeck } from "../../../test/mocks/powerpoint/fakePowerPoint";

vi.mock("@erato/frontend/library", async () => {
  const mock = await import("../../../test/helpers/eratoLibraryMock");
  return mock.createEratoLibraryMock({});
});

const S2 = BOARD[1];

beforeAll(() => i18n.loadAndActivate({ locale: "en", messages: {} }));
beforeEach(() => {
  forgetPowerPointChangesForTests();
  forgetLayoutAnalysesForTests();
  resetPowerPointApplyForTests();
  globalThis.localStorage.clear();
});
afterEach(() => removeFakePowerPoint());

const format = (shapeId: string, fields: Record<string, unknown>) => ({
  op: "set_format",
  slideId: S2,
  shapeId,
  paragraph: null,
  find: null,
  occurrence: null,
  font: null,
  size: null,
  color: null,
  bold: null,
  italic: null,
  underline: null,
  alignment: null,
  ...fields,
});
const paragraph = (
  shapeId: string,
  index: number,
  old: string,
  text: string,
  level: number | null,
) => ({
  op: "set_paragraph",
  slideId: S2,
  shapeId,
  paragraph: index,
  old,
  text,
  level,
});
const shape = (deck: FakeDeck, id: string) =>
  deck.slides[1].shapes.find((item) => item.id === id)!;

describe("set_format", () => {
  it("formats a whole text, reads it back and leaves its fit to a look", async () => {
    const deck = editDeck();
    const { host, receipt, result } = await stageAndApply(deck, [
      format("2", { bold: true, size: 24, alignment: "center" }),
    ]);
    expect(receipt.approval_preview.summary).toContain(
      "on slide 2 format the text of “Title 1”: bold, 24 pt, centred",
    );
    expect(receipt.undo_steps).toBe(1);
    expect(host.writeSyncs).toEqual([["font", "font", "paragraph"]]);
    expect(shape(deck, "2").fontSize).toBe(24);
    expect(shape(deck, "2").paragraphs?.[0].align).toBe("Center");
    expect(result).toMatchObject({
      status: "applied",
      verified: true,
      undo_steps: 1,
      changed: ["slide 2: format of “Title 1”"],
    });
    expect(result.slides?.[0].checks?.fitUnchecked).toEqual(["Title 1"]);
  });

  it("formats a phrase where the call's rewrites of the same shape moved it", async () => {
    const deck = editDeck();
    const { result } = await stageAndApply(deck, [
      {
        op: "replace_text",
        slideId: S2,
        shapeId: "4",
        find: "Growth",
        replace: "Strong growth",
        occurrence: null,
      },
      format("4", { find: "Asia", italic: true, color: "#c00000" }),
    ]);
    const text = shape(deck, "4").text!;
    const at = text.indexOf("Asia");
    expect(text.slice(0, 13)).toBe("Strong growth");
    expect(shape(deck, "4").chars?.[at]).toEqual({
      italic: true,
      color: "#C00000",
    });
    expect(shape(deck, "4").chars?.[at - 1]).toEqual({});
    expect(result).toMatchObject({ status: "applied", verified: true });
    expect(result.changed).toContain(
      "slide 2: format of “Content Placeholder 3”",
    );
  });

  it("refuses an empty format, mixed targets, alignment of a phrase and overlaps", async () => {
    const answer = (
      await submitChange(editDeck(), [
        format("4", {}),
        format("4", { paragraph: 1, find: "Asia", bold: true }),
        format("4", { find: "Asia", alignment: "right" }),
        format("4", { paragraph: 0, bold: true }),
        {
          op: "replace_text",
          slideId: S2,
          shapeId: "4",
          find: "regions",
          replace: "markets",
          occurrence: null,
        },
        format("10", { bold: true }),
      ])
    ).answer;
    expect(issueCodes(answer)).toEqual([
      ["/changes/0", "invalid"],
      ["/changes/1/find", "invalid"],
      ["/changes/2/alignment", "invalid"],
      ["/changes/5/shapeId", "not_text"],
      ["/changes/4", "conflict"],
    ]);
    const parsed = (
      await submitChange(editDeck(), [
        format("4", { color: "red", size: 0, alignment: "middle" }),
      ])
    ).answer;
    expect(issueCodes(parsed)).toEqual([
      ["/changes/0/size", "invalid"],
      ["/changes/0/color", "invalid"],
      ["/changes/0/alignment", "invalid"],
    ]);
  });
});

describe("indent level on set_paragraph", () => {
  it("changes a level alone or with the text, before the rewrite, and reads it back", async () => {
    const deck = editDeck();
    const { host, receipt, result } = await stageAndApply(deck, [
      paragraph("4", 2, "Asia flat", "Asia flat", 2),
      paragraph("4", 0, "Growth in all regions", "Growth everywhere", 0),
    ]);
    expect(receipt.approval_preview.summary).toContain(
      "on slide 2 put “Asia flat” at indent level 2; on slide 2 rewrite “Growth in all regions” as “Growth everywhere” at indent level 0",
    );
    expect(host.writeSyncs).toEqual([["paragraph", "paragraph", "text"]]);
    expect(host.textWrites).toEqual([
      { shapeId: "4", text: "Growth everywhere" },
    ]);
    expect(shape(deck, "4").paragraphs?.map((p) => p.level)).toEqual([0, 1, 2]);
    expect(result).toMatchObject({ status: "applied", verified: true });
    expect(result.changed).toEqual([
      "slide 2: text of “Content Placeholder 3”",
      "slide 2: indent level of a paragraph of “Content Placeholder 3”",
      "slide 2: indent level of a paragraph of “Content Placeholder 3”",
    ]);
  });

  it("refuses a paragraph that does not change and a level for an emptied one", async () => {
    const { answer } = await submitChange(editDeck(), [
      paragraph("4", 2, "Asia flat", "Asia flat", null),
      paragraph("4", 0, "Growth in all regions", "", 1),
      paragraph("2", 0, "Revnue by region", "Revenue", 12),
    ]);
    expect(issueCodes(answer)).toEqual([["/changes/2/level", "invalid"]]);
    const checked = (
      await submitChange(editDeck(), [
        paragraph("4", 2, "Asia flat", "Asia flat", null),
        paragraph("4", 0, "Growth in all regions", "", 1),
      ])
    ).answer;
    expect(issueCodes(checked)).toEqual([
      ["/changes/0/text", "invalid"],
      ["/changes/1/level", "invalid"],
    ]);
    expect(
      receiptOf(
        (
          await submitChange(editDeck(), [
            paragraph("4", 2, "Asia flat", "Asia up", null),
          ])
        ).answer,
      ).changes,
    ).toBe(1);
  });
});
