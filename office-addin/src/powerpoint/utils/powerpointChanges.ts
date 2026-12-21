import { decodeDeckText } from "./powerpointDeckText";
import { powerpointLimit } from "./powerpointLimits";
import { TOP_INDENT_LEVEL } from "./powerpointShapeRead";
import {
  MAX_FLAG_PROPOSED_CHARACTERS,
  MAX_FLAG_REASON_CHARACTERS,
  MAX_POWERPOINT_FLAGS,
  POWERPOINT_FLAG_TARGETS,
} from "./powerpointWriteGuard";

import type { PowerPointFlagInput } from "./powerpointWriteGuard";

/**
 * The operations of `powerpoint_submit_changes`, frozen once released: the configuration
 * package's schema lists the same `op` values.
 */
export const POWERPOINT_CHANGE_OPS = [
  "replace_text",
  "set_paragraph",
  "fill_placeholder",
  "place_shape",
  "edit_table",
  "add_slide",
  "insert_slides",
  "replace_slide",
  "delete_slide",
  "move_slide",
  "change_layout",
  "set_format",
  "set_alt_text",
  "set_link",
  "edit_table_structure",
  "add_table",
  "add_text_box",
  "delete_shape",
  "set_z_order",
  "duplicate_slide",
  "reorder_paragraphs",
  "set_notes",
  "set_chart_data",
  "hide_slide",
  "unhide_slide",
  "apply_master",
] as const;
export type PowerPointChangeOp = (typeof POWERPOINT_CHANGE_OPS)[number];

/** The kinds of change a receipt reports; the package's facet decides which ask every time. */
export const POWERPOINT_CHANGE_ACTIONS = {
  change: "powerpoint.change_slides",
  delete: "powerpoint.delete_slides",
  replace: "powerpoint.replace_slides",
  master: "powerpoint.apply_master",
} as const;

/** The backend keeps no more validation issues of one call (MAX_VALIDATION_ISSUES). */
export const MAX_POWERPOINT_ISSUES = 16;
const MAX_INTENT_CHARACTERS = 300;

export const START = "start";
export const END = "end";

const X_PLACES = ["left", "center", "right", "before", "after"] as const;
const Y_PLACES = ["top", "middle", "bottom", "above", "below"] as const;
export const ALIGNMENTS = ["left", "center", "right", "justify"] as const;
export type PowerPointAlignment = (typeof ALIGNMENTS)[number];
/** Indent levels on the reads' scale; PowerPoint has nine. */
const MAX_INDENT_LEVEL = TOP_INDENT_LEVEL + 8;
const MAX_FONT_SIZE_PT = 400;
const MAX_FONT_NAME_CHARACTERS = 64;
const COLOR = /^#[0-9A-Fa-f]{6}$/;
export const Z_ORDERS = ["front", "back", "forward", "backward"] as const;
export type PowerPointZOrder = (typeof Z_ORDERS)[number];
export const TABLE_ACTIONS = [
  "add_rows",
  "add_columns",
  "delete_rows",
  "delete_columns",
  "merge_cells",
  "split_cell",
] as const;
export type PowerPointTableAction = (typeof TABLE_ACTIONS)[number];
export const MAX_TABLE_ROWS = 50;
export const MAX_TABLE_COLUMNS = 20;
const MAX_ALT_TITLE_CHARACTERS = 255;
const MAX_ALT_DESCRIPTION_CHARACTERS = 4000;
const MAX_ADDRESS_CHARACTERS = 2048;
const MAX_TIP_CHARACTERS = 255;
/** Web and mail links only: a file or script address could run something on a click. */
const ADDRESS = /^(https?:\/\/[^\s]+|mailto:[^\s]+)$/i;
/** As far as the reads show a chart. */
export const MAX_CHART_SERIES = 20;
export const MAX_CHART_POINTS = 200;
const MAX_CHART_TEXT_CHARACTERS = 255;
const MAX_CHART_LABELS = 50;

/** Operations PowerPoint takes only through a copy of the slide that replaces it. */
export const ROUND_TRIP_OPS = [
  "set_notes",
  "set_chart_data",
  "hide_slide",
  "unhide_slide",
] as const;
export type RoundTripOp = (typeof ROUND_TRIP_OPS)[number];
export const isRoundTripOp = (op: string): op is RoundTripOp =>
  (ROUND_TRIP_OPS as readonly string[]).includes(op);

export interface PowerPointCellChange {
  row: number;
  column: number;
  old: string;
  text: string;
}

export interface PowerPointFill {
  key: string;
  paragraphs: string[];
}

export interface PowerPointSeriesChange {
  /** From 0, in the order the reads list the series. */
  index: number;
  /** null keeps it. */
  name: string | null;
  /** One per category; null keeps them. */
  values: (number | null)[] | null;
}

export interface PowerPointNewSeries {
  name: string;
  values: (number | null)[];
}

/**
 * The chart as the read showed it, for every part a set_chart_data rewrites: the pane compares it
 * with the chart as it is now and refuses the change where they differ (compare and swap), as
 * set_notes does with its old notes.
 */
export interface PowerPointChartOld {
  /** The chart title as read ("" for none); given where the change sets the title. */
  title: string | null;
  /** The axis titles as read ("" for none); given where the change sets them. */
  categoryAxisTitle: string | null;
  valueAxisTitle: string | null;
  /** The category labels as read (dates as YYYY-MM-DD); given where categories or values change. */
  categories: string[] | null;
  /** Each series the change touches, by index: its name as read, and its values where they change. */
  series: { index: number; name: string; values: (number | null)[] | null }[];
}

/** apply_master: which layout of the file's master a slide of the deck goes on. */
export interface PowerPointMasterSlide {
  slideId: string;
  /** The layout's name in the file, or its sldLayoutId as a refusal listed it. */
  layout: string;
}

export interface PowerPointLabelChange {
  series: number;
  point: number;
  /** "" gives the label back to the chart. */
  text: string;
}

