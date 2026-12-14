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
