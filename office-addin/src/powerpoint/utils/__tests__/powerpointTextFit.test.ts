import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it, onTestFinished } from "vitest";

import { setPowerPointFit } from "../../../test/mocks/powerpoint/limits";
import { bytesSource, openOfficeZip } from "../../../utils/officeZipReader";
import { writeOfficeZip } from "../../../utils/officeZipWriter";
import { readPptxLayouts } from "../powerpointPackage";
import {
  characterBudget,
  fitText,
  placeholderCapacity,
  textBlock,
} from "../powerpointTextFit";
import {
  faceFactor,
  paragraphLines,
  unmeasurable,
  widthOf,
} from "../powerpointTextMetrics";

import type { PptxTextStyle } from "../powerpointPackage";

const NORDWIND = path.join(
  __dirname,
  "../../../test/fixtures/powerpoint/nordwind-master.potx",
);
const TITLE_SLIDE = "2147483649";
const CONTENT = "2147483650";
const CHAPTER = "2147483651";

/** The fictive master, with `patch` applied to the parts it names. */
async function nordwind(patch: Record<string, (xml: string) => string> = {}) {
  const source = await openOfficeZip(
    bytesSource(new Uint8Array(readFileSync(NORDWIND))),
  );
  const files = [];
  for (const { name } of source.entries()) {
    const data = await source.read(name, 1e8);
    files.push({
      name,
      data: patch[name]
        ? new TextEncoder().encode(patch[name](new TextDecoder().decode(data)))
        : data,
    });
  }
  return openOfficeZip(bytesSource(await writeOfficeZip(files)));
}

const style = (overrides: Partial<PptxTextStyle> = {}): PptxTextStyle => ({
  size: 28,
  bold: false,
  caps: false,
  face: "Arial",
  lineSpacing: { share: 1 },
  spaceBefore: null,
  marginLeft: 0,
  insets: { left: 7.2, top: 3.6, right: 7.2, bottom: 3.6 },
  anchor: "t",
  wrap: true,
  autofit: { kind: "none" },
  ...overrides,
});

describe("text metrics", () => {
  it("measures with Arial's advance widths, without kerning", () => {
    const font = { size: 10, bold: false, face: "Arial" };
    expect(widthOf("Hello", font)).toBeCloseTo(22.79, 2);
    expect(widthOf("Hello", { ...font, bold: true })).toBeGreaterThan(
      widthOf("Hello", font),
    );
  });

  it("scales other faces by their width factor, and an unknown one as the widest at the design tools' line height", () => {
    expect(faceFactor("Calibri").factor).toBe(0.94);
    expect(faceFactor("Aptos Display").factor).toBe(0.99);
    expect(faceFactor("Segoe UI Semibold").factor).toBe(1.06);
    expect(faceFactor("Fictive Grotesk")).toEqual({
      factor: 1.26,
      line: 1.2,
      known: false,
    });
    expect(faceFactor("Fictive Mono")).toEqual({
      factor: 1.4,
      line: 1.2,
      known: false,
    });
  });

  it("spaces lines by each face's own height", () => {
    expect(faceFactor("Arial").line).toBe(1.15);
    expect(faceFactor("Calibri").line).toBe(1.23);
    expect(faceFactor("Segoe UI").line).toBe(1.34);
    const at = (face: string) =>
      textBlock(["x"], style({ face }), 20, 600).pitch;
    expect(at("Arial")).toBeCloseTo(23, 5);
    expect(at("Segoe UI")).toBeGreaterThan(at("Calibri"));
  });

  it("takes the faces a deployment declares before the table's, and leaves out values out of range", () => {
    onTestFinished(
      setPowerPointFit({
        face_factors: {
          "Fictive Grotesk": {
            width_permille: 1050,
            line_height_permille: 1200,
          },
          Calibri: { line_height_permille: 1300 },
          "Fictive Serif": { width_permille: 9000 },
        },
      }),
    );
    expect(faceFactor("Fictive Grotesk")).toEqual({
      factor: 1.05,
      line: 1.2,
      known: true,
    });
    expect(faceFactor("fictive grotesk bold", false).factor).toBe(1.05);
    expect(faceFactor("Calibri")).toEqual({
      factor: 0.94,
      line: 1.3,
      known: true,
    });
    expect(faceFactor("Fictive Serif").known).toBe(false);
  });

  it("measures Hebrew, Vietnamese and combining marks, and no-break spaces hold words together", () => {
    const font = { size: 20, bold: false, face: "Arial" };
    const missing = widthOf("\u{e000}", font);
    expect(widthOf("ש", font)).toBeLessThan(missing);
    expect(widthOf("ệ", font)).toBeLessThan(missing);
    expect(widthOf("e\u0302\u0323", font)).toBeCloseTo(widthOf("e", font), 5);
    const width = widthOf("12 000", font) + 1;
    expect(
      paragraphLines("12\u00a0000 €", width, font).map((line) => line.text),
    ).toEqual(["12\u00a0000", "€"]);
    expect(
      paragraphLines("12 000 €", widthOf("000", font) + 1, font).map(
        (line) => line.text,
      ),
    ).toEqual(["12", "000", "€"]);
  });

  it("wraps at spaces and breaks a word wider than the line", () => {
    const font = { size: 20, bold: false, face: "Arial" };
    const lines = paragraphLines(
      "Align on decisions and deliver the next phase",
      widthOf("Align on decisions and", font) + 0.5,
      font,
    );
    expect(lines.map((line) => line.text)).toEqual([
      "Align on decisions and",
      "deliver the next phase",
    ]);
    expect(
      paragraphLines("Donaudampfschifffahrtsgesellschaft", 120, font).length,
    ).toBeGreaterThan(2);
    expect(paragraphLines("", 100, font)).toEqual([{ text: "", width: 0 }]);
  });

  it("leaves scripts Arial lacks unmeasured", () => {
    expect(unmeasurable("次の段階へ")).toBe(true);
    expect(unmeasurable("المرحلة التالية")).toBe(true);
    expect(unmeasurable("Nächste Phase – „jetzt“")).toBe(false);
    expect(unmeasurable("השלב הבא")).toBe(false);
  });
});

