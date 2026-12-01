import { TITLE_PLACEHOLDER_TYPES } from "./powerpointPackage";

/** Points, as Office.js and the file reader give boxes. */
export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface Size {
  width: number;
  height: number;
}

/** An area generated content keeps clear of: footer, date, slide number, a logo, a rule. */
export interface Zone {
  box: Box;
  kind: string;
  name: string;
}

export interface InchBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** The design tools' frame (ERMCP-87): inches, every box inside the slide. */
export interface LayoutFrame {
  slide: { w: number; h: number };
  title: InchBox | null;
  content: InchBox;
  keepOut: (InchBox & { kind: string })[];
}

const CONTENT_TYPES = new Set([
  "Body",
  "VerticalBody",
  "Content",
  "VerticalContent",
  "Chart",
  "Table",
]);
export const FOOTER_KINDS: Record<string, string> = {
  Footer: "footer",
  Date: "date",
  SlideNumber: "slideNumber",
};
/** A text placeholder lower than this share of the slide is a field (subtitle line, source), not the content area. */
const SMALL_FIELD_SHARE = 0.12;
/** A graphic over half the slide, the content area or a content placeholder is a backdrop, not a zone to keep clear of. */
const BACKDROP_SHARE = 0.5;
/** A field starting this close below the title belongs to the title band. */
const TITLE_BAND_GAP_PT = 36;
const MARGIN_SHARE = 0.05;
/** The design tools take at most 16 keep-out boxes. */
const MAX_ZONES = 16;
const SAME_BOX_PT = 1;
const MIN_COLLISION_PT2 = 1;
const MIN_OFF_SLIDE_PT = 0.5;
const MAX_REPORTED = 20;

const right = (box: Box) => box.left + box.width;
const bottom = (box: Box) => box.top + box.height;
const area = (box: Box) => box.width * box.height;

export function overlapArea(a: Box, b: Box): number {
  const w = Math.min(right(a), right(b)) - Math.max(a.left, b.left);
  const h = Math.min(bottom(a), bottom(b)) - Math.max(a.top, b.top);
  return w > 0 && h > 0 ? w * h : 0;
}

/** A line has no height; it still keeps text off itself. */
function clip(box: Box, slide: Size): Box | null {
  const width = Math.max(box.width, 1);
  const height = Math.max(box.height, 1);
  const left = Math.max(0, box.left);
  const top = Math.max(0, box.top);
  const out = {
    left,
    top,
    width: Math.min(slide.width, box.left + width) - left,
    height: Math.min(slide.height, box.top + height) - top,
  };
  return out.width > 0 && out.height > 0 ? out : null;
}

function union(boxes: Box[]): Box {
  const left = Math.min(...boxes.map((box) => box.left));
  const top = Math.min(...boxes.map((box) => box.top));
  return {
    left,
    top,
    width: Math.max(...boxes.map(right)) - left,
    height: Math.max(...boxes.map(bottom)) - top,
  };
}

const sameBox = (a: Box, b: Box) =>
  Math.abs(a.left - b.left) <= SAME_BOX_PT &&
  Math.abs(a.top - b.top) <= SAME_BOX_PT &&
  Math.abs(a.width - b.width) <= SAME_BOX_PT &&
  Math.abs(a.height - b.height) <= SAME_BOX_PT;

const MIN_FREE_PT = 72;

/**
 * Between the title band and the highest zone below it, inside the title's side margins; above the
 * title where it sits too low for that, else the slide inside its margins.
 */
function freeArea(
  slide: Size,
  title: Box | null,
  fields: Box[],
  zones: Zone[],
): Box {
  const marginX = MARGIN_SHARE * slide.width;
  const marginY = MARGIN_SHARE * slide.height;
  const side = title
    ? Math.max(0, Math.min(title.left, slide.width - right(title)))
    : marginX;
  let top = title ? bottom(title) : marginY;
  for (const field of [...fields].sort((a, b) => a.top - b.top))
    if (field.top < top + TITLE_BAND_GAP_PT && bottom(field) > top)
      top = bottom(field);
  const below = zones
    .map(({ box }) => box.top)
    .filter((zoneTop) => zoneTop > top);
  const end = below.length ? Math.min(...below) : slide.height - marginY;
  const width = slide.width - 2 * side;
  if (width > MIN_FREE_PT && end - top > MIN_FREE_PT)
    return { left: side, top, width, height: end - top };
  if (title && width > MIN_FREE_PT && title.top - marginY > MIN_FREE_PT)
    return { left: side, top: marginY, width, height: title.top - marginY };
  return {
    left: marginX,
    top: marginY,
    width: slide.width - 2 * marginX,
    height: slide.height - 2 * marginY,
  };
}

const inches = (pt: number) => Math.round((pt / 72) * 1000) / 1000;

