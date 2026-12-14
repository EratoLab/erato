import {
  ChartWorkbook,
  formatRange,
  parseRange,
  rangeCells,
} from "./powerpointChartWorkbook";
import { cleanText } from "./powerpointSlideParts";
import {
  child,
  children,
  descendants,
  element,
  insertChild,
  OOXML,
  OOXML_REL,
  path,
} from "../../utils/officePackage";

import type { CellRange, CellValue } from "./powerpointChartWorkbook";
import type { EditablePackage } from "../../utils/officePackage";

const { p: P, a: A, r: R, c: C, cx: CX, c15: C15, c16: C16 } = OOXML;

/** What one change asks of one chart; lists are whole lists. */
export interface ChartEdit {
  shapeId: string;
  /** A string sets the title; null removes it. */
  title?: string | null;
  axisTitles?: { category?: string | null; value?: string | null };
  /** The whole new category list, as the reads show categories; another length resizes every series. */
  categories?: string[];
  /** By series index in plot order, as the reads list them. */
  series?: { index: number; name?: string; values?: (number | null)[] }[];
  /** New series at the end, in the last series' format with the next theme colour. */
  addSeries?: { name: string; values: (number | null)[] }[];
  /** Own text for one data label; null gives the label back to the chart. */
  dataLabels?: { series: number; point: number; text: string | null }[];
  /** The chart as checked: a difference means it changed since. */
  expect?: ChartSnapshot;
  /**
   * The chart as the model read it, for every part the change rewrites (compare and swap): a
   * difference from the chart as it is now, in its caches or its data sheet, refuses the change.
   */
  old?: ChartOld;
}

/** The chart as read, as set_chart_data's old gives it (PowerPointChartOld). */
export interface ChartOld {
  title: string | null;
  categoryAxisTitle?: string | null;
  valueAxisTitle?: string | null;
  categories: string[] | null;
  series: { index: number; name: string; values: (number | null)[] | null }[];
}

/** A chart's data as its caches hold it. */
export interface ChartSnapshot {
  categories: string[];
  series: { name: string | null; values: (number | null)[] }[];
  title: string | null;
  /** The axis titles as the reads place them; absent where the chart has none. */
  categoryAxisTitle?: string | null;
  valueAxisTitle?: string | null;
}

export type ChartRefusal =
  | "chart_not_found"
  | "chart_ex"
  | "chart_linked"
  | "chart_ole_workbook"
  | "chart_pivot"
  | "chart_workbook_unreadable"
  | "chart_range_unsupported"
  | "chart_multi_level"
  | "chart_formula_cells"
  | "chart_sheet_blocked"
  | "chart_filtered"
  | "chart_table"
  | "chart_shape_mismatch"
  /** The chart differs from the old the change gives: it changed since the model's read. */
  | "chart_changed"
  /** The data sheet holds other values than the chart shows: a write could not keep both. */
  | "chart_sheet_differs"
  | "stale";

export class ChartRefused extends Error {
  constructor(
    readonly code: ChartRefusal,
    message: string,
  ) {
    super(message);
    this.name = "ChartRefused";
  }
}

interface DataRef {
  /** c:strRef, c:numRef, c:multiLvlStrRef, c:strLit or c:numLit */
  el: Element;
  range: CellRange | null;
  cache: Element | null;
  numeric: boolean;
  formatCode: string | null;
}

interface Series {
  ser: Element;
  group: Element;
  name: DataRef | { literal: Element } | null;
  cat: DataRef | null;
  val: DataRef | null;
}

const isLiteral = (name: Series["name"]): name is { literal: Element } =>
  !!name && "literal" in name;
const nameRef = (name: Series["name"]): DataRef | null =>
  name && !isLiteral(name) ? name : null;

function refOf(holder: Element | null): DataRef | null {
  const el = children(holder).find((item) =>
    ["strRef", "numRef", "multiLvlStrRef", "strLit", "numLit"].includes(
      item.localName,
    ),
  );
  if (!el) return null;
  const formula = child(el, C, "f")?.textContent ?? null;
  const cache =
    children(el).find((item) => /Cache$/.test(item.localName)) ??
    (el.localName.endsWith("Lit") ? el : null);
  return {
    el,
    range: formula ? parseRange(formula) : null,
    cache,
    numeric: el.localName === "numRef" || el.localName === "numLit",
    formatCode: cache
      ? (child(cache, C, "formatCode")?.textContent ?? null)
      : null,
  };
}

function seriesOf(ser: Element, group: Element): Series {
  const tx = child(ser, C, "tx");
  const literal = child(tx, C, "v");
  return {
    ser,
    group,
    name: literal ? { literal } : refOf(tx),
    cat: refOf(child(ser, C, "cat") ?? child(ser, C, "xVal")),
    val: refOf(child(ser, C, "val") ?? child(ser, C, "yVal")),
  };
}

function readSeries(chartSpace: Element): Series[] {
  const plot = path(chartSpace, [C, "chart"], [C, "plotArea"]);
  return children(plot, C)
    .filter((group) => group.localName.endsWith("Chart"))
    .flatMap((group) =>
      children(group, C, "ser").map((ser) => seriesOf(ser, group)),
    );
}

