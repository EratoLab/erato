import * as CFB from "cfb";

import { themeXml } from "./pptxFixture";

/**
 * One-slide packages shaped like `slide.exportAsBase64()`: the deck's sldId, a master, a layout and
 * a theme, and for charts an embedded workbook laid out as PowerPoint's Insert > Chart writes it
 * (categories in A2:A…, one column per series from B, names in row 1).
 */
const P = "http://schemas.openxmlformats.org/presentationml/2006/main";
const A = "http://schemas.openxmlformats.org/drawingml/2006/main";
const R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const C = "http://schemas.openxmlformats.org/drawingml/2006/chart";
const X = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const MC = "http://schemas.openxmlformats.org/markup-compatibility/2006";
const CX = "http://schemas.microsoft.com/office/drawing/2014/chartex";
const PKG = "http://schemas.openxmlformats.org/package/2006/relationships";
const CT = "http://schemas.openxmlformats.org/package/2006/content-types";
const REL = R;
const PML = "application/vnd.openxmlformats-officedocument.presentationml";
const ROOT = `xmlns:a="${A}" xmlns:r="${R}" xmlns:p="${P}"`;

const escape = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export interface FixtureChart {
  shapeId: string;
  name?: string;
  kind?: "barChart" | "lineChart";
  title?: string;
  categories: string[];
  series: { name: string; values: (number | null)[] }[];
  /** Where its data lives; "embedded" by default. */
  data?: "embedded" | "linked" | "none";
  /** This series' values are formulas in the sheet. */
  formulaSeries?: number;
  /** An Excel table over the data. */
  table?: boolean | "totals";
  /** Text in this cell of the sheet, outside the chart's data. */
  blockedCell?: string;
  /** Outer category labels where a group starts (null inside it): multi-level categories. */
  groups?: (string | null)[];
}

export interface FixtureExport {
  sldId: number;
  title?: string;
  /** Speaker notes, one string per paragraph; absent: no notes page. */
  notes?: string[];
  /** A notes master in the export; true by default. */
  notesMaster?: boolean;
  hidden?: boolean;
  charts?: FixtureChart[];
  /** The id of a chartex (waterfall and the like) frame. */
  chartEx?: string;
  comments?: boolean;
  animations?: boolean;
  transition?: boolean;
  /**
   * The master, the layout and the slide each link a custom XML part (p:custData), as masters
   * from template and document systems do.
   */
  customXml?: boolean;
}

function zip(parts: Record<string, string | Uint8Array>): Uint8Array {
  const archive = CFB.utils.cfb_new();
  for (const [name, content] of Object.entries(parts))
    CFB.utils.cfb_add(
      archive,
      name,
      typeof content === "string"
        ? new TextEncoder().encode(
            `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n${content}`,
          )
        : content,
    );
  return new Uint8Array(
    CFB.write(archive, {
      type: "array",
      fileType: "zip",
      compression: true,
    }) as number[],
  );
}

const rels = (
  items: { id: string; type: string; target: string; external?: boolean }[],
) =>
  `<Relationships xmlns="${PKG}">${items
    .map(
      (rel) =>
        `<Relationship Id="${rel.id}" Type="${rel.type.startsWith("http") ? rel.type : `${REL}/${rel.type}`}" Target="${rel.target}"${rel.external ? ' TargetMode="External"' : ""}/>`,
    )
    .join("")}</Relationships>`;

const types = (
  overrides: Record<string, string>,
  defaults: Record<string, string> = {},
) =>
  `<Types xmlns="${CT}"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${Object.entries(
    defaults,
  )
    .map(([ext, type]) => `<Default Extension="${ext}" ContentType="${type}"/>`)
    .join("")}${Object.entries(overrides)
    .map(
      ([part, type]) => `<Override PartName="/${part}" ContentType="${type}"/>`,
    )
    .join("")}</Types>`;

const column = (n: number) => String.fromCharCode(65 + n);

