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

import {
  aurelisFile,
  WIDE_LAYOUT_ID,
} from "../../../test/mocks/powerpoint/aurelisMaster";
import { BOARD, boardDeck } from "../../../test/mocks/powerpoint/boardDeck";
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

import type { FakeDeck } from "../../../test/mocks/powerpoint/fakePowerPoint";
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
const S4 = BOARD[3];
/** Titles at 32 pt, single spacing: one line fills the Aurelis title box. */
const TITLE_32 =
  '<p:titleStyle><a:lvl1pPr><a:lnSpc><a:spcPct val="100000"/></a:lnSpc><a:defRPr sz="3200"/></a:lvl1pPr></p:titleStyle>';

beforeAll(() => i18n.loadAndActivate({ locale: "en", messages: {} }));
beforeEach(() => {
  forgetPowerPointChangesForTests();
  forgetLayoutAnalysesForTests();
  resetPowerPointApplyForTests();
  globalThis.localStorage.clear();
});
afterEach(() => removeFakePowerPoint());

/** The board deck with 32 pt titles, its slides' titles reading as the master sets them. */
function deck32(overrides: Partial<FakeDeck> = {}): FakeDeck {
  const deck = boardDeck({
    file: { bytes: aurelisFile({ txStyles: TITLE_32 }) },
    ...overrides,
  });
  const shapes = [
    ...deck.slides.flatMap((slide) => slide.shapes),
    ...(deck.masters ?? []).flatMap((master) =>
      master.layouts.flatMap((layout) => layout.shapes),
    ),
  ];
  for (const shape of shapes) if (shape.role === "Title") shape.fontSize = 32;
  return deck;
}

async function submit(
  changes: unknown[],
  {
    download,
    callId = "call-1",
  }: { download?: FileDownloader; callId?: string } = {},
) {
  return createPowerPointSubmissionExecutor({
    support: MAC,
    readEnabled: () => true,
    ...(download ? { download } : {}),
    presentationName: () => "Board review",
    identity: () => null,
    mac: () => false,
  })(
    { intent: "Add the board's next slides", changes, more_changes: null },
    { toolCallId: callId, messageId: "m1", chatId: "c1" },
  );
}

const summaryOf = (answer: ClientToolExecutionResult) => {
  expect(answer).toMatchObject({ ok: true });
  return (
    answer as {
      result: { approval_preview: { summary: string }; undo_steps: number };
    }
  ).result;
};

async function apply(callId = "call-1"): Promise<PowerPointApplyResult> {
  const answer = await createPowerPointApplyExecutor({
    readEnabled: () => true,
    identity: () => null,
  })(
    { proposal_call_id: callId, draft_id: callId, confirmation: null },
    { toolCallId: `${callId}.apply`, messageId: "m1", chatId: "c1" },
  );
  expect(answer.ok).toBe(true);
  return (answer as { result: PowerPointApplyResult }).result;
}

/** So long that the deck's titles cannot follow it down. */
const VERY_LONG_TITLE =
  "Fictive priorities for the coming year: growth in services and software, a leaner cost base across all regions, new talent in sales and engineering, two fictive markets in the north, and a plan to measure each of them every single quarter";

/** A title over a body, which bounds how far the title's box may grow. */
const addWide = (title: string) => ({
  op: "add_slide",
  layoutId: WIDE_LAYOUT_ID,
  afterSlideId: S4,
  fill: [
    { key: "title", paragraphs: [title] },
    { key: "idx:1", paragraphs: ["Fictive point"] },
  ],
});

describe("fit before the apply", () => {
  it("refuses a title that does not fit at its floor, with the room, the floor's keys and a character budget", async () => {
    installFakePowerPoint(deck32());
    const answer = await submit([
      addWide(
        "A fictive title so long that no size the deck allows can hold it in the title box and the free space under it, however it wraps. ".repeat(
          3,
        ),
      ),
    ]);
    expect(answer).toMatchObject({
      ok: false,
      submissionFeedback: { recovery: "repair_arguments" },
    });
    const [issue] = (
      answer as {
        validationErrors: { path: string; code: string; message: string }[];
      }
    ).validationErrors;
    expect(issue).toMatchObject({
      path: "/changes/0/fill/0/paragraphs",
      code: "text_too_long",
    });
    expect(issue.message).toMatch(
      /^the title needs \d+ lines \([\d.]+ in\) at 20 pt, the smallest size allowed \(powerpoint_fit\.min_title_pt = 20, min_size_share_permille = 600\), and its box with the free space around it holds [\d.]+ in: shorten it to about \d+ characters\.$/,
    );
  });

  it("shrinks a title that grows past the free space, before the apply, and says so on the card", async () => {
    const deck = deck32();
    const host = installFakePowerPoint(deck);
    const receipt = summaryOf(await submit([addWide(VERY_LONG_TITLE)]));
    expect(receipt.approval_preview.summary).toContain(
      "Text that would run past its box gets a larger box or a smaller size (1 placeholder).",
    );
    const done = await apply();
    const added = deck.slides.at(-1)!;
    const title = added.shapes.find((shape) => shape.role === "Title")!;
    expect(title.fontSize).toBeLessThan(25.6);
    expect(title.fontSize).toBeGreaterThanOrEqual(20);
    expect(
      host.fontSizeWrites.every((write) => write.shapeId === title.id),
    ).toBe(true);
    expect(done.undo_steps).toBe(receipt.undo_steps);
  });
});