function cachedPoints(ref: DataRef | null): (string | null)[] {
  if (!ref?.cache) return [];
  const count = Number(
    child(ref.cache, C, "ptCount")?.getAttribute("val") ?? 0,
  );
  const points: (string | null)[] = Array(
    Number.isInteger(count) && count > 0 ? count : 0,
  ).fill(null);
  for (const pt of children(ref.cache, C, "pt")) {
    const idx = Number(pt.getAttribute("idx"));
    if (Number.isInteger(idx) && idx >= 0 && idx < points.length)
      points[idx] = child(pt, C, "v")?.textContent ?? null;
  }
  return points;
}

const numbers = (points: (string | null)[]) =>
  points.map((point) => {
    if (point === null || point.trim() === "") return null;
    const value = Number(point);
    return Number.isFinite(value) ? value : null;
  });

const seriesName = (series: Series): string | null =>
  isLiteral(series.name)
    ? (series.name.literal.textContent ?? null)
    : (cachedPoints(series.name)[0] ?? null);

function richText(el: Element | null): string | null {
  if (!el) return null;
  const text = descendants(el, A, "t")
    .map((t) => t.textContent ?? "")
    .join("");
  return text || null;
}

/** The chart's data as its caches hold it, for the card and for the stale check at write time. */
/** A date serial as an ISO date, as the reads show date categories (powerpointPackage.ts). */
function serialDate(serial: number, date1904: boolean): string {
  const days = date1904 ? serial + 1462 : serial < 60 ? serial + 1 : serial;
  const iso = new Date(
    Date.UTC(1899, 11, 30) + Math.round(days * 86400000),
  ).toISOString();
  return iso.endsWith("T00:00:00.000Z") ? iso.slice(0, 10) : iso.slice(0, 16);
}

/** Category labels as the reads show them: a date axis's serials as ISO dates. */
/** Multi-level categories as the reads show them: "outer / inner", outer labels carried over their group. */
function multiLevelLabels(cache: Element): string[] {
  const levels = children(cache, C, "lvl").map((lvl) => {
    const points: (string | null)[] = [];
    for (const pt of children(lvl, C, "pt")) {
      const idx = Number(pt.getAttribute("idx"));
      if (Number.isInteger(idx) && idx >= 0)
        points[idx] = child(pt, C, "v")?.textContent ?? null;
    }
    return points;
  });
  const count = Math.max(
    Number(child(cache, C, "ptCount")?.getAttribute("val") ?? 0) || 0,
    ...levels.map((points) => points.length),
  );
  const carried = levels.map((points) => {
    let last: string | null = null;
    return Array.from({ length: count }, (_, i) => {
      last = points[i] ?? last;
      return last;
    });
  });
  return Array.from({ length: count }, (_, i) =>
    carried
      .map((level) => level[i])
      .filter((label): label is string => !!label)
      .reverse()
      .join(" / "),
  );
}

function categoryLabels(ref: DataRef | null, date1904: boolean): string[] {
  if (ref?.el.localName === "multiLvlStrRef") {
    const cache = descendants(ref.el, C, "multiLvlStrCache")[0];
    return cache ? multiLevelLabels(cache) : [];
  }
  const asDates = !!ref?.numeric && isDateFormat(ref.formatCode);
  return cachedPoints(ref).map((point) => {
    if (point === null) return "";
    const serial = asDates && point.trim() !== "" ? Number(point) : NaN;
    return Number.isFinite(serial) ? serialDate(serial, date1904) : point;
  });
}

function snapshotOf(space: Element): ChartSnapshot {
  const series = readSeries(space);
  const chart = child(space, C, "chart");
  const date1904 = child(space, C, "date1904")?.getAttribute("val") === "1";
  return {
    categories: categoryLabels(series[0]?.cat ?? null, date1904),
    series: series.map((s) => ({
      name: seriesName(s),
      values: numbers(cachedPoints(s.val)),
    })),
    title:
      child(chart, C, "autoTitleDeleted")?.getAttribute("val") === "1"
        ? null
        : richText(child(chart, C, "title")),
    ...axisTitlesOf(child(chart, C, "plotArea")),
  };
}

function axisTitlesOf(plot: Element | null) {
  if (!plot) return {};
  const of = (which: "category" | "value") => {
    const axis = axisOf(plot, which);
    return axis && child(axis, C, "delete")?.getAttribute("val") !== "1"
      ? richText(child(axis, C, "title"))
      : null;
  };
  return { categoryAxisTitle: of("category"), valueAxisTitle: of("value") };
}

function isDateFormat(format: string | null) {
  if (!format) return false;
  const bare = format
    .replace(/"[^"]*"/g, "")
    .replace(/\\./g, "")
    .replace(/\[[^\]]*\]/g, "");
  return /[dmyhs]/i.test(bare);
}

/** An ISO date, with the time where the reads show one, as a 1900- or 1904-based serial. */
function dateSerial(iso: string, date1904: boolean): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?$/.exec(
    iso.trim(),
  );
  if (!match) return null;
  const [, year, month, day, hours = "0", minutes = "0"] = match;
  const days =
    (Date.UTC(+year, +month - 1, +day, +hours, +minutes) -
      Date.UTC(1899, 11, 30)) /
    86400000;
  return date1904 ? days - 1462 : days < 61 ? days - 1 : days;
}

function writeCache(ref: DataRef, values: readonly CellValue[]) {
  const cache = ref.cache!;
  const doc = cache.ownerDocument;
  for (const item of children(cache))
    if (item.localName === "pt" || item.localName === "ptCount")
      cache.removeChild(item);
  const ext = child(cache, C, "extLst");
  cache.insertBefore(
    element(doc, C, "ptCount", { val: String(values.length) }),
    ext,
  );
  values.forEach((value, idx) => {
    if (value === null || value === "") return;
    cache.insertBefore(
      element(
        doc,
        C,
        "pt",
        { idx: String(idx) },
        element(doc, C, "v", {}, String(value)),
      ),
      ext,
    );
  });
}

