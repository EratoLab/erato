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
  installFakePowerPoint,
  removeFakePowerPoint,
  requirementsUpTo,
} from "../../../test/mocks/powerpoint/fakePowerPoint";
import {
  forgetPowerPointChangesForTests,
  powerpointAcceptedChange,
} from "../powerpointAcceptedChanges";
import { createPowerPointSubmissionExecutor } from "../powerpointChangeSubmission";
import { POWERPOINT_CHANGE_ACTIONS } from "../powerpointChanges";
import { forgetLayoutAnalysesForTests } from "../powerpointLayouts";
import { powerpointReadSupport } from "../powerpointReadSupport";

import type { FakeDeck } from "../../../test/mocks/powerpoint/fakePowerPoint";
import type { PowerPointChangeIssue } from "../powerpointChanges";
import type { ClientToolExecutionResult } from "@erato/frontend/library";

vi.mock("@erato/frontend/library", async () => {
  const mock = await import("../../../test/helpers/eratoLibraryMock");
  return mock.createEratoLibraryMock({});
});

const MAC = powerpointReadSupport(requirementsUpTo("1.10"), {
  platform: "Mac",
  fileApi: true,
});
const [S1, S2] = BOARD;

beforeAll(() => i18n.loadAndActivate({ locale: "en", messages: {} }));
beforeEach(() => {
  forgetPowerPointChangesForTests();
  forgetLayoutAnalysesForTests();
});
afterEach(() => removeFakePowerPoint());

let calls = 0;
async function submit(
  changes: unknown[],
  deck: FakeDeck = editDeck(),
  intent = "Fix the revenue slide",
): Promise<ClientToolExecutionResult> {
  installFakePowerPoint(deck);
  const executor = createPowerPointSubmissionExecutor({
    support: MAC,
    readEnabled: () => true,
    presentationName: () => "Board review",
    identity: () => "https://files.example/board.pptx",
    mac: () => false,
  });
  calls += 1;
  return executor(
    { intent, changes, more_changes: null },
    { toolCallId: `call-${calls}`, messageId: "m1", chatId: "c1" },
  );
}

const receipt = (answer: ClientToolExecutionResult) => {
  expect(answer).toMatchObject({ ok: true });
  return (
    answer as {
      result: {
        undo_steps: number;
        warnings: string[];
        approval_preview: { summary: string; actions: string[] };
      };
    }
  ).result;
};
const issues = (answer: ClientToolExecutionResult) => {
  expect(answer.ok).toBe(false);
  return (answer as { validationErrors: PowerPointChangeIssue[] })
    .validationErrors;
};
const codes = (answer: ClientToolExecutionResult) =>
  issues(answer).map(({ path, code }) => [path, code]);

const replace = (
  shapeId: string,
  find: string,
  replaceWith: string,
  occurrence: number | null = null,
) => ({
  op: "replace_text",
  slideId: S2,
  shapeId,
  find,
  replace: replaceWith,
  occurrence,
});
const paragraph = (
  shapeId: string,
  index: number,
  old: string,
  text: string,
) => ({
  op: "set_paragraph",
  slideId: S2,
  shapeId,
  paragraph: index,
  old,
  text,
});
const place = (shapeId: string, fields: Record<string, unknown>) => ({
  op: "place_shape",
  slideId: S2,
  shapeId,
  left: null,
  top: null,
  width: null,
  height: null,
  relativeTo: null,
  x: null,
  y: null,
  gap: null,
  ...fields,
});
const cells = (
  shapeId: string,
  list: { row: number; column: number; old: string; text: string }[],
) => ({ op: "edit_table", slideId: S2, shapeId, cells: list });

