import { i18n } from "@lingui/core";
import { beforeAll, describe, expect, it } from "vitest";

import { powerpointApprovalPreview } from "../powerpointApprovalPreview";

import type {
  DeckState,
  DraftOp,
  ValidationWarning,
} from "../powerpointChangeValidation";

beforeAll(() => i18n.loadAndActivate({ locale: "en", messages: {} }));

const ids = ["256#1", "257#2", "258#3", "259#4"];
const deck = {
  slides: ids.map((id) => ({ id, title: `Slide ${id}` })),
  layouts: new Map(),
  masters: new Map(),
  layoutCounts: new Map(),
  slideSize: null,
} as unknown as DeckState;

/** A Mac change that copies three slides: each brings the same two general warnings. */
const copied = ids.slice(0, 3);
const ops: DraftOp[] = copied.map((slideId, index) => ({
  op: "hide_slide" as const,
  index,
  slideId,
}));
const warnings: ValidationWarning[] = copied.flatMap((slideId) => [
  { kind: "copy_risk", slideId },
  { kind: "copy_links", slideId, references: null },
]);

describe("the card of a change that copies several slides", () => {
  it("groups the warnings every copied slide brings, and never cuts the copies note or the undo line", () => {
    const { preview, shown } = powerpointApprovalPreview({
      intent:
        "Hide the three backup slides from the slide show before the board meeting, as the chair asked in her note yesterday",
      ops,
      deck,
      warnings,
      undoSteps: 6,
      flags: 2,
      actions: ["powerpoint.replace_slides"],
      presentationName: "Board review",
      mac: true,
      notes: [{ kind: "copies", slides: [1, 2, 3] }],
    });
    const { summary } = preview;
    expect(summary.length).toBeLessThanOrEqual(500);
    expect(summary).toContain(
      "Slides 1, 2, 3: comments on them may not come along to the copies.",
    );
    expect(summary).not.toMatch(/Slide 2: comments on it/);
    // The close of the summary stays whole.
    expect(summary).toMatch(
      /Slides 1, 2, 3 are replaced by updated copies, as PowerPoint takes speaker notes, chart data and hidden slides only that way\. To undo: click on the slide, then press ⌘Z 6 times\.$/,
    );
    // A grouped sentence names all its warnings as shown.
    expect(shown.filter((w) => w.kind === "copy_risk")).toHaveLength(3);
  });

  it("cuts the text before the close where even the shortest summary is too long", () => {
    const { preview } = powerpointApprovalPreview({
      intent: "x".repeat(400),
      ops,
      deck,
      warnings: [
        ...warnings,
        { kind: "notes_format", slideId: ids[0] },
        { kind: "notes_format", slideId: ids[1] },
      ],
      undoSteps: 6,
      flags: 3,
      actions: ["powerpoint.replace_slides"],
      presentationName: "Board review",
      mac: true,
      notes: [
        { kind: "copies", slides: [1, 2, 3] },
        { kind: "fitted", count: 3 },
        "tidy",
      ],
    });
    expect(preview.summary.length).toBeLessThanOrEqual(500);
    expect(preview.summary).toContain(
      "Slides 1, 2, 3 are replaced by updated copies, as PowerPoint takes speaker notes, chart data and hidden slides only that way.",
    );
    expect(preview.summary).toMatch(
      /To undo: click on the slide, then press ⌘Z 6 times\.$/,
    );
  });
});

/** A chart change on `slideId` that gives `changed` points of series "2026" new values. */
const chartOp = (
  slideId: string,
  index: number,
  name: string,
  changed: number,
): DraftOp => {
  const categories = ["Q1", "Q2", "Q3", "Q4", "Q5", "Q6"];
  const before = categories.map((_, i) => 10 + 2 * i);
  return {
    op: "set_chart_data",
    index,
    slideId,
    chart: { id: "4", name },
    edit: {
      shapeId: "4",
      series: [
        {
          index: 1,
          values: before.map((value, i) => (i < changed ? value + 1 : value)),
        },
      ],
    },
    before: {
      title: null,
      categories,
      series: [
        { name: "2025", values: before.map(() => 1) },
        { name: "2026", values: before },
      ],
    },
  };
};

