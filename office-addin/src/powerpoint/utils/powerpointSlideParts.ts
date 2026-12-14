import {
  child,
  children,
  descendants,
  element,
  insertChild,
  OOXML,
  OOXML_CONTENT_TYPE,
  OOXML_REL,
  path,
} from "../../utils/officePackage";
import { parseOfficeXml } from "../../utils/officeXml";

import type { EditablePackage } from "../../utils/officePackage";

const { p: P, a: A, r: R } = OOXML;

/** Control characters other than tab have no place in DrawingML text. */
export const cleanText = (text: string) =>
  text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g, "");

/** A txBody's text as the reads give it: paragraphs and line breaks as "\n". */
export function bodyText(body: Element | null): string {
  return children(body, A, "p")
    .map((paragraph) =>
      children(paragraph)
        .map((run) =>
          run.localName === "br"
            ? "\n"
            : run.localName === "r" || run.localName === "fld"
              ? (child(run, A, "t")?.textContent ?? "")
              : "",
        )
        .join(""),
    )
    .join("\n");
}

const SPELLING_MARKS = new Set(["dirty", "err", "smtClean", "smtId"]);

/** A run's look without its spell-check marks, comparable between runs. */
function runLook(rPr: Element | null): string {
  if (!rPr) return "";
  const attributes = Array.from(rPr.attributes)
    .filter((attr) => !SPELLING_MARKS.has(attr.name) && attr.name !== "lang")
    .map((attr) => `${attr.name}=${attr.value}`)
    .sort();
  return [
    ...attributes,
    ...children(rPr).map((el) => new XMLSerializer().serializeToString(el)),
  ].join(" ");
}

/** The runs of a txBody carry more than one look. */
export function mixedLook(body: Element | null): boolean {
  const looks = new Set(
    children(body, A, "p").flatMap((paragraph) =>
      children(paragraph, A, "r").map((run) => runLook(child(run, A, "rPr"))),
    ),
  );
  return looks.size > 1;
}

/**
 * Replaces a txBody's paragraphs: paragraph i keeps the paragraph properties (level, bullet) of the
 * old paragraph i, or of the last one, and every run takes the first old run's look.
 */
export function writeBodyParagraphs(
  body: Element,
  paragraphs: readonly string[],
) {
  const doc = body.ownerDocument;
  const old = children(body, A, "p");
  const firstRun = old.flatMap((paragraph) => children(paragraph, A, "r"))[0];
  const source =
    child(firstRun, A, "rPr") ??
    old.map((paragraph) => child(paragraph, A, "endParaRPr")).find(Boolean) ??
    null;
  const props = (name: "rPr" | "endParaRPr") => {
    const fresh = element(doc, A, name);
    if (!source) return fresh;
    for (const attr of Array.from(source.attributes))
      if (!SPELLING_MARKS.has(attr.name))
        fresh.setAttribute(attr.name, attr.value);
    if (name === "rPr")
      for (const item of children(source))
        fresh.appendChild(item.cloneNode(true));
    return fresh;
  };
  for (const paragraph of old) body.removeChild(paragraph);
  const lines = paragraphs.length > 0 ? paragraphs : [""];
  lines.forEach((text, i) => {
    const paragraph = element(doc, A, "p");
    const pPr = child(old[Math.min(i, old.length - 1)], A, "pPr");
    if (pPr) paragraph.appendChild(pPr.cloneNode(true));
    const clean = cleanText(text);
    if (clean !== "")
      paragraph.appendChild(
        element(doc, A, "r", {}, props("rPr"), element(doc, A, "t", {}, clean)),
      );
    paragraph.appendChild(props("endParaRPr"));
    body.appendChild(paragraph);
  });
}

