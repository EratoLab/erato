import { describe, expect, it } from "vitest";

import { isBigTitle, layoutRoles, roleWeights } from "../powerpointLayoutRoles";
import {
  footerlessSlide,
  MAX_OPEN_CHECKS_BYTES,
  openChecksOf,
} from "../powerpointOpenChecks";

import type { LayoutAnalysis, LayoutPlaceholder } from "../powerpointLayouts";
import type { SlideOpenChecks } from "../powerpointOpenChecks";

const SLIDE = { width: 960, height: 540 };
const bytes = (value: unknown) =>
  new TextEncoder().encode(JSON.stringify(value)).length;

const ph = (
  type: string,
  box: [number, number, number, number],
): LayoutPlaceholder => ({
  key: type.toLowerCase(),
  name: `${type} Placeholder`,
  type,
  box: { left: box[0], top: box[1], width: box[2], height: box[3] },
});
const FOOTER = ph("Footer", [300, 500, 360, 30]);

/** A layout as the write knows it; `type` is the file's <p:sldLayout type>, null where not read. */
const analysis = (
  type: string | null,
  placeholders: LayoutPlaceholder[],
): LayoutAnalysis => ({
  id: "2147483700#1",
  name: "Fictive layout",
  master: { id: "2147483648#1", name: "Fictive Nordwind" },
  placeholders,
  slideSize: SLIDE,
  frame: null,
  twin: type ? { name: "Fictive layout", type, placeholders: [] } : null,
  zones: [],
  shownFooters: ["Footer"],
  masterFooter: null,
  notes: [],
});

const TITLE_SLIDE = analysis("title", [
  ph("CenterTitle", [80, 120, 800, 160]),
  ph("Subtitle", [80, 300, 800, 80]),
  FOOTER,
]);
const SECTION = analysis("secHead", [ph("Title", [40, 200, 820, 120]), FOOTER]);
/** A closing slide on a custom layout: one big title, nothing else. */
const CLOSING = analysis("cust", [ph("Title", [80, 150, 800, 200]), FOOTER]);
const CONTENT = analysis("obj", [
  ph("Title", [40, 30, 820, 80]),
  ph("Content", [40, 140, 880, 340]),
  FOOTER,
]);
/** A content layout with a subline under a small title, which the role reads as section. */
const TITLE_AND_SUBLINE = analysis("cust", [
  ph("Title", [40, 30, 820, 60]),
  ph("Body", [40, 95, 820, 30]),
  FOOTER,
]);
/**
 * A house-style closing layout typed title-only: a big title with a subline under it, which the
 * role reads as section.
 */
const HOUSE_CLOSING = analysis("titleOnly", [
  ph("Title", [160, 150, 640, 120]),
  ph("Body", [160, 300, 640, 120]),
  FOOTER,
]);
const roleOf = (layout: LayoutAnalysis) =>
  layoutRoles(
    [
      {
        type: layout.twin?.type ?? null,
        placeholders: layout.placeholders ?? [],
      },
    ],
    SLIDE,
    { ...roleWeights(), order: 0 },
  )[0];

const slide = (ownShapes = 0, placeholderTypes: string[] = ["Title"]) => ({
  placeholderTypes,
  ownShapes,
});

