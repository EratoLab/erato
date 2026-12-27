import { isRoundTripOp } from "./powerpointChanges";
import {
  exportSlide,
  POWERPOINT_FILE_LIMITS,
  powerpointFileFailure,
  slideExportBytes,
  withPresentationFile,
} from "./powerpointFile";
import { bytesToBase64 } from "./powerpointGeneratedFile";
import { readPptxSlideReferences } from "./powerpointPackage";
import { runPowerPoint } from "./powerpointRun";
import { failed, readEach } from "./powerpointShapeRead";
import {
  copyLosses,
  patchSlideExport,
  PatchRefused,
  readExportFacts,
  slideFingerprint,
} from "./powerpointSlidePatch";

import type { PowerPointChange } from "./powerpointChanges";
import type { ChartEdit, ChartSnapshot } from "./powerpointChartPatch";
import type { PptxSlideReferences } from "./powerpointPackage";
import type { SlideTag } from "./powerpointSlideParts";
import type {
  ExportFacts,
  PatchOutcome,
  PatchRefusal,
  SlideEdits,
} from "./powerpointSlidePatch";

/**
 * Erato's tag on a slide a round trip made: the ids the slide had before, oldest first, so an id
 * the model read earlier still finds it, also after the pane reloads. PowerPoint upper-cases tag
 * names.
 */
export const UNIT_TAG = "ERATO_UNIT";
const MAX_FORMER_IDS = 8;
const MAX_REMEMBERED = 256;

const replacedIds = new Map<string, string>();

export function rememberReplacedSlide(oldId: string, newId: string) {
  replacedIds.delete(oldId);
  replacedIds.set(oldId, newId);
  while (replacedIds.size > MAX_REMEMBERED)
    replacedIds.delete(replacedIds.keys().next().value!);
}

export function forgetReplacedSlidesForTests() {
  replacedIds.clear();
}

function followReplaced(id: string, present: ReadonlySet<string>) {
  const seen = new Set<string>();
  let at = id;
  while (!present.has(at)) {
    const next = replacedIds.get(at);
    if (!next || seen.has(next)) return null;
    seen.add(next);
    at = next;
  }
  return at;
}

const BARE_ID = /^\d+$/;

/** Whether `id` is the slide `short` names: the same id, or a full id with that number before "#". */
const namesSlide = (short: string, id: string) =>
  id === short || (BARE_ID.test(short) && id.startsWith(`${short}#`));

/**
 * The short slide ids powerpoint_read_deck shows ("256", the number before "#"), each mapped to
 * the one live id it names. An id that names none or several, or is already a full id, gets no
 * entry. With `shown`, the full ids the held deck read showed by short id, a short id names the
 * slide the read showed, live or not: a live slide that got the same number since is another one.
 */
export function expandShortSlideIds(
  ids: readonly string[],
  liveIds: readonly string[],
  shown?: ReadonlyMap<string, string> | null,
): Map<string, string> {
  const expanded = new Map<string, string>();
  for (const id of new Set(ids)) {
    if (!BARE_ID.test(id)) continue;
    const read = shown?.get(id);
    if (read !== undefined) {
      if (read !== id) expanded.set(id, read);
      continue;
    }
    const matches = liveIds.filter((live) => namesSlide(id, live));
    if (matches.length === 1 && matches[0] !== id) expanded.set(id, matches[0]);
  }
  return expanded;
}

/** A short id's slide by this pane's record of round trips: one replaced slide with that number. */
function followReplacedShort(short: string, present: ReadonlySet<string>) {
  if (!BARE_ID.test(short)) return null;
  const formers = [...replacedIds.keys()].filter((id) =>
    id.startsWith(`${short}#`),
  );
  return formers.length === 1 ? followReplaced(formers[0], present) : null;
}

/**
 * For each of `ids` that names no slide now, the slide it names or that took its place in a round
 * trip: a short id by its number, then by this pane's own record, else by the copies' unit tags.
 */