/** The notes page's text placeholders, by the slide read's rule: a placeholder without a type is one. */
const notesBodyShapes = (notes: Document) =>
  children(
    path(notes.documentElement, [P, "cSld"], [P, "spTree"]),
    P,
    "sp",
  ).filter((sp) => {
    const ph = path(sp, [P, "nvSpPr"], [P, "nvPr"], [P, "ph"]);
    return !!ph && (ph.getAttribute("type") ?? "body") === "body";
  });

export interface NotesRead {
  /** The notes page's part; null where the slide has none. */
  part: string | null;
  text: string;
  /** Its text mixes looks, which a rewrite turns into one. */
  mixed: boolean;
}

export async function readNotes(
  pkg: EditablePackage,
  slidePart: string,
): Promise<NotesRead> {
  const rel = await pkg.relationshipOfType(slidePart, OOXML_REL.notesSlide);
  if (!rel || !pkg.has(rel.target))
    return { part: null, text: "", mixed: false };
  const bodies = notesBodyShapes(await pkg.xml(rel.target)).map((sp) =>
    child(sp, P, "txBody"),
  );
  return {
    part: rel.target,
    text: bodies.map(bodyText).filter(Boolean).join("\n"),
    mixed: bodies.some(mixedLook),
  };
}

const P_ROOT = `xmlns:a="${A}" xmlns:r="${R}" xmlns:p="${P}"`;
const GROUP = `<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>`;
const NOTES_BODY = `<p:sp><p:nvSpPr><p:cNvPr id="3" name="Notes Placeholder 2"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:endParaRPr/></a:p></p:txBody></p:sp>`;
const NOTES_SLIDE = `<p:notes ${P_ROOT}><p:cSld><p:spTree>${GROUP}<p:sp><p:nvSpPr><p:cNvPr id="2" name="Slide Image Placeholder 1"/><p:cNvSpPr><a:spLocks noGrp="1" noRot="1" noChangeAspect="1"/></p:cNvSpPr><p:nvPr><p:ph type="sldImg"/></p:nvPr></p:nvSpPr><p:spPr/></p:sp>${NOTES_BODY}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:notes>`;

const box = (x: number, y: number, cx: number, cy: number) =>
  `<p:spPr><a:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>`;
const masterPlaceholder = (
  id: number,
  name: string,
  ph: string,
  spPr: string,
  text = true,
) =>
  `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${name}"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph ${ph}/></p:nvPr></p:nvSpPr>${spPr}${text ? `<p:txBody><a:bodyPr vert="horz" lIns="91440" tIns="45720" rIns="91440" bIns="45720" rtlCol="0"/><a:lstStyle/><a:p><a:endParaRPr/></a:p></p:txBody>` : ""}</p:sp>`;
/** A plain notes master for PowerPoint's default 7.5 × 10 in notes page. */
const NOTES_MASTER = `<p:notesMaster ${P_ROOT}><p:cSld><p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg><p:spTree>${GROUP}${masterPlaceholder(2, "Header Placeholder 1", 'type="hdr" sz="quarter"', box(0, 0, 2971800, 458788))}${masterPlaceholder(3, "Date Placeholder 2", 'type="dt" idx="1"', box(3884613, 0, 2971800, 458788))}${masterPlaceholder(4, "Slide Image Placeholder 3", 'type="sldImg" idx="2"', box(685800, 1143000, 5486400, 3086100), false)}${masterPlaceholder(5, "Notes Placeholder 4", 'type="body" sz="quarter" idx="3"', box(685800, 4400550, 5486400, 3600450))}${masterPlaceholder(6, "Footer Placeholder 5", 'type="ftr" sz="quarter" idx="4"', box(0, 8685213, 2971800, 458787))}${masterPlaceholder(7, "Slide Number Placeholder 6", 'type="sldNum" sz="quarter" idx="5"', box(3884613, 8685213, 2971800, 458787))}</p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:notesStyle><a:lvl1pPr marL="0" algn="l" defTabSz="914400" rtl="0" eaLnBrk="1" latinLnBrk="0" hangingPunct="1"><a:defRPr sz="1200" kern="1200"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mn-lt"/><a:ea typeface="+mn-ea"/><a:cs typeface="+mn-cs"/></a:defRPr></a:lvl1pPr></p:notesStyle></p:notesMaster>`;

