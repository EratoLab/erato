/* eslint-disable lingui/no-unlocalized-strings -- the contract's capability, method and event names */
import type { AppMessage, Request } from "./chatListPanel.v1.generated";

/**
 * `chatListPanel: 1`: its names here, its shapes typed from
 * `chatListPanel.v1.schema.json` next to this file (`pnpm shell:types`).
 * Normative is the schema; the catalogue tests check documents against it.
 */
export const CHAT_LIST_PANEL_CAPABILITY = "chatListPanel";
export const CHAT_LIST_PANEL_VERSION = 1;

export const CHAT_LIST_PANEL_METHOD = {
  set: "chatListPanel.set",
  open: "chatListPanel.open",
  close: "chatListPanel.close",
  hide: "chatListPanel.hide",
} as const satisfies Record<string, Request["method"]>;

export const CHAT_LIST_PANEL_EVENT = {
  selected: "chatListPanel.selected",
  newChat: "chatListPanel.newChat",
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

export type {
  Account as PanelAccount,
  Chats as PanelChats,
  ChosenEvent as PanelChosenEvent,
  Filter as PanelFilter,
  FoldedEvent as PanelFoldedEvent,
  HeaderRow as PanelHeaderRow,
  LoadMoreEvent as PanelLoadMoreEvent,
  Panel as ChatListPanel,
  Row as PanelRow,
  RowMenu as PanelRowMenu,
  Section as PanelSection,
  SelectedEvent as PanelSelectedEvent,
  SetResult as PanelSetResult,
  Status as PanelStatus,
  ToggledEvent as PanelToggledEvent,
  Request as ChatListPanelRequest,
  AppMessage as ChatListPanelAppMessage,
} from "./chatListPanel.v1.generated";
