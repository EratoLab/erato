/* Generated from chatListPanel.v1.schema.json by `pnpm shell:types`. Do not edit. */

import type {
  Color,
  Empty,
  Id,
  Picture,
  SetResult,
  SpokenLabel,
} from "./shapes.v1.generated";
import type { Icon, ItemId, Items, Text } from "./systemMenus.v1.generated";

/**
 * What the page sends to a host app that offers `chatListPanel` from version 1 (what needs a later version says so), and what the app sends back. The app draws the page's chat list as its own side panel beside the page (from version 3, for a page laid out wide, as a column that stays open beside it), and takes the platform's gesture for a side panel, from the first accepted `set` until `hide`. The page keeps its web panel when the capability is missing or the app answers `unsupported`. Menus in the panel have the systemMenus shape; a confirmation the page asks before a pick takes effect is `systemMenus.confirm`, so the app offers this capability only together with `systemMenus`. A document is either a request from the page or a message from the app.
 */
export type ChatListPanel1 = Request | AppMessage;
/**
 * A call the page makes with `request(method, params)`.
 */
export type Request =
  | SetRequest
  | OpenRequest
  | CloseRequest
  | HideRequest
  | RoomRequest;
/**
 * The lists below the header: still loading, failed, or the sections.
 */
export type Chats =
  | {
      loading: true;
    }
  | {
      error: ErrorText;
    }
  | {
      sections: Section1[];
    };
export type SwipeEntries = ItemId[];
/**
 * A result the app resolves a request with, or an event it sends.
 */
export type AppMessage =
  | SetResultMessage
  | SelectedEventMessage
  | NewChatEventMessage
  | AccountEventMessage
  | ChosenEventMessage
  | ToggledEventMessage
  | FoldedEventMessage
  | LoadMoreEventMessage
  | OpenedEventMessage
  | ClosedEventMessage
  | ColumnEventMessage;

/**
 * Draws the panel, closed, or changes the one drawn. Each `set` replaces the last; the app changes on screen only what differs, and while a row's menu is open the next description waits until it closes.
 */
export interface SetRequest {
  method: "chatListPanel.set";
  params: Panel;
}
/**
 * The whole panel.
 */
export interface Panel {
  colors: Colors;
  /**
   * Above the chats: Search, Assistants, Scheduled.
   */
  header: HeaderRow[];
  recentAssistants?: Section;
  chats: Chats;
  newChat: NewChat;
  account?: Account;
  /**
   * The row menus, each once; rows name theirs.
   */
  menus?: {
    [k: string]: RowMenu;
  };
  /**
   * What a screen reader says about the chats besides the one shown ("2 chats generating"): once it has stayed so for a second, and not for the first `set`.
   */
  announcement?: Text;
  /**
   * The theme's icon before each chat's title.
   */
  rowIcon?: Icon;
  /**
   * The page shows something over itself (a dialog, a sheet, a settings page): the panel closes (the column beside a wide page is dimmed instead and takes no touches), and a swipe from the edge opens nothing until a `set` without it.
   */
  covered?: true;
  /**
   * The page lays itself out wide (from version 3): the app draws the panel as a column at the window's left, over the page's left edge, instead of a panel the page is pushed aside for. It opens and closes by `open`, `close` and the swipe from the left edge, never by a tap on the page, and stays open after a pick; while open it tells its width with `chatListPanel.column`. With `covered` the column is dimmed and takes no touches instead of closing. Switching between the arrangements closes the panel.
   */
  beside?: true;
  divider?: Divider;
}
/**
 * The theme's colours for the panel.
 */
export interface Colors {
  /**
   * The page's accent: New Chat, the active row, ticks.
   */
  accent: Color;
  /**
   * Behind the rows.
   */
  background: Color;
}
export interface HeaderRow {
  id: Id;
  label: Text;
  icon?: Icon;
  /**
   * The page shows this row's place now.
   */
  active?: boolean;
  /**
   * Something there needs the person; shown with the row and read with it.
   */
  warning?: Text;
}
/**
 * The assistants the person used last, between the header rows and the chats; shown whatever the chats' state.
 */
