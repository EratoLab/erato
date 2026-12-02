import {
  eventDocument,
  fixtureDocuments,
  requestDocuments,
  setResultDocuments,
} from "@/lib/shell/catalogue/catalogueDocuments";
import {
  SELECTION_ACTIONS_CAPABILITY,
  SELECTION_ACTIONS_EVENT,
  SELECTION_ACTIONS_METHOD,
  SELECTION_ACTIONS_VERSION,
} from "@/lib/shell/contract/selectionActions";

import { SELECTION_ACTIONS_FIXTURES } from "./__fixtures__/selectionActions.fixtures";
import {
  describeSelectionActions,
  SELECTION_ACTION_ID,
} from "./describeSelectionActions";

import type { CapabilityCatalogue } from "@/lib/shell/catalogue/capabilityCatalogue";
import type {
  SelectionActionsAppMessage,
  SelectionActionsRequest,
} from "@/lib/shell/contract/selectionActions";

/**
 * Documents are named by `documentName`; `fixtures` names each fixture's
 * `set` document, or null where no action applies.
 */
type SelectionActionsCatalogue = CapabilityCatalogue<
  SelectionActionsRequest | SelectionActionsAppMessage,
  { fixtures: Record<string, string | null> }
>;

/**
 * The actions the page can send for every marking the fixtures cover, its
 * other call, and the app's answers and events it accepts. Labels are the
 * page's in English.
 */
export function buildCatalogue(): SelectionActionsCatalogue {
  const { documents, fixtures } = fixtureDocuments({
    method: SELECTION_ACTIONS_METHOD.set,
    fixtures: SELECTION_ACTIONS_FIXTURES,
    describe: describeSelectionActions,
    undrawn: "answer",
  });
  return {
    capability: SELECTION_ACTIONS_CAPABILITY,
    version: SELECTION_ACTIONS_VERSION,
    documents: [
      ...documents,
      ...requestDocuments(SELECTION_ACTIONS_METHOD.hide),
      // eslint-disable-next-line lingui/no-unlocalized-strings -- a JSON path
      ...setResultDocuments(SELECTION_ACTIONS_METHOD.set, "actions[0].badge"),
      ...Object.values(SELECTION_ACTION_ID).map((id) =>
        eventDocument(
          { event: SELECTION_ACTIONS_EVENT.chosen, payload: { id } },
          id,
        ),
      ),
    ],
    index: { fixtures },
  };
}
