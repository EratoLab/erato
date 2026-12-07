import { escapeXml } from "../../../utils/escapeXml";
import { captureWordAuthoringSnapshot } from "../../../word/utils/wordDocumentXml";

import type { WordParagraphRead } from "../../../word/utils/buildWordDocumentArgs";
import type { WordAuthoringSnapshot } from "@erato/frontend/word-review";

/**
 * Fictive Word packages with the parts a read used to hide: fields, notes, pictures, charts, text
 * boxes, SmartArt, embedded objects, locked controls, headers and footers. Every name, figure and
 * sentence is invented.
 */

export const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const PKG = "http://schemas.microsoft.com/office/2006/xmlPackage";
const REL = "http://schemas.openxmlformats.org/package/2006/relationships";
const R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const WML = "application/vnd.openxmlformats-officedocument.wordprocessingml";
const RELS = "application/vnd.openxmlformats-package.relationships+xml";
const NS = [
  `xmlns:w="${W}"`,
  `xmlns:r="${R}"`,
  `xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"`,
  `xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"`,
  `xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"`,
  `xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart"`,
  `xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"`,
  `xmlns:v="urn:schemas-microsoft-com:vml"`,
  `xmlns:o="urn:schemas-microsoft-com:office:office"`,
  `xmlns:dgm="http://schemas.openxmlformats.org/drawingml/2006/diagram"`,
].join(" ");
const PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

export const run = (text: string, props = "") =>
  `<w:r>${props ? `<w:rPr>${props}</w:rPr>` : ""}<w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r>`;
export const p = (content: string, pPr = "") =>
  `<w:p>${pPr ? `<w:pPr>${pPr}</w:pPr>` : ""}${content}</w:p>`;
export const para = (text: string, pPr = "") => p(run(text), pPr);
export const headingP = (text: string, level = 1) =>
  para(text, `<w:pStyle w:val="Heading${level}"/>`);

export const complexField = (instruction: string, result: string) =>
  `<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> ${escapeXml(instruction)} </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r>${run(result)}<w:r><w:fldChar w:fldCharType="end"/></w:r>`;
export const simpleField = (instruction: string, result: string) =>
  `<w:fldSimple w:instr=" ${escapeXml(instruction)} ">${run(result)}</w:fldSimple>`;
export const footnoteRef = (id: number) =>
  `<w:r><w:rPr><w:rStyle w:val="FootnoteReference"/></w:rPr><w:footnoteReference w:id="${id}"/></w:r>`;
export const endnoteRef = (id: number) =>
  `<w:r><w:rPr><w:rStyle w:val="EndnoteReference"/></w:rPr><w:endnoteReference w:id="${id}"/></w:r>`;

let docPrIds = 100;
const extent = (cmWidth: number, cmHeight: number) =>
  `<wp:extent cx="${Math.round(cmWidth * 360000)}" cy="${Math.round(cmHeight * 360000)}"/>`;
const docPr = (name: string, descr?: string, title?: string) =>
  `<wp:docPr id="${++docPrIds}" name="${escapeXml(name)}"${descr !== undefined ? ` descr="${escapeXml(descr)}"` : ""}${title !== undefined ? ` title="${escapeXml(title)}"` : ""}/>`;
const pictureGraphic = (relationship: string) =>
  `<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="0" name="Picture"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${relationship}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic>`;

export interface PictureSpec {
  widthCm?: number;
  heightCm?: number;
  descr?: string;
  title?: string;
  name?: string;
  relationship?: string;
}
export const inlinePicture = ({
  widthCm = 4,
  heightCm = 3,
  descr,
  title,
  name = "Picture",
  relationship = "rIdImg1",
}: PictureSpec = {}) =>
  `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0">${extent(widthCm, heightCm)}${docPr(name, descr, title)}${pictureGraphic(relationship)}</wp:inline></w:drawing></w:r>`;
