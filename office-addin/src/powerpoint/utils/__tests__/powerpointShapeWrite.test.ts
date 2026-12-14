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
import { CONTENT_LAYOUT_ID } from "../../../test/mocks/powerpoint/aurelisMaster";
import {
  BOARD,
  chatFiles,
  editDeck,
} from "../../../test/mocks/powerpoint/boardDeck";
import {
  installFakePowerPoint,
  removeFakePowerPoint,
  requirementsUpTo,
} from "../../../test/mocks/powerpoint/fakePowerPoint";
import { forgetPowerPointChangesForTests } from "../powerpointAcceptedChanges";
import {
  createPowerPointApplyExecutor,
  resetPowerPointApplyForTests,
} from "../powerpointApplyCall";
import { createPowerPointSubmissionExecutor } from "../powerpointChangeSubmission";
import { forgetLayoutAnalysesForTests } from "../powerpointLayouts";
import { powerpointReadSupport } from "../powerpointReadSupport";

import type {
  FakeDeck,
  FakeShape,
} from "../../../test/mocks/powerpoint/fakePowerPoint";
import type { PowerPointApplyResult } from "../powerpointChangeWrite";
import type { FileDownloader } from "../powerpointGeneratedFile";
import type { ClientToolExecutionResult } from "@erato/frontend/library";

vi.mock("@erato/frontend/library", async () => {
  const mock = await import("../../../test/helpers/eratoLibraryMock");
  return mock.createEratoLibraryMock({});
});

const MAC = powerpointReadSupport(requirementsUpTo("1.10"), {
  platform: "Mac",
  fileApi: true,
});
const URL_NOW = "https://files.example/board.pptx";
const S2 = BOARD[1];

beforeAll(() => i18n.loadAndActivate({ locale: "en", messages: {} }));
beforeEach(() => {
  forgetPowerPointChangesForTests();
  forgetLayoutAnalysesForTests();
  resetPowerPointApplyForTests();
  globalThis.localStorage.clear();
});
afterEach(() => removeFakePowerPoint());

async function stageAndApply(
  deck: FakeDeck,
  changes: unknown[],
  between: () => void = () => {},
  download?: FileDownloader,
) {
  const host = installFakePowerPoint(deck);
  const submit = createPowerPointSubmissionExecutor({
    support: MAC,
    readEnabled: () => true,
    ...(download ? { download } : {}),
    presentationName: () => "Board review",
    identity: () => URL_NOW,
    mac: () => true,
  });
  const staged = await submit(
    { intent: "Fix the revenue slide", changes, more_changes: null },
    { toolCallId: "call-1", messageId: "m1", chatId: "c1" },
  );
  expect(staged).toMatchObject({ ok: true });
  between();
  const apply = createPowerPointApplyExecutor({
    readEnabled: () => true,
    identity: () => URL_NOW,
  });
  const answer: ClientToolExecutionResult = await apply(
    { proposal_call_id: "call-1", draft_id: "call-1", confirmation: null },
    { toolCallId: "call-1.apply", messageId: "m1", chatId: "c1" },
  );
  expect(answer.ok).toBe(true);
  return {
    host,
    receipt: (
      staged as {
        result: { undo_steps: number; approval_preview: { summary: string } };
      }
    ).result,
    result: (answer as { result: PowerPointApplyResult }).result,
  };
}

const shape = (deck: FakeDeck, id: string) =>
  deck.slides[1].shapes.find((item) => item.id === id)!;
const replace = (
  shapeId: string,
  find: string,
  text: string,
  occurrence: number | null = null,
) => ({
  op: "replace_text",
  slideId: S2,
  shapeId,
  find,
  replace: text,
  occurrence,
});

