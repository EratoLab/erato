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
  boardSlide,
  chatFiles,
  PLAIN_LAYOUT_ID,
  PLAIN_MASTER_ID,
} from "../../../test/mocks/powerpoint/boardDeck";
import {
  installFakePowerPoint,
  removeFakePowerPoint,
  requirementsUpTo,
} from "../../../test/mocks/powerpoint/fakePowerPoint";
import { setPowerPointFit } from "../../../test/mocks/powerpoint/limits";
import { buildPptx, pic, sp } from "../../../test/mocks/powerpoint/pptxFixture";
import { buildSlideExport } from "../../../test/mocks/powerpoint/slideExportFixture";
import {
  forgetPowerPointChangesForTests,
  powerpointAcceptedChange,
} from "../powerpointAcceptedChanges";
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
const [, S2, S3, S4] = BOARD;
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

  it("says a refusal is an estimate where the title's face is one it has no measures for", async () => {
    installFakePowerPoint(
      deck32({
        file: {
          bytes: aurelisFile({
            txStyles: TITLE_32.replace(
              '<a:defRPr sz="3200"/>',
              '<a:defRPr sz="3200"><a:latin typeface="Fictive Grotesk"/></a:defRPr>',
            ),
          }),
        },
      }),
    );
    const answer = await submit([addWide(VERY_LONG_TITLE.repeat(2))]);
    const [issue] = (answer as { validationErrors: { message: string }[] })
      .validationErrors;
    expect(issue.message).toMatch(
      / Its typeface Fictive Grotesk is not one the pane has measures for, so this is a cautious estimate \(powerpoint_fit\.face_factors can declare it\)\.$/,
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

const titleOf = (slide: FakeDeck["slides"][number]) =>
  slide.shapes.find((shape) => shape.role === "Title")!;

/** An inserted file slide's title with its own size and box, and what else the file puts there. */
function fileSlide(
  title: { left: number; top: number; width: number; height: number },
  runs: string,
  extra: string[] = [],
) {
  const bytes = buildPptx([
    {
      sldId: 256,
      shapes: [
        sp("2", "Order intake by region", title, {
          placeholder: "title",
        }).replace(/<a:r>.*<\/a:r>/, runs),
        ...extra,
      ],
    },
  ]);
  return chatFiles({ f: { titles: ["Order intake by region"], bytes } });
}

const insertFile = {
  op: "insert_slides",
  fileId: "f",
  afterSlideId: S2,
  applyLayoutId: CONTENT_LAYOUT_ID,
};

describe("evening-out with the apply", () => {
  it("starts from the deck's own title size and never makes a deck title larger", async () => {
    const deck = deck32();
    deck.slides.forEach((slide, i) => {
      titleOf(slide).fontSize = i === 3 ? 24 : 28;
    });
    const host = installFakePowerPoint(deck);
    const receipt = summaryOf(await submit([addWide("Next steps")]));
    expect(receipt.approval_preview.summary).toContain(
      "Titles of the new slides take the size and place of the deck's titles on the same layouts (28 pt).",
    );
    expect(receipt.approval_preview.summary).not.toMatch(/change to match/);
    const done = await apply();
    expect(deck.slides.map((slide) => titleOf(slide).fontSize)).toEqual([
      28, 28, 28, 24, 28,
    ]);
    expect(host.fontSizeWrites).toEqual([
      { shapeId: titleOf(deck.slides[4]).id, size: 28 },
    ]);
    expect(
      done.slides?.find((slide) => slide.change === "added")?.title,
    ).toEqual({ pt: 28, flags: ["evened"] });
  });

  it("leaves out of the evening-out a deck slide the same change edits", async () => {
    const deck = deck32();
    installFakePowerPoint(deck);
    const receipt = summaryOf(
      await submit([
        addWide(LONG_TITLE),
        {
          op: "replace_text",
          slideId: S2,
          shapeId: "2",
          find: "Revenue",
          replace: "Sales",
          occurrence: null,
        },
      ]),
    );
    expect(receipt.approval_preview.summary).toContain(
      "The titles of slides 1, 3, 4 change to match.",
    );
    const done = await apply();
    expect(titleOf(deck.slides[1])).toMatchObject({
      text: "Sales",
      fontSize: 32,
    });
    expect(titleOf(deck.slides[0]).fontSize).toBeLessThan(32);
    expect(done.left_out ?? []).not.toContainEqual(
      expect.stringContaining("changed since the check"),
    );
  });

  it("leaves out of the evening-out a deck slide the same change replaces by an updated copy", async () => {
    const deck = deck32();
    deck.slideExports = {
      [S2]: buildSlideExport({ sldId: 257, notes: ["Lead with the West."] }),
    };
    installFakePowerPoint(deck);
    summaryOf(
      await submit([
        addWide(LONG_TITLE),
        {
          op: "set_notes",
          slideId: S2,
          old: "Lead with the West.",
          paragraphs: ["Close with the outlook."],
        },
      ]),
    );
    const members = (powerpointAcceptedChange("call-1")?.evenOut ?? []).flatMap(
      (group) => group.members.map((member) => member.sample.slide),
    );
    expect(members).toContain(S3);
    expect(members).not.toContain(S2);
  });

  it("keeps a deck title the user moved where it is, and sizes it only", async () => {
    const deck = deck32();
    Object.assign(titleOf(deck.slides[2]), { top: 200 });
    const host = installFakePowerPoint(deck);
    summaryOf(await submit([addWide(LONG_TITLE)]));
    await apply();
    const moved = titleOf(deck.slides[2]);
    expect(moved).toMatchObject({ left: 60, top: 200, width: 780, height: 44 });
    expect(moved.fontSize).toBe(titleOf(deck.slides[0]).fontSize);
    expect(moved.fontSize).toBeLessThan(32);
    expect(
      host.boxWrites.filter(({ shapeId }) => shapeId === moved.id),
    ).toEqual([]);
  });

  it("measures a face it has no measures for at the design tools' line height, leaves the deck's titles in it as they are, and names it", async () => {
    const deck = deck32({
      file: {
        bytes: aurelisFile({
          txStyles: TITLE_32.replace(
            '<a:defRPr sz="3200"/>',
            '<a:defRPr sz="3200"><a:latin typeface="Fictive Grotesk"/></a:defRPr>',
          ),
        }),
      },
    });
    installFakePowerPoint(deck);
    const receipt = summaryOf(
      await submit([
        addWide("Fictive priorities for the coming year: growth in services"),
      ]),
    );
    expect(receipt.approval_preview.summary).not.toMatch(
      /smaller size than the deck's titles|change to match/,
    );
    const done = await apply();
    expect(
      deck.slides.slice(0, 5).map((slide) => titleOf(slide).fontSize),
    ).toEqual([32, 32, 32, 32, 32]);
    expect(
      done.slides?.find((slide) => slide.change === "added")?.title?.flags,
    ).toContain("unknown_face:Fictive Grotesk");
  });

  it("writes no size over a title whose runs mix sizes, on the deck or in an inserted file", async () => {
    const files = fileSlide(
      { left: 60, top: 30, width: 780, height: 44 },
      '<a:r><a:rPr sz="2350"/><a:t>Order intake</a:t></a:r><a:r><a:rPr sz="2000"/><a:t> by region</a:t></a:r>',
    );
    const deck = deck32({
      insertedSlides: (base64) =>
        files.insertedSlides(base64).map((slide) => ({
          ...slide,
          shapes: slide.shapes.map((shape) =>
            shape.role === "Title"
              ? {
                  ...shape,
                  left: 60,
                  top: 30,
                  width: 780,
                  height: 44,
                  formatBreaks: [12],
                }
              : shape,
          ),
        })),
    });
    titleOf(deck.slides[1]).formatBreaks = [3];
    const host = installFakePowerPoint(deck);
    summaryOf(
      await submit([addWide(LONG_TITLE), insertFile], {
        download: files.download,
      }),
    );
    await apply();
    expect(titleOf(deck.slides[2]).fontSize).toBeUndefined();
    expect(titleOf(deck.slides[1]).fontSize).toBe(32);
    expect(titleOf(deck.slides[0]).fontSize).toBeLessThan(32);
    expect(host.fontSizeWrites.length).toBe(5);
  });

  it("keeps an inserted title in its own box where the layout's would cover the slide's own picture", async () => {
    const files = fileSlide(
      { left: 60, top: 200, width: 780, height: 60 },
      '<a:r><a:rPr sz="2350"/><a:t>Order intake by region</a:t></a:r>',
      [pic("5", { left: 0, top: 0, width: 960, height: 180 }, "Banner")],
    );
    const deck = deck32({
      insertedSlides: (base64) =>
        files.insertedSlides(base64).map((slide) => ({
          ...slide,
          shapes: [
            {
              ...titleOf(slide),
              left: 60,
              top: 200,
              width: 780,
              height: 60,
              fontSize: 23.5,
            },
            {
              id: "5",
              name: "Banner",
              type: "Image",
              left: 0,
              top: 0,
              width: 960,
              height: 180,
            },
          ],
        })),
    });
    const host = installFakePowerPoint(deck);
    summaryOf(await submit([insertFile], { download: files.download }));
    const done = await apply();
    expect(titleOf(deck.slides[2])).toMatchObject({
      left: 60,
      top: 200,
      width: 780,
      height: 60,
      fontSize: 32,
    });
    expect(host.boxWrites.map(({ side }) => side).sort()).toEqual([
      "height",
      "left",
      "top",
      "width",
    ]);
    expect(
      done.slides?.find((slide) => slide.change === "inserted")?.title,
    ).toEqual({ pt: 32, flags: ["moved", "evened"] });
  });

  it("says new slides share one size where the deck has no slides on their layouts", async () => {
    const deck = deck32({
      slides: BOARD.map((id, i) => ({
        ...boardSlide(id, `Fictive slide ${i + 1}`),
        layoutId: PLAIN_LAYOUT_ID,
        masterId: PLAIN_MASTER_ID,
      })),
    });
    deck.masters!.push({
      id: PLAIN_MASTER_ID,
      name: "Plain",
      layouts: [{ id: PLAIN_LAYOUT_ID, name: "Plain title", shapes: [] }],
    });
    installFakePowerPoint(deck);
    const receipt = summaryOf(
      await submit([
        addWide(LONG_TITLE),
        { ...addWide("Next steps"), afterSlideId: S3 },
      ]),
    );
    expect(receipt.approval_preview.summary).toMatch(
      /New slides on the same layouts share one title size \([\d.]+ pt\)\./,
    );
    expect(receipt.approval_preview.summary).not.toMatch(/deck's titles/);
  });

  it("brings the deck's titles of the same group to the size the new title needs, as the card says", async () => {
    const deck = deck32();
    const host = installFakePowerPoint(deck);
    const receipt = summaryOf(await submit([addWide(LONG_TITLE)]));
    const summary = receipt.approval_preview.summary;
    expect(summary).toMatch(
      /Titles of the new slides need a smaller size than the deck's titles on the same layouts \(\d+(\.5)? pt\)\. The titles of slides 1, 2, 3, 4 change to match\./,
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

  it("claims no deck title evened out, nor an undo step for it, where the final batch failed before it", async () => {
    const files = fileSlide(
      { left: 60, top: 30, width: 780, height: 44 },
      `<a:r><a:rPr sz="3200"/><a:t>${LONG_TITLE}</a:t></a:r>`,
    );
    const deck = deck32({
      insertedSlides: (base64) =>
        files.insertedSlides(base64).map((slide) => ({
          ...slide,
          shapes: slide.shapes.map((shape) =>
            shape.role === "Title"
              ? { ...shape, text: LONG_TITLE, fontSize: 32 }
              : shape,
          ),
        })),
    });
    installFakePowerPoint(deck);
    const receipt = summaryOf(
      await submit([{ ...insertFile, applyLayoutId: WIDE_LAYOUT_ID }], {
        download: files.download,
      }),
    );
    expect(receipt.approval_preview.summary).toMatch(/change to match/);
    deck.failWrite = "font";
    const done = await apply();
    expect(done.changed ?? []).not.toContainEqual(
      expect.stringContaining("evened out"),
    );
    expect(done.left_out).toEqual(
      expect.arrayContaining([
        "slide 1: title or subline not confirmed as evened out",
      ]),
    );
    expect(deck.slides.map((slide) => titleOf(slide).fontSize)).toEqual([
      32, 32, 32, 32, 32,
    ]);
    expect(done.undo_steps).toBe(receipt.undo_steps - 1);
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

  it("says new titles need a smaller size where the deck's titles are larger than their layout's", async () => {
    const files = fileSlide(
      { left: 60, top: 30, width: 780, height: 44 },
      '<a:r><a:rPr sz="2350"/><a:t>Order intake by region</a:t></a:r>',
    );
    const deck = deck32({
      insertedSlides: (base64) =>
        files.insertedSlides(base64).map((slide) => ({
          ...slide,
          shapes: slide.shapes.map((shape) =>
            shape.role === "Title" ? { ...shape, fontSize: 23.5 } : shape,
          ),
        })),
    });
    deck.slides.forEach((slide) => {
      titleOf(slide).fontSize = 40;
    });
    installFakePowerPoint(deck);
    const receipt = summaryOf(
      await submit([insertFile], { download: files.download }),
    );
    expect(receipt.approval_preview.summary).toContain(
      "Titles of the new slides need a smaller size than the deck's titles on the same layouts (32 pt).",
    );
    expect(receipt.approval_preview.summary).not.toMatch(
      /take the size and place|change to match/,
    );
    await apply();
    expect(deck.slides.map((slide) => titleOf(slide).fontSize)).toEqual([
      40, 40, 32, 40, 40,
    ]);
  });

  it("grows an inserted title's box where its text needs more room at the deck's size", async () => {
    onTestFinished(setPowerPointFit({ slack_lines: 0 }));
    const text =
      "Order intake by region, by fictive product line and by quarter against plan";
    const files = fileSlide(
      { left: 60, top: 30, width: 780, height: 44 },
      `<a:r><a:rPr sz="3200"/><a:t>${text}</a:t></a:r>`,
    );
    const deck = deck32({
      insertedSlides: (base64) =>
        files.insertedSlides(base64).map((slide) => ({
          ...slide,
          shapes: slide.shapes.map((shape) =>
            shape.role === "Title" ? { ...shape, text, fontSize: 32 } : shape,
          ),
        })),
    });
    const host = installFakePowerPoint(deck);
    summaryOf(
      await submit([{ ...insertFile, applyLayoutId: WIDE_LAYOUT_ID }], {
        download: files.download,
      }),
    );
    const done = await apply();
    const title = titleOf(deck.slides[2]);
    expect(title).toMatchObject({ left: 60, width: 780, fontSize: 32 });
    expect(title.height).toBeGreaterThan(44);
    expect(host.fontSizeWrites).toEqual([]);
    expect(
      done.slides?.find((slide) => slide.change === "inserted")?.title,
    ).toEqual({ pt: 32, flags: ["grown", "evened"] });
    expect(
      deck.slides.slice(0, 2).map((slide) => titleOf(slide).height),
    ).toEqual([44, 44]);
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
