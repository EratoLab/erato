import { writeOfficeZip } from "../../../utils/officeZipWriter";

/**
 * A fictive deck as PowerPoint saves one, with everything a template copy must leave behind:
 * slides with body text, notes and comments, a second master, document properties with an author,
 * a sensitivity label, custom XML, a thumbnail, embedded fonts, sections, tags, an embedded object
 * and pictures of several sizes and formats.
 */
const NS = {
  p: "http://schemas.openxmlformats.org/presentationml/2006/main",
  a: "http://schemas.openxmlformats.org/drawingml/2006/main",
  r: "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
  mc: "http://schemas.openxmlformats.org/markup-compatibility/2006",
};
const ROOT = `xmlns:a="${NS.a}" xmlns:r="${NS.r}" xmlns:p="${NS.p}"`;
const REL = NS.r;
const EMU = 12700;
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

export const SECRET_TEXTS = [
  "Fictive revenue plan 2027",
  "Speaker note: mention the fictive merger",
  "Erika Fictive",
  "Fictive Holding AG",
  "Fictive comment from a reviewer",
  "Internal fictive label",
];

const noise = (length: number, seed = 7) => {
  const out = new Uint8Array(length);
  for (let i = 0; i < length; i++) {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
    out[i] = seed >>> 24;
  }
  return out;
};
const pngHeader = (body: Uint8Array) => {
  const out = new Uint8Array(body.length + 8);
  out.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  out.set(body, 8);
  return out;
};

const box = (x: number, y: number, w: number, h: number) =>
  `<a:xfrm><a:off x="${x * EMU}" y="${y * EMU}"/><a:ext cx="${w * EMU}" cy="${h * EMU}"/></a:xfrm>`;

const body = (text: string) =>
  `<p:txBody><a:bodyPr/><a:lstStyle/>${text
    .split("\n")
    .map(
      (line) =>
        `<a:p><a:pPr algn="l"/>${line ? `<a:r><a:rPr lang="en-US" sz="1000"/><a:t>${line}</a:t></a:r>` : ""}</a:p>`,
    )
    .join("")}</p:txBody>`;

export const placeholder = (
  id: number,
  name: string,
  type: string | null,
  idx: number | null,
  geometry: [number, number, number, number] | null,
  text = "",
) =>
  `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${name}"/><p:cNvSpPr/><p:nvPr><p:ph${type ? ` type="${type}"` : ""}${idx === null ? "" : ` idx="${idx}"`}/></p:nvPr></p:nvSpPr><p:spPr>${geometry ? box(...geometry) : ""}</p:spPr>${body(text)}</p:sp>`;

const picture = (
  id: number,
  name: string,
  relId: string,
  geometry: [number, number, number, number],
) =>
  `<p:pic><p:nvPicPr><p:cNvPr id="${id}" name="${name}"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="${relId}"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr>${box(...geometry)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`;

const tree = (shapes: string[]) =>
  `<p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>${shapes.join("")}</p:spTree>`;

const rels = (items: [string, string, string, boolean?][]) =>
  `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${items
    .map(
      ([id, type, target, external]) =>
        `<Relationship Id="${id}" Type="${type.startsWith("http") ? type : `${REL}/${type}`}" Target="${target}"${external ? ' TargetMode="External"' : ""}/>`,
    )
    .join("")}</Relationships>`;

export interface TemplateDeckLayout {
  sldLayoutId: number;
  name: string;
  type?: string;
  shapes: string[];
  /** Extra relationships of the layout part: [id, type, target]. */
  rels?: [string, string, string, boolean?][];
  /** The layout's own <p:hf> element, e.g. `<p:hf ftr="0"/>`. */
  hf?: string;
}