export type PowerPointChange =
  | {
      op: "replace_text";
      slideId: string;
      shapeId: string;
      find: string;
      replace: string;
      occurrence: number | null;
    }
  | {
      op: "set_paragraph";
      slideId: string;
      shapeId: string;
      paragraph: number;
      old: string;
      text: string;
      /** The paragraph's new indent level; null keeps it. */
      level: number | null;
    }
  | {
      op: "fill_placeholder";
      slideId: string;
      shapeId: string;
      paragraphs: string[];
    }
  | {
      op: "place_shape";
      slideId: string;
      shapeId: string;
      left: number | null;
      top: number | null;
      width: number | null;
      height: number | null;
      relativeTo: string | null;
      x: (typeof X_PLACES)[number] | null;
      y: (typeof Y_PLACES)[number] | null;
      gap: number | null;
      /** Degrees clockwise; null keeps the rotation. */
      rotation: number | null;
    }
  | {
      op: "edit_table";
      slideId: string;
      shapeId: string;
      cells: PowerPointCellChange[];
    }
  | {
      op: "add_slide";
      layoutId: string;
      afterSlideId: string;
      fill: PowerPointFill[];
    }
  | {
      op: "insert_slides";
      fileId: string;
      afterSlideId: string;
      /** null: each slide keeps its own layout, mapped onto the deck's. */
      applyLayoutId: string | null;
    }
  | {
      op: "replace_slide";
      slideId: string;
      fileId: string;
      applyLayoutId: string | null;
    }
  | { op: "delete_slide"; slideId: string }
  | { op: "move_slide"; slideId: string; afterSlideId: string }
  | { op: "change_layout"; slideId: string; layoutId: string }
  | {
      op: "set_format";
      slideId: string;
      shapeId: string;
      /** One paragraph; null with find null formats the whole text. */
      paragraph: number | null;
      /** A phrase inside one paragraph, with occurrence as in replace_text. */
      find: string | null;
      occurrence: number | null;
      font: string | null;
      size: number | null;
      color: string | null;
      bold: boolean | null;
      italic: boolean | null;
      underline: boolean | null;
      alignment: PowerPointAlignment | null;
    }
  | {
      op: "set_alt_text";
      slideId: string;
      shapeId: string;
      /** "" clears it; null keeps it. */
      title: string | null;
      description: string | null;
      decorative: boolean | null;
    }
  | {
      op: "set_link";
      slideId: string;
      shapeId: string;
      /** The linked phrase, with occurrence as in replace_text; null links the whole shape. */
      find: string | null;
      occurrence: number | null;
      /** null removes the phrase's links. */
      address: string | null;
      screenTip: string | null;
    }
  | {
      op: "edit_table_structure";
      slideId: string;
      shapeId: string;
      action: PowerPointTableAction;
      /** add_*: where the new rows or columns go (null: at the end); delete_*: the first to go. */
      index: number | null;
      count: number | null;
      /** merge_cells and split_cell: the area's or the cell's top-left. */
      row: number | null;
      column: number | null;
      rowCount: number | null;
      columnCount: number | null;
      /** add_*: one list of cell texts per new row or column. */
      values: string[][] | null;
    }
  | {
      op: "add_table";
      slideId: string;
      rows: number;
      columns: number;
      values: string[][] | null;
      left: number | null;
      top: number | null;
      width: number | null;
      height: number | null;
    }
  | {
      op: "add_text_box";
      slideId: string;
      paragraphs: string[];
      left: number | null;
      top: number | null;
      width: number | null;
      height: number | null;
    }
  | { op: "delete_shape"; slideId: string; shapeId: string }
  | {
      op: "set_z_order";
      slideId: string;
      shapeId: string;
      position: PowerPointZOrder;
    }
  | {
      op: "duplicate_slide";
      slideId: string;
      /** null: right after the slide it copies. */
      afterSlideId: string | null;
    }
  | {
      op: "reorder_paragraphs";
      slideId: string;
      shapeId: string;
      /** The paragraphs' 0-based indices as read, in their new order. */
      order: number[];
    }
  | {
      op: "set_notes";
      slideId: string;
      /** The notes as the read gave them; "" for none. */
      old: string;
      /** The whole new notes; [] removes them. */
      paragraphs: string[];
    }
  | {
      op: "set_chart_data";
      slideId: string;
      shapeId: string;
      /** "" removes the title; null keeps it. */
      title: string | null;
      categoryAxisTitle: string | null;
      valueAxisTitle: string | null;
      /** The whole new category list; null keeps it. */
      categories: string[] | null;
      series: PowerPointSeriesChange[] | null;
      addSeries: PowerPointNewSeries[] | null;
      dataLabels: PowerPointLabelChange[] | null;
      /** The chart as read, for every part the change rewrites. */
      old: PowerPointChartOld;
    }
  | { op: "hide_slide"; slideId: string }
  | { op: "unhide_slide"; slideId: string }
  | {
      op: "apply_master";
      /** A PPTX or POTX of this chat whose slide master the presentation takes. */
      fileId: string;
      /** null: every slide goes on the file's layout of the same role. */
      slides: PowerPointMasterSlide[] | null;
    };

