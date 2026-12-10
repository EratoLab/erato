import { describe, expect, it } from "vitest";

import { WORDPROCESSING_NS as W } from "../wordBlockFormatting";
import { resolveWordSource, wordSourceDetails } from "../wordRichContent";
import { readWordTableContent } from "../wordTableContent";

import type { WordAuthoringSnapshot } from "../wordDocumentPlan";

const cell = (text: string) =>
  `<w:tc><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:tc>`;
const table = (...rows: string[][]) =>
  `<w:tbl xmlns:w="${W}"><w:tblGrid><w:gridCol w:w="2000"/><w:gridCol w:w="2000"/></w:tblGrid>${rows
    .map((row) => `<w:tr>${row.map(cell).join("")}</w:tr>`)
    .join("")}</w:tbl>`;
const element = (xml: string) =>
  new DOMParser().parseFromString(xml, "application/xml").documentElement;
/** How often a value is sent in the read form of these details. */
const occurrences = (details: unknown, text: string) =>
  JSON.stringify(details).split(JSON.stringify(text)).length - 1;

describe("wordSourceDetails", () => {
  it("sends a block's only table once, as content, with an object that names it", () => {
    const xml = table(["Revenue", "184.6"], ["Margin", "38.4%"]);
    const details = wordSourceDetails(xml, "b50");

    expect(details.content).toEqual(readWordTableContent(element(xml)));
    expect(details.objects).toEqual([
      { ref: "b50_table_1", kind: "table", selector: "table-1" },
    ]);
    expect(occurrences(details, "184.6")).toBe(1);
  });

  it("sends a story's only table once, as content", () => {
    const xml = `<w:hdr xmlns:w="${W}"><w:p><w:r><w:t>Title</w:t></w:r></w:p>${table(["Q3", "7.8%"])}</w:hdr>`;
    const details = wordSourceDetails(xml, "story_header1");

    expect(details.content?.rows[0].cells.map((c) => c.text)).toEqual([
      "Q3",
      "7.8%",
    ]);
    expect(details.objects).toEqual([
      { ref: "story_header1_table_1", kind: "table", selector: "table-1" },
    ]);
    expect(occurrences(details, "7.8%")).toBe(1);
  });

  it("keeps each table on its own object when a source has several", () => {
    const xml = `<w:hdr xmlns:w="${W}">${table(["A1", "B1"])}${table(["A2", "B2"])}</w:hdr>`;
    const details = wordSourceDetails(xml, "story_header1");

    expect(details.content).toBeUndefined();
    expect(details.objects).toHaveLength(2);
    expect(details.objects?.map((o) => o.ref)).toEqual([
      "story_header1_table_1",
      "story_header1_table_2",
    ]);
    expect(
      details.objects?.map((o) =>
        (o.table as ReturnType<typeof readWordTableContent>).rows[0].cells.map(
          (c) => c.text,
        ),
      ),
    ).toEqual([
      ["A1", "B1"],
      ["A2", "B2"],
    ]);
  });

  it("leaves out a cell's span of 1 and empty format, and keeps every address", () => {
    const xml =
      `<w:tbl xmlns:w="${W}"><w:tblGrid><w:gridCol w:w="2000"/><w:gridCol w:w="2000"/><w:gridCol w:w="2000"/></w:tblGrid>` +
      `<w:tr><w:tc><w:tcPr><w:gridSpan w:val="2"/></w:tcPr><w:p><w:r><w:t>Region</w:t></w:r></w:p></w:tc>` +
      `<w:tc><w:tcPr><w:vMerge w:val="restart"/><w:shd w:fill="DCE6F2"/></w:tcPr><w:p><w:r><w:t>Total</w:t></w:r></w:p></w:tc></w:tr>` +
      `<w:tr>${cell("North")}<w:tc><w:tcPr><w:tcW w:w="2000" w:type="dxa"/></w:tcPr><w:p><w:r><w:t>12</w:t></w:r></w:p></w:tc>` +
      `<w:tc><w:tcPr><w:vMerge/></w:tcPr><w:p/></w:tc></w:tr></w:tbl>`;
    const details = wordSourceDetails(xml, "b7");

    expect(details.content?.rows).toEqual([
      {
        sourceIndex: 0,
        format: {},
        cells: [
          { sourceIndex: 0, text: "Region", colSpan: 2 },
          {
            sourceIndex: 1,
            text: "Total",
            format: { shading: "DCE6F2" },
            rowSpan: 2,
          },
        ],
      },
      {
        sourceIndex: 1,
        format: {},
        cells: [
          { sourceIndex: 0, text: "North" },
          { sourceIndex: 1, text: "12" },
        ],
      },
    ]);
    expect(details.objects).toEqual([
      { ref: "b7_table_1", kind: "table", selector: "table-1" },
    ]);
    expect(JSON.stringify(details)).not.toMatch(/"(?:colSpan|rowSpan)":1\b/);
  });

  it("leaves the defaults out of each table on its own object too", () => {
    const xml = `<w:hdr xmlns:w="${W}">${table(["A1", "B1"])}${table(["A2", "B2"])}</w:hdr>`;
    const details = wordSourceDetails(xml, "story_header1");

    expect(
      details.objects?.map(
        (o) =>
          (o.table as ReturnType<typeof readWordTableContent>).rows[0].cells,
      ),
    ).toEqual([
      [
        { sourceIndex: 0, text: "A1" },
        { sourceIndex: 1, text: "B1" },
      ],
      [
        { sourceIndex: 0, text: "A2" },
        { sourceIndex: 1, text: "B2" },
      ],
    ]);
  });

  it("still resolves the object ref of a block's only table", () => {
    const xml = table(["Revenue", "184.6"]);
    const snapshot = {
      blocks: [{ ref: "b50", xml }],
      stories: [],
    } as unknown as WordAuthoringSnapshot;

    expect(resolveWordSource(snapshot, "b50_table_1")).toEqual({
      xml,
      part: "/word/document.xml",
      index: 0,
      kind: "table",
    });
    expect(resolveWordSource(snapshot, "b50_table_2")).toBeUndefined();
  });
});
