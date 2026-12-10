/* eslint-disable lingui/no-unlocalized-strings -- document names and a JSON path */
import {
  documentName,
  eventDocument,
  requestDocuments,
} from "@/lib/shell/catalogue/catalogueDocuments";
import {
  SPOTLIGHT_ACTIONS_CAPABILITY,
  SPOTLIGHT_ACTIONS_EVENT,
  SPOTLIGHT_ACTIONS_METHOD,
  SPOTLIGHT_ACTIONS_VERSION,
} from "@/lib/shell/contract/spotlightActions";

import {
  SPOTLIGHT_NEW_CHAT,
  SPOTLIGHT_STARTS,
  describeSpotlightActions,
} from "./describeSpotlightActions";

import type { CapabilityCatalogue } from "@/lib/shell/catalogue/capabilityCatalogue";
import type {
  SpotlightActionsAppMessage,
  SpotlightActionsRequest,
} from "@/lib/shell/contract/spotlightActions";

type SpotlightActionsCatalogue = CapabilityCatalogue<
  SpotlightActionsRequest | SpotlightActionsAppMessage,
  Record<string, never>
>;

const { set, take } = SPOTLIGHT_ACTIONS_METHOD;
const UNSUPPORTED_PATH = "actions[0].subtitle";

/**
 * The actions the page offers with every start on, with only conversations
 * on, and with none; its clear and take; and the app's answers and the
 * choices it tells. Texts are as the page's catalogs hold them.
 */
export function buildCatalogue(): SpotlightActionsCatalogue {
  const sets = (
    [
      ["allStarts", { voice: true, dictate: true, transcribe: true }],
      ["voiceOnly", { voice: true, dictate: false, transcribe: false }],
      ["none", { voice: false, dictate: false, transcribe: false }],
    ] as const
  ).map(([kase, features]) => ({
    name: documentName.request(set, kase),
    document: {
      method: set,
      params: { actions: describeSpotlightActions(features) },
    },
  }));
  return {
    capability: SPOTLIGHT_ACTIONS_CAPABILITY,
    version: SPOTLIGHT_ACTIONS_VERSION,
    documents: [
      ...sets,
      ...requestDocuments(SPOTLIGHT_ACTIONS_METHOD.clear, take),
      {
        name: documentName.result(set, "set"),
        document: { result: set, value: { set: true } },
      },
      {
        name: documentName.result(set, "notSet"),
        document: { result: set, value: { set: false } },
      },
      {
        name: documentName.result(set, "unsupported"),
        document: {
          result: set,
          value: { set: false, unsupported: [UNSUPPORTED_PATH] },
        },
      },
      {
        name: documentName.result(take, "held"),
        document: { result: take, value: { id: "voice" } },
      },
      {
        name: documentName.result(take, "none"),
        document: { result: take, value: { id: null } },
      },
      ...[SPOTLIGHT_NEW_CHAT, ...SPOTLIGHT_STARTS].map((id) =>
        eventDocument(
          { event: SPOTLIGHT_ACTIONS_EVENT.chosen, payload: { id } },
          id,
        ),
      ),
    ],
    index: {},
  };
}