describe("powerpoint_apply_changes: text and shape operations", () => {
  it("writes every edit of one shape on the text before the change, in one undo step", async () => {
    const deck = editDeck();
    const { host, receipt, result } = await stageAndApply(deck, [
      replace("4", "Growth", "Strong growth"),
      replace("4", "regions", "markets"),
      {
        op: "set_paragraph",
        slideId: S2,
        shapeId: "4",
        paragraph: 2,
        old: "Asia flat",
        text: "Asia up 2 %",
      },
      replace("2", "Revnue", "Revenue"),
    ]);
    expect(shape(deck, "4").text).toBe(
      "Strong growth in all markets\rEurope up 12 %\vdriven by services\rAsia up 2 %",
    );
    expect(shape(deck, "2").text).toBe("Revenue by region");
    expect(host.writeSyncs).toEqual([["text", "text", "text", "text"]]);
    expect(result).toMatchObject({
      status: "applied",
      verified: true,
      undo_steps: 1,
      needs_follow_up: false,
      left_out: [],
      changed: [
        "slide 2: text of “Content Placeholder 3”",
        "slide 2: text of “Title 1”",
      ],
    });
    expect(receipt.undo_steps).toBe(1);
    expect(result.slides).toEqual([
      {
        id: S2,
        position: 2,
        change: "edited",
        layout: "Title, subline and content",
        checks: {
          titlePlaceholder: true,
          collisions: [],
          offSlide: [],
          emptyPlaceholders: [],
          fitUnchecked: ["Content Placeholder 3", "Title 1"],
          overlaps: [],
        },
      },
    ]);
  });

  it("takes offsets from raw text with \\r\\n breaks", async () => {
    const deck = editDeck();
    deck.slides[1].shapes.push({
      id: "20",
      name: "Windows text",
      type: "TextBox",
      text: "First line\r\nSecond line",
    });
    const { result } = await stageAndApply(deck, [
      replace("20", "Second", "Next"),
      {
        op: "set_paragraph",
        slideId: S2,
        shapeId: "20",
        paragraph: 0,
        old: "First line",
        text: "Opening line",
      },
    ]);
    expect(shape(deck, "20").text).toBe("Opening line\r\nNext line");
    expect(result).toMatchObject({ status: "applied", verified: true });
  });

  it("re-sets only grow-to-fit boxes, last, and reports what grew or went unchecked", async () => {
    const deck = editDeck();
    const { host, result } = await stageAndApply(deck, [
      replace("5", "internal figures", "internal figures, audited in October"),
      replace("6", "stable", "stable across all regions"),
      {
        op: "fill_placeholder",
        slideId: S2,
        shapeId: "3",
        paragraphs: ["In euros"],
      },
    ]);
    expect(host.autoSizeSets).toEqual([
      { shapeId: "5", value: "AutoSizeShapeToFitText" },
    ]);
    expect(host.writeSyncs).toEqual([["text", "text", "text", "autosize"]]);
    expect(shape(deck, "5").height).toBe(60);
    expect(result).toMatchObject({
      status: "applied",
      verified: true,
      needs_follow_up: true,
      undo_steps: 1,
    });
    expect(result.slides?.[0].checks).toEqual({
      titlePlaceholder: true,
      collisions: [
        { shape: "Source note", kind: "slideNumber", areaPt2: 400 },
        { shape: "Source note", kind: "footer", areaPt2: 3000 },
        { shape: "Source note", kind: "line", areaPt2: 48 },
      ],
      offSlide: [],
      emptyPlaceholders: [],
      fitUnchecked: ["Callout", "Subline 2"],
      overlaps: [],
    });
  });

  it("places a shape and changes table cells in the same final batch", async () => {
    const deck = editDeck();
    const { host, receipt, result } = await stageAndApply(deck, [
      {
        op: "place_shape",
        slideId: S2,
        shapeId: "11",
        left: null,
        top: null,
        width: null,
        height: null,
        relativeTo: "7",
        x: "left",
        y: "top",
        gap: null,
      },
      {
        op: "edit_table",
        slideId: S2,
        shapeId: "7",
        cells: [
          { row: 1, column: 1, old: "12 %", text: "13 %" },
          { row: 2, column: 1, old: "0 %", text: "1 %" },
        ],
      },
    ]);
    expect(host.writeSyncs).toEqual([["box", "box", "cell", "cell"]]);
    expect(shape(deck, "11")).toMatchObject({ left: 520, top: 130 });
    expect(shape(deck, "7").table?.[1][1]).toBe("13 %");
    expect(result).toMatchObject({
      status: "applied",
      verified: true,
      undo_steps: receipt.undo_steps,
      // The card announced the overlap with the table.
      needs_follow_up: false,
      changed: [
        "slide 2: “Picture Placeholder 4” placed",
        "slide 2: 2 cells of “Region table”",
      ],
    });
    expect(result.slides?.[0].checks?.overlaps).toEqual([
      { shape: "Picture Placeholder 4", with: "Region table", areaPt2: 6400 },
    ]);
  });

  it("writes nothing when the text or a box changed since the check", async () => {
    const deck = editDeck();
    const { host, result } = await stageAndApply(
      deck,
      [
        replace("2", "Revnue", "Revenue"),
        {
          op: "place_shape",
          slideId: S2,
          shapeId: "6",
          left: 540,
          top: null,
          width: null,
          height: null,
          relativeTo: null,
          x: null,
          y: null,
          gap: null,
        },
      ],
      () => {
        shape(deck, "2").text = "Revnue by country";
        shape(deck, "6").left = 600;
      },
    );
    expect(result).toEqual({
      status: "stale",
      reason: "deck_changed",
      left_out: [
        "slide 2: “Title 1” changed since the check",
        "slide 2: “Callout” changed since the check",
      ],
    });
    expect(host.writeSyncs).toEqual([]);
  });

  it("reads back after a first write sync that failed, and reports failed when nothing landed", async () => {
    const deck = editDeck({ failWrite: "text" });
    const { result } = await stageAndApply(deck, [
      replace("2", "Revnue", "Revenue"),
    ]);
    expect(result).toMatchObject({
      status: "failed",
      reason: "host_error:final",
      undo_steps: 0,
      needs_follow_up: true,
      changed: [],
      left_out: ["slide 2: text of “Title 1” not as intended"],
    });
    expect(shape(deck, "2").text).toBe("Revnue by region");
  });

  it("counts a final batch that failed after its text writes as an undo step", async () => {
    const deck = editDeck({ failWrite: "autosize" });
    const { host, result } = await stageAndApply(deck, [
      replace("5", "internal figures", "internal figures, audited in October"),
    ]);
    expect(host.writeSyncs).toEqual([["text"]]);
    expect(shape(deck, "5")).toMatchObject({
      text: "Source: internal figures, audited in October",
      height: 20,
    });
    expect(result).toMatchObject({
      status: "partial",
      reason: "host_error:final",
      undo_steps: 1,
      changed: ["slide 2: text of “Source note”"],
      left_out: [],
    });
    expect(result.slides?.[0].checks?.fitUnchecked).toEqual(["Source note"]);
  });

  it("counts every sync that changed the deck when a cell write fails after inserts and text", async () => {
    const files = chatFiles({ f: { titles: ["Backlog"] } });
    const deck = editDeck({
      insertedSlides: files.insertedSlides,
      failWrite: "cell",
    });
    const { host, receipt, result } = await stageAndApply(
      deck,
      [
        {
          op: "insert_slides",
          fileId: "f",
          afterSlideId: BOARD[0],
          applyLayoutId: CONTENT_LAYOUT_ID,
        },
        replace("2", "Revnue", "Revenue"),
        {
          op: "edit_table",
          slideId: S2,
          shapeId: "7",
          cells: [{ row: 1, column: 1, old: "12 %", text: "13 %" }],
        },
      ],
      () => {},
      files.download,
    );
    expect(host.writeSyncs).toEqual([
      ["insert"],
      ["applyLayout"],
      ["shapeDelete", "text"],
    ]);
    expect(receipt.undo_steps).toBe(3);
    expect(result).toMatchObject({
      status: "partial",
      reason: "host_error:final",
      undo_steps: 3,
      left_out: ["slide 3: cell (1, 1) of “Region table” not as intended"],
    });
  });

  it("names every overlap on the card, so the user approved each knowingly and none asks for a follow-up", async () => {
    const long = "a much longer wording that runs on and on";
    const { receipt, result } = await stageAndApply(editDeck(), [
      {
        op: "place_shape",
        slideId: S2,
        shapeId: "6",
        left: null,
        top: null,
        width: null,
        height: null,
        relativeTo: "slide",
        x: "right",
        y: "bottom",
        gap: null,
      },
      {
        op: "place_shape",
        slideId: S2,
        shapeId: "11",
        left: null,
        top: null,
        width: null,
        height: null,
        relativeTo: "7",
        x: "left",
        y: "top",
        gap: null,
      },
      replace("2", "Revnue by region", long),
      replace("4", "Asia flat", long),
      replace("4", "all regions", long),
      replace("6", "Margins stable", long),
    ]);
    const card = cardText(receipt);
    expect(card).toContain(
      "Text “Margins stable”: will reach into an area the layout keeps clear.",
    );
    expect(card).toContain(
      "Empty placeholder: will overlap Table “Region table”.",
    );
    expect(card).not.toMatch(/more warnings?/);
    expect(result).toMatchObject({ status: "applied", needs_follow_up: false });
    expect(result.slides?.[0].checks).toMatchObject({
      collisions: [{ shape: "Callout", kind: "picture" }],
      overlaps: [{ shape: "Picture Placeholder 4", with: "Region table" }],
    });
  });

  it("writes nothing when the shape a box was placed against moved since the check", async () => {
    const deck = editDeck();
    const { host, result } = await stageAndApply(
      deck,
      [
        {
          op: "place_shape",
          slideId: S2,
          shapeId: "11",
          left: null,
          top: null,
          width: null,
          height: null,
          relativeTo: "7",
          x: "left",
          y: "below",
          gap: null,
        },
      ],
      () => {
        shape(deck, "7").top = 150;
      },
    );
    expect(result).toEqual({
      status: "stale",
      reason: "deck_changed",
      left_out: ["slide 2: “Region table” changed since the check"],
    });
    expect(host.writeSyncs).toEqual([]);
  });

  it("flags an emptied title and a box that grew off the slide", async () => {
    const deck = editDeck();
    const low: FakeShape = {
      id: "20",
      name: "Footnote",
      type: "TextBox",
      text: "Short",
      autoSize: "AutoSizeShapeToFitText",
      fitHeight: (text) => (text.length > 30 ? 120 : 20),
      left: 480,
      top: 440,
      width: 200,
      height: 20,
    };
    deck.slides[1].shapes.push(low);
    const { result } = await stageAndApply(deck, [
      replace("2", "Revnue by region", ""),
      replace("20", "Short", "A much longer footnote than before"),
    ]);
    expect(result).toMatchObject({ status: "applied", needs_follow_up: true });
    expect(result.slides?.[0].checks).toMatchObject({
      offSlide: [{ shape: "Footnote", byPt: { bottom: 20 } }],
      emptyPlaceholders: [
        { id: "2", key: null, name: "Title 1", type: "Title" },
      ],
    });
  });
});
