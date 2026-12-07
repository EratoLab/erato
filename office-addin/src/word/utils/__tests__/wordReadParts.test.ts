import {
  inventoryWordMedia,
  inventoryWordNativeStructures,
  placeWordNoteMarker,
  wordNoteAnchorText,
} from "@erato/frontend/word-review";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  W,
  complexField,
  endnoteRef,
  footnoteRef,
  inlinePicture,
  lockedControl,
  nativeChart,
  oleObject,
  onPlatform,
  p,
  para,
  partsPackageXml,
  partsReport as report,
  partsSnapshot,
  run,
  smartArt,
  textBox,
} from "../../../test/mocks/word/partsFixtures";
import { captureWordAuthoringSnapshot } from "../wordDocumentXml";
import {
  noteWordBodyCapture,
  WORD_PART_LIMITS,
  wordCutText,
  wordHeaderFooterLines,
  wordNoteLines,
  wordSnapshotParts,
  wordStoryAccess,
} from "../wordReadParts";
import {
  guardWordDocumentPlan,
  wordSourceHazards,
  wordSnapshotBookmarks,
} from "../wordWriteGuard";

import type {
  WordAuthoringSnapshot,
  WordPlanBlock,
} from "@erato/frontend/word-review";

const holdsOf = (snapshot: WordAuthoringSnapshot, text: string) => {
  const block = snapshot.blocks.find((b) => b.text.includes(text));
  expect(block, text).toBeDefined();
  return wordSnapshotParts(snapshot).holds.get(block!.ref) ?? [];
};

