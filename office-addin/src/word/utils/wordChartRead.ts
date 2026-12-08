/**
 * What a Word read says about a native chart: its kind, title and the values saved with it, as the
 * chart shows them: percentages as percent, dates as dates, decimals in the document's language.
 * Only the cached values in the chart part are read; the embedded workbook stays on the host. A
 * compact reader of its own, as Word code does not import the PowerPoint package reader.
 */

const C = "http://schemas.openxmlformats.org/drawingml/2006/chart";
const A = "http://schemas.openxmlformats.org/drawingml/2006/main";

export interface WordChartSeries {
  name?: string;
  categories: string[];
  values: string[];
  /** The values' number format, where it is not General. */
  format?: string;
  /** The series names cells, but the chart saved no values for them. */
  uncached?: boolean;
}

export interface WordChartData {
  /** Chart kinds in plot order, such as "column" or "column, line". */
  type: string;
  title?: string;
  series: WordChartSeries[];
}

export interface WordChartReadOptions {
  /** The decimal separator of the document's language; "." when not given. */
  decimal?: string;
}

const child = (node: Element | undefined, local: string) =>
  Array.from(node?.children ?? []).find(
    (e) => e.namespaceURI === C && e.localName === local,
  );
const children = (node: Element | undefined, local: string) =>
  Array.from(node?.children ?? []).filter(
    (e) => e.namespaceURI === C && e.localName === local,
  );

interface Cached {
  points: string[];
  /** The cache's format code, for a number cache. */
  format?: string;
  numeric: boolean;
  /** The source names cells (c:f) but holds no cache of them. */
  uncached: boolean;
}

/** A string or number cache as its points, in index order; missing points are empty. */
function cached(source: Element | undefined): Cached {
  const reference =
    child(source, "strRef") ??
    child(source, "numRef") ??
    child(source, "multiLvlStrRef");
  const cache =
    child(reference, "strCache") ??
    child(reference, "numCache") ??
    child(reference, "multiLvlStrCache") ??
    child(source, "strLit") ??
    child(source, "numLit");
  if (!cache)
    return {
      points: [],
      numeric: false,
      uncached: !!reference && !!child(reference, "f"),
    };
  const numeric =
    cache.localName === "numCache" || cache.localName === "numLit";
  const count = Number(child(cache, "ptCount")?.getAttribute("val") ?? "0");
  const points = new Map<number, string>();
  const levels = children(cache, "lvl");
  // A multi-level category axis: the innermost level names each point.
  for (const pt of children(levels[0] ?? cache, "pt")) {
    const index = Number(pt.getAttribute("idx"));
    if (Number.isSafeInteger(index) && index >= 0 && index < 10_000)
      points.set(index, child(pt, "v")?.textContent ?? "");
  }
  const length = Math.min(
    10_000,
    Math.max(
      Number.isSafeInteger(count) ? count : 0,
      points.size ? Math.max(...points.keys()) + 1 : 0,
    ),
  );
  const format = numeric
    ? child(cache, "formatCode")?.textContent?.trim()
    : undefined;
  return {
    points: Array.from({ length }, (_, k) => points.get(k) ?? ""),
    ...(format ? { format } : {}),
    numeric,
    uncached: false,
  };
}

/** The first section of a format code without quoted text, escapes, colours or locales. */
const bare = (format: string) =>
  format
    .split(";")[0]
    .replace(/"[^"]*"|\\.|\[[^\]]*\]|_.|\*./g, "")
    .trim();