/**
 * The export's notes master, or a new one with its own copy of the slide master's theme: a notes
 * master that shares a theme part with a slide master makes PowerPoint for Windows refuse the file.
 */
async function ensureNotesMaster(
  pkg: EditablePackage,
  presentationPart: string,
  slidePart: string,
): Promise<{ part: string; created: boolean }> {
  const existing = await pkg.relationshipOfType(
    presentationPart,
    OOXML_REL.notesMaster,
  );
  if (existing && pkg.has(existing.target))
    return { part: existing.target, created: false };
  const layout = await pkg.relationshipOfType(slidePart, OOXML_REL.slideLayout);
  const master =
    layout &&
    (await pkg.relationshipOfType(layout.target, OOXML_REL.slideMaster));
  const theme =
    master && (await pkg.relationshipOfType(master.target, OOXML_REL.theme));
  if (!theme || !pkg.has(theme.target))
    throw new Error("the export has no theme to give a notes master");
  const themePart = pkg.freeName("ppt/theme", "theme", "xml");
  pkg.putBytes(themePart, await pkg.bytes(theme.target));
  await pkg.copyRelationships(theme.target, themePart);
  await pkg.setContentType(themePart, OOXML_CONTENT_TYPE.theme);
  const part = pkg.freeName("ppt/notesMasters", "notesMaster", "xml");
  pkg.putXml(part, parseOfficeXml(NOTES_MASTER));
  await pkg.setContentType(part, OOXML_CONTENT_TYPE.notesMaster);
  await pkg.addRelationship(part, OOXML_REL.theme, themePart);
  const rId = await pkg.addRelationship(
    presentationPart,
    OOXML_REL.notesMaster,
    part,
  );
  const presentation = await pkg.xml(presentationPart);
  const list = insertChild(
    presentation.documentElement,
    element(presentation, P, "notesMasterIdLst"),
    ["handoutMasterIdLst", "sldIdLst", "sldSz", "notesSz"],
  );
  list.appendChild(element(presentation, P, "notesMasterId", { "r:id": rId }));
  pkg.touch(presentationPart);
  return { part, created: true };
}

export interface NotesWrite {
  createdNotesPage: boolean;
  createdNotesMaster: boolean;
}

export async function writeNotes(
  pkg: EditablePackage,
  presentationPart: string,
  slidePart: string,
  paragraphs: readonly string[],
): Promise<NotesWrite> {
  let rel = await pkg.relationshipOfType(slidePart, OOXML_REL.notesSlide);
  let createdNotesMaster = false;
  let createdNotesPage = false;
  if (!rel || !pkg.has(rel.target)) {
    const master = await ensureNotesMaster(pkg, presentationPart, slidePart);
    createdNotesMaster = master.created;
    const part = pkg.freeName("ppt/notesSlides", "notesSlide", "xml");
    pkg.putXml(part, parseOfficeXml(NOTES_SLIDE));
    await pkg.setContentType(part, OOXML_CONTENT_TYPE.notesSlide);
    await pkg.addRelationship(part, OOXML_REL.notesMaster, master.part);
    await pkg.addRelationship(part, OOXML_REL.slide, slidePart);
    await pkg.addRelationship(slidePart, OOXML_REL.notesSlide, part);
    rel = await pkg.relationshipOfType(slidePart, OOXML_REL.notesSlide);
    createdNotesPage = true;
  }
  const notesPart = rel!.target;
  const notes = await pkg.xml(notesPart);
  const bodies = notesBodyShapes(notes);
  if (bodies.length > 1)
    throw new Error("the notes page has more than one text placeholder");
  let sp = bodies[0];
  if (!sp) {
    const tree = path(notes.documentElement, [P, "cSld"], [P, "spTree"]);
    if (!tree) throw new Error("the notes page has no shape tree");
    const ids = descendants(tree, P, "cNvPr").map((el) =>
      Number(el.getAttribute("id")),
    );
    const template = parseOfficeXml(
      `<p:spTree ${P_ROOT}>${NOTES_BODY}</p:spTree>`,
    ).documentElement.firstElementChild!;
    sp = notes.importNode(template, true);
    descendants(sp, P, "cNvPr")[0].setAttribute(
      "id",
      String(Math.max(1, ...ids.filter(Number.isFinite)) + 1),
    );
    tree.appendChild(sp);
  }
  let body = child(sp, P, "txBody");
  if (!body) {
    body = element(
      notes,
      P,
      "txBody",
      {},
      element(notes, A, "bodyPr"),
      element(notes, A, "lstStyle"),
    );
    sp.appendChild(body);
  }
  writeBodyParagraphs(body, paragraphs);
  pkg.touch(notesPart);
  return { createdNotesPage, createdNotesMaster };
}