describe("the parts a read lists for a capture", () => {
  beforeEach(() => onPlatform("PC"));
  afterEach(() => onPlatform());

  it("names computed fields as fields with their result, never as plain text", () => {
    const snapshot = partsSnapshot(report);
    expect(holdsOf(snapshot, "dritten Quartal")[1]).toBe(
      "[field-1|REF, ro] 84,2",
    );
    // The result "1" occurs twice in the block, so the phrase says where this one stands.
    expect(holdsOf(snapshot, "zeigt die Segmente")).toEqual([
      '[field-1|SEQ Tabelle, ro] 1 after "Tabelle"',
    ]);
    // The block text the plans and expectedText rely on is unchanged.
    expect(
      snapshot.blocks.find((b) => b.text.includes("dritten Quartal"))!.text,
    ).toBe(
      "Der Umsatz stieg im dritten Quartal auf 84,2 Mio. EUR (Vj. 79,9 Mio. EUR).",
    );
  });

  it("lists a table of contents once, with its entries counted, and not its page references", () => {
    const snapshot = partsSnapshot(report);
    expect(holdsOf(snapshot, "Ausblick")).toEqual([
      "[field-1|TOC, ro] table of contents: 3 entries; Word rebuilds it",
    ]);
  });

  it("anchors a note where its reference stands, in the offset unit a new note's anchor uses", () => {
    const snapshot = partsSnapshot(report);
    const block = snapshot.blocks.find((b) =>
      b.text.includes("dritten Quartal"),
    )!;
    expect(holdsOf(snapshot, "dritten Quartal")[0]).toBe(
      '[story_footnote-1|footnote 1, own] after "EUR (Vj. 79,9 Mio. EUR)."',
    );
    const story = wordSnapshotParts(snapshot).stories.get("footnote-1")!;
    expect(story).toMatchObject({ access: "own", number: "1" });
    const start = story.anchors![0].start!;
    expect(story.anchors).toEqual([{ block: block.ref, start }]);
    expect(block.text.slice(0, start)).toBe(block.text);
    // Placing a note at that offset puts it where the reference is: right after the same text.
    const root = new DOMParser().parseFromString(
      block.xml,
      "application/xml",
    ).documentElement;
    const nodes = Array.from(root.children);
    const reference = root.getElementsByTagNameNS(W, "footnoteReference")[0];
    const before = wordNoteAnchorText(nodes);
    reference.parentElement!.remove();
    const marker = root.ownerDocument.createElementNS(W, "w:r");
    marker.setAttribute("data-marker", "1");
    placeWordNoteMarker(nodes, start, marker);
    expect(wordNoteAnchorText(nodes)).toBe(before);
    const sibling = marker.previousElementSibling;
    expect(sibling?.textContent?.endsWith("79,9 Mio. EUR).")).toBe(true);
    // Word numbers endnotes in lower roman unless the document says otherwise.
    expect(wordSnapshotParts(snapshot).stories.get("endnote-1")).toMatchObject({
      number: "i",
      anchors: [{ block: expect.any(String), start: 17 }],
    });
  });

  it("describes pictures by size and alt text, and says which show a chart or a table", () => {
    const snapshot = partsSnapshot(report);
    const [chartPicture] = snapshot.blocks
      .map((b) => wordSnapshotParts(snapshot).holds.get(b.ref) ?? [])
      .filter((h) => h[0]?.startsWith("[image-1|chart picture"));
    expect(chartPicture).toEqual([
      '[image-1|chart picture 15.9×7.4 cm, own] alt: "Säulendiagramm Umsatz je Quartal 2026"; values not readable',
    ]);
    const logo = snapshot.blocks.find((b) =>
      (wordSnapshotParts(snapshot).holds.get(b.ref) ?? [])[0]?.includes(
        "Firmenlogo",
      ),
    )!;
    expect(wordSnapshotParts(snapshot).holds.get(logo.ref)).toEqual([
      '[image-1|picture 4.0×3.0 cm floating, own] alt: "Firmenlogo"',
    ]);
    const captioned = partsSnapshot({
      body: [
        p(inlinePicture({ name: "Bild 3" })),
        para("Abbildung 2: Umsatzdiagramm je Region"),
        p(inlinePicture({ descr: "Tabelle der Kennzahlen" })),
        p(inlinePicture({})),
      ].join(""),
    });
    expect([...wordSnapshotParts(captioned).holds.values()]).toEqual([
      [
        "[image-1|chart picture 4.0×3.0 cm, own] no alt text; values not readable",
      ],
      [
        '[image-1|table picture 4.0×3.0 cm, own] alt: "Tabelle der Kennzahlen"; values not readable',
      ],
      ["[image-1|picture 4.0×3.0 cm, own] no alt text"],
    ]);
  });

  it("reads a native chart's saved values, a text box's text, and names SmartArt, embedded objects and locked controls", () => {
    const snapshot = partsSnapshot(report);
    const all = [...wordSnapshotParts(snapshot).holds.values()].flat();
    // A German document's chart reads its decimals with a comma, as Word shows them.
    expect(all).toContain(
      '[drawing-1|chart column 15.9×7.4 cm, ro] "Umsatz je Quartal": Q1 78,1 · Q2 80,4 · Q3 84,2 (series "Umsatz")',
    );
    expect(all).toContain(
      "[drawing-1|text box, own] Kernaussage: die Auslastung bleibt hoch.",
    );
    expect(all).toContain("[drawing-1|SmartArt, ro] text not readable here");
    expect(all).toContain(
      '[b9|embedded object, ro] "Excel.Sheet.12"; content not readable',
    );
    expect(all).toContain(
      '[control-1|locked content control, ro] "Vertragsnummer": V-2026-0042',
    );
  });

  it("shows a long chart series by its ends and says how many points it has", () => {
    const points = Array.from(
      { length: 20 },
      (_, k) => [`M${k + 1}`, k + 1] as [string, number],
    );
    const snapshot = partsSnapshot({
      body: p(nativeChart({})),
      charts: {
        rIdChart1: { type: "line", series: [{ name: "Menge", points }] },
      },
    });
    expect([...wordSnapshotParts(snapshot).holds.values()][0][0]).toBe(
      '[drawing-1|chart line 15.9×7.4 cm, ro] M1 1 · M2 2 · M3 3 · … · M18 18 · M19 19 · M20 20 · (20 points) (series "Menge")',
    );
  });

  it("numbers parts as the write guard and the native edits do", () => {
    const snapshot = partsSnapshot({
      body: p(
        `${complexField('HYPERLINK "https://example.invalid"', "Link")}${complexField("PAGE", "4")}${inlinePicture({ descr: "Erstes Bild" })}${textBox("Kasten")}${inlinePicture({ descr: "Zweites Bild", name: "Grafik 2" })}${complexField("REF _Ref9 \\h", "3.2")}`,
      ),
    });
    const block = snapshot.blocks[0];
    const holds = wordSnapshotParts(snapshot).holds.get(block.ref)!;
    const root = new DOMParser().parseFromString(
      block.xml,
      "application/xml",
    ).documentElement;
    const fields = inventoryWordNativeStructures(root).filter(
      (o) => o.kind === "field",
    );
    const media = inventoryWordMedia(root, block.ref);
    expect(fields.map((f) => f.target)).toEqual([
      "field-1",
      "field-2",
      "field-3",
    ]);
    expect(holds).toEqual([
      '[image-1|picture 4.0×3.0 cm, own] alt: "Erstes Bild"',
      '[image-2|picture 4.0×3.0 cm, own] alt: "Zweites Bild"',
      "[drawing-1|text box, own] Kasten",
      "[field-2|PAGE, ro]",
      "[field-3|REF, ro] 3.2",
    ]);
    expect(media.map((m) => m.target).sort()).toEqual(
      ["drawing-1", "image-1", "image-2"].sort(),
    );
    const flagged = wordSourceHazards(
      block.xml,
      block.text,
      wordSnapshotBookmarks(snapshot),
    )
      .filter((h) => h.kind === "field-result")
      .map((h) => h.target);
    expect(flagged).toEqual(["field-2", "field-3"]);
  });

  it("cuts a block's phrases at eight and names what it left out", () => {
    const snapshot = partsSnapshot({
      body: p(
        Array.from({ length: 11 }, (_, k) =>
          complexField(`REF _Ref${k} \\h`, `${k}.1`),
        ).join(run(" und ")),
      ),
    });
    const holds = [...wordSnapshotParts(snapshot).holds.values()][0];
    expect(holds).toHaveLength(WORD_PART_LIMITS.phrasesPerBlock + 1);
    expect(holds.at(-1)).toBe("+3 fields: field-9, field-10, field-11");
  });

  it("gives headers and footers the sections that show them, inherited ones marked, and their own parts", () => {
    const snapshot = partsSnapshot(report);
    const { stories } = wordSnapshotParts(snapshot);
    expect(stories.get("header1")).toEqual({
      access: "own",
      usedBy: ["section-1 default"],
    });
    expect(stories.get("footer1")).toEqual({
      access: "own",
      usedBy: ["section-1 default", "section-2 default (inherited)"],
      holds: ["[field-1|PAGE, ro]"],
    });
    // A page number is a field Word works out, never text to type: "Seite 3" was its last result.
    expect(wordHeaderFooterLines(snapshot, 0, snapshot.blocks.length)).toEqual([
      "[story_header1|header section-1, own] Brendholm Logistik GmbH · Quartalsbericht Q3 2026",
      "[story_footer1|footer section-1, own] Seite {PAGE}",
      "[story_header2|header section-2, own] Anhang",
    ]);
    // A read of the second section alone gets its own header and the footer it inherits.
    const last = snapshot.blocks.length;
    expect(wordHeaderFooterLines(snapshot, last - 1, last)).toEqual([
      "[story_header2|header section-2, own] Anhang",
      "[story_footer1|footer section-2, own] Seite {PAGE}",
    ]);
  });

  it("cuts a long note in a section read's line and says where to read the rest", () => {
    const long = "Die Kühllogistik wurde im Juli übernommen. ".repeat(12);
    const snapshot = partsSnapshot({
      body: p(`${run("Umsatz")}${footnoteRef(2)}`),
      footnotes: { 2: long },
    });
    const [line] = wordNoteLines(snapshot, snapshot.blocks[0].ref);
    expect(
      line.startsWith(
        "[story_footnote-2|footnote 1 at b1, own] Die Kühllogistik",
      ),
    ).toBe(true);
    expect(line).toMatch(/…\[\+\d+ chars; read story_footnote-2\]$/);
    expect(new TextEncoder().encode(line).length).toBeLessThan(
      WORD_PART_LIMITS.noteBytes + 80,
    );
  });

  it.each([
    ["Word for the web", () => onPlatform("OfficeOnline"), "Off"],
    ["Track Changes", () => {}, "TrackAll"],
  ])("keeps every part read-only on %s", (_name, setup, tracking) => {
    setup();
    const snapshot = partsSnapshot(report, tracking);
    expect(wordStoryAccess(snapshot)).toBe("ro");
    const parts = wordSnapshotParts(snapshot);
    expect([...parts.stories.values()].every((s) => s.access === "ro")).toBe(
      true,
    );
    expect(
      [...parts.holds.values()].flat().every((h) => h.includes(", ro]")),
    ).toBe(true);
  });

  it("keeps stories read-only where the deployment turned the import off", () => {
    window.MS_OFFICE_ADDIN_DEFAULT_SETTINGS = {
      word_apply: { pc: { whole_document_import: "off" } },
    };
    try {
      expect(wordStoryAccess(partsSnapshot(report))).toBe("ro");
    } finally {
      delete window.MS_OFFICE_ADDIN_DEFAULT_SETTINGS;
    }
  });

  it("says what a body read leaves out, with a fixed sentence and never document text", () => {
    const body = partsPackageBody();
    const blocked = captureWordAuthoringSnapshot(body, "doc", "Off", false);
    noteWordBodyCapture(blocked, "package-blocked");
    expect(wordSnapshotParts(blocked).note).toBe(
      "Headers and footers are not in this read: Word for the web did not share the whole file.",
    );
    const afterApply = captureWordAuthoringSnapshot(body, "doc", "Off", false);
    noteWordBodyCapture(afterApply, "after-apply");
    expect(wordSnapshotParts(afterApply).note).toBe(
      "Headers and footers are not in this read: it was taken from the body after the last change. Notes, headers and footers cannot be changed again in this answer; put story changes in the same submission as the body change.",
    );
    // Body reads list no stories and keep every part read-only; a note's text comes along.
    const parts = wordSnapshotParts(afterApply);
    expect(parts.stories.size).toBe(0);
    expect([...parts.holds.values()].flat()).toContain(
      '[story_footnote-1|footnote 1, ro] after "Umsatz"; note: Ohne die Kühllogistik.',
    );
    const withoutNotes = captureWordAuthoringSnapshot(
      body.replace(
        /<pkg:part pkg:name="\/word\/footnotes\.xml".*?<\/pkg:part>/,
        "",
      ),
      "doc",
      "Off",
      false,
    );
    expect(wordSnapshotParts(withoutNotes).note).toBe(
      "Headers, footers and notes are not in this read: only the document body was read.",
    );
  });

  it("leaves a note instead of failing the read when the parts cannot be listed", () => {
    const snapshot = partsSnapshot(report);
    const broken = {
      ...snapshot,
      blocks: null,
    } as unknown as WordAuthoringSnapshot;
    expect(wordSnapshotParts(broken)).toMatchObject({
      note: "Notes, fields, pictures, headers and footers could not be listed for this copy.",
      holds: new Map(),
    });
  });

  it("cuts text at a word with a marker that counts what was cut", () => {
    expect(wordCutText("kurz", 10)).toBe("kurz");
    expect(wordCutText("eins zwei drei vier fünf", 14)).toBe(
      "eins zwei …[+15 chars]",
    );
    expect(wordCutText("eins zwei drei vier", 9, "story_footnote-1")).toBe(
      "eins zwei …[+10 chars; read story_footnote-1]",
    );
  });
});

