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

import { cardText } from "../../../test/helpers/powerpointCard";
import { BOARD, editDeck } from "../../../test/mocks/powerpoint/boardDeck";
import {
  CHANGE_SUPPORT,
  issueCodes,
  stageAndApply,
  submitChange,
} from "../../../test/mocks/powerpoint/changeRun";
import {
  installFakePowerPoint,
  removeFakePowerPoint,
} from "../../../test/mocks/powerpoint/fakePowerPoint";
import { forgetPowerPointChangesForTests } from "../powerpointAcceptedChanges";
import { resetPowerPointApplyForTests } from "../powerpointApplyCall";
import { forgetLayoutAnalysesForTests } from "../powerpointLayouts";
import { readPowerPointSlide } from "../powerpointReads";

import type { FakeDeck } from "../../../test/mocks/powerpoint/fakePowerPoint";
import type { PowerPointChangeIssue } from "../powerpointChanges";
import type { ClientToolExecutionResult } from "@erato/frontend/library";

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

/** The edit deck with the region table's merge listed as an area too. */
function tableDeck(): FakeDeck {
  const deck = editDeck();
  table(deck, "7").areas = [{ row: 4, column: 0, rows: 1, columns: 2 }];
  return deck;
}
const table = (deck: FakeDeck, id: string) =>
  deck.slides[1].shapes.find((item) => item.id === id)!;

const structure = (shapeId: string, fields: Record<string, unknown>) => ({
  op: "edit_table_structure",
  slideId: S2,
  shapeId,
  action: "add_rows",
  index: null,
  count: null,
  row: null,
  column: null,
  rowCount: null,
  columnCount: null,
  values: null,
  ...fields,
});
const messages = (answer: ClientToolExecutionResult) =>
  (
    answer as { validationErrors: PowerPointChangeIssue[] }
  ).validationErrors.map(({ message }) => message);

describe("table cells", () => {
  it("lists merged cells in slide reads", async () => {
    installFakePowerPoint(tableDeck());
    const read = await readPowerPointSlide(CHANGE_SUPPORT, {
      slideId: S2,
      startShape: null,
    });
    const shapes = (
      read as { result: { shapes: { id: string; table?: unknown }[] } }
    ).result.shapes;
    expect(shapes.find((shape) => shape.id === "7")?.table).toMatchObject({
      merged: [{ row: 4, column: 0, rows: 1, columns: 2 }],
    });
    expect(shapes.find((shape) => shape.id === "12")?.table).not.toHaveProperty(
      "merged",
    );
  });

  it("rewrites a cell of several paragraphs and names a merge's top-left cell", async () => {
    const deck = tableDeck();
    const { receipt, result } = await stageAndApply(deck, [
      {
        op: "edit_table",
        slideId: S2,
        shapeId: "7",
        cells: [
          { row: 3, column: 0, old: "Total\nall", text: "Total\nall regions" },
        ],
      },
    ]);
    expect(cardText(receipt)).toContain(
      [
        "Table “Region | Q3”",
        "  row 4 · Region: “Total / all” → “Total / all regions”",
      ].join("\n"),
    );
    expect(table(deck, "7").table?.[3][0]).toBe("Total\nall regions");
    expect(result).toMatchObject({ status: "applied", verified: true });

    const { answer } = await submitChange(tableDeck(), [
      {
        op: "edit_table",
        slideId: S2,
        shapeId: "7",
        cells: [{ row: 4, column: 1, old: "", text: "x" }],
      },
    ]);
    expect(issueCodes(answer)).toEqual([["/changes/0/cells/0", "cell_merged"]]);
    expect(messages(answer)[0]).toContain("change cell (4, 0)");
  });
});