export interface TemplateDeckOptions {
  /** Footer text per slide of the first master, in deck order; null: no footer placeholder. */
  footers?: (string | null)[];
  /** Slides (0-based) whose footer is a date field showing its text. */
  fieldFooters?: number[];
  /** Bytes of the first master's background photo. */
  photoBytes?: number;
  /** Bytes of the EMF logo on the content layout. */
  emfBytes?: number;
  /** The first master's layouts; the default has title, content, chapter, two-column and closing. */
  layouts?: TemplateDeckLayout[];
  /** Layout of each slide by sldLayoutId; the content layout where absent. */
  slideLayouts?: number[];
  /** Slides (0-based) PowerPoint hides (show="0"), such as a template's example slides. */
  hiddenSlides?: number[];
  /** Subtitle text per slide; null or absent: no subtitle placeholder. */
  subtitles?: (string | null)[];
  /** Title text per slide in place of the default one. */
  titles?: string[];
  /** The first master's <p:hf> element; "" for none. */
  masterHf?: string;
}

export const MASTER_1 = 2147483648;
export const MASTER_2 = 2147483660;

export const footerPlaceholder = (id: number, text: string) =>
  placeholder(id, "Footer Placeholder", "ftr", 11, [300, 500, 360, 30], text);

export const DEFAULT_LAYOUTS: TemplateDeckLayout[] = [
  {
    sldLayoutId: 2147483649,
    name: "Title Slide",
    type: "title",
    shapes: [
      placeholder(2, "Title 1", "ctrTitle", null, [80, 120, 800, 160]),
      placeholder(3, "Subtitle 2", "subTitle", 1, [80, 300, 800, 80]),
      footerPlaceholder(4, "Presentation title"),
    ],
  },
  {
    sldLayoutId: 2147483650,
    name: "Title and Content",
    type: "obj",
    shapes: [
      placeholder(2, "Title 1", "title", null, null),
      placeholder(3, "Content Placeholder 2", null, 1, null),
      footerPlaceholder(4, "Presentation title"),
      placeholder(
        5,
        "Slide Number Placeholder 4",
        "sldNum",
        12,
        [880, 500, 60, 30],
      ),
      picture(6, "Logo", "rIdLogo", [880, 20, 60, 40]),
    ],
    rels: [["rIdLogo", "image", "../media/image3.emf"]],
  },
  {
    sldLayoutId: 2147483651,
    name: "Section Header",
    type: "secHead",
    shapes: [
      placeholder(2, "Title 1", "title", null, [80, 200, 800, 120]),
      placeholder(3, "Text Placeholder 2", "body", 1, [80, 330, 800, 60]),
    ],
  },
  {
    sldLayoutId: 2147483652,
    name: "Two Content",
    type: "twoObj",
    shapes: [
      placeholder(2, "Title 1", "title", null, null),
      placeholder(3, "Content Placeholder 2", null, 1, [40, 140, 420, 340]),
      placeholder(4, "Content Placeholder 3", null, 2, [500, 140, 420, 340]),
    ],
  },
  {
    sldLayoutId: 2147483653,
    name: "Closing",
    type: "cust",
    shapes: [placeholder(2, "Title 1", "title", null, [80, 200, 800, 120])],
  },
];

