import { readShapeLabel } from "./powerpointShapeLabel";

import type { CardNote, CardWarning } from "./powerpointApprovalPreview";
import type { CardItem } from "./powerpointCardItems";

/**
 * What a PowerPoint card shows of a change, read from its receipt in the stored answer: the items,
 * warnings and notes as data, and the language they are shown in. Anything a stored receipt has
 * that does not have the expected shape is left out rather than shown half.
 */
export interface CardReceipt {
  language: string | null;
  items: CardItem[];
  notes: CardNote[];
  warnings: CardWarning[];
  undoSteps: number;
  mac: boolean;
  /** Where slides are meant to be after the change, by their position before it. */
  positionsAfter: Map<number, number | null>;
}

const object = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

type Field =
  | "string"
  | "number"
  | "boolean"
  | "label"
  | "span"
  | "strings"
  | "place"
  | "value"
  | "address";

/** The fields each kind needs; optional ones are checked only where present. */
const ITEM_FIELDS: Record<
  CardItem["kind"],
  {
    slide: "number" | "null";
    needs: [string, Field][];
    may?: [string, Field][];
  }
> = {
  text: {
    slide: "number",
    needs: [
      ["shape", "label"],
      ["old", "string"],
      ["new", "string"],
    ],
  },
  paragraph: {
    slide: "number",
    needs: [
      ["shape", "label"],
      ["old", "string"],
      ["new", "string"],
    ],
    may: [["level", "number"]],
  },
  level: {
    slide: "number",
    needs: [
      ["shape", "label"],
      ["old", "string"],
      ["level", "number"],
    ],
  },
  fill: {
    slide: "number",
    needs: [
      ["shape", "label"],
      ["new", "string"],
    ],
  },
  cell: {
    slide: "number",
    needs: [
      ["shape", "label"],
      ["row", "span"],
      ["column", "span"],
      ["old", "string"],
      ["new", "string"],
    ],
  },
  format: {
    slide: "number",
    needs: [["shape", "label"]],
    may: [
      ["old", "string"],
      ["alignment", "string"],
    ],
  },
  alt_text: {
    slide: "number",
    needs: [["shape", "label"]],
    may: [
      ["new", "string"],
      ["decorative", "boolean"],
    ],
  },
  link: {
    slide: "number",
    needs: [
      ["shape", "label"],
      ["new", "address"],
    ],
    may: [["old", "string"]],
  },
  reorder: {
    slide: "number",
    needs: [
      ["shape", "label"],
      ["texts", "strings"],
    ],
  },
  delete_shape: { slide: "number", needs: [["shape", "label"]] },
  z_order: {
    slide: "number",
    needs: [
      ["shape", "label"],
      ["position", "string"],
    ],
  },
  place: {
    slide: "number",
    needs: [
      ["shape", "label"],
      ["moves", "boolean"],
      ["sizes", "boolean"],
    ],
    may: [["rotation", "number"]],
  },
  table: {
    slide: "number",
    needs: [
      ["shape", "label"],
      ["action", "string"],
      ["index", "number"],
      ["count", "number"],
      ["end", "boolean"],
    ],
  },
  chart: {
    slide: "number",
    needs: [
      ["shape", "label"],
      ["what", "string"],
    ],
    may: [
      ["name", "string"],
      ["at", "string"],
      ["old", "string"],
      ["new", "string"],
      ["from", "value"],
      ["to", "value"],
    ],
  },
  add_table: {
    slide: "number",
    needs: [
      ["rows", "number"],
      ["columns", "number"],
    ],
    may: [["first", "string"]],
  },
  add_text_box: { slide: "number", needs: [["new", "string"]] },
  notes: {
    slide: "number",
    needs: [
      ["old", "string"],
      ["new", "string"],
    ],
  },
  hidden: { slide: "number", needs: [["hidden", "boolean"]] },
  layout: { slide: "number", needs: [["layout", "string"]] },
  delete_slide: { slide: "number", needs: [], may: [["title", "string"]] },
  replace_slide: {
    slide: "number",
    needs: [],
    may: [
      ["title", "string"],
      ["new", "string"],
    ],
  },
  duplicate: {
    slide: "number",
    needs: [["after", "place"]],
    may: [["title", "string"]],
  },
  more: { slide: "null", needs: [["count", "number"]] },
  move: {
    slide: "null",
    needs: [
      ["from", "number"],
      ["to", "number"],
      ["count", "number"],
    ],
  },
  new_slides: {
    slide: "null",
    needs: [
      ["after", "place"],
      ["count", "number"],
      ["titles", "strings"],
      ["layouts", "strings"],
    ],
    may: [["master", "string"]],
  },
};

function fits(value: unknown, field: Field): boolean {
  switch (field) {
    case "string":
      return typeof value === "string";
    case "number":
      return typeof value === "number" && Number.isFinite(value);
    case "boolean":
      return typeof value === "boolean";
    case "label":
      return readShapeLabel(value) !== null;
    case "span":
      return (
        object(value) &&
        typeof value.index === "number" &&
        (value.header === undefined || typeof value.header === "string")
      );
    case "strings":
      return (
        Array.isArray(value) && value.every((text) => typeof text === "string")
      );
    case "place":
      return (
        value === "start" ||
        value === "end" ||
        (typeof value === "number" && Number.isInteger(value))
      );
    case "value":
      return value === null || typeof value === "number";
    case "address":
      return value === null || typeof value === "string";
  }
}

