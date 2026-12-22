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
import {
  BOARD,
  boardDeck,
  chatFiles,
} from "../../../test/mocks/powerpoint/boardDeck";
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

const [S1, S2, S3, S4] = BOARD;

beforeAll(() => i18n.loadAndActivate({ locale: "en", messages: {} }));
beforeEach(() => {
  forgetPowerPointChangesForTests();
  forgetLayoutAnalysesForTests();
  resetPowerPointApplyForTests();
  globalThis.localStorage.clear();
});
afterEach(() => removeFakePowerPoint());

/** A Uint8Array of this realm, as the fake host checks for one. */
const bytesOf = (text: string) =>
  Uint8Array.from(text, (char) => char.charCodeAt(0));

/**
 * The board deck with an agenda on slide 1 and a reference on slide 2; each slide exports as
 * its id, and an insert of an export adds a copy of that slide.
 */
function agendaDeck(): FakeDeck {
  const deck = boardDeck();
  deck.slides[0].shapes.push({
    id: "20",
    name: "Agenda",
    type: "TextBox",
    text: "1. Revenue\rOrder intake\rOutlook",
    paragraphs: [{ level: 1 }, { level: 1 }, { level: 2 }],
    left: 60,
    top: 120,
    width: 400,
    height: 200,
  });
  deck.slides[1].shapes.push({
    id: "21",
    name: "Note",
    type: "TextBox",
    text: "Details: see slide 4",
    left: 60,
    top: 480,
    width: 400,
    height: 20,
  });
  deck.slideExports = Object.fromEntries(
    deck.slides.map((slide) => [slide.id, bytesOf(slide.id)]),
  );
  deck.insertedSlides = (base64: string) => {
    const source = deck.slides.find((slide) => slide.id === atob(base64))!;
    return [
      { ...source, shapes: source.shapes.map((shape) => ({ ...shape })) },
    ];
  };
  return deck;
}

describe("duplicate_slide", () => {
  it("copies slides from their exports, after a slide or right after themselves", async () => {
    const deck = agendaDeck();
    const { host, receipt, result } = await stageAndApply(deck, [
      { op: "duplicate_slide", slideId: S2, afterSlideId: S4 },
      { op: "duplicate_slide", slideId: S3, afterSlideId: null },
    ]);
    expect(cardText(receipt)).toContain(
      [
        "Slide 2",
        "Copy this slide (“Revenue”) after slide 4",
        "Slide 3",
        "Copy this slide (“Order intake”) right after it",
        // Both copies share the warning: said once, for both.
        "The copies of slides 2, 3 may lack their speaker notes and comments.",
      ].join("\n"),
    );
    expect(receipt.undo_steps).toBe(2);
    expect(receipt.warnings).toEqual([
      "Slide 2: the copy may lack the slide's speaker notes and comments.",
      "Slide 3: the copy may lack the slide's speaker notes and comments.",
    ]);
    expect(host.exports).toBe(2);
    expect(host.inserts.map((insert) => insert.options)).toEqual([
      { formatting: "UseDestinationTheme", targetSlideId: S4 },
      { formatting: "UseDestinationTheme", targetSlideId: S3 },
    ]);
    expect(deck.slides.map((slide) => slide.shapes[0].text)).toEqual([
      "Board review",
      "Revenue",
      "Order intake",
      "Order intake",
      "Outlook",
      "Revenue",
    ]);
    expect(result).toMatchObject({
      status: "applied",
      verified: true,
      undo_steps: 2,
      changed: [
        "slide 6 (new): copy of slide 2",
        "slide 4 (new): copy of slide 3",
      ],
    });
    expect(result.slides?.map((slide) => slide.change)).toEqual([
      "duplicated",
      "duplicated",
    ]);
    expect(result.dependents).toEqual([
      {
        slide: 2,
        shape: "the text “Details: see slide 4”",
        label: { kind: "text", text: "Details: see slide 4" },
        shapeId: "21",
        kind: "reference",
        text: "slide 4",
        why: "names slide 4, which is now slide 5",
      },
    ]);
  });

  it("refuses a copy of a slide the same call deletes", async () => {
    const { answer } = await submitChange(agendaDeck(), [
      { op: "duplicate_slide", slideId: S2, afterSlideId: S4 },
      { op: "delete_slide", slideId: S2 },
    ]);
    expect(issueCodes(answer)).toEqual([["/changes/1", "conflict"]]);
  });

  it("refuses a copy of a slide the same call edits, which the copy would lack", async () => {
    const { answer } = await submitChange(agendaDeck(), [
      {
        op: "replace_text",
        slideId: S3,
        shapeId: "2",
        find: "Order intake",
        replace: "Orders",
        occurrence: null,
      },
      { op: "duplicate_slide", slideId: S3, afterSlideId: S4 },
    ]);
    expect(issueCodes(answer)).toEqual([["/changes/1", "conflict"]]);
    expect(
      (answer as { validationErrors: { message: string }[] })
        .validationErrors[0].message,
    ).toContain("copy the slide in a call of its own");
  });
});