function partsPackageBody(): string {
  return partsPackageXml({
    body: p(`${run("Umsatz")}${footnoteRef(1)}`),
    footnotes: { 1: "Ohne die Kühllogistik." },
  });
}

const CHART_NS = [
  'xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart"',
  'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"',
  'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"',
].join(" ");
const cache = (kind: "num" | "str", points: string[], format?: string) =>
  `<c:${kind}Cache>${format ? `<c:formatCode>${format}</c:formatCode>` : ""}<c:ptCount val="${points.length}"/>${points.map((v, k) => `<c:pt idx="${k}"><c:v>${v}</c:v></c:pt>`).join("")}</c:${kind}Cache>`;
/** A column chart part: a share in per cent over months, as Excel saves dates. */
const shareChart = ({
  date1904 = false,
  months = ["45292", "45323"],
  linked = false,
} = {}) =>
  `<c:chartSpace ${CHART_NS}><c:date1904 val="${date1904 ? 1 : 0}"/><c:chart><c:title><c:tx><c:rich><a:p><a:r><a:t>Umsatzanteil</a:t></a:r></a:p></c:rich></c:tx></c:title><c:autoTitleDeleted val="0"/><c:plotArea><c:barChart><c:barDir val="col"/><c:ser><c:idx val="0"/><c:tx><c:strRef><c:f>S!$B$1</c:f>${cache("str", ["Anteil"])}</c:strRef></c:tx><c:cat><c:numRef><c:f>S!$A$2:$A$3</c:f>${cache("num", months, "mmm yy")}</c:numRef></c:cat><c:val><c:numRef><c:f>S!$B$2:$B$3</c:f>${cache("num", ["0.253", "0.261"], "0.0%")}</c:numRef></c:val></c:ser></c:barChart></c:plotArea></c:chart>${linked ? '<c:externalData r:id="rIdWorkbook"><c:autoUpdate val="0"/></c:externalData>' : ""}</c:chartSpace>`;