export async function readHidden(pkg: EditablePackage, slidePart: string) {
  const show = (await pkg.xml(slidePart)).documentElement.getAttribute("show");
  return show === "0" || show === "false";
}

export async function writeHidden(
  pkg: EditablePackage,
  slidePart: string,
  hidden: boolean,
) {
  const root = (await pkg.xml(slidePart)).documentElement;
  if (hidden) root.setAttribute("show", "0");
  else root.removeAttribute("show");
  pkg.touch(slidePart);
}

export interface SlideTag {
  name: string;
  value: string;
}

/** Slide tags written into the package; PowerPoint keeps tag names in upper case. */
export async function writeSlideTags(
  pkg: EditablePackage,
  slidePart: string,
  tags: readonly SlideTag[],
) {
  const slide = await pkg.xml(slidePart);
  const cSld = path(slide.documentElement, [P, "cSld"]);
  if (!cSld) throw new Error("the slide has no common slide data");
  const list =
    child(cSld, P, "custDataLst") ??
    insertChild(cSld, element(slide, P, "custDataLst"), ["controls", "extLst"]);
  const ref = child(list, P, "tags");
  let tagPart: string;
  if (ref) {
    const rel = await pkg.relationship(
      slidePart,
      ref.getAttributeNS(R, "id") ?? "",
    );
    if (!rel || !pkg.has(rel.target))
      throw new Error("the slide's tag part is missing");
    tagPart = rel.target;
  } else {
    tagPart = pkg.freeName("ppt/tags", "tag", "xml");
    pkg.putXml(tagPart, parseOfficeXml(`<p:tagLst ${P_ROOT}></p:tagLst>`));
    await pkg.setContentType(tagPart, OOXML_CONTENT_TYPE.tags);
    const rId = await pkg.addRelationship(slidePart, OOXML_REL.tags, tagPart);
    list.appendChild(element(slide, P, "tags", { "r:id": rId }));
  }
  const doc = await pkg.xml(tagPart);
  for (const { name, value } of tags) {
    const key = name.toUpperCase();
    const tag =
      children(doc.documentElement, P, "tag").find(
        (item) => item.getAttribute("name")?.toUpperCase() === key,
      ) ?? doc.documentElement.appendChild(element(doc, P, "tag"));
    tag.setAttribute("name", key);
    tag.setAttribute("val", value);
  }
  pkg.touch(tagPart);
  pkg.touch(slidePart);
}

export async function readSlideTags(
  pkg: EditablePackage,
  slidePart: string,
): Promise<SlideTag[]> {
  const slide = await pkg.xml(slidePart);
  const ref = path(
    slide.documentElement,
    [P, "cSld"],
    [P, "custDataLst"],
    [P, "tags"],
  );
  if (!ref) return [];
  const rel = await pkg.relationship(
    slidePart,
    ref.getAttributeNS(R, "id") ?? "",
  );
  if (!rel || !pkg.has(rel.target)) return [];
  return children((await pkg.xml(rel.target)).documentElement, P, "tag").map(
    (tag) => ({
      name: tag.getAttribute("name") ?? "",
      value: tag.getAttribute("val") ?? "",
    }),
  );
}

