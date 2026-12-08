import { describe, expect, it } from "vitest";

import { requirementsUpTo } from "../../../test/mocks/powerpoint/fakePowerPoint";
import { powerpointReadSupport } from "../powerpointReadSupport";
import {
  slideRole,
  styleInputs,
  styleProfile,
  styleProfileText,
} from "../powerpointStyleProfile";

import type { DeckSlide } from "../powerpointDeckSnapshot";
import type { PowerPointShapeOut } from "../powerpointShapeRead";

const FULL = powerpointReadSupport(requirementsUpTo("1.10"));

type Slide = Pick<DeckSlide, "shapes" | "raws" | "layout" | "position">;

function slide(
  position: number,
  title: string,
  bullets: string[],
  {
    layout = "Title and Content",
    levels,
  }: { layout?: string; levels?: number[] } = {},
): Slide {
  const head: PowerPointShapeOut = {
    id: "2",
    name: "Title",
    type: "Placeholder",
    role: position === 1 ? "CenterTitle" : "Title",
    box: { left: 0, top: 0, width: 100, height: 40 },
  };
  const body: PowerPointShapeOut = {
    id: "3",
    name: "Body",
    type: "Placeholder",
    role: "Body",
    box: { left: 0, top: 60, width: 100, height: 300 },
    ...(levels
      ? {
          paragraphs: bullets.map((text, i) => ({
            text,
            level: levels[i] ?? 1,
          })),
        }
      : {}),
  };
  const footer: PowerPointShapeOut = {
    id: "5",
    name: "Footer",
    type: "Placeholder",
    role: "Footer",
    box: { left: 0, top: 500, width: 100, height: 20 },
  };
  return {
    position,
    layout,
    shapes: [head, body, footer],
    raws: new Map([
      [head, title],
      [body, bullets.join("\r")],
      [footer, "Quillmere Pumps · fictive figures"],
    ]),
  };
}

const english: Slide[] = [
  slide(
    1,
    "Quillmere Pumps · Q3 2026 review",
    ["Board meeting, 21 October 2026"],
    {
      layout: "Title Slide",
    },
  ),
  slide(
    2,
    "Revenue grows in every quarter",
    [
      "Nine months revenue reached €121.4 m",
      "Margin rose by 0.7 pp to 6.5 %",
      "Service Plus contracts drive the growth",
    ],
    { levels: [1, 2, 2] },
  ),
  slide(3, "Service Plus doubles its installed base", [
    "Installed base reached 1,240 units in Q3 2026",
    "Service Plus renewals stayed above 90 %",
    "Costs fell by −2.1 % against plan",
  ]),
  slide(4, "Order intake remains below plan", [
    "Order intake of €38.2 m in Q3 2026",
    "Large tenders moved to Q4 2026",
    "Service Plus offsets part of the gap",
  ]),
  slide(5, "Outlook", [
    "Plan confirmed for 2027",
    "Colour scheme of the new catalogue",
    "Budget review on 4 November 2026",
  ]),
  slide(6, "Next steps", [
    "Prioritise the organisation of the sales centre",
    "Analyse the tender pipeline",
    "Review the programme with the board",
  ]),
];

describe("author style profile", () => {
  it("tells cover and divider slides from content slides", () => {
    expect(slideRole(english[0])).toBe("cover");
    expect(
      slideRole(slide(4, "Results", [], { layout: "Section Header" })),
    ).toBe("divider");
    expect(slideRole(english[2])).toBe("content");
  });

  it("describes an English deck in one short, stable line", () => {
    const text = styleProfileText(styleProfile(styleInputs(english, FULL)));
    expect(text).toBe(
      "English (British). Titles: 60% action, 2–5 words, sentence case, no period. Bullets: 2 levels, 6–7 words, no period. Numbers: '€121.4 m', '6.5 %', '0.7 pp', Q3 2026; dates '21 October 2026'. Terms: Service Plus. Tone: impersonal.",
    );
    expect(text!.length).toBeLessThanOrEqual(450);
    // The same deck always gives the same line.
    expect(styleProfileText(styleProfile(styleInputs(english, FULL)))).toBe(
      text,
    );
  });

  it("leaves casing out for German, where nouns are capitalised, and hears the we-voice", () => {
    const german = [
      slide(2, "Der Umsatz steigt in jedem Quartal", [
        "Wir erreichen 121,4 Mio. € nach neun Monaten",
        "Die Marge steigt um 0,7 Pp. auf 6,5 %",
        "Unser Service wächst mit den Verträgen",
      ]),
      slide(3, "Der Auftragseingang liegt unter Plan", [
        "Wir sehen große Ausschreibungen erst im vierten Quartal",
        "Die Kosten sinken um −2,1 % gegenüber dem Plan",
        "Unser Ziel für das Jahr bleibt bestehen",
      ]),
      slide(4, "Ausblick für das Jahr 2027", [
        "Wir bestätigen den Plan für das Jahr",
        "Die Budgetrunde ist am 21.10.2026",
        "Der Cashflow liegt bei −0,4 Mio. €",
      ]),
    ];
    const profile = styleProfile(styleInputs(german, FULL))!;
    expect(profile.language).toBe("German");
    expect(profile.titles?.casing).toBeNull();
    expect(profile.tone).toBe("speaks as we");
    expect(profile.date).toBe("21.10.2026");
    expect(profile.numbers).toContain("121,4 Mio. €");
    expect(profile.minus).toBe("−");
  });

  it("calls the titles topics where fewer than half are action titles, as the measured profile does", () => {
    const topics = [
      slide(2, "Market overview", [
        "Demand rose in every region this year",
        "Prices stayed stable across the market",
        "Two new competitors entered the market",
      ]),
      slide(3, "Product portfolio", [
        "Pumps make up most of the revenue",
        "Service contracts grow from a small base",
        "Spare parts follow the installed base",
      ]),
      slide(4, "Outlook", [
        "The plan for next year stays unchanged",
        "The budget review takes place in November",
        "Hiring follows the agreed plan",
      ]),
    ];
    const text = styleProfileText(styleProfile(styleInputs(topics, FULL)))!;
    expect(text).toContain("Titles: topic, ");
    expect(text).not.toMatch(/Titles: \d+% action/);
  });

  it("gives no profile for a deck with too little text, and drops the least telling parts past the cap", () => {
    expect(styleProfile(styleInputs([slide(2, "Hi", ["a"])], FULL))).toBeNull();
    const text = styleProfileText(
      styleProfile(styleInputs(english, FULL)),
      160,
    )!;
    expect(text.length).toBeLessThanOrEqual(160);
    expect(text).toContain("Titles:");
    expect(text).not.toContain("Terms:");
  });

  it("escapes what it quotes from the deck", () => {
    const braces = [2, 3, 4].map((n) =>
      slide(n, `Plan {x} grows by ${n} %`, [
        "Costs {y} fell by 5 %",
        "a b c d",
        "e f g h",
        "i j k l",
      ]),
    );
    const text = styleProfileText(styleProfile(styleInputs(braces, FULL)))!;
    expect(text).not.toMatch(/(?<!\\)[{}]/);
  });
});
