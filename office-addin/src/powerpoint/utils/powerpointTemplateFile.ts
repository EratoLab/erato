import {
  deckFooter,
  footerDecision,
  hiddenOnlyFooters,
  packageFooter,
  sampleTexts,
} from "./powerpointFooterRule";
import { powerpointLimit } from "./powerpointLimits";
import {
  layoutTwin,
  readPptxFooterPart,
  readPptxHiddenSlides,
  readPptxLayouts,
  readPptxSlideSummary,
} from "./powerpointPackage";
import { escapeXml } from "../../utils/escapeXml";
import {
  ONE_PIXEL_PNG,
  onePixelPicture,
} from "../../utils/officeOnePixelPictures";
import { browserPictureShrinker } from "../../utils/officePictureShrink";
import {
  officeRelationshipTarget,
  officeRelativeTarget,
  officeXmlText,
  parseOfficeXml,
} from "../../utils/officeXml";
import { writeOfficeZip } from "../../utils/officeZipWriter";

import type {
  DeckFooter,
  FooterDecision,
  SlideFooter,
} from "./powerpointFooterRule";
import type { Box } from "./powerpointLayoutFrame";
import type {
  PptxFooterPart,
  PptxLayoutTwin,
  PptxSlidePlaceholder,
} from "./powerpointPackage";
import type { PictureShrinker } from "../../utils/officePictureShrink";
import type { OfficeZip } from "../../utils/officeZipReader";

const P = "http://schemas.openxmlformats.org/presentationml/2006/main";
const A = "http://schemas.openxmlformats.org/drawingml/2006/main";
const R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PKG_REL = "http://schemas.openxmlformats.org/package/2006/relationships";
const CT = "http://schemas.openxmlformats.org/package/2006/content-types";
const MC = "http://schemas.openxmlformats.org/markup-compatibility/2006";
const REL = R;
const HDPHOTO =
  "http://schemas.microsoft.com/office/2007/relationships/hdphoto";

const MAX_XML_PART_BYTES = 16 * 1024 * 1024;
/** A picture over this is not read to be made smaller: it becomes a plain fill. */
const MAX_SOURCE_PICTURE_BYTES = 32 * 1024 * 1024;
/** Slides per master whose footers are read, hidden ones too, from the start of the deck. */
export const MAX_FOOTER_SLIDES = 200;
const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n';

const TYPES = {
  presentation:
    "application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml",
  slideMaster:
    "application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml",
  slideLayout:
    "application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml",
  theme: "application/vnd.openxmlformats-officedocument.theme+xml",
  tableStyles:
    "application/vnd.openxmlformats-officedocument.presentationml.tableStyles+xml",
  presProps:
    "application/vnd.openxmlformats-officedocument.presentationml.presProps+xml",
  viewProps:
    "application/vnd.openxmlformats-officedocument.presentationml.viewProps+xml",
  core: "application/vnd.openxmlformats-package.core-properties+xml",
  app: "application/vnd.openxmlformats-officedocument.extended-properties+xml",
  custom: "application/vnd.openxmlformats-officedocument.custom-properties+xml",
  slide:
    "application/vnd.openxmlformats-officedocument.presentationml.slide+xml",
  tags: "application/vnd.openxmlformats-officedocument.presentationml.tags+xml",
};

/** The tag (upper case, as PowerPoint keeps tag names) on the one slide of an apply_master carrier. */
export const CARRIER_TAG = "ERATO_MASTER_CARRIER";
const CARRIER_SLIDE = "ppt/slides/eratoCarrier1.xml";
const CARRIER_TAGS = "ppt/tags/eratoCarrier1.xml";
const MEDIA_TYPES: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  jpe: "image/jpeg",
  gif: "image/gif",
  emf: "image/x-emf",
  wmf: "image/x-wmf",
  svg: "image/svg+xml",
  tif: "image/tiff",
  tiff: "image/tiff",
  bmp: "image/bmp",
  wdp: "image/vnd.ms-photo",
};

/** presentation.xml children a template keeps; the rest name slides, fonts, authors or tags. */
const KEPT_PRESENTATION = new Set([
  "sldMasterIdLst",
  "sldSz",
  "notesSz",
  "kinsoku",
  "defaultTextStyle",
  "extLst",
]);
/** PowerPoint's own extensions of presentation.xml that name no slide: guides, chart tracking. */
const KEPT_PRESENTATION_EXTENSIONS = new Set([
  "{EFAFB233-063F-42B5-8137-9DF3F51BA10A}",
  "{2D200454-40CA-4A62-9FC3-DE9A4176ACB9}",
  "{05A4C25C-085E-4340-85A3-A5531E510DB2}",
]);
const SHAPE_ELEMENTS = new Set([
  "sp",
  "pic",
  "graphicFrame",
  "grpSp",
  "cxnSp",
  "contentPart",
]);

export class TemplateFileError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TemplateFileError";
  }
}

interface Relationship {
  id: string;
  type: string;
  /** Package path where internal, the attribute as written where external. */
  target: string;
  external: boolean;
}

const children = (el: Element | null | undefined, ns: string, name: string) =>
  el
    ? Array.from(el.children).filter(
        (c) => c.namespaceURI === ns && c.localName === name,
      )
    : [];