export const floatingPicture = ({
  widthCm = 4,
  heightCm = 3,
  descr,
  title,
  name = "Picture",
  relationship = "rIdImg1",
}: PictureSpec = {}) =>
  `<w:r><w:drawing><wp:anchor distT="0" distB="0" distL="114300" distR="114300" simplePos="0" relativeHeight="2" behindDoc="0" locked="0" layoutInCell="1" allowOverlap="1"><wp:simplePos x="0" y="0"/><wp:positionH relativeFrom="column"><wp:posOffset>0</wp:posOffset></wp:positionH><wp:positionV relativeFrom="paragraph"><wp:posOffset>0</wp:posOffset></wp:positionV>${extent(widthCm, heightCm)}<wp:wrapSquare wrapText="bothSides"/>${docPr(name, descr, title)}${pictureGraphic(relationship)}</wp:anchor></w:drawing></w:r>`;

export interface ChartSpec {
  title?: string;
  type?: "col" | "bar" | "line";
  series: { name: string; points: [string, number][] }[];
  relationship?: string;
}
export const nativeChart = ({
  relationship = "rIdChart1",
  title,
}: Pick<ChartSpec, "relationship" | "title">) =>
  `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0">${extent(15.9, 7.4)}${docPr("Chart 1", undefined, title)}<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart r:id="${relationship}"/></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
export function chartPartXml({
  title,
  type = "col",
  series,
}: ChartSpec): string {
  const kind = type === "line" ? "lineChart" : "barChart";
  return `<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><c:chart>${
    title
      ? `<c:title><c:tx><c:rich><a:p><a:r><a:t>${escapeXml(title)}</a:t></a:r></a:p></c:rich></c:tx></c:title><c:autoTitleDeleted c:val="0"/>`
      : ""
  }<c:plotArea><c:${kind}>${kind === "barChart" ? `<c:barDir val="${type}"/>` : ""}${series
    .map(
      (s, k) =>
        `<c:ser><c:idx val="${k}"/><c:tx><c:strRef><c:f>S!$B$1</c:f><c:strCache><c:ptCount val="1"/><c:pt idx="0"><c:v>${escapeXml(s.name)}</c:v></c:pt></c:strCache></c:strRef></c:tx><c:cat><c:strRef><c:f>S!$A$2</c:f><c:strCache><c:ptCount val="${s.points.length}"/>${s.points
          .map(
            ([label], i) =>
              `<c:pt idx="${i}"><c:v>${escapeXml(label)}</c:v></c:pt>`,
          )
          .join(
            "",
          )}</c:strCache></c:strRef></c:cat><c:val><c:numRef><c:f>S!$B$2</c:f><c:numCache><c:formatCode>General</c:formatCode><c:ptCount val="${s.points.length}"/>${s.points
          .map(([, value], i) => `<c:pt idx="${i}"><c:v>${value}</c:v></c:pt>`)
          .join("")}</c:numCache></c:numRef></c:val></c:ser>`,
    )
    .join("")}</c:${kind}></c:plotArea></c:chart></c:chartSpace>`;
}
export const textBox = (text: string) =>
  `<w:r><w:drawing><wp:anchor distT="0" distB="0" distL="114300" distR="114300" simplePos="0" relativeHeight="3" behindDoc="0" locked="0" layoutInCell="1" allowOverlap="1"><wp:simplePos x="0" y="0"/><wp:positionH relativeFrom="column"><wp:posOffset>0</wp:posOffset></wp:positionH><wp:positionV relativeFrom="paragraph"><wp:posOffset>0</wp:posOffset></wp:positionV>${extent(6, 2)}<wp:wrapSquare wrapText="bothSides"/>${docPr("Text Box 1")}<a:graphic><a:graphicData uri="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"><wps:wsp><wps:cNvSpPr txBox="1"/><wps:spPr><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></wps:spPr><wps:txbx><w:txbxContent>${para(text)}</w:txbxContent></wps:txbx><wps:bodyPr/></wps:wsp></a:graphicData></a:graphic></wp:anchor></w:drawing></w:r>`;
export const smartArt = () =>
  `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0">${extent(12, 6)}${docPr("Diagram 1")}<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/diagram"><dgm:relIds/></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