describe("reorder_paragraphs", () => {
  it("rewrites the moved paragraphs, takes their levels along and reads both back", async () => {
    const deck = agendaDeck();
    const { host, receipt, result } = await stageAndApply(deck, [
      {
        op: "reorder_paragraphs",
        slideId: S1,
        shapeId: "20",
        order: [2, 0, 1],
      },
    ]);
    expect(cardText(receipt)).toContain(
      [
        "Text “1. Revenue / Order intake / Outlook”",
        "  Paragraphs in a new order: “Outlook”, “1. Revenue”, “Order intake”",
      ].join("\n"),
    );
    expect(host.writeSyncs).toEqual([
      ["paragraph", "paragraph", "text", "text", "text"],
    ]);
    const agenda = deck.slides[0].shapes.find((shape) => shape.id === "20")!;
    expect(agenda.text).toBe("Outlook\r1. Revenue\rOrder intake");
    expect(agenda.paragraphs?.map((p) => p.level)).toEqual([2, 1, 1]);
    expect(result).toMatchObject({
      status: "applied",
      verified: true,
      undo_steps: 1,
      changed: [
        "slide 1: text of “Agenda”",
        "slide 1: indent levels of the reordered paragraphs of “Agenda”",
      ],
    });
  });

  it("warns that a bullet stays at its place when the paragraphs move", async () => {
    const deck = agendaDeck();
    deck.slides[0].shapes.find((shape) => shape.id === "20")!.paragraphs = [
      { level: 1, bullet: "•" },
      { level: 1 },
      { level: 1 },
    ];
    const { answer } = await submitChange(deck, [
      {
        op: "reorder_paragraphs",
        slideId: S1,
        shapeId: "20",
        order: [1, 0, 2],
      },
    ]);
    expect(receiptOf(answer).warnings).toEqual([
      "Slide 1: the moved paragraphs of the text “1. Revenue / Order intake / Outlook” take the formatting of the places they move to.",
    ]);
  });

  it("warns that mixed paragraphs lose their runs' formatting when they swap", async () => {
    const deck = agendaDeck();
    // A bold run inside each of the first two lines: neither has one look.
    deck.slides[0].shapes.find((shape) => shape.id === "20")!.formatBreaks = [
      3, 14,
    ];
    const { answer } = await submitChange(deck, [
      {
        op: "reorder_paragraphs",
        slideId: S1,
        shapeId: "20",
        order: [1, 0, 2],
      },
    ]);
    expect(receiptOf(answer).warnings).toEqual([
      "Slide 1: the moved paragraphs of the text “1. Revenue / Order intake / Outlook” take the formatting of the places they move to.",
    ]);
  });

  it("refuses a level set beside a rewrite of the same paragraph", async () => {
    const { answer } = await submitChange(agendaDeck(), [
      {
        op: "set_paragraph",
        slideId: S1,
        shapeId: "20",
        paragraph: 1,
        old: "Order intake",
        text: "Order intake",
        level: 2,
      },
      {
        op: "reorder_paragraphs",
        slideId: S1,
        shapeId: "20",
        order: [1, 0, 2],
      },
    ]);
    expect(issueCodes(answer)).toEqual([["/changes/1", "conflict"]]);
    expect(
      (answer as { validationErrors: { message: string }[] })
        .validationErrors[0].message,
    ).toContain("indent level");
  });

  it("refuses an order that is no permutation or changes nothing", async () => {
    const { answer } = await submitChange(agendaDeck(), [
      {
        op: "reorder_paragraphs",
        slideId: S1,
        shapeId: "20",
        order: [0, 0, 1],
      },
      { op: "reorder_paragraphs", slideId: S1, shapeId: "2", order: [0] },
    ]);
    expect(issueCodes(answer)).toEqual([
      ["/changes/0/order", "paragraph_out_of_range"],
      ["/changes/1/order", "invalid"],
    ]);
  });
});

