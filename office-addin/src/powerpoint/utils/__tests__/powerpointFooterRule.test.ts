import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it, onTestFinished } from "vitest";

import { setPowerPointLimits } from "../../../test/mocks/powerpoint/limits";
import {
  deckFooter,
  footerDecision,
  hiddenOnlyFooters,
  packageFooter,
} from "../powerpointFooterRule";

const slides = (...texts: (string | null)[]) => texts.map((text) => ({ text }));

describe("footerDecision", () => {
  it("takes the footer more than half the slides carry, slides without one counted", () => {
    expect(footerDecision(slides("A", "A", "B"))).toEqual({
      kind: "text",
      text: "A",
    });
    expect(footerDecision(slides("A", "A", null, null))).toEqual({
      kind: "keep",
    });
    expect(footerDecision(slides("A", "B", "C"))).toEqual({ kind: "keep" });
    expect(
      footerDecision(slides(" Fleet   programme ", "Fleet programme", "B")),
    ).toEqual({ kind: "text", text: "Fleet programme" });
  });

  it("decides none where that share carries none or an empty footer", () => {
    expect(footerDecision(slides(null, " ", null))).toEqual({ kind: "none" });
  });

  it("keeps PowerPoint's footer where too few slides tell", () => {
    expect(footerDecision(slides("A", "A"))).toEqual({ kind: "keep" });
    expect(footerDecision([])).toEqual({ kind: "keep" });
    onTestFinished(setPowerPointLimits({ footer_evidence_slides: 2 }));
    expect(footerDecision(slides("A", "A"))).toEqual({
      kind: "text",
      text: "A",
    });
  });

  it("keeps a footer that holds a field, which plain text would replace", () => {
    expect(
      footerDecision([
        { text: "12/4/2026", field: true },
        { text: "12/4/2026", field: true },
        { text: "B" },
      ]),
    ).toEqual({ kind: "keep", field: true });
  });

  it("counts no hidden slide and no footer that reads as a layout's or the master's own text", () => {
    const example = (text: string) => ({ text, hidden: true });
    expect(
      footerDecision(
        [
          example("Presentation title"),
          example("Notes"),
          example("Presentation\ntitle"),
          example("Notes"),
          { text: "" },
        ],
        ["Presentation title"],
      ),
    ).toEqual({ kind: "keep" });
    expect(
      footerDecision(
        [
          { text: "PRESENTATION \n title" },
          { text: "Presentation title" },
          ...slides("Fleet programme", "Fleet programme", "Other"),
        ],
        ["Presentation title"],
      ),
    ).toEqual({ kind: "text", text: "Fleet programme" });
  });

  it("decides nothing on a tie", () => {
    onTestFinished(setPowerPointLimits({ footer_majority_percent: 40 }));
    expect(footerDecision(slides("A", "A", "B", "B"))).toEqual({
      kind: "keep",
    });
  });

  it("takes the deployment's majority", () => {
    onTestFinished(setPowerPointLimits({ footer_majority_percent: 70 }));
    expect(footerDecision(slides("A", "A", "B"))).toEqual({ kind: "keep" });
    expect(footerDecision(slides("A", "A", "A", "B"))).toEqual({
      kind: "text",
      text: "A",
    });
  });
});

describe("hiddenOnlyFooters", () => {
  it("lists the texts only hidden slides carry, white space collapsed", () => {
    expect(
      hiddenOnlyFooters([
        { text: "Notes", hidden: true },
        { text: "Fleet programme", hidden: true },
        { text: "Fleet programme" },
        { text: "Presentation\ntitle", hidden: true },
        { text: "notes", hidden: true },
      ]),
    ).toEqual(["Notes", "Presentation title"]);
  });
});

describe("deckFooter", () => {
  it("takes the visible slides' footer, else the title slide's line where a content layout shows a footer, else none", () => {
    const text = { kind: "text", text: "Fleet programme" } as const;
    expect(deckFooter(text, "Review", true)).toEqual({
      text: "Fleet programme",
      source: "slides",
    });
    expect(deckFooter({ kind: "none" }, "Review", true)).toEqual({
      text: "Review",
      source: "title slide",
    });
    expect(deckFooter({ kind: "keep", field: true }, "Review", true)).toEqual({
      text: null,
      source: "slides",
      field: true,
    });
    expect(deckFooter({ kind: "keep" }, "Review", true)).toEqual({
      text: "Review",
      source: "title slide",
    });
    expect(deckFooter({ kind: "keep" }, "Review", false)).toEqual({
      text: null,
      source: "none",
    });
    expect(deckFooter({ kind: "keep" }, null, true)).toEqual({
      text: null,
      source: "none",
    });
  });
});

describe("packageFooter", () => {
  it("hands the design tools the deck's footer up to characters_per_footer", () => {
    const footer = (text: string | null) =>
      ({ text, source: "slides" }) as const;
    expect(packageFooter(footer("x".repeat(200)))).toBe("x".repeat(200));
    expect(packageFooter(footer("x".repeat(201)))).toBeNull();
    expect(packageFooter(footer(null))).toBeNull();
    onTestFinished(setPowerPointLimits({ characters_per_footer: 400 }));
    expect(packageFooter(footer("x".repeat(201)))).toBe("x".repeat(201));
  });
});

interface SharedSlides {
  hidden: boolean;
  texts: string[];
}

/** The design interpreter's cases (its sandbox/scripts/shared-fixtures.mjs), copied byte for byte. */
const shared = JSON.parse(
  readFileSync(
    path.join(__dirname, "fixtures/shared/deck-footer.json"),
    "utf8",
  ),
) as {
  version: number;
  majority: { texts: string[]; samples?: string[]; expected: string | null }[];
  rule: {
    name: string;
    request?: string;
    property?: string;
    hiddenTexts?: string[];
    slides?: SharedSlides[];
    samples?: string[];
    titleLine?: string;
    contentShowsFooter: boolean;
    expected: { text: string | null; source: string };
  }[];
};

describe("the footer source rule the design interpreter shares", () => {
  const evidenceFromOne = () =>
    onTestFinished(setPowerPointLimits({ footer_evidence_slides: 1 }));

  it("decides the visible slides' footer as the design interpreter does", () => {
    evidenceFromOne();
    expect(shared.version).toBe(2);
    for (const { texts, samples, expected } of shared.majority) {
      const decision = footerDecision(
        texts.map((text) => ({ text })),
        samples,
      );
      expect(decision.kind === "text" ? decision.text : null).toBe(expected);
    }
  });

  it("gives the deck's footer by rules 2 to 4 as the design interpreter does", () => {
    evidenceFromOne();
    const source = { slides: "slides", "title slide": "title", none: "none" };
    const cases = shared.rule.filter(
      (item) =>
        item.request === undefined &&
        item.property === undefined &&
        !item.hiddenTexts?.length,
    );
    expect(cases.length).toBeGreaterThan(0);
    for (const item of cases) {
      const slides = (item.slides ?? []).flatMap(({ hidden, texts }) =>
        texts.map((text) => ({ text, hidden })),
      );
      const footer = deckFooter(
        footerDecision(slides, item.samples),
        item.titleLine ?? null,
        item.contentShowsFooter,
      );
      expect(
        { text: footer.text, source: source[footer.source] },
        item.name,
      ).toEqual(item.expected);
    }
  });
});
