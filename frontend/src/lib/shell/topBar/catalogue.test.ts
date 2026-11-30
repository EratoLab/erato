import { describe, expect, it } from "vitest";

import { TOP_BAR_BUTTONS_METHOD } from "@/lib/shell/contract/topBarButtons";
import schema from "@/lib/shell/contract/topBarButtons.v1.schema.json";
import { describeCatalogue, expectFixturesVary } from "@/test/shellCatalogue";

import {
  TOP_BAR_BUTTONS_FIXTURES,
  TOP_BAR_BUTTONS_STATE_KEYS,
} from "./__fixtures__/topBarButtons.fixtures";
import { buildCatalogue } from "./catalogue";
import { describeTopBarButtons } from "./describeTopBarButtons";

import type { TopBarButtons } from "@/lib/shell/contract/topBarButtons";

const catalogue = buildCatalogue();
const { fixtures } = catalogue.index;

const buttonsOf = (name: string | null): TopBarButtons | undefined => {
  const found = catalogue.documents.find((entry) => entry.name === name);
  const document = found?.document as
    | { method?: string; params?: TopBarButtons }
    | undefined;
  return document?.method === TOP_BAR_BUTTONS_METHOD.set
    ? document.params
    : undefined;
};

describeCatalogue(catalogue, schema);

describe("the topBarButtons catalogue's rows", () => {
  expectFixturesVary(TOP_BAR_BUTTONS_FIXTURES, TOP_BAR_BUTTONS_STATE_KEYS);

  it("keeps the page's own buttons where a kit fills the row, something covers it, or none stands", () => {
    expect(fixtures.kitRow).toBeNull();
    expect(fixtures.covered).toBeNull();
    expect(fixtures.noneStanding).toBeNull();
    expect(buttonsOf(fixtures.conversation)?.buttons.map((b) => b.kind)).toEqual(
      ["panel", "share"],
    );
  });

  it("counts up to what a badge shows, and marks only what is on", () => {
    expect(buttonsOf(fixtures.waiting)?.buttons[0].badge).toBe(3);
    expect(buttonsOf(fixtures.manyWaiting)?.buttons[0].badge).toBe(999);
    expect(buttonsOf(fixtures.conversation)?.buttons[0]).not.toHaveProperty(
      "badge",
    );
    expect(buttonsOf(fixtures.shared)?.buttons[1].active).toBe(true);
    expect(buttonsOf(fixtures.conversation)?.buttons[1]).not.toHaveProperty(
      "active",
    );
  });

  it("names each button's icon for the page to draw", () => {
    expect(
      describeTopBarButtons(TOP_BAR_BUTTONS_FIXTURES.conversation)?.buttons.map(
        (button) => button.icon,
      ),
    ).toEqual([{ name: "panel" }, { name: "share" }]);
  });
});
