import {
  formatList,
  paragraphOrderText,
  unlinkText,
} from "./powerpointCardText";
import { MAX_TABLE_COLUMNS, MAX_TABLE_ROWS } from "./powerpointChanges";
import { decodeDeckText, fromDeckRead } from "./powerpointDeckText";
import { FOOTER_KINDS, overlapArea } from "./powerpointLayoutFrame";
import { runPowerPoint } from "./powerpointRun";
import { shapeLabel } from "./powerpointShapeLabel";
import {
  cellShownByReads,
  failed,
  MAX_GROUP_DEPTH,
  normalizePowerPointText,
  powerpointParagraphSpans,
  readEach,
  shownByReads,
} from "./powerpointShapeRead";
import { guardedTarget } from "./powerpointWriteGuard";

import type {
  DeckState,
  ValidationWarning,
} from "./powerpointChangeValidation";
import type {
  PowerPointAlignment,
  PowerPointChange,
  PowerPointChangeCode,
  PowerPointTableAction,
  PowerPointZOrder,
} from "./powerpointChanges";
import type { Box, Zone } from "./powerpointLayoutFrame";
import type { LayoutAnalysis } from "./powerpointLayouts";
import type { ShapeLabel } from "./powerpointShapeLabel";
import type { PowerPointFlag } from "./powerpointWriteGuard";

export const NO_TEXT_TYPES = new Set([
  "Picture",
  "OnlinePicture",
  "Chart",
  "Table",
  "SmartArt",
  "Media",
  "Cameo",
]);

export const GROW_TO_FIT = "AutoSizeShapeToFitText";
const DEFAULT_GAP_PT = 12;
/** As far past the slide's edge as the checks after the write let pass (MIN_OFF_SLIDE_PT). */
const EDGE_TOLERANCE_PT = 0.5;
const MIN_OVERLAP_PT2 = 1;
/** An overlap that was there before counts again once it grows by more than this share. */
const OVERLAP_GROWTH = 1.1;
const MAX_WARNED_OVERLAPS = 3;
const NON_BMP = /[\uD800-\uDFFF]/;

export interface LiveTable {
  rows: number;
  columns: number;
  values: string[][];
  /** Raw cell text by `row:column`; null for a cell covered by a merge; absent where unread. */
  cells: Map<string, string | null>;
  /** Merged areas by their top-left cell; empty where PowerPoint did not hand them over. */
  merged: MergedArea[];
}

export interface MergedArea {
  row: number;
  column: number;
  rows: number;
  columns: number;
}

/** A shape of a slide the change edits, as it was when the change was checked. */
export interface LiveShape {
  id: string;
  /** The groups it sits in, outermost first; empty for a shape at the slide's top level. */
  path: string[];
  name: string;
  type: string;
  placeholderType: string | null;
  holds: string | null;
  box: Box;
  rotation: number;
  /** Its place in the z-order among its siblings; null where not read. */
  z: number | null;
  /** Raw text (\r between paragraphs); null where the shape has no text frame or was not read. */
  raw: string | null;
  autoSize: string | null;
  table: LiveTable | null;
  /** Its alt text (description, else title), read for shapes without text; null where none. */
  alt?: string | null;
}

export interface LiveSlideShapes {
  /** The slide's top-level shapes. */
  shapes: LiveShape[];
  /** Shapes inside groups, down to the reads' depth. */
  children: LiveShape[];
  /** Ids found inside groups, down to the reads' depth. */
  nested: Set<string>;
  /**
   * Shapes of the slide's layout and master by id, with their names: read only where a change
   * names an id the slide itself lacks.
   */
  inherited: Map<string, string>;
}

export interface RangeRead {
  text: string;
  mixed: boolean;
  links: boolean;
  linkCount: number;
  /** The paragraph's indent level, read for a set_paragraph that gives one; null where unread. */
  level: number | null;
}

export interface EditTargets {
  /** Null where PowerPoint refused the slide's shapes. */
  slides: Map<string, LiveSlideShapes | null>;
  ranges: Map<string, RangeRead | null>;
  /**
   * Per paragraph of a shape whose paragraphs are reordered or removed, by shape key; null where
   * unread. An empty paragraph is not read (some hosts refuse an empty range): its entry is null.
   */
  paragraphs?: Map<string, (ParagraphLook | null)[] | null>;
  /** How many links a shape has on the whole shape, where a change removes them; null where unread. */
  shapeLinks?: Map<string, number | null>;
}

/** What moves with a paragraph's text and what stays at its place. */
export interface ParagraphLook {
  level: number;
  /** Its font properties and bullet, as one comparable string; null where they are mixed. */
  look: string | null;
  links: number;
  /** Whether its bullet shows; null where PowerPoint did not tell. */
  bullet: boolean | null;
  /** The shown bullet's type and style, as one comparable string; null where none shows. */
  bulletStyle: string | null;
  /** Its horizontal alignment as PowerPoint names it; null where mixed. */
  alignment: string | null;
}

/**
 * A set_paragraph with empty text in a shape of several paragraphs: the paragraph goes with one
 * neighbouring break, so no blank line stays.
 */
export interface ParagraphRemoval {
  /** The paragraph's index and raw text, as checked. */
  paragraph: number;
  text: string;
  /** Every paragraph's look as checked (null for an empty one); null where PowerPoint did not hand them over. */
  looks: (ParagraphLook | null)[] | null;
  /**
   * The paragraph next to it that stays and takes up the merge, whose level, alignment and bullet
   * must stay; null where none stays or it is empty. Set on one removal per such paragraph.
   */
  keeps: (Span & ParagraphKept) | null;
  /** The looks were not handed over: the check after the write cannot confirm the merge. */
  unchecked: boolean;
}

export interface ParagraphKept {
  paragraph: number;
  level: number;
  /** As PowerPoint names it; null where unread. */
  alignment: string | null;
  bullet: boolean | null;
  bulletStyle: string | null;
  /**
   * What is written again after the text: where a removed paragraph beside it differs, or another
   * operation of the call sets it.
   */
  restore: { level: boolean; alignment: boolean };
  /**
   * Where it starts in the text as checked once its merges ran: at the removed paragraphs above it
   * that join onto it, else at its own start. Its look is written there, right after those merges.
   */
  from: number;
}

export type ShapeChange = Exclude<
  Extract<PowerPointChange, { shapeId: string }>,
  { op: "set_chart_data" }
>;
/** A chart's data goes in through the slide's round trip, not through the shape. */
export const isShapeChange = (
  change: PowerPointChange,
): change is ShapeChange =>
  "shapeId" in change && change.op !== "set_chart_data";

export interface DraftCell {
  row: number;
  column: number;
  old: string;
  text: string;
}

interface ShapeOpBase {
  index: number;
  slideId: string;
  shape: LiveShape;
}

export interface Span {
  start: number;
  length: number;
}

/** The font properties a format operation writes; absent ones stay as they are. */
export interface FontWrite {
  name?: string;
  size?: number;
  color?: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
}

/** An accepted shape operation; offsets are into `shape.raw` as it was checked. */
export type ShapeDraftOp =
  | (ShapeOpBase & {
      op: "replace_text";
      start: number;
      length: number;
      old: string;
      text: string;
    })
  | (ShapeOpBase & {
      op: "set_paragraph";
      start: number;
      length: number;
      old: string;
      text: string;
      level: number | null;
      /** The text changes; false for a change of level alone. */
      rewrite: boolean;
      /**
       * Set where the paragraph goes: then start, length and old cover the paragraph and the
       * break the call writes away with it.
       */
      removal: ParagraphRemoval | null;
    })
  | (ShapeOpBase & {
      op: "set_format";
      start: number;
      length: number;
      /** The raw text of the range, as checked. */
      old: string;
      /** The paragraphs the range lies in, which an alignment applies to. */
      paragraphs: Span[];
      font: FontWrite;
      alignment: PowerPointAlignment | null;
      scope: "shape" | "paragraph" | "phrase";
    })
  | (ShapeOpBase & {
      op: "set_alt_text";
      title: string | null;
      description: string | null;
      decorative: boolean | null;
    })
  | (ShapeOpBase & {
      op: "set_link";
      /** The linked phrase; null for a link on the whole shape. */
      range: (Span & { old: string; links: number }) | null;
      address: string | null;
      screenTip: string | null;
    })
  | (ShapeOpBase & { op: "fill_placeholder"; text: string })
  | (ShapeOpBase & { op: "delete_shape" })
  | (ShapeOpBase & {
      op: "reorder_paragraphs";
      order: number[];
      /** Each moved paragraph's place, with the text that goes there. */
      edits: { start: number; length: number; old: string; text: string }[];
      /** The places whose level changes with the text that comes in, on the checked offsets. */
      levels: {
        start: number;
        length: number;
        textLength: number;
        level: number;
      }[];
      /** The paragraphs' texts in their new order, for the card. */
      texts: string[];
    })
  | (ShapeOpBase & {
      op: "set_z_order";
      position: PowerPointZOrder;
      /** The slide's other top-level shapes' z-order as checked, by id. */
      others: Record<string, number>;
    })
  | (ShapeOpBase & {
      op: "place_shape";
      box: Box;
      write: Partial<Box>;
      /** The shape `box` was computed against, as checked. */
      reference: { id: string; name: string; box: Box } | null;
      /** The new rotation in degrees; null keeps it. */
      rotation: number | null;
      /** Keys of the overlap and keep-out warnings the card's summary showed. */
      announced: string[];
    })
  | (ShapeOpBase & { op: "edit_table"; cells: DraftCell[] })
  | (ShapeOpBase & {
      op: "edit_table_structure";
      action: PowerPointTableAction;
      /** add_* and delete_*: the first new or deleted row or column, and how many. */
      index: number;
      count: number;
      /** add_*: the new rows' or columns' cell texts; empty to leave them blank. */
      values: string[][];
      /** merge_cells and split_cell: the area. */
      area: MergedArea | null;
      /** The table as checked. */
      before: { rows: number; columns: number; values: string[][] };
    });

export const isShapeDraftOp = (op: { op: string }): op is ShapeDraftOp =>
  "shape" in op;

export interface EditedSlide {
  layoutId: string;
  shapes: LiveShape[];
}

export const cellKey = (row: number, column: number) => `${row}:${column}`;
export const shapeKey = (slideId: string, shapeId: string) =>
  `${slideId}|${shapeId}`;
const rangeKey = (
  slideId: string,
  shapeId: string,
  start: number,
  length: number,
) => `${shapeKey(slideId, shapeId)}|${start}|${length}`;

const points = (value: number) => Math.round(value * 10) / 10;

function occurrences(raw: string, find: string): number[] {
  const found: number[] = [];
  for (
    let at = raw.indexOf(find);
    at >= 0;
    at = raw.indexOf(find, at + find.length)
  )
    found.push(at);
  return found;
}

/**
 * `find` as the shape holds it: as given, else as powerpoint_read_deck shows it, with its escapes
 * undone and each `<br>` a line break inside the paragraph.
 */