export const oleObject = (progId = "Excel.Sheet.12") =>
  `<w:r><w:object><v:shape id="_x0000_i1025" type="#_x0000_t75" style="width:120pt;height:60pt"/><o:OLEObject Type="Embed" ProgID="${escapeXml(progId)}" ShapeID="_x0000_i1025" DrawAspect="Content" ObjectID="_1700000001"/></w:object></w:r>`;
export const lockedControl = (alias: string, text: string) =>
  `<w:sdt><w:sdtPr><w:alias w:val="${escapeXml(alias)}"/><w:tag w:val="locked"/><w:id w:val="4711"/><w:lock w:val="sdtContentLocked"/></w:sdtPr><w:sdtContent>${para(text)}</w:sdtContent></w:sdt>`;
/** A paragraph that ends a section, with the section's own header and footer references. */
export const sectionBreak = (
  text: string,
  {
    header,
    footer,
    first,
  }: { header?: string; footer?: string; first?: string } = {},
) =>
  para(
    text,
    `<w:sectPr>${header ? `<w:headerReference w:type="default" r:id="${header}"/>` : ""}${first ? `<w:headerReference w:type="first" r:id="${first}"/>` : ""}${footer ? `<w:footerReference w:type="default" r:id="${footer}"/>` : ""}<w:pgSz w:w="11906" w:h="16838"/>${first ? "<w:titlePg/>" : ""}</w:sectPr>`,
  );
export const tocField = (entries: string[]) => {
  const entry = (text: string, page: number) =>
    `${run(text)}<w:r><w:tab/></w:r>${complexField(`PAGEREF _Toc${page} \\h`, String(page))}`;
  return entries
    .map((text, k) =>
      p(
        `${k === 0 ? `<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> TOC \\o "1-3" \\h \\z \\u </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r>` : ""}${entry(text, k + 2)}${k === entries.length - 1 ? `<w:r><w:fldChar w:fldCharType="end"/></w:r>` : ""}`,
        `<w:pStyle w:val="TOC1"/>`,
      ),
    )
    .join("");
};

export interface PartsPackage {
  body: string;
  /** Body section properties: its header and footer references. */
  finalSection?: string;
  headers?: Record<string, string>;
  footers?: Record<string, string>;
  footnotes?: Record<number, string>;
  endnotes?: Record<number, string>;
  /** Relationship id → a chart built from its spec, or a chart part's own XML. */
  charts?: Record<string, ChartSpec | string>;
  /** Charts whose workbook is a file outside the document (a linked chart). */
  linkedCharts?: string[];
  images?: string[];
  lang?: string;
  numbering?: string;
  evenAndOddHeaders?: boolean;
  /** More settings, such as footnotePr or endnotePr. */
  settings?: string;
}

const part = (name: string, contentType: string, xml: string) =>
  `<pkg:part pkg:name="${name}" pkg:contentType="${contentType}"><pkg:xmlData>${xml}</pkg:xmlData></pkg:part>`;
const binary = (name: string, contentType: string, data: string) =>
  `<pkg:part pkg:name="${name}" pkg:contentType="${contentType}"><pkg:binaryData>${data}</pkg:binaryData></pkg:part>`;
const relationships = (entries: [string, string, string][]) =>
  `<Relationships xmlns="${REL}">${entries
    .map(
      ([id, type, target]) =>
        `<Relationship Id="${id}" Type="${R}/${type}" Target="${target}"/>`,
    )
    .join("")}</Relationships>`;
const notes = (kind: "footnote" | "endnote", entries: Record<number, string>) =>
  `<w:${kind}s ${NS}><w:${kind} w:type="separator" w:id="-1"><w:p><w:r><w:separator/></w:r></w:p></w:${kind}><w:${kind} w:type="continuationSeparator" w:id="0"><w:p><w:r><w:continuationSeparator/></w:r></w:p></w:${kind}>${Object.entries(
    entries,
  )
    .map(
      ([id, text]) =>
        `<w:${kind} w:id="${id}"><w:p><w:pPr><w:pStyle w:val="${kind === "footnote" ? "FootnoteText" : "EndnoteText"}"/></w:pPr><w:r><w:rPr><w:rStyle w:val="${kind === "footnote" ? "FootnoteReference" : "EndnoteReference"}"/></w:rPr><w:${kind}Ref/></w:r>${run(` ${text}`)}</w:p></w:${kind}>`,
    )
    .join("")}</w:${kind}s>`;

