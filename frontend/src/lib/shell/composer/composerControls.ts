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
  /** Text or files to send. */
  hasContent: boolean;
  /** The draft can be queued behind the reply that is coming. */
  canQueue: boolean;
  /** The server offers an audio mode; `on` while it runs. */
  audioMode?: { on: boolean };
  /** The server offers a transcript recording, outside audio mode. */
  recording?: { phase: ComposerCapturePhase };
  /** The server offers dictation into the field. */
  dictation?: { phase: ComposerCapturePhase };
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
  const { replyPending, hasContent, audioMode } = state;
  const audioOn = audioMode?.on === true;
  const recording = state.recording?.phase ?? "off";
  const dictation = state.dictation?.phase ?? "off";
  const controls: ComposerControl[] = [];

  if (audioOn && replyPending) controls.push("audioWhileReply");
  if (state.recording && !audioOn && recording !== "off") {
    controls.push("recording");
  }
  if (
    state.dictation &&
    !audioOn &&
    recording === "off" &&
    (dictation === "capturing" || !(hasContent && replyPending))
  ) {
    controls.push("dictation");
  }

  if (replyPending) {
    if (state.canQueue) controls.push("queue");
    controls.push("stop");
    return controls;
  }
  const offersAudio =
    audioMode !== undefined &&
    (audioOn || (!hasContent && recording === "off" && dictation === "off"));
  controls.push(offersAudio ? "audio" : "send");
  return controls;
}
