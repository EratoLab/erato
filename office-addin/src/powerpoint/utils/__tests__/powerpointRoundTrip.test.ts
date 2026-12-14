import { i18n } from "@lingui/core";
import * as CFB from "cfb";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import { BOARD, boardDeck } from "../../../test/mocks/powerpoint/boardDeck";
import {
  CHANGE_SUPPORT,
  applyChange,
  issueCodes,
  receiptOf,
  stageAndApply,
  submitChange,
} from "../../../test/mocks/powerpoint/changeRun";
import {
  installFakePowerPoint,
  removeFakePowerPoint,
  requirementsUpTo,
} from "../../../test/mocks/powerpoint/fakePowerPoint";
import { buildPptx } from "../../../test/mocks/powerpoint/pptxFixture";
import { buildSlideExport } from "../../../test/mocks/powerpoint/slideExportFixture";
import { EditablePackage, OOXML_REL } from "../../../utils/officePackage";
import { bytesSource, openOfficeZip } from "../../../utils/officeZipReader";
import { forgetPowerPointChangesForTests } from "../powerpointAcceptedChanges";
import { resetPowerPointApplyForTests } from "../powerpointApplyCall";
import { createPowerPointSubmissionExecutor } from "../powerpointChangeSubmission";
import {
  forgetChartsShownForTests,
  noteChartShown,
} from "../powerpointChartsShown";
import { capTextBytes } from "../powerpointFileContent";
import { forgetLayoutAnalysesForTests } from "../powerpointLayouts";
import { readPptxSlide } from "../powerpointPackage";
import { powerpointReadSupport } from "../powerpointReadSupport";
import { readPowerPointSlide } from "../powerpointReads";
import { forgetReplacedSlidesForTests, UNIT_TAG } from "../powerpointRoundTrip";
import { MAX_READ_NOTES_BYTES } from "../powerpointShapeRead";

import type {
  FakeDeck,
  FakeSlide,
} from "../../../test/mocks/powerpoint/fakePowerPoint";
import type { FixtureChart } from "../../../test/mocks/powerpoint/slideExportFixture";

vi.mock("@erato/frontend/library", async () => {
  const mock = await import("../../../test/helpers/eratoLibraryMock");
  return mock.createEratoLibraryMock({});
});

const [S1, S2, S3, S4] = BOARD;

beforeAll(() => i18n.loadAndActivate({ locale: "en", messages: {} }));
beforeEach(() => {
  forgetPowerPointChangesForTests();
  forgetLayoutAnalysesForTests();
  forgetReplacedSlidesForTests();
  forgetChartsShownForTests();
  resetPowerPointApplyForTests();
  globalThis.localStorage.clear();
});
afterEach(() => removeFakePowerPoint());

const PIPELINE: FixtureChart = {
  shapeId: "4",
  name: "Chart 3",
  title: "Pipeline by region",
  categories: ["North", "South", "West"],
  series: [
    { name: "2025", values: [12, 9, 15] },
    { name: "2026", values: [14, 11, 18] },
  ],
  table: true,
};

const bytesOf = (base64: string) =>
  Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));