function findText(raw: string, find: string): string {
  if (raw.includes(find)) return find;
  const decoded = decodeDeckText(find, "\v").text;
  return decoded !== find && raw.includes(decoded) ? decoded : find;
}

/**
 * Whether `old`, as a read showed it, is `text`; `normalize` maps both to the comparable form.
 * Text copied from the deck read matches once its escapes are undone.
 */
function sameOld(
  old: string,
  text: string,
  normalize: (value: string) => string,
): boolean {
  return (
    normalize(old) === text ||
    (fromDeckRead(old) !== old && normalize(fromDeckRead(old)) === text)
  );
}

/** A set_paragraph with empty text removes its paragraph wherever the shape has more than one. */
const removesParagraph = (text: string, raw: string) =>
  text === "" && powerpointParagraphSpans(raw).length > 1;

/** Where a text operation writes in the raw text; null where it cannot be told. */
function locate(
  change: ShapeChange,
  raw: string,
): { start: number; length: number } | null {
  const { find, occurrence } =
    change.op === "replace_text" ||
    change.op === "set_format" ||
    change.op === "set_link"
      ? change
      : { find: null, occurrence: null };
  if (find !== null) {
    const text = findText(raw, find);
    const found = occurrences(raw, text);
    if (occurrence === null && found.length > 1) return null;
    const start = found[(occurrence ?? 1) - 1];
    return start === undefined ? null : { start, length: text.length };
  }
  const paragraph =
    change.op === "set_paragraph" || change.op === "set_format"
      ? change.paragraph
      : null;
  if (paragraph !== null) {
    const spans = powerpointParagraphSpans(raw);
    const span = spans[paragraph];
    // A removal reads the paragraph with the break that goes along.
    if (
      span &&
      change.op === "set_paragraph" &&
      removesParagraph(change.text, raw)
    )
      return removalCut(spans, paragraph, false);
    return span && span.length > 0 ? span : null;
  }
  if (change.op === "set_format" && raw.length > 0)
    return { start: 0, length: raw.length };
  if (change.op === "reorder_paragraphs") {
    // The text up to the last paragraph that moves, which the check reads back as a whole.
    const spans = powerpointParagraphSpans(raw);
    const last = Math.max(
      -1,
      ...change.order.flatMap((from, to) => (from === to ? [] : [to])),
    );
    const span = spans[last];
    return span ? { start: 0, length: span.start + span.length } : null;
  }
  return null;
}

const SHAPE_PATHS = [
  "id",
  "name",
  "type",
  "left",
  "top",
  "width",
  "height",
  "rotation",
  "zOrderPosition",
]
  .map((field) => `items/${field}`)
  .join(",");

interface Located {
  slideId: string;
  proxy: PowerPoint.Shape;
  shape: LiveShape;
}

function liveShape(proxy: PowerPoint.Shape, path: string[]): LiveShape {
  return {
    id: proxy.id,
    path,
    name: proxy.name,
    type: proxy.type,
    placeholderType: null,
    holds: null,
    box: {
      left: points(proxy.left),
      top: points(proxy.top),
      width: points(proxy.width),
      height: points(proxy.height),
    },
    rotation: proxy.rotation ?? 0,
    z: proxy.zOrderPosition ?? null,
    raw: null,
    autoSize: null,
    table: null,
  };
}

/** A shape's proxy at write time, found through the groups it sits in; null object where gone. */
export function liveShapeProxy(
  context: PowerPoint.RequestContext,
  slideId: string,
  shape: { id: string; path: readonly string[] },
): PowerPoint.Shape {
  let shapes: PowerPoint.ShapeCollection | PowerPoint.ShapeScopedCollection =
    context.presentation.slides.getItem(slideId).shapes;
  for (const groupId of shape.path)
    shapes = shapes.getItem(groupId).group.shapes;
  return shapes.getItemOrNullObject(shape.id);
}

/** Operations that may name a shape inside a group: they change its text or how it reads. */
const IN_GROUP_OPS = new Set([
  "reorder_paragraphs",
  "replace_text",
  "set_paragraph",
  "set_format",
  "set_alt_text",
  "set_link",
  "edit_table",
  "edit_table_structure",
]);

/**
 * The slides the shape operations and flags name, in one run: top-level shapes with box and
 * rotation, the ids inside groups, the layout's and master's shapes where a named id is on neither,
 * and for the targets their placeholder type, text, autofit, table cells and the ranges the
 * operations would write, with font and links.
 */
export async function readEditTargets(
  changes: readonly PowerPointChange[],
  slideIds: ReadonlySet<string>,
  flagged: readonly { slideId: string; shapeId: string }[] = [],
): Promise<EditTargets> {
  const shapeChanges = changes
    .filter(isShapeChange)
    .filter((change) => slideIds.has(change.slideId));
  const named = [...shapeChanges, ...flagged].filter((item) =>
    slideIds.has(item.slideId),
  );
  const targets: EditTargets = { slides: new Map(), ranges: new Map() };
  if (named.length === 0) return targets;
  const wanted = new Map<string, Set<string>>();
  for (const item of named)
    wanted.set(
      item.slideId,
      (wanted.get(item.slideId) ?? new Set()).add(item.shapeId),
    );

  return runPowerPoint(async (context) => {
    const slideList = [...wanted.keys()];
    const lists = await readEach(context, slideList, (slideId) => {
      const shapes = context.presentation.slides
        .getItem(slideId)
        .shapes.load(SHAPE_PATHS);
      return () => shapes.items;
    });
    const all: Located[] = [];
    slideList.forEach((slideId, i) => {
      const list = lists[i];
      if (failed(list)) {
        targets.slides.set(slideId, null);
        return;
      }
      const shapes = list.map((proxy) => liveShape(proxy, []));
      targets.slides.set(slideId, {
        shapes,
        children: [],
        nested: new Set(),
        inherited: new Map(),
      });
      list.forEach((proxy, k) =>
        all.push({ slideId, proxy, shape: shapes[k] }),
      );
    });

    const placeholders = all.filter(
      ({ shape }) => shape.type === "Placeholder",
    );
    const formats = await readEach(context, placeholders, ({ proxy }) => {
      const format = proxy.placeholderFormat.load("type,containedType");
      return () => ({ type: format.type, holds: format.containedType });
    });
    placeholders.forEach(({ shape }, i) => {
      const format = formats[i];
      if (failed(format)) return;
      shape.placeholderType = format.type;
      shape.holds = format.holds ?? null;
    });

    let groups = all.filter(({ shape }) => shape.type === "Group");
    for (let depth = 1; depth < MAX_GROUP_DEPTH && groups.length > 0; depth++) {
      const children = await readEach(context, groups, ({ proxy }) => {
        const shapes = proxy.group.shapes.load(SHAPE_PATHS);
        return () => shapes.items;
      });
      const next: Located[] = [];
      groups.forEach((group, i) => {
        const list = children[i];
        const slide = targets.slides.get(group.slideId);
        if (failed(list) || !slide) return;
        for (const proxy of list) {
          const shape = liveShape(proxy, [...group.shape.path, group.shape.id]);
          slide.nested.add(shape.id);
          slide.children.push(shape);
          const located = { slideId: group.slideId, proxy, shape };
          all.push(located);
          if (shape.type === "Group") next.push(located);
        }
      });
      groups = next;
    }
    await readInherited(context, wanted, targets);

    const targeted = all.filter(({ slideId, shape }) =>
      wanted.get(slideId)?.has(shape.id),
    );
    const frames = await readEach(context, targeted, ({ proxy }) => {
      const frame = proxy.getTextFrameOrNullObject().load("autoSizeSetting");
      return () => (frame.isNullObject ? null : frame.autoSizeSetting);
    });
    targeted.forEach(({ shape }, i) => {
      const frame = frames[i];
      if (!failed(frame)) shape.autoSize = frame;
    });
    const framed = targeted.filter(({ shape }) => shape.autoSize !== null);
    const texts = await readEach(context, framed, ({ proxy }) => {
      const range = proxy.getTextFrameOrNullObject().textRange.load("text");
      return () => range.text;
    });
    framed.forEach(({ shape }, i) => {
      const text = texts[i];
      if (!failed(text) && typeof text === "string") shape.raw = text;
    });
    // Pictures, charts, tables and groups are named on the card by their alt text.
    const unframed = targeted.filter(({ shape }) => shape.autoSize === null);
    const alts = await readEach(context, unframed, ({ proxy }) => {
      proxy.load("altTextDescription,altTextTitle");
      return () => proxy.altTextDescription || proxy.altTextTitle || null;
    });
    unframed.forEach(({ shape }, i) => {
      const alt = alts[i];
      if (!failed(alt) && typeof alt === "string") shape.alt = alt;
    });

    await readTables(context, targeted, shapeChanges);
    await readRanges(context, targeted, shapeChanges, targets);
    await readParagraphLooks(context, targeted, shapeChanges, targets);
    const unlinked = shapeChanges.filter(
      (change) =>
        change.op === "set_link" &&
        change.find === null &&
        change.address === null,
    );
    const links = await readShapeLinks(context, unlinked);
    targets.shapeLinks = new Map(
      unlinked.map((change, i) => [
        shapeKey(change.slideId, change.shapeId),
        links[i]?.length ?? null,
      ]),
    );
    return targets;
  });
}

/**
 * Per shape, the links PowerPoint lists on the whole shape (PowerPointApi 1.10); null where the
 * slide's links were not handed over.
 */
export async function readShapeLinks(
  context: PowerPoint.RequestContext,
  items: readonly { slideId: string; shapeId: string }[],
): Promise<({ link: PowerPoint.Hyperlink; address: string }[] | null)[]> {
  const slideIds = [...new Set(items.map((item) => item.slideId))];
  const lists = await readEach(context, slideIds, (slideId) => {
    const links = context.presentation.slides
      .getItem(slideId)
      .hyperlinks.load("items/address,items/type");
    return () => links.items.filter((link) => link.type === "Shape");
  });
  const linked = slideIds.flatMap((slideId, i) => {
    const list = lists[i];
    return failed(list) ? [] : list.map((link) => ({ slideId, link }));
  });
  const owners = await readEach(context, linked, ({ link }) => {
    const shape = link.getLinkedShapeOrNullObject().load("id");
    return () => (shape.isNullObject ? null : shape.id);
  });
  return items.map(({ slideId, shapeId }) => {
    const own = linked.flatMap((item, k) =>
      item.slideId === slideId ? [{ ...item, owner: owners[k] }] : [],
    );
    if (
      failed(lists[slideIds.indexOf(slideId)]) ||
      own.some((item) => failed(item.owner))
    )
      return null;
    return own
      .filter((item) => item.owner === shapeId)
      .map(({ link }) => ({ link, address: link.address }));
  });
}