export async function currentSlideIds(
  context: PowerPoint.RequestContext,
  ids: readonly string[],
): Promise<Map<string, string>> {
  const slides = context.presentation.slides.load("items/id");
  await context.sync();
  const present = new Set(slides.items.map((slide) => slide.id));
  const expanded = expandShortSlideIds(ids, [...present]);
  const found = new Map<string, string>();
  const missing = new Set<string>();
  for (const id of new Set(ids)) {
    if (present.has(id)) continue;
    const now =
      expanded.get(id) ??
      followReplaced(id, present) ??
      followReplacedShort(id, present);
    if (now) found.set(id, now);
    else missing.add(id);
  }
  if (missing.size === 0) return found;
  const units = await readEach(context, slides.items, (slide) => {
    const tag = slide.tags.getItemOrNullObject(UNIT_TAG).load("value");
    return () => (tag.isNullObject ? null : tag.value);
  });
  // A slide duplicated in PowerPoint keeps the tag; an id two slides claim stays unresolved.
  const claims = new Map<string, Set<string>>();
  slides.items.forEach((slide, i) => {
    const value = units[i];
    if (failed(value) || !value) return;
    for (const former of value.split(/\s+/))
      for (const id of missing)
        if (namesSlide(id, former))
          claims.set(id, (claims.get(id) ?? new Set()).add(slide.id));
  });
  for (const [former, claimants] of claims)
    if (claimants.size === 1) found.set(former, [...claimants][0]);
  return found;
}

/** The slide `slideId` names, or the copy that took its place; null where there is neither. */
export async function liveSlide(
  context: PowerPoint.RequestContext,
  slideId: string,
  paths: string,
): Promise<PowerPoint.Slide | null> {
  const slide = context.presentation.slides
    .getItemOrNullObject(slideId)
    .load(paths);
  await context.sync();
  if (!slide.isNullObject) return slide;
  const now = (await currentSlideIds(context, [slideId])).get(slideId);
  if (!now) return null;
  const copy = context.presentation.slides.getItemOrNullObject(now).load(paths);
  await context.sync();
  return copy.isNullObject ? null : copy;
}

/** A slide number as a user or a model writes it: a whole number from 1, no sign or leading 0. */
export const SLIDE_NUMBER = /^[1-9]\d*$/;

/**
 * The slide a read names: by its id as liveSlide finds it (a short id or a round trip's copy
 * included), else, for a whole number from 1 to the slide count, the slide at that position. A
 * slide's id in the file is at least 256 (p:sldId/@id), and so is the number a deck read's short
 * id shows, so a number that names no slide by id can only be a slide number. `byPosition` says
 * the slide was taken so. Only reads take a position; changes name slides by id.
 */
export async function slideToRead(
  context: PowerPoint.RequestContext,
  slideId: string,
  paths: string,
): Promise<{ slide: PowerPoint.Slide; byPosition: boolean } | null> {
  const slide = await liveSlide(context, slideId, paths);
  if (slide) return { slide, byPosition: false };
  if (!SLIDE_NUMBER.test(slideId)) return null;
  const slides = context.presentation.slides.load("items/id");
  await context.sync();
  const at = slides.items[Number(slideId) - 1];
  if (!at) return null;
  const numbered = context.presentation.slides
    .getItemOrNullObject(at.id)
    .load(paths);
  await context.sync();
  return numbered.isNullObject ? null : { slide: numbered, byPosition: true };
}

export function resolveReplacedSlides(
  ids: readonly string[],
): Promise<Map<string, string>> {
  return runPowerPoint((context) => currentSlideIds(context, ids));
}

/** An accepted change that goes in through the slide's round trip. */
export type RoundTripDraftOp =
  | {
      op: "set_notes";
      index: number;
      slideId: string;
      /** The notes as the check's export had them. */
      old: string;
      paragraphs: string[];
    }
  | {
      op: "set_chart_data";
      index: number;
      slideId: string;
      chart: { id: string; name: string };
      edit: ChartEdit;
      /** The chart's data as checked. */
      before: ChartSnapshot;
    }
  | { op: "hide_slide"; index: number; slideId: string }
  | { op: "unhide_slide"; index: number; slideId: string };

export const isRoundTripDraft = (op: { op: string }): op is RoundTripDraftOp =>
  isRoundTripOp(op.op);

type ChartChange = Extract<PowerPointChange, { op: "set_chart_data" }>;