/** A numeric category reference as a text one, for categories that are no longer numbers. */
function asTextRef(ref: DataRef): DataRef {
  if (!ref.numeric) return ref;
  const doc = ref.el.ownerDocument;
  const literal = ref.el.localName === "numLit";
  const el = element(doc, C, literal ? "strLit" : "strRef");
  const formula = child(ref.el, C, "f");
  if (formula) el.appendChild(formula.cloneNode(true));
  const cache = literal ? el : el.appendChild(element(doc, C, "strCache"));
  ref.el.parentNode!.replaceChild(el, ref.el);
  return { el, range: ref.range, cache, numeric: false, formatCode: null };
}

function writeRich(
  doc: Document,
  holder: Element,
  text: string,
  vertical = false,
) {
  let tx = child(holder, C, "tx");
  const oldRich = child(tx, C, "rich");
  const firstParagraph = child(oldRich, A, "p");
  const rPr = child(children(firstParagraph, A, "r")[0], A, "rPr");
  const pPr = child(firstParagraph, A, "pPr");
  const rich = element(
    doc,
    C,
    "rich",
    {},
    (child(oldRich, A, "bodyPr")?.cloneNode(true) as Element | undefined) ??
      element(
        doc,
        A,
        "bodyPr",
        vertical ? { rot: "-5400000", vert: "horz" } : {},
      ),
    (child(oldRich, A, "lstStyle")?.cloneNode(true) as Element | undefined) ??
      element(doc, A, "lstStyle"),
  );
  for (const line of cleanText(text).split(/\r\n|\n|\r/)) {
    const paragraph = element(doc, A, "p");
    paragraph.appendChild(
      (pPr?.cloneNode(true) as Element | undefined) ??
        element(doc, A, "pPr", {}, element(doc, A, "defRPr")),
    );
    paragraph.appendChild(
      element(
        doc,
        A,
        "r",
        {},
        (rPr?.cloneNode(true) as Element | undefined) ?? element(doc, A, "rPr"),
        element(doc, A, "t", {}, line),
      ),
    );
    rich.appendChild(paragraph);
  }
  if (!tx) tx = holder.insertBefore(element(doc, C, "tx"), holder.firstChild);
  for (const item of children(tx)) tx.removeChild(item);
  tx.appendChild(rich);
}

const AXIS_TITLE_BEFORE = [
  "numFmt",
  "majorTickMark",
  "minorTickMark",
  "tickLblPos",
  "spPr",
  "txPr",
  "crossAx",
  "crosses",
  "crossesAt",
];
const CHART_TITLE_BEFORE = [
  "autoTitleDeleted",
  "pivotFmts",
  "view3D",
  "floor",
  "sideWall",
  "backWall",
  "plotArea",
];

function setTitle(
  doc: Document,
  holder: Element,
  text: string | null,
  before: string[],
  vertical: boolean,
) {
  let title = child(holder, C, "title");
  if (text === null) {
    if (title) holder.removeChild(title);
    return;
  }
  if (child(child(title, C, "tx"), C, "strRef"))
    throw new ChartRefused(
      "chart_range_unsupported",
      "the title comes from a cell of the chart's data",
    );
  if (!title) {
    title = insertChild(holder, element(doc, C, "title"), before);
    title.appendChild(element(doc, C, "overlay", { val: "0" }));
  }
  writeRich(doc, title, text, vertical);
}

function axisOf(plot: Element, which: "category" | "value"): Element | null {
  const axes = children(plot).filter((el) =>
    /^(cat|date|ser|val)Ax$/.test(el.localName),
  );
  const position = (ax: Element) =>
    child(ax, C, "axPos")?.getAttribute("val") ?? "";
  if (which === "category")
    return (
      axes.find(
        (ax) => ax.localName === "catAx" || ax.localName === "dateAx",
      ) ??
      axes.find(
        (ax) =>
          ax.localName === "valAx" &&
          (position(ax) === "b" || position(ax) === "t"),
      ) ??
      null
    );
  return (
    axes.find(
      (ax) =>
        ax.localName === "valAx" &&
        (position(ax) === "l" || position(ax) === "r"),
    ) ?? null
  );
}

const SERIES_LABELS_BEFORE = [
  "trendline",
  "errBars",
  "cat",
  "val",
  "xVal",
  "yVal",
  "smooth",
  "shape",
  "bubbleSize",
  "bubble3D",
  "extLst",
];
const LABEL_FLAGS = [
  "showLegendKey",
  "showVal",
  "showCatName",
  "showSerName",
  "showPercent",
  "showBubbleSize",
];