const child = (el: Element | null | undefined, ns: string, name: string) =>
  children(el, ns, name)[0] ?? null;
const typeEnds = (rel: Relationship, suffix: string) =>
  rel.type.endsWith(`/${suffix}`);

function relsPart(part: string) {
  const slash = part.lastIndexOf("/");
  return `${part.slice(0, slash + 1)}_rels/${part.slice(slash + 1)}.rels`;
}

async function readXml(zip: OfficeZip, part: string): Promise<Document> {
  const bytes = await zip.read(part, MAX_XML_PART_BYTES);
  try {
    return parseOfficeXml(officeXmlText(bytes));
  } catch {
    throw new TemplateFileError(
      `${part} in the presentation file is not well-formed XML`,
    );
  }
}

async function readRels(zip: OfficeZip, part: string): Promise<Relationship[]> {
  const path = relsPart(part);
  if (!zip.has(path)) return [];
  const root = (await readXml(zip, path)).documentElement;
  return children(root, PKG_REL, "Relationship").flatMap((rel) => {
    const id = rel.getAttribute("Id");
    const target = rel.getAttribute("Target");
    if (!id || !target) return [];
    const external = rel.getAttribute("TargetMode") === "External";
    let resolved = target;
    if (!external)
      try {
        resolved = officeRelationshipTarget(part, target);
      } catch {
        return [];
      }
    return [
      { id, type: rel.getAttribute("Type") ?? "", target: resolved, external },
    ];
  });
}

export interface TemplateLayout {
  part: string;
  /** p:sldLayoutId/@id, the number before "#" in an Office.js layout id. */
  sldLayoutId: string;
  name: string;
  twin: PptxLayoutTwin;
  /** Office.js types, with the box where the file or its master gives one. */
  placeholders: { type: string; box?: Box }[];
}

export interface TemplateFileBuild {
  bytes: Uint8Array;
  master: { sldMasterId: string; part: string };
  layouts: TemplateLayout[];
  mediaReplaced: { part: string; bytes: number }[];
  /** The footer handed to the design tools as `deck.footer`. */
  footer: string | null;
  masterFooter: MasterFooter;
}

/** The custom properties the design tools read the deck's footer from. */
export const FOOTER_PROPERTY = "deck.footer";
export const HIDDEN_FOOTERS_PROPERTY = "deck.footer.hidden";
const MAX_HIDDEN_FOOTERS = 50;

export interface TemplateFileLimits {
  maxPictureBytes: number;
  maxPicturesBytes: number;
}

interface PresentationParts {
  main: string;
  root: Element;
  doc: Document;
  rels: Relationship[];
}

async function presentationParts(zip: OfficeZip): Promise<PresentationParts> {
  const main = (await readRels(zip, "")).find(
    (rel) => !rel.external && typeEnds(rel, "officeDocument"),
  )?.target;
  if (!main || !zip.has(main))
    throw new TemplateFileError(
      "the presentation file names no presentation part",
    );
  const doc = await readXml(zip, main);
  const root = doc.documentElement;
  if (root.namespaceURI !== P || root.localName !== "presentation")
    throw new TemplateFileError(
      "the presentation is saved as Strict Open XML, which is not read",
    );
  return { main, root, doc, rels: await readRels(zip, main) };
}

/** The master's layouts in its own order, from its sldLayoutIdLst. */
async function masterLayouts(
  zip: OfficeZip,
  masterPart: string,
  masterRoot: Element,
  masterRels: Relationship[],
): Promise<TemplateLayout[]> {
  const layouts: TemplateLayout[] = [];
  for (const entry of children(
    child(masterRoot, P, "sldLayoutIdLst"),
    P,
    "sldLayoutId",
  )) {
    const rel = masterRels.find(
      (item) => item.id === entry.getAttributeNS(R, "id"),
    );
    const sldLayoutId = entry.getAttribute("id");
    if (!rel || rel.external || !sldLayoutId || !zip.has(rel.target)) continue;
    layouts.push({
      part: rel.target,
      sldLayoutId,
      name: "",
      twin: { name: "", type: "", placeholders: [] },
      placeholders: [],
    });
  }
  if (layouts.length === 0)
    throw new TemplateFileError(
      `the master ${masterPart} in the presentation file has no layouts`,
    );
  return layouts;
}

/** What a master's slides and layouts in the file say about the footer of the deck's slides. */
export interface MasterFooter {
  decision: FooterDecision;
  footer: DeckFooter;
  /** The date the visible slides show, decided as the footer is. */
  date: FooterDecision;
  /** The layouts' and the master's own footer texts that no visible slide shows (`sampleTexts`). */
  samples: string[];
  /** The footer texts only hidden slides carry. */
  hiddenOnly: string[];
  /** The slides PowerPoint hides, by sldId: the whole deck's, past the slides read for the footer. */
  hidden: string[];
  /** The line of the first visible slide with a title-slide title; null without one. */
  title: string | null;
  /** A content layout (a title, no title-slide title) shows a footer placeholder. */
  contentFooter: boolean;
  /** The visible slides read on this master. */
  visible: number;
  /**
   * Layout parts whose footer placeholder the <p:hf> settings hide, although the visible slides on
   * the layout mostly carry a footer (or, where no visible slide is on it, a content layout that
   * inherits the master's settings, while the visible slides decide a footer text): new slides on
   * them show the deck's footer as its slides do.
   */
  footerLayouts: string[];
}

