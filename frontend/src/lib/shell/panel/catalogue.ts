/* eslint-disable lingui/no-unlocalized-strings -- document names and sample ids of the catalogue */
import {
  documentName,
  fixtureDocuments,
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

const answer = (
  kase: string,
  document: Extract<ChatListPanelAppMessage, { result: string }>,
): CatalogueDocument => ({
  name: documentName.result(CHAT_LIST_PANEL_METHOD.set, kase),
  document,
});

const event = (
  kase: string | undefined,
  document: Extract<ChatListPanelAppMessage, { event: string }>,
): CatalogueDocument => ({
  name: documentName.event(document.event, kase),
  document,
});

const appMessages = (): CatalogueDocument[] => [
  answer("set", {
    result: CHAT_LIST_PANEL_METHOD.set,
    value: { set: true },
  }),
  answer("unsupported", {
    result: CHAT_LIST_PANEL_METHOD.set,
    value: { set: false, unsupported: ["chats.sections[0].rows[2].badge"] },
  }),
  event("row", {
    event: CHAT_LIST_PANEL_EVENT.selected,
    payload: { section: PANEL_SECTION_ID.recent, id: "c-finished" },
  }),
  event("header", {
    event: CHAT_LIST_PANEL_EVENT.selected,
    payload: { id: PANEL_ROW_ID.search },
  }),
  event(undefined, { event: CHAT_LIST_PANEL_EVENT.newChat, payload: {} }),
  event("row", {
    event: CHAT_LIST_PANEL_EVENT.chosen,
    payload: {
      menu: "row",
      section: PANEL_SECTION_ID.recent,
      row: "c-finished",
      itemId: "archive",
    },
  }),
  event("filter", {
    event: CHAT_LIST_PANEL_EVENT.chosen,
    payload: {
      menu: "filter",
      section: PANEL_SECTION_ID.recent,
      itemId: "groupBy:date",
    },
  }),
  event("account", {
    event: CHAT_LIST_PANEL_EVENT.chosen,
    payload: { menu: "account", itemId: "settings" },
  }),
  event("filter", {
    event: CHAT_LIST_PANEL_EVENT.toggled,
    payload: {
      menu: "filter",
      section: PANEL_SECTION_ID.recent,
      itemId: "source:outlook",
      on: true,
    },
  }),
  event(undefined, {
    event: CHAT_LIST_PANEL_EVENT.folded,
    payload: { section: PANEL_SECTION_ID.pinned, folded: true },
  }),
  event(undefined, {
    event: CHAT_LIST_PANEL_EVENT.loadMore,
    payload: { section: PANEL_SECTION_ID.recent },
  }),
  event(undefined, { event: CHAT_LIST_PANEL_EVENT.opened, payload: {} }),
  event(undefined, { event: CHAT_LIST_PANEL_EVENT.closed, payload: {} }),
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
      ...(["open", "close", "hide"] as const).map((method) => ({
        name: documentName.request(CHAT_LIST_PANEL_METHOD[method]),
        document: { method: CHAT_LIST_PANEL_METHOD[method] },
      })),
      ...appMessages(),
    ],
    index: { fixtures },
  };
}