/** A set_chart_data as the patch takes it: "" removes a text, null keeps it. */
export function chartEditOf(change: ChartChange): ChartEdit {
  const text = (value: string) => (value === "" ? null : value);
  const axisTitles = {
    ...(change.categoryAxisTitle !== null
      ? { category: text(change.categoryAxisTitle) }
      : {}),
    ...(change.valueAxisTitle !== null
      ? { value: text(change.valueAxisTitle) }
      : {}),
  };
  return {
    shapeId: change.shapeId,
    ...(change.title !== null ? { title: text(change.title) } : {}),
    ...(Object.keys(axisTitles).length > 0 ? { axisTitles } : {}),
    ...(change.categories ? { categories: change.categories } : {}),
    ...(change.series
      ? {
          series: change.series.map((s) => ({
            index: s.index,
            ...(s.name !== null ? { name: s.name } : {}),
            ...(s.values !== null ? { values: s.values } : {}),
          })),
        }
      : {}),
    ...(change.addSeries ? { addSeries: change.addSeries } : {}),
    ...(change.dataLabels
      ? {
          dataLabels: change.dataLabels.map((label) => ({
            series: label.series,
            point: label.point,
            text: text(label.text),
          })),
        }
      : {}),
    // Compared with the chart at the check and again when the copy is made (compare and swap).
    old: change.old,
  };
}

function editsOfChange(change: PowerPointChange): SlideEdits {
  switch (change.op) {
    case "set_notes":
      return { notes: { paragraphs: change.paragraphs } };
    case "hide_slide":
      return { hidden: true };
    case "unhide_slide":
      return { hidden: false };
    case "set_chart_data":
      return { charts: [chartEditOf(change)] };
    default:
      return {};
  }
}

const merged = (list: readonly SlideEdits[]): SlideEdits =>
  list.reduce<SlideEdits>(
    (all, edits) => ({
      ...all,
      ...edits,
      ...(all.charts || edits.charts
        ? { charts: [...(all.charts ?? []), ...(edits.charts ?? [])] }
        : {}),
    }),
    {},
  );

/** What a slide's accepted changes write, with the state they were checked on as the expectation. */
export function slideEditsOf(ops: readonly RoundTripDraftOp[]): SlideEdits {
  return merged(
    ops.map((op): SlideEdits => {
      switch (op.op) {
        case "set_notes":
          return { notes: { paragraphs: op.paragraphs, expect: op.old } };
        case "hide_slide":
          return { hidden: true };
        case "unhide_slide":
          return { hidden: false };
        case "set_chart_data":
          return { charts: [{ ...op.edit, expect: op.before }] };
      }
    }),
  );
}

export type RoundTripTry =
  | { ok: true; warnings: string[] }
  | { ok: false; code: PatchRefusal | "patch_failed"; message: string };

export interface RoundTripSlideCheck {
  /** The slide's export before the change; null where PowerPoint did not hand it over. */
  facts: ExportFacts | null;
  failure: string | null;
  /** Each change alone, by its index in the call. */
  tries: Map<number, RoundTripTry>;
  /** The slide's changes that passed alone, together; null for one change. */
  combined: RoundTripTry | null;
  /**
   * What leads to the slide from elsewhere in the deck, which the copy cannot take over; null
   * where the current file was not read.
   */
  references: PptxSlideReferences | null;
  /**
   * The file shows comments on the slide: true; the current file shows none: false; null where
   * no file was read, or only the last saved one, which misses comments added since.
   */
  fileComments: boolean | null;
}