/** Digits after the decimal point the format shows. */
const decimalsOf = (pattern: string) =>
  /\.([0#?]+)/.exec(pattern)?.[1].length ?? 0;

/** A number with `decimals` decimals, grouped in thousands when `grouped`, in the given separator. */
function numberText(
  value: number,
  decimals: number,
  grouped: boolean,
  decimal: string,
): string {
  const [whole, fraction] = Math.abs(value).toFixed(decimals).split(".");
  const thousands = decimal === "," ? "." : ",";
  const digits = grouped
    ? whole.replace(/\B(?=(\d{3})+(?!\d))/g, thousands)
    : whole;
  return `${value < 0 ? "-" : ""}${digits}${fraction ? `${decimal}${fraction}` : ""}`;
}

/** A date serial of the chart's workbook as a date: 1900 or 1904 based. */
function dateText(serial: number, date1904: boolean, pattern: string): string {
  const day = Math.floor(serial);
  // 25569 is 1970-01-01 in the 1900 system (with its leap-year 1900); 1904 starts 24107 days earlier.
  const epochDays = date1904 ? day - 24107 : day - 25569;
  const iso = new Date(epochDays * 86_400_000).toISOString().slice(0, 10);
  return /d/i.test(pattern)
    ? iso
    : /m/i.test(pattern)
      ? iso.slice(0, 7)
      : iso.slice(0, 4);
}

/** A cached point as the chart shows it in `format`. */
function shown(
  value: string,
  format: string | undefined,
  decimal: string,
  date1904: boolean,
): string {
  const number = Number(value);
  if (!value.trim() || !Number.isFinite(number)) return value;
  const pattern = bare(format ?? "General");
  if (!format || /^general$/i.test(pattern))
    return decimal === "." ? value : value.replace(".", decimal);
  if (pattern.includes("%")) {
    const spaced = /\s%/.test(pattern) ? " " : "";
    return `${numberText(number * 100, decimalsOf(pattern), false, decimal)}${spaced}%`;
  }
  if (/[dy]/i.test(pattern) || (/m/i.test(pattern) && !/[hs]/i.test(pattern)))
    return dateText(number, date1904, pattern);
  if (/[0#?]/.test(pattern))
    return numberText(
      number,
      decimalsOf(pattern),
      /[0#?],[0#?]/.test(pattern),
      decimal,
    );
  return decimal === "." ? value : value.replace(".", decimal);
}

/** The format code an axis of `kinds` shows its numbers in, where it has one. */
function axisFormat(plot: Element, kinds: string[]): string | undefined {
  for (const kind of kinds)
    for (const axis of children(plot, kind)) {
      const code = child(axis, "numFmt")?.getAttribute("formatCode");
      if (code) return code;
    }
  return undefined;
}

function titleText(title: Element | undefined): string | undefined {
  if (!title) return undefined;
  const rich = Array.from(title.getElementsByTagNameNS(A, "t"))
    .map((t) => t.textContent ?? "")
    .join("");
  if (rich.trim()) return rich.trim();
  const fromCache = cached(child(title, "tx")).points.join(" ").trim();
  return fromCache || undefined;
}

/** The chart a chart part (c:chartSpace) describes; undefined when it has no plot area. */
export function readWordChart(
  space: Element,
  options: WordChartReadOptions = {},
): WordChartData | undefined {
  const chart = child(space, "chart");
  const plot = child(chart, "plotArea");
  if (!chart || !plot) return undefined;
  const decimal = options.decimal ?? ".";
  const date1904 = ["1", "true"].includes(
    child(space, "date1904")?.getAttribute("val") ?? "",
  );
  const valueAxis = axisFormat(plot, ["valAx"]);
  const categoryAxis = axisFormat(plot, ["dateAx", "catAx"]);
  // A cache's own format, else the axis it is drawn on.
  const formatOf = (own: string | undefined, axis: string | undefined) =>
    own && !/^general$/i.test(own) ? own : (axis ?? own);
  const kinds: string[] = [];
  const series: WordChartSeries[] = [];
  for (const group of Array.from(plot.children)) {
    if (group.namespaceURI !== C || !group.localName.endsWith("Chart"))
      continue;
    const direction = child(group, "barDir")?.getAttribute("val");
    const kind =
      group.localName.startsWith("bar") && direction !== "bar"
        ? "column"
        : group.localName.replace(/(3D)?Chart$/, "");
    if (!kinds.includes(kind)) kinds.push(kind);
    for (const ser of children(group, "ser")) {
      const name =
        cached(child(ser, "tx")).points.join(" ").trim() ||
        child(child(ser, "tx"), "v")?.textContent?.trim();
      const categories = cached(child(ser, "cat") ?? child(ser, "xVal"));
      const values = cached(child(ser, "val") ?? child(ser, "yVal"));
      const categoryFormat = formatOf(categories.format, categoryAxis);
      const format = formatOf(values.format, valueAxis);
      series.push({
        ...(name ? { name } : {}),
        categories: categories.numeric
          ? categories.points.map((p) =>
              shown(p, categoryFormat, decimal, date1904),
            )
          : categories.points,
        values: values.points.map((p) => shown(p, format, decimal, date1904)),
        ...(format && !/^general$/i.test(bare(format)) ? { format } : {}),
        ...(values.uncached ? { uncached: true } : {}),
      });
    }
  }
  const title =
    child(chart, "autoTitleDeleted")?.getAttribute("val") === "1"
      ? undefined
      : titleText(child(chart, "title"));
  return {
    type: kinds.join(", ") || "unknown",
    ...(title ? { title } : {}),
    series,
  };
}
