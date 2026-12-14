import {
  FOOTER_KINDS,
  overlapArea,
  slideChecks,
} from "./powerpointLayoutFrame";
import { readShapes } from "./powerpointLayouts";
import { TITLE_PLACEHOLDER_TYPES } from "./powerpointPackage";
import {
  GROW_TO_FIT,
  isShapeDraftOp,
  liveShapeProxy,
  mergedTexts,
  newOverlap,
  normalizedDegrees,
  plannedTexts,
  readShapeLinks,
  shapeKey,
  shiftedStart,
  spanAfter,
  zonesOf,
} from "./powerpointShapeChanges";
import { shapeLabel } from "./powerpointShapeLabel";
import {
  failed,
  normalizePowerPointText,
  powerpointParagraphSpans,
  readEach,
  samePowerPointText,
} from "./powerpointShapeRead";

import type { PowerPointAcceptedChange } from "./powerpointAcceptedChanges";
import type {
  PowerPointSlideChecks,
  PowerPointSlideReport,
} from "./powerpointChangeWrite";
import type {
  PowerPointAlignment,
  PowerPointZOrder,
} from "./powerpointChanges";
import type { Box, Size } from "./powerpointLayoutFrame";
import type { ShapeRead } from "./powerpointLayouts";
import type {
  FontWrite,
  ParagraphKept,
  PlannedText,
  ShapeDraftOp,
  Span,
} from "./powerpointShapeChanges";
import type { PowerPointFlag } from "./powerpointWriteGuard";

const SAME_BOX_PT = 1;
const GROWN_PT = 0.5;
const MAX_CHECKS = 10;

export interface ShapeTargets {
  proxies: Map<string, PowerPoint.Shape>;
  autoSize: Map<string, string | null>;
  /** The links on a whole shape that a set_link removes, by shape key. */
  shapeLinks: Map<string, PowerPoint.Hyperlink[]>;
}

export const noShapeTargets = (): ShapeTargets => ({
  proxies: new Map(),
  autoSize: new Map(),
  shapeLinks: new Map(),
});

const shapeOps = (draft: PowerPointAcceptedChange) =>
  draft.ops.filter(isShapeDraftOp);

const opKey = (op: ShapeDraftOp) => shapeKey(op.slideId, op.shape.id);

const SIDES = ["left", "top", "width", "height"] as const;

/** Within the tolerance; a grow-to-fit box's height is PowerPoint's, so it is left out. */
const near = (a: Box, b: Box, height: boolean) =>
  SIDES.every(
    (side) =>
      (side === "height" && !height) ||
      Math.abs(a[side] - b[side]) <= SAME_BOX_PT,
  );

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/**
 * R1 for the shape operations: every written shape is still where it was (at the top level of
 * its slide or in its groups), its whole text and each target range read as checked, a placed
 * shape keeps its box and every cell its old text. Reads only.
 */
export async function recheckShapes(
  context: PowerPoint.RequestContext,
  draft: PowerPointAcceptedChange,
): Promise<{ leftOut: string[]; targets: ShapeTargets }> {
  const targets = noShapeTargets();
  const ops = shapeOps(draft);
  const leftOut = new Set<string>();
  if (ops.length === 0) return { leftOut: [], targets };
  const where = (slideId: string) =>
    `slide ${draft.before.indexOf(slideId) + 1}`;
  const slideIds = [...new Set(ops.map((op) => op.slideId))];
  const lists = await readEach(context, slideIds, (slideId) => {
    const shapes = context.presentation.slides
      .getItem(slideId)
      .shapes.load("items/id,items/left,items/top,items/width,items/height");
    return () => shapes.items;
  });
  const grouped = ops.filter((op) => op.shape.path.length > 0);
  const inGroups = await readEach(context, grouped, (op) => {
    const proxy = liveShapeProxy(context, op.slideId, op.shape).load("id");
    return () => (proxy.isNullObject ? null : proxy);
  });
  for (const op of ops) {
    const list = lists[slideIds.indexOf(op.slideId)];
    if (failed(list)) {
      leftOut.add(
        `${where(op.slideId)}: PowerPoint did not hand over its shapes`,
      );
      continue;
    }
    const nested = grouped.includes(op)
      ? inGroups[grouped.indexOf(op)]
      : undefined;
    const proxy =
      op.shape.path.length > 0
        ? nested && !failed(nested)
          ? nested
          : undefined
        : list.find((item) => item.id === op.shape.id);
    if (proxy) targets.proxies.set(opKey(op), proxy);
    else leftOut.add(`${where(op.slideId)}: “${op.shape.name}” is gone`);
  }
  const changed = (op: { slideId: string; shape: { name: string } }) =>
    leftOut.add(
      `${where(op.slideId)}: “${op.shape.name}” changed since the check`,
    );

  const planned = plannedTexts(draft.ops).filter((item) =>
    targets.proxies.has(shapeKey(item.slideId, item.shape.id)),
  );
  const rewritten = new Set(
    planned.map((item) => shapeKey(item.slideId, item.shape.id)),
  );
  // Formats and levels go by offsets into the checked text, so that text must be unchanged too.
  const offsetOnly = [
    ...new Map(
      ops
        .filter(
          (op) =>
            (op.op === "set_format" ||
              op.op === "set_paragraph" ||
              (op.op === "set_link" && op.range !== null)) &&
            targets.proxies.has(opKey(op)) &&
            !rewritten.has(opKey(op)),
        )
        .map((op) => [opKey(op), op] as const),
    ).values(),
  ];
  const unchanged = await readEach(context, offsetOnly, (op) => {
    const frame = targets.proxies
      .get(opKey(op))!
      .getTextFrameOrNullObject()
      .load("autoSizeSetting");
    const range = frame.textRange.load("text");
    return () => ({ raw: range.text, autoSize: frame.autoSizeSetting });
  });
  offsetOnly.forEach((op, i) => {
    const read = unchanged[i];
    if (failed(read) || read.raw !== op.shape.raw) changed(op);
    else targets.autoSize.set(opKey(op), read.autoSize);
  });
  const proxyOf = (item: { slideId: string; shape: { id: string } }) =>
    targets.proxies.get(shapeKey(item.slideId, item.shape.id))!;
  const texts = await readEach(context, planned, (item) => {
    const frame = proxyOf(item)
      .getTextFrameOrNullObject()
      .load("autoSizeSetting");
    const range = frame.textRange.load("text");
    return () => ({ raw: range.text, autoSize: frame.autoSizeSetting });
  });
  const same = planned.filter((item, i) => {
    const read = texts[i];
    if (failed(read) || read.raw !== item.shape.raw) {
      changed(item);
      return false;
    }
    targets.autoSize.set(shapeKey(item.slideId, item.shape.id), read.autoSize);
    return true;
  });
  const edits = same.flatMap((item) =>
    item.edits.map((edit) => ({ item, edit })),
  );
  const ranges = await readEach(context, edits, ({ item, edit }) => {
    const range = proxyOf(item)
      .getTextFrameOrNullObject()
      .textRange.getSubstring(edit.start, edit.length)
      .load("text");
    return () => range.text;
  });
  edits.forEach(({ item, edit }, i) => {
    const text = ranges[i];
    if (failed(text) || text !== edit.old) changed(item);
  });

  const boxOf = (proxy: PowerPoint.Shape): Box => ({
    left: proxy.left,
    top: proxy.top,
    width: proxy.width,
    height: proxy.height,
  });
  for (const op of ops) {
    const proxy = targets.proxies.get(opKey(op));
    if (op.op !== "place_shape" || !proxy) continue;
    if (!near(boxOf(proxy), op.shape.box, op.shape.autoSize !== GROW_TO_FIT))
      changed(op);
    const { reference } = op;
    const list = lists[slideIds.indexOf(op.slideId)];
    if (!reference || failed(list)) continue;
    const now = list.find((item) => item.id === reference.id);
    if (!now) leftOut.add(`${where(op.slideId)}: “${reference.name}” is gone`);
    else if (!near(boxOf(now), reference.box, true))
      changed({ slideId: op.slideId, shape: reference });
  }

  const cells = ops.flatMap((op) =>
    op.op === "edit_table" && targets.proxies.has(opKey(op))
      ? op.cells.map((cell) => ({ op, cell }))
      : [],
  );
  const cellTexts = await readEach(context, cells, ({ op, cell }) => {
    const read = targets.proxies
      .get(opKey(op))!
      .getTable()
      .getCellOrNullObject(cell.row, cell.column)
      .load("text");
    return () => (read.isNullObject ? null : read.text);
  });
  cells.forEach(({ op, cell }, i) => {
    const text = cellTexts[i];
    if (failed(text) || text !== cell.old) changed(op);
  });
  const restructured = ops.filter(
    (op) => op.op === "edit_table_structure" && targets.proxies.has(opKey(op)),
  );
  const tables = await readEach(context, restructured, (op) => {
    const table = targets.proxies
      .get(opKey(op))!
      .getTable()
      .load("rowCount,columnCount,values");
    return () => ({
      rows: table.rowCount,
      columns: table.columnCount,
      values: table.values,
    });
  });
  restructured.forEach((op, i) => {
    const read = tables[i];
    if (
      op.op === "edit_table_structure" &&
      (failed(read) ||
        read.rows !== op.before.rows ||
        read.columns !== op.before.columns ||
        JSON.stringify(read.values) !== JSON.stringify(op.before.values))
    )
      changed(op);
  });
  const unlinked = ops.filter(
    (op) =>
      op.op === "set_link" &&
      !op.range &&
      op.address === null &&
      targets.proxies.has(opKey(op)),
  );
  const links = await readShapeLinks(
    context,
    unlinked.map((op) => ({ slideId: op.slideId, shapeId: op.shape.id })),
  );
  unlinked.forEach((op, i) => {
    const list = links[i];
    if (!list || list.length === 0) changed(op);
    else
      targets.shapeLinks.set(
        opKey(op),
        list.map(({ link }) => link),
      );
  });
  return { leftOut: [...leftOut], targets };
}