/** The layout's and master's shapes of slides where a named id is neither on the slide nor in a group. */
async function readInherited(
  context: PowerPoint.RequestContext,
  wanted: ReadonlyMap<string, ReadonlySet<string>>,
  targets: EditTargets,
) {
  const missing = [...wanted].flatMap(([slideId, ids]) => {
    const slide = targets.slides.get(slideId);
    return slide &&
      [...ids].some(
        (id) => !slide.nested.has(id) && !slide.shapes.some((s) => s.id === id),
      )
      ? [slideId]
      : [];
  });
  const sources = missing.flatMap((slideId) => {
    const slide = context.presentation.slides.getItem(slideId);
    return [
      { slideId, shapes: slide.layout.shapes },
      { slideId, shapes: slide.slideMaster.shapes },
    ];
  });
  const lists = await readEach(context, sources, ({ shapes }) => {
    shapes.load("items/id,items/name");
    return () => shapes.items.map(({ id, name }) => ({ id, name }));
  });
  sources.forEach(({ slideId }, i) => {
    const list = lists[i];
    const inherited = targets.slides.get(slideId)?.inherited;
    if (failed(list) || !inherited) return;
    for (const { id, name } of list)
      if (!inherited.has(id)) inherited.set(id, name);
  });
}

async function readTables(
  context: PowerPoint.RequestContext,
  targeted: readonly Located[],
  changes: readonly ShapeChange[],
) {
  const tables = targeted.filter(
    ({ shape }) => shape.type === "Table" || shape.holds === "Table",
  );
  const reads = await readEach(context, tables, ({ proxy }) => {
    const table = proxy.getTable().load("rowCount,columnCount,values");
    return () => ({
      rows: table.rowCount,
      columns: table.columnCount,
      values: table.values,
    });
  });
  const areas = await readEach(context, tables, ({ proxy }) => {
    const merged = proxy
      .getTable()
      .getMergedAreas()
      .load(
        "items/rowIndex,items/columnIndex,items/rowCount,items/columnCount",
      );
    return () =>
      merged.items.map(
        (cell): MergedArea => ({
          row: cell.rowIndex,
          column: cell.columnIndex,
          rows: cell.rowCount,
          columns: cell.columnCount,
        }),
      );
  });
  tables.forEach(({ shape }, i) => {
    const read = reads[i];
    const merged = areas[i];
    if (!failed(read))
      shape.table = {
        ...read,
        cells: new Map(),
        merged: failed(merged) ? [] : merged,
      };
  });
  const cells = tables.flatMap(({ slideId, proxy, shape }) => {
    const table = shape.table;
    if (!table) return [];
    return changes
      .flatMap((change) =>
        change.op === "edit_table" &&
        change.slideId === slideId &&
        change.shapeId === shape.id
          ? change.cells
          : [],
      )
      .filter((cell) => cell.row < table.rows && cell.column < table.columns)
      .map((cell) => ({ proxy, table, cell }));
  });
  const texts = await readEach(context, cells, ({ proxy, cell }) => {
    const read = proxy
      .getTable()
      .getCellOrNullObject(cell.row, cell.column)
      .load("text");
    return () => (read.isNullObject ? null : read.text);
  });
  cells.forEach(({ table, cell }, i) => {
    const text = texts[i];
    if (!failed(text)) table.cells.set(cellKey(cell.row, cell.column), text);
  });
}

async function readParagraphLooks(
  context: PowerPoint.RequestContext,
  targeted: readonly Located[],
  changes: readonly ShapeChange[],
  targets: EditTargets,
) {
  const shapes = targeted.filter(
    ({ slideId, shape }) =>
      shape.raw !== null &&
      changes.some(
        (change) =>
          (change.op === "reorder_paragraphs" ||
            (change.op === "set_paragraph" &&
              removesParagraph(change.text, shape.raw!))) &&
          change.slideId === slideId &&
          change.shapeId === shape.id,
      ),
  );
  const items = shapes.flatMap((located) =>
    powerpointParagraphSpans(located.shape.raw!).flatMap((span, index) =>
      span.length > 0 ? [{ located, span, index }] : [],
    ),
  );
  const reads = await readEach(context, items, ({ located, span }) => {
    const range = located.proxy
      .getTextFrameOrNullObject()
      .textRange.getSubstring(span.start, span.length);
    const format = range.paragraphFormat.load(
      "indentLevel,horizontalAlignment",
    );
    const bullet = format.bulletFormat.load("visible,type,style");
    const font = range.font.load("name,size,color,bold,italic,underline");
    const links = range.hyperlinks.getCount();
    return (): ParagraphLook => {
      const values = [
        font.name,
        font.size,
        font.color,
        font.bold,
        font.italic,
        font.underline,
        bullet.visible,
        bullet.visible ? bullet.style : "",
      ];
      return {
        level: format.indentLevel,
        look: values.some((value) => value === null)
          ? null
          : JSON.stringify(values),
        links: links.value,
        bullet: bullet.visible,
        bulletStyle: bullet.visible ? `${bullet.type}:${bullet.style}` : null,
        alignment: format.horizontalAlignment ?? null,
      };
    };
  });
  targets.paragraphs ??= new Map();
  for (const { slideId, shape } of shapes) {
    const looks: (ParagraphLook | null)[] = powerpointParagraphSpans(
      shape.raw!,
    ).map(() => null);
    let ok = true;
    items.forEach((item, i) => {
      if (item.located.shape !== shape) return;
      const read = reads[i];
      if (failed(read)) ok = false;
      else looks[item.index] = read;
    });
    targets.paragraphs.set(shapeKey(slideId, shape.id), ok ? looks : null);
  }
}

async function readRanges(
  context: PowerPoint.RequestContext,
  targeted: readonly Located[],
  changes: readonly ShapeChange[],
  targets: EditTargets,
) {
  const ranges = changes.flatMap((change) => {
    const item = targeted.find(
      ({ slideId, shape }) =>
        slideId === change.slideId && shape.id === change.shapeId,
    );
    const at = item?.shape.raw ? locate(change, item.shape.raw) : null;
    return item && at ? [{ ...item, at, change }] : [];
  });
  const substring = (
    proxy: PowerPoint.Shape,
    at: { start: number; length: number },
  ) =>
    proxy
      .getTextFrameOrNullObject()
      .textRange.getSubstring(at.start, at.length);
  const reads = await readEach(context, ranges, ({ proxy, at }) => {
    const range = substring(proxy, at).load("text");
    const font = range.font.load("bold,italic,underline,name,size,color");
    return () => ({
      text: range.text,
      mixed: [
        font.bold,
        font.italic,
        font.underline,
        font.name,
        font.size,
        font.color,
      ].some((value) => value === null),
    });
  });
  const links = await readEach(context, ranges, ({ proxy, at }) => {
    const count = substring(proxy, at).hyperlinks.getCount();
    return () => count.value;
  });
  const leveled = ranges.filter(
    ({ change }) => change.op === "set_paragraph" && change.level !== null,
  );
  const levels = await readEach(context, leveled, ({ proxy, at }) => {
    const format = substring(proxy, at).paragraphFormat.load("indentLevel");
    return () => format.indentLevel;
  });
  ranges.forEach((item, i) => {
    const { slideId, shape, at } = item;
    const read = reads[i];
    const link = links[i];
    const level = leveled.includes(item) ? levels[leveled.indexOf(item)] : null;
    const key = rangeKey(slideId, shape.id, at.start, at.length);
    targets.ranges.set(
      key,
      failed(read)
        ? null
        : {
            ...read,
            links: !failed(link) && link > 0,
            linkCount: failed(link) ? 0 : link,
            level:
              level !== null && !failed(level)
                ? level
                : (targets.ranges.get(key)?.level ?? null),
          },
    );
  });
}

export interface ShapeCheckContext {
  deck: DeckState;
  targets: EditTargets;
  analyses: ReadonlyMap<string, LayoutAnalysis>;
  slideExists: (slideId: string, path: string) => boolean;
  add: (path: string, code: PowerPointChangeCode, message: string) => void;
  warn: (warning: ValidationWarning) => void;
  /** Takes a write the pane cannot make, for the user to check by hand. */
  flag: (flag: PowerPointFlag) => void;
}

function fontOf(change: Extract<ShapeChange, { op: "set_format" }>): FontWrite {
  return {
    ...(change.font !== null ? { name: change.font } : {}),
    ...(change.size !== null ? { size: change.size } : {}),
    ...(change.color !== null ? { color: change.color } : {}),
    ...(change.bold !== null ? { bold: change.bold } : {}),
    ...(change.italic !== null ? { italic: change.italic } : {}),
    ...(change.underline !== null ? { underline: change.underline } : {}),
  };
}

/** What an operation would have written, as its flag shows it; `raw` is the shape's text where read. */
function proposedOf(
  change: ShapeChange,
  raw: string | null,
): { old: string | null; text: string } {
  switch (change.op) {
    case "replace_text":
      return { old: change.find, text: change.replace };
    case "set_paragraph":
      return { old: change.old, text: change.text };
    case "fill_placeholder":
      return { old: null, text: change.paragraphs.join("\n") };
    case "edit_table":
      return {
        old: null,
        text: change.cells
          .map((cell) => `(${cell.row}, ${cell.column}): ${cell.text}`)
          .join("; "),
      };
    case "set_format":
      return {
        old: change.find,
        text: formatList(fontOf(change), change.alignment),
      };
    case "set_link":
      return { old: change.find, text: change.address ?? unlinkText() };
    case "reorder_paragraphs": {
      const spans = raw === null ? [] : powerpointParagraphSpans(raw);
      return {
        old: null,
        text:
          spans.length === change.order.length &&
          change.order.every((from) => from < spans.length)
            ? change.order
                .map((from) =>
                  normalizePowerPointText(
                    raw!.slice(
                      spans[from].start,
                      spans[from].start + spans[from].length,
                    ),
                  ),
                )
                .join("\n")
            : paragraphOrderText(change.order),
      };
    }
    default:
      return { old: null, text: "" };
  }
}

const LAYOUT_TEXT_WRITES = new Set([
  "replace_text",
  "set_paragraph",
  "fill_placeholder",
]);

const READ_SLIDE = "Read the slide again for the current ids and text.";
const LEAVE_OUT =
  "leave this operation out and give the new wording to the user as text.";

/**
 * Where `find` starts in the raw text, as `occurrence` picks it, and the text it matched there;
 * null after reporting why not.
 */
function resolveFind(
  raw: string,
  given: string,
  occurrence: number | null,
  path: string,
  add: (path: string, code: PowerPointChangeCode, message: string) => void,
): { start: number; length: number; text: string } | null {
  const find = findText(raw, given);
  const found = occurrences(raw, find);
  if (found.length === 0) {
    add(
      `${path}/find`,
      "text_not_found",
      `find does not occur in this shape. Copy it exactly from your latest read of the slide, or ${READ_SLIDE.toLowerCase()}`,
    );
    return null;
  }
  if (occurrence === null && found.length > 1) {
    add(
      `${path}/find`,
      "text_ambiguous",
      `find occurs ${found.length} times in this shape: give occurrence (1 to ${found.length}) or a longer find.`,
    );
    return null;
  }
  if (occurrence !== null && occurrence > found.length) {
    add(
      `${path}/occurrence`,
      "text_not_found",
      `find occurs only ${found.length} time${found.length === 1 ? "" : "s"} in this shape.`,
    );
    return null;
  }
  return {
    start: found[(occurrence ?? 1) - 1],
    length: find.length,
    text: find,
  };
}

