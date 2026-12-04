import { FOOTER_KINDS } from "./powerpointLayoutFrame";
import {
  layoutAnalyses,
  placeholdersOf,
  readShapes,
} from "./powerpointLayouts";
import { powerpointFitSetting } from "./powerpointLimits";
import { TITLE_PLACEHOLDER_TYPES } from "./powerpointPackage";
import { createdObstacles, fitFloor } from "./powerpointPlanFit";
import { runPowerPoint } from "./powerpointRun";
import {
  failed,
  normalizePowerPointText,
  readEach,
} from "./powerpointShapeRead";
import { newSlideKey } from "./powerpointSlideOrder";
import { fitText } from "./powerpointTextFit";
import { unmeasurable } from "./powerpointTextMetrics";

import type {
  DeckSlide,
  DeckState,
  DraftOp,
} from "./powerpointChangeValidation";
import type { Box, Size } from "./powerpointLayoutFrame";
import type {
  LayoutAnalyses,
  LayoutAnalysis,
  LayoutPlaceholder,
  ShapeRead,
} from "./powerpointLayouts";
import type { PowerPointReadSupport } from "./powerpointReadSupport";

const SIZE_STEP_PT = 0.5;
const SAME_BOX_PT = 1;

export type TextRole = "title" | "subline";

/** A title or subline the evening-out looks at, on a slide the change creates or one the deck has. */
export interface EvenSample {
  /** A live slide id, or a created slide's key. */
  slide: string;
  created: boolean;
  role: TextRole;
  layoutId: string;
  paragraphs: string[];
  /** Its size now; null where it inherits the layout's (a slide the change adds). */
  size: number | null;
  /** Its box now; null where it is the layout's. */
  box: Box | null;
  /** What its text may not grow into, where not every placeholder of its layout stays. */
  obstacles?: Box[];
}

export interface EvenMember {
  sample: EvenSample;
  size: number;
  /** The box its text takes at that size: the layout's, or one grown against its anchor. */
  box: Box;
  /** It keeps a size of its own, as the group's does not hold its text. */
  outlier: boolean;
  unchecked: boolean;
  /** Whether the evening-out writes it at all: not where it fits at no size, nor a deck outlier. */
  writable: boolean;
  /** What the evening-out writes; nothing where it already reads so. */
  writeSize: number | null;
  writeBox: Box | null;
}

export interface EvenGroup {
  key: string;
  role: TextRole;
  layoutName: string;
  size: number;
  inherited: number;
  members: EvenMember[];
}

/** The placeholder of a layout that holds its title or its subline. */
export function rolePlaceholder(
  analysis: LayoutAnalysis,
  role: TextRole,
): LayoutPlaceholder | null {
  const placeholders = analysis.placeholders ?? [];
  if (role === "title")
    return (
      placeholders.find(
        (p) => !!p.type && TITLE_PLACEHOLDER_TYPES.has(p.type) && !!p.style,
      ) ?? null
    );
  const idx = analysis.frame?.subtitle?.idx;
  return (
    placeholders.find(
      (p) =>
        !!p.style &&
        (idx !== undefined ? p.idx === idx : p.type === "Subtitle"),
    ) ?? null
  );
}

/** Layouts whose title (or subline) has the same box and inherited style share one size and place. */
export function groupKey(
  analysis: LayoutAnalysis,
  role: TextRole,
): string | null {
  const placeholder = rolePlaceholder(analysis, role);
  const style = placeholder?.style;
  if (!placeholder || !style) return null;
  const { left, top, width, height } = placeholder.box;
  return [
    analysis.master.id,
    role,
    ...[left, top, width, height].map(Math.round),
    style.size,
    style.anchor,
    style.face ?? "",
  ].join("|");
}

const obstaclesOf = (analysis: LayoutAnalysis, own: LayoutPlaceholder) => [
  ...analysis.zones.map((zone) => zone.box),
  ...(analysis.placeholders ?? [])
    .filter(
      (other) => other !== own && !(other.type && FOOTER_KINDS[other.type]),
    )
    .map((other) => other.box),
];

/** The box the text takes at exactly `size`, or null where it does not fit at that size. */
function boxAt(
  sample: EvenSample,
  analysis: LayoutAnalysis,
  placeholder: LayoutPlaceholder,
  slide: Size,
  size: number,
): Box | null {
  const outcome = fitText({
    paragraphs: sample.paragraphs,
    style: placeholder.style!,
    size,
    box: placeholder.box,
    obstacles: sample.obstacles ?? obstaclesOf(analysis, placeholder),
    slide,
    floor: size,
    slackLines: powerpointFitSetting("slack_lines"),
  });
  return outcome.kind === "fits"
    ? placeholder.box
    : outcome.kind === "grown"
      ? outcome.box
      : null;
}

