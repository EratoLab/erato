import { describe, expect, it } from "vitest";

import { buildPptx, ph } from "../../../test/mocks/powerpoint/pptxFixture";
import { parseOfficeXml } from "../../../utils/officeXml";
import { bytesSource, openOfficeZip } from "../../../utils/officeZipReader";
import {
  readChart,
  readPptxLayouts,
  readPptxSlideLayouts,
  sameLayoutTwin,
} from "../powerpointPackage";

const C = "http://schemas.openxmlformats.org/drawingml/2006/chart";
const A = "http://schemas.openxmlformats.org/drawingml/2006/main";

const chart = (plot: string, extra = "") =>
  readChart(
    parseOfficeXml(
      `<c:chartSpace xmlns:c="${C}" xmlns:a="${A}">${extra}<c:chart><c:autoTitleDeleted val="1"/><c:plotArea>${plot}</c:plotArea></c:chart></c:chartSpace>`,
    ),
  );
const pts = (values: (string | number)[]) =>
  values.map((v, i) => `<c:pt idx="${i}"><c:v>${v}</c:v></c:pt>`).join("");
const num = (values: (string | number)[], format = "General") =>
  `<c:numRef><c:numCache><c:formatCode>${format}</c:formatCode><c:ptCount val="${values.length}"/>${pts(values)}</c:numCache></c:numRef>`;

describe("chart data keeps its meaning", () => {
  it("turns date categories into dates and names a value format", () => {
    const out = chart(
      `<c:lineChart><c:ser><c:cat>${num([45292, 45323], "m/d/yyyy")}</c:cat><c:val>${num([0.25, 0.5], "0%")}</c:val></c:ser></c:lineChart>`,
    );
    expect(out.categories).toEqual(["2024-01-01", "2024-02-01"]);
    expect(out.series[0]).toEqual({ values: [0.25, 0.5], format: "0%" });
  });

  it("counts dates from 1904 where the chart says so", () => {
    const out = chart(
      `<c:lineChart><c:ser><c:cat>${num([0], "[$-409]mmm\\-yy")}</c:cat><c:val>${num([1])}</c:val></c:ser></c:lineChart>`,
      `<c:date1904 val="1"/>`,
    );
    expect(out.categories).toEqual(["1904-01-01"]);
  });

  it("keeps every level of multi-level categories", () => {
    const out = chart(
      `<c:barChart><c:barDir val="col"/><c:ser><c:cat><c:multiLvlStrRef><c:multiLvlStrCache><c:ptCount val="4"/><c:lvl>${pts(["Q1", "Q2", "Q1", "Q2"])}</c:lvl><c:lvl><c:pt idx="0"><c:v>2024</c:v></c:pt><c:pt idx="2"><c:v>2025</c:v></c:pt></c:lvl></c:multiLvlStrCache></c:multiLvlStrRef></c:cat><c:val>${num([1, 2, 3, 4])}</c:val></c:ser></c:barChart>`,
    );
    expect(out.categories).toEqual([
      "2024 / Q1",
      "2024 / Q2",
      "2025 / Q1",
      "2025 / Q2",
    ]);
  });

  it("gives scatter and bubble points their x values and sizes", () => {
    const out = chart(
      `<c:bubbleChart><c:ser><c:xVal>${num([1.5, 2])}</c:xVal><c:yVal>${num([3, 4])}</c:yVal><c:bubbleSize>${num([10, 20])}</c:bubbleSize></c:ser></c:bubbleChart>`,
    );
    expect(out.type).toBe("bubble");
    expect(out.series[0]).toEqual({
      x: [1.5, 2],
      values: [3, 4],
      sizes: [10, 20],
    });
  });
});

describe("chart limits", () => {
  it("does not allocate from a crafted point count", () => {
    const started = Date.now();
    const out = chart(
      `<c:lineChart><c:ser><c:val><c:numRef><c:numCache><c:ptCount val="60000000"/><c:pt idx="0"><c:v>1</c:v></c:pt></c:numCache></c:numRef></c:val></c:ser></c:lineChart>`,
    );
    expect(Date.now() - started).toBeLessThan(500);
    expect(out.series[0].values).toHaveLength(200);
    expect(out.unread).toEqual([
      "points 201-60000000 of each series: cut to keep the result small",
    ]);
  });

  it("caps titles, series names and labels", () => {
    const long = "x".repeat(30000);
    const out = readChart(
      parseOfficeXml(
        `<c:chartSpace xmlns:c="${C}" xmlns:a="${A}"><c:chart><c:title><c:tx><c:rich><a:p><a:r><a:t>${long}</a:t></a:r></a:p></c:rich></c:tx></c:title><c:plotArea><c:lineChart><c:ser><c:tx><c:v>${long}</c:v></c:tx><c:cat><c:strRef><c:strCache><c:ptCount val="1"/>${pts([long])}</c:strCache></c:strRef></c:cat><c:val>${num([1])}</c:val></c:ser></c:lineChart></c:plotArea></c:chart></c:chartSpace>`,
      ),
    );
    expect(JSON.stringify(out).length).toBeLessThan(1000);
  });

  it("numbers an unnamed series by its place in the chart", () => {
    const out = chart(
      `<c:lineChart><c:ser></c:ser><c:ser><c:val><c:numRef><c:f>A1</c:f></c:numRef></c:val></c:ser></c:lineChart>`,
    );
    expect(out.unread).toEqual([
      "series 1 values: not saved with the chart",
      "series 2 values: not saved with the chart",
    ]);
  });
});

