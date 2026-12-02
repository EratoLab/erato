import { describe, expect, it } from "vitest";

import { hesitationMatcher } from "./hesitations";
import { listeningMatcher } from "./listeningWords";

describe("listeningMatcher", () => {
  const isListening = listeningMatcher(
    ["ja", "genau", "okay", "mhm", "alles klar", "got it", "uh huh"],
    hesitationMatcher(undefined),
  );

  it("takes words and phrases of the list in any order", () => {
    for (const said of [
      "Genau.",
      "Mhm, okay.",
      "Mhmm",
      "Ja, ja!",
      "Alles klar.",
      "Got it.",
      "Uh-huh.",
      "Äh, genau.",
      "Äh.",
    ])
      expect(isListening(said), said).toBe(true);
  });

  it("refuses a turn with any other word", () => {
    for (const said of [
      "Stopp!",
      "Nein.",
      "Hör auf.",
      "Okay, stopp.",
      "Ja, nein.",
      "Alles.",
      "Klar.",
      "Got.",
      "Genau 42.",
      "",
    ])
      expect(isListening(said), said).toBe(false);
  });

  it("takes nothing without a list", () => {
    expect(listeningMatcher(undefined)("Ja.")).toBe(false);
    expect(listeningMatcher([])("Ja.")).toBe(false);
  });
});