describe("paragraphs in the read-back", () => {
  it("reports a cell and a new text box whose paragraphs became line breaks", async () => {
    const deck = tableDeck();
    deck.softBreaks = true;
    const { result } = await stageAndApply(deck, [
      {
        op: "edit_table",
        slideId: S2,
        shapeId: "7",
        cells: [
          { row: 3, column: 0, old: "Total\nall", text: "Total\nall regions" },
        ],
      },
      {
        op: "add_text_box",
        slideId: S2,
        paragraphs: ["Outlook", "Stable demand"],
        left: 600,
        top: 450,
        width: 200,
        height: 40,
      },
    ]);
    expect(table(deck, "7").table?.[3][0]).toBe("Total\vall regions");
    expect(result).toMatchObject({ status: "partial", verified: false });
    expect(result.left_out).toEqual([
      "slide 2: cell (3, 0) of “Region table” not as intended",
      "slide 2: new text box “TextBox 12” not as intended",
    ]);
  });
});

describe("edit_table_structure", () => {
  it("adds filled rows inside the table and reads the whole table back", async () => {
    const deck = tableDeck();
    const { host, receipt, result } = await stageAndApply(deck, [
      structure("7", {
        index: 2,
        count: 2,
        values: [
          ["Americas", "9 %"],
          ["Africa", "4 %"],
        ],
      }),
    ]);
    expect(cardText(receipt)).toContain(
      ["Table “Region | Q3”", "  Add 2 rows above row 3"].join("\n"),
    );
    expect(receipt.undo_steps).toBe(1);
    expect(host.writeSyncs).toEqual([
      ["table", "cell", "cell", "cell", "cell"],
    ]);
    expect(table(deck, "7").table?.map((row) => row[0])).toEqual([
      "Region",
      "Europe",
      "Americas",
      "Africa",
      "Asia",
      "Total\rall",
      "Note",
    ]);
    expect(result).toMatchObject({
      status: "applied",
      verified: true,
      changed: ["slide 2: add rows in “Region table”"],
    });
  });

  it("deletes a column, merges and splits cells, and reads each back", async () => {
    const deck = tableDeck();
    const removed = await stageAndApply(deck, [
      structure("12", { action: "delete_columns", index: 1 }),
      structure("7", {
        action: "merge_cells",
        row: 1,
        column: 0,
        rowCount: 2,
        columnCount: 1,
      }),
    ]);
    expect(cardText(removed.receipt)).toContain(
      [
        "Table “Plan | Actual”",
        "  Delete column 2",
        "Table “Region | Q3”",
        "  Merge the cells of rows 2–3, columns 1",
        "Table “Region | Q3”: several of the merged cells hold text, which PowerPoint may not all keep.",
      ].join("\n"),
    );
    expect(removed.receipt.warnings).toContain(
      "Slide 2: several of the cells merged in the table “Region | Q3” hold text, which PowerPoint may not all keep.",
    );
    expect(removed.receipt.approval_preview.actions).toEqual([
      "powerpoint.change_slides",
    ]);
    expect(table(deck, "12").table).toEqual([["Plan"]]);
    expect(table(deck, "7").areas).toContainEqual({
      row: 1,
      column: 0,
      rows: 2,
      columns: 1,
    });
    expect(removed.result).toMatchObject({
      status: "applied",
      verified: true,
      needs_follow_up: true,
    });
    expect(removed.result.warnings).toContain(
      "slide 2: the merged cell of “Region table” did not keep the text of every cell it took in.",
    );

    const split = await stageAndApply(deck, [
      structure("7", {
        action: "split_cell",
        row: 4,
        column: 0,
        rowCount: 1,
        columnCount: 2,
      }),
    ]);
    expect(cardText(split.receipt)).toContain(
      "Table “Region | Q3”\n  Split the cell in row 5, column 1 into 1 × 2 cells",
    );
    expect(table(deck, "7").merged).toEqual(["2:0"]);
    expect(split.result).toMatchObject({ status: "applied", verified: true });
  });

  it("adds or deletes no rows or columns through a merged cell, and deletes one whole", async () => {
    const { answer } = await submitChange(tableDeck(), [
      structure("7", { action: "add_columns", index: 1 }),
      structure("7", { action: "delete_columns", index: 1 }),
    ]);
    expect(issueCodes(answer)).toEqual([
      ["/changes/0/index", "cell_merged"],
      ["/changes/1/index", "cell_merged"],
    ]);
    const deck = tableDeck();
    const { receipt, result } = await stageAndApply(deck, [
      structure("7", { action: "delete_rows", index: 4 }),
    ]);
    // Deleting rows alone is a plain change too, never the slide delete a facet asks for.
    expect(receipt.approval_preview.actions).toEqual([
      "powerpoint.change_slides",
    ]);
    expect(table(deck, "7").table).toHaveLength(4);
    expect(result).toMatchObject({ status: "applied", verified: true });
  });

  it("refuses mixed table changes, emptying a table, cut merges and odd values", async () => {
    const { answer } = await submitChange(tableDeck(), [
      structure("7", { action: "delete_rows", index: 0, count: 5 }),
      structure("12", { values: [["only one"]] }),
      structure("7", {
        action: "merge_cells",
        row: 3,
        column: 1,
        rowCount: 2,
        columnCount: 1,
      }),
      structure("12", { action: "merge_cells", index: 1 }),
      structure("6", { action: "add_columns" }),
    ]);
    expect(issueCodes(answer)).toEqual([
      ["/changes/0/count", "invalid"],
      ["/changes/1/values", "invalid"],
      ["/changes/2", "cell_merged"],
      ["/changes/3/index", "invalid"],
      ["/changes/4/shapeId", "invalid"],
    ]);
    const mixed = (
      await submitChange(tableDeck(), [
        structure("7", { count: 1 }),
        {
          op: "edit_table",
          slideId: S2,
          shapeId: "7",
          cells: [{ row: 1, column: 1, old: "12 %", text: "13 %" }],
        },
      ])
    ).answer;
    expect(issueCodes(mixed)).toEqual([["/changes/1", "conflict"]]);
  });
});