const firstLine = (text: string | undefined) =>
  (text ?? "")
    .split("\n")
    .map((line) => line.replace(/\s+/g, " ").trim())
    .find(Boolean) ?? "";

/** The first line of a title slide's subtitle, else of its title. */
function titleLine(placeholders: readonly PptxSlidePlaceholder[]): string {
  const of = (type: string) =>
    firstLine(
      placeholders.find((p) => p.type === type && firstLine(p.text))?.text,
    );
  return of("Subtitle") || of("CenterTitle");
}

const slideFooter = (
  placeholder: PptxSlidePlaceholder,
  hidden: boolean,
): SlideFooter => ({
  text: placeholder.text,
  ...(placeholder.hasField ? { field: true } : {}),
  ...(hidden ? { hidden: true } : {}),
});

/** A layout with a title and a content area: not a title layout. */
const isContentLayout = (layout: PptxFooterPart) =>
  layout.type !== "title" &&
  layout.placeholders.includes("title") &&
  !layout.placeholders.includes("ctrTitle");

/**
 * The master's footer from the footer placeholders of its first slides in deck order: hidden ones
 * and the layouts' and master's own footer texts no visible slide shows never count; where the
 * visible slides do not tell, the line of the first visible slide with a title-slide title, where a
 * content layout shows a footer.
 */
async function readMasterFooter(
  zip: OfficeZip,
  presentation: PresentationParts,
  masterPart: string,
  layoutParts: readonly string[],
  hidden: readonly string[],
): Promise<MasterFooter> {
  const parts = new Map<string, PptxFooterPart | null>();
  for (const part of [masterPart, ...layoutParts])
    parts.set(part, await readPptxFooterPart(zip, part).catch(() => null));
  const own = [...parts.values()].flatMap((part) => (part ? [part] : []));
  const ownFooters = own.flatMap(({ footer }) => (footer ? [footer] : []));
  const ownDates = own.flatMap(({ date }) => (date ? [date] : []));
  const masterHf = parts.get(masterPart)?.hfFooter ?? null;
  const shows = (layout: PptxFooterPart) =>
    layout.placeholders.includes("ftr") &&
    (layout.hfFooter ?? masterHf) === true;
  const contentFooter = layoutParts.some((part) => {
    const layout = parts.get(part);
    return !!layout && isContentLayout(layout) && shows(layout);
  });
  const footers: SlideFooter[] = [];
  const dates: SlideFooter[] = [];
  /** By layout part: its visible slides, and those that carry a footer. */
  const onLayouts = new Map<string, { visible: number; carrying: number }>();
  let title: string | null = null;
  let read = 0;
  let visible = 0;
  for (const entry of children(
    child(presentation.root, P, "sldIdLst"),
    P,
    "sldId",
  )) {
    if (read >= MAX_FOOTER_SLIDES) break;
    const rel = presentation.rels.find(
      (item) => item.id === entry.getAttributeNS(R, "id"),
    );
    if (!rel || rel.external || !zip.has(rel.target)) continue;
    const layout = (await readRels(zip, rel.target)).find(
      (item) => !item.external && typeEnds(item, "slideLayout"),
    )?.target;
    if (!layout || !parts.has(layout) || layout === masterPart) continue;
    read += 1;
    const slide = await readPptxSlideSummary(zip, rel.target).catch(() => null);
    if (!slide) continue;
    const find = (type: string) =>
      slide.placeholders.find((placeholder) => placeholder.type === type);
    for (const placeholder of slide.placeholders)
      if (placeholder.type === "Footer")
        footers.push(slideFooter(placeholder, slide.hidden));
      else if (placeholder.type === "Date")
        dates.push(slideFooter(placeholder, slide.hidden));
    if (slide.hidden) continue;
    visible += 1;
    const on = onLayouts.get(layout) ?? { visible: 0, carrying: 0 };
    on.visible += 1;
    if (
      slide.placeholders.some(
        (p) => p.type === "Footer" && (p.hasField || p.text.trim()),
      )
    )
      on.carrying += 1;
    onLayouts.set(layout, on);
    if (title === null && firstLine(find("CenterTitle")?.text))
      title = titleLine(slide.placeholders);
  }
  const samples = sampleTexts(ownFooters, footers);
  const decision = footerDecision(footers, samples);
  const footerLayouts =
    decision.kind === "text"
      ? layoutParts.filter((part) => {
          const layout = parts.get(part);
          if (!layout?.placeholders.includes("ftr") || shows(layout))
            return false;
          const on = onLayouts.get(part);
          return on
            ? on.carrying * 2 > on.visible
            : layout.hfFooter === null && isContentLayout(layout);
        })
      : [];
  return {
    decision,
    footer: deckFooter(decision, title, contentFooter),
    date: footerDecision(dates, sampleTexts(ownDates, dates)),
    samples,
    hiddenOnly: hiddenOnlyFooters(footers),
    hidden: [...hidden],
    title,
    contentFooter,
    visible,
    footerLayouts,
  };
}

