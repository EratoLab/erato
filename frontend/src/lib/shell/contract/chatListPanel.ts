/* eslint-disable lingui/no-unlocalized-strings -- the contract's capability, method and event names */
import { requestShell } from "./shellRequest";

import type {
  AppMessage,
  ChosenEvent,
  Request,
} from "./chatListPanel.v1.generated";

/**
 * `chatListPanel`: its names here, its shapes typed from
 * `chatListPanel.v1.schema.json` next to this file (`pnpm shell:types`).
 * Normative is the schema; the catalogue tests check documents against it.
 * Version 2 only adds to version 1, in the same schema, marked "from
 * version 2" there; the page checks it with its own constant below.
 */
export const CHAT_LIST_PANEL_CAPABILITY = "chatListPanel";
/**
 * The lowest version the page draws with, and the schema's and catalogue's
 * (`chatListPanel.v1`): it stays 1 while later versions only add.
 */
export const CHAT_LIST_PANEL_VERSION = 1;
/** From this version the app draws an account without a menu, as a button. */
export const CHAT_LIST_PANEL_ACCOUNT_BUTTON_VERSION = 2;
/**
 * From this version the app draws the panel as a column beside a page laid
 * out wide (`beside`) and tells its width (`chatListPanel.column`).
 */
export const CHAT_LIST_PANEL_BESIDE_VERSION = 3;
/**
 * From this version the column draws the line the page's sidebar draws at
 * its right edge (`divider`).
 */
export const CHAT_LIST_PANEL_DIVIDER_VERSION = 4;
/**
 * From this version the column comes in only as far as the room the page has
 * made for it (`chatListPanel.room`).
 */
export const CHAT_LIST_PANEL_ROOM_VERSION = 5;

export const CHAT_LIST_PANEL_METHOD = {
  set: "chatListPanel.set",
  open: "chatListPanel.open",
  close: "chatListPanel.close",
  hide: "chatListPanel.hide",
  room: "chatListPanel.room",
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
  column: "chatListPanel.column",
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
