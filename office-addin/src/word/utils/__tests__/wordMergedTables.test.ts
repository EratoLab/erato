import {
  parseWordDocumentPlan,
  validateWordDocumentPlan,
  wordTableCellGrid,
} from "@erato/frontend/word-review";
import { describe, expect, it } from "vitest";

import tables from "../../../test/fixtures/word-merged-tables/tables.json";
import {
  packageXml,
  paragraph,
  readySnapshot,
  W,
} from "../../../test/mocks/word/authoringFixtures";
import {
  captureWordAuthoringSnapshot,
  compileWordDocumentPlan,
} from "../wordDocumentXml";
import { readWordTableCell } from "../wordTableCellRead";

import type {
  WordAuthoringSnapshot,
  WordPlanDiagnostics,
  WordTableContent,
} from "@erato/frontend/word-review";

// Fictive tables with merged cells and their truth, read from the XML by an independent reader
// (test/fixtures/word-merged-tables/build.py): per origin cell its row, physical w:tc index, grid
// column, spans and text.
type Name = keyof typeof tables;
const NAMES = Object.keys(tables) as Name[];
const TABLE_GRID =
  '<w:style w:type="table" w:styleId="TableGrid"><w:name w:val="Table Grid"/></w:style>';

const snapshotOf = (name: Name) =>
  readySnapshot(
    packageXml(
      paragraph("Before") + tables[name].table + paragraph("After"),
    ).replace("</w:styles>", `${TABLE_GRID}</w:styles>`),
  );
const tableBlock = (snapshot: WordAuthoringSnapshot) =>
  snapshot.blocks.find((b) => b.nativeKind === "table")!;
/** The read's description of the outer table: content, or the first table object (f4 holds two). */
const tableOf = (snapshot: WordAuthoringSnapshot) => {
  const block = tableBlock(snapshot);
  const object = block.objects?.find((o) => o.kind === "table") as
    | { ref: string; table?: WordTableContent<unknown> }
    | undefined;
  return {
    sourceRef: block.content ? block.ref : object!.ref,
    content: (block.content ?? object!.table)!,
  };
};
const origins = (content: WordTableContent<unknown>) => {
  const { start } = wordTableCellGrid(content);
  return content.rows.flatMap((row) =>
    row.cells.map((cell) => ({
      row: row.sourceIndex,
      physical: cell.sourceIndex,
      gridCol: start.get(cell),
      colSpan: cell.colSpan ?? 1,
      rowSpan: cell.rowSpan ?? 1,
      text: cell.text,
    })),
  );
};

describe("merged table cells: the read against the XML truth", () => {
  it.each(NAMES)(
    "%s: every origin cell has the truth's grid column, spans and text",
    (name) => {
      const { truth } = tables[name];
      const { content } = tableOf(snapshotOf(name));
      expect(content.rows).toHaveLength(truth.rows);
      expect(content.columns).toHaveLength(truth.gridCols);
      expect(origins(content)).toEqual(truth.origins);
    },
  );

  it.each(NAMES.filter((name) => name !== "f4-nested"))(
    "%s: the tab-separated text has one field per grid column in every row",
    (name) => {
      const block = tableBlock(snapshotOf(name));
      expect(
        block.text.split("\n").map((line) => line.split("\t").length),
      ).toEqual(
        Array.from(
          { length: tables[name].truth.rows },
          () => tables[name].truth.gridCols,
        ),
      );
    },
  );
});

