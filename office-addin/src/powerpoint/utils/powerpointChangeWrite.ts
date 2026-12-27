import { writeApplyMaster } from "./powerpointApplyMaster";
import { cardChangeCount } from "./powerpointCardItems";
import {
  isAddShapeOp,
  opLayouts,
  placementsOf,
} from "./powerpointChangeValidation";
import { END, START } from "./powerpointChanges";
import {
  footerPlan,
  LEFT_OFF_WHEN_EMPTY,
  noDeckFooters,
} from "./powerpointDeckFooters";
import { findDependents } from "./powerpointDependents";
import { queueEvenOut, readEvenTargets } from "./powerpointEvenOut";
import { bytesToBase64 } from "./powerpointGeneratedFile";
import { withoutCustomXmlLinks } from "./powerpointInsertFile";
import { layoutKeepers, lostLayoutWarnings } from "./powerpointKeepLayouts";
import { FOOTER_KINDS, sameBox, slideChecks } from "./powerpointLayoutFrame";
import {
  placeholdersOf,
  readAllLayouts,
  readShapes,
} from "./powerpointLayouts";
import { powerpointLimit } from "./powerpointLimits";
import { footerlessSlide, openChecksOf } from "./powerpointOpenChecks";
import { TITLE_PLACEHOLDER_TYPES } from "./powerpointPackage";
import { fitWrites } from "./powerpointPlanFit";
import {
  checkCopy,
  isRoundTripDraft,
  prepareRoundTrips,
  queueRoundTripFinish,
  rememberReplacedSlide,
  roundTripBase64,
  tripApplied,
} from "./powerpointRoundTrip";
import { powerpointErrorText, runPowerPoint } from "./powerpointRun";
import {
  queueShapeAdds,
  readShapeIdsBefore,
  verifyShapeAdds,
} from "./powerpointShapeAdds";
import {
  isShapeDraftOp,
  NO_TEXT_TYPES,
  shapeKey,
} from "./powerpointShapeChanges";
import {
  failed,
  normalizePowerPointText,
  readEach,
} from "./powerpointShapeRead";
import {
  noShapeTargets,
  queueAutoFit,
  queueShapeWrites,
  recheckShapes,
  verifyShapes,
} from "./powerpointShapeWrite";
import {
  intendedOrder,
  leavingSlides,
  newSlideKey,
  newSlideKeys,
  placedOrder,
  slideMoves,
} from "./powerpointSlideOrder";
import { unknownFace } from "./powerpointTextMetrics";
import { flagOut, flagWarning } from "./powerpointWriteGuard";

import type { PowerPointAcceptedChange } from "./powerpointAcceptedChanges";
import type { DraftOp, LayoutRef } from "./powerpointChangeValidation";
import type { DeckFooters, FooterPlan } from "./powerpointDeckFooters";
import type { PowerPointDependent, WrittenText } from "./powerpointDependents";
import type { EvenGroup, TitleReport } from "./powerpointEvenOut";
import type { Size } from "./powerpointLayoutFrame";
import type {
  LayoutAnalysis,
  LayoutPlaceholder,
  ShapeRead,
} from "./powerpointLayouts";
import type {
  PowerPointOpenChecks,
  SlideOpenChecks,
} from "./powerpointOpenChecks";
import type { RoundTrip } from "./powerpointRoundTrip";
import type { PowerPointNewShape } from "./powerpointShapeAdds";
import type { ShapeTargets } from "./powerpointShapeWrite";

export type PowerPointApplyStatus =
  | "applied"
  | "partial"
  | "unconfirmed"
  | "failed"
  | "stale"
  | "unavailable";

export interface PowerPointSlideChecks {
  titlePlaceholder: boolean | null;
  /** Created slides: placeholders that show their layout's own text, which the change did not write. */
  templateText?: {
    id: string;
    key: string | null;
    name: string;
    type: string;
  }[];
  /** Created slides: the layout shows a footer, date or slide number the deck carries, the slide lacks it. */
  footers?: "missing";
  collisions: { shape: string; kind: string; areaPt2: number }[];
  offSlide: { shape: string; byPt: Record<string, number> }[];
  emptyPlaceholders: {
    id: string;
    key: string | null;
    name: string;
    type: string;
  }[];
  fitUnchecked: string[];
  /** Edited slides only: written shapes that newly overlap another shape. */
  overlaps?: { shape: string; with: string; areaPt2: number }[];
}

export interface PowerPointSlideReport {
  id: string;
  position: number;
  change:
    | "inserted"
    | "added"
    | "replaced"
    | "moved"
    | "layout"
    | "edited"
    | "evened"
    | "duplicated"
    | "updated";
  layout: string;
  /** An updated copy: the id of the slide it replaced, which later changes may still name. */
  replaces?: string;
  checks?: PowerPointSlideChecks;
  /** Created and evened-out slides: the title's size after the change, and what fitted it. */
  title?: TitleReport;
}

/** What an apply tells the server and the model. */
export interface PowerPointApplyResult {
  status: PowerPointApplyStatus;
  verified?: boolean;
  changed?: string[];
  left_out?: string[];
  warnings?: string[];
  undo_steps?: number;
  needs_follow_up?: boolean;
  reason?: string | null;
  slides?: PowerPointSlideReport[];
  /** Layouts the inserted files added to the deck's masters. */
  layoutsAdded?: { master: string; layout: string }[];
  /** Placeholders of created slides the change left off: unfilled, or a footer the deck does not carry. */
  leftOff?: { slide: number; name: string; type: string }[];
  /** Changes the pane did not write, for the user to make by hand. */
  flags?: ReturnType<typeof flagOut>[];
  /** Shapes the change added, with the ids later changes name them by. */
  newShapes?: PowerPointNewShape[];
  /** Agenda lines and slide references a move, delete or new slide left pointing elsewhere. */
  dependents?: PowerPointDependent[];
  /** The check for `dependents` failed: the list is missing, not empty. */
  dependentsUnchecked?: true;
  /** Slides replaced by an updated copy: old id → the copy's id. */
  replacedSlideIds?: Record<string, string>;
  /** apply_master: the master the deck now uses, with its layouts' ids for the next changes. */
  master?: {
    id: string;
    name: string;
    /** fillKeys: the keys add_slide fills each layout by; absent where PowerPoint did not hand them over. */
    layouts: { id: string; name: string; fillKeys?: string[] }[];
  };
  /** apply_master: the slide size before and after, in points. */
  slideSize?: {
    before: { width: number; height: number };
    after: { width: number; height: number };
  };
  /** apply_master: the masters that went with the change. */
  mastersRemoved?: string[];
  /**
   * The card's changes the checks found as intended, and the rest, counted as the card counts
   * them: the outcome says "N changes made", the same N as the card's summary where all are made.
   */
  changes_made?: number;
  changes_left_out?: number;
  /** The card's items, by their index in the receipt, that the checks found not made. */
  not_made_items?: number[];
  /** The card's items, by their index in the receipt, whose change the checks could not confirm. */
  unconfirmed_items?: number[];
  /**
   * Where slides are now, by their position before the change, for those that moved or went;
   * always there once the checks read the slides' order, empty where none moved.
   */
  positions?: Record<string, number | null>;
  /**
   * What the slides the change created or laid out anew leave for the user to check, in short:
   * listed under the change and kept in later turns, which see no `slides`.
   */
  openChecks?: PowerPointOpenChecks;
}

interface CreatedSlide {
  slideId: string;
  op: DraftOp;
  layout: LayoutRef;
}

/** What tidying the created slides did, for the checks after the write. */
interface Tidy {
  leftOff: { slideId: string; name: string; type: string }[];
  /** "<slideId>|<shapeId>" of placeholders the change wrote text into. */
  written: Set<string>;
}

const normalized = (text: string) =>
  text.replace(/\s+/g, " ").trim().toLowerCase();

/** A call at its limit gets one entry per operation. */
const listed = <T>(items: readonly T[]) =>
  items.slice(0, powerpointLimit("changes_per_call"));
const MAX_CHECKS = 10;

const isNew = (op: DraftOp) =>
  op.op === "insert_slides" ||
  op.op === "add_slide" ||
  op.op === "replace_slide" ||
  op.op === "duplicate_slide" ||
  isRoundTripDraft(op);

/** The order a write aims at: a round trip whose copy did not take keeps its slide. */
const placementsRun = (ops: readonly DraftOp[], ran: ReadonlySet<number>) =>
  placementsOf(ops.filter((op) => !isRoundTripDraft(op) || ran.has(op.index)));

function movers(ops: readonly DraftOp[], id: (key: string) => string) {
  return new Set(
    ops.flatMap((op) => {
      const placement = placementsOf([op])[0];
      if (!placement) return [];
      if (op.op === "move_slide") return [op.slideId];
      return newSlideKeys(placement).map(id);
    }),
  );
}

/**
 * The text as checked of the shapes the change writes, and of the ones it adds (""), by key. The
 * check goes by what the deck holds: a shape whose text reads as checked is text the change left.
 */
