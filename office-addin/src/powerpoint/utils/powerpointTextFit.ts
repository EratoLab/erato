import {
  faceFactor,
  paragraphLines,
  unmeasurable,
} from "./powerpointTextMetrics";

import type { Box, Size } from "./powerpointLayoutFrame";
import type { PptxTextStyle } from "./powerpointPackage";

/** Text over its box by no more than this is rounding, not overflow. */
const ROUNDING_PT = 0.5;
const SIZE_STEP_PT = 0.5;

export interface TextBlock {
  lines: number;
  /** Points the lines take, insets left out. */
  height: number;
  /** The first line's pitch. */
  pitch: number;
}

/** The size the text is drawn at: a fontScale the template wrote applies. */
export function drawnSize(style: PptxTextStyle, size: number): number {
  return style.autofit.kind === "shrink" && style.autofit.fontScale !== null
    ? size * style.autofit.fontScale
    : size;
}

/** The design interpreter's textLayout: lines at the face's height and the style's spacing across the box's inner width. */
export function textBlock(
  paragraphs: readonly string[],
  style: PptxTextStyle,
  size: number,
  boxWidth: number,
): TextBlock {
  const drawn = drawnSize(style, size);
  const reduction =
    style.autofit.kind === "shrink" ? (style.autofit.lineReduction ?? 0) : 0;
  const width = style.wrap
    ? Math.max(
        1,
        boxWidth - style.insets.left - style.insets.right - style.marginLeft,
      )
    : Infinity;
  const { line } = faceFactor(style.face, style.bold);
  const pitch =
    "points" in style.lineSpacing
      ? style.lineSpacing.points
      : drawn * line * style.lineSpacing.share * (1 - reduction);
  const before = !style.spaceBefore
    ? 0
    : "points" in style.spaceBefore
      ? style.spaceBefore.points
      : style.spaceBefore.share * drawn * line;
  const font = { size: drawn, bold: style.bold, face: style.face };
  let lines = 0;
  let height = 0;
  paragraphs.forEach((paragraph, i) => {
    const text = style.caps ? paragraph.toUpperCase() : paragraph;
    const count = paragraphLines(text, width, font).length;
    if (i > 0) height += before;
    lines += count;
    height += count * pitch;
  });
  return { lines, height, pitch };
}

const right = (box: Box) => box.left + box.width;
const bottom = (box: Box) => box.top + box.height;
const across = (a: Box, b: Box) =>
  Math.min(right(a), right(b)) - Math.max(a.left, b.left) > 0;

/** Free points beside the box, up and down, before an obstacle or the slide's edge. */
export function roomAround(
  box: Box,
  obstacles: readonly Box[],
  slide: Size,
): { up: number; down: number } {
  let up = box.top;
  let down = slide.height - bottom(box);
  for (const other of obstacles) {
    if (!across(other, box)) continue;
    if (other.top < box.top)
      up = Math.min(up, Math.max(0, box.top - bottom(other)));
    if (bottom(other) > bottom(box))
      down = Math.min(down, Math.max(0, other.top - bottom(box)));
  }
  return { up: Math.max(0, up), down: Math.max(0, down) };
}

/** Room the text may take past its box: against its anchor, half each way when centred. */
function roomByAnchor(
  style: PptxTextStyle,
  room: { up: number; down: number },
) {
  return style.anchor === "b"
    ? room.up
    : style.anchor === "t"
      ? room.down
      : 2 * Math.min(room.up, room.down);
}

function grownBox(box: Box, style: PptxTextStyle, by: number): Box {
  const extra = Math.ceil(by * 10) / 10;
  if (style.anchor === "b")
    return { ...box, top: box.top - extra, height: box.height + extra };
  if (style.anchor === "t") return { ...box, height: box.height + extra };
  return { ...box, top: box.top - extra / 2, height: box.height + extra };
}

