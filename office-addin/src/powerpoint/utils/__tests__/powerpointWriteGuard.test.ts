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
import { forgetPowerPointChangesForTests } from "../powerpointAcceptedChanges";
import {
  createPowerPointApplyExecutor,
  resetPowerPointApplyForTests,
} from "../powerpointApplyCall";
import {
  powerpointCapabilities,
  powerpointNotWritable,
} from "../powerpointCapabilities";
import {
  createPowerPointSubmissionExecutor,
  POWERPOINT_NOTHING_TO_APPLY_NOTE,
} from "../powerpointChangeSubmission";
import { forgetLayoutAnalysesForTests } from "../powerpointLayouts";
import { powerpointReadSupport } from "../powerpointReadSupport";
import {
  readPowerPointPresentation,
  readPowerPointSlide,
} from "../powerpointReads";
import { POWERPOINT_NOT_WRITABLE } from "../powerpointWriteGuard";

import type { FakeDeck } from "../../../test/mocks/powerpoint/fakePowerPoint";
import type { PowerPointApplyResult } from "../powerpointChangeWrite";
import type { PowerPointChangeIssue } from "../powerpointChanges";
import type { ClientToolExecutionResult } from "@erato/frontend/library";

vi.mock("@erato/frontend/library", async () => {
  const mock = await import("../../../test/helpers/eratoLibraryMock");
  return mock.createEratoLibraryMock({});
});