/** A flat Word package of the body and parts, with every relationship its references need. */
export function partsPackageXml(spec: PartsPackage): string {
  const rels: [string, string, string][] = [
    ["rIdStyles", "styles", "styles.xml"],
    ["rIdSettings", "settings", "settings.xml"],
  ];
  const parts: string[] = [];
  for (const [id, xml] of Object.entries(spec.headers ?? {})) {
    const n = id.replace(/\D/g, "");
    rels.push([id, "header", `header${n}.xml`]);
    parts.push(
      part(
        `/word/header${n}.xml`,
        `${WML}.header+xml`,
        `<w:hdr ${NS}>${xml}</w:hdr>`,
      ),
    );
  }
  for (const [id, xml] of Object.entries(spec.footers ?? {})) {
    const n = id.replace(/\D/g, "");
    rels.push([id, "footer", `footer${n}.xml`]);
    parts.push(
      part(
        `/word/footer${n}.xml`,
        `${WML}.footer+xml`,
        `<w:ftr ${NS}>${xml}</w:ftr>`,
      ),
    );
  }
  if (spec.footnotes) {
    rels.push(["rIdFootnotes", "footnotes", "footnotes.xml"]);
    parts.push(
      part(
        "/word/footnotes.xml",
        `${WML}.footnotes+xml`,
        notes("footnote", spec.footnotes),
      ),
    );
  }
  if (spec.endnotes) {
    rels.push(["rIdEndnotes", "endnotes", "endnotes.xml"]);
    parts.push(
      part(
        "/word/endnotes.xml",
        `${WML}.endnotes+xml`,
        notes("endnote", spec.endnotes),
      ),
    );
  }
  for (const [id, chart] of Object.entries(spec.charts ?? {})) {
    const n = id.replace(/\D/g, "");
    rels.push([id, "chart", `charts/chart${n}.xml`]);
    parts.push(
      part(
        `/word/charts/chart${n}.xml`,
        "application/vnd.openxmlformats-officedocument.drawingml.chart+xml",
        typeof chart === "string" ? chart : chartPartXml(chart),
      ),
    );
    if (spec.linkedCharts?.includes(id))
      parts.push(
        part(
          `/word/charts/_rels/chart${n}.xml.rels`,
          RELS,
          `<Relationships xmlns="${REL}"><Relationship Id="rIdWorkbook" Type="${R}/oleObject" Target="file:///C:/Berichte/Kennzahlen.xlsx" TargetMode="External"/></Relationships>`,
        ),
      );
  }
  for (const id of spec.images ?? ["rIdImg1"]) {
    const n = id.replace(/\D/g, "");
    rels.push([id, "image", `media/image${n}.png`]);
    parts.push(binary(`/word/media/image${n}.png`, "image/png", PNG));
  }
  if (spec.numbering) {
    rels.push(["rIdNumbering", "numbering", "numbering.xml"]);
    parts.push(
      part("/word/numbering.xml", `${WML}.numbering+xml`, spec.numbering),
    );
  }
  const lang = spec.lang ?? "de-DE";
  const styles = `<w:styles ${NS}><w:docDefaults><w:rPrDefault><w:rPr><w:lang w:val="${lang}" w:eastAsia="en-US" w:bidi="ar-SA"/></w:rPr></w:rPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>${[
    1, 2, 3,
  ]
    .map(
      (level) =>
        `<w:style w:type="paragraph" w:styleId="Heading${level}"><w:name w:val="heading ${level}"/><w:basedOn w:val="Normal"/><w:pPr><w:outlineLvl w:val="${level - 1}"/></w:pPr></w:style>`,
    )
    .join(
      "",
    )}<w:style w:type="paragraph" w:styleId="Caption"><w:name w:val="caption"/><w:basedOn w:val="Normal"/></w:style><w:style w:type="paragraph" w:styleId="TOC1"><w:name w:val="toc 1"/><w:basedOn w:val="Normal"/></w:style><w:style w:type="paragraph" w:styleId="ListParagraph"><w:name w:val="List Paragraph"/><w:basedOn w:val="Normal"/></w:style><w:style w:type="paragraph" w:styleId="FootnoteText"><w:name w:val="footnote text"/></w:style><w:style w:type="character" w:styleId="FootnoteReference"><w:name w:val="footnote reference"/></w:style></w:styles>`;
  const settings = `<w:settings ${NS}>${spec.evenAndOddHeaders ? "<w:evenAndOddHeaders/>" : ""}<w:defaultTabStop w:val="708"/>${spec.settings ?? ""}</w:settings>`;
  const document = `<w:document ${NS}><w:body>${spec.body}${spec.finalSection ?? '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/></w:sectPr>'}</w:body></w:document>`;
  return `<pkg:package xmlns:pkg="${PKG}">${[
    part(
      "/_rels/.rels",
      RELS,
      relationships([["rId1", "officeDocument", "word/document.xml"]]),
    ),
    part("/word/document.xml", `${WML}.document.main+xml`, document),
    part("/word/_rels/document.xml.rels", RELS, relationships(rels)),
    part("/word/styles.xml", `${WML}.styles+xml`, styles),
    part("/word/settings.xml", `${WML}.settings+xml`, settings),
    ...parts,
  ].join("")}</pkg:package>`;
}

