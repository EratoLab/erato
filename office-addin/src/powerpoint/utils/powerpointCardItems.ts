import { END, START } from "./powerpointChanges";
import { firstWords, shapeLabel } from "./powerpointShapeLabel";

import type { DraftOp } from "./powerpointChangeValidation";
import type {
  PowerPointAlignment,
  PowerPointTableAction,
  PowerPointZOrder,
} from "./powerpointChanges";
import type { FontWrite, LiveShape } from "./powerpointShapeChanges";
import type { ShapeLabel } from "./powerpointShapeLabel";

/**
 * The card's account of a change, one item per thing the user sees change: a text, a table cell,
 * a chart value, a slide that goes or moves. Stored with the receipt as data and rendered when
 * shown, in the conversation's language; the count of changes is counted from these, never the
 * other way round. Slide numbers are positions before the change.
 */
export type CardItem = (
  | CardTextItem
  | CardShapeItem
  | CardSlideItem
  | CardDeckItem
  | CardUnknownItem
) &
  CardItemMeta;

/** What ties an item to the change it comes from; never shown. */
export interface CardItemMeta {
  /** The operations it comes from, by their place in the call's changes. */
  ops?: number[];
  /** The shape it is on, so two shapes the card names alike stay apart. */
  ref?: string;
  /** Old and new differ only in spaces, line breaks or invisible characters. */
  spacing?: true;
  /**
   * Where another shape on the slide has the same label: this shape's place among them in reading
   * order (top to bottom, then left to right), counted over all of the slide's shapes, changed or
   * not, so both cards and every part of them number it alike.
   */
  nth?: number;
  of?: number;
}

/**
 * An item a stored receipt has but this pane cannot read (a later pane's kind, or one cut short):
 * kept in its place, so the apply's lists of items by index still point at the right ones.
 */
export type CardUnknownItem = { kind: "unknown"; slide: number | null };

/** A row or column of a table: its header text where the table has one, and its place from 0. */
export interface CardSpan {
  index: number;
  header?: string;
}

/** Where new slides go: after the slide at this position before the change, or at an end. */
export type CardPlace = number | "start" | "end";

type OnShape = { slide: number; shape: ShapeLabel };

export type CardTextItem = OnShape &
  (
    | { kind: "text"; old: string; new: string }
    | { kind: "paragraph"; old: string; new: string; level?: number }
    /** A paragraph that goes, with its break; `old` is "" for a blank line. */
    | { kind: "remove_paragraph"; old: string }
    | { kind: "level"; old: string; level: number }
    | { kind: "fill"; new: string }
    | {
        kind: "cell";
        row: CardSpan;
        column: CardSpan;
        old: string;
        new: string;
      }
  );

export type CardShapeItem = OnShape &
  (
    | {
        kind: "format";
        old?: string;
        font: FontWrite;
        alignment?: PowerPointAlignment;
      }
    | { kind: "alt_text"; new?: string; decorative?: boolean }
    | { kind: "link"; old?: string; new: string | null }
    | { kind: "reorder"; texts: string[] }
    | { kind: "delete_shape" }
    | { kind: "z_order"; position: PowerPointZOrder }
    | { kind: "place"; moves: boolean; sizes: boolean; rotation?: number }
    | {
        kind: "table";
        action: PowerPointTableAction;
        index: number;
        count: number;
        end: boolean;
        area?: { row: number; column: number; rows: number; columns: number };
      }
    | {
        kind: "chart";
        what:
          | "value"
          | "categories"
          | "series"
          | "new_series"
          | "title"
          | "axis_title"
          | "label";
        /** The series, the axis ("category" or "value") or the label's series and point. */
        name?: string;
        /** The category a value belongs to. */
        at?: string;
        old?: string;
        new?: string;
        from?: number | null;
        to?: number | null;
      }
  );