const right = (box: Box) => box.left + box.width;
const bottom = (box: Box) => box.top + box.height;

/** Boxes agree at the edge their text is anchored to, at the left and in width. */
function samePlace(
  a: Box,
  b: Box,
  anchor: "t" | "ctr" | "b",
  tolerance: number,
) {
  const edge =
    anchor === "t"
      ? a.top - b.top
      : anchor === "b"
        ? bottom(a) - bottom(b)
        : a.top + a.height / 2 - (b.top + b.height / 2);
  return (
    Math.abs(edge) <= tolerance &&
    Math.abs(a.left - b.left) <= tolerance &&
    Math.abs(right(a) - right(b)) <= tolerance
  );
}

/**
 * One size and place per group: the layout's size where every text of the group fits it, with
 * slack and growth; else the largest size at which all fit, not below the group floor (the
 * configured share of the layout's size, and each text's own floor). A text that needs less than
 * the group floor keeps the largest size it fits at and is an outlier. Only groups with a slide the
 * change creates are evened out.
 */
export function planEvenOut(
  samples: readonly EvenSample[],
  analyses: ReadonlyMap<string, LayoutAnalysis>,
  slide: Size,
): EvenGroup[] {
  const byKey = new Map<string, EvenSample[]>();
  for (const sample of samples) {
    const analysis = analyses.get(sample.layoutId);
    const key = analysis && groupKey(analysis, sample.role);
    if (!key) continue;
    byKey.set(key, [...(byKey.get(key) ?? []), sample]);
  }
  const spread = powerpointFitSetting("title_size_spread_tenth_pt") / 10;
  const tolerance = powerpointFitSetting("title_position_tenth_pt") / 10;
  const groupShare =
    powerpointFitSetting("title_group_min_share_permille") / 1000;
  const groups: EvenGroup[] = [];
  for (const [key, members] of byKey) {
    if (!members.some((sample) => sample.created)) continue;
    const contexts = members.map((sample) => {
      const analysis = analyses.get(sample.layoutId)!;
      return {
        sample,
        analysis,
        placeholder: rolePlaceholder(analysis, sample.role)!,
      };
    });
    const { placeholder: first, analysis: firstAnalysis } = contexts[0];
    const inherited = first.style!.size;
    const fits = (entry: (typeof contexts)[number], size: number) =>
      boxAt(entry.sample, entry.analysis, entry.placeholder, slide, size);
    const measured = contexts.filter(
      ({ sample }) => !sample.paragraphs.some(unmeasurable),
    );
    const floor = Math.max(
      fitFloor(first.type, inherited),
      groupShare * inherited,
    );
    const outliers = new Set(
      measured.filter((entry) => !fits(entry, Math.min(floor, inherited))),
    );
    let size = inherited;
    while (
      size - SIZE_STEP_PT >= floor - 1e-9 &&
      measured.some((entry) => !outliers.has(entry) && !fits(entry, size))
    )
      size -= SIZE_STEP_PT;
    if (measured.some((entry) => !outliers.has(entry) && !fits(entry, size)))
      size = floor;
    const group: EvenGroup = {
      key,
      role: members[0].role,
      layoutName: firstAnalysis.name,
      size,
      inherited,
      members: [],
    };
    for (const entry of contexts) {
      const { sample, placeholder } = entry;
      const unchecked = sample.paragraphs.some(unmeasurable);
      let own = unchecked ? (sample.size ?? inherited) : size;
      if (outliers.has(entry)) {
        own = fitFloor(placeholder.type, inherited);
        const below = Math.ceil(floor / SIZE_STEP_PT) * SIZE_STEP_PT;
        for (let pt = below - SIZE_STEP_PT; pt > own; pt -= SIZE_STEP_PT)
          if (pt < floor && fits(entry, pt)) {
            own = pt;
            break;
          }
      }
      const fitted = unchecked ? null : fits(entry, own);
      const box = fitted ?? placeholder.box;
      const now = sample.size ?? inherited;
      const current = sample.box ?? placeholder.box;
      // The deck's own outliers, and text that fits at no size, are reported, never rewritten.
      const writes =
        !unchecked && fitted && (sample.created || !outliers.has(entry));
      group.members.push({
        sample,
        size: own,
        box,
        outlier: outliers.has(entry),
        unchecked,
        writable: !!writes,
        writeSize: writes && Math.abs(now - own) > spread ? own : null,
        writeBox:
          writes &&
          !sameBox(current, box) &&
          !samePlace(current, box, placeholder.style!.anchor, tolerance)
            ? box
            : null,
      });
    }
    groups.push(group);
  }
  return groups;
}