describe("layouts as a slide added from them shows them", () => {
  const TITLE_ONLY = 2147483650;
  const SECTION = 2147483651;
  const file = buildPptx([{ sldId: 256, layout: SECTION, shapes: [] }], {
    masters: [
      {
        sldMasterId: 2147483648,
        hf: 'hdr="0" dt="0"',
        layouts: [
          {
            sldLayoutId: TITLE_ONLY,
            name: "Title only",
            type: "titleOnly",
            shapes: [
              ph("2", "Title 1", "title"),
              ph("3", "Date 2", "dt", 10, undefined, false, "{date}"),
              ph("4", "Footer 3", "ftr", 11, undefined, false, "Fictive Ltd"),
              ph("5", "Number 4", "sldNum", 12, undefined, false, "{slide}"),
            ],
          },
          {
            sldLayoutId: SECTION,
            name: "Section",
            hf: 'sldNum="false" ftr="1"',
            shapes: [
              ph("2", "Title 1", "title"),
              ph("3", "Text 2", null, 1),
              ph("4", "Date 3", "dt", 10, undefined, false, "Q4 2026"),
            ],
          },
        ],
      },
    ],
  });
  const zip = () => openOfficeZip(bytesSource(file));

  it("reads the type, each placeholder's OOXML type and idx, and footer and date text without fields", async () => {
    const { layouts } = await readPptxLayouts(await zip(), [
      String(TITLE_ONLY),
      String(SECTION),
    ]);
    const titleOnly = layouts.get(String(TITLE_ONLY))!;
    const section = layouts.get(String(SECTION))!;
    expect([titleOnly.type, section.type]).toEqual(["titleOnly", "cust"]);
    expect(
      titleOnly.shapes.map(({ placeholder }) => ({
        xmlType: placeholder?.xmlType,
        idx: placeholder?.idx,
        text: placeholder?.text,
      })),
    ).toEqual([
      { xmlType: "title", idx: 0, text: undefined },
      { xmlType: "dt", idx: 10, text: undefined },
      { xmlType: "ftr", idx: 11, text: "Fictive Ltd" },
      { xmlType: "sldNum", idx: 12, text: undefined },
    ]);
    expect(section.shapes[1].placeholder).toMatchObject({
      xmlType: "obj",
      idx: 1,
    });
    expect(section.shapes[2].placeholder?.text).toBe("Q4 2026");
  });

  it("shows the footers the layout's <p:hf> leaves on, else the master's", async () => {
    const { layouts } = await readPptxLayouts(await zip(), [
      String(TITLE_ONLY),
      String(SECTION),
    ]);
    expect(layouts.get(String(TITLE_ONLY))!.shownFooters).toEqual([
      "Footer",
      "SlideNumber",
    ]);
    expect(layouts.get(String(SECTION))!.shownFooters).toEqual([
      "Footer",
      "Date",
    ]);
  });

  it("shows no footer where neither the layout nor the master has <p:hf>", async () => {
    const bare = buildPptx([], {
      masters: [
        {
          sldMasterId: 2147483648,
          layouts: [
            {
              sldLayoutId: TITLE_ONLY,
              name: "Title only",
              shapes: [
                ph("2", "Title 1", "title"),
                ph("3", "Footer 2", "ftr", 11),
                ph("4", "Number 3", "sldNum", 12),
              ],
            },
          ],
        },
      ],
    });
    const { layouts } = await readPptxLayouts(
      await openOfficeZip(bytesSource(bare)),
      [String(TITLE_ONLY)],
    );
    expect(layouts.get(String(TITLE_ONLY))!.shownFooters).toEqual([]);
  });

  it("reads the layout a slide names: its part, its id in the master and its twin", async () => {
    const z = await zip();
    expect(
      await readPptxSlideLayouts(z, ["ppt/slides/slide1.xml", "nope.xml"]),
    ).toEqual([
      {
        part: "ppt/slideLayouts/slideLayout2.xml",
        sldLayoutId: String(SECTION),
        twin: {
          name: "Section",
          type: "cust",
          placeholders: [
            { type: "title", idx: 0 },
            { type: "obj", idx: 1 },
            { type: "dt", idx: 10 },
          ],
        },
      },
      null,
    ]);
  });

  it("takes twins as PowerPoint maps them: footers aside, order aside, the name exact", () => {
    const target = {
      name: "Section",
      type: "cust",
      placeholders: [
        { type: "title", idx: 0 },
        { type: "obj", idx: 1 },
        { type: "ftr", idx: 11 },
      ],
    };
    const twin = {
      ...target,
      placeholders: [
        { type: "dt", idx: 10 },
        { type: "obj", idx: 1 },
        { type: "title", idx: 0 },
      ],
    };
    expect(sameLayoutTwin(twin, target)).toBe(true);
    expect(sameLayoutTwin({ ...twin, name: "section" }, target)).toBe(false);
    expect(sameLayoutTwin({ ...twin, type: "secHead" }, target)).toBe(false);
    expect(
      sameLayoutTwin(
        { ...twin, placeholders: [{ type: "title", idx: 0 }] },
        target,
      ),
    ).toBe(false);
  });
});