export type PowerPointChangeCode =
  | "unknown_field"
  | "invalid"
  | "too_many_changes"
  | "line_break"
  | "conflict"
  | "spans_paragraphs"
  | "box_off_slide"
  | "in_group"
  | "rotated"
  | "not_resizable"
  | "other_master"
  | "same_layout"
  | "not_text"
  | "takes_no_text"
  | "cell_merged"
  | "cell_has_lines"
  | "empty_paragraph"
  | "past_read_cut"
  | "last_slide"
  | "file_not_pptx"
  | "file_too_large"
  | "too_many_slides"
  | "slide_size_differs"
  | "aspect_differs"
  | "master_alone"
  | "master_unclear"
  | "layout_unclear"
  | "unsupported_text"
  | "text_too_long"
  | "slide_not_found"
  | "shape_not_found"
  | "layout_not_found"
  | "placeholder_not_found"
  | "text_not_found"
  | "text_ambiguous"
  | "paragraph_mismatch"
  | "notes_mismatch"
  /** A chart's data changed since the read the change was computed from. */
  | "chart_mismatch"
  | "paragraph_out_of_range"
  | "cell_mismatch"
  | "cell_out_of_range"
  | "not_empty"
  | "file_not_found"
  | "inclusion_off"
  | "host_cannot_write"
  | "presentation_unreadable"
  /** Every change of the call is a flag: nothing was staged. */
  | "not_writable";

export interface PowerPointChangeIssue {
  path: string;
  code: PowerPointChangeCode;
  message: string;
}

export type PowerPointRecovery =
  | "repair_arguments"
  | "read_current_context"
  | "cannot_continue";

const READ_CODES: ReadonlySet<PowerPointChangeCode> = new Set([
  "slide_not_found",
  "shape_not_found",
  "layout_not_found",
  "placeholder_not_found",
  "text_not_found",
  "text_ambiguous",
  "paragraph_mismatch",
  "notes_mismatch",
  "chart_mismatch",
  "paragraph_out_of_range",
  "cell_mismatch",
  "cell_out_of_range",
  "not_empty",
  "file_not_found",
]);

const TERMINAL_CODES: ReadonlySet<PowerPointChangeCode> = new Set([
  "inclusion_off",
  "host_cannot_write",
  "presentation_unreadable",
]);

/** One recovery per rejected call: terminal beats a read, a read beats a repair. */
export function powerpointRecovery(issues: readonly PowerPointChangeIssue[]): {
  terminal: boolean;
  recovery: PowerPointRecovery;
} {
  if (issues.some((issue) => TERMINAL_CODES.has(issue.code)))
    return { terminal: true, recovery: "cannot_continue" };
  if (issues.some((issue) => READ_CODES.has(issue.code)))
    return { terminal: false, recovery: "read_current_context" };
  return { terminal: false, recovery: "repair_arguments" };
}

export interface ParsedPowerPointChanges {
  intent: string;
  changes: PowerPointChange[];
  flags: PowerPointFlagInput[];
  /**
   * The conversation's language as the model names it (a BCP 47 tag such as "de" or "en-GB"),
   * which the card shows the change's own text in; null where the call gives none.
   */
  language: string | null;
}

export type PowerPointParseResult =
  | ({ ok: true } & ParsedPowerPointChanges)
  | { ok: false; issues: PowerPointChangeIssue[] };

type FieldKind =
  | "id"
  | "idOrNull"
  | "newText"
  | "find"
  | "findOrNull"
  | "old"
  | "index"
  | "indexOrNull"
  | "occurrence"
  | "levelOrNull"
  | "pointsOrNull"
  | "sizeOrNull"
  | "fontOrNull"
  | "colorOrNull"
  | "boolOrNull"
  | "alignOrNull"
  | "altTitleOrNull"
  | "altDescriptionOrNull"
  | "addressOrNull"
  | "tipOrNull"
  | "xOrNull"
  | "yOrNull"
  | "paragraphs"
  | "cells"
  | "fill"
  | "tableAction"
  | "countOrNull"
  | "tableRows"
  | "tableColumns"
  | "valuesOrNull"
  | "degreesOrNull"
  | "zOrder"
  | "order"
  | "chartTextOrNull"
  | "categoriesOrNull"
  | "seriesChangesOrNull"
  | "newSeriesOrNull"
  | "labelsOrNull"
  | "chartOld"
  | "masterSlidesOrNull";

const NULLABLE: ReadonlySet<FieldKind> = new Set([
  "idOrNull",
  "findOrNull",
  "indexOrNull",
  "occurrence",
  "levelOrNull",
  "pointsOrNull",
  "sizeOrNull",
  "fontOrNull",
  "colorOrNull",
  "boolOrNull",
  "alignOrNull",
  "altTitleOrNull",
  "altDescriptionOrNull",
  "addressOrNull",
  "tipOrNull",
  "countOrNull",
  "valuesOrNull",
  "degreesOrNull",
  "xOrNull",
  "yOrNull",
  "chartTextOrNull",
  "categoriesOrNull",
  "seriesChangesOrNull",
  "newSeriesOrNull",
  "labelsOrNull",
  "masterSlidesOrNull",
]);