export type CardSlideItem = { slide: number } /**
 * apply_master: an empty slide an earlier, stopped master change left behind goes first; one
 * that holds content (`kept`) stays.
 */ & (
  | { kind: "leftover_slide"; kept?: true }
  | { kind: "add_table"; rows: number; columns: number; first?: string }
  | { kind: "add_text_box"; new: string }
  | {
      kind: "notes";
      old: string;
      new: string;
      /** How many paragraphs the new notes have, so a quote cut short is not taken for all. */
      paragraphs?: number;
    }
  | { kind: "hidden"; hidden: boolean }
  | { kind: "layout"; layout: string }
  | { kind: "delete_slide"; title?: string }
  | { kind: "replace_slide"; title?: string; new?: string }
  | { kind: "duplicate"; title?: string; after: CardPlace }
);

export type CardDeckItem = {
  slide: null;
} /** Changes past what one receipt can carry; only a change far beyond any card's size has it. */ & (
  | { kind: "more"; count: number }
  /** apply_master: the slide master the presentation takes, from the file it comes in. */
  | { kind: "master"; name: string; file: string }
  /** apply_master: the slide size changes, the slides' content scaled with it (points). */
  | {
      kind: "slide_size";
      from: { width: number; height: number };
      to: { width: number; height: number };
    }
  /** apply_master: the masters no slide uses afterwards go. */
  | { kind: "remove_masters"; names: string[] }
  | {
      kind: "move";
      /** The first of `count` slides that keep their order, before and after the change. */
      from: number;
      to: number;
      count: number;
    }
  | {
      kind: "new_slides";
      after: CardPlace;
      count: number;
      titles: string[];
      /** Each new slide's layout, in order; one name where all take the same. */
      layouts: string[];
      /** The layouts' master, where the deck has several. */
      master?: string;
    }
);

/** A quote on the card: whole up to this, else the part that changes with some context. */
export const MAX_CARD_QUOTE = 160;
/** The receipt's items at most, as JSON. */
export const MAX_RECEIPT_ITEMS_BYTES = 256 * 1024;
const QUOTE_CONTEXT = 40;
const MAX_LISTED_TEXTS = 30;
const MAX_TITLE_CHARACTERS = 80;

/** Characters a reader cannot see: zero-width ones and the controls that reorder text. */
export const INVISIBLE =
  /[\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]/g;

/**
 * One line as the card quotes it: paragraphs and line breaks as " / ", runs of spaces as one, and
 * nothing invisible, so a quote shows what it says and cannot reorder the line around it.
 */
export const cardLine = (text: string) =>
  text
    .replace(INVISIBLE, "")
    .replace(/\r\n|[\r\n\v\u2028\u2029]/g, " / ")
    .replace(/[ \t\u00A0]+/g, " ")
    .trim();

const capped = (text: string, max = MAX_CARD_QUOTE) =>
  text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;

/**
 * An old and a new text as the card quotes them: whole where both are short, else the part that
 * changes with QUOTE_CONTEXT characters around it, so a long paragraph still shows what changes.
 */
export function quotedChange(
  oldText: string,
  newText: string,
): { old: string; new: string; spacing?: true } {
  const before = cardLine(oldText);
  const after = cardLine(newText);
  // Spaces, breaks or invisible characters only: the quotes would read the same.
  if (before === after && oldText !== newText)
    return { old: capped(before), new: capped(after), spacing: true };
  if (before.length <= MAX_CARD_QUOTE && after.length <= MAX_CARD_QUOTE)
    return { old: before, new: after };
  let start = 0;
  while (
    start < before.length &&
    start < after.length &&
    before[start] === after[start]
  )
    start++;
  let end = 0;
  while (
    end < before.length - start &&
    end < after.length - start &&
    before[before.length - 1 - end] === after[after.length - 1 - end]
  )
    end++;
  const cut = (text: string) => {
    const from = Math.max(0, start - QUOTE_CONTEXT);
    const to = Math.min(text.length, text.length - end + QUOTE_CONTEXT);
    const middle = capped(text.slice(from, to), MAX_CARD_QUOTE);
    return `${from > 0 ? "…" : ""}${middle}${to < text.length && !middle.endsWith("…") ? "…" : ""}`;
  };
  return { old: cut(before), new: cut(after) };
}

const quoted = (text: string) => capped(cardLine(text));

/** A table's row or column, named by its header cell where it has one. */
function span(index: number, header: string | undefined): CardSpan {
  const text = header ? cardLine(header) : "";
  return text ? { index, header: firstWords(text) } : { index };
}

