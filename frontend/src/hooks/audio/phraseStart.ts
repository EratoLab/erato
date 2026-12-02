import { removeDcAndRms, slicePcm16 } from "./audio-pcm-codec";

import type { PausedVoice, PcmChunk } from "./pcmPlayback";

/**
 * Where a voice that paused for the user goes on: at the start of the phrase
 * it was in, so that it is heard whole and not from the middle of a word. A
 * phrase starts after a quiet gap in what the voice had played (its audio
 * or real silence between pieces), looked for this far back at most; without
 * one the voice goes on from the start of the piece that was playing.
 */
export const RESUME_LOOKBACK_S = 2.5;
/** Longer than the hush of a consonant inside a word. */
export const PHRASE_GAP_MS = 120;
/** About -34 dBFS: what a voice plays between phrases stays below it. */
export const PHRASE_GAP_LEVEL = 0.02;
/** Kept of the gap before the phrase, so that it does not start abruptly. */
export const PHRASE_LEAD_MS = 40;
const WINDOW_MS = 10;

/** A piece of a voice as its queue played it, or holds it still to play. */
export interface VoicePiece {
  chunk: PcmChunk;
  /** Read only when a pause looks for its phrase. */
  samples: () => Float32Array;
  seconds: number;
  /** When it began to play, on the playback clock; unset until it has. */
  startsAt?: number;
  /** It began the voice from silence, so a phrase starts with it. */
  opensVoice?: boolean;
}

export interface PhraseStart {
  index: number;
  sample: number;
}

interface PauseOptions {
  /**
   * The voice went on after a pause since it last stopped: without a phrase
   * start after that, it goes on from where it paused, or a sound that
   * pauses it again each time it goes on would keep it at the same word.
   */
  resumed?: boolean;
  /** All of the voice's audio has come: after the last of it is silence. */
  ended?: boolean;
  /**
   * Real silence between pieces shorter than this is the clock's rounding or
   * the player's jitter in reporting when a piece began.
   */
  jitterMs?: number;
}

/** Pieces a pause may still look back into, at `now`. */
export const keepRecent = <T extends Pick<VoicePiece, "startsAt" | "seconds">>(
  pieces: T[],
  now: number,
) =>
  pieces.filter(
    (piece) =>
      piece.startsAt === undefined ||
      piece.startsAt + piece.seconds >= now - RESUME_LOOKBACK_S,
  );

/** The page's own clock schedules the pieces: only rounding is left. */
const CLOCK_JITTER_MS = WINDOW_MS;

const quiet = (samples: Float32Array, from: number, to: number) =>
  removeDcAndRms(samples.subarray(from, to)) < PHRASE_GAP_LEVEL;

const windowOf = (piece: VoicePiece) =>
  Math.max(1, Math.round((piece.chunk.sampleRate * WINDOW_MS) / 1000));

/** Real silence before piece `index`, in ms, as far as the times show. */
function silenceBefore(
  pieces: readonly VoicePiece[],
  index: number,
  jitterMs: number,
): number {
  if (index === 0) return pieces[0].opensVoice ? Infinity : 0;
  const start = pieces[index].startsAt;
  const before = pieces[index - 1];
  if (start === undefined || before.startsAt === undefined) return 0;
  const ms = (start - before.startsAt - before.seconds) * 1000;
  return ms >= jitterMs ? ms : 0;
}

/** Quiet from `spot` on, after `silentMs` of real silence there. */
function quietAhead(
  pieces: readonly VoicePiece[],
  spot: PhraseStart,
  silentMs: number,
  { ended, jitterMs }: { ended: boolean; jitterMs: number },
): number {
  let ms = silentMs;
  for (let index = spot.index; index < pieces.length; index += 1) {
    if (index > spot.index) ms += silenceBefore(pieces, index, jitterMs);
    if (ms >= PHRASE_GAP_MS) return ms;
    const piece = pieces[index];
    const samples = piece.samples();
    const window = windowOf(piece);
    const start = index === spot.index ? spot.sample : 0;
    for (let from = start; from < samples.length; from += window) {
      const to = Math.min(samples.length, from + window);
      if (!quiet(samples, from, to)) return ms;
      ms += ((to - from) / piece.chunk.sampleRate) * 1000;
      if (ms >= PHRASE_GAP_MS) return ms;
    }
  }
  // What has not come yet is no quiet, unless nothing more comes.
  return ended ? Infinity : ms;
}