const FIELDS: Record<PowerPointChangeOp, Record<string, FieldKind>> = {
  replace_text: {
    slideId: "id",
    shapeId: "id",
    find: "find",
    replace: "newText",
    occurrence: "occurrence",
  },
  set_paragraph: {
    slideId: "id",
    shapeId: "id",
    paragraph: "index",
    old: "old",
    text: "newText",
    level: "levelOrNull",
  },
  fill_placeholder: { slideId: "id", shapeId: "id", paragraphs: "paragraphs" },
  place_shape: {
    slideId: "id",
    shapeId: "id",
    left: "pointsOrNull",
    top: "pointsOrNull",
    width: "pointsOrNull",
    height: "pointsOrNull",
    relativeTo: "idOrNull",
    x: "xOrNull",
    y: "yOrNull",
    gap: "pointsOrNull",
    rotation: "degreesOrNull",
  },
  edit_table: { slideId: "id", shapeId: "id", cells: "cells" },
  add_slide: { layoutId: "id", afterSlideId: "id", fill: "fill" },
  insert_slides: {
    fileId: "id",
    afterSlideId: "id",
    applyLayoutId: "idOrNull",
  },
  replace_slide: { slideId: "id", fileId: "id", applyLayoutId: "idOrNull" },
  delete_slide: { slideId: "id" },
  move_slide: { slideId: "id", afterSlideId: "id" },
  change_layout: { slideId: "id", layoutId: "id" },
  set_format: {
    slideId: "id",
    shapeId: "id",
    paragraph: "indexOrNull",
    find: "findOrNull",
    occurrence: "occurrence",
    font: "fontOrNull",
    size: "sizeOrNull",
    color: "colorOrNull",
    bold: "boolOrNull",
    italic: "boolOrNull",
    underline: "boolOrNull",
    alignment: "alignOrNull",
  },
  set_alt_text: {
    slideId: "id",
    shapeId: "id",
    title: "altTitleOrNull",
    description: "altDescriptionOrNull",
    decorative: "boolOrNull",
  },
  set_link: {
    slideId: "id",
    shapeId: "id",
    find: "findOrNull",
    occurrence: "occurrence",
    address: "addressOrNull",
    screenTip: "tipOrNull",
  },
  edit_table_structure: {
    slideId: "id",
    shapeId: "id",
    action: "tableAction",
    index: "indexOrNull",
    count: "countOrNull",
    row: "indexOrNull",
    column: "indexOrNull",
    rowCount: "countOrNull",
    columnCount: "countOrNull",
    values: "valuesOrNull",
  },
  add_table: {
    slideId: "id",
    rows: "tableRows",
    columns: "tableColumns",
    values: "valuesOrNull",
    left: "pointsOrNull",
    top: "pointsOrNull",
    width: "pointsOrNull",
    height: "pointsOrNull",
  },
  add_text_box: {
    slideId: "id",
    paragraphs: "paragraphs",
    left: "pointsOrNull",
    top: "pointsOrNull",
    width: "pointsOrNull",
    height: "pointsOrNull",
  },
  delete_shape: { slideId: "id", shapeId: "id" },
  set_z_order: { slideId: "id", shapeId: "id", position: "zOrder" },
  duplicate_slide: { slideId: "id", afterSlideId: "idOrNull" },
  reorder_paragraphs: { slideId: "id", shapeId: "id", order: "order" },
  set_notes: { slideId: "id", old: "old", paragraphs: "paragraphs" },
  set_chart_data: {
    slideId: "id",
    shapeId: "id",
    title: "chartTextOrNull",
    categoryAxisTitle: "chartTextOrNull",
    valueAxisTitle: "chartTextOrNull",
    categories: "categoriesOrNull",
    series: "seriesChangesOrNull",
    addSeries: "newSeriesOrNull",
    dataLabels: "labelsOrNull",
    old: "chartOld",
  },
  hide_slide: { slideId: "id" },
  unhide_slide: { slideId: "id" },
  apply_master: { fileId: "id", slides: "masterSlidesOrNull" },
};

const LINE_BREAK = /[\r\n\v\u2028\u2029]/;

const object = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

class Issues {
  readonly list: PowerPointChangeIssue[] = [];
  add(path: string, code: PowerPointChangeCode, message: string) {
    if (this.list.length < MAX_POWERPOINT_ISSUES)
      this.list.push({ path, code, message });
  }
  unknownFields(
    value: Record<string, unknown>,
    allowed: readonly string[],
    path: string,
  ) {
    for (const key of Object.keys(value))
      if (!allowed.includes(key))
        this.add(
          `${path}/${key}`,
          "unknown_field",
          `${key} is not a field here; leave it out.`,
        );
  }
}

const DECK_LINE_BREAK = "<br> in powerpoint_read_deck shows one";

/**
 * A table cell's text: paragraphs go with \n, or with <br> as powerpoint_read_deck shows a cell's
 * paragraphs; no other breaks.
 */
function cellText(
  value: unknown,
  path: string,
  issues: Issues,
): string | undefined {
  if (typeof value !== "string") {
    issues.add(path, "invalid", "Cell text must be a string.");
    return undefined;
  }
  // Text copied from the deck read loses its escapes, and its <br> separates paragraphs.
  const text = decodeDeckText(value, "\n").text;
  if (/[\r\v\u2028\u2029]/.test(text)) {
    issues.add(
      path,
      "line_break",
      "Separate a cell's paragraphs with \\n only.",
    );
    return undefined;
  }
  return text;
}

function newText(
  value: unknown,
  path: string,
  issues: Issues,
  what = "New text",
): string | undefined {
  if (typeof value !== "string") {
    issues.add(path, "invalid", `${what} must be a string.`);
    return undefined;
  }
  // Text copied from the deck read loses its escapes.
  const decoded = decodeDeckText(value);
  if (decoded.breaks > 0) {
    issues.add(
      path,
      "line_break",
      `${what} must not contain line breaks (${DECK_LINE_BREAK}). Change one paragraph at a time.`,
    );
    return undefined;
  }
  const text = decoded.text;
  if (LINE_BREAK.test(text)) {
    issues.add(
      path,
      "line_break",
      `${what} must not contain line breaks. Change one paragraph at a time.`,
    );
    return undefined;
  }
  return text;
}

function paragraphs(
  value: unknown,
  path: string,
  issues: Issues,
): string[] | undefined {
  if (!Array.isArray(value)) {
    issues.add(path, "invalid", "paragraphs must be a list of strings.");
    return undefined;
  }
  const out = value.map((item, i) =>
    newText(item, `${path}/${i}`, issues, "Each paragraph"),
  );
  return out.every((item) => item !== undefined) ? out : undefined;
}

function chartText(
  value: unknown,
  path: string,
  issues: Issues,
): string | undefined {
  const text = newText(value, path, issues, "Chart text");
  if (text !== undefined && text.length > MAX_CHART_TEXT_CHARACTERS) {
    issues.add(
      path,
      "invalid",
      `Chart text has at most ${MAX_CHART_TEXT_CHARACTERS} characters.`,
    );
    return undefined;
  }
  return text;
}

