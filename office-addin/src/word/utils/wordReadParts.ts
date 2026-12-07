import {
  effectiveWordMediaChildren,
  inventoryWordMedia,
  inventoryWordNativeStructures,
  isWordMediaElementActive,
  isWordTextHidden,
  nativeVisibleText,
  wordNoteAnchorText,
} from "@erato/frontend/word-review";

import { wordApplyPolicy } from "./wordApplyPolicy";
import { readWordChart } from "./wordChartRead";
import { isWordComputedField, wordFieldType } from "./wordFieldTypes";
import { wordHostPlatform } from "./wordHostPlatform";
import { isWordTrackingMode } from "./wordInPlaceSwitch";
import {
  CHART_URIS,
  DIAGRAM_URI,
  wordSnapshotBookmarks,
} from "./wordWriteGuard";
import { cutToUtf8Bytes } from "../../core/clientActions/actionFacetArgs";

import type { WordChartData } from "./wordChartRead";
import type {
  WordAuthoringSnapshot,
  WordMediaObject,
  WordSectionSource,
  WordSourceBlock,
  WordStorySource,
} from "@erato/frontend/word-review";

/**
 * The parts a Word read used to hide: notes, computed field results, headers and footers, pictures,
 * charts, text boxes, SmartArt, embedded objects and locked controls. Each is named by the address
 * the write side and the plan flags use (field-N, image-N, drawing-N, story_footnote-<id>, ...) and
 * marked read-only ("ro") or changeable on the user's own request ("own"). The JSON block text never
 * changes: parts go into keys of their own. Computed once per capture, on the first read that asks
 * for them, and only for a package that advertises the facet argument read_parts.
 */

/** The facet argument a package advertises when its prompt explains the parts. */
export const WORD_READ_PARTS_ARG = "read_parts";

export const WORD_PART_LIMITS = {
  /** A note's text in a section read or the excerpt. */
  noteBytes: 300,
  /** A note's text in the excerpt once its part lines pass half their budget. */
  noteBytesTight: 120,
  /** A header, footer or note text inside a phrase. */
  storyBytes: 160,
  altBytes: 160,
  fieldBytes: 60,
  textBoxBytes: 160,
  chartBytes: 300,
  phrasesPerBlock: 8,
  usedBy: 6,
  charts: 20,
  afterChars: 24,
  /** Header and footer lines of one read or excerpt. */
  headerFooterBytes: 1024,
} as const;

export type WordPartAccess = "ro" | "own";

const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const WP =
  "http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing";
const A = "http://schemas.openxmlformats.org/drawingml/2006/main";
const C = "http://schemas.openxmlformats.org/drawingml/2006/chart";
const CX = "http://schemas.microsoft.com/office/drawing/2014/chartex";
const R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const WPS = "http://schemas.microsoft.com/office/word/2010/wordprocessingShape";
const VML = "urn:schemas-microsoft-com:vml";
const OFFICE = "urn:schemas-microsoft-com:office:office";
const REL = "http://schemas.openxmlformats.org/package/2006/relationships";

/** Fields whose result Word works out at print or open: the read shows no stale value for them. */
const NO_RESULT_FIELDS = new Set([
  "PAGE",
  "NUMPAGES",
  "SECTIONPAGES",
  "DATE",
  "TIME",
]);
const TABLE_FIELDS: Record<string, string> = {
  TOC: "table of contents",
  TOF: "table of figures",
  TOA: "table of authorities",
};
const CHART_WORDS =
  /(chart|graph|diagram|diagramm|grafik|schaubild|säulen|balken|kreis|linien)/i;
const TABLE_WORDS = /(table|tabelle)/i;
const FIGURE_CAPTION = /^\s*(abbildung|abb\.|figure|fig\.|chart|grafik)\s/i;
const TABLE_CAPTION = /^\s*(tabelle|table)\s/i;
/** Blocks whose XML can hold a part; other blocks are plain paragraphs. */
const PART_MARKERS =
  /fldChar|fldSimple|noteReference|<w:drawing|<w:pict|<w:object|w:lock\b|txbxContent/;

const encoder = new TextEncoder();
const utf8 = (value: string) => encoder.encode(value).length;
const isW = (e: Element, local: string) =>
  e.namespaceURI === W && e.localName === local;
const attr = (e: Element | undefined, name = "val") =>
  e?.getAttributeNS(W, name) ?? "";
const flat = (text: string) => text.replace(/\s+/gu, " ").trim();
const quoted = (text: string) => `"${text}"`;

function parseXml(xml: string): Element | undefined {
  if (!xml || /<!DOCTYPE|<!ENTITY/i.test(xml)) return undefined;
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  return doc.getElementsByTagName("parsererror").length
    ? undefined
    : doc.documentElement;
}

/** A text cut to `maxBytes`, at a word where one is near, with a marker that says what was cut. */
export function wordCutText(
  text: string,
  maxBytes: number,
  readRef?: string,
): string {
  const value = flat(text);
  if (utf8(value) <= maxBytes) return value;
  let cut = cutToUtf8Bytes(value, maxBytes);
  const space = cut.lastIndexOf(" ");
  if (space > cut.length / 2) cut = cut.slice(0, space);
  const rest = Array.from(value).length - Array.from(cut).length;
  return `${cut} …[+${rest} chars${readRef ? `; read ${readRef}` : ""}]`;
}

/** One part as a line: `[<anchor>|<kind>, <ro|own>] <text>`. */
export function wordPartLine(
  anchor: string,
  kind: string,
  access: WordPartAccess,
  text: string,
): string {
  return `[${anchor}|${kind}, ${access}]${text ? ` ${text}` : ""}`;
}

// ----------------------------------------------------------------------------- switches

const enabled = new WeakSet<WordAuthoringSnapshot>();

