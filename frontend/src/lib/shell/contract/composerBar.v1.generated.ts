/* Generated from composerBar.v1.schema.json by `pnpm shell:types`. Do not edit. */

/**
 * What the page sends to a host app that offers `composerBar: 1`, and what the app sends back. A host draws the chat input as its own bar over the page; the page shows its web composer when the capability is missing, the app answers `unsupported`, or the composer is in a state the description does not cover. A host offers it only where it offers `systemMenus`, whose shapes it shares. The bar lasts until `hide` or until another page starts to show. A document is either a request from the page or a message from the app.
 */
export type ComposerBar1 = Request | AppMessage;
/**
 * A call the page makes with `request(method, params)`.
 */
export type Request = SetRequest | SetTextRequest | FocusRequest | HideRequest;
export type Items = MenuItem[];
/**
 * Chosen by the page; names one chip, notice, action or draft.
 */
export type Id = string;
/**
 * An sRGB colour from the page's theme, for the appearance it shows now.
 */
export type Color = string;
/**
 * What the field holds, as the person typed it; may be empty.
 */
export type Typed = string;
/**
 * A result the app resolves a request with, or an event it sends.
 */
export type AppMessage =
  | SetResultMessage
  | SetTextResultMessage
  | FocusResultMessage
  | TextEventMessage
  | SendEventMessage
  | StopEventMessage
  | AudioEventMessage
  | DictationEventMessage
  | ChosenEventMessage
  | ToggledEventMessage
  | ChipRemovedEventMessage
  | ChipActionEventMessage
  | NoticeActionEventMessage
  | NoticeDismissedEventMessage
  | HeightEventMessage;
export type SetResult =
  | {
      set: true;
    }
  | {
      set: false;
      unsupported: UnsupportedPaths;
    };
/**
 * Where the description has something this app does not draw, as JSON paths (`items[2].badge`).
 */
export type UnsupportedPaths = string[];

export interface SetRequest {
  method: "composerBar.set";
  params: Bar;
}
/**
 * The whole bar. Each `set` replaces the one before; the app changes only what differs, and the text in the field stays the person's.
 */
export interface Bar {
  field: Field;
  /**
   * Shown in place of the field while audio mode runs ("Listening", "Speaking", "Thinking").
   */
  status?: string;
  add?: Add;
  /**
   * What goes with the next message, above the field: files, and the modes it runs in. Each id once.
   */
  chips?: Chip[];
  /**
   * One line each, above the chips, in this order. Each id once.
   */
  notices?: Notice[];
  /**
   * The round buttons after the field, in this order; the last is the main one.
   */
  buttons: Button[];
  colors: Colors;
}
export interface Field {
  /**
   * Shown while the field is empty; it says why when nothing can be sent (`error`).
   */
  placeholder: string;
  /**
   * The draft is over a limit: the placeholder and the field's edge take the error colour.
   */
  error?: true;
  /**
   * The person cannot type now (a file uploads, a recording runs); the text stays.
   */
  locked?: true;
  /**
   * Why it is locked; read by VoiceOver.
   */
  lockedReason?: string;
}
/**
 * The "+" before the field and its menu, drawn as `systemMenus` draws an attached menu; picks come back as `chosen` and `toggled` with `menu: "add"`.
 */