function setDataLabel(
  doc: Document,
  series: Series,
  point: number,
  text: string | null,
) {
  let labels = child(series.ser, C, "dLbls");
  if (!labels) {
    if (text === null) return;
    const groupLabels = child(series.group, C, "dLbls");
    labels = groupLabels
      ? (groupLabels.cloneNode(true) as Element)
      : element(
          doc,
          C,
          "dLbls",
          {},
          ...LABEL_FLAGS.map((flag) => element(doc, C, flag, { val: "0" })),
        );
    for (const own of children(labels, C, "dLbl")) labels.removeChild(own);
    insertChild(series.ser, labels, SERIES_LABELS_BEFORE);
  }
  const existing = children(labels, C, "dLbl").find(
    (label) => child(label, C, "idx")?.getAttribute("val") === String(point),
  );
  if (existing) labels.removeChild(existing);
  if (text === null) return;
  const label = element(
    doc,
    C,
    "dLbl",
    {},
    element(doc, C, "idx", { val: String(point) }),
    element(doc, C, "tx"),
  );
  writeRich(doc, label, text);
  // The series' own flags, with the value shown where none is, so the text shows.
  const flags = LABEL_FLAGS.map(
    (flag) => child(labels, C, flag)?.getAttribute("val") === "1",
  );
  if (!flags.some(Boolean)) flags[1] = true;
  LABEL_FLAGS.forEach((flag, i) =>
    label.appendChild(element(doc, C, flag, { val: flags[i] ? "1" : "0" })),
  );
  const after = children(labels, C, "dLbl").find(
    (other) => Number(child(other, C, "idx")?.getAttribute("val")) > point,
  );
  labels.insertBefore(
    label,
    after ?? children(labels).find((item) => item.localName !== "dLbl") ?? null,
  );
}

/** A one-row or one-column range of `count` cells from the same start; `orientation` decides for one cell. */
function resized(
  range: CellRange,
  count: number,
  orientation: "col" | "row",
): CellRange {
  const vertical =
    range.c1 === range.c2 && (range.r2 > range.r1 || orientation === "col");
  return vertical
    ? { ...range, r2: range.r1 + count - 1 }
    : { ...range, c2: range.c1 + count - 1 };
}

function shifted(
  range: CellRange,
  orientation: "col" | "row",
  by: number,
): CellRange {
  return orientation === "col"
    ? { ...range, c1: range.c1 + by, c2: range.c2 + by }
    : { ...range, r1: range.r1 + by, r2: range.r2 + by };
}

function nextAccent(spPr: Element | null, index: number) {
  for (const color of descendants(spPr, A, "schemeClr")) {
    const value = color.getAttribute("val") ?? "";
    if (/^accent[1-6]$/.test(value))
      color.setAttribute("val", `accent${(index % 6) + 1}`);
  }
}

const same = (a: unknown, b: unknown) =>
  JSON.stringify(a) === JSON.stringify(b);

const flat = (text: string | null | undefined) =>
  (text ?? "").replace(/\s+/g, " ").trim();

/**
 * Two numbers as the same value: equal, or apart by no more than the last digits a stored double
 * holds (a cache's "12.300000000000001" and a read's 12.3). Any difference a value can show, +2 on
 * 2.5 billion or 1e-7 on 2e-7, is a difference.
 */
export const sameNumber = (a: number, b: number) =>
  a === b ||
  Math.abs(a - b) <= 8 * Number.EPSILON * Math.max(Math.abs(a), Math.abs(b));

const sameValues = (
  a: readonly (number | null)[],
  b: readonly (number | null)[],
) =>
  a.length === b.length &&
  a.every((value, i) => {
    const other = b[i];
    return value === null || other === null
      ? value === other
      : sameNumber(value, other);
  });

/** Whether `edit` gives the chart only what it holds now: no value, label or title would change. */
export function chartEditChangesNothing(
  edit: ChartEdit,
  now: ChartSnapshot,
): boolean {
  if (edit.addSeries?.length || edit.dataLabels?.length) return false;
  if (
    edit.categories &&
    (edit.categories.length !== now.categories.length ||
      edit.categories.some(
        (label, i) => flat(label) !== flat(now.categories[i]),
      ))
  )
    return false;
  for (const s of edit.series ?? []) {
    const current = now.series[s.index];
    if (!current) return false;
    if (s.name !== undefined && flat(s.name) !== flat(current.name))
      return false;
    if (s.values && !sameValues(s.values, current.values)) return false;
  }
  if (edit.title !== undefined && flat(edit.title) !== flat(now.title))
    return false;
  const axes = edit.axisTitles ?? {};
  if (
    axes.category !== undefined &&
    flat(axes.category) !== flat(now.categoryAxisTitle)
  )
    return false;
  if (axes.value !== undefined && flat(axes.value) !== flat(now.valueAxisTitle))
    return false;
  return true;
}

/** What of `old` differs from the chart as it is now, in words; empty where nothing does. */
export function oldDiffers(old: ChartOld, now: ChartSnapshot): string[] {
  const out: string[] = [];
  if (old.title !== null && flat(old.title) !== flat(now.title))
    out.push("the title");
  if (
    old.categoryAxisTitle != null &&
    flat(old.categoryAxisTitle) !== flat(now.categoryAxisTitle)
  )
    out.push("the category axis title");
  if (
    old.valueAxisTitle != null &&
    flat(old.valueAxisTitle) !== flat(now.valueAxisTitle)
  )
    out.push("the value axis title");
  if (
    old.categories !== null &&
    (old.categories.length !== now.categories.length ||
      old.categories.some(
        (label, i) => flat(label) !== flat(now.categories[i]),
      ))
  )
    out.push("the categories");
  for (const o of old.series) {
    const current = now.series[o.index];
    if (!current) {
      out.push(`series ${o.index + 1}, which the chart no longer has`);
      continue;
    }
    if (flat(o.name) !== flat(current.name))
      out.push(`the name of series ${o.index + 1}`);
    if (o.values && !sameValues(o.values, current.values))
      out.push(`the values of “${current.name ?? `series ${o.index + 1}`}”`);
  }
  return out;
}