/** The read of this capture lists its parts; set from the advertised facet argument at Send. */
export function enableWordReadParts(
  snapshot: WordAuthoringSnapshot,
  on: boolean,
): void {
  if (on) enabled.add(snapshot);
  else enabled.delete(snapshot);
}

export const wordReadPartsOn = (snapshot: WordAuthoringSnapshot): boolean =>
  enabled.has(snapshot);

/** Why a capture read only the body: Word for the web withheld the file, or the read came from the
 * body an apply had just verified. */
export type WordBodyCaptureReason = "package-blocked" | "after-apply";
const bodyReasons = new WeakMap<WordAuthoringSnapshot, WordBodyCaptureReason>();

export function noteWordBodyCapture(
  snapshot: WordAuthoringSnapshot,
  reason: WordBodyCaptureReason,
): void {
  bodyReasons.set(snapshot, reason);
}

/**
 * Whether the user's own request may change this capture's notes, headers and footers: only on
 * Windows and Mac, with the whole file read, without Track Changes and with the import allowed,
 * because stories are written only by the import there. Everything else is read-only.
 */
export function wordStoryAccess(
  snapshot: WordAuthoringSnapshot,
): WordPartAccess {
  const platform = wordHostPlatform();
  return snapshot.fullDocument &&
    !snapshot.issue &&
    !isWordTrackingMode(snapshot.trackingMode) &&
    (platform === "PC" || platform === "Mac") &&
    wordApplyPolicy(platform).wholeDocumentImport !== "off"
    ? "own"
    : "ro";
}

// ----------------------------------------------------------------------------- package parts

export interface WordPackageReader {
  part: (name: string) => Element | undefined;
  relationships: (owner: string) => Map<string, string>;
}

/** Reads single parts of the flat package by name without parsing the whole file. */
export function wordPackageReader(ooxml: string): WordPackageReader {
  const cache = new Map<string, Element | undefined>();
  let whole: Document | null | undefined;
  const fromWhole = (name: string) => {
    if (whole === undefined) {
      const root = parseXml(ooxml);
      whole = root ? root.ownerDocument : null;
    }
    const part = Array.from(
      whole?.getElementsByTagNameNS(
        "http://schemas.microsoft.com/office/2006/xmlPackage",
        "part",
      ) ?? [],
    ).find(
      (p) =>
        p.getAttributeNS(
          "http://schemas.microsoft.com/office/2006/xmlPackage",
          "name",
        ) === name,
    );
    return (
      part?.getElementsByTagNameNS(
        "http://schemas.microsoft.com/office/2006/xmlPackage",
        "xmlData",
      )[0]?.firstElementChild ?? undefined
    );
  };
  const part = (name: string) => {
    if (cache.has(name)) return cache.get(name);
    let found: Element | undefined;
    const at = ooxml.indexOf(`pkg:name="${name}"`);
    if (at >= 0) {
      const open = "<pkg:xmlData>";
      const start = ooxml.indexOf(open, at);
      const end = ooxml.indexOf("</pkg:xmlData>", start);
      const next = ooxml.indexOf("<pkg:part ", at);
      if (start >= 0 && end > start && (next < 0 || start < next))
        found = parseXml(ooxml.slice(start + open.length, end));
      found ??= fromWhole(name);
    }
    cache.set(name, found);
    return found;
  };
  const relationships = (owner: string) => {
    const slash = owner.lastIndexOf("/");
    const root = part(
      `${owner.slice(0, slash + 1)}_rels/${owner.slice(slash + 1)}.rels`,
    );
    const folder = owner.slice(0, slash + 1);
    return new Map(
      Array.from(root?.getElementsByTagNameNS(REL, "Relationship") ?? []).map(
        (r) => {
          const target = r.getAttribute("Target") ?? "";
          const segments: string[] = [];
          for (const segment of (target.startsWith("/")
            ? target
            : folder + target
          ).split("/")) {
            if (segment === "..") segments.pop();
            else if (segment && segment !== ".") segments.push(segment);
          }
          return [r.getAttribute("Id") ?? "", `/${segments.join("/")}`];
        },
      ),
    );
  };
  return { part, relationships };
}

// ----------------------------------------------------------------------------- analysis

interface FieldPart {
  target: string;
  type: string;
  instruction: string;
  result: string;
  start?: Element;
  end?: Element;
}
interface NotePart {
  type: "footnote" | "endnote";
  id: string;
  /** The mark a custom-marked note shows instead of a number. */
  custom?: string;
  element: Element;
}
interface MediaPart {
  object: WordMediaObject;
  node: Element;
}
interface ParagraphText {
  /** The paragraph's letters, the first 64: how the excerpt matches it to Word's paragraphs. */
  letters: string;
  /** The visible text with computed field results marked, e.g. `{REF: 84,2}`. */
  marked: string;
  marks: number;
  /** A section ends with this paragraph. */
  sectionEnd: boolean;
}
interface Analysis {
  root: Element;
  nodes: Element[];
  paragraphs: Element[];
  paragraphIndex: Map<Element, number>;
  fields: FieldPart[];
  notes: NotePart[];
  media: MediaPart[];
  objects: { target: string; progId: string; element: Element }[];
  controls: { target: string; alias: string; text: string }[];
  /** Lazily, the block's view text, as the plan validator counts offsets. */
  view?: string;
}

const activeDescendants = (root: Element, ns: string, local: string) =>
  [
    ...(root.namespaceURI === ns && root.localName === local ? [root] : []),
    ...Array.from(root.getElementsByTagNameNS(ns, local)),
  ].filter(isWordMediaElementActive);

function insideTextBox(element: Element, root: Element): boolean {
  for (let e = element.parentElement; e && e !== root; e = e.parentElement)
    if (isW(e, "txbxContent")) return true;
  return false;
}