function writtenTexts(
  ops: readonly DraftOp[],
  added: readonly PowerPointNewShape[],
  order: readonly string[],
): ReadonlyMap<string, WrittenText> {
  const texts = new Map<
    string,
    { raw: string; order?: number[]; removed?: number[] }
  >();
  for (const op of ops) {
    if (!isShapeDraftOp(op) || op.shape.raw === null) continue;
    const key = shapeKey(op.slideId, op.shape.id);
    const text = texts.get(key) ?? { raw: op.shape.raw };
    texts.set(key, text);
    if (op.op === "reorder_paragraphs") text.order = op.order;
    if (op.op === "set_paragraph" && op.removal)
      text.removed = [...(text.removed ?? []), op.removal.paragraph];
  }
  for (const shape of added) {
    const slideId = order[shape.slide - 1];
    if (slideId) texts.set(shapeKey(slideId, shape.id), { raw: "" });
  }
  return texts;
}

/**
 * The deck slide a created slide follows, whose footer it takes where its master's slides do not
 * decide one.
 */
export function anchorSlideOf(
  op: DraftOp,
  before: readonly string[],
): string | null {
  if (op.op === "replace_slide") return op.slideId;
  if (op.op !== "insert_slides" && op.op !== "add_slide") return null;
  if (op.anchor === START) return before[0] ?? null;
  if (op.anchor === END) return before.at(-1) ?? null;
  return op.anchor;
}

/** What the final batch will do to one created slide, as far as the change and the deck tell. */
export interface CreatedSlidePlan {
  /** Its footer placeholder gets this text, or is left off; null where none is touched. */
  footer: FooterPlan;
  /** Empty text placeholders are left off. */
  leftOff: boolean;
}

const countOf = (types: readonly (string | null)[], type: string) =>
  types.filter((item) => item === type).length;

/**
 * Per created slide: whether it will have a footer placeholder (a file slide that has one, or a
 * layout that shows one for slides.add) and what the deck's footers make of it, and whether empty
 * text placeholders will be left off (unfilled ones of an add_slide with fills, and those a layout
 * applied to an inserted slide brings beyond the slide's own).
 */
export function createdSlidePlans(
  ops: readonly DraftOp[],
  before: readonly string[],
  analyses: ReadonlyMap<string, LayoutAnalysis>,
  footers: DeckFooters,
): CreatedSlidePlan[] {
  return ops.flatMap((op) => {
    if (
      op.op !== "add_slide" &&
      op.op !== "insert_slides" &&
      op.op !== "replace_slide"
    )
      return [];
    const anchor = anchorSlideOf(op, before);
    return opLayouts(op).map((layout, k): CreatedSlidePlan => {
      const analysis = analyses.get(layout.id);
      const layoutTypes = (analysis?.placeholders ?? []).map(
        (placeholder) => placeholder.type,
      );
      if (op.op === "add_slide") {
        const plan = footerPlan(footers, layout.masterId, anchor);
        const filled = new Set(
          op.fill.flatMap((fill) => (fill.text ? [fill.placeholder] : [])),
        );
        const footerFilled = [...filled].some(
          (placeholder) => placeholder.type === "Footer",
        );
        return {
          footer:
            !footerFilled && analysis?.shownFooters.includes("Footer")
              ? plan
              : null,
          leftOff:
            op.fill.length > 0 &&
            (analysis?.placeholders ?? []).some(
              (placeholder) =>
                !filled.has(placeholder) &&
                !!placeholder.type &&
                LEFT_OFF_WHEN_EMPTY.has(placeholder.type),
            ),
        };
      }
      const own = op.file.placeholders[k] ?? null;
      return {
        footer: own?.includes("Footer")
          ? footerPlan(
              footers,
              layout.masterId,
              anchor,
              op.file.footers?.[k] ?? null,
            )
          : null,
        leftOff:
          !op.twinned &&
          [...LEFT_OFF_WHEN_EMPTY].some(
            (type) =>
              countOf(layoutTypes, type) > (own ? countOf(own, type) : 0),
          ),
      };
    });
  });
}

/**
 * Committed write syncs, one undo step each as measured on Windows (and on Mac for insert and
 * layout): one per insert, one per layout applied to inserted slides, two per slide a round trip
 * replaces, one for all adds, and one for the final batch when it writes anything. The receipt
 * predicts with the same rule, taking a file that brings the layout's twin as landing on the
 * layout; only then does the write skip slides already on it.
 */
export function predictedUndoSteps(
  ops: readonly DraftOp[],
  before: readonly string[],
  analyses: ReadonlyMap<string, LayoutAnalysis> = new Map(),
  footers: DeckFooters = noDeckFooters(),
  evenOut: readonly EvenGroup[] = [],
): number {
  const placements = placementsOf(ops);
  const inserts = ops.reduce(
    (steps, op) =>
      op.op === "insert_slides" || op.op === "replace_slide"
        ? steps + (op.twinned ? 1 : 2)
        : op.op === "duplicate_slide"
          ? steps + 1
          : steps,
    0,
  );
  const adds = ops.some((op) => op.op === "add_slide") ? 1 : 0;
  // Per slide whose copy replaces it: the insert, then the copy takes the original's place.
  const trips = new Set(
    ops.flatMap((op) => (isRoundTripDraft(op) ? [op.slideId] : [])),
  ).size;
  const moves = slideMoves(
    placedOrder(before, placements),
    intendedOrder(before, placements),
    movers(ops, (key) => key),
    leavingSlides(placements),
  );
  const finalBatch =
    moves.length > 0 ||
    ops.some(
      (op) =>
        isShapeDraftOp(op) ||
        isAddShapeOp(op) ||
        op.op === "delete_slide" ||
        op.op === "replace_slide" ||
        op.op === "change_layout" ||
        (op.op === "add_slide" && op.fill.some((fill) => fill.text !== "")),
    ) ||
    createdSlidePlans(ops, before, analyses, footers).some(
      (plan) => plan.footer !== null || plan.leftOff,
    ) ||
    evenOut.some((group) =>
      group.members.some(
        (member) => member.writeSize !== null || member.writeBox !== null,
      ),
    );
  return inserts + 2 * trips + adds + (finalBatch ? 1 : 0);
}

/** A new slide's placeholder sits where its layout placeholder does; else the same rank among its type. */
function onSlide(
  layout: readonly LayoutPlaceholder[],
  slide: readonly ShapeRead[],
): Map<LayoutPlaceholder, ShapeRead> {
  const map = new Map<LayoutPlaceholder, ShapeRead>();
  const taken = new Set<ShapeRead>();
  const take = (from: LayoutPlaceholder, to: ShapeRead | undefined) => {
    if (!to) return;
    map.set(from, to);
    taken.add(to);
  };
  for (const placeholder of layout)
    take(
      placeholder,
      slide.find(
        (shape) =>
          !taken.has(shape) &&
          shape.type === placeholder.type &&
          sameBox(shape.box, placeholder.box),
      ),
    );
  for (const type of new Set(layout.map((placeholder) => placeholder.type))) {
    const free = slide.filter(
      (shape) => shape.type === type && !taken.has(shape),
    );
    layout
      .filter(
        (placeholder) => placeholder.type === type && !map.has(placeholder),
      )
      .forEach((placeholder, i) => take(placeholder, free[i]));
  }
  return map;
}

/** What a round trip changes, in the result's words. */
function tripWhat(trip: RoundTrip): string {
  return trip.ops
    .map((op) => {
      switch (op.op) {
        case "set_notes":
          return "speaker notes";
        case "hide_slide":
          return "hidden in the slide show";
        case "unhide_slide":
          return "shown in the slide show again";
        case "set_chart_data":
          return `data of the chart “${op.chart.name}”`;
      }
    })
    .join(", ");
}

class WriteFailed extends Error {
  constructor(
    readonly phase: string,
    readonly cause: unknown,
  ) {
    super(`${phase}: ${powerpointErrorText(cause)}`);
  }
}

interface SlideRead {
  shapes: ShapeRead[];
  texts: Map<ShapeRead, string | null>;
}

/** Each slide's shapes with box and placeholder type, and its placeholders' text. */
async function readSlides(
  context: PowerPoint.RequestContext,
  slides: readonly PowerPoint.Slide[],
): Promise<(SlideRead | null)[]> {
  const lists = await readShapes(
    context,
    slides.map((slide) => slide.shapes),
    true,
    true,
  );
  const placeholders = lists.flatMap((list) =>
    list ? placeholdersOf(list) : [],
  );
  const texts = await readEach(context, placeholders, (shape) => {
    const range = shape.proxy.getTextFrameOrNullObject().textRange.load("text");
    return () => range.text;
  });
  const textOf = new Map(
    placeholders.map((shape, i) => {
      const text = texts[i];
      return [
        shape,
        failed(text) ? null : normalizePowerPointText(text),
      ] as const;
    }),
  );
  return lists.map((list) =>
    list
      ? {
          shapes: list,
          texts: new Map(
            placeholdersOf(list).map((shape) => [
              shape,
              textOf.get(shape) ?? null,
            ]),
          ),
        }
      : null,
  );
}

/** Each slide's title size as PowerPoint reports it; null where it has none or mixes sizes. */
async function readTitleSizes(
  context: PowerPoint.RequestContext,
  slideIds: readonly string[],
): Promise<(number | null)[]> {
  if (slideIds.length === 0) return [];
  const lists = await readShapes(
    context,
    slideIds.map(
      (slideId) => context.presentation.slides.getItem(slideId).shapes,
    ),
    true,
    false,
  );
  const titles = lists.map(
    (list) =>
      list &&
      placeholdersOf(list).find(
        (shape) => !!shape.type && TITLE_PLACEHOLDER_TYPES.has(shape.type),
      ),
  );
  const present = titles.flatMap((shape) => (shape ? [shape] : []));
  const sizes = await readEach(context, present, (shape) => {
    const font = shape.proxy
      .getTextFrameOrNullObject()
      .textRange.font.load("size");
    return () => font.size;
  });
  return titles.map((shape) => {
    if (!shape) return null;
    const size = sizes[present.indexOf(shape)];
    return typeof size === "number" ? size : null;
  });
}

