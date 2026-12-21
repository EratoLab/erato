import {
  END,
  isRoundTripOp,
  MAX_CHART_POINTS,
  MAX_POWERPOINT_ISSUES,
  START,
} from "./powerpointChanges";
import { chartEditChangesNothing } from "./powerpointChartPatch";
import { fromDeckRead } from "./powerpointDeckText";
import { bytesToBase64, plainFileId } from "./powerpointGeneratedFile";
import { withoutCustomXmlLinks } from "./powerpointInsertFile";
import {
  placeholdersOf,
  rankKey,
  readAllLayouts,
  readShapes,
} from "./powerpointLayouts";
import { powerpointLimit } from "./powerpointLimits";
import {
  FOOTER_XML_TYPES,
  readPptxLayouts,
  readPptxSlide,
  readPptxSlideLayouts,
  readPptxMasterThemes,
  readPptxSlideList,
  readPptxSlidePlaceholders,
  sameLayoutTwin,
  TITLE_PLACEHOLDER_TYPES,
} from "./powerpointPackage";
import { fitCreatedSlide, tooLongMessage } from "./powerpointPlanFit";
import { chartEditOf, isRoundTripDraft } from "./powerpointRoundTrip";
import { runPowerPoint } from "./powerpointRun";
import {
  isShapeChange,
  joinRemovals,
  NO_TEXT_TYPES,
  pastEdge,
  shapeConflicts,
  validateShapeChange,
} from "./powerpointShapeChanges";
import { shapeLabel } from "./powerpointShapeLabel";
import {
  capText,
  CUT_MARK,
  failed,
  MAX_READ_NOTES_BYTES,
  notesCutInReads,
  normalizePowerPointText,
  readEach,
} from "./powerpointShapeRead";
import { intendedOrder } from "./powerpointSlideOrder";
import { sameNotes } from "./powerpointSlidePatch";
import { bytesSource, openOfficeZip } from "../../utils/officeZipReader";

import type { ApplyMasterDraft } from "./powerpointApplyMaster";
import type {
  PowerPointChange,
  PowerPointChangeCode,
  PowerPointChangeIssue,
} from "./powerpointChanges";
import type { ChartSnapshot } from "./powerpointChartPatch";
import type { FileDownloader } from "./powerpointGeneratedFile";
import type { Box, Size } from "./powerpointLayoutFrame";
import type { LayoutAnalysis, LayoutPlaceholder } from "./powerpointLayouts";
import type { PptxLayoutTwin, PptxSlideLayoutRef } from "./powerpointPackage";
import type {
  RoundTripDraftOp,
  RoundTripSlideCheck,
} from "./powerpointRoundTrip";
import type {
  EditedSlide,
  EditTargets,
  ShapeDraftOp,
} from "./powerpointShapeChanges";
import type { ShapeLabel } from "./powerpointShapeLabel";
import type { SlidePlacement } from "./powerpointSlideOrder";
import type { TemplateCopy } from "./powerpointTemplateTool";
import type { FitOutcome } from "./powerpointTextFit";
import type {
  PowerPointFlag,
  PowerPointFlagInput,
} from "./powerpointWriteGuard";

const SAME_SIZE_PT = 1;
/**
 * Each costs three exports, an insert and two undo steps, all inside the apply call's time; more
 * is better split into calls, which also keeps what a failure leaves half done small.
 */
const MAX_ROUND_TRIP_SLIDES = 3;
const MAX_TITLE_CHARACTERS = 120;
const MAX_NAME_CHARACTERS = 60;

export interface DeckSlide {
  id: string;
  layoutId: string;
  masterId: string;
  /** The title placeholder's text, read only for the slides the card names by title. */
  title: string | null;
}

export interface DeckLayout {
  id: string;
  name: string;
  masterId: string;
}

export interface DeckState {
  slides: DeckSlide[];
  layouts: Map<string, DeckLayout>;
  /** Master names by id. */
  masters: Map<string, string>;
  /** Layouts per master id. */
  layoutCounts: Map<string, number>;
  slideSize: Size | null;
}

const points = (value: number) => Math.round(value * 10) / 10;

const firstLine = (text: string) => {
  const line = normalizePowerPointText(text).replace(/\n+/g, " ").trim();
  return line.length > MAX_TITLE_CHARACTERS
    ? `${line.slice(0, MAX_TITLE_CHARACTERS)}…`
    : line;
};

/** Title placeholder texts of `slides`; null where a slide has none or PowerPoint refused. */
export async function readSlideTitles(
  context: PowerPoint.RequestContext,
  slides: readonly PowerPoint.Slide[],
): Promise<(string | null)[]> {
  const lists = await readShapes(
    context,
    slides.map((slide) => slide.shapes),
    true,
    false,
  );
  const titles = lists.map((list) =>
    list
      ? placeholdersOf(list).find(
          (shape) => shape.type && TITLE_PLACEHOLDER_TYPES.has(shape.type),
        )
      : undefined,
  );
  const present = titles.flatMap((shape) => (shape ? [shape] : []));
  const texts = await readEach(context, present, (shape) => {
    const range = shape.proxy.getTextFrameOrNullObject().textRange.load("text");
    return () => range.text;
  });
  return titles.map((shape) => {
    if (!shape) return null;
    const text = texts[present.indexOf(shape)];
    return failed(text) ? null : firstLine(text) || null;
  });
}

/** The live slide list, layouts per master and slide size, in one run. */
export async function readDeckState(
  titlesOf: ReadonlySet<string>,
): Promise<DeckState> {
  return runPowerPoint(async (context) => {
    const { presentation } = context;
    const slides = presentation.slides.load(
      "items/id,items/layout/id,items/slideMaster/id",
    );
    await context.sync();
    const { masters, layouts } = await readAllLayouts(context);
    const [size] = await readEach(context, [presentation], (p) => {
      const setup = p.pageSetup.load("slideWidth,slideHeight");
      return () => ({
        width: points(setup.slideWidth),
        height: points(setup.slideHeight),
      });
    });
    const titled = slides.items.filter((slide) => titlesOf.has(slide.id));
    const titles = await readSlideTitles(context, titled);
    const layoutCounts = new Map<string, number>();
    for (const { master } of layouts)
      layoutCounts.set(master.id, (layoutCounts.get(master.id) ?? 0) + 1);
    return {
      slides: slides.items.map((slide) => ({
        id: slide.id,
        layoutId: slide.layout.id,
        masterId: slide.slideMaster.id,
        title: titles[titled.indexOf(slide)] ?? null,
      })),
      layouts: new Map(
        layouts.map(({ master, layout }) => [
          layout.id,
          { id: layout.id, name: layout.name, masterId: master.id },
        ]),
      ),
      masters: new Map(masters.map((master) => [master.id, master.name])),
      layoutCounts,
      slideSize: size && !failed(size) ? size : null,
    };
  });
}

export interface DraftFile {
  fileId: string;
  name: string;
  base64: string;
  bytes: number;
  slideCount: number;
  titles: string[];
  slideSize: Size | null;
  /** Each slide's layout as the file names it; empty where it could not be read. */
  layouts: (PptxSlideLayoutRef | null)[];
  /** Each slide's placeholder types (Office.js wording); null where the slide could not be read. */
  placeholders: (string[] | null)[];
  /** Each slide's footer text; null where it has no footer or could not be read. */
  footers?: (string | null)[];
  /** Each slide's text placeholders with their own size and box; null where not read. */
  texts?: (FileText[] | null)[];
  /** The theme name of the file's (first) master; null where not read. */
  masterName?: string | null;
}

/** A text placeholder of a file slide, as the evening-out compares it. */
export interface FileText {
  xmlType: string;
  idx: number | null;
  paragraphs: string[];
  /** Its own size; null where it inherits its layout's. */
  size: number | null;
  /** Its runs carry more than one size. */
  mixed?: boolean;
  /** Its own box; null where it takes its layout's. */
  box: Box | null;
  /** The boxes of the slide's other shapes that have their own, footers left out. */
  others?: Box[];
}

const TEXT_XML_TYPES = new Set([
  "title",
  "ctrTitle",
  "subTitle",
  "body",
  "obj",
]);

export type FileCheck =
  | { ok: true; file: DraftFile }
  | { ok: false; code: PowerPointChangeCode; message: string };

