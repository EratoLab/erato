import { TITLE_PLACEHOLDER_TYPES } from "./powerpointPackage";

import type { PptxLayoutTwin } from "./powerpointPackage";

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

/**
 * An area generated content keeps clear of: footer, date, slide number, a logo, a rule. A footer,
 * date or slide number a new slide shows carries its placeholder's idx, and its text where given.
 */
export interface Zone {
  box: Box;
  kind: string;
  name: string;
  idx?: number;
  text?: string;
}

interface InchBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** The design tools' frame (ERMCP-87): inches, every box inside the slide. */
export interface LayoutFrame {
  slide: { w: number; h: number };
  title: InchBox | null;
  /** The small text placeholder right under the title; `idx` is its <p:ph idx>. */
  subtitle: (InchBox & { idx: number }) | null;
  content: InchBox;
  keepOut: (InchBox & { kind: string; idx?: number; text?: string })[];
  /** The target layout in OOXML values, so the design tools write its twin. */
  layout?: PptxLayoutTwin;
}

export interface FramePlaceholder {
  name: string;
  /** Office.js placeholder type; null where unknown. */
  type: string | null;
  box: Box;
  /** <p:ph idx> from the presentation file; absent where the file was not read. */
  idx?: number;
  /** A footer's or date's own text in the file. */
  text?: string;
}

const CONTENT_TYPES = new Set([
  "Body",
  "VerticalBody",
  "Content",
  "VerticalContent",
  "Chart",
  "Table",
]);
/** A small one of these under the title belongs to the title band; only content types make the content area. */
const FIELD_TYPES = new Set([...CONTENT_TYPES, "Subtitle"]);
const SUBTITLE_TYPES = new Set(["Body", "Content", "Subtitle"]);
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
/** The design tools take at most 16 keep-out boxes, and a zone's text up to 200 characters. */
const MAX_ZONES = 16;
const MAX_ZONE_TEXT = 200;
const SAME_BOX_PT = 1;
const MIN_FREE_PT = 72;
const MIN_COLLISION_PT2 = 1;
const MIN_OFF_SLIDE_PT = 0.5;
const MAX_REPORTED = 10;

const right = (box: Box) => box.left + box.width;
const bottom = (box: Box) => box.top + box.height;
const area = (box: Box) => box.width * box.height;
const widthOverlap = (a: Box, b: Box) =>
  Math.min(right(a), right(b)) - Math.max(a.left, b.left);
const heightOverlap = (a: Box, b: Box) =>
  Math.min(bottom(a), bottom(b)) - Math.max(a.top, b.top);
const taller = (a: Box, b: Box) => (b.height > a.height ? b : a);

export function overlapArea(a: Box, b: Box): number {
  const w = widthOverlap(a, b);
  const h = heightOverlap(a, b);
  return w > 0 && h > 0 ? w * h : 0;
}

/** Hosts may give a placeholder that takes the master's position no box. */
const isPlaced = (box: Box) => box.width > 0 && box.height > 0;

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

interface Placed {
  placeholder: FramePlaceholder;
  box: Box;
}

/** From `start` down, taking in each field that starts within TITLE_BAND_GAP_PT of the band's end, top first. */
function titleBand(start: number, fields: Placed[]) {
  let end = start;
  const joined: Placed[] = [];
  for (const field of [...fields].sort((a, b) => a.box.top - b.box.top))
    if (field.box.top < end + TITLE_BAND_GAP_PT && bottom(field.box) > end) {
      end = bottom(field.box);
      joined.push(field);
    }
  return { end, joined };
}

/**
 * Inside the title's side margins: the tallest stretch below the title band that no zone in that
 * column crosses; else above the title where it sits low; else below the band with the zones as
 * keep-outs inside. Never over the title.
 */