/** The items of a stored receipt that have their kind's shape; the rest are left out. */
export function readCardItems(value: unknown): CardItem[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item): CardItem[] => {
    if (!object(item) || typeof item.kind !== "string") return [];
    const spec = ITEM_FIELDS[item.kind as CardItem["kind"]];
    if (!spec) return [];
    const slideOk =
      spec.slide === "null"
        ? item.slide === null
        : typeof item.slide === "number" && Number.isInteger(item.slide);
    if (!slideOk) return [];
    if (!spec.needs.every(([key, field]) => fits(item[key], field))) return [];
    if (
      !(spec.may ?? []).every(
        ([key, field]) => item[key] === undefined || fits(item[key], field),
      )
    )
      return [];
    if (item.kind === "format" && !object(item.font)) return [];
    if (
      (item.ops !== undefined &&
        !(Array.isArray(item.ops) && item.ops.every(Number.isInteger))) ||
      (item.ref !== undefined && typeof item.ref !== "string") ||
      (item.spacing !== undefined && item.spacing !== true)
    )
      return [];
    const shape = readShapeLabel(item.shape);
    return [(shape ? { ...item, shape } : item) as unknown as CardItem];
  });
}

const WARNING_KINDS = new Set<CardWarning["kind"]>([
  "replace_losses",
  "copy_losses",
  "layout_leaves_text",
  "copy_risk",
  "notes_format",
  "mixed_format",
  "link_removed",
  "line_break_goes",
  "height_from_text",
  "format_stays",
  "merge_joins_text",
  "keep_out",
  "overlap",
  "copy_links",
  "round_trip_unavailable",
  "chart_not_written",
]);

function readWarnings(value: unknown): CardWarning[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((warning): CardWarning[] => {
    if (
      !object(warning) ||
      !WARNING_KINDS.has(warning.kind as CardWarning["kind"]) ||
      typeof warning.slide !== "number"
    )
      return [];
    if ("shape" in warning && !readShapeLabel(warning.shape)) return [];
    if ("other" in warning && !readShapeLabel(warning.other)) return [];
    if (
      warning.kind === "copy_links" &&
      warning.references !== null &&
      !(
        object(warning.references) &&
        Array.isArray(warning.references.slides) &&
        Array.isArray(warning.references.shows)
      )
    )
      return [];
    return [warning as unknown as CardWarning];
  });
}

const NOTE_WORDS = new Set(["footer", "titleFooter", "noFooter", "tidy"]);

function readNotes(value: unknown): CardNote[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((note): CardNote[] => {
    if (typeof note === "string")
      return NOTE_WORDS.has(note) ? [note as CardNote] : [];
    if (!object(note)) return [];
    if (note.kind === "copies" && Array.isArray(note.slides))
      return [note as unknown as CardNote];
    if (note.kind === "fitted" && typeof note.count === "number")
      return [note as unknown as CardNote];
    if (
      note.kind === "evened" &&
      Array.isArray(note.sizes) &&
      Array.isArray(note.slides) &&
      Array.isArray(note.grown)
    )
      return [note as unknown as CardNote];
    return [];
  });
}

/** The receipt of a submission as the stored answer has it; null where it has no items. */
export function readCardReceipt(output: unknown): CardReceipt | null {
  const result = object(output) && object(output.result) ? output.result : null;
  const preview =
    result && object(result.approval_preview) ? result.approval_preview : null;
  if (!preview || !Array.isArray(preview.items)) return null;
  return {
    language: typeof preview.language === "string" ? preview.language : null,
    items: readCardItems(preview.items),
    notes: readNotes(preview.notes),
    warnings: readWarnings(preview.warnings),
    undoSteps:
      typeof preview.undo_steps === "number" && preview.undo_steps > 0
        ? preview.undo_steps
        : 0,
    mac: preview.mac === true,
    positionsAfter: readPositions(preview.positions_after),
  };
}

/** Positions by position, as a receipt or a result keeps them; anything else is left out. */
export function readPositions(value: unknown): Map<number, number | null> {
  const positions = new Map<number, number | null>();
  if (!object(value)) return positions;
  for (const [key, at] of Object.entries(value))
    if (
      /^\d+$/.test(key) &&
      (at === null ||
        (typeof at === "number" && Number.isInteger(at) && at > 0))
    )
      positions.set(Number(key), at);
  return positions;
}

/** The language a stored receipt shows its change in, from its preview or, without one, itself. */
export function receiptLanguage(output: unknown): string | null {
  const result = object(output) && object(output.result) ? output.result : null;
  if (!result) return null;
  const preview = object(result.approval_preview)
    ? result.approval_preview
    : null;
  const language = preview?.language ?? result.language;
  return typeof language === "string" ? language : null;
}
