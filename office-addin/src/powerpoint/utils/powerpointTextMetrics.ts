import {
  ARIMO_BOLD,
  ARIMO_REGULAR,
  ARIMO_UNITS_PER_EM,
} from "./powerpointArimoWidths";
import { powerpointFaceFactors } from "./powerpointLimits";

/**
 * Text measurement for slide text, the design interpreter's measure.js ported: Arial's advance
 * widths (Arimo's, metric-compatible), times a width factor per face, wrapped the way PowerPoint
 * wraps. measure.js sets every line at 1.2 times the size; here a face's lines take its own height,
 * and a face neither knows takes 1.2, so text the design tools fitted is judged alike. Never the
 * browser's canvas, which measures with whatever fonts the host has. Kerning is left out, so lines
 * may differ from PowerPoint's within a few percent of the width.
 */

/** A line takes text this much wider than its box, as the design interpreter rounds. */
const EPSILON = 0.01;
/** Arimo's .notdef advance, for characters the table does not hold. */
const MISSING = 1536 / ARIMO_UNITS_PER_EM;
/** Marks set on the character before them, and format characters: no advance of their own. */
const NO_ADVANCE = /[\p{Mn}\p{Me}\p{Cf}]/u;

const lookup = (table: typeof ARIMO_REGULAR) => {
  const map = new Map<number, number>();
  for (const [start, widths] of table)
    widths.forEach((width, k) => {
      if (width > 0) map.set(start + k, width / ARIMO_UNITS_PER_EM);
    });
  return map;
};
const ADVANCES = { r: lookup(ARIMO_REGULAR), b: lookup(ARIMO_BOLD) };

/**
 * Per face, by lower-case family name: width factors against Arial, regular and bold (the design
 * interpreter's measure.js FACTORS, measured there from the installed fonts), and the single
 * line's height per point of size (ascent, descent and line gap as Windows sets the face, from the
 * fonts installed with macOS and Office for Mac, rounded up). Numbers only.
 */
type FaceRow = readonly [regular: number, bold: number, line: number];
const METRIC_ARIAL: FaceRow = [1, 1, 1.15];
const FACTORS: Record<string, FaceRow> = {
  arial: METRIC_ARIAL,
  helvetica: METRIC_ARIAL,
  "liberation sans": METRIC_ARIAL,
  arimo: METRIC_ARIAL,
  "helvetica neue": [1.04, 1.05, 1.21],
  "arial narrow": [0.83, 0.83, 1.15],
  "arial black": [1.25, 1.2, 1.42],
  verdana: [1.23, 1.35, 1.22],
  tahoma: [1.08, 1.23, 1.21],
  georgia: [1.03, 1.18, 1.14],
  "trebuchet ms": [1.04, 1.11, 1.17],
  "times new roman": [0.98, 1.02, 1.15],
  "comic sans ms": [1.11, 1.32, 1.4],
  calibri: [0.94, 0.93, 1.23],
  "calibri light": [0.93, 0.92, 1.23],
  cambria: [1, 1.07, 1.18],
  aptos: [0.99, 1, 1.29],
  "aptos narrow": [0.92, 0.93, 1.29],
  "segoe ui": [1.02, 1.06, 1.34],
  "century gothic": [1.12, 1.06, 1.23],
  candara: [0.97, 0.93, 1.23],
  corbel: [0.95, 0.98, 1.23],
  constantia: [1.02, 1.02, 1.23],
  "franklin gothic book": [1.05, 1.06, 1.14],
  "franklin gothic medium": [1.06, 1.06, 1.14],
  "gill sans mt": [0.94, 1.05, 1.16],
  garamond: [0.99, 1.02, 1.13],
  "book antiqua": [1.05, 1.04, 1.25],
  "palatino linotype": [1.05, 1.04, 1.35],
  "bookman old style": [1.14, 1.2, 1.18],
  "century schoolbook": [1.09, 1.15, 1.21],
  "lucida sans unicode": [1.26, 1.15, 1.54],
  "tw cen mt": [1, 1.02, 1.09],
  rockwell: [1.08, 1.07, 1.18],
};
const MONOSPACED: Record<string, FaceRow> = {
  "courier new": [1.4, 1.4, 1.14],
  consolas: [1.28, 1.28, 1.18],
  "lucida console": [1.4, 1.4, 1],
};
const ALIASES: Record<string, string> = {
  carlito: "calibri",
  caladea: "cambria",
  "liberation serif": "times new roman",
  tinos: "times new roman",
  "liberation mono": "courier new",
  cousine: "courier new",
  "aptos display": "aptos",
  selawik: "segoe ui",
  palatino: "palatino linotype",
  "gill sans": "gill sans mt",
  "franklin gothic": "franklin gothic book",
  "lucida sans": "lucida sans unicode",
  courier: "courier new",
};
/** measure.js's line height, which it uses for every face. */
const DESIGN_TOOLS_LINE = 1.2;
const widest = (table: Record<string, FaceRow>): FaceRow => {
  const most = (k: 0 | 1) =>
    Math.max(...Object.values(table).map((row) => row[k]));
  return [most(0), most(1), DESIGN_TOOLS_LINE];
};
const UNKNOWN = widest(FACTORS);
const UNKNOWN_MONOSPACED = widest(MONOSPACED);
const MONOSPACED_NAME = /mono|courier|consol|code|typewriter/;
const WEIGHT =
  /\s+(?:(semibold|demibold|demi|medium|bold|extrabold|black|heavy)|light|semilight|extralight|thin|regular|book|normal)$/;