/** Each asked master's footer by its sldMasterId, every master's where `sldMasterIds` is null. */
export async function readDeclaredFooters(
  zip: OfficeZip,
  sldMasterIds: readonly string[] | null,
): Promise<Map<string, MasterFooter>> {
  const presentation = await presentationParts(zip);
  const wanted = sldMasterIds && new Set(sldMasterIds);
  const footers = new Map<string, MasterFooter>();
  const hidden = [...(await readPptxHiddenSlides(zip))];
  for (const entry of children(
    child(presentation.root, P, "sldMasterIdLst"),
    P,
    "sldMasterId",
  )) {
    const id = entry.getAttribute("id") ?? "";
    const rel = presentation.rels.find(
      (item) => item.id === entry.getAttributeNS(R, "id"),
    );
    if (
      (wanted && !wanted.has(id)) ||
      !rel ||
      rel.external ||
      !zip.has(rel.target)
    )
      continue;
    const root = (await readXml(zip, rel.target)).documentElement;
    const layouts = await masterLayouts(
      zip,
      rel.target,
      root,
      await readRels(zip, rel.target),
    ).catch(() => []);
    footers.set(
      id,
      await readMasterFooter(
        zip,
        presentation,
        rel.target,
        layouts.map((layout) => layout.part),
        hidden,
      ),
    );
  }
  return footers;
}

const isImageRel = (rel: Relationship) =>
  typeEnds(rel, "image") || rel.type === HDPHOTO;

/** The p:pic an embedded object shows, built from its frame's position and its picture fallback. */
function objectPicture(doc: Document, frame: Element): Element | null {
  const fallback = Array.from(frame.getElementsByTagNameNS(P, "oleObj"))
    .map((ole) => child(ole, P, "pic"))
    .find(Boolean);
  const blipFill = child(fallback, P, "blipFill");
  const cNvPr = child(child(frame, P, "nvGraphicFramePr"), P, "cNvPr");
  const xfrm = child(frame, P, "xfrm");
  if (!blipFill || !cNvPr || !xfrm) return null;
  const pic = doc.createElementNS(P, "p:pic");
  const nv = doc.createElementNS(P, "p:nvPicPr");
  const id = doc.createElementNS(P, "p:cNvPr");
  id.setAttribute("id", cNvPr.getAttribute("id") ?? "0");
  id.setAttribute("name", cNvPr.getAttribute("name") ?? "");
  nv.append(
    id,
    doc.createElementNS(P, "p:cNvPicPr"),
    doc.createElementNS(P, "p:nvPr"),
  );
  const spPr = doc.createElementNS(P, "p:spPr");
  const position = doc.createElementNS(A, "a:xfrm");
  for (const part of Array.from(xfrm.children))
    position.appendChild(part.cloneNode(true));
  const geometry = doc.createElementNS(A, "a:prstGeom");
  geometry.setAttribute("prst", "rect");
  geometry.appendChild(doc.createElementNS(A, "a:avLst"));
  spPr.append(position, geometry);
  pic.append(nv, blipFill.cloneNode(true), spPr);
  return pic;
}

const ancestor = (el: Element, ns: string, name: string) => {
  for (let at: Element | null = el; at; at = at.parentElement)
    if (at.namespaceURI === ns && at.localName === name) return at;
  return null;
};

const shapeAncestor = (el: Element): Element | null => {
  for (let at: Element | null = el; at; at = at.parentElement)
    if (
      (at.namespaceURI === P && SHAPE_ELEMENTS.has(at.localName)) ||
      (at.namespaceURI === MC && at.localName === "AlternateContent")
    )
      return at;
  return null;
};

/**
 * Takes out of a kept part everything that names a relationship the template drops: embedded
 * objects become their picture, tags and links to slides go, and any other shape that names a
 * dropped part goes with it.
 */
function removeDroppedReferences(doc: Document, dropped: ReadonlySet<string>) {
  const objects = Array.from(doc.getElementsByTagNameNS(P, "oleObj"));
  for (const ole of objects) {
    if (!ole.isConnected) continue;
    const frame = ancestor(ole, P, "graphicFrame");
    if (!frame) continue;
    // A choice and its fallback are one object: the picture of either stands for both.
    const outer =
      frame.parentElement?.parentElement?.namespaceURI === MC &&
      frame.parentElement.parentElement.localName === "AlternateContent"
        ? frame.parentElement.parentElement
        : frame;
    const pic = [
      outer,
      ...Array.from(outer.getElementsByTagNameNS(P, "graphicFrame")),
    ]
      .filter((el) => el.namespaceURI === P && el.localName === "graphicFrame")
      .map((el) => objectPicture(doc, el))
      .find(Boolean);
    if (pic) outer.replaceWith(pic);
    else outer.remove();
  }
  const naming = () =>
    Array.from(doc.getElementsByTagName("*")).filter((el) =>
      Array.from(el.attributes).some(
        (attribute) =>
          attribute.namespaceURI === R && dropped.has(attribute.value),
      ),
    );
  for (const el of naming()) {
    if (!el.isConnected) continue;
    if (el.namespaceURI === A && /^hlink/.test(el.localName)) {
      el.remove();
      continue;
    }
    const tags = ancestor(el, P, "custDataLst");
    if (tags) {
      // Only the entry naming the dropped part goes (a carrier keeps the master's tags while it
      // drops its custom XML); the list goes once nothing is left in it.
      el.remove();
      if (tags.children.length === 0) tags.remove();
      continue;
    }
    (shapeAncestor(el) ?? el).remove();
  }
}

