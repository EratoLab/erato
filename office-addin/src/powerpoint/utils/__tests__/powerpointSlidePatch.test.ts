import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { buildSlideExport } from "../../../test/mocks/powerpoint/slideExportFixture";
import { EditablePackage, OOXML_REL } from "../../../utils/officePackage";
import { bytesSource, openOfficeZip } from "../../../utils/officeZipReader";
import { ChartWorkbook } from "../powerpointChartWorkbook";
import { readPptxSlide } from "../powerpointPackage";
import {
  copyLosses,
  patchSlideExport,
  readExportFacts,
} from "../powerpointSlidePatch";

import type { FixtureChart } from "../../../test/mocks/powerpoint/slideExportFixture";
import type { PowerPointChartOut } from "../powerpointPackage";
import type { SlideEdits } from "../powerpointSlidePatch";

/** One-slide packages cut from the saved six-slide deck (fictive, PowerPoint's own XML). */
const saved = (name: string) =>
  new Uint8Array(
    readFileSync(
      `${process.cwd()}/src/test/fixtures/powerpoint/roundtrip/${name}`,
    ),
  );

const PIPELINE: FixtureChart = {
  shapeId: "4",
  title: "Pipeline by region",
  categories: ["North", "South", "West"],
  series: [
    { name: "2025", values: [12, 9, 15] },
    { name: "2026", values: [14, 11, 18] },
  ],
  table: true,
};

async function slideOf(bytes: Uint8Array) {
  const zip = await openOfficeZip(bytesSource(bytes));
  return readPptxSlide(zip, "ppt/slides/slide1.xml");
}

async function chartOf(
  bytes: Uint8Array,
  id = "4",
): Promise<PowerPointChartOut> {
  const slide = await slideOf(bytes);
  return slide.shapes.find((shape) => shape.id === id)!.chart!;
}

async function sheetOf(bytes: Uint8Array) {
  const pkg = await EditablePackage.open(bytes);
  const workbook = await ChartWorkbook.open(
    await pkg.bytes("ppt/embeddings/Microsoft_Excel_Worksheet1.xlsx"),
  );
  const book = await EditablePackage.open(
    await pkg.bytes("ppt/embeddings/Microsoft_Excel_Worksheet1.xlsx"),
  );
  const table = (await book.xml("xl/tables/table1.xml")).documentElement;
  return {
    cell: (r: number, c: number) => workbook.get("Sheet1", r, c).value,
    tableRef: table.getAttribute("ref"),
    columns: Array.from(table.getElementsByTagName("tableColumn")).map((el) =>
      el.getAttribute("name"),
    ),
  };
}

const refusal = (bytes: Uint8Array, edits: SlideEdits) =>
  patchSlideExport(bytes, edits).then(
    () => null,
    (error: { code?: string }) => error.code ?? String(error),
  );