export interface ChartPatchReport {
  chartPart: string;
  cellsWritten: number;
  seriesAdded: number;
  warnings: string[];
}

/** The chart part behind the graphic frame `shapeId`, or a refusal saying what the shape is. */
export async function chartPartOf(
  pkg: EditablePackage,
  slidePart: string,
  shapeId: string,
): Promise<string> {
  const slide = await pkg.xml(slidePart);
  const frame = descendants(slide, P, "graphicFrame").find(
    (el) =>
      path(el, [P, "nvGraphicFramePr"], [P, "cNvPr"])?.getAttribute("id") ===
      shapeId,
  );
  const data = frame ? descendants(frame, A, "graphicData")[0] : null;
  const uri = data?.getAttribute("uri");
  if (uri === CX)
    throw new ChartRefused(
      "chart_ex",
      "waterfall, funnel, treemap, sunburst, histogram, box and whisker and map charts keep their data where the pane cannot write it",
    );
  if (uri !== C)
    throw new ChartRefused(
      "chart_not_found",
      frame
        ? "this shape is not a chart"
        : "the slide has no chart with this id",
    );
  const rel = await pkg.relationship(
    slidePart,
    child(data, C, "chart")?.getAttributeNS(R, "id") ?? "",
  );
  if (!rel || rel.type !== OOXML_REL.chart || !pkg.has(rel.target))
    throw new ChartRefused(
      "chart_not_found",
      "the chart's part is missing from PowerPoint's slide export",
    );
  return rel.target;
}

/** The name the slide gives the graphic frame `shapeId`; "" where it has none. */
export async function frameName(
  pkg: EditablePackage,
  slidePart: string,
  shapeId: string,
): Promise<string> {
  const slide = await pkg.xml(slidePart);
  return (
    descendants(slide, P, "cNvPr")
      .find((el) => el.getAttribute("id") === shapeId)
      ?.getAttribute("name") ?? ""
  );
}

export async function chartSnapshot(
  pkg: EditablePackage,
  slidePart: string,
  shapeId: string,
): Promise<ChartSnapshot> {
  const part = await chartPartOf(pkg, slidePart, shapeId);
  return snapshotOf((await pkg.xml(part)).documentElement);
}

/**
 * The title of every chart on the slide, by its frame's shape id; null where it has none or the
 * pane does not read it. The card numbers charts that share a title by their place on the slide.
 */
export async function chartTitlesOf(
  pkg: EditablePackage,
  slidePart: string,
): Promise<Map<string, string | null>> {
  const slide = await pkg.xml(slidePart);
  const titles = new Map<string, string | null>();
  for (const frame of descendants(slide, P, "graphicFrame")) {
    const data = descendants(frame, A, "graphicData")[0];
    if (data?.getAttribute("uri") !== C) continue;
    const id = descendants(frame, P, "cNvPr")[0]?.getAttribute("id");
    if (!id) continue;
    try {
      titles.set(id, (await chartSnapshot(pkg, slidePart, id)).title);
    } catch (error) {
      if (!(error instanceof ChartRefused)) throw error;
      titles.set(id, null);
    }
  }
  return titles;
}

