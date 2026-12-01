import { describe, expect, it } from "vitest";

import {
  OVER_VOICE_SPEECH_PROBABILITY,
  echoCeiling,
  echoLevel,
  echoLevelStep,
  frameLevelDb,
  overVoiceGate,
  overVoiceListen,
  overVoiceListenStep,
  overVoiceStep,
  resolveOverVoiceMinSpeechMs,
  spokeOn,
  spokeOnStart,
  spokeOnStep,
  type OverVoiceListenStep,
  type OverVoiceStep,
} from "./talkOverVoice";

const FRAME_MS = 32;

/** Runs `frames` probabilities through the gate, one Silero frame each. */
const run = (frames: number[], minSpeechMs = 500): OverVoiceStep[] => {
  let gate = overVoiceGate();
  return frames.map((probability) => {
    const step = overVoiceStep(gate, probability, FRAME_MS, minSpeechMs);
    gate = step.gate;
    return step;
  });
};

const repeat = (probability: number, ms: number) =>
  Array.from({ length: Math.ceil(ms / FRAME_MS) }, () => probability);

describe("talking over the voice", () => {
  it("confirms speech once it lasted the minimum, and lowers the voice before", () => {
    const steps = run(repeat(0.95, 544));
    expect(steps[0]).toMatchObject({ lowered: true, confirmed: false });
    expect(steps.findIndex((step) => step.confirmed)).toBe(15);
    expect(steps.at(-1)?.confirmed).toBe(true);
  });

  it("follows the configured minimum", () => {
    expect(run(repeat(0.95, 224), 200).at(-1)?.confirmed).toBe(true);
    expect(run(repeat(0.95, 544), 1000).some((step) => step.confirmed)).toBe(
      false,
    );
  });

  it("does not confirm a sound that ends before the minimum, and restores the voice", () => {
    // A cough or a short "mhm": 300 ms, then quiet.
    const steps = run([...repeat(0.95, 300), ...repeat(0.05, 300)]);
    expect(steps.some((step) => step.confirmed)).toBe(false);
    expect(steps.at(-1)).toMatchObject({ lowered: false, confirmed: false });
  });

  it("does not add up short sounds separated by pauses", () => {
    const sound = [...repeat(0.95, 250), ...repeat(0.05, 200)];
    const steps = run([...sound, ...sound, ...sound]);
    expect(steps.some((step) => step.confirmed)).toBe(false);
  });

  it("keeps a stretch through a dip between syllables", () => {
    const steps = run([
      ...repeat(0.95, 288),
      ...repeat(0.4, 64),
      ...repeat(0.95, 288),
    ]);
    expect(steps.at(-1)?.confirmed).toBe(true);
  });

  it("never reacts to what the detector is unsure of, such as the voice's own echo", () => {
    const steps = run(repeat(OVER_VOICE_SPEECH_PROBABILITY - 0.01, 3000));
    expect(steps.some((step) => step.lowered || step.confirmed)).toBe(false);
  });
});

describe("the minimum speech over the voice", () => {
  it("keeps values the backend accepts and falls back to 300 ms otherwise", () => {
    expect(resolveOverVoiceMinSpeechMs(200)).toBe(200);
    expect(resolveOverVoiceMinSpeechMs(2000)).toBe(2000);
    expect(resolveOverVoiceMinSpeechMs(undefined)).toBe(300);
    // A malformed local override such as "abc" or "500ms" arrives as NaN.
    expect(resolveOverVoiceMinSpeechMs(Number("500ms"))).toBe(300);
    expect(resolveOverVoiceMinSpeechMs(199)).toBe(300);
    expect(resolveOverVoiceMinSpeechMs(5000)).toBe(300);
  });
});