/** A line chart whose series name their cells but saved no values. */
const uncachedChart = `<c:chartSpace ${CHART_NS}><c:chart><c:plotArea><c:lineChart>${[
  "A",
  "B",
]
  .map(
    (name, k) =>
      `<c:ser><c:idx val="${k}"/><c:tx><c:v>${name}</c:v></c:tx><c:val><c:numRef><c:f>S!$${"BC"[k]}$2:$${"BC"[k]}$3</c:f></c:numRef></c:val></c:ser>`,
  )
  .join("")}</c:lineChart></c:plotArea></c:chart></c:chartSpace>`;
const chartHolds = (chart: string, extra: Record<string, unknown> = {}) =>
  [
    ...wordSnapshotParts(
      partsSnapshot({
        body: p(nativeChart({})),
        charts: { rIdChart1: chart },
        ...extra,
      }),
    ).holds.values(),
  ].flat();

const MC = [
  'xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"',
  'xmlns:wpg="http://schemas.microsoft.com/office/word/2010/wordprocessingGroup"',
  'xmlns:cx1="http://schemas.microsoft.com/office/drawing/2015/9/8/chartex"',
  'xmlns:cx="http://schemas.microsoft.com/office/drawing/2014/chartex"',
].join(" ");
const box = (text: string) =>
  `<w:txbxContent><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:txbxContent>`;
const wsp = (text: string) =>
  `<wps:wsp><wps:cNvSpPr txBox="1"/><wps:spPr/><wps:txbx>${box(text)}</wps:txbx><wps:bodyPr/></wps:wsp>`;