/**
 * A cell's row by the text in its first column and its column by the text in its first row, as
 * the table was read; a cell in the first row or column is itself that header, so its row or
 * column goes by number.
 */
function cellSpans(
  shape: LiveShape,
  row: number,
  column: number,
): { row: CardSpan; column: CardSpan } {
  const values = shape.table?.values;
  const inner = row > 0 && column > 0;
  return {
    row: span(row, inner ? values?.[row]?.[0] : undefined),
    column: span(column, row > 0 ? values?.[0]?.[column] : undefined),
  };
}

/**
 * A number as the card stores it: floating noise taken off, every digit a value can hold kept, so
 * a change of 2 on 2.5 billion is a change on the card too.
 */
const stored = (value: number | null | undefined) =>
  value === null || value === undefined
    ? null
    : Number.isFinite(value)
      ? Number(value.toPrecision(15))
      : null;

function chartItems(
  op: Extract<DraftOp, { op: "set_chart_data" }>,
  slide: number,
): CardItem[] {
  const { edit, before } = op;
  const shape = shapeLabel({
    name: op.chart.name,
    type: "Chart",
    chartTitle: before.title,
  });
  const base = { kind: "chart" as const, slide, shape };
  const items: CardItem[] = [];
  const categories = edit.categories ?? before.categories;
  for (const series of edit.series ?? []) {
    const was = before.series[series.index];
    const name = cardLine(was?.name ?? "") || String(series.index + 1);
    if (series.name !== undefined)
      items.push({
        ...base,
        what: "series",
        old: quoted(was?.name ?? ""),
        new: quoted(series.name),
      });
    (series.values ?? []).forEach((value, point) => {
      const from = stored(was?.values[point]);
      const to = stored(value);
      if (from === to) return;
      items.push({
        ...base,
        what: "value",
        name: firstWords(name),
        at: firstWords(cardLine(categories[point] ?? "") || String(point + 1)),
        from,
        to,
      });
    });
  }
  if (edit.categories)
    items.push({
      ...base,
      what: "categories",
      ...quotedChange(before.categories.join(", "), edit.categories.join(", ")),
    });
  for (const added of edit.addSeries ?? [])
    items.push({
      ...base,
      what: "new_series",
      name: firstWords(cardLine(added.name)),
      new: quoted(
        added.values.map((value) => (value === null ? "–" : value)).join(", "),
      ),
    });
  if (edit.title !== undefined)
    items.push({
      ...base,
      what: "title",
      old: quoted(before.title ?? ""),
      new: quoted(edit.title ?? ""),
    });
  for (const [axis, title] of Object.entries(edit.axisTitles ?? {}))
    if (title !== undefined)
      items.push({
        ...base,
        what: "axis_title",
        name: axis,
        new: quoted(title ?? ""),
      });
  for (const label of edit.dataLabels ?? [])
    items.push({
      ...base,
      what: "label",
      name: firstWords(
        cardLine(before.series[label.series]?.name ?? "") ||
          String(label.series + 1),
      ),
      at: firstWords(
        cardLine(categories[label.point] ?? "") || String(label.point + 1),
      ),
      new: quoted(label.text ?? ""),
    });
  return items;
}

/** Moves as runs: slides next to each other that land next to each other, in the same order. */
function moveItems(
  ops: readonly DraftOp[],
  before: readonly string[],
  after: readonly string[],
): CardItem[] {
  const moves = ops
    .flatMap((op) =>
      op.op === "move_slide"
        ? [
            {
              from: before.indexOf(op.slideId) + 1,
              to: after.indexOf(op.slideId) + 1,
              index: op.index,
            },
          ]
        : [],
    )
    .filter(({ from, to }) => from > 0 && to > 0)
    .sort((a, b) => a.from - b.from);
  const runs: (CardItem & { kind: "move"; ops: number[] })[] = [];
  for (const { from, to, index } of moves) {
    const last = runs.at(-1);
    if (
      last &&
      last.from + last.count === from &&
      last.to + last.count === to
    ) {
      last.count += 1;
      last.ops.push(index);
    } else
      runs.push({
        kind: "move",
        slide: null,
        from,
        to,
        count: 1,
        ops: [index],
      });
  }
  return runs;
}

