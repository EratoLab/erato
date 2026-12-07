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
import { createPowerPointSubmissionExecutor } from "../powerpointChangeSubmission";
import { forgetLayoutAnalysesForTests } from "../powerpointLayouts";
import { powerpointReadSupport } from "../powerpointReadSupport";
import { readPowerPointSlide } from "../powerpointReads";
import {
  POWERPOINT_NOT_WRITABLE,
  powerpointNotWritable,
} from "../powerpointWriteGuard";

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
  approval_preview: { summary: string };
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
        target: "chart",
        shape: "Revenue chart",
        old: "236.1",
        proposed: "238.6",
      },
      {
        from: "/changes/2",
        slide: 2,
        target: "field",
        shape: "Slide Number 6",
        old: "2",
        proposed: "3",
      },
      {
        from: "/changes/3",
        slide: 2,
        target: "layout_text",
        shape: "Bleed frame",
        old: "Draft",
        proposed: "Final",
      },
    ]);
    expect(result.warnings[0]).toBe(
      "3 changes are not written but listed for the user to check by hand: chart on slide 2, field on slide 2, layout text on slide 2.",
    );
    expect(result.approval_preview.summary).toBe(
      "Update the Q3 figures. Change 1 slide: on slide 2 change “Revnue” to “Revenue”. PowerPoint cannot make 3 changes from here: check them by hand. To undo: click on the slide, then press Ctrl+Z once.",
    );

    const applied = await apply();
    expect(deck.slides[1].shapes[0].text).toBe("Revenue by region");
    expect(host.textWrites).toEqual([{ shapeId: "2", text: "Revenue" }]);
    expect(applied).toMatchObject({
      status: "applied",
      verified: true,
      undo_steps: 1,
      needs_follow_up: true,
    });
    expect(applied.flags).toHaveLength(3);
    expect(applied.warnings?.[0]).toContain("3 changes are not written");
  });

  it("takes a call of flags alone, writes nothing and asks for no undo", async () => {
    const deck = guardDeck();
    const { answer, host } = await submit(deck, {
      changes: [],
      flags: [
        {
          slideId: S2,
          shapeId: null,
          target: "speaker_notes",
          proposed: "Q3 revenue rose to 238.6 million.",
          reason: "The notes still name the old figure.",
        },
        {
          slideId: null,
          shapeId: null,
          target: "header_footer",
          proposed: "Show the slide number on every slide.",
          reason: "The new slides have none.",
        },
      ],
    });
    const result = receipt(answer);
    expect(result).toMatchObject({ changes: 0, undo_steps: 0 });
    expect(result.flags).toEqual([
      {
        from: "/flags/0",
        slide: 2,
        target: "speaker_notes",
        proposed: "Q3 revenue rose to 238.6 million.",
        reason: "The notes still name the old figure.",
      },
      {
        from: "/flags/1",
        target: "header_footer",
        proposed: "Show the slide number on every slide.",
        reason: "The new slides have none.",
      },
    ]);
    expect(result.approval_preview.summary).toBe(
      "Update the Q3 figures. Nothing in the presentation changes. PowerPoint cannot make 2 changes from here: check them by hand.",
    );
    const applied = await apply();
    expect(host.writeSyncs).toEqual([]);
    expect(applied).toMatchObject({
      status: "applied",
      undo_steps: 0,
      needs_follow_up: true,
      changed: [],
    });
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
          target: "speaker_notes",
          proposed: "x",
          reason: "y",
        },
        {
          slideId: S2,
          shapeId: "77",
          target: "chart",
          proposed: "x",
          reason: "y",
        },
        {
          slideId: null,
          shapeId: "40",
          target: "chart",
          proposed: "x",
          reason: "y",
        },
        {
          slideId: S2,
          shapeId: null,
          target: "notes",
          proposed: "x",
          reason: " ",
        },
      ],
    });
    expect(codes(answer)).toEqual([
      ["/flags/2/slideId", "invalid"],
      ["/flags/3/target", "invalid"],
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
          target: "speaker_notes",
          proposed: "x",
          reason: "y",
        },
        {
          slideId: S2,
          shapeId: "77",
          target: "chart",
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

  it("lists what cannot be written in reads where the pane writes, and nowhere else", async () => {
    installFakePowerPoint(guardDeck());
    const written = await readPowerPointSlide(MAC, {
      slideId: S2,
      startShape: null,
    });
    const notWritable = (written as { result: { notWritable: string[] } })
      .result.notWritable;
    expect(notWritable).toEqual(powerpointNotWritable(MAC));
    expect(notWritable).not.toContain("speaker notes");
    expect(powerpointNotWritable({ roundTrip: false })).toEqual(
      POWERPOINT_NOT_WRITABLE,
    );
    const web = await readPowerPointSlide(WEB, {
      slideId: S2,
      startShape: null,
    });
    expect(
      (web as { result: Record<string, unknown> }).result,
    ).not.toHaveProperty("notWritable");
  });
});
