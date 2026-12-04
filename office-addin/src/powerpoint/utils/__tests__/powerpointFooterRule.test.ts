import { describe, expect, it, onTestFinished } from "vitest";

import { setPowerPointLimits } from "../../../test/mocks/powerpoint/limits";
import { footerDecision, packageFooter } from "../powerpointFooterRule";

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

  it("takes the deployment's majority", () => {
    onTestFinished(setPowerPointLimits({ footer_majority_percent: 70 }));
    expect(footerDecision(slides("A", "A", "B"))).toEqual({ kind: "keep" });
    expect(footerDecision(slides("A", "A", "A", "B"))).toEqual({
      kind: "text",
      text: "A",
    });
  });
});

describe("packageFooter", () => {
  it("hands the design tools a decided footer up to characters_per_footer", () => {
    expect(packageFooter({ kind: "text", text: "x".repeat(200) })).toBe(
      "x".repeat(200),
    );
    expect(packageFooter({ kind: "text", text: "x".repeat(201) })).toBeNull();
    expect(packageFooter({ kind: "none" })).toBeNull();
    onTestFinished(setPowerPointLimits({ characters_per_footer: 400 }));
    expect(packageFooter({ kind: "text", text: "x".repeat(201) })).toBe(
      "x".repeat(201),
    );
  });
});