function inchBox(box: Box, slide: { w: number; h: number }): InchBox {
  const x = inches(box.left);
  const y = inches(box.top);
  const fit = (value: number, room: number) =>
    Math.max(0.001, Math.min(value, Math.round(room * 1000) / 1000));
  return {
    x,
    y,
    w: fit(inches(box.width), slide.w - x),
    h: fit(inches(box.height), slide.h - y),
  };
}

export interface FramePlaceholder {
  name: string;
  /** Office.js placeholder type; null where unknown. */
  type: string | null;
  box: Box;
}

/**
 * The title placeholder; the union of the content placeholders that are not small fields, else the
 * free area under the title; and the zones: footer, date and slide-number placeholders plus the
 * graphics slides of this layout show, clipped to the slide.
 */
export function layoutFrame(
  slide: Size,
  placeholders: readonly FramePlaceholder[],
  graphics: readonly Zone[],
): { frame: LayoutFrame; zones: Zone[]; zonesLeftOut: number } {
  const slideArea = area({ left: 0, top: 0, ...slide });
  const titleRead = placeholders.find(
    (p) => p.type && TITLE_PLACEHOLDER_TYPES.has(p.type),
  );
  const title = titleRead ? clip(titleRead.box, slide) : null;
  const texts = placeholders.flatMap((p) => {
    const box = p.type && CONTENT_TYPES.has(p.type) ? clip(p.box, slide) : null;
    return box ? [box] : [];
  });
  const isField = (box: Box) => box.height < SMALL_FIELD_SHARE * slide.height;
  let zones = [
    ...placeholders.flatMap((p) =>
      p.type && FOOTER_KINDS[p.type]
        ? [{ box: p.box, kind: FOOTER_KINDS[p.type], name: p.name }]
        : [],
    ),
    ...graphics,
  ].flatMap((zone) => {
    const box = clip(zone.box, slide);
    return box && area(box) < BACKDROP_SHARE * slideArea
      ? [{ ...zone, box }]
      : [];
  });
  const large = texts.filter((box) => !isField(box));
  const content = large.length
    ? union(large)
    : freeArea(slide, title, texts.filter(isField), zones);
  const behind = (zone: Zone, box: Box) =>
    overlapArea(zone.box, box) >= BACKDROP_SHARE * area(box);
  zones = zones.filter(
    (zone, i) =>
      !behind(zone, content) &&
      !large.some((box) => behind(zone, box)) &&
      !zones.slice(0, i).some((other) => sameBox(other.box, zone.box)),
  );
  let zonesLeftOut = 0;
  if (zones.length > MAX_ZONES) {
    const kept = new Set(
      [...zones].sort((a, b) => area(b.box) - area(a.box)).slice(0, MAX_ZONES),
    );
    zonesLeftOut = zones.length - MAX_ZONES;
    zones = zones.filter((zone) => kept.has(zone));
  }
  const slideIn = { w: inches(slide.width), h: inches(slide.height) };
  return {
    frame: {
      slide: slideIn,
      title: title ? inchBox(title, slideIn) : null,
      content: inchBox(content, slideIn),
      keepOut: zones.map(({ box, kind }) => ({
        ...inchBox(box, slideIn),
        kind,
      })),
    },
    zones,
    zonesLeftOut,
  };
}

export interface CheckedShape {
  name: string;
  /** Office.js placeholder type; null for other shapes or where unknown. */
  type: string | null;
  box: Box;
}

/** Shapes in a keep-out zone, and shapes reaching past the slide's edges. */
export function slideChecks(
  shapes: readonly CheckedShape[],
  zones: readonly Zone[],
  slide: Size | null,
) {
  const collisions: { shape: string; kind: string; areaPt2: number }[] = [];
  const offSlide: { shape: string; byPt: Record<string, number> }[] = [];
  for (const shape of shapes) {
    if (shape.type && FOOTER_KINDS[shape.type]) continue;
    for (const zone of zones) {
      const overlap = overlapArea(shape.box, zone.box);
      if (overlap >= MIN_COLLISION_PT2)
        collisions.push({
          shape: shape.name,
          kind: zone.kind,
          areaPt2: Math.round(overlap),
        });
    }
    if (!slide) continue;
    const byPt = Object.fromEntries(
      Object.entries({
        left: -shape.box.left,
        top: -shape.box.top,
        right: right(shape.box) - slide.width,
        bottom: bottom(shape.box) - slide.height,
      })
        .filter(([, by]) => by > MIN_OFF_SLIDE_PT)
        .map(([side, by]) => [side, Math.round(by * 10) / 10]),
    );
    if (Object.keys(byPt).length > 0)
      offSlide.push({ shape: shape.name, byPt });
  }
  return {
    collisions: collisions.slice(0, MAX_REPORTED),
    offSlide: offSlide.slice(0, MAX_REPORTED),
  };
}