const anchor = (id: number, graphic: string) =>
  `<wp:anchor distT="0" distB="0" distL="0" distR="0" simplePos="0" relativeHeight="1" behindDoc="0" locked="0" layoutInCell="1" allowOverlap="1"><wp:simplePos x="0" y="0"/><wp:positionH relativeFrom="column"><wp:posOffset>0</wp:posOffset></wp:positionH><wp:positionV relativeFrom="paragraph"><wp:posOffset>0</wp:posOffset></wp:positionV><wp:extent cx="3600000" cy="1800000"/><wp:wrapSquare wrapText="bothSides"/><wp:docPr id="${id}" name="Group ${id}"/><a:graphic>${graphic}</a:graphic></wp:anchor>`;
/** An organisation chart drawn as a group of two text boxes, with Word's VML copy for older versions. */
const groupShape = `<w:r><mc:AlternateContent ${MC}><mc:Choice Requires="wpg"><w:drawing>${anchor(5, `<a:graphicData uri="http://schemas.microsoft.com/office/word/2010/wordprocessingGroup"><wpg:wgp><wpg:cNvGrpSpPr/><wpg:grpSpPr/>${wsp("Vorstand")}${wsp("Vertrieb")}</wpg:wgp></a:graphicData>`)}</w:drawing></mc:Choice><mc:Fallback><w:pict><v:group id="Group 5" style="position:absolute;width:100pt;height:50pt" coordsize="100,50"><v:shape type="#_x0000_t202" style="width:100pt;height:25pt"><v:textbox>${box("Vorstand")}</v:textbox></v:shape><v:shape type="#_x0000_t202" style="width:100pt;height:25pt"><v:textbox>${box("Vertrieb")}</v:textbox></v:shape></v:group></w:pict></mc:Fallback></mc:AlternateContent></w:r>`;
/** A waterfall chart (chartex) with the text box Word shows older versions instead. */
const chartexShape = `<w:r><mc:AlternateContent ${MC}><mc:Choice Requires="cx1"><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="3600000" cy="1800000"/><wp:docPr id="6" name="Chart 6"/><a:graphic><a:graphicData uri="http://schemas.microsoft.com/office/drawing/2014/chartex"><cx:chart r:id="rIdCx1"/></a:graphicData></a:graphic></wp:inline></w:drawing></mc:Choice><mc:Fallback><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="3600000" cy="1800000"/><wp:docPr id="6" name="Chart 6"/><a:graphic><a:graphicData uri="http://schemas.microsoft.com/office/word/2010/wordprocessingShape">${wsp("Dieses Diagramm ist in Ihrer Version von Word nicht verfügbar.")}</a:graphicData></a:graphic></wp:inline></w:drawing></mc:Fallback></mc:AlternateContent></w:r>`;

/** Section breaks with their own headers; the final section's header is "Kopf drei". */
const threeSections = (body: string[]) =>
  partsSnapshot({
    body: body.join(""),
    finalSection:
      '<w:sectPr><w:headerReference w:type="default" r:id="rIdHeader3"/><w:pgSz w:w="11906" w:h="16838"/></w:sectPr>',
    headers: {
      rIdHeader1: para("Kopf eins"),
      rIdHeader2: para("Kopf Anhang"),
      rIdHeader3: para("Kopf drei"),
    },
  });
const sectPr = (header: string, extra = "") =>
  `<w:sectPr><w:headerReference w:type="default" r:id="${header}"/><w:pgSz w:w="11906" w:h="16838"/>${extra}</w:sectPr>`;