describe("inherited text styles", () => {
  it("resolves sizes, faces, spacing and box settings along the master's chain", async () => {
    const { layouts } = await readPptxLayouts(await nordwind(), [
      TITLE_SLIDE,
      CONTENT,
    ]);
    const styleOf = (layout: string, key: string) =>
      layouts
        .get(layout)!
        .shapes.find((shape) => shape.placeholder?.key === key)!.placeholder!
        .style!;
    expect(styleOf(TITLE_SLIDE, "title")).toMatchObject({
      size: 60,
      face: "Georgia",
      lineSpacing: { share: 0.9 },
    });
    expect(styleOf(CONTENT, "title")).toMatchObject({
      size: 44,
      face: "Georgia",
      anchor: "ctr",
      autofit: { kind: "shrink", fontScale: null, lineReduction: null },
    });
    const body = layouts
      .get(CONTENT)!
      .shapes.find((shape) => shape.placeholder?.type === "Content")!
      .placeholder!.style!;
    expect(body).toMatchObject({
      size: 28,
      face: "Verdana",
      marginLeft: 18,
      spaceBefore: { points: 10 },
      insets: { left: 7.2, top: 3.6, right: 7.2, bottom: 3.6 },
      anchor: "t",
    });
    expect(
      layouts
        .get(CONTENT)!
        .shapes.find((shape) => shape.placeholder?.type === "Footer")
        ?.placeholder?.style?.size,
    ).toBeGreaterThan(0);
  });

  it("reads a layout's own background and colour map, else the master's", async () => {
    const zip = await nordwind({
      "ppt/slideLayouts/slideLayout6.xml": (xml) =>
        xml
          .replace(
            /(<p:cSld[^>]*>)/,
            '$1<p:bg><p:bgPr><a:solidFill><a:schemeClr val="bg1"><a:lumMod val="90000"/></a:schemeClr></a:solidFill><a:effectLst/></p:bgPr></p:bg>',
          )
          .replace(
            "<a:masterClrMapping/>",
            '<a:overrideClrMapping bg1="dk1" tx1="lt1" bg2="dk2" tx2="lt2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>',
          ),
    });
    const { layouts } = await readPptxLayouts(zip, [CONTENT, CHAPTER]);
    expect(layouts.get(CONTENT)).toMatchObject({
      background: { fill: "#FFFFFF", dark: false },
      colorMap: null,
    });
    const chapter = layouts.get(CHAPTER)!;
    expect(chapter.colorMap).toMatchObject({ bg1: "dk1", tx1: "lt1" });
    expect(chapter.background?.dark).toBe(true);
  });
});

