#!/usr/bin/env node
// Prints the advance-width table of src/powerpoint/utils/powerpointArimoWidths.ts from Arimo's
// static TTFs (SIL Open Font License 1.1, https://github.com/googlefonts/Arimo, fonts/ttf), with the
// fonts' copyright notice and version and where they came from:
//   node scripts/arimo-widths.mjs Arimo-Regular.ttf Arimo-Bold.ttf googlefonts/arimo@<commit> \
//     | npx prettier --stdin-filepath src/powerpoint/utils/powerpointArimoWidths.ts \
//     > src/powerpoint/utils/powerpointArimoWidths.ts
// Only advance widths are read and written; no glyph outlines leave the font.
import { readFileSync } from "node:fs";

const RANGES = [
  [0x20, 0x7e],
  [0xa0, 0x24f],
  [0x2c6, 0x2c7],
  [0x2d8, 0x2dd],
  [0x384, 0x3ce],
  [0x400, 0x4ff],
  [0x591, 0x5f4],
  [0x1e00, 0x1eff],
  [0x2000, 0x2027],
  [0x202f, 0x203a],
  [0x2044, 0x2044],
  [0x20a3, 0x20ac],
  [0x20b9, 0x20bd],
  [0x2116, 0x2116],
  [0x2122, 0x2122],
  [0x2190, 0x2195],
  [0x2202, 0x2219],
  [0x221e, 0x221e],
  [0x2248, 0x2265],
  [0x25a0, 0x25cf],
];

function tables(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const count = view.getUint16(4);
  const found = {};
  for (let i = 0; i < count; i++) {
    const at = 12 + i * 16;
    const tag = String.fromCharCode(...bytes.subarray(at, at + 4));
    found[tag] = view.getUint32(at + 8);
  }
  return { view, found };
}

function cmap(view, offset) {
  const glyphs = new Map();
  const subtables = view.getUint16(offset + 2);
  let format4 = null;
  let format12 = null;
  for (let i = 0; i < subtables; i++) {
    const platform = view.getUint16(offset + 4 + i * 8);
    const encoding = view.getUint16(offset + 6 + i * 8);
    const at = offset + view.getUint32(offset + 8 + i * 8);
    const format = view.getUint16(at);
    if (platform === 3 && encoding === 10 && format === 12) format12 = at;
    if (platform === 3 && encoding === 1 && format === 4) format4 = at;
  }
  if (format12 !== null) {
    const groups = view.getUint32(format12 + 12);
    for (let g = 0; g < groups; g++) {
      const at = format12 + 16 + g * 12;
      const start = view.getUint32(at);
      const end = view.getUint32(at + 4);
      const glyph = view.getUint32(at + 8);
      for (let c = start; c <= end; c++) glyphs.set(c, glyph + c - start);
    }
    return glyphs;
  }
  const segments = view.getUint16(format4 + 6) / 2;
  const ends = format4 + 14;
  const starts = ends + segments * 2 + 2;
  const deltas = starts + segments * 2;
  const offsets = deltas + segments * 2;
  for (let s = 0; s < segments; s++) {
    const end = view.getUint16(ends + s * 2);
    const start = view.getUint16(starts + s * 2);
    const delta = view.getInt16(deltas + s * 2);
    const rangeOffset = view.getUint16(offsets + s * 2);
    for (let c = start; c <= end && c !== 0xffff; c++) {
      let glyph;
      if (rangeOffset === 0) glyph = (c + delta) & 0xffff;
      else {
        const at = offsets + s * 2 + rangeOffset + (c - start) * 2;
        glyph = view.getUint16(at);
        if (glyph !== 0) glyph = (glyph + delta) & 0xffff;
      }
      if (glyph !== 0) glyphs.set(c, glyph);
    }
  }
  return glyphs;
}

/** A name table entry (Windows, Unicode), such as 0 the copyright notice or 5 the version. */
function nameOf(view, offset, id) {
  const count = view.getUint16(offset + 2);
  const strings = offset + view.getUint16(offset + 4);
  for (let i = 0; i < count; i++) {
    const record = offset + 6 + i * 12;
    if (view.getUint16(record) !== 3 || view.getUint16(record + 6) !== id)
      continue;
    const length = view.getUint16(record + 8);
    const at = strings + view.getUint16(record + 10);
    let text = "";
    for (let k = 0; k < length; k += 2)
      text += String.fromCharCode(view.getUint16(at + k));
    return text;
  }
  return "";
}

function widths(path) {
  const bytes = new Uint8Array(readFileSync(path));
  const { view, found } = tables(bytes);
  const unitsPerEm = view.getUint16(found.head + 18);
  const metrics = view.getUint16(found.hhea + 34);
  const advance = (glyph) =>
    view.getUint16(found.hmtx + Math.min(glyph, metrics - 1) * 4);
  const glyphs = cmap(view, found.cmap);
  return {
    unitsPerEm,
    copyright: nameOf(view, found.name, 0),
    version: nameOf(view, found.name, 5).split(";")[0],
    ranges: RANGES.map(([start, end]) => [
      start,
      Array.from({ length: end - start + 1 }, (_, k) => {
        const glyph = glyphs.get(start + k);
        return glyph === undefined ? 0 : advance(glyph);
      }),
    ]),
  };
}

const [regularPath, boldPath, source] = process.argv.slice(2);
if (!regularPath || !boldPath || !source) {
  console.error(
    "usage: arimo-widths.mjs Arimo-Regular.ttf Arimo-Bold.ttf googlefonts/arimo@<commit>",
  );
  process.exit(1);
}
const regular = widths(regularPath);
const bold = widths(boldPath);
if (regular.unitsPerEm !== bold.unitsPerEm) throw new Error("units differ");
const table = (font) =>
  font.ranges
    .map(
      ([start, list]) => `  [0x${start.toString(16)}, [${list.join(", ")}]],`,
    )
    .join("\n");
process.stdout
  .write(`/*! Arimo's advance widths. ${regular.copyright}. SIL Open Font License 1.1, https://openfontlicense.org */
// Generated by scripts/arimo-widths.mjs from Arimo Regular and Bold ${regular.version}, ${source}.
// Advance widths only, in font units; 0 where Arimo has no glyph or no advance. Arimo is
// metric-compatible with Arial by design.

export const ARIMO_UNITS_PER_EM = ${regular.unitsPerEm};

export const ARIMO_REGULAR: readonly (readonly [number, readonly number[]])[] = [
${table(regular)}
];

export const ARIMO_BOLD: readonly (readonly [number, readonly number[]])[] = [
${table(bold)}
];
`);
