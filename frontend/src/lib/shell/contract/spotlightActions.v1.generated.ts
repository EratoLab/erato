/* Generated from spotlightActions.v1.schema.json by `pnpm shell:types`. Do not edit. */

import type { Id } from "./shapes.v1.generated";
import type { UnsupportedPaths } from "./systemMenus.v1.generated";

/**
 * What the page sends to a host app that offers `spotlightActions: 1`, and what the app sends back. The page says which actions the person may start from the phone's search and shortcuts without opening the app first (on iOS Spotlight, Siri and Shortcuts), by what the connected server has switched on; the app offers them there and tells the page which one the person chose, for the page to act on. Besides these, every app offers `newChat`, which needs nothing from the server. What is set lasts until the page sets again, clears, or an organization wipes the app; it is the connected server's, so it stays while another page shows. A document is either a request from the page or a message from the app.
 */
export type SpotlightActions1 = Request | AppMessage;
/**
 * A call the page makes with `request(method, params)`.
 */
export type Request = SetRequest | ClearRequest | TakeRequest;
/**
 * A result the app resolves a request with, or an event it sends.
 */
export type AppMessage =
  | SetResultMessage
  | TakeResultMessage
  | ChosenEventMessage;
export type SetResult =
  | {
      set: true;
    }
  | {
      set: false;
      unsupported?: UnsupportedPaths;
    };

/**
 * The actions the person may start now, whole: the ones set before go.
 */
export interface SetRequest {
  method: "spotlightActions.set";
  params: SetParams;
}
export interface SetParams {
  /**
   * In the order the app shows them, after New chat; ids unique.
   */
  actions: Action[];
}
/**
 * One thing the person may start. The ids the page uses for what a server may switch on: `voice` (start a conversation), `dictate`, `transcribe`.
 */
export interface Action {
  /**
   * The page's own; it comes back in `chosen` and `take`.
   */
  id: Id;
  /**
   * What the action does, in the person's language; Siri and Shortcuts say it as "<title> in <app name>".
   */
  title: string;
  /**
   * A line under the title, in the person's language.
   */
  subtitle?: string;
}
/**
 * Nothing is offered but `newChat`. Sent when the person signs out. Resolves with null.
 */
export interface ClearRequest {
  method: "spotlightActions.clear";
}
/**
 * The action the person chose before the page could listen (the app started from the choice), once. The page's first `take` also says it listens: from then on a choice is a `chosen` event. A held choice waits through other pages showing and across the app's start, for at most ten minutes.
 */
export interface TakeRequest {
  method: "spotlightActions.take";
}
export interface SetResultMessage {
  result: "spotlightActions.set";
  value: SetResult;
}
export interface TakeResultMessage {
  result: "spotlightActions.take";
  value: TakeResult;
}
export interface TakeResult {
  /**
   * The held choice's id, or null when none waits.
   */
  id: Id | null;
}
/**
 * The person chose an action. The app does not check that it is still on: the page does, and does nothing for an id it does not know.
 */
export interface ChosenEventMessage {
  event: "spotlightActions.chosen";
  payload: Chosen;
}
export interface Chosen {
  id: Id;
}