/**
 * The card's items for the checked operations, in their order, with every move of the change as
 * runs at the start. `before` is the slide order the change was checked on, `after` the one it
 * intends; `titles` the titles read of the slides that go, move or are copied.
 */
export function powerpointCardItems({
  ops,
  before,
  after,
  titles,
  masters = new Map(),
  shapesOn = () => null,
  chartTitleOf = () => undefined,
}: {
  ops: readonly DraftOp[];
  before: readonly string[];
  after: readonly string[];
  titles: ReadonlyMap<string, string | null>;
  /** Master names by id: named on new slides' layouts where the deck has several. */
  masters?: ReadonlyMap<string, string>;
  /** A slide's shapes, groups' included, as read for the change; null where not read. */
  shapesOn?: (slideId: string) => readonly LiveShape[] | null;
  /**
   * A chart's title, by slide and shape id, where the pane read it from the slide's file: a live
   * shape has none, and charts are labelled and numbered by their titles.
   */
  chartTitleOf?: (
    slideId: string,
    shapeId: string,
  ) => string | null | undefined;
}): CardItem[] {
  const masterOf = (masterId: string | undefined) => {
    const name = masterId ? masters.get(masterId) : undefined;
    return masters.size > 1 && name
      ? { master: capped(cardLine(name), 60) }
      : {};
  };
  const layoutNames = (layouts: readonly { name: string }[]) => {
    const names = layouts.map((layout) => layout.name);
    return new Set(names).size === 1 ? names.slice(0, 1) : names;
  };
  const position = (slideId: string) => before.indexOf(slideId) + 1;
  const place = (anchor: string): CardPlace =>
    anchor === START ? "start" : anchor === END ? "end" : position(anchor);
  const titleOf = (slideId: string) => {
    const title = titles.get(slideId);
    return title
      ? { title: capped(cardLine(title), MAX_TITLE_CHARACTERS) }
      : {};
  };
  const items: CardItem[] = moveItems(ops, before, after);
  for (const op of ops) {
    const first = items.length;
    itemsOf(op);
    // Each item names the operation it comes from and the shape it is on.
    const ref =
      "shape" in op
        ? op.shape.id
        : op.op === "set_chart_data"
          ? op.chart.id
          : undefined;
    const alike =
      ref !== undefined && "slideId" in op
        ? alikeOf(op.slideId, ref, items[first])
        : null;
    for (const item of items.slice(first)) {
      item.ops ??= [op.index];
      if (ref !== undefined) item.ref = ref;
      if (alike) Object.assign(item, alike);
    }
  }
  return items;

  /** The shape's place among the slide's shapes with the same label, in reading order. */
  function alikeOf(
    slideId: string,
    ref: string,
    item: CardItem | undefined,
  ): { nth: number; of: number } | null {
    const shapes = shapesOn(slideId);
    if (!shapes || !item || !("shape" in item)) return null;
    const key = labelKey(item.shape);
    // A live chart has no title: the one read from the slide's file labels it as the card does.
    const labelOf = (shape: LiveShape) => {
      const title = chartTitleOf(slideId, shape.id);
      return shapeLabel(
        title === undefined ? shape : { ...shape, chartTitle: title },
      );
    };
    const same = shapes
      .filter((shape) => labelKey(labelOf(shape)) === key)
      .sort((a, b) => a.box.top - b.box.top || a.box.left - b.box.left);
    const nth = same.findIndex((shape) => shape.id === ref) + 1;
    return nth > 0 && same.length > 1 ? { nth, of: same.length } : null;
  }

  function itemsOf(op: DraftOp) {
    switch (op.op) {
      case "move_slide":
        break;
      case "apply_master": {
        // What an earlier, stopped master change left goes first; then the master and the size
        // for the deck, each slide onto its layout, and the old masters.
        for (const slideId of op.leftovers)
          items.push({ kind: "leftover_slide", slide: position(slideId) });
        for (const slideId of op.keptCarriers)
          items.push({
            kind: "leftover_slide",
            slide: position(slideId),
            kept: true,
          });
        items.push({
          kind: "master",
          slide: null,
          name: capped(cardLine(op.file.masterName || op.file.name), 80),
          file: capped(cardLine(op.file.name), 80),
        });
        const { sizeBefore: from, sizeAfter: to } = op;
        if (
          Math.abs(from.width - to.width) > 0.5 ||
          Math.abs(from.height - to.height) > 0.5
        )
          items.push({ kind: "slide_size", slide: null, from, to });
        for (const slide of op.slides)
          items.push({
            kind: "layout",
            slide: position(slide.slideId),
            layout: slide.layout.name,
          });
        // The masters that go, decided by id: never the one the deck holds as this file's already.
        const old = op.oldMasters;
        if (old.length > 0)
          items.push({
            kind: "remove_masters",
            slide: null,
            names: old.map((master) => capped(cardLine(master.name), 60)),
          });
        break;
      }
      case "add_slide":
        items.push({
          kind: "new_slides",
          slide: null,
          after: place(op.anchor),
          count: 1,
          titles: op.title ? [quoted(op.title)] : [],
          layouts: [op.layout.name],
        });
        break;
      case "insert_slides":
        items.push({
          kind: "new_slides",
          slide: null,
          after: place(op.anchor),
          count: op.file.slideCount,
          titles: op.file.titles
            .slice(0, MAX_LISTED_TEXTS)
            .map((title) => capped(cardLine(title), MAX_TITLE_CHARACTERS)),
          layouts: layoutNames(op.layouts).slice(0, MAX_LISTED_TEXTS),
          ...(op.ownLayouts ? masterOf(op.layouts[0]?.masterId) : {}),
        });
        break;
      case "replace_slide": {
        const title = op.file.titles.find(Boolean);
        items.push({
          kind: "replace_slide",
          slide: position(op.slideId),
          ...titleOf(op.slideId),
          ...(title
            ? { new: capped(cardLine(title), MAX_TITLE_CHARACTERS) }
            : {}),
        });
        break;
      }
      case "delete_slide":
        items.push({
          kind: "delete_slide",
          slide: position(op.slideId),
          ...titleOf(op.slideId),
        });
        break;
      case "duplicate_slide":
        items.push({
          kind: "duplicate",
          slide: position(op.slideId),
          after: place(op.anchor),
          ...titleOf(op.slideId),
        });
        break;
      case "change_layout":
        items.push({
          kind: "layout",
          slide: position(op.slideId),
          layout: op.layout.name,
        });
        break;
      case "add_table": {
        const first = (op.values?.[0] ?? [])
          .map((cell) => cardLine(cell))
          .filter(Boolean)
          .join(" | ");
        items.push({
          kind: "add_table",
          slide: position(op.slideId),
          rows: op.rows,
          columns: op.columns,
          ...(first ? { first: capped(first, MAX_TITLE_CHARACTERS) } : {}),
        });
        break;
      }
      case "add_text_box":
        items.push({
          kind: "add_text_box",
          slide: position(op.slideId),
          new: quoted(op.text),
        });
        break;
      case "set_notes": {
        // Every paragraph written counts, an empty one between two others too.
        const paragraphs = op.paragraphs.some((text) => text.trim())
          ? op.paragraphs.length
          : 0;
        items.push({
          kind: "notes",
          slide: position(op.slideId),
          ...quotedChange(op.old, op.paragraphs.join("\n")),
          ...(paragraphs > 0 ? { paragraphs } : {}),
        });
        break;
      }
      case "hide_slide":
      case "unhide_slide":
        items.push({
          kind: "hidden",
          slide: position(op.slideId),
          hidden: op.op === "hide_slide",
        });
        break;
      case "set_chart_data":
        items.push(...chartItems(op, position(op.slideId)));
        break;
      default: {
        const on = {
          slide: position(op.slideId),
          shape: shapeLabel(op.shape),
        };
        switch (op.op) {
          case "replace_text":
            items.push({
              kind: "text",
              ...on,
              ...quotedChange(op.old, op.text),
            });
            break;
          case "set_paragraph":
            if (op.removal)
              items.push({
                kind: "remove_paragraph",
                ...on,
                old: op.removal.text.trim() ? quoted(op.removal.text) : "",
              });
            else if (!op.rewrite)
              items.push({
                kind: "level",
                ...on,
                old: quoted(op.old),
                level: op.level ?? 0,
              });
            else
              items.push({
                kind: "paragraph",
                ...on,
                ...quotedChange(op.old, op.text),
                ...(op.level !== null ? { level: op.level } : {}),
              });
            break;
          case "fill_placeholder":
            items.push({ kind: "fill", ...on, new: quoted(op.text) });
            break;
          case "edit_table":
            for (const cell of op.cells)
              items.push({
                kind: "cell",
                ...on,
                ...cellSpans(op.shape, cell.row, cell.column),
                ...quotedChange(cell.old, cell.text),
              });
            break;
          case "set_format":
            items.push({
              kind: "format",
              ...on,
              ...(op.scope !== "shape" ? { old: quoted(op.old) } : {}),
              font: op.font,
              ...(op.alignment !== null ? { alignment: op.alignment } : {}),
            });
            break;
          case "set_alt_text": {
            const said = op.description !== null ? op.description : op.title;
            items.push({
              kind: "alt_text",
              ...on,
              ...(said ? { new: quoted(said) } : {}),
              ...(op.decorative !== null ? { decorative: op.decorative } : {}),
            });
            break;
          }
          case "set_link":
            items.push({
              kind: "link",
              ...on,
              ...(op.range ? { old: quoted(op.range.old) } : {}),
              new:
                op.address === null
                  ? null
                  : capped(op.address.replace(/^mailto:/i, ""), 120),
            });
            break;
          case "reorder_paragraphs":
            items.push({
              kind: "reorder",
              ...on,
              texts: op.texts
                .slice(0, MAX_LISTED_TEXTS)
                .map((text) => firstWords(text) || "–"),
            });
            break;
          case "delete_shape":
            items.push({ kind: "delete_shape", ...on });
            break;
          case "set_z_order":
            items.push({ kind: "z_order", ...on, position: op.position });
            break;
          case "place_shape":
            items.push({
              kind: "place",
              ...on,
              moves: "left" in op.write || "top" in op.write,
              sizes: "width" in op.write || "height" in op.write,
              ...(op.rotation !== null ? { rotation: op.rotation } : {}),
            });
            break;
          case "edit_table_structure":
            items.push({
              kind: "table",
              ...on,
              action: op.action,
              index: op.index,
              count: op.count,
              end:
                op.index >=
                (op.action === "add_rows" ? op.before.rows : op.before.columns),
              ...(op.area ? { area: op.area } : {}),
            });
            break;
        }
      }
    }
  }
}