const UNDERLINE = { true: "Single", false: "None" } as const;
const ALIGNMENT: Record<PowerPointAlignment, string> = {
  left: "Left",
  center: "Center",
  right: "Right",
  justify: "Justify",
};

/**
 * Levels and formats on the offsets as checked, before any rewrite: a rewrite keeps the level and
 * the look of its range's start, so the order loses neither.
 */
function queueInPlace(
  draft: PowerPointAcceptedChange,
  targets: ShapeTargets,
): number {
  let queued = 0;
  for (const op of shapeOps(draft)) {
    const proxy = targets.proxies.get(opKey(op));
    if (!proxy) continue;
    const range = (span: { start: number; length: number }) =>
      proxy.textFrame.textRange.getSubstring(span.start, span.length);
    if (op.op === "set_paragraph" && op.level !== null) {
      range(op).paragraphFormat.indentLevel = op.level;
      queued += 1;
    }
    if (op.op === "reorder_paragraphs" && op.levels.length > 0) {
      for (const level of op.levels)
        range(level).paragraphFormat.indentLevel = level.level;
      queued += 1;
    }
    if (op.op === "set_alt_text") {
      if (op.title !== null) proxy.altTextTitle = op.title;
      if (op.description !== null) proxy.altTextDescription = op.description;
      if (op.decorative !== null) proxy.isDecorative = op.decorative;
      queued += 1;
    }
    if (op.op === "set_link") {
      const link = {
        address: op.address ?? "",
        ...(op.screenTip !== null ? { screenTip: op.screenTip } : {}),
      };
      if (!op.range && op.address !== null) proxy.setHyperlink(link);
      else if (!op.range)
        for (const own of targets.shapeLinks.get(opKey(op)) ?? []) own.delete();
      else if (op.address !== null) range(op.range).setHyperlink(link);
      // Last first, so the indices of the ones still to go stay put.
      else
        for (let k = op.range.links - 1; k >= 0; k--)
          range(op.range).hyperlinks.getItemAt(k).delete();
      queued += 1;
    }
    if (op.op !== "set_format") continue;
    const font = range(op).font;
    const { name, size, color, bold, italic, underline } = op.font;
    if (name !== undefined) font.name = name;
    if (size !== undefined) font.size = size;
    if (color !== undefined) font.color = color;
    if (bold !== undefined) font.bold = bold;
    if (italic !== undefined) font.italic = italic;
    if (underline !== undefined) font.underline = UNDERLINE[`${underline}`];
    if (op.alignment !== null)
      for (const paragraph of op.paragraphs)
        range(paragraph).paragraphFormat.horizontalAlignment = ALIGNMENT[
          op.alignment
        ] as PowerPoint.ParagraphHorizontalAlignment;
    queued += 1;
  }
  return queued;
}

/**
 * Levels and formats, then text from the highest start down, then boxes, then cells; returns the
 * commands queued.
 */