/** p:sldId/@id: the number before "#" in an Office.js slide id. */
const sldIdOf = (slideId: string) => /^(\d+)(?:#|$)/.exec(slideId)?.[1];

async function readReferences(
  slideIds: readonly string[],
  deadline: number,
  links: boolean,
): Promise<Map<string, PptxSlideReferences> | null> {
  const sldIds = slideIds.flatMap((id) => sldIdOf(id) ?? []);
  if (
    sldIds.length === 0 ||
    Date.now() + POWERPOINT_FILE_LIMITS.minWholeFileMs > deadline
  )
    return null;
  try {
    return await withPresentationFile(deadline, (zip) =>
      readPptxSlideReferences(zip, sldIds, { links }),
    );
  } catch {
    return null;
  }
}

async function tryPatch(
  bytes: Uint8Array,
  edits: SlideEdits,
): Promise<RoundTripTry> {
  try {
    const outcome = await patchSlideExport(bytes, edits);
    return { ok: true, warnings: outcome.warnings };
  } catch (error) {
    return error instanceof PatchRefused
      ? { ok: false, code: error.code, message: error.message }
      : {
          ok: false,
          code: "patch_failed",
          message: error instanceof Error ? error.message : String(error),
        };
  }
}

/**
 * The check's dry run: each slide the change gives notes, chart data or a hidden state is
 * exported once, and every change of it is patched into that export alone, then together. Where
 * the host hands over the file, it also tells which of those slides have comments, and where that
 * file is current, what leads to them.
 */
export async function checkRoundTrips(
  changes: readonly PowerPointChange[],
  slideIds: ReadonlySet<string>,
  deadline: number,
  {
    fileIsCurrent,
    presentationFile,
  }: { fileIsCurrent: boolean; presentationFile: boolean },
): Promise<Map<string, RoundTripSlideCheck>> {
  const bySlide = new Map<string, number[]>();
  changes.forEach((change, i) => {
    if (
      isRoundTripOp(change.op) &&
      "slideId" in change &&
      slideIds.has(change.slideId)
    )
      bySlide.set(change.slideId, [...(bySlide.get(change.slideId) ?? []), i]);
  });
  const checks = new Map<string, RoundTripSlideCheck>();
  for (const [slideId, indices] of bySlide) {
    const failure = (reason: string): RoundTripSlideCheck => ({
      facts: null,
      failure: reason,
      tries: new Map(),
      combined: null,
      references: null,
      fileComments: null,
    });
    let bytes: Uint8Array;
    let facts: ExportFacts;
    try {
      bytes = await exportSlide(slideId, deadline);
      facts = await readExportFacts(
        bytes,
        indices.flatMap((i) => {
          const change = changes[i];
          return change.op === "set_chart_data" ? [change.shapeId] : [];
        }),
      );
    } catch (error) {
      checks.set(
        slideId,
        failure(
          error instanceof PatchRefused
            ? error.message
            : powerpointFileFailure(error),
        ),
      );
      continue;
    }
    const tries = new Map<number, RoundTripTry>();
    for (const i of indices)
      tries.set(i, await tryPatch(bytes, editsOfChange(changes[i])));
    const passing = indices.filter((i) => tries.get(i)?.ok);
    checks.set(slideId, {
      facts,
      failure: null,
      tries,
      combined:
        passing.length > 1
          ? await tryPatch(
              bytes,
              merged(passing.map((i) => editsOfChange(changes[i]))),
            )
          : null,
      references: null,
      fileComments: null,
    });
  }
  // A slide whose export shows comments stays as it is anyway.
  const tried = [...checks].filter(
    ([, check]) => check.facts && !check.facts.state.inventory.comments,
  );
  const file =
    (fileIsCurrent || presentationFile) && tried.length > 0
      ? await readReferences(
          tried.map(([slideId]) => slideId),
          deadline,
          fileIsCurrent,
        )
      : null;
  for (const [slideId, check] of tried) {
    const sldId = sldIdOf(slideId);
    const found = (sldId && file?.get(sldId)) || null;
    check.references = fileIsCurrent ? found : null;
    check.fileComments = found?.comments
      ? true
      : fileIsCurrent && found
        ? false
        : null;
  }
  return checks;
}

/** One slide's round trip as the write runs it. */
export interface RoundTrip {
  slideId: string;
  /** The first operation's index: the plan key the copy takes. */
  index: number;
  ops: RoundTripDraftOp[];
  edits: SlideEdits;
  outcome: PatchOutcome;
  layoutId: string;
  masterId: string;
  /** The unit tag's value the copy carries. */
  unit: string;
  /** The original's slide tags and its top-level shapes' tags, which exports drop (#6104). */
  slideTags: SlideTag[];
  shapeTags: { id: string; tags: SlideTag[] }[];
  /** The original's content as R1 exported it, to tell an edit made while the write runs. */
  fingerprint: string;
  /** How many slides the insert added. */
  added: number;
  copyId: string | null;
  copyLayoutId: string | null;
  copyHasUnit: boolean;
  copyShapes: Set<string>;
  /** What the copy lacks; null until it was checked. */
  lost: string[] | null;
  /** The original was edited after R1, or could not be exported again to tell. */
  originalChanged: boolean;
}

/** The round-trip operations by slide, in the order of their first operation. */
export function roundTripGroups(
  ops: readonly { op: string; index: number }[],
): { slideId: string; index: number; ops: RoundTripDraftOp[] }[] {
  const groups = new Map<
    string,
    { slideId: string; index: number; ops: RoundTripDraftOp[] }
  >();
  for (const op of ops) {
    if (!isRoundTripDraft(op)) continue;
    const group = groups.get(op.slideId) ?? {
      slideId: op.slideId,
      index: op.index,
      ops: [],
    };
    group.ops.push(op);
    groups.set(op.slideId, group);
  }
  return [...groups.values()];
}

const toTags = (items: readonly { key: string; value: string }[]) =>
  items.map(({ key, value }) => ({ name: key, value }));

/**
 * R1 of a write: exports the slides again and patches them with what the check saw as the
 * expectation. Nothing is written; `leftOut` names each slide that changed since the check.
 */
export async function prepareRoundTrips(
  context: PowerPoint.RequestContext,
  ops: readonly { op: string; index: number }[],
  oldPosition: (slideId: string) => number,
): Promise<{ trips: RoundTrip[]; leftOut: string[] }> {
  const groups = roundTripGroups(ops);
  if (groups.length === 0) return { trips: [], leftOut: [] };
  const slides = groups.map((group) =>
    context.presentation.slides.getItem(group.slideId),
  );
  const reads = await readEach(context, slides, (slide) => {
    const tags = slide.tags.load("items/key,items/value");
    const layout = slide.layout.load("id");
    const master = slide.slideMaster.load("id");
    const shapes = slide.shapes.load("items/id");
    const exported = slide.exportAsBase64();
    return () => ({
      tags: toTags(tags.items),
      layoutId: layout.id,
      masterId: master.id,
      shapes: shapes.items,
      base64: exported.value,
    });
  });
  const trips: RoundTrip[] = [];
  const leftOut: string[] = [];
  for (const [i, group] of groups.entries()) {
    const read = reads[i];
    const slide = `slide ${oldPosition(group.slideId)}`;
    if (failed(read)) {
      leftOut.push(`${slide}: PowerPoint did not hand over the slide again`);
      continue;
    }
    const shapeTags = await readEach(context, read.shapes, (shape) => {
      const tags = shape.tags.load("items/key,items/value");
      return () => ({ id: shape.id, tags: toTags(tags.items) });
    });
    if (shapeTags.some(failed)) {
      leftOut.push(
        `${slide}: PowerPoint did not hand over the tags of its shapes`,
      );
      continue;
    }
    const former =
      read.tags
        .find((tag) => tag.name === UNIT_TAG)
        ?.value.split(/\s+/)
        .filter(Boolean) ?? [];
    const unit = [...former, group.slideId].slice(-MAX_FORMER_IDS).join(" ");
    const slideTags = read.tags.filter((tag) => tag.name !== UNIT_TAG);
    const edits: SlideEdits = {
      ...slideEditsOf(group.ops),
      tags: [{ name: UNIT_TAG, value: unit }, ...slideTags],
    };
    try {
      const bytes = slideExportBytes(read.base64);
      const outcome = await patchSlideExport(bytes, edits);
      trips.push({
        ...group,
        edits,
        outcome,
        layoutId: read.layoutId,
        masterId: read.masterId,
        unit,
        slideTags,
        shapeTags: shapeTags.flatMap((item) =>
          failed(item) || item.tags.length === 0 ? [] : [item],
        ),
        fingerprint: await slideFingerprint(bytes),
        added: 0,
        copyId: null,
        copyLayoutId: null,
        copyHasUnit: false,
        copyShapes: new Set(),
        lost: null,
        originalChanged: false,
      });
    } catch (error) {
      if (
        error instanceof PatchRefused &&
        (error.code === "stale" || error.code === "chart_changed")
      ) {
        const chart = group.ops.find(
          (op) => op.op === "set_chart_data" && op.chart.id === error.target,
        );
        leftOut.push(
          chart?.op === "set_chart_data"
            ? `${slide}: the data of the chart “${chart.chart.name}” changed since the check`
            : `${slide}: the speaker notes changed since the check`,
        );
      } else
        leftOut.push(
          `${slide}: the updated copy could not be made (${error instanceof Error ? error.message : String(error)})`,
        );
    }
  }
  return { trips, leftOut };
}

export const roundTripBase64 = (trip: RoundTrip) =>
  bytesToBase64(trip.outcome.bytes);

/**
 * R2: the copy's own export against what the patch wrote, and the original's against R1's, in one
 * sync right before the original goes. A copy that lost anything, or an original edited meanwhile,
 * keeps the original and takes out the copy.
 */
export async function checkCopy(
  context: PowerPoint.RequestContext,
  trip: RoundTrip,
): Promise<void> {
  if (!trip.copyId) return;
  const copyId = trip.copyId;
  const [copy, original] = await readEach(
    context,
    [copyId, trip.slideId],
    (slideId): (() => { base64: string; unit?: string; shapes?: string[] }) => {
      const slide = context.presentation.slides.getItem(slideId);
      const exported = slide.exportAsBase64();
      if (slideId !== copyId) return () => ({ base64: exported.value });
      const unit = slide.tags.getItemOrNullObject(UNIT_TAG).load("value");
      const shapes = slide.shapes.load("items/id");
      return () => ({
        base64: exported.value,
        ...(unit.isNullObject ? {} : { unit: unit.value }),
        shapes: shapes.items.map((shape) => shape.id),
      });
    },
  );
  if (failed(copy) || !copy.shapes) {
    trip.lost = ["PowerPoint did not hand the copy back"];
    return;
  }
  trip.copyHasUnit = copy.unit === trip.unit;
  trip.copyShapes = new Set(copy.shapes);
  try {
    trip.lost = await copyLosses(trip.outcome, slideExportBytes(copy.base64));
  } catch {
    trip.lost = ["the copy's export could not be read"];
  }
  try {
    trip.originalChanged =
      failed(original) ||
      (await slideFingerprint(slideExportBytes(original.base64))) !==
        trip.fingerprint;
  } catch {
    trip.originalChanged = true;
  }
}

export const tripApplied = (trip: RoundTrip) =>
  !!trip.copyId &&
  trip.lost !== null &&
  trip.lost.length === 0 &&
  !trip.originalChanged;

/**
 * A round trip's own last sync, right after its check: the copy gets back the layout and the tags
 * the export dropped and the original goes, or the copy goes and the original stays.
 */
export function queueRoundTripFinish(
  context: PowerPoint.RequestContext,
  trip: RoundTrip,
  layoutProxy: (layout: {
    id: string;
    masterId: string;
  }) => PowerPoint.SlideLayout,
): number {
  if (!trip.copyId || trip.lost === null) return 0;
  const copy = context.presentation.slides.getItem(trip.copyId);
  if (!tripApplied(trip)) {
    // Onto the original's layout first, which keeps the original: a copy that came in on a layout
    // of its own would take that layout along (powerpointKeepLayouts).
    if (trip.copyLayoutId !== trip.layoutId) {
      copy.applyLayout(
        layoutProxy({ id: trip.layoutId, masterId: trip.masterId }),
      );
      copy.delete();
      return 2;
    }
    copy.delete();
    return 1;
  }
  let queued = 0;
  if (trip.copyLayoutId !== trip.layoutId) {
    copy.applyLayout(
      layoutProxy({ id: trip.layoutId, masterId: trip.masterId }),
    );
    queued += 1;
  }
  const tags = [
    ...(trip.copyHasUnit ? [] : [{ name: UNIT_TAG, value: trip.unit }]),
    ...trip.slideTags,
  ];
  for (const tag of tags) copy.tags.add(tag.name, tag.value);
  queued += tags.length;
  for (const { id, tags: own } of trip.shapeTags) {
    if (!trip.copyShapes.has(id)) continue;
    const shape = copy.shapes.getItem(id);
    for (const tag of own) shape.tags.add(tag.name, tag.value);
    queued += own.length;
  }
  // Last: where an earlier command fails, the batch stops before the original goes.
  context.presentation.slides.getItem(trip.slideId).delete();
  return queued + 1;
}