/** How many changes an item stands for: a run of moved slides or new slides counts each. */
const changesIn = (item: CardItem) =>
  item.kind === "move" || item.kind === "new_slides" || item.kind === "more"
    ? item.count
    : 1;

/**
 * The receipt's items within `maxBytes` of JSON, with one "more" item counting the rest: a client
 * tool's result stays far within the server's bound (1 MiB), whatever the change.
 */
export function boundedCardItems(
  items: readonly CardItem[],
  maxBytes = MAX_RECEIPT_ITEMS_BYTES,
): CardItem[] {
  let bytes = 0;
  const kept: CardItem[] = [];
  for (const item of items) {
    bytes += JSON.stringify(item).length + 1;
    if (bytes > maxBytes) break;
    kept.push(item);
  }
  if (kept.length === items.length) return kept;
  const rest = items
    .slice(kept.length)
    .reduce((n, item) => n + changesIn(item), 0);
  return [...kept, { kind: "more", slide: null, count: rest }];
}

/** How many changes the items show: a cell, a value, a slide moved or made each count. */
export function cardChangeCount(items: readonly CardItem[]): number {
  return items.reduce((n, item) => n + changesIn(item), 0);
}

/** How many slides the items change: existing ones by position, new ones each. */
export function cardSlideCount(items: readonly CardItem[]): number {
  const existing = new Set<number>();
  let made = 0;
  for (const item of items) {
    if (item.kind === "move")
      for (let k = 0; k < item.count; k++) existing.add(item.from + k);
    else if (item.kind === "new_slides") made += item.count;
    else if (item.kind === "more") continue;
    else if (item.slide === null) continue;
    else if (item.kind === "unknown") {
      if (item.slide !== null) existing.add(item.slide);
    } else if (item.kind === "duplicate") made += 1;
    else existing.add(item.slide);
  }
  return existing.size + made;
}

