import { SPEECH_FRAME_PROBABILITY } from "./audioTuning";

/**
 * Whether the user is talking over the voice, read off the speech
 * probability the voice detector gives every frame. The voice's own sound
 * from the speakers, a cough or a short "mhm" must not stop it, so speech
 * over the voice counts only when the detector is far more certain than for
 * an ordinary turn, for at least `minSpeechMs` in one stretch.
 *
 * The voice pauses as soon as such a stretch has begun, as a person stops
 * for someone who starts to speak; a sound that ends early costs a moment
 * of silence, and the voice goes on from the start of its phrase.
 */

/** Far above the detector's own start threshold (0.3 for Silero v5). */
export const OVER_VOICE_SPEECH_PROBABILITY = 0.75;
/** A dip this short between syllables keeps the stretch going. */
export const OVER_VOICE_MAX_DIP_MS = 100;
/**
 * Confident speech without a dip that pauses the voice: two Silero frames.
 * One alone is often the voice's own echo.
 */
export const OVER_VOICE_PAUSE_MS = 64;
export const DEFAULT_OVER_VOICE_MIN_SPEECH_MS = 300;
// Same range the backend accepts; anything else falls back to the default.
const MIN_OVER_VOICE_SPEECH_MS = 200;
const MAX_OVER_VOICE_SPEECH_MS = 2000;

export function resolveOverVoiceMinSpeechMs(value: number | undefined): number {
  return typeof value === "number" &&
    Number.isFinite(value) &&
    value >= MIN_OVER_VOICE_SPEECH_MS &&
    value <= MAX_OVER_VOICE_SPEECH_MS
    ? value
    : DEFAULT_OVER_VOICE_MIN_SPEECH_MS;
}

export interface OverVoiceGate {
  /** Confident speech in the current stretch. */
  speechMs: number;
  /** Frames below the threshold since the stretch last had speech. */
  dipMs: number;
  /** Confident speech since the last dip. */
  runMs: number;
  /** The stretch has paused the voice. */
  paused: boolean;
}

export const overVoiceGate = (): OverVoiceGate => ({
  speechMs: 0,
  dipMs: 0,
  runMs: 0,
  paused: false,
});

export interface OverVoiceStep {
  gate: OverVoiceGate;
  /** Speech may be starting: the voice is silent while the stretch lasts. */
  paused: boolean;
  /** Speech lasted long enough: it is a turn, not only a sound. */
  confirmed: boolean;
}

export function overVoiceStep(
  gate: OverVoiceGate,
  probability: number,
  frameMs: number,
  minSpeechMs: number = DEFAULT_OVER_VOICE_MIN_SPEECH_MS,
): OverVoiceStep {
  let next: OverVoiceGate;
  if (probability >= OVER_VOICE_SPEECH_PROBABILITY) {
    const runMs = gate.runMs + frameMs;
    next = {
      speechMs: gate.speechMs + frameMs,
      dipMs: 0,
      runMs,
      paused: gate.paused || runMs >= OVER_VOICE_PAUSE_MS,
    };
  } else if (
    gate.speechMs > 0 &&
    gate.dipMs + frameMs <= OVER_VOICE_MAX_DIP_MS
  ) {
    next = { ...gate, dipMs: gate.dipMs + frameMs, runMs: 0 };
  } else {
    next = overVoiceGate();
  }
  return {
    gate: next,
    paused: next.paused,
    confirmed: next.speechMs >= minSpeechMs,
  };
}

/**
 * Whether the user's speech went on once the voice had paused for it. The
 * voice's echo ends with the voice, after the output's own delay and the
 * room's ring, which are skipped; a person who cut in keeps talking.
 */
export const SPOKE_ON_SKIP_MS = 300;
export const SPOKE_ON_WINDOW_MS = 600;
export const SPOKE_ON_SPEECH_MS = 200;

export interface SpokeOn {
  /** Skipped after the pause: the room's ring and the output's delay. */
  skipMs: number;
  /** Since the voice paused. */
  sinceMs: number;
  /** Speech in the window after the skipped start. */
  speechMs: number;
  /** All speech since the stretch that paused the voice began. */
  heardMs: number;
}

/**
 * `outputDelayMs`: how late the device plays what the page sends it.
 * `heardMs`: the stretch's speech before the voice paused.
 */
export const spokeOnStart = (outputDelayMs = 0, heardMs = 0): SpokeOn => ({
  skipMs:
    SPOKE_ON_SKIP_MS +
    (Number.isFinite(outputDelayMs) ? Math.max(0, outputDelayMs) : 0),
  sinceMs: 0,
  speechMs: 0,
  heardMs,
});

export function spokeOnStep(
  state: SpokeOn,
  probability: number,
  frameMs: number,
): SpokeOn {
  const sinceMs = state.sinceMs + frameMs;
  const inWindow =
    sinceMs > state.skipMs && sinceMs <= state.skipMs + SPOKE_ON_WINDOW_MS;
  return {
    ...state,
    sinceMs,
    speechMs:
      inWindow && probability >= OVER_VOICE_SPEECH_PROBABILITY
        ? state.speechMs + frameMs
        : state.speechMs,
    heardMs:
      probability >= SPEECH_FRAME_PROBABILITY
        ? state.heardMs + frameMs
        : state.heardMs,
  };
}

export const spokeOn = (state: SpokeOn | null): boolean =>
  state !== null && state.speechMs >= SPOKE_ON_SPEECH_MS;
