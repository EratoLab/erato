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
  parseWordXml,
  wordNumberText,
  wordPackageReader,
} from "./wordPackageParts";
import { wordStyleLanguage } from "./wordStyleProfile";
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
 * the write side and the plan flags use (field-N, image-N, drawing-N, story_footnote-<id>, ...; an
 * embedded object, which has no such address, by its block) and marked read-only ("ro") as the
 * write guard keeps it, or changeable on the user's own request ("own"). The JSON block text never
 * changes: parts go into keys of their own. Computed once per capture, at Send, where the complete
 * read is paged, and only for a package that advertises the facet argument read_parts.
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
  /** Where notes and repeated fields stand is worked out for this long in all at Send; blocks
   * after that go without. */
  anchorMs: 250,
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
const MC = "http://schemas.openxmlformats.org/markup-compatibility/2006";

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
/** Whole words only: "Grafiken", "Graphical" or "Landkreise" say nothing about a chart. */
const CHART_WORDS =
  /(?<!\p{L})(\p{L}*diagramm\p{L}*|charts?|graphs?|schaubild\p{L}*)(?!\p{L})/iu;
const TABLE_WORDS = /(?<!\p{L})(tabelle\p{L}*|tables?)(?!\p{L})/iu;
const FIGURE_CAPTION =
  /^\s*(abbildung|abb\.|figure|fig\.|chart|grafik)\s+[\d.]+\s*[:.–-]?\s*(.*)$/iu;
const TABLE_CAPTION = /^\s*(tabelle|table)\s/i;
/** Word's own alt text for a picture: a guess, not the author's description. */
const AUTOMATIC_ALT =
  /(automatisch generierte beschreibung|description automatically generated)\.?\s*$/iu;
/** Blocks whose XML can hold a part; other blocks are plain paragraphs. A note's own text names
 * the "FootnoteReference" style, which is no reference. */
const PART_MARKERS =
  /fldChar|fldSimple|[<:](?:foot|end)noteReference\b|<w:drawing|<w:pict|<w:object|w:lock\b|txbxContent/;

const encoder = new TextEncoder();
const utf8 = (value: string) => encoder.encode(value).length;
const isW = (e: Element, local: string) =>
  e.namespaceURI === W && e.localName === local;
const attr = (e: Element | undefined, name = "val") =>
  e?.getAttributeNS(W, name) ?? "";
const child = (e: Element | undefined, local: string) =>
  Array.from(e?.children ?? []).find((c) => isW(c, local));
const flat = (text: string) => text.replace(/\s+/gu, " ").trim();
/** Author text in a phrase is quoted as JSON, so it cannot close the quote or start a phrase. */
const quoted = (text: string) => JSON.stringify(text);
const now = () => globalThis.performance?.now() ?? Date.now();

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

/** One part as a line: `[<anchor>|<kind>, <ro|own>] <text>`. The kind never holds author text. */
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

export const wordBodyCaptureReason = (
  snapshot: WordAuthoringSnapshot,
): WordBodyCaptureReason | undefined => bodyReasons.get(snapshot);

const completeWithoutParts = new WeakSet<WordAuthoringSnapshot>();

/** The complete read of this capture goes without its parts: with them it would be too large. */
export function noteWordCompleteReadWithoutParts(
  snapshot: WordAuthoringSnapshot,
): void {
  completeWithoutParts.add(snapshot);
}

/** What a complete read says when it was sent without its parts. */
export const wordCompleteReadPartsNote = (
  snapshot: WordAuthoringSnapshot,
): string | undefined =>
  completeWithoutParts.has(snapshot)
    ? "Notes, fields, pictures and other parts are not listed in this complete read: with them it would be too large. A section or target read of a block lists them."
    : undefined;

/**
 * Whether the user's own request may change this capture's notes, headers and footers: only on
 * Windows and Mac, with the whole file read, without Track Changes and with the import allowed,
 * because stories are written only by the import there. Everything else is read-only. Pictures,
 * text boxes and content controls the write guard lets through follow the same rule.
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
  objects: { progId: string; element: Element }[];
  controls: {
    target: string;
    alias: string;
    text: string;
    lock: "content" | "control" | "both";
  }[];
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

/** The fallback copy of an object Word also has as a choice: a group, canvas or chart drawn again
 * for older versions. It is the same object, listed once. */