/** Deleted, moved away or hidden: a reference there is not in the text Word shows. */
function hiddenWithin(element: Element, root: Element): boolean {
  for (let e: Element | null = element; e; e = e.parentElement) {
    if (isWordTextHidden(e)) return true;
    if (e === root) break;
  }
  return false;
}

/** The w:drawing or w:pict that holds `element`, nested objects included. */
function mediaOwner(element: Element): Element | undefined {
  for (let e = element.parentElement; e; e = e.parentElement)
    if (isW(e, "drawing") || isW(e, "pict")) return e;
  return undefined;
}

/** Field starts in the order inventoryWordNativeStructures numbers fields (field-1, field-2, ...). */
function fieldBounds(root: Element): { start: Element; end?: Element }[] {
  const spans: { start: Element; end?: Element }[] = [];
  const open: { start: Element; end?: Element }[] = [];
  for (const node of [root, ...Array.from(root.getElementsByTagName("*"))]) {
    if (node.namespaceURI !== W || !isWordMediaElementActive(node)) continue;
    if (node.localName === "fldSimple") spans.push({ start: node, end: node });
    if (node.localName !== "fldChar") continue;
    const type = attr(node, "fldCharType");
    if (type === "begin") {
      const span: { start: Element; end?: Element } = { start: node };
      open.push(span);
      spans.push(span);
    } else if (type === "end") {
      const span = open.pop();
      if (span) span.end = node;
    }
  }
  return spans;
}

function analyze(xml: string, ref: string): Analysis | undefined {
  const root = parseXml(xml);
  if (!root) return undefined;
  const nodes = isW(root, "body") ? Array.from(root.children) : [root];
  const paragraphs = activeDescendants(root, W, "p").filter(
    (p) => !insideTextBox(p, root),
  );
  const structures = inventoryWordNativeStructures(root);
  const bounds = fieldBounds(root);
  const fieldObjects = structures.filter((o) => o.kind === "field");
  const fields: FieldPart[] = fieldObjects.map((o, k) => ({
    target: o.target,
    type: "",
    instruction: o.instruction ?? "",
    result: o.text ?? "",
    // The bounds walk the elements inventoryWordNativeStructures walks, in the same order.
    ...(bounds.length === fieldObjects.length ? bounds[k] : {}),
  }));
  const notes: NotePart[] = [];
  for (const e of Array.from(root.getElementsByTagName("*"))) {
    if (
      e.namespaceURI !== W ||
      (e.localName !== "footnoteReference" &&
        e.localName !== "endnoteReference") ||
      !isWordMediaElementActive(e) ||
      hiddenWithin(e, root)
    )
      continue;
    const custom = ["1", "true", "on"].includes(attr(e, "customMarkFollows"))
      ? flat(
          Array.from(e.parentElement?.getElementsByTagNameNS(W, "t") ?? [])
            .map((t) => t.textContent ?? "")
            .join(""),
        ) || "*"
      : undefined;
    notes.push({
      type: e.localName === "footnoteReference" ? "footnote" : "endnote",
      id: attr(e, "id"),
      ...(custom ? { custom } : {}),
      element: e,
    });
  }
  const mediaNodes = [
    ...activeDescendants(root, W, "drawing"),
    ...activeDescendants(root, W, "pict"),
  ];
  const objects = inventoryWordMedia(root, ref);
  const media =
    objects.length === mediaNodes.length
      ? objects.map((object, k) => ({ object, node: mediaNodes[k] }))
      : [];
  return {
    root,
    nodes,
    paragraphs,
    paragraphIndex: new Map(paragraphs.map((p, k) => [p, k])),
    fields,
    notes,
    media,
    objects: activeDescendants(root, W, "object").map((element, k) => ({
      target: `object-${k + 1}`,
      progId:
        element
          .getElementsByTagNameNS(OFFICE, "OLEObject")[0]
          ?.getAttribute("ProgID") ?? "",
      element,
    })),
    controls: structures.flatMap((o) =>
      o.kind === "content-control" && o.lock && o.lock !== "none"
        ? [{ target: o.target, alias: o.title ?? "", text: o.text ?? "" }]
        : [],
    ),
  };
}

/** Parsed afresh for each use: the parts are kept as text, never the parsed XML. */
const analysisOf = (source: WordSourceBlock | WordStorySource, ref: string) =>
  analyze(source.xml, ref);

/** The paragraph of `element` among the analysis' paragraphs (a text box's anchor for its text). */
function paragraphOf(analysis: Analysis, element: Element): number {
  for (let e: Element | null = element; e; e = e.parentElement) {
    const k = analysis.paragraphIndex.get(e);
    if (k !== undefined) return k;
  }
  return -1;
}

/** Where `marker` stands in the block's view text, in UTF-16 units as WordStoryAnchor counts; a
 * sentinel put there for the count is taken out again. Undefined for a hidden or deleted marker. */
function viewOffset(analysis: Analysis, marker: Element): number | undefined {
  analysis.view ??= wordNoteAnchorText(analysis.nodes);
  const doc = marker.ownerDocument;
  const sentinel = doc.createElementNS(W, "w:t");
  sentinel.textContent = "\uE000";
  let inserted: Element = sentinel;
  if (isW(marker, "fldSimple")) {
    const run = doc.createElementNS(W, "w:r");
    run.append(sentinel);
    inserted = run;
  }
  marker.parentNode?.insertBefore(inserted, marker);
  try {
    const marked = wordNoteAnchorText(analysis.nodes);
    if (marked.length !== analysis.view.length + 1) return undefined;
    let k = 0;
    while (k < analysis.view.length && marked[k] === analysis.view[k]) k++;
    return k;
  } finally {
    inserted.remove();
  }
}

const afterText = (view: string, offset: number) => {
  const before = flat(view.slice(0, offset));
  return before
    ? `after ${quoted(Array.from(before).slice(-WORD_PART_LIMITS.afterChars).join(""))}`
    : "at the start";
};