export function queueShapeWrites(
  draft: PowerPointAcceptedChange,
  targets: ShapeTargets,
): number {
  let queued = queueInPlace(draft, targets);
  const planned = plannedTexts(draft.ops);
  const kept = keptParagraphs(draft, planned).filter(
    ({ keeps }) => keeps.restore.level || keeps.restore.alignment,
  );
  for (const item of planned) {
    const proxy = targets.proxies.get(shapeKey(item.slideId, item.shape.id));
    if (!proxy) continue;
    const range = proxy.textFrame.textRange;
    const checked = (item.shape.raw ?? "").length;
    // A merge may hand the paragraph a removal joins onto the look of the one that went: write its
    // level and alignment again once its merges ran, on offsets inside the text as checked.
    const pending = kept.filter(
      ({ op }) => op.slideId === item.slideId && op.shape.id === item.shape.id,
    );
    const restore = ({ keeps, at }: (typeof kept)[number]) => {
      // The text before it is still as checked; the merges that reach it have run.
      const start = keeps.from;
      const length = Math.min(at.length, checked - start);
      pending.splice(
        pending.findIndex((entry) => entry.keeps === keeps),
        1,
      );
      if (length <= 0) return;
      const format = range.getSubstring(start, length).paragraphFormat;
      if (keeps.restore.level) format.indentLevel = keeps.level;
      if (keeps.restore.alignment && keeps.alignment !== null)
        format.horizontalAlignment =
          keeps.alignment as PowerPoint.ParagraphHorizontalAlignment;
      queued += 1;
    };
    if (item.whole !== null) {
      range.text = item.whole;
      queued += 1;
    }
    for (const edit of item.edits) {
      // Edits go from the highest start down: before the first one ahead of where it starts once
      // merged, every edit at or after that place has run.
      for (const entry of pending.filter(
        ({ keeps }) => edit.start < keeps.from,
      ))
        restore(entry);
      range.getSubstring(edit.start, edit.length).text = edit.text;
      queued += 1;
    }
    for (const entry of [...pending]) restore(entry);
  }
  for (const op of shapeOps(draft)) {
    const proxy = targets.proxies.get(opKey(op));
    if (op.op !== "place_shape" || !proxy) continue;
    for (const side of SIDES) {
      const value = op.write[side];
      if (value !== undefined) proxy[side] = value;
    }
    if (op.rotation !== null) proxy.rotation = op.rotation;
    queued += 1;
  }
  for (const op of shapeOps(draft)) {
    const proxy = targets.proxies.get(opKey(op));
    if (op.op !== "set_z_order" || !proxy) continue;
    proxy.setZOrder(Z_ORDER[op.position]);
    queued += 1;
  }
  for (const op of shapeOps(draft)) {
    const proxy = targets.proxies.get(opKey(op));
    if (op.op !== "edit_table" || !proxy) continue;
    const table = proxy.getTable();
    for (const cell of op.cells)
      table.getCellOrNullObject(cell.row, cell.column).text = cell.text;
    queued += 1;
  }
  for (const op of shapeOps(draft)) {
    const proxy = targets.proxies.get(opKey(op));
    if (op.op !== "edit_table_structure" || !proxy) continue;
    queueTableStructure(proxy.getTable(), op);
    queued += 1;
  }
  // Last: no other operation of the call touches a shape it deletes.
  for (const op of shapeOps(draft)) {
    const proxy = targets.proxies.get(opKey(op));
    if (op.op !== "delete_shape" || !proxy) continue;
    proxy.delete();
    queued += 1;
  }
  return queued;
}

/** The paragraphs the call's removals join onto, and where each lies once the text is written. */
function keptParagraphs(
  draft: PowerPointAcceptedChange,
  planned: readonly PlannedText[],
): { op: ShapeDraftOp; keeps: Span & ParagraphKept; at: Span }[] {
  return shapeOps(draft).flatMap((op) => {
    const keeps = op.op === "set_paragraph" ? op.removal?.keeps : null;
    if (!keeps) return [];
    const edits =
      planned.find(
        (item) => item.slideId === op.slideId && item.shape.id === op.shape.id,
      )?.edits ?? [];
    return [{ op, keeps, at: spanAfter(edits, keeps) }];
  });
}

const LONE_BULLET = /^[\s•◦▪▫‣⁃∙·●○■□►▸➢✓✔*–—-]+$/u;

type BlankPlace = "start" | "between" | "end";

/**
 * A text's blank lines by index: empty paragraphs at its start, between its lines and at its end,
 * and paragraphs that hold only spaces or a typed bullet, which PowerPoint shows as a lone bullet.
 * A text without any other text has none.
 */
function blankLines(
  raw: string,
): Record<BlankPlace, number[]> & { lone: number[] } {
  const texts = powerpointParagraphSpans(raw).map(({ start, length }) =>
    raw.slice(start, start + length),
  );
  const filled = texts.flatMap((text, i) =>
    text !== "" && !LONE_BULLET.test(text) ? [i] : [],
  );
  const none = { start: [], between: [], end: [], lone: [] };
  if (filled.length === 0) return none;
  const first = filled[0];
  const last = filled[filled.length - 1];
  const empty = texts.flatMap((text, i) => (text === "" ? [i] : []));
  return {
    start: empty.filter((i) => i < first),
    between: empty.filter((i) => i > first && i < last),
    end: empty.filter((i) => i > last),
    lone: texts.flatMap((text, i) =>
      text !== "" && LONE_BULLET.test(text) ? [i] : [],
    ),
  };
}

const PLACES: Record<BlankPlace, string> = {
  start: "at its start",
  between: "between its lines",
  end: "at its end",
};

const removesIt = (list: readonly number[], fields: string) =>
  `set_paragraph with ${fields} removes ${list.length === 1 ? "it" : "each"}, unless the user wants ${list.length === 1 ? "it" : "them"}.`;

const indices = (list: readonly number[]) =>
  list.length === 1
    ? `paragraph ${list[0]}`
    : `paragraphs ${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}`;

const excerpt = (text: string) => {
  const flat = normalizePowerPointText(text).replace(/\n+/g, " ");
  return flat.length > 40 ? `${flat.slice(0, 40)}…` : flat;
};

const Z_ORDER: Record<PowerPointZOrder, PowerPoint.ShapeZOrder> = {
  front: "BringToFront" as PowerPoint.ShapeZOrder,
  back: "SendToBack" as PowerPoint.ShapeZOrder,
  forward: "BringForward" as PowerPoint.ShapeZOrder,
  backward: "SendBackward" as PowerPoint.ShapeZOrder,
};

type TableStructureOp = Extract<ShapeDraftOp, { op: "edit_table_structure" }>;

