import { capText } from "./powerpointShapeRead";
import {
  officeRelationshipTarget,
  officeXmlText,
  parseOfficeXml,
} from "../../utils/officeXml";

import type { OfficeZip } from "../../utils/officeZipReader";

const P = "http://schemas.openxmlformats.org/presentationml/2006/main";
const A = "http://schemas.openxmlformats.org/drawingml/2006/main";
const R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const C = "http://schemas.openxmlformats.org/drawingml/2006/chart";
const DGM = "http://schemas.openxmlformats.org/drawingml/2006/diagram";
const MC = "http://schemas.openxmlformats.org/markup-compatibility/2006";
const PKG_REL = "http://schemas.openxmlformats.org/package/2006/relationships";
const TABLE_URI = "http://schemas.openxmlformats.org/drawingml/2006/table";
const CHART_EX_URI = "http://schemas.microsoft.com/office/drawing/2014/chartex";
const OLE_URI = "http://schemas.openxmlformats.org/presentationml/2006/ole";
const P14 = "http://schemas.microsoft.com/office/powerpoint/2010/main";

const MAX_XML_PART_BYTES = 16 * 1024 * 1024;
const EMU_PER_POINT = 12700;
const MAX_CHART_SERIES = 20;
const MAX_CHART_POINTS = 200;
const MAX_SMART_ART_NODES = 200;
const MAX_LABEL_CHARACTERS = 100;
const MAX_NAME_CHARACTERS = 200;
/** A layout placeholder's own text is kept to compare slides with, not to show. */
const MAX_OWN_TEXT_CHARACTERS = 300;

export interface PowerPointChartSeriesOut {
  name?: string;
  /** Present when this series' categories differ from the chart's. */
  categories?: string[];
  /** Scatter and bubble charts: the x value of each point. */
  x?: (number | string | null)[];
  /** null where the point has no value. */
  values: (number | null)[];
  /** The values' number format when it is not General, e.g. "0%" (0.25 shows as 25%). */
  format?: string;
  /** Bubble charts: each point's bubble size. */
  sizes?: (number | null)[];
}

export interface PowerPointChartOut {
  /** Chart kinds in plot order, e.g. "column" or "column, line" for a combination chart. */
  type: string;
  title?: string;
  categories?: string[];
  series: PowerPointChartSeriesOut[];
  unread?: string[];
}

export interface PowerPointSmartArtNodeOut {
  text: string;
  /** 1 for the top level. */
  level: number;
}

/** A shape as the presentation file describes it. */
export interface PptxShape {
  id: string;
  name: string;
  /** Office.js ShapeType wording, so file shapes read like live ones. */
  type: string;
  /** Placeholder type from the file ("title", "body"…); absent for other shapes. */
  placeholder?: string;
  /** <p:ph idx>, where the file gives one. */
  placeholderIdx?: number;
  /** The first run's own size in points, where the file sets one. */
  size?: number;
  /** Its runs set different sizes, or some set one and others inherit. */
  mixedSize?: boolean;
  box?: { left: number; top: number; width: number; height: number };
  text?: string;
  /** Holds a field (slide number, date) whose saved text may differ from the screen. */
  hasField?: boolean;
  table?: { rows: number; columns: number; values: string[][] };
  chart?: PowerPointChartOut;
  /** The chart's data comes from a workbook outside the presentation. */
  chartLinked?: boolean;
  /** The chart's axis titles, where it shows them. */
  axisTitles?: { category?: string; value?: string };
  /** A picture that plays a video or a sound. */
  media?: "video" | "audio";
  smartArt?: PowerPointSmartArtNodeOut[];
  children?: PptxShape[];
  unread?: string[];
}

export interface PptxSlide {
  hidden: boolean;
  /** The notes page's body text; "" when the slide has no notes. */
  notes: string;
  /**
   * The slide names a notes page. Without one, a whole file means the slide has no notes; a
   * one-slide export means that only where exports are known to keep notes (`exportKeepsNotes`).
   */
  hasNotesPage: boolean;
  /** The slide has comments, which a copy of it made from a one-slide export keeps no thread of. */
  comments: boolean;
  /**
   * The slide leads to other slides (a zoom, an action or link to a given slide or custom show),
   * which a copy made from a one-slide export cannot keep.
   */
  linksOut: boolean;
  /** Shape tree members this reader does not model, so their ids are unknown. */
  unmodeled: number;
  shapes: PptxShape[];
}

/** Actions that name a slide or a custom show; relative jumps (next, previous, last viewed) survive. */
const SLIDE_JUMP = /^ppaction:\/\/(hlinksldjump|customshow)/i;
const ZOOM_URI = /\/powerpoint\/2016\/(slidezoom|sectionzoom|summaryzoom)$/;