/** Where in `pieces`, in play order, a voice paused at `now` goes on. */
export function phraseStart(
  pieces: readonly VoicePiece[],
  now: number,
  {
    resumed = false,
    ended = false,
    jitterMs = CLOCK_JITTER_MS,
  }: PauseOptions = {},
): PhraseStart {
  let playing = -1;
  for (let at = 0; at < pieces.length; at += 1) {
    const { startsAt } = pieces[at];
    if (startsAt !== undefined && startsAt <= now) playing = at;
  }
  if (playing < 0) return { index: 0, sample: 0 };
  const current = pieces[playing];
  const currentStart = current.startsAt ?? now;
  const offset = Math.round((now - currentStart) * current.chunk.sampleRate);
  const inside = offset < current.samples().length;
  // Paused inside a piece, or in the silence after it.
  const spot = inside
    ? { index: playing, sample: offset }
    : { index: playing + 1, sample: 0 };
  const silentBefore = inside
    ? 0
    : Math.max(0, (now - currentStart - current.seconds) * 1000);
  const next = pieces.at(playing + 1);
  const silentAfter = inside
    ? 0
    : next === undefined
      ? ended
        ? Infinity
        : 0
      : next.startsAt === undefined
        ? 0
        : Math.max(0, (next.startsAt - now) * 1000);
  const fallback = resumed ? spot : { index: spot.index, sample: 0 };

  // The quiet the pause fell in counts with what follows it: a pause early
  // in a gap after a phrase is not taken for one inside it.
  let quietMs = quietAhead(pieces, spot, silentAfter, { ended, jitterMs });
  let scannedMs = 0;
  let leadMs = 0;
  let lead: PhraseStart | null = null;
  let runStart: PhraseStart = spot;
  const found = () => (quietMs >= PHRASE_GAP_MS ? (lead ?? runStart) : null);
  const silence = (ms: number, after: PhraseStart) => {
    quietMs += ms;
    scannedMs += ms;
    // A gap kept before the phrase is the voice's own, never real silence.
    lead ??= after;
  };

  if (silentBefore > 0) silence(silentBefore, spot);
  for (let index = playing; index >= 0; ) {
    const piece = pieces[index];
    const samples = piece.samples();
    const window = windowOf(piece);
    let to = index === playing && inside ? offset : samples.length;
    while (to > 0) {
      if (scannedMs >= RESUME_LOOKBACK_S * 1000) return found() ?? fallback;
      const from = Math.max(0, to - window);
      const ms = ((to - from) / piece.chunk.sampleRate) * 1000;
      scannedMs += ms;
      if (quiet(samples, from, to)) {
        quietMs += ms;
        runStart = { index, sample: from };
        if (lead === null) {
          leadMs += ms;
          if (leadMs >= PHRASE_LEAD_MS) lead = runStart;
        }
      } else {
        const gap = found();
        if (gap) return gap;
        quietMs = 0;
        leadMs = 0;
        lead = null;
      }
      to = from;
    }
    const gapMs = silenceBefore(pieces, index, jitterMs);
    if (gapMs > 0) silence(gapMs, { index, sample: 0 });
    if (gapMs === Infinity) break;
    index -= 1;
  }
  return found() ?? fallback;
}

/**
 * What a voice paused at `now` says again and still has to say, from the
 * start of its phrase; `heardFrom` is the first piece whose end only the
 * player can tell, which is never skipped.
 */
export function replayFromPhrase(
  pieces: readonly VoicePiece[],
  now: number,
  options: PauseOptions & { heardFrom?: number } = {},
): PausedVoice & { from: PhraseStart } {
  const found = phraseStart(pieces, now, options);
  const from =
    options.heardFrom !== undefined && found.index > options.heardFrom
      ? { index: options.heardFrom, sample: 0 }
      : found;
  const again = pieces.slice(from.index);
  const first = again.at(0);
  return {
    // A chunk cut into loses its text: its passage is logged again from
    // where it began, not from the cut.
    chunks: again.map(({ chunk }, at) =>
      at === 0 && from.sample > 0
        ? {
            audio: slicePcm16(chunk.audio, from.sample),
            sampleRate: chunk.sampleRate,
          }
        : chunk,
    ),
    playedAt:
      first?.startsAt !== undefined && first.startsAt <= now
        ? first.startsAt + from.sample / first.chunk.sampleRate
        : null,
    from,
  };
}