describe("dependents after a move or delete", () => {
  it("names an agenda out of order with the order that fixes it, and a stale reference", async () => {
    const { result } = await stageAndApply(agendaDeck(), [
      { op: "move_slide", slideId: S4, afterSlideId: S1 },
    ]);
    // The user checks them under the change: no model round after a clean apply.
    expect(result.needs_follow_up).toBe(false);
    expect(result.dependents).toEqual([
      {
        slide: 1,
        shape: "the text “1. Revenue / Order intake / Outlook”",
        label: { kind: "text", text: "1. Revenue / Order intake / Outlook" },
        shapeId: "20",
        kind: "agenda",
        text: "1. Revenue | Order intake | Outlook",
        // A typed number would move along with its line, so no order is offered.
        why: "lists the slides in an order that no longer matches the presentation",
      },
      {
        slide: 3,
        shape: "the text “Details: see slide 4”",
        label: { kind: "text", text: "Details: see slide 4" },
        shapeId: "21",
        kind: "reference",
        text: "slide 4",
        why: "names slide 4, which is now slide 2",
      },
    ]);
  });

  it("offers the order for a plain agenda only, and ties a line to the slide whose title it is", async () => {
    const plain = agendaDeck();
    const agenda = plain.slides[0].shapes.find((shape) => shape.id === "20")!;
    agenda.text = "Revenue\rOrder intake\rOutlook";
    const { result } = await stageAndApply(plain, [
      { op: "move_slide", slideId: S4, afterSlideId: S1 },
    ]);
    expect(result.dependents?.[0]).toMatchObject({
      kind: "agenda",
      order: [2, 0, 1],
    });

    const nested = agendaDeck();
    nested.slides[0].shapes.find((shape) => shape.id === "20")!.text =
      "Revenue\rregions and products\rOrder intake\rOutlook";
    const second = await stageAndApply(nested, [
      { op: "move_slide", slideId: S4, afterSlideId: S1 },
    ]);
    expect(second.result.dependents?.[0]).toMatchObject({ kind: "agenda" });
    expect(second.result.dependents?.[0]).not.toHaveProperty("order");

    // "Revenue details" is slide 3's title, not a line that merely starts like slide 2's.
    const prefixed = agendaDeck();
    prefixed.slides[2].shapes.find((shape) => shape.role === "Title")!.text =
      "Revenue details";
    prefixed.slides[0].shapes.find((shape) => shape.id === "20")!.text =
      "Revenue\rRevenue details\rOutlook";
    const third = await stageAndApply(prefixed, [
      { op: "move_slide", slideId: S4, afterSlideId: S1 },
    ]);
    expect(third.result.dependents?.[0]).toMatchObject({
      kind: "agenda",
      order: [2, 0, 1],
    });
  });

  it("keeps a replaced slide in the agenda's order: no line names it as deleted", async () => {
    const files = chatFiles({ chart: { titles: ["Order intake"] } });
    const deck = agendaDeck();
    deck.insertedSlides = files.insertedSlides;
    const { result } = await stageAndApply(
      deck,
      [
        {
          op: "replace_slide",
          slideId: S3,
          fileId: "chart",
          applyLayoutId: null,
        },
      ],
      files.download,
    );
    expect(result).toMatchObject({ status: "applied" });
    expect(result.dependents).toBeUndefined();
  });

  it("reads no slide reference in a slide number or footer", async () => {
    const deck = agendaDeck();
    deck.slides[2].shapes.push({
      id: "22",
      name: "Slide Number 4",
      type: "Placeholder",
      role: "SlideNumber",
      text: "Slide 3",
      left: 860,
      top: 506,
      width: 60,
      height: 18,
    });
    const { result } = await stageAndApply(deck, [
      { op: "move_slide", slideId: S2, afterSlideId: S4 },
    ]);
    expect(
      result.dependents?.filter((item) => item.kind === "reference"),
    ).toEqual([
      {
        slide: 4,
        shape: "the text “Details: see slide 4”",
        label: { kind: "text", text: "Details: see slide 4" },
        shapeId: "21",
        kind: "reference",
        text: "slide 4",
        why: "names slide 4, which is now slide 3",
      },
    ]);
  });

  it("counts an agenda line with a soft break as one paragraph, so its order fits reorder_paragraphs", async () => {
    const deck = agendaDeck();
    const agenda = deck.slides[0].shapes.find((shape) => shape.id === "20")!;
    agenda.text = "Revenue\rOrder intake\vand backlog\rOutlook";
    const { result } = await stageAndApply(deck, [
      { op: "move_slide", slideId: S4, afterSlideId: S1 },
    ]);
    const [dependent] = result.dependents ?? [];
    expect(dependent).toMatchObject({ kind: "agenda", order: [2, 0, 1] });
    const { answer } = await submitChange(deck, [
      {
        op: "reorder_paragraphs",
        slideId: S1,
        shapeId: "20",
        order: dependent.order,
      },
    ]);
    expect(answer).toMatchObject({ ok: true });
  });

  it("names an agenda line whose slide was deleted", async () => {
    const { result } = await stageAndApply(agendaDeck(), [
      { op: "delete_slide", slideId: S3 },
    ]);
    expect(result.dependents).toEqual([
      {
        slide: 1,
        shape: "the text “1. Revenue / Order intake / Outlook”",
        label: { kind: "text", text: "1. Revenue / Order intake / Outlook" },
        shapeId: "20",
        kind: "agenda",
        text: "Order intake",
        why: "lists slide 3, which was deleted",
      },
      {
        slide: 2,
        shape: "the text “Details: see slide 4”",
        label: { kind: "text", text: "Details: see slide 4" },
        shapeId: "21",
        kind: "reference",
        text: "slide 4",
        why: "names slide 4, which is now slide 3",
      },
    ]);
  });
});
