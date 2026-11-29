import { removeDcAndRms } from "./audio-pcm-codec";

/**
 * Where a voice that paused for the user goes on: at the start of the phrase
 * it was in, so that it is heard whole and not from the middle of a word. A
 * phrase starts after a quiet gap in what the voice had played, looked for
 * this far back at most; without one the voice goes on from the start of the
 * piece that was playing.
 */
export const RESUME_LOOKBACK_S = 2.5;
/** Longer than the hush of a consonant inside a word. */
export const PHRASE_GAP_MS = 120;
/** About -34 dBFS: what a voice plays between phrases stays below it. */
export const PHRASE_GAP_LEVEL = 0.02;
/** Kept of the gap before the phrase, so that it does not start abruptly. */
export const PHRASE_LEAD_MS = 40;
const WINDOW_MS = 10;

export interface PlayedPiece {
  samples: Float32Array;
  sampleRate: number;
  /** When it began to play, in seconds on the playback clock. */
  startsAt: number;
}

export interface PhraseStart {
  /** The piece it goes on in; past the one playing when nothing sounded. */
  index: number;
  sample: number;
}

/** Where in `played`, pieces in play order, a voice paused at `pausedAt` goes on. */
export function phraseStart(
  played: readonly PlayedPiece[],
  pausedAt: number,
): PhraseStart {
  let playing = -1;
  for (let at = 0; at < played.length; at += 1)
    if (played[at].startsAt <= pausedAt) playing = at;
  if (playing < 0) return { index: 0, sample: 0 };
  const current = played[playing];
  const end = Math.round((pausedAt - current.startsAt) * current.sampleRate);
  if (end >= current.samples.length) return { index: playing + 1, sample: 0 };
  const fallback = { index: playing, sample: 0 };
  let scannedMs = 0;
  let quietMs = 0;
  let start: PhraseStart | null = null;
  const found = () => (quietMs >= PHRASE_GAP_MS && start ? start : null);
  for (let index = playing; index >= 0; index -= 1) {
    const { samples, sampleRate } = played[index];
    const window = Math.max(1, Math.round((sampleRate * WINDOW_MS) / 1000));
    for (let to = index === playing ? end : samples.length; to > 0; ) {
      if (scannedMs >= RESUME_LOOKBACK_S * 1000) return found() ?? fallback;
      const from = Math.max(0, to - window);
      const ms = ((to - from) / sampleRate) * 1000;
      scannedMs += ms;
      if (removeDcAndRms(samples.subarray(from, to)) < PHRASE_GAP_LEVEL) {
        quietMs += ms;
        if (start === null && quietMs >= PHRASE_LEAD_MS)
          start = { index, sample: from };
      } else {
        const gap = found();
        if (gap) return gap;
        quietMs = 0;
        start = null;
      }
      to = from;
    }
  }
  return found() ?? fallback;
}
