/* eslint-disable lingui/no-unlocalized-strings -- document names and sample ids of the catalogue */
import {
  documentName,
  eventDocument,
  fixtureDocuments,
  requestDocuments,
  setResultDocuments,
} from "@/lib/shell/catalogue/catalogueDocuments";
import {
  CHAT_LIST_PANEL_CAPABILITY,
  CHAT_LIST_PANEL_EVENT,
  CHAT_LIST_PANEL_METHOD,
  CHAT_LIST_PANEL_VERSION,
} from "@/lib/shell/contract/chatListPanel";

import { CHAT_LIST_PANEL_FIXTURES } from "./__fixtures__/chatListPanel.fixtures";
import {
  PANEL_ROW_ID,
  PANEL_SECTION_ID,
  describeChatListPanel,
} from "./describeChatListPanel";

import type { CapabilityCatalogue } from "@/lib/shell/catalogue/capabilityCatalogue";
import type {
  ChatListPanelAppMessage,
  ChatListPanelRequest,
} from "@/lib/shell/contract/chatListPanel";

/**
 * Document names are `documentName`'s; `fixtures` names each fixture's
 * document, or null where the panel stays web.
 */
type ChatListPanelCatalogue = CapabilityCatalogue<
  ChatListPanelRequest | ChatListPanelAppMessage,
  { fixtures: Record<string, string | null> }
>;

type CatalogueDocument = ChatListPanelCatalogue["documents"][number];

const appMessages = (): CatalogueDocument[] => [
  ...setResultDocuments(
    CHAT_LIST_PANEL_METHOD.set,
    "chats.sections[0].rows[2].badge",
  ),
  eventDocument(
    {
      event: CHAT_LIST_PANEL_EVENT.selected,
      payload: { section: PANEL_SECTION_ID.recent, id: "c-finished" },
    },
    "row",
  ),
  eventDocument(
    {
      event: CHAT_LIST_PANEL_EVENT.selected,
      payload: { id: PANEL_ROW_ID.search },
    },
    "header",
  ),
  eventDocument({ event: CHAT_LIST_PANEL_EVENT.newChat, payload: {} }),
  eventDocument({ event: CHAT_LIST_PANEL_EVENT.account, payload: {} }),
  eventDocument(
    {
      event: CHAT_LIST_PANEL_EVENT.chosen,
      payload: {
        menu: "row",
        section: PANEL_SECTION_ID.recent,
        row: "c-finished",
        itemId: "archive",
      },
    },
    "row",
  ),
  eventDocument(
    {
      event: CHAT_LIST_PANEL_EVENT.chosen,
      payload: {
        menu: "filter",
        section: PANEL_SECTION_ID.recent,
        itemId: "groupBy:date",
      },
    },
    "filter",
  ),
  eventDocument(
    {
      event: CHAT_LIST_PANEL_EVENT.chosen,
      payload: { menu: "account", itemId: "settings" },
    },
    "account",
  ),
  eventDocument(
    {
      event: CHAT_LIST_PANEL_EVENT.toggled,
      payload: {
        menu: "filter",
        section: PANEL_SECTION_ID.recent,
        itemId: "source:outlook",
        on: true,
      },
    },
    "filter",
  ),
  eventDocument({
    event: CHAT_LIST_PANEL_EVENT.folded,
    payload: { section: PANEL_SECTION_ID.pinned, folded: true },
  }),
  eventDocument({
    event: CHAT_LIST_PANEL_EVENT.loadMore,
    payload: { section: PANEL_SECTION_ID.recent },
  }),
  eventDocument({ event: CHAT_LIST_PANEL_EVENT.opened, payload: {} }),
  eventDocument({ event: CHAT_LIST_PANEL_EVENT.closed, payload: {} }),
  eventDocument(
    { event: CHAT_LIST_PANEL_EVENT.column, payload: { width: 317 } },
    "open",
  ),
  eventDocument(
    { event: CHAT_LIST_PANEL_EVENT.column, payload: { width: 0 } },
    "gone",
  ),
];

export function buildCatalogue(): ChatListPanelCatalogue {
  const { documents, fixtures } = fixtureDocuments({
    method: CHAT_LIST_PANEL_METHOD.set,
    fixtures: CHAT_LIST_PANEL_FIXTURES,
    describe: describeChatListPanel,
    undrawn: "typical",
  });
  return {
    capability: CHAT_LIST_PANEL_CAPABILITY,
    version: CHAT_LIST_PANEL_VERSION,
    documents: [
      ...documents,
      ...requestDocuments(
        CHAT_LIST_PANEL_METHOD.open,
        CHAT_LIST_PANEL_METHOD.close,
        CHAT_LIST_PANEL_METHOD.hide,
      ),
      {
        name: documentName.request(CHAT_LIST_PANEL_METHOD.room),
        document: {
          method: CHAT_LIST_PANEL_METHOD.room,
          params: { width: 317 },
        },
      },
      ...appMessages(),
    ],
    index: { fixtures },
  };
}