describe("patchSlideExport: speaker notes and the hidden state", () => {
  it("rewrites the notes of a PowerPoint export and copies every other part as stored", async () => {
    const input = saved("notes-bullets.pptx");
    const outcome = await patchSlideExport(input, {
      notes: {
        paragraphs: ["Open with the margin.", "Then the risks.", "Close."],
        expect: "Open with the numbers.\nThen ask for questions.",
      },
    });
    expect(outcome.before.notes).toBe(
      "Open with the numbers.\nThen ask for questions.",
    );
    expect((await slideOf(outcome.bytes)).notes).toBe(
      "Open with the margin.\nThen the risks.\nClose.",
    );
    const before = await openOfficeZip(bytesSource(input));
    const after = await openOfficeZip(bytesSource(outcome.bytes));
    for (const part of [
      "docProps/thumbnail.jpeg",
      "ppt/slideMasters/slideMaster1.xml",
      "ppt/slides/slide1.xml",
    ]) {
      const [a, b] = [await before.packed(part), await after.packed(part)];
      expect([b.method, b.crc, [...b.data]]).toEqual([
        a.method,
        a.crc,
        [...a.data],
      ]);
    }
  });

  it("refuses notes that changed since the check", async () => {
    expect(
      await refusal(saved("notes-bullets.pptx"), {
        notes: { paragraphs: ["x"], expect: "Something else." },
      }),
    ).toBe("stale");
  });

  it("adds a notes page, and a notes master with its own theme where the export has none", async () => {
    const withMaster = await patchSlideExport(
      buildSlideExport({ sldId: 300 }),
      { notes: { paragraphs: ["First point."] } },
    );
    expect((await slideOf(withMaster.bytes)).notes).toBe("First point.");
    expect(withMaster.warnings).toEqual([]);

    const bare = await patchSlideExport(
      buildSlideExport({ sldId: 300, notesMaster: false }),
      { notes: { paragraphs: ["First point.", "Second point."] } },
    );
    expect(bare.warnings).toEqual([
      "The slide's export had no notes master, so the copy brings a plain one.",
    ]);
    const pkg = await EditablePackage.open(bare.bytes);
    const master = await pkg.relationshipOfType(
      "ppt/presentation.xml",
      OOXML_REL.notesMaster,
    );
    const theme = await pkg.relationshipOfType(master!.target, OOXML_REL.theme);
    expect(theme!.target).not.toBe("ppt/theme/theme1.xml");
    const presentation = (await pkg.xml("ppt/presentation.xml"))
      .documentElement;
    expect(Array.from(presentation.children).map((el) => el.localName)).toEqual(
      ["sldMasterIdLst", "notesMasterIdLst", "sldIdLst", "sldSz", "notesSz"],
    );
    expect(await pkg.contentType(master!.target)).toContain("notesMaster");
  });

  it("gives a new notes master's theme the relationships of the theme it copies", async () => {
    const pkg = await EditablePackage.open(
      buildSlideExport({ sldId: 300, notesMaster: false }),
    );
    pkg.putBytes("ppt/media/image1.png", new Uint8Array([137, 80, 78, 71]));
    await pkg.setContentType("ppt/media/image1.png", "image/png");
    await pkg.addRelationship(
      "ppt/theme/theme1.xml",
      "http://schemas.openxmlformats.org/officeDocument/2006/relationships/image",
      "ppt/media/image1.png",
    );
    const outcome = await patchSlideExport(await pkg.save(), {
      notes: { paragraphs: ["First point."] },
    });
    const out = await EditablePackage.open(outcome.bytes);
    const master = await out.relationshipOfType(
      "ppt/presentation.xml",
      OOXML_REL.notesMaster,
    );
    const theme = await out.relationshipOfType(master!.target, OOXML_REL.theme);
    expect(theme!.target).not.toBe("ppt/theme/theme1.xml");
    expect(
      (await out.relationships(theme!.target)).map((rel) => rel.target),
    ).toEqual(["ppt/media/image1.png"]);
  });

  it("reads and writes notes placeholders by the slide read's rule", async () => {
    const notesPart = "ppt/notesSlides/notesSlide1.xml";
    const withNotesPage = async (edit: (notes: Document) => void) => {
      const pkg = await EditablePackage.open(
        buildSlideExport({ sldId: 300, notes: ["Open with the numbers."] }),
      );
      edit(await pkg.xml(notesPart));
      pkg.touch(notesPart);
      return pkg.save();
    };
    const placeholders = (notes: Document) =>
      Array.from(
        notes.getElementsByTagNameNS(
          "http://schemas.openxmlformats.org/presentationml/2006/main",
          "ph",
        ),
      );

    const untyped = await withNotesPage((notes) =>
      placeholders(notes)[1].removeAttribute("type"),
    );
    const written = await patchSlideExport(untyped, {
      notes: { paragraphs: ["Close."], expect: "Open with the numbers." },
    });
    expect((await slideOf(written.bytes)).notes).toBe("Close.");
    const after = await (
      await EditablePackage.open(written.bytes)
    ).xml(notesPart);
    expect(placeholders(after)).toHaveLength(2);

    const twoBodies = await withNotesPage((notes) => {
      const body =
        placeholders(notes)[1].parentElement!.parentElement!.parentElement!;
      const second = body.cloneNode(true) as Element;
      second.getElementsByTagName("p:cNvPr")[0].setAttribute("id", "4");
      second.getElementsByTagName("a:t")[0].textContent = "Then the risks.";
      body.parentNode!.appendChild(second);
    });
    const facts = await readExportFacts(twoBodies, []);
    expect(facts.state.notes).toBe((await slideOf(twoBodies)).notes);
    expect(facts.state.notes).toBe("Open with the numbers.\nThen the risks.");
    expect(
      await refusal(twoBodies, {
        notes: { paragraphs: ["Close."], expect: facts.state.notes },
      }),
    ).toBe("export_unreadable");
  });

  it("hides and shows the slide again, and carries tags in the package", async () => {
    const hidden = await patchSlideExport(buildSlideExport({ sldId: 300 }), {
      hidden: true,
      tags: [{ name: "erato_unit", value: "300#1" }],
    });
    expect((await slideOf(hidden.bytes)).hidden).toBe(true);
    expect(hidden.after.inventory.relationships.get(OOXML_REL.tags)).toBe(1);
    const shown = await patchSlideExport(hidden.bytes, { hidden: false });
    expect((await slideOf(shown.bytes)).hidden).toBe(false);
  });
});