/** Writes one ChartEdit into the chart part of `shapeId` and its embedded workbook. */
export async function patchChart(
  pkg: EditablePackage,
  slidePart: string,
  edit: ChartEdit,
): Promise<ChartPatchReport> {
  const chartPart = await chartPartOf(pkg, slidePart, edit.shapeId);
  const doc = await pkg.xml(chartPart);
  const space = doc.documentElement;
  const chart = child(space, C, "chart");
  const plot = child(chart, C, "plotArea");
  if (!chart || !plot)
    throw new ChartRefused("chart_not_found", "the chart has no plot area");
  if (child(space, C, "pivotSource"))
    throw new ChartRefused(
      "chart_pivot",
      "a PivotChart takes its data from its pivot table",
    );
  const date1904 = child(space, C, "date1904")?.getAttribute("val") === "1";
  const warnings: string[] = [];

  let workbook: ChartWorkbook | null = null;
  let workbookPart: string | null = null;
  const external = child(space, C, "externalData");
  if (external) {
    const rel = await pkg.relationship(
      chartPart,
      external.getAttributeNS(R, "id") ?? "",
    );
    if (rel?.external)
      throw new ChartRefused(
        "chart_linked",
        "the chart's data is linked to a workbook outside the presentation",
      );
    if (!rel || !pkg.has(rel.target))
      throw new ChartRefused(
        "chart_workbook_unreadable",
        "the chart's workbook is missing",
      );
    if (rel.type !== OOXML_REL.package)
      throw new ChartRefused(
        "chart_ole_workbook",
        "the chart keeps its data in an old kind of embedded workbook",
      );
    workbookPart = rel.target;
    try {
      workbook = await ChartWorkbook.open(await pkg.bytes(rel.target));
    } catch (error) {
      throw new ChartRefused(
        "chart_workbook_unreadable",
        `the chart's workbook cannot be read (${(error as Error).message})`,
      );
    }
  } else
    warnings.push(
      "The chart has no data sheet; its values change in the chart only.",
    );

  const series = readSeries(space);
  if (
    descendants(space, C15, "filteredSeriesTitle").length +
      descendants(space, C15, "filteredCategoryTitle").length +
      descendants(space, C15, "fullRef").length >
    0
  )
    throw new ChartRefused(
      "chart_filtered",
      "the chart hides some of its data (filtered series or categories)",
    );

  if (edit.old) {
    const differs = oldDiffers(edit.old, snapshotOf(space));
    // old is what the slide shows (the caches). The data sheet must hold the same values for every
    // series the change rewrites, numbers kept as text included; where it holds others, a write
    // could not keep both, and the change stays a flag (no compare loop).
    if (differs.length > 0)
      throw new ChartRefused(
        "chart_changed",
        `the chart changed since the read: ${differs.join("; ")}`,
      );
    if (workbook)
      for (const o of edit.old.series) {
        const range = series[o.index]?.val?.range;
        if (!o.values || !range || !workbook.hasSheet(range.sheet)) continue;
        const sheet = rangeCells(range).map(([r, c]) => {
          const value = workbook.get(range.sheet, r, c).value;
          if (typeof value === "number") return value;
          const text = typeof value === "string" ? value.trim() : "";
          return text !== "" && Number.isFinite(Number(text))
            ? Number(text)
            : null;
        });
        const cached = numbers(cachedPoints(series[o.index].val));
        if (!sameValues(sheet, cached))
          throw new ChartRefused(
            "chart_sheet_differs",
            `the data sheet of “${seriesName(series[o.index]) ?? `series ${o.index + 1}`}” holds other values than the slide shows`,
          );
      }
  }

  if (edit.expect) {
    const now = snapshotOf(space);
    if (
      !same(now.categories, edit.expect.categories) ||
      !same(now.series, edit.expect.series)
    )
      throw new ChartRefused(
        "stale",
        "the chart's data changed since the check",
      );
  }

  let cellsWritten = 0;
  const written: CellRange[] = [];
  const cellKey = (sheet: string, r: number, c: number) => `${sheet}!${r},${c}`;
  const ownCells = new Set<string>();
  for (const s of series)
    for (const ref of [s.cat, s.val, nameRef(s.name)])
      if (ref?.range)
        for (const [r, c] of rangeCells(ref.range))
          ownCells.add(cellKey(ref.range.sheet, r, c));

  const cellsOf = (ref: DataRef) => {
    if (!ref.range || !workbook) return null;
    if (!workbook.hasSheet(ref.range.sheet))
      throw new ChartRefused(
        "chart_range_unsupported",
        `the chart reads the sheet "${ref.range.sheet}", which its workbook lacks`,
      );
    if (ref.range.r1 !== ref.range.r2 && ref.range.c1 !== ref.range.c2)
      throw new ChartRefused(
        "chart_range_unsupported",
        "the chart reads one list from a block of cells",
      );
    return ref.range;
  };
  const refuseFormulas = (range: CellRange) => {
    for (const [r, c] of rangeCells(range))
      if (workbook!.get(range.sheet, r, c).formula)
        throw new ChartRefused(
          "chart_formula_cells",
          "the chart's values are calculated by formulas in its data sheet",
        );
  };
  const mustBeFree = (range: CellRange, own: ReadonlySet<string>) => {
    for (const [r, c] of rangeCells(range))
      if (
        !own.has(cellKey(range.sheet, r, c)) &&
        workbook!.get(range.sheet, r, c).value !== null
      )
        throw new ChartRefused(
          "chart_sheet_blocked",
          "the chart's data sheet has other content where the new values would go",
        );
  };

  /** Writes `values` to a reference's cells, resized, and to its cache. */
  const writeRef = (
    ref: DataRef,
    values: CellValue[],
    orientation: "col" | "row",
    styleOf?: (k: number) => [number, number],
  ) => {
    const range = cellsOf(ref);
    if (range) {
      const target = resized(range, values.length, orientation);
      refuseFormulas(range);
      if (target.r2 > range.r2 || target.c2 > range.c2)
        mustBeFree(target, ownCells);
      const last: [number, number] = [range.r2, range.c2];
      for (const [k, [r, c]] of rangeCells(target).entries()) {
        workbook!.set(range.sheet, r, c, values[k], styleOf?.(k) ?? last);
        cellsWritten += 1;
      }
      for (const [r, c] of rangeCells(range))
        if (r > target.r2 || c > target.c2)
          workbook!.set(range.sheet, r, c, null);
      ref.range = target;
      written.push(target);
      child(ref.el, C, "f")!.textContent = formatRange(target);
    } else if (child(ref.el, C, "f") && workbook)
      throw new ChartRefused(
        "chart_range_unsupported",
        `the chart reads "${child(ref.el, C, "f")!.textContent}", which is not one plain range`,
      );
    if (ref.cache) writeCache(ref, values);
  };

  // The reads leave out a series without saved values, so their indices skip it.
  const uncached = series.findIndex((s) => !s.val?.cache);
  if (
    uncached >= 0 &&
    [
      ...(edit.series ?? []).map((s) => s.index),
      ...(edit.dataLabels ?? []).map((label) => label.series),
    ].some((index) => index >= uncached)
  )
    throw new ChartRefused(
      "chart_shape_mismatch",
      `the chart's series ${uncached} keeps no values, which the read leaves out, so series from ${uncached} on cannot be matched to the read`,
    );
  // PowerPoint does not recalculate the sheet, so a series calculated from written cells would
  // keep its old values. Categories may be formulas (date lists) as long as they are not written.
  const writesCells =
    !!edit.categories ||
    (edit.series ?? []).some((s) => s.values || s.name !== undefined) ||
    (edit.addSeries ?? []).length > 0;
  if (workbook && writesCells)
    for (const s of series)
      for (const ref of [s.val, nameRef(s.name)])
        if (ref?.range && workbook.hasSheet(ref.range.sheet))
          refuseFormulas(ref.range);

  const categoryRef = series[0]?.cat ?? null;
  const categoryRange = categoryRef?.range ?? null;
  const flat = (range: CellRange | null | undefined) =>
    !!range && range.r1 === range.r2 && range.c2 > range.c1;
  const orientation: "col" | "row" =
    flat(categoryRange) || series.some((s) => flat(s.val?.range))
      ? "row"
      : "col";
  const pointsBefore = cachedPoints(series[0]?.val ?? null).length;
  const pointCount = edit.categories?.length ?? pointsBefore;

  if (edit.categories) {
    if (series.some((s) => s.cat?.el.localName === "multiLvlStrRef"))
      throw new ChartRefused(
        "chart_multi_level",
        "the chart has grouped (multi-level) categories",
      );
    const lists = new Set(
      series.map((s) =>
        s.cat ? (child(s.cat.el, C, "f")?.textContent ?? "literal") : "none",
      ),
    );
    if (lists.size > 1)
      throw new ChartRefused(
        "chart_shape_mismatch",
        "the chart's series use different category lists",
      );
    if (pointCount !== pointsBefore) {
      const missing = series.filter(
        (_, i) => !edit.series?.some((s) => s.index === i && s.values),
      );
      if (missing.length > 0)
        throw new ChartRefused(
          "chart_shape_mismatch",
          `the number of categories changes from ${pointsBefore} to ${pointCount}, so every series needs its whole list of ${pointCount} values`,
        );
    }
    const asDates =
      !!categoryRef?.numeric && isDateFormat(categoryRef.formatCode);
    // A date axis takes dates, never text such as a copied serial ("45292").
    if (asDates) {
      const bad = edit.categories.find(
        (label) => dateSerial(label, date1904) === null,
      );
      if (bad !== undefined)
        throw new ChartRefused(
          "chart_shape_mismatch",
          `the categories are dates: give each as YYYY-MM-DD, as the reads show them (not “${bad}”)`,
        );
    }
    const numberOf = (label: string) =>
      asDates
        ? dateSerial(label, date1904)
        : /^-?\d+(\.\d+)?$/.test(label.trim())
          ? Number(label)
          : null;
    const numeric =
      !!categoryRef?.numeric &&
      edit.categories.every((label) => numberOf(label) !== null);
    const values: CellValue[] = edit.categories.map((label) =>
      numeric ? numberOf(label) : label,
    );
    for (const s of series) {
      if (!s.cat) continue;
      s.cat = numeric ? s.cat : asTextRef(s.cat);
      // Every series repeats the same reference; its cells are written once.
      if (s === series[0]) writeRef(s.cat, values, orientation);
      else {
        if (s.cat.range) {
          s.cat.range = resized(s.cat.range, values.length, orientation);
          child(s.cat.el, C, "f")!.textContent = formatRange(s.cat.range);
        }
        if (s.cat.cache) writeCache(s.cat, values);
      }
    }
  }

  for (const change of edit.series ?? []) {
    const s = series[change.index];
    if (!s)
      throw new ChartRefused(
        "chart_shape_mismatch",
        `the chart has no series ${change.index}; it has ${series.length} (from 0)`,
      );
    if (change.values) {
      if (change.values.length !== pointCount)
        throw new ChartRefused(
          "chart_shape_mismatch",
          `series ${change.index} needs ${pointCount} values, one per category`,
        );
      if (!s.val)
        throw new ChartRefused(
          "chart_range_unsupported",
          `series ${change.index} keeps no values`,
        );
      writeRef(s.val, change.values, orientation);
    }
    if (change.name !== undefined) {
      if (isLiteral(s.name)) s.name.literal.textContent = change.name;
      else if (s.name)
        writeRef(s.name, [change.name], orientation === "col" ? "row" : "col");
      else
        throw new ChartRefused(
          "chart_range_unsupported",
          `series ${change.index} has no name to change`,
        );
    }
  }

  let seriesAdded = 0;
  for (const added of edit.addSeries ?? []) {
    if (added.values.length !== pointCount)
      throw new ChartRefused(
        "chart_shape_mismatch",
        `a new series needs ${pointCount} values, one per category`,
      );
    const last = series.at(-1);
    if (!last?.val)
      throw new ChartRefused(
        "chart_shape_mismatch",
        "the chart has no series to model a new one on",
      );
    const ser = last.ser.cloneNode(true) as Element;
    const highest = (name: string) =>
      Math.max(
        ...series.map((s) =>
          Number(child(s.ser, C, name)?.getAttribute("val") ?? 0),
        ),
      );
    const index = highest("idx") + 1;
    child(ser, C, "idx")?.setAttribute("val", String(index));
    child(ser, C, "order")?.setAttribute("val", String(highest("order") + 1));
    for (const id of descendants(ser, C16, "uniqueId"))
      id.parentNode?.parentNode?.removeChild(id.parentNode);
    for (const point of children(ser, C, "dPt")) ser.removeChild(point);
    for (const label of descendants(ser, C, "dLbl"))
      label.parentNode?.removeChild(label);
    nextAccent(child(ser, C, "spPr"), index);
    nextAccent(child(child(ser, C, "marker"), C, "spPr"), index);
    last.ser.parentNode!.insertBefore(ser, last.ser.nextSibling);
    const fresh = seriesOf(ser, last.group);
    const freshName = nameRef(fresh.name);
    if (fresh.val?.range)
      fresh.val.range = shifted(
        resized(fresh.val.range, pointCount, orientation),
        orientation,
        1,
      );
    if (freshName?.range)
      freshName.range = shifted(freshName.range, orientation, 1);
    if (workbook)
      for (const ref of [fresh.val, freshName])
        if (ref?.range) mustBeFree(ref.range, new Set());
    const lastCells = last.val.range
      ? rangeCells(resized(last.val.range, pointCount, orientation))
      : [];
    const lastName = nameRef(last.name)?.range ?? null;
    if (fresh.val)
      writeRef(
        fresh.val,
        added.values,
        orientation,
        (k) => lastCells[Math.min(k, lastCells.length - 1)] ?? [1, 1],
      );
    if (isLiteral(fresh.name)) fresh.name.literal.textContent = added.name;
    else if (freshName)
      writeRef(
        freshName,
        [added.name],
        orientation === "col" ? "row" : "col",
        () => (lastName ? [lastName.r1, lastName.c1] : [1, 1]),
      );
    if (fresh.val?.range)
      for (const [r, c] of rangeCells(fresh.val.range))
        ownCells.add(cellKey(fresh.val.range.sheet, r, c));
    series.push(fresh);
    seriesAdded += 1;
  }

  if (edit.title !== undefined) {
    setTitle(doc, chart, edit.title, CHART_TITLE_BEFORE, false);
    const deleted =
      child(chart, C, "autoTitleDeleted") ??
      insertChild(
        chart,
        element(doc, C, "autoTitleDeleted"),
        CHART_TITLE_BEFORE.slice(1),
      );
    deleted.setAttribute("val", edit.title === null ? "1" : "0");
  }
  for (const which of ["category", "value"] as const) {
    const text = edit.axisTitles?.[which];
    if (text === undefined) continue;
    const axis = axisOf(plot, which);
    if (!axis)
      throw new ChartRefused(
        "chart_shape_mismatch",
        `the chart has no ${which} axis`,
      );
    if (child(axis, C, "delete")?.getAttribute("val") === "1")
      warnings.push(`The ${which} axis is hidden, so its title does not show.`);
    const position = child(axis, C, "axPos")?.getAttribute("val");
    setTitle(
      doc,
      axis,
      text,
      AXIS_TITLE_BEFORE,
      position === "l" || position === "r",
    );
  }
  for (const label of edit.dataLabels ?? []) {
    const s = series[label.series];
    if (!s || label.point < 0 || label.point >= pointCount)
      throw new ChartRefused(
        "chart_shape_mismatch",
        `the chart has no point ${label.point} in series ${label.series} (both from 0)`,
      );
    setDataLabel(doc, s, label.point, label.text);
  }

  pkg.touch(chartPart);
  if (workbook && workbookPart) {
    if (written.length > 0) {
      const sheet = written[0].sheet;
      const area = written
        .filter((range) => range.sheet === sheet)
        .reduce(
          (box, range) => ({
            r1: Math.min(box.r1, range.r1),
            c1: Math.min(box.c1, range.c1),
            r2: Math.max(box.r2, range.r2),
            c2: Math.max(box.c2, range.c2),
          }),
          { r1: Infinity, c1: Infinity, r2: 0, c2: 0 },
        );
      for (const s of series)
        for (const ref of [s.cat, nameRef(s.name)])
          if (ref?.range?.sheet === sheet) {
            area.r1 = Math.min(area.r1, ref.range.r1);
            area.c1 = Math.min(area.c1, ref.range.c1);
          }
      const problems = workbook.fitTables(sheet, area);
      if (problems.length > 0)
        throw new ChartRefused(
          "chart_table",
          `the chart's ${problems.join("; ")}`,
        );
    }
    if (workbook.changed) pkg.putBytes(workbookPart, await workbook.save());
  }
  return { chartPart, cellsWritten, seriesAdded, warnings };
}