/** Downloads a generated file once and reads what the checks and the card need from it. */
export async function checkGeneratedFile(
  fileId: string,
  download: FileDownloader,
  signal?: AbortSignal,
): Promise<FileCheck> {
  const maxKb = powerpointLimit("kb_per_inserted_file");
  const got = await download(fileId, maxKb * 1024, signal);
  if (!got.ok)
    return got.tooLarge
      ? {
          ok: false,
          code: "file_too_large",
          message: `The file is over powerpoint_limits.kb_per_inserted_file = ${maxKb} KB: make fewer slides per file, or fewer pictures.`,
        }
      : {
          ok: false,
          code: "file_not_found",
          message: `The file could not be downloaded (${got.reason}). Use the id of a PPTX file of this chat.`,
        };
  const { bytes, name } = got.file;
  const notPptx = {
    ok: false as const,
    code: "file_not_pptx" as const,
    message: "The file is not a PowerPoint presentation (PPTX) with slides.",
  };
  try {
    const zip = await openOfficeZip(bytesSource(bytes));
    const list = await readPptxSlideList(zip);
    if (list.length === 0) return notPptx;
    const { slideSize } = await readPptxLayouts(zip, []);
    const masterName =
      (await readPptxMasterThemes(zip).catch(() => []))[0]?.theme?.name ?? null;
    const parts = list
      .slice(0, powerpointLimit("slides_per_inserted_file"))
      .map(({ part }) => part);
    const layouts = await readPptxSlideLayouts(zip, parts).catch(() => []);
    const titles: string[] = [];
    const placeholders: (string[] | null)[] = [];
    const footers: (string | null)[] = [];
    const texts: (FileText[] | null)[] = [];
    for (const part of parts) {
      const slide = await readPptxSlide(zip, part).catch(() => null);
      const title = slide?.shapes.find(
        (shape) =>
          shape.placeholder === "title" || shape.placeholder === "ctrTitle",
      )?.text;
      titles.push(title ? firstLine(title) : "");
      const boxed = (slide?.shapes ?? []).filter(
        (shape) =>
          shape.box &&
          !(shape.placeholder && FOOTER_XML_TYPES.includes(shape.placeholder)),
      );
      texts.push(
        slide
          ? slide.shapes.flatMap((shape) =>
              shape.placeholder &&
              TEXT_XML_TYPES.has(shape.placeholder) &&
              shape.text
                ? [
                    {
                      xmlType: shape.placeholder,
                      idx: shape.placeholderIdx ?? null,
                      paragraphs: normalizePowerPointText(shape.text).split(
                        "\n",
                      ),
                      size: shape.size ?? null,
                      ...(shape.mixedSize ? { mixed: true } : {}),
                      box: shape.box ?? null,
                      others: boxed.flatMap((other) =>
                        other === shape ? [] : [other.box!],
                      ),
                    },
                  ]
                : [],
            )
          : null,
      );
      const own = await readPptxSlidePlaceholders(zip, part).catch(() => null);
      placeholders.push(own && own.map(({ type }) => type));
      footers.push(own?.find(({ type }) => type === "Footer")?.text ?? null);
    }
    return {
      ok: true,
      file: {
        fileId,
        name,
        // What PowerPoint refuses to insert goes; a file it cannot clean goes in as downloaded.
        base64: bytesToBase64(
          (await withoutCustomXmlLinks(bytes).catch(() => null)) ?? bytes,
        ),
        bytes: bytes.length,
        slideCount: list.length,
        titles,
        slideSize,
        layouts,
        placeholders,
        footers,
        texts,
        masterName,
      },
    };
  } catch {
    return notPptx;
  }
}

export interface LayoutRef {
  id: string;
  name: string;
  masterId: string;
}

/** A deck layout as the presentation file has it. */
export interface DeckFileLayout {
  part: string;
  sldLayoutId: string;
  name: string;
  twin: PptxLayoutTwin;
}

export interface DraftFill {
  key: string;
  text: string;
  placeholder: LayoutPlaceholder;
  /** The fit policy's outcome where the layout's style was read. */
  fit?: FitOutcome;
}

/** An accepted operation with what its write and its card need. */
export type DraftOp =
  | {
      op: "add_slide";
      index: number;
      anchor: string;
      layout: LayoutRef;
      fill: DraftFill[];
      title: string | null;
    }
  | {
      op: "insert_slides";
      index: number;
      anchor: string;
      /** The layout of each slide of the file, in file order. */
      layouts: LayoutRef[];
      /** Each slide keeps its own layout (applyLayoutId null). */
      ownLayouts: boolean;
      file: DraftFile;
      /** Every slide of the file brings its layout's twin, so the receipt counts no layout step. */
      twinned: boolean;
    }
  | {
      op: "replace_slide";
      index: number;
      slideId: string;
      layout: LayoutRef;
      file: DraftFile;
      twinned: boolean;
    }
  | { op: "delete_slide"; index: number; slideId: string }
  | { op: "move_slide"; index: number; slideId: string; anchor: string }
  | { op: "change_layout"; index: number; slideId: string; layout: LayoutRef }
  | {
      op: "duplicate_slide";
      index: number;
      slideId: string;
      anchor: string;
      /** The copied slide's layout, which the copy keeps. */
      layout: LayoutRef;
    }
  | AddShapeOp
  | ShapeDraftOp
  | RoundTripDraftOp
  | ApplyMasterDraft;

/** A new shape on an existing slide; PowerPoint names it only once it is written. */
export type AddShapeOp =
  | {
      op: "add_table";
      index: number;
      slideId: string;
      rows: number;
      columns: number;
      values: string[][] | null;
      box: Partial<Box>;
    }
  | {
      op: "add_text_box";
      index: number;
      slideId: string;
      /** Paragraphs joined with \n. */
      text: string;
      box: Partial<Box>;
    };

export const isAddShapeOp = (op: { op: string }): op is AddShapeOp =>
  op.op === "add_table" || op.op === "add_text_box";

/** The deck layouts an operation puts slides on. */
export const opLayouts = (op: DraftOp): LayoutRef[] =>
  op.op === "insert_slides" ? op.layouts : "layout" in op ? [op.layout] : [];

export function placementOf(op: DraftOp): SlidePlacement | null {
  switch (op.op) {
    case "insert_slides":
      return {
        kind: "insert",
        index: op.index,
        anchor: op.anchor,
        count: op.file.slideCount,
      };
    case "add_slide":
      return { kind: "add", index: op.index, anchor: op.anchor };
    case "duplicate_slide":
      return { kind: "insert", index: op.index, anchor: op.anchor, count: 1 };
    case "replace_slide":
      return { kind: "replace", index: op.index, slideId: op.slideId };
    case "move_slide":
      return {
        kind: "move",
        index: op.index,
        slideId: op.slideId,
        anchor: op.anchor,
      };
    case "delete_slide":
      return { kind: "delete", index: op.index, slideId: op.slideId };
    case "set_notes":
    case "set_chart_data":
    case "hide_slide":
    case "unhide_slide":
      return { kind: "replace", index: op.index, slideId: op.slideId };
    case "apply_master":
    case "change_layout":
    case "replace_text":
    case "set_paragraph":
    case "fill_placeholder":
    case "place_shape":
    case "edit_table":
    case "set_format":
    case "set_alt_text":
    case "set_link":
    case "edit_table_structure":
    case "add_table":
    case "add_text_box":
    case "delete_shape":
    case "set_z_order":
    case "reorder_paragraphs":
      return null;
  }
}

/** A slide's round trip is one replacement, however many of its operations go in with it. */
export function placementsOf(ops: readonly DraftOp[]): SlidePlacement[] {
  const replaced = new Set<string>();
  return ops.flatMap((op) => {
    if (isRoundTripDraft(op)) {
      if (replaced.has(op.slideId)) return [];
      replaced.add(op.slideId);
    }
    return placementOf(op) ?? [];
  });
}

