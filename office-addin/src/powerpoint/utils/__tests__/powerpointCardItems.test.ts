import { i18n } from "@lingui/core";
import { beforeAll, describe, expect, it, vi } from "vitest";

import {
  boundedCardItems,
  cardChangeCount,
  cardLine,
  cardGroups,
  cardSlideCount,
  numberAlike,
  powerpointCardItems,
  quotedChange,
} from "../powerpointCardItems";
import { withinTime } from "../powerpointCardLanguage";
import { readCardItems, readCardReceipt } from "../powerpointCardReceipt";
import { cardItemText } from "../powerpointCardText";
import { mayCollapse, removesContent } from "../powerpointCardView";
import { placementsOf } from "../powerpointChangeValidation";
import { intendedOrder } from "../powerpointSlideOrder";

import type { CardItem } from "../powerpointCardItems";
import type { DraftOp } from "../powerpointChangeValidation";
import type { LiveShape } from "../powerpointShapeChanges";

beforeAll(() => i18n.loadAndActivate({ locale: "en", messages: {} }));

const SLIDES = Array.from({ length: 30 }, (_, i) => `${256 + i}#${3000 + i}`);
const at = (position: number) => SLIDES[position - 1];

const items = (ops: DraftOp[]) =>
  powerpointCardItems({
    ops,
    before: SLIDES,
    after: intendedOrder(SLIDES, placementsOf(ops)),
    titles: new Map(),
  });
const move = (position: number, after: number, index = 0): DraftOp => ({
  op: "move_slide",
  index,
  slideId: at(position),
  anchor: at(after),
});
const lines = (ops: DraftOp[]) => items(ops).map((item) => cardItemText(item));

const table = (values: string[][]): LiveShape => ({
  id: "4",
  path: [],
  name: "Table 0",
  type: "Table",
  placeholderType: null,
  holds: null,
  box: { left: 0, top: 0, width: 100, height: 100 },
  rotation: 0,
  z: null,
  raw: null,
  autoSize: null,
  table: {
    rows: values.length,
    columns: values[0].length,
    values,
    cells: new Map(),
    merged: [],
  },
});

describe("moves", () => {
  it("groups slides that move together and keep their order: “slides 25–26 become 21–22, in that order”", () => {
    expect(lines([move(25, 20, 0), move(26, 20, 1)])).toEqual([
      "Slides 25–26 become slides 21–22, in that order",
    ]);
  });

  it("keeps a move of one slide, and slides that swap or land apart, on their own lines", () => {
    expect(lines([move(5, 1)])).toEqual(["Slide 5 becomes slide 2"]);
    // Both after slide 20, 26 first: they land next to each other, but in the other order.
    expect(lines([move(26, 20, 0), move(25, 20, 1)])).toEqual([
      "Slide 25 becomes slide 22",
      "Slide 26 becomes slide 21",
    ]);
    expect(lines([move(10, 1, 0), move(11, 5, 1)])).toEqual([
      "Slide 10 becomes slide 2",
      "Slide 11 becomes slide 7",
    ]);
  });

  it("counts each moved slide as a change and a slide", () => {
    const moved = items([move(25, 20, 0), move(26, 20, 1)]);
    expect(cardChangeCount(moved)).toBe(2);
    expect(cardSlideCount(moved)).toBe(2);
  });
});

describe("table cells", () => {
  const values = [
    ["Region", "FY2025", "FY2026"],
    ["North America", "151.2", "172.4"],
    ["APAC", "85.0", "87.7"],
  ];
  const edit = (
    cells: { row: number; column: number; old: string; text: string }[],
  ): DraftOp => ({
    op: "edit_table",
    index: 0,
    slideId: at(3),
    shape: table(values),
    cells,
  });

  it("names each cell by its row and column headers, old → new, one line per cell", () => {
    expect(
      lines([
        edit([
          { row: 1, column: 2, old: "172.4", text: "176.0" },
          { row: 2, column: 2, old: "87.7", text: "84.1" },
        ]),
      ]),
    ).toEqual([
      "North America · FY2026: “172.4” → “176.0”",
      "APAC · FY2026: “87.7” → “84.1”",
    ]);
  });

  it("goes by number for a header cell itself, and says when a cell is emptied", () => {
    expect(
      lines([
        edit([
          { row: 0, column: 2, old: "FY2026", text: "FY2026 (plan)" },
          { row: 2, column: 0, old: "APAC", text: "Asia-Pacific" },
          { row: 1, column: 1, old: "151.2", text: "" },
        ]),
      ]),
    ).toEqual([
      "row 1 · column 3: “FY2026” → “FY2026 (plan)”",
      "row 3 · Region: “APAC” → “Asia-Pacific”",
      "North America · FY2025: empty “151.2”",
    ]);
  });

  it("groups the cells under their table's label, by slide", () => {
    const groups = cardGroups(
      items([edit([{ row: 1, column: 2, old: "172.4", text: "176.0" }])]),
    );
    expect(groups).toEqual([
      {
        slide: 3,
        entries: [
          {
            shape: { kind: "table", text: "Region | FY2025 | FY2026" },
            items: [expect.objectContaining({ kind: "cell" })],
          },
        ],
      },
    ]);
  });
});