function queueTableStructure(table: PowerPoint.Table, op: TableStructureOp) {
  const { action, index, count, values, area, before } = op;
  switch (action) {
    case "add_rows":
    case "add_columns": {
      const rows = action === "add_rows";
      const along = rows ? before.rows : before.columns;
      // At the end by the documented null, not by an index one past the last.
      (rows ? table.rows : table.columns).add(
        index >= along ? null : index,
        count,
      );
      values.forEach((list, k) =>
        list.forEach((text, j) => {
          if (!text) return;
          const cell = rows
            ? table.getCellOrNullObject(index + k, j)
            : table.getCellOrNullObject(j, index + k);
          cell.text = text;
        }),
      );
      return;
    }
    case "delete_rows":
    case "delete_columns":
      // Last first, so the indices of the ones still to go stay put.
      for (let k = index + count - 1; k >= index; k--)
        (action === "delete_rows" ? table.rows : table.columns)
          .getItemAt(k)
          .delete();
      return;
    case "merge_cells":
      table.mergeCells(area!.row, area!.column, area!.rows, area!.columns);
      return;
    case "split_cell":
      table
        .getCellOrNullObject(area!.row, area!.column)
        .split(area!.rows, area!.columns);
      return;
  }
}

/** The values a table should read after a row or column change. */
function expectedValues(op: TableStructureOp): string[][] | null {
  const { action, index, count, values, before } = op;
  const blank = (n: number) => Array.from({ length: n }, () => "");
  const rows = before.values.map((row) => [...row]);
  switch (action) {
    case "add_rows":
      rows.splice(
        index,
        0,
        ...Array.from(
          { length: count },
          (_, k) => values[k] ?? blank(before.columns),
        ),
      );
      return rows;
    case "add_columns":
      return rows.map((row, r) => {
        row.splice(
          index,
          0,
          ...Array.from({ length: count }, (_, k) => values[k]?.[r] ?? ""),
        );
        return row;
      });
    case "delete_rows":
      rows.splice(index, count);
      return rows;
    case "delete_columns":
      return rows.map((row) => {
        row.splice(index, count);
        return row;
      });
    default:
      return null;
  }
}

/**
 * PowerPoint leaves a grow-to-fit box at its old height after an add-in write; assigning the
 * setting again makes it grow (measured on Windows). Queued last, so a throw here loses nothing.
 */
export function queueAutoFit(
  draft: PowerPointAcceptedChange,
  targets: ShapeTargets,
): number {
  let queued = 0;
  const keys = new Set([
    ...plannedTexts(draft.ops).map((item) =>
      shapeKey(item.slideId, item.shape.id),
    ),
    ...shapeOps(draft).flatMap((op) =>
      op.op === "set_format" &&
      (op.font.size !== undefined || op.font.name !== undefined)
        ? [opKey(op)]
        : [],
    ),
  ]);
  for (const key of keys) {
    const proxy = targets.proxies.get(key);
    if (!proxy || targets.autoSize.get(key) !== GROW_TO_FIT) continue;
    proxy.getTextFrameOrNullObject().autoSizeSetting = GROW_TO_FIT;
    queued += 1;
  }
  return queued;
}

export interface ShapeVerification {
  changed: string[];
  leftOut: string[];
  warnings: string[];
  reports: PowerPointSlideReport[];
  followUp: boolean;
  /** What no operation can set, for the user to fix by hand: a bullet a merge took or added. */
  flags: PowerPointFlag[];
  /** Operations, by their index, that the checks did not find as intended. */
  missed: number[];
  /** Operations, by their index, written but not confirmed: the checks could not read them back. */
  unconfirmed: number[];
  /** Cells not as intended, as "<operation index>:<row>:<column>". */
  missedCells: string[];
}

const paragraphsOf = (text: string) =>
  powerpointParagraphSpans(text).map(({ start, length }) =>
    normalizePowerPointText(text.slice(start, start + length)),
  );

/**
 * Whether a text operation's own paragraph reads as planned where its shape's text as a whole does
 * not: the deck holds that paragraph as often as the planned text does, and the paragraph as
 * checked no more often.
 */
function paragraphLanded(
  op: ShapeDraftOp,
  planned: PlannedText,
  read: string,
): boolean {
  if (
    planned.whole !== null ||
    !(
      op.op === "replace_text" ||
      (op.op === "set_paragraph" && op.rewrite && !op.removal)
    )
  )
    return false;
  const raw = planned.shape.raw ?? "";
  const span = powerpointParagraphSpans(raw).find(
    ({ start, length }) =>
      start <= op.start && op.start + op.length <= start + length,
  );
  if (!span) return false;
  const after = spanAfter(planned.edits, span);
  const was = normalizePowerPointText(
    raw.slice(span.start, span.start + span.length),
  );
  const meant = normalizePowerPointText(
    planned.after.slice(after.start, after.start + after.length),
  );
  const count = (text: string, paragraph: string) =>
    paragraphsOf(text).filter((line) => line === paragraph).length;
  return (
    count(read, meant) >= count(planned.after, meant) &&
    count(read, was) <= count(planned.after, was)
  );
}

/**
 * R3 for the shape operations: the written texts, boxes and cells, and per edited slide the checks
 * on the written shapes only, against their boxes before the change: new keep-out collisions, new
 * overlaps, edges, emptied placeholders, and text that got longer where no check covers its fit.
 */
