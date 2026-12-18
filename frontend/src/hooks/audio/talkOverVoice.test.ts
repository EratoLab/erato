import { describe, expect, it } from "vitest";

import bursts from "./fixtures/overVoiceBursts.json";
import {
  OVER_VOICE_BURST_MS,
  OVER_VOICE_PAUSE_MS,
  OVER_VOICE_SPEECH_PROBABILITY,
  overVoiceGate,
  overVoiceStep,
  resolveOverVoiceMinSpeechMs,
  spokeOn,
  spokeOnStart,
  spokeOnStep,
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
  it("pauses the voice after two sure frames in a row, and confirms speech once it lasted the minimum", () => {
    expect(OVER_VOICE_PAUSE_MS).toBe(2 * FRAME_MS);
    const steps = run(repeat(0.95, 544));
    expect(steps[0]).toMatchObject({ paused: false, confirmed: false });
    expect(steps[1]).toMatchObject({ paused: true, confirmed: false });
    expect(steps.findIndex((step) => step.confirmed)).toBe(15);
    expect(steps.at(-1)).toMatchObject({ paused: true, confirmed: true });
  });

  it("does not pause the voice for one sure frame alone, such as a blip of its echo", () => {
    const steps = run([0.95, 0.4, 0.95, ...repeat(0.05, 300)]);
    expect(steps.some((step) => step.paused)).toBe(false);
  });

  it("keeps the voice paused through a dip between syllables", () => {
    const steps = run([...repeat(0.95, 96), ...repeat(0.4, 64)]);
    expect(steps.at(-1)?.paused).toBe(true);
  });

  it("follows the configured minimum", () => {
    expect(run(repeat(0.95, 224), 200).at(-1)?.confirmed).toBe(true);
    expect(run(repeat(0.95, 544), 1000).some((step) => step.confirmed)).toBe(
      false,
    );
  });

  it("does not confirm a sound that ends before the minimum, and lets the voice go on once it has", () => {
    // A cough or a short "mhm": 300 ms, then quiet.
    const steps = run([...repeat(0.95, 300), ...repeat(0.05, 300)]);
    expect(steps.some((step) => step.confirmed)).toBe(false);
    // A dip longer than 100 ms ends the stretch: the fourth quiet frame.
    const quiet = steps.findIndex((_, at) => at >= 10 && !steps[at].paused);
    expect(quiet).toBe(10 + 3);
    expect(steps.at(-1)).toMatchObject({ paused: false, confirmed: false });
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
    expect(steps.some((step) => step.paused || step.confirmed)).toBe(false);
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

describe("a word too short to confirm over the voice", () => {
  it("is released for its words once it ends, after pausing the voice", () => {
    // 160 ms of speech, then quiet: as a short "Stopp" comes through.
    const steps = run([...repeat(0.95, 160), ...repeat(0.05, 200)], 300);
    expect(steps.some((step) => step.confirmed)).toBe(false);
    const ended = steps.findIndex((step) => step.burstMs > 0);
    // Five frames of speech (0-4); the stretch ends once the dip outlasts
    // 100 ms, at its fourth quiet frame.
    expect(ended).toBe(8);
    expect(steps[ended].burstMs).toBe(160 + 128);
    expect(steps.filter((step) => step.burstMs > 0)).toHaveLength(1);
  });

  it("is not a sound too short to pause the voice, nor one under the word's length", () => {
    expect(
      run([...repeat(0.95, 32), ...repeat(0.05, 300)], 300).some(
        (step) => step.burstMs > 0,
      ),
    ).toBe(false);
    expect(
      run(
        [...repeat(0.95, OVER_VOICE_BURST_MS - FRAME_MS), ...repeat(0.05, 300)],
        300,
      ).some((step) => step.burstMs > 0),
    ).toBe(false);
  });

  it("is not speech that was confirmed", () => {
    expect(
      run([...repeat(0.95, 352), ...repeat(0.05, 300)], 300).some(
        (step) => step.burstMs > 0,
      ),
    ).toBe(false);
  });

  /**
   * The level-person2 run (test iPhone 15, full volume): the microphone's
   * level per frame around each time the gate paused the voice. It logged
   * levels, not the detector's scores, so a level stands for a score here:
   * speech the detector is sure of at -35 dBFS and louder, unsure down to
   * -45, quiet below.
   */
  const scores = (levels: number[]) =>
    levels.map((db) => (db >= -35 ? 0.9 : db >= -45 ? 0.5 : 0.05));

  it.each(
    bursts.traces.map((trace) => [trace.at, trace.what, trace.levels] as const),
  )(
    "at %s on the phone (%s): a word for its words, or a confirmed turn",
    (_at, what, levels) => {
      const steps = run(scores(levels), 300);
      expect(steps.some((step) => step.paused)).toBe(true);
      if (what === "sentence") {
        expect(steps.some((step) => step.confirmed)).toBe(true);
      } else {
        // Echo and "Stopp" alike: too short to confirm, released for words.
        expect(steps.some((step) => step.confirmed)).toBe(false);
        expect(steps.some((step) => step.burstMs > 0)).toBe(true);
      }
    },
  );
});
