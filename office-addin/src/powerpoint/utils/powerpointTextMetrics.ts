import {
  ARIMO_BOLD,
  ARIMO_REGULAR,
  ARIMO_UNITS_PER_EM,
} from "./powerpointArimoWidths";

/**
 * Text measurement for slide text, the design interpreter's measure.js ported: Arial's advance
 * widths (Arimo's, metric-compatible), times a width factor per face, wrapped the way PowerPoint
 * wraps. Never the browser's canvas, which measures with whatever fonts the host has. Kerning is
 * left out, so lines may differ from PowerPoint's within a few percent of the width.
 */

export const LINE_SPACING = 1.2;
/** A line takes text this much wider than its box, as the design interpreter rounds. */
const EPSILON = 0.01;
/** Arimo's .notdef advance, for characters the table does not hold. */
const MISSING = 1536 / ARIMO_UNITS_PER_EM;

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
 * Width factors against Arial, [regular, bold], by lower-case family name: the design
 * interpreter's measure.js FACTORS (measured there from the installed fonts; numbers only).
 */
const METRIC_ARIAL = [1, 1] as const;
const FACTORS: Record<string, readonly [number, number]> = {
  arial: METRIC_ARIAL,
  helvetica: METRIC_ARIAL,
  "liberation sans": METRIC_ARIAL,
  arimo: METRIC_ARIAL,
  "helvetica neue": [1.04, 1.05],
  "arial narrow": [0.83, 0.83],
  "arial black": [1.25, 1.2],
  verdana: [1.23, 1.35],
  tahoma: [1.08, 1.23],
  georgia: [1.03, 1.18],
  "trebuchet ms": [1.04, 1.11],
  "times new roman": [0.98, 1.02],
  "comic sans ms": [1.11, 1.32],
  calibri: [0.94, 0.93],
  "calibri light": [0.93, 0.92],
  cambria: [1, 1.07],
  aptos: [0.99, 1],
  "aptos narrow": [0.92, 0.93],
  "segoe ui": [1.02, 1.06],
  "century gothic": [1.12, 1.06],
  candara: [0.97, 0.93],
  corbel: [0.95, 0.98],
  constantia: [1.02, 1.02],
  "franklin gothic book": [1.05, 1.06],
  "franklin gothic medium": [1.06, 1.06],
  "gill sans mt": [0.94, 1.05],
  garamond: [0.99, 1.02],
  "book antiqua": [1.05, 1.04],
  "palatino linotype": [1.05, 1.04],
  "bookman old style": [1.14, 1.2],
  "century schoolbook": [1.09, 1.15],
  "lucida sans unicode": [1.26, 1.15],
  "tw cen mt": [1, 1.02],
  rockwell: [1.08, 1.07],
};
const MONOSPACED: Record<string, readonly [number, number]> = {
  "courier new": [1.4, 1.4],
  consolas: [1.28, 1.28],
  "lucida console": [1.4, 1.4],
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
const widest = (table: Record<string, readonly [number, number]>) =>
  [0, 1].map((style) =>
    Math.max(...Object.values(table).map((pair) => pair[style])),
  );
const UNKNOWN = widest(FACTORS);
const UNKNOWN_MONOSPACED = widest(MONOSPACED);
const MONOSPACED_NAME = /mono|courier|consol|code|typewriter/;
const WEIGHT =
  /\s+(?:(semibold|demibold|demi|medium|bold|extrabold|black|heavy)|light|semilight|extralight|thin|regular|book|normal)$/;

/** A face the table does not know measures as the widest one it knows, so fit is never guessed too narrow. */
export function faceFactor(
  face: string | null | undefined,
  bold = false,
): { factor: number; known: boolean } {
  const name = String(face ?? "Arial")
    .trim()
    .replace(/^["']|["']$/g, "")
    .toLowerCase();
  const style = bold ? 1 : 0;
  let family = ALIASES[name] ?? name;
  let heavier = false;
  if (!FACTORS[family] && !MONOSPACED[family]) {
    const weight = WEIGHT.exec(family);
    if (weight) {
      const base = family.slice(0, weight.index);
      family = ALIASES[base] ?? base;
      heavier = weight[1] !== undefined;
    }
  }
  const pair = FACTORS[family] ?? MONOSPACED[family];
  if (pair) return { factor: pair[heavier ? 1 : style], known: true };
  return {
    factor: (MONOSPACED_NAME.test(name) ? UNKNOWN_MONOSPACED : UNKNOWN)[style],
    known: false,
  };
}

/** Scripts Arial lacks (CJK, Hangul, Indic, Thai and more): their text is not judged for fit. */
const UNMEASURED = /[ऀ-෿฀-࿿ᄀ-ᇿ⺀-鿿가-힯豈-﫿＀-￯]/;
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
  for (const char of text) ems += advances.get(char.codePointAt(0)!) ?? MISSING;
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

/** PowerPoint's wrap of one paragraph across `width` points: words at spaces, a word wider than the line between characters. */
export function paragraphLines(
  text: string,
  width: number,
  font: TextFont,
): { text: string; width: number }[] {
  const parts = text.split(/(\s+)/).filter((part) => part !== "");
  const lines: { text: string; width: number }[] = [];
  let line: { text: string; width: number } | null = null;
  let gap = "";
  for (const part of parts) {
    if (/^\s+$/.test(part)) {
      gap += part.replace(/\s/g, " ");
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