export type ValidationWarning =
  | { kind: "replace_losses"; slideId: string }
  /** Where exports are not measured to keep them, a copy may lack the slide's notes and comments. */
  | { kind: "copy_losses"; slideId: string }
  | { kind: "layout_leaves_text"; slideId: string }
  /** Slides made on another master take the deck's: its look, not the file's. */
  | { kind: "other_design"; slideId: string; file: string; deck: string }
  | {
      kind:
        | "mixed_format"
        | "link_removed"
        | "line_break_goes"
        | "height_from_text"
        | "format_stays"
        /** More than one cell of a merged area holds text. */
        | "merge_joins_text";
      slideId: string;
      shape: ShapeLabel;
    }
  /** `key`: "<shapeId>|<otherId>" or "<shapeId>|zone:<kind>", as the checks after the write name it. */
  | {
      kind: "overlap";
      slideId: string;
      shape: ShapeLabel;
      other: ShapeLabel;
      key: string;
    }
  | {
      kind: "keep_out";
      slideId: string;
      shape: ShapeLabel;
      zone: string;
      key: string;
    }
  /** Comments an export may drop, where no file was read to see them, may not come along. */
  | { kind: "copy_risk"; slideId: string }
  /**
   * Links and zooms on other slides (by position) and custom shows that lead to a slide its copy
   * replaces; they lose it with the original. null where the current file was not read.
   */
  | {
      kind: "copy_links";
      slideId: string;
      references: { slides: number[]; shows: string[] } | null;
    }
  | { kind: "notes_format"; slideId: string }
  /** The slide's round trip is not made, so its changes stay flags. */
  | {
      kind: "round_trip_unavailable";
      slideId: string;
      reason: RoundTripUnavailable;
    }
  | {
      kind: "chart_not_written";
      slideId: string;
      shape: ShapeLabel;
      reason: ChartNotWritten;
    };

/** Why a chart's data stays a flag, as the card says it. */
export type ChartNotWritten =
  | "linked"
  | "chart_type"
  | "formulas"
  | "layout"
  /** The data sheet holds other values than the slide shows: a write could not keep both. */
  | "sheet"
  /** More points than the reads show whole: old could not name them all. */
  | "too_large";

/**
 * Why a slide is not replaced by a copy: PowerPoint did not hand over its export, it has comments
 * (a copy keeps no comment thread), or its export has no notes page where exports may drop notes.
 */
export type RoundTripUnavailable =
  | "export"
  | "comments"
  | "notes_unknown"
  | "links_out";

const CHART_NOT_WRITTEN: Record<string, ChartNotWritten> = {
  chart_linked: "linked",
  chart_ex: "chart_type",
  chart_pivot: "chart_type",
  chart_formula_cells: "formulas",
  chart_sheet_differs: "sheet",
};

export type ValidationResult =
  | {
      ok: true;
      ops: DraftOp[];
      warnings: ValidationWarning[];
      /** The top-level shapes of every slide a shape operation edits, as checked. */
      editedSlides: Map<string, EditedSlide>;
      /** Writes the pane cannot make: operations turned into flags, then the model's own. */
      flags: PowerPointFlag[];
    }
  | { ok: false; issues: PowerPointChangeIssue[] };

const READ_OVERVIEW =
  "Read the presentation overview for the current slide ids.";

const sentenceCase = (text: string) =>
  text.charAt(0).toUpperCase() + text.slice(1);

/** The reads' cut mark anywhere in a text, not only at its end. */
const CUT_MARK_ANYWHERE = /…\[cut: \d+ more characters\]/;

/**
 * The notes a change gives as old match the slide's, as any read shows them: the slide read's plain
 * text or the deck read's escaped lines ("\{", "\}", <br>). A cut old never does: set_notes replaces
 * the whole notes, so notes a read showed cut are refused before this (notesCutInReads).
 */
function notesAsRead(old: string, current: string): boolean {
  return (
    !CUT_MARK_ANYWHERE.test(old) &&
    (sameNotes(old, current) || sameNotes(fromDeckRead(old), current))
  );
}

/** Notes the mismatch error quotes whole; longer ones are named, never cut (a cut quote copied back fails again). */
const MAX_QUOTED_NOTES = 300;

/**
 * The error that refuses a set_chart_data whose old differs from the chart as it is now. The backend
 * keeps 512 characters of an issue's message: the instruction comes first, then the chart as it is
 * now, whole, for the series the change touches; where that does not fit, a request to read the
 * slide again instead, never a cut list.
 */
export const MAX_ISSUE_MESSAGE_CHARACTERS = 512;

/**
 * An issue's message within the 512 characters the backend keeps: the instruction whole and first,
 * then as much of the reason as fits.
 */
function withinIssue(instruction: string, reason: string): string {
  const room = MAX_ISSUE_MESSAGE_CHARACTERS - instruction.length - 4;
  if (room < 20) return `${instruction}.`;
  const why =
    reason.length > room ? `${reason.slice(0, room - 1).trimEnd()}…` : reason;
  return `${instruction} (${why}).`;
}

const chartPoints = (snapshot: ChartSnapshot) =>
  Math.max(
    snapshot.categories.length,
    ...snapshot.series.map((s) => s.values.length),
  );

function chartChangedMessage(
  fullName: string,
  position: number,
  fullWhat: string,
  now: ChartSnapshot,
  indices: readonly number[],
): string {
  const name =
    fullName.length > 60 ? `${fullName.slice(0, 59).trimEnd()}…` : fullName;
  const what =
    fullWhat.length > 120 ? `${fullWhat.slice(0, 119).trimEnd()}…` : fullWhat;
  const head = `“${name}” on slide ${position} changed since your read (${what}): nothing was written. Give old as the chart is now, and the new values from it, keeping what changed unless the user asked to change it.`;
  const series = [...new Set(indices)]
    .filter((i) => now.series[i])
    .map(
      (i) =>
        `series ${i} “${now.series[i].name ?? ""}” ${JSON.stringify(now.series[i].values)}`,
    );
  const data = [
    `title ${JSON.stringify(now.title ?? "")}`,
    ...(now.categoryAxisTitle
      ? [`category axis ${JSON.stringify(now.categoryAxisTitle)}`]
      : []),
    ...(now.valueAxisTitle
      ? [`value axis ${JSON.stringify(now.valueAxisTitle)}`]
      : []),
    `categories ${JSON.stringify(now.categories)}`,
    ...series,
  ].join("; ");
  const whole = `${head} Now: ${data}.`;
  if (whole.length <= MAX_ISSUE_MESSAGE_CHARACTERS) return whole;
  const reread = `${head} Read slide ${position} again with powerpoint_read_slide for its data.`;
  return reread.length <= MAX_ISSUE_MESSAGE_CHARACTERS
    ? reread
    : `“${name}” on slide ${position} changed since your read: nothing was written. Read slide ${position} again with powerpoint_read_slide, then give old as the chart is now and the new values from it, keeping what changed unless the user asked to change it.`;
}

const MAX_PROPOSAL_CHARACTERS = 2000;

/** What a round-trip change would have written, as its flag shows it. */
function roundTripProposal(
  change: Extract<
    PowerPointChange,
    { op: "set_notes" | "set_chart_data" | "hide_slide" | "unhide_slide" }
  >,
): string {
  switch (change.op) {
    case "set_notes":
      return change.paragraphs.join("\n");
    case "hide_slide":
      return "hide the slide";
    case "unhide_slide":
      return "show the slide";
    case "set_chart_data": {
      const list = (values: readonly (number | string | null)[]) =>
        values
          .map((value) => (value === null ? "–" : String(value)))
          .join(", ");
      const parts = [
        ...(change.title !== null ? [`title: ${change.title || "none"}`] : []),
        ...(change.categoryAxisTitle !== null
          ? [`category axis title: ${change.categoryAxisTitle || "none"}`]
          : []),
        ...(change.valueAxisTitle !== null
          ? [`value axis title: ${change.valueAxisTitle || "none"}`]
          : []),
        ...(change.categories
          ? [`categories: ${list(change.categories)}`]
          : []),
        ...(change.series ?? []).flatMap((s) => [
          ...(s.name !== null ? [`series ${s.index} name: ${s.name}`] : []),
          ...(s.values ? [`series ${s.index} values: ${list(s.values)}`] : []),
        ]),
        ...(change.addSeries ?? []).map(
          (s) => `new series ${s.name}: ${list(s.values)}`,
        ),
        ...(change.dataLabels ?? []).map(
          (label) =>
            `label of series ${label.series} point ${label.point}: ${label.text || "the chart's own"}`,
        ),
      ];
      return capText(parts.join("; "), MAX_PROPOSAL_CHARACTERS);
    }
  }
}
const READ_LAYOUTS = "Call powerpoint_read_layouts for the current layout ids.";