describe("patchSlideExport: chart data", () => {
  it("writes values, a new category, a renamed and a new series, titles and a label into chart and sheet", async () => {
    const outcome = await patchSlideExport(
      buildSlideExport({ sldId: 300, charts: [PIPELINE] }),
      {
        charts: [
          {
            shapeId: "4",
            title: "Pipeline 2026",
            axisTitles: { value: null },
            categories: ["North", "South", "West", "East"],
            series: [
              { index: 0, values: [12, 9, 15, 7] },
              { index: 1, name: "2026 actual", values: [14, 11, 18, 9] },
            ],
            addSeries: [{ name: "2027 goal", values: [16, 13, 20, 12] }],
            dataLabels: [{ series: 1, point: 2, text: "Record" }],
          },
        ],
      },
    );
    const chart = await chartOf(outcome.bytes);
    expect(chart).toMatchObject({
      title: "Pipeline 2026",
      categories: ["North", "South", "West", "East"],
      series: [
        { name: "2025", values: [12, 9, 15, 7] },
        { name: "2026 actual", values: [14, 11, 18, 9] },
        { name: "2027 goal", values: [16, 13, 20, 12] },
      ],
    });
    const sheet = await sheetOf(outcome.bytes);
    expect(
      [1, 2, 3, 4, 5].map((r) => [1, 2, 3, 4].map((c) => sheet.cell(r, c))),
    ).toEqual([
      ["Region", "2025", "2026 actual", "2027 goal"],
      ["North", 12, 14, 16],
      ["South", 9, 11, 13],
      ["West", 15, 18, 20],
      ["East", 7, 9, 12],
    ]);
    expect(sheet.tableRef).toBe("A1:D5");
    expect(sheet.columns).toEqual([
      "Region",
      "2025",
      "2026 actual",
      "2027 goal",
    ]);
    const pkg = await EditablePackage.open(outcome.bytes);
    const xml = new XMLSerializer().serializeToString(
      await pkg.xml("ppt/charts/chart1.xml"),
    );
    expect(xml).toContain("<a:t>Record</a:t>");
    expect(xml).not.toContain("<a:t>Value</a:t>");
    expect(xml).toContain('<a:schemeClr val="accent3"/>');
  });

  it("takes ISO dates for date categories, as the reads show them", async () => {
    const outcome = await patchSlideExport(saved("chart-line-dates.pptx"), {
      charts: [
        {
          shapeId: "3",
          categories: [
            "2026-01-01",
            "2026-02-01",
            "2026-03-01",
            "2026-04-01",
            "2026-05-01",
          ],
          series: [{ index: 0, values: [0.12, 0.155, 0.18, 0.21, 0.24] }],
        },
      ],
    });
    const chart = await chartOf(outcome.bytes, "3");
    expect(chart.categories).toEqual([
      "2026-01-01",
      "2026-02-01",
      "2026-03-01",
      "2026-04-01",
      "2026-05-01",
    ]);
    expect(chart.series[0].values).toEqual([0.12, 0.155, 0.18, 0.21, 0.24]);
    // The chart as checked holds the categories as the reads show them: dates, not serials.
    expect(outcome.before.charts.get("3")?.categories).toEqual([
      "2026-01-01",
      "2026-02-01",
      "2026-03-01",
      "2026-04-01",
    ]);
  });

  it("keeps date categories numeric where the reads show a time of day", async () => {
    const categories = [
      "2026-01-01T08:00",
      "2026-02-01",
      "2026-03-01T12:30",
      "2026-04-01",
    ];
    const outcome = await patchSlideExport(saved("chart-line-dates.pptx"), {
      charts: [{ shapeId: "3", categories }],
    });
    expect((await chartOf(outcome.bytes, "3")).categories).toEqual(categories);
    const chart = (
      await (
        await EditablePackage.open(outcome.bytes)
      ).xml("ppt/charts/chart1.xml")
    ).getElementsByTagName("c:cat")[0];
    expect(chart.getElementsByTagName("c:numRef")).toHaveLength(1);
  });

  it("refuses a value edit beside a series its sheet calculates, but not a title", async () => {
    const bytes = buildSlideExport({
      sldId: 300,
      charts: [{ ...PIPELINE, formulaSeries: 1 }],
    });
    expect(
      await refusal(bytes, {
        charts: [{ shapeId: "4", series: [{ index: 0, values: [1, 2, 3] }] }],
      }),
    ).toBe("chart_formula_cells");
    expect(
      await refusal(bytes, { charts: [{ shapeId: "4", title: "Pipeline" }] }),
    ).toBeNull();
  });

  it("refuses series the read cannot name, after a series without saved values", async () => {
    const pkg = await EditablePackage.open(
      buildSlideExport({ sldId: 300, charts: [PIPELINE] }),
    );
    const chart = await pkg.xml("ppt/charts/chart1.xml");
    const cache = chart.getElementsByTagName("c:numCache")[0];
    cache.parentNode!.removeChild(cache);
    pkg.touch("ppt/charts/chart1.xml");
    const bytes = await pkg.save();
    expect((await chartOf(bytes)).series).toHaveLength(1);
    expect(
      await refusal(bytes, {
        charts: [{ shapeId: "4", series: [{ index: 0, values: [1, 2, 3] }] }],
      }),
    ).toBe("chart_shape_mismatch");
    expect(
      await refusal(bytes, { charts: [{ shapeId: "4", title: "Pipeline" }] }),
    ).toBeNull();
  });

  it.each([
    [
      "linked to an outside workbook",
      { ...PIPELINE, data: "linked" as const },
      "chart_linked",
    ],
    [
      "values from formulas",
      { ...PIPELINE, formulaSeries: 1 },
      "chart_formula_cells",
    ],
    [
      "a table with a totals row",
      { ...PIPELINE, table: "totals" as const },
      "chart_table",
    ],
    [
      "other content where a new row goes",
      { ...PIPELINE, blockedCell: "A5" },
      "chart_sheet_blocked",
    ],
  ])("refuses a chart %s and writes nothing", async (_, chart, code) => {
    expect(
      await refusal(buildSlideExport({ sldId: 300, charts: [chart] }), {
        charts: [
          {
            shapeId: "4",
            categories: ["North", "South", "West", "East"],
            series: [
              { index: 0, values: [1, 2, 3, 4] },
              { index: 1, values: [1, 2, 3, 4] },
            ],
          },
        ],
      }),
    ).toBe(code);
  });

  it("refuses chartex charts, shapes that are no chart, and lists of the wrong length", async () => {
    const bytes = buildSlideExport({
      sldId: 300,
      charts: [PIPELINE],
      chartEx: "9",
    });
    expect(
      await refusal(bytes, { charts: [{ shapeId: "9", title: "x" }] }),
    ).toBe("chart_ex");
    expect(
      await refusal(bytes, { charts: [{ shapeId: "2", title: "x" }] }),
    ).toBe("chart_not_found");
    expect(
      await refusal(bytes, {
        charts: [{ shapeId: "4", series: [{ index: 0, values: [1, 2] }] }],
      }),
    ).toBe("chart_shape_mismatch");
    expect(
      await refusal(bytes, {
        charts: [
          { shapeId: "4", categories: ["North", "South", "West", "East"] },
        ],
      }),
    ).toBe("chart_shape_mismatch");
  });

  it("refuses a chart whose data changed since the check", async () => {
    const bytes = buildSlideExport({ sldId: 300, charts: [PIPELINE] });
    const checked = await patchSlideExport(bytes, {
      charts: [{ shapeId: "4", title: "x" }],
    });
    const expect0 = checked.before.charts.get("4")!;
    const changed = buildSlideExport({
      sldId: 300,
      charts: [
        {
          ...PIPELINE,
          series: [PIPELINE.series[0], { name: "2026", values: [1, 1, 1] }],
        },
      ],
    });
    expect(
      await refusal(changed, {
        charts: [{ shapeId: "4", title: "x", expect: expect0 }],
      }),
    ).toBe("stale");
  });

  it("leaves the workbook as stored when only the title changes", async () => {
    const bytes = buildSlideExport({ sldId: 300, charts: [PIPELINE] });
    const outcome = await patchSlideExport(bytes, {
      charts: [{ shapeId: "4", title: "Pipeline" }],
    });
    const embedded = "ppt/embeddings/Microsoft_Excel_Worksheet1.xlsx";
    const [before, after] = await Promise.all(
      [bytes, outcome.bytes].map(async (item) =>
        (await openOfficeZip(bytesSource(item))).packed(embedded),
      ),
    );
    expect([...after.data]).toEqual([...before.data]);
  });
});