function checksOf(
  read: SlideRead,
  analysis: LayoutAnalysis | undefined,
  slideSize: Size | null,
): { checks: PowerPointSlideChecks; followUp: boolean; emptyCount: number } {
  const placeholders = placeholdersOf(read.shapes);
  const typed = placeholders.every((shape) => shape.type !== null);
  const title = placeholders.find(
    (shape) => shape.type && TITLE_PLACEHOLDER_TYPES.has(shape.type),
  );
  const keyOf = new Map(
    [...onSlide(analysis?.placeholders ?? [], placeholders)].map(
      ([placeholder, shape]) => [shape, placeholder.key],
    ),
  );
  const subtitleKey = analysis?.frame?.subtitle
    ? `idx:${analysis.frame.subtitle.idx}`
    : null;
  const { collisions, offSlide } = slideChecks(
    read.shapes,
    analysis?.frame ? analysis.zones : [],
    slideSize,
  );
  const empty = placeholders.filter(
    (shape) =>
      !(
        shape.type &&
        (FOOTER_KINDS[shape.type] || NO_TEXT_TYPES.has(shape.type))
      ) && read.texts.get(shape) === "",
  );
  const layoutHasTitle = (analysis?.placeholders ?? []).some(
    (placeholder) =>
      placeholder.type && TITLE_PLACEHOLDER_TYPES.has(placeholder.type),
  );
  const titleOrSubtitle = (shape: ShapeRead) =>
    shape === title ||
    shape.type === "Subtitle" ||
    (subtitleKey !== null && keyOf.get(shape) === subtitleKey);
  const emptyTitleOrSubtitle = empty.some(titleOrSubtitle);
  const checks: PowerPointSlideChecks = {
    titlePlaceholder: typed ? !!title : null,
    collisions: collisions.slice(0, MAX_CHECKS),
    offSlide: offSlide.slice(0, MAX_CHECKS),
    emptyPlaceholders: empty.slice(0, MAX_CHECKS).map((shape) => ({
      id: shape.id,
      key: keyOf.get(shape) ?? null,
      name: shape.name,
      type: shape.type ?? "unknown",
    })),
    fitUnchecked: [],
  };
  return {
    checks,
    followUp:
      (typed && layoutHasTitle && !title) ||
      collisions.length > 0 ||
      offSlide.length > 0 ||
      emptyTitleOrSubtitle,
    // All of them but an empty title or subtitle, which asks for a model round already; the list
    // names at most MAX_CHECKS.
    emptyCount: empty.filter((shape) => !titleOrSubtitle(shape)).length,
  };
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/**
 * Queues, for the slides the change created: the footer `footerPlan` gives into their footer
 * placeholders (or the placeholder left off), and, left off, the text placeholders an add_slide
 * with fills did not fill or that applying a layout added and nothing filled. The title and
 * placeholders for pictures, charts, tables, media and objects stay. A footer is written even where
 * it already reads the same, so the final batch is the one the receipt counted.
 */
async function tidyCreatedSlides(
  context: PowerPoint.RequestContext,
  draft: PowerPointAcceptedChange,
  created: readonly CreatedSlide[],
  shapesBefore: ReadonlyMap<string, ReadonlySet<string>>,
): Promise<Tidy & { queued: number }> {
  const reads = await readSlides(
    context,
    created.map(({ slideId }) => context.presentation.slides.getItem(slideId)),
  );
  const result: Tidy & { queued: number } = {
    leftOff: [],
    written: new Set(),
    queued: 0,
  };
  created.forEach(({ slideId, op, layout }, i) => {
    const read = reads[i];
    if (!read) return;
    const placeholders = placeholdersOf(read.shapes);
    const fills = op.op === "add_slide" ? op.fill : [];
    const map = onSlide(
      draft.analyses.get(layout.id)?.placeholders ?? [],
      placeholders,
    );
    const filled = new Set(
      fills.flatMap((fill) => {
        const shape = map.get(fill.placeholder);
        return shape && fill.text !== "" ? [shape] : [];
      }),
    );
    for (const shape of filled) result.written.add(`${slideId}|${shape.id}`);
    const footerOf = (carried?: string | null) =>
      footerPlan(
        draft.footers,
        layout.masterId,
        anchorSlideOf(op, draft.before),
        carried,
      );
    const before = shapesBefore.get(slideId);
    const leaveOff = (shape: ShapeRead) => {
      shape.proxy.delete();
      result.leftOff.push({
        slideId,
        name: shape.name,
        type: shape.type ?? "unknown",
      });
    };
    for (const shape of placeholders) {
      if (filled.has(shape)) continue;
      const text = read.texts.get(shape);
      if (shape.type === "Footer") {
        if (op.op !== "add_slide" && text === null) continue;
        const footer = footerOf(op.op === "add_slide" ? undefined : text);
        if (footer && "leaveOff" in footer) leaveOff(shape);
        else if (footer) {
          result.written.add(`${slideId}|${shape.id}`);
          shape.proxy.textFrame.textRange.text = footer.write;
          result.queued += 1;
        }
        continue;
      }
      if (!shape.type || !LEFT_OFF_WHEN_EMPTY.has(shape.type) || text !== "")
        continue;
      if (
        op.op === "add_slide"
          ? fills.length > 0
          : !!before && !before.has(shape.id)
      )
        leaveOff(shape);
    }
  });
  return result;
}

/**
 * Writes an accepted change: re-checks what it names, inserts (each with its layout), adds, then
 * one final batch, and reads everything back. A sync that fails ends the writes; what committed
 * is reported, never retried.
 */
export async function writePowerPointChange(
  draft: PowerPointAcceptedChange,
  { signal, beforeWrite }: { signal?: AbortSignal; beforeWrite: () => void },
): Promise<PowerPointApplyResult> {
  const { ops } = draft;
  if (ops.length === 1 && ops[0].op === "apply_master")
    return writeApplyMaster(draft, ops[0], { signal, beforeWrite });
  let committed = 0;
  let trips: RoundTrip[] = [];
  /** The round trip whose last sync is running; a failure there may have run part of it. */
  let tripInFlight: RoundTrip | null = null;
  const failure: { error: WriteFailed | null } = { error: null };
  try {
    return await runPowerPoint(
      async (context): Promise<PowerPointApplyResult> => {
        const { presentation } = context;
        const loadIds = async () => {
          const slides = presentation.slides.load("items/id");
          await context.sync();
          return slides.items.map((slide) => slide.id);
        };
        const writeSync = async (phase: string) => {
          try {
            await context.sync();
          } catch (error) {
            throw new WriteFailed(phase, error);
          }
          committed += 1;
        };

        // R1: nothing is written unless everything the change names is still there.
        const live = await loadIds();
        const { layouts: liveLayouts } = await readAllLayouts(context);
        const layoutIds = new Set(liveLayouts.map(({ layout }) => layout.id));
        const countsBefore = layoutCounts(liveLayouts);
        const leftOut = [
          ...draft.slideIds
            .filter((id) => !live.includes(id))
            .map(
              (id) =>
                `slide ${draft.before.indexOf(id) + 1}: deleted since the check`,
            ),
          ...[...new Set(ops.flatMap(opLayouts))]
            .filter((layout) => !layoutIds.has(layout.id))
            .map(
              (layout) =>
                `layout ${layout.name}: no longer in the presentation`,
            ),
        ];
        const recheck =
          leftOut.length === 0
            ? await recheckShapes(context, draft)
            : {
                leftOut: [],
                targets: noShapeTargets(),
              };
        leftOut.push(...recheck.leftOut);
        const addBefore =
          leftOut.length === 0
            ? await readShapeIdsBefore(context, draft)
            : new Map<string, Set<string>>();
        const prepared =
          leftOut.length === 0
            ? await prepareRoundTrips(
                context,
                ops,
                (slideId) => draft.before.indexOf(slideId) + 1,
              )
            : { trips: [], leftOut: [] };
        trips = prepared.trips;
        leftOut.push(...prepared.leftOut);
        if (leftOut.length > 0)
          return {
            status: "stale",
            reason: "deck_changed",
            left_out: listed(leftOut),
          };
        if (signal?.aborted) return { status: "failed", reason: "stopped" };

        beforeWrite();
        const ids = new Map<string, string>();
        const id = (key: string) => ids.get(key) ?? key;
        const ran = new Set<number>();
        let layoutInFlight: { slideId: string; layoutId: string }[] = [];
        const created: CreatedSlide[] = [];
        /** Each new slide's shapes before its layout was applied, by slide id. */
        const shapesBefore = new Map<string, Set<string>>();
        let tidy: Tidy = { leftOff: [], written: new Set() };
        /** Fills the plan-time fit grew or shrank, by slide id. */
        const fitFlags = new Map<string, string[]>();
        let evenedOut: ReturnType<typeof queueEvenOut> | null = null;
        /** The layouts deleted slides leave, and where those that are the last on one go first. */
        let keep: KeepPlan = { keepers: new Map(), from: new Map() };
        /** The deletes a failed final batch did not reach, run again after it. */
        let late: LateDeletes = {
          tried: new Set(),
          steps: 0,
          plain: new Set(),
        };
        let current = live;
        /** The slides not in `current`, which it brings up to date. */
        const freshSlides = async () => {
          const known = new Set(current);
          const slides = presentation.slides.load("items/id,items/layout/id");
          await context.sync();
          current = slides.items.map((slide) => slide.id);
          return slides.items.filter((slide) => !known.has(slide.id));
        };
        const layoutProxy = (layout: { id: string; masterId: string }) =>
          presentation.slideMasters
            .getItem(layout.masterId)
            .layouts.getItem(layout.id);
        try {
          // A copy is the slide's own one-slide export, taken before anything is written.
          const duplicates = ops.filter((op) => op.op === "duplicate_slide");
          const exported = await readEach(context, duplicates, (op) => {
            const copy = presentation.slides
              .getItem(op.slideId)
              .exportAsBase64();
            return () => copy.value;
          });
          const copies = new Map(
            duplicates.flatMap((op, i) => {
              const copy = exported[i];
              return failed(copy) || !copy ? [] : [[op.index, copy] as const];
            }),
          );
          // A copy goes in without its master's and layouts' links to custom XML, which PowerPoint
          // for Windows refuses to insert; the slide's own links stay.
          for (const [index, copy] of copies) {
            const bytes = Uint8Array.from(atob(copy), (c) => c.charCodeAt(0));
            const clean = await withoutCustomXmlLinks(bytes, {
              scope: "design",
            }).catch(() => null);
            if (clean) copies.set(index, bytesToBase64(clean));
          }
          // Each round trip's copy goes right after its slide, is checked, and takes the slide's
          // place in a sync of its own: no later write leaves both slides standing.
          const copyOf = new Map<string, string>();
          for (const trip of trips) {
            presentation.insertSlidesFromBase64(roundTripBase64(trip), {
              formatting: "UseDestinationTheme",
              targetSlideId: trip.slideId,
            });
            await writeSync("insert");
            const fresh = await freshSlides();
            trip.added = fresh.length;
            if (fresh.length !== 1) continue;
            trip.copyId = fresh[0].id;
            trip.copyLayoutId = fresh[0].layout.id;
            ids.set(newSlideKey(trip.index), trip.copyId);
            await checkCopy(context, trip);
            tripInFlight = trip;
            if (queueRoundTripFinish(context, trip, layoutProxy) > 0)
              await writeSync("replace");
            tripInFlight = null;
            const gone = tripApplied(trip) ? trip.slideId : trip.copyId;
            current = current.filter((slideId) => slideId !== gone);
            if (!tripApplied(trip)) continue;
            copyOf.set(trip.slideId, trip.copyId);
            for (const op of trip.ops) ran.add(op.index);
          }

          // Inserts, each followed by its layout, in list order.
          const chainEnd = new Map<string, string>();
          for (const op of ops) {
            if (
              op.op !== "insert_slides" &&
              op.op !== "replace_slide" &&
              op.op !== "duplicate_slide"
            )
              continue;
            const base64 =
              op.op === "duplicate_slide"
                ? copies.get(op.index)
                : op.file.base64;
            if (base64 === undefined) continue;
            const anchor = op.op === "replace_slide" ? op.slideId : op.anchor;
            const target =
              chainEnd.get(anchor) ??
              (anchor === START
                ? undefined
                : anchor === END
                  ? current.at(-1)
                  : (copyOf.get(anchor) ?? anchor));
            presentation.insertSlidesFromBase64(base64, {
              formatting: "UseDestinationTheme",
              ...(target ? { targetSlideId: target } : {}),
            });
            await writeSync("insert");
            const fresh = await freshSlides();
            const added = fresh.map((slide) => slide.id);
            added.forEach((slideId, k) =>
              ids.set(newSlideKey(op.index, k), slideId),
            );
            if (added.length > 0) chainEnd.set(anchor, added.at(-1)!);
            // Slides already on their layout skip it where the file brings twins or keeps its own
            // layouts, as the receipt counted.
            const targets =
              op.op === "insert_slides" ? op.layouts : [op.layout];
            const copy = op.op === "duplicate_slide";
            const skip =
              copy ||
              op.twinned ||
              (op.op === "insert_slides" && op.ownLayouts);
            // A copy keeps the footers and placeholders of the slide it copies.
            if (!copy)
              fresh.forEach((slide, k) =>
                created.push({
                  slideId: slide.id,
                  op,
                  layout: targets[Math.min(k, targets.length - 1)],
                }),
              );
            const elsewhere = fresh.flatMap((slide, k) => {
              const layout = targets[Math.min(k, targets.length - 1)];
              return skip && slide.layout.id === layout.id
                ? []
                : [{ slideId: slide.id, layout }];
            });
            if (elsewhere.length > 0) {
              const lists = await readShapes(
                context,
                elsewhere.map(
                  ({ slideId }) => presentation.slides.getItem(slideId).shapes,
                ),
                false,
                false,
              );
              elsewhere.forEach(({ slideId }, i) =>
                shapesBefore.set(
                  slideId,
                  new Set((lists[i] ?? []).map((shape) => shape.id)),
                ),
              );
            }
            for (const { slideId, layout } of elsewhere)
              presentation.slides
                .getItem(slideId)
                .applyLayout(layoutProxy(layout));
            layoutInFlight = elsewhere.map(({ slideId, layout }) => ({
              slideId,
              layoutId: layout.id,
            }));
            if (elsewhere.length > 0) await writeSync("layout");
            layoutInFlight = [];
            // A replacement whose insert added no slide keeps its old slide.
            if (added.length === (copy ? 1 : op.file.slideCount))
              ran.add(op.index);
          }

          const adds = ops.filter((op) => op.op === "add_slide");
          const fillTargets: {
            op: DraftOp & { op: "add_slide" };
            shapes: ShapeRead[];
          }[] = [];
          if (adds.length > 0) {
            for (const op of adds)
              presentation.slides.add({
                layoutId: op.layout.id,
                slideMasterId: op.layout.masterId,
              });
            await writeSync("add");
            const fresh = await freshSlides();
            // The order of several adds in one sync is not documented: match by layout first.
            const matched = adds.map((op) => {
              const slide = fresh.find(
                (item) => item.layout.id === op.layout.id,
              );
              if (slide) fresh.splice(fresh.indexOf(slide), 1);
              return slide;
            });
            const lists = await readShapes(
              context,
              matched.flatMap((slide) => (slide ? [slide.shapes] : [])),
              true,
              true,
            );
            let next = 0;
            adds.forEach((op, i) => {
              const slide = matched[i];
              if (!slide) return;
              ids.set(newSlideKey(op.index), slide.id);
              ran.add(op.index);
              created.push({ slideId: slide.id, op, layout: op.layout });
              fillTargets.push({
                op,
                shapes: placeholdersOf(lists[next++] ?? []),
              });
            });
          }

          // The final batch: fills, footers and tidy-up of created slides, text, boxes, cells,
          // layouts, moves, deletes, autofit, in one sync. What it reads, it reads first.
          let queued = 0;
          const present = new Set(current);
          const leaving = new Set(
            ops.flatMap((op) =>
              op.op === "delete_slide" ||
              (op.op === "replace_slide" && ran.has(op.index))
                ? [op.slideId]
                : [],
            ),
          );
          // A slide that is the last on its layout goes onto a staying slide's layout before it
          // is deleted, so PowerPoint keeps the layout (powerpointKeepLayouts).
          if (leaving.size > 0)
            keep = await readKeepers(context, current, leaving, ops);
          const evenTargets =
            draft.evenOut && draft.evenOut.length > 0
              ? await readEvenTargets(
                  context,
                  draft.evenOut,
                  draft.analyses,
                  (sample) => {
                    const slideId = sample.created
                      ? ids.get(sample.slide)
                      : sample.slide;
                    return slideId && present.has(slideId) ? slideId : null;
                  },
                )
              : [];
          if (created.length > 0) {
            const done = await tidyCreatedSlides(
              context,
              draft,
              created,
              shapesBefore,
            );
            tidy = done;
            queued += done.leftOff.length + done.queued;
          }
          for (const { op, shapes } of fillTargets) {
            const map = onSlide(
              draft.analyses.get(op.layout.id)?.placeholders ?? [],
              shapes,
            );
            for (const fill of op.fill) {
              const shape = map.get(fill.placeholder);
              if (!shape || fill.text === "") continue;
              shape.proxy.textFrame.textRange.text = fill.text;
              queued += 1;
              const { size, box } = fitWrites(fill.fit);
              if (size !== undefined)
                shape.proxy.textFrame.textRange.font.size = size;
              if (box)
                Object.assign(shape.proxy, {
                  left: box.left,
                  top: box.top,
                  width: box.width,
                  height: box.height,
                });
              const slideId = ids.get(newSlideKey(op.index));
              const face =
                fill.fit && fill.fit.kind !== "unchecked"
                  ? unknownFace(fill.placeholder.style?.face)
                  : null;
              if (slideId && fill.fit && (fill.fit.kind !== "fits" || face))
                fitFlags.set(slideId, [
                  ...(fitFlags.get(slideId) ?? []),
                  ...(fill.fit.kind !== "fits"
                    ? [`${fill.key}:${fill.fit.kind}`]
                    : []),
                  ...(face ? [`unknown_face:${face}`] : []),
                ]);
            }
          }
          const evened = queueEvenOut(
            evenTargets,
            draft.analyses,
            (slideId) => current.indexOf(slideId) + 1,
          );
          queued += evened.queued;
          evenedOut = evened;
          queued += queueShapeWrites(draft, recheck.targets);
          queued += queueShapeAdds(context, draft);
          for (const op of ops)
            if (op.op === "change_layout") {
              presentation.slides
                .getItem(op.slideId)
                .applyLayout(layoutProxy(op.layout));
              queued += 1;
            }
          const target = intendedOrder(
            live,
            placementsRun(ops, ran),
            id,
          ).filter((slideId) => current.includes(slideId));
          for (const move of slideMoves(
            current,
            target,
            movers(ops, id),
            leaving,
          )) {
            presentation.slides.getItem(move.slideId).moveTo(move.index);
            queued += 1;
          }
          for (const slideId of leaving) {
            const slide = presentation.slides.getItem(slideId);
            const keeper = keep.keepers.get(slideId);
            if (keeper) {
              slide.applyLayout(
                layoutProxy({ id: keeper.layoutId, masterId: keeper.masterId }),
              );
              queued += 1;
            }
            slide.delete();
            queued += 1;
          }
          queued += queueAutoFit(draft, recheck.targets);
          if (queued > 0)
            try {
              await writeSync("final");
            } catch (error) {
              // A refused move must not keep a slide from going (deleteUnreached).
              if (keep.keepers.size > 0)
                late = await deleteUnreached(context, keep);
              throw error;
            }
          for (const op of ops) if (!isNew(op)) ran.add(op.index);
        } catch (error) {
          // A batch is no transaction: a failed write sync may have run its first commands.
          if (committed === 0 && !(error instanceof WriteFailed)) throw error;
          failure.error =
            error instanceof WriteFailed
              ? error
              : new WriteFailed("read", error);
        }

        return verify(context, draft, {
          live,
          ids,
          ran,
          trips,
          tripInFlight,
          countsBefore,
          layoutIdsBefore: layoutIds,
          layoutsBefore: liveLayouts.map(({ master, layout }) => ({
            masterId: master.id,
            master: master.name,
            layoutId: layout.id,
            layout: layout.name,
          })),
          tidy,
          committed,
          writeError: failure.error,
          layoutInFlight,
          shapeTargets: recheck.targets,
          addBefore,
          fitFlags,
          evened: evenedOut,
          from: keep.from,
          late,
        });
      },
    );
  } catch (error) {
    const phase =
      error instanceof WriteFailed
        ? error.phase
        : (failure.error?.phase ?? null);
    if (committed === 0 && !phase)
      return { status: "failed", reason: "host_error:check" };
    return {
      status: "unconfirmed",
      reason: `host_error:${phase ?? "verify"}`,
      undo_steps: committed,
      ...(phase && phase !== "read"
        ? {
            warnings: [
              "The write that failed may have changed part of the slides; that would take one more Undo press.",
            ],
          }
        : {}),
      needs_follow_up: true,
    };
  }
}

interface KeepPlan {
  /** Where each deleted slide that is the last on its layout goes first. */
  keepers: Map<string, { layoutId: string; masterId: string }>;
  /** The layout each deleted slide sits on before the final batch. */
  from: Map<string, string>;
}

/**
 * The layout each deleted slide goes onto first, where it is the last on its own: read before the
 * final batch queues anything, with the layouts that batch's change_layout ops give. A read that
 * fails moves nothing; the receipt then names a layout PowerPoint took along.
 */
async function readKeepers(
  context: PowerPoint.RequestContext,
  current: readonly string[],
  leaving: ReadonlySet<string>,
  ops: readonly DraftOp[],
): Promise<KeepPlan> {
  try {
    const slides = context.presentation.slides.load(
      "items/id,items/layout/id,items/slideMaster/id",
    );
    await context.sync();
    const moved = new Map(
      ops.flatMap((op) =>
        op.op === "change_layout" ? [[op.slideId, op.layout] as const] : [],
      ),
    );
    const live = new Set(current);
    const keepers = layoutKeepers(
      slides.items
        .filter((slide) => live.has(slide.id))
        .map((slide) => {
          const layout = moved.get(slide.id);
          return layout && !leaving.has(slide.id)
            ? { id: slide.id, layoutId: layout.id, masterId: layout.masterId }
            : {
                id: slide.id,
                layoutId: slide.layout.id,
                masterId: slide.slideMaster.id,
              };
        }),
      leaving,
    );
    const from = new Map(
      slides.items.flatMap((slide) =>
        leaving.has(slide.id) ? [[slide.id, slide.layout.id] as const] : [],
      ),
    );
    return { keepers, from };
  } catch {
    return { keepers: new Map(), from: new Map() };
  }
}

interface LateDeletes {
  /** The deleted slides the failed final batch did not reach, tried again. */
  tried: Set<string>;
  /** The syncs that tried them and changed the deck: Undo steps of their own. */
  steps: number;
  /** Those that went without the move they needed, after PowerPoint refused one. */
  plain: Set<string>;
}

/**
 * After a final batch that failed with moves queued, where a move did not land: the deletes the
 * batch did not reach (slides still on the layout they had) run once more, each with its move,
 * worked out again from the deck as it is now. Where PowerPoint refuses a move there, the slides
 * left go plainly in one more sync, so a refused move never keeps a slide from going; PowerPoint
 * may then take a layout along, which the receipt names. A slide that moved and stayed was refused
 * its delete, and is left. After one refused move the rest go plainly too, so there are at most two
 * more syncs. The batch may also have stopped earlier for another reason: the deletes still run,
 * with their moves.
 */
async function deleteUnreached(
  context: PowerPoint.RequestContext,
  { keepers, from }: KeepPlan,
): Promise<LateDeletes> {
  const late: LateDeletes = { tried: new Set(), steps: 0, plain: new Set() };
  const { slides } = context.presentation;
  const read = async () => {
    const items = slides.load("items/id,items/layout/id,items/slideMaster/id");
    await context.sync();
    return new Map(
      items.items.map((slide) => [
        slide.id,
        {
          id: slide.id,
          layoutId: slide.layout.id,
          masterId: slide.slideMaster.id,
        },
      ]),
    );
  };
  try {
    const deck = await read();
    const onOwn = (now: typeof deck, slideId: string) =>
      now.get(slideId)?.layoutId === from.get(slideId);
    if (![...keepers.keys()].some((slideId) => onOwn(deck, slideId)))
      return late;
    // In deck order, which the retry queues them in and reads the refused command by.
    for (const slideId of from.keys())
      if (onOwn(deck, slideId)) late.tried.add(slideId);
    const again = layoutKeepers([...deck.values()], late.tried);
    for (const slideId of late.tried) {
      const keeper = again.get(slideId);
      const slide = slides.getItem(slideId);
      if (keeper)
        slide.applyLayout(
          context.presentation.slideMasters
            .getItem(keeper.masterId)
            .layouts.getItem(keeper.layoutId),
        );
      slide.delete();
    }
    try {
      await context.sync();
      late.steps = 1;
      return late;
    } catch {
      // What landed is read below.
    }
    const after = await read();
    if ([...late.tried].some((slideId) => !onOwn(after, slideId)))
      late.steps = 1;
    // The first slide still there shows which command PowerPoint refused: its move, where it has
    // one and is still on its own layout.
    const stuck = [...late.tried].find((slideId) => after.has(slideId));
    if (!stuck || !again.has(stuck) || !onOwn(after, stuck)) return late;
    const left = [...late.tried].filter((slideId) => onOwn(after, slideId));
    for (const slideId of left) slides.getItem(slideId).delete();
    let last: typeof deck | null = null;
    try {
      await context.sync();
    } catch {
      last = await read();
    }
    const went = left.filter((slideId) => !last?.has(slideId));
    if (went.length > 0) late.steps += 1;
    for (const slideId of went) if (again.has(slideId)) late.plain.add(slideId);
    return late;
  } catch {
    // A read that failed: the receipt counts what it can see.
    return late;
  }
}

function layoutCounts(layouts: { master: PowerPoint.SlideMaster }[]) {
  const counts = new Map<string, number>();
  for (const { master } of layouts)
    counts.set(master.id, (counts.get(master.id) ?? 0) + 1);
  return counts;
}

/** R3: reads the deck back and compares it with what the change intended. */
async function verify(
  context: PowerPoint.RequestContext,
  draft: PowerPointAcceptedChange,
  {
    live,
    ids,
    ran,
    trips,
    tripInFlight,
    countsBefore,
    layoutIdsBefore,
    layoutsBefore,
    tidy,
    committed,
    writeError,
    layoutInFlight,
    shapeTargets,
    addBefore,
    fitFlags,
    evened,
    from,
    late,
  }: {
    live: string[];
    ids: Map<string, string>;
    ran: Set<number>;
    trips: RoundTrip[];
    /** The round trip whose own last sync failed. */
    tripInFlight: RoundTrip | null;
    countsBefore: Map<string, number>;
    layoutIdsBefore: ReadonlySet<string>;
    /** Every master's layouts before the write, to name one PowerPoint took along with a slide. */
    layoutsBefore: {
      masterId: string;
      master: string;
      layoutId: string;
      layout: string;
    }[];
    tidy: Tidy;
    committed: number;
    writeError: WriteFailed | null;
    /** The new slides and their layouts of a layout sync that failed. */
    layoutInFlight: { slideId: string; layoutId: string }[];
    shapeTargets: ShapeTargets;
    /** Shape ids of the slides that get new shapes, as they were before the write. */
    addBefore: ReadonlyMap<string, ReadonlySet<string>>;
    fitFlags: ReadonlyMap<string, string[]>;
    evened: ReturnType<typeof queueEvenOut> | null;
    /** The layout each deleted slide had, to name one that moved but stayed. */
    from: ReadonlyMap<string, string>;
    /** The deletes a failed final batch did not reach, run again after it. */
    late: LateDeletes;
  },
): Promise<PowerPointApplyResult> {
  const { ops } = draft;
  const { presentation } = context;
  const slides = presentation.slides.load(
    "items/id,items/layout/id,items/layout/name",
  );
  await context.sync();
  const { layouts } = await readAllLayouts(context);
  const [size] = await readEach(context, [presentation], (p) => {
    const setup = p.pageSetup.load("slideWidth,slideHeight");
    return () => ({ width: setup.slideWidth, height: setup.slideHeight });
  });
  const slideSize = size && !failed(size) ? size : null;
  const order = slides.items.map((slide) => slide.id);
  const byId = new Map(slides.items.map((slide) => [slide.id, slide]));
  const position = (slideId: string) => order.indexOf(slideId) + 1;
  const oldPosition = (slideId: string) => draft.before.indexOf(slideId) + 1;
  const layoutName = (slideId: string) => byId.get(slideId)?.layout.name ?? "";

  const changed: string[] = [];
  const leftOut: string[] = [];
  const warnings: string[] = [];
  let followUpFromAdds = false;
  const reports: PowerPointSlideReport[] = [];
  const checked: { slideId: string; layoutId: string }[] = [];
  const fills: { slideId: string; fill: DraftOp & { op: "add_slide" } }[] = [];
  const known = new Set([...live, ...ids.values()]);
  // New slides the writes did not get to name, after a failed write sync or read.
  const strangers = order.filter((slideId) => !known.has(slideId));
  let unsure = false;
  let finalLanded = false;
  let layoutMissed = false;
  const intended = intendedOrder(
    live,
    placementsRun(ops, ran),
    (key) => ids.get(key) ?? key,
  );
  const intendedSet = new Set(intended);
  const before = (list: readonly string[], slideId: string) =>
    list[list.indexOf(slideId) - 1] ?? START;
  const sitsAsIntended = (slideId: string) =>
    before(
      order.filter((item) => intendedSet.has(item)),
      slideId,
    ) ===
    before(
      intended.filter((item) => byId.has(item)),
      slideId,
    );

  // Operations whose result the checks did not confirm: the card lists them apart.
  const uncertain = new Set<number>();
  for (const op of ops) {
    const done = ran.has(op.index);
    const lost = leftOut.length;
    const verifyOp = () => {
      switch (op.op) {
        case "insert_slides":
        case "replace_slide":
        case "add_slide": {
          const keys = Array.from(
            { length: op.op === "insert_slides" ? op.file.slideCount : 1 },
            (_, k) => newSlideKey(op.index, k),
          );
          const targets: LayoutRef[] =
            op.op === "insert_slides" ? op.layouts : [op.layout];
          const made = keys.flatMap((key, k) => {
            const slideId = ids.get(key);
            return slideId && byId.has(slideId)
              ? [{ slideId, layout: targets[Math.min(k, targets.length - 1)] }]
              : [];
          });
          if (made.length < keys.length && strangers.length > 0) {
            unsure = true;
            const at = strangers.map(position).join(", ");
            leftOut.push(
              op.op === "replace_slide"
                ? `slide ${oldPosition(op.slideId)}: replacement not confirmed, and the presentation has new slides at ${at}: read the slides before you replace it again`
                : `${keys.length - made.length} of ${plural(keys.length, "new slide")}: not confirmed, and the presentation has new slides at ${at}: read the slides before you add them again`,
            );
          } else if (made.length < keys.length) {
            const what =
              op.op === "add_slide"
                ? "the new slide was not added"
                : "the file was not inserted";
            leftOut.push(
              op.op === "replace_slide"
                ? `slide ${oldPosition(op.slideId)}: not replaced`
                : `${keys.length - made.length} of ${plural(keys.length, "new slide")}: ${what}`,
            );
          }
          if (
            op.op === "replace_slide" &&
            done &&
            !byId.has(op.slideId) &&
            !late.tried.has(op.slideId)
          )
            finalLanded = true;
          if (
            op.op === "replace_slide" &&
            made.length > 0 &&
            byId.has(op.slideId)
          )
            leftOut.push(
              `slide ${oldPosition(op.slideId)}: the old slide is still there`,
            );
          const change =
            op.op === "insert_slides"
              ? "inserted"
              : op.op === "add_slide"
                ? "added"
                : "replaced";
          for (const { slideId, layout } of made) {
            const layoutOk = byId.get(slideId)?.layout.id === layout.id;
            if (!layoutOk) {
              layoutMissed = true;
              leftOut.push(
                `slide ${position(slideId)}: layout ${layout.name} not applied`,
              );
            }
            changed.push(
              change === "replaced"
                ? `slide ${position(slideId)}: replaced, layout ${layoutName(slideId)}`
                : `slide ${position(slideId)} (new): ${change}, layout ${layoutName(slideId)}`,
            );
            reports.push({
              id: slideId,
              position: position(slideId),
              change,
              layout: layoutName(slideId),
            });
            checked.push({ slideId, layoutId: layout.id });
            if (op.op === "add_slide") fills.push({ slideId, fill: op });
          }
          break;
        }
        case "duplicate_slide": {
          const slideId = ids.get(newSlideKey(op.index));
          if (slideId && byId.has(slideId)) {
            if (byId.get(slideId)?.layout.id !== op.layout.id) {
              layoutMissed = true;
              leftOut.push(
                `slide ${position(slideId)}: layout ${op.layout.name} not kept`,
              );
            }
            changed.push(
              `slide ${position(slideId)} (new): copy of slide ${oldPosition(op.slideId)}`,
            );
            reports.push({
              id: slideId,
              position: position(slideId),
              change: "duplicated",
              layout: layoutName(slideId),
            });
          } else if (strangers.length > 0) {
            unsure = true;
            leftOut.push(
              `copy of slide ${oldPosition(op.slideId)}: not confirmed, and the presentation has new slides at ${strangers.map(position).join(", ")}: read the slides before you copy it again`,
            );
          } else leftOut.push(`slide ${oldPosition(op.slideId)}: not copied`);
          break;
        }
        case "delete_slide":
          if (byId.has(op.slideId))
            leftOut.push(`slide ${oldPosition(op.slideId)}: not deleted`);
          else {
            changed.push(`slide ${oldPosition(op.slideId)}: deleted`);
            if (!late.tried.has(op.slideId)) finalLanded = true;
          }
          break;
        case "move_slide":
          if (
            byId.has(op.slideId) &&
            (done ||
              (writeError?.phase === "final" && sitsAsIntended(op.slideId)))
          ) {
            finalLanded = true;
            changed.push(
              `slide ${position(op.slideId)}: moved from ${oldPosition(op.slideId)}`,
            );
            reports.push({
              id: op.slideId,
              position: position(op.slideId),
              change: "moved",
              layout: layoutName(op.slideId),
            });
          } else leftOut.push(`slide ${oldPosition(op.slideId)}: not moved`);
          break;
        case "change_layout":
          if (byId.get(op.slideId)?.layout.id === op.layout.id) {
            finalLanded = true;
            changed.push(
              `slide ${position(op.slideId)}: layout ${op.layout.name}`,
            );
            reports.push({
              id: op.slideId,
              position: position(op.slideId),
              change: "layout",
              layout: op.layout.name,
            });
            checked.push({ slideId: op.slideId, layoutId: op.layout.id });
          } else
            leftOut.push(
              `slide ${oldPosition(op.slideId)}: layout ${op.layout.name} not applied`,
            );
          break;
      }
    };
    verifyOp();
    if (leftOut.length > lost) uncertain.add(op.index);
  }

  const replacedSlideIds: Record<string, string> = {};
  for (const trip of trips) {
    const lost = leftOut.length;
    try {
      verifyTrip(trip);
    } finally {
      // The slide's notes, chart data or hidden state go in its copy together.
      if (leftOut.length > lost)
        for (const op of ops)
          if (isRoundTripDraft(op) && op.slideId === trip.slideId)
            uncertain.add(op.index);
    }
  }

  function verifyTrip(trip: RoundTrip) {
    const at = `slide ${oldPosition(trip.slideId)}`;
    const what = tripWhat(trip);
    if (trip.added > 1) {
      unsure = true;
      leftOut.push(
        `${at}: not confirmed, as inserting its updated copy added ${trip.added} slides: read the slides before you change it again`,
      );
      return;
    }
    if (!trip.copyId && strangers.length > 0) {
      unsure = true;
      leftOut.push(
        `${at}: not confirmed, and the presentation has new slides at ${strangers.map(position).join(", ")}: read the slides before you change it again`,
      );
      return;
    }
    if (!trip.copyId) {
      leftOut.push(
        `${at}: ${what} not changed, as PowerPoint did not insert the updated copy`,
      );
      return;
    }
    if (!tripApplied(trip)) {
      leftOut.push(
        trip.lost?.length
          ? `${at}: ${what} not changed, as PowerPoint's copy of the slide lost ${trip.lost.join(", ")}; the slide stays as it was`
          : `${at}: ${what} not changed, as the slide was edited while the change was written, or PowerPoint did not hand it over again; the slide stays as it was: read it again before you change it`,
      );
      if (byId.has(trip.copyId))
        leftOut.push(
          `slide ${position(trip.copyId)}: the copy that was not used is still there`,
        );
      return;
    }
    // Replaced only where the original is gone; else both stand, and the result says which is which.
    if (byId.has(trip.slideId)) {
      leftOut.push(
        byId.has(trip.copyId)
          ? `${at}: ${what} written to its updated copy at slide ${position(trip.copyId)}, but the old slide is still there at slide ${position(trip.slideId)}`
          : `${at}: ${what} not changed; the slide stays as it was`,
      );
      return;
    }
    if (!byId.has(trip.copyId)) {
      unsure = true;
      leftOut.push(
        `${at}: not confirmed, as neither the slide nor its updated copy is in the presentation: read the slides before you change it again`,
      );
      return;
    }
    changed.push(
      `slide ${position(trip.copyId)}: ${what} changed; the slide was replaced by an updated copy`,
    );
    reports.push({
      id: trip.copyId,
      position: position(trip.copyId),
      change: "updated",
      layout: layoutName(trip.copyId),
      replaces: trip.slideId,
    });
    if (byId.get(trip.copyId)?.layout.id !== trip.layoutId)
      leftOut.push(
        `slide ${position(trip.copyId)}: the old slide's layout was not applied to its copy`,
      );
    replacedSlideIds[trip.slideId] = trip.copyId;
    rememberReplacedSlide(trip.slideId, trip.copyId);
  }

  const edited = await verifyShapes(context, draft, {
    targets: shapeTargets,
    slideSize,
    position,
    layoutName,
  });
  changed.push(...edited.changed);
  leftOut.push(...edited.leftOut);
  for (const index of edited.missed) uncertain.add(index);
  // Written, but the check could not read them back (a removal whose neighbours' looks PowerPoint
  // did not hand over): not confirmed, rather than made or not made.
  const unconfirmedOps = new Set(edited.unconfirmed);
  const missedCells = new Set(edited.missedCells);
  warnings.push(...edited.warnings);
  if (edited.changed.length > 0) finalLanded = true;
  for (const report of edited.reports) {
    const moved = reports.find((item) => item.id === report.id);
    if (moved) Object.assign(moved, report);
    else reports.push(report);
  }
  const added = await verifyShapeAdds(context, draft, addBefore, {
    slideSize,
    position,
    layoutName,
  });
  changed.push(...added.changed);
  leftOut.push(...added.leftOut);
  for (const index of added.missed) uncertain.add(index);
  if (added.newShapes.length > 0) finalLanded = true;
  followUpFromAdds = added.followUp;
  for (const report of added.reports) {
    const known = reports.find((item) => item.id === report.id);
    if (!known) reports.push(report);
    else if (known.checks && report.checks) {
      known.checks.offSlide.push(...report.checks.offSlide);
      known.checks.overlaps = [
        ...(known.checks.overlaps ?? []),
        ...(report.checks.overlaps ?? []),
      ];
    } else known.checks ??= report.checks;
  }

  const orderOk =
    intended.length === order.length &&
    intended.every((slideId, i) => order[i] === slideId);
  if (!orderOk && leftOut.length === 0)
    leftOut.push("the slide order differs from the one intended");
  // Where the order is not the intended one, no move of the change is confirmed.
  if (!orderOk)
    for (const op of ops) if (op.op === "move_slide") uncertain.add(op.index);

  const reads = await readSlides(
    context,
    checked.map(({ slideId }) => presentation.slides.getItem(slideId)),
  );
  let followUp = edited.followUp || followUpFromAdds;
  const open = new Map<string, SlideOpenChecks>();
  checked.forEach(({ slideId, layoutId }, i) => {
    const read = reads[i];
    const report = reports.find(
      (item) => item.id === slideId && item.change !== "moved",
    );
    if (!read || !report) return;
    const {
      checks,
      followUp: flag,
      emptyCount,
    } = checksOf(read, draft.analyses.get(layoutId), slideSize);
    report.checks = checks;
    followUp ||= flag;
    const analysis = draft.analyses.get(layoutId);
    const placeholders = placeholdersOf(read.shapes);
    const map = onSlide(analysis?.placeholders ?? [], placeholders);
    const isCreated =
      report.change === "inserted" ||
      report.change === "added" ||
      report.change === "replaced";
    let footersMissing = false;
    if (isCreated) {
      const templateText = [...map].flatMap(([layoutPlaceholder, shape]) => {
        const own = layoutPlaceholder.text;
        const text = read.texts.get(shape);
        const isTitle = !!shape.type && TITLE_PLACEHOLDER_TYPES.has(shape.type);
        // Footer, date and slide number are the deck's own lines, checked as footers below.
        return own &&
          text &&
          !(shape.type && FOOTER_KINDS[shape.type]) &&
          normalized(own) === normalized(text) &&
          !tidy.written.has(`${slideId}|${shape.id}`) &&
          !(report.change !== "added" && isTitle)
          ? [
              {
                id: shape.id,
                key: layoutPlaceholder.key,
                name: shape.name,
                type: shape.type ?? "unknown",
              },
            ]
          : [];
      });
      if (templateText.length > 0) {
        checks.templateText = templateText.slice(0, MAX_CHECKS);
        followUp = true;
      }
      const carried =
        draft.footers.masters.get(analysis?.master.id ?? "")?.carried ?? [];
      const leftOffHere = new Set(
        tidy.leftOff.flatMap((item) =>
          item.slideId === slideId ? [item.type] : [],
        ),
      );
      // A layout without a placeholder of that kind (often a title, chapter or closing layout)
      // never shows it, whatever the master's header and footer settings say: nothing is missing.
      const layoutPlaceholders = analysis?.placeholders ?? null;
      footersMissing = (analysis?.shownFooters ?? []).some(
        (type) =>
          carried.includes(type) &&
          !leftOffHere.has(type) &&
          (layoutPlaceholders === null ||
            layoutPlaceholders.some((item) => item.type === type)) &&
          !placeholders.some((shape) => shape.type === type),
      );
    }
    const fill = fills.find((item) => item.slideId === slideId)?.fill;
    for (const entry of fill?.fill ?? []) {
      if (entry.text === "") continue;
      const shape = map.get(entry.placeholder);
      if (shape && read.texts.get(shape) === entry.text) finalLanded = true;
      else if (
        !shape &&
        entry.placeholder.type &&
        FOOTER_KINDS[entry.placeholder.type]
      )
        footersMissing = true;
      else
        leftOut.push(
          `slide ${position(slideId)} (new): placeholder ${entry.key} not filled`,
        );
    }
    if (footersMissing) checks.footers = "missing";
    open.set(slideId, {
      slide: position(slideId),
      empty: emptyCount,
      noFooter:
        footersMissing &&
        !footerlessSlide(analysis, {
          placeholderTypes: placeholders.map((shape) => shape.type),
          ownShapes: read.shapes.length - placeholders.length,
        }),
    });
  });
  const openChecks = openChecksOf([...open.values()]);
  if (evened) {
    leftOut.push(...evened.leftOut);
    const deckSlides = [...evened.touched].filter(
      ([slideId]) =>
        byId.has(slideId) && !reports.some((item) => item.id === slideId),
    );
    // After a failed final sync, only a title size read back as queued shows the write landed.
    const readBack =
      writeError?.phase === "final"
        ? await readTitleSizes(
            context,
            deckSlides.map(([slideId]) => slideId),
          )
        : null;
    for (const [i, [slideId, size]] of deckSlides.entries()) {
      const read = readBack?.[i];
      if (
        readBack &&
        (size === null || read == null || Math.abs(read - size) > 0.05)
      ) {
        leftOut.push(
          `slide ${position(slideId)}: title or subline not confirmed as evened out`,
        );
        continue;
      }
      finalLanded = true;
      changed.push(`slide ${position(slideId)}: title or subline evened out`);
      reports.push({
        id: slideId,
        position: position(slideId),
        change: "evened",
        layout: layoutName(slideId),
      });
    }
  }
  const titled = reports.filter(
    (report) =>
      report.change === "inserted" ||
      report.change === "added" ||
      report.change === "replaced" ||
      report.change === "evened",
  );
  const titleSizes = await readTitleSizes(
    context,
    titled.map((report) => report.id),
  );
  titled.forEach((report, i) => {
    const flags = [
      ...new Set([
        ...(fitFlags.get(report.id) ?? []),
        ...(evened?.flags.get(report.id) ?? []),
      ]),
    ];
    report.title = {
      pt: titleSizes[i],
      ...(flags.length > 0 ? { flags } : {}),
    } as TitleReport;
  });
  const leftOff = tidy.leftOff.flatMap(({ slideId, name, type }) =>
    byId.has(slideId) ? [{ slide: position(slideId), name, type }] : [],
  );

  const layoutsAdded = layouts
    .filter(({ layout }) => !layoutIdsBefore.has(layout.id))
    .map(({ master, layout }) => ({
      master: master.name,
      layout: layout.name,
    }));
  const countsAfter = layoutCounts(layouts);
  for (const [masterId, after] of countsAfter) {
    const grown = after - (countsBefore.get(masterId) ?? 0);
    if (grown > 0) {
      const name =
        layouts.find(({ master }) => master.id === masterId)?.master.name ?? "";
      // With every new slide on its deck layout, the copies are unused and nothing is left to follow up.
      if (layoutMissed) {
        warnings.push(
          `The inserted file added ${plural(grown, "layout")} to the master ${name}; Office.js cannot remove layouts.`,
        );
        followUp = true;
      } else
        warnings.push(
          `The inserted file added ${plural(grown, "layout")} to the master ${name} that the new slides do not use; Office.js cannot remove layouts, but the user can delete unused ones in View > Slide Master.`,
        );
    }
  }

  // A slide that went onto another layout to be deleted, and stayed: that move is a change of its
  // own, in the Undo step of the write that made it.
  for (const [slideId, layoutId] of from) {
    const now = byId.get(slideId);
    if (!now || now.layout.id === layoutId) continue;
    if (!late.tried.has(slideId)) finalLanded = true;
    const own =
      layoutsBefore.find((entry) => entry.layoutId === layoutId)?.layout ?? "";
    const at = oldPosition(slideId);
    warnings.push(
      `Slide ${at}${position(slideId) !== at ? ` (now slide ${position(slideId)})` : ""} was not deleted, but it went from the layout "${own}" onto "${now.layout.name}" first, so that PowerPoint would keep "${own}"; undo_steps counts that move. Tell the user.`,
    );
  }
  const deletedLate = draft.before.filter(
    (slideId) => late.tried.has(slideId) && !byId.has(slideId),
  );
  if (deletedLate.length > 0)
    warnings.push(
      `The write stopped before it deleted ${deletedLate.length === 1 ? "slide" : "slides"} ${deletedLate.map(oldPosition).join(", ")}; ${deletedLate.length === 1 ? "it was" : "they were"} deleted in ${late.steps > 1 ? "two more writes, each with an Undo step of its own" : "one more write, with an Undo step of its own"}.`,
    );
  const plain = draft.before.filter((slideId) => late.plain.has(slideId));
  if (plain.length > 0)
    warnings.push(
      `${plain.length === 1 ? "Slide" : "Slides"} ${plain.map(oldPosition).join(", ")} went without first moving off ${plain.length === 1 ? "its layout" : "their layouts"}, after PowerPoint refused such a move.`,
    );

  warnings.push(
    ...lostLayoutWarnings(
      layoutsBefore,
      layouts.map(({ master, layout }) => ({
        masterId: master.id,
        layoutId: layout.id,
      })),
    ),
  );

  let dependents: PowerPointDependent[] = [];
  let dependentsUnchecked = false;
  try {
    const copies = new Set(Object.values(replacedSlideIds));
    dependents = await findDependents(context, {
      before: draft.before.map(
        (slideId) => replacedSlideIds[slideId] ?? slideId,
      ),
      order,
      titles: draft.titles ?? new Map(),
      created: new Set(
        [...ids.values()].filter((slideId) => !copies.has(slideId)),
      ),
      replaced: new Map(
        ops.flatMap((op) => {
          const by = ids.get(newSlideKey(op.index));
          return op.op === "replace_slide" && by && byId.has(by)
            ? [[op.slideId, by] as const]
            : [];
        }),
      ),
      written: writtenTexts(ops, added.newShapes, order),
    });
  } catch (error) {
    // The change stands; its result says the list of what it left out of date is missing.
    console.warn("[PowerPoint] checking agendas and slide references", error);
    dependentsUnchecked = true;
    warnings.push(
      "Agenda lines and slide references were not checked against the new slide order.",
    );
  }

  // A failed write sync that ran some of its commands made an undo step too.
  const landed =
    writeError?.phase === "final"
      ? finalLanded
      : writeError?.phase === "insert" || writeError?.phase === "add"
        ? strangers.length > 0
        : writeError?.phase === "layout"
          ? layoutInFlight.some(
              ({ slideId, layoutId }) =>
                byId.get(slideId)?.layout.id === layoutId,
            )
          : writeError?.phase === "replace" && tripInFlight?.copyId
            ? tripApplied(tripInFlight)
              ? !byId.has(tripInFlight.slideId) ||
                (tripInFlight.copyLayoutId !== tripInFlight.layoutId &&
                  byId.get(tripInFlight.copyId)?.layout.id ===
                    tripInFlight.layoutId)
              : // The unused copy went, or moved onto the slide's layout before its delete.
                !byId.has(tripInFlight.copyId) ||
                (tripInFlight.copyLayoutId !== tripInFlight.layoutId &&
                  byId.get(tripInFlight.copyId)?.layout.id ===
                    tripInFlight.layoutId)
            : false;
  const undoSteps = committed + (landed ? 1 : 0) + late.steps;
  const verified = leftOut.length === 0 && !writeError;
  // The card named the slides as they were; the result names them where they are now.
  const flags = [...(draft.flags ?? []), ...edited.flags].map((flag) =>
    flag.slideId && byId.has(flag.slideId)
      ? { ...flag, position: position(flag.slideId) }
      : flag,
  );
  // The check's own flags (a bullet a removal changed) carry their own warning line.
  const flagged = flagWarning(flags.slice(0, draft.flags?.length ?? 0));
  if (flagged) warnings.unshift(flagged);
  // The card's items as the checks found them, counted as the card counts them: where the checks
  // could not tell (unsure), none is confirmed; else an item they found not as intended is not made.
  const items = draft.items ?? [];
  const missedItems = items.flatMap((item, index) => {
    const cell =
      item.kind === "cell" &&
      (item.ops ?? []).some((op) =>
        missedCells.has(`${op}:${item.row.index}:${item.column.index}`),
      );
    return cell ||
      (item.ops ?? []).some((op) => uncertain.has(op)) ||
      (item.kind === "more" && uncertain.size > 0)
      ? [index]
      : [];
  });
  const unconfirmedItems = items.flatMap((item, index) =>
    unsure || (item.ops ?? []).some((op) => unconfirmedOps.has(op))
      ? [index]
      : [],
  );
  const notMadeItems = unsure
    ? []
    : missedItems.filter((index) => !unconfirmedItems.includes(index));
  const notConfirmed = new Set([...unconfirmedItems, ...notMadeItems]);
  // A check that left something out names the items it concerns; where it names none (a check
  // not tied to an item), the counts are left out, so no outcome reads "0 left out".
  const counted = verified || unsure || notConfirmed.size > 0;
  // Where each slide the change was checked on is now, for those that moved, went or were
  // replaced by a copy or a new slide.
  const replacements = new Map(
    ops.flatMap((op) => {
      const by = ids.get(newSlideKey(op.index));
      return op.op === "replace_slide" && by ? [[op.slideId, by] as const] : [];
    }),
  );
  const positions: Record<string, number | null> = {};
  draft.before.forEach((slideId, i) => {
    const now =
      replacedSlideIds[slideId] ?? replacements.get(slideId) ?? slideId;
    const at = order.indexOf(now) + 1;
    if (at !== i + 1) positions[String(i + 1)] = at > 0 ? at : null;
  });
  const status: PowerPointApplyStatus = unsure
    ? "unconfirmed"
    : verified
      ? "applied"
      : writeError && undoSteps === 0
        ? "failed"
        : "partial";
  return {
    status,
    verified,
    changed: listed(changed),
    left_out: listed(leftOut),
    warnings,
    undo_steps: undoSteps,
    // Flags and dependents are for the user to check, listed under the change: no model round.
    needs_follow_up: !verified || followUp,
    ...(flags.length > 0 ? { flags: listed(flags).map(flagOut) } : {}),
    ...(added.newShapes.length > 0
      ? { newShapes: listed(added.newShapes) }
      : {}),
    ...(dependents.length > 0 ? { dependents } : {}),
    ...(dependentsUnchecked ? { dependentsUnchecked: true as const } : {}),
    ...(Object.keys(replacedSlideIds).length > 0 ? { replacedSlideIds } : {}),
    ...(items.length > 0 && counted
      ? {
          changes_made: cardChangeCount(
            items.filter((_, index) => !notConfirmed.has(index)),
          ),
          changes_left_out: cardChangeCount(
            items.filter((_, index) => notConfirmed.has(index)),
          ),
        }
      : {}),
    ...(notMadeItems.length > 0 ? { not_made_items: notMadeItems } : {}),
    ...(unconfirmedItems.length > 0
      ? { unconfirmed_items: unconfirmedItems }
      : {}),
    positions,
    reason: writeError
      ? `host_error:${writeError.phase}`
      : verified
        ? null
        : "not_verified",
    slides: listed(reports),
    ...(layoutsAdded.length > 0 ? { layoutsAdded: listed(layoutsAdded) } : {}),
    ...(leftOff.length > 0 ? { leftOff: listed(leftOff) } : {}),
    ...(openChecks ? { openChecks } : {}),
  };
}