describe("merged table cells: the scoped cell read names cells by grid column", () => {
  const read = (
    name: Name,
    query: Record<string, string>,
    access: "read-only" | "write",
  ) => {
    const snapshot = snapshotOf(name);
    const outcome = readWordTableCell(
      snapshot,
      {
        snapshot: snapshot.token,
        documentIdentity: snapshot.identity,
        table_cell: query,
      },
      access,
    );
    const result = (
      outcome.result as {
        result: {
          status: string;
          reason?: string;
          cell?: { text: string };
          candidates: {
            text: { text: string };
            header: { text: string };
            rowLabel: { text: string };
          }[];
        };
      }
    ).result;
    return {
      status: result.status,
      ...(result.reason ? { reason: result.reason } : {}),
      ...(result.cell ? { cell: result.cell.text } : {}),
      candidates: result.candidates.map((c) => [
        c.text.text,
        c.header.text,
        c.rowLabel.text,
      ]),
    };
  };
  // [fixture, query, candidates as [text, header, row label], read-only status, write status]
  const CASES: [
    Name,
    Record<string, string>,
    string[][],
    Record<string, string>,
    Record<string, string>,
  ][] = [
    [
      "f0-plain",
      { header: "Q1", rowLabel: "North" },
      [["10", "Q1", "North"]],
      { status: "ready", cell: "10" },
      { status: "ready" },
    ],
    [
      // Before: 11, a 2026 cell, as ready on read-only access.
      "f3-mergedheader",
      { header: "2025", rowLabel: "North" },
      [
        ["8", "2025", "North"],
        ["9", "2025", "North"],
      ],
      { status: "ambiguous" },
      { status: "ambiguous" },
    ],
    [
      "f3-mergedheader",
      { header: "2026", rowLabel: "North" },
      [
        ["10", "2026", "North"],
        ["11", "2026", "North"],
      ],
      { status: "ambiguous" },
      { status: "ambiguous" },
    ],
    [
      "f3-mergedheader",
      { rowLabel: "North" },
      [
        ["North", "Region", "North"],
        ["10", "2026", "North"],
        ["11", "2026", "North"],
        ["8", "2025", "North"],
        ["9", "2025", "North"],
      ],
      { status: "ambiguous" },
      { status: "ambiguous" },
    ],
    [
      // Before: not found.
      "f1-hmerge",
      { header: "Q2", rowLabel: "Subtotal" },
      [["22", "Q2", "Subtotal"]],
      { status: "ready", cell: "22" },
      { status: "unsupported", reason: "table-cell-content" },
    ],
    [
      // Q1 is covered by Subtotal itself.
      "f1-hmerge",
      { header: "Q1", rowLabel: "Subtotal" },
      [["Subtotal", "Region / Q1", "Subtotal"]],
      { status: "ready", cell: "Subtotal" },
      { status: "unsupported", reason: "table-cell-content" },
    ],
    [
      // Before: y.
      "f5-block",
      { header: "Note A", rowLabel: "x" },
      [["z", "Note A", "x"]],
      { status: "ready", cell: "z" },
      { status: "unsupported", reason: "table-cell-content" },
    ],
    [
      // Before: 40 only; row 2 was labelled Ink.
      "f2-vmerge",
      { header: "Units", rowLabel: "North" },
      [
        ["40", "Units", "North"],
        ["15", "Units", "North"],
      ],
      { status: "ambiguous" },
      { status: "ambiguous" },
    ],
    [
      "f7-gridbefore",
      { header: "Q2", rowLabel: "South" },
      [["6", "Q2", "South"]],
      { status: "ready", cell: "6" },
      { status: "unsupported", reason: "table-cell-content" },
    ],
    [
      // A gridBefore row has no cell in column 0, so no row label.
      "f7-gridbefore",
      { text: "12" },
      [["12", "Q2", ""]],
      { status: "ready", cell: "12" },
      { status: "unsupported", reason: "table-cell-content" },
    ],
    [
      // Before: not found, the row inside the content control was not read.
      "f8-sdtrow",
      { text: "Lead" },
      [["Lead", "Role", "Ada"]],
      { status: "ready", cell: "Lead" },
      { status: "unsupported", reason: "table-cell-content" },
    ],
  ];

  it.each(CASES)("%s %j", (name, query, candidates, readOnly, write) => {
    expect(read(name, query, "read-only")).toEqual({
      ...readOnly,
      candidates,
    });
    expect(read(name, query, "write")).toEqual({ ...write, candidates });
  });
});