export async function verifyShapes(
  context: PowerPoint.RequestContext,
  draft: PowerPointAcceptedChange,
  {
    targets,
    slideSize,
    position,
    layoutName,
  }: {
    targets: ShapeTargets;
    slideSize: Size | null;
    position: (slideId: string) => number;
    layoutName: (slideId: string) => string;
  },
): Promise<ShapeVerification> {
  const ops = shapeOps(draft);
  const out: ShapeVerification = {
    changed: [],
    leftOut: [],
    warnings: [],
    reports: [],
    followUp: false,
    flags: [],
    missed: [],
    unconfirmed: [],
    missedCells: [],
  };
  if (ops.length === 0) return out;
  const slideIds = [...new Set(ops.map((op) => op.slideId))];
  const lists = await readShapes(
    context,
    slideIds.map(
      (slideId) => context.presentation.slides.getItem(slideId).shapes,
    ),
    true,
    true,
  );
  const after = new Map<string, ShapeRead>();
  slideIds.forEach((slideId, i) =>
    (lists[i] ?? []).forEach((shape) =>
      after.set(shapeKey(slideId, shape.id), shape),
    ),
  );
  const grouped = [
    ...new Map(
      ops
        .filter((op) => op.shape.path.length > 0)
        .map((op) => [opKey(op), op] as const),
    ).values(),
  ];
  const inGroups = await readEach(context, grouped, (op) => {
    const proxy = liveShapeProxy(context, op.slideId, op.shape).load(
      "id,name,type,left,top,width,height",
    );
    return (): ShapeRead | null =>
      proxy.isNullObject
        ? null
        : {
            proxy,
            id: proxy.id,
            name: proxy.name,
            shapeType: proxy.type,
            type: null,
            box: {
              left: proxy.left,
              top: proxy.top,
              width: proxy.width,
              height: proxy.height,
            },
          };
  });
  grouped.forEach((op, i) => {
    const read = inGroups[i];
    if (!read || failed(read)) return;
    after.set(opKey(op), read);
    lists[slideIds.indexOf(op.slideId)]?.push(read);
  });
  const where = (slideId: string) => `slide ${position(slideId)}`;

  const planned = plannedTexts(draft.ops);
  const found = planned.filter((item) =>
    after.has(shapeKey(item.slideId, item.shape.id)),
  );
  const reads = await readEach(context, found, (item) => {
    const range = after
      .get(shapeKey(item.slideId, item.shape.id))!
      .proxy.getTextFrameOrNullObject()
      .textRange.load("text");
    return () => range.text;
  });
  const texts = planned.map((item) => {
    const at = found.indexOf(item);
    return at < 0 ? null : reads[at];
  });
  const textAfter = new Map<string, string>();
  planned.forEach((item, i) => {
    const text = texts[i];
    const key = shapeKey(item.slideId, item.shape.id);
    const read = text !== null && !failed(text) ? text : null;
    const name = item.shape.name;
    if (read !== null && samePowerPointText(read, item.after)) {
      textAfter.set(key, normalizePowerPointText(read));
      out.changed.push(`${where(item.slideId)}: text of “${name}”`);
    } else {
      // Each paragraph a removal planned away must be gone, and no other one.
      const count =
        read === null ? null : powerpointParagraphSpans(read).length;
      const intended = powerpointParagraphSpans(item.after).length;
      out.leftOut.push(
        count !== null && count !== intended
          ? `${where(item.slideId)}: text of “${name}” not as intended: ${plural(count, "paragraph")} where ${intended} were planned`
          : `${where(item.slideId)}: text of “${name}” not as intended`,
      );
      // The shape's text is written as one; an operation whose own paragraph reads as planned is
      // made all the same.
      let landed = false;
      for (const op of ops)
        if (shapeKey(op.slideId, op.shape.id) === key) {
          if (read !== null && paragraphLanded(op, item, read)) landed = true;
          else out.missed.push(op.index);
        }
      if (landed) out.changed.push(`${where(item.slideId)}: text of “${name}”`);
    }
    if (read === null) return;
    // New where a place holds more than before; the indices are the text's now, counted from 0.
    const now = blankLines(read);
    const was = blankLines(item.shape.raw ?? "");
    for (const place of ["start", "between", "end"] as const)
      if (now[place].length > was[place].length) {
        const list = now[place];
        out.warnings.push(
          `${where(item.slideId)}: “${name}” has a new blank line ${PLACES[place]}: ${indices(list)} ${list.length === 1 ? "is" : "are"} empty (counted from 0). ${removesIt(list, 'old "" and text ""')}`,
        );
        out.followUp = true;
      }
    if (now.lone.length > was.lone.length) {
      const list = now.lone;
      out.warnings.push(
        `${where(item.slideId)}: “${name}” has a new line that only shows a bullet: ${indices(list)} (counted from 0). ${removesIt(list, 'text ""')}`,
      );
      out.followUp = true;
    }
  });
  await verifyInPlace(context, ops, planned, after, where, out);
  await verifyKept(context, draft, keptParagraphs(draft, planned), {
    after,
    textAfter,
    where,
    out,
  });

  const turned = ops.filter(
    (op) =>
      op.op === "place_shape" && op.rotation !== null && after.has(opKey(op)),
  );
  const rotations = await readEach(context, turned, (op) => {
    const proxy = after.get(opKey(op))!.proxy.load("rotation");
    return () => proxy.rotation;
  });
  for (const op of ops) {
    if (op.op !== "place_shape") continue;
    const shape = after.get(opKey(op));
    const at = turned.indexOf(op);
    const rotation = at >= 0 ? rotations[at] : undefined;
    const turnedRight =
      op.rotation === null ||
      (typeof rotation === "number" &&
        Math.abs(normalizedDegrees(rotation) - op.rotation) < 0.5);
    if (
      shape &&
      turnedRight &&
      near(shape.box, op.box, op.shape.autoSize !== GROW_TO_FIT)
    )
      out.changed.push(`${where(op.slideId)}: “${op.shape.name}” placed`);
    else {
      out.leftOut.push(
        `${where(op.slideId)}: “${op.shape.name}” not where intended`,
      );
      out.missed.push(op.index);
    }
  }
  for (const op of ops)
    if (op.op === "delete_shape")
      if (after.has(opKey(op))) {
        out.leftOut.push(
          `${where(op.slideId)}: “${op.shape.name}” not deleted`,
        );
        out.missed.push(op.index);
      } else
        out.changed.push(`${where(op.slideId)}: “${op.shape.name}” deleted`);
  await verifyZOrder(context, ops, where, out);

  const cells = ops.flatMap((op) =>
    op.op === "edit_table" && after.has(opKey(op))
      ? op.cells.map((cell) => ({ op, cell }))
      : [],
  );
  const cellTexts = await readEach(context, cells, ({ op, cell }) => {
    const read = after
      .get(opKey(op))!
      .proxy.getTable()
      .getCellOrNullObject(cell.row, cell.column)
      .load("text");
    return () => (read.isNullObject ? null : read.text);
  });
  for (const op of ops) {
    if (op.op !== "edit_table") continue;
    const right = new Set(
      cells.flatMap(({ op: owner, cell }, i) => {
        const text = cellTexts[i];
        return owner === op &&
          !failed(text) &&
          text !== null &&
          samePowerPointText(text, cell.text)
          ? [cell]
          : [];
      }),
    );
    const wrong = op.cells.filter((cell) => !right.has(cell));
    for (const cell of wrong) {
      out.leftOut.push(
        `${where(op.slideId)}: cell (${cell.row}, ${cell.column}) of “${op.shape.name}” not as intended`,
      );
      out.missedCells.push(`${op.index}:${cell.row}:${cell.column}`);
    }
    if (wrong.length < op.cells.length)
      out.changed.push(
        `${where(op.slideId)}: ${plural(op.cells.length - wrong.length, "cell")} of “${op.shape.name}”`,
      );
  }

  await verifyTables(context, ops, after, where, out);

  slideIds.forEach((slideId, i) => {
    const shapes = lists[i];
    const edited = draft.editedSlides.get(slideId);
    if (!shapes || !edited) return;
    const { checks, followUp } = editedChecks(
      draft,
      slideId,
      shapes,
      edited.shapes,
      zonesOf(draft.analyses, edited.layoutId),
      slideSize,
      { targets, textAfter },
    );
    out.followUp ||= followUp;
    out.reports.push({
      id: slideId,
      position: position(slideId),
      change: "edited",
      layout: layoutName(slideId),
      checks,
    });
  });
  return out;
}

