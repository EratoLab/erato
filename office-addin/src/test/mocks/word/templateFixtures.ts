/** Fictive Word templates and blank documents for the apply-template step (plan rev. 2). Every
 * name and value is made up. */
import { wordDocumentOoxmlToFile } from "../../../word/utils/wordDocumentPackage";
import { readWordPackage } from "../../../word/utils/wordDocumentPackageCodec";

import type { WordDocumentParts } from "../../../word/utils/wordDocumentPackageCodec";

export const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
export const R =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PKG = "http://schemas.microsoft.com/office/2006/xmlPackage";
const REL = "http://schemas.openxmlformats.org/package/2006/relationships";
export const A = "http://schemas.openxmlformats.org/drawingml/2006/main";
const RELS = "application/vnd.openxmlformats-package.relationships+xml";
export const DOC_MAIN =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml";
export const TEMPLATE_MAIN =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.template.main+xml";
const WML = "application/vnd.openxmlformats-officedocument.wordprocessingml";

export type Part = [name: string, type: string, body: string, binary?: boolean];

const rels = (
  ...items: [id: string, type: string, target: string, external?: boolean][]
) =>
  `<Relationships xmlns="${REL}">${items
    .map(
      ([id, type, target, external]) =>
        `<Relationship Id="${id}" Type="${type.includes("/") ? type : `${R}/${type}`}" Target="${target}"${external ? ' TargetMode="External"' : ""}/>`,
    )
    .join("")}</Relationships>`;

export function pack(parts: Part[]): WordDocumentParts {
  const flat = `<pkg:package xmlns:pkg="${PKG}">${parts
    .map(
      ([name, type, body, binary]) =>
        `<pkg:part pkg:name="${name}" pkg:contentType="${type}"><pkg:${binary ? "binaryData" : "xmlData"}>${body}</pkg:${binary ? "binaryData" : "xmlData"}></pkg:part>`,
    )
    .join("")}</pkg:package>`;
  return readWordPackage(wordDocumentOoxmlToFile(flat));
}

export const bytesOf = (parts: Part[]) =>
  wordDocumentOoxmlToFile(
    `<pkg:package xmlns:pkg="${PKG}">${parts
      .map(
        ([name, type, body, binary]) =>
          `<pkg:part pkg:name="${name}" pkg:contentType="${type}"><pkg:${binary ? "binaryData" : "xmlData"}>${body}</pkg:${binary ? "binaryData" : "xmlData"}></pkg:part>`,
      )
      .join("")}</pkg:package>`,
  );

const style = (id: string, name: string, font: string, type = "paragraph") =>
  `<w:style w:type="${type}" w:styleId="${id}"><w:name w:val="${name}"/><w:rPr><w:rFonts w:ascii="${font}"/></w:rPr></w:style>`;

export function liveBlank({
  body = "<w:p/>",
  header,
  comments,
}: { body?: string; header?: string; comments?: string } = {}): Part[] {
  return [
    [
      "/_rels/.rels",
      RELS,
      rels(
        ["rDoc", `${R}/officeDocument`, "word/document.xml"],
        ["rCore", `${REL}/metadata/core-properties`, "docProps/core.xml"],
      ),
    ],
    [
      "/docProps/core.xml",
      "application/vnd.openxmlformats-package.core-properties+xml",
      `<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:creator>Fictive Author</dc:creator></cp:coreProperties>`,
    ],
    [
      "/word/document.xml",
      DOC_MAIN,
      `<w:document xmlns:w="${W}" xmlns:r="${R}"><w:body>${body}<w:sectPr>${header ? '<w:headerReference w:type="default" r:id="rHdr"/>' : ""}<w:pgSz w:w="12240" w:h="15840"/></w:sectPr></w:body></w:document>`,
    ],
    [
      "/word/_rels/document.xml.rels",
      RELS,
      rels(
        ["rStyles", "styles", "styles.xml"],
        ["rSettings", "settings", "settings.xml"],
        ...(header
          ? [["rHdr", "header", "header1.xml"] as [string, string, string]]
          : []),
        ...(comments
          ? [["rCom", "comments", "comments.xml"] as [string, string, string]]
          : []),
      ),
    ],
    [
      "/word/styles.xml",
      `${WML}.styles+xml`,
      `<w:styles xmlns:w="${W}"><w:docDefaults><w:rPrDefault><w:rPr><w:sz w:val="22"/><w:lang w:val="en-US"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="160"/></w:pPr></w:pPrDefault></w:docDefaults><w:latentStyles w:defQFormat="0" w:count="376"/>${style("Normal", "Normal", "Calibri")}${style("Heading1", "heading 1", "Calibri Light")}</w:styles>`,
    ],
    [
      "/word/settings.xml",
      `${WML}.settings+xml`,
      `<w:settings xmlns:w="${W}"><w:zoom w:percent="100"/><w:defaultTabStop w:val="720"/><w:clickAndTypeStyle w:val="Normal"/><w:compat><w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/></w:compat></w:settings>`,
    ],
    ...(header
      ? [
          [
            "/word/header1.xml",
            `${WML}.header+xml`,
            `<w:hdr xmlns:w="${W}">${header}</w:hdr>`,
          ] as Part,
        ]
      : []),
    ...(comments
      ? [
          [
            "/word/comments.xml",
            `${WML}.comments+xml`,
            `<w:comments xmlns:w="${W}">${comments}</w:comments>`,
          ] as Part,
        ]
      : []),
  ];
}

export const PAGE_FIELD =
  '<w:p><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText> PA</w:instrText></w:r><w:r><w:instrText>GE \\* MERGEFORMAT </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>1</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r></w:p>';

