import {
  eventDocument,
  fixtureDocuments,
  requestDocuments,
  setResultDocuments,
} from "@/lib/shell/catalogue/catalogueDocuments";
import {
  TOP_BAR_BUTTON_KIND,
  TOP_BAR_BUTTONS_CAPABILITY,
  TOP_BAR_BUTTONS_EVENT,
  TOP_BAR_BUTTONS_METHOD,
  TOP_BAR_BUTTONS_VERSION,
} from "@/lib/shell/contract/topBarButtons";

import { TOP_BAR_BUTTONS_FIXTURES } from "./__fixtures__/topBarButtons.fixtures";
import { describeTopBarButtons } from "./describeTopBarButtons";

import type { CapabilityCatalogue } from "@/lib/shell/catalogue/capabilityCatalogue";
import type {
  TopBarButtonsAppMessage,
  TopBarButtonsRequest,
} from "@/lib/shell/contract/topBarButtons";

/**
 * Documents are named by `documentName`; `fixtures` names each fixture's
 * `set` document, or null where the page's own buttons show.
 */
type TopBarButtonsCatalogue = CapabilityCatalogue<
  TopBarButtonsRequest | TopBarButtonsAppMessage,
  { fixtures: Record<string, string | null> }
>;

/**
 * The buttons the page can send in every state the fixtures cover, its
 * other call, and the app's answers and events it accepts. Labels are as
 * the fixtures hold them.
 */
export function buildCatalogue(): TopBarButtonsCatalogue {
  const { documents, fixtures } = fixtureDocuments({
    method: TOP_BAR_BUTTONS_METHOD.set,
    fixtures: TOP_BAR_BUTTONS_FIXTURES,
    describe: describeTopBarButtons,
    undrawn: "conversation",
  });
  return {
    capability: TOP_BAR_BUTTONS_CAPABILITY,
    version: TOP_BAR_BUTTONS_VERSION,
    documents: [
      ...documents,
      ...requestDocuments(TOP_BAR_BUTTONS_METHOD.hide),
      // eslint-disable-next-line lingui/no-unlocalized-strings -- a JSON path
      ...setResultDocuments(TOP_BAR_BUTTONS_METHOD.set, "buttons[0].badge"),
      ...Object.values(TOP_BAR_BUTTON_KIND).map((kind) =>
        eventDocument(
          { event: TOP_BAR_BUTTONS_EVENT.tapped, payload: { kind } },
          kind,
        ),
      ),
    ],
    index: { fixtures },
  };
}