export interface Section {
  id: Id;
  title?: Text;
  /**
   * A tap on the header folds it; the app sends `folded` and shows the page's next `folded`.
   */
  foldable?: boolean;
  folded?: boolean;
  filter?: Filter;
  rows: Row[];
  /**
   * Shown when it has no rows ("No chats match the current filters").
   */
  empty?: Text;
  /**
   * Its rows are on the way.
   */
  loading?: boolean;
  /**
   * More rows exist: `available` asks for them (`loadMore`) once the end comes into view, `loading` shows that they are on the way.
   */
  more?: "available" | "loading";
}
/**
 * A button in the section's header with the page's filter menu.
 */
export interface Filter {
  /**
   * What a screen reader reads for the button.
   */
  label: Text;
  /**
   * A filter is set; the button shows it.
   */
  active?: boolean;
  items: Items;
}
/**
 * A chat, or an assistant to start a chat with.
 */
export interface Row {
  /**
   * A chat may be a row of two sections.
   */
  id: Id;
  /**
   * Kept current while a chat is being named.
   */
  title: Text;
  /**
   * What a screen reader says for the row, where it says more than `title`.
   */
  spokenLabel?: SpokenLabel;
  status?: Status;
  /**
   * A short mark after the title ("Archived").
   */
  tag?: Text;
  /**
   * A line below the title: where a run comes from.
   */
  subtitle?: Text;
  /**
   * As the page shows it ("5 minutes ago"); the page sends it again as it ages.
   */
  time?: Text;
  /**
   * The chat the page shows.
   */
  active?: boolean;
  /**
   * Its menu in the panel's `menus`, opened by a long press and titled with the row's title.
   */
  menuKey?: Id;
}
/**
 * A dot before the title; `label` is what it means, for a screen reader.
 */
export interface Status {
  /**
   * `running` is drawn as still going, unless the person asked for less motion.
   */
  kind: "running" | "finished" | "error" | "actionRequired";
  label: Text;
  color: Color;
}
export interface ErrorText {
  title: Text;
  message?: Text;
}
/**
 * A list of rows: Pinned, Recent, a date group, the recent assistants. Without a `title` or a `filter` it has no header.
 */
export interface Section1 {
  id: Id;
  title?: Text;
  /**
   * A tap on the header folds it; the app sends `folded` and shows the page's next `folded`.
   */
  foldable?: boolean;
  folded?: boolean;
  filter?: Filter;
  rows: Row[];
  /**
   * Shown when it has no rows ("No chats match the current filters").
   */
  empty?: Text;
  /**
   * Its rows are on the way.
   */
  loading?: boolean;
  /**
   * More rows exist: `available` asks for them (`loadMore`) once the end comes into view, `loading` shows that they are on the way.
   */
  more?: "available" | "loading";
}
/**
 * The button at the panel's foot.
 */
export interface NewChat {
  label: Text;
  icon?: Icon;
}
/**
 * The person, at the panel's foot: with `items`, a tap opens the account menu; without, a tap sends `chatListPanel.account`. Only an app offering `chatListPanel: 2` draws an account without items.
 */
export interface Account {
  /**
   * What a screen reader says for the account: with its menu the person's name, or a word for the account where the page knows none; without (from version 2), what a tap opens.
   */
  label: Text;
  /**
   * Shown where there is no picture; absent where the page knows no name, and the app shows a person's symbol instead.
   */
  initials?: string;
  picture?: Picture;
  items?: Items;
}
export interface RowMenu {
  items: Items;
  swipe?: Swipe;
}
/**
 * Entries of the menu a swipe on the row offers: `leading` from the edge a line of text starts at, `trailing` from the other. A swipe picks the entry as the menu would; a disabled entry is not offered.
 */
export interface Swipe {
  leading?: SwipeEntries;
  trailing?: SwipeEntries;
}
/**
 * The line the page's own sidebar draws at its right edge when laid out wide, as the theme shows it now (from version 4): the column draws it at its trailing edge, not the panel the page is pushed aside for. Left out where the theme draws none (no border, none wide, or one the sidebar's background hides).
 */