function chartValues(
  value: unknown,
  path: string,
  issues: Issues,
): (number | null)[] | undefined {
  if (
    Array.isArray(value) &&
    value.length >= 1 &&
    value.length <= MAX_CHART_POINTS &&
    value.every(
      (item) =>
        item === null || (typeof item === "number" && Number.isFinite(item)),
    )
  )
    return value as (number | null)[];
  issues.add(
    path,
    "invalid",
    `Give 1 to ${MAX_CHART_POINTS} values, numbers or null for a point without a value, one per category.`,
  );
  return undefined;
}

function field(
  kind: FieldKind,
  value: unknown,
  path: string,
  issues: Issues,
): unknown {
  if (value === null && NULLABLE.has(kind)) return null;
  switch (kind) {
    case "id":
    case "idOrNull":
      if (typeof value === "string" && value.length > 0) return value;
      issues.add(
        path,
        "invalid",
        "Give an id exactly as the PowerPoint reads returned it.",
      );
      return undefined;
    case "newText":
      return newText(value, path, issues);
    case "find":
    case "findOrNull":
      if (value === "") {
        issues.add(path, "invalid", "find must not be empty.");
        return undefined;
      }
      // Kept as given: the shape's text is matched as it is first, then as the deck read shows it.
      if (typeof value === "string" && !LINE_BREAK.test(value)) return value;
      return newText(value, path, issues, "find");
    case "old":
      if (typeof value === "string") return value;
      issues.add(path, "invalid", "old must be a string.");
      return undefined;
    case "index":
    case "indexOrNull":
    case "occurrence": {
      const min = kind === "occurrence" ? 1 : 0;
      if (typeof value === "number" && Number.isInteger(value) && value >= min)
        return value;
      issues.add(path, "invalid", `Give an integer from ${min}.`);
      return undefined;
    }
    case "levelOrNull":
      if (
        typeof value === "number" &&
        Number.isInteger(value) &&
        value >= TOP_INDENT_LEVEL &&
        value <= MAX_INDENT_LEVEL
      )
        return value;
      issues.add(
        path,
        "invalid",
        `Give an indent level from ${TOP_INDENT_LEVEL} (the top) to ${MAX_INDENT_LEVEL} on the reads' scale, or null.`,
      );
      return undefined;
    case "sizeOrNull":
      if (
        typeof value === "number" &&
        Number.isFinite(value) &&
        value >= 1 &&
        value <= MAX_FONT_SIZE_PT
      )
        return value;
      issues.add(
        path,
        "invalid",
        `Give a font size from 1 to ${MAX_FONT_SIZE_PT} points, or null.`,
      );
      return undefined;
    case "fontOrNull":
      if (
        typeof value === "string" &&
        value.trim().length > 0 &&
        value.length <= MAX_FONT_NAME_CHARACTERS
      )
        return value.trim();
      issues.add(path, "invalid", "Give a font name, or null.");
      return undefined;
    case "colorOrNull":
      if (typeof value === "string" && COLOR.test(value))
        return value.toUpperCase();
      issues.add(path, "invalid", 'Give a colour as "#RRGGBB", or null.');
      return undefined;
    case "boolOrNull":
      if (typeof value === "boolean") return value;
      issues.add(path, "invalid", "Give true, false or null.");
      return undefined;
    case "altTitleOrNull":
    case "altDescriptionOrNull":
    case "tipOrNull": {
      const max =
        kind === "altTitleOrNull"
          ? MAX_ALT_TITLE_CHARACTERS
          : kind === "tipOrNull"
            ? MAX_TIP_CHARACTERS
            : MAX_ALT_DESCRIPTION_CHARACTERS;
      if (typeof value === "string" && value.length <= max) return value;
      issues.add(
        path,
        "invalid",
        `Give text of at most ${max} characters, or null.`,
      );
      return undefined;
    }
    case "addressOrNull":
      if (
        typeof value === "string" &&
        value.length <= MAX_ADDRESS_CHARACTERS &&
        ADDRESS.test(value)
      )
        return value;
      issues.add(
        path,
        "invalid",
        "Give a web address (https://…) or an e-mail address (mailto:…), or null to remove the link.",
      );
      return undefined;
    case "alignOrNull":
      if (
        typeof value === "string" &&
        (ALIGNMENTS as readonly string[]).includes(value)
      )
        return value;
      issues.add(
        path,
        "invalid",
        `Give one of ${ALIGNMENTS.join(", ")}, or null.`,
      );
      return undefined;
    case "pointsOrNull":
      if (typeof value === "number" && Number.isFinite(value)) return value;
      issues.add(path, "invalid", "Give a number of points, or null.");
      return undefined;
    case "xOrNull":
    case "yOrNull": {
      const allowed: readonly string[] =
        kind === "xOrNull" ? X_PLACES : Y_PLACES;
      if (typeof value === "string" && allowed.includes(value)) return value;
      issues.add(
        path,
        "invalid",
        `Give one of ${allowed.join(", ")}, or null.`,
      );
      return undefined;
    }
    case "paragraphs":
      return paragraphs(value, path, issues);
    case "cells":
      return list(value, path, issues, "cells", (item, itemPath) => {
        issues.unknownFields(item, ["row", "column", "old", "text"], itemPath);
        const cell = {
          row: field("index", item.row, `${itemPath}/row`, issues),
          column: field("index", item.column, `${itemPath}/column`, issues),
          old: field("old", item.old, `${itemPath}/old`, issues),
          text: cellText(item.text, `${itemPath}/text`, issues),
        };
        return Object.values(cell).every((v) => v !== undefined)
          ? (cell as PowerPointCellChange)
          : undefined;
      });
    case "degreesOrNull":
      if (
        typeof value === "number" &&
        Number.isFinite(value) &&
        value > -360 &&
        value < 360
      )
        return value;
      issues.add(
        path,
        "invalid",
        "Give a rotation in degrees above -360 and below 360, or null.",
      );
      return undefined;
    case "order":
      if (
        Array.isArray(value) &&
        value.length > 0 &&
        value.every((item) => Number.isInteger(item) && item >= 0)
      )
        return value;
      issues.add(
        path,
        "invalid",
        "Give the paragraph indices from 0 in their new order.",
      );
      return undefined;
    case "zOrder":
      if (
        typeof value === "string" &&
        (Z_ORDERS as readonly string[]).includes(value)
      )
        return value;
      issues.add(path, "invalid", `Give one of ${Z_ORDERS.join(", ")}.`);
      return undefined;
    case "tableAction":
      if (
        typeof value === "string" &&
        (TABLE_ACTIONS as readonly string[]).includes(value)
      )
        return value;
      issues.add(path, "invalid", `Give one of ${TABLE_ACTIONS.join(", ")}.`);
      return undefined;
    case "countOrNull":
      if (typeof value === "number" && Number.isInteger(value) && value >= 1)
        return value;
      issues.add(path, "invalid", "Give an integer from 1, or null.");
      return undefined;
    case "tableRows":
    case "tableColumns": {
      const max = kind === "tableRows" ? MAX_TABLE_ROWS : MAX_TABLE_COLUMNS;
      if (
        typeof value === "number" &&
        Number.isInteger(value) &&
        value >= 1 &&
        value <= max
      )
        return value;
      issues.add(path, "invalid", `Give an integer from 1 to ${max}.`);
      return undefined;
    }
    case "valuesOrNull": {
      if (!Array.isArray(value)) {
        issues.add(
          path,
          "invalid",
          "values is a list of lists of cell texts, or null.",
        );
        return undefined;
      }
      const rows = value.map((row, i) => {
        if (!Array.isArray(row)) {
          issues.add(
            `${path}/${i}`,
            "invalid",
            "Each entry is a list of cell texts.",
          );
          return undefined;
        }
        const texts = row.map((cell, j) =>
          cellText(cell, `${path}/${i}/${j}`, issues),
        );
        return texts.every((text) => text !== undefined) ? texts : undefined;
      });
      return rows.every((row) => row !== undefined) ? rows : undefined;
    }
    case "chartTextOrNull":
      return chartText(value, path, issues);
    case "categoriesOrNull": {
      if (
        !Array.isArray(value) ||
        value.length === 0 ||
        value.length > MAX_CHART_POINTS
      ) {
        issues.add(
          path,
          "invalid",
          `categories is the whole new list of 1 to ${MAX_CHART_POINTS} category labels, or null.`,
        );
        return undefined;
      }
      const labels = value.map((item, i) =>
        chartText(item, `${path}/${i}`, issues),
      );
      return labels.every((label) => label !== undefined) ? labels : undefined;
    }
    case "seriesChangesOrNull":
      return list(value, path, issues, "series", (item, itemPath) => {
        issues.unknownFields(item, ["index", "name", "values"], itemPath);
        const index = field("index", item.index, `${itemPath}/index`, issues);
        const name =
          item.name === undefined || item.name === null
            ? null
            : chartText(item.name, `${itemPath}/name`, issues);
        const values =
          item.values === undefined || item.values === null
            ? null
            : chartValues(item.values, `${itemPath}/values`, issues);
        if (name === null && values === null)
          issues.add(
            itemPath,
            "invalid",
            "Give the series' new name, its new values, or both.",
          );
        if (typeof index === "number" && index >= MAX_CHART_SERIES)
          issues.add(
            `${itemPath}/index`,
            "invalid",
            `Give a series index the read listed, from 0 to ${MAX_CHART_SERIES - 1}.`,
          );
        return index !== undefined &&
          name !== undefined &&
          values !== undefined &&
          (name !== null || values !== null) &&
          (index as number) < MAX_CHART_SERIES
          ? { index: index as number, name, values }
          : undefined;
      });
    case "newSeriesOrNull":
      return list(value, path, issues, "addSeries", (item, itemPath) => {
        issues.unknownFields(item, ["name", "values"], itemPath);
        const name = chartText(item.name, `${itemPath}/name`, issues);
        const values = chartValues(item.values, `${itemPath}/values`, issues);
        return name !== undefined && values !== undefined
          ? { name, values }
          : undefined;
      });
    case "chartOld": {
      if (!object(value)) {
        issues.add(
          path,
          "invalid",
          "old is the chart as your read shows it: title, categoryAxisTitle, valueAxisTitle, categories and series.",
        );
        return undefined;
      }
      issues.unknownFields(
        value,
        [
          "title",
          "categoryAxisTitle",
          "valueAxisTitle",
          "categories",
          "series",
        ],
        path,
      );
      // Text as the reads show it: escapes undone, <br> a line break (compared with spaces).
      const textOf = (name: string): string | null | undefined => {
        const raw = value[name];
        if (raw === undefined || raw === null) return null;
        if (typeof raw === "string") return decodeDeckText(raw, "\n").text;
        issues.add(
          `${path}/${name}`,
          "invalid",
          `old.${name} is a string or null.`,
        );
        return undefined;
      };
      const title = textOf("title");
      const categoryAxisTitle = textOf("categoryAxisTitle");
      const valueAxisTitle = textOf("valueAxisTitle");
      const categories =
        value.categories === undefined || value.categories === null
          ? null
          : Array.isArray(value.categories) &&
              value.categories.every((label) => typeof label === "string")
            ? value.categories.map((label) => decodeDeckText(label, "\n").text)
            : undefined;
      if (categories === undefined)
        issues.add(
          `${path}/categories`,
          "invalid",
          "old.categories is the list of category labels as read, or null.",
        );
      const series = list(
        value.series ?? [],
        `${path}/series`,
        issues,
        "old.series",
        (item, itemPath) => {
          issues.unknownFields(item, ["index", "name", "values"], itemPath);
          const index = field("index", item.index, `${itemPath}/index`, issues);
          const name =
            typeof item.name === "string"
              ? decodeDeckText(item.name, "\n").text
              : item.name === null
                ? ""
                : undefined;
          if (name === undefined)
            issues.add(
              `${itemPath}/name`,
              "invalid",
              'Give the series\' name as read ("" for none).',
            );
          const values =
            item.values === undefined || item.values === null
              ? null
              : Array.isArray(item.values) &&
                  item.values.every(
                    (v) =>
                      v === null ||
                      (typeof v === "number" && Number.isFinite(v)),
                  )
                ? (item.values as (number | null)[])
                : undefined;
          if (values === undefined)
            issues.add(
              `${itemPath}/values`,
              "invalid",
              "Give the series' values as read, numbers or null, or null where they stay.",
            );
          return index !== undefined &&
            name !== undefined &&
            values !== undefined
            ? { index: index as number, name, values }
            : undefined;
        },
      );
      return title !== undefined &&
        categoryAxisTitle !== undefined &&
        valueAxisTitle !== undefined &&
        categories !== undefined &&
        series !== undefined
        ? { title, categoryAxisTitle, valueAxisTitle, categories, series }
        : undefined;
    }
    case "labelsOrNull": {
      if (Array.isArray(value) && value.length > MAX_CHART_LABELS) {
        issues.add(
          path,
          "invalid",
          `At most ${MAX_CHART_LABELS} data labels per operation.`,
        );
        return undefined;
      }
      return list(value, path, issues, "dataLabels", (item, itemPath) => {
        issues.unknownFields(item, ["series", "point", "text"], itemPath);
        const series = field(
          "index",
          item.series,
          `${itemPath}/series`,
          issues,
        );
        const point = field("index", item.point, `${itemPath}/point`, issues);
        const text = chartText(item.text, `${itemPath}/text`, issues);
        return series !== undefined && point !== undefined && text !== undefined
          ? { series: series as number, point: point as number, text }
          : undefined;
      });
    }
    case "masterSlidesOrNull":
      return list(value, path, issues, "slides", (item, itemPath) => {
        issues.unknownFields(item, ["slideId", "layout"], itemPath);
        const slideId = field(
          "id",
          item.slideId,
          `${itemPath}/slideId`,
          issues,
        );
        const layout =
          typeof item.layout === "string" && item.layout.trim().length > 0
            ? item.layout.trim()
            : undefined;
        if (layout === undefined)
          issues.add(
            `${itemPath}/layout`,
            "invalid",
            "Give the layout's name in the file, or the id a refusal listed for it.",
          );
        return slideId !== undefined && layout !== undefined
          ? { slideId: slideId as string, layout }
          : undefined;
      });
    case "fill":
      return list(value, path, issues, "fill", (item, itemPath) => {
        issues.unknownFields(item, ["key", "paragraphs"], itemPath);
        const key = field("id", item.key, `${itemPath}/key`, issues);
        const texts = paragraphs(
          item.paragraphs,
          `${itemPath}/paragraphs`,
          issues,
        );
        return key !== undefined && texts !== undefined
          ? { key: key as string, paragraphs: texts }
          : undefined;
      });
  }
}