const COMMENT_TYPES = new Set([
  "http://schemas.microsoft.com/office/2018/10/relationships/comments",
  `http://schemas.openxmlformats.org/officeDocument/2006/relationships/comments`,
]);

/** What a slide part holds that the copy must hold too: its relationships by type, and more. */
export interface SlideInventory {
  relationships: Map<string, number>;
  shapes: number;
  timing: boolean;
  transition: boolean;
  comments: boolean;
  /**
   * The slide leads to other slides: an action setting or link that jumps to a given slide or a
   * custom show, a link to another slide, or a slide, section or summary zoom. A copy made from its
   * one-slide export cannot keep those targets.
   */
  linksOut: boolean;
}

/** Actions that name a slide or a custom show; relative jumps (next, previous, first, last) survive. */
const SLIDE_JUMP = /^ppaction:\/\/(hlinksldjump|customshow)/i;
const ZOOM_URI = /\/powerpoint\/2016\/(slidezoom|sectionzoom|summaryzoom)$/;

function leadsToOtherSlides(root: Element, types: Iterable<string>): boolean {
  if ([...types].includes(OOXML_REL.slide)) return true;
  const actions = [
    ...descendants(root, A, "hlinkClick"),
    ...descendants(root, A, "hlinkHover"),
  ];
  return (
    actions.some((el) => SLIDE_JUMP.test(el.getAttribute("action") ?? "")) ||
    descendants(root, A, "graphicData").some((el) =>
      ZOOM_URI.test(el.getAttribute("uri") ?? ""),
    )
  );
}

export async function slideInventory(
  pkg: EditablePackage,
  slidePart: string,
): Promise<SlideInventory> {
  const root = (await pkg.xml(slidePart)).documentElement;
  // Distinct targets per type: PowerPoint may merge two references to the same picture or link.
  const targets = new Map<string, Set<string>>();
  for (const rel of await pkg.relationships(slidePart))
    targets.set(rel.type, (targets.get(rel.type) ?? new Set()).add(rel.target));
  const relationships = new Map(
    [...targets].map(([type, set]) => [type, set.size] as const),
  );
  return {
    relationships,
    shapes: descendants(root, P, "cNvPr").length,
    timing: !!child(root, P, "timing"),
    transition: descendants(root, P, "transition").length > 0,
    comments: [...relationships.keys()].some((type) => COMMENT_TYPES.has(type)),
    linksOut: leadsToOtherSlides(root, relationships.keys()),
  };
}

const INVENTORY_NAMES: Record<string, string> = {
  [OOXML_REL.notesSlide]: "speaker notes",
  [OOXML_REL.chart]: "charts",
  [OOXML_REL.slideLayout]: "layout",
  [OOXML_REL.oleObject]: "embedded objects",
};

/** What `copy` lacks of `wanted`, in words; tags are left out, as exports drop them (#6104). */
export function inventoryLosses(
  wanted: SlideInventory,
  copy: SlideInventory,
): string[] {
  const lost: string[] = [];
  for (const [type, count] of wanted.relationships) {
    if (type === OOXML_REL.tags) continue;
    if ((copy.relationships.get(type) ?? 0) < count)
      lost.push(
        COMMENT_TYPES.has(type)
          ? "comments"
          : (INVENTORY_NAMES[type] ?? type.slice(type.lastIndexOf("/") + 1)),
      );
  }
  if (copy.shapes < wanted.shapes) lost.push("shapes");
  if (wanted.timing && !copy.timing) lost.push("animations");
  if (wanted.transition && !copy.transition) lost.push("transition");
  return [...new Set(lost)];
}