/** Visible text of a paragraph with computed field results marked; text boxes are left out. */
function paragraphText(
  p: Element,
  bookmarks: ReadonlySet<string>,
  sectionEnd: boolean,
): ParagraphText {
  let plain = "";
  let marked = "";
  let marks = 0;
  const stack: {
    instruction: string;
    plain: string;
    marked: string;
    separated: boolean;
  }[] = [];
  const emit = (text: string, mark = text) => {
    const top = stack.at(-1);
    if (!top) {
      plain += text;
      marked += mark;
    } else if (top.separated) {
      top.plain += text;
      top.marked += mark;
    }
  };
  const close = () => {
    const frame = stack.pop();
    if (!frame) return;
    const type = wordFieldType(frame.instruction, bookmarks);
    if (!isWordComputedField(type) || TABLE_FIELDS[type]) {
      emit(frame.plain, frame.marked);
      return;
    }
    marks++;
    const name =
      type === "SEQ"
        ? `SEQ ${/^\s*SEQ\s+([^\s\\]+)/i.exec(frame.instruction)?.[1] ?? ""}`.trim()
        : type;
    emit(
      frame.plain,
      NO_RESULT_FIELDS.has(type)
        ? `{${name}}`
        : `{${name}: ${flat(frame.plain)}}`,
    );
  };
  const visit = (e: Element) => {
    if (e.namespaceURI === W) {
      if (e.localName === "txbxContent") return;
      if (e.localName === "fldChar") {
        const type = attr(e, "fldCharType");
        if (type === "begin")
          stack.push({
            instruction: "",
            plain: "",
            marked: "",
            separated: false,
          });
        else if (type === "separate" && stack.at(-1))
          stack.at(-1)!.separated = true;
        else if (type === "end") close();
        return;
      }
      if (e.localName === "instrText") {
        const top = stack.at(-1);
        if (top && !top.separated) top.instruction += e.textContent ?? "";
        return;
      }
      if (e.localName === "fldSimple") {
        stack.push({
          instruction: attr(e, "instr"),
          plain: "",
          marked: "",
          separated: true,
        });
        for (const c of effectiveWordMediaChildren(e)) visit(c);
        close();
        return;
      }
      if (isWordTextHidden(e)) return;
      const atom =
        e.localName === "t"
          ? (e.textContent ?? "")
          : e.localName === "tab"
            ? "\t"
            : e.localName === "br" || e.localName === "cr"
              ? "\n"
              : undefined;
      if (atom !== undefined) {
        emit(atom);
        return;
      }
    }
    for (const c of effectiveWordMediaChildren(e)) visit(c);
  };
  visit(p);
  // A field that goes on in the next paragraph shows its result here as plain text.
  while (stack.length) {
    const frame = stack.shift()!;
    plain += frame.plain;
    marked += frame.plain;
  }
  return {
    letters: Array.from(plain.matchAll(/\p{L}/gu), (m) => m[0])
      .slice(0, 64)
      .join(""),
    marked: flat(marked),
    marks,
    sectionEnd,
  };
}

// ----------------------------------------------------------------------------- rendering

/** One part of a block or story, before it is written as a phrase or an excerpt line. */
export interface WordPart {
  kind:
    | "field"
    | "table-field"
    | "note"
    | "image"
    | "chart"
    | "smartart"
    | "text-box"
    | "object"
    | "control";
  anchor: string;
  /** The kind as the line names it, such as "REF", "footnote 1" or "picture 4.0×3.0 cm". */
  label: string;
  access: WordPartAccess;
  /** The phrase's text in a JSON read. */
  text: string;
  /** The line's text in the excerpt, where it differs. */
  excerpt?: string;
  /** Index of the paragraph that holds it in its block or story; -1 when unknown. */
  paragraph: number;
  /** A table field's last paragraph. */
  endParagraph?: number;
  note?: { storyId: string; number: string; start?: number };
}

interface RenderContext {
  snapshot: WordAuthoringSnapshot;
  bookmarks: ReadonlySet<string>;
  access: WordPartAccess;
  counters: { footnote: number; endnote: number };
  stories: ReadonlyMap<string, WordStorySource>;
  pkg: WordPackageReader;
  charts: { read: number };
  owner: string;
}

const centimetres = (points: number | undefined) =>
  points === undefined
    ? "?"
    : (Math.round((points / 72) * 25.4) / 10).toFixed(1);

function chartData(
  context: RenderContext,
  node: Element,
): WordChartData | "limit" | undefined {
  const reference =
    node.getElementsByTagNameNS(C, "chart")[0] ??
    node.getElementsByTagNameNS(CX, "chart")[0];
  const id = reference?.getAttributeNS(R, "id");
  if (!reference || !id || reference.namespaceURI === CX) return undefined;
  if (context.charts.read >= WORD_PART_LIMITS.charts) return "limit";
  context.charts.read++;
  const target = context.pkg.relationships(context.owner).get(id);
  const space = target ? context.pkg.part(target) : undefined;
  try {
    return space ? readWordChart(space) : undefined;
  } catch {
    return undefined;
  }
}

function chartValues(chart: WordChartData): string {
  const series = chart.series.map((s) => {
    const points = s.values.map((value, k) =>
      flat([s.categories[k] ?? "", value].join(" ")),
    );
    const shown =
      points.length > 12
        ? [
            ...points.slice(0, 3),
            "…",
            ...points.slice(-3),
            `(${points.length} points)`,
          ]
        : points;
    return `${shown.join(" · ")}${s.name ? ` (series ${quoted(s.name)})` : ""}`;
  });
  return `${chart.title ? `${quoted(chart.title)}: ` : ""}${series.join("; ")}`;
}