function list<T>(
  value: unknown,
  path: string,
  issues: Issues,
  name: string,
  parse: (item: Record<string, unknown>, path: string) => T | undefined,
): T[] | undefined {
  if (!Array.isArray(value)) {
    issues.add(path, "invalid", `${name} must be a list.`);
    return undefined;
  }
  const out = value.map((item, i) => {
    const itemPath = `${path}/${i}`;
    if (!object(item)) {
      issues.add(itemPath, "invalid", `Each entry of ${name} is an object.`);
      return undefined;
    }
    return parse(item, itemPath);
  });
  return out.every((item) => item !== undefined) ? out : undefined;
}

function parseChange(
  value: unknown,
  path: string,
  issues: Issues,
): PowerPointChange | undefined {
  if (!object(value)) {
    issues.add(path, "invalid", "Each change is an object with an op.");
    return undefined;
  }
  const op = value.op;
  if (
    typeof op !== "string" ||
    !(POWERPOINT_CHANGE_OPS as readonly string[]).includes(op)
  ) {
    issues.add(
      `${path}/op`,
      "invalid",
      `op must be one of ${POWERPOINT_CHANGE_OPS.join(", ")}.`,
    );
    return undefined;
  }
  const fields = FIELDS[op as PowerPointChangeOp];
  issues.unknownFields(value, ["op", ...Object.keys(fields)], path);
  if (
    op === "set_chart_data" &&
    Object.keys(fields).every(
      (name) =>
        name === "slideId" ||
        name === "shapeId" ||
        value[name] === undefined ||
        value[name] === null,
    )
  ) {
    issues.add(
      path,
      "invalid",
      "set_chart_data changes nothing: give at least one of title, categoryAxisTitle, valueAxisTitle, categories, series, addSeries or dataLabels.",
    );
    return undefined;
  }
  const out: Record<string, unknown> = { op };
  let complete = true;
  for (const [name, kind] of Object.entries(fields)) {
    const fieldPath = `${path}/${name}`;
    if (!(name in value) && !NULLABLE.has(kind)) {
      issues.add(fieldPath, "invalid", `${name} is required for ${op}.`);
      complete = false;
      continue;
    }
    const parsed = field(kind, value[name] ?? null, fieldPath, issues);
    if (parsed === undefined) complete = false;
    out[name] = parsed;
  }
  return complete ? (out as PowerPointChange) : undefined;
}