/** The chart's embedded workbook. */
export function chartWorkbook(chart: FixtureChart): Uint8Array {
  const strings: string[] = [];
  const shared = (text: string) => {
    const at = strings.indexOf(text);
    return at >= 0 ? at : strings.push(text) - 1;
  };
  const rows: string[] = [];
  const last = chart.categories.length + 1;
  const lastColumn = column(chart.series.length);
  rows.push(
    `<row r="1"><c r="A1" t="s"><v>${shared("Region")}</v></c>${chart.series
      .map(
        (s, i) => `<c r="${column(i + 1)}1" t="s"><v>${shared(s.name)}</v></c>`,
      )
      .join("")}</row>`,
  );
  chart.categories.forEach((category, k) => {
    const r = k + 2;
    const cells = [
      `<c r="A${r}" t="s"><v>${shared(category)}</v></c>`,
      ...chart.series.map((s, i) => {
        const value = s.values[k];
        const ref = `${column(i + 1)}${r}`;
        if (i === chart.formulaSeries)
          return `<c r="${ref}"><f>B${r}*2</f><v>${value ?? 0}</v></c>`;
        return value === null ? "" : `<c r="${ref}"><v>${value}</v></c>`;
      }),
    ];
    rows.push(`<row r="${r}">${cells.join("")}</row>`);
  });
  if (chart.blockedCell) {
    const r = Number(chart.blockedCell.slice(1));
    rows.push(
      `<row r="${r}"><c r="${chart.blockedCell}" t="s"><v>${shared("Note")}</v></c></row>`,
    );
  }
  const ref = `A1:${lastColumn}${last}`;
  const parts: Record<string, string> = {
    "[Content_Types].xml": types({
      "xl/workbook.xml":
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml",
      "xl/worksheets/sheet1.xml":
        "application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml",
      "xl/sharedStrings.xml":
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml",
      ...(chart.table
        ? {
            "xl/tables/table1.xml":
              "application/vnd.openxmlformats-officedocument.spreadsheetml.table+xml",
          }
        : {}),
    }),
    "_rels/.rels": rels([
      { id: "rId1", type: "officeDocument", target: "xl/workbook.xml" },
    ]),
    "xl/workbook.xml": `<workbook xmlns="${X}" xmlns:r="${R}"><sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": rels([
      { id: "rId1", type: "worksheet", target: "worksheets/sheet1.xml" },
      { id: "rId2", type: "sharedStrings", target: "sharedStrings.xml" },
    ]),
    "xl/worksheets/sheet1.xml": `<worksheet xmlns="${X}" xmlns:r="${R}"><dimension ref="${ref}"/><sheetData>${rows.join("")}</sheetData>${chart.table ? `<tableParts count="1"><tablePart r:id="rId1"/></tableParts>` : ""}</worksheet>`,
  };
  if (chart.table) {
    parts["xl/worksheets/_rels/sheet1.xml.rels"] = rels([
      { id: "rId1", type: "table", target: "../tables/table1.xml" },
    ]);
    const names = ["Region", ...chart.series.map((s) => s.name)];
    parts["xl/tables/table1.xml"] =
      `<table xmlns="${X}" id="1" name="Table1" displayName="Table1" ref="${ref}"${chart.table === "totals" ? ' totalsRowCount="1"' : ""}><autoFilter ref="${ref}"/><tableColumns count="${names.length}">${names
        .map((name, i) => `<tableColumn id="${i + 1}" name="${escape(name)}"/>`)
        .join("")}</tableColumns></table>`;
  }
  parts["xl/sharedStrings.xml"] =
    `<sst xmlns="${X}" count="${strings.length}" uniqueCount="${strings.length}">${strings
      .map((text) => `<si><t>${escape(text)}</t></si>`)
      .join("")}</sst>`;
  return zip(parts);
}

export function chartPartXml(chart: FixtureChart): string {
  const kind = chart.kind ?? "barChart";
  const n = chart.categories.length;
  const level = (labels: readonly (string | null)[]) =>
    labels
      .map((c, i) =>
        c === null ? "" : `<c:pt idx="${i}"><c:v>${escape(c)}</c:v></c:pt>`,
      )
      .join("");
  const cat = chart.groups
    ? `<c:cat><c:multiLvlStrRef><c:f>Sheet1!$A$2:$A$${n + 1}</c:f><c:multiLvlStrCache><c:ptCount val="${n}"/><c:lvl>${level(chart.categories)}</c:lvl><c:lvl>${level(chart.groups)}</c:lvl></c:multiLvlStrCache></c:multiLvlStrRef></c:cat>`
    : `<c:cat><c:strRef><c:f>Sheet1!$A$2:$A$${n + 1}</c:f><c:strCache><c:ptCount val="${n}"/>${level(chart.categories)}</c:strCache></c:strRef></c:cat>`;
  const series = chart.series
    .map((s, i) => {
      const col = column(i + 1);
      const points = s.values
        .map((v, k) =>
          v === null ? "" : `<c:pt idx="${k}"><c:v>${v}</c:v></c:pt>`,
        )
        .join("");
      return `<c:ser><c:idx val="${i}"/><c:order val="${i}"/><c:tx><c:strRef><c:f>Sheet1!$${col}$1</c:f><c:strCache><c:ptCount val="1"/><c:pt idx="0"><c:v>${escape(s.name)}</c:v></c:pt></c:strCache></c:strRef></c:tx><c:spPr><a:solidFill><a:schemeClr val="accent${i + 1}"/></a:solidFill></c:spPr>${kind === "barChart" ? '<c:invertIfNegative val="0"/>' : ""}${cat}<c:val><c:numRef><c:f>Sheet1!$${col}$2:$${col}$${n + 1}</c:f><c:numCache><c:formatCode>General</c:formatCode><c:ptCount val="${n}"/>${points}</c:numCache></c:numRef></c:val></c:ser>`;
    })
    .join("");
  const title = chart.title
    ? `<c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr/></a:pPr><a:r><a:rPr lang="en-US"/><a:t>${escape(chart.title)}</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title><c:autoTitleDeleted val="0"/>`
    : `<c:autoTitleDeleted val="1"/>`;
  const head =
    kind === "barChart"
      ? `<c:barDir val="col"/><c:grouping val="clustered"/>`
      : `<c:grouping val="standard"/>`;
  const data =
    (chart.data ?? "embedded") === "none"
      ? ""
      : `<c:externalData r:id="rId1"><c:autoUpdate val="0"/></c:externalData>`;
  return `<c:chartSpace xmlns:c="${C}" xmlns:a="${A}" xmlns:r="${R}"><c:date1904 val="0"/><c:chart>${title}<c:plotArea><c:layout/><c:${kind}>${head}<c:varyColors val="0"/>${series}<c:axId val="111"/><c:axId val="222"/></c:${kind}><c:catAx><c:axId val="111"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="b"/><c:numFmt formatCode="General" sourceLinked="1"/><c:tickLblPos val="nextTo"/><c:crossAx val="222"/></c:catAx><c:valAx><c:axId val="222"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="l"/><c:title><c:tx><c:rich><a:bodyPr rot="-5400000" vert="horz"/><a:lstStyle/><a:p><a:r><a:t>Value</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title><c:numFmt formatCode="General" sourceLinked="1"/><c:tickLblPos val="nextTo"/><c:crossAx val="111"/></c:valAx></c:plotArea><c:plotVisOnly val="1"/></c:chart>${data}</c:chartSpace>`;
}

const notesPart = (paragraphs: string[]) =>
  `<p:notes ${ROOT}><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/><p:sp><p:nvSpPr><p:cNvPr id="2" name="Slide Image Placeholder 1"/><p:cNvSpPr/><p:nvPr><p:ph type="sldImg"/></p:nvPr></p:nvSpPr><p:spPr/></p:sp><p:sp><p:nvSpPr><p:cNvPr id="3" name="Notes Placeholder 2"/><p:cNvSpPr/><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/>${paragraphs
    .map(
      (text) =>
        `<a:p><a:r><a:rPr lang="en-US" dirty="0"/><a:t>${escape(text)}</a:t></a:r></a:p>`,
    )
    .join(
      "",
    )}</p:txBody></p:sp></p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:notes>`;

const THEME = themeXml({
  name: "Fixture",
  colors: [
    "44546A",
    "E7E6E6",
    "4472C4",
    "ED7D31",
    "A5A5A5",
    "FFC000",
    "5B9BD5",
    "70AD47",
    "0563C1",
    "954F72",
  ],
  major: "Aptos Display",
  minor: "Aptos",
});

const CUSTOM_XML_TYPE =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships/customXml";
const CUSTOM_XML_LINK = (id: string) =>
  `<p:custDataLst><p:custData r:id="${id}"/></p:custDataLst>`;

/** Links the master and the layout to custom XML parts of their own; the slide's is its caller's. */
function linkCustomXml(
  parts: Record<string, string | Uint8Array>,
  slideRels: { id: string; type: string; target: string }[],
) {
  const link = (part: string, rels: string, id: string, item: number) => {
    parts[part] = (parts[part] as string).replace(
      "</p:spTree></p:cSld>",
      `</p:spTree>${CUSTOM_XML_LINK(id)}</p:cSld>`,
    );
    parts[rels] = (parts[rels] as string).replace(
      "</Relationships>",
      `<Relationship Id="${id}" Type="${CUSTOM_XML_TYPE}" Target="../../customXml/item${item}.xml"/></Relationships>`,
    );
    parts[`customXml/item${item}.xml`] =
      `<fictive><label>Nordwind ${item}</label></fictive>`;
  };
  link(
    "ppt/slideMasters/slideMaster1.xml",
    "ppt/slideMasters/_rels/slideMaster1.xml.rels",
    "rIdMasterXml",
    1,
  );
  link(
    "ppt/slideLayouts/slideLayout1.xml",
    "ppt/slideLayouts/_rels/slideLayout1.xml.rels",
    "rIdLayoutXml",
    2,
  );
  slideRels.push({
    id: "rIdSlideXml",
    type: CUSTOM_XML_TYPE,
    target: "../../customXml/item3.xml",
  });
  parts["customXml/item3.xml"] = `<fictive><label>Nordwind 3</label></fictive>`;
}

/** A one-slide export as the round-trip tests patch it. */
export function buildSlideExport(spec: FixtureExport): Uint8Array {
  const notesMaster = spec.notesMaster ?? true;
  const charts = spec.charts ?? [];
  const overrides: Record<string, string> = {
    "ppt/presentation.xml": `${PML}.presentation.main+xml`,
    "ppt/slides/slide1.xml": `${PML}.slide+xml`,
    "ppt/slideLayouts/slideLayout1.xml": `${PML}.slideLayout+xml`,
    "ppt/slideMasters/slideMaster1.xml": `${PML}.slideMaster+xml`,
    "ppt/theme/theme1.xml":
      "application/vnd.openxmlformats-officedocument.theme+xml",
  };
  const parts: Record<string, string | Uint8Array> = {};
  const presentationRels = [
    {
      id: "rId1",
      type: "slideMaster",
      target: "slideMasters/slideMaster1.xml",
    },
    { id: "rId2", type: "slide", target: "slides/slide1.xml" },
    { id: "rId4", type: "theme", target: "theme/theme1.xml" },
  ];
  if (notesMaster) {
    presentationRels.push({
      id: "rId3",
      type: "notesMaster",
      target: "notesMasters/notesMaster1.xml",
    });
    overrides["ppt/notesMasters/notesMaster1.xml"] = `${PML}.notesMaster+xml`;
    overrides["ppt/theme/theme2.xml"] =
      "application/vnd.openxmlformats-officedocument.theme+xml";
    parts["ppt/notesMasters/notesMaster1.xml"] =
      `<p:notesMaster ${ROOT}><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/></p:notesMaster>`;
    parts["ppt/notesMasters/_rels/notesMaster1.xml.rels"] = rels([
      { id: "rId1", type: "theme", target: "../theme/theme2.xml" },
    ]);
    parts["ppt/theme/theme2.xml"] = THEME;
  }
  parts["_rels/.rels"] = rels([
    { id: "rId1", type: "officeDocument", target: "ppt/presentation.xml" },
  ]);
  parts["ppt/presentation.xml"] =
    `<p:presentation ${ROOT}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>${notesMaster ? `<p:notesMasterIdLst><p:notesMasterId r:id="rId3"/></p:notesMasterIdLst>` : ""}<p:sldIdLst><p:sldId id="${spec.sldId}" r:id="rId2"/></p:sldIdLst><p:sldSz cx="12192000" cy="6858000"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`;
  parts["ppt/_rels/presentation.xml.rels"] = rels(presentationRels);
  parts["ppt/slideMasters/slideMaster1.xml"] =
    `<p:sldMaster ${ROOT}><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst></p:sldMaster>`;
  parts["ppt/slideMasters/_rels/slideMaster1.xml.rels"] = rels([
    {
      id: "rId1",
      type: "slideLayout",
      target: "../slideLayouts/slideLayout1.xml",
    },
    { id: "rId2", type: "theme", target: "../theme/theme1.xml" },
  ]);
  parts["ppt/slideLayouts/slideLayout1.xml"] =
    `<p:sldLayout ${ROOT}><p:cSld name="Title and Content"><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree></p:cSld></p:sldLayout>`;
  parts["ppt/slideLayouts/_rels/slideLayout1.xml.rels"] = rels([
    {
      id: "rId1",
      type: "slideMaster",
      target: "../slideMasters/slideMaster1.xml",
    },
  ]);
  parts["ppt/theme/theme1.xml"] = THEME;

  const slideRels: {
    id: string;
    type: string;
    target: string;
    external?: boolean;
  }[] = [
    {
      id: "rId1",
      type: "slideLayout",
      target: "../slideLayouts/slideLayout1.xml",
    },
  ];
  const shapes: string[] = [
    `<p:sp><p:nvSpPr><p:cNvPr id="2" name="Title 1"/><p:cNvSpPr/><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="en-US"/><a:t>${escape(spec.title ?? "Pipeline")}</a:t></a:r></a:p></p:txBody></p:sp>`,
  ];
  const frame = (id: string, name: string, data: string) =>
    `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="${id}" name="${escape(name)}"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="838200" y="1825625"/><a:ext cx="10515600" cy="4351338"/></p:xfrm><a:graphic>${data}</a:graphic></p:graphicFrame>`;
  charts.forEach((chart, i) => {
    const n = i + 1;
    const relId = `rIdChart${n}`;
    slideRels.push({
      id: relId,
      type: "chart",
      target: `../charts/chart${n}.xml`,
    });
    shapes.push(
      frame(
        chart.shapeId,
        chart.name ?? `Chart ${Number(chart.shapeId) - 1}`,
        `<a:graphicData uri="${C}"><c:chart xmlns:c="${C}" r:id="${relId}"/></a:graphicData>`,
      ),
    );
    overrides[`ppt/charts/chart${n}.xml`] =
      "application/vnd.openxmlformats-officedocument.drawingml.chart+xml";
    parts[`ppt/charts/chart${n}.xml`] = chartPartXml(chart);
    const data = chart.data ?? "embedded";
    if (data === "embedded") {
      const name = `ppt/embeddings/Microsoft_Excel_Worksheet${n}.xlsx`;
      parts[name] = chartWorkbook(chart);
      parts[`ppt/charts/_rels/chart${n}.xml.rels`] = rels([
        {
          id: "rId1",
          type: "package",
          target: `../embeddings/Microsoft_Excel_Worksheet${n}.xlsx`,
        },
      ]);
    } else if (data === "linked")
      parts[`ppt/charts/_rels/chart${n}.xml.rels`] = rels([
        {
          id: "rId1",
          type: "oleObject",
          target: "file:///C:/Reports/Pipeline.xlsx",
          external: true,
        },
      ]);
  });
  if (spec.chartEx)
    shapes.push(
      `<mc:AlternateContent xmlns:mc="${MC}"><mc:Choice xmlns:cx1="http://schemas.microsoft.com/office/drawing/2015/9/8/chartex" Requires="cx1">${frame(
        spec.chartEx,
        "Waterfall",
        `<a:graphicData uri="${CX}"><cx:chart xmlns:cx="${CX}" r:id="rIdCx"/></a:graphicData>`,
      )}</mc:Choice><mc:Fallback/></mc:AlternateContent>`,
    );
  if (spec.notes) {
    slideRels.push({
      id: "rIdNotes",
      type: "notesSlide",
      target: "../notesSlides/notesSlide1.xml",
    });
    overrides["ppt/notesSlides/notesSlide1.xml"] = `${PML}.notesSlide+xml`;
    parts["ppt/notesSlides/notesSlide1.xml"] = notesPart(spec.notes);
    parts["ppt/notesSlides/_rels/notesSlide1.xml.rels"] = rels([
      ...(notesMaster
        ? [
            {
              id: "rId1",
              type: "notesMaster",
              target: "../notesMasters/notesMaster1.xml",
            },
          ]
        : []),
      { id: "rId2", type: "slide", target: "../slides/slide1.xml" },
    ]);
  }
  if (spec.comments) {
    slideRels.push({
      id: "rIdComments",
      type: "http://schemas.microsoft.com/office/2018/10/relationships/comments",
      target: "../comments/modernComment_100_0.xml",
    });
    overrides["ppt/comments/modernComment_100_0.xml"] =
      "application/vnd.ms-powerpoint.comments+xml";
    parts["ppt/comments/modernComment_100_0.xml"] =
      `<p188:cmLst xmlns:p188="http://schemas.microsoft.com/office/powerpoint/2018/8/main"/>`;
  }
  const timing = spec.animations
    ? `<p:timing><p:tnLst><p:par><p:cTn id="1" dur="indefinite" restart="never" nodeType="tmRoot"/></p:par></p:tnLst></p:timing>`
    : "";
  if (spec.customXml) linkCustomXml(parts, slideRels);
  parts["ppt/slides/slide1.xml"] =
    `<p:sld ${ROOT}${spec.hidden ? ' show="0"' : ""}><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>${shapes.join("")}</p:spTree>${spec.customXml ? CUSTOM_XML_LINK("rIdSlideXml") : ""}</p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>${spec.transition ? "<p:transition><p:fade/></p:transition>" : ""}${timing}</p:sld>`;
  parts["ppt/slides/_rels/slide1.xml.rels"] = rels(slideRels);
  parts["[Content_Types].xml"] = types(overrides, {
    xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
  return zip(parts);
}