describe("spacing and invisible characters", () => {
  it("marks a change of spaces, line breaks or invisible characters only, instead of an identical old → new", () => {
    expect(quotedChange("Umsatz steigt", "Umsatz  steigt")).toEqual({
      old: "Umsatz steigt",
      new: "Umsatz steigt",
      spacing: true,
    });
    expect(quotedChange("Revenue", "Reve\u200Bnue")).toMatchObject({
      spacing: true,
    });
    expect(quotedChange("Revenue", "Revenues")).not.toHaveProperty("spacing");
    expect(
      cardItemText({
        kind: "text",
        slide: 2,
        shape: { kind: "title" },
        old: "Revenue",
        new: "Revenue",
        spacing: true,
      }),
    ).toBe("Spacing only in “Revenue”");
    expect(
      cardItemText({
        kind: "cell",
        slide: 2,
        shape: { kind: "table" },
        row: { index: 1, header: "North" },
        column: { index: 1, header: "Q3" },
        old: "1,0",
        new: "1,0",
        spacing: true,
      }),
    ).toBe("North · Q3: spacing only in “1,0”");
  });

  it("quotes no character that reorders the line around it", () => {
    expect(quotedChange("Profit 10%", "Profit \u202E%01-").new).toBe(
      "Profit %01-",
    );
    expect(cardLine("a\u2066b\u2069c\uFEFF")).toBe("abc");
  });
});

describe("what a long list keeps in view", () => {
  const edit = (old: string, now: string): CardItem => ({
    kind: "text",
    slide: 2,
    shape: { kind: "text" },
    old,
    new: now,
  });

  it("lets only edits that take nothing away go behind the button", () => {
    expect(mayCollapse(edit("14,0 %", "16,4 %"))).toBe(true);
    expect(mayCollapse(edit("Umsatz", "Umsatz Q3"))).toBe(true);
    // Fewer words, fewer lines or list items, or nothing left: the user must see it.
    expect(mayCollapse(edit("A / B / C", "B"))).toBe(false);
    expect(mayCollapse(edit("a b c d", "a d"))).toBe(false);
    expect(mayCollapse(edit("Erstens\nZweitens", "Erstens Zweitens"))).toBe(
      false,
    );
    expect(mayCollapse(edit("a", ""))).toBe(false);
    expect(
      mayCollapse({
        kind: "level",
        slide: 2,
        shape: { kind: "text" },
        old: "x",
        level: 1,
      }),
    ).toBe(false);
    expect(removesContent("one two", "three four")).toBe(false);
  });
});

describe("alike shapes", () => {
  const picture = (ref: string, slide = 3): CardItem => ({
    kind: "delete_shape",
    slide,
    shape: { kind: "picture" },
    ref,
  });

  it("numbers alike shapes of an older receipt over the whole receipt, and keeps stored numbers", () => {
    const numbered = numberAlike([
      picture("21"),
      picture("22"),
      picture("21"),
      picture("23", 4),
      { ...picture("31", 5), nth: 2, of: 3 },
    ]);
    expect(numbered.map((item) => [item.nth, item.of])).toEqual([
      [1, 2],
      [2, 2],
      [1, 2],
      [undefined, undefined],
      [2, 3],
    ]);
  });

  it("reads stored numbers only as whole numbers from 1", () => {
    expect(
      readCardItems([
        { ...picture("1"), nth: 1, of: 2 },
        { ...picture("2"), nth: 0, of: 2 },
        { ...picture("3"), nth: 1, of: "2" },
      ]).map((item) => item.kind),
    ).toEqual(["delete_shape", "unknown", "unknown"]);
  });
});