/** A complete capture of the package, as a Send on Windows or Mac takes it. */
export function partsSnapshot(
  spec: PartsPackage | string,
  tracking = "Off",
  fullDocument = true,
): WordAuthoringSnapshot {
  return captureWordAuthoringSnapshot(
    typeof spec === "string" ? spec : partsPackageXml(spec),
    "doc-parts",
    tracking,
    fullDocument,
  );
}

export const onPlatform = (platform?: string) => {
  const context = (
    globalThis as unknown as { Office: { context: Record<string, unknown> } }
  ).Office.context;
  if (platform) context.diagnostics = { platform };
  else delete context.diagnostics;
};

/** Word's paragraphs as Office.js reads them: text with field results, no field codes or text
 * boxes, headings by built-in style. */
export function paragraphReads(ooxml: string): WordParagraphRead[] {
  const doc = new DOMParser().parseFromString(ooxml, "application/xml");
  const body = doc.getElementsByTagNameNS(W, "body")[0];
  const inBox = (e: Element) => {
    for (let a = e.parentElement; a; a = a.parentElement)
      if (a.localName === "txbxContent") return true;
    return false;
  };
  const text = (e: Element): string => {
    if (e.namespaceURI === W) {
      if (
        ["instrText", "rPr", "pPr", "del", "txbxContent"].includes(e.localName)
      )
        return "";
      if (e.localName === "t") return e.textContent ?? "";
      if (e.localName === "tab") return "\t";
    }
    return Array.from(e.children).map(text).join("");
  };
  return Array.from(body.getElementsByTagNameNS(W, "p"))
    .filter((e) => !inBox(e))
    .map((e, k) => {
      const style =
        e.getElementsByTagNameNS(W, "pStyle")[0]?.getAttributeNS(W, "val") ??
        "";
      return {
        ordinal: k + 1,
        text: text(e),
        uniqueLocalId: `p${k + 1}`,
        styleBuiltIn: /^Heading[1-9]$/.test(style) ? style : "Normal",
        outlineLevel: 10,
      };
    });
}