const sameBox = (a: Box, b: Box) =>
  (["left", "top", "width", "height"] as const).every(
    (side) => Math.abs(a[side] - b[side]) <= SAME_BOX_PT,
  );

/** A slide's title and subline shapes, found by type and by the layout's subline idx or place. */
export function roleShapes(
  shapes: readonly ShapeRead[],
  analysis: LayoutAnalysis,
): Partial<Record<TextRole, ShapeRead>> {
  const placeholders = placeholdersOf([...shapes]);
  const title = placeholders.find(
    (shape) => !!shape.type && TITLE_PLACEHOLDER_TYPES.has(shape.type),
  );
  const subline = rolePlaceholder(analysis, "subline");
  const sublineShape = subline
    ? (placeholders.find(
        (shape) =>
          shape.type === subline.type && sameBox(shape.box, subline.box),
      ) ??
      placeholders.find(
        (shape) => shape.type === "Subtitle" && subline.type === "Subtitle",
      ))
    : undefined;
  return {
    ...(title ? { title } : {}),
    ...(sublineShape ? { subline: sublineShape } : {}),
  };
}

export interface RoleRead {
  shape: ShapeRead;
  text: string;
  size: number | null;
}

/** Each slide's title and subline with their text and size; null where PowerPoint refused the slide. */
export async function readRoleTexts(
  context: PowerPoint.RequestContext,
  slides: readonly { slide: PowerPoint.Slide; analysis: LayoutAnalysis }[],
): Promise<(Partial<Record<TextRole, RoleRead>> | null)[]> {
  const lists = await readShapes(
    context,
    slides.map(({ slide }) => slide.shapes),
    true,
    true,
  );
  const found = lists.map((list, i) =>
    list ? roleShapes(list, slides[i].analysis) : null,
  );
  const shapes = found.flatMap((roles) => (roles ? Object.values(roles) : []));
  const reads = await readEach(context, shapes, (shape) => {
    const range = shape.proxy.getTextFrameOrNullObject().textRange;
    range.load("text");
    range.font.load("size");
    return () => ({ text: range.text, size: range.font.size });
  });
  return found.map((roles) => {
    if (!roles) return null;
    const out: Partial<Record<TextRole, RoleRead>> = {};
    for (const [role, shape] of Object.entries(roles) as [
      TextRole,
      ShapeRead,
    ][]) {
      const read = reads[shapes.indexOf(shape)];
      if (failed(read)) continue;
      out[role] = {
        shape,
        text: normalizePowerPointText(read.text ?? ""),
        size: typeof read.size === "number" ? read.size : null,
      };
    }
    return out;
  });
}

const ROLES: readonly TextRole[] = ["title", "subline"];

/** The titles and sublines of the slides a change creates, from its fills and its files. */
export function createdSamples(
  ops: readonly DraftOp[],
  analyses: ReadonlyMap<string, LayoutAnalysis>,
): EvenSample[] {
  const samples: EvenSample[] = [];
  for (const op of ops) {
    if (op.op === "add_slide") {
      const analysis = analyses.get(op.layout.id);
      if (!analysis) continue;
      const written = new Set(
        op.fill.flatMap((entry) => (entry.text ? [entry.placeholder] : [])),
      );
      for (const role of ROLES) {
        const placeholder = rolePlaceholder(analysis, role);
        const fill = op.fill.find(
          (entry) => entry.placeholder.key === placeholder?.key,
        );
        if (placeholder && fill?.text)
          samples.push({
            slide: newSlideKey(op.index),
            created: true,
            role,
            layoutId: op.layout.id,
            paragraphs: fill.text.split("\n"),
            size: null,
            box: null,
            obstacles: createdObstacles(
              fill.placeholder,
              analysis.placeholders ?? [],
              written,
              analysis.zones,
            ),
          });
      }
      continue;
    }
    if (op.op !== "insert_slides" && op.op !== "replace_slide") continue;
    const layouts = op.op === "insert_slides" ? op.layouts : [op.layout];
    layouts.forEach((layout, k) => {
      const analysis = analyses.get(layout.id);
      const texts = op.file.texts?.[k];
      if (!analysis || !texts) return;
      const subtitleIdx = analysis.frame?.subtitle?.idx;
      for (const role of ROLES) {
        const placeholder = rolePlaceholder(analysis, role);
        const text = texts.find((entry) =>
          role === "title"
            ? entry.xmlType === "title" || entry.xmlType === "ctrTitle"
            : subtitleIdx !== undefined
              ? entry.idx === subtitleIdx
              : entry.xmlType === "subTitle",
        );
        if (placeholder && text)
          samples.push({
            slide: newSlideKey(op.index, k),
            created: true,
            role,
            layoutId: layout.id,
            paragraphs: text.paragraphs,
            size: text.size,
            box: text.box,
          });
      }
    });
  }
  return samples;
}

