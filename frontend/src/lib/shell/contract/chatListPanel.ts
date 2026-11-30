/* eslint-disable lingui/no-unlocalized-strings -- the contract's capability, method and event names */
import { requestShell } from "./shellRequest";

import type {
  AppMessage,
  ChosenEvent,
  Request,
} from "./chatListPanel.v1.generated";

/**
 * `chatListPanel: 1`: its names here, its shapes typed from
 * `chatListPanel.v1.schema.json` next to this file (`pnpm shell:types`).
 * Normative is the schema; the catalogue tests check documents against it.
 */
export const CHAT_LIST_PANEL_CAPABILITY = "chatListPanel";
export const CHAT_LIST_PANEL_VERSION = 1;
/** From this version the app draws an account without a menu, as a button. */
export const CHAT_LIST_PANEL_ACCOUNT_BUTTON_VERSION = 2;

export const CHAT_LIST_PANEL_METHOD = {
  set: "chatListPanel.set",
  open: "chatListPanel.open",
  close: "chatListPanel.close",
  hide: "chatListPanel.hide",
} as const satisfies Record<string, Request["method"]>;

export const CHAT_LIST_PANEL_EVENT = {
  selected: "chatListPanel.selected",
  newChat: "chatListPanel.newChat",
  account: "chatListPanel.account",
  chosen: "chatListPanel.chosen",
  toggled: "chatListPanel.toggled",
  folded: "chatListPanel.folded",
  loadMore: "chatListPanel.loadMore",
  opened: "chatListPanel.opened",
  closed: "chatListPanel.closed",
} as const satisfies Record<
  string,
  Extract<AppMessage, { event: string }>["event"]
>;

/** The panel's menus, as a pick names them. */
export const CHAT_LIST_PANEL_MENU = {
  row: "row",
  filter: "filter",
  account: "account",
} as const satisfies Record<string, ChosenEvent["menu"]>;

export type {
  Chats as PanelChats,
  HeaderRow as PanelHeaderRow,
  Panel as ChatListPanel,
  Row as PanelRow,
  RowMenu as PanelRowMenu,
  Section as PanelSection,
  Request as ChatListPanelRequest,
  AppMessage as ChatListPanelAppMessage,
} from "./chatListPanel.v1.generated";

/** A `chatListPanel` call, its parameters typed by the contract. */
export const requestChatListPanel = requestShell<Request>();