function mediaPart(
  context: RenderContext,
  analysis: Analysis,
  { object, node }: MediaPart,
  neighbours: readonly string[],
): WordPart | undefined {
  const paragraph = paragraphOf(analysis, node);
  const owned = (ns: string, local: string) =>
    Array.from(node.getElementsByTagNameNS(ns, local)).filter(
      (e) => mediaOwner(e) === node && isWordMediaElementActive(e),
    );
  const uris = owned(A, "graphicData").map((g) => g.getAttribute("uri") ?? "");
  const docPr = owned(WP, "docPr")[0];
  // Word names every picture "Grafik 3" or "Picture 3"; only a name someone gave says anything.
  const name = docPr?.getAttribute("name") ?? "";
  const label = [object.alt, object.title, /^\S+ \d+$/u.test(name) ? "" : name]
    .filter(Boolean)
    .join(" ");
  const size = `${centimetres(object.widthPt)}×${centimetres(object.heightPt)} cm`;
  const floating = object.wrap && object.wrap !== "inline" ? " floating" : "";
  const base = { anchor: object.target, access: "ro" as const, paragraph };
  if (uris.some((uri) => CHART_URIS.has(uri))) {
    const data = chartData(context, node);
    const text =
      data === "limit"
        ? `${quoted(object.title || object.alt || "chart")}, data not read (limit)`
        : data
          ? chartValues(data)
          : `${quoted(object.title || object.alt || "chart")}, data not readable`;
    return {
      ...base,
      kind: "chart",
      label: `chart${data && data !== "limit" ? ` ${data.type}` : ""} ${size}${floating}`,
      text: wordCutText(text, WORD_PART_LIMITS.chartBytes),
    };
  }
  if (uris.includes(DIAGRAM_URI))
    return {
      ...base,
      kind: "smartart",
      label: "SmartArt",
      text: "text not readable here",
    };
  const boxes = owned(W, "txbxContent");
  if (
    object.kind === "drawing" &&
    (owned(WPS, "txbx").length || owned(VML, "textbox").length) &&
    boxes.length
  ) {
    const text = boxes.map((box) => nativeVisibleText(box)).join(" ");
    return {
      ...base,
      kind: "text-box",
      label: "text box",
      text: wordCutText(text, WORD_PART_LIMITS.textBoxBytes),
    };
  }
  if (object.kind !== "image") return undefined;
  // The picture's own words count before a caption next to it, which may be another picture's.
  const chartLike =
    CHART_WORDS.test(label) ||
    (!TABLE_WORDS.test(label) &&
      neighbours.some((t) => FIGURE_CAPTION.test(t)));
  const tableLike =
    !chartLike &&
    (TABLE_WORDS.test(label) || neighbours.some((t) => TABLE_CAPTION.test(t)));
  const kind = chartLike
    ? "chart picture"
    : tableLike
      ? "table picture"
      : "picture";
  const alt = object.alt || object.title;
  return {
    ...base,
    kind: "image",
    label: `${kind} ${size}${floating}`,
    text: `${alt ? `alt: ${quoted(wordCutText(alt, WORD_PART_LIMITS.altBytes))}` : "no alt text"}${chartLike || tableLike ? "; values not readable" : ""}`,
  };
}

/** Phrases for the fields, notes, pictures, objects and controls of a block or story. */
function partsOf(
  context: RenderContext,
  analysis: Analysis,
  options: { blockRef?: string; view?: string; neighbours?: readonly string[] },
): WordPart[] {
  const parts: WordPart[] = [];
  for (const field of analysis.fields)
    field.type ||= wordFieldType(field.instruction, context.bookmarks);
  const computed = analysis.fields.filter((f) => isWordComputedField(f.type));
  const tables = computed.filter((f) => TABLE_FIELDS[f.type]);
  for (const field of tables) {
    const from = field.start ? paragraphOf(analysis, field.start) : -1;
    const to = field.end ? paragraphOf(analysis, field.end) : from;
    // Each entry is a paragraph of the field's result; without its bounds, its page references.
    const entries =
      from >= 0 && to >= from
        ? analysis.paragraphs
            .slice(from, to + 1)
            .filter((p) => flat(nativeVisibleText(p)) !== "").length
        : computed.filter((f) => f.type === "PAGEREF").length;
    parts.push({
      kind: "table-field",
      anchor: field.target,
      label: field.type,
      access: "ro",
      text: `${TABLE_FIELDS[field.type]}: ${entries} ${entries === 1 ? "entry" : "entries"}; Word rebuilds it`,
      paragraph: from,
      endParagraph: to,
    });
  }
  // A table's entries carry their own PAGEREF fields; the table is the one part to name.
  for (const field of computed) {
    if (TABLE_FIELDS[field.type] || (tables.length && field.type === "PAGEREF"))
      continue;
    const seq =
      field.type === "SEQ"
        ? /^\s*SEQ\s+([^\s\\]+)/i.exec(field.instruction)?.[1]
        : undefined;
    let text = NO_RESULT_FIELDS.has(field.type)
      ? ""
      : wordCutText(field.result, WORD_PART_LIMITS.fieldBytes);
    const result = flat(field.result);
    if (
      text &&
      options.view !== undefined &&
      result &&
      options.view.split(result).length > 2 &&
      field.start
    ) {
      const offset = viewOffset(analysis, field.start);
      if (offset !== undefined)
        text += ` ${afterText(analysis.view ?? "", offset)}`;
    }
    parts.push({
      kind: "field",
      anchor: field.target,
      label: seq ? `${field.type} ${seq}` : field.type,
      access: "ro",
      text,
      paragraph: field.start ? paragraphOf(analysis, field.start) : -1,
    });
  }
  for (const note of analysis.notes) {
    const storyId = `${note.type}-${note.id}`;
    const number = note.custom ?? String(++context.counters[note.type]);
    const start =
      options.blockRef !== undefined
        ? viewOffset(analysis, note.element)
        : undefined;
    const story = context.stories.get(storyId);
    const where =
      start === undefined ? "" : afterText(analysis.view ?? "", start);
    const text = context.snapshot.fullDocument
      ? where
      : `${where}${where ? "; " : ""}${
          story
            ? `note: ${wordCutText(story.text, WORD_PART_LIMITS.storyBytes)}`
            : "its text is not in this read"
        }`;
    parts.push({
      kind: "note",
      anchor: `story_${storyId}`,
      label: `${note.type} ${number}`,
      access: context.access,
      text,
      excerpt: story ? story.text : "",
      paragraph: paragraphOf(analysis, note.element),
      note: { storyId, number, ...(start !== undefined ? { start } : {}) },
    });
  }
  for (const item of analysis.media) {
    const part = mediaPart(context, analysis, item, options.neighbours ?? []);
    if (part) parts.push(part);
  }
  for (const object of analysis.objects)
    parts.push({
      kind: "object",
      anchor: object.target,
      label: `embedded object${object.progId ? ` ${object.progId}` : ""}`,
      access: "ro",
      text: "content not readable",
      paragraph: paragraphOf(analysis, object.element),
    });
  for (const control of analysis.controls)
    parts.push({
      kind: "control",
      anchor: control.target,
      label: `locked content control${control.alias ? ` ${quoted(control.alias)}` : ""}`,
      access: "ro",
      text: wordCutText(control.text, WORD_PART_LIMITS.fieldBytes),
      paragraph: -1,
    });
  return parts;
}