export interface FaceMeasure {
  /** The width factor against Arial. */
  factor: number;
  /** The single line's height per point of size. */
  line: number;
  /** Whether the width is the face's own, declared or in the table, not the widest one's. */
  known: boolean;
}

const measures = new Map<string, FaceMeasure>();
let measuresOf: unknown = null;

/**
 * A face the deployment declares (powerpoint_fit.face_factors) takes its values first, then the
 * table's; one neither knows takes the table's widest width, so fit is never guessed too narrow,
 * at the design tools' line height.
 */
export function faceFactor(
  face: string | null | undefined,
  bold = false,
): FaceMeasure {
  const declared = powerpointFaceFactors();
  if (measuresOf !== declared) {
    measures.clear();
    measuresOf = declared;
  }
  const key = `${bold ? "b" : "r"}${face ?? ""}`;
  const cached = measures.get(key);
  if (cached) return cached;
  const name = String(face ?? "Arial")
    .trim()
    .replace(/^["']|["']$/g, "")
    .toLowerCase();
  const knows = (family: string) =>
    declared.has(family) || !!FACTORS[family] || !!MONOSPACED[family];
  const resolve = (family: string) =>
    declared.has(family) ? family : (ALIASES[family] ?? family);
  let family = resolve(name);
  let heavier = false;
  if (!knows(family)) {
    const weight = WEIGHT.exec(family);
    if (weight) {
      family = resolve(family.slice(0, weight.index));
      heavier = weight[1] !== undefined;
    }
  }
  const style = heavier || bold ? 1 : 0;
  const own = declared.get(family);
  const row = FACTORS[family] ?? MONOSPACED[family];
  const width = style
    ? (own?.bold ?? row?.[1] ?? own?.regular)
    : (own?.regular ?? row?.[0]);
  const fallback = MONOSPACED_NAME.test(name) ? UNKNOWN_MONOSPACED : UNKNOWN;
  const measure = {
    factor: width ?? fallback[bold ? 1 : 0],
    line: own?.line ?? row?.[2] ?? fallback[2],
    known: width !== undefined,
  };
  measures.set(key, measure);
  return measure;
}

/** The face's name where neither the deployment nor the table knows it, so its text is an estimate. */
export function unknownFace(face: string | null | undefined): string | null {
  return face && !faceFactor(face).known ? face : null;
}

/** Scripts Arial lacks (Arabic, CJK, Hangul, Indic, Thai and more): their text is not judged for fit. */
const UNMEASURED =
  /[\u0600-\u08ff\u0900-\u0dff\u0e00-\u0fff\u1100-\u11ff\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\ufb50-\ufdff\ufe70-\ufefe\uff00-\uffef]/;
export const unmeasurable = (text: string) => UNMEASURED.test(text);

export interface TextFont {
  size: number;
  bold: boolean;
  face: string | null;
}

/** The width in points of `text`. */
export function widthOf(text: string, { size, bold, face }: TextFont): number {
  const advances = bold ? ADVANCES.b : ADVANCES.r;
  let ems = 0;
  for (const char of text)
    ems +=
      advances.get(char.codePointAt(0)!) ??
      (NO_ADVANCE.test(char) ? 0 : MISSING);
  return ems * size * faceFactor(face, bold).factor;
}

/** A word wider than the line broken between characters, as many on each piece as fit. */
function brokenWord(word: string, max: number, font: TextFont): string[] {
  const pieces: string[] = [];
  let current = "";
  for (const char of word) {
    if (current && widthOf(current + char, font) > max) {
      pieces.push(current);
      current = char;
    } else current += char;
  }
  if (current) pieces.push(current);
  return pieces;
}

/** Spaces a line breaks at: not the no-break, figure and narrow no-break spaces. */
const BREAKING_SPACE = /[^\S\u00a0\u2007\u202f]/;
const BREAKING_SPACES = /([^\S\u00a0\u2007\u202f]+)/;

/** PowerPoint's wrap of one paragraph across `width` points: words at spaces, a word wider than the line between characters. */
export function paragraphLines(
  text: string,
  width: number,
  font: TextFont,
): { text: string; width: number }[] {
  const parts = text.split(BREAKING_SPACES).filter((part) => part !== "");
  const lines: { text: string; width: number }[] = [];
  let line: { text: string; width: number } | null = null;
  let gap = "";
  for (const part of parts) {
    if (BREAKING_SPACE.test(part[0])) {
      gap += " ".repeat([...part].length);
      continue;
    }
    const wordWidth = widthOf(part, font);
    const gapWidth = widthOf(gap, font);
    if (line && line.width + gapWidth + wordWidth <= width + EPSILON) {
      line.text += gap + part;
      line.width += gapWidth + wordWidth;
    } else {
      if (line) lines.push(line);
      if (wordWidth <= width + EPSILON) line = { text: part, width: wordWidth };
      else {
        const pieces = brokenWord(part, width + EPSILON, font);
        for (const piece of pieces.slice(0, -1))
          lines.push({ text: piece, width: widthOf(piece, font) });
        const last = pieces.at(-1)!;
        line = { text: last, width: widthOf(last, font) };
      }
    }
    gap = "";
  }
  if (line) lines.push(line);
  return lines.length > 0 ? lines : [{ text: "", width: 0 }];
}