export type FitOutcome =
  /** As the template designed it, slack into free space included. */
  | { kind: "fits"; size: number; lines: number }
  | { kind: "grown"; size: number; lines: number; box: Box; by: number }
  | {
      kind: "shrunk";
      size: number;
      lines: number;
      box: Box | null;
      by: number;
    }
  /** Not even at the floor; `chars` is about what fits there. */
  | {
      kind: "too_long";
      size: number;
      floor: number;
      lines: number;
      neededPt: number;
      roomPt: number;
      chars: number;
    }
  | { kind: "unchecked" };

export interface FitInput {
  paragraphs: readonly string[];
  style: PptxTextStyle;
  /** The size the text inherits (or keeps); the ladder starts there. */
  size: number;
  box: Box;
  /** Boxes the text must stay clear of: zones and other placeholders that hold text. */
  obstacles: readonly Box[];
  slide: Size;
  floor: number;
  slackLines: number;
}

/**
 * The fit policy of both routes, in order: the text as the template set it, with up to
 * `slackLines` lines of designer slack into free space; the box grown against its anchor into
 * free space; the size stepped down, the box grown as needed, never below `floor`; else too long,
 * with about the characters that fit at the floor.
 */
export function fitText(input: FitInput): FitOutcome {
  const { paragraphs, style, size, box, obstacles, slide, floor, slackLines } =
    input;
  if (paragraphs.some(unmeasurable)) return { kind: "unchecked" };
  const inner = box.height - style.insets.top - style.insets.bottom;
  const room = roomByAnchor(style, roomAround(box, obstacles, slide));
  const at = (pt: number) => textBlock(paragraphs, style, pt, box.width);
  const start = at(size);
  const over = start.height - inner;
  if (over <= ROUNDING_PT) return { kind: "fits", size, lines: start.lines };
  if (over <= room) {
    const slack =
      style.autofit.kind !== "grow" &&
      Math.ceil((over - ROUNDING_PT) / start.pitch) <= slackLines;
    if (slack) return { kind: "fits", size, lines: start.lines };
    return {
      kind: "grown",
      size,
      lines: start.lines,
      box: grownBox(box, style, over),
      by: over,
    };
  }
  const low = Math.min(floor, size);
  for (
    let pt = Math.floor((size - SIZE_STEP_PT) / SIZE_STEP_PT) * SIZE_STEP_PT;
    pt >= low - 1e-9;
    pt -= SIZE_STEP_PT
  ) {
    const block = at(pt);
    const past = block.height - inner;
    if (past <= room)
      return {
        kind: "shrunk",
        size: pt,
        lines: block.lines,
        box: past > ROUNDING_PT ? grownBox(box, style, past) : null,
        by: Math.max(0, past),
      };
  }
  const atFloor = at(low);
  return {
    kind: "too_long",
    size,
    floor: low,
    lines: atFloor.lines,
    neededPt: atFloor.height,
    roomPt: inner + room,
    chars: characterBudget(paragraphs, style, low, box.width, inner + room),
  };
}

/** About how many characters of the text fit in `height` points at `size`. */
export function characterBudget(
  paragraphs: readonly string[],
  style: PptxTextStyle,
  size: number,
  width: number,
  height: number,
): number {
  const text = paragraphs.join("\n");
  const fits = (n: number) =>
    textBlock(text.slice(0, n).split("\n"), style, size, width).height <=
    height + ROUNDING_PT;
  let low = 0;
  let high = text.length;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (fits(mid)) low = mid;
    else high = mid - 1;
  }
  return low;
}

/** Lines a box holds at its style's size, and about the characters of plain text in them. */
export function placeholderCapacity(
  style: PptxTextStyle,
  box: Box,
  slackLines: number,
): { lines: number; chars: number } {
  const one = textBlock(["x"], style, style.size, box.width);
  const inner = box.height - style.insets.top - style.insets.bottom;
  const lines = Math.max(
    1,
    Math.floor((inner + ROUNDING_PT) / one.pitch) +
      (inner < one.pitch ? slackLines : 0),
  );
  const sample =
    "Lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor ";
  const perLine =
    characterBudget(
      [sample.repeat(4)],
      style,
      style.size,
      box.width,
      one.pitch,
    ) || 1;
  return { lines, chars: lines * perLine };
}