function parseFlags(value: unknown, issues: Issues): PowerPointFlagInput[] {
  if (value === undefined || value === null) return [];
  if (Array.isArray(value) && value.length > MAX_POWERPOINT_FLAGS) {
    issues.add(
      "/flags",
      "too_many_changes",
      `At most ${MAX_POWERPOINT_FLAGS} flags per call.`,
    );
    return [];
  }
  const text = (
    item: unknown,
    path: string,
    max: number,
    allowEmpty: boolean,
  ): string | undefined => {
    if (
      typeof item === "string" &&
      item.length <= max &&
      (allowEmpty || item.trim().length > 0)
    )
      return item;
    issues.add(
      path,
      "invalid",
      `Give ${allowEmpty ? "" : "a non-empty "}text of at most ${max} characters.`,
    );
    return undefined;
  };
  return (
    list(value, "/flags", issues, "flags", (item, path) => {
      issues.unknownFields(
        item,
        ["slideId", "shapeId", "kind", "proposed", "reason"],
        path,
      );
      const slideId = field(
        "idOrNull",
        item.slideId ?? null,
        `${path}/slideId`,
        issues,
      );
      const shapeId = field(
        "idOrNull",
        item.shapeId ?? null,
        `${path}/shapeId`,
        issues,
      );
      if (shapeId && !slideId)
        issues.add(
          `${path}/slideId`,
          "invalid",
          "A flag that names a shape names its slide too.",
        );
      // Named `kind` as in Word's flags.
      const target = item.kind;
      if (
        typeof target !== "string" ||
        !(POWERPOINT_FLAG_TARGETS as readonly string[]).includes(target)
      )
        issues.add(
          `${path}/kind`,
          "invalid",
          `kind must be one of ${POWERPOINT_FLAG_TARGETS.join(", ")}.`,
        );
      const proposed = text(
        item.proposed,
        `${path}/proposed`,
        MAX_FLAG_PROPOSED_CHARACTERS,
        true,
      );
      const reason = text(
        item.reason,
        `${path}/reason`,
        MAX_FLAG_REASON_CHARACTERS,
        false,
      );
      return slideId !== undefined &&
        shapeId !== undefined &&
        proposed !== undefined &&
        reason !== undefined &&
        (POWERPOINT_FLAG_TARGETS as readonly string[]).includes(
          target as string,
        )
        ? {
            slideId: slideId as string | null,
            shapeId: shapeId as string | null,
            target: target as PowerPointFlagInput["target"],
            proposed,
            reason: reason.trim(),
          }
        : undefined;
    }) ?? []
  );
}