/** Every placeholder's keys: its own, and its type and rank among the layout's placeholders. */
function keyedPlaceholders(placeholders: readonly LayoutPlaceholder[]) {
  const ranks = new Map<string | null, number>();
  return placeholders.map((placeholder) => {
    const rank = (ranks.get(placeholder.type) ?? 0) + 1;
    ranks.set(placeholder.type, rank);
    return {
      placeholder,
      keys: new Set([placeholder.key, rankKey(placeholder.type, rank)]),
    };
  });
}

/**
 * Checks the parsed operations against the live deck, its layouts and the downloaded files, and
 * reports every error it finds, up to MAX_POWERPOINT_ISSUES. Every slide reference means the deck
 * before the change.
 */
export function validatePowerPointChanges({
  changes,
  flags: flagInputs = [],
  deck,
  analyses,
  files,
  targets = { slides: new Map(), ranges: new Map() },
  templates = [],
  applied,
  deckFile = new Map(),
  roundTrips = new Map(),
  roundTrip = { supported: false, exportKeepsNotes: false },
  applyMaster = false,
}: {
  changes: readonly PowerPointChange[];
  flags?: readonly PowerPointFlagInput[];
  deck: DeckState;
  analyses: ReadonlyMap<string, LayoutAnalysis>;
  files: ReadonlyMap<string, FileCheck>;
  targets?: EditTargets;
  /** The template copies this pane made, the latest first. */
  templates?: readonly TemplateCopy[];
  /** The master apply_master brought into this chat's deck, by its file's layouts. */
  applied?: TemplateCopy;
  /** Each deck layout as the presentation file has it, by layout id. */
  deckFile?: ReadonlyMap<string, DeckFileLayout>;
  /** The dry runs of the slides that take notes, chart data or a hidden state. */
  roundTrips?: ReadonlyMap<string, RoundTripSlideCheck>;
  roundTrip?: { supported: boolean; exportKeepsNotes: boolean };
  /** apply_master works on this host (the capability matrix's master): only then is it named. */
  applyMaster?: boolean;
}): ValidationResult {
  // Where the host applies no master, the way to another master is by hand or a separate file.
  const byHand =
    "the presentation's master cannot be changed from here: the user can apply that design by hand (Design > Themes > Browse for Themes) or keep these slides in a separate file";
  const issues: PowerPointChangeIssue[] = [];
  const add = (path: string, code: PowerPointChangeCode, message: string) => {
    if (issues.length < MAX_POWERPOINT_ISSUES)
      issues.push({ path, code, message });
  };
  const slides = new Map(
    deck.slides.map((slide, i) => [slide.id, { slide, position: i + 1 }]),
  );
  const named = new Map<string, number[]>();
  changes.forEach((change, i) => {
    if ("slideId" in change)
      named.set(change.slideId, [...(named.get(change.slideId) ?? []), i]);
  });
  const leaving = new Set<string>();
  const moved = new Set<string>();
  for (const change of changes)
    if (change.op === "delete_slide" || change.op === "replace_slide")
      leaving.add(change.slideId);
    else if (change.op === "move_slide") moved.add(change.slideId);

  const slideExists = (slideId: string, path: string) => {
    if (slides.has(slideId)) return true;
    add(path, "slide_not_found", `No slide has this id. ${READ_OVERVIEW}`);
    return false;
  };
  const layoutOf = (layoutId: string, path: string) => {
    const layout = deck.layouts.get(layoutId);
    if (!layout)
      add(path, "layout_not_found", `No layout has this id. ${READ_LAYOUTS}`);
    return layout;
  };
  const anchorOk = (anchor: string, path: string) => {
    if (anchor === START || anchor === END) return true;
    if (!slideExists(anchor, path)) return false;
    if (leaving.has(anchor) || moved.has(anchor)) {
      add(
        path,
        "conflict",
        `This slide is moved, deleted or replaced in the same change, so nothing can be placed after it: use a slide that stays, "${START}" or "${END}".`,
      );
      return false;
    }
    return true;
  };
  const anchorMaster = (anchor: string) =>
    anchor === START
      ? deck.slides[0]?.masterId
      : anchor === END
        ? deck.slides.at(-1)?.masterId
        : slides.get(anchor)?.slide.masterId;
  const sameMaster = (
    layout: DeckLayout | undefined,
    masterId: string | undefined,
    path: string,
    whose: string,
  ) => {
    if (!layout || layout.masterId === masterId) return true;
    add(
      path,
      "other_master",
      `This layout belongs to another slide master than ${whose}: pick a layout of that master. ${READ_LAYOUTS}`,
    );
    return false;
  };
  const fileOf = (fileId: string, path: string, oneSlide: boolean) => {
    const check = files.get(plainFileId(fileId));
    if (!check) {
      add(path, "file_not_found", "The file could not be read.");
      return undefined;
    }
    if (!check.ok) {
      add(path, check.code, check.message);
      return undefined;
    }
    const { file } = check;
    const maxSlides = powerpointLimit("slides_per_inserted_file");
    if (oneSlide ? file.slideCount !== 1 : file.slideCount > maxSlides) {
      add(
        path,
        "too_many_slides",
        oneSlide
          ? `A replacement file holds exactly one slide; this one holds ${file.slideCount}.`
          : `A file holds at most ${maxSlides} slides; this one holds ${file.slideCount}. Split it into several insert_slides.`,
      );
      return undefined;
    }
    const size = deck.slideSize;
    if (
      size &&
      file.slideSize &&
      (Math.abs(size.width - file.slideSize.width) > SAME_SIZE_PT ||
        Math.abs(size.height - file.slideSize.height) > SAME_SIZE_PT)
    ) {
      add(
        path,
        "slide_size_differs",
        `The file's slides are ${file.slideSize.width}×${file.slideSize.height} pt, the presentation's ${size.width}×${size.height} pt. To keep the presentation's master, make the slides again in its size, on powerpoint_template_file's file; ${applyMaster ? "if the user wants the file's own master and size, call apply_master with this fileId first, alone, and insert after its result" : `if the user wants the file's own master and size, ${byHand}`}.`,
      );
      return undefined;
    }
    return file;
  };
  const twinned = (file: DraftFile, layout: LayoutRef) => {
    const twin = analyses.get(layout.id)?.twin;
    return (
      !!twin &&
      file.layouts.length === file.slideCount &&
      file.layouts.every((own) => !!own && sameLayoutTwin(own.twin, twin))
    );
  };
  /** A new shape's box as given; refused where it would reach past the slide's edges. */
  const newShapeBox = (
    change: {
      left: number | null;
      top: number | null;
      width: number | null;
      height: number | null;
    },
    path: string,
  ): Partial<Box> | null => {
    const box: Partial<Box> = {
      ...(change.left !== null ? { left: change.left } : {}),
      ...(change.top !== null ? { top: change.top } : {}),
      ...(change.width !== null ? { width: change.width } : {}),
      ...(change.height !== null ? { height: change.height } : {}),
    };
    for (const side of ["width", "height"] as const)
      if (box[side] !== undefined && box[side] <= 0) {
        add(`${path}/${side}`, "invalid", "Give a size above 0 points.");
        return null;
      }
    const size = deck.slideSize;
    // A size left to PowerPoint is unknown here: only the given edge is checked.
    const over = (
      start: number | undefined,
      extent: number | undefined,
      edge: number,
    ) => start !== undefined && pastEdge(start, extent ?? 0, edge);
    if (
      size &&
      (over(box.left, box.width, size.width) ||
        over(box.top, box.height, size.height))
    ) {
      add(
        path,
        "box_off_slide",
        `The new shape would reach past the edges of the ${size.width}×${size.height} pt slide: give another place or a smaller size.`,
      );
      return null;
    }
    return box;
  };
  const masterName = (id: string | undefined) =>
    `"${capText(deck.masters.get(id ?? "") ?? "", MAX_NAME_CHARACTERS)}"`;
  /** Deck layouts by what a file slide names: layout part, sldLayoutId and name, as a copy keeps them. */
  const sameLayout = new Map<string, string>();
  const refKey = (part: string, sldLayoutId: string | null, name: string) =>
    `${part}|${sldLayoutId ?? ""}|${name}`;
  for (const [id, own] of deckFile)
    sameLayout.set(refKey(own.part, own.sldLayoutId, own.name), id);
  for (const copy of templates)
    for (const [part, own] of copy.layouts) {
      const key = refKey(part, own.sldLayoutId, own.name);
      if (!sameLayout.has(key)) sameLayout.set(key, own.liveId);
    }
  // The applied master's own record wins: the deck's file may be as last saved, and a master made
  // from the same template as an old one can name its layouts with the same part, id and name.
  const appliedLive = applied
    ? [...applied.layouts.values()].filter(({ liveId }) =>
        deck.layouts.has(liveId),
      )
    : [];
  for (const [part, own] of applied?.layouts ?? [])
    if (deck.layouts.has(own.liveId))
      sameLayout.set(refKey(part, own.sldLayoutId, own.name), own.liveId);
  const twinOf = new Map(
    [...deckFile].map(([id, own]) => [id, own.twin] as const),
  );
  for (const own of appliedLive) twinOf.set(own.liveId, own.twin);
  for (const copy of templates)
    for (const own of copy.layouts.values())
      if (!twinOf.has(own.liveId)) twinOf.set(own.liveId, own.twin);
  /**
   * Each file slide's deck layout: the one it was built on, found by the layout part, id and name
   * the open deck's file or this pane's template copy keeps, whichever master it is on; else its
   * single twin among the anchor's master's layouts. Refused where that is not one layout of the
   * anchor's master.
   */
  const ownLayoutsOf = (
    file: DraftFile,
    masterId: string | undefined,
    path: string,
  ): { layouts: LayoutRef[]; twinned: boolean } | undefined => {
    const refs = file.layouts;
    const masterLayouts = [...deck.layouts.values()].filter(
      (layout) => layout.masterId === masterId,
    );
    const twinsOf = (twin: PptxLayoutTwin, among = masterLayouts) =>
      among.filter((layout) => {
        const own = twinOf.get(layout.id);
        return !!own && sameLayoutTwin(twin, own);
      });
    if (twinOf.size === 0) {
      add(
        path,
        "invalid",
        templates.length === 0 && refs.some((ref) => ref?.sldLayoutId)
          ? "The presentation file was not read, and this pane does not know the template file the slides were built on (made before the pane reloaded?): call powerpoint_template_file again, which needs no rebuild of the slides, or give applyLayoutId."
          : "The presentation file was not read, so the file's slides cannot be matched to this master's layouts: give applyLayoutId.",
      );
      return undefined;
    }
    const layouts: LayoutRef[] = [];
    let allTwinned = refs.length === file.slideCount;
    for (let k = 0; k < file.slideCount; k++) {
      const ref = refs[k] ?? null;
      const slide = `Slide ${k + 1} of the file`;
      if (!ref) {
        add(
          path,
          "invalid",
          `${slide} names no layout: build the slides on powerpoint_template_file's file, or give applyLayoutId.`,
        );
        return undefined;
      }
      const name = `"${capText(ref.twin.name, MAX_NAME_CHARACTERS)}"`;
      const builtOnId = sameLayout.get(
        refKey(ref.part, ref.sldLayoutId, ref.twin.name),
      );
      const builtOn = builtOnId ? deck.layouts.get(builtOnId) : undefined;
      const elsewhere = builtOn
        ? builtOn.masterId !== masterId
          ? builtOn.masterId
          : null
        : (() => {
            const others = twinsOf(ref.twin, [...deck.layouts.values()]);
            return others.length > 0 &&
              others.every((layout) => layout.masterId !== masterId)
              ? others[0].masterId
              : null;
          })();
      if (elsewhere) {
        add(
          path,
          "other_master",
          deck.slides.some((item) => item.masterId === elsewhere)
            ? `${slide} is built on layout ${name} of the master ${masterName(elsewhere)}, and the slide the new slides follow is on the master ${masterName(masterId)}: place them after a slide on ${masterName(elsewhere)}, or build them on powerpoint_template_file's file for ${masterName(masterId)}.`
            : `${slide} is built on layout ${name} of the master ${masterName(elsewhere)}, which no slide of the presentation is on, and the slide the new slides follow is on the master ${masterName(masterId)}: build them on powerpoint_template_file's file for ${masterName(masterId)}; if the user wants ${masterName(elsewhere)} for the deck, ${applyMaster ? "call apply_master with the file it came from first, alone" : byHand}.`,
        );
        return undefined;
      }
      if (builtOnId && !builtOn) {
        add(
          path,
          "layout_not_found",
          `${slide} is on layout ${name}, which this master no longer has: call powerpoint_template_file again and build the slides on its file, or give applyLayoutId.`,
        );
        return undefined;
      }
      const twins = twinsOf(ref.twin);
      if (builtOn) {
        layouts.push(builtOn);
        if (twins.length !== 1 || twins[0] !== builtOn) allTwinned = false;
        continue;
      }
      if (twins.length !== 1) {
        add(
          path,
          "invalid",
          twins.length === 0
            ? `${slide} is on layout ${name}, which matches no layout of this master. To keep the presentation's master, build the slides on powerpoint_template_file's file, or give applyLayoutId; if the user wants the file's own master, ${applyMaster ? "call apply_master with this fileId first, alone" : byHand}.`
            : `${slide} is on layout ${name}, which matches ${twins.length} layouts of this master; build the slides on powerpoint_template_file's file, or give applyLayoutId.`,
        );
        return undefined;
      }
      layouts.push(twins[0]);
    }
    return { layouts, twinned: allTwinned };
  };

  const roundTripSlides = new Set(
    changes.flatMap((change) =>
      isRoundTripOp(change.op) && "slideId" in change ? [change.slideId] : [],
    ),
  );
  // A slide whose notes, chart data or hidden state change is replaced by a copy: it takes no other
  // operation in the same call, and each of those once.
  for (const [slideId, indices] of named) {
    if (!roundTripSlides.has(slideId)) continue;
    let notes = 0;
    let shown = 0;
    const charts = new Set<string>();
    for (const i of indices) {
      const change = changes[i];
      const path = `/changes/${i}`;
      if (change.op === "set_notes" && notes++ > 0)
        add(
          path,
          "conflict",
          "This slide's speaker notes are set twice: set them once.",
        );
      else if (
        (change.op === "hide_slide" || change.op === "unhide_slide") &&
        shown++ > 0
      )
        add(
          path,
          "conflict",
          "This slide is hidden or shown twice: do it once.",
        );
      else if (change.op === "set_chart_data") {
        if (charts.has(change.shapeId))
          add(
            path,
            "conflict",
            "This chart is changed twice: put both into one set_chart_data.",
          );
        charts.add(change.shapeId);
      } else if (!isRoundTripOp(change.op))
        add(
          path,
          "conflict",
          "The same call changes this slide's speaker notes, chart data or hidden state, which replaces the slide with an updated copy: send this operation in a later call, with the slide's id from that call's result.",
        );
    }
  }

  // A slide that leaves, or takes a layout change, takes no other operation; nor is a slide moved
  // twice. A copied slide takes none either: the copy is exported before anything is written.
  for (const [slideId, indices] of named) {
    if (indices.length < 2 || roundTripSlides.has(slideId)) continue;
    const ops = indices.map((i) => changes[i].op);
    const exclusive =
      leaving.has(slideId) ||
      ops.includes("change_layout") ||
      ops.filter((op) => op === "move_slide").length > 1;
    const copied =
      ops.includes("duplicate_slide") &&
      ops.some((op) => op !== "duplicate_slide");
    if (!exclusive && !copied) continue;
    for (const i of indices.slice(1))
      add(
        `/changes/${i}`,
        "conflict",
        exclusive
          ? "Another operation of this change already deletes, replaces, moves or re-lays-out this slide. A slide takes either change_layout or other operations, and a deleted or replaced slide takes none."
          : "This slide is copied in the same change, and the copy would not show this operation: copy the slide in a call of its own, then change the copy by the id the result gives, or the original in a later call.",
      );
  }

  const ops: DraftOp[] = [];
  const warnings: ValidationWarning[] = [];
  const flags: PowerPointFlag[] = [];
  const shapeContext = {
    deck,
    targets,
    analyses,
    slideExists,
    add,
    warn: (warning: ValidationWarning) => warnings.push(warning),
    flag: (flag: PowerPointFlag) => flags.push(flag),
  };
  const validateRoundTrip = (
    change: Extract<
      PowerPointChange,
      { op: "set_notes" | "set_chart_data" | "hide_slide" | "unhide_slide" }
    >,
    index: number,
  ): RoundTripDraftOp | null => {
    const path = `/changes/${index}`;
    if (!slideExists(change.slideId, `${path}/slideId`)) return null;
    // A chart too large to edit safely is flagged below, whatever its old says: asking for parts
    // of old first would only lead to that flag a call later.
    const known =
      change.op === "set_chart_data"
        ? roundTrips.get(change.slideId)?.facts?.charts.get(change.shapeId)
        : undefined;
    if (
      change.op === "set_chart_data" &&
      !(known?.ok && chartPoints(known.snapshot) > MAX_CHART_POINTS)
    ) {
      // old must name every part the change rewrites, as the read showed it.
      const missing: [string, string][] = [];
      if (change.title !== null && change.old.title === null)
        missing.push([
          `${path}/old/title`,
          'the chart title as read ("" for none)',
        ]);
      if (
        change.categoryAxisTitle !== null &&
        change.old.categoryAxisTitle === null
      )
        missing.push([
          `${path}/old/categoryAxisTitle`,
          'the category axis title as read ("" for none)',
        ]);
      if (change.valueAxisTitle !== null && change.old.valueAxisTitle === null)
        missing.push([
          `${path}/old/valueAxisTitle`,
          'the value axis title as read ("" for none)',
        ]);
      if (
        (change.categories ||
          change.addSeries ||
          change.series?.some((s) => s.values)) &&
        change.old.categories === null
      )
        missing.push([`${path}/old/categories`, "the category labels as read"]);
      const touched = [
        ...(change.series ?? []).map((s) => ({
          index: s.index,
          values: !!s.values,
        })),
        // A label stands for its point's value: the values it labels are compared too.
        ...(change.dataLabels ?? []).map((l) => ({
          index: l.series,
          values: true,
        })),
      ];
      for (const t of touched) {
        const entry = change.old.series.find((o) => o.index === t.index);
        if (!entry)
          missing.push([
            `${path}/old/series`,
            `series ${t.index} with its name${t.values ? " and values" : ""} as read`,
          ]);
        else if (t.values && !entry.values)
          missing.push([
            `${path}/old/series`,
            `the values of series ${t.index} as read`,
          ]);
      }
      for (const [at, what] of missing)
        add(
          at,
          "invalid",
          `Give in old ${what}: the pane compares it with the chart as it is now.`,
        );
      if (missing.length > 0) return null;
      const cut = [
        ...(change.categories ?? []).map(
          (label, i) => [`${path}/categories/${i}`, label] as const,
        ),
        ...(change.series ?? []).map(
          (s, i) => [`${path}/series/${i}/name`, s.name] as const,
        ),
        ...(change.addSeries ?? []).map(
          (s, i) => [`${path}/addSeries/${i}/name`, s.name] as const,
        ),
      ].filter(([, text]) => text !== null && CUT_MARK.test(text));
      for (const [at] of cut)
        add(
          at,
          "invalid",
          "This text ends in the read's cut mark: give the whole text, or leave it out.",
        );
      if (cut.length > 0) return null;
    }
    const { slideId } = change;
    const position = slides.get(slideId)!.position;
    const flag = (shape: ShapeLabel | null) => {
      flags.push({
        path,
        slideId,
        position,
        shapeId: change.op === "set_chart_data" ? change.shapeId : null,
        shape,
        target:
          change.op === "set_notes"
            ? "speaker_notes"
            : change.op === "set_chart_data"
              ? "chart"
              : "hidden",
        old: change.op === "set_notes" && change.old ? change.old : null,
        proposed: roundTripProposal(change),
        reason: null,
      });
      return null;
    };
    if (!roundTrip.supported) return flag(null);
    const check = roundTrips.get(slideId);
    // A copy keeps no comment thread, and where exports may drop notes, one without a notes page
    // does not tell whether the slide has notes: such a slide stays as it is.
    // A slide that leads to other slides (zooms, action buttons, links to a slide or a custom
    // show) would lose those targets in a copy made from its one-slide export.
    const unavailable: RoundTripUnavailable | null = !check?.facts
      ? "export"
      : check.facts.state.inventory.comments || check.fileComments
        ? "comments"
        : !roundTrip.exportKeepsNotes && !check.facts.state.hasNotesPage
          ? "notes_unknown"
          : check.facts.state.inventory.linksOut
            ? "links_out"
            : null;
    if (unavailable || !check?.facts) {
      if (
        !warnings.some(
          (w) => w.kind === "round_trip_unavailable" && w.slideId === slideId,
        )
      )
        warnings.push({
          kind: "round_trip_unavailable",
          slideId,
          reason: unavailable ?? "export",
        });
      return flag(null);
    }
    const { state, charts } = check.facts;
    const tried = check.tries.get(index);
    switch (change.op) {
      case "set_notes": {
        // Every read cuts notes this long, so the new notes could only drop their end, or carry
        // the cut mark into the slide.
        if (
          notesCutInReads(state.notes) ||
          CUT_MARK_ANYWHERE.test(change.old)
        ) {
          add(
            `${path}/old`,
            "invalid",
            `These speaker notes are longer than a read shows (${MAX_READ_NOTES_BYTES} bytes), so set_notes would drop their end: leave this operation out and put the change in flags with kind speaker_notes, naming the words to change and their new wording.`,
          );
          return null;
        }
        const cutParagraph = change.paragraphs.findIndex((text) =>
          CUT_MARK_ANYWHERE.test(text),
        );
        if (cutParagraph >= 0) {
          add(
            `${path}/paragraphs/${cutParagraph}`,
            "invalid",
            "This text holds the read's cut mark: give the whole text, without the mark.",
          );
          return null;
        }
        if (!notesAsRead(change.old, state.notes)) {
          add(
            `${path}/old`,
            "notes_mismatch",
            !state.notes
              ? `The slide has no speaker notes now: give old as "".`
              : state.notes.length <= MAX_QUOTED_NOTES
                ? `The speaker notes are now “${state.notes.replace(/\s+/g, " ").trim()}”: give old as your latest read of the slide shows them.`
                : "The speaker notes changed since your read: read the slide again with powerpoint_read_slide and give old as it shows them now.",
          );
          return null;
        }
        if (sameNotes(change.paragraphs.join("\n"), state.notes)) {
          add(
            `${path}/paragraphs`,
            "invalid",
            "The speaker notes already read so: leave this operation out.",
          );
          return null;
        }
        if (!tried?.ok) return flag(null);
        if (state.notesMixed && state.notes)
          warnings.push({ kind: "notes_format", slideId });
        return {
          op: "set_notes",
          index,
          slideId,
          old: state.notes,
          paragraphs: change.paragraphs,
        };
      }
      case "hide_slide":
      case "unhide_slide": {
        const hide = change.op === "hide_slide";
        if (state.hidden === hide) {
          add(
            path,
            "invalid",
            hide
              ? "This slide is hidden already: leave this operation out."
              : "This slide is not hidden: leave this operation out.",
          );
          return null;
        }
        if (!tried?.ok) return flag(null);
        return { op: change.op, index, slideId };
      }
      case "set_chart_data": {
        const fact = charts.get(change.shapeId);
        const refusal =
          fact && !fact.ok ? fact : tried && !tried.ok ? tried : null;
        // More points than the reads show whole: old cannot name them all, so the change stays a
        // flag, once, before anything else about it is refused, rather than a compare or a value
        // count that could never pass.
        if (fact?.ok && chartPoints(fact.snapshot) > MAX_CHART_POINTS) {
          const label = shapeLabel({
            name: fact.name,
            type: "Chart",
            chartTitle: fact.snapshot.title,
          });
          warnings.push({
            kind: "chart_not_written",
            slideId,
            shape: label,
            reason: "too_large",
          });
          return flag(label);
        }
        if (refusal?.code === "chart_not_found") {
          add(
            `${path}/shapeId`,
            "shape_not_found",
            `${sentenceCase(refusal.message)}. Read the slide again for the chart's id.`,
          );
          return null;
        }
        if (refusal?.code === "chart_shape_mismatch") {
          add(path, "invalid", `${sentenceCase(refusal.message)}.`);
          return null;
        }
        // A change that gives the chart what it holds already: nothing to approve, nothing to copy.
        if (
          fact?.ok &&
          chartEditChangesNothing(chartEditOf(change), fact.snapshot)
        ) {
          add(
            path,
            "invalid",
            "Nothing to change: this set_chart_data gives the chart what it holds already. Leave it out.",
          );
          return null;
        }
        // Compare and swap: old is the chart as read; where the chart differs now, nothing is
        // written and the error gives the chart as it is now (or asks for a new read).
        if (refusal?.code === "chart_changed" && fact?.ok) {
          add(
            `${path}/old`,
            "chart_mismatch",
            chartChangedMessage(
              fact.name || `Chart ${change.shapeId}`,
              position,
              refusal.message.replace(
                /^the chart changed since the read: /,
                "",
              ),
              fact.snapshot,
              [
                ...change.old.series.map((s) => s.index),
                ...(change.series ?? []).map((s) => s.index),
              ],
            ),
          );
          return null;
        }
        const name = fact?.ok ? fact.name : "";
        if (!fact?.ok || !tried?.ok) {
          const label = shapeLabel({
            name,
            type: "Chart",
            chartTitle: fact?.ok ? fact.snapshot.title : null,
          });
          warnings.push({
            kind: "chart_not_written",
            slideId,
            shape: label,
            reason: CHART_NOT_WRITTEN[refusal?.code ?? ""] ?? "layout",
          });
          return flag(label);
        }
        return {
          op: "set_chart_data",
          index,
          slideId,
          chart: {
            id: change.shapeId,
            name: name || `Chart ${change.shapeId}`,
          },
          edit: chartEditOf(change),
          before: fact.snapshot,
        };
      }
    }
  };

  changes.forEach((change, index) => {
    const path = `/changes/${index}`;
    if (
      change.op === "set_notes" ||
      change.op === "set_chart_data" ||
      change.op === "hide_slide" ||
      change.op === "unhide_slide"
    ) {
      const op = validateRoundTrip(change, index);
      if (op) ops.push(op);
      return;
    }
    if (isShapeChange(change)) {
      const op = validateShapeChange(change, index, shapeContext);
      if (op) ops.push(op);
      return;
    }
    switch (change.op) {
      case "add_slide": {
        const anchored = anchorOk(change.afterSlideId, `${path}/afterSlideId`);
        const layout = layoutOf(change.layoutId, `${path}/layoutId`);
        const analysis = analyses.get(change.layoutId);
        if (!layout || !anchored) return;
        if (!analysis?.placeholders && change.fill.length > 0) {
          add(
            `${path}/fill`,
            "placeholder_not_found",
            "PowerPoint did not hand over this layout's placeholders: leave fill empty and fill the new slide in the next step.",
          );
          return;
        }
        const keyed = keyedPlaceholders(analysis?.placeholders ?? []);
        const fill: DraftFill[] = [];
        const entries: number[] = [];
        const used = new Set<LayoutPlaceholder>();
        change.fill.forEach((entry, j) => {
          const keyPath = `${path}/fill/${j}/key`;
          const found = keyed.find(({ keys }) => keys.has(entry.key));
          if (!found) {
            add(
              keyPath,
              "placeholder_not_found",
              "This layout has no placeholder with this key. Call powerpoint_read_layouts with this layout id for its keys.",
            );
            return;
          }
          const { placeholder } = found;
          if (used.has(placeholder)) {
            add(keyPath, "invalid", "Each placeholder is filled once.");
            return;
          }
          if (placeholder.type && NO_TEXT_TYPES.has(placeholder.type)) {
            add(
              keyPath,
              "takes_no_text",
              "This placeholder takes no text (picture, chart, table or media): leave it out.",
            );
            return;
          }
          used.add(placeholder);
          entries.push(j);
          fill.push({
            key: entry.key,
            text: entry.paragraphs.join("\n"),
            placeholder,
          });
        });
        const slideSize = deck.slideSize ?? analysis?.slideSize ?? null;
        if (analysis?.placeholders && slideSize) {
          const outcomes = fitCreatedSlide(
            fill.flatMap(({ placeholder, text }) =>
              text ? [{ placeholder, paragraphs: text.split("\n") }] : [],
            ),
            analysis.placeholders,
            analysis.zones,
            slideSize,
          );
          fill.forEach((entry, i) => {
            const outcome = outcomes.get(entry.placeholder);
            if (outcome?.kind === "too_long" && entry.placeholder.style)
              add(
                `${path}/fill/${entries[i]}/paragraphs`,
                "text_too_long",
                tooLongMessage(
                  entry.placeholder,
                  entry.placeholder.style,
                  outcome,
                ),
              );
            else if (outcome) entry.fit = outcome;
          });
        }
        const title = fill.find(
          ({ placeholder }) =>
            placeholder.type && TITLE_PLACEHOLDER_TYPES.has(placeholder.type),
        );
        ops.push({
          op: "add_slide",
          index,
          anchor: change.afterSlideId,
          layout,
          fill,
          title: title ? firstLine(title.text) : null,
        });
        return;
      }
      case "insert_slides": {
        const anchored = anchorOk(change.afterSlideId, `${path}/afterSlideId`);
        const masterId = anchored
          ? anchorMaster(change.afterSlideId)
          : undefined;
        if (change.applyLayoutId === null) {
          const file = fileOf(change.fileId, `${path}/fileId`, false);
          const own =
            anchored && file
              ? ownLayoutsOf(file, masterId, `${path}/fileId`)
              : undefined;
          if (file && own) {
            ops.push({
              op: "insert_slides",
              index,
              anchor: change.afterSlideId,
              layouts: own.layouts,
              ownLayouts: true,
              file,
              twinned: own.twinned,
            });
            const deckDesign = deck.masters.get(own.layouts[0]?.masterId ?? "");
            const near =
              change.afterSlideId === START
                ? deck.slides[0]?.id
                : change.afterSlideId === END
                  ? deck.slides.at(-1)?.id
                  : change.afterSlideId;
            if (
              file.masterName &&
              deckDesign &&
              near &&
              file.masterName !== deckDesign
            )
              warnings.push({
                kind: "other_design",
                slideId: near,
                file: capText(file.masterName, MAX_NAME_CHARACTERS),
                deck: capText(deckDesign, MAX_NAME_CHARACTERS),
              });
          }
          return;
        }
        const layout = layoutOf(change.applyLayoutId, `${path}/applyLayoutId`);
        const masterOk =
          anchored &&
          sameMaster(
            layout,
            masterId,
            `${path}/applyLayoutId`,
            "the slide the new slides follow",
          );
        const file = fileOf(change.fileId, `${path}/fileId`, false);
        if (layout && masterOk && file)
          ops.push({
            op: "insert_slides",
            index,
            anchor: change.afterSlideId,
            layouts: Array.from({ length: file.slideCount }, () => layout),
            ownLayouts: false,
            file,
            twinned: twinned(file, layout),
          });
        return;
      }
      case "replace_slide": {
        if (!slideExists(change.slideId, `${path}/slideId`)) return;
        const old = slides.get(change.slideId)!.slide;
        const layoutId = change.applyLayoutId ?? old.layoutId;
        const layout = change.applyLayoutId
          ? layoutOf(change.applyLayoutId, `${path}/applyLayoutId`)
          : deck.layouts.get(old.layoutId);
        if (!change.applyLayoutId && !layout)
          add(
            `${path}/applyLayoutId`,
            "layout_not_found",
            `PowerPoint did not tell this slide's layout: give applyLayoutId. ${READ_LAYOUTS}`,
          );
        const masterOk = sameMaster(
          layout,
          old.masterId,
          `${path}/applyLayoutId`,
          "the replaced slide",
        );
        const file = fileOf(change.fileId, `${path}/fileId`, true);
        if (layout && masterOk && file && layoutId) {
          ops.push({
            op: "replace_slide",
            index,
            slideId: change.slideId,
            layout,
            file,
            twinned: twinned(file, layout),
          });
          warnings.push({ kind: "replace_losses", slideId: change.slideId });
        }
        return;
      }
      case "delete_slide":
        if (slideExists(change.slideId, `${path}/slideId`))
          ops.push({ op: "delete_slide", index, slideId: change.slideId });
        return;
      case "move_slide": {
        const exists = slideExists(change.slideId, `${path}/slideId`);
        if (change.slideId === change.afterSlideId) {
          add(
            `${path}/afterSlideId`,
            "invalid",
            "A slide cannot be placed after itself.",
          );
          return;
        }
        if (exists && anchorOk(change.afterSlideId, `${path}/afterSlideId`))
          ops.push({
            op: "move_slide",
            index,
            slideId: change.slideId,
            anchor: change.afterSlideId,
          });
        return;
      }
      case "change_layout": {
        const exists = slideExists(change.slideId, `${path}/slideId`);
        const layout = layoutOf(change.layoutId, `${path}/layoutId`);
        if (!exists || !layout) return;
        // Applying the layout a slide already has changes nothing visible: it only brings back
        // the layout's empty placeholders, which a slide built on the deck's layout left off.
        if (slides.get(change.slideId)!.slide.layoutId === layout.id) {
          add(
            `${path}/layoutId`,
            "same_layout",
            "This slide is already on this layout, with the deck's own pictures; applying it again only brings back its empty placeholders. Leave the slide as it is; to reset it, the user can use Home > Reset.",
          );
          return;
        }
        if (
          sameMaster(
            layout,
            slides.get(change.slideId)!.slide.masterId,
            `${path}/layoutId`,
            "this slide",
          )
        ) {
          ops.push({
            op: "change_layout",
            index,
            slideId: change.slideId,
            layout,
          });
          warnings.push({
            kind: "layout_leaves_text",
            slideId: change.slideId,
          });
        }
        return;
      }
      case "add_table": {
        if (!slideExists(change.slideId, `${path}/slideId`)) return;
        if (
          change.values !== null &&
          (change.values.length !== change.rows ||
            change.values.some((row) => row.length !== change.columns))
        ) {
          add(
            `${path}/values`,
            "invalid",
            `Give ${change.rows} rows of ${change.columns} cell texts each, or null for an empty table.`,
          );
          return;
        }
        const box = newShapeBox(change, path);
        if (box)
          ops.push({
            op: "add_table",
            index,
            slideId: change.slideId,
            rows: change.rows,
            columns: change.columns,
            values: change.values,
            box,
          });
        return;
      }
      case "duplicate_slide": {
        if (!slideExists(change.slideId, `${path}/slideId`)) return;
        const anchor = change.afterSlideId ?? change.slideId;
        if (!anchorOk(anchor, `${path}/afterSlideId`)) return;
        const own = slides.get(change.slideId)!.slide;
        const layout = deck.layouts.get(own.layoutId);
        if (!layout) {
          add(
            `${path}/slideId`,
            "layout_not_found",
            `PowerPoint did not tell this slide's layout, which the copy keeps. ${READ_LAYOUTS}`,
          );
          return;
        }
        ops.push({
          op: "duplicate_slide",
          index,
          slideId: change.slideId,
          anchor,
          layout,
        });
        return;
      }
      case "add_text_box": {
        if (!slideExists(change.slideId, `${path}/slideId`)) return;
        const text = change.paragraphs.join("\n");
        if (!text.trim()) {
          add(`${path}/paragraphs`, "invalid", "Give the text of the new box.");
          return;
        }
        const box = newShapeBox(change, path);
        if (box)
          ops.push({
            op: "add_text_box",
            index,
            slideId: change.slideId,
            text,
            box,
          });
        return;
      }
    }
  });

  const shapeOps = ops.flatMap((op) => ("shape" in op ? [op] : []));
  joinRemovals(shapeOps);
  shapeConflicts(shapeOps, add);

  const tripSlides = [
    ...new Set(ops.flatMap((op) => (isRoundTripDraft(op) ? [op.slideId] : []))),
  ];
  const bySldId = new Map(
    deck.slides.flatMap((slide, i) => {
      const sldId = /^(\d+)(?:#|$)/.exec(slide.id)?.[1];
      return sldId ? [[sldId, i + 1] as const] : [];
    }),
  );
  for (const slideId of tripSlides.slice(MAX_ROUND_TRIP_SLIDES)) {
    const first = ops.find(
      (op) => isRoundTripDraft(op) && op.slideId === slideId,
    )!;
    add(
      `/changes/${first.index}`,
      "too_many_changes",
      `At most ${MAX_ROUND_TRIP_SLIDES} slides per call take speaker notes, chart data or a hidden state, as each is replaced by a copy: send the rest in a later call.`,
    );
  }
  for (const [slideId, check] of roundTrips) {
    const own = ops.filter(
      (op) => isRoundTripDraft(op) && op.slideId === slideId,
    );
    if (own.length === 0 || !check.facts) continue;
    if (check.combined && !check.combined.ok)
      add(
        `/changes/${own[0].index}`,
        "invalid",
        withinIssue(
          "Send this slide's changes in separate calls: they cannot be made together",
          check.combined.message,
        ),
      );
    // Slides with comments stay flags; where no current file was read, comments an export drops
    // are unseen.
    if (check.fileComments === null)
      warnings.push({ kind: "copy_risk", slideId });
    const { references } = check;
    const from = (references?.slides ?? []).flatMap(
      (sldId) => bySldId.get(sldId) ?? [],
    );
    if (!references || from.length > 0 || references.shows.length > 0)
      warnings.push({
        kind: "copy_links",
        slideId,
        references: references && { slides: from, shows: references.shows },
      });
  }

  flagInputs.forEach((input, i) => {
    const path = `/flags/${i}`;
    if (
      input.slideId !== null &&
      !slideExists(input.slideId, `${path}/slideId`)
    )
      return;
    if (input.slideId !== null && leaving.has(input.slideId)) {
      add(
        `${path}/slideId`,
        "conflict",
        "This slide is deleted or replaced in the same change, so nothing is left to check by hand there: leave this flag out.",
      );
      return;
    }
    let shape: ShapeLabel | null = null;
    if (input.slideId !== null && input.shapeId !== null) {
      const slide = targets.slides.get(input.slideId);
      const live = [...(slide?.shapes ?? []), ...(slide?.children ?? [])].find(
        (item) => item.id === input.shapeId,
      );
      const inherited = slide?.inherited.get(input.shapeId);
      if (
        !live &&
        inherited === undefined &&
        !slide?.nested.has(input.shapeId)
      ) {
        add(
          `${path}/shapeId`,
          "shape_not_found",
          "No shape on this slide has this id. Read the slide again for the current ids, or leave shapeId null.",
        );
        return;
      }
      // The card names the shape by what it is or says, never by PowerPoint's name for it.
      shape = live
        ? shapeLabel(live)
        : inherited !== undefined
          ? shapeLabel({ name: inherited, type: "" })
          : null;
    }
    flags.push({
      path,
      slideId: input.slideId,
      position: input.slideId
        ? (slides.get(input.slideId)?.position ?? null)
        : null,
      shapeId: input.shapeId,
      shape,
      target: input.target,
      old: null,
      proposed: input.proposed,
      reason: input.reason,
    });
  });

  const placements = placementsOf(ops);
  const beforeIds = deck.slides.map((slide) => slide.id);
  const intended = intendedOrder(beforeIds, placements);
  const same = (a: readonly string[], b: readonly string[]) =>
    a.length === b.length && a.every((id, i) => b[i] === id);
  for (const placement of placements)
    if (
      placement.kind === "move" &&
      same(
        intended,
        intendedOrder(
          beforeIds,
          placements.filter((other) => other !== placement),
        ),
      )
    )
      add(
        `/changes/${placement.index}/afterSlideId`,
        "invalid",
        "With the rest of this change this slide already ends up there, so the move changes nothing: leave this operation out.",
      );
  const remaining = intended.length;
  if (issues.length === 0 && remaining < 1)
    changes.forEach((change, i) => {
      if (change.op === "delete_slide")
        add(
          `/changes/${i}`,
          "last_slide",
          "The presentation must keep at least one slide.",
        );
    });
  if (issues.length > 0) return { ok: false, issues };
  const editedSlides = new Map<string, EditedSlide>();
  for (const op of ops) {
    if (!("shape" in op) || editedSlides.has(op.slideId)) continue;
    const live = targets.slides.get(op.slideId);
    editedSlides.set(op.slideId, {
      layoutId: slides.get(op.slideId)?.slide.layoutId ?? "",
      shapes: [...(live?.shapes ?? []), ...(live?.children ?? [])],
    });
  }
  return { ok: true, ops, warnings, editedSlides, flags };
}
