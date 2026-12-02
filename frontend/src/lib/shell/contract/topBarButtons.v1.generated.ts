/* Generated from topBarButtons.v1.schema.json by `pnpm shell:types`. Do not edit. */

import type { Box, Color, SetResult } from "./shapes.v1.generated";
import type { Icon, Text } from "./systemMenus.v1.generated";

/**
 * What the page sends to a host app that offers `topBarButtons: 1`, and what the app sends back. A host draws the round buttons that float over the top of the page (the side panel's, a chat's Share) as the system's own glass buttons, each over the page's own button, which keeps its place unseen; what a tap does stays the page's. The page shows its own buttons when the capability is missing or the app answers `unsupported`, and hides the app's while it shows something over itself (a dialog, a sheet), which the app's would float on. The buttons last until `hide` or until another page starts to show. A document is either a request from the page or a message from the app.
 */
export type TopBarButtons1 = Request | AppMessage;
/**
 * A call the page makes with `request(method, params)`.
 */
export type Request = SetRequest | HideRequest;
/**
 * What a button is for, which the app draws the system's symbol for where the page sent no icon: the side panel's button, or a chat's Share. Each kind is drawn at most once.
 */
export type Kind = "panel" | "share";
/**
 * A result the app resolves a request with, or an event it sends.
 */
export type AppMessage = SetResultMessage | TappedEventMessage;

export interface SetRequest {
  method: "topBarButtons.set";
  params: Buttons;
}
/**
 * Every button the app draws. Each `set` replaces the one before; the app changes only what differs.
 */
export interface Buttons {
  /**
   * Each kind once.
   */
  buttons: Button[];
  colors: Colors;
}
export interface Button {
  kind: Kind;
  /**
   * What a screen reader says for the button.
   */
  label: Text;
  icon?: Icon;
  /**
   * The page's own button, unseen while the app draws this one: the app draws it in this box, in whole CSS pixels of the viewport. The page sends it again when it moves.
   */
  box: Box;
  /**
   * A count on the button (chats that need the person), in the accent colour; the label says it too.
   */
  badge?: number;
  /**
   * The button drawn in the accent colour: what it controls is on (a chat's shared link is live). Sent only when on.
   */
  active?: boolean;
}
export interface Colors {
  accent: Color;
  /**
   * What is drawn on the accent colour: a badge's number, an active button's icon.
   */
  onAccent: Color;
}
/**
 * The buttons go and the page's own show again. Resolves with null.
 */
export interface HideRequest {
  method: "topBarButtons.hide";
}
export interface SetResultMessage {
  result: "topBarButtons.set";
  value: SetResult;
}
export interface TappedEventMessage {
  event: "topBarButtons.tapped";
  payload: TappedEvent;
}
/**
 * The person tapped a button; the page does what its own button does.
 */
export interface TappedEvent {
  kind: Kind;
}