const MAC = powerpointReadSupport(requirementsUpTo("1.10"), {
  platform: "Mac",
  fileApi: false,
});
const WEB = powerpointReadSupport(requirementsUpTo("1.10"), {
  platform: "OfficeOnline",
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

/** Slide 2 of the edit deck with a chart and a slide number field beside its text. */
function guardDeck(): FakeDeck {
  const deck = editDeck();
  deck.slides[1].shapes.push(
    {
      id: "40",
      name: "Revenue chart",
      type: "Chart",
      left: 60,
      top: 300,
      width: 300,
      height: 150,
    },
    {
      id: "41",
      name: "Slide Number 6",
      type: "Placeholder",
      role: "SlideNumber",
      text: "2",
      left: 60,
      top: 506,
      width: 40,
      height: 18,
    },
  );
  return deck;
}

async function submit(
  deck: FakeDeck,
  args: { changes: unknown[]; flags?: unknown },
) {
  const host = installFakePowerPoint(deck);
  const executor = createPowerPointSubmissionExecutor({
    support: MAC,
    readEnabled: () => true,
    presentationName: () => "Board review",
    identity: () => URL_NOW,
    mac: () => false,
  });
  const answer = await executor(
    { intent: "Update the Q3 figures", more_changes: null, ...args },
    { toolCallId: "call-1", messageId: "m1", chatId: "c1" },
  );
  return { host, answer };
}

async function apply(): Promise<PowerPointApplyResult> {
  const executor = createPowerPointApplyExecutor({
    readEnabled: () => true,
    identity: () => URL_NOW,
  });
  const answer = await executor(
    { proposal_call_id: "call-1", draft_id: "call-1", confirmation: null },
    { toolCallId: "call-1.apply", messageId: "m1", chatId: "c1" },
  );
  return (answer as { result: PowerPointApplyResult }).result;
}

type Receipt = {
  changes: number;
  undo_steps: number;
  warnings: string[];
  flags?: Record<string, unknown>[];
  approval_preview: { summary: string; actions: string[] };
};
const receipt = (answer: ClientToolExecutionResult) => {
  expect(answer).toMatchObject({ ok: true });
  return (answer as { result: Receipt }).result;
};
const codes = (answer: ClientToolExecutionResult) => {
  expect(answer.ok).toBe(false);
  return (
    answer as { validationErrors: PowerPointChangeIssue[] }
  ).validationErrors.map(({ path, code }) => [path, code]);
};

const replace = (shapeId: string, find: string, text: string) => ({
  op: "replace_text",
  slideId: S2,
  shapeId,
  find,
  replace: text,
  occurrence: null,
});

describe("PowerPoint write guard", () => {
  it("turns writes to a chart, a field and the layout's text into flags and writes the rest", async () => {
    const deck = guardDeck();
    const { answer, host } = await submit(deck, {
      changes: [
        replace("2", "Revnue", "Revenue"),
        replace("40", "236.1", "238.6"),
        {
          op: "set_paragraph",
          slideId: S2,
          shapeId: "41",
          paragraph: 0,
          old: "2",
          text: "3",
        },
        replace("20", "Draft", "Final"),
      ],
    });
    const result = receipt(answer);
    expect(result.changes).toBe(1);
    expect(result.undo_steps).toBe(1);
    expect(result.flags).toEqual([
      {
        from: "/changes/1",
        slide: 2,
        kind: "chart",
        shape: "the chart “Revenue chart”",
        shapeId: "40",
        label: { kind: "chart", text: "Revenue chart" },
        excerpt: "236.1",
        proposed: "238.6",
      },
      {
        from: "/changes/2",
        slide: 2,
        kind: "field",
        shape: "the slide number",
        shapeId: "41",
        label: { kind: "slide_number" },
        excerpt: "2",
        proposed: "3",
      },
      {
        from: "/changes/3",
        slide: 2,
        kind: "layout_text",
        shape: "the shape “Bleed frame”",
        shapeId: "20",
        label: { kind: "shape", text: "Bleed frame" },
        excerpt: "Draft",
        proposed: "Final",
      },
    ]);
    expect(result.warnings[0]).toBe(
      "3 changes are not written but listed for the user to check by hand: chart on slide 2, field on slide 2, layout text on slide 2.",
    );
    expect(cardText(result)).toBe(
      [
        "Update the Q3 figures.",
        "1 change on 1 slide.",
        "Slide 2",
        "Title",
        "  “Revnue” → “Revenue”",
        "PowerPoint cannot make 3 changes from here: check them by hand.",
        "To undo: click on the slide, then press Ctrl+Z once.",
      ].join("\n"),
    );

    const applied = await apply();
    expect(deck.slides[1].shapes[0].text).toBe("Revenue by region");
    expect(host.textWrites).toEqual([{ shapeId: "2", text: "Revenue" }]);
    expect(applied).toMatchObject({
      status: "applied",
      verified: true,
      undo_steps: 1,
      needs_follow_up: false,
    });
    expect(applied.flags).toHaveLength(3);
    expect(applied.warnings?.[0]).toContain("3 changes are not written");
  });

  it("accepts a call whose every change is a flag with nothing to apply: no card, no draft, no correction", async () => {
    const deck = guardDeck();
    const { answer, host } = await submit(deck, {
      changes: [replace("40", "236.1", "238.6")],
      flags: [
        {
          slideId: S2,
          shapeId: null,
          kind: "speaker_notes",
          proposed: "Q3 revenue rose to 238.6 million.",
          reason: "The notes still name the old figure.",
        },
        {
          slideId: null,
          shapeId: null,
          kind: "header_footer",
          proposed: "Show the slide number on every slide.",
          reason: "The new slides have none.",
        },
      ],
    });
    expect(answer).toEqual({
      ok: true,
      result: {
        nothing_to_apply: true,
        flags: [
          {
            from: "/changes/0",
            slide: 2,
            kind: "chart",
            shape: "the chart “Revenue chart”",
            shapeId: "40",
            label: { kind: "chart", text: "Revenue chart" },
            excerpt: "236.1",
            proposed: "238.6",
          },
          {
            from: "/flags/0",
            slide: 2,
            kind: "speaker_notes",
            proposed: "Q3 revenue rose to 238.6 million.",
            reason: "The notes still name the old figure.",
          },
          {
            from: "/flags/1",
            kind: "header_footer",
            proposed: "Show the slide number on every slide.",
            reason: "The new slides have none.",
          },
        ],
        warnings: [
          "3 changes are not written but listed for the user to check by hand: chart on slide 2, speaker notes on slide 2, header footer.",
        ],
        note: POWERPOINT_NOTHING_TO_APPLY_NOTE,
        language: "en",
      },
    });
    expect(host.writeSyncs).toEqual([]);
    // Nothing was staged: an apply the server should never send finds no change to write.
    expect(await apply()).toMatchObject({ status: "stale" });
    expect(host.writeSyncs).toEqual([]);
  });

  it("accepts flags alone, without operations, with nothing to apply", async () => {
    const { answer } = await submit(guardDeck(), {
      changes: [],
      flags: [
        {
          slideId: null,
          shapeId: null,
          kind: "section",
          proposed: "Name the second section Results.",
          reason: "The sections still follow the old order.",
        },
      ],
    });
    expect(answer).toMatchObject({
      ok: true,
      result: {
        nothing_to_apply: true,
        flags: [
          {
            from: "/flags/0",
            kind: "section",
            proposed: "Name the second section Results.",
          },
        ],
      },
    });
    const result = (answer as { result: Record<string, unknown> }).result;
    expect(result).not.toHaveProperty("draft_id");
    expect(result).not.toHaveProperty("approval_preview");
  });

  it("describes in a flag what a format, a link or a new paragraph order would have done", async () => {
    const { answer } = await submit(guardDeck(), {
      changes: [
        replace("2", "Revnue", "Revenue"),
        {
          op: "set_format",
          slideId: S2,
          shapeId: "40",
          paragraph: null,
          find: "236.1",
          occurrence: null,
          font: null,
          size: 20,
          color: null,
          bold: true,
          italic: null,
          underline: null,
          alignment: null,
        },
        {
          op: "set_link",
          slideId: S2,
          shapeId: "40",
          find: "Q3",
          occurrence: null,
          address: null,
          screenTip: null,
        },
        {
          op: "reorder_paragraphs",
          slideId: S2,
          shapeId: "40",
          order: [1, 0],
        },
      ],
    });
    expect(
      receipt(answer).flags?.map(({ excerpt, proposed }) => [
        excerpt,
        proposed,
      ]),
    ).toEqual([
      ["236.1", "bold, 20 pt"],
      ["Q3", "remove the link"],
      [undefined, "paragraphs in the order 2, 1"],
    ]);
  });

  it("formats a slide number without flagging it: the field stays", async () => {
    const deck = guardDeck();
    const { answer } = await submit(deck, {
      changes: [
        {
          op: "set_format",
          slideId: S2,
          shapeId: "41",
          paragraph: null,
          find: null,
          occurrence: null,
          font: null,
          size: null,
          color: null,
          bold: true,
          italic: null,
          underline: null,
          alignment: null,
        },
      ],
    });
    const result = receipt(answer);
    expect(result).toMatchObject({ changes: 1 });
    expect(result.flags).toBeUndefined();
    expect(await apply()).toMatchObject({
      status: "applied",
      verified: true,
      changed: ["slide 2: format of “Slide Number 6”"],
    });
  });

  it("names a flag's slide where it is after the change, and refuses one on a slide the call deletes", async () => {
    const deck = guardDeck();
    const notes = (slideId: string) => ({
      slideId,
      shapeId: null,
      kind: "speaker_notes",
      proposed: "Thank the team.",
      reason: "The notes end abruptly.",
    });
    const { answer } = await submit(deck, {
      changes: [
        { op: "move_slide", slideId: BOARD[3], afterSlideId: BOARD[0] },
      ],
      flags: [notes(BOARD[3])],
    });
    expect(receipt(answer).flags?.[0]).toMatchObject({ slide: 4 });
    const applied = await apply();
    expect(applied.flags?.[0]).toMatchObject({ slide: 2 });
    expect(applied.warnings?.[0]).toContain("speaker notes on slide 2");

    const { answer: deleted } = await submit(guardDeck(), {
      changes: [{ op: "delete_slide", slideId: BOARD[3] }],
      flags: [notes(BOARD[3])],
    });
    expect(codes(deleted)).toEqual([["/flags/0/slideId", "conflict"]]);
  });

  it("checks what a flag names and refuses other writes to the layout's shapes", async () => {
    const { answer } = await submit(guardDeck(), {
      changes: [
        {
          op: "place_shape",
          slideId: S2,
          shapeId: "20",
          left: 10,
          top: null,
          width: null,
          height: null,
          relativeTo: null,
          x: null,
          y: null,
          gap: null,
        },
      ],
      flags: [
        {
          slideId: "999#1",
          shapeId: null,
          kind: "speaker_notes",
          proposed: "x",
          reason: "y",
        },
        {
          slideId: S2,
          shapeId: "77",
          kind: "chart",
          proposed: "x",
          reason: "y",
        },
        {
          slideId: null,
          shapeId: "40",
          kind: "chart",
          proposed: "x",
          reason: "y",
        },
        {
          slideId: S2,
          shapeId: null,
          kind: "notes",
          proposed: "x",
          reason: " ",
        },
      ],
    });
    expect(codes(answer)).toEqual([
      ["/flags/2/slideId", "invalid"],
      ["/flags/3/kind", "invalid"],
      ["/flags/3/reason", "invalid"],
    ]);
    const { answer: second } = await submit(guardDeck(), {
      changes: [
        {
          op: "place_shape",
          slideId: S2,
          shapeId: "20",
          left: 10,
          top: null,
          width: null,
          height: null,
          relativeTo: null,
          x: null,
          y: null,
          gap: null,
        },
      ],
      flags: [
        {
          slideId: "999#1",
          shapeId: null,
          kind: "speaker_notes",
          proposed: "x",
          reason: "y",
        },
        {
          slideId: S2,
          shapeId: "77",
          kind: "chart",
          proposed: "x",
          reason: "y",
        },
      ],
    });
    expect(codes(second)).toEqual([
      ["/changes/0/shapeId", "shape_not_found"],
      ["/flags/0/slideId", "slide_not_found"],
      ["/flags/1/shapeId", "shape_not_found"],
    ]);
  });

  it("lists what cannot be written in the overview where the pane writes, and nowhere else", async () => {
    installFakePowerPoint(guardDeck());
    // A package that offers the round trip's operations (it advertises write_support).
    const offered = powerpointCapabilities(MAC, { roundTripOffered: true });
    const overview = await readPowerPointPresentation(
      MAC,
      {},
      undefined,
      offered,
    );
    const result = (
      overview as {
        result: { notWritable: string[]; writtenByReplacingTheSlide: string[] };
      }
    ).result;
    expect(result.notWritable).toEqual(powerpointNotWritable(offered));
    expect(result.notWritable).not.toContain("speaker notes");
    expect(result.notWritable[0]).toBe(
      "chart formatting, and the data of linked charts, of charts whose values are formulas, and of waterfall, funnel, treemap, sunburst, histogram, box and map charts",
    );
    expect(result.writtenByReplacingTheSlide).toEqual([
      "speaker notes (set_notes)",
      "the data, labels and titles of embedded charts (set_chart_data)",
      "whether a slide is hidden (hide_slide, unhide_slide)",
    ]);
    // Without that package, Mac lists notes, chart data and the hidden state as not written.
    const before = (await readPowerPointPresentation(MAC, {})) as {
      result: Record<string, unknown>;
    };
    expect(before.result.notWritable).toEqual(POWERPOINT_NOT_WRITABLE);
    expect(before.result).not.toHaveProperty("writtenByReplacingTheSlide");
    const slide = await readPowerPointSlide(MAC, {
      slideId: S2,
      startShape: null,
    });
    expect(
      (slide as { result: Record<string, unknown> }).result,
    ).not.toHaveProperty("notWritable");
    const web = await readPowerPointPresentation(WEB, {});
    expect(
      (web as { result: Record<string, unknown> }).result,
    ).not.toHaveProperty("notWritable");
  });
});