describe("add_table", () => {
  it("adds a filled table, names it in the result and checks where it lands", async () => {
    const deck = tableDeck();
    const { host, receipt, result } = await stageAndApply(deck, [
      {
        op: "add_table",
        slideId: S2,
        rows: 2,
        columns: 2,
        values: [
          ["Quarter", "Orders"],
          ["Q3", "1.240"],
        ],
        left: 600,
        top: 400,
        width: 200,
        height: 60,
      },
    ]);
    expect(cardText(receipt)).toContain(
      "Slide 2\nAdd a table of 2 × 2 cells: “Quarter | Orders”",
    );
    expect(receipt.undo_steps).toBe(1);
    expect(host.writeSyncs).toEqual([["addShape"]]);
    expect(result).toMatchObject({
      status: "applied",
      verified: true,
      undo_steps: 1,
      changed: ["slide 2: new table “Table 12”"],
      newShapes: [{ slide: 2, id: "9000", name: "Table 12", type: "Table" }],
    });
    expect(result.slides?.[0].checks?.overlaps).toEqual([
      { shape: "Table 12", with: "Legend", areaPt2: 4000 },
    ]);
    expect(result.needs_follow_up).toBe(true);
  });

  it("refuses a table off the slide and values of the wrong size", async () => {
    const { answer } = await submitChange(tableDeck(), [
      {
        op: "add_table",
        slideId: S2,
        rows: 2,
        columns: 2,
        values: null,
        left: 900,
        top: null,
        width: 200,
        height: null,
      },
      {
        op: "add_table",
        slideId: S2,
        rows: 2,
        columns: 2,
        values: [["a", "b"]],
        left: null,
        top: null,
        width: null,
        height: null,
      },
      {
        op: "add_table",
        slideId: S2,
        rows: 1,
        columns: 2,
        values: null,
        left: 760,
        top: 20,
        width: 200.8,
        height: 30,
      },
    ]);
    expect(issueCodes(answer)).toEqual([
      ["/changes/0", "box_off_slide"],
      ["/changes/1/values", "invalid"],
      ["/changes/2", "box_off_slide"],
    ]);
  });
});