export function zonesOf(
  analyses: ReadonlyMap<string, LayoutAnalysis>,
  layoutId: string | undefined,
): Zone[] {
  const analysis = layoutId ? analyses.get(layoutId) : undefined;
  return analysis?.frame ? analysis.zones : [];
}

export function newOverlap(before: number, after: number): boolean {
  return (
    after >= MIN_OVERLAP_PT2 &&
    (before < MIN_OVERLAP_PT2 || after > before * OVERLAP_GROWTH)
  );
}

const isFooter = (shape: LiveShape) =>
  !!shape.placeholderType && !!FOOTER_KINDS[shape.placeholderType];

function placeAlong(
  place: string,
  from: number,
  extent: number,
  size: number,
  gap: number,
  onSlide: boolean,
): number {
  switch (place) {
    case "left":
    case "top":
      return onSlide ? gap : from;
    case "center":
    case "middle":
      return from + (extent - size) / 2;
    case "right":
    case "bottom":
      return onSlide ? extent - size - gap : from + extent - size;
    case "before":
    case "above":
      return from - gap - size;
    default:
      return from + extent + gap;
  }
}

/**
 * Checks one shape operation against the shapes as read in this check, and returns what its write
 * needs; null when it reported an error.
 */
export function validateShapeChange(
  change: ShapeChange,
  index: number,
  ctx: ShapeCheckContext,
): ShapeDraftOp | null {
  const path = `/changes/${index}`;
  let ok = true;
  const add = (at: string, code: PowerPointChangeCode, message: string) => {
    ok = false;
    ctx.add(at, code, message);
  };
  const resolve = (
    shapeId: string,
    at: string,
    inGroup = true,
  ): LiveShape | null => {
    const slide = ctx.targets.slides.get(change.slideId);
    if (!slide) {
      add(
        at,
        "shape_not_found",
        `PowerPoint did not hand over this slide's shapes. ${READ_SLIDE}`,
      );
      return null;
    }
    const shape =
      slide.shapes.find((item) => item.id === shapeId) ??
      (inGroup
        ? slide.children.find((item) => item.id === shapeId)
        : undefined);
    if (shape) return shape;
    if (slide.nested.has(shapeId))
      add(
        at,
        "in_group",
        slide.children.some((item) => item.id === shapeId)
          ? "This shape is inside a group: move, resize, turn or delete the whole group instead, or ungroup it first."
          : `This shape is inside a group nested too deep for the pane: ${LEAVE_OUT}`,
      );
    else
      add(
        at,
        "shape_not_found",
        `No shape on this slide has this id. ${READ_SLIDE}`,
      );
    return null;
  };
  if (!ctx.slideExists(change.slideId, `${path}/slideId`)) return null;
  const position =
    ctx.deck.slides.findIndex((slide) => slide.id === change.slideId) + 1;
  const flagged = (
    target: PowerPointFlag["target"],
    label: ShapeLabel,
    raw: string | null = null,
  ): ShapeDraftOp | null => {
    const { old, text } = proposedOf(change, raw);
    ctx.flag({
      path,
      slideId: change.slideId,
      position,
      shapeId: change.shapeId,
      shape: label,
      target,
      old,
      proposed: text,
      reason: null,
    });
    return null;
  };
  const inherited = ctx.targets.slides
    .get(change.slideId)
    ?.inherited.get(change.shapeId);
  const live = ctx.targets.slides.get(change.slideId);
  const onSlide =
    live?.nested.has(change.shapeId) ||
    live?.shapes.some((item) => item.id === change.shapeId);
  if (inherited !== undefined && !onSlide) {
    if (LAYOUT_TEXT_WRITES.has(change.op))
      return flagged("layout_text", shapeLabel({ name: inherited, type: "" }));
    add(
      `${path}/shapeId`,
      "shape_not_found",
      "This shape belongs to the slide's layout or master, not to the slide, so the pane cannot change it.",
    );
    return null;
  }
  const shape = resolve(
    change.shapeId,
    `${path}/shapeId`,
    IN_GROUP_OPS.has(change.op),
  );
  if (!shape) return null;
  // A link on the whole shape works on a chart or a picture too.
  const guarded =
    change.op === "set_link" && change.find === null
      ? null
      : guardedTarget(
          change.op,
          shape,
          change.op !== "set_paragraph" ||
            change.text !== normalizePowerPointText(change.old),
        );
  if (guarded) return flagged(guarded, shapeLabel(shape), shape.raw);
  const base = { index, slideId: change.slideId, shape };
  const warnRange = (start: number, length: number) => {
    const read = ctx.targets.ranges.get(
      rangeKey(change.slideId, shape.id, start, length),
    );
    if (read?.mixed)
      ctx.warn({
        kind: "mixed_format",
        slideId: change.slideId,
        shape: shapeLabel(shape),
      });
    if (read?.links)
      ctx.warn({
        kind: "link_removed",
        slideId: change.slideId,
        shape: shapeLabel(shape),
      });
  };
  const rangeChecks = (
    raw: string,
    start: number,
    length: number,
    at: string,
  ) => {
    if (NON_BMP.test(raw.slice(0, start + length)))
      add(
        at,
        "unsupported_text",
        `This shape has an emoji or a similar character before or in this place, where the pane cannot count positions yet: ${LEAVE_OUT}`,
      );
    else if (!shownByReads(raw, start + length))
      add(
        at,
        "past_read_cut",
        `This text lies past where the slide read was cut, so it cannot be changed from here: ${LEAVE_OUT}`,
      );
    else {
      const read = ctx.targets.ranges.get(
        rangeKey(change.slideId, shape.id, start, length),
      );
      if (read?.text !== raw.slice(start, start + length))
        add(
          at,
          "unsupported_text",
          `PowerPoint did not hand back this text at its place in the shape: ${LEAVE_OUT}`,
        );
    }
  };

  switch (change.op) {
    case "replace_text": {
      const raw = shape.raw;
      if (raw === null) {
        add(
          `${path}/shapeId`,
          "not_text",
          "This shape holds no text (a picture, table, chart or line). Pick a shape with text.",
        );
        return null;
      }
      const found = resolveFind(raw, change.find, change.occurrence, path, add);
      if (found === null) return null;
      const { start, length } = found;
      rangeChecks(raw, start, length, `${path}/find`);
      if (!ok) return null;
      warnRange(start, length);
      // A find copied with <br> from the deck read spans a line break, which new text cannot hold.
      if (found.text.includes("\v"))
        ctx.warn({
          kind: "line_break_goes",
          slideId: change.slideId,
          shape: shapeLabel(shape),
        });
      return {
        ...base,
        op: "replace_text",
        start,
        length,
        old: found.text,
        text: change.replace,
      };
    }
    case "set_paragraph": {
      const raw = shape.raw;
      if (raw === null) {
        add(
          `${path}/shapeId`,
          "not_text",
          "This shape holds no text (a picture, table, chart or line). Pick a shape with text.",
        );
        return null;
      }
      const spans = powerpointParagraphSpans(raw);
      const texts = spans.map(({ start, length }) =>
        normalizePowerPointText(raw.slice(start, start + length)),
      );
      // As given, or as powerpoint_read_deck showed it.
      const given = normalizePowerPointText(change.old);
      const decoded = normalizePowerPointText(fromDeckRead(change.old));
      const old =
        texts[change.paragraph] === decoded ||
        (!texts.includes(given) && texts.includes(decoded))
          ? decoded
          : given;
      const hint = () => {
        const whole = texts.flatMap((text, i) => (text === old ? [i] : []));
        const lines = texts.flatMap((text, i) =>
          text.includes("\n") && text.split("\n").includes(old) ? [i] : [],
        );
        if (whole.length + lines.length > 1)
          return ` This text is in several places (${[
            ...whole.map((i) => `paragraph ${i}`),
            ...lines.map((i) => `a line of paragraph ${i}`),
          ].join(
            ", ",
          )}, counted from 0): check in your latest read which one you mean, or change it with replace_text and occurrence.`;
        if (whole.length === 1) return ` It is paragraph ${whole[0]}.`;
        return lines.length === 1
          ? ` It is one line of paragraph ${lines[0]}, which has a line break: give that whole paragraph as old, with the break as \\n.`
          : ` Copy old exactly from your latest read, or ${READ_SLIDE.toLowerCase()}`;
      };
      if (change.paragraph >= spans.length) {
        add(
          `${path}/paragraph`,
          "paragraph_out_of_range",
          `Shape ${shape.id} has ${spans.length} paragraph${spans.length === 1 ? "" : "s"}, counted from 0.${hint()}`,
        );
        return null;
      }
      const span = spans[change.paragraph];
      if (texts[change.paragraph] !== old) {
        add(
          `${path}/old`,
          "paragraph_mismatch",
          `Paragraph ${change.paragraph} of shape ${shape.id} does not hold this text.${hint()}`,
        );
        return null;
      }
      if (removesParagraph(change.text, raw)) {
        if (change.level !== null) {
          add(
            `${path}/level`,
            "invalid",
            "A removed paragraph takes no indent level: leave level null.",
          );
          return null;
        }
        // The break before it, or after it for the first: joinRemovals settles runs of removals.
        const cut = removalCut(spans, change.paragraph, false);
        rangeChecks(raw, cut.start, cut.length, `${path}/old`);
        if (!ok) return null;
        const looks = ctx.targets.paragraphs?.get(
          shapeKey(change.slideId, shape.id),
        );
        return {
          ...base,
          op: "set_paragraph",
          ...cut,
          old: raw.slice(cut.start, cut.start + cut.length),
          text: "",
          level: null,
          rewrite: true,
          removal: {
            paragraph: change.paragraph,
            text: raw.slice(span.start, span.start + span.length),
            looks: looks?.length === spans.length ? looks : null,
            keeps: null,
            unchecked: false,
          },
        };
      }
      if (span.length === 0) {
        add(
          `${path}/paragraph`,
          "empty_paragraph",
          `This paragraph is empty, and the pane cannot write into an empty paragraph yet: ${LEAVE_OUT}`,
        );
        return null;
      }
      rangeChecks(raw, span.start, span.length, `${path}/old`);
      if (!ok) return null;
      const oldRaw = raw.slice(span.start, span.start + span.length);
      const rewrite = change.text !== normalizePowerPointText(oldRaw);
      if (!rewrite && change.level === null) {
        add(
          `${path}/text`,
          "invalid",
          "This paragraph already reads so: leave this operation out.",
        );
        return null;
      }
      if (change.level !== null && change.text === "") {
        add(
          `${path}/level`,
          "invalid",
          "An emptied paragraph takes no indent level: leave level null.",
        );
        return null;
      }
      const level = ctx.targets.ranges.get(
        rangeKey(change.slideId, shape.id, span.start, span.length),
      )?.level;
      if (!rewrite && level === change.level) {
        add(
          `${path}/level`,
          "invalid",
          `This paragraph is already at indent level ${level}: leave this operation out.`,
        );
        return null;
      }
      if (rewrite && oldRaw.includes("\v"))
        ctx.warn({
          kind: "line_break_goes",
          slideId: change.slideId,
          shape: shapeLabel(shape),
        });
      if (rewrite) warnRange(span.start, span.length);
      return {
        ...base,
        op: "set_paragraph",
        start: span.start,
        length: span.length,
        old: oldRaw,
        text: change.text,
        level: change.level,
        rewrite,
        removal: null,
      };
    }
    case "set_format":
      return setFormat(change, index, shape, add, rangeChecks, () => ok);
    case "set_alt_text":
      if (
        change.title === null &&
        change.description === null &&
        change.decorative === null
      ) {
        add(path, "invalid", "Give title, description or decorative.");
        return null;
      }
      return {
        ...base,
        op: "set_alt_text",
        title: change.title,
        description: change.description,
        decorative: change.decorative,
      };
    case "set_link":
      return setLink(change, index, shape, ctx, add, rangeChecks, () => ok);
    case "fill_placeholder": {
      if (shape.type !== "Placeholder") {
        add(
          `${path}/shapeId`,
          "invalid",
          "fill_placeholder fills an empty placeholder; change other shapes with replace_text or set_paragraph.",
        );
        return null;
      }
      if (
        shape.raw === null ||
        NO_TEXT_TYPES.has(shape.placeholderType ?? "") ||
        NO_TEXT_TYPES.has(shape.holds ?? "")
      ) {
        add(
          `${path}/shapeId`,
          "takes_no_text",
          "This placeholder takes no text (picture, chart, table or media): leave it out.",
        );
        return null;
      }
      if (shape.raw !== "") {
        add(
          `${path}/shapeId`,
          "not_empty",
          `This placeholder already holds text: change it with replace_text or set_paragraph. ${READ_SLIDE}`,
        );
        return null;
      }
      if (change.paragraphs.join("") === "") {
        add(`${path}/paragraphs`, "invalid", "Give the text to fill in.");
        return null;
      }
      return {
        ...base,
        op: "fill_placeholder",
        text: change.paragraphs.join("\n"),
      };
    }
    case "place_shape":
      return placeShape(change, index, shape, ctx, add, resolve, () => ok);
    case "edit_table":
      return editTable(change, index, shape, add, ctx.warn, () => ok);
    case "edit_table_structure":
      return tableStructure(change, index, shape, add, ctx.warn);
    case "delete_shape":
      return { ...base, op: "delete_shape" };
    case "reorder_paragraphs":
      return reorderParagraphs(
        change,
        index,
        shape,
        ctx,
        add,
        rangeChecks,
        () => ok,
      );
    case "set_z_order": {
      const others = (ctx.targets.slides.get(change.slideId)?.shapes ?? [])
        .filter((other) => other.id !== shape.id && other.z !== null)
        .map((other) => [other.id, other.z!] as const);
      if (shape.z === null) {
        add(
          `${path}/shapeId`,
          "unsupported_text",
          `PowerPoint did not tell this shape's place in the z-order: ${LEAVE_OUT}`,
        );
        return null;
      }
      const above = others.some(([, z]) => z > shape.z!);
      const below = others.some(([, z]) => z < shape.z!);
      const front =
        change.position === "front" || change.position === "forward";
      if (front ? !above : !below) {
        add(
          `${path}/position`,
          "invalid",
          `This shape is already at the ${front ? "front" : "back"}: leave this operation out.`,
        );
        return null;
      }
      return {
        ...base,
        op: "set_z_order",
        position: change.position,
        others: Object.fromEntries(others),
      };
    }
  }
}