// Chromium and WebKit write the source's own declaration for a Document, jsdom does not.
const serialize = (doc: Document) =>
  new TextEncoder().encode(
    XML_HEAD + new XMLSerializer().serializeToString(doc.documentElement),
  );

const relsXml = (rels: readonly Relationship[]) =>
  `${XML_HEAD}<Relationships xmlns="${PKG_REL}">${rels
    .map(
      (rel) =>
        `<Relationship Id="${escapeXml(rel.id)}" Type="${escapeXml(rel.type)}" Target="${escapeXml(rel.target)}"${rel.external ? ' TargetMode="External"' : ""}/>`,
    )
    .join("")}</Relationships>`;

interface KeptPart {
  part: string;
  doc: Document;
  rels: Relationship[];
  contentType: string;
}

const extensionOf = (part: string) =>
  /\.([^./]+)$/.exec(part)?.[1]?.toLowerCase() ?? "";

/**
 * Turns on a layout's footer flag in the copy (`MasterFooter.footerLayouts`): its own <p:hf> loses
 * `ftr="0"`; without one it gets the master's settings with the footer on, or only the footer where
 * the master has none, so the date and slide number stay as they were.
 */
function showFooterPlaceholder(layout: Document, master: Element) {
  const root = layout.documentElement;
  let hf = child(root, P, "hf");
  if (!hf) {
    hf = layout.createElementNS(P, "p:hf");
    const inherited = child(master, P, "hf");
    if (inherited)
      for (const attribute of Array.from(inherited.attributes))
        hf.setAttributeNS(
          attribute.namespaceURI,
          attribute.name,
          attribute.value,
        );
    else for (const flag of ["hdr", "dt", "sldNum"]) hf.setAttribute(flag, "0");
    // <p:hf> comes after the transition and timing, before extLst.
    root.insertBefore(hf, child(root, P, "extLst"));
  }
  hf.removeAttribute("ftr");
}

/**
 * A package of the chosen master's design only: presentation settings, the master with its layouts
 * (part names and sldLayoutIdLst unchanged), their theme, table styles and pictures. No slides,
 * notes, comments, authors, other masters, custom XML, labels, fonts or macros. `deck.footer`
 * declares the footer the visible slides carry (`readMasterFooter`, `packageFooter`), never a
 * title slide's line, and `deck.footer.hidden` lists, one per line,
 * the footer texts only hidden slides carry, which the copy has no slides to tell. The copy's
 * footer placeholders keep their own text, which the design tools take for a sample. Where the
 * deck's <p:hf> settings hide the footer placeholder its visible slides carry, the copy's layouts
 * show it (`showFooterPlaceholder`), so new slides carry the declared footer as the slides do.
 */
