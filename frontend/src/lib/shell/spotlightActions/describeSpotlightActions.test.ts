import { describe, expect, it } from "vitest";

import {
  describeSpotlightActions,
  spotlightChoice,
} from "./describeSpotlightActions";

const none = { voice: false, dictate: false, transcribe: false };
const all = { voice: true, dictate: true, transcribe: true };

describe("describeSpotlightActions", () => {
  it("offers only the starts the server has on, in the contract's order", () => {
    expect(
      describeSpotlightActions({ ...none, transcribe: true, voice: true }).map(
        ({ id }) => id,
      ),
    ).toEqual(["voice", "transcribe"]);
    expect(describeSpotlightActions(all).map(({ id }) => id)).toEqual([
      "voice",
      "dictate",
      "transcribe",
    ]);
  });

  it("offers nothing when the server has no start on", () => {
    expect(describeSpotlightActions(none)).toEqual([]);
  });
});

describe("spotlightChoice", () => {
  it("opens a new chat whatever the server has on", () => {
    expect(spotlightChoice("newChat", none)).toBe("newChat");
  });

  it("takes a start only while the server has it on", () => {
    expect(spotlightChoice("dictate", all)).toBe("dictate");
    expect(spotlightChoice("dictate", { ...all, dictate: false })).toBeNull();
  });

  it("does nothing for an id it does not know", () => {
    expect(spotlightChoice("settings", all)).toBeNull();
    expect(spotlightChoice(undefined, all)).toBeNull();
    expect(spotlightChoice(null, all)).toBeNull();
  });
});
