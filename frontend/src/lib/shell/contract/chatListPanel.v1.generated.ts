/* Generated from chatListPanel.v1.schema.json by `pnpm shell:types`. Do not edit. */

/**
 * What the page sends to a host app that offers `chatListPanel: 1`, and what the app sends back. The app draws the page's chat list as its own side panel beside the page, and takes the platform's gesture for a side panel, from the first accepted `set` until `hide`. The page keeps its web panel when the capability is missing or the app answers `unsupported`. Menus in the panel have the systemMenus shape; a confirmation the page asks before a pick takes effect is `systemMenus.confirm`, so the app offers this capability only together with `systemMenus`. A document is either a request from the page or a message from the app.
 */
export type ChatListPanel1 = Request | AppMessage;
/**
 * A call the page makes with `request(method, params)`.
 */
export type Request = SetRequest | OpenRequest | CloseRequest | HideRequest;
/**
 * An sRGB colour from the page's theme, for the system's current appearance.
 */
export type Color = string;
/**
 * Chosen by the page; unique among its siblings (a row within its section, a section within the panel). A chat may be a row of two sections.
 */
export type Id = string;
/**
 * Plain text in the person's language, as the page shows it.
 */
export type Text = string;
/**
 * Unique within the whole menu, sub-menus and sections included.
 */
export type ItemId = string;
export type Items = MenuItem[];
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
  | ChosenEventMessage
  | ToggledEventMessage
  | FoldedEventMessage
  | LoadMoreEventMessage
  | OpenedEventMessage
  | ClosedEventMessage;
export type SetResult =
  | {
      set: true;
    }
  | {
      set: false;
      /**
       * Where the description has something this app does not draw, as JSON paths (`chats.sections[0].rows[2].badge`).
       */
      unsupported: string[];
    };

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
  /**
   * The page's accent: New Chat, the active row, ticks.
   */
  accent: string;
  background: Color;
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
   * Plain text in the person's language, as the page shows it.
   */
  announcement?: string;
  rowIcon?: Icon1;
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
   * Plain text in the person's language, as the page shows it.
   */
  warning?: string;
}
/**
 * The page's own icon, drawn by the page. The app uses only its shape (the alpha channel) and tints it the system's way.
 */
export interface Icon {
  /**
   * A square PNG, base64 without a `data:` prefix, at least 48 pixels on a side.
   */
  png: string;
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
   * Plain text in the person's language, as the page shows it.
   */
  empty?: string;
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
   * Plain text in the person's language, as the page shows it.
   */
  label: string;
  /**
   * A filter is set; the button shows it.
   */
  active?: boolean;
  items: Items;
}
/**
 * An entry, or with `children` a sub-menu or (with `inline`) a section. A tap on an entry that is not `keepOpen` closes the menu; on a `keepOpen` entry it flips the entry and the menu stays open.
 */
export interface MenuItem {
  id: ItemId;
  label?: Text;
  /**
   * Plain text in the person's language, as the page shows it.
   */
  subtitle?: string;
  icon?: Icon;
  /**
   * A tick. Every child of a parent with `selection` has one.
   */
  state?: "on" | "off";
  /**
   * On a parent: its children are one choice (`single`, at most one on) or several (`multiple`).
   */
  selection?: "single" | "multiple";
  disabled?: boolean;
  /**
   * Plain text in the person's language, as the page shows it.
   */
  disabledReason?: string;
  /**
   * The menu stays open after a tap on this entry; the app tells the page it was toggled (`systemMenus.toggled`, or the event of the capability whose description holds the menu) instead of choosing it.
   */
  keepOpen?: boolean;
  /**
   * On a parent: its children are a section of this menu (with `label` as its header), not a sub-menu.
   */
  inline?: boolean;
  children?: MenuItem[];
}
/**
 * A chat, or an assistant to start a chat with.
 */
export interface Row {
  id: Id;
  /**
   * Plain text in the person's language, as the page shows it.
   */
  title: string;
  /**
   * Plain text in the person's language, as the page shows it.
   */
  label?: string;
  status?: Status;
  /**
   * Plain text in the person's language, as the page shows it.
   */
  tag?: string;
  /**
   * Plain text in the person's language, as the page shows it.
   */
  subtitle?: string;
  /**
   * Plain text in the person's language, as the page shows it.
   */
  time?: string;
  /**
   * The chat the page shows.
   */
  active?: boolean;
  /**
   * Its menu in the panel's `menus`, opened by a long press and titled with the row's title.
   */
  menuKey?: string;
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
   * Plain text in the person's language, as the page shows it.
   */
  empty?: string;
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
 * The person, at the panel's foot, with the account menu.
 */
export interface Account {
  /**
   * Plain text in the person's language, as the page shows it.
   */
  label: string;
  /**
   * Shown where there is no picture.
   */
  initials: string;
  picture?: Picture;
  items: Items;
}
/**
 * A photo the app shows as it is, in a circle.
 */
export interface Picture {
  /**
   * A square PNG, base64 without a `data:` prefix, at least 48 pixels on a side.
   */
  png: string;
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
 * The page's own icon, drawn by the page. The app uses only its shape (the alpha channel) and tints it the system's way.
 */
export interface Icon1 {
  /**
   * A square PNG, base64 without a `data:` prefix, at least 48 pixels on a side.
   */
  png: string;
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
 * The app draws no panel any more and gives the gesture back; the page shows its web panel again. A `set` answered `unsupported` hides a panel drawn before in the same way.
 */
export interface HideRequest {
  method: "chatListPanel.hide";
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
 * The person picked a row or a header row; the app closes the panel.
 */
export interface SelectedEvent {
  /**
   * Chosen by the page; unique among its siblings (a row within its section, a section within the panel). A chat may be a row of two sections.
   */
  section?: string;
  id: Id;
}
/**
 * The person tapped New Chat; the app closes the panel.
 */
export interface NewChatEventMessage {
  event: "chatListPanel.newChat";
  payload: EmptyPayload;
}
export interface EmptyPayload {}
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
  payload: EmptyPayload;
}
export interface ClosedEventMessage {
  event: "chatListPanel.closed";
  payload: EmptyPayload;
}