export async function buildTemplateFile(
  zip: OfficeZip,
  sldMasterId: string,
  { maxPictureBytes, maxPicturesBytes }: TemplateFileLimits,
  {
    carrier = false,
    shrink = browserPictureShrinker,
  }: {
    /**
     * The apply_master carrier instead: the master as it is (pictures under the limits unchanged,
     * its own tags kept, layouts' footer settings untouched) and one empty slide on its first
     * layout tagged CARRIER_TAG, which an insert that keeps source formatting brings the master in
     * with.
     */
    carrier?: boolean;
    /** Makes a picture over the limit smaller; where it cannot, the picture becomes a plain fill. */
    shrink?: PictureShrinker;
  } = {},
): Promise<TemplateFileBuild> {
  const presentation = await presentationParts(zip);
  const masterEntry = children(
    child(presentation.root, P, "sldMasterIdLst"),
    P,
    "sldMasterId",
  ).find((entry) => entry.getAttribute("id") === sldMasterId);
  const masterRel = presentation.rels.find(
    (rel) => rel.id === masterEntry?.getAttributeNS(R, "id"),
  );
  if (!masterEntry || !masterRel || masterRel.external)
    throw new TemplateFileError(
      "the master is not in the presentation file as PowerPoint handed it over",
    );
  const masterPart = masterRel.target;
  const masterDoc = await readXml(zip, masterPart);
  const masterRels = await readRels(zip, masterPart);
  const layouts = await masterLayouts(
    zip,
    masterPart,
    masterDoc.documentElement,
    masterRels,
  );
  const read = await readPptxLayouts(
    zip,
    layouts.map((layout) => layout.sldLayoutId),
  );
  for (const layout of layouts) {
    const found = read.layouts.get(layout.sldLayoutId);
    if (found) {
      layout.name = found.name;
      layout.twin = layoutTwin(found);
      layout.placeholders = found.shapes.flatMap(({ placeholder, box }) =>
        placeholder
          ? [{ type: placeholder.type, ...(box ? { box } : {}) }]
          : [],
      );
    }
  }
  const layoutParts = new Set(layouts.map((layout) => layout.part));
  const masterFooter = await readMasterFooter(
    zip,
    presentation,
    masterPart,
    [...layoutParts],
    [...(await readPptxHiddenSlides(zip))],
  );
  const footer = carrier ? null : packageFooter(masterFooter.footer);
  const hiddenFooters = (carrier ? [] : masterFooter.hiddenOnly)
    .filter((text) => text.length <= powerpointLimit("characters_per_footer"))
    .slice(0, MAX_HIDDEN_FOOTERS);

  const themeRel = masterRels.find(
    (rel) => !rel.external && typeEnds(rel, "theme") && zip.has(rel.target),
  );
  const tableStylesRel = presentation.rels.find(
    (rel) =>
      !rel.external && typeEnds(rel, "tableStyles") && zip.has(rel.target),
  );
  const kept: KeptPart[] = [
    {
      part: masterPart,
      doc: masterDoc,
      rels: masterRels,
      contentType: TYPES.slideMaster,
    },
  ];
  for (const layout of layouts)
    kept.push({
      part: layout.part,
      doc: await readXml(zip, layout.part),
      rels: await readRels(zip, layout.part),
      contentType: TYPES.slideLayout,
    });
  if (footer !== null) {
    const showing = new Set(masterFooter.footerLayouts);
    for (const item of kept)
      if (showing.has(item.part))
        showFooterPlaceholder(item.doc, masterDoc.documentElement);
  }
  if (themeRel)
    kept.push({
      part: themeRel.target,
      doc: await readXml(zip, themeRel.target),
      rels: await readRels(zip, themeRel.target),
      contentType: TYPES.theme,
    });
  const structural = new Set([
    masterPart,
    ...layoutParts,
    ...(themeRel ? [themeRel.target] : []),
  ]);

  const sizes = new Map(zip.entries().map((entry) => [entry.name, entry.size]));
  const media = new Set<string>();
  for (const { rels } of kept)
    for (const rel of rels)
      if (isImageRel(rel) && !rel.external && sizes.has(rel.target))
        media.add(rel.target);
  // A picture over the limit goes in smaller where the web view can redraw it: a master's photos
  // then still show in the previews, where a plain fill read as a broken layout (2026-12-18).
  const shrunk = new Map<string, Uint8Array>();
  for (const part of [...media].sort()) {
    if ((sizes.get(part) ?? 0) <= maxPictureBytes) continue;
    const small = await zip
      .read(part, MAX_SOURCE_PICTURE_BYTES)
      .then((bytes) => shrink(bytes, extensionOf(part), maxPictureBytes))
      .catch(() => null);
    if (small && small.length <= maxPictureBytes) shrunk.set(part, small);
  }
  const sizeOf = (part: string) =>
    shrunk.get(part)?.length ?? sizes.get(part) ?? 0;
  const replaced = new Set(
    [...media].filter(
      (part) => !shrunk.has(part) && sizeOf(part) > maxPictureBytes,
    ),
  );
  let total = [...media]
    .filter((part) => !replaced.has(part))
    .reduce((sum, part) => sum + sizeOf(part), 0);
  for (const part of [...media]
    .filter((item) => !replaced.has(item))
    .sort((a, b) => sizeOf(b) - sizeOf(a) || (a < b ? -1 : 1))) {
    if (total <= maxPicturesBytes) break;
    replaced.add(part);
    total -= sizeOf(part);
  }
  const names = new Set(sizes.keys());
  const renamed = new Map<string, string>();
  const mediaParts = new Map<string, Uint8Array>();
  const freshName = (stem: string) => {
    let name = `${stem}.png`;
    for (let n = 2; names.has(name) || mediaParts.has(name); n++)
      name = `${stem}-${n}.png`;
    return name;
  };
  for (const part of [...media].sort()) {
    if (!replaced.has(part)) {
      mediaParts.set(
        part,
        shrunk.get(part) ?? (await zip.read(part, maxPictureBytes)),
      );
      continue;
    }
    const same = onePixelPicture(extensionOf(part));
    if (same) mediaParts.set(part, same);
    else {
      const name = freshName(part.replace(/\.[^./]+$/, ""));
      renamed.set(part, name);
      mediaParts.set(name, ONE_PIXEL_PNG);
    }
  }
  // Linked pictures and pictures missing from the file become an embedded plain fill too.
  let linked = 0;
  const placeholderPicture = () => {
    const name = freshName(`ppt/media/linked${++linked}`);
    mediaParts.set(name, ONE_PIXEL_PNG);
    return name;
  };

  /** The carrier keeps the tag parts its master and layouts name. */
  const tagParts = new Set<string>();
  for (const item of kept) {
    const dropped = new Set<string>();
    const rels: Relationship[] = [];
    for (const rel of item.rels) {
      if (
        carrier &&
        !rel.external &&
        typeEnds(rel, "tags") &&
        zip.has(rel.target)
      ) {
        rels.push(rel);
        tagParts.add(rel.target);
      } else if (isImageRel(rel)) {
        const target =
          rel.external || !media.has(rel.target)
            ? placeholderPicture()
            : (renamed.get(rel.target) ?? rel.target);
        if (rel.external)
          for (const blip of Array.from(
            item.doc.getElementsByTagNameNS(A, "blip"),
          ))
            if (blip.getAttributeNS(R, "link") === rel.id) {
              blip.removeAttributeNS(R, "link");
              blip.setAttributeNS(R, "r:embed", rel.id);
            }
        rels.push({ ...rel, target, external: false });
      } else if (typeEnds(rel, "hyperlink") && rel.external) rels.push(rel);
      else if (
        !rel.external &&
        structural.has(rel.target) &&
        ["slideLayout", "slideMaster", "theme"].some((type) =>
          typeEnds(rel, type),
        )
      )
        rels.push(rel);
      else dropped.add(rel.id);
    }
    removeDroppedReferences(item.doc, dropped);
    item.rels = rels;
  }

  const presentationDoc = presentation.doc;
  const root = presentationDoc.documentElement;
  for (const el of Array.from(root.children))
    if (el.namespaceURI !== P || !KEPT_PRESENTATION.has(el.localName))
      el.remove();
  for (const entry of children(
    child(root, P, "sldMasterIdLst"),
    P,
    "sldMasterId",
  ))
    if (entry !== masterEntry) entry.remove();
  for (const ext of children(child(root, P, "extLst"), P, "ext"))
    if (!KEPT_PRESENTATION_EXTENSIONS.has(ext.getAttribute("uri") ?? ""))
      ext.remove();
  if (child(root, P, "extLst")?.children.length === 0)
    child(root, P, "extLst")?.remove();
  root.removeAttribute("embedTrueTypeFonts");
  root.removeAttribute("saveSubsetFonts");
  const main = presentation.main;
  const relType = (name: string) => `${REL}/${name}`;
  const presentationRels: Relationship[] = [
    { ...masterRel, target: masterPart },
    ...(themeRel
      ? [
          {
            id: "rIdTheme",
            type: relType("theme"),
            target: themeRel.target,
            external: false,
          },
        ]
      : []),
    ...(tableStylesRel ? [{ ...tableStylesRel }] : []),
    {
      id: "rIdPresProps",
      type: relType("presProps"),
      target: "ppt/presProps.xml",
      external: false,
    },
    {
      id: "rIdViewProps",
      type: relType("viewProps"),
      target: "ppt/viewProps.xml",
      external: false,
    },
  ];
  if (carrier) {
    presentationRels.push({
      id: "rIdCarrier",
      type: relType("slide"),
      target: CARRIER_SLIDE,
      external: false,
    });
    const list = presentationDoc.createElementNS(P, "p:sldIdLst");
    const entry = presentationDoc.createElementNS(P, "p:sldId");
    entry.setAttribute("id", "256");
    entry.setAttributeNS(R, "r:id", "rIdCarrier");
    list.appendChild(entry);
    const masters = child(root, P, "sldMasterIdLst");
    root.insertBefore(list, masters?.nextSibling ?? null);
  }
  const takenIds = new Set([masterRel.id]);
  for (const rel of presentationRels.slice(1)) {
    let id = rel.id;
    for (let n = 2; takenIds.has(id); n++) id = `${rel.id}${n}`;
    rel.id = id;
    takenIds.add(id);
  }

  const files: { name: string; data: Uint8Array }[] = [];
  const overrides = new Map<string, string>();
  const text = (value: string) => new TextEncoder().encode(value);
  const addRels = (owner: string, rels: readonly Relationship[]) => {
    if (rels.length === 0) return;
    files.push({
      name: relsPart(owner),
      data: text(
        relsXml(
          rels.map((rel) =>
            rel.external
              ? rel
              : { ...rel, target: officeRelativeTarget(owner, rel.target) },
          ),
        ),
      ),
    });
  };
  const sourceDefaults = await contentTypeDefaults(zip);
  const properties: [string, string][] = [
    ...(footer !== null ? [[FOOTER_PROPERTY, footer] as [string, string]] : []),
    ...(hiddenFooters.length > 0
      ? [
          [HIDDEN_FOOTERS_PROPERTY, hiddenFooters.join("\n")] as [
            string,
            string,
          ],
        ]
      : []),
  ];
  const footerProperty = properties.length > 0;
  files.push({
    name: "_rels/.rels",
    data: text(
      relsXml([
        {
          id: "rId1",
          type: relType("officeDocument"),
          target: main,
          external: false,
        },
        {
          id: "rId2",
          type: "http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties",
          target: "docProps/core.xml",
          external: false,
        },
        {
          id: "rId3",
          type: relType("extended-properties"),
          target: "docProps/app.xml",
          external: false,
        },
        ...(footerProperty
          ? [
              {
                id: "rId4",
                type: relType("custom-properties"),
                target: "docProps/custom.xml",
                external: false,
              },
            ]
          : []),
      ]),
    ),
  });
  files.push({
    name: "docProps/core.xml",
    data: text(
      `${XML_HEAD}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"/>`,
    ),
  });
  overrides.set("docProps/core.xml", TYPES.core);
  files.push({
    name: "docProps/app.xml",
    data: text(
      `${XML_HEAD}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"/>`,
    ),
  });
  overrides.set("docProps/app.xml", TYPES.app);
  if (footerProperty) {
    files.push({
      name: "docProps/custom.xml",
      data: text(
        `${XML_HEAD}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/custom-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes">${properties
          .map(
            ([name, value], i) =>
              `<property fmtid="{D5CDD505-2E9C-101B-9397-08002B2CF9AE}" pid="${i + 2}" name="${name}"><vt:lpwstr>${escapeXml(value)}</vt:lpwstr></property>`,
          )
          .join("")}</Properties>`,
      ),
    });
    overrides.set("docProps/custom.xml", TYPES.custom);
  }
  files.push({ name: main, data: serialize(presentationDoc) });
  overrides.set(main, TYPES.presentation);
  addRels(main, presentationRels);
  const props = (name: string, tag: string) =>
    `${XML_HEAD}<p:${tag} xmlns:a="${A}" xmlns:r="${R}" xmlns:p="${P}"/>`;
  files.push({
    name: "ppt/presProps.xml",
    data: text(props("presProps", "presentationPr")),
  });
  overrides.set("ppt/presProps.xml", TYPES.presProps);
  files.push({
    name: "ppt/viewProps.xml",
    data: text(props("viewProps", "viewPr")),
  });
  overrides.set("ppt/viewProps.xml", TYPES.viewProps);
  if (tableStylesRel) {
    files.push({
      name: tableStylesRel.target,
      data: await zip.read(tableStylesRel.target, MAX_XML_PART_BYTES),
    });
    overrides.set(tableStylesRel.target, TYPES.tableStyles);
  }
  for (const item of kept) {
    files.push({ name: item.part, data: serialize(item.doc) });
    overrides.set(item.part, item.contentType);
    addRels(item.part, item.rels);
  }
  for (const part of [...tagParts].sort()) {
    files.push({ name: part, data: await zip.read(part, MAX_XML_PART_BYTES) });
    overrides.set(part, TYPES.tags);
  }
  if (carrier) {
    const first = layouts[0];
    if (!first)
      throw new TemplateFileError("the master has no layout to carry it in");
    files.push({
      name: CARRIER_SLIDE,
      data: text(
        `${XML_HEAD}<p:sld xmlns:a="${A}" xmlns:r="${R}" xmlns:p="${P}"><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr></p:spTree><p:custDataLst><p:tags r:id="rIdCarrierTags"/></p:custDataLst></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`,
      ),
    });
    overrides.set(CARRIER_SLIDE, TYPES.slide);
    addRels(CARRIER_SLIDE, [
      {
        id: "rIdCarrierLayout",
        type: relType("slideLayout"),
        target: first.part,
        external: false,
      },
      {
        id: "rIdCarrierTags",
        type: relType("tags"),
        target: CARRIER_TAGS,
        external: false,
      },
    ]);
    files.push({
      name: CARRIER_TAGS,
      data: text(
        `${XML_HEAD}<p:tagLst xmlns:p="${P}"><p:tag name="${CARRIER_TAG}" val="1"/></p:tagLst>`,
      ),
    });
    overrides.set(CARRIER_TAGS, TYPES.tags);
  }
  const defaults = new Map(sourceDefaults);
  defaults.set(
    "rels",
    "application/vnd.openxmlformats-package.relationships+xml",
  );
  defaults.set("xml", "application/xml");
  for (const part of [...mediaParts.keys()].sort()) {
    files.push({ name: part, data: mediaParts.get(part)! });
    const extension = extensionOf(part);
    if (!defaults.has(extension))
      defaults.set(
        extension,
        MEDIA_TYPES[extension] ?? "application/octet-stream",
      );
  }
  const contentTypes = `${XML_HEAD}<Types xmlns="${CT}">${[...defaults]
    .map(
      ([extension, type]) =>
        `<Default Extension="${escapeXml(extension)}" ContentType="${escapeXml(type)}"/>`,
    )
    .join("")}${[...overrides]
    .map(
      ([part, type]) =>
        `<Override PartName="/${escapeXml(part)}" ContentType="${escapeXml(type)}"/>`,
    )
    .join("")}</Types>`;

  return {
    bytes: await writeOfficeZip([
      { name: "[Content_Types].xml", data: text(contentTypes) },
      ...files,
    ]),
    master: { sldMasterId, part: masterPart },
    layouts,
    mediaReplaced: [...replaced]
      .sort()
      .map((part) => ({ part, bytes: sizes.get(part) ?? 0 })),
    footer,
    masterFooter,
  };
}

/** The source's extension defaults, lower-cased; XML parts are typed by Override in the copy. */
async function contentTypeDefaults(
  zip: OfficeZip,
): Promise<Map<string, string>> {
  const defaults = new Map<string, string>();
  if (!zip.has("[Content_Types].xml")) return defaults;
  const root = (await readXml(zip, "[Content_Types].xml")).documentElement;
  for (const entry of children(root, CT, "Default")) {
    const extension = entry.getAttribute("Extension")?.toLowerCase();
    const type = entry.getAttribute("ContentType");
    if (extension && type) defaults.set(extension, type);
  }
  return defaults;
}