const phrase = (part: WordPart) =>
  wordPartLine(part.anchor, part.label, part.access, part.text);

/** At most phrasesPerBlock phrases; a cut always leaves a marker that says how many. */
export function wordHoldsPhrases(parts: readonly WordPart[]): string[] {
  const max = WORD_PART_LIMITS.phrasesPerBlock;
  const phrases = parts.map(phrase);
  return phrases.length <= max
    ? phrases
    : [
        ...phrases.slice(0, max),
        `+${phrases.length - max} more: see this block's objects`,
      ];
}

// ----------------------------------------------------------------------------- the snapshot's parts

export interface WordStoryParts {
  access: WordPartAccess;
  /** A note's number as Word shows it, or its custom mark. */
  number?: string;
  /** Where a note is referenced: the block and the UTF-16 offset in its text (WordStoryAnchor). */
  anchors?: { block: string; start?: number }[];
  /** Which sections show a header or footer, such as "section-2 default (inherited)". */
  usedBy?: string[];
  holds?: string[];
}

export interface WordSectionStoryUse {
  section: number;
  slot: "header" | "footer";
  type: "default" | "first" | "even";
  storyId: string;
  inherited: boolean;
}

export interface WordSnapshotParts {
  /** Block ref → phrases, only for blocks that hold a part. */
  holds: ReadonlyMap<string, readonly string[]>;
  /** Block ref → its parts, in phrase order. */
  blockParts: ReadonlyMap<string, readonly WordPart[]>;
  /** Story id → its keys; comments are left out. */
  stories: ReadonlyMap<string, WordStoryParts>;
  /** For each layout section (by index), the headers and footers it shows. */
  sectionStories: readonly (readonly WordSectionStoryUse[])[];
  /** Block index → its layout section index. */
  sectionOfBlock: readonly number[];
  access: WordPartAccess;
  /** A fixed sentence for a read that lacks parts; never document text. */
  note?: string;
}

const PARTS_UNAVAILABLE =
  "Notes, fields, pictures, headers and footers could not be listed for this copy.";

/** Why a read of this capture lacks parts, as a fixed sentence; undefined when it lacks none. */
export function wordPartsNote(
  snapshot: WordAuthoringSnapshot,
  notesRead = true,
): string | undefined {
  if (snapshot.fullDocument) return undefined;
  const lacking = notesRead
    ? "Headers and footers are"
    : "Headers, footers and notes are";
  const reason = bodyReasons.get(snapshot);
  return `${lacking} not in this read: ${
    reason === "package-blocked"
      ? "Word for the web did not share the whole file."
      : reason === "after-apply"
        ? "it was taken from the body after the last change."
        : "only the document body was read."
  }`;
}

/** For each section, the header and footer of each kind it shows, its own or the previous one's. */
function sectionStoryUses(
  sections: readonly WordSectionSource[],
  evenAndOdd: boolean,
): WordSectionStoryUse[][] {
  const current: Record<string, string | undefined> = {};
  return sections.map((section, i) => {
    const uses: WordSectionStoryUse[] = [];
    for (const slot of ["header", "footer"] as const)
      for (const type of ["default", "first", "even"] as const) {
        const own = (slot === "header" ? section.headers : section.footers)[
          type
        ];
        const key = `${slot}:${type}`;
        const inherited = !own;
        if (own) current[key] = own;
        const storyId = current[key];
        if (!storyId) continue;
        if (type === "first" && !section.layout.differentFirstPage) continue;
        if (type === "even" && !evenAndOdd) continue;
        uses.push({ section: i + 1, slot, type, storyId, inherited });
      }
    return uses;
  });
}

function storyRoot(story: WordStorySource): string {
  return `story_${story.id}`;
}

function contextFor(snapshot: WordAuthoringSnapshot): RenderContext {
  return {
    snapshot,
    bookmarks: wordSnapshotBookmarks(snapshot),
    access: wordStoryAccess(snapshot),
    counters: { footnote: 0, endnote: 0 },
    stories: new Map((snapshot.stories ?? []).map((s) => [s.id, s])),
    pkg: wordPackageReader(snapshot.ooxml),
    charts: { read: 0 },
    owner: "/word/document.xml",
  };
}

