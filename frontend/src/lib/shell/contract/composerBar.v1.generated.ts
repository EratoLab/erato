/* Generated from composerBar.v1.schema.json by `pnpm shell:types`. Do not edit. */

import type {
  Box,
  Color,
  Empty,
  Id,
  SetResult,
  SpokenLabel,
} from "./shapes.v1.generated";
import type { Icon, ItemId, Items, Text } from "./systemMenus.v1.generated";

/**
 * What the page sends to a host app that offers `composerBar: 1` (what needs a later version says so), and what the app sends back. A host draws the chat input as its own bar over the page; the page shows its web composer when the capability is missing, the app answers `unsupported`, or the composer is in a state the description does not cover. A host offers it only where it offers `systemMenus`, whose shapes it shares. The bar lasts until `hide` or until another page starts to show. A document is either a request from the page or a message from the app.
 */
export type ComposerBar1 = Request | AppMessage;
/**
 * A call the page makes with `request(method, params)`.
 */
export type Request =
  | SetRequest
  | SetTextRequest
  | SetHighlightsRequest
  | FocusRequest
  | HideRequest
  | LevelRequest;
/**
 * What the field holds, as the person typed it; may be empty.
 */
export type Typed = string;
/**
 * From version 4: parts of the field's text drawn highlighted, as the page's composer shows a picked assistant's `@Name`, in UTF-16 code units as a JavaScript string counts them. Only drawn: a highlight takes no tap and sends no event. They come in text order, none empty, none overlapping another, each within the text; the schema cannot say all of that, and an app refuses a call that breaks it as malformed, text and all. While the person types, the app moves each with its text and drops one whose text or edges were typed into (a letter, digit or `_` right after it, anything but whitespace right before it), as the page's composer drops a mention; the page's next `setHighlights` has the last word. A `setText` without highlights, or `hide`, takes them all away.
 */
export type Highlights = {
  start: number;
  end: number;
}[];
/**
 * A result the app resolves a request with, or an event it sends.
 */
export type AppMessage =
  | SetResultMessage
  | SetTextResultMessage
  | SetHighlightsResultMessage
  | FocusResultMessage
  | TextEventMessage
  | SendEventMessage
  | StopEventMessage
  | AudioEventMessage
  | DictationEventMessage
  | MuteEventMessage
  | ChosenEventMessage
  | ToggledEventMessage
  | ChipRemovedEventMessage
  | ChipActionEventMessage
  | NoticeActionEventMessage
  | NoticeDismissedEventMessage
  | HeightEventMessage
  | KeyboardEventMessage;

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
  status?: Text;
  /**
   * From version 6: dictation is capturing. The field gives way to the sound the microphone picks up, drawn as bars that enter at the right and move to the left, as the page's composer draws it: a 2-point bar with a 2-point gap, a new bar every 50 ms with the latest `composerBar.level`, the row sliding smoothly between them, and a row of dots before any sound. The buttons stay where they are. The field's text stays, unseen, and shows again with the next bar without `wave`. Not with `status`.
   */
  wave?: true;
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
  /**
   * Where the page's own composer is, which the bar takes in its stead. The page keeps that box in every layout (centered on an empty chat, at the foot of a conversation) and sends it again when it moves; the bar spans its width with its bottom edge on the box's, and while the keyboard is up it stays above the keyboard. Without it the bar sits at the foot of the page.
   */
  slot?: Box;
}
export interface Field {
  /**
   * Shown while the field is empty; it says why when nothing can be sent (`error`).
   */
  placeholder: Text;
  /**
   * The draft is over a limit: the placeholder and the field's edge take the error colour.
   */
  error?: boolean;
  /**
   * The person cannot type now (a file uploads, a recording runs); the text stays.
   */
  locked?: boolean;
  /**
   * Why it is locked; read by VoiceOver.
   */
  lockedReason?: Text;
}
/**
 * The "+" before the field and its menu, drawn as `systemMenus` draws an attached menu; picks come back as `chosen` and `toggled` with `menu: "add"`.
 */
export interface Add {
  /**
   * What VoiceOver reads for the button.
   */
  label: Text;
  icon?: Icon;
  items: Items;
  /**
   * Shown on the button: how many tools are on.
   */
  count?: number;
  /**
   * A file is being read in: a spinner, and the menu does not open.
   */
  busy?: boolean;
  disabled?: boolean;
}
export interface Chip {
  id: Id;
  label: Text;
  /**
   * A second, smaller text: a recording's length, "Transcribing…", what went wrong.
   */
  detail?: Text;
  icon?: Icon;
  tone?: "error";
  /**
   * Still being worked on (a recording uploading or transcribing): a spinner.
   */
  busy?: boolean;
  /**
   * One button on the chip ("Retry"); a tap sends `chipAction`.
   */
  action?: {
    label: Text;
    spokenLabel?: SpokenLabel;
    disabled?: boolean;
  };
  /**
   * The chip's (x); a tap sends `chipRemoved`.
   */
  remove?: {
    /**
     * What VoiceOver reads for it ("Remove report.pdf", "Allow changes again").
     */
    label: Text;
    disabled?: boolean;
  };
}
export interface Notice {
  id: Id;
  tone: "info" | "warning" | "error";
  text: Text;
  /**
   * A counter after the text ("3 of 12"), not read out each time it changes.
   */
  progress?: Text;
  /**
   * A spinner in place of the tone's mark.
   */
  busy?: boolean;
  /**
   * Buttons at the end of the line; a tap sends `noticeAction`. Each id once in its notice.
   */
  actions?: {
    id: Id;
    label: Text;
    spokenLabel?: SpokenLabel;
  }[];
  /**
   * The notice has an (x), read by VoiceOver with this label; a tap sends `noticeDismissed`.
   */
  dismissLabel?: Text;
}
/**
 * A round button. A tap sends the event its `kind` names: `send` (also while a reply streams, when the page queues the message), `stop`, `audio` (audio mode, or the transcript recording it starts), `dictation` or (from version 2) `mute` (a conversation's microphone off and on), with the state asked for. A button with a `menu` (from version 3) opens that menu instead.
 */
