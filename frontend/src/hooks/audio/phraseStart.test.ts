import { describe, expect, it } from "vitest";

import {
  PHRASE_GAP_MS,
  PHRASE_LEAD_MS,
  RESUME_LOOKBACK_S,
  phraseStart,
  type PlayedPiece,
} from "./phraseStart";

const RATE = 24000;
const samplesIn = (ms: number) => (RATE * ms) / 1000;

/** `ms` of a voice at speaking level, or of the quiet between phrases. */
const voice = (ms: number) =>
  Float32Array.from({ length: samplesIn(ms) }, (_, at) =>
    at % 2 === 0 ? 0.25 : -0.25,
  );
const quiet = (ms: number) => new Float32Array(samplesIn(ms));

/** Pieces played back to back from `startsAt`, as the voice's queue logs them. */
const pieces = (parts: Float32Array[], startsAt = 10): PlayedPiece[] => {
  let at = startsAt;
  return parts.map((samples) => {
    const piece = { samples, sampleRate: RATE, startsAt: at };
    at += samples.length / RATE;
    return piece;
  });
};

describe("where a paused voice goes on", () => {
  it("at the end of the last quiet gap before the pause, keeping a moment of it", () => {
    const played = pieces([voice(400), quiet(200), voice(300), voice(300)]);
    // Paused 100 ms into the last piece.
    expect(phraseStart(played, 10 + 1.0)).toEqual({
      index: 1,
      sample: samplesIn(200 - PHRASE_LEAD_MS),
    });
  });

  it("finds a gap that spans two pieces", () => {
    const played = pieces([
      voice(300),
      quiet(80),
      quiet(80),
      voice(200),
      voice(200),
    ]);
    // Paused 100 ms into the last piece.
    expect(phraseStart(played, 10 + 0.76)).toEqual({
      index: 2,
      sample: samplesIn(80 - PHRASE_LEAD_MS),
    });
  });

  it("goes on where it was when it paused in a gap", () => {
    const played = pieces([voice(300), quiet(500)]);
    // 300 ms into the gap: everything before is quiet enough.
    expect(phraseStart(played, 10 + 0.6)).toEqual({
      index: 1,
      sample: samplesIn(300 - PHRASE_LEAD_MS),
    });
  });

  it("takes no short hush inside a word for a phrase's start", () => {
    const played = pieces([voice(300), quiet(PHRASE_GAP_MS - 20), voice(300)]);
    // No gap long enough: the start of the piece playing.
    expect(phraseStart(played, 10 + 0.4 + 0.2)).toEqual({
      index: 2,
      sample: 0,
    });
  });

  it("looks no further back than 2.5 s", () => {
    const played = pieces([quiet(300), voice(RESUME_LOOKBACK_S * 1000 + 200)]);
    expect(phraseStart(played, 10 + 0.3 + RESUME_LOOKBACK_S + 0.1)).toEqual({
      index: 1,
      sample: 0,
    });
  });

  it("says nothing again when the voice had played out before the pause", () => {
    const played = pieces([voice(300), voice(300)]);
    expect(phraseStart(played, 10 + 0.7)).toEqual({ index: 2, sample: 0 });
  });

  it("starts with the first piece when none had begun", () => {
    expect(phraseStart(pieces([voice(300)]), 9)).toEqual({
      index: 0,
      sample: 0,
    });
    expect(phraseStart([], 9)).toEqual({ index: 0, sample: 0 });
  });
});
