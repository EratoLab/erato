import { POWERPOINT_NOT_WRITABLE } from "./powerpointWriteGuard";

import type { PowerPointReadSupport } from "./powerpointReadSupport";
import type { PowerPointFlagTarget } from "./powerpointWriteGuard";

/**
 * The facet argument a configuration package advertises once its powerpoint_submit_changes offers
 * set_notes, set_chart_data, hide_slide and unhide_slide; the pane sends this host's write line in
 * it. A package that does not advertise it does not offer those operations, so the reads keep notes,
 * chart data and the hidden state as flags on every host.
 */
export const POWERPOINT_WRITE_SUPPORT_ARG = "write_support";

/** How the pane changes one kind of content on this host. */
export type PowerPointWriteRoute =
  /** powerpoint_submit_changes writes it in place. */
  | "operation"
  /** An operation that replaces the slide with an updated copy (the slide round trip). */
  | "slide_copy"
  /** The pane takes no change to it: where it writes at all, a change to it is a flag. */
  | "none";

/**
 * What the pane changes on this host, by kind of content: the reads, the facet's write line and the
 * write guard's wording all come from here, never from fixed "read-only" text. Built from the read
 * support's flags (`writes`, `roundTrip`, `exportKeepsNotes`) and whether the package offers the
 * round trip's operations.
 */
export interface PowerPointCapabilities {
  /** Slides, shapes, text, tables, formats, alt text and links. */
  slides: "operation" | "none";
  notes: "slide_copy" | "none";
  /** The data, labels and titles of embedded charts; the patch refuses some charts (see below). */
  chartData: "slide_copy" | "none";
  hidden: "slide_copy" | "none";
  /** The deck's master from an uploaded file (apply_master): Windows only until Mac is measured. */
  master: "operation" | "none";
  /**
   * A one-slide export without a notes page means the slide has none. Elsewhere such a slide's notes
   * are unknown, and the pane keeps a change to them as a flag (exportKeepsNotes).
   */
  exportShowsNotes: boolean;
}

export function powerpointCapabilities(
  support: Pick<
    PowerPointReadSupport,
    "writes" | "roundTrip" | "exportKeepsNotes" | "applyMaster"
  >,
  { roundTripOffered = false }: { roundTripOffered?: boolean } = {},
): PowerPointCapabilities {
  const copy = support.writes && support.roundTrip && roundTripOffered;
  return {
    slides: support.writes ? "operation" : "none",
    notes: copy ? "slide_copy" : "none",
    chartData: copy ? "slide_copy" : "none",
    hidden: copy ? "slide_copy" : "none",
    master: support.writes && support.applyMaster ? "operation" : "none",
    exportShowsNotes: support.exportKeepsNotes,
  };
}

/** The same matrix, as a key: a deck read built for one matrix is not served for another. */
export const capabilitiesKey = (caps: PowerPointCapabilities): string =>
  [
    caps.slides,
    caps.notes,
    caps.chartData,
    caps.hidden,
    caps.master,
    caps.exportShowsNotes,
  ].join("/");

/** Charts whose data no patch writes: they stay flags where chart data is otherwise written. */
const REFUSED_CHARTS =
  "chart formatting, and the data of linked charts, of charts whose values are formulas, and of waterfall, funnel, treemap, sunburst, histogram, box and map charts";

const COPY_WRITES: {
  key: "notes" | "chartData" | "hidden";
  what: string;
  notWritable: string;
  written: string;
}[] = [
  {
    key: "notes",
    what: "speaker notes",
    notWritable: "speaker notes",
    written: "speaker notes (set_notes)",
  },
  {
    key: "chartData",
    what: "chart data",
    notWritable: "chart data, labels and formatting",
    written: "the data, labels and titles of embedded charts (set_chart_data)",
  },
  {
    key: "hidden",
    what: "whether a slide is hidden",
    notWritable: "whether a slide is hidden",
    written: "whether a slide is hidden (hide_slide, unhide_slide)",
  },
];

/**
 * What the pane does not write on this host, for the overview's notWritable and the deck read's
 * header: where the slide round trip writes notes, chart data or the hidden state, they leave the
 * list and only the charts the patch refuses stay.
 */
export function powerpointNotWritable(caps: PowerPointCapabilities): string[] {
  const copied = COPY_WRITES.filter((item) => caps[item.key] === "slide_copy");
  const left = POWERPOINT_NOT_WRITABLE.filter(
    (what) => !copied.some((item) => item.notWritable === what),
  );
  return caps.chartData === "slide_copy" ? [REFUSED_CHARTS, ...left] : left;
}

/** What the pane writes by replacing the slide with an updated copy, each with its operation. */
export function powerpointWrittenBySlideCopy(
  caps: PowerPointCapabilities,
): string[] {
  return COPY_WRITES.filter((item) => caps[item.key] === "slide_copy").map(
    (item) => item.written,
  );
}