/** The texts of the blocks around a block: a caption there names what a picture shows. */
const neighboursOf = (snapshot: WordAuthoringSnapshot, index: number) => [
  snapshot.blocks[index - 1]?.text ?? "",
  snapshot.blocks[index + 1]?.text ?? "",
];

const computed = new WeakMap<WordAuthoringSnapshot, WordSnapshotParts>();

/**
 * The parts of a capture for its JSON reads, computed once. A failure leaves a fixed note and
 * never fails the read.
 */
export function wordSnapshotParts(
  snapshot: WordAuthoringSnapshot,
): WordSnapshotParts {
  const cached = computed.get(snapshot);
  if (cached) return cached;
  let parts: WordSnapshotParts;
  try {
    parts = collect(snapshot);
  } catch {
    parts = {
      holds: new Map(),
      blockParts: new Map(),
      stories: new Map(),
      sectionStories: [],
      sectionOfBlock: [],
      access: "ro",
      note: PARTS_UNAVAILABLE,
    };
  }
  computed.set(snapshot, parts);
  return parts;
}

function collect(snapshot: WordAuthoringSnapshot): WordSnapshotParts {
  const context = contextFor(snapshot);
  const holds = new Map<string, readonly string[]>();
  const blockParts = new Map<string, readonly WordPart[]>();
  const anchors = new Map<string, { block: string; start?: number }[]>();
  const numbers = new Map<string, string>();
  snapshot.blocks.forEach((block, index) => {
    if (!PART_MARKERS.test(block.xml)) return;
    const analysis = analysisOf(block, block.ref);
    if (!analysis) return;
    const parts = partsOf(context, analysis, {
      blockRef: block.ref,
      view: block.text,
      neighbours: neighboursOf(snapshot, index),
    });
    for (const part of parts) {
      if (!part.note) continue;
      const list = anchors.get(part.note.storyId) ?? [];
      list.push({
        block: block.ref,
        ...(part.note.start !== undefined ? { start: part.note.start } : {}),
      });
      anchors.set(part.note.storyId, list);
      if (!numbers.has(part.note.storyId))
        numbers.set(part.note.storyId, part.note.number);
    }
    if (!parts.length) return;
    blockParts.set(block.ref, parts);
    holds.set(block.ref, wordHoldsPhrases(parts));
  });
  const settings = context.pkg.part("/word/settings.xml");
  const evenAndOdd = settings
    ? Array.from(settings.getElementsByTagNameNS(W, "evenAndOddHeaders")).some(
        (e) => !["0", "false", "off"].includes(attr(e)),
      )
    : false;
  const sections = snapshot.fullDocument ? (snapshot.sections ?? []) : [];
  const sectionStories = sectionStoryUses(sections, evenAndOdd);
  const stories = new Map<string, WordStoryParts>();
  if (snapshot.fullDocument)
    for (const story of snapshot.stories ?? []) {
      if (story.type === "comment") continue;
      const analysis = PART_MARKERS.test(story.xml)
        ? analysisOf(story, storyRoot(story))
        : undefined;
      const storyParts = analysis
        ? partsOf(
            {
              ...context,
              owner: story.part,
              counters: { footnote: 0, endnote: 0 },
            },
            analysis,
            {},
          ).filter((p) => p.kind !== "note")
        : [];
      const uses = sectionStories
        .flat()
        .filter((use) => use.storyId === story.id)
        .map(
          (use) =>
            `section-${use.section} ${use.type}${use.inherited ? " (inherited)" : ""}`,
        );
      const max = WORD_PART_LIMITS.usedBy;
      stories.set(story.id, {
        access: context.access,
        ...(numbers.has(story.id) ? { number: numbers.get(story.id) } : {}),
        ...(anchors.has(story.id) ? { anchors: anchors.get(story.id) } : {}),
        ...(story.type === "header" || story.type === "footer"
          ? {
              usedBy:
                uses.length > max
                  ? [...uses.slice(0, max), `+${uses.length - max} more`]
                  : uses,
            }
          : {}),
        ...(storyParts.length ? { holds: wordHoldsPhrases(storyParts) } : {}),
      });
    }
  const sectionOfBlock: number[] = [];
  let section = 0;
  for (const block of snapshot.blocks) {
    sectionOfBlock.push(section);
    if (
      section < sections.length - 1 &&
      sections[section].afterBlock === block.ref
    )
      section++;
  }
  const notesRead = [...anchors.keys()].every((id) => context.stories.has(id));
  const note = wordPartsNote(snapshot, notesRead);
  return {
    holds,
    blockParts,
    stories,
    sectionStories,
    sectionOfBlock,
    access: context.access,
    ...(note ? { note } : {}),
  };
}

/** A note's line for a section read: on the page of the block that references it. */
export function wordNoteLines(
  snapshot: WordAuthoringSnapshot,
  blockRef: string,
): string[] {
  const parts = wordSnapshotParts(snapshot).blockParts.get(blockRef) ?? [];
  const stories = new Map((snapshot.stories ?? []).map((s) => [s.id, s]));
  return parts.flatMap((part) => {
    if (!part.note) return [];
    const story = stories.get(part.note.storyId);
    if (!story) return [];
    return [
      wordPartLine(
        part.anchor,
        `${part.label} at ${blockRef}`,
        part.access,
        wordCutText(
          story.text,
          WORD_PART_LIMITS.noteBytes,
          snapshot.fullDocument ? part.anchor : undefined,
        ),
      ),
    ];
  });
}

/** Header and footer lines for the layout sections of blocks [from, to), each story once, within
 * headerFooterBytes; what does not fit is named in a last line. */