describe("powerpoint_submit_changes: text and shape operations", () => {
  it("accepts one of each and describes them on the card", async () => {
    const result = receipt(
      await submit([
        replace("2", "Revnue", "Revenue"),
        paragraph("4", 2, "Asia flat", "Asia up 2 %"),
        {
          op: "fill_placeholder",
          slideId: S2,
          shapeId: "3",
          paragraphs: ["In euros", "unaudited"],
        },
        place("6", { left: 540, top: 90 }),
        cells("7", [{ row: 1, column: 1, old: "12 %", text: "13 %" }]),
      ]),
    );
    expect(result.undo_steps).toBe(1);
    expect(result.warnings).toEqual([]);
    expect(result.approval_preview.actions).toEqual([
      POWERPOINT_CHANGE_ACTIONS.change,
    ]);
    expect(cardText(result)).toBe(
      [
        "Fix the revenue slide.",
        "5 changes on 1 slide.",
        "Slide 2",
        "Title",
        "  “Revnue” → “Revenue”",
        "Text “Growth in all regions / Europe up…”",
        "  “Asia flat” → “Asia up 2 %”",
        // The slide's other empty placeholder looks alike: numbered by their place on the slide.
        "Empty placeholder (1 of 2)",
        "  Fill in “In euros / unaudited”",
        "Text “Margins stable”",
        "  Move",
        "Table “Region | Q3”",
        "  Europe · Q3: “12 %” → “13 %”",
        "To undo: click on the slide, then press Ctrl+Z once.",
      ].join("\n"),
    );
    const draft = powerpointAcceptedChange(`call-${calls}`)!;
    expect(draft.ops.map((op) => op.op)).toEqual([
      "replace_text",
      "set_paragraph",
      "fill_placeholder",
      "place_shape",
      "edit_table",
    ]);
    expect(draft.ops[1]).toMatchObject({ start: 56, length: 9 });
    expect(draft.ops[2]).toMatchObject({ text: "In euros\nunaudited" });
    // The 11 top-level shapes and the legend's text inside its group.
    expect(draft.editedSlides.get(S2)?.shapes).toHaveLength(12);
  });

  it("refuses unknown, ambiguous and missing text, and counts occurrences from 1", async () => {
    const answer = await submit([
      replace("4", "Revenue", "Sales"),
      replace("4", "s", "S"),
      replace("4", "in", "In", 3),
      replace("4", "regions", "markets", 1),
      replace("99", "x", "y"),
    ]);
    expect(codes(answer)).toEqual([
      ["/changes/0/find", "text_not_found"],
      ["/changes/1/find", "text_ambiguous"],
      ["/changes/2/occurrence", "text_not_found"],
      ["/changes/4/shapeId", "shape_not_found"],
    ]);
    expect(issues(answer)[1].message).toContain("give occurrence (1 to");
    expect(
      (answer as { submissionFeedback: unknown }).submissionFeedback,
    ).toEqual({ terminal: false, recovery: "read_current_context" });
  });

  it("refuses text past the read's cut, after an emoji, or that reads back otherwise", async () => {
    const deck = editDeck();
    const shapes = deck.slides[1].shapes;
    shapes.push(
      {
        id: "20",
        name: "Long text",
        type: "TextBox",
        text: `${"a".repeat(4100)} tail`,
      },
      { id: "21", name: "Emoji", type: "TextBox", text: "📈 Growth" },
      {
        id: "22",
        name: "Drift",
        type: "TextBox",
        text: "Margins up",
        rangeDrift: 2,
      },
    );
    expect(
      codes(
        await submit(
          [
            replace("20", "tail", "end"),
            replace("21", "Growth", "Gain"),
            replace("22", "Margins", "Costs"),
          ],
          deck,
        ),
      ),
    ).toEqual([
      ["/changes/0/find", "past_read_cut"],
      ["/changes/1/find", "unsupported_text"],
      ["/changes/2/find", "unsupported_text"],
    ]);
  });

  it("warns when the changed text has mixed formatting or a link", async () => {
    const result = receipt(
      await submit([
        replace("4", "Growth in", "Growth across"),
        replace("4", "Europe", "EMEA"),
      ]),
    );
    expect(result.warnings).toEqual([
      "Slide 2: the mixed formatting in the changed text of the text “Growth in all regions / Europe up…” becomes one style.",
      "Slide 2: the link on the changed text of the text “Growth in all regions / Europe up…” is removed.",
    ]);
    expect(cardText(result)).toContain(
      "Text “Growth in all regions / Europe up…”: the mixed formatting in the changed text becomes one style.",
    );
  });

  it("counts paragraphs on the raw text and names the index old belongs to", async () => {
    const accepted = receipt(
      await submit([
        paragraph(
          "4",
          1,
          "Europe up 12 %\ndriven by services",
          "Europe up 14 %",
        ),
      ]),
    );
    expect(accepted.warnings).toEqual([
      "Slide 2: the line break in the rewritten paragraph of the text “Growth in all regions / Europe up…” goes.",
      "Slide 2: the link on the changed text of the text “Growth in all regions / Europe up…” is removed.",
    ]);

    const deck = editDeck();
    deck.slides[1].shapes.push({
      id: "20",
      name: "Gaps",
      type: "TextBox",
      text: "Intro\r\rOutro",
    });
    const answer = await submit(
      [
        paragraph("4", 0, "Asia flat", "x"),
        paragraph("4", 2, "driven by services", "x"),
        paragraph("4", 5, "Asia flat", "x"),
        paragraph("20", 1, "", "Middle"),
      ],
      deck,
    );
    expect(codes(answer)).toEqual([
      ["/changes/0/old", "paragraph_mismatch"],
      ["/changes/1/old", "paragraph_mismatch"],
      ["/changes/2/paragraph", "paragraph_out_of_range"],
      ["/changes/3/paragraph", "empty_paragraph"],
    ]);
    const messages = issues(answer).map(({ message }) => message);
    expect(messages[0]).toBe(
      "Paragraph 0 of shape 4 does not hold this text. It is paragraph 2.",
    );
    expect(messages[1]).toContain("It is one line of paragraph 1");
    expect(messages[2]).toContain(
      "has 3 paragraphs, counted from 0. It is paragraph 2.",
    );
    expect(messages[3]).toContain("leave this operation out");
  });

  it("names every paragraph and line that holds old, never just the first", async () => {
    const deck = editDeck();
    deck.slides[1].shapes.push(
      {
        id: "20",
        name: "Status",
        type: "TextBox",
        text: "Owner: Kim\rTBD\rBudget\rTBD",
      },
      {
        id: "21",
        name: "Plan",
        type: "TextBox",
        text: "Budget\vTBD\rTimeline\rTBD",
      },
    );
    const answer = await submit(
      [paragraph("20", 4, "TBD", "Done"), paragraph("21", 1, "TBD", "Done")],
      deck,
    );
    expect(codes(answer)).toEqual([
      ["/changes/0/paragraph", "paragraph_out_of_range"],
      ["/changes/1/old", "paragraph_mismatch"],
    ]);
    const [outOfRange, mismatch] = issues(answer).map(({ message }) => message);
    expect(outOfRange).toContain(
      "This text is in several places (paragraph 1, paragraph 3, counted from 0)",
    );
    expect(mismatch).toContain(
      "(paragraph 2, a line of paragraph 0, counted from 0)",
    );
    expect(outOfRange).not.toContain("It is paragraph");
  });

  it("shows every change, the deleted slide and every warning, with no “and N more”", async () => {
    const long = "a much longer wording that runs on and on";
    const result = receipt(
      await submit(
        [
          replace("2", "Revnue by region", long),
          replace("6", "Margins stable", long),
          replace("4", "Asia flat", long),
          replace("4", "all regions", long),
          place("11", { relativeTo: "7", x: "left", y: "top" }),
          { op: "delete_slide", slideId: BOARD[3] },
        ],
        editDeck(),
        "Tighten the wording on the revenue slide, move the picture next to the table and drop the outlook slide, which the board no longer needs at all",
      ),
    );
    const card = cardText(result);
    expect(card).toContain("Slide 4\nDelete this slide (“Outlook”)");
    expect(card).not.toMatch(/and \d+ more/);
    expect(
      card.match(/→ “a much longer wording that runs on and on”/g),
    ).toHaveLength(4);
    expect(card).toContain(
      "Empty placeholder: will overlap Table “Region table”.",
    );
  });

  it("fills only an empty placeholder that takes text", async () => {
    const fill = (shapeId: string) => ({
      op: "fill_placeholder",
      slideId: S2,
      shapeId,
      paragraphs: ["x"],
    });
    expect(codes(await submit([fill("2"), fill("11"), fill("6")]))).toEqual([
      ["/changes/0/shapeId", "not_empty"],
      ["/changes/1/shapeId", "takes_no_text"],
      ["/changes/2/shapeId", "invalid"],
    ]);
  });

  it("computes boxes relative to the slide and to a shape, and warns of new overlaps", async () => {
    const result = receipt(
      await submit([
        place("6", { relativeTo: "slide", x: "right", y: "bottom" }),
        place("10", { relativeTo: "2", x: "left", y: "below", gap: 8 }),
        place("11", { relativeTo: "7", x: "left", y: "top" }),
      ]),
    );
    const [corner, divider] = powerpointAcceptedChange(`call-${calls}`)!.ops;
    expect(corner).toMatchObject({
      box: { left: 748, top: 498, width: 200, height: 30 },
      write: { left: 748, top: 498 },
    });
    expect(divider).toMatchObject({
      box: { left: 60, top: 82, width: 400, height: 0 },
      write: { left: 60, top: 82 },
    });
    expect(result.warnings).toEqual([
      "Slide 2: the text “Margins stable” will reach into the layout's picture area.",
      "Slide 2: an empty placeholder will overlap the table “Region table”.",
    ]);
    expect(cardText(result)).toContain(
      [
        "Text “Margins stable”: will reach into an area the layout keeps clear.",
        "Empty placeholder: will overlap Table “Region table”.",
      ].join("\n"),
    );
  });

  it("refuses boxes off the slide, resized lines and mixed placement", async () => {
    const answer = await submit([
      place("6", { left: 900 }),
      place("9", { left: 10 }),
      place("10", { width: 200 }),
      place("6", { left: 10, relativeTo: "slide", x: "left" }),
      place("5", { relativeTo: "99", x: "left" }),
    ]);
    expect(codes(answer)).toEqual([
      ["/changes/0", "box_off_slide"],
      ["/changes/2/width", "not_resizable"],
      ["/changes/3/left", "invalid"],
      ["/changes/4/relativeTo", "shape_not_found"],
    ]);
  });

  it("does not write the height of a grow-to-fit box", async () => {
    const result = receipt(
      await submit([place("5", { width: 300, height: 80 })]),
    );
    expect(powerpointAcceptedChange(`call-${calls}`)!.ops[0]).toMatchObject({
      write: { width: 300 },
      box: { height: 20 },
    });
    expect(result.warnings).toEqual([
      "Slide 2: PowerPoint sets the height of the text “Source: internal figures” from its text, so the height is not written.",
    ]);
    expect(cardText(result)).toContain(
      [
        "Text “Source: internal figures”",
        "  Resize",
        "Text “Source: internal figures”: PowerPoint sets its height from its text.",
      ].join("\n"),
    );
  });

  it.each([false, true])(
    "changes the text of a shape inside a group but places only the group (nested lookup %s)",
    async (nestedLookup) => {
      const answer = await submit(
        [
          paragraph("81", 0, "Legend", "Key"),
          {
            op: "fill_placeholder",
            slideId: S2,
            shapeId: "81",
            paragraphs: ["Key"],
          },
          place("81", { left: 10 }),
          cells("81", [{ row: 0, column: 0, old: "", text: "x" }]),
        ],
        editDeck({ nestedLookup }),
      );
      expect(codes(answer)).toEqual([
        ["/changes/1/shapeId", "in_group"],
        ["/changes/2/shapeId", "in_group"],
        ["/changes/3/shapeId", "invalid"],
      ]);
      expect(issues(answer)[1].message).toContain("move, resize");
      const accepted = receipt(
        await submit(
          [replace("81", "Legend", "Key")],
          editDeck({ nestedLookup }),
        ),
      );
      expect(cardText(accepted)).toContain(
        "Slide 2\nText “Legend”\n  “Legend” → “Key”",
      );
    },
  );

  it("checks table cells: old text, range and merges, and takes cells of several paragraphs", async () => {
    const answer = await submit([
      cells("7", [
        { row: 0, column: 0, old: "Area", text: "Region" },
        { row: 9, column: 0, old: "", text: "x" },
        { row: 4, column: 1, old: "", text: "x" },
        { row: 3, column: 0, old: "Total\nall", text: "Total" },
        { row: 1, column: 1, old: "12 %", text: "13 %" },
        { row: 1, column: 1, old: "12 %", text: "14 %" },
      ]),
      cells("6", [{ row: 0, column: 0, old: "", text: "x" }]),
    ]);
    expect(codes(answer)).toEqual([
      ["/changes/0/cells/0/old", "cell_mismatch"],
      ["/changes/0/cells/1/row", "cell_out_of_range"],
      ["/changes/0/cells/2", "cell_merged"],
      ["/changes/0/cells/5", "invalid"],
      ["/changes/1/shapeId", "invalid"],
    ]);
    const accepted = receipt(
      await submit([
        cells("12", [{ row: 0, column: 1, old: "Actual", text: "Forecast" }]),
      ]),
    );
    expect(cardText(accepted)).toContain(
      "Table “Plan | Actual”\n  row 1 · column 2: “Actual” → “Forecast”",
    );
  });

  it("shows a table edit cell by cell, old → new, in full", async () => {
    const summary = async (list: Parameters<typeof cells>[1]) =>
      cardText(receipt(await submit([cells("12", list)])));
    expect(
      await summary([
        {
          row: 0,
          column: 1,
          old: "Actual",
          text: "Budget agreed for the second half",
        },
      ]),
    ).toContain(
      "row 1 · column 2: “Actual” → “Budget agreed for the second half”",
    );
    expect(
      await summary([
        {
          row: 0,
          column: 1,
          old: "Actual",
          text: "Budget agreed for the second half, pending review",
        },
      ]),
    ).toContain(
      "row 1 · column 2: “Actual” → “Budget agreed for the second half, pending review”",
    );
    expect(
      await summary([{ row: 0, column: 1, old: "Actual", text: "" }]),
    ).toContain("row 1 · column 2: empty “Actual”");
    expect(
      await summary([{ row: 0, column: 1, old: "Actual", text: "  " }]),
    ).toContain("row 1 · column 2: empty “Actual”");
    expect(
      await summary([
        { row: 0, column: 0, old: "Plan", text: "" },
        { row: 0, column: 1, old: "Actual", text: "Budget" },
      ]),
    ).toContain(
      [
        "  row 1 · column 1: empty “Plan”",
        "  row 1 · column 2: “Actual” → “Budget”",
      ].join("\n"),
    );
  });

  it("refuses two operations on one text range, a shape placed twice and edits on a deleted slide", async () => {
    const answer = await submit([
      replace("4", "Europe", "EMEA"),
      paragraph("4", 1, "Europe up 12 %\ndriven by services", "EMEA up"),
      place("6", { left: 540 }),
      place("6", { top: 90 }),
      { op: "delete_slide", slideId: S1 },
      {
        op: "replace_text",
        slideId: S1,
        shapeId: "2",
        find: "Board",
        replace: "Supervisory board",
        occurrence: null,
      },
    ]);
    expect(codes(answer)).toEqual([
      ["/changes/5", "conflict"],
      ["/changes/1", "conflict"],
      ["/changes/3", "conflict"],
    ]);
  });
});
