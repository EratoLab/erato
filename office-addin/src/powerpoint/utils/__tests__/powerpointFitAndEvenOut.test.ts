import { i18n } from "@lingui/core";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from "vitest";

import {
  aurelisFile,
  CONTENT_LAYOUT_ID,
  WIDE_LAYOUT_ID,
} from "../../../test/mocks/powerpoint/aurelisMaster";
import {
  BOARD,
  boardDeck,
  chatFiles,
} from "../../../test/mocks/powerpoint/boardDeck";
import {
  installFakePowerPoint,
  removeFakePowerPoint,
  requirementsUpTo,
} from "../../../test/mocks/powerpoint/fakePowerPoint";
import { setPowerPointFit } from "../../../test/mocks/powerpoint/limits";
import { buildPptx, sp } from "../../../test/mocks/powerpoint/pptxFixture";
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
const [, S2, , S4] = BOARD;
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

/** Two lines at the layout's size, one more than the title box and the space under it hold. */
const LONG_TITLE =
  "Fictive priorities for the coming year: growth in services, a leaner cost base, new talent and two fictive markets";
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

  it("takes a short title as the layout sets it, writing no size or box", async () => {
    const deck = deck32();
    const host = installFakePowerPoint(deck);
    const receipt = summaryOf(await submit([addWide("Next steps")]));
    expect(receipt.approval_preview.summary).not.toMatch(/larger box/);
    const done = await apply();
    expect(host.fontSizeWrites).toEqual([]);
    expect(host.boxWrites).toEqual([]);
    expect(
      done.slides?.find((slide) => slide.change === "added")?.title,
    ).toEqual({ pt: 32 });
  });

  it("shrinks a long title on its own where the deck's group cannot follow, and reports it as an outlier", async () => {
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
    const report = done.slides?.find((slide) => slide.change === "added");
    expect(report?.title?.pt).toBe(title.fontSize);
    expect(report?.title?.flags).toEqual(
      expect.arrayContaining(["title:shrunk", "outlier"]),
    );
    expect(receipt.approval_preview.summary).not.toMatch(/evens out slide/);
    expect(done.undo_steps).toBe(receipt.undo_steps);
  });
});

describe("evening-out with the apply", () => {
  it("brings the deck's titles of the same group to the size the new title needs, as the card says", async () => {
    const deck = deck32();
    const host = installFakePowerPoint(deck);
    const receipt = summaryOf(await submit([addWide(LONG_TITLE)]));
    const summary = receipt.approval_preview.summary;
    expect(summary).toMatch(
      /Titles of the new slides take the size and place of the deck's titles on the same layouts \(\d+(\.5)? pt\)\. This also evens out slides 1, 2, 3, 4\./,
    );
    const done = await apply();
    const sizes = deck.slides.map(
      (slide) => slide.shapes.find((shape) => shape.role === "Title")!.fontSize,
    );
    expect(new Set(sizes).size).toBe(1);
    expect(sizes[0]).toBeLessThan(32);
    expect(sizes[0]).toBeGreaterThanOrEqual(25.6);
    expect(host.writeSyncs.at(-1)).toContain("font");
    expect(
      done.slides
        ?.filter((slide) => slide.change === "evened")
        .map((slide) => [slide.position, slide.title]),
    ).toEqual(
      [1, 2, 3, 4].map((position) => [
        position,
        { pt: sizes[0], flags: ["evened"] },
      ]),
    );
    expect(done.undo_steps).toBe(receipt.undo_steps);
  });

  it("leaves a deck slide whose title changed since the check, and says so", async () => {
    const deck = deck32();
    installFakePowerPoint(deck);
    summaryOf(await submit([addWide(LONG_TITLE)]));
    deck.slides[1].shapes[0].text = "Revenue, rewritten by the user";
    const done = await apply();
    expect(done.left_out).toContain(
      "slide 2: its title changed since the check, so it was not evened out",
    );
    expect(deck.slides[1].shapes[0].fontSize).toBe(32);
  });

  it("evens out an inserted slide's own title size and box to the layout's", async () => {
    const bytes = buildPptx([
      {
        sldId: 256,
        shapes: [
          sp(
            "2",
            "Order intake by region",
            { left: 50, top: 20, width: 800, height: 60 },
            { placeholder: "title" },
          ).replace("<a:r><a:t>", '<a:r><a:rPr sz="2350"/><a:t>'),
        ],
      },
    ]);
    const files = chatFiles({
      f: { titles: ["Order intake by region"], bytes },
    });
    const deck = deck32({
      insertedSlides: (base64) =>
        files.insertedSlides(base64).map((slide) => ({
          ...slide,
          shapes: slide.shapes.map((shape) =>
            shape.role === "Title" ? { ...shape, fontSize: 23.5 } : shape,
          ),
        })),
    });
    const host = installFakePowerPoint(deck);
    const receipt = summaryOf(
      await submit(
        [
          {
            op: "insert_slides",
            fileId: "f",
            afterSlideId: S2,
            applyLayoutId: CONTENT_LAYOUT_ID,
          },
        ],
        { download: files.download },
      ),
    );
    expect(receipt.approval_preview.summary).toContain(
      "Titles of the new slides take the size and place of the deck's titles on the same layouts (32 pt).",
    );
    const done = await apply();
    const inserted = deck.slides[2].shapes.find(
      (shape) => shape.role === "Title",
    )!;
    expect(inserted).toMatchObject({
      fontSize: 32,
      left: 60,
      top: 30,
      width: 780,
      height: 44,
    });
    expect(host.fontSizeWrites).toEqual([{ shapeId: inserted.id, size: 32 }]);
    expect(
      done.slides?.find((slide) => slide.change === "inserted")?.title,
    ).toEqual({ pt: 32, flags: ["evened"] });
    expect(done.undo_steps).toBe(receipt.undo_steps);
  });

  it("evens nothing out where the deployment turned it off", async () => {
    onTestFinished(setPowerPointFit({ even_out: false }));
    const deck = deck32();
    const host = installFakePowerPoint(deck);
    const receipt = summaryOf(await submit([addWide(LONG_TITLE)]));
    expect(receipt.approval_preview.summary).not.toMatch(/evens out/);
    await apply();
    expect(
      deck.slides.slice(0, 4).map((slide) => slide.shapes[0].fontSize),
    ).toEqual([32, 32, 32, 32]);
    expect(host.fontSizeWrites.length).toBe(1);
  });
});