describe("footerlessSlide", () => {
  it("takes title, section and closing slides by their layout's type or role", () => {
    expect(footerlessSlide(TITLE_SLIDE, slide(0, ["CenterTitle"]))).toBe(true);
    expect(footerlessSlide(SECTION, slide())).toBe(true);
    expect(footerlessSlide(CLOSING, slide(1))).toBe(true);
    // Without the file's type, a title-slide title still tells a title slide.
    expect(
      footerlessSlide(undefined, slide(0, ["CenterTitle", "Subtitle"])),
    ).toBe(true);
  });

  it("keeps content slides, also a title-only one with a subline that the role reads as section", () => {
    expect(footerlessSlide(CONTENT, slide(1))).toBe(false);
    expect(roleOf(TITLE_AND_SUBLINE)).toBe("section");
    expect(footerlessSlide(TITLE_AND_SUBLINE, slide(2))).toBe(false);
    expect(footerlessSlide(undefined, slide())).toBe(false);
  });

  it("takes a closing slide on a title-only layout with a big title and a subline, which the role reads as section", () => {
    expect(roleOf(HOUSE_CLOSING)).toBe("section");
    expect(footerlessSlide(HOUSE_CLOSING, slide(0, ["Title", "Body"]))).toBe(
      true,
    );
    // A logo and contact lines are not content of its own.
    expect(footerlessSlide(HOUSE_CLOSING, slide(4, ["Title", "Body"]))).toBe(
      true,
    );
    // The same subline under a small title stays a content slide.
    expect(roleOf(TITLE_AND_SUBLINE)).toBe(roleOf(HOUSE_CLOSING));
    expect(footerlessSlide(TITLE_AND_SUBLINE, slide(0))).toBe(false);
  });

  it("tells a big title as the layout roles do", () => {
    const box = (top: number, height: number) => ({
      left: 0,
      top,
      width: 800,
      height,
    });
    // A quarter of the slide's height, wherever it sits.
    expect(isBigTitle(box(20, 135), SLIDE.height)).toBe(true);
    expect(isBigTitle(box(20, 134), SLIDE.height)).toBe(false);
    // Below the top fifth, 15 % is enough.
    expect(isBigTitle(box(109, 81), SLIDE.height)).toBe(true);
    expect(isBigTitle(box(108, 81), SLIDE.height)).toBe(false);
    expect(isBigTitle(box(109, 80), SLIDE.height)).toBe(false);
  });

  it("keeps a slide that carries a graphic of its own, whatever its layout", () => {
    expect(footerlessSlide(SECTION, slide(30))).toBe(false);
    expect(footerlessSlide(SECTION, slide(16))).toBe(false);
    expect(footerlessSlide(HOUSE_CLOSING, slide(16))).toBe(false);
    expect(footerlessSlide(CLOSING, slide(8))).toBe(false);
    expect(footerlessSlide(CLOSING, slide(7))).toBe(true);
  });
});

describe("openChecksOf", () => {
  it("lists empty placeholders by slide and slides without a footer, in slide order", () => {
    expect(
      openChecksOf([
        { slide: 14, empty: 1, noFooter: true },
        { slide: 6, empty: 1, noFooter: false },
        { slide: 7, empty: 14, noFooter: false },
        { slide: 8, empty: 0, noFooter: false },
      ]),
    ).toEqual({
      emptyPlaceholders: { "6": 1, "7": 14, "14": 1 },
      noFooter: [14],
    });
    expect(openChecksOf([{ slide: 3, empty: 0, noFooter: false }])).toBe(
      undefined,
    );
    expect(openChecksOf([])).toBe(undefined);
  });

  it("stays well under the server's 512-byte receipt field for 30 slides", () => {
    const thirty = (from: number): SlideOpenChecks[] =>
      Array.from({ length: 30 }, (_, i) => ({
        slide: from + i,
        empty: 24,
        noFooter: true,
      }));
    const all = openChecksOf(thirty(1))!;
    expect(Object.keys(all.emptyPlaceholders!)).toHaveLength(30);
    expect(all.noFooter).toHaveLength(30);
    expect(all.moreSlides).toBeUndefined();
    expect(bytes(all)).toBeLessThanOrEqual(MAX_OPEN_CHECKS_BYTES);
    expect(MAX_OPEN_CHECKS_BYTES).toBeLessThan(512);
    // Three-digit positions: the last slides are counted, not listed.
    const late = openChecksOf(thirty(100))!;
    expect(bytes(late)).toBeLessThanOrEqual(MAX_OPEN_CHECKS_BYTES);
    expect(Object.keys(late.emptyPlaceholders!).length + late.moreSlides!).toBe(
      30,
    );
    const many = openChecksOf(
      Array.from({ length: 200 }, (_, i) => ({
        slide: 1000 + i,
        empty: 99,
        noFooter: true,
      })),
    )!;
    expect(bytes(many)).toBeLessThanOrEqual(MAX_OPEN_CHECKS_BYTES);
    expect(many.moreSlides).toBeGreaterThan(0);
  });
});