export function wordHeaderFooterLines(
  snapshot: WordAuthoringSnapshot,
  from: number,
  to: number,
): string[] {
  const parts = wordSnapshotParts(snapshot);
  if (!parts.sectionStories.length) return [];
  const first = parts.sectionOfBlock[from] ?? 0;
  const last = parts.sectionOfBlock[Math.max(from, to - 1)] ?? first;
  const stories = new Map((snapshot.stories ?? []).map((s) => [s.id, s]));
  const seen = new Set<string>();
  const lines: string[] = [];
  const left: string[] = [];
  let bytes = 0;
  for (let s = first; s <= last; s++)
    for (const use of parts.sectionStories[s] ?? []) {
      if (seen.has(use.storyId)) continue;
      seen.add(use.storyId);
      const story = stories.get(use.storyId);
      if (!story) continue;
      const kind = `${use.type === "default" ? "" : `${use.type}-page `}${use.slot} section-${use.section}`;
      const line = wordPartLine(
        `story_${story.id}`,
        kind,
        parts.access,
        wordCutText(
          story.text,
          WORD_PART_LIMITS.storyBytes,
          `story_${story.id}`,
        ),
      );
      if (bytes + utf8(line) + 1 > WORD_PART_LIMITS.headerFooterBytes) {
        left.push(`story_${story.id}`);
        continue;
      }
      bytes += utf8(line) + 1;
      lines.push(line);
    }
  if (left.length)
    lines.push(
      `[parts] +${left.length} more headers and footers not sent (limit): ${left.join(", ")}`,
    );
  return lines;
}

// ----------------------------------------------------------------------------- excerpt data

/** One body paragraph as the excerpt pairs it with Word's paragraph of the same position. */
export interface WordPartParagraph {
  letters: string;
  marked: string;
  marks: number;
  sectionEnd: boolean;
  /** Excerpt lines: notes, pictures, charts and text boxes in this paragraph. */
  lines: { label: string; text: string; kind: WordPart["kind"] }[];
  /** A table of contents, figures or authorities starts here and spans this many paragraphs. */
  table?: { label: string; text: string; paragraphs: number };
}

export interface WordParagraphParts {
  paragraphs: readonly WordPartParagraph[];
  /** For each layout section: its header and footer lines, with the story each shows. */
  sections: readonly {
    label: string;
    storyId: string;
    text: string;
  }[][];
  note?: string;
}

const paragraphPartsCache = new WeakMap<
  WordAuthoringSnapshot,
  WordParagraphParts
>();

/** Every body paragraph of the capture in document order, text-box paragraphs left out. */
export function wordParagraphParts(
  snapshot: WordAuthoringSnapshot,
): WordParagraphParts {
  const cached = paragraphPartsCache.get(snapshot);
  if (cached) return cached;
  let result: WordParagraphParts;
  try {
    result = collectParagraphs(snapshot);
  } catch {
    result = { paragraphs: [], sections: [], note: PARTS_UNAVAILABLE };
  }
  paragraphPartsCache.set(snapshot, result);
  return result;
}

function collectParagraphs(
  snapshot: WordAuthoringSnapshot,
): WordParagraphParts {
  const context = contextFor(snapshot);
  const paragraphs: WordPartParagraph[] = [];
  snapshot.blocks.forEach((block, index) => {
    const analysis =
      block.type === "native" || PART_MARKERS.test(block.xml)
        ? analysisOf(block, block.ref)
        : undefined;
    if (!analysis) {
      paragraphs.push({
        letters: Array.from(block.text.matchAll(/\p{L}/gu), (m) => m[0])
          .slice(0, 64)
          .join(""),
        marked: flat(block.text),
        marks: 0,
        sectionEnd: false,
        lines: [],
      });
      return;
    }
    const parts = partsOf(context, analysis, {
      neighbours: neighboursOf(snapshot, index),
    });
    const own: WordPartParagraph[] = analysis.paragraphs.map((p) => ({
      ...paragraphText(
        p,
        context.bookmarks,
        Array.from(p.children).some(
          (c) =>
            isW(c, "pPr") &&
            Array.from(c.children).some((e) => isW(e, "sectPr")),
        ),
      ),
      lines: [],
    }));
    for (const part of parts) {
      const at = own[part.paragraph];
      if (!at) continue;
      if (part.kind === "table-field") {
        at.table ??= {
          label: part.label,
          text: part.text,
          paragraphs: Math.max(
            1,
            (part.endParagraph ?? part.paragraph) - part.paragraph + 1,
          ),
        };
        continue;
      }
      if (
        part.kind === "note" ||
        part.kind === "image" ||
        part.kind === "chart" ||
        part.kind === "text-box" ||
        part.kind === "smartart" ||
        part.kind === "object"
      )
        at.lines.push({
          kind: part.kind,
          label: part.label,
          text: part.kind === "note" ? (part.excerpt ?? "") : part.text,
        });
    }
    paragraphs.push(...own);
  });
  const settings = context.pkg.part("/word/settings.xml");
  const evenAndOdd = settings
    ? Array.from(settings.getElementsByTagNameNS(W, "evenAndOddHeaders")).some(
        (e) => !["0", "false", "off"].includes(attr(e)),
      )
    : false;
  const stories = context.stories;
  const sections = sectionStoryUses(snapshot.sections ?? [], evenAndOdd).map(
    (uses) =>
      uses.flatMap((use) => {
        const story = stories.get(use.storyId);
        if (!story) return [];
        const analysis = analysisOf(story, storyRoot(story));
        const text = analysis
          ? analysis.paragraphs
              .map((p) => paragraphText(p, context.bookmarks, false).marked)
              .filter(Boolean)
              .join(" ")
          : flat(story.text);
        return [
          {
            label: `${use.type === "default" ? "" : `${use.type}-page `}${use.slot}`,
            storyId: story.id,
            text,
          },
        ];
      }),
  );
  return {
    paragraphs,
    sections,
    ...(snapshot.fullDocument ? {} : { note: wordPartsNote(snapshot) }),
  };
}