describe("merged table cells: no write lands in a wrong cell", () => {
  type Target = { row: number; cell: number; expected: string; text: string };
  type Options = {
    spans: boolean;
    explicitOne?: boolean;
    cellOverride?: number;
    blocks?: { row: number; cell: number; text: string };
  };
  const planFor = (
    snapshot: WordAuthoringSnapshot,
    target: Target | null,
    options: Options,
  ) => {
    const { sourceRef, content } = tableOf(snapshot);
    const ref = tableBlock(snapshot).ref;
    const rows = content.rows.map((r) => ({
      sourceIndex: r.sourceIndex,
      cells: r.cells.map((c) => {
        const hit =
          target &&
          r.sourceIndex === target.row &&
          c.sourceIndex === target.cell;
        const replaced =
          options.blocks &&
          r.sourceIndex === options.blocks.row &&
          c.sourceIndex === options.blocks.cell;
        return {
          sourceIndex:
            hit && options.cellOverride !== undefined
              ? options.cellOverride
              : c.sourceIndex,
          ...(options.spans && (c.colSpan ?? 1) > 1
            ? { colSpan: options.explicitOne ? 1 : c.colSpan }
            : {}),
          ...(options.spans && (c.rowSpan ?? 1) > 1
            ? { rowSpan: options.explicitOne ? 1 : c.rowSpan }
            : {}),
          ...(hit
            ? { textEdit: { expectedText: target.expected, text: target.text } }
            : {}),
          ...(replaced
            ? {
                blocks: [
                  {
                    id: "p-new",
                    type: "paragraph",
                    text: options.blocks!.text,
                  },
                ],
              }
            : {}),
        };
      }),
    }));
    return {
      version: 1,
      snapshot: snapshot.token,
      readToken: snapshot.readToken,
      scope: "body",
      deleted: [],
      entries: snapshot.blocks.map((b) =>
        b.ref === ref
          ? {
              kind: "replace",
              source: [ref],
              blocks: [{ id: "t", type: "table", text: "", sourceRef, rows }],
            }
          : { kind: "keep", source: [b.ref] },
      ),
    };
  };
  const gridColumns = (xml: string) =>
    Array.from(
      new DOMParser()
        .parseFromString(xml, "application/xml")
        .getElementsByTagNameNS(W, "tbl")[0]
        .getElementsByTagNameNS(W, "gridCol"),
    ).map((col) => Number(col.getAttributeNS(W, "w")));
  /** The plan's outcome: refused (and how), or the origin cells it changed and the grid after. */
  const write = (name: Name, target: Target | null, options: Options) => {
    const snapshot = snapshotOf(name);
    const issues: WordPlanDiagnostics = [];
    const plan = parseWordDocumentPlan(
      JSON.stringify(planFor(snapshot, target, options)),
      issues,
    );
    if (!plan) return { refused: issues.map((i) => i.code) };
    if (validateWordDocumentPlan(plan, snapshot, issues) !== null)
      return { refused: issues.map((i) => i.code) };
    let xml: string;
    try {
      xml = compileWordDocumentPlan(plan, snapshot);
    } catch (error) {
      return { refused: [(error as Error).message] };
    }
    const after = captureWordAuthoringSnapshot(xml, snapshot.identity, "Off");
    const key = (o: { row: number; physical: number }) =>
      `${o.row}:${o.physical}`;
    const before = new Map(
      origins(tableOf(snapshot).content).map((o) => [key(o), o]),
    );
    const changed = origins(tableOf(after).content).filter(
      (o) => JSON.stringify(before.get(key(o))) !== JSON.stringify(o),
    );
    return {
      changed: changed.map((o) => [o.row, o.physical, o.text]),
      sameGrid:
        JSON.stringify(gridColumns(xml)) ===
        JSON.stringify(gridColumns(snapshot.ooxml)),
    };
  };
  const target = (
    row: number,
    cell: number,
    expected: string,
    text: string,
  ): Target => ({ row, cell, expected, text });
  const only = (t: Target) => ({
    changed: [[t.row, t.cell, t.text]],
    sameGrid: true,
  });
  const unchanged = { changed: [], sameGrid: true };
  const grid = { refused: ["table-grid"] };

  // [fixture, target cell, plan with spans restated, without spans, keep-all without spans]
  const MATRIX: [Name, Target, unknown, unknown, unknown][] = [
    ["f0-plain", target(1, 1, "10", "11"), "only", "only", unchanged],
    ["f1-hmerge", target(2, 1, "22", "23"), "only", grid, grid],
    ["f2-vmerge", target(2, 2, "15", "16"), "only", grid, grid],
    ["f3-mergedheader", target(2, 3, "8", "7"), "only", grid, grid],
    ["f4-nested", target(2, 1, "40", "41"), "only", "only", unchanged],
    ["f5-block", target(1, 1, "Note B", "Note C"), "only", grid, grid],
    [
      "f6-jagged",
      target(1, 2, "C2", "C2x"),
      "only",
      { refused: ["table-span-omitted"] },
      { refused: ["table-span-omitted"] },
    ],
    ["f7-gridbefore", target(1, 1, "12", "13"), grid, grid, grid],
    [
      "f8-sdtrow",
      target(2, 1, "Dev", "QA"),
      { refused: ["Source table wrappers require explicit replacement"] },
      { refused: ["Source table wrappers require explicit replacement"] },
      { refused: ["Source table wrappers require explicit replacement"] },
    ],
  ];

  it.each(MATRIX)(
    "%s: a cell edit writes only that cell or is refused",
    (name, t, spans, nospans, keep) => {
      const expected = (v: unknown) => (v === "only" ? only(t) : v);
      expect(write(name, t, { spans: true })).toEqual(expected(spans));
      expect(write(name, t, { spans: false })).toEqual(expected(nospans));
      expect(write(name, null, { spans: false })).toEqual(expected(keep));
    },
  );

  it("refuses a grid column used as a physical index, and a text edit on a merged cell", () => {
    // Row 2 has Subtotal over columns 0-1 and 22 in column 2; physical index 2 does not exist.
    expect(
      write("f1-hmerge", target(2, 1, "22", "23"), {
        spans: true,
        cellOverride: 2,
      }),
    ).toEqual({ refused: ["Unknown or repeated source cell"] });
    expect(
      write("f1-hmerge", target(2, 0, "Subtotal", "Sum"), { spans: true }),
    ).toEqual({ refused: ["table-cell-text-edit"] });
  });

  it.each([
    ["f1-hmerge", 2, 0, "Sum"],
    ["f2-vmerge", 1, 0, "North region"],
    ["f3-mergedheader", 0, 2, "FY2025"],
  ] as [Name, number, number, string][])(
    "%s: new contents for a merged cell keep its spans",
    (name, row, cell, text) => {
      expect(
        write(name, null, { spans: true, blocks: { row, cell, text } }),
      ).toEqual({ changed: [[row, cell, text]], sameGrid: true });
    },
  );

  it("keeps a jagged table's width when a plan sets its spans to 1 explicitly", () => {
    const snapshot = snapshotOf("f6-jagged");
    const plan = parseWordDocumentPlan(
      JSON.stringify(
        planFor(snapshot, target(1, 2, "C2", "C2x"), {
          spans: true,
          explicitOne: true,
        }),
      ),
    )!;
    expect(validateWordDocumentPlan(plan, snapshot)).toBeNull();
    const xml = compileWordDocumentPlan(plan, snapshot);
    // An intended un-merge: 3 grid columns, each as wide as its cells were, 6000 twips in all as before.
    expect(gridColumns(snapshot.ooxml)).toEqual([2000, 20, 1980, 2000]);
    expect(gridColumns(xml)).toEqual([2000, 2000, 2000]);
    const after = tableOf(
      captureWordAuthoringSnapshot(xml, snapshot.identity, "Off"),
    ).content;
    expect(after.rows.map((r) => r.cells.map((c) => c.text))).toEqual([
      ["A1", "B1", "C1"],
      ["A2", "B2", "C2x"],
      ["A3", "B3", "C3"],
    ]);
  });
});