function setFormat(
  change: Extract<ShapeChange, { op: "set_format" }>,
  index: number,
  shape: LiveShape,
  add: (path: string, code: PowerPointChangeCode, message: string) => void,
  rangeChecks: (raw: string, start: number, length: number, at: string) => void,
  ok: () => boolean,
): ShapeDraftOp | null {
  const path = `/changes/${index}`;
  const raw = shape.raw;
  if (raw === null || raw === "") {
    add(
      `${path}/shapeId`,
      "not_text",
      "This shape holds no text to format (a picture, table, chart, line or an empty box). Pick a shape with text.",
    );
    return null;
  }
  const font = fontOf(change);
  if (Object.keys(font).length === 0 && change.alignment === null) {
    add(path, "invalid", "Give at least one property to change.");
    return null;
  }
  if (change.paragraph !== null && change.find !== null) {
    add(
      `${path}/find`,
      "invalid",
      "Give paragraph or find, not both: null for both formats the whole text.",
    );
    return null;
  }
  if (change.find !== null && change.alignment !== null) {
    add(
      `${path}/alignment`,
      "invalid",
      "Alignment applies to whole paragraphs: give paragraph instead of find, or neither for the whole text.",
    );
    return null;
  }
  const spans = powerpointParagraphSpans(raw);
  let range: Span;
  if (change.find !== null) {
    const found = resolveFind(raw, change.find, change.occurrence, path, add);
    if (found === null) return null;
    range = { start: found.start, length: found.length };
  } else if (change.paragraph !== null) {
    const span = spans[change.paragraph];
    if (!span) {
      add(
        `${path}/paragraph`,
        "paragraph_out_of_range",
        `Shape ${shape.id} has ${spans.length} paragraph${spans.length === 1 ? "" : "s"}, counted from 0.`,
      );
      return null;
    }
    if (span.length === 0) {
      add(
        `${path}/paragraph`,
        "empty_paragraph",
        `This paragraph is empty, so there is nothing to format: ${LEAVE_OUT}`,
      );
      return null;
    }
    range = span;
  } else range = { start: 0, length: raw.length };
  rangeChecks(
    raw,
    range.start,
    range.length,
    `${path}/${change.find !== null ? "find" : "paragraph"}`,
  );
  if (!ok()) return null;
  return {
    index,
    slideId: change.slideId,
    shape,
    op: "set_format",
    ...range,
    old: raw.slice(range.start, range.start + range.length),
    paragraphs: spans.filter(
      (span) =>
        span.length > 0 &&
        span.start < range.start + range.length &&
        range.start < span.start + span.length,
    ),
    font,
    alignment: change.alignment,
    scope:
      change.find !== null
        ? "phrase"
        : change.paragraph !== null
          ? "paragraph"
          : "shape",
  };
}

function reorderParagraphs(
  change: Extract<ShapeChange, { op: "reorder_paragraphs" }>,
  index: number,
  shape: LiveShape,
  ctx: ShapeCheckContext,
  add: (path: string, code: PowerPointChangeCode, message: string) => void,
  rangeChecks: (raw: string, start: number, length: number, at: string) => void,
  ok: () => boolean,
): ShapeDraftOp | null {
  const path = `/changes/${index}`;
  const raw = shape.raw;
  if (raw === null) {
    add(
      `${path}/shapeId`,
      "not_text",
      "This shape holds no text (a picture, table, chart or line). Pick a shape with text.",
    );
    return null;
  }
  const spans = powerpointParagraphSpans(raw);
  const { order } = change;
  if (
    order.length !== spans.length ||
    new Set(order).size !== spans.length ||
    order.some((i) => i >= spans.length)
  ) {
    add(
      `${path}/order`,
      "paragraph_out_of_range",
      `Shape ${shape.id} has ${spans.length} paragraph${spans.length === 1 ? "" : "s"}: list each index from 0 to ${spans.length - 1} once, in the new order.`,
    );
    return null;
  }
  const moved = order.flatMap((from, to) => (from === to ? [] : [to]));
  if (moved.length === 0) {
    add(
      `${path}/order`,
      "invalid",
      "This order changes nothing: leave this operation out.",
    );
    return null;
  }
  if (
    moved.some((to) => spans[to].length === 0 || spans[order[to]].length === 0)
  ) {
    add(
      `${path}/order`,
      "empty_paragraph",
      `An empty paragraph would move, and the pane cannot write into an empty paragraph yet: ${LEAVE_OUT}`,
    );
    return null;
  }
  const last = spans[Math.max(...moved)];
  rangeChecks(raw, 0, last.start + last.length, `${path}/order`);
  if (!ok()) return null;
  const looks = ctx.targets.paragraphs?.get(shapeKey(change.slideId, shape.id));
  // Only paragraphs with text move, and each of those was read.
  if (
    !looks ||
    looks.length !== spans.length ||
    moved.some((to) => !looks[to] || !looks[order[to]])
  ) {
    add(
      `${path}/shapeId`,
      "unsupported_text",
      `PowerPoint did not hand over this shape's paragraph levels: ${LEAVE_OUT}`,
    );
    return null;
  }
  const look = (i: number) => looks[i]!;
  const textOf = (i: number) =>
    raw.slice(spans[i].start, spans[i].start + spans[i].length);
  // A mixed paragraph has no one look: its runs take the look of the place it moves to.
  if (
    moved.some(
      (to) =>
        look(order[to]).look === null || look(order[to]).look !== look(to).look,
    )
  )
    ctx.warn({
      kind: "format_stays",
      slideId: change.slideId,
      shape: shapeLabel(shape),
    });
  if (moved.some((to) => look(to).links > 0))
    ctx.warn({
      kind: "link_removed",
      slideId: change.slideId,
      shape: shapeLabel(shape),
    });
  return {
    index,
    slideId: change.slideId,
    shape,
    op: "reorder_paragraphs",
    order,
    edits: moved.map((to) => ({
      ...spans[to],
      old: textOf(to),
      text: textOf(order[to]),
    })),
    levels: moved.flatMap((to) =>
      look(order[to]).level === look(to).level
        ? []
        : [
            {
              ...spans[to],
              textLength: spans[order[to]].length,
              level: look(order[to]).level,
            },
          ],
    ),
    texts: order.map((from) => normalizePowerPointText(textOf(from))),
  };
}