describe("speech going on once the voice paused", () => {
  const after = (frames: number[]) => {
    let state = spokeOnStart();
    for (const probability of frames)
      state = spokeOnStep(state, probability, FRAME_MS);
    return spokeOn(state);
  };
  // 10 frames = 320 ms: the output's delay and the room's ring.
  const skipped = Array<number>(10).fill(0.95);

  it("is the person when they talk on past the voice's own delay", () => {
    expect(after([...skipped, ...Array<number>(7).fill(0.9)])).toBe(true);
  });

  it("is not when only the moments right after the pause held speech", () => {
    // An echo still sounding while the voice stops, then nothing.
    expect(after([...skipped, ...Array<number>(12).fill(0.1)])).toBe(false);
  });

  it("does not count speech after its window", () => {
    expect(
      after([
        ...skipped,
        ...Array<number>(19).fill(0.1),
        ...Array(10).fill(0.9),
      ]),
    ).toBe(false);
  });

  it("skips the output's own delay too", () => {
    let state = spokeOnStart(200);
    // 13 frames: past the fixed skip, still inside the device's delay.
    for (const probability of Array<number>(13).fill(0.95))
      state = spokeOnStep(state, probability, FRAME_MS);
    expect(state.speechMs).toBe(0);
    expect(spokeOnStart(Number.NaN).skipMs).toBe(300);
  });

  it("is not known before the voice paused", () => {
    expect(spokeOn(null)).toBe(false);
  });
});

describe("the level over the voice", () => {
  it("reads a frame's level, and none from digital silence", () => {
    expect(frameLevelDb(new Float32Array(512))).toBeNull();
    const tone = Float32Array.from({ length: 512 }, (_, at) =>
      Math.sin(at / 3) > 0 ? 0.1 : -0.1,
    );
    expect(frameLevelDb(tone)).toBeCloseTo(-20, 1);
  });

  it("knows the echo's loud moments once it heard a second of it lately", () => {
    const now = 100_000;
    let levels = echoLevel();
    for (let at = 0; at < 29; at += 1)
      levels = echoLevelStep(levels, -50 + (at % 10), now);
    expect(echoCeiling(levels, now)).toBeNull();
    for (let at = 29; at < 40; at += 1)
      levels = echoLevelStep(levels, -50 + (at % 10), now);
    expect(echoCeiling(levels, now)).toBe(-41);
    // A minute on, the volume may be another.
    expect(echoCeiling(levels, now + 60_001)).toBeNull();
    // A room's hush is no echo to check against.
    let hush = echoLevel();
    for (let at = 0; at < 40; at += 1) hush = echoLevelStep(hush, -90, now);
    expect(echoCeiling(hush, now)).toBeNull();
  });
});