describe("fit policy", () => {
  const slide = { width: 960, height: 540 };
  const closing = style({
    size: 66,
    anchor: "b",
    lineSpacing: { share: 0.8 },
  });
  const box = { left: 60, top: 300, width: 425, height: 130 };

  it("takes the text as the template set it, with one line of slack into free space", () => {
    const one = textBlock(["Thank you"], closing, 66, box.width);
    expect(one.lines).toBe(1);
    expect(
      fitText({
        paragraphs: ["Thank you"],
        style: closing,
        size: 66,
        box,
        obstacles: [],
        slide,
        floor: 40,
        slackLines: 1,
      }),
    ).toEqual({ kind: "fits", size: 66, lines: 1 });
    const small = { ...box, top: 380, height: 50 };
    expect(
      fitText({
        paragraphs: ["Thank you"],
        style: closing,
        size: 66,
        box: small,
        obstacles: [],
        slide,
        floor: 40,
        slackLines: 1,
      }).kind,
    ).toBe("fits");
  });

  it("grows a bottom-anchored box upwards before it shrinks the text", () => {
    const outcome = fitText({
      paragraphs: ["Align on decisions.", "Deliver the next phase."],
      style: closing,
      size: 66,
      box,
      obstacles: [],
      slide,
      floor: 40,
      slackLines: 1,
    });
    expect(outcome.kind).toBe("grown");
    if (outcome.kind !== "grown") return;
    expect(outcome.box.top).toBeLessThan(box.top);
    expect(outcome.box.top + outcome.box.height).toBe(box.top + box.height);
    expect(outcome.box.top).toBeGreaterThanOrEqual(0);
  });

  it("shrinks to the largest size that fits where an obstacle stops the growth", () => {
    const outcome = fitText({
      paragraphs: ["Align on decisions.", "Deliver the next phase."],
      style: closing,
      size: 66,
      box,
      obstacles: [{ left: 0, top: 0, width: 960, height: 260 }],
      slide,
      floor: 40,
      slackLines: 1,
    });
    expect(outcome.kind).toBe("shrunk");
    if (outcome.kind !== "shrunk") return;
    expect(outcome.size).toBeLessThan(66);
    expect(outcome.size).toBeGreaterThanOrEqual(40);
    expect(outcome.box?.top ?? box.top).toBeGreaterThanOrEqual(260);
  });

  it("names a character budget where even the floor does not fit", () => {
    const text = [
      "A closing line far too long for this box at any size the deck allows, said twice and more, so it runs on and on",
    ];
    const outcome = fitText({
      paragraphs: text,
      style: closing,
      size: 66,
      box: { ...box, height: 80, top: 350 },
      obstacles: [{ left: 0, top: 0, width: 960, height: 340 }],
      slide,
      floor: 54,
      slackLines: 1,
    });
    expect(outcome.kind).toBe("too_long");
    if (outcome.kind !== "too_long") return;
    expect(outcome.chars).toBeGreaterThan(0);
    expect(outcome.chars).toBeLessThan(text[0].length);
    expect(outcome.floor).toBe(54);
  });

  it("leaves unmeasurable text unchecked", () => {
    expect(
      fitText({
        paragraphs: ["次の段階へ進みます"],
        style: closing,
        size: 66,
        box: { ...box, height: 10 },
        obstacles: [],
        slide,
        floor: 40,
        slackLines: 1,
      }),
    ).toEqual({ kind: "unchecked" });
  });

  it("gives a placeholder's capacity at its size", () => {
    const capacity = placeholderCapacity(
      style({ size: 28 }),
      { left: 0, top: 0, width: 600, height: 40 },
      1,
    );
    expect(capacity.lines).toBe(1);
    expect(capacity.chars).toBeGreaterThan(20);
    expect(characterBudget(["one two three four"], style(), 28, 1000, 40)).toBe(
      "one two three four".length,
    );
  });
});