/** A short fictive report with one of each part, two sections and different headers. */
export const partsReport: PartsPackage = {
  body: [
    headingP("1 Überblick"),
    p(
      `${run("Der Umsatz stieg im dritten Quartal auf ")}${complexField("REF _Ref1 \\h", "84,2")}${run(" Mio. EUR (Vj. 79,9 Mio. EUR).")}${footnoteRef(1)}`,
    ),
    p(
      `${run("Tabelle ")}${complexField("SEQ Tabelle \\* ARABIC", "1")}${run(" zeigt die Segmente; Segment 1 wächst.")}`,
    ),
    p(
      inlinePicture({
        descr: "Säulendiagramm Umsatz je Quartal 2026",
        widthCm: 15.9,
        heightCm: 7.4,
      }),
    ),
    p(floatingPicture({ descr: "Firmenlogo" })),
    p(nativeChart({ title: "Umsatz je Quartal" })),
    p(
      `${textBox("Kernaussage: die Auslastung bleibt hoch.")}${run("Lage im Überblick.")}`,
    ),
    p(smartArt()),
    p(oleObject()),
    lockedControl("Vertragsnummer", "V-2026-0042"),
    p(`${run("Siehe die Endnote")}${endnoteRef(1)}`),
    tocField(["1 Überblick", "2 Segmente", "3 Ausblick"]),
    sectionBreak("Ende des ersten Teils.", {
      header: "rIdHeader1",
      footer: "rIdFooter1",
    }),
    para("Zweiter Teil."),
  ].join(""),
  finalSection:
    '<w:sectPr><w:headerReference w:type="default" r:id="rIdHeader2"/><w:pgSz w:w="11906" w:h="16838"/></w:sectPr>',
  headers: {
    rIdHeader1: para("Brendholm Logistik GmbH · Quartalsbericht Q3 2026"),
    rIdHeader2: para("Anhang"),
  },
  footers: {
    rIdFooter1: p(`${run("Seite ")}${simpleField("PAGE", "3")}`),
  },
  footnotes: {
    1: "Ohne die im Juli übernommene Velstra Kühllogistik; einschließlich betrug der Umsatz 86,0 Mio. EUR.",
  },
  endnotes: { 1: "Alle Werte sind ungeprüft." },
  charts: {
    rIdChart1: {
      title: "Umsatz je Quartal",
      series: [
        {
          name: "Umsatz",
          points: [
            ["Q1", 78.1],
            ["Q2", 80.4],
            ["Q3", 84.2],
          ],
        },
      ],
    },
  },
};

/** A body of long paragraphs, every third with a cross-reference and a footnote: about 400 of
 * them come just under the complete read's limits. */
export function noteHeavyPackageXml(paragraphs: number): string {
  const body: string[] = [];
  const footnotes: Record<number, string> = {};
  for (let k = 0; k < paragraphs; k++) {
    const text = `Absatz ${k}: Der Umsatz der Gesellschaft stieg im Berichtszeitraum deutlich, getragen von der Region Nord und höheren Preisen im Transportgeschäft, während die Kosten moderat zunahmen und die Marge sich verbesserte.`;
    if (k % 3) {
      body.push(p(run(text)));
      continue;
    }
    const n = k / 3 + 1;
    footnotes[n] =
      `Fußnote ${n}: ohne Sondereffekte aus der Übernahme; einschließlich betrug der Wert 90,0 Mio. EUR.`;
    body.push(
      p(
        `${run(text)}${complexField(`REF _Ref${k} \\h`, `${k}.1`)}${footnoteRef(n)}`,
      ),
    );
  }
  return partsPackageXml({ body: body.join(""), footnotes });
}

// ----------------------------------------------------------------------------- fictive reports

const WORDS = {
  de: "Umsatz Kunden Lager Standort Bericht Entwicklung Quartal Ergebnis Logistik Transport Planung Kosten Auslastung Vertrieb Region Prognose Strategie Investition Personal Qualität Lieferung Netzwerk Flotte Kapazität Bestand Auftrag Marge Wachstum Projekt Steuerung".split(
    " ",
  ),
  en: "revenue customers warehouse site report development quarter result logistics transport planning costs utilisation sales region forecast strategy investment staff quality delivery network fleet capacity stock order margin growth programme organisation".split(
    " ",
  ),
};
const GLUE = {
  de: "der die das und im mit für bei nach von auf aus dem den".split(" "),
  en: "the and in with for at after of on from to by".split(" "),
};