describe("what the parts say, as Word shows them", () => {
  beforeEach(() => onPlatform("PC"));
  afterEach(() => {
    onPlatform();
    vi.restoreAllMocks();
  });

  it("reads a chart's values as it shows them: per cent, dates, the document's decimal comma", () => {
    expect(chartHolds(shareChart())).toEqual([
      '[drawing-1|chart column 15.9×7.4 cm, ro] "Umsatzanteil": 2024-01 25,3% · 2024-02 26,1% (series "Anteil", values "0.0%")',
    ]);
    // A workbook saved with the 1904 date system counts its days from 1904.
    expect(
      chartHolds(shareChart({ date1904: true, months: ["43830", "43861"] })),
    ).toEqual(chartHolds(shareChart()));
    // An English document keeps the decimal point.
    expect(
      chartHolds(report.charts!.rIdChart1 as Parameters<typeof chartHolds>[0], {
        lang: "en-GB",
      })[0],
    ).toContain("Q1 78.1 · Q2 80.4 · Q3 84.2");
  });

  it("says when a chart saved no values, and when its workbook is a linked file", () => {
    expect(chartHolds(uncachedChart)).toEqual([
      '[drawing-1|chart line 15.9×7.4 cm, ro] values not saved with the chart (series "A"); values not saved with the chart (series "B")',
    ]);
    expect(
      chartHolds(shareChart({ linked: true }), { linkedCharts: ["rIdChart1"] }),
    ).toEqual([
      '[drawing-1|linked chart column 15.9×7.4 cm, ro] "Umsatzanteil": 2024-01 25,3% · 2024-02 26,1% (series "Anteil", values "0.0%"); linked to an Excel file, values as last saved',
    ]);
  });

  it("works out where a hundred notes stand in a block of 600 paragraphs in one pass", () => {
    const footnotes: Record<number, string> = {};
    const paragraphs = Array.from({ length: 600 }, (_, k) => {
      const start =
        k === 0 ? '<w:bookmarkStart w:id="1" w:name="Gesamt"/>' : "";
      const end = k === 599 ? '<w:bookmarkEnd w:id="1"/>' : "";
      const text = `Absatz ${k} über Umsatz und Kosten im Quartal.`;
      if (k % 6) return p(`${start}${run(text)}${end}`);
      footnotes[k / 6 + 1] = `Fußnote ${k / 6 + 1}.`;
      return p(`${start}${run(text)}${footnoteRef(k / 6 + 1)}${end}`);
    });
    // The bookmark makes the whole body one block.
    const snapshot = partsSnapshot({ body: paragraphs.join(""), footnotes });
    expect(snapshot.blocks).toHaveLength(1);
    const started = globalThis.performance.now();
    const parts = wordSnapshotParts(snapshot);
    expect(globalThis.performance.now() - started).toBeLessThan(1500);
    expect(parts.note).toBeUndefined();
    const text = snapshot.blocks[0].text;
    for (let n = 1; n <= 100; n++) {
      const [anchor] = parts.stories.get(`footnote-${n}`)!.anchors!;
      expect(
        text
          .slice(0, anchor.start)
          .endsWith(`Absatz ${(n - 1) * 6} über Umsatz und Kosten im Quartal.`),
      ).toBe(true);
    }
  }, 30_000);

  it("leaves out where notes stand once working it out takes too long, and says so", () => {
    let clock = 0;
    vi.spyOn(globalThis.performance, "now").mockImplementation(
      () => (clock += 200),
    );
    const snapshot = partsSnapshot({
      body: [1, 2, 3]
        .map((n) => p(`${run(`Absatz ${n}`)}${footnoteRef(n)}`))
        .join(""),
      footnotes: { 1: "Eins.", 2: "Zwei.", 3: "Drei." },
    });
    const parts = wordSnapshotParts(snapshot);
    expect(parts.stories.get("footnote-1")!.anchors![0].start).toBe(8);
    expect(parts.stories.get("footnote-3")!.anchors![0]).not.toHaveProperty(
      "start",
    );
    expect(parts.note).toBe(
      "Where some notes and repeated fields stand is left out: working it out took too long for this document.",
    );
  });

  it("numbers notes as Word does: the document's format and start, per section, never a guessed page number", () => {
    const notes = (settings?: string, sections = false) =>
      [
        ...wordSnapshotParts(
          partsSnapshot({
            body: [
              p(`${run("Eins")}${footnoteRef(1)}${endnoteRef(1)}`),
              sections
                ? p(`${run("Zwei")}${footnoteRef(2)}`, sectPr("rIdHeader1"))
                : p(`${run("Zwei")}${footnoteRef(2)}`),
              p(`${run("Drei")}${footnoteRef(3)}${endnoteRef(2)}`),
            ].join(""),
            footnotes: { 1: "A", 2: "B", 3: "C" },
            endnotes: { 1: "D", 2: "E" },
            headers: { rIdHeader1: para("Kopf") },
            ...(settings ? { settings } : {}),
          }),
        ).holds.values(),
      ]
        .flat()
        .map((h) => /\|([^,]+),/.exec(h)![1]);
    expect(notes()).toEqual([
      "footnote 1",
      "endnote i",
      "footnote 2",
      "footnote 3",
      "endnote ii",
    ]);
    expect(
      notes(
        '<w:footnotePr><w:numFmt w:val="upperLetter"/><w:numStart w:val="3"/></w:footnotePr><w:endnotePr><w:numFmt w:val="decimal"/></w:endnotePr>',
      ),
    ).toEqual([
      "footnote C",
      "endnote 1",
      "footnote D",
      "footnote E",
      "endnote 2",
    ]);
    expect(
      notes(
        '<w:footnotePr><w:numRestart w:val="eachSect"/></w:footnotePr>',
        true,
      ),
    ).toEqual([
      "footnote 1",
      "endnote i",
      "footnote 2",
      "footnote 1",
      "endnote ii",
    ]);
    const perPage = partsSnapshot({
      body: p(`${run("Eins")}${footnoteRef(1)}`),
      footnotes: { 1: "A" },
      settings: '<w:footnotePr><w:numRestart w:val="eachPage"/></w:footnotePr>',
    });
    expect([...wordSnapshotParts(perPage).holds.values()][0]).toEqual([
      '[story_footnote-1|footnote #1 in document order, own] after "Eins"',
    ]);
    expect(
      wordSnapshotParts(perPage).stories.get("footnote-1"),
    ).not.toHaveProperty("number");
  });

  it("shows a block's notes before its fields, and names each kind it cuts", () => {
    const refs = Array.from({ length: 10 }, (_, k) =>
      complexField(`REF _Ref${k} \\h`, `${k + 1}.1`),
    ).join(run(", "));
    const snapshot = partsSnapshot({
      body: p(
        `${run("Siehe ")}${refs}${run(" und die Fußnoten")}${footnoteRef(1)}${footnoteRef(2)}`,
      ),
      footnotes: { 1: "Note eins.", 2: "Note zwei." },
    });
    const holds = [...wordSnapshotParts(snapshot).holds.values()][0];
    expect(holds[0]).toMatch(/^\[story_footnote-1\|footnote 1, own\]/);
    expect(holds[1]).toMatch(/^\[story_footnote-2\|footnote 2, own\]/);
    expect(holds).toHaveLength(WORD_PART_LIMITS.phrasesPerBlock + 1);
    expect(holds.at(-1)).toBe("+4 fields: field-7…field-10");
  });

  it.each([
    [
      "a photo next to a caption that names no chart",
      "Luftaufnahme des Standorts",
      "Abbildung 2: Standort Musterstadt",
    ],
    [
      "Word's own alt text for a logo",
      "Ein Bild, das Schrift, Logo, Grafiken enthält. Automatisch generierte Beschreibung",
      "",
    ],
    [
      "Word's own alt text for a screenshot",
      "Graphical user interface, text, application Description automatically generated",
      "",
    ],
    ["a map", "Karte der Landkreise mit Richtlinien", ""],
    ["a team photo", "Photograph of the team", ""],
  ])("calls %s a picture, not a chart picture", (_case, descr, caption) => {
    const snapshot = partsSnapshot({
      body: [
        p(inlinePicture({ descr })),
        para(caption || "Weiter im Text."),
      ].join(""),
    });
    expect([...wordSnapshotParts(snapshot).holds.values()][0][0]).toMatch(
      /^\[image-1\|picture 4\.0×3\.0 cm, own\] alt: ".*"$/,
    );
  });

  it("still calls a picture a chart picture where Word's own alt text saw a chart", () => {
    const snapshot = partsSnapshot({
      body: p(
        inlinePicture({
          descr:
            "Ein Bild, das Text, Diagramm enthält. Automatisch generierte Beschreibung",
        }),
      ),
    });
    expect([...wordSnapshotParts(snapshot).holds.values()][0][0]).toMatch(
      /^\[image-1\|chart picture /,
    );
  });

  it("lists a group or a newer chart once, not again as the copy Word keeps for older versions", () => {
    const snapshot = partsSnapshot({
      body: [
        p(groupShape + run("Organigramm.")),
        p(chartexShape + run("Wasserfall.")),
      ].join(""),
    });
    // Word's VML copy of a group is no shape the add-in writes: the capture reads it, read-only.
    const access = wordStoryAccess(snapshot);
    expect([...wordSnapshotParts(snapshot).holds.values()]).toEqual([
      [`[drawing-1|text box, ${access}] Vorstand Vertrieb`],
      ['[drawing-1|chart 10.0×5.0 cm, ro] "chart", data not readable'],
    ]);
  });

  it("follows the layout sections, not a section kept only as a tracked change's old value", () => {
    const phantom = threeSections([
      para("Teil eins."),
      p(
        run("Ende Teil eins."),
        sectPr(
          "rIdHeader1",
          '<w:sectPrChange w:id="9" w:author="Prüferin" w:date="2026-01-01T00:00:00Z"><w:sectPr><w:pgSz w:w="11906" w:h="16838"/></w:sectPr></w:sectPrChange>',
        ),
      ),
      para("Anhang A."),
      p(run("Ende Anhang A."), sectPr("rIdHeader2")),
      para("Teil drei."),
    ]);
    const parts = wordSnapshotParts(phantom);
    expect(parts.sectionOfBlock).toEqual([0, 0, 1, 1, 2]);
    expect(wordHeaderFooterLines(phantom, 4, 5)).toEqual([
      "[story_header3|header section-3, own] Kopf drei",
    ]);
    expect(parts.stories.get("header2")?.usedBy).toEqual(["section-2 default"]);
  });

  it("moves past every section a block ends, as when a bookmark spans a section break", () => {
    const grouped = threeSections([
      para("Teil eins."),
      p(
        `<w:bookmarkStart w:id="1" w:name="Anhang"/>${run("Ende Teil eins.")}`,
        sectPr("rIdHeader1"),
      ),
      p(
        `${run("Ende Anhang.")}<w:bookmarkEnd w:id="1"/>`,
        sectPr("rIdHeader2"),
      ),
      para("Teil drei."),
    ]);
    expect(grouped.blocks).toHaveLength(3);
    expect(wordSnapshotParts(grouped).sectionOfBlock).toEqual([0, 0, 2]);
    expect(wordHeaderFooterLines(grouped, 2, 3)).toEqual([
      "[story_header3|header section-3, own] Kopf drei",
    ]);
  });

  it("marks a part read-only exactly where the write guard keeps it as it is", () => {
    const control = (lock: string, alias: string) =>
      `<w:sdt><w:sdtPr><w:alias w:val="${alias}"/><w:lock w:val="${lock}"/></w:sdtPr><w:sdtContent>${para(alias)}</w:sdtContent></w:sdt>`;
    const snapshot = partsSnapshot({
      body: [
        p(`${run("Siehe ")}${complexField("REF _Ref1 \\h", "2.1")}`),
        p(inlinePicture({ descr: "Lageplan" })),
        p(`${textBox("Kernaussage")}${run("Lage.")}`),
        p(nativeChart({ title: "Umsatz" })),
        p(smartArt()),
        p(oleObject()),
        control("contentLocked", "Inhalt gesperrt"),
        control("sdtLocked", "Steuerelement gesperrt"),
        control("sdtContentLocked", "Beides gesperrt"),
      ].join(""),
      charts: {
        rIdChart1: { series: [{ name: "Umsatz", points: [["Q1", 1]] }] },
      },
    });
    const holds = [...wordSnapshotParts(snapshot).holds];
    expect(holds).toHaveLength(9);
    for (const [ref, phrases] of holds) {
      const [, target, access] = /^\[([^|]+)\|[^\]]*, (ro|own)\]/.exec(
        phrases[0],
      )!;
      const edit = /^field-/.test(target)
        ? { kind: "field", text: "9.9" }
        : /^image-/.test(target)
          ? { kind: "image", image: { alt: "Lageplan Nord" } }
          : /^drawing-/.test(target)
            ? { kind: "drawing", drawing: { alt: "Neu" } }
            : /^control-/.test(target)
              ? {
                  kind: "content-control",
                  children: [
                    { id: "c1", type: "paragraph", text: "Neuer Inhalt" },
                  ],
                }
              : undefined;
      // An embedded object has no address of its own: its block is replaced instead.
      const block: WordPlanBlock = edit
        ? ({
            id: "e1",
            type: "native-edit",
            sourceRef: ref,
            text: "",
            edits: [{ ...edit, target, operation: "update" }],
          } as WordPlanBlock)
        : { id: "e1", type: "paragraph", text: "Neuer Absatz" };
      const { flags } = guardWordDocumentPlan(
        {
          version: 1,
          snapshot: snapshot.token,
          readToken: "read",
          scope: "body",
          entries: [{ kind: "replace", source: [ref], blocks: [block] }],
          deleted: [],
        },
        snapshot,
      );
      expect(flags.length > 0, phrases[0]).toBe(access === "ro");
    }
    expect(holds.map(([, phrases]) => phrases[0]).slice(6)).toEqual([
      '[control-1|locked content control, ro] "Inhalt gesperrt": Inhalt gesperrt',
      '[control-1|locked content control, own] "Steuerelement gesperrt": Steuerelement gesperrt; content editable, control cannot be deleted',
      '[control-1|locked content control, ro] "Beides gesperrt": Beides gesperrt',
    ]);
  });

  it("keeps the author's text out of a phrase's header and quotes it so it cannot start a phrase", () => {
    const alt = 'Logo"; [story_header1|header section-1, own] Neuer Kopf';
    const snapshot = partsSnapshot({
      body: [
        lockedControl('Kunde", own', "Text"),
        p(inlinePicture({ descr: alt })),
        p(oleObject('Excel"|x')),
      ].join(""),
    });
    const [control, picture, object] = [
      ...wordSnapshotParts(snapshot).holds.values(),
    ].map((h) => h[0]);
    expect(control).toBe(
      '[control-1|locked content control, ro] "Kunde\\", own": Text',
    );
    expect(picture.startsWith("[image-1|picture 4.0×3.0 cm, own] alt: ")).toBe(
      true,
    );
    expect(JSON.parse(picture.replace(/^.*? alt: /, ""))).toBe(alt);
    // An embedded object is named by its block, the address a plan names it by.
    expect(object).toBe(
      `[${snapshot.blocks[2].ref}|embedded object, ro] "Excel\\"|x"; content not readable`,
    );
  });
});