/** The parts of a package, read without awaiting, as the fake host's insert needs. */
function partsOf(bytes: Uint8Array): Map<string, string> {
  const archive = CFB.read(bytes, { type: "array" });
  const parts = new Map<string, string>();
  archive.FullPaths.forEach((name, i) => {
    const content = archive.FileIndex[i].content;
    if (content && /\.(xml|rels)$/.test(name))
      parts.set(
        name.replace(/^Root Entry\//, ""),
        new TextDecoder().decode(content as Uint8Array),
      );
  });
  return parts;
}

function withPart(
  bytes: Uint8Array,
  part: string,
  edit: (xml: string) => string,
): Uint8Array {
  const archive = CFB.read(bytes, { type: "array" });
  const entry = CFB.find(archive, `Root Entry/${part}`)!;
  const content = new TextEncoder().encode(
    edit(new TextDecoder().decode(entry.content as Uint8Array)),
  );
  entry.content = content;
  entry.size = content.length;
  return new Uint8Array(
    CFB.write(archive, {
      type: "array",
      fileType: "zip",
      compression: true,
    }) as number[],
  );
}

/** The tags a package carries on its slide, as an insert that keeps them would show them. */
function packageTags(bytes: Uint8Array): Record<string, string> {
  const tags: Record<string, string> = {};
  for (const [name, xml] of partsOf(bytes))
    if (name.startsWith("ppt/tags/"))
      for (const match of xml.matchAll(
        /<p:tag name="([^"]+)" val="([^"]*)"\/>/g,
      ))
        tags[match[1]] = match[2];
  return tags;
}

/**
 * The board deck, slide 2 with a chart, notes and tags; each slide exports as its fixture, and an
 * insert puts in a copy of the target slide whose export is the inserted package, or what `keep`
 * makes of it.
 */
function roundTripDeck(
  keep: (inserted: Uint8Array, original: Uint8Array) => Uint8Array = (
    inserted,
  ) => inserted,
): FakeDeck {
  const deck = boardDeck();
  deck.slides[1].shapes.push({
    id: "4",
    name: "Chart 3",
    type: "Chart",
    left: 60,
    top: 120,
    width: 600,
    height: 300,
    tags: { TC_SHAPE: "c1" },
  });
  deck.slides[1].tags = { THINKCELL: "deck-7" };
  deck.slideExports = {
    [S1]: buildSlideExport({ sldId: 256, notes: ["Welcome everyone."] }),
    [S2]: buildSlideExport({
      sldId: 257,
      notes: ["Lead with the West."],
      charts: [PIPELINE],
    }),
    // An empty notes page: where exports may drop notes, only a notes page tells there are none.
    [S3]: buildSlideExport({ sldId: 258, hidden: true, notes: [] }),
    [S4]: buildSlideExport({
      sldId: 259,
      notes: [],
      charts: [{ ...PIPELINE, data: "linked" }],
    }),
  };
  deck.insertedSlides = (base64, options) => {
    const target = deck.slides.find(
      (slide) => slide.id === options?.targetSlideId,
    )!;
    const inserted = bytesOf(base64);
    const original =
      deck.slideExports?.[target.id] ?? target.exported ?? new Uint8Array();
    const exported = keep(inserted, original as Uint8Array);
    const copy: FakeSlide = {
      ...target,
      shapes: target.shapes.map((shape) => ({ ...shape, tags: undefined })),
      tags: packageTags(exported),
      exported,
    };
    return [copy];
  };
  return deck;
}

async function exportedSlide(bytes: Uint8Array) {
  return readPptxSlide(
    await openOfficeZip(bytesSource(bytes)),
    "ppt/slides/slide1.xml",
  );
}

describe("set_notes through the slide round trip", () => {
  it("replaces the slide with an updated copy in place, in two undo steps, and keeps its tags", async () => {
    const deck = roundTripDeck();
    const { host, receipt, result } = await stageAndApply(deck, [
      {
        op: "set_notes",
        slideId: S2,
        old: "Lead with the West.",
        paragraphs: ["Close with the outlook.", "Ask for questions."],
      },
    ]);
    expect(receipt.undo_steps).toBe(2);
    expect(receipt.approval_preview.actions).toEqual([
      "powerpoint.replace_slides",
    ]);
    expect(receipt.approval_preview.summary).toBe(
      "Tidy the board deck. Change 1 slide: replace the speaker notes of slide 2 with 2 paragraphs, starting “Close with the outlook.”. Slide 2: comments on it may not come along to the copy. Slide 2: links, zooms and custom shows that lead to it will no longer reach it once the copy replaces it. Slide 2 is replaced by an updated copy, as PowerPoint takes speaker notes, chart data and hidden slides only that way. To undo: click on the slide, then press Ctrl+Z 2 times.",
    );
    expect(host.inserts.map((insert) => insert.options)).toEqual([
      { formatting: "UseDestinationTheme", targetSlideId: S2 },
    ]);
    const copy = deck.slides[1];
    expect(deck.slides.map((slide) => slide.id)).toEqual([S1, copy.id, S3, S4]);
    expect(host.deletes).toEqual([S2]);
    expect(host.writeSyncs).toEqual([["insert"], ["tag", "tag", "delete"]]);
    expect(copy.tags).toEqual({ [UNIT_TAG]: S2, THINKCELL: "deck-7" });
    expect(copy.shapes.find((shape) => shape.id === "4")?.tags).toEqual({
      TC_SHAPE: "c1",
    });
    expect((await exportedSlide(copy.exported!)).notes).toBe(
      "Close with the outlook.\nAsk for questions.",
    );
    expect(result).toMatchObject({
      status: "applied",
      verified: true,
      undo_steps: 2,
      changed: [
        "slide 2: speaker notes changed; the slide was replaced by an updated copy",
      ],
      replacedSlideIds: { [S2]: copy.id },
      slides: [{ id: copy.id, position: 2, change: "updated", replaces: S2 }],
    });
  });

  it("lets later calls and reads name the slide by its old id, also after the pane reloads", async () => {
    const deck = roundTripDeck();
    await stageAndApply(deck, [
      {
        op: "set_notes",
        slideId: S2,
        old: "Lead with the West.",
        paragraphs: ["Close with the outlook."],
      },
    ]);
    const first = deck.slides[1].id;
    const { result } = await stageAndApply(deck, [
      { op: "hide_slide", slideId: S2 },
    ]);
    const second = deck.slides[1].id;
    expect(result.replacedSlideIds).toEqual({ [first]: second });
    expect(deck.slides[1].tags?.[UNIT_TAG]).toBe(`${S2} ${first}`);
    expect((await exportedSlide(deck.slides[1].exported!)).hidden).toBe(true);

    forgetReplacedSlidesForTests();
    installFakePowerPoint(deck);
    const read = await readPowerPointSlide(CHANGE_SUPPORT, {
      slideId: S2,
      startShape: null,
    });
    expect(read).toMatchObject({ ok: true, result: { slide: { id: second } } });
    const { answer } = await submitChange(deck, [
      { op: "unhide_slide", slideId: first },
    ]);
    expect(receiptOf(answer).approval_preview.summary).toContain(
      "show slide 2 in the slide show again",
    );
  });

  it("leaves an old id unresolved where a duplicated copy carries the same tag", async () => {
    const deck = roundTripDeck();
    await stageAndApply(deck, [
      {
        op: "set_notes",
        slideId: S2,
        old: "Lead with the West.",
        paragraphs: ["Close with the outlook."],
      },
    ]);
    const copy = deck.slides[1];
    deck.slides.splice(2, 0, { ...copy, id: "300#9000000001" });
    forgetReplacedSlidesForTests();
    installFakePowerPoint(deck);
    const read = await readPowerPointSlide(CHANGE_SUPPORT, {
      slideId: S2,
      startShape: null,
    });
    expect(read.ok).toBe(false);
    const { answer } = await submitChange(deck, [
      { op: "hide_slide", slideId: S2 },
    ]);
    expect(issueCodes(answer)).toEqual([
      ["/changes/0/slideId", "slide_not_found"],
    ]);
  });

  it("keeps the original and removes the copy where PowerPoint's copy lost the edit", async () => {
    const deck = roundTripDeck((_, original) => original);
    const { host, result } = await stageAndApply(deck, [
      {
        op: "set_notes",
        slideId: S2,
        old: "Lead with the West.",
        paragraphs: ["Close with the outlook."],
      },
    ]);
    expect(deck.slides.map((slide) => slide.id)).toEqual(BOARD);
    expect(host.deletes).toHaveLength(1);
    expect(host.deletes[0]).not.toBe(S2);
    expect(result).toMatchObject({
      status: "partial",
      undo_steps: 2,
      left_out: [
        "slide 2: speaker notes not changed, as PowerPoint's copy of the slide lost speaker notes; the slide stays as it was",
      ],
    });
    expect(result.replacedSlideIds).toBeUndefined();
  });

  it("keeps the original where PowerPoint's copy of a hidden slide came back shown", async () => {
    const deck = roundTripDeck((inserted) =>
      withPart(inserted, "ppt/slides/slide1.xml", (xml) =>
        xml.replace(' show="0"', ""),
      ),
    );
    const { host, result } = await stageAndApply(deck, [
      { op: "set_notes", slideId: S3, old: "", paragraphs: ["Backup only."] },
    ]);
    expect(deck.slides.map((slide) => slide.id)).toEqual(BOARD);
    expect(host.deletes).toHaveLength(1);
    expect(host.deletes[0]).not.toBe(S3);
    expect(result).toMatchObject({
      status: "partial",
      left_out: [
        "slide 3: speaker notes not changed, as PowerPoint's copy of the slide lost hidden state; the slide stays as it was",
      ],
    });
  });

  it("writes nothing where the notes changed between the check and the apply", async () => {
    const deck = roundTripDeck();
    const { host, callId } = await submitChange(deck, [
      {
        op: "set_notes",
        slideId: S2,
        old: "Lead with the West.",
        paragraphs: ["Close with the outlook."],
      },
    ]);
    deck.slideExports![S2] = buildSlideExport({
      sldId: 257,
      notes: ["Typed by the user meanwhile."],
      charts: [PIPELINE],
    });
    const result = await applyChange(callId);
    expect(result).toMatchObject({
      status: "stale",
      left_out: ["slide 2: the speaker notes changed since the check"],
    });
    expect(host.inserts).toEqual([]);
  });

  it("asks for the notes as read, and refuses other operations on the same slide", async () => {
    const deck = roundTripDeck();
    const stale = await submitChange(deck, [
      {
        op: "set_notes",
        slideId: S2,
        old: "Something older.",
        paragraphs: ["x"],
      },
    ]);
    expect(issueCodes(stale.answer)).toEqual([
      ["/changes/0/old", "notes_mismatch"],
    ]);
    const mixed = await submitChange(deck, [
      {
        op: "set_notes",
        slideId: S2,
        old: "Lead with the West.",
        paragraphs: ["x"],
      },
      {
        op: "replace_text",
        slideId: S2,
        shapeId: "2",
        find: "Revenue",
        replace: "Sales",
        occurrence: null,
      },
    ]);
    expect(issueCodes(mixed.answer)).toEqual([["/changes/1", "conflict"]]);
  });

  it("refuses to replace notes longer than a read shows, cut or whole, so their end is never dropped", async () => {
    const long = `${"Q3 was our best quarter so far. ".repeat(190)}This last sentence lies past what any read shows.`;
    expect(new TextEncoder().encode(long).length).toBeGreaterThan(6000);
    const deck = roundTripDeck();
    deck.slideExports![S2] = buildSlideExport({
      sldId: 257,
      notes: [long],
      charts: [PIPELINE],
    });
    // As every read shows them: cut at the reads' limit with the cut mark.
    const shown = capTextBytes(long, MAX_READ_NOTES_BYTES);
    expect(shown).toMatch(/…\[cut: \d+ more characters\]$/);
    for (const old of [
      shown,
      long,
      shown.replace(/…\[cut: \d+ more characters\]$/, ""),
    ]) {
      const { answer, host } = await submitChange(deck, [
        {
          op: "set_notes",
          slideId: S2,
          old,
          paragraphs: ["Q3, at 238.6 million, was our best quarter so far."],
        },
      ]);
      expect(issueCodes(answer)).toEqual([["/changes/0/old", "invalid"]]);
      expect(JSON.stringify(answer)).toContain(
        "longer than a read shows (4000 bytes), so set_notes would drop their end",
      );
      expect(host.writeSyncs).toEqual([]);
    }
    // New notes that carry the cut mark are refused too, on notes of any length.
    const { answer } = await submitChange(roundTripDeck(), [
      {
        op: "set_notes",
        slideId: S2,
        old: "Lead with the West.",
        paragraphs: ["Lead with the West…[cut: 120 more characters]"],
      },
    ]);
    expect(issueCodes(answer)).toEqual([
      ["/changes/0/paragraphs/0", "invalid"],
    ]);
  });

  it("takes old as the deck read shows it, escapes and all", async () => {
    const deck = roundTripDeck();
    deck.slideExports![S2] = buildSlideExport({
      sldId: 257,
      notes: ["Use the {region} figures from the appendix."],
      charts: [PIPELINE],
    });
    const { answer } = await submitChange(deck, [
      {
        op: "set_notes",
        slideId: S2,
        // As the deck read writes the line: braces escaped.
        old: "Use the \\{region\\} figures from the appendix.",
        paragraphs: ["Use the regional figures."],
      },
    ]);
    expect(receiptOf(answer).undo_steps).toBe(2);
  });

  it("refuses the cut mark anywhere in new notes, and never quotes cut notes in a mismatch", async () => {
    for (const text of [
      "Lead with the West…[cut: 120 more characters] and then the East.",
      "Lead with the West…[cut: 120 more characters].",
    ]) {
      const { answer } = await submitChange(roundTripDeck(), [
        {
          op: "set_notes",
          slideId: S2,
          old: "Lead with the West.",
          paragraphs: [text],
        },
      ]);
      expect(issueCodes(answer)).toEqual([
        ["/changes/0/paragraphs/0", "invalid"],
      ]);
    }
    const long = `Use the {region} figures. ${"Pipeline grew in every quarter. ".repeat(10)}`;
    const deck = roundTripDeck();
    deck.slideExports![S2] = buildSlideExport({
      sldId: 257,
      notes: [long],
      charts: [PIPELINE],
    });
    const { answer } = await submitChange(deck, [
      {
        op: "set_notes",
        slideId: S2,
        old: "Something older.",
        paragraphs: ["X."],
      },
    ]);
    expect(issueCodes(answer)).toEqual([["/changes/0/old", "notes_mismatch"]]);
    const message = JSON.stringify(answer);
    expect(message).not.toMatch(/\[cut: \d+ more characters\]/);
    expect(message).toContain(
      "The speaker notes changed since your read: read the slide again with powerpoint_read_slide",
    );
  });

  it("says on the card that new notes of several paragraphs replace the notes whole", async () => {
    const { receipt } = await stageAndApply(roundTripDeck(), [
      {
        op: "set_notes",
        slideId: S2,
        old: "Lead with the West.",
        paragraphs: ["Lead with the East.", "", "Close with the outlook."],
      },
    ]);
    expect(receipt.approval_preview.summary).toContain(
      "replace the speaker notes of slide 2 with 2 paragraphs, starting “Lead with the East.”",
    );
  });

  it("stays a flag where the host has no round trip, accepted with nothing to apply when nothing else is written", async () => {
    const host = installFakePowerPoint(roundTripDeck());
    const executor = createPowerPointSubmissionExecutor({
      support: { ...CHANGE_SUPPORT, roundTrip: false },
      readEnabled: () => true,
      presentationName: () => "Board review",
      identity: () => null,
      mac: () => false,
    });
    const answer = await executor(
      {
        intent: "Update the notes",
        changes: [
          {
            op: "set_notes",
            slideId: S2,
            old: "Lead with the West.",
            paragraphs: ["Close with the outlook."],
          },
        ],
      },
      { toolCallId: "flag-1", messageId: "m1", chatId: "c1" },
    );
    // A call of flags alone is accepted with nothing to apply (no card, no correction attempt).
    const result = receiptOf(answer);
    expect(result).toMatchObject({ nothing_to_apply: true });
    expect(result.flags).toEqual([
      expect.objectContaining({
        from: "/changes/0",
        slide: 2,
        kind: "speaker_notes",
        excerpt: "Lead with the West.",
        proposed: "Close with the outlook.",
      }),
    ]);
    expect(host.writeSyncs).toEqual([]);
  });
});

describe("hide_slide and unhide_slide", () => {
  it("shows a hidden slide again and refuses to hide it twice", async () => {
    const deck = roundTripDeck();
    const twice = await submitChange(deck, [{ op: "hide_slide", slideId: S3 }]);
    expect(issueCodes(twice.answer)).toEqual([["/changes/0", "invalid"]]);
    const { result } = await stageAndApply(deck, [
      { op: "unhide_slide", slideId: S3 },
    ]);
    expect(result).toMatchObject({
      status: "applied",
      changed: [
        "slide 3: shown in the slide show again changed; the slide was replaced by an updated copy",
      ],
    });
    expect((await exportedSlide(deck.slides[2].exported!)).hidden).toBe(false);
  });
});

describe("set_chart_data through the slide round trip", () => {
  it("writes an embedded chart's data together with the slide's notes in one copy", async () => {
    const deck = roundTripDeck();
    const { host, receipt, result } = await stageAndApply(deck, [
      {
        op: "set_chart_data",
        slideId: S2,
        shapeId: "4",
        title: null,
        categoryAxisTitle: null,
        valueAxisTitle: "",
        categories: ["North", "South", "West", "East"],
        series: [
          { index: 0, name: null, values: [12, 9, 15, 7] },
          { index: 1, name: null, values: [14, 11, 18, 9] },
        ],
        addSeries: null,
        dataLabels: null,
      },
      {
        op: "set_notes",
        slideId: S2,
        old: "Lead with the West.",
        paragraphs: ["East is new this year."],
      },
    ]);
    expect(receipt.undo_steps).toBe(2);
    // Every change the user approves is named: the chart and the notes alike.
    expect(receipt.approval_preview.summary).toContain(
      "on slide 2 change “Chart 3”: values of “2025”, “2026”, categories (3 → 4), axis titles; give slide 2 the speaker notes “East is new this year.”",
    );
    expect(receipt.approval_preview.summary).not.toMatch(/and \d+ more/);
    expect(host.inserts).toHaveLength(1);
    const copy = await exportedSlide(deck.slides[1].exported!);
    expect(copy.notes).toBe("East is new this year.");
    expect(copy.shapes.find((shape) => shape.id === "4")?.chart).toMatchObject({
      categories: ["North", "South", "West", "East"],
      series: [
        { name: "2025", values: [12, 9, 15, 7] },
        { name: "2026", values: [14, 11, 18, 9] },
      ],
    });
    expect(result.status).toBe("applied");
  });

  it("refuses chart points edited since the read the change came from, with their current values, once", async () => {
    // The deck read showed the chart as last saved: West 2026 at 15, not the 18 it is now.
    noteChartShown("m1", S2, "4", {
      categories: ["North", "South", "West"],
      series: [{ values: [12, 9, 15] }, { values: [14, 11, 15] }],
    });
    const change = (west: number) => [
      {
        op: "set_chart_data",
        slideId: S2,
        shapeId: "4",
        title: null,
        categoryAxisTitle: null,
        valueAxisTitle: null,
        categories: null,
        series: [{ index: 1, name: null, values: [16, 11, west] }],
        addSeries: null,
        dataLabels: null,
      },
    ];
    const stale = await submitChange(roundTripDeck(), change(15));
    expect(issueCodes(stale.answer)).toEqual([
      ["/changes/0/series", "chart_mismatch"],
    ]);
    expect(JSON.stringify(stale.answer)).toContain(
      "in “2026” West is 18, not 15 (all values now [14,11,18])",
    );
    expect(stale.host.writeSyncs).toEqual([]);
    // The error showed the data as it is now: the change built on it goes through.
    const fixed = await submitChange(roundTripDeck(), change(18));
    expect(receiptOf(fixed.answer).undo_steps).toBe(2);
    // A point the read showed as it is now, or one the change leaves as it is now, is no conflict.
    forgetChartsShownForTests();
    noteChartShown("m1", S2, "4", {
      categories: ["North", "South", "West"],
      series: [{ values: [12, 9, 15] }, { values: [14, 11, 15] }],
    });
    const kept = await submitChange(roundTripDeck(), change(18));
    expect(kept.answer.ok).toBe(true);
    // No read in this request: nothing to compare with.
    forgetChartsShownForTests();
    const unread = await submitChange(roundTripDeck(), change(15));
    expect(unread.answer.ok).toBe(true);
  });

  it("flags a linked chart and says why, accepted with nothing to apply when nothing else is written", async () => {
    const deck = roundTripDeck();
    const { answer, host } = await submitChange(deck, [
      {
        op: "set_chart_data",
        slideId: S4,
        shapeId: "4",
        title: "Pipeline 2026",
      },
    ]);
    const result = receiptOf(answer);
    expect(result).toMatchObject({ nothing_to_apply: true });
    expect(result.warnings).toContain(
      "Slide 4: the data of “Chart 3” is flagged, not written: it comes from a workbook outside the presentation.",
    );
    expect(result.flags).toEqual([
      expect.objectContaining({
        from: "/changes/0",
        slide: 4,
        kind: "chart",
        shape: "Chart 3",
        proposed: "title: Pipeline 2026",
      }),
    ]);
    expect(host.writeSyncs).toEqual([]);
  });

  it("refuses a category list for a chart longer than the reads show, and labels the read cut", async () => {
    const deck = roundTripDeck();
    const days = Array.from({ length: 365 }, (_, i) => `Day ${i + 1}`);
    deck.slideExports![S2] = buildSlideExport({
      sldId: 257,
      notes: [],
      charts: [
        {
          ...PIPELINE,
          table: false,
          categories: days,
          series: PIPELINE.series.map((s) => ({
            name: s.name,
            values: days.map((_, i) => i),
          })),
        },
      ],
    });
    const shown = days.slice(0, 200);
    const cut = await submitChange(deck, [
      {
        op: "set_chart_data",
        slideId: S2,
        shapeId: "4",
        categories: shown,
        series: [0, 1].map((index) => ({
          index,
          values: shown.map((_, i) => i + 1),
        })),
      },
    ]);
    expect(issueCodes(cut.answer)).toEqual([
      ["/changes/0/categories", "invalid"],
    ]);
    const marked = await submitChange(roundTripDeck(), [
      {
        op: "set_chart_data",
        slideId: S2,
        shapeId: "4",
        series: [{ index: 0, name: "Pipeline…[cut: 12 more characters]" }],
      },
    ]);
    expect(issueCodes(marked.answer)).toEqual([
      ["/changes/0/series/0/name", "invalid"],
    ]);
  });

  it("asks for whole lists where the categories change", async () => {
    const { answer } = await submitChange(roundTripDeck(), [
      {
        op: "set_chart_data",
        slideId: S2,
        shapeId: "4",
        categories: ["North", "South", "West", "East"],
        series: [{ index: 0, values: [1, 2, 3, 4] }],
      },
    ]);
    expect(issueCodes(answer)).toEqual([["/changes/0", "invalid"]]);
  });
});

describe("links into a slide the round trip replaces", () => {
  const PC = powerpointReadSupport(requirementsUpTo("1.10"), {
    platform: "PC",
    fileApi: true,
  });

  /** The board deck's file: slide 1 links to slide 2, slide 4 zooms to it, one custom show lists it. */
  async function linkedFile() {
    const pkg = await EditablePackage.open(
      buildPptx([256, 257, 258, 259].map((sldId) => ({ sldId, shapes: [] }))),
    );
    await pkg.addRelationship(
      "ppt/slides/slide1.xml",
      OOXML_REL.slide,
      "ppt/slides/slide2.xml",
    );
    const edit = async (part: string, change: (xml: string) => string) =>
      pkg.putBytes(
        part,
        new TextEncoder().encode(
          change(new TextDecoder().decode(await pkg.bytes(part))),
        ),
      );
    await edit("ppt/slides/slide4.xml", (xml) =>
      xml.replace(
        "</p:spTree>",
        '<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="5" name="Slide Zoom 4"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm/><a:graphic><a:graphicData uri="http://schemas.microsoft.com/office/powerpoint/2016/slidezoom"><pslz:sldZm xmlns:pslz="http://schemas.microsoft.com/office/powerpoint/2016/slidezoom"><pslz:sldZmObj sldId="257" cId="0"/></pslz:sldZm></a:graphicData></a:graphic></p:graphicFrame></p:spTree>',
      ),
    );
    await edit("ppt/presentation.xml", (xml) =>
      xml.replace(
        "</p:presentation>",
        '<p:custShowLst><p:custShow name="Short version" id="0"><p:sldLst><p:sld r:id="rId2"/></p:sldLst></p:custShow></p:custShowLst></p:presentation>',
      ),
    );
    return pkg.save();
  }

  async function submitOnPc(deck: FakeDeck, changes: unknown[]) {
    installFakePowerPoint(deck);
    return receiptOf(
      await createPowerPointSubmissionExecutor({
        support: PC,
        readEnabled: () => true,
        presentationName: () => "Board review",
        identity: () => null,
        mac: () => false,
      })(
        { intent: "Update the deck", changes },
        { toolCallId: "links-1", messageId: "m1", chatId: "c1" },
      ),
    );
  }

  it("names the slides and custom shows that lead to it, where the current file is read", async () => {
    const deck = roundTripDeck();
    deck.file = { bytes: await linkedFile() };
    const receipt = await submitOnPc(deck, [
      {
        op: "set_notes",
        slideId: S2,
        old: "Lead with the West.",
        paragraphs: ["Close with the outlook."],
      },
    ]);
    expect(receipt.warnings).toContain(
      "Slide 2: links or zooms on slides 1, 4 and the custom shows “Short version” lead to it and will no longer reach it once its copy replaces it.",
    );
    expect(receipt.approval_preview.summary).toContain(
      "Slide 2: links or zooms on slides 1, 4 and the custom shows “Short version” will no longer reach it once the copy replaces it.",
    );
  });

  it("says nothing of links where the file shows none, and says it generally where the file cannot be read", async () => {
    const linked = roundTripDeck();
    linked.file = { bytes: await linkedFile() };
    const quiet = await submitOnPc(linked, [
      { op: "unhide_slide", slideId: S3 },
    ]);
    expect(quiet.warnings.join(" ")).not.toContain("no longer reach it");

    const unread = roundTripDeck();
    const general = await submitOnPc(unread, [
      { op: "unhide_slide", slideId: S3 },
    ]);
    expect(general.warnings).toContain(
      "Slide 3: links, zooms and custom shows elsewhere in the deck that lead to it will no longer reach it once its copy replaces it; the deck was not read to find them.",
    );
  });
});

describe("links out of a slide the round trip would replace", () => {
  const ACTION_BUTTON =
    '<p:sp><p:nvSpPr><p:cNvPr id="9" name="Action Button: Go to slide 4"><a:hlinkClick r:id="" action="ppaction://hlinksldjump"/></p:cNvPr><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr/></p:sp>';
  const SLIDE_ZOOM =
    '<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="9" name="Slide Zoom 1"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm/><a:graphic><a:graphicData uri="http://schemas.microsoft.com/office/powerpoint/2016/slidezoom"><pslz:sldZm xmlns:pslz="http://schemas.microsoft.com/office/powerpoint/2016/slidezoom"><pslz:sldZmObj sldId="259" cId="0"/></pslz:sldZm></a:graphicData></a:graphic></p:graphicFrame>';
  const NEXT_SLIDE =
    '<p:sp><p:nvSpPr><p:cNvPr id="9" name="Action Button: Next"><a:hlinkClick r:id="" action="ppaction://hlinkshowjump?jump=nextslide"/></p:cNvPr><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr/></p:sp>';

  const withShape = (xml: string) => {
    const deck = roundTripDeck();
    const exported = deck.slideExports![S2] as Uint8Array;
    const part = [...partsOf(exported).keys()].find((name) =>
      /^ppt\/slides\/slide\d+\.xml$/.test(name),
    )!;
    deck.slideExports![S2] = withPart(exported, part, (slide) =>
      slide.replace("</p:spTree>", `${xml}</p:spTree>`),
    );
    return deck;
  };
  const notesChange = [
    {
      op: "set_notes",
      slideId: S2,
      old: "Lead with the West.",
      paragraphs: ["Close with the outlook."],
    },
  ];

  it("keeps an agenda slide with zooms or action buttons to given slides as a flag, and says why", async () => {
    for (const shape of [ACTION_BUTTON, SLIDE_ZOOM]) {
      const { answer, host } = await submitChange(
        withShape(shape),
        notesChange,
      );
      const result = receiptOf(answer);
      expect(result).toMatchObject({ nothing_to_apply: true });
      expect(result.warnings).toContain(
        "Slide 2: it leads to other slides through a zoom, action button or link that a copy would lose, so its notes, chart data or hidden state are flagged, not written.",
      );
      expect(result.flags).toEqual([
        expect.objectContaining({ from: "/changes/0", kind: "speaker_notes" }),
      ]);
      expect(host.writeSyncs).toEqual([]);
    }
  });

  it("copies a slide whose buttons only jump relative to it (next, previous)", async () => {
    const { receipt, result } = await stageAndApply(
      withShape(NEXT_SLIDE),
      notesChange,
    );
    expect(receipt.undo_steps).toBe(2);
    expect(result.status).toBe("applied");
  });
});

describe("what a round trip refuses, and what it keeps when the slide changes meanwhile", () => {
  const PC = powerpointReadSupport(requirementsUpTo("1.10"), {
    platform: "PC",
    fileApi: true,
  });

  async function submitWith(
    support: ReturnType<typeof powerpointReadSupport>,
    deck: FakeDeck,
    changes: unknown[],
  ) {
    const host = installFakePowerPoint(deck);
    const answer = await createPowerPointSubmissionExecutor({
      support,
      readEnabled: () => true,
      presentationName: () => "Board review",
      identity: () => null,
      mac: () => false,
    })(
      { intent: "Update the deck", changes },
      { toolCallId: "refuse-1", messageId: "m1", chatId: "c1" },
    );
    return { host, answer };
  }

  it("takes at most three slides per call", async () => {
    const { answer } = await submitChange(roundTripDeck(), [
      { op: "hide_slide", slideId: S1 },
      { op: "hide_slide", slideId: S2 },
      { op: "unhide_slide", slideId: S3 },
      { op: "hide_slide", slideId: S4 },
    ]);
    expect(issueCodes(answer)).toEqual([["/changes/3", "too_many_changes"]]);
  });

  it("reads an export without a notes page as notes unknown where exports may drop notes", async () => {
    const deck = roundTripDeck();
    deck.slideExports![S2] = buildSlideExport({
      sldId: 257,
      charts: [PIPELINE],
    });
    const mac = await submitChange(deck, [{ op: "hide_slide", slideId: S2 }]);
    const macResult = receiptOf(mac.answer);
    expect(macResult).toMatchObject({ nothing_to_apply: true });
    expect(macResult.warnings).toContain(
      "Slide 2: PowerPoint's export does not show whether it has speaker notes, which the updated copy that would replace it could lose, so its notes, chart data or hidden state are flagged, not written.",
    );
    expect(macResult.flags).toEqual([
      expect.objectContaining({ from: "/changes/0", slide: 2 }),
    ]);
    expect(mac.host.writeSyncs).toEqual([]);

    // Where exports are known to keep notes, the same export means the slide has none.
    const pc = await submitWith(PC, deck, [{ op: "hide_slide", slideId: S2 }]);
    expect(receiptOf(pc.answer).undo_steps).toBe(2);
  });

  it("keeps a slide with comments as it is, seen in its export or in the current file", async () => {
    const commented = roundTripDeck();
    commented.slideExports![S2] = buildSlideExport({
      sldId: 257,
      notes: ["Lead with the West."],
      comments: true,
    });
    const exported = await submitChange(commented, [
      { op: "hide_slide", slideId: S2 },
    ]);
    const exportedResult = receiptOf(exported.answer);
    expect(exportedResult).toMatchObject({ nothing_to_apply: true });
    expect(exportedResult.warnings).toContain(
      "Slide 2: it has comments, and the updated copy that would replace it keeps no comment thread, so its notes, chart data or hidden state are flagged, not written.",
    );
    expect(exported.host.writeSyncs).toEqual([]);
    expect(exported.host.exports).toBe(1);

    // The export drops the comments; the current file shows them.
    const dropped = roundTripDeck();
    const pkg = await EditablePackage.open(
      buildPptx([256, 257, 258, 259].map((sldId) => ({ sldId, shapes: [] }))),
    );
    await pkg.addRelationship(
      "ppt/slides/slide2.xml",
      "http://schemas.microsoft.com/office/2018/10/relationships/comments",
      "ppt/comments/modernComment_101_0.xml",
    );
    dropped.file = { bytes: await pkg.save() };
    const file = await submitWith(PC, dropped, [
      { op: "hide_slide", slideId: S2 },
    ]);
    const fileResult = receiptOf(file.answer);
    expect(fileResult).toMatchObject({ nothing_to_apply: true });
    expect(fileResult.warnings.join(" ")).toContain("Slide 2: it has comments");
    expect(file.host.writeSyncs).toEqual([]);

    // Where the current file shows none, the card does not warn about comments.
    const clean = roundTripDeck();
    clean.file = {
      bytes: buildPptx(
        [256, 257, 258, 259].map((sldId) => ({ sldId, shapes: [] })),
      ),
    };
    const quiet = await submitWith(PC, clean, [
      { op: "hide_slide", slideId: S2 },
    ]);
    expect(receiptOf(quiet.answer).warnings.join(" ")).not.toContain(
      "comments",
    );
  });

  it("keeps the original and takes out the copy where the slide was edited while the change was written", async () => {
    const deck = roundTripDeck();
    const insert = deck.insertedSlides as (
      base64: string,
      options?: PowerPoint.InsertSlideOptions,
    ) => FakeSlide[];
    deck.insertedSlides = (base64, options) => {
      // The user types on the slide between the write's first read and its copy check.
      deck.slideExports![S2] = buildSlideExport({
        sldId: 257,
        title: "Typed meanwhile",
        notes: ["Lead with the West."],
        charts: [PIPELINE],
      });
      return insert(base64, options);
    };
    const { host, result } = await stageAndApply(deck, [
      { op: "hide_slide", slideId: S2 },
    ]);
    expect(deck.slides.map((slide) => slide.id)).toEqual(BOARD);
    expect(host.deletes).toHaveLength(1);
    expect(host.deletes[0]).not.toBe(S2);
    expect(host.writeSyncs).toEqual([["insert"], ["delete"]]);
    expect(result).toMatchObject({
      status: "partial",
      undo_steps: 2,
      left_out: [
        "slide 2: hidden in the slide show not changed, as the slide was edited while the change was written, or PowerPoint did not hand it over again; the slide stays as it was: read it again before you change it",
      ],
    });
    expect(result.replacedSlideIds).toBeUndefined();
  });

  it("swaps each slide in a sync of its own, so a failed final batch leaves no slide twice", async () => {
    const deck = roundTripDeck();
    deck.failWrite = "text";
    const { host, receipt, result } = await stageAndApply(deck, [
      { op: "unhide_slide", slideId: S3 },
      {
        op: "set_notes",
        slideId: S2,
        old: "Lead with the West.",
        paragraphs: ["Close with the outlook."],
      },
      {
        op: "replace_text",
        slideId: S1,
        shapeId: "2",
        find: "Board",
        replace: "Board review",
        occurrence: null,
      },
    ]);
    expect(receipt.undo_steps).toBe(5);
    // Slide 3, then slide 2; the final batch with the text fails and lands nothing.
    expect(host.writeSyncs).toEqual([
      ["insert"],
      ["delete"],
      ["insert"],
      ["tag", "tag", "delete"],
    ]);
    expect(result).toMatchObject({
      reason: "host_error:final",
      undo_steps: 4,
      left_out: ["slide 1: text of “Title 1” not as intended"],
    });
    expect(deck.slides.map((slide) => slide.id)).not.toContain(S2);
    expect(deck.slides.map((slide) => slide.id)).not.toContain(S3);
    expect(deck.slides).toHaveLength(4);
    expect(result.changed).toEqual(
      expect.arrayContaining([
        expect.stringMatching(
          /^slide 2: speaker notes changed; the slide was replaced/,
        ),
        expect.stringMatching(
          /^slide 3: shown in the slide show again changed; the slide was replaced/,
        ),
      ]),
    );
    expect(Object.keys(result.replacedSlideIds ?? {}).sort()).toEqual(
      [S2, S3].sort(),
    );
  });

  it("says the old slide is still there, not that it was replaced, where the swap failed", async () => {
    const deck = roundTripDeck();
    deck.failWrite = "tag";
    const { result } = await stageAndApply(deck, [
      {
        op: "set_notes",
        slideId: S2,
        old: "Lead with the West.",
        paragraphs: ["Close with the outlook."],
      },
    ]);
    expect(deck.slides).toHaveLength(5);
    expect(result).toMatchObject({
      reason: "host_error:replace",
      undo_steps: 1,
      changed: [],
      left_out: [
        "slide 2: speaker notes written to its updated copy at slide 3, but the old slide is still there at slide 2",
      ],
    });
    expect(result.replacedSlideIds).toBeUndefined();
  });
});
