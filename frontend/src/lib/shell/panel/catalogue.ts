/* eslint-disable lingui/no-unlocalized-strings -- document names and sample ids of the catalogue */
import { CATALOGUE_ICON_PNG } from "@/lib/shell/catalogue/catalogueIcon";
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
 * Document names are `set.<fixture>`, `request.<method>` or `app.<case>`;
 * `fixtures` names each fixture's document, or null where the panel stays web.
 */
type ChatListPanelCatalogue = CapabilityCatalogue<
  ChatListPanelRequest | ChatListPanelAppMessage,
  { fixtures: Record<string, string | null> }
>;

type CatalogueDocument = ChatListPanelCatalogue["documents"][number];

const drawn = () => ({ png: CATALOGUE_ICON_PNG });

const event = (
  name: string,
  document: ChatListPanelAppMessage,
): CatalogueDocument => ({ name: `app.${name}`, document });

const appMessages = (): CatalogueDocument[] => [
  event("set.set", {
    result: CHAT_LIST_PANEL_METHOD.set,
    value: { set: true },
  }),
  event("set.unsupported", {
    result: CHAT_LIST_PANEL_METHOD.set,
    value: { set: false, unsupported: ["chats.sections[0].rows[2].badge"] },
  }),
  event("selected.row", {
    event: CHAT_LIST_PANEL_EVENT.selected,
    payload: { section: PANEL_SECTION_ID.recent, id: "c-finished" },
  }),
  event("selected.header", {
    event: CHAT_LIST_PANEL_EVENT.selected,
    payload: { id: PANEL_ROW_ID.search },
  }),
  event("newChat", { event: CHAT_LIST_PANEL_EVENT.newChat, payload: {} }),
  event("chosen.row", {
    event: CHAT_LIST_PANEL_EVENT.chosen,
    payload: {
      menu: "row",
      section: PANEL_SECTION_ID.recent,
      row: "c-finished",
      itemId: "archive",
    },
  }),
  event("chosen.filter", {
    event: CHAT_LIST_PANEL_EVENT.chosen,
    payload: {
      menu: "filter",
      section: PANEL_SECTION_ID.recent,
      itemId: "groupBy:date",
    },
  }),
  event("chosen.account", {
    event: CHAT_LIST_PANEL_EVENT.chosen,
    payload: { menu: "account", itemId: "settings" },
  }),
  event("toggled.filter", {
    event: CHAT_LIST_PANEL_EVENT.toggled,
    payload: {
      menu: "filter",
      section: PANEL_SECTION_ID.recent,
      itemId: "source:outlook",
      on: true,
    },
  }),
  event("folded", {
    event: CHAT_LIST_PANEL_EVENT.folded,
    payload: { section: PANEL_SECTION_ID.pinned, folded: true },
  }),
  event("loadMore", {
    event: CHAT_LIST_PANEL_EVENT.loadMore,
    payload: { section: PANEL_SECTION_ID.recent },
  }),
  event("opened", { event: CHAT_LIST_PANEL_EVENT.opened, payload: {} }),
  event("closed", { event: CHAT_LIST_PANEL_EVENT.closed, payload: {} }),
];

export function buildChatListPanelCatalogue(): ChatListPanelCatalogue {
  const fixtures: Record<string, string | null> = {};
  const documents: CatalogueDocument[] = [];
  for (const [fixture, state] of Object.entries(CHAT_LIST_PANEL_FIXTURES)) {
    const panel = describeChatListPanel(state, drawn);
    fixtures[fixture] = panel ? `set.${fixture}` : null;
    if (panel) {
      documents.push({
        name: `set.${fixture}`,
        document: { method: CHAT_LIST_PANEL_METHOD.set, params: panel },
      });
    }
  }
  const undrawn = describeChatListPanel(
    CHAT_LIST_PANEL_FIXTURES.typical,
    () => undefined,
  );
  if (undrawn) {
    documents.push({
      name: "set.iconsNotDrawn",
      document: { method: CHAT_LIST_PANEL_METHOD.set, params: undrawn },
    });
  }
  documents.push(
    ...(["open", "close", "hide"] as const).map((method) => ({
      name: `request.${method}`,
      document: { method: CHAT_LIST_PANEL_METHOD[method] },
    })),
    ...appMessages(),
  );
  return {
    capability: CHAT_LIST_PANEL_CAPABILITY,
    version: CHAT_LIST_PANEL_VERSION,
    documents,
    index: { fixtures },
  };
}