export interface Add {
  /**
   * What VoiceOver reads for the button.
   */
  label: string;
  icon?: Icon;
  items: Items;
  /**
   * Shown on the button: how many tools are on.
   */
  count?: number;
  /**
   * A file is being read in: a spinner, and the menu does not open.
   */
  busy?: true;
  disabled?: true;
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
 * An entry, or with `children` a sub-menu or (with `inline`) a section. A tap on an entry that is not `keepOpen` closes the menu; on a `keepOpen` entry it flips the entry and the menu stays open.
 */
export interface MenuItem {
  /**
   * Unique within the whole menu, sub-menus and sections included.
   */
  id: string;
  /**
   * Plain text in the person's language, as the page shows it.
   */
  label?: string;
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
   * The menu stays open after a tap on this entry; the app sends `systemMenus.toggled` instead of choosing it.
   */
  keepOpen?: boolean;
  /**
   * On a parent: its children are a section of this menu (with `label` as its header), not a sub-menu.
   */
  inline?: boolean;
  children?: MenuItem[];
}
export interface Chip {
  id: Id;
  /**
   * Plain text in the person's language, as the page shows it.
   */
  label: string;
  /**
   * Plain text in the person's language, as the page shows it.
   */
  detail?: string;
  icon?: Icon;
  tone?: "error";
  /**
   * Still being worked on (a recording uploading or transcribing): a spinner.
   */
  busy?: true;
  /**
   * One button on the chip ("Retry"); a tap sends `chipAction`.
   */
  action?: {
    /**
     * Plain text in the person's language, as the page shows it.
     */
    label: string;
    /**
     * What VoiceOver reads in place of the label ("Edit queued message").
     */
    spokenLabel?: string;
    disabled?: true;
  };
  /**
   * The chip's (x); a tap sends `chipRemoved`.
   */
  remove?: {
    /**
     * Plain text in the person's language, as the page shows it.
     */
    label: string;
    disabled?: true;
  };
}
export interface Notice {
  id: Id;
  tone: "info" | "warning" | "error";
  /**
   * Plain text in the person's language, as the page shows it.
   */
  text: string;
  /**
   * Plain text in the person's language, as the page shows it.
   */
  progress?: string;
  /**
   * A spinner in place of the tone's mark.
   */
  busy?: true;
  /**
   * Buttons at the end of the line; a tap sends `noticeAction`. Each id once in its notice.
   */
  actions?: {
    id: Id;
    /**
     * Plain text in the person's language, as the page shows it.
     */
    label: string;
    /**
     * What VoiceOver reads in place of the label ("Edit queued message").
     */
    spokenLabel?: string;
  }[];
  /**
   * Plain text in the person's language, as the page shows it.
   */
  dismissLabel?: string;
}
/**
 * A round button. A tap sends the event its `kind` names: `send` (also while a reply streams, when the page queues the message), `stop`, `audio` (audio mode, or the transcript recording it starts) or `dictation`, with the state asked for.
 */
export interface Button {
  kind: "send" | "stop" | "audio" | "dictation";
  /**
   * Plain text in the person's language, as the page shows it.
   */
  label: string;
  icon?: Icon;
  /**
   * `audio` and `dictation`: it runs now, so a tap ends it.
   */
  on?: boolean;
  /**
   * Filled with the accent colour.
   */
  prominent?: true;
  /**
   * Starting or finishing: a spinner in place of the icon.
   */
  busy?: true;
  disabled?: true;
}
export interface Colors {
  accent: Color;
  /**
   * An sRGB colour from the page's theme, for the appearance it shows now.
   */
  onAccent: string;
}
export interface SetTextRequest {
  method: "composerBar.setText";
  params: SetTextParams;
}
/**
 * Puts text in the field, only when the page changes it itself: after it took a sent message (`""`), a quote, dictation, a shared item, another chat's draft. `draftId` names the draft it belongs to, such as the chat. The caret goes to `selection`, or after the text.
 */
export interface SetTextParams {
  text: Typed;
  draftId: Id;
  selection?: Selection;
}
/**
 * The caret, or the marked part of the text, in UTF-16 code units as a JavaScript string counts them; `end` is not before `start`.
 */
export interface Selection {
  start: number;
  end: number;
}
/**
 * Puts the caret in the bar's field, which brings up the keyboard.
 */
export interface FocusRequest {
  method: "composerBar.focus";
}
/**
 * The bar goes and the page's own composer shows again. Resolves with null.
 */
export interface HideRequest {
  method: "composerBar.hide";
}
export interface SetResultMessage {
  result: "composerBar.set";
  value: SetResult;
}
export interface SetTextResultMessage {
  result: "composerBar.setText";
  value: SetTextResult;
}
export interface SetTextResult {
  /**
   * False while no bar is shown.
   */
  set: boolean;
}
export interface FocusResultMessage {
  result: "composerBar.focus";
  value: FocusResult;
}
export interface FocusResult {
  /**
   * False while no bar is shown, or its field is locked or hidden.
   */
  focused: boolean;
}
export interface TextEventMessage {
  event: "composerBar.text";
  payload: TextEvent;
}
/**
 * The person changed the field or moved its caret (Return adds a line; it does not send). `draftId` is the last `setText`'s, absent before the first.
 */
export interface TextEvent {
  text: Typed;
  draftId?: Id;
  selection: Selection;
}
export interface SendEventMessage {
  event: "composerBar.send";
  payload: SendEvent;
}
/**
 * The person asked to send what the field holds. The field keeps it until the page's `setText`.
 */
export interface SendEvent {
  text: Typed;
  draftId?: Id;
}
export interface StopEventMessage {
  event: "composerBar.stop";
  payload: EmptyEvent;
}
export interface EmptyEvent {}
export interface AudioEventMessage {
  event: "composerBar.audio";
  payload: SwitchEvent;
}
/**
 * The person asked to start (`on`) or end it.
 */
export interface SwitchEvent {
  on: boolean;
}
export interface DictationEventMessage {
  event: "composerBar.dictation";
  payload: SwitchEvent;
}
export interface ChosenEventMessage {
  event: "composerBar.chosen";
  payload: ChosenEvent;
}
/**
 * An entry closed the "+" menu.
 */
export interface ChosenEvent {
  menu: "add";
  /**
   * Unique within the whole menu, sub-menus and sections included.
   */
  itemId: string;
}
export interface ToggledEventMessage {
  event: "composerBar.toggled";
  payload: ToggledEvent;
}
/**
 * A `keepOpen` entry was tapped; `on` is the state asked for, shown until the page's next `set`.
 */
export interface ToggledEvent {
  menu: "add";
  /**
   * Unique within the whole menu, sub-menus and sections included.
   */
  itemId: string;
  on: boolean;
}
export interface ChipRemovedEventMessage {
  event: "composerBar.chipRemoved";
  payload: ChipEvent;
}
/**
 * `chipRemoved`: the chip's (x). `chipAction`: its one action.
 */
export interface ChipEvent {
  chipId: Id;
}
export interface ChipActionEventMessage {
  event: "composerBar.chipAction";
  payload: ChipEvent;
}
export interface NoticeActionEventMessage {
  event: "composerBar.noticeAction";
  payload: NoticeActionEvent;
}
export interface NoticeActionEvent {
  noticeId: Id;
  actionId: Id;
}
export interface NoticeDismissedEventMessage {
  event: "composerBar.noticeDismissed";
  payload: NoticeDismissedEvent;
}
export interface NoticeDismissedEvent {
  noticeId: Id;
}
export interface HeightEventMessage {
  event: "composerBar.height";
  payload: HeightEvent;
}
/**
 * How much of the page's visible area the bar covers from its bottom edge, in CSS pixels, keyboard excluded (the page's visible area already ends above it). Sent when it changes and after each `set`; 0 once the bar is hidden.
 */
export interface HeightEvent {
  height: number;
}