function setLink(
  change: Extract<ShapeChange, { op: "set_link" }>,
  index: number,
  shape: LiveShape,
  ctx: ShapeCheckContext,
  add: (path: string, code: PowerPointChangeCode, message: string) => void,
  rangeChecks: (raw: string, start: number, length: number, at: string) => void,
  ok: () => boolean,
): ShapeDraftOp | null {
  const path = `/changes/${index}`;
  const base = {
    index,
    slideId: change.slideId,
    shape,
    op: "set_link" as const,
    address: change.address,
    screenTip: change.screenTip,
  };
  if (change.find === null) {
    const links = ctx.targets.shapeLinks?.get(
      shapeKey(change.slideId, shape.id),
    );
    if (change.address === null && (links === null || links === undefined)) {
      add(
        `${path}/shapeId`,
        "unsupported_text",
        `PowerPoint did not hand over this shape's links: ${LEAVE_OUT}`,
      );
      return null;
    }
    if (change.address === null && links === 0) {
      add(
        `${path}/address`,
        "invalid",
        "This shape has no link on the whole shape to remove. To remove a link on its text, give find with the linked text.",
      );
      return null;
    }
    return { ...base, range: null };
  }
  const raw = shape.raw;
  if (raw === null) {
    add(
      `${path}/shapeId`,
      "not_text",
      "This shape holds no text to link: give find null to link the whole shape.",
    );
    return null;
  }
  const found = resolveFind(raw, change.find, change.occurrence, path, add);
  if (found === null) return null;
  const { start, length } = found;
  rangeChecks(raw, start, length, `${path}/find`);
  if (!ok()) return null;
  const links =
    ctx.targets.ranges.get(rangeKey(change.slideId, shape.id, start, length))
      ?.linkCount ?? 0;
  if (change.address === null && links === 0) {
    add(`${path}/address`, "invalid", "This text has no link to remove.");
    return null;
  }
  return {
    ...base,
    range: { start, length, old: found.text, links },
  };
}

function placeShape(
  change: Extract<ShapeChange, { op: "place_shape" }>,
  index: number,
  shape: LiveShape,
  ctx: ShapeCheckContext,
  add: (path: string, code: PowerPointChangeCode, message: string) => void,
  resolve: (
    shapeId: string,
    path: string,
    inGroup?: boolean,
  ) => LiveShape | null,
  ok: () => boolean,
): ShapeDraftOp | null {
  const path = `/changes/${index}`;
  const size = ctx.deck.slideSize;
  const relative = change.relativeTo !== null;
  if (relative && (change.left !== null || change.top !== null))
    add(
      `${path}/${change.left !== null ? "left" : "top"}`,
      "invalid",
      "Give left and top, or relativeTo with x and y, not both.",
    );
  if (
    !relative &&
    (change.x !== null || change.y !== null || change.gap !== null)
  )
    add(
      `${path}/relativeTo`,
      "invalid",
      'x, y and gap place a shape relative to relativeTo ("slide" or a shape id): give relativeTo, or leave them null.',
    );
  if (relative && change.x === null && change.y === null)
    add(`${path}/x`, "invalid", "Give x, y or both with relativeTo.");
  if (
    !relative &&
    change.rotation === null &&
    [change.left, change.top, change.width, change.height].every(
      (value) => value === null,
    )
  )
    add(path, "invalid", "Give a new position, size or rotation.");
  const line = shape.type === "Line";
  for (const side of ["width", "height"] as const) {
    const value = change[side];
    if (value === null) continue;
    if (line)
      add(
        `${path}/${side}`,
        "not_resizable",
        "A line can only be moved: leave width and height null.",
      );
    else if (value <= 0)
      add(`${path}/${side}`, "invalid", "Give a size above 0 points.");
  }
  let reference: Box | null = null;
  let against: LiveShape | null = null;
  if (change.relativeTo === "slide") {
    if (size) reference = { left: 0, top: 0, ...size };
    else
      add(
        `${path}/relativeTo`,
        "invalid",
        "PowerPoint did not give the slide size: give left and top instead.",
      );
  } else if (change.relativeTo !== null) {
    if (change.relativeTo === shape.id)
      add(
        `${path}/relativeTo`,
        "invalid",
        "A shape cannot be placed relative to itself.",
      );
    else {
      // The apply finds a reference among the slide's own shapes only, so a group's child is none.
      against = resolve(change.relativeTo, `${path}/relativeTo`, false);
      reference = against?.box ?? null;
    }
  }
  if (!ok()) return null;

  const grow = shape.autoSize === GROW_TO_FIT;
  if (grow && change.height !== null)
    ctx.warn({
      kind: "height_from_text",
      slideId: change.slideId,
      shape: shapeLabel(shape),
    });
  const width = change.width ?? shape.box.width;
  const height = grow ? shape.box.height : (change.height ?? shape.box.height);
  const gap = change.gap ?? DEFAULT_GAP_PT;
  const onSlide = change.relativeTo === "slide";
  const left =
    reference && change.x !== null
      ? placeAlong(
          change.x,
          reference.left,
          reference.width,
          width,
          gap,
          onSlide,
        )
      : (change.left ?? shape.box.left);
  const top =
    reference && change.y !== null
      ? placeAlong(
          change.y,
          reference.top,
          reference.height,
          height,
          gap,
          onSlide,
        )
      : (change.top ?? shape.box.top);
  const box = {
    left: points(left),
    top: points(top),
    width: points(width),
    height: points(height),
  };
  // A turned shape's corners reach past its frame; the frame is what Office.js places.
  const reach = rotatedBounds(box, change.rotation ?? shape.rotation);
  if (
    size &&
    (pastEdge(reach.left, reach.width, size.width) ||
      pastEdge(reach.top, reach.height, size.height))
  ) {
    add(
      path,
      "box_off_slide",
      `The box would be ${box.width}×${box.height} pt at ${box.left}, ${box.top}, past the edges of the ${size.width}×${size.height} pt slide: choose another place or a smaller size.`,
    );
    return null;
  }
  const write: Partial<Box> = {
    ...(change.left !== null || change.x !== null ? { left: box.left } : {}),
    ...(change.top !== null || change.y !== null ? { top: box.top } : {}),
    ...(change.width !== null ? { width: box.width } : {}),
    ...(change.height !== null && !grow ? { height: box.height } : {}),
  };
  const rotation =
    change.rotation !== null &&
    normalizedDegrees(change.rotation) !== normalizedDegrees(shape.rotation)
      ? normalizedDegrees(change.rotation)
      : null;
  if (Object.keys(write).length === 0 && rotation === null) {
    add(
      change.rotation !== null ? `${path}/rotation` : `${path}/height`,
      "invalid",
      change.rotation !== null
        ? "The shape is already turned so: this changes nothing."
        : "PowerPoint sets this box's height from its text, so this changes nothing.",
    );
    return null;
  }

  const others = (ctx.targets.slides.get(change.slideId)?.shapes ?? []).filter(
    (other) => other.id !== shape.id,
  );
  let overlaps = 0;
  for (const other of others)
    if (
      newOverlap(
        overlapArea(shape.box, other.box),
        overlapArea(box, other.box),
      ) &&
      overlaps++ < MAX_WARNED_OVERLAPS
    )
      ctx.warn({
        kind: "overlap",
        slideId: change.slideId,
        shape: shapeLabel(shape),
        other: shapeLabel(other),
        key: `${shape.id}|${other.id}`,
      });
  if (!isFooter(shape)) {
    const layoutId = ctx.deck.slides.find(
      (slide) => slide.id === change.slideId,
    )?.layoutId;
    const warned = new Set<string>();
    for (const zone of zonesOf(ctx.analyses, layoutId))
      if (
        !warned.has(zone.kind) &&
        newOverlap(overlapArea(shape.box, zone.box), overlapArea(box, zone.box))
      ) {
        warned.add(zone.kind);
        ctx.warn({
          kind: "keep_out",
          slideId: change.slideId,
          shape: shapeLabel(shape),
          zone: zone.kind,
          key: `${shape.id}|zone:${zone.kind}`,
        });
      }
  }
  return {
    index,
    slideId: change.slideId,
    shape,
    op: "place_shape",
    box,
    write,
    reference: against
      ? { id: against.id, name: against.name, box: against.box }
      : null,
    rotation,
    announced: [],
  };
}

/** Whether a span along one side of the slide reaches past its edges. */
export const pastEdge = (start: number, extent: number, edge: number) =>
  start < -EDGE_TOLERANCE_PT || start + extent > edge + EDGE_TOLERANCE_PT;

/** Degrees in [0, 360), to a tenth: 359.96 rounds to 0, not 360. */
export const normalizedDegrees = (degrees: number) =>
  (Math.round((((degrees % 360) + 360) % 360) * 10) / 10) % 360;

/** The box a shape's frame covers once turned about its centre. */
export function rotatedBounds(box: Box, degrees: number): Box {
  const turn = (normalizedDegrees(degrees) * Math.PI) / 180;
  const cos = Math.abs(Math.cos(turn));
  const sin = Math.abs(Math.sin(turn));
  const width = box.width * cos + box.height * sin;
  const height = box.width * sin + box.height * cos;
  return {
    left: box.left + (box.width - width) / 2,
    top: box.top + (box.height - height) / 2,
    width,
    height,
  };
}

function editTable(
  change: Extract<ShapeChange, { op: "edit_table" }>,
  index: number,
  shape: LiveShape,
  add: (path: string, code: PowerPointChangeCode, message: string) => void,
  warn: (warning: ValidationWarning) => void,
  ok: () => boolean,
): ShapeDraftOp | null {
  let warned = false;
  const warnLines = () => {
    if (warned) return;
    warned = true;
    warn({
      kind: "line_break_goes",
      slideId: change.slideId,
      shape: shapeLabel(shape),
    });
  };
  const path = `/changes/${index}`;
  if (shape.type !== "Table" && shape.holds !== "Table") {
    add(`${path}/shapeId`, "invalid", "This shape is not a table.");
    return null;
  }
  const table = shape.table;
  if (!table) {
    add(
      `${path}/shapeId`,
      "unsupported_text",
      `PowerPoint did not hand over this table's cells: ${LEAVE_OUT}`,
    );
    return null;
  }
  if (change.cells.length === 0) {
    add(`${path}/cells`, "invalid", "Give at least one cell.");
    return null;
  }
  const seen = new Set<string>();
  const cells: DraftCell[] = [];
  change.cells.forEach((cell, j) => {
    const at = `${path}/cells/${j}`;
    const key = cellKey(cell.row, cell.column);
    if (seen.has(key)) {
      add(at, "invalid", "Each cell is changed once.");
      return;
    }
    seen.add(key);
    if (cell.row >= table.rows || cell.column >= table.columns) {
      add(
        `${at}/${cell.row >= table.rows ? "row" : "column"}`,
        "cell_out_of_range",
        `The table has ${table.rows} rows and ${table.columns} columns, counted from 0.`,
      );
      return;
    }
    const live = table.cells.get(key);
    if (live === null) {
      const area = table.merged.find(
        (item) =>
          cell.row >= item.row &&
          cell.row < item.row + item.rows &&
          cell.column >= item.column &&
          cell.column < item.column + item.columns,
      );
      add(
        at,
        "cell_merged",
        area
          ? `A merged cell covers this cell: change cell (${area.row}, ${area.column}), the merged area's top-left cell, instead.`
          : "A merged cell covers this cell: change the merged area's top-left cell instead.",
      );
      return;
    }
    if (live === undefined) {
      add(
        at,
        "unsupported_text",
        `PowerPoint did not hand over this cell: ${LEAVE_OUT}`,
      );
      return;
    }
    if (live.includes("\v") && cell.text !== normalizePowerPointText(live))
      warnLines();
    if (!cellShownByReads(table.values, cell.row, cell.column)) {
      add(
        at,
        "past_read_cut",
        `This cell lies past where the slide read was cut, so it cannot be changed from here: ${LEAVE_OUT}`,
      );
      return;
    }
    if (
      !sameOld(cell.old, normalizePowerPointText(live), normalizePowerPointText)
    ) {
      add(
        `${at}/old`,
        "cell_mismatch",
        `Cell (${cell.row}, ${cell.column}) does not hold this text. Copy old exactly from your latest read, or ${READ_SLIDE.toLowerCase()}`,
      );
      return;
    }
    cells.push({ ...cell, old: live });
  });
  if (!ok()) return null;
  return { index, slideId: change.slideId, shape, op: "edit_table", cells };
}

