import { numberAlike } from "./powerpointCardItems";
import { readShapeLabel } from "./powerpointShapeLabel";

import type { CardNote, CardWarning } from "./powerpointApprovalPreview";
import type { CardItem } from "./powerpointCardItems";

/**
 * What a PowerPoint card shows of a change, read from its receipt in the stored answer: the items,
 * warnings and notes as data, and the language they are shown in. An item that does not have the
 * expected shape is kept as a generic entry in its place rather than shown half; warnings and
 * notes that do not are left out.
 */
export interface CardReceipt {
  language: string | null;
  items: CardItem[];
  notes: CardNote[];
  warnings: CardWarning[];
  undoSteps: number;
  mac: boolean;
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
  | "address"
  | "size";

/** The fields each kind needs; optional ones are checked only where present. */
const ITEM_FIELDS: Record<
  Exclude<CardItem["kind"], "unknown">,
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
  remove_paragraph: {
    slide: "number",
    needs: [
      ["shape", "label"],
      ["old", "string"],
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
  leftover_slide: { slide: "number", needs: [], may: [["kept", "boolean"]] },
  master: {
    slide: "null",
    needs: [
      ["name", "string"],
      ["file", "string"],
    ],
  },
  slide_size: {
    slide: "null",
    needs: [
      ["from", "size"],
      ["to", "size"],
    ],
  },
  remove_masters: { slide: "null", needs: [["names", "strings"]] },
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
    case "size":
      return (
        object(value) &&
        typeof value.width === "number" &&
        Number.isFinite(value.width) &&
        typeof value.height === "number" &&
        Number.isFinite(value.height)
      );
  }
}

const whole = (value: unknown) =>
  value === undefined || (Number.isInteger(value) && (value as number) > 0);

/** An item this pane cannot read, kept in its place under its slide where it names one. */
const unknownAt = (item: unknown): CardItem => ({
  kind: "unknown",
  slide:
    object(item) && Number.isInteger(item.slide) && (item.slide as number) > 0
      ? (item.slide as number)
      : null,
});

/**
 * The items of a stored receipt, each in its place: one that does not have its kind's shape, or a
 * kind this pane does not know, is a generic entry, so the apply's lists of items by index still
 * point at the right ones.
 */
export function readCardItems(value: unknown): CardItem[] {
  if (!Array.isArray(value)) return [];
  return value.map((item): CardItem => {
    if (!object(item) || typeof item.kind !== "string") return unknownAt(item);
    const spec = Object.hasOwn(ITEM_FIELDS, item.kind)
      ? ITEM_FIELDS[item.kind as keyof typeof ITEM_FIELDS]
      : undefined;
    if (!spec) return unknownAt(item);
    const slideOk =
      spec.slide === "null"
        ? item.slide === null
        : typeof item.slide === "number" && Number.isInteger(item.slide);
    if (!slideOk) return unknownAt(item);
    if (!spec.needs.every(([key, field]) => fits(item[key], field)))
      return unknownAt(item);
    if (
      !(spec.may ?? []).every(
        ([key, field]) => item[key] === undefined || fits(item[key], field),
      )
    )
      return unknownAt(item);
    if (item.kind === "format" && !object(item.font)) return unknownAt(item);
    if (
      (item.ops !== undefined &&
        !(Array.isArray(item.ops) && item.ops.every(Number.isInteger))) ||
      (item.ref !== undefined && typeof item.ref !== "string") ||
      (item.spacing !== undefined && item.spacing !== true) ||
      !whole(item.nth) ||
      !whole(item.of)
    )
      return unknownAt(item);
    const shape = readShapeLabel(item.shape);
    return (shape ? { ...item, shape } : item) as unknown as CardItem;
  });
}

/** Every warning kind the card shows; a record, so a new kind cannot be left out here. */
const WARNING_KIND_RECORD: Record<CardWarning["kind"], true> = {
  replace_losses: true,
  copy_losses: true,
  layout_leaves_text: true,
  other_design: true,
  copy_risk: true,
  notes_format: true,
  mixed_format: true,
  link_removed: true,
  line_break_goes: true,
  height_from_text: true,
  format_stays: true,
  merge_joins_text: true,
  keep_out: true,
  overlap: true,
  copy_links: true,
  round_trip_unavailable: true,
  chart_not_written: true,
};
const WARNING_KINDS = new Set(Object.keys(WARNING_KIND_RECORD));

function readWarnings(value: unknown): CardWarning[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((warning): CardWarning[] => {
    if (
      !object(warning) ||
      typeof warning.kind !== "string" ||
      !WARNING_KINDS.has(warning.kind) ||
      typeof warning.slide !== "number"
    )
      return [];
    if ("shape" in warning && !readShapeLabel(warning.shape)) return [];
    if ("other" in warning && !readShapeLabel(warning.other)) return [];
    if (
      warning.kind === "other_design" &&
      (typeof warning.file !== "string" || typeof warning.deck !== "string")
    )
      return [];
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
    items: numberAlike(readCardItems(preview.items)),
    notes: readNotes(preview.notes),
    warnings: readWarnings(preview.warnings),
    undoSteps:
      typeof preview.undo_steps === "number" && preview.undo_steps > 0
        ? preview.undo_steps
        : 0,
    mac: preview.mac === true,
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