describe("listening over the voice with its level", () => {
  /** The voice's delay to the loudspeaker, and the microphone's to the page. */
  const OUTPUT_DELAY_MS = 30;
  const INPUT_DELAY_MS = 30;
  /** As soon as the delays say, the lowering arrives at the microphone. */
  const ARRIVES_MS = OUTPUT_DELAY_MS + INPUT_DELAY_MS;

  type Frame = { probability: number; level: number | null };

  /** Frames through the gate as the recorder runs them, learning the echo. */
  const listenTo = (
    frames: Frame[],
    { minSpeechMs = 300, outputDelayMs = OUTPUT_DELAY_MS } = {},
  ) => {
    let listen = overVoiceListen();
    let heard = echoLevel();
    const steps = frames.map((frame) => {
      const step = overVoiceListenStep(listen, {
        ...frame,
        frameMs: FRAME_MS,
        minSpeechMs,
        ceiling: echoCeiling(heard, 0),
        outputDelayMs,
        inputDelayMs: INPUT_DELAY_MS,
      });
      listen = step.listen;
      for (const level of step.heardEcho)
        heard = echoLevelStep(heard, level, 0);
      return step;
    });
    return { steps, heard: heard.map(([, db]) => db) };
  };

  /** The voice's echo as the microphone hears it, -48 to -42 dBFS. */
  const echo = (ms: number): Frame[] =>
    Array.from({ length: Math.ceil(ms / FRAME_MS) }, (_, at) => ({
      probability: 0.3,
      level: [-48, -45, -42][at % 3],
    }));

  /**
   * The voice's echo sure enough to start a stretch, at `level`, and lowered
   * to 30 % from `arrivesMs` after its first frame, gliding there as a
   * browser's gain does (30 ms).
   */
  const echoStretch = (ms: number, level: number, arrivesMs = ARRIVES_MS) =>
    Array.from({ length: Math.ceil(ms / FRAME_MS) }, (_, at): Frame => {
      const middle = (at - 1) * FRAME_MS + FRAME_MS / 2;
      const gain =
        at === 0 || middle < arrivesMs
          ? 1
          : 0.3 + 0.7 * Math.exp(-(middle - arrivesMs) / 30);
      return { probability: 0.9, level: level + 20 * Math.log10(gain) };
    });

  /** A person's confident speech, frame by frame: lowering does not reach it. */
  const person = (...levels: number[]): Frame[] =>
    levels.map((level) => ({ probability: 0.9, level }));

  const confirmedAt = (steps: OverVoiceListenStep[]) =>
    steps.findIndex((step) => step.confirmed);

  it("ends a stretch whose level follows the lowered voice, glide and all: the echo, and the voice comes back", () => {
    const before = echo(1280);
    const { steps, heard } = listenTo([...before, ...echoStretch(480, -40)]);
    const over = steps.slice(before.length);
    expect(over[0]).toMatchObject({ lowered: true, echo: false });
    // Three frames once the lowering is heard in full (from 124 ms).
    const echoAt = over.findIndex((step) => step.echo);
    expect(echoAt).toBe(7);
    expect(over[echoAt].lowered).toBe(false);
    expect(over.some((step) => step.confirmed)).toBe(false);
    // Until the voice is heard back up, nothing lowers it again.
    expect(over.slice(echoAt, echoAt + 4).some((step) => step.lowered)).toBe(
      false,
    );
    // The stretch at full voice was the echo: its level is learned.
    expect(heard.filter((level) => level === -40)).toHaveLength(2);
  });

  it("keeps in doubt an echo the lowering reached later than the delays say", () => {
    const before = echo(1280);
    const { steps } = listenTo([
      ...before,
      ...echoStretch(480, -42, ARRIVES_MS + 80),
    ]);
    const over = steps.slice(before.length);
    expect(over.some((step) => step.echo)).toBe(false);
    expect(confirmedAt(over)).toBe(9);
    expect(over[9].doubtful).toBe(true);
  });

  it("confirms a person at the echo's own level, whose level holds, beyond doubt", () => {
    const before = echo(1280);
    const { steps } = listenTo([
      ...before,
      ...person(-43, -42, -41, -42, -43, -42, -41, -42, -43, -42, -41, -42),
    ]);
    const over = steps.slice(before.length);
    expect(over.some((step) => step.echo)).toBe(false);
    // As without the check: 300 ms of speech.
    expect(confirmedAt(over)).toBe(9);
    expect(over[9].doubtful).toBe(false);
  });

  it("takes a person far louder than the echo at once: a short word stays theirs as it ends", () => {
    const before = echo(1280);
    // "Stopp" near the phone: loud, then gone while the detector still
    // holds on, the lowered echo all that is left.
    const { steps } = listenTo([
      ...before,
      ...person(-28, -27, -29, -33, -45, -52, -52, -52, -52, -52),
    ]);
    const over = steps.slice(before.length);
    expect(over.some((step) => step.echo)).toBe(false);
    expect(confirmedAt(over)).toBe(9);
    expect(over[9].doubtful).toBe(false);
  });

  it("does not take a knock just before an echo for a loud person", () => {
    const before = [...echo(1280), { probability: 0.3, level: -20 }];
    const { steps } = listenTo([...before, ...echoStretch(480, -42)]);
    const over = steps.slice(before.length);
    expect(over.findIndex((step) => step.echo)).toBe(7);
  });

  it("goes by the gate alone before it has heard the echo", () => {
    const { steps } = listenTo(echoStretch(480, -42));
    expect(steps.some((step) => step.echo)).toBe(false);
    expect(confirmedAt(steps)).toBe(9);
    expect(steps[9].doubtful).toBe(false);
  });

  it("waits for the level before it confirms where the lowering is heard late", () => {
    const before = echo(1280);
    const { steps } = listenTo(
      [...before, ...person(...Array<number>(14).fill(-42))],
      { minSpeechMs: 200, outputDelayMs: 100 },
    );
    const over = steps.slice(before.length);
    // The gate alone would confirm at 224 ms (frame 6); the level is known
    // once 96 ms are heard from 194 ms on.
    expect(confirmedAt(over)).toBe(10);
  });

  it("does not learn the echo from a person's first sounds, nor their speech", () => {
    const { heard } = listenTo([
      ...echo(1280),
      // Their first sounds, before the detector is sure of them.
      { probability: 0.5, level: -35 },
      { probability: 0.6, level: -35 },
      ...person(...Array<number>(12).fill(-35)),
    ]);
    expect(heard).not.toContain(-35);
  });

  it("does not learn the echo from a stretch that ended undecided: a short 'ja'", () => {
    const { heard } = listenTo([
      ...echo(1280),
      ...person(-36, -36, -36),
      ...echo(640),
    ]);
    expect(heard).not.toContain(-36);
  });
});