const MAX_TABLE_STEP = 20;

/** The texts of an area's cells that hold any, top-left first. */
export function mergedTexts(
  values: readonly (readonly string[])[],
  area: MergedArea,
): string[] {
  const texts: string[] = [];
  for (let row = area.row; row < area.row + area.rows; row++)
    for (
      let column = area.column;
      column < area.column + area.columns;
      column++
    ) {
      const text = normalizePowerPointText(values[row]?.[column] ?? "").trim();
      if (text) texts.push(text);
    }
  return texts;
}

function tableStructure(
  change: Extract<ShapeChange, { op: "edit_table_structure" }>,
  index: number,
  shape: LiveShape,
  add: (path: string, code: PowerPointChangeCode, message: string) => void,
  warn: (warning: ValidationWarning) => void,
): ShapeDraftOp | null {
  const path = `/changes/${index}`;
  if (shape.type !== "Table" && shape.holds !== "Table") {
    add(`${path}/shapeId`, "invalid", "This shape is not a table.");
    return null;
  }
  const table = shape.table;
  if (!table) {
    add(
      `${path}/shapeId`,
      "unsupported_text",
      `PowerPoint did not hand over this table: ${LEAVE_OUT}`,
    );
    return null;
  }
  const { action } = change;
  const rowsAction = action === "add_rows" || action === "delete_rows";
  const along = rowsAction ? table.rows : table.columns;
  const across = rowsAction ? table.columns : table.rows;
  const unused = (fields: (keyof typeof change)[], why: string): boolean => {
    const given = fields.filter((name) => change[name] !== null);
    for (const name of given) add(`${path}/${name}`, "invalid", why);
    return given.length === 0;
  };
  const before = {
    rows: table.rows,
    columns: table.columns,
    values: table.values,
  };
  const base = {
    index,
    slideId: change.slideId,
    shape,
    op: "edit_table_structure" as const,
    action,
    before,
  };
  if (action === "merge_cells" || action === "split_cell") {
    if (
      !unused(
        ["index", "count", "values"],
        "Merging and splitting take row, column, rowCount and columnCount: leave this null.",
      )
    )
      return null;
    if (
      change.row === null ||
      change.column === null ||
      change.rowCount === null ||
      change.columnCount === null
    ) {
      add(path, "invalid", "Give row, column, rowCount and columnCount.");
      return null;
    }
    const area: MergedArea = {
      row: change.row,
      column: change.column,
      rows: change.rowCount,
      columns: change.columnCount,
    };
    const existing = table.merged.find(
      (item) => item.row === area.row && item.column === area.column,
    );
    if (action === "merge_cells") {
      if (
        area.row + area.rows > table.rows ||
        area.column + area.columns > table.columns
      ) {
        add(
          path,
          "cell_out_of_range",
          `The table has ${table.rows} rows and ${table.columns} columns, counted from 0.`,
        );
        return null;
      }
      if (area.rows * area.columns < 2) {
        add(path, "invalid", "Merge at least two cells.");
        return null;
      }
      const cuts = table.merged.some(
        (item) =>
          item.row < area.row + area.rows &&
          area.row < item.row + item.rows &&
          item.column < area.column + area.columns &&
          area.column < item.column + item.columns &&
          !(
            item.row >= area.row &&
            item.column >= area.column &&
            item.row + item.rows <= area.row + area.rows &&
            item.column + item.columns <= area.column + area.columns
          ),
      );
      if (cuts) {
        add(
          path,
          "cell_merged",
          "This area cuts through a merged cell: take the whole merged cell in, or leave it out.",
        );
        return null;
      }
      if (mergedTexts(table.values, area).length > 1)
        warn({
          kind: "merge_joins_text",
          slideId: change.slideId,
          shape: shapeLabel(shape),
        });
    } else {
      if (area.row >= table.rows || area.column >= table.columns) {
        add(
          path,
          "cell_out_of_range",
          `The table has ${table.rows} rows and ${table.columns} columns, counted from 0.`,
        );
        return null;
      }
      if (area.rows * area.columns < 2 || area.rows * area.columns > 100) {
        add(path, "invalid", "Split a cell into 2 to 100 cells.");
        return null;
      }
      const covered = table.merged.some(
        (item) =>
          area.row >= item.row &&
          area.row < item.row + item.rows &&
          area.column >= item.column &&
          area.column < item.column + item.columns &&
          item !== existing,
      );
      if (covered) {
        add(
          path,
          "cell_merged",
          "A merged cell covers this cell: split that merged cell by its top-left cell.",
        );
        return null;
      }
    }
    return { ...base, index: 0, count: 0, values: [], area };
  }
  if (
    !unused(
      ["row", "column", "rowCount", "columnCount"],
      "Adding and deleting rows or columns take index, count and values: leave this null.",
    )
  )
    return null;
  const count = change.count ?? 1;
  if (count > MAX_TABLE_STEP) {
    add(
      `${path}/count`,
      "invalid",
      `Add or delete at most ${MAX_TABLE_STEP} at a time.`,
    );
    return null;
  }
  const lines = rowsAction ? "rows" : "columns";
  /** The merged areas' extents along the rows or columns changed. */
  const spans = table.merged.map((area) =>
    rowsAction
      ? { from: area.row, to: area.row + area.rows }
      : { from: area.column, to: area.column + area.columns },
  );
  if (action === "add_rows" || action === "add_columns") {
    const at = change.index ?? along;
    if (at > along) {
      add(
        `${path}/index`,
        "cell_out_of_range",
        `Give an index from 0 to ${along}, or null for the end.`,
      );
      return null;
    }
    if (spans.some(({ from, to }) => at > from && at < to)) {
      add(
        `${path}/index`,
        "cell_merged",
        `This index lies inside a merged cell: add the ${lines} before or after it, or split it first.`,
      );
      return null;
    }
    const limit = rowsAction ? MAX_TABLE_ROWS : MAX_TABLE_COLUMNS;
    if (along + count > limit) {
      add(
        `${path}/count`,
        "invalid",
        `A table takes at most ${limit} ${rowsAction ? "rows" : "columns"} here.`,
      );
      return null;
    }
    const values = change.values ?? [];
    if (
      change.values !== null &&
      (values.length !== count || values.some((list) => list.length !== across))
    ) {
      add(
        `${path}/values`,
        "invalid",
        `Give ${count} list${count === 1 ? "" : "s"} of ${across} cell texts each, one per new ${rowsAction ? "row" : "column"}, or null.`,
      );
      return null;
    }
    return { ...base, index: at, count, values, area: null };
  }
  if (!unused(["values"], "Deleting takes no values: leave this null."))
    return null;
  if (change.index === null) {
    add(`${path}/index`, "invalid", "Give the first row or column to delete.");
    return null;
  }
  if (change.index + count > along) {
    add(
      `${path}/index`,
      "cell_out_of_range",
      `The table has ${along} ${rowsAction ? "rows" : "columns"}, counted from 0.`,
    );
    return null;
  }
  if (count >= along) {
    add(
      `${path}/count`,
      "invalid",
      "A table keeps at least one row and one column: delete the table's shape instead.",
    );
    return null;
  }
  const first = change.index;
  const end = first + count;
  if (
    spans.some(
      ({ from, to }) =>
        first < to && from < end && !(first <= from && to <= end),
    )
  ) {
    add(
      `${path}/index`,
      "cell_merged",
      `These ${lines} hold part of a merged cell: delete all its ${lines}, or split it first.`,
    );
    return null;
  }
  return { ...base, index: first, count, values: [], area: null };
}

/** The raw text ranges an operation rewrites; null for a whole new text. */
function rewrites(op: ShapeDraftOp): Span[] | null | undefined {
  switch (op.op) {
    case "fill_placeholder":
      return null;
    case "replace_text":
      return [op];
    case "set_paragraph":
      return op.rewrite ? [op] : [];
    case "reorder_paragraphs":
      return op.edits;
    default:
      return undefined;
  }
}

/** The raw text ranges an operation formats or links in place, before any rewrite of the call. */
function formats(op: ShapeDraftOp): Span[] {
  if (op.op === "set_format") return [op];
  return op.op === "set_link" && op.range ? [op.range] : [];
}

const overlaps = (a: Span, b: Span) =>
  a.start < b.start + b.length && b.start < a.start + a.length;

/**
 * A removed paragraph with one neighbouring break: the break before it, or the break after it
 * where it leads (the first paragraph, or one of a run of removed paragraphs from the first). The
 * last paragraph of a run that removes every paragraph takes no break.
 */
function removalCut(
  spans: readonly Span[],
  paragraph: number,
  leading: boolean,
): Span {
  const span = spans[paragraph];
  if (leading || paragraph === 0) {
    const end = spans[paragraph + 1]?.start ?? span.start + span.length;
    return { start: span.start, length: end - span.start };
  }
  const before = spans[paragraph - 1];
  const start = before.start + before.length;
  return { start, length: span.start + span.length - start };
}

type RemovalOp = Extract<ShapeDraftOp, { op: "set_paragraph" }> & {
  removal: ParagraphRemoval;
};

/** An alignment as PowerPoint names it, from set_format's. */
const hostAlignment = (alignment: string) =>
  `${alignment[0].toUpperCase()}${alignment.slice(1)}`;

/**
 * Settles the removals of each shape together, before the conflict check: a run of removed
 * paragraphs from the first takes the break after each, so no break goes twice. Each run's
 * neighbour that stays takes up the merge: its level, alignment and bullet as checked go on one
 * removal, for the write to keep and the check after it to read back. Where the looks were not
 * handed over, the removals are marked unchecked.
 */
