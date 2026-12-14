import { i18n } from "@lingui/core";
import { beforeAll, describe, expect, it } from "vitest";

import {
  intentSentence,
  powerpointApprovalPreview,
} from "../powerpointApprovalPreview";
import { powerpointCardItems } from "../powerpointCardItems";
import {
  cardViewLines,
  mayCollapse,
  powerpointCardView,
  shownItems,
} from "../powerpointCardView";

import type { CardReceipt } from "../powerpointCardReceipt";
import type { DraftOp } from "../powerpointChangeValidation";

beforeAll(() => i18n.loadAndActivate({ locale: "en", messages: {} }));

const ids = ["256#1", "257#2", "258#3", "259#4"];

/** A chart change on `slideId` that gives `changed` of six points of series "2026" new values. */
const chartOp = (
  slideId: string,
  index: number,
  name: string,
  changed: number,
): DraftOp => {
  const categories = ["Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const before = [110, 120, 130, 140, 150, 160];
  return {
    op: "set_chart_data",
    index,
    slideId,
    chart: { id: String(4 + index), name },
    edit: {
      shapeId: String(4 + index),
      series: [
        {
          index: 1,
          values: before.map((value, i) =>
            i >= before.length - changed ? value - 5 : value,
          ),
        },
      ],
    },
    before: {
      title: name,
      categories,
      series: [
        { name: "Plan", values: before.map(() => 1) },
        { name: "2026", values: before },
      ],
    },
  };
};

const notesOp = (slideId: string, index: number): DraftOp => ({
  op: "set_notes",
  index,
  slideId,
  old: "Lead with the West.",
  paragraphs: [
    "Open with the regional pipeline and the West's lead over the plan.",
    "",
    "Then the outlook.",
  ],
});

const LONG_INTENT =
  "Bring the regional pipeline slides up to date for the board, as the chair asked in her note, with the new quarter's figures, a short speaker note on each and the backup slide hidden from the slide show, keeping the layout as it is";

/** The card as the user sees it: the short summary, then every item and the close. */
function card(ops: DraftOp[], intent = LONG_INTENT) {
  const items = powerpointCardItems({
    ops,
    before: ids,
    after: ids,
    titles: new Map(),
  });
  const preview = powerpointApprovalPreview({
    intent,
    items,
    warnings: [],
    undoSteps: 6,
    actions: ["powerpoint.replace_slides"],
    presentationName: "Board review",
    mac: true,
    notes: [{ kind: "copies", slides: [1, 2, 3] }],
    language: "en",
  });
  const receipt = {
    items,
    warnings: [],
    notes: preview.notes,
    undoSteps: 6,
    mac: true,
  } as unknown as CardReceipt;
  return {
    items,
    summary: preview.summary,
    lines: cardViewLines(powerpointCardView(receipt, items, 1)),
  };
}

describe("the card of notes, chart and hidden-state changes", () => {
  it("lists every one of them as its own item, whatever the size of the change", () => {
    const ops: DraftOp[] = [];
    for (const slideId of ids.slice(0, 3)) {
      ops.push(notesOp(slideId, ops.length));
      for (let k = 0; k < 4; k++)
        ops.push(chartOp(slideId, ops.length, `Pipeline ${k + 1}`, 6));
      ops.push({ op: "hide_slide", index: ops.length, slideId });
    }
    const { items, summary, lines } = card(ops);
    // The short summary is the only text held to 500 characters; the list is not.
    expect(summary.length).toBeLessThanOrEqual(500);
    expect(summary.startsWith(intentSentence(LONG_INTENT))).toBe(true);
    // 3 slides × (notes + 4 charts × 6 points + hidden).
    expect(items).toHaveLength(3 * (1 + 24 + 1));
    const text = lines.join("\n");
    expect(text.length).toBeGreaterThan(500);
    expect(text).not.toMatch(/\bmore values?\b|and \d+ more/);
    for (const k of [1, 2, 3, 4])
      expect(text.match(new RegExp(`Pipeline ${k}`, "g"))).toHaveLength(3);
    expect(text.match(/2026 · Dec: 160 → 155/g)).toHaveLength(12);
    expect(text.match(/Hide in the slide show/g)).toHaveLength(3);
    // The close is whole.
    expect(lines.at(-1)).toBe(
      "To undo: click on the slide, then press ⌘Z 6 times.",
    );
  });

  it("never keeps a chart point, notes or a hidden slide behind “Show all”", () => {
    const ops = [
      notesOp(ids[0], 0),
      chartOp(ids[1], 1, "Pipeline", 6),
      { op: "hide_slide" as const, index: 2, slideId: ids[2] },
    ];
    const { items } = card(ops);
    for (const item of items) expect(mayCollapse(item)).toBe(false);
    expect(shownItems(items, false)).toEqual(items);
  });

  it("shows each changed chart point as series · category: old → new, the 4th and later too", () => {
    const { lines } = card([chartOp(ids[1], 0, "Pipeline", 4)], "Lower Q4.");
    expect(lines).toEqual(
      expect.arrayContaining([
        "  2026 · Sep: 130 → 125",
        "  2026 · Oct: 140 → 135",
        "  2026 · Nov: 150 → 145",
        "  2026 · Dec: 160 → 155",
      ]),
    );
    // An unchanged point is no item.
    expect(lines.join("\n")).not.toContain("Aug");
  });

  it("shows a change of 2 on 25 trillion", () => {
    const op = chartOp(ids[1], 0, "Pipeline", 0) as Extract<
      DraftOp,
      { op: "set_chart_data" }
    >;
    op.before.series[1].values = [2.5e13, 1, 1, 1, 1, 1];
    op.edit.series = [{ index: 1, values: [2.5e13 + 2, 1, 1, 1, 1, 1] }];
    const { items, lines } = card([op], "Correct July.");
    expect(items).toHaveLength(1);
    expect(lines).toContain("  2026 · Jul: 25000000000000 → 25000000000002");
  });

  it("gives new speaker notes with their paragraph count", () => {
    const { lines } = card([notesOp(ids[0], 0)], "New notes.");
    expect(lines).toContain(
      "Speaker notes (3 paragraphs): “Lead with the West.” → “Open with the regional pipeline and the West's lead over the plan. / / Then the outlook.”",
    );
    const one = card(
      [
        {
          op: "set_notes",
          index: 0,
          slideId: ids[0],
          old: "",
          paragraphs: ["Close with the outlook."],
        },
      ],
      "New notes.",
    );
    expect(one.lines).toContain(
      "Speaker notes (1 paragraph): “Close with the outlook.”",
    );
  });
});