export interface Divider {
  /**
   * Its colour over the panel's background.
   */
  color: Color;
  /**
   * In CSS pixels.
   */
  width: number;
}
/**
 * Slides the panel in, as the page's own button would open its web panel.
 */
export interface OpenRequest {
  method: "chatListPanel.open";
}
/**
 * Slides the panel out: the page does so before a pick opens something of its own (Rename, Share).
 */
export interface CloseRequest {
  method: "chatListPanel.close";
}
/**
 * The app draws no panel any more and gives the gesture back; the page shows its web panel again. A `set` answered `unsupported` hides a panel drawn before too, without `closed`: the answer says so.
 */
export interface HideRequest {
  method: "chatListPanel.hide";
}
/**
 * How much room the page has made at its left for the column beside it (from version 5): told once it is laid out wide with `beside`, and again every frame while that room changes. The column comes in only as far as the room the page has made, so it never covers the page's content on the way; a page that tells none gets the column at once.
 */
export interface RoomRequest {
  method: "chatListPanel.room";
  params: Room;
}
export interface Room {
  /**
   * CSS pixels from the viewport's left edge to where the page's content starts; 0 while the page makes none.
   */
  width: number;
}
export interface SetResultMessage {
  result: "chatListPanel.set";
  value: SetResult;
}
export interface SelectedEventMessage {
  event: "chatListPanel.selected";
  payload: SelectedEvent;
}
/**
 * The person picked a row or a header row; the app closes the panel, unless it is the column beside a wide page (`beside`).
 */
export interface SelectedEvent {
  /**
   * The row's section; absent for a header row.
   */
  section?: Id;
  id: Id;
}
/**
 * The person tapped New Chat; the app closes the panel, unless it is the column beside a wide page (`beside`).
 */
export interface NewChatEventMessage {
  event: "chatListPanel.newChat";
  payload: Empty;
}
/**
 * The person tapped the account, which has no menu (from version 2); the app closes the panel, unless it is the column beside a wide page (`beside`).
 */
export interface AccountEventMessage {
  event: "chatListPanel.account";
  payload: Empty;
}
export interface ChosenEventMessage {
  event: "chatListPanel.chosen";
  payload: ChosenEvent;
}
/**
 * An entry of a menu in the panel closed it, or a swipe picked it: a row's menu (with `section` and `row`), a section's filter (with `section`), or the account's. The panel stays open.
 */
export interface ChosenEvent {
  menu: "row" | "filter" | "account";
  section?: Id;
  row?: Id;
  itemId: ItemId;
}
export interface ToggledEventMessage {
  event: "chatListPanel.toggled";
  payload: ToggledEvent;
}
/**
 * A `keepOpen` entry of a section's filter was tapped, the only menu here that keeps open; `on` is what the person asked for. The menu stays open and shows that until the page's next `set`.
 */
export interface ToggledEvent {
  menu: "filter";
  section: Id;
  itemId: ItemId;
  on: boolean;
}
export interface FoldedEventMessage {
  event: "chatListPanel.folded";
  payload: FoldedEvent;
}
export interface FoldedEvent {
  section: Id;
  folded: boolean;
}
export interface LoadMoreEventMessage {
  event: "chatListPanel.loadMore";
  payload: LoadMoreEvent;
}
export interface LoadMoreEvent {
  section: Id;
}
export interface OpenedEventMessage {
  event: "chatListPanel.opened";
  payload: Empty;
}
export interface ClosedEventMessage {
  event: "chatListPanel.closed";
  payload: Empty;
}
/**
 * How much of the page's left the column covers (from version 3): sent as it changes, with the width as the column starts to come in and 0 once it has gone, or when it goes to the other arrangement or `hide`. The page keeps its content clear of it.
 */
export interface ColumnEventMessage {
  event: "chatListPanel.column";
  payload: ColumnEvent;
}
export interface ColumnEvent {
  /**
   * CSS pixels from the viewport's left edge; 0 while it covers none.
   */
  width: number;
}