export function joinRemovals(ops: readonly ShapeDraftOp[]): void {
  const byShape = new Map<string, RemovalOp[]>();
  for (const op of ops)
    if (op.op === "set_paragraph" && op.removal) {
      const key = shapeKey(op.slideId, op.shape.id);
      byShape.set(key, [...(byShape.get(key) ?? []), op as RemovalOp]);
    }
  for (const [key, removals] of byShape) {
    const raw = removals[0].shape.raw ?? "";
    const spans = powerpointParagraphSpans(raw);
    const removed = new Set(removals.map((op) => op.removal.paragraph));
    const looks = removals[0].removal.looks;
    const lookOf = (i: number) => {
      const look = spans[i]?.length ? looks?.[i] : null;
      return look
        ? JSON.stringify([
            look.level,
            look.alignment,
            look.bullet,
            look.bulletStyle,
          ])
        : null;
    };
    // Runs of removed paragraphs. A run joins onto the paragraph below it (taking the break after
    // each of its paragraphs) where it starts the text, or where only that paragraph looks like it:
    // then either way PowerPoint merges, the paragraph that stays keeps its look.
    const runs: { at: number; end: number; below: boolean }[] = [];
    for (const at of [...removed].sort((a, b) => a - b)) {
      if (removed.has(at - 1)) continue;
      let end = at;
      while (removed.has(end + 1)) end += 1;
      const own = Array.from({ length: end - at + 1 }, (_, k) =>
        lookOf(at + k),
      );
      const like = (i: number) =>
        lookOf(i) !== null && own.every((look) => look === lookOf(i));
      runs.push({
        at,
        end,
        below: at === 0 || (like(end + 1) && !like(at - 1)),
      });
    }
    for (const run of runs)
      for (const op of removals.filter(
        (item) =>
          item.removal.paragraph >= run.at && item.removal.paragraph <= run.end,
      )) {
        const cut = removalCut(spans, op.removal.paragraph, run.below);
        op.start = cut.start;
        op.length = cut.length;
        op.old = raw.slice(cut.start, cut.start + cut.length);
      }
    if (!looks) {
      for (const op of removals) op.removal.unchecked = true;
      continue;
    }
    const others = ops.filter(
      (op) =>
        shapeKey(op.slideId, op.shape.id) === key &&
        !(op.op === "set_paragraph" && op.removal),
    );
    const kept = new Map<
      number,
      { op: RemovalOp; joined: number[]; from: number }
    >();
    for (const { at, end, below } of runs) {
      const neighbour = below ? end + 1 : at - 1;
      if (neighbour >= spans.length) continue;
      const op = removals.find((item) => item.removal.paragraph === at)!;
      const from = below ? spans[at].start : spans[neighbour].start;
      const known = kept.get(neighbour);
      kept.set(neighbour, {
        op: known?.op ?? op,
        joined: [
          ...(known?.joined ?? []),
          ...Array.from({ length: end - at + 1 }, (_, k) => at + k),
        ],
        from: Math.min(from, known?.from ?? from),
      });
    }
    for (const [paragraph, { op, joined, from }] of kept) {
      const span = spans[paragraph];
      const own = looks[paragraph];
      // An empty paragraph shows neither level nor bullet.
      if (span.length === 0 || !own) continue;
      // A level or alignment another operation sets for it is the one to keep through the merge.
      const leveled = others.find(
        (other) =>
          other.op === "set_paragraph" &&
          other.level !== null &&
          other.start === span.start &&
          other.length === span.length,
      );
      const aligned = others.find(
        (other) =>
          other.op === "set_format" &&
          other.alignment !== null &&
          other.paragraphs.some((item) => item.start === span.start),
      );
      const level =
        leveled?.op === "set_paragraph" && leveled.level !== null
          ? leveled.level
          : own.level;
      const alignment =
        aligned?.op === "set_format" && aligned.alignment !== null
          ? hostAlignment(aligned.alignment)
          : own.alignment;
      // A removed paragraph unread (an empty one) may differ: write the look again.
      const differs = (get: (look: ParagraphLook) => unknown) =>
        joined.some((i) => !looks[i] || get(looks[i]) !== get(own));
      op.removal.keeps = {
        ...span,
        paragraph,
        level,
        alignment,
        bullet: own.bullet,
        bulletStyle: own.bulletStyle,
        restore: {
          level: level !== own.level || differs((look) => look.level),
          alignment:
            alignment !== null &&
            (alignment !== own.alignment || differs((look) => look.alignment)),
        },
        from,
      };
    }
  }
}

/**
 * Where a span of the checked text lies once the call's rewrites of its shape are written: edits
 * before it move it, edits inside it change its length.
 */
export function spanAfter(
  edits: readonly { start: number; length: number; text: string }[],
  span: Span,
): Span {
  const inside = edits.filter(
    (edit) =>
      edit.start >= span.start &&
      edit.start + edit.length <= span.start + span.length,
  );
  return {
    start: shiftedStart(edits, span.start),
    length: inside.reduce(
      (length, edit) => length + edit.text.length - edit.length,
      span.length,
    ),
  };
}

export function shapeConflicts(
  ops: readonly ShapeDraftOp[],
  add: (path: string, code: PowerPointChangeCode, message: string) => void,
): void {
  const earlier: ShapeDraftOp[] = [];
  for (const op of ops) {
    const same = earlier.filter(
      (other) => other.slideId === op.slideId && other.shape.id === op.shape.id,
    );
    earlier.push(op);
    const conflict = conflictOf(op, same);
    if (conflict) add(`/changes/${op.index}`, "conflict", conflict);
  }
}

/** Why `op` cannot go with the earlier operations of the call on the same shape; null where it can. */
function conflictOf(
  op: ShapeDraftOp,
  same: readonly ShapeDraftOp[],
): string | null {
  if (op.op === "delete_shape")
    return same.length > 0
      ? "Another operation of this change already changes this shape: delete it in a call of its own."
      : null;
  if (same.some((other) => other.op === "delete_shape"))
    return "Another operation of this change deletes this shape: leave this one out.";
  const removes = (item: ShapeDraftOp) =>
    item.op === "set_paragraph" && item.removal !== null;
  if (
    (removes(op) && same.some((other) => other.op === "reorder_paragraphs")) ||
    (op.op === "reorder_paragraphs" && same.some(removes))
  )
    return "Another operation of this change reorders or removes this shape's paragraphs: remove the paragraph in a call of its own.";
  const written = rewrites(op);
  const formatted = formats(op);
  if (written !== undefined || formatted.length > 0) {
    // A level-only set_paragraph is written in place before any rewrite, at the text as checked.
    const levelOnly = (item: ShapeDraftOp): Span[] =>
      item.op === "set_paragraph" && !item.rewrite ? [item] : [];
    const movesLevel = (levels: Span[], text: Span[] | null | undefined) =>
      levels.length > 0 &&
      text !== undefined &&
      (text === null || levels.some((a) => text.some((b) => overlaps(a, b))));
    if (
      same.some(
        (other) =>
          movesLevel(levelOnly(op), rewrites(other)) ||
          movesLevel(levelOnly(other), written),
      )
    )
      return "Another operation of this change rewrites the paragraph whose indent level this one sets: set the level in a later call.";
    const textClash = same.some((other) => {
      const theirs = rewrites(other);
      if (theirs === undefined || written === undefined) return false;
      if (theirs === null || written === null) return true;
      return written.some((a) => theirs.some((b) => overlaps(a, b)));
    });
    if (textClash)
      return "Another operation of this change already changes this text: put both into one operation.";
    const formatClash = same.some((other) => {
      const theirs = rewrites(other);
      const theirFormats = formats(other);
      if (formatted.length > 0)
        return (
          theirs === null ||
          formatted.some(
            (a) =>
              (theirs ?? []).some((b) => overlaps(a, b)) ||
              theirFormats.some((b) => overlaps(a, b)),
          )
        );
      return (
        theirFormats.length > 0 &&
        (written === null ||
          (written ?? []).some((a) => theirFormats.some((b) => overlaps(a, b))))
      );
    });
    return formatClash
      ? "Another operation of this change already formats or rewrites this text: format it in a later call."
      : null;
  }
  switch (op.op) {
    case "set_z_order":
      return same.some((other) => other.op === "set_z_order")
        ? "Another operation of this change already moves this shape in the z-order."
        : null;
    case "set_alt_text":
    case "set_link":
      return same.some(
        (other) =>
          other.op === op.op &&
          (other.op !== "set_link" || other.range === null),
      )
        ? "Another operation of this change already sets this for the same shape: put both into one operation."
        : null;
    case "place_shape":
      return same.some((other) => other.op === "place_shape")
        ? "This shape is already placed by another operation of this change."
        : null;
    case "edit_table_structure":
      return same.some(
        (other) =>
          other.op === "edit_table" || other.op === "edit_table_structure",
      )
        ? "Another operation of this change already changes this table: change its structure in a call of its own, and its cells in the next."
        : null;
    case "edit_table": {
      if (same.some((other) => other.op === "edit_table_structure"))
        return "Another operation of this change already changes this table's structure: change its cells in the next call.";
      const cells = new Set(
        same.flatMap((other) =>
          other.op === "edit_table"
            ? other.cells.map((cell) => cellKey(cell.row, cell.column))
            : [],
        ),
      );
      return op.cells.some((cell) => cells.has(cellKey(cell.row, cell.column)))
        ? "Another operation of this change already changes one of these cells."
        : null;
    }
    default:
      return null;
  }
}

/**
 * Where a range of the checked text starts once the call's rewrites of that shape are written:
 * edits that end before it shift it by how much they change the length.
 */
export function shiftedStart(
  edits: readonly { start: number; length: number; text: string }[],
  start: number,
): number {
  return edits.reduce(
    (at, edit) =>
      edit.start + edit.length <= start && edit.start < start
        ? at + edit.text.length - edit.length
        : at,
    start,
  );
}

export interface PlannedText {
  slideId: string;
  shape: LiveShape;
  /** The whole new text of a filled placeholder; null for range edits. */
  whole: string | null;
  /** Range edits from the highest start down, so every offset stays valid. */
  edits: { start: number; length: number; old: string; text: string }[];
  after: string;
}

/** Each rewritten shape's edits and its text after all of them. */
export function plannedTexts(ops: readonly { op: string }[]): PlannedText[] {
  const byShape = new Map<string, PlannedText>();
  for (const op of ops.filter(isShapeDraftOp)) {
    const written = rewrites(op);
    if (written === undefined || (written !== null && written.length === 0))
      continue;
    const key = shapeKey(op.slideId, op.shape.id);
    const planned = byShape.get(key) ?? {
      slideId: op.slideId,
      shape: op.shape,
      whole: null,
      edits: [],
      after: op.shape.raw ?? "",
    };
    byShape.set(key, planned);
    if (op.op === "fill_placeholder") planned.whole = op.text;
    else if (op.op === "reorder_paragraphs") planned.edits.push(...op.edits);
    else if (op.op === "replace_text" || op.op === "set_paragraph")
      planned.edits.push({
        start: op.start,
        length: op.length,
        old: op.old,
        text: op.text,
      });
  }
  for (const planned of byShape.values()) {
    planned.edits.sort((a, b) => b.start - a.start);
    planned.after =
      planned.whole ??
      planned.edits.reduce(
        (text, edit) =>
          `${text.slice(0, edit.start)}${edit.text}${text.slice(edit.start + edit.length)}`,
        planned.shape.raw ?? "",
      );
  }
  return [...byShape.values()];
}