/** The parts of a fictive deck, ready to zip. */
export function templateDeckParts(
  options: TemplateDeckOptions = {},
): Map<string, Uint8Array> {
  const {
    footers = [
      "Fictive board · Q3",
      "Fictive board · Q3",
      "Draft",
      "Fictive board · Q3",
      null,
    ],
    photoBytes = 600 * 1024,
    emfBytes = 40 * 1024,
    layouts = DEFAULT_LAYOUTS,
    masterHf = '<p:hf hdr="0" dt="0"/>',
  } = options;
  const parts = new Map<string, Uint8Array>();
  const text = (name: string, xml: string) =>
    parts.set(
      name,
      new TextEncoder().encode(xml.startsWith("<?xml") ? xml : HEAD + xml),
    );
  const slideCount = footers.length;

  const overrides: [string, string][] = [
    [
      "/ppt/presentation.xml",
      "application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml",
    ],
    [
      "/ppt/slideMasters/slideMaster1.xml",
      "application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml",
    ],
    [
      "/ppt/slideMasters/slideMaster2.xml",
      "application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml",
    ],
    [
      "/ppt/theme/theme1.xml",
      "application/vnd.openxmlformats-officedocument.theme+xml",
    ],
    [
      "/ppt/theme/theme2.xml",
      "application/vnd.openxmlformats-officedocument.theme+xml",
    ],
    [
      "/docProps/core.xml",
      "application/vnd.openxmlformats-package.core-properties+xml",
    ],
  ];
  text(
    "[Content_Types].xml",
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Default Extension="jpeg" ContentType="image/jpeg"/><Default Extension="emf" ContentType="image/x-emf"/><Default Extension="bin" ContentType="application/vnd.openxmlformats-officedocument.oleObject"/><Default Extension="fntdata" ContentType="application/x-fontdata"/>${overrides
      .map(
        ([part, type]) =>
          `<Override PartName="${part}" ContentType="${type}"/>`,
      )
      .join("")}</Types>`,
  );
  text(
    "_rels/.rels",
    rels([
      ["rId1", "officeDocument", "ppt/presentation.xml"],
      [
        "rId2",
        "http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties",
        "docProps/core.xml",
      ],
      ["rId3", "extended-properties", "docProps/app.xml"],
      ["rId4", "custom-properties", "docProps/custom.xml"],
      [
        "rId5",
        "http://schemas.openxmlformats.org/package/2006/relationships/metadata/thumbnail",
        "docProps/thumbnail.jpeg",
      ],
      [
        "rId6",
        "http://schemas.microsoft.com/office/2020/02/relationships/classificationlabels",
        "docMetadata/LabelInfo.xml",
      ],
    ]),
  );
  text(
    "docProps/core.xml",
    `<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${SECRET_TEXTS[0]}</dc:title><dc:creator>${SECRET_TEXTS[2]}</dc:creator></cp:coreProperties>`,
  );
  text(
    "docProps/app.xml",
    `<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Company>${SECRET_TEXTS[3]}</Company></Properties>`,
  );
  text(
    "docProps/custom.xml",
    `<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/custom-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes"><property fmtid="{D5CDD505-2E9C-101B-9397-08002B2CF9AE}" pid="2" name="Classification"><vt:lpwstr>${SECRET_TEXTS[5]}</vt:lpwstr></property></Properties>`,
  );
  parts.set("docProps/thumbnail.jpeg", noise(2000, 3));
  text(
    "docMetadata/LabelInfo.xml",
    `<clbl:labelList xmlns:clbl="http://schemas.microsoft.com/office/2020/mipLabelMetadata"><clbl:label id="{00000000-0000-0000-0000-000000000001}" enabled="1" method="Standard" siteId="{00000000-0000-0000-0000-000000000002}"/></clbl:labelList>`,
  );
  text("customXml/item1.xml", `<fictive>${SECRET_TEXTS[5]}</fictive>`);

  const slideRels = Array.from(
    { length: slideCount },
    (_, i): [string, string, string] => [
      `rId${10 + i}`,
      "slide",
      `slides/slide${i + 1}.xml`,
    ],
  );
  text(
    "ppt/presentation.xml",
    `<p:presentation ${ROOT} saveSubsetFonts="1" embedTrueTypeFonts="1"><p:sldMasterIdLst><p:sldMasterId id="${MASTER_1}" r:id="rId1"/><p:sldMasterId id="${MASTER_2}" r:id="rId2"/></p:sldMasterIdLst><p:notesMasterIdLst><p:notesMasterId r:id="rId3"/></p:notesMasterIdLst><p:sldIdLst>${slideRels
      .map(([id], i) => `<p:sldId id="${256 + i}" r:id="${id}"/>`)
      .join(
        "",
      )}</p:sldIdLst><p:sldSz cx="12192000" cy="6858000"/><p:notesSz cx="6858000" cy="9144000"/><p:embeddedFontLst><p:embeddedFont><p:font typeface="Fictive Sans"/><p:regular r:id="rId8"/></p:embeddedFont></p:embeddedFontLst><p:custShowLst><p:custShow name="Short" id="0"><p:sldLst><p:sld r:id="rId10"/></p:sldLst></p:custShow></p:custShowLst><p:defaultTextStyle><a:lvl1pPr><a:defRPr sz="1800"/></a:lvl1pPr></p:defaultTextStyle><p:extLst><p:ext uri="{521415D9-36F7-43E2-AB2F-B90AF26B5E84}"><p14:sectionLst xmlns:p14="http://schemas.microsoft.com/office/powerpoint/2010/main"><p14:section name="Fictive section" id="{00000000-0000-0000-0000-000000000003}"><p14:sldIdLst><p14:sldId id="256"/></p14:sldIdLst></p14:section></p14:sectionLst></p:ext><p:ext uri="{EFAFB233-063F-42B5-8137-9DF3F51BA10A}"><p15:sldGuideLst xmlns:p15="http://schemas.microsoft.com/office/powerpoint/2012/main"/></p:ext></p:extLst></p:presentation>`,
  );
  text(
    "ppt/_rels/presentation.xml.rels",
    rels([
      ["rId1", "slideMaster", "slideMasters/slideMaster1.xml"],
      ["rId2", "slideMaster", "slideMasters/slideMaster2.xml"],
      ["rId3", "notesMaster", "notesMasters/notesMaster1.xml"],
      ["rId4", "theme", "theme/theme1.xml"],
      ["rId5", "presProps", "presProps.xml"],
      ["rId6", "viewProps", "viewProps.xml"],
      ["rId7", "tableStyles", "tableStyles.xml"],
      ["rId8", "font", "fonts/font1.fntdata"],
      ["rId9", "commentAuthors", "commentAuthors.xml"],
      ["rIdX", "customXml", "../customXml/item1.xml"],
      ...slideRels,
    ]),
  );
  text(
    "ppt/presProps.xml",
    `<p:presentationPr ${ROOT}><p:showPr showNarration="1"/></p:presentationPr>`,
  );
  text("ppt/viewProps.xml", `<p:viewPr ${ROOT}/>`);
  text(
    "ppt/tableStyles.xml",
    `<a:tblStyleLst xmlns:a="${NS.a}" def="{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}"/>`,
  );
  parts.set("ppt/fonts/font1.fntdata", noise(3000, 5));
  text(
    "ppt/commentAuthors.xml",
    `<p:cmAuthorLst ${ROOT}><p:cmAuthor id="1" name="${SECRET_TEXTS[2]}" initials="EF" lastIdx="1" clrIdx="0"/></p:cmAuthorLst>`,
  );
  text(
    "ppt/notesMasters/notesMaster1.xml",
    `<p:notesMaster ${ROOT}><p:cSld>${tree([])}</p:cSld></p:notesMaster>`,
  );

  const theme = (name: string, accent: string) =>
    `<a:theme xmlns:a="${NS.a}" name="${name}"><a:themeElements><a:clrScheme name="${name}"><a:dk1><a:srgbClr val="000000"/></a:dk1><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="1F2A44"/></a:dk2><a:lt2><a:srgbClr val="EEEEEE"/></a:lt2><a:accent1><a:srgbClr val="${accent}"/></a:accent1><a:accent2><a:srgbClr val="ED7D31"/></a:accent2><a:accent3><a:srgbClr val="A5A5A5"/></a:accent3><a:accent4><a:srgbClr val="FFC000"/></a:accent4><a:accent5><a:srgbClr val="5B9BD5"/></a:accent5><a:accent6><a:srgbClr val="70AD47"/></a:accent6><a:hlink><a:srgbClr val="0563C1"/></a:hlink><a:folHlink><a:srgbClr val="954F72"/></a:folHlink></a:clrScheme><a:fontScheme name="${name}"><a:majorFont><a:latin typeface="Arial"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont><a:minorFont><a:latin typeface="Arial"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont></a:fontScheme><a:fmtScheme name="${name}"/></a:themeElements></a:theme>`;
  text("ppt/theme/theme1.xml", theme("Fictive Nordwind", "2E75B6"));
  text("ppt/theme/theme2.xml", theme("Fictive Aurora", "C00000"));

  // Master 1: title, body, footers, a logo, a background photo, an embedded object, tags.
  const ole = `<mc:AlternateContent xmlns:mc="${NS.mc}"><mc:Choice xmlns:v="urn:schemas-microsoft-com:vml" Requires="v"><p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="9" name="Object 8"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="${20 * EMU}" y="${500 * EMU}"/><a:ext cx="${80 * EMU}" cy="${30 * EMU}"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/presentationml/2006/ole"><p:oleObj spid="_x0000_s1026" name="Worksheet" r:id="rIdOle" imgW="1" imgH="1" progId="Excel.Sheet.12"><p:embed/></p:oleObj></a:graphicData></a:graphic></p:graphicFrame></mc:Choice><mc:Fallback><p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="9" name="Object 8"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="${20 * EMU}" y="${500 * EMU}"/><a:ext cx="${80 * EMU}" cy="${30 * EMU}"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/presentationml/2006/ole"><p:oleObj name="Worksheet" r:id="rIdOle" imgW="1" imgH="1" progId="Excel.Sheet.12"><p:embed/><p:pic><p:nvPicPr><p:cNvPr id="0" name=""/><p:cNvPicPr/><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="rIdOlePic"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr>${box(20, 500, 80, 30)}</p:spPr></p:pic></p:oleObj></a:graphicData></a:graphic></p:graphicFrame></mc:Fallback></mc:AlternateContent>`;
  const masterShapes = (footer: string) => [
    picture(7, "Background photo", "rIdPhoto", [0, 0, 960, 540]),
    placeholder(2, "Title Placeholder 1", "title", null, [40, 30, 820, 80]),
    placeholder(3, "Text Placeholder 2", "body", 1, [40, 140, 880, 340]),
    placeholder(
      4,
      "Date Placeholder 3",
      "dt",
      10,
      [40, 500, 200, 30],
      "12/4/2026",
    ),
    footerPlaceholder(5, footer),
    placeholder(
      6,
      "Slide Number Placeholder 5",
      "sldNum",
      12,
      [880, 500, 60, 30],
    ),
    picture(8, "Logo", "rIdLogo", [880, 20, 60, 40]),
    `<p:sp><p:nvSpPr><p:cNvPr id="10" name="Link to slide"><a:hlinkClick r:id="rIdSlideLink" action="ppaction://hlinksldjump"/></p:cNvPr><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr>${box(700, 500, 100, 30)}</p:spPr>${body("Back to start")}</p:sp>`,
    `<p:sp><p:nvSpPr><p:cNvPr id="11" name="Web link"><a:hlinkClick r:id="rIdWeb"/></p:cNvPr><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr>${box(600, 500, 90, 30)}</p:spPr>${body("example.org")}</p:sp>`,
    ole,
  ];
  const layoutList = (ids: number[]) =>
    `<p:sldLayoutIdLst>${ids
      .map((id, i) => `<p:sldLayoutId id="${id}" r:id="rIdL${i + 1}"/>`)
      .join("")}</p:sldLayoutIdLst>`;
  text(
    "ppt/slideMasters/slideMaster1.xml",
    `<p:sldMaster ${ROOT}><p:cSld><p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg>${tree(masterShapes("Presentation title"))}<p:custDataLst><p:tags r:id="rIdTags"/></p:custDataLst></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>${layoutList(layouts.map((l) => l.sldLayoutId))}${masterHf}</p:sldMaster>`,
  );
  text(
    "ppt/slideMasters/_rels/slideMaster1.xml.rels",
    rels([
      ...layouts.map((_, i): [string, string, string] => [
        `rIdL${i + 1}`,
        "slideLayout",
        `../slideLayouts/slideLayout${i + 1}.xml`,
      ]),
      ["rIdTheme", "theme", "../theme/theme1.xml"],
      ["rIdPhoto", "image", "../media/image2.jpeg"],
      ["rIdLogo", "image", "../media/image1.png"],
      ["rIdOle", "oleObject", "../embeddings/oleObject1.bin"],
      ["rIdOlePic", "image", "../media/image4.emf"],
      ["rIdVml", "vmlDrawing", "../drawings/vmlDrawing1.vml"],
      ["rIdTags", "tags", "../tags/tag1.xml"],
      ["rIdSlideLink", "slide", "../slides/slide1.xml"],
      ["rIdWeb", "hyperlink", "https://example.org/", true],
    ]),
  );
  parts.set("ppt/media/image1.png", pngHeader(noise(8 * 1024, 9)));
  parts.set("ppt/media/image2.jpeg", noise(photoBytes, 13));
  parts.set("ppt/media/image3.emf", noise(emfBytes, 17));
  parts.set("ppt/media/image4.emf", noise(6 * 1024, 19));
  parts.set("ppt/embeddings/oleObject1.bin", noise(4000, 23));
  text("ppt/drawings/vmlDrawing1.vml", `<xml/>`);
  text(
    "ppt/tags/tag1.xml",
    `<p:tagLst ${ROOT}><p:tag name="FICTIVE" val="${SECRET_TEXTS[5]}"/></p:tagLst>`,
  );

  layouts.forEach((layout, i) => {
    text(
      `ppt/slideLayouts/slideLayout${i + 1}.xml`,
      `<p:sldLayout ${ROOT}${layout.type ? ` type="${layout.type}"` : ""} preserve="1"><p:cSld name="${layout.name}">${tree(layout.shapes)}</p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>${layout.hf ?? ""}</p:sldLayout>`,
    );
    text(
      `ppt/slideLayouts/_rels/slideLayout${i + 1}.xml.rels`,
      rels([
        ["rId1", "slideMaster", "../slideMasters/slideMaster1.xml"],
        ...(layout.rels ?? []),
      ]),
    );
  });

  // Master 2 with two layouts of its own.
  const second = [2147483661, 2147483662];
  text(
    "ppt/slideMasters/slideMaster2.xml",
    `<p:sldMaster ${ROOT}><p:cSld>${tree([placeholder(2, "Title Placeholder 1", "title", null, [40, 30, 820, 80]), footerPlaceholder(3, "Aurora footer")])}</p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>${layoutList(second)}</p:sldMaster>`,
  );
  text(
    "ppt/slideMasters/_rels/slideMaster2.xml.rels",
    rels([
      ["rIdL1", "slideLayout", "../slideLayouts/slideLayout90.xml"],
      ["rIdL2", "slideLayout", "../slideLayouts/slideLayout91.xml"],
      ["rIdTheme", "theme", "../theme/theme2.xml"],
    ]),
  );
  ["Aurora Title", "Aurora Content"].forEach((name, i) => {
    text(
      `ppt/slideLayouts/slideLayout${90 + i}.xml`,
      `<p:sldLayout ${ROOT}><p:cSld name="${name}">${tree([placeholder(2, "Title 1", "title", null, null), footerPlaceholder(3, "Aurora footer")])}</p:cSld></p:sldLayout>`,
    );
    text(
      `ppt/slideLayouts/_rels/slideLayout${90 + i}.xml.rels`,
      rels([["rId1", "slideMaster", "../slideMasters/slideMaster2.xml"]]),
    );
  });

  // Slides on master 1 with body text, notes and comments.
  footers.forEach((footer, i) => {
    const n = i + 1;
    const layoutId =
      options.slideLayouts?.[i] ??
      layouts[1]?.sldLayoutId ??
      layouts[0].sldLayoutId;
    const layoutIndex = Math.max(
      0,
      layouts.findIndex((l) => l.sldLayoutId === layoutId),
    );
    const subtitle = options.subtitles?.[i];
    const show = options.hiddenSlides?.includes(i) ? ' show="0"' : "";
    text(
      `ppt/slides/slide${n}.xml`,
      `<p:sld ${ROOT}${show}><p:cSld>${tree([
        placeholder(
          2,
          "Title 1",
          layouts[layoutIndex]?.type === "title" ? "ctrTitle" : "title",
          null,
          null,
          options.titles?.[i] ?? `${SECRET_TEXTS[0]} ${n}`,
        ),
        ...(typeof subtitle === "string"
          ? [placeholder(3, "Subtitle 2", "subTitle", 1, null, subtitle)]
          : []),
        ...(footer === null
          ? []
          : options.fieldFooters?.includes(i)
            ? [
                footerPlaceholder(4, "").replace(
                  '<a:p><a:pPr algn="l"/></a:p>',
                  `<a:p><a:fld id="{00000000-0000-0000-0000-00000000000F}" type="datetime1"><a:t>${footer}</a:t></a:fld></a:p>`,
                ),
              ]
            : [footerPlaceholder(4, footer)]),
      ])}</p:cSld></p:sld>`,
    );
    text(
      `ppt/slides/_rels/slide${n}.xml.rels`,
      rels([
        [
          "rId1",
          "slideLayout",
          `../slideLayouts/slideLayout${layoutIndex + 1}.xml`,
        ],
        ["rId2", "notesSlide", `../notesSlides/notesSlide${n}.xml`],
        ["rId3", "comments", `../comments/comment${n}.xml`],
      ]),
    );
    text(
      `ppt/notesSlides/notesSlide${n}.xml`,
      `<p:notes ${ROOT}><p:cSld>${tree([placeholder(2, "Notes", "body", 1, null, SECRET_TEXTS[1])])}</p:cSld></p:notes>`,
    );
    text(
      `ppt/comments/comment${n}.xml`,
      `<p:cmLst ${ROOT}><p:cm authorId="1" idx="1"><p:pos x="0" y="0"/><p:text>${SECRET_TEXTS[4]}</p:text></p:cm></p:cmLst>`,
    );
  });
  return parts;
}