export interface Button {
  kind: "send" | "stop" | "audio" | "dictation" | "mute";
  /**
   * What VoiceOver reads ("Send message", "Stop dictation").
   */
  label: Text;
  icon?: Icon;
  /**
   * `audio` and `dictation`: it runs now, so a tap ends it. `mute`: the microphone is off, so a tap turns it on.
   */
  on?: boolean;
  /**
   * Filled with the accent colour.
   */
  prominent?: boolean;
  /**
   * Starting or finishing: a spinner in place of the icon.
   */
  busy?: boolean;
  disabled?: boolean;
  menu?: ButtonMenu;
}
/**
 * From version 3, on an `audio` button while audio mode is off: the choice a tap asks for first (which audio mode), drawn as `systemMenus` draws an attached menu and opened from the button. Its entries close it (none is `keepOpen`), and a pick comes back as `chosen` with `menu: "audio"`; the button sends no `audio` event then.
 */
export interface ButtonMenu {
  title?: Text;
  items: Items;
}
export interface Colors {
  accent: Color;
  /**
   * An icon on the accent colour.
   */
  onAccent: Color;
  /**
   * From version 4: the fill behind a highlighted part of the field's text. Sent together with `highlightLine`.
   */
  highlight?: Color;
  /**
   * From version 4: the thin line around a highlighted part of the field's text.
   */
  highlightLine?: Color;
}
export interface SetTextRequest {
  method: "composerBar.setText";
  params: SetTextParams;
}
/**
 * Puts text in the field, only when the page changes it itself: after it took a sent message (`""`), a quote, dictation, a shared item, another chat's draft. `draftId` names the draft it belongs to, such as the chat. The caret goes to `selection`, or after the text. From version 4, `highlights` are the parts of the text to highlight; without them none is.
 */
export interface SetTextParams {
  text: Typed;
  draftId: Id;
  selection?: Selection;
  highlights?: Highlights;
}
/**
 * The caret, or the marked part of the text, in UTF-16 code units as a JavaScript string counts them; `end` is not before `start`.
 */
export interface Selection {
  start: number;
  end: number;
}
/**
 * From version 4.
 */
export interface SetHighlightsRequest {
  method: "composerBar.setHighlights";
  params: SetHighlightsParams;
}
/**
 * From version 4: highlights parts of the text the field holds, replacing the highlights before (none takes them all away). Leaves the text and the caret as they are. The app takes them only while the field holds `text` of the draft `draftId`, so highlights sent for text the person has since changed are dropped.
 */
export interface SetHighlightsParams {
  text: Typed;
  draftId: Id;
  highlights: Highlights;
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
/**
 * From version 6. Resolves with null.
 */
export interface LevelRequest {
  method: "composerBar.level";
  params: LevelParams;
}
/**
 * From version 6: how loud the microphone is now, from 0 (silence) to 1, for the bar's `wave`. The page sends it as the level changes, up to about 30 times a second; the bar draws the latest each 50 ms. Ignored while no bar with `wave` is shown.
 */
export interface LevelParams {
  level: number;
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
   * False while no bar is shown; for `setHighlights`, also while the field holds other text or another draft.
   */
  set: boolean;
}
/**
 * From version 4.
 */
export interface SetHighlightsResultMessage {
  result: "composerBar.setHighlights";
  value: SetTextResult;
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
  payload: Empty;
}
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
/**
 * The person tapped the mute button (from version 2): `on` is the mute asked for.
 */
export interface MuteEventMessage {
  event: "composerBar.mute";
  payload: SwitchEvent;
}
export interface ChosenEventMessage {
  event: "composerBar.chosen";
  payload: ChosenEvent;
}
/**
 * An entry closed the "+" menu, or (from version 3) the audio button's.
 */
export interface ChosenEvent {
  menu: "add" | "audio";
  itemId: ItemId;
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
  itemId: ItemId;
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
 * The bar's own height in CSS pixels, which the page keeps its composer's box (the bar's `slot`) at least as tall as. Sent when it changes and after each `set`; 0 once the bar is hidden.
 */
export interface HeightEvent {
  height: number;
}
export interface KeyboardEventMessage {
  event: "composerBar.keyboard";
  payload: KeyboardEvent;
}
/**
 * From version 5: what the keyboard will cover of the page's viewport, in CSS pixels, once the move that starts now ends `duration` seconds later (0 for no move). Sent as the keyboard starts to move while a bar is shown, whichever field has it, and each time a bar is drawn anew. The bar then stands 8 points above the keyboard where that is above its slot.
 */
export interface KeyboardEvent {
  overlap: number;
  duration: number;
}
