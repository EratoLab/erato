import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it, onTestFinished } from "vitest";

import { setPowerPointLimits } from "../../../test/mocks/powerpoint/limits";
import {
  deckFooter,
  footerDecision,
  hiddenOnlyFooters,
  notTheDecks,
  packageFooter,
  sampleTexts,
} from "../powerpointFooterRule";

const slides = (...texts: string[]) => texts.map((text) => ({ text }));

describe("sampleTexts", () => {
  it("keeps the layouts' texts no visible slide shows", () => {
    expect(
      sampleTexts(
        ["Presentation title", "Fleet programme", "Draft", ""],
        [
          { text: "fleet  PROGRAMME" },
          { text: "Draft", hidden: true },
          { text: "Presentation title", field: true },
        ],
      ),
    ).toEqual(["Presentation title", "Draft"]);
  });
});

describe("footerDecision", () => {
  it("takes the footer more than half the slides' footers carry, empty ones counted", () => {
    expect(footerDecision(slides("A", "A", "B"))).toEqual({
      kind: "text",
      text: "A",
    });
    expect(footerDecision(slides("A", "A", "", " "))).toEqual({
      kind: "keep",
    });
    expect(footerDecision(slides("A", "B", "C"))).toEqual({ kind: "keep" });
    expect(
      footerDecision(slides(" Fleet   programme ", "Fleet programme", "B")),
    ).toEqual({ kind: "text", text: "Fleet programme" });
  });

  it("counts spellings of one footer as one, spelled as the first, line breaks kept", () => {
    expect(
      footerDecision(slides("Fleet\nProgramme", "fleet programme", "B")),
    ).toEqual({ kind: "text", text: "Fleet\nProgramme" });
    expect(
      footerDecision(slides("Fleet programme", "FLEET PROGRAMME", "B", "C")),
    ).toEqual({ kind: "keep" });
  });

  it("decides none where that share is empty", () => {
    expect(footerDecision(slides("", " ", "A"))).toEqual({ kind: "none" });
  });

  it("decides from any number of slides, and nothing where none tells", () => {
    expect(footerDecision(slides("A"))).toEqual({ kind: "text", text: "A" });
    onTestFinished(setPowerPointLimits({ footer_evidence_slides: 200 }));
    expect(footerDecision(slides("A", "A"))).toEqual({
      kind: "text",
      text: "A",
    });
    expect(footerDecision([])).toEqual({ kind: "keep" });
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
    ).toEqual({ kind: "none" });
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
  it("hands the design tools the visible slides' footer up to characters_per_footer, never a title slide's line", () => {
    const footer = (text: string | null) =>
      ({ text, source: "slides" }) as const;
    expect(packageFooter(footer("x".repeat(200)))).toBe("x".repeat(200));
    expect(packageFooter(footer("x".repeat(201)))).toBeNull();
    expect(packageFooter(footer(null))).toBeNull();
    expect(packageFooter({ text: "Review", source: "title slide" })).toBeNull();
    onTestFinished(setPowerPointLimits({ characters_per_footer: 400 }));
    expect(packageFooter(footer("x".repeat(201)))).toBe("x".repeat(201));
  });
});

interface SharedSlides {
  hidden: boolean;
  texts: string[];
}

/**
 * The design interpreter's cases (its sandbox/scripts/shared-fixtures.mjs), copied byte for byte.
 * Its `date` cases decide a date a call gives, which the pane never takes.
 */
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

/** The shared cases spell a footer with its white space collapsed; the pane keeps its line breaks. */
const spelled = (text: string | null) => text?.replace(/\s+/g, " ") ?? null;

describe("the footer source rule the design interpreter shares", () => {
  it("decides the visible slides' footer as the design interpreter does", () => {
    expect(shared.version).toBe(2);
    for (const { texts, samples, expected } of shared.majority) {
      const decision = footerDecision(
        texts.map((text) => ({ text })),
        samples,
      );
      expect(spelled(decision.kind === "text" ? decision.text : null)).toBe(
        expected,
      );
    }
  });

  it("gives the deck's footer by rules 1 to 4 as the design interpreter does", () => {
    const source = { slides: "slides", "title slide": "title", none: "none" };
    // The pane reads no deck.footer property: the open deck's slides are its own.
    const cases = shared.rule.filter((item) => item.property === undefined);
    expect(cases.some((item) => item.request !== undefined)).toBe(true);
    expect(cases.some((item) => item.hiddenTexts?.length)).toBe(true);
    for (const item of cases) {
      const slides = (item.slides ?? []).flatMap(({ hidden, texts }) =>
        texts.map((text) => ({ text, hidden })),
      );
      // A layout's own text the visible slides show is no sample (readMasterFooter).
      const samples = sampleTexts(item.samples ?? [], slides);
      const footer = deckFooter(
        footerDecision(slides, samples),
        item.titleLine ?? null,
        item.contentShowsFooter,
      );
      const why =
        item.request === undefined
          ? null
          : notTheDecks(item.request, {
              samples,
              hiddenOnly: hiddenOnlyFooters([
                ...slides,
                ...(item.hiddenTexts ?? []).map((text) => ({
                  text,
                  hidden: true,
                })),
              ]),
            });
      expect(
        item.request !== undefined && !why
          ? { text: item.request, source: "given" }
          : {
              text: spelled(footer.text),
              source: source[footer.source],
              ...(why ? { replaced: { text: item.request, why } } : {}),
            },
        item.name,
      ).toEqual(item.expected);
    }
  });
});

describe("notTheDecks", () => {
  it("tells a sample text and a text only hidden slides carry from the deck's own, case and white space aside", () => {
    const sources = { samples: ["Presentation title"], hiddenOnly: ["Notes"] };
    expect(notTheDecks("presentation\n  TITLE", sources)).toBe("sample");
    expect(notTheDecks(" notes ", sources)).toBe("hidden");
    expect(notTheDecks("Fictive board", sources)).toBeNull();
    expect(notTheDecks("", sources)).toBeNull();
    expect(notTheDecks("Notes", undefined)).toBeNull();
  });
});
