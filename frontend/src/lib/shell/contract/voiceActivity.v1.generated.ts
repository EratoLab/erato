/* Generated from voiceActivity.v1.schema.json by `pnpm shell:types`. Do not edit. */

import type { Empty, Picture } from "./shapes.v1.generated";
import type { UnsupportedPaths } from "./systemMenus.v1.generated";

/**
 * What the page sends to a host app that offers `voiceActivity: 1`, and what the app sends back. While a spoken conversation runs, the app shows it where the system shows ongoing activities (on iOS a Live Activity: the Lock Screen, the Dynamic Island): a picture, a name, the time since it started, a short state word, and buttons to mute and to end it. The page keeps the conversation; the app shows what the page says and passes the buttons' taps back, for the page to act on and describe again, also while the page is not on screen. The page sends one request at a time, each after the answer to the one before. The activity lasts until `end` or until another page starts to show. A document is either a request from the page or a message from the app.
 */
export type VoiceActivity1 = Request | AppMessage;
/**
 * A call the page makes with `request(method, params)`.
 */
export type Request = StartRequest | UpdateRequest | EndRequest;
/**
 * Plain text in the person's language, short: the app holds it in little room.
 */
export type ShortText = string;
/**
 * A result the app resolves a request with, or an event it sends.
 */
export type AppMessage =
  | StartResultMessage
  | MuteEventMessage
  | UnmuteEventMessage
  | EndEventMessage;
export type StartResult =
  | {
      started: true;
    }
  | {
      started: false;
      unsupported?: UnsupportedPaths;
    };

/**
 * A conversation started. Called while the page is on screen, where the system lets an activity start; one already shown is replaced.
 */
export interface StartRequest {
  method: "voiceActivity.start";
  params: Activity;
}
/**
 * The running conversation, as the app shows it.
 */
export interface Activity {
  /**
   * Who the person talks to: the assistant's or the organisation's name, as the page shows it.
   */
  name: string;
  /**
   * The organisation's picture for the assistant (its avatar, else its logo on a square). Without it the app shows a neutral one.
   */
  picture?: Picture;
  /**
   * When the conversation started, in milliseconds since 1970 (`Date.now()`); the app counts the time from it.
   */
  startedAt: number;
  status: Status;
  /**
   * What a screen reader says for each button.
   */
  labels: {
    mute: ShortText;
    unmute: ShortText;
    end: ShortText;
  };
}
export interface Status {
  /**
   * A short word for what happens now ("Listening", "Speaking", "Thinking"), shown under the time.
   */
  state: string;
  /**
   * The microphone is off while the conversation runs: the mute button shows a crossed-out microphone, and a tap on it unmutes.
   */
  muted: boolean;
}
/**
 * What changed while it runs, whole: the state word and whether the microphone is muted. Resolves with null; without a shown activity it changes nothing.
 */
export interface UpdateRequest {
  method: "voiceActivity.update";
  params: Status;
}
/**
 * The conversation ended: the activity goes at once. Resolves with null.
 */
export interface EndRequest {
  method: "voiceActivity.end";
}
export interface StartResultMessage {
  result: "voiceActivity.start";
  value: StartResult;
}
export interface MuteEventMessage {
  event: "voiceActivity.mute";
  payload: Empty;
}
export interface UnmuteEventMessage {
  event: "voiceActivity.unmute";
  payload: Empty;
}
export interface EndEventMessage {
  event: "voiceActivity.end";
  payload: Empty;
}