/**
 * R3 for removals: the paragraph each one joins onto keeps its level, alignment and bullet, which a
 * merge may otherwise take from the paragraph that went (spacing is not readable). Read only where
 * the shape's text is as planned. A bullet no operation can set goes to the user as a flag; a
 * removal whose looks were not handed over is reported as not checked, never as verified.
 */
async function verifyKept(
  context: PowerPoint.RequestContext,
  draft: PowerPointAcceptedChange,
  kept: ReturnType<typeof keptParagraphs>,
  {
    after,
    textAfter,
    where,
    out,
  }: {
    after: ReadonlyMap<string, ShapeRead>;
    textAfter: ReadonlyMap<string, string>;
    where: (slideId: string) => string;
    out: ShapeVerification;
  },
) {
  const ops = shapeOps(draft);
  const removal = (op: ShapeDraftOp) => {
    const text = op.op === "set_paragraph" ? (op.removal?.text ?? "") : "";
    return text.trim()
      ? `removal of “${excerpt(text)}” from “${op.shape.name}”`
      : `removal of a blank line from “${op.shape.name}”`;
  };
  // A removal the check does not confirm is not counted as made: its shape's text leaves the
  // changes unless another of its text operations stands.
  const notMade = (op: ShapeDraftOp, list: number[], line: string) => {
    list.push(op.index);
    out.leftOut.push(`${where(op.slideId)}: ${removal(op)} ${line}`);
    const key = opKey(op);
    const open = new Set([...out.missed, ...out.unconfirmed]);
    const stands = ops.some(
      (other) =>
        opKey(other) === key &&
        !open.has(other.index) &&
        (other.op === "replace_text" ||
          (other.op === "set_paragraph" && other.rewrite) ||
          other.op === "reorder_paragraphs"),
    );
    const entry = `${where(op.slideId)}: text of “${op.shape.name}”`;
    if (!stands && out.changed.includes(entry))
      out.changed.splice(out.changed.indexOf(entry), 1);
  };
  for (const op of ops)
    if (op.op === "set_paragraph" && op.removal?.unchecked)
      notMade(
        op,
        out.unconfirmed,
        "not confirmed: PowerPoint did not hand over the level, alignment and bullet of the lines next to it",
      );
  const checked = kept.filter(
    ({ op, at }) =>
      after.has(opKey(op)) && textAfter.has(opKey(op)) && at.length > 0,
  );
  const reads = await readEach(context, checked, ({ op, at }) => {
    const format = after
      .get(opKey(op))!
      .proxy.getTextFrameOrNullObject()
      .textRange.getSubstring(at.start, at.length)
      .paragraphFormat.load("indentLevel,horizontalAlignment");
    const bullet = format.bulletFormat.load("visible,type,style");
    return () => ({
      level: format.indentLevel,
      alignment: format.horizontalAlignment,
      bullet: bullet.visible,
      bulletStyle: bullet.visible ? `${bullet.type}:${bullet.style}` : null,
    });
  });
  checked.forEach(({ op, keeps }, i) => {
    const read = reads[i];
    const lost = failed(read)
      ? ["indent level", "alignment", "bullet"]
      : [
          ...(read.level !== keeps.level ? ["indent level"] : []),
          ...(keeps.alignment !== null && read.alignment !== keeps.alignment
            ? ["alignment"]
            : []),
        ];
    const text = excerpt(
      (op.shape.raw ?? "").slice(keeps.start, keeps.start + keeps.length),
    );
    if (lost.length > 0)
      notMade(
        op,
        out.missed,
        `not as intended: ${lost.join(" and ")} of “${text}” not kept`,
      );
    if (failed(read) || keeps.bullet === null) return;
    const shown = read.bullet === keeps.bullet;
    // A bullet that still shows may still have changed: another character, or a number.
    if (shown && (!keeps.bullet || read.bulletStyle === keeps.bulletStyle))
      return;
    out.warnings.push(
      `${where(op.slideId)}: the bullet of “${text}” in “${op.shape.name}” changed with the removal; no operation sets bullets, so it is listed for the user under "Check this".`,
    );
    // Named by its shape, as flags are; the card words it from the check, in its own language.
    out.flags.push({
      path: `/changes/${op.index}`,
      slideId: op.slideId,
      position: draft.before.indexOf(op.slideId) + 1,
      shapeId: op.shape.id,
      shape: shapeLabel(op.shape),
      target: "other",
      old: null,
      proposed: "",
      reason: null,
      check: "bullet_changed",
    });
  });
}

/** front and back: past every other shape; forward and backward: past more or fewer than before. */
async function verifyZOrder(
  context: PowerPoint.RequestContext,
  ops: readonly ShapeDraftOp[],
  where: (slideId: string) => string,
  out: ShapeVerification,
) {
  const moved = ops.flatMap((op) => (op.op === "set_z_order" ? [op] : []));
  const slideIds = [...new Set(moved.map((op) => op.slideId))];
  const lists = await readEach(context, slideIds, (slideId) => {
    const shapes = context.presentation.slides
      .getItem(slideId)
      .shapes.load("items/id,items/zOrderPosition");
    return () =>
      new Map(shapes.items.map((shape) => [shape.id, shape.zOrderPosition]));
  });
  for (const op of moved) {
    const list = lists[slideIds.indexOf(op.slideId)];
    const z = list && !failed(list) ? list.get(op.shape.id) : undefined;
    const others = Object.entries(op.others).flatMap(([id, before]) => {
      const now = list && !failed(list) ? list.get(id) : undefined;
      return now === undefined ? [] : [{ before, now }];
    });
    const below = (zOf: number, key: "before" | "now") =>
      others.filter((other) => other[key] < zOf).length;
    const right =
      z !== undefined &&
      (op.position === "front"
        ? below(z, "now") === others.length
        : op.position === "back"
          ? below(z, "now") === 0
          : op.position === "forward"
            ? below(z, "now") > below(op.shape.z ?? 0, "before")
            : below(z, "now") < below(op.shape.z ?? 0, "before"));
    const what = `${where(op.slideId)}: “${op.shape.name}” moved ${op.position === "front" || op.position === "back" ? "to the " : ""}${op.position}`;
    if (right) out.changed.push(what);
    else {
      out.leftOut.push(`${what} not as intended`);
      out.missed.push(op.index);
    }
  }
}