function inFallback(element: Element): boolean {
  let below: Element = element;
  for (let e = element.parentElement; e; below = e, e = e.parentElement) {
    if (e.namespaceURI !== MC || e.localName !== "AlternateContent") continue;
    return (
      below.namespaceURI === MC &&
      below.localName === "Fallback" &&
      Array.from(e.children).some(
        (c) => c.namespaceURI === MC && c.localName === "Choice",
      )
    );
  }
  return false;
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
  const root = parseWordXml(xml);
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
  // Numbered as the inventory numbers them; a fallback copy keeps its number and is left out.
  const media =
    objects.length === mediaNodes.length
      ? objects
          .map((object, k) => ({ object, node: mediaNodes[k] }))
          .filter(({ node }) => !inFallback(node))
      : [];
  return {
    root,
    nodes,
    paragraphs,
    paragraphIndex: new Map(paragraphs.map((p, k) => [p, k])),
    fields,
    notes,
    media,
    objects: activeDescendants(root, W, "object")
      .filter((element) => !inFallback(element))
      .map((element) => ({
        progId:
          element
            .getElementsByTagNameNS(OFFICE, "OLEObject")[0]
            ?.getAttribute("ProgID") ?? "",
        element,
      })),
    controls: structures.flatMap((o) =>
      o.kind === "content-control" && o.lock && o.lock !== "none"
        ? [
            {
              target: o.target,
              alias: o.title ?? "",
              text: o.text ?? "",
              lock: o.lock,
            },
          ]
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

/** Puts a one-character sentinel just before `marker`; returns what to take out again. */
function insertSentinel(marker: Element, char: string): Element {
  const doc = marker.ownerDocument;
  const sentinel = doc.createElementNS(W, "w:t");
  sentinel.textContent = char;
  let inserted: Element = sentinel;
  if (isW(marker, "fldSimple")) {
    const run = doc.createElementNS(W, "w:r");
    run.append(sentinel);
    inserted = run;
  }
  marker.parentNode?.insertBefore(inserted, marker);
  return inserted;
}

/** One marker at a time: the view is built again for each. */
function viewOffset(analysis: Analysis, marker: Element): number | undefined {
  const view = (analysis.view ??= wordNoteAnchorText(analysis.nodes));
  const inserted = insertSentinel(marker, "");
  try {
    const marked = wordNoteAnchorText(analysis.nodes);
    if (marked.length !== view.length + 1) return undefined;
    let k = 0;
    while (k < view.length && marked[k] === view[k]) k++;
    return k;
  } finally {
    inserted.remove();
  }
}

/**
 * Where each marker stands in the block's view text, in UTF-16 units as WordStoryAnchor counts,
 * from one build of the view: each marker gets a sentinel of its own, and the sentinels are taken
 * out again. A hidden or deleted marker has none.
 */
function viewOffsets(
  analysis: Analysis,
  markers: readonly Element[],
): Map<Element, number> {
  const offsets = new Map<Element, number>();
  if (!markers.length) return offsets;
  const view = (analysis.view ??= wordNoteAnchorText(analysis.nodes));
  const used = new Set(view);
  const chars: string[] = [];
  for (
    let code = 0xe000;
    code <= 0xf8ff && chars.length < markers.length;
    code++
  )
    if (!used.has(String.fromCharCode(code)))
      chars.push(String.fromCharCode(code));
  if (chars.length < markers.length) return offsets;
  const owner = new Map(markers.map((m, k) => [chars[k], m]));
  const inserted = markers.map((m, k) => insertSentinel(m, chars[k]));
  let marked: string;
  try {
    marked = wordNoteAnchorText(analysis.nodes);
  } finally {
    for (const e of inserted) e.remove();
  }
  let plain = "";
  for (let k = 0; k < marked.length; k++) {
    const marker = owner.get(marked[k]);
    if (marker) offsets.set(marker, plain.length);
    else plain += marked[k];
  }
  if (plain === view) return offsets;
  // A sentinel changed the view around it (a break at a paragraph's end): one marker at a time.
  offsets.clear();
  for (const marker of markers) {
    const offset = viewOffset(analysis, marker);
    if (offset !== undefined) offsets.set(marker, offset);
  }
  return offsets;
}

const afterText = (view: string, offset: number) => {
  // Only the text just before counts: a block of many paragraphs is not copied for each note.
  const near = flat(view.slice(Math.max(0, offset - 400), offset));
  const before = near || offset <= 400 ? near : flat(view.slice(0, offset));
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

/** A story's text as its lines show it: computed field results marked, never as typed text. */
function storyText(
  story: WordStorySource,
  bookmarks: ReadonlySet<string>,
): string {
  const analysis = analysisOf(story, storyRoot(story));
  return analysis
    ? analysis.paragraphs
        .map((p) => paragraphText(p, bookmarks, false).marked)
        .filter(Boolean)
        .join(" ")
    : flat(story.text);
}

// ----------------------------------------------------------------------------- note numbers

type NoteType = "footnote" | "endnote";
interface NoteSettings {
  format: string;
  start: number;
  restart: string;
}

/** A footnotePr or endnotePr over the settings it inherits. */
function noteSettings(
  element: Element | undefined,
  base: NoteSettings,
): NoteSettings {
  const start = Number(attr(child(element, "numStart")));
  return {
    format: attr(child(element, "numFmt")) || base.format,
    start:
      Number.isSafeInteger(start) && start >= 0 && child(element, "numStart")
        ? start
        : base.start,
    restart: attr(child(element, "numRestart")) || base.restart,
  };
}

/**
 * Notes numbered as Word shows them: the number format and start of the settings and of each
 * section, restarting in each section where Word does. Endnotes are lower roman unless set
 * otherwise. Where numbers restart on each page, or the format is one Word documents rarely use,
 * a note is counted in document order instead of numbered.
 */
class NoteNumbers {
  private readonly settings: Record<NoteType, NoteSettings[]>;
  private readonly count = { footnote: 0, endnote: 0 };
  private readonly ordinal = { footnote: 0, endnote: 0 };
  private readonly section = { footnote: -1, endnote: -1 };
  constructor(
    settingsPart: Element | undefined,
    sections: readonly WordSectionSource[],
  ) {
    const defaults: Record<NoteType, NoteSettings> = {
      footnote: { format: "decimal", start: 1, restart: "continuous" },
      endnote: { format: "lowerRoman", start: 1, restart: "continuous" },
    };
    const sectPrs = sections.map((s) => parseWordXml(s.xml));
    this.settings = {
      footnote: [],
      endnote: [],
    };
    for (const type of ["footnote", "endnote"] as const) {
      const document = noteSettings(
        child(settingsPart, `${type}Pr`),
        defaults[type],
      );
      this.settings[type] = sectPrs.length
        ? sectPrs.map((sectPr) =>
            noteSettings(child(sectPr, `${type}Pr`), document),
          )
        : [document];
    }
  }
  /** The next note of `type` in the layout section `section`: its number, or none, and its label. */
  next(type: NoteType, section: number): { number?: string; label: string } {
    const all = this.settings[type];
    const own = all[Math.min(Math.max(0, section), all.length - 1)];
    this.ordinal[type]++;
    if (own.restart === "eachSect" && section !== this.section[type])
      this.count[type] = 0;
    this.section[type] = section;
    const value = own.start + this.count[type]++;
    const number = all.some((s) => s.restart === "eachPage")
      ? undefined
      : wordNumberText(value, own.format);
    return number === undefined
      ? { label: `${type} #${this.ordinal[type]} in document order` }
      : { number, label: `${type} ${number}` };
  }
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
  note?: { storyId: string; number?: string; start?: number };
}

interface RenderContext {
  snapshot: WordAuthoringSnapshot;
  bookmarks: ReadonlySet<string>;
  access: WordPartAccess;
  notes: NoteNumbers;
  stories: ReadonlyMap<string, WordStorySource>;
  pkg: ReturnType<typeof wordPackageReader>;
  charts: { read: number };
  owner: string;
  /** Time spent working out where notes and fields stand, and whether some went without. */
  anchors: { spent: number; cut: boolean };
  decimal: () => string;
}

const centimetres = (points: number | undefined) =>
  points === undefined
    ? "?"
    : (Math.round((points / 72) * 25.4) / 10).toFixed(1);

function chartData(
  context: RenderContext,
  node: Element,
): { chart: WordChartData; linked: boolean } | "limit" | undefined {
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
    const chart = space
      ? readWordChart(space, { decimal: context.decimal() })
      : undefined;
    if (!chart || !target) return undefined;
    const data = Array.from(space!.children).find(
      (e) => e.namespaceURI === C && e.localName === "externalData",
    );
    const linked =
      !!data &&
      context.pkg.external(target).has(data.getAttributeNS(R, "id") ?? "");
    return { chart, linked };
  } catch {
    return undefined;
  }
}

function chartValues(chart: WordChartData): string {
  const series = chart.series.map((s) => {
    const about = [
      ...(s.name ? [`series ${quoted(s.name)}`] : []),
      ...(s.format ? [`values ${quoted(s.format)}`] : []),
    ].join(", ");
    if (s.uncached)
      return `values not saved with the chart${about ? ` (${about})` : ""}`;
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
    return `${shown.join(" · ")}${about ? ` (${about})` : ""}`;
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
  const alt = object.alt || object.title || "";
  const automatic = AUTOMATIC_ALT.test(alt);
  const label = [
    automatic ? "" : object.alt,
    object.title,
    /^\S+ \d+$/u.test(name) ? "" : name,
  ]
    .filter(Boolean)
    .join(" ");
  const size = `${centimetres(object.widthPt)}×${centimetres(object.heightPt)} cm`;
  const floating = object.wrap && object.wrap !== "inline" ? " floating" : "";
  // The write guard keeps charts, SmartArt and embedded objects as they are; pictures and text
  // boxes it lets through, as far as stories go.
  const base = { anchor: object.target, paragraph };
  if (uris.some((uri) => CHART_URIS.has(uri))) {
    const data = chartData(context, node);
    const text =
      data === "limit"
        ? `${quoted(object.title || object.alt || "chart")}, data not read (limit)`
        : data
          ? `${chartValues(data.chart)}${data.linked ? "; linked to an Excel file, values as last saved" : ""}`
          : `${quoted(object.title || object.alt || "chart")}, data not readable`;
    return {
      ...base,
      access: "ro",
      kind: "chart",
      label: `${data && data !== "limit" && data.linked ? "linked " : ""}chart${data && data !== "limit" ? ` ${data.chart.type}` : ""} ${size}${floating}`,
      text: wordCutText(text, WORD_PART_LIMITS.chartBytes),
    };
  }
  if (uris.includes(DIAGRAM_URI))
    return {
      ...base,
      access: "ro",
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
      access: context.access,
      kind: "text-box",
      label: "text box",
      text: wordCutText(text, WORD_PART_LIMITS.textBoxBytes),
    };
  }
  if (object.kind !== "image") return undefined;
  // A caption next to the picture counts only when it names a chart; it may be another picture's.
  const captions = neighbours.flatMap((t) => {
    const m = FIGURE_CAPTION.exec(t);
    return m ? [m[2]] : [];
  });
  // Word's own alt text says "Diagramm" only when it saw one.
  const chartLike =
    CHART_WORDS.test(automatic ? alt : label) ||
    (!TABLE_WORDS.test(label) &&
      captions.some((caption) => CHART_WORDS.test(caption)));
  const tableLike =
    !chartLike &&
    (TABLE_WORDS.test(label) || neighbours.some((t) => TABLE_CAPTION.test(t)));
  const kind = chartLike
    ? "chart picture"
    : tableLike
      ? "table picture"
      : "picture";
  return {
    ...base,
    // A chart or table baked into a picture changes only by a new picture: its values and alt
    // text are read-only, so a cheaper model does not rewrite the alt text instead (benchmark,
    // results-shipped.md). A plain picture stays the reader's own.
    access: chartLike || tableLike ? "ro" : context.access,
    kind: "image",
    label: `${kind} ${size}${floating}`,
    text: `${alt ? `alt: ${quoted(wordCutText(alt, WORD_PART_LIMITS.altBytes))}` : "no alt text"}${chartLike || tableLike ? "; values not readable" : ""}`,
  };
}

/** Phrases for the fields, notes, pictures, objects and controls of a block or story. `owner` is
 * the block or story ref; with `view`, where notes and repeated fields stand is worked out. */
function partsOf(
  context: RenderContext,
  analysis: Analysis,
  options: {
    owner: string;
    section?: number;
    view?: string;
    neighbours?: readonly string[];
  },
): WordPart[] {
  const parts: WordPart[] = [];
  for (const field of analysis.fields)
    field.type ||= wordFieldType(field.instruction, context.bookmarks);
  const computed = analysis.fields.filter((f) => isWordComputedField(f.type));
  const tables = computed.filter((f) => TABLE_FIELDS[f.type]);
  // A table's entries carry their own PAGEREF fields; the table is the one part to name.
  const named = computed.filter(
    (f) => !TABLE_FIELDS[f.type] && !(tables.length && f.type === "PAGEREF"),
  );
  // Where repeated field results and note references stand, worked out in one build of the view.
  const view = options.view;
  const repeated = (field: FieldPart) => {
    const result = flat(field.result);
    return (
      view !== undefined &&
      !NO_RESULT_FIELDS.has(field.type) &&
      !!result &&
      view.split(result).length > 2
    );
  };
  let offsets = new Map<Element, number>();
  if (view !== undefined) {
    const markers = [
      ...named.flatMap((f) => (repeated(f) && f.start ? [f.start] : [])),
      ...analysis.notes.map((n) => n.element),
    ];
    if (markers.length && context.anchors.spent > WORD_PART_LIMITS.anchorMs)
      context.anchors.cut = true;
    else if (markers.length) {
      const started = now();
      offsets = viewOffsets(analysis, markers);
      context.anchors.spent += now() - started;
    }
  }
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
  for (const field of named) {
    const seq =
      field.type === "SEQ"
        ? /^\s*SEQ\s+([^\s\\]+)/i.exec(field.instruction)?.[1]
        : undefined;
    let text = NO_RESULT_FIELDS.has(field.type)
      ? ""
      : wordCutText(field.result, WORD_PART_LIMITS.fieldBytes);
    const offset = field.start ? offsets.get(field.start) : undefined;
    if (text && offset !== undefined)
      text += ` ${afterText(analysis.view ?? "", offset)}`;
    parts.push({
      kind: "field",
      anchor: field.target,
      // A sequence's name is the author's: only a plain identifier goes into the kind.
      label:
        seq && /^[\p{L}\p{N}_]{1,24}$/u.test(seq)
          ? `${field.type} ${seq}`
          : field.type,
      access: "ro",
      text,
      paragraph: field.start ? paragraphOf(analysis, field.start) : -1,
    });
  }
  for (const note of analysis.notes) {
    const storyId = `${note.type}-${note.id}`;
    const numbered = note.custom
      ? { number: note.custom, label: `${note.type} with its own mark` }
      : context.notes.next(note.type, options.section ?? 0);
    const start = offsets.get(note.element);
    const story = context.stories.get(storyId);
    const where = [
      ...(note.custom ? [`mark ${quoted(note.custom)}`] : []),
      ...(start === undefined ? [] : [afterText(analysis.view ?? "", start)]),
    ].join("; ");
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
      label: numbered.label,
      access: context.access,
      text,
      excerpt: story ? story.text : "",
      paragraph: paragraphOf(analysis, note.element),
      note: {
        storyId,
        ...(numbered.number !== undefined ? { number: numbered.number } : {}),
        ...(start !== undefined ? { start } : {}),
      },
    });
  }
  for (const item of analysis.media) {
    const part = mediaPart(context, analysis, item, options.neighbours ?? []);
    if (part) parts.push(part);
  }
  // The write side has no address for an embedded object; its block is where it stands.
  for (const object of analysis.objects)
    parts.push({
      kind: "object",
      anchor: options.owner,
      label: "embedded object",
      access: "ro",
      text: `${object.progId ? `${quoted(object.progId)}; ` : ""}content not readable`,
      paragraph: paragraphOf(analysis, object.element),
    });
  // The write guard refuses new content in a control locked for content, and deleting one locked
  // as a control; the content of a control locked only as a control is the user's to change.
  for (const control of analysis.controls)
    parts.push({
      kind: "control",
      anchor: control.target,
      label: "locked content control",
      access: control.lock === "control" ? context.access : "ro",
      text: [
        `${control.alias ? `${quoted(control.alias)}: ` : ""}${wordCutText(control.text, WORD_PART_LIMITS.fieldBytes)}`,
        ...(control.lock === "control"
          ? ["content editable, control cannot be deleted"]
          : []),
      ].join("; "),
      paragraph: -1,
    });
  return parts;
}

const phrase = (part: WordPart) =>
  wordPartLine(part.anchor, part.label, part.access, part.text);

/** What a block's phrases show first: what a read cannot see elsewhere, fields last. */
const PHRASE_ORDER: Record<WordPart["kind"], number> = {
  note: 0,
  chart: 1,
  image: 2,
  "text-box": 3,
  smartart: 4,
  object: 5,
  control: 6,
  "table-field": 7,
  field: 8,
};
const kindNames = (part: WordPart): [string, string] =>
  part.kind === "note"
    ? part.label.startsWith("endnote")
      ? ["endnote", "endnotes"]
      : ["footnote", "footnotes"]
    : part.kind === "image"
      ? ["picture", "pictures"]
      : part.kind === "text-box"
        ? ["text box", "text boxes"]
        : part.kind === "smartart"
          ? ["SmartArt", "SmartArt"]
          : part.kind === "object"
            ? ["embedded object", "embedded objects"]
            : part.kind === "control"
              ? ["content control", "content controls"]
              : part.kind === "chart"
                ? ["chart", "charts"]
                : ["field", "fields"];

/** At most phrasesPerBlock phrases, notes and pictures before fields; a cut names each kind it
 * left out and where to read it. */
export function wordHoldsPhrases(parts: readonly WordPart[]): string[] {
  const max = WORD_PART_LIMITS.phrasesPerBlock;
  const ordered = parts
    .map((part, k) => ({ part, k }))
    .sort(
      (a, b) =>
        PHRASE_ORDER[a.part.kind] - PHRASE_ORDER[b.part.kind] || a.k - b.k,
    )
    .map(({ part }) => part);
  if (ordered.length <= max) return ordered.map(phrase);
  const left = new Map<string, { plural: string; anchors: string[] }>();
  for (const part of ordered.slice(max)) {
    const [one, many] = kindNames(part);
    const entry = left.get(one) ?? { plural: many, anchors: [] };
    entry.anchors.push(part.anchor);
    left.set(one, entry);
  }
  const marker = [...left]
    .map(([one, { plural, anchors }]) => {
      const named = [...new Set(anchors)];
      return `+${anchors.length} ${anchors.length === 1 ? one : plural}: ${
        named.length <= 3 ? named.join(", ") : `${named[0]}…${named.at(-1)}`
      }`;
    })
    .join("; ");
  return [...ordered.slice(0, max).map(phrase), marker];
}

// ----------------------------------------------------------------------------- the snapshot's parts

export interface WordStoryParts {
  access: WordPartAccess;
  /** A note's number as Word shows it, or its custom mark; left out where it depends on the page. */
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
  /** Block ref → its parts, in document order. */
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
const ANCHORS_CUT =
  "Where some notes and repeated fields stand is left out: working it out took too long for this document.";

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
        ? "it was taken from the body after the last change. Notes, headers and footers cannot be changed again in this answer; put story changes in the same submission as the body change."
        : "only the document body was read."
  }`;
}

/** The sections Word lays out: a section property kept only as a tracked change's old value
 * (w:sectPrChange) ends no section, and is left out. */
function layoutSections(snapshot: WordAuthoringSnapshot): WordSectionSource[] {
  const all = snapshot.sections ?? [];
  return all.filter((s, i) => i === all.length - 1 || !!s.afterBlock);
}

/** Block index → the layout section it starts in. A block that ends several sections (one
 * bookmark or comment over a section break) moves past all of them. */
function sectionOfBlocks(
  snapshot: WordAuthoringSnapshot,
  sections: readonly WordSectionSource[],
): number[] {
  const of: number[] = [];
  let section = 0;
  for (const block of snapshot.blocks) {
    of.push(section);
    while (
      section < sections.length - 1 &&
      sections[section].afterBlock === block.ref
    )
      section++;
  }
  return of;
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

function contextFor(
  snapshot: WordAuthoringSnapshot,
  sections: readonly WordSectionSource[],
): RenderContext {
  const pkg = wordPackageReader(snapshot.ooxml);
  let decimal: string | undefined;
  return {
    snapshot,
    bookmarks: wordSnapshotBookmarks(snapshot),
    access: wordStoryAccess(snapshot),
    notes: new NoteNumbers(pkg.part("/word/settings.xml"), sections),
    stories: new Map((snapshot.stories ?? []).map((s) => [s.id, s])),
    pkg,
    charts: { read: 0 },
    owner: "/word/document.xml",
    anchors: { spent: 0, cut: false },
    // Chart values in the document's language, as the profile reads it.
    decimal: () =>
      (decimal ??= wordStyleLanguage(snapshot) === "de" ? "," : "."),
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

const evenAndOddOf = (pkg: RenderContext["pkg"]) => {
  const settings = pkg.part("/word/settings.xml");
  return settings
    ? Array.from(settings.getElementsByTagNameNS(W, "evenAndOddHeaders")).some(
        (e) => !["0", "false", "off"].includes(attr(e)),
      )
    : false;
};

function collect(snapshot: WordAuthoringSnapshot): WordSnapshotParts {
  const sections = snapshot.fullDocument ? layoutSections(snapshot) : [];
  const sectionOfBlock = sectionOfBlocks(snapshot, sections);
  const context = contextFor(snapshot, sections);
  const holds = new Map<string, readonly string[]>();
  const blockParts = new Map<string, readonly WordPart[]>();
  const anchors = new Map<string, { block: string; start?: number }[]>();
  const numbers = new Map<string, string>();
  snapshot.blocks.forEach((block, index) => {
    if (!PART_MARKERS.test(block.xml)) return;
    const analysis = analysisOf(block, block.ref);
    if (!analysis) return;
    const parts = partsOf(context, analysis, {
      owner: block.ref,
      section: sectionOfBlock[index],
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
      if (!numbers.has(part.note.storyId) && part.note.number !== undefined)
        numbers.set(part.note.storyId, part.note.number);
    }
    if (!parts.length) return;
    blockParts.set(block.ref, parts);
    holds.set(block.ref, wordHoldsPhrases(parts));
  });
  const sectionStories = sectionStoryUses(sections, evenAndOddOf(context.pkg));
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
              notes: new NoteNumbers(undefined, []),
            },
            analysis,
            { owner: storyRoot(story) },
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
  const notesRead = [...anchors.keys()].every((id) => context.stories.has(id));
  const note = [
    wordPartsNote(snapshot, notesRead),
    context.anchors.cut ? ANCHORS_CUT : undefined,
  ]
    .filter(Boolean)
    .join(" ");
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
 * headerFooterBytes; what does not fit is named in a last line. Field results are marked as
 * fields, never shown as text to type. */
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
  const bookmarks = wordSnapshotBookmarks(snapshot);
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
          storyText(story, bookmarks),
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
  marks: number;
  sectionEnd: boolean;
  /** Excerpt lines: fields, notes, pictures, charts and text boxes in this paragraph. */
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
  const sections = layoutSections(snapshot);
  const sectionOfBlock = sectionOfBlocks(snapshot, sections);
  const context = contextFor(snapshot, sections);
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
        marks: 0,
        sectionEnd: false,
        lines: [],
      });
      return;
    }
    const parts = partsOf(context, analysis, {
      owner: block.ref,
      section: sectionOfBlock[index],
      neighbours: neighboursOf(snapshot, index),
    });
    const own: WordPartParagraph[] = analysis.paragraphs.map((p) => {
      const { marked: _marked, ...text } = paragraphText(
        p,
        context.bookmarks,
        Array.from(p.children).some(
          (c) =>
            isW(c, "pPr") &&
            Array.from(c.children).some((e) => isW(e, "sectPr")),
        ),
      );
      return { ...text, lines: [] };
    });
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
      if (part.kind !== "control")
        at.lines.push({
          kind: part.kind,
          label: part.label,
          text: part.kind === "note" ? (part.excerpt ?? "") : part.text,
        });
    }
    paragraphs.push(...own);
  });
  const stories = context.stories;
  const sectionLines = sectionStoryUses(
    sections,
    evenAndOddOf(context.pkg),
  ).map((uses) =>
    uses.flatMap((use) => {
      const story = stories.get(use.storyId);
      if (!story) return [];
      return [
        {
          label: `${use.type === "default" ? "" : `${use.type}-page `}${use.slot}`,
          storyId: story.id,
          text: storyText(story, context.bookmarks),
        },
      ];
    }),
  );
  return {
    paragraphs,
    sections: sectionLines,
    ...(snapshot.fullDocument ? {} : { note: wordPartsNote(snapshot) }),
  };
}
