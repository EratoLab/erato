/* eslint-disable lingui/no-unlocalized-strings -- the buttons' names */
/**
 * Where a microphone flow stands: off, starting up (or winding up its
 * session) before audio arrives, capturing, or finishing what it heard.
 */
export type ComposerCapturePhase =
  | "off"
  | "starting"
  | "capturing"
  | "finishing";

/** What decides the round buttons after the composer's field. */
export interface ComposerControlsState {
  /** A reply is on its way (`isPendingResponse`). */
  replyPending: boolean;
  /** There is text or a file to send. */
  hasContent: boolean;
  /** The draft can be queued behind the reply that is coming. */
  canQueue: boolean;
  /** The server offers an audio mode; `on` while it runs. */
  audioMode?: { on: boolean };
  /** The server offers a transcript recording, outside audio mode. */
  recording?: { phase: ComposerCapturePhase };
  /**
   * The recorder dictation and conversational audio mode share: it can
   * still be finishing after audio mode ended, also where dictation is off.
   */
  microphone: ComposerCapturePhase;
  /** The server offers dictation into the field. */
  dictation: boolean;
}

/**
 * One round button, in the order they stand:
 * - `audioWhileReply`: audio mode runs while the reply comes; ends it;
 * - `recording`: a transcript recording runs; stops it;
 * - `dictation`: starts or stops dictation;
 * - `queue`: queues the draft behind the reply;
 * - `stop`: stops the reply;
 * - `audio`: in send's place while there is nothing to send; starts or ends
 *   audio mode;
 * - `send`.
 */
export type ComposerControl =
  | "audioWhileReply"
  | "recording"
  | "dictation"
  | "queue"
  | "stop"
  | "audio"
  | "send";

/**
 * The composer's round buttons. The web composer and a host app's bar both
 * draw these, so neither offers a button the other does not.
 */
export function composerControls(
  state: ComposerControlsState,
): ComposerControl[] {
  const { replyPending, hasContent, audioMode, microphone } = state;
  const audioOn = audioMode?.on === true;
  const recording = state.recording?.phase ?? "off";
  const controls: ComposerControl[] = [];

  if (audioOn && replyPending) controls.push("audioWhileReply");
  if (state.recording && !audioOn && recording !== "off") {
    controls.push("recording");
  }
  // At most two buttons besides Stop (ERMAIN-470): while a reply comes and
  // there is something to send, Send/Queue takes dictation's place, but a
  // live dictation keeps its own stop.
  if (
    state.dictation &&
    !audioOn &&
    recording === "off" &&
    (microphone === "capturing" || !(hasContent && replyPending))
  ) {
    controls.push("dictation");
  }

  if (replyPending) {
    if (state.canQueue) controls.push("queue");
    controls.push("stop");
    return controls;
  }
  // Audio mode starts only from a clean composer with the microphone free;
  // a running one keeps its button, the way out.
  const offersAudio =
    audioMode !== undefined &&
    (audioOn || (!hasContent && recording === "off" && microphone === "off"));
  controls.push(offersAudio ? "audio" : "send");
  return controls;
}