/**
 * How one piece of content reads in the deck read: `kind`, the flag kind a change to it becomes,
 * where the pane does not write it; else `operation`, the operation that writes it.
 */
export type PowerPointAccess =
  | { writable: true; operation: string }
  | { writable: false; kind: PowerPointFlagTarget };

/** What the presentation file shows of a slide that decides whether the round trip copies it. */
export interface SlideCopyFileFacts {
  notesPage: boolean;
  /** null: unknown. */
  notes: string | null;
  comments: boolean;
  linksOut: boolean;
}

/** Why the slide round trip keeps a slide as it is, as the pane's check would find it. */
export type SlideCopyBlock = "comments" | "links_out" | "notes_unseen";

/**
 * Why the pane cannot replace this slide with an updated copy, or null where it can; the same
 * refusals as the check's (round_trip_unavailable). A slide with comments (a copy keeps no thread)
 * or links to other slides (a copy loses them) stays on every host. Where an export without a
 * notes page says nothing (exportShowsNotes false: Mac), the check flags every round-trip operation
 * on a slide whose export has no notes page (notes_unknown); the export of a slide with notes keeps
 * them (Mac slide reads of 2026-12-13), one without notes or with an empty notes page may not, so
 * there only a slide whose file shows notes is copied. `facts` null: no file was read.
 */
export function slideCopyBlock(
  caps: PowerPointCapabilities,
  facts: SlideCopyFileFacts | null,
): SlideCopyBlock | null {
  if (facts?.comments) return "comments";
  if (facts?.linksOut) return "links_out";
  if (caps.exportShowsNotes) return null;
  return facts?.notesPage && facts.notes?.trim() ? null : "notes_unseen";
}

export const slideCopyable = (
  caps: PowerPointCapabilities,
  facts: SlideCopyFileFacts | null,
): boolean => slideCopyBlock(caps, facts) === null;

/** A slide copy block in the reads' words. */
export const SLIDE_COPY_BLOCK_TEXT: Record<SlideCopyBlock, string> = {
  comments: "it has comments, which a copy of the slide would not keep",
  links_out:
    "it leads to other slides through zooms, action buttons or links, which a copy of the slide would lose",
  notes_unseen:
    "it has no speaker notes, and this PowerPoint's copy of the slide could lose notes it cannot see",
};

/** What the read knows of one slide for the matrix: whether it can be copied, its notes. */
export interface SlideCopyFacts {
  copyable: boolean;
  /** false where an export without a notes page leaves the notes unknown. */
  notesKnown: boolean;
  /** The reads cut the notes (notesCutInReads): set_notes would drop their end. */
  notesCut: boolean;
}

/** Speaker notes: writable only where the slide can be copied and every read shows them whole. */
export function notesAccess(
  caps: PowerPointCapabilities,
  slide: SlideCopyFacts,
): PowerPointAccess {
  return caps.notes === "slide_copy" &&
    slide.copyable &&
    slide.notesKnown &&
    !slide.notesCut
    ? { writable: true, operation: "set_notes" }
    : { writable: false, kind: "speaker_notes" };
}

/**
 * A chart's data. `refused` names what the read already shows the patch would refuse (a linked
 * chart, a type the reads do not read); the rest the pane finds when it checks the change, and keeps
 * as a flag with the reason.
 */
export function chartAccess(
  caps: PowerPointCapabilities,
  { refused, copyable }: { refused: boolean; copyable: boolean },
): PowerPointAccess {
  return caps.chartData === "slide_copy" && copyable && !refused
    ? { writable: true, operation: "set_chart_data" }
    : { writable: false, kind: "chart" };
}

/** A hidden slide's hidden state. */
export function hiddenAccess(
  caps: PowerPointCapabilities,
  copyable: boolean,
): PowerPointAccess {
  return caps.hidden === "slide_copy" && copyable
    ? { writable: true, operation: "unhide_slide" }
    : { writable: false, kind: "hidden" };
}

/** One line for the facet's write_support: what the pane changes in this PowerPoint, and how. */
export function powerpointWriteSupportText(
  caps: PowerPointCapabilities,
): string {
  if (caps.slides === "none")
    return "nothing: this PowerPoint cannot change the presentation from the pane";
  const copied = COPY_WRITES.filter((item) => caps[item.key] === "slide_copy");
  const flagged = COPY_WRITES.filter((item) => caps[item.key] !== "slide_copy");
  const parts = [
    "slides, their text, tables and shapes, in place",
    ...(copied.length > 0
      ? [
          `${joinWords(copied.map((item) => item.written))}, each by replacing the slide with an updated copy`,
        ]
      : []),
    ...(flagged.length > 0
      ? [`${joinWords(flagged.map((item) => item.what))} only as flags`]
      : []),
    ...(caps.master === "operation"
      ? ["the deck's master from an uploaded file (apply_master)"]
      : []),
  ];
  return parts.join("; ");
}

const joinWords = (words: readonly string[]): string =>
  words.length <= 1
    ? (words[0] ?? "")
    : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;