export function fictiveTemplate({
  mainType = TEMPLATE_MAIN,
  header = `${PAGE_FIELD}<w:p><w:r><w:drawing><a:blip xmlns:a="${A}" r:embed="rLogo"/></w:drawing></w:r></w:p>`,
  headerRels = [["rLogo", "image", "media/logo.png"]] as [
    string,
    string,
    string,
    boolean?,
  ][],
  footer = `<w:p><w:fldSimple w:instr=" NUMPAGES "><w:r><w:t>2</w:t></w:r></w:fldSimple></w:p>`,
  styles = true,
  extra = [] as Part[],
} = {}): Part[] {
  return [
    [
      "/_rels/.rels",
      RELS,
      rels(
        ["rDoc", `${R}/officeDocument`, "word/document.xml"],
        ["rCore", `${REL}/metadata/core-properties`, "docProps/core.xml"],
        ["rThumb", `${REL}/metadata/thumbnail`, "docProps/thumbnail.jpeg"],
      ),
    ],
    [
      "/docProps/core.xml",
      "application/vnd.openxmlformats-package.core-properties+xml",
      `<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:creator>Template Maker</dc:creator></cp:coreProperties>`,
    ],
    ["/docProps/thumbnail.jpeg", "image/jpeg", "AQID", true],
    [
      "/word/document.xml",
      mainType,
      `<w:document xmlns:w="${W}" xmlns:r="${R}"><w:body><w:p><w:r><w:t>Sample text of the template</w:t></w:r></w:p><w:p><w:pPr><w:sectPr><w:headerReference w:type="default" r:id="rHdr"/><w:titlePg/></w:sectPr></w:pPr></w:p><w:p><w:r><w:drawing><a:blip xmlns:a="${A}" r:embed="rSample"/></w:drawing></w:r></w:p><w:sectPr><w:footerReference w:type="default" r:id="rFtr"/><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1417" w:right="1417" w:bottom="1134" w:left="1417"/></w:sectPr></w:body></w:document>`,
    ],
    [
      "/word/_rels/document.xml.rels",
      RELS,
      rels(
        ...((styles ? [["rStyles", "styles", "styles.xml"]] : []) as [
          string,
          string,
          string,
        ][]),
        ["rSettings", "settings", "settings.xml"],
        ["rTheme", "theme", "theme/theme1.xml"],
        ["rNum", "numbering", "numbering.xml"],
        ["rHdr", "header", "header1.xml"],
        ["rFtr", "footer", "footer1.xml"],
        ["rSample", "image", "media/sample.png"],
        ["rGloss", "glossaryDocument", "glossary/document.xml"],
        ["rCx", "customXml", "../customXml/item1.xml"],
      ),
    ],
    ...((styles
      ? [
          [
            "/word/styles.xml",
            `${WML}.styles+xml`,
            `<w:styles xmlns:w="${W}"><w:docDefaults><w:rPrDefault><w:rPr><w:kern w:val="2"/><w:sz w:val="21"/><w:lang w:val="nb-NO"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="120"/></w:pPr></w:pPrDefault></w:docDefaults><w:latentStyles w:defQFormat="0" w:count="376"><w:lsdException w:name="Subtle Emphasis" w:semiHidden="1"/></w:latentStyles>${style("Normal", "Normal", "Fictive Serif")}${style("berschrift1", "heading 1", "Fictive Serif")}${style("Titel", "Title", "Fictive Serif")}${style("Aufzhlungszeichen", "List Bullet", "Fictive Serif")}${style("Fliesstext", "Fliesstext", "Fictive Serif")}${style("TableGrid", "Table Grid", "Fictive Serif", "table")}</w:styles>`,
          ],
        ]
      : []) as Part[]),
    [
      "/word/settings.xml",
      `${WML}.settings+xml`,
      `<w:settings xmlns:w="${W}"><w:defaultTabStop w:val="709"/><w:defaultTableStyle w:val="TableGrid"/><w:evenAndOddHeaders/><w:compat><w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="14"/></w:compat></w:settings>`,
    ],
    [
      "/word/theme/theme1.xml",
      "application/vnd.openxmlformats-officedocument.theme+xml",
      `<a:theme xmlns:a="${A}" name="Fictive Theme"><a:themeElements><a:fontScheme name="Fictive"><a:majorFont><a:latin typeface="Fictive Serif"/></a:majorFont><a:minorFont><a:latin typeface="Fictive Sans"/></a:minorFont></a:fontScheme></a:themeElements></a:theme>`,
    ],
    [
      "/word/numbering.xml",
      `${WML}.numbering+xml`,
      `<w:numbering xmlns:w="${W}"><w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:numFmt w:val="bullet"/></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>`,
    ],
    [
      "/word/header1.xml",
      `${WML}.header+xml`,
      `<w:hdr xmlns:w="${W}" xmlns:r="${R}">${header}</w:hdr>`,
    ],
    ["/word/_rels/header1.xml.rels", RELS, rels(...headerRels)],
    [
      "/word/footer1.xml",
      `${WML}.footer+xml`,
      `<w:ftr xmlns:w="${W}">${footer}</w:ftr>`,
    ],
    ["/word/media/logo.png", "image/png", "AQIDBA==", true],
    ["/word/media/sample.png", "image/png", "BQYHCA==", true],
    [
      "/word/glossary/document.xml",
      `${WML}.document.glossary+xml`,
      `<w:glossaryDocument xmlns:w="${W}"><w:docParts/></w:glossaryDocument>`,
    ],
    ["/customXml/item1.xml", "application/xml", `<fictive/>`],
    ...extra,
  ];
}
