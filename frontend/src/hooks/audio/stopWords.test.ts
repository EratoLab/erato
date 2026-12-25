import { describe, expect, it } from "vitest";

import { stopMatcher } from "./stopWords";

/** Shaped as the server's voice commands give them: folded, fillers left out. */
const GERMAN_AND_ENGLISH = {
  stop: [
    "stopp",
    "stop",
    "halt",
    "hoer auf",
    "einen moment",
    "thats enough",
    "wait",
    "hold on",
  ],
  fillers: ["bitte", "mal", "please", "aeh"],
};

describe("a turn that only says stop", () => {
  const onlyStop = stopMatcher(
    GERMAN_AND_ENGLISH,
    ["okay", "ja", "alles klar"],
    (word) => word === "aehm",
  );

  it("is one or more stop phrases, with fillers, hesitations and listening words around them", () => {
    for (const said of [
      "Stopp!",
      "Stopp, bitte.",
      "Hör auf!",
      "Okay, stopp.",
      "Alles klar, stopp.",
      "Stopp, stopp, stopp.",
      "Äh, einen Moment bitte",
      "Ähm, stopp",
      "That's enough.",
      "Wait, please.",
      "Hold on!",
    ])
      expect(onlyStop(said), said).toBe(true);
  });

  it("is not where it says anything else, or no stop at all", () => {
    for (const said of [
      "Stopp die Fertigungsstraße",
      "Moment, Berlin",
      "Bitte",
      "Okay",
      "Alles klar",
      "Haltestelle",
      "",
    ])
      expect(onlyStop(said), said).toBe(false);
  });

  it("knows none without the language's stop words", () => {
    expect(stopMatcher(undefined)("Stopp")).toBe(false);
    expect(stopMatcher({ stop: [] })("Stopp")).toBe(false);
  });
});