/** Whether a slide leads to other slides, as its part and relationships show (see linksOut). */
export function slideLeadsElsewhere(
  root: Element,
  relationshipTypes: Iterable<string>,
): boolean {
  if ([...relationshipTypes].some((type) => /\/slide$/.test(type))) return true;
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

export interface PptxSlideEntry {
  /** p:sldId/@id, the number before "#" in an Office.js slide id. */
  sldId: string;
  part: string;
}

interface Relationship {
  type: string;
  target: string;
  external: boolean;
}

const children = (el: Element | null | undefined, ns: string, name: string) =>
  el
    ? Array.from(el.children).filter(
        (child) => child.namespaceURI === ns && child.localName === name,
      )
    : [];
const child = (el: Element | null | undefined, ns: string, name: string) =>
  children(el, ns, name)[0] ?? null;
const path = (
  el: Element | null | undefined,
  ...steps: [string, string][]
): Element | null =>
  steps.reduce<Element | null>(
    (at, [ns, name]) => child(at, ns, name),
    el ?? null,
  );
const descendants = (el: Element, ns: string, name: string) =>
  Array.from(el.getElementsByTagNameNS(ns, name));

async function readXml(zip: OfficeZip, part: string): Promise<Document> {
  const bytes = await zip.read(part, MAX_XML_PART_BYTES);
  try {
    return parseOfficeXml(officeXmlText(bytes));
  } catch {
    throw new Error(`${part} in the file is not well-formed XML`);
  }
}

function relationshipsPart(part: string) {
  const slash = part.lastIndexOf("/");
  return `${part.slice(0, slash + 1)}_rels/${part.slice(slash + 1)}.rels`;
}

async function readRelationships(
  zip: OfficeZip,
  part: string,
): Promise<Map<string, Relationship>> {
  const rels = new Map<string, Relationship>();
  const relsPart = relationshipsPart(part);
  if (!zip.has(relsPart)) return rels;
  const root = (await readXml(zip, relsPart)).documentElement;
  for (const rel of children(root, PKG_REL, "Relationship")) {
    const id = rel.getAttribute("Id");
    const target = rel.getAttribute("Target");
    const external = rel.getAttribute("TargetMode") === "External";
    if (!id || !target) continue;
    rels.set(id, {
      type: rel.getAttribute("Type") ?? "",
      target: external ? target : officeRelationshipTarget(part, target),
      external,
    });
  }
  return rels;
}

const relOfType = (rels: Map<string, Relationship>, suffix: string) =>
  [...rels.values()].find(
    (rel) => !rel.external && rel.type.endsWith(`/${suffix}`),
  );

async function readPresentationPart(zip: OfficeZip) {
  const rootRels = await readRelationships(zip, "");
  const main = relOfType(rootRels, "officeDocument")?.target;
  if (!main || !zip.has(main))
    throw new Error("The file names no presentation part.");
  const root = (await readXml(zip, main)).documentElement;
  if (root.namespaceURI !== P || root.localName !== "presentation")
    throw new Error(
      "The presentation is saved as Strict Open XML, which is not read.",
    );
  return { root, rels: await readRelationships(zip, main) };
}

/** The number before "#" in an Office.js slide, master or layout id: its id in the file. */
export const officeFileId = (id: string): string | undefined =>
  /^(\d+)(?:#|$)/.exec(id)?.[1];

/** The slides in presentation order. */
export async function readPptxSlideList(
  zip: OfficeZip,
): Promise<PptxSlideEntry[]> {
  const { root, rels } = await readPresentationPart(zip);
  return children(child(root, P, "sldIdLst"), P, "sldId").flatMap((entry) => {
    const rel = rels.get(entry.getAttributeNS(R, "id") ?? "");
    const sldId = entry.getAttribute("id");
    return rel && sldId && !rel.external ? [{ sldId, part: rel.target }] : [];
  });
}

/** What else in a file leads to a slide. */
export interface PptxSlideReferences {
  /** p:sldId/@id of the other slides whose links or zooms lead to it, in deck order. */
  slides: string[];
  /** Names of the custom shows that include it. */
  shows: string[];
  /** It has comments (modern or legacy). */
  comments: boolean;
}

/** Comment relationships: modern comments, and legacy ones. */
const COMMENT_RELS = /\/relationships\/comments$/;

/**
 * For each of `sldIds` the file has: whether it has comments and, unless `links` is false, the
 * other slides that link or zoom to it (a relationship to its part, or a zoom object naming its
 * sldId) and the custom shows that list it.
 */
export async function readPptxSlideReferences(
  zip: OfficeZip,
  sldIds: readonly string[],
  { links = true }: { links?: boolean } = {},
): Promise<Map<string, PptxSlideReferences>> {
  const { root, rels } = await readPresentationPart(zip);
  const list = await readPptxSlideList(zip);
  const byPart = new Map(
    list.flatMap((entry) =>
      sldIds.includes(entry.sldId) ? [[entry.part, entry.sldId] as const] : [],
    ),
  );
  const found = new Map<string, PptxSlideReferences>(
    [...byPart.values()].map((id) => [
      id,
      { slides: [], shows: [], comments: false },
    ]),
  );
  for (const entry of list) {
    if (!zip.has(entry.part)) continue;
    const own = found.get(entry.sldId);
    if (!links && !own) continue;
    const named = new Set<string>();
    for (const rel of (await readRelationships(zip, entry.part)).values()) {
      if (own && COMMENT_RELS.test(rel.type)) own.comments = true;
      const target = rel.external ? undefined : byPart.get(rel.target);
      if (target && rel.type.endsWith("/slide")) named.add(target);
    }
    if (!links) continue;
    const text = officeXmlText(await zip.read(entry.part, MAX_XML_PART_BYTES));
    for (const match of text.matchAll(/\bsldId="(\d+)"/g))
      if (found.has(match[1])) named.add(match[1]);
    for (const id of named)
      if (id !== entry.sldId) found.get(id)!.slides.push(entry.sldId);
  }
  for (const show of children(child(root, P, "custShowLst"), P, "custShow"))
    for (const sld of children(child(show, P, "sldLst"), P, "sld")) {
      const rel = rels.get(sld.getAttributeNS(R, "id") ?? "");
      const id = rel && !rel.external ? byPart.get(rel.target) : undefined;
      const name = show.getAttribute("name") ?? "";
      if (id && !found.get(id)!.shows.includes(name))
        found.get(id)!.shows.push(name);
    }
  return found;
}

/** A section as presentation.xml lists it: its name and its slides' p:sldId/@id in order. */
export interface PptxSection {
  name: string;
  sldIds: string[];
}

/** The deck's sections (PowerPoint 2010 and later); null when it has none. */
export async function readPptxSections(
  zip: OfficeZip,
): Promise<PptxSection[] | null> {
  const { root } = await readPresentationPart(zip);
  const list = children(child(root, P, "extLst"), P, "ext")
    .map((ext) => child(ext, P14, "sectionLst"))
    .find((el) => el !== null);
  if (!list) return null;
  const sections = children(list, P14, "section").map((section) => ({
    name: capText(section.getAttribute("name") ?? "", MAX_NAME_CHARACTERS),
    sldIds: children(child(section, P14, "sldIdLst"), P14, "sldId").flatMap(
      (entry) => {
        const id = entry.getAttribute("id");
        return id ? [id] : [];
      },
    ),
  }));
  return sections.length > 0 ? sections : null;
}

const SCHEME_COLORS = [
  "dk1",
  "lt1",
  "dk2",
  "lt2",
  "accent1",
  "accent2",
  "accent3",
  "accent4",
  "accent5",
  "accent6",
  "hlink",
  "folHlink",
] as const;
/** What PowerPoint shows for a system colour saved without lastClr. */
const SYSTEM_COLORS: Record<string, string> = {
  windowText: "000000",
  window: "FFFFFF",
};
const MAX_CUSTOM_COLORS = 12;
const MAX_THEME_NAME_CHARACTERS = 60;
/** The design tools take custom colour names of 1 to 40 characters. */
const MAX_CUSTOM_NAME_CHARACTERS = 40;

export interface PptxTheme {
  name: string;
  /** "#RRGGBB"; null for a colour saved in a form this reader does not convert. */
  colors: Record<(typeof SCHEME_COLORS)[number], string | null>;
  /** The latin typefaces of the heading (major) and body (minor) fonts. */
  fonts: { major: string | null; minor: string | null };
  /** The theme's custom colours by name, as the colour picker lists them. */
  custom?: Record<string, string>;
}

export interface PptxMasterTheme {
  /** p:sldMasterId/@id, the number before "#" in an Office.js master id. */
  sldMasterId: string;
  theme: PptxTheme | null;
  /** Why `theme` is null. */
  reason?: string;
}

function hexColor(holder: Element | null): string | null {
  const srgb = child(holder, A, "srgbClr")?.getAttribute("val");
  const sys = child(holder, A, "sysClr");
  const hex =
    srgb ??
    sys?.getAttribute("lastClr") ??
    SYSTEM_COLORS[sys?.getAttribute("val") ?? ""];
  return hex && /^[0-9a-f]{6}$/i.test(hex) ? `#${hex.toUpperCase()}` : null;
}

function readTheme(doc: Document): PptxTheme {
  const theme = doc.documentElement;
  if (theme.namespaceURI !== A || theme.localName !== "theme")
    throw new Error("the theme part is not a theme");
  const elements = child(theme, A, "themeElements");
  const scheme = child(elements, A, "clrScheme");
  const fontScheme = child(elements, A, "fontScheme");
  const typeface = (font: string) =>
    path(fontScheme, [A, font], [A, "latin"])
      ?.getAttribute("typeface")
      ?.slice(0, MAX_THEME_NAME_CHARACTERS) || null;
  const custom = children(child(theme, A, "custClrLst"), A, "custClr")
    .flatMap((entry, i) => {
      const hex = hexColor(entry);
      const name = (entry.getAttribute("name") || `custom ${i + 1}`).slice(
        0,
        MAX_CUSTOM_NAME_CHARACTERS,
      );
      return hex ? [[name, hex] as const] : [];
    })
    .slice(0, MAX_CUSTOM_COLORS);
  return {
    name: capText(theme.getAttribute("name") ?? "", MAX_THEME_NAME_CHARACTERS),
    colors: Object.fromEntries(
      SCHEME_COLORS.map((key) => [key, hexColor(child(scheme, A, key))]),
    ) as PptxTheme["colors"],
    fonts: { major: typeface("majorFont"), minor: typeface("minorFont") },
    ...(custom.length > 0 ? { custom: Object.fromEntries(custom) } : {}),
  };
}

/** Each slide master's theme, in the presentation's master order. */
export async function readPptxMasterThemes(
  zip: OfficeZip,
): Promise<PptxMasterTheme[]> {
  const { root, rels } = await readPresentationPart(zip);
  const masters: PptxMasterTheme[] = [];
  for (const entry of children(
    child(root, P, "sldMasterIdLst"),
    P,
    "sldMasterId",
  )) {
    const sldMasterId = entry.getAttribute("id") ?? "";
    const rel = rels.get(entry.getAttributeNS(R, "id") ?? "");
    const unread = (reason: string) =>
      masters.push({ sldMasterId, theme: null, reason });
    if (!rel || rel.external || !zip.has(rel.target)) {
      unread("the master is missing from the file");
      continue;
    }
    const themePart = relOfType(
      await readRelationships(zip, rel.target),
      "theme",
    );
    if (!themePart || !zip.has(themePart.target)) {
      unread("the master names no theme in the file");
      continue;
    }
    try {
      masters.push({
        sldMasterId,
        theme: readTheme(await readXml(zip, themePart.target)),
      });
    } catch (error) {
      unread(errorText(error));
    }
  }
  return masters;
}

/** Paragraph text with line breaks as "\n", the way the live reads normalise it. */
function textBody(body: Element | null): { text: string; hasField: boolean } {
  let hasField = false;
  const paragraphs = children(body, A, "p").map((paragraph) =>
    Array.from(paragraph.children)
      .map((run) => {
        if (run.namespaceURI !== A) return "";
        if (run.localName === "br") return "\n";
        if (run.localName === "fld") hasField = true;
        if (run.localName === "r" || run.localName === "fld")
          return child(run, A, "t")?.textContent ?? "";
        return "";
      })
      .join(""),
  );
  return { text: paragraphs.join("\n"), hasField };
}

interface Transform {
  scaleX: number;
  scaleY: number;
  offsetX: number;
  offsetY: number;
}
const IDENTITY: Transform = { scaleX: 1, scaleY: 1, offsetX: 0, offsetY: 0 };

function numberAttribute(el: Element | null, name: string): number | null {
  const value = el?.getAttribute(name);
  if (value === null || value === undefined) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function xfrmBox(xfrm: Element | null, transform: Transform) {
  const off = child(xfrm, A, "off");
  const ext = child(xfrm, A, "ext");
  const x = numberAttribute(off, "x");
  const y = numberAttribute(off, "y");
  const cx = numberAttribute(ext, "cx");
  const cy = numberAttribute(ext, "cy");
  if (x === null || y === null || cx === null || cy === null) return undefined;
  const points = (emu: number) => Math.round((emu / EMU_PER_POINT) * 10) / 10;
  return {
    left: points(transform.offsetX + x * transform.scaleX),
    top: points(transform.offsetY + y * transform.scaleY),
    width: points(cx * transform.scaleX),
    height: points(cy * transform.scaleY),
  };
}

/** Maps a group's child coordinate space onto its parent's. */
function groupTransform(xfrm: Element | null, outer: Transform): Transform {
  const read = (name: string, x: string, y: string) => {
    const el = child(xfrm, A, name);
    return [numberAttribute(el, x) ?? 0, numberAttribute(el, y) ?? 0];
  };
  const [offX, offY] = read("off", "x", "y");
  const [extX, extY] = read("ext", "cx", "cy");
  const [chOffX, chOffY] = read("chOff", "x", "y");
  const [chExtX, chExtY] = read("chExt", "cx", "cy");
  const scaleX = chExtX ? extX / chExtX : 1;
  const scaleY = chExtY ? extY / chExtY : 1;
  return {
    scaleX: outer.scaleX * scaleX,
    scaleY: outer.scaleY * scaleY,
    offsetX: outer.offsetX + outer.scaleX * (offX - chOffX * scaleX),
    offsetY: outer.offsetY + outer.scaleY * (offY - chOffY * scaleY),
  };
}

/** The element PowerPoint shows for an mc:AlternateContent: its first choice, else the fallback. */
function resolveAlternate(el: Element): Element[] {
  if (el.namespaceURI !== MC || el.localName !== "AlternateContent")
    return [el];
  const branch =
    children(el, MC, "Choice").find((choice) =>
      Array.from(choice.children).some((c) => c.namespaceURI === P),
    ) ?? child(el, MC, "Fallback");
  return branch
    ? Array.from(branch.children).filter((c) => c.namespaceURI === P)
    : [];
}

interface SlideContext {
  zip: OfficeZip;
  rels: Map<string, Relationship>;
  unmodeled: number;
}

/** Shape tree members that are not shapes. */
const TREE_PROPERTIES = new Set(["nvGrpSpPr", "grpSpPr", "extLst"]);

async function readTree(
  container: Element,
  context: SlideContext,
  transform: Transform,
): Promise<PptxShape[]> {
  const shapes: PptxShape[] = [];
  for (const raw of Array.from(container.children)) {
    if (TREE_PROPERTIES.has(raw.localName)) continue;
    const members = resolveAlternate(raw);
    if (members.length === 0) context.unmodeled += 1;
    for (const el of members) {
      const shape = await readShape(el, context, transform);
      if (shape) shapes.push(shape);
      else context.unmodeled += 1;
    }
  }
  return shapes;
}

function nonVisual(el: Element) {
  // Ink (p:contentPart) keeps its id in the PowerPoint 2010 namespace: p14:nvContentPartPr/p14:cNvPr.
  const nv = Array.from(el.children).find((c) => c.localName.startsWith("nv"));
  const cNvPr = nv
    ? (Array.from(nv.children).find((c) => c.localName === "cNvPr") ?? null)
    : null;
  const ph = path(nv, [P, "nvPr"], [P, "ph"]);
  return {
    id: cNvPr?.getAttribute("id") ?? "",
    name: cNvPr?.getAttribute("name") ?? "",
    placeholder: ph ? (ph.getAttribute("type") ?? "body") : undefined,
    placeholderIdx: numberAttribute(ph, "idx") ?? undefined,
    textBox:
      path(nv, [P, "cNvSpPr"])?.getAttribute("txBox") === "1" ||
      path(nv, [P, "cNvSpPr"])?.getAttribute("txBox") === "true",
  };
}

async function readShape(
  el: Element,
  context: SlideContext,
  transform: Transform,
): Promise<PptxShape | null> {
  if (el.namespaceURI !== P) return null;
  const nv = nonVisual(el);
  if (!nv.id) return null;
  const base: PptxShape = {
    id: nv.id,
    name: nv.name,
    type: "Unsupported",
    ...(nv.placeholder ? { placeholder: nv.placeholder } : {}),
    ...(nv.placeholderIdx !== undefined
      ? { placeholderIdx: nv.placeholderIdx }
      : {}),
  };
  const withBox = (xfrm: Element | null) => {
    const box = xfrmBox(xfrm, transform);
    if (box) base.box = box;
  };
  const withText = (body: Element | null) => {
    if (!body) return;
    const { text, hasField } = textBody(body);
    if (text) base.text = text;
    if (hasField) base.hasField = true;
    const size = numberAttribute(
      descendants(body, A, "rPr").find((rPr) => rPr.hasAttribute("sz")) ?? null,
      "sz",
    );
    if (text && size !== null) base.size = size / 100;
    const runSizes = new Set(
      [...descendants(body, A, "r"), ...descendants(body, A, "fld")].map(
        (run) => child(run, A, "rPr")?.getAttribute("sz") ?? "",
      ),
    );
    if (text && runSizes.size > 1) base.mixedSize = true;
  };
  switch (el.localName) {
    case "sp":
      base.type = nv.placeholder
        ? "Placeholder"
        : nv.textBox
          ? "TextBox"
          : "GeometricShape";
      withBox(path(el, [P, "spPr"], [A, "xfrm"]));
      withText(child(el, P, "txBody"));
      return base;
    case "cxnSp":
      base.type = "Line";
      withBox(path(el, [P, "spPr"], [A, "xfrm"]));
      return base;
    case "pic": {
      base.type = "Image";
      withBox(path(el, [P, "spPr"], [A, "xfrm"]));
      const media = mediaOf(path(el, [P, "nvPicPr"], [P, "nvPr"]));
      if (media) base.media = media;
      return base;
    }
    case "grpSp": {
      base.type = "Group";
      const xfrm = path(el, [P, "grpSpPr"], [A, "xfrm"]);
      withBox(xfrm);
      base.children = await readTree(
        el,
        context,
        groupTransform(xfrm, transform),
      );
      return base;
    }
    case "graphicFrame": {
      withBox(child(el, P, "xfrm"));
      const data = path(el, [A, "graphic"], [A, "graphicData"]);
      await readGraphic(base, data, context);
      return base;
    }
    case "contentPart":
      base.type = "Ink";
      return base;
    default:
      return null;
  }
}

const VIDEO_FILES = new Set(["videoFile", "quickTimeFile"]);
const AUDIO_FILES = new Set(["audioFile", "wavAudioFile", "audioCd"]);

/** What a picture plays, from its a:videoFile or a:audioFile; null for a plain picture. */
function mediaOf(nvPr: Element | null): "video" | "audio" | null {
  for (const el of Array.from(nvPr?.children ?? [])) {
    if (el.namespaceURI !== A) continue;
    if (VIDEO_FILES.has(el.localName)) return "video";
    if (AUDIO_FILES.has(el.localName)) return "audio";
  }
  return null;
}

/** The title of the chart's category axis or value axis, as PowerPoint places them. */
function axisTitle(
  plot: Element | null,
  which: "category" | "value",
): string | undefined {
  const axes = Array.from(plot?.children ?? []).filter(
    (el) =>
      el.namespaceURI === C && /^(cat|date|ser|val)Ax$/.test(el.localName),
  );
  const position = (ax: Element) =>
    child(ax, C, "axPos")?.getAttribute("val") ?? "";
  const axis =
    which === "category"
      ? (axes.find(
          (ax) => ax.localName === "catAx" || ax.localName === "dateAx",
        ) ??
        axes.find(
          (ax) =>
            ax.localName === "valAx" &&
            (position(ax) === "b" || position(ax) === "t"),
        ))
      : (axes.find(
          (ax) =>
            ax.localName === "valAx" &&
            (position(ax) === "l" || position(ax) === "r"),
        ) ??
        // A horizontal bar chart puts its category axis at the left and its value axis at the
        // bottom; scatter and bubble charts, which have no category axis, keep the rule above.
        (axes.some(
          (ax) => ax.localName === "catAx" || ax.localName === "dateAx",
        )
          ? axes.find((ax) => ax.localName === "valAx")
          : undefined));
  const title = child(axis, C, "title");
  if (!title || child(axis, C, "delete")?.getAttribute("val") === "1")
    return undefined;
  return richText(title);
}

function addUnread(shape: { unread?: string[] }, note: string) {
  shape.unread = [...(shape.unread ?? []), note];
}

async function readGraphic(
  shape: PptxShape,
  data: Element | null,
  context: SlideContext,
) {
  const uri = data?.getAttribute("uri") ?? "";
  if (uri === TABLE_URI) {
    shape.type = "Table";
    const table = child(data, A, "tbl");
    const rows = children(table, A, "tr");
    shape.table = {
      rows: rows.length,
      columns: children(child(table, A, "tblGrid"), A, "gridCol").length,
      values: rows.map((row) =>
        children(row, A, "tc").map((cell) =>
          // A merged-over cell repeats nothing; its text belongs to the cell that spans it.
          cell.getAttribute("hMerge") === "1" ||
          cell.getAttribute("vMerge") === "1"
            ? ""
            : textBody(child(cell, A, "txBody")).text,
        ),
      ),
    };
    return;
  }
  if (uri === C) {
    shape.type = "Chart";
    const rel = context.rels.get(
      child(data, C, "chart")?.getAttributeNS(R, "id") ?? "",
    );
    if (!rel || rel.external || !context.zip.has(rel.target)) {
      addUnread(shape, "chart data: the chart part is missing from the file");
      return;
    }
    let doc: Document;
    try {
      doc = await readXml(context.zip, rel.target);
      shape.chart = readChart(doc);
    } catch (error) {
      addUnread(shape, `chart data: ${errorText(error)}`);
      return;
    }
    const plot = path(doc.documentElement, [C, "chart"], [C, "plotArea"]);
    const category = axisTitle(plot, "category");
    const value = axisTitle(plot, "value");
    if (category || value)
      shape.axisTitles = {
        ...(category ? { category } : {}),
        ...(value ? { value } : {}),
      };
    const external = child(doc.documentElement, C, "externalData");
    if (external)
      try {
        const workbook = (await readRelationships(context.zip, rel.target)).get(
          external.getAttributeNS(R, "id") ?? "",
        );
        if (workbook) shape.chartLinked = workbook.external;
      } catch {
        // The data is read; only whether it is linked stays unknown.
      }
    return;
  }
  if (uri === CHART_EX_URI) {
    shape.type = "Chart";
    addUnread(
      shape,
      "chart data: this chart type (waterfall, funnel, treemap, sunburst, histogram, box and whisker or map) is not read",
    );
    return;
  }
  if (uri === DGM) {
    shape.type = "SmartArt";
    const relId = child(data, DGM, "relIds")?.getAttributeNS(R, "dm") ?? "";
    const rel = context.rels.get(relId);
    if (!rel || rel.external || !context.zip.has(rel.target)) {
      addUnread(
        shape,
        "SmartArt text: the diagram data is missing from the file",
      );
      return;
    }
    try {
      const { nodes, cut } = readSmartArt(
        await readXml(context.zip, rel.target),
      );
      shape.smartArt = nodes;
      if (cut)
        addUnread(
          shape,
          `SmartArt nodes ${MAX_SMART_ART_NODES + 1}-${MAX_SMART_ART_NODES + cut}: cut to keep the result small`,
        );
    } catch (error) {
      addUnread(shape, `SmartArt text: ${errorText(error)}`);
    }
    return;
  }
  shape.type = uri === OLE_URI ? "Ole" : "Unsupported";
}

const errorText = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

interface Cache {
  /** The first MAX_CHART_POINTS points by index; null where the cache has none. */
  points: (string | null)[];
  /** How many points the cache says it has. */
  count: number;
  /** The number format, unless General. */
  format?: string;
  numeric: boolean;
}

const isGeneral = (format: string | undefined) =>
  !format || format.trim().toLowerCase() === "general";

function readPoints(source: Element, numeric: boolean): Cache {
  const points: (string | null)[] = [];
  let count = numberAttribute(child(source, C, "ptCount"), "val") ?? 0;
  for (const pt of children(source, C, "pt")) {
    const idx = numberAttribute(pt, "idx");
    if (idx === null || idx < 0 || !Number.isInteger(idx)) continue;
    count = Math.max(count, idx + 1);
    if (idx >= MAX_CHART_POINTS) continue;
    while (points.length <= idx) points.push(null);
    points[idx] = child(pt, C, "v")?.textContent ?? null;
  }
  const visible = Math.min(count, MAX_CHART_POINTS);
  while (points.length < visible) points.push(null);
  const format = child(source, C, "formatCode")?.textContent ?? undefined;
  return {
    points,
    count,
    numeric,
    ...(isGeneral(format) ? {} : { format: format?.trim() }),
  };
}

/** Multi-level categories as "outer / inner": a level names a point only where its group starts. */
function multiLevel(cache: Element): Cache {
  const levels = children(cache, C, "lvl").map((lvl) => readPoints(lvl, false));
  const count = Math.max(
    numberAttribute(child(cache, C, "ptCount"), "val") ?? 0,
    ...levels.map((level) => level.count),
  );
  const visible = Math.min(count, MAX_CHART_POINTS);
  // c:lvl runs innermost first; the outer labels carry forward over their group.
  const carried = levels.map((level) => {
    let last: string | null = null;
    return Array.from({ length: visible }, (_, i) => {
      last = level.points[i] ?? last;
      return last;
    });
  });
  const points = Array.from({ length: visible }, (_, i) =>
    carried
      .map((level) => level[i])
      .filter((label): label is string => !!label)
      .reverse()
      .join(" / "),
  );
  return { points, count, numeric: false };
}

function cachedPoints(ref: Element | null): Cache | null {
  if (!ref) return null;
  const multi = descendants(ref, C, "multiLvlStrCache")[0];
  if (multi) return multiLevel(multi);
  const str = descendants(ref, C, "strCache")[0] ?? child(ref, C, "strLit");
  if (str) return readPoints(str, false);
  const num = descendants(ref, C, "numCache")[0] ?? child(ref, C, "numLit");
  if (num) return readPoints(num, true);
  return null;
}

/** Excel's own rule for a date format: d, m, y, h or s outside quotes, escapes and [..] codes. */
function isDateFormat(format: string | undefined): boolean {
  if (!format) return false;
  const bare = format
    .replace(/"[^"]*"/g, "")
    .replace(/\\./g, "")
    .replace(/\[[^\]]*\]/g, "");
  return /[dmyhs]/i.test(bare);
}

/** A date serial as an ISO date, the way the chart shows it as a date. */
function serialDate(serial: number, date1904: boolean): string {
  const days = date1904 ? serial + 1462 : serial < 60 ? serial + 1 : serial;
  const ms = Date.UTC(1899, 11, 30) + Math.round(days * 86400000);
  const iso = new Date(ms).toISOString();
  return iso.endsWith("T00:00:00.000Z") ? iso.slice(0, 10) : iso.slice(0, 16);
}

const toNumber = (value: string | null) => {
  if (value === null || value.trim() === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
};

function labels(cache: Cache, date1904: boolean): string[] {
  const asDates = cache.numeric && isDateFormat(cache.format);
  return cache.points.map((point) => {
    if (point === null) return "";
    const number = asDates ? toNumber(point) : null;
    return capText(
      number === null ? point : serialDate(number, date1904),
      MAX_LABEL_CHARACTERS,
    );
  });
}

function richText(el: Element | null): string | undefined {
  if (!el) return undefined;
  const text = descendants(el, A, "t")
    .map((t) => t.textContent ?? "")
    .join("");
  if (text) return capText(text, MAX_NAME_CHARACTERS);
  const cached = cachedPoints(child(el, C, "strRef"));
  const joined =
    cached?.points.filter((v) => v !== null).join(" ") ||
    child(el, C, "v")?.textContent ||
    undefined;
  return joined ? capText(joined, MAX_NAME_CHARACTERS) : undefined;
}

const sameList = (a?: string[], b?: string[]) =>
  !!a && !!b && a.length === b.length && a.every((v, i) => v === b[i]);

export function readChart(doc: Document): PowerPointChartOut {
  const space = doc.documentElement;
  const chart = path(space, [C, "chart"]);
  const plot = child(chart, C, "plotArea");
  if (!chart || !plot) throw new Error("the chart part has no plot area");
  const date1904 = child(space, C, "date1904")?.getAttribute("val") === "1";
  const unread: string[] = [];
  const kinds: string[] = [];
  const series: PowerPointChartSeriesOut[] = [];
  let total = 0;
  let longest = 0;
  for (const group of Array.from(plot.children)) {
    if (group.namespaceURI !== C || !group.localName.endsWith("Chart"))
      continue;
    const barDir = child(group, C, "barDir")?.getAttribute("val");
    const kind =
      group.localName.startsWith("bar") && barDir === "col"
        ? "column"
        : group.localName.replace(/(3D)?Chart$/, "");
    if (!kinds.includes(kind)) kinds.push(kind);
    for (const ser of children(group, C, "ser")) {
      total += 1;
      if (series.length >= MAX_CHART_SERIES) continue;
      const name = richText(child(ser, C, "tx"));
      const label = name ? `series "${name}"` : `series ${total}`;
      const categories = cachedPoints(child(ser, C, "cat"));
      const x = cachedPoints(child(ser, C, "xVal"));
      const values = cachedPoints(
        child(ser, C, "val") ?? child(ser, C, "yVal"),
      );
      const sizes = cachedPoints(child(ser, C, "bubbleSize"));
      if (!values) {
        unread.push(`${label} values: not saved with the chart`);
        continue;
      }
      longest = Math.max(longest, values.count, categories?.count ?? 0);
      series.push({
        ...(name ? { name } : {}),
        ...(categories ? { categories: labels(categories, date1904) } : {}),
        ...(x
          ? {
              x:
                x.numeric && !isDateFormat(x.format)
                  ? x.points.map(toNumber)
                  : labels(x, date1904),
            }
          : {}),
        values: values.points.map(toNumber),
        ...(values.format ? { format: values.format } : {}),
        ...(sizes ? { sizes: sizes.points.map(toNumber) } : {}),
      });
    }
  }
  if (longest > MAX_CHART_POINTS)
    unread.push(
      `points ${MAX_CHART_POINTS + 1}-${longest} of each series: cut to keep the result small`,
    );
  if (total > MAX_CHART_SERIES)
    unread.push(
      `series ${MAX_CHART_SERIES + 1}-${total}: cut to keep the result small`,
    );
  const shared =
    series.length > 0 &&
    series.every((s) => sameList(s.categories, series[0].categories));
  const title =
    child(chart, C, "autoTitleDeleted")?.getAttribute("val") === "1"
      ? undefined
      : richText(child(chart, C, "title"));
  return {
    type: kinds.join(", ") || "unknown",
    ...(title ? { title } : {}),
    ...(shared ? { categories: series[0].categories } : {}),
    series: shared
      ? series.map((s) => {
          const rest = { ...s };
          delete rest.categories;
          return rest;
        })
      : series,
    ...(unread.length > 0 ? { unread } : {}),
  };
}

const NODE_TYPES = new Set(["node", "asst"]);

export function readSmartArt(doc: Document): {
  nodes: PowerPointSmartArtNodeOut[];
  cut: number;
} {
  const model = doc.documentElement;
  const points = children(child(model, DGM, "ptLst"), DGM, "pt");
  const byId = new Map(
    points.map((pt) => [pt.getAttribute("modelId") ?? "", pt]),
  );
  const kids = new Map<string, { id: string; order: number }[]>();
  for (const cxn of children(child(model, DGM, "cxnLst"), DGM, "cxn")) {
    const type = cxn.getAttribute("type") ?? "parOf";
    if (type !== "parOf") continue;
    const src = cxn.getAttribute("srcId") ?? "";
    const list = kids.get(src) ?? [];
    list.push({
      id: cxn.getAttribute("destId") ?? "",
      order: numberAttribute(cxn, "srcOrd") ?? list.length,
    });
    kids.set(src, list);
  }
  const typeOf = (pt: Element) => pt.getAttribute("type") ?? "node";
  const textOf = (pt: Element) => textBody(child(pt, DGM, "t")).text;
  const nodes: PowerPointSmartArtNodeOut[] = [];
  let cut = 0;
  const seen = new Set<string>();
  const visit = (id: string, level: number) => {
    if (seen.has(id)) return;
    seen.add(id);
    const pt = byId.get(id);
    if (!pt) return;
    const isNode = NODE_TYPES.has(typeOf(pt));
    if (isNode) {
      const text = textOf(pt);
      if (text) {
        if (nodes.length < MAX_SMART_ART_NODES) nodes.push({ text, level });
        else cut += 1;
      }
    }
    for (const next of (kids.get(id) ?? []).sort((a, b) => a.order - b.order))
      visit(next.id, isNode ? level + 1 : level);
  };
  const root = points.find((pt) => typeOf(pt) === "doc");
  if (root) visit(root.getAttribute("modelId") ?? "", 1);
  // Nodes the connection list does not reach still carry text the user typed.
  for (const pt of points)
    if (NODE_TYPES.has(typeOf(pt))) visit(pt.getAttribute("modelId") ?? "", 1);
  return { nodes, cut };
}

/** OOXML placeholder types in Office.js wording; an absent type is "obj". */
export const PLACEHOLDER_TYPES: Record<string, string> = {
  title: "Title",
  ctrTitle: "CenterTitle",
  subTitle: "Subtitle",
  body: "Body",
  obj: "Content",
  chart: "Chart",
  tbl: "Table",
  clipArt: "OnlinePicture",
  dgm: "SmartArt",
  media: "Media",
  pic: "Picture",
  dt: "Date",
  ftr: "Footer",
  sldNum: "SlideNumber",
  hdr: "Header",
};
/**
 * Footer placeholder types, each also a <p:hf> flag. Without <p:hf> on the layout or the master a
 * new slide shows none of them; with it, a flag left out is on.
 */
export const FOOTER_XML_TYPES = ["ftr", "dt", "sldNum"];
const VERTICAL_TYPES: Record<string, string> = {
  Title: "VerticalTitle",
  Body: "VerticalBody",
  Content: "VerticalContent",
};
export const TITLE_PLACEHOLDER_TYPES = new Set([
  "Title",
  "CenterTitle",
  "VerticalTitle",
]);

/** "title" for the one title a layout can have, else the placeholder's idx, which slides keep. */
function placeholderKey(type: string, idx: number): string {
  if (TITLE_PLACEHOLDER_TYPES.has(type)) return "title";
  return idx > 0 ? `idx:${idx}` : type;
}

/**
 * The text style a slide's placeholder inherits at its first paragraph level, resolved along
 * PowerPoint's chain: the layout placeholder's list style, its master placeholder's, the master's
 * title, body or other style, the presentation's default text style. Points throughout.
 */
export interface PptxTextStyle {
  size: number;
  bold: boolean;
  /** All capitals (cap="all"). */
  caps: boolean;
  /** The latin typeface with theme fonts resolved; null where the chain names none. */
  face: string | null;
  lineSpacing: { share: number } | { points: number };
  /** Space before a paragraph after the first. */
  spaceBefore: { share: number } | { points: number } | null;
  /** The paragraphs' left margin (marL). */
  marginLeft: number;
  insets: { left: number; top: number; right: number; bottom: number };
  anchor: "t" | "ctr" | "b";
  wrap: boolean;
  /**
   * "shrink" (normAutofit) scales only by a fontScale the template wrote, since an add-in write
   * does not make PowerPoint recompute it; "grow" (spAutoFit) lets the box take the text's height.
   */
  autofit:
    | { kind: "none" }
    | { kind: "shrink"; fontScale: number | null; lineReduction: number | null }
    | { kind: "grow" };
}

/** A layout's background: its colour where it is one, else whether it is dark. */
export interface PptxBackground {
  fill?: string;
  dark: boolean;
}

export interface PptxLayoutShape {
  id: string;
  name: string;
  /** Office.js shape type wording: Placeholder, Image, Line, Group, GeometricShape… */
  type: string;
  /**
   * `idx` is <p:ph idx>, 0 where absent as OOXML defaults it; `xmlType` is <p:ph type>, "obj" where
   * absent. `text`: the placeholder's own text where it holds no field: a footer's or date's in
   * full, any other's prompt cut to MAX_OWN_TEXT_CHARACTERS. `style`: text placeholders' inherited
   * text style, where the layout was read with its master.
   */
  placeholder?: {
    type: string;
    key: string;
    idx: number;
    xmlType: string;
    text?: string;
    style?: PptxTextStyle;
  };
  /** Points; a placeholder without its own position has its master placeholder's. */
  box?: { left: number; top: number; width: number; height: number };
  hidden: boolean;
  /** A picture, or a group holding one. */
  picture: boolean;
}

export interface PptxLayout {
  /** The layout's part name in the package. */
  part: string;
  name: string;
  /** <p:sldLayout type>, "cust" where absent. */
  type: string;
  /** False where the layout hides the master's graphics (showMasterSp="0"). */
  showMasterShapes: boolean;
  /** The footer, date and slide-number types (Office.js wording) a slide added from it shows. */
  shownFooters: string[];
  shapes: PptxLayoutShape[];
  masterShapes: PptxLayoutShape[];
  /** The layout's background, else its master's; null where it is a picture or not read. */
  background: PptxBackground | null;
  /** The colour map its slides resolve scheme colours through, where it is not the usual one. */
  colorMap: Record<string, string> | null;
}

/** A layout as PowerPoint compares an inserted slide's layout with the deck's: OOXML values. */
export interface PptxLayoutTwin {
  name: string;
  type: string;
  placeholders: { type: string; idx: number }[];
}

export interface PptxLayouts {
  /** p:sldSz in points. */
  slideSize: { width: number; height: number } | null;
  /** By sldLayoutId, the number before "#" in an Office.js layout id. */
  layouts: Map<string, PptxLayout>;
}

const isFalse = (value: string | null) => value === "0" || value === "false";

const layoutHead = (root: Element) => ({
  name: child(root, P, "cSld")?.getAttribute("name") ?? "",
  type: root.getAttribute("type") ?? "cust",
});

/** Layout placeholders without a position take the master's of the same kind. */
const masterFamily = (type: string) =>
  TITLE_PLACEHOLDER_TYPES.has(type)
    ? "Title"
    : ["Date", "Footer", "SlideNumber", "Header"].includes(type)
      ? type
      : "Body";

const EMU_PER_PT = 12700;
const DEFAULT_INSETS = { left: 7.2, top: 3.6, right: 7.2, bottom: 3.6 };
/** Placeholders that hold no text of their own: pictures, charts, tables, media, diagrams. */
const NO_TEXT_XML_TYPES = new Set([
  "pic",
  "chart",
  "tbl",
  "clipArt",
  "dgm",
  "media",
  "sldImg",
]);
const DEFAULT_COLOR_MAP: Record<string, string> = {
  bg1: "lt1",
  tx1: "dk1",
  bg2: "lt2",
  tx2: "dk2",
  accent1: "accent1",
  accent2: "accent2",
  accent3: "accent3",
  accent4: "accent4",
  accent5: "accent5",
  accent6: "accent6",
  hlink: "hlink",
  folHlink: "folHlink",
};
/** Below this luminance a background is dark (the design interpreter's DARK_LUMINANCE). */
const DARK_LUMINANCE = 0.18;

/** What a master contributes to its layouts' styles and colours. */
interface MasterContext {
  root: Element;
  theme: PptxTheme | null;
  defaultTextStyle: Element | null;
}

type Rgb = [number, number, number];
const hexRgb = (hex: string): Rgb =>
  [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255) as Rgb;
const rgbHex = (rgb: Rgb) =>
  `#${rgb
    .map((v) =>
      Math.round(Math.min(1, Math.max(0, v)) * 255)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")
    .toUpperCase()}`;

function toHsl([r, g, b]: Rgb): Rgb {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h =
    max === r
      ? (g - b) / d + (g < b ? 6 : 0)
      : max === g
        ? (b - r) / d + 2
        : (r - g) / d + 4;
  return [h / 6, s, l];
}

function fromHsl([h, s, l]: Rgb): Rgb {
  if (s === 0) return [l, l, l];
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const channel = (t: number) => {
    const u = t < 0 ? t + 1 : t > 1 ? t - 1 : t;
    if (u < 1 / 6) return p + (q - p) * 6 * u;
    if (u < 1 / 2) return q;
    if (u < 2 / 3) return p + (q - p) * (2 / 3 - u) * 6;
    return p;
  };
  return [channel(h + 1 / 3), channel(h), channel(h - 1 / 3)];
}

/** lumMod, lumOff, tint and shade, as PowerPoint applies them; other modifiers are ignored. */
function modified(hex: string, color: Element): string {
  let rgb = hexRgb(hex);
  for (const mod of Array.from(color.children)) {
    const value = (numberAttribute(mod, "val") ?? 100000) / 100000;
    if (mod.localName === "lumMod" || mod.localName === "lumOff") {
      const [h, s, l] = toHsl(rgb);
      rgb = fromHsl([
        h,
        s,
        Math.min(
          1,
          Math.max(0, mod.localName === "lumMod" ? l * value : l + value),
        ),
      ]);
    } else if (mod.localName === "shade")
      rgb = rgb.map((v) => v * value) as Rgb;
    else if (mod.localName === "tint")
      rgb = rgb.map((v) => v + (1 - v) * (1 - value)) as Rgb;
  }
  return rgbHex(rgb);
}

/** The colour a fill or colour holder names, scheme colours through the map and theme. */
function colorOf(
  holder: Element | null,
  theme: PptxTheme | null,
  map: Record<string, string>,
): string | null {
  const color = Array.from(holder?.children ?? []).find(
    (el) => el.namespaceURI === A && el.localName.endsWith("Clr"),
  );
  if (!color) return null;
  let hex: string | null = null;
  if (color.localName === "schemeClr") {
    const name = color.getAttribute("val") ?? "";
    const slot = map[name] ?? name;
    hex = (theme?.colors as Record<string, string | null>)?.[slot] ?? null;
  } else hex = hexColor(holder);
  return hex ? modified(hex, color) : null;
}

const luminance = (hex: string) =>
  hexRgb(hex)
    .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
    .reduce((sum, v, k) => sum + v * [0.2126, 0.7152, 0.0722][k], 0);

/** undefined where the part has no background of its own; null for one this reader cannot judge. */
function backgroundOf(
  root: Element,
  theme: PptxTheme | null,
  map: Record<string, string>,
): PptxBackground | null | undefined {
  const bg = path(root, [P, "cSld"], [P, "bg"]);
  if (!bg) return undefined;
  const ref = child(bg, P, "bgRef");
  const properties = child(bg, P, "bgPr");
  const solid = ref ?? child(properties, A, "solidFill");
  if (solid) {
    const fill = colorOf(solid, theme, map);
    return fill ? { fill, dark: luminance(fill) < DARK_LUMINANCE } : null;
  }
  const stops = children(
    path(properties, [A, "gradFill"], [A, "gsLst"]),
    A,
    "gs",
  ).flatMap((stop) => colorOf(stop, theme, map) ?? []);
  if (stops.length === 0) return null;
  const mean =
    stops.reduce((sum, stop) => sum + luminance(stop), 0) / stops.length;
  return { dark: mean < DARK_LUMINANCE };
}

function colorMapOf(el: Element | null): Record<string, string> | null {
  if (!el) return null;
  const map: Record<string, string> = {};
  for (const key of Object.keys(DEFAULT_COLOR_MAP))
    map[key] = el.getAttribute(key) ?? DEFAULT_COLOR_MAP[key];
  return map;
}

const sameMap = (a: Record<string, string>, b: Record<string, string>) =>
  Object.keys(DEFAULT_COLOR_MAP).every((key) => a[key] === b[key]);

/** The master's colour map, with the layout's override where it has one. */
function layoutColorMap(layoutRoot: Element, masterRoot: Element) {
  return (
    colorMapOf(path(layoutRoot, [P, "clrMapOvr"], [A, "overrideClrMapping"])) ??
    colorMapOf(child(masterRoot, P, "clrMap")) ??
    DEFAULT_COLOR_MAP
  );
}

const spacing = (
  el: Element | null,
): { share: number } | { points: number } | undefined => {
  const pct = numberAttribute(child(el, A, "spcPct"), "val");
  if (pct !== null) return { share: pct / 100000 };
  const pts = numberAttribute(child(el, A, "spcPts"), "val");
  return pts !== null ? { points: pts / 100 } : undefined;
};

const isTrue = (value: string | null) => value === "1" || value === "true";

/** The first defined value along the chain. */
function first<T>(
  chain: readonly (Element | null)[],
  read: (el: Element) => T | undefined | null,
): T | undefined {
  for (const el of chain) {
    if (!el) continue;
    const value = read(el);
    if (value !== undefined && value !== null) return value;
  }
  return undefined;
}

/** A layout placeholder's master placeholder: same kind, the same idx first. */
function masterPlaceholder(
  masterRoot: Element,
  type: string,
  idx: number,
): Element | null {
  const family = masterFamily(type);
  const candidates = children(
    path(masterRoot, [P, "cSld"], [P, "spTree"]),
    P,
    "sp",
  ).filter((sp) => {
    const ph = path(sp, [P, "nvSpPr"], [P, "nvPr"], [P, "ph"]);
    const own = PLACEHOLDER_TYPES[ph?.getAttribute("type") ?? "obj"];
    return !!ph && !!own && masterFamily(own) === family;
  });
  return (
    candidates.find(
      (sp) =>
        (numberAttribute(
          path(sp, [P, "nvSpPr"], [P, "nvPr"], [P, "ph"]),
          "idx",
        ) ?? 0) === idx,
    ) ??
    candidates[0] ??
    null
  );
}

function textStyleOf(
  layoutPlaceholder: Element,
  type: string,
  idx: number,
  master: MasterContext,
): PptxTextStyle {
  const masterSp = masterPlaceholder(master.root, type, idx);
  const family = masterFamily(type);
  const txStyle = child(
    child(master.root, P, "txStyles"),
    P,
    family === "Title"
      ? "titleStyle"
      : family === "Body"
        ? "bodyStyle"
        : "otherStyle",
  );
  const level = (list: Element | null) => child(list, A, "lvl1pPr");
  const levels = [
    level(path(layoutPlaceholder, [P, "txBody"], [A, "lstStyle"])),
    level(path(masterSp, [P, "txBody"], [A, "lstStyle"])),
    level(txStyle),
    level(master.defaultTextStyle),
  ];
  const runs = levels.map((el) => child(el, A, "defRPr"));
  const bodies = [
    path(layoutPlaceholder, [P, "txBody"], [A, "bodyPr"]),
    path(masterSp, [P, "txBody"], [A, "bodyPr"]),
  ];
  const typeface = first(runs, (el) =>
    child(el, A, "latin")?.getAttribute("typeface"),
  );
  const fonts = master.theme?.fonts;
  const face = !typeface
    ? (fonts?.minor ?? null)
    : typeface.startsWith("+mj")
      ? (fonts?.major ?? null)
      : typeface.startsWith("+mn")
        ? (fonts?.minor ?? null)
        : typeface;
  const inset = (name: string, fallback: number) =>
    first(bodies, (el) => numberAttribute(el, name)) !== undefined
      ? first(bodies, (el) => numberAttribute(el, name))! / EMU_PER_PT
      : fallback;
  const anchor = first(bodies, (el) => el.getAttribute("anchor"));
  const autofit = first(bodies, (el): PptxTextStyle["autofit"] | undefined => {
    if (child(el, A, "spAutoFit")) return { kind: "grow" };
    if (child(el, A, "noAutofit")) return { kind: "none" };
    const norm = child(el, A, "normAutofit");
    if (!norm) return undefined;
    const scale = numberAttribute(norm, "fontScale");
    const reduction = numberAttribute(norm, "lnSpcReduction");
    return {
      kind: "shrink",
      fontScale: scale === null ? null : scale / 100000,
      lineReduction: reduction === null ? null : reduction / 100000,
    };
  });
  return {
    size: (first(runs, (el) => numberAttribute(el, "sz")) ?? 1800) / 100,
    bold: isTrue(first(runs, (el) => el.getAttribute("b")) ?? null),
    caps: first(runs, (el) => el.getAttribute("cap")) === "all",
    face,
    lineSpacing: first(levels, (el) => spacing(child(el, A, "lnSpc"))) ?? {
      share: 1,
    },
    spaceBefore: first(levels, (el) => spacing(child(el, A, "spcBef"))) ?? null,
    marginLeft:
      (first(levels, (el) => numberAttribute(el, "marL")) ?? 0) / EMU_PER_PT,
    insets: {
      left: inset("lIns", DEFAULT_INSETS.left),
      top: inset("tIns", DEFAULT_INSETS.top),
      right: inset("rIns", DEFAULT_INSETS.right),
      bottom: inset("bIns", DEFAULT_INSETS.bottom),
    },
    anchor: anchor === "ctr" || anchor === "b" ? anchor : "t",
    wrap: first(bodies, (el) => el.getAttribute("wrap")) !== "none",
    autofit: autofit ?? { kind: "none" },
  };
}

function layoutTreeShapes(
  root: Element,
  master: readonly PptxLayoutShape[],
  styles?: MasterContext,
): PptxLayoutShape[] {
  const tree = path(root, [P, "cSld"], [P, "spTree"]);
  const shapes: PptxLayoutShape[] = [];
  for (const raw of Array.from(tree?.children ?? [])) {
    if (TREE_PROPERTIES.has(raw.localName)) continue;
    for (const el of resolveAlternate(raw)) {
      const nv = Array.from(el.children).find((c) =>
        c.localName.startsWith("nv"),
      );
      const cNvPr = child(nv, P, "cNvPr");
      if (!cNvPr) continue;
      const xfrm =
        el.localName === "grpSp"
          ? path(el, [P, "grpSpPr"], [A, "xfrm"])
          : el.localName === "graphicFrame"
            ? child(el, P, "xfrm")
            : path(el, [P, "spPr"], [A, "xfrm"]);
      const ph = path(nv, [P, "nvPr"], [P, "ph"]);
      const idx = numberAttribute(ph, "idx") ?? 0;
      const xmlType = ph?.getAttribute("type") ?? "obj";
      const base = PLACEHOLDER_TYPES[xmlType];
      const own = ph ? textBody(child(el, P, "txBody")) : null;
      const ownText =
        own?.text && !own.hasField
          ? xmlType === "ftr" || xmlType === "dt"
            ? own.text
            : capText(own.text, MAX_OWN_TEXT_CHARACTERS)
          : null;
      const type = ph
        ? ph.getAttribute("orient") === "vert"
          ? (VERTICAL_TYPES[base] ?? base ?? "Unsupported")
          : (base ?? "Unsupported")
        : undefined;
      const box =
        xfrmBox(xfrm, IDENTITY) ??
        (type
          ? master.find(
              (shape) =>
                shape.placeholder &&
                masterFamily(shape.placeholder.type) === masterFamily(type),
            )?.box
          : undefined);
      shapes.push({
        id: cNvPr.getAttribute("id") ?? "",
        name: cNvPr.getAttribute("name") ?? "",
        type: type
          ? "Placeholder"
          : ({ pic: "Image", cxnSp: "Line", grpSp: "Group" }[el.localName] ??
            "GeometricShape"),
        ...(type
          ? {
              placeholder: {
                type,
                key: placeholderKey(type, idx),
                idx,
                xmlType,
                ...(ownText ? { text: ownText } : {}),
                ...(styles && !NO_TEXT_XML_TYPES.has(xmlType)
                  ? { style: textStyleOf(el, type, idx, styles) }
                  : {}),
              },
            }
          : {}),
        ...(box ? { box } : {}),
        hidden: ["1", "true"].includes(cNvPr.getAttribute("hidden") ?? ""),
        picture:
          el.localName === "pic" ||
          (el.localName === "grpSp" && descendants(el, P, "pic").length > 0),
      });
    }
  }
  return shapes;
}

/** The asked layouts with their master's shapes, and the slide size. */
export async function readPptxLayouts(
  zip: OfficeZip,
  sldLayoutIds: readonly string[],
): Promise<PptxLayouts> {
  const { root, rels } = await readPresentationPart(zip);
  const size = child(root, P, "sldSz");
  const cx = numberAttribute(size, "cx");
  const cy = numberAttribute(size, "cy");
  const points = (emu: number) => Math.round((emu / EMU_PER_POINT) * 10) / 10;
  const wanted = new Set(sldLayoutIds);
  const layouts = new Map<string, PptxLayout>();
  for (const entry of children(
    child(root, P, "sldMasterIdLst"),
    P,
    "sldMasterId",
  )) {
    if (layouts.size === wanted.size) break;
    const rel = rels.get(entry.getAttributeNS(R, "id") ?? "");
    if (!rel || rel.external || !zip.has(rel.target)) continue;
    const masterRoot = (await readXml(zip, rel.target)).documentElement;
    const asked = children(
      child(masterRoot, P, "sldLayoutIdLst"),
      P,
      "sldLayoutId",
    ).filter((layout) => wanted.has(layout.getAttribute("id") ?? ""));
    if (asked.length === 0) continue;
    const masterRels = await readRelationships(zip, rel.target);
    const masterShapes = layoutTreeShapes(masterRoot, []);
    const themePart = relOfType(masterRels, "theme");
    const theme =
      themePart && zip.has(themePart.target)
        ? await readXml(zip, themePart.target)
            .then(readTheme)
            .catch(() => null)
        : null;
    const context: MasterContext = {
      root: masterRoot,
      theme,
      defaultTextStyle: child(root, P, "defaultTextStyle"),
    };
    for (const layoutEntry of asked) {
      const layoutRel = masterRels.get(
        layoutEntry.getAttributeNS(R, "id") ?? "",
      );
      if (!layoutRel || layoutRel.external || !zip.has(layoutRel.target))
        continue;
      const layoutRoot = (await readXml(zip, layoutRel.target)).documentElement;
      const hf = child(layoutRoot, P, "hf") ?? child(masterRoot, P, "hf");
      const map = layoutColorMap(layoutRoot, masterRoot);
      const background =
        backgroundOf(layoutRoot, theme, map) ??
        backgroundOf(masterRoot, theme, map) ??
        null;
      layouts.set(layoutEntry.getAttribute("id")!, {
        part: layoutRel.target,
        ...layoutHead(layoutRoot),
        showMasterShapes: !isFalse(layoutRoot.getAttribute("showMasterSp")),
        shownFooters: hf
          ? FOOTER_XML_TYPES.filter(
              (type) => !isFalse(hf.getAttribute(type)),
            ).map((type) => PLACEHOLDER_TYPES[type])
          : [],
        shapes: layoutTreeShapes(layoutRoot, masterShapes, context),
        masterShapes,
        background,
        colorMap: sameMap(map, DEFAULT_COLOR_MAP) ? null : map,
      });
    }
  }
  return {
    slideSize: cx && cy ? { width: points(cx), height: points(cy) } : null,
    layouts,
  };
}

export const layoutTwin = (
  layout: Pick<PptxLayout, "name" | "type" | "shapes">,
): PptxLayoutTwin => ({
  name: layout.name,
  type: layout.type,
  placeholders: layout.shapes.flatMap(({ placeholder }) =>
    placeholder ? [{ type: placeholder.xmlType, idx: placeholder.idx }] : [],
  ),
});

/**
 * PowerPoint's rule (measured on Windows) for putting an inserted slide on a deck's layout instead
 * of adding its own: same type and placeholders by type and idx, footers aside; for a custom layout
 * also the same name. This asks the same name of every layout, as a twin written from the frame has.
 */
export function sameLayoutTwin(a: PptxLayoutTwin, b: PptxLayoutTwin): boolean {
  const set = (twin: PptxLayoutTwin) =>
    [
      ...new Set(
        twin.placeholders
          .filter(({ type }) => !FOOTER_XML_TYPES.includes(type))
          .map(({ type, idx }) => `${type}:${idx}`),
      ),
    ]
      .sort()
      .join(",");
  return a.name === b.name && a.type === b.type && set(a) === set(b);
}

/** The layout a slide of a file names. */
export interface PptxSlideLayoutRef {
  part: string;
  /** Its id in its master's sldLayoutIdLst; null where the master does not list it. */
  sldLayoutId: string | null;
  twin: PptxLayoutTwin;
}

/** The layout each slide part names; null where the file gives it none. */
export async function readPptxSlideLayouts(
  zip: OfficeZip,
  parts: readonly string[],
): Promise<(PptxSlideLayoutRef | null)[]> {
  const layouts = new Map<string, PptxSlideLayoutRef | null>();
  let ids: Map<string, string> | null = null;
  /** Layout part to its sldLayoutId, over every master the presentation lists. */
  const idOf = async (layoutPart: string) => {
    if (!ids) {
      ids = new Map();
      const { root, rels } = await readPresentationPart(zip);
      for (const entry of children(
        child(root, P, "sldMasterIdLst"),
        P,
        "sldMasterId",
      )) {
        const master = rels.get(entry.getAttributeNS(R, "id") ?? "");
        if (!master || master.external || !zip.has(master.target)) continue;
        const masterRoot = (await readXml(zip, master.target)).documentElement;
        const masterRels = await readRelationships(zip, master.target);
        for (const layout of children(
          child(masterRoot, P, "sldLayoutIdLst"),
          P,
          "sldLayoutId",
        )) {
          const rel = masterRels.get(layout.getAttributeNS(R, "id") ?? "");
          const id = layout.getAttribute("id");
          if (rel && !rel.external && id) ids.set(rel.target, id);
        }
      }
    }
    return ids.get(layoutPart) ?? null;
  };
  const refs: (PptxSlideLayoutRef | null)[] = [];
  for (const part of parts) {
    const target = relOfType(
      await readRelationships(zip, part),
      "slideLayout",
    )?.target;
    if (target && !layouts.has(target)) {
      const root = zip.has(target)
        ? (await readXml(zip, target)).documentElement
        : null;
      layouts.set(
        target,
        root
          ? {
              part: target,
              sldLayoutId: await idOf(target),
              twin: layoutTwin({
                ...layoutHead(root),
                shapes: layoutTreeShapes(root, []),
              }),
            }
          : null,
      );
    }
    refs.push(target ? (layouts.get(target) ?? null) : null);
  }
  return refs;
}

const isHiddenSlide = (root: Element) => isFalse(root.getAttribute("show"));

/**
 * The sldIds of every slide PowerPoint hides, from each slide's root tag: a scan of the whole deck
 * that parses no slide.
 */
export async function readPptxHiddenSlides(
  zip: OfficeZip,
): Promise<Set<string>> {
  const hidden = new Set<string>();
  for (const { sldId, part } of await readPptxSlideList(zip)) {
    if (!zip.has(part)) continue;
    const text = await zip
      .read(part, MAX_XML_PART_BYTES)
      .then(officeXmlText, () => "");
    const root = /<(?:[\w.-]+:)?sld\b[^>]*>/.exec(text)?.[0] ?? "";
    if (isFalse(/\sshow\s*=\s*["']([^"']*)["']/.exec(root)?.[1] ?? null))
      hidden.add(sldId);
  }
  return hidden;
}

export async function readPptxSlide(
  zip: OfficeZip,
  part: string,
): Promise<PptxSlide> {
  const root = (await readXml(zip, part)).documentElement;
  if (root.namespaceURI !== P || root.localName !== "sld")
    throw new Error("The slide part is not a slide.");
  const rels = await readRelationships(zip, part);
  const tree = path(root, [P, "cSld"], [P, "spTree"]);
  const context: SlideContext = { zip, rels, unmodeled: 0 };
  const shapes = tree ? await readTree(tree, context, IDENTITY) : [];
  const notesPage = relOfType(rels, "notesSlide");
  const types = [...rels.values()].map((rel) => rel.type);
  return {
    hidden: isHiddenSlide(root),
    notes: await readNotes(zip, rels),
    hasNotesPage: !!notesPage && zip.has(notesPage.target),
    comments: types.some((type) => /\/comments$/.test(type)),
    linksOut: slideLeadsElsewhere(root, types),
    unmodeled: context.unmodeled,
    shapes,
  };
}

/**
 * What decides whether the slide round trip copies each slide (slideCopyBlock), by p:sldId: its
 * notes page and notes, comments and links to other slides. For the overview, which reads no
 * slide's shapes.
 */
export async function readPptxCopyFacts(
  zip: OfficeZip,
): Promise<
  Map<
    string,
    { notesPage: boolean; notes: string; comments: boolean; linksOut: boolean }
  >
> {
  const facts = new Map<
    string,
    { notesPage: boolean; notes: string; comments: boolean; linksOut: boolean }
  >();
  for (const { sldId, part } of await readPptxSlideList(zip)) {
    if (!zip.has(part)) continue;
    const rels = await readRelationships(zip, part);
    const root = (await readXml(zip, part)).documentElement;
    const notesPage = relOfType(rels, "notesSlide");
    const types = [...rels.values()].map((rel) => rel.type);
    facts.set(sldId, {
      notesPage: !!notesPage && zip.has(notesPage.target),
      notes: await readNotes(zip, rels),
      comments: types.some((type) => /\/comments$/.test(type)),
      linksOut: slideLeadsElsewhere(root, types),
    });
  }
  return facts;
}

export interface PptxSlidePlaceholder {
  /** Office.js placeholder type. */
  type: string;
  text: string;
  hasField: boolean;
}

/** A slide's top-level placeholders in tree order, and whether PowerPoint hides the slide. */
export async function readPptxSlideSummary(
  zip: OfficeZip,
  part: string,
): Promise<{ hidden: boolean; placeholders: PptxSlidePlaceholder[] }> {
  const root = (await readXml(zip, part)).documentElement;
  const tree = path(root, [P, "cSld"], [P, "spTree"]);
  const placeholders = children(tree, P, "sp").flatMap((sp) => {
    const ph = path(sp, [P, "nvSpPr"], [P, "nvPr"], [P, "ph"]);
    if (!ph) return [];
    const base = PLACEHOLDER_TYPES[ph.getAttribute("type") ?? "obj"];
    const type =
      ph.getAttribute("orient") === "vert"
        ? (VERTICAL_TYPES[base] ?? base)
        : base;
    return [
      { type: type ?? "Unsupported", ...textBody(child(sp, P, "txBody")) },
    ];
  });
  return { hidden: isHiddenSlide(root), placeholders };
}

export const readPptxSlidePlaceholders = async (zip: OfficeZip, part: string) =>
  (await readPptxSlideSummary(zip, part)).placeholders;

/** What a master or layout part says about the footers of slides on it. */
export interface PptxFooterPart {
  /** <p:sldLayout type>, "cust" where absent; "master" for a master. */
  type: string;
  /** Its placeholders' OOXML types ("obj" where absent). */
  placeholders: string[];
  /** Its <p:hf> footer flag; null without <p:hf>. */
  hfFooter: boolean | null;
  /** The footer's and the date's own text, where they hold text and no field. */
  footer: string | null;
  date: string | null;
}

export async function readPptxFooterPart(
  zip: OfficeZip,
  part: string,
): Promise<PptxFooterPart> {
  const root = (await readXml(zip, part)).documentElement;
  const placeholders = children(
    path(root, [P, "cSld"], [P, "spTree"]),
    P,
    "sp",
  ).flatMap((sp) => {
    const ph = path(sp, [P, "nvSpPr"], [P, "nvPr"], [P, "ph"]);
    return ph
      ? [
          {
            xmlType: ph.getAttribute("type") ?? "obj",
            ...textBody(child(sp, P, "txBody")),
          },
        ]
      : [];
  });
  const text = (xmlType: string) =>
    placeholders.find(
      (p) => p.xmlType === xmlType && p.text.trim() && !p.hasField,
    )?.text ?? null;
  const hf = child(root, P, "hf");
  return {
    type:
      root.localName === "sldMaster"
        ? "master"
        : (root.getAttribute("type") ?? "cust"),
    placeholders: placeholders.map(({ xmlType }) => xmlType),
    hfFooter: hf ? !isFalse(hf.getAttribute("ftr")) : null,
    footer: text("ftr"),
    date: text("dt"),
  };
}

async function readNotes(
  zip: OfficeZip,
  rels: Map<string, Relationship>,
): Promise<string> {
  const notes = relOfType(rels, "notesSlide");
  if (!notes || !zip.has(notes.target)) return "";
  const root = (await readXml(zip, notes.target)).documentElement;
  const tree = path(root, [P, "cSld"], [P, "spTree"]);
  return children(tree, P, "sp")
    .filter((sp) => nonVisual(sp).placeholder === "body")
    .map((sp) => textBody(child(sp, P, "txBody")).text)
    .filter(Boolean)
    .join("\n");
}

/**
 * Every shape of a slide by id, group children included. PowerPoint keeps ids unique on a slide;
 * an id another tool wrote twice is left out of `byId` and listed in `duplicates`, since either
 * shape could be the one on screen.
 */
export function pptxShapesById(shapes: readonly PptxShape[]) {
  const byId = new Map<string, PptxShape>();
  const duplicates = new Set<string>();
  const walk = (list: readonly PptxShape[]) => {
    for (const shape of list) {
      if (byId.has(shape.id) || duplicates.has(shape.id)) {
        byId.delete(shape.id);
        duplicates.add(shape.id);
      } else byId.set(shape.id, shape);
      if (shape.children) walk(shape.children);
    }
  };
  walk(shapes);
  return { byId, duplicates };
}

/** Relationship targets the slide names that the package lacks, e.g. a chart an export left out. */
export async function missingSlideParts(
  zip: OfficeZip,
  part: string,
): Promise<string[]> {
  const rels = await readRelationships(zip, part);
  return [...rels.values()]
    .filter(
      (rel) =>
        !rel.external &&
        /\/(notesSlide|chart|diagramData)$/.test(rel.type) &&
        !zip.has(rel.target),
    )
    .map((rel) => rel.target);
}