/** One slide's items, each shape's together in the order they first come. */
export interface CardGroup {
  /** Null for the deck's order and its new slides, and on the result card for slides that went. */
  slide: number | null;
  entries: CardEntry[];
}

/** One shape's items under its label; `nth` of `of` where shapes on the slide share a label. */
export interface CardEntry {
  shape: ShapeLabel | null;
  items: CardItem[];
  nth?: number;
  of?: number;
}

const labelKey = (shape: ShapeLabel | null) =>
  shape ? `${shape.kind}|${shape.text ?? ""}` : "";

/** The shape an item is on: by its id where the receipt has one, else by its label. */
const entryKey = (item: CardItem) =>
  "shape" in item
    ? item.ref !== undefined
      ? `ref:${item.ref}`
      : `label:${labelKey(item.shape)}`
    : "";

/**
 * The items by slide: the deck's own first, then slide by slide in order. Each shape's items stay
 * together under its label, and two shapes with the same label stay apart, numbered as the items
 * say (`numberAlike`). `slideOf` numbers the slides; the result card numbers them as they are
 * after the change, and puts a slide that went with the deck's items.
 */
export function cardGroups(
  items: readonly CardItem[],
  slideOf: (item: CardItem) => number | null = (item) => item.slide,
): CardGroup[] {
  const groups = new Map<number | null, CardGroup & { keys: string[] }>();
  for (const item of items) {
    const slide = slideOf(item);
    let group = groups.get(slide);
    if (!group) {
      group = { slide, entries: [], keys: [] };
      groups.set(slide, group);
    }
    const shape = "shape" in item ? item.shape : null;
    const key = entryKey(item);
    const at = group.keys.indexOf(key);
    if (at >= 0) group.entries[at].items.push(item);
    else {
      group.keys.push(key);
      group.entries.push({
        shape,
        items: [item],
        ...(item.of ? { nth: item.nth ?? 1, of: item.of } : {}),
      });
    }
  }
  return [...groups.values()]
    .map(({ slide, entries }) => ({ slide, entries: inReadingOrder(entries) }))
    .sort((a, b) =>
      a.slide === null ? -1 : b.slide === null ? 1 : a.slide - b.slide,
    );
}