function freeArea(
  slide: Size,
  title: Box | null,
  top: number,
  zones: Zone[],
): Box {
  const marginX = MARGIN_SHARE * slide.width;
  const marginY = MARGIN_SHARE * slide.height;
  const limit = slide.height - marginY;
  const side = title
    ? Math.max(0, Math.min(title.left, slide.width - right(title)))
    : marginX;
  const strip = (from: number, to: number, inset = side): Box => ({
    left: inset,
    top: from,
    width: slide.width - 2 * inset,
    height: to - from,
  });
  const column = strip(0, slide.height);
  const crossing = zones
    .map(({ box }) => box)
    .filter(
      (box) =>
        widthOverlap(box, column) > 0 && bottom(box) > top && box.top < limit,
    )
    .sort((a, b) => a.top - b.top);
  const gaps: Box[] = [];
  let from = top;
  for (const box of crossing) {
    if (box.top > from) gaps.push(strip(from, box.top));
    from = Math.max(from, bottom(box));
  }
  gaps.push(strip(from, limit));
  const found = [
    gaps.reduce(taller),
    ...(title ? [strip(marginY, title.top)] : []),
    strip(top, limit),
  ].find((box) => box.width > MIN_FREE_PT && box.height > MIN_FREE_PT);
  if (found) return found;
  const room = [
    strip(top, limit, marginX),
    ...(title ? [strip(marginY, title.top, marginX)] : []),
  ].reduce(taller);
  return room.height > 0 ? room : strip(marginY, limit, marginX);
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

/** A field beside the candidate makes it one of a row of headings (Comparison), not a subline. */
function isSubtitle(field: Placed, title: Box, fields: Placed[]): boolean {
  const { box, placeholder } = field;
  return (
    placeholder.idx !== undefined &&
    SUBTITLE_TYPES.has(placeholder.type ?? "") &&
    widthOverlap(box, title) >= Math.min(box.width, title.width) / 2 &&
    !fields.some(
      (other) =>
        other !== field &&
        heightOverlap(other.box, box) > 0 &&
        widthOverlap(other.box, box) <= 0,
    )
  );
}

/**
 * The title placeholder; the field directly under it as the subtitle; the union of the content
 * placeholders that are not small fields, else the free area under the title band; and the zones:
 * footer, date and slide-number placeholders plus the graphics slides of this layout show, clipped
 * to the slide. No frame where the title or a text placeholder has no box. `shownFooters`: the
 * footer types a new slide shows, whose zones carry idx and text.
 */
export function layoutFrame(
  slide: Size,
  allPlaceholders: readonly FramePlaceholder[],
  graphics: readonly Zone[],
  shownFooters: ReadonlySet<string> = new Set(),
): { frame: LayoutFrame | null; zones: Zone[]; zonesLeftOut: number } {
  if (
    allPlaceholders.some(
      (p) =>
        !isPlaced(p.box) &&
        p.type &&
        (TITLE_PLACEHOLDER_TYPES.has(p.type) || FIELD_TYPES.has(p.type)),
    )
  )
    return { frame: null, zones: [], zonesLeftOut: 0 };
  const placeholders = allPlaceholders.filter((p) => isPlaced(p.box));
  const slideArea = area({ left: 0, top: 0, ...slide });
  const titleRead = placeholders.find(
    (p) => p.type && TITLE_PLACEHOLDER_TYPES.has(p.type),
  );
  const title = titleRead ? clip(titleRead.box, slide) : null;
  const placed = (types: Set<string>) =>
    placeholders.flatMap((placeholder) => {
      const box =
        placeholder.type && types.has(placeholder.type)
          ? clip(placeholder.box, slide)
          : null;
      return box ? [{ placeholder, box }] : [];
    });
  const isField = (box: Box) => box.height < SMALL_FIELD_SHARE * slide.height;
  const fields = placed(FIELD_TYPES).filter(({ box }) => isField(box));
  const large = placed(CONTENT_TYPES)
    .filter(({ box }) => !isField(box))
    .map(({ box }) => box);
  const band = titleBand(
    title ? bottom(title) : MARGIN_SHARE * slide.height,
    fields,
  );
  const underTitle = band.joined.at(0);
  const subtitle =
    title && underTitle && isSubtitle(underTitle, title, fields)
      ? { box: underTitle.box, idx: underTitle.placeholder.idx! }
      : null;
  let zones: Zone[] = [
    ...placeholders.flatMap((p) =>
      p.type && FOOTER_KINDS[p.type]
        ? [
            {
              box: p.box,
              kind: FOOTER_KINDS[p.type],
              name: p.name,
              ...(p.idx !== undefined && shownFooters.has(p.type)
                ? {
                    idx: p.idx,
                    ...(p.text && p.text.length <= MAX_ZONE_TEXT
                      ? { text: p.text }
                      : {}),
                  }
                : {}),
            },
          ]
        : [],
    ),
    ...graphics,
  ].flatMap((zone) => {
    const box = clip(zone.box, slide);
    return box && area(box) < BACKDROP_SHARE * slideArea
      ? [{ ...zone, box }]
      : [];
  });
  const content = large.length
    ? union(large)
    : freeArea(slide, title, band.end, zones);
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
      subtitle: subtitle
        ? { ...inchBox(subtitle.box, slideIn), idx: subtitle.idx }
        : null,
      content: inchBox(content, slideIn),
      keepOut: zones.map(({ box, kind, idx, text }) => ({
        ...inchBox(box, slideIn),
        kind,
        ...(idx !== undefined ? { idx } : {}),
        ...(text ? { text } : {}),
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
