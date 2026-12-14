import { shapeLabelModelText } from "./powerpointShapeLabel";

import type { ShapeLabel } from "./powerpointShapeLabel";

/**
 * What the pane cannot write on any host it writes on: reads list it, and a change to it becomes a
 * flag the user checks by hand instead of an error or a silent drop.
 */
export const POWERPOINT_NOT_WRITABLE = [
  "speaker notes",
  "chart data, labels and formatting",
  "SmartArt",
  "comments",
  "whether a slide is hidden",
  "sections",
  "transitions and animations",
  "the Header & Footer settings (which slides show the footer, date and slide number)",
  "text inside pictures, media and embedded objects",
  "date and slide number fields",
  "text that comes from the slide's layout or master",
  "inserting or replacing pictures",
];

/**
 * Where the slide round trip writes notes, chart data and the hidden state, what is left. The
 * operations reach the model only once the configuration package lists them, so the list says so.
 */
const NOT_WRITABLE_WITH_ROUND_TRIP = [
  "speaker notes, chart data and whether a slide is hidden, unless powerpoint_submit_changes offers set_notes, set_chart_data, hide_slide and unhide_slide",
  "chart formatting, and the data of linked charts, of charts whose values are formulas, and of waterfall, funnel, treemap, sunburst, histogram, box and map charts",
  ...POWERPOINT_NOT_WRITABLE.filter(
    (what) =>
      what !== "speaker notes" &&
      what !== "chart data, labels and formatting" &&
      what !== "whether a slide is hidden",
  ),
];

export const powerpointNotWritable = (support: { roundTrip: boolean }) =>
  support.roundTrip ? NOT_WRITABLE_WITH_ROUND_TRIP : POWERPOINT_NOT_WRITABLE;

/** Frozen once released: the configuration package's schema lists the same values. */
export const POWERPOINT_FLAG_TARGETS = [
  "speaker_notes",
  "chart",
  "smartart",
  "comment",
  "hidden",
  "section",
  "transition",
  "header_footer",
  "picture",
  "picture_text",
  "field",
  "layout_text",
  "other",
] as const;
export type PowerPointFlagTarget = (typeof POWERPOINT_FLAG_TARGETS)[number];

/** A flag as the model sends it in `flags`. */
export interface PowerPointFlagInput {
  slideId: string | null;
  shapeId: string | null;
  target: PowerPointFlagTarget;
  proposed: string;
  reason: string;
}

/** A change the pane does not write: the user makes it by hand. */
export interface PowerPointFlag {
  /** The argument it came from: `/flags/<i>` or the operation `/changes/<i>` it replaced. */
  path: string;
  slideId: string | null;
  /** The slide's position before the change; null for the whole deck. */
  position: number | null;
  shapeId: string | null;
  /** The shape as the card names it, where the flag names one the pane found. */
  shape: ShapeLabel | null;
  target: PowerPointFlagTarget;
  /** The text an operation would have replaced, where it names one. */
  old: string | null;
  proposed: string;
  /** Why the change is needed, as the model gave it; null for an operation turned into a flag. */
  reason: string | null;
  /**
   * What a check after the write found for the user to fix by hand, which the card words itself:
   * proposed and reason then stay empty.
   */
  check?: "bullet_changed";
}

export const MAX_POWERPOINT_FLAGS = 16;
export const MAX_FLAG_PROPOSED_CHARACTERS = 2000;
export const MAX_FLAG_REASON_CHARACTERS = 300;

/** Shape kinds whose content no PowerPoint API writes, by Office.js shape or contained type. */
const CONTENT_TARGETS: Record<string, PowerPointFlagTarget> = {
  Chart: "chart",
  SmartArt: "smartart",
  Diagram: "smartart",
  Image: "picture_text",
  Picture: "picture_text",
  Graphic: "picture_text",
  Media: "picture_text",
  Ole: "picture_text",
  ContentApp: "picture_text",
  Model3D: "picture_text",
  Ink: "picture_text",
};

/** Placeholders whose text is a field PowerPoint fills in; writing text there replaces the field. */
const FIELD_PLACEHOLDERS = new Set(["Date", "SlideNumber"]);

/** Operations that write a shape's text or its look of text. */
const TEXT_WRITES = new Set([
  "replace_text",
  "set_paragraph",
  "fill_placeholder",
  "edit_table",
  "set_format",
  "set_link",
  "reorder_paragraphs",
]);

/** Operations that write new text over a field; formatting it keeps the field. */
const FIELD_WRITES = new Set([
  "replace_text",
  "set_paragraph",
  "fill_placeholder",
  "reorder_paragraphs",
]);

/**
 * The flag target a shape operation hits, or null where the pane can write it. Only operations on
 * a shape's text count: a chart or a picture can still be moved, described or deleted. `rewrites`
 * is false for a set_paragraph that changes the level alone.
 */
export function guardedTarget(
  op: string,
  shape: { type: string; holds: string | null; placeholderType: string | null },
  rewrites = true,
): PowerPointFlagTarget | null {
  if (!TEXT_WRITES.has(op)) return null;
  const content =
    CONTENT_TARGETS[shape.type] ?? CONTENT_TARGETS[shape.holds ?? ""];
  if (content) return content;
  if (
    FIELD_WRITES.has(op) &&
    rewrites &&
    FIELD_PLACEHOLDERS.has(shape.placeholderType ?? "")
  )
    return "field";
  return null;
}

/**
 * A flag as results carry it: slide positions, no ids or PowerPoint names the user would not know.
 * `kind`, `excerpt` and `proposed` are named as in Word's flags; `shape` says in English what the
 * shape is for the model, `label` is the same as data, which the card shows in the conversation's
 * language.
 */
export function flagOut(flag: PowerPointFlag) {
  return {
    from: flag.path,
    ...(flag.position !== null ? { slide: flag.position } : {}),
    kind: flag.target,
    ...(flag.shape
      ? { shape: shapeLabelModelText(flag.shape), label: flag.shape }
      : {}),
    ...(flag.old !== null ? { excerpt: flag.old } : {}),
    proposed: flag.proposed,
    ...(flag.reason ? { reason: flag.reason } : {}),
    ...(flag.check ? { check: flag.check } : {}),
    ...(flag.shapeId ? { shapeId: flag.shapeId } : {}),
  };
}

const MAX_WARNING_FLAGS = 4;

/** One line for the model's receipt, naming what goes to the user to check by hand. */
export function flagWarning(flags: readonly PowerPointFlag[]): string | null {
  if (flags.length === 0) return null;
  const named = flags
    .slice(0, MAX_WARNING_FLAGS)
    .map(
      (flag) =>
        `${flag.target.replace(/_/g, " ")}${flag.position ? ` on slide ${flag.position}` : ""}`,
    );
  const more = flags.length - named.length;
  return `${flags.length === 1 ? "1 change is" : `${flags.length} changes are`} not written but listed for the user to check by hand: ${named.join(", ")}${more > 0 ? `, ${more} more` : ""}.`;
}