/**
 * The arguments as the schema gives them, with what the schema cannot say: the deployment's
 * operations per call, integer ranges, a non-empty `find`, no line breaks in new text, and no
 * fields it does not know. The backend removes `more_changes`; it is accepted here as well. A
 * call may carry flags alone: changes the pane cannot write, listed for the user to check.
 */
export function parsePowerPointChanges(input: unknown): PowerPointParseResult {
  const issues = new Issues();
  if (!object(input)) {
    issues.add("", "invalid", "Give the arguments as an object.");
    return { ok: false, issues: issues.list };
  }
  issues.unknownFields(
    input,
    ["intent", "changes", "flags", "more_changes", "language"],
    "",
  );
  const flags = parseFlags(input.flags, issues);
  const intent = input.intent;
  if (
    typeof intent !== "string" ||
    intent.trim().length === 0 ||
    intent.length > MAX_INTENT_CHARACTERS
  )
    issues.add(
      "/intent",
      "invalid",
      `intent is one short sentence of 1 to ${MAX_INTENT_CHARACTERS} characters.`,
    );
  const raw = input.changes;
  const changes: PowerPointChange[] = [];
  const maxChanges = powerpointLimit("changes_per_call");
  if (!Array.isArray(raw) || (raw.length === 0 && flags.length === 0))
    issues.add(
      "/changes",
      "invalid",
      "changes lists at least one operation, unless flags lists what the user changes by hand.",
    );
  else if (raw.length > maxChanges)
    issues.add(
      "/changes",
      "too_many_changes",
      `At most ${maxChanges} operations per call: send the rest in a later change with more_changes set.`,
    );
  else
    raw.forEach((item, i) => {
      const change = parseChange(item, `/changes/${i}`, issues);
      if (change) changes.push(change);
    });
  // The master changes the whole deck: its own step, approved on its own card.
  const master = changes.findIndex((change) => change.op === "apply_master");
  if (master >= 0 && (changes.length > 1 || flags.length > 0))
    issues.add(
      `/changes/${master}`,
      "master_alone",
      "apply_master goes alone in its call: send it by itself with more_changes:true, then the other changes in the next call, on the slides as its result gives them.",
    );
  if (issues.list.length > 0) return { ok: false, issues: issues.list };
  return {
    ok: true,
    intent: (intent as string).trim(),
    changes,
    flags,
    language: languageOf(input.language),
  };
}

/** A language tag as a call gives it: letters, digits and hyphens; anything else counts as none. */
function languageOf(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const tag = value.trim().replace(/_/g, "-");
  return /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{1,8})*$/.test(tag) ? tag : null;
}

/** The action ids of a change: facts about its operations, never a decision. */
export function powerpointChangeActions(
  changes: readonly PowerPointChange[],
): string[] {
  const ops = new Set(changes.map((change) => change.op));
  // The master step travels alone and is its own kind, which the package asks about every time.
  if (ops.has("apply_master")) return [POWERPOINT_CHANGE_ACTIONS.master];
  // A change of notes, chart data or the hidden state replaces the slide with an updated copy.
  const replaces =
    ops.has("replace_slide") ||
    changes.some((change) => isRoundTripOp(change.op));
  return [
    // Shape and table-row deletes are plain changes and follow the user's choice. A change of
    // flags alone has no card, so it needs no action (its receipt says nothing_to_apply).
    ...(changes.some(
      (change) =>
        change.op !== "delete_slide" &&
        change.op !== "replace_slide" &&
        !isRoundTripOp(change.op),
    )
      ? [POWERPOINT_CHANGE_ACTIONS.change]
      : []),
    ...(ops.has("delete_slide") ? [POWERPOINT_CHANGE_ACTIONS.delete] : []),
    ...(replaces ? [POWERPOINT_CHANGE_ACTIONS.replace] : []),
  ];
}