/** The same text for the same seed: a linear congruential generator. */
function seeded(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

function sentence(next: () => number, lang: "de" | "en", words: number) {
  const out: string[] = [];
  for (let k = 0; k < words; k++) {
    const pool = k % 3 === 1 ? GLUE[lang] : WORDS[lang];
    out.push(pool[Math.floor(next() * pool.length)]);
  }
  const text = out.join(" ");
  return `${text[0].toUpperCase()}${text.slice(1)}.`;
}

export interface FictiveReport {
  ooxml: string;
  paragraphs: WordParagraphRead[];
}

/**
 * A deterministic fictive quarterly report of about `pages` pages (about 400 words a page):
 * a table of contents, numbered chapters, tables, footnotes, REF and SEQ fields, captioned
 * pictures, one native chart, one text box, two sections with different headers, and a footer
 * with page fields.
 */
export function fictiveReportPackageXml({
  pages,
  lang,
}: {
  pages: 12 | 40;
  lang: "de" | "en";
}): FictiveReport {
  const next = seeded(pages * 7 + (lang === "de" ? 1 : 2));
  const de = lang === "de";
  const chapters = Math.max(4, Math.round(pages / 2));
  const body: string[] = [];
  const footnotes: Record<number, string> = {};
  let footnote = 0;
  let figure = 0;
  let table = 0;
  body.push(
    para(
      de ? "Quartalsbericht Q3 2026" : "Quarterly report Q3 2026",
      '<w:pStyle w:val="Title"/>',
    ),
    para(
      de
        ? "Brendholm Logistik GmbH (nachfolgend „Gesellschaft“) berichtet über das dritte Quartal; der Stichtag ist der 30.09.2026."
        : 'Brendholm Logistics Ltd (the "Company") reports on the third quarter; the reporting date is 30 September 2026.',
    ),
    headingP(de ? "Inhalt" : "Contents"),
    tocField(
      Array.from(
        { length: chapters },
        (_, k) => `${k + 1} ${de ? "Kapitel" : "Chapter"} ${k + 1}`,
      ),
    ),
  );
  const half = Math.ceil(chapters / 2);
  for (let c = 1; c <= chapters; c++) {
    body.push(headingP(`${c} ${de ? "Kapitel" : "Chapter"} ${c}`, 1));
    for (let s = 1; s <= 2; s++) {
      body.push(
        headingP(`${c}.${s} ${de ? "Abschnitt" : "Section"} ${c}.${s}`, 2),
      );
      for (let k = 0; k < 6; k++) {
        const text = [0, 1, 2, 3]
          .map(() => sentence(next, lang, 10 + Math.floor(next() * 12)))
          .join(" ");
        const amount = de
          ? ` Der Umsatz stieg auf ${80 + c},${s} Mio. EUR (Vj. ${70 + c},${k + 1} Mio. EUR), die Marge auf ${5 + k},${c % 10} %.`
          : ` Revenue rose to EUR ${80 + c}.${s} million (prior year EUR ${70 + c}.${k + 1} million), the margin to ${5 + k}.${c % 10}%.`;
        if (k === 1 && (c + s) % 2 === 0) {
          footnote++;
          footnotes[footnote] = de
            ? `Ohne die im Juli übernommene Velstra Kühllogistik; einschließlich betrug der Wert ${90 + c},0 Mio. EUR. ${sentence(next, lang, 18)}`
            : `Excluding Velstra Cold Chain, acquired in July; including it the figure was EUR ${90 + c}.0 million. ${sentence(next, lang, 18)}`;
          body.push(p(`${run(text + amount)}${footnoteRef(footnote)}`));
        } else if (k === 2 && s === 1) {
          body.push(
            p(
              `${run(de ? "Wie in Abschnitt " : "As shown in section ")}${complexField(`REF _Ref${c} \\h`, `${c}.1`)}${run(de ? " gezeigt, " : ", ")}${run(text)}`,
            ),
          );
        } else body.push(para(text + amount));
      }
      if (s === 1 && c % 3 === 0) {
        table++;
        body.push(
          p(
            `${run(de ? "Tabelle " : "Table ")}${complexField(`SEQ ${de ? "Tabelle" : "Table"} \\* ARABIC`, String(table))}${run(de ? ": Segmente" : ": Segments")}`,
            '<w:pStyle w:val="Caption"/>',
          ),
          `<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/></w:tblPr><w:tblGrid><w:gridCol w:w="3000"/><w:gridCol w:w="3000"/></w:tblGrid>${[
            [de ? "Segment" : "Segment", de ? "Umsatz" : "Revenue"],
            ["Nord", de ? `${30 + c},4 Mio. EUR` : `EUR ${30 + c}.4 million`],
            ["Süd", de ? `${20 + c},1 Mio. EUR` : `EUR ${20 + c}.1 million`],
          ]
            .map(
              (row) =>
                `<w:tr>${row.map((cell) => `<w:tc><w:tcPr><w:tcW w:w="3000" w:type="dxa"/></w:tcPr>${para(cell)}</w:tc>`).join("")}</w:tr>`,
            )
            .join("")}</w:tbl>`,
        );
      }
      if (s === 2 && c % 2 === 0) {
        figure++;
        body.push(
          p(
            inlinePicture({
              widthCm: 15.9,
              heightCm: 7.4,
              descr: de
                ? `Säulendiagramm Umsatz je Quartal 2026: 78,1; 80,4; ${80 + c},2`
                : `Column chart of revenue by quarter 2026: 78.1; 80.4; ${80 + c}.2`,
            }),
          ),
          p(
            `${run(de ? "Abbildung " : "Figure ")}${complexField(`SEQ ${de ? "Abbildung" : "Figure"} \\* ARABIC`, String(figure))}${run(de ? ": Umsatz je Quartal" : ": Revenue by quarter")}`,
            '<w:pStyle w:val="Caption"/>',
          ),
        );
      }
    }
    if (c === 2)
      body.push(
        p(
          nativeChart({
            title: de ? "Umsatz je Quartal" : "Revenue by quarter",
          }),
        ),
        p(
          `${textBox(de ? "Kernaussage: Die Auslastung bleibt hoch." : "Key point: utilisation stays high.")}${run(de ? "Die Lage im Überblick." : "The position at a glance.")}`,
        ),
        ...[1, 2, 3].map((k) =>
          para(
            de
              ? `Punkt ${k}: ${sentence(next, lang, 6).slice(0, -1)}`
              : `Point ${k}: ${sentence(next, lang, 6).slice(0, -1)}`,
            '<w:pStyle w:val="ListParagraph"/><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr>',
          ),
        ),
      );
    if (c === half)
      body.push(
        sectionBreak(de ? "Ende des ersten Teils." : "End of the first part.", {
          header: "rIdHeader1",
          footer: "rIdFooter1",
        }),
      );
  }
  const numbering = `<w:numbering ${NS}><w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="–"/></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>`;
  const ooxml = partsPackageXml({
    body: body.join(""),
    finalSection:
      '<w:sectPr><w:headerReference w:type="default" r:id="rIdHeader2"/><w:pgSz w:w="11906" w:h="16838"/></w:sectPr>',
    headers: {
      rIdHeader1: para(
        de
          ? "Brendholm Logistik GmbH · Quartalsbericht Q3 2026"
          : "Brendholm Logistics Ltd · Quarterly report Q3 2026",
      ),
      rIdHeader2: para(de ? "Anhang" : "Appendix"),
    },
    footers: {
      rIdFooter1: p(
        `${run(de ? "Vertraulich · Seite " : "Confidential · Page ")}${complexField("PAGE", "1")}${run(de ? " von " : " of ")}${complexField("NUMPAGES", "12")}`,
      ),
    },
    footnotes,
    charts: {
      rIdChart1: {
        title: de ? "Umsatz je Quartal" : "Revenue by quarter",
        series: [
          {
            name: de ? "Umsatz" : "Revenue",
            points: [
              ["Q1", 78.1],
              ["Q2", 80.4],
              ["Q3", 84.2],
            ],
          },
        ],
      },
    },
    lang: de ? "de-DE" : "en-GB",
    numbering,
  });
  return { ooxml, paragraphs: paragraphReads(ooxml) };
}
