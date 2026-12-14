import { describe, expect, it } from "vitest";

import schema from "@/lib/shell/contract/spotlightActions.v1.schema.json";
import { describeCatalogue } from "@/test/shellCatalogue";

import { buildCatalogue } from "./catalogue";

import type { SpotlightActionsSetParams } from "@/lib/shell/contract/spotlightActions";

const catalogue = buildCatalogue();

const paramsOf = (name: string) =>
  (
    catalogue.documents.find((entry) => entry.name === name)?.document as
      | { params?: SpotlightActionsSetParams }
      | undefined
  )?.params;

describeCatalogue(catalogue, schema);

describe("the spotlightActions catalogue's rows", () => {
  it("offers each start in English, in the contract's order", () => {
    expect(paramsOf("set.allStarts")?.actions).toEqual([
      {
        id: "voice",
        title: "Start conversation",
        subtitle: "Talk, and each pause sends what you said",
      },
      {
        id: "dictate",
        title: "Start dictation",
        subtitle: "Speak a message, then review and send it",
      },
      {
        id: "transcribe",
        title: "Record audio transcript",
        subtitle: "Record audio and attach its transcript",
      },
    ]);
  });

  it("sends an empty list when the server has no start on", () => {
    expect(paramsOf("set.none")).toEqual({ actions: [] });
  });
});