const notesOp = (slideId: string, index: number): DraftOp => ({
  op: "set_notes",
  index,
  slideId,
  old: "",
  paragraphs: [
    "Open with the regional pipeline and the West's lead over the plan.",
    "Then the outlook.",
  ],
});

const card = (cardOps: DraftOp[], intent: string, cardWarnings = warnings) =>
  powerpointApprovalPreview({
    intent,
    ops: cardOps,
    deck,
    warnings: cardWarnings,
    undoSteps: 6,
    flags: 1,
    actions: ["powerpoint.replace_slides"],
    presentationName: "Board review",
    mac: true,
    notes: [{ kind: "copies", slides: [1, 2, 3] }],
  }).preview.summary;

const LONG_INTENT =
  "Bring the regional pipeline slides up to date for the board, as the chair asked in her note, with the new quarter's figures, a short speaker note on each and the backup slide hidden from the slide show, keeping the layout as it is";

describe("the card names every notes, chart and hidden-state change", () => {
  it("shortens the intent, never the list of those changes", () => {
    const summary = card(
      [
        notesOp(ids[0], 0),
        chartOp(ids[1], 1, "Pipeline by region", 5),
        { op: "hide_slide", index: 2, slideId: ids[2] },
      ],
      LONG_INTENT,
    );
    expect(summary.length).toBeLessThanOrEqual(500);
    expect(summary).not.toMatch(/and \d+ more(?! value)/);
    expect(summary).toMatch(
      /speaker notes of slide 1|slide 1 the speaker notes/,
    );
    expect(summary).toContain("on slide 2 change “Pipeline by region”:");
    expect(summary).toContain("2026 · Q1: 10 → 11");
    expect(summary).toContain("hide slide 3 in the slide show");
    // The intent gave way: it is cut, not the changes.
    expect(summary).not.toContain(LONG_INTENT);
    expect(summary).toMatch(
      /To undo: click on the slide, then press ⌘Z 6 times\.$/,
    );
  });

  it("falls back to one line per slide, never to a count, where every phrase is too long", () => {
    const many: DraftOp[] = [];
    for (const slideId of ids.slice(0, 3)) {
      many.push(notesOp(slideId, many.length));
      for (let k = 0; k < 4; k++)
        many.push(
          chartOp(slideId, many.length, `Regional pipeline chart ${k + 1}`, 6),
        );
      many.push({ op: "hide_slide", index: many.length, slideId });
    }
    const summary = card(many, LONG_INTENT);
    expect(summary.length).toBeLessThanOrEqual(500);
    for (const position of [1, 2, 3])
      expect(summary).toContain(
        `slide ${position}: speaker notes, data of 4 charts, hidden in the slide show`,
      );
    expect(summary).not.toMatch(/and \d+ more/);
    expect(summary).toMatch(
      /To undo: click on the slide, then press ⌘Z 6 times\.$/,
    );
  });

  it("lists each changed chart point as series · category: old → new, a few, then a count", () => {
    const summary = card(
      [chartOp(ids[1], 0, "Pipeline by region", 5)],
      "Update Q1 to Q5.",
      [],
    );
    expect(summary).toContain(
      "on slide 2 change “Pipeline by region”: 2026 · Q1: 10 → 11, 2026 · Q2: 12 → 13, 2026 · Q3: 14 → 15, 2 more values",
    );
    // An unchanged point is not listed.
    expect(summary).not.toContain("Q6");
    const added = card(
      [
        {
          ...(chartOp(ids[1], 0, "Pipeline by region", 0) as Extract<
            DraftOp,
            { op: "set_chart_data" }
          >),
          edit: {
            shapeId: "4",
            categories: ["Q1", "Q2", "Q3", "Q4", "Q5", "Q6", "Q7"],
            series: [{ index: 1, values: [10, 12, 14, 16, 18, 20, 23.5] }],
          },
        },
      ],
      "Add Q7.",
      [],
    );
    expect(added).toContain("2026 · Q7: – → 23.5");
  });
});