export async function templateDeck(
  options: TemplateDeckOptions = {},
): Promise<Uint8Array> {
  const parts = templateDeckParts(options);
  return writeOfficeZip([...parts].map(([name, data]) => ({ name, data })));
}

/** A deck whose master links a custom XML part next to its tags, as template systems write it. */
export function withMasterCustomXml(parts: Map<string, Uint8Array>) {
  parts.set(
    "ppt/slideMasters/slideMaster1.xml",
    new TextEncoder().encode(
      new TextDecoder()
        .decode(parts.get("ppt/slideMasters/slideMaster1.xml"))
        .replace(
          '<p:custDataLst><p:tags r:id="rIdTags"/></p:custDataLst>',
          '<p:custDataLst><p:custData r:id="rIdMasterXml"/><p:tags r:id="rIdTags"/></p:custDataLst>',
        ),
    ),
  );
  parts.set(
    "ppt/slideMasters/_rels/slideMaster1.xml.rels",
    new TextEncoder().encode(
      new TextDecoder()
        .decode(parts.get("ppt/slideMasters/_rels/slideMaster1.xml.rels"))
        .replace(
          "</Relationships>",
          '<Relationship Id="rIdMasterXml" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/customXml" Target="../../customXml/item1.xml"/></Relationships>',
        ),
    ),
  );
  parts.set(
    "customXml/item1.xml",
    new TextEncoder().encode(
      '<?xml version="1.0"?><fictive><label>Nordwind</label></fictive>',
    ),
  );
  return parts;
}