/** Every reference's cache against its cells: what the chart shows against what Edit Data shows. */
export async function chartConsistency(
  pkg: EditablePackage,
  chartPart: string,
): Promise<string[]> {
  const space = (await pkg.xml(chartPart)).documentElement;
  const external = child(space, C, "externalData");
  if (!external) return [];
  const rel = await pkg.relationship(
    chartPart,
    external.getAttributeNS(R, "id") ?? "",
  );
  if (!rel || rel.external || rel.type !== OOXML_REL.package) return [];
  const workbook = await ChartWorkbook.open(await pkg.bytes(rel.target));
  const problems: string[] = [];
  readSeries(space).forEach((s, i) => {
    for (const [label, ref] of [
      ["name", nameRef(s.name)],
      ["categories", s.cat],
      ["values", s.val],
    ] as const) {
      if (!ref?.range || !workbook.hasSheet(ref.range.sheet)) continue;
      const cache = cachedPoints(ref);
      const cells = rangeCells(ref.range).map(
        ([r, c]) => workbook.get(ref.range!.sheet, r, c).value,
      );
      if (cache.length !== cells.length) {
        problems.push(
          `series ${i} ${label}: ${cache.length} cached points, ${cells.length} cells`,
        );
        continue;
      }
      cells.forEach((cell, k) => {
        const cached = cache[k];
        const matches =
          cell === null
            ? cached === null || cached === ""
            : typeof cell === "number"
              ? cached !== null && sameNumber(Number(cached), cell)
              : cached === cell;
        if (!matches)
          problems.push(
            `series ${i} ${label} point ${k}: the chart shows ${cached}, the sheet holds ${cell}`,
          );
      });
    }
  });
  return problems;
}
