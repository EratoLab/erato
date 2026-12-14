/**
 * The chart data the reads showed the model in the current request, by slide and chart, so the
 * change check can tell a chart whose data changed since that read (on Mac the deck read shows the
 * presentation as last saved). A leaf module: the reads and the change check both take it.
 */
export interface ChartShown {
  categories: string[];
  /** Each series' values, in the order the reads list the series. */
  series: (number | null)[][];
}

let held: { messageId: string; charts: Map<string, ChartShown> } | null = null;

/** p:sldId, the number before "#", names a slide for the life of the deck. */
const keyOf = (slideId: string, shapeId: string) =>
  `${/^\d+/.exec(slideId)?.[0] ?? slideId}/${shapeId}`;

/** A read showed this chart data; a later read of the same chart in the request replaces it. */
export function noteChartShown(
  messageId: string | null | undefined,
  slideId: string,
  shapeId: string,
  chart: {
    categories?: string[];
    series: { values: (number | null)[]; categories?: string[] }[];
  },
): void {
  if (!messageId) return;
  if (!held || held.messageId !== messageId)
    held = { messageId, charts: new Map() };
  held.charts.set(keyOf(slideId, shapeId), {
    categories:
      chart.categories ??
      chart.series.find((series) => series.categories)?.categories ??
      [],
    series: chart.series.map((series) => [...series.values]),
  });
}

/** What the reads of this request showed of a chart; undefined where none did. */
export function chartShown(
  messageId: string | null | undefined,
  slideId: string,
  shapeId: string,
): ChartShown | undefined {
  if (!messageId || held?.messageId !== messageId) return undefined;
  return held.charts.get(keyOf(slideId, shapeId));
}

export function forgetChartsShownForTests(): void {
  held = null;
}