async function verifyTables(
  context: PowerPoint.RequestContext,
  ops: readonly ShapeDraftOp[],
  after: ReadonlyMap<string, ShapeRead>,
  where: (slideId: string) => string,
  out: ShapeVerification,
) {
  const tables = ops.flatMap((op) =>
    op.op === "edit_table_structure" && after.has(opKey(op)) ? [op] : [],
  );
  const reads = await readEach(context, tables, (op) => {
    const table = after.get(opKey(op))!.proxy.getTable();
    table.load("rowCount,columnCount,values");
    const merged = table
      .getMergedAreas()
      .load(
        "items/rowIndex,items/columnIndex,items/rowCount,items/columnCount",
      );
    return () => ({
      rows: table.rowCount,
      columns: table.columnCount,
      values: table.values,
      merged: merged.items.map((cell) => ({
        row: cell.rowIndex,
        column: cell.columnIndex,
        rows: cell.rowCount,
        columns: cell.columnCount,
      })),
    });
  });
  const sameValues = (read: string[][], expected: string[][]) =>
    read.length === expected.length &&
    read.every(
      (row, r) =>
        row.length === expected[r].length &&
        row.every((cell, c) => samePowerPointText(cell, expected[r][c])),
    );
  const missing = ops.filter(
    (op) => op.op === "edit_table_structure" && !after.has(opKey(op)),
  );
  for (const op of missing) {
    out.leftOut.push(`${where(op.slideId)}: “${op.shape.name}” is gone`);
    out.missed.push(op.index);
  }
  tables.forEach((op, i) => {
    const read = reads[i];
    let right = false;
    if (!failed(read)) {
      const expected = expectedValues(op);
      const area = op.area;
      const at = (item: { row: number; column: number }) =>
        !!area && item.row === area.row && item.column === area.column;
      if (expected)
        right =
          read.rows === expected.length &&
          read.columns === (expected[0]?.length ?? 0) &&
          sameValues(read.values, expected);
      else if (op.action === "merge_cells") {
        right = read.merged.some(
          (item) =>
            at(item) &&
            item.rows === area!.rows &&
            item.columns === area!.columns,
        );
        const texts = mergedTexts(op.before.values, area!);
        const kept = normalizePowerPointText(
          read.values[area!.row]?.[area!.column] ?? "",
        );
        if (
          right &&
          texts.length > 1 &&
          texts.some((text) => !kept.includes(text))
        ) {
          out.warnings.push(
            `${where(op.slideId)}: the merged cell of “${op.shape.name}” did not keep the text of every cell it took in.`,
          );
          out.followUp = true;
        }
      } else {
        // A merged cell splits back into its cells; any other cell takes new rows or columns.
        const was = op.shape.table?.merged.find(at);
        right = was
          ? !read.merged.some(
              (item) =>
                at(item) &&
                item.rows === was.rows &&
                item.columns === was.columns,
            )
          : read.rows > op.before.rows || read.columns > op.before.columns;
      }
    }
    const what = `${where(op.slideId)}: ${op.action.replace("_", " ")} in “${op.shape.name}”`;
    if (right) out.changed.push(what);
    else {
      out.leftOut.push(`${what} not as intended`);
      out.missed.push(op.index);
    }
  });
}

/** PowerPoint may add a trailing slash or change the case of the scheme. */
const sameAddress = (got: string, want: string | null) =>
  want !== null &&
  got.replace(/\/$/, "").toLowerCase() ===
    want.replace(/\/$/, "").toLowerCase();

const sameFont = (want: FontWrite, got: Record<string, unknown>) =>
  (want.name === undefined || got.name === want.name) &&
  (want.size === undefined ||
    (typeof got.size === "number" && Math.abs(got.size - want.size) < 0.05)) &&
  (want.color === undefined ||
    (typeof got.color === "string" &&
      got.color.toUpperCase() === want.color)) &&
  (want.bold === undefined || got.bold === want.bold) &&
  (want.italic === undefined || got.italic === want.italic) &&
  (want.underline === undefined ||
    (want.underline
      ? typeof got.underline === "string" && got.underline !== "None"
      : got.underline === "None"));

/** R3 for levels, formats, alt text and links: read back where the call's rewrites moved them. */
async function verifyInPlace(
  context: PowerPoint.RequestContext,
  ops: readonly ShapeDraftOp[],
  planned: readonly PlannedText[],
  after: ReadonlyMap<string, ShapeRead>,
  where: (slideId: string) => string,
  out: ShapeVerification,
) {
  const checked = ops.flatMap((op) =>
    after.has(opKey(op)) &&
    (op.op === "set_format" ||
      op.op === "set_alt_text" ||
      op.op === "set_link" ||
      (op.op === "reorder_paragraphs" && op.levels.length > 0) ||
      (op.op === "set_paragraph" && op.level !== null))
      ? [op]
      : [],
  );
  const whole = checked.filter((op) => op.op === "set_link" && !op.range);
  const shapeLinks = await readShapeLinks(
    context,
    whole.map((op) => ({ slideId: op.slideId, shapeId: op.shape.id })),
  );
  const reads = await readEach(context, checked, (op) => {
    const edits =
      planned.find(
        (item) => item.slideId === op.slideId && item.shape.id === op.shape.id,
      )?.edits ?? [];
    // Asked only where a range is read: a shape without text fails the batch on its text range.
    const at = (
      span: { start: number; length: number },
      length = span.length,
    ) =>
      after
        .get(opKey(op))!
        .proxy.getTextFrameOrNullObject()
        .textRange.getSubstring(shiftedStart(edits, span.start), length);
    if (op.op === "set_paragraph") {
      const format = at(
        op,
        op.rewrite ? op.text.length : op.length,
      ).paragraphFormat.load("indentLevel");
      return () => format.indentLevel === op.level;
    }
    if (op.op === "reorder_paragraphs") {
      const formats = op.levels.map((level) =>
        at(level, level.textLength).paragraphFormat.load("indentLevel"),
      );
      return () =>
        formats.every((format, i) => format.indentLevel === op.levels[i].level);
    }
    if (op.op === "set_alt_text") {
      const proxy = after
        .get(opKey(op))!
        .proxy.load("altTextTitle,altTextDescription,isDecorative");
      return () =>
        (op.title === null || proxy.altTextTitle === op.title) &&
        (op.description === null ||
          proxy.altTextDescription === op.description) &&
        (op.decorative === null || proxy.isDecorative === op.decorative);
    }
    if (op.op === "set_link") {
      if (!op.range) {
        const links = shapeLinks[whole.indexOf(op)];
        return () =>
          !!links &&
          (op.address === null
            ? links.length === 0
            : links.some((link) => sameAddress(link.address, op.address)));
      }
      const links = at(op.range).hyperlinks;
      const count = links.getCount();
      const first =
        op.address === null ? null : links.getItemAt(0).load("address");
      return () =>
        op.address === null
          ? count.value === 0
          : count.value > 0 && sameAddress(first!.address, op.address);
    }
    const font = at(op).font.load("name,size,color,bold,italic,underline");
    const aligned =
      op.alignment === null
        ? []
        : op.paragraphs.map((span) =>
            at(span).paragraphFormat.load("horizontalAlignment"),
          );
    return () =>
      sameFont(op.font, {
        name: font.name,
        size: font.size,
        color: font.color,
        bold: font.bold,
        italic: font.italic,
        underline: font.underline,
      }) &&
      aligned.every(
        (format) =>
          format.horizontalAlignment === ALIGNMENT[op.alignment ?? "left"],
      );
  });
  checked.forEach((op, i) => {
    const what =
      op.op === "set_paragraph"
        ? `indent level of a paragraph of “${op.shape.name}”`
        : op.op === "reorder_paragraphs"
          ? `indent levels of the reordered paragraphs of “${op.shape.name}”`
          : op.op === "set_alt_text"
            ? `alt text of “${op.shape.name}”`
            : op.op === "set_link"
              ? `link ${op.address === null ? "removed from" : "on"} “${op.range?.old ?? op.shape.name}”`
              : `format of “${op.shape.name}”`;
    if (reads[i] === true) out.changed.push(`${where(op.slideId)}: ${what}`);
    else {
      out.leftOut.push(`${where(op.slideId)}: ${what} not as intended`);
      out.missed.push(op.index);
    }
  });
}

