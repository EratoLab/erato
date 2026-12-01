import { describe, expect, it } from "vitest";

import { SELECTION_ACTIONS_METHOD } from "@/lib/shell/contract/selectionActions";
import schema from "@/lib/shell/contract/selectionActions.v1.schema.json";
import { describeCatalogue, expectFixturesVary } from "@/test/shellCatalogue";

import {
  SELECTION_ACTIONS_FIXTURES,
  SELECTION_ACTIONS_STATE_KEYS,
} from "./__fixtures__/selectionActions.fixtures";
import { buildCatalogue } from "./catalogue";
import { describeSelectionActions } from "./describeSelectionActions";

import type { SelectionActions } from "@/lib/shell/contract/selectionActions";

const catalogue = buildCatalogue();
const { fixtures } = catalogue.index;

const actionsOf = (name: string | null): SelectionActions | undefined => {
  const found = catalogue.documents.find((entry) => entry.name === name);
  const document = found?.document as
    | { method?: string; params?: SelectionActions }
    | undefined;
  return document?.method === SELECTION_ACTIONS_METHOD.set
    ? document.params
    : undefined;
};

describeCatalogue(catalogue, schema);

describe("the selectionActions catalogue's menus", () => {
  expectFixturesVary(SELECTION_ACTIONS_FIXTURES, SELECTION_ACTIONS_STATE_KEYS);

  it("puts Quote before Explain, and only what applies", () => {
    expect(
      actionsOf(fixtures.answer)?.actions.map((action) => action.label),
    ).toEqual(["Quote", "Explain"]);
    expect(
      actionsOf(fixtures.ownMessage)?.actions.map((action) => action.id),
    ).toEqual(["quote"]);
    expect(
      actionsOf(fixtures.explainOnly)?.actions.map((action) => action.id),
    ).toEqual(["explain"]);
    expect(fixtures.nothing).toBeNull();
  });

  it("shows Explain for too long a passage, but not to be tapped", () => {
    expect(actionsOf(fixtures.longPassage)?.actions[1].disabled).toBe(true);
    expect(actionsOf(fixtures.answer)?.actions[1]).not.toHaveProperty(
      "disabled",
    );
  });

  it("names each action's icon for the page to draw", () => {
    expect(
      describeSelectionActions(SELECTION_ACTIONS_FIXTURES.answer)?.actions.map(
        (action) => action.icon,
      ),
    ).toEqual([{ name: "quoteSelection" }, { name: "explainSelection" }]);
  });
});