/** The deck's slides on the created slides' groups, read live; bounded by slides_compared. */
async function existingSamples(
  slides: readonly DeckSlide[],
  analyses: ReadonlyMap<string, LayoutAnalysis>,
): Promise<EvenSample[]> {
  if (slides.length === 0) return [];
  return runPowerPoint(async (context) => {
    const reads = await readRoleTexts(
      context,
      slides.map(({ id, layoutId }) => ({
        slide: context.presentation.slides.getItem(id),
        analysis: analyses.get(layoutId)!,
      })),
    );
    return slides.flatMap(({ id, layoutId }, i) =>
      Object.entries(reads[i] ?? {}).flatMap(([role, read]) =>
        read && read.text
          ? [
              {
                slide: id,
                created: false,
                role: role as TextRole,
                layoutId,
                paragraphs: read.text.split("\n"),
                size: read.size,
                box: read.shape.box,
              },
            ]
          : [],
      ),
    );
  });
}

/**
 * The evening-out a change carries: the groups of the slides it creates, with the deck's slides of
 * the same groups, and the layouts read for them.
 */
export async function planDeckEvenOut({
  support,
  ops,
  deck,
  analyses,
  deadline,
  cache,
}: {
  support: PowerPointReadSupport;
  ops: readonly DraftOp[];
  deck: DeckState;
  analyses: ReadonlyMap<string, LayoutAnalysis>;
  deadline: number;
  cache: LayoutAnalyses;
}): Promise<{ groups: EvenGroup[]; analyses: Map<string, LayoutAnalysis> }> {
  const all = new Map(analyses);
  const created = createdSamples(ops, analyses);
  const keyOf = (layoutId: string, role: TextRole) => {
    const analysis = all.get(layoutId);
    return analysis ? groupKey(analysis, role) : null;
  };
  const keys = new Set(
    created.flatMap((sample) => keyOf(sample.layoutId, sample.role) ?? []),
  );
  if (keys.size === 0 || !deck.slideSize) return { groups: [], analyses: all };
  const masters = new Set(
    created.map((sample) => all.get(sample.layoutId)!.master.id),
  );
  const leaving = new Set(
    ops.flatMap((op) =>
      op.op === "delete_slide" || op.op === "replace_slide" ? [op.slideId] : [],
    ),
  );
  const candidates = deck.slides
    .filter((slide) => masters.has(slide.masterId) && !leaving.has(slide.id))
    .slice(0, powerpointFitSetting("slides_compared"));
  const more = await layoutAnalyses(
    support,
    [...new Set(candidates.map((slide) => slide.layoutId))],
    deadline,
    cache,
  );
  for (const [id, analysis] of more) all.set(id, analysis);
  const matching = candidates.filter((slide) =>
    ROLES.some((role) => {
      const key = keyOf(slide.layoutId, role);
      return !!key && keys.has(key);
    }),
  );
  const existing = await existingSamples(matching, all);
  return {
    groups: planEvenOut([...created, ...existing], all, deck.slideSize),
    analyses: all,
  };
}

/** What a member needs written, given where its text stands now on the slide. */
export function liveWrites(
  member: EvenMember,
  analysis: LayoutAnalysis,
  live: { size: number | null; box: Box },
): { size: number | null; box: Box | null } {
  const placeholder = rolePlaceholder(analysis, member.sample.role);
  if (!placeholder?.style || member.unchecked) return { size: null, box: null };
  const spread = powerpointFitSetting("title_size_spread_tenth_pt") / 10;
  const tolerance = powerpointFitSetting("title_position_tenth_pt") / 10;
  return {
    size:
      live.size === null || Math.abs(live.size - member.size) > spread
        ? member.size
        : null,
    box:
      sameBox(live.box, member.box) ||
      samePlace(live.box, member.box, placeholder.style.anchor, tolerance)
        ? null
        : member.box,
  };
}