function editedChecks(
  draft: PowerPointAcceptedChange,
  slideId: string,
  shapes: readonly ShapeRead[],
  beforeShapes: readonly { id: string; box: Box; path: readonly string[] }[],
  zones: ReturnType<typeof zonesOf>,
  slideSize: Size | null,
  {
    targets,
    textAfter,
  }: { targets: ShapeTargets; textAfter: Map<string, string> },
): { checks: PowerPointSlideChecks; followUp: boolean } {
  const ops = shapeOps(draft).filter((op) => op.slideId === slideId);
  const before = new Map(beforeShapes.map((shape) => [shape.id, shape.box]));
  // A shape lies inside the groups it sits in: that is no overlap.
  const groupsOf = new Map(beforeShapes.map((shape) => [shape.id, shape.path]));
  const nested = (a: string, b: string) =>
    !!groupsOf.get(a)?.includes(b) || !!groupsOf.get(b)?.includes(a);
  const announced = new Set(
    ops.flatMap((op) => (op.op === "place_shape" ? op.announced : [])),
  );
  const written = [...new Set(ops.map((op) => op.shape.id))];
  const placeholders = shapes.filter(
    (shape) => shape.shapeType === "Placeholder",
  );
  const checks: PowerPointSlideChecks = {
    titlePlaceholder: placeholders.every((shape) => shape.type !== null)
      ? placeholders.some(
          (shape) => shape.type && TITLE_PLACEHOLDER_TYPES.has(shape.type),
        )
      : null,
    collisions: [],
    offSlide: [],
    emptyPlaceholders: [],
    fitUnchecked: [],
    overlaps: [],
  };
  let followUp = false;
  const pairs = new Set<string>();
  for (const id of written) {
    const shape = shapes.find((item) => item.id === id);
    const was = before.get(id);
    if (!shape || !was) continue;
    const off = slideChecks([shape], [], slideSize).offSlide[0];
    const offBefore = slideChecks([{ ...shape, box: was }], [], slideSize)
      .offSlide[0];
    if (
      off &&
      Object.entries(off.byPt).some(
        ([side, by]) => by > (offBefore?.byPt[side] ?? 0) + GROWN_PT,
      )
    ) {
      checks.offSlide.push(off);
      followUp = true;
    }
    if (!(shape.type && FOOTER_KINDS[shape.type]))
      for (const zone of zones) {
        const area = overlapArea(shape.box, zone.box);
        if (!newOverlap(overlapArea(was, zone.box), area)) continue;
        checks.collisions.push({
          shape: shape.name,
          kind: zone.kind,
          areaPt2: Math.round(area),
        });
        followUp ||= !announced.has(`${id}|zone:${zone.kind}`);
      }
    for (const other of shapes) {
      const pair = [id, other.id].sort().join("|");
      if (other.id === id || pairs.has(pair) || nested(id, other.id)) continue;
      const area = overlapArea(shape.box, other.box);
      if (
        !newOverlap(overlapArea(was, before.get(other.id) ?? other.box), area)
      )
        continue;
      pairs.add(pair);
      checks.overlaps!.push({
        shape: shape.name,
        with: other.name,
        areaPt2: Math.round(area),
      });
      followUp ||=
        !announced.has(`${id}|${other.id}`) &&
        !announced.has(`${other.id}|${id}`);
    }
    const key = shapeKey(slideId, id);
    const grown =
      targets.autoSize.get(key) === GROW_TO_FIT &&
      shape.box.height > was.height + GROWN_PT;
    const restyled = ops.some(
      (op) =>
        op.shape.id === id &&
        op.op === "set_format" &&
        (op.font.size !== undefined || op.font.name !== undefined),
    );
    const text = textAfter.get(key);
    if (text === undefined) {
      if (restyled && !grown) checks.fitUnchecked.push(shape.name);
      continue;
    }
    if (shape.shapeType === "Placeholder" && text === "") {
      checks.emptyPlaceholders.push({
        id,
        key: null,
        name: shape.name,
        type: shape.type ?? "unknown",
      });
      followUp ||=
        !!shape.type &&
        (TITLE_PLACEHOLDER_TYPES.has(shape.type) || shape.type === "Subtitle");
    }
    const raw = ops.find((op) => op.shape.id === id)?.shape.raw ?? "";
    // A grow-to-fit box counts as fitted only once it measurably grew: the re-set is unmeasured on Mac.
    if (
      !grown &&
      (restyled || text.length > normalizePowerPointText(raw).length)
    )
      checks.fitUnchecked.push(shape.name);
  }
  for (const list of [
    "collisions",
    "offSlide",
    "emptyPlaceholders",
    "fitUnchecked",
    "overlaps",
  ] as const)
    (checks[list] as unknown[]).splice(MAX_CHECKS);
  return { checks, followUp };
}