/**
 * Shapes named alike in their order on the slide ("(1 of 2)" before "(2 of 2)"), where the first of
 * them comes; the other entries keep the order of the change.
 */
function inReadingOrder(entries: CardEntry[]): CardEntry[] {
  const alike = new Map<string, CardEntry[]>();
  for (const entry of entries)
    if (entry.of && entry.shape) {
      const key = labelKey(entry.shape);
      alike.set(key, [...(alike.get(key) ?? []), entry]);
    }
  const placed = new Set<string>();
  return entries.flatMap((entry) => {
    if (!entry.of || !entry.shape) return [entry];
    const key = labelKey(entry.shape);
    if (placed.has(key)) return [];
    placed.add(key);
    return [...(alike.get(key) ?? [])].sort(
      (a, b) => (a.nth ?? 0) - (b.nth ?? 0),
    );
  });
}

/**
 * Numbers the shapes a receipt names alike where it does not say: a receipt from before the pane
 * numbered them by their place on the slide. Counted over all of the receipt's items, not one
 * card's part, so the approval card, the made and the open changes number a shape alike.
 */
export function numberAlike(items: readonly CardItem[]): CardItem[] {
  const refs = new Map<string, string[]>();
  for (const item of items)
    if ("shape" in item && item.ref !== undefined && !item.of) {
      const key = `${item.slide}|${labelKey(item.shape)}`;
      const seen = refs.get(key) ?? [];
      if (!seen.includes(item.ref)) seen.push(item.ref);
      refs.set(key, seen);
    }
  return items.map((item) => {
    if (!("shape" in item) || item.ref === undefined || item.of) return item;
    const seen = refs.get(`${item.slide}|${labelKey(item.shape)}`) ?? [];
    return seen.length > 1
      ? { ...item, nth: seen.indexOf(item.ref) + 1, of: seen.length }
      : item;
  });
}