export interface EvenTarget {
  slideId: string;
  member: EvenMember;
  read: RoleRead | null;
}

/**
 * The live title and subline of every slide the evening-out may write, read before the final batch
 * queues anything, so that batch stays one undo step.
 */
export async function readEvenTargets(
  context: PowerPoint.RequestContext,
  groups: readonly EvenGroup[],
  analyses: ReadonlyMap<string, LayoutAnalysis>,
  slideIdOf: (sample: EvenSample) => string | null,
): Promise<EvenTarget[]> {
  const members = groups.flatMap((group) =>
    group.members.flatMap((member) => {
      const slideId = slideIdOf(member.sample);
      const analysis = analyses.get(member.sample.layoutId);
      return slideId && analysis ? [{ slideId, member, analysis }] : [];
    }),
  );
  const slides = [...new Set(members.map(({ slideId }) => slideId))];
  const reads = await readRoleTexts(
    context,
    slides.map((slideId) => ({
      slide: context.presentation.slides.getItem(slideId),
      analysis: members.find((entry) => entry.slideId === slideId)!.analysis,
    })),
  );
  return members.map(({ slideId, member }) => ({
    slideId,
    member,
    read: reads[slides.indexOf(slideId)]?.[member.sample.role] ?? null,
  }));
}

/** Per slide: its title's size after the change and what the fit and evening-out did to it. */
export interface TitleReport {
  pt: number | null;
  flags: string[];
}

/**
 * Queues the evening-out's writes. A slide the change adds takes what the check planned, as its
 * text is written in the same batch; any other slide is compared as it stands. The deck's own
 * slides get only what the card named, and none whose text changed since the check.
 */
export function queueEvenOut(
  targets: readonly EvenTarget[],
  analyses: ReadonlyMap<string, LayoutAnalysis>,
  positionOf: (slideId: string) => number,
): {
  queued: number;
  touched: Set<string>;
  flags: Map<string, string[]>;
  leftOut: string[];
} {
  let queued = 0;
  const touched = new Set<string>();
  const flags = new Map<string, string[]>();
  const leftOut: string[] = [];
  const flag = (slideId: string, value: string) =>
    flags.set(slideId, [...new Set([...(flags.get(slideId) ?? []), value])]);
  for (const { slideId, member, read } of targets) {
    const analysis = analyses.get(member.sample.layoutId);
    if (!read || !analysis) continue;
    const { sample } = member;
    if (member.unchecked && sample.role === "title") flag(slideId, "unchecked");
    if (member.outlier && sample.role === "title") flag(slideId, "outlier");
    let writes: { size: number | null; box: Box | null };
    if (!member.writable) writes = { size: null, box: null };
    else if (sample.created && read.text === "")
      writes = { size: member.writeSize, box: member.writeBox };
    else {
      if (!sample.created && read.text !== sample.paragraphs.join("\n")) {
        if (member.writeSize !== null || member.writeBox !== null)
          leftOut.push(
            `slide ${positionOf(slideId)}: its ${sample.role} changed since the check, so it was not evened out`,
          );
        continue;
      }
      const live = liveWrites(member, analysis, {
        size: read.size,
        box: read.shape.box,
      });
      writes = sample.created
        ? live
        : {
            size: member.writeSize !== null ? live.size : null,
            box: member.writeBox !== null ? live.box : null,
          };
    }
    if (writes.size !== null) {
      read.shape.proxy.textFrame.textRange.font.size = writes.size;
      queued += 1;
    }
    if (writes.box) {
      Object.assign(read.shape.proxy, {
        left: writes.box.left,
        top: writes.box.top,
        width: writes.box.width,
        height: writes.box.height,
      });
      queued += 1;
    }
    if (writes.size !== null || writes.box) {
      touched.add(slideId);
      if (sample.role === "title") flag(slideId, "evened");
    }
    const layoutBox = rolePlaceholder(analysis, "title")?.box;
    if (sample.role === "title" && layoutBox && !sameBox(member.box, layoutBox))
      flag(slideId, "grown");
  }
  return { queued, touched, flags, leftOut };
}