describe("copyLosses", () => {
  const dropRelationship = async (bytes: Uint8Array, type: string) => {
    const pkg = await EditablePackage.open(bytes);
    const rels = await pkg.xml("ppt/slides/_rels/slide1.xml.rels");
    for (const rel of Array.from(rels.documentElement.children))
      if (rel.getAttribute("Type") === type)
        rels.documentElement.removeChild(rel);
    pkg.touch("ppt/slides/_rels/slide1.xml.rels");
    return pkg.save();
  };

  it("finds nothing missing in a copy that kept everything, and names what a copy dropped", async () => {
    const edits: SlideEdits = {
      notes: { paragraphs: ["New."] },
      hidden: true,
      tags: [{ name: "ERATO_UNIT", value: "256#1" }],
    };
    const outcome = await patchSlideExport(saved("notes-comment.pptx"), edits);
    expect(await copyLosses(outcome, outcome.bytes)).toEqual([]);
    const withoutTags = await dropRelationship(outcome.bytes, OOXML_REL.tags);
    expect(await copyLosses(outcome, withoutTags)).toEqual([]);
    expect(
      await copyLosses(
        outcome,
        await dropRelationship(outcome.bytes, OOXML_REL.notesSlide),
      ),
    ).toEqual(["speaker notes"]);
    expect(
      await copyLosses(
        outcome,
        await dropRelationship(
          outcome.bytes,
          "http://schemas.microsoft.com/office/2018/10/relationships/comments",
        ),
      ),
    ).toEqual(["comments"]);
  });

  it("names notes and a hidden state the copy lost, also where the change left them alone", async () => {
    const bytes = buildSlideExport({
      sldId: 300,
      hidden: true,
      notes: ["Backup only."],
      charts: [PIPELINE],
    });
    const outcome = await patchSlideExport(bytes, {
      charts: [{ shapeId: "4", title: "Pipeline" }],
    });
    const pkg = await EditablePackage.open(outcome.bytes);
    (await pkg.xml("ppt/slides/slide1.xml")).documentElement.removeAttribute(
      "show",
    );
    pkg.touch("ppt/slides/slide1.xml");
    const notes = await pkg.xml("ppt/notesSlides/notesSlide1.xml");
    notes.getElementsByTagNameNS(
      "http://schemas.openxmlformats.org/drawingml/2006/main",
      "t",
    )[0].textContent = "Something else.";
    pkg.touch("ppt/notesSlides/notesSlide1.xml");
    expect(await copyLosses(outcome, await pkg.save())).toEqual([
      "speaker notes",
      "hidden state",
    ]);
  });

  it("names a chart whose data the copy does not show", async () => {
    const bytes = buildSlideExport({ sldId: 300, charts: [PIPELINE] });
    const edits: SlideEdits = {
      charts: [{ shapeId: "4", series: [{ index: 0, values: [1, 2, 3] }] }],
    };
    const outcome = await patchSlideExport(bytes, edits);
    expect(await copyLosses(outcome, bytes)).toEqual(["chart 4"]);
  });
});
