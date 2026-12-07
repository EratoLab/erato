/**
 * What a Word read says about a native chart: its kind, title and the values saved with it. Only
 * the cached values in the chart part are read; the embedded workbook stays on the host. A compact
 * reader of its own, as Word code does not import the PowerPoint package reader.
 */

const C = "http://schemas.openxmlformats.org/drawingml/2006/chart";
const A = "http://schemas.openxmlformats.org/drawingml/2006/main";

export interface WordChartSeries {
  name?: string;
  categories: string[];
  values: string[];
}

export interface WordChartData {
  /** Chart kinds in plot order, such as "column" or "column, line". */
  type: string;
  title?: string;
  series: WordChartSeries[];
}

const child = (node: Element | undefined, local: string) =>
  Array.from(node?.children ?? []).find(
    (e) => e.namespaceURI === C && e.localName === local,
  );
const children = (node: Element | undefined, local: string) =>
  Array.from(node?.children ?? []).filter(
    (e) => e.namespaceURI === C && e.localName === local,
  );

/** A string or number cache as its points, in index order; missing points are empty. */
function cached(source: Element | undefined): string[] {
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
  if (!cache) return [];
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
  return Array.from({ length }, (_, k) => points.get(k) ?? "");
}

function titleText(title: Element | undefined): string | undefined {
  if (!title) return undefined;
  const rich = Array.from(title.getElementsByTagNameNS(A, "t"))
    .map((t) => t.textContent ?? "")
    .join("");
  if (rich.trim()) return rich.trim();
  const fromCache = cached(child(title, "tx")).join(" ").trim();
  return fromCache || undefined;
}

/** The chart a chart part (c:chartSpace) describes; undefined when it has no plot area. */
export function readWordChart(space: Element): WordChartData | undefined {
  const chart = child(space, "chart");
  const plot = child(chart, "plotArea");
  if (!chart || !plot) return undefined;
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
        cached(child(ser, "tx")).join(" ").trim() ||
        child(child(ser, "tx"), "v")?.textContent?.trim();
      series.push({
        ...(name ? { name } : {}),
        categories: cached(child(ser, "cat") ?? child(ser, "xVal")),
        values: cached(child(ser, "val") ?? child(ser, "yVal")),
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
