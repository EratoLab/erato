import { describe, expect, it } from "vitest";

import { pcm16 } from "@/test/pcm16";

import {
  PHRASE_GAP_MS,
  PHRASE_LEAD_MS,
  RESUME_LOOKBACK_S,
  keepRecent,
  phraseStart,
  replayFromPhrase,
  type VoicePiece,
} from "./phraseStart";

const RATE = 24000;
const samplesIn = (ms: number) => (RATE * ms) / 1000;

/** `ms` of a voice at speaking level, or of the quiet between phrases. */
const voice = (ms: number) =>
  Float32Array.from({ length: samplesIn(ms) }, (_, at) =>
    at % 2 === 0 ? 0.25 : -0.25,
  );
const quiet = (ms: number) => new Float32Array(samplesIn(ms));

const piece = (samples: Float32Array, startsAt?: number): VoicePiece => ({
  chunk: {
    audio: pcm16(Array.from(samples, (value) => Math.round(value * 32767))),
    sampleRate: RATE,
  },
  samples: () => samples,
  seconds: samples.length / RATE,
  startsAt,
});

/**
 * Pieces played back to back from `startsAt`, as the voice's queue logs them;
 * a number between them is real silence of that many ms.
 */
const pieces = (
  parts: (Float32Array | number)[],
  { startsAt = 10, opensVoice = false } = {},
): VoicePiece[] => {
  let at = startsAt;
  const played: VoicePiece[] = [];
  for (const part of parts) {
    if (typeof part === "number") {
      at += part / 1000;
      continue;
    }
    played.push(piece(part, at));
    at += part.length / RATE;
  }
  if (opensVoice && played[0]) played[0].opensVoice = true;
  return played;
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

  it("paused at the start of a gap after a phrase, does not say that phrase again", () => {
    const played = pieces([voice(300), quiet(80), quiet(150), voice(300)]);
    // 20 ms into the gap: the quiet after the pause makes it a gap too.
    expect(phraseStart(played, 10 + 0.32)).toEqual({ index: 1, sample: 0 });
    // 60 ms in: the 40 ms before the pause are kept.
    expect(phraseStart(played, 10 + 0.36)).toEqual({
      index: 1,
      sample: samplesIn(20),
    });
  });

  it("counts real silence between pieces as a gap, and goes on with the piece after it", () => {
    const played = pieces([voice(300), 200, voice(300), voice(300)]);
    expect(phraseStart(played, 10 + 0.5 + 0.4)).toEqual({
      index: 1,
      sample: 0,
    });
    // A short stall of the stream inside a word is no phrase start.
    const stalled = pieces([voice(300), 50, voice(300), voice(300)]);
    expect(phraseStart(stalled, 10 + 0.65 + 0.1)).toEqual({
      index: 2,
      sample: 0,
    });
  });

  it("does not take the end of the audio come so far for quiet, unless no more comes", () => {
    // A dip inside a word, at the very end of what the stream has sent.
    const dip = Float32Array.from([...voice(200), ...quiet(30)]);
    const played = pieces([voice(400), quiet(200), voice(300), dip]);
    const at = 10 + 0.9 + 0.22;
    expect(phraseStart(played, at)).toEqual({
      index: 1,
      sample: samplesIn(200 - PHRASE_LEAD_MS),
    });
    // The reply ended there: it had said all of it.
    expect(phraseStart(played, at, { ended: true })).toEqual({
      index: 3,
      sample: samplesIn(200),
    });
  });

  it("takes no jitter in a player's reported times for real silence", () => {
    // A 110 ms dip inside a word, the next piece reported 12 ms late.
    const played = pieces([voice(300), quiet(110), 12, voice(300)]);
    expect(phraseStart(played, 10 + 0.422 + 0.1, { jitterMs: 30 })).toEqual({
      index: 2,
      sample: 0,
    });
  });

  it("takes the start of a reply that began from silence for a phrase start", () => {
    const played = pieces([voice(300), voice(300)], { opensVoice: true });
    expect(phraseStart(played, 10 + 0.4)).toEqual({ index: 0, sample: 0 });
  });

  it("takes no short hush inside a word for a phrase's start", () => {
    const played = pieces([voice(300), quiet(PHRASE_GAP_MS - 20), voice(300)]);
    // No gap long enough: the start of the piece playing.
    expect(phraseStart(played, 10 + 0.4 + 0.2)).toEqual({
      index: 2,
      sample: 0,
    });
  });

  it("goes on from where it was when it went on after a pause and passed no phrase start since", () => {
    const played = pieces([quiet(40), voice(300)]);
    expect(phraseStart(played, 10 + 0.04 + 0.1, { resumed: true })).toEqual({
      index: 1,
      sample: samplesIn(100),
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

describe("what a paused voice says again", () => {
  it("cuts the first chunk at the phrase start, and drops its text", () => {
    const played = pieces([voice(400), quiet(200), voice(300)]);
    played[1].chunk = { ...played[1].chunk, text: "Zweiter Satz." };
    const paused = replayFromPhrase(played, 10 + 0.7);
    expect(paused.chunks).toHaveLength(2);
    expect(paused.chunks[0].text).toBeUndefined();
    expect(paused.playedAt).toBeCloseTo(10 + 0.4 + 0.16, 6);
  });

  it("never skips a piece only the player can tell was heard to its end", () => {
    const played = pieces([voice(300)]);
    const waiting = { ...piece(voice(300)), startsAt: undefined };
    // By the clock the first piece is over; the player has not said so.
    const paused = replayFromPhrase([...played, waiting], 10 + 0.31, {
      heardFrom: 0,
    });
    expect(paused.from).toEqual({ index: 0, sample: 0 });
    expect(paused.chunks).toHaveLength(2);
  });

  it("keeps what ended no longer than 2.5 s ago, and what has not begun", () => {
    const old = { startsAt: 1, seconds: 1 };
    const recent = { startsAt: 4, seconds: 1 };
    const coming = { seconds: 1 };
    expect(keepRecent([old, recent, coming], 6)).toEqual([recent, coming]);
  });
});
