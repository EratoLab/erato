/* Generated from selectionActions.v1.schema.json by `pnpm shell:types`. Do not edit. */

import type { SetResult } from "./shapes.v1.generated";
import type { Icon, ItemId, Text } from "./systemMenus.v1.generated";

/**
 * What the page sends to a host app that offers `selectionActions: 1`, and what the app sends back. While the person has marked text the page can act on (a passage of a finished answer), the app puts the page's actions first in the system's own menu for marked text (on iOS the edit menu, before Copy) and says which one was tapped; the page then acts on the text it still has marked. The page sends `set` once the marking has come to rest and `hide` as soon as it changes or goes; the app shows the actions only for text marked in the page, not in its own fields. The page shows its own toolbar when the capability is missing or the app answers `unsupported`. The actions last until `hide` or until another page starts to show. A document is either a request from the page or a message from the app.
 */
export type SelectionActions1 = Request | AppMessage;
/**
 * A call the page makes with `request(method, params)`.
 */
export type Request = SetRequest | HideRequest;
/**
 * A result the app resolves a request with, or an event it sends.
 */
export type AppMessage = SetResultMessage | ChosenEventMessage;

export interface SetRequest {
  method: "selectionActions.set";
  params: Actions;
}
/**
 * The actions for the text marked now, in their order; each `set` replaces the one before, also in a menu that is open.
 */
export interface Actions {
  actions: Action[];
}
export interface Action {
  /**
   * Once among the actions.
   */
  id: ItemId;
  /**
   * What the entry says, and what VoiceOver reads.
   */
  label: Text;
  icon?: Icon;
  /**
   * Shown but not to be tapped (the marked passage is too long to explain). Sent only when true.
   */
  disabled?: boolean;
}
/**
 * The actions go from the menu, also from one that is open. Resolves with null.
 */
export interface HideRequest {
  method: "selectionActions.hide";
}
export interface SetResultMessage {
  result: "selectionActions.set";
  value: SetResult;
}
export interface ChosenEventMessage {
  event: "selectionActions.chosen";
  payload: ChosenEvent;
}
/**
 * The person tapped an action; the page does it with the text it has marked.
 */
export interface ChosenEvent {
  id: ItemId;
}