describe("withinTime", () => {
  it("gives the fallback once the time is up, and the value before", async () => {
    vi.useFakeTimers();
    try {
      const late = withinTime(new Promise<boolean>(() => {}), false, 2000);
      vi.advanceTimersByTime(2000);
      await expect(late).resolves.toBe(false);
      await expect(
        withinTime(Promise.resolve(true), false, 2000),
      ).resolves.toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("quotedChange", () => {
  it("quotes short texts whole", () => {
    expect(quotedChange("Asia flat", "Asia up 2 %")).toEqual({
      old: "Asia flat",
      new: "Asia up 2 %",
    });
  });

  it("shows the part of a long paragraph that changes, with context, instead of its first 40 characters", () => {
    const start = "Revenue January to September ".repeat(4);
    const { old, new: next } = quotedChange(
      `${start}466.7 m, growth +6.5 % against the prior year, driven by every region`,
      `${start}468.2 m, growth +6.9 % against the prior year, driven by every region`,
    );
    expect(old).toContain("466.7 m, growth +6.5 %");
    expect(next).toContain("468.2 m, growth +6.9 %");
    expect(old.startsWith("…")).toBe(true);
    expect(old.length).toBeLessThanOrEqual(170);
  });
});

describe("stored items", () => {
  it("keeps every item in its place, one it cannot read as a generic entry under its slide", () => {
    const stored = [
      { kind: "text", slide: 2, shape: { kind: "title" }, old: "a", new: "b" },
      { kind: "text", slide: 2, shape: "Title 1", old: "a", new: "b" },
      {
        kind: "cell",
        slide: 3,
        shape: { kind: "table" },
        row: { index: 1 },
        column: { index: 2, header: "Q3" },
        old: "1",
        new: "2",
      },
      {
        kind: "cell",
        slide: 3,
        shape: { kind: "table" },
        row: 1,
        column: 2,
        old: "1",
        new: "2",
      },
      { kind: "move", slide: null, from: 25, to: 21, count: 2 },
      { kind: "move", slide: 25, from: 25, to: 21, count: 2 },
      { kind: "unknown", slide: 1 },
      "text",
    ];
    // The apply's lists of items by index must still point at the right ones.
    expect(
      readCardItems(stored).map((item) => `${item.kind}@${item.slide}`),
    ).toEqual([
      "text@2",
      "unknown@2",
      "cell@3",
      "unknown@3",
      "move@null",
      "unknown@25",
      "unknown@1",
      "unknown@null",
    ]);
    expect(cardItemText({ kind: "unknown", slide: 1 })).toBe(
      "Another change, which this version of the pane cannot describe",
    );
  });

  it("reads a receipt without items as none, so an older answer keeps its old card", () => {
    expect(
      readCardReceipt({ result: { approval_preview: { summary: "x" } } }),
    ).toBeNull();
    expect(
      readCardReceipt({
        result: {
          approval_preview: {
            language: "de",
            items: [],
            notes: ["tidy", "bogus", { kind: "fitted", count: 2 }],
            warnings: [
              {
                kind: "overlap",
                slide: 2,
                shape: { kind: "title" },
                other: { kind: "chart" },
              },
              { kind: "overlap", slide: 2, shape: "Title 1", other: "Chart 0" },
            ],
            undo_steps: 2,
            mac: true,
          },
        },
      }),
    ).toEqual({
      language: "de",
      items: [],
      notes: ["tidy", { kind: "fitted", count: 2 }],
      warnings: [
        {
          kind: "overlap",
          slide: 2,
          shape: { kind: "title" },
          other: { kind: "chart" },
        },
      ],
      undoSteps: 2,
      mac: true,
    });
  });
});

describe("boundedCardItems", () => {
  it("keeps every item a receipt can carry, and counts the rest in one line past its bound", () => {
    const many = Array.from(
      { length: 50 },
      (_, i) =>
        ({
          kind: "text",
          slide: 2,
          shape: { kind: "title" },
          old: `old ${i}`,
          new: `new ${i}`,
        }) as const,
    );
    expect(boundedCardItems(many)).toEqual(many);
    const bounded = boundedCardItems(many, 1000);
    expect(bounded.at(-1)).toEqual({
      kind: "more",
      slide: null,
      count: 50 - (bounded.length - 1),
    });
    expect(cardChangeCount(bounded)).toBe(50);
    expect(cardItemText(bounded.at(-1)!)).toMatch(
      /^\d+ further changes are too many to list here\.$/,
    );
  });
});
