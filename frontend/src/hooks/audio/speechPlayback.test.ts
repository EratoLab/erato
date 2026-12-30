import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DEFAULT_GIVING_WAY_TIMES } from "@/hooks/audio/givingWay";
import {
  emitHostShellEvent,
  installHostShell,
  removeHostShell,
  shellAnswers,
} from "@/test/hostShellStub";
import { pcm16 } from "@/test/pcm16";

const starts: number[] = [];
const stops = vi.fn();
const ended: (() => void)[] = [];
/** The sample count of each buffer made: what each chunk played holds. */
const buffers: number[] = [];
class MockAudioContext {
  state = "running";
  currentTime = 1;
  destination = {};
  resume = vi.fn(async () => {});
  // Each test chunk stands for half a second of speech: enough to start a
  // voice from silence at once (the start buffer is 400 ms).
  createBuffer(_channels: number, length: number, rate: number) {
    buffers.push(length);
    const samples = new Float32Array(length);
    return {
      duration: Math.max(length / rate, 0.5),
      getChannelData: () => samples,
    };
  }
  createGain() {
    return {
      context: this,
      gain: {
        value: 1,
        setValueAtTime: vi.fn(),
        linearRampToValueAtTime: vi.fn(),
        cancelScheduledValues: vi.fn(),
      },
      connect: vi.fn(),
    };
  }
  createBufferSource() {
    const source = {
      connect: vi.fn(),
      disconnect: vi.fn(),
      stop: stops,
      start: (time: number) => starts.push(time),
      buffer: null,
      onended: null as (() => void) | null,
    };
    ended.push(() => source.onended?.());
    return source;
  }
}
beforeEach(() => {
  vi.resetModules();
  starts.length = 0;
  ended.length = 0;
  buffers.length = 0;
  stops.mockClear();
  vi.stubGlobal("AudioContext", MockAudioContext);
  const storage = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: vi.fn((key: string) => storage.get(key) ?? null),
    setItem: vi.fn((key: string, value: string) => storage.set(key, value)),
  });
});
describe("speech playback", () => {
  it("defaults to enabled without starting playback outside audio mode", async () => {
    const p = await import("./speechPlayback");
    expect(p.useSpeechPlayback.getState().enabled).toBe(true);
    p.beginSpeechResponse();
    p.playSpeechChunk("m1", 0, "AQIDBA==", 24000);
    expect(starts).toHaveLength(0);
  });

  it("follows the user's settings and keeps nothing in the browser", async () => {
    const p = await import("./speechPlayback");
    expect(p.useSpeechPlayback.getState().cards).toBe(true);
    p.applySpokenSettings({ replies: false, cards: false });
    expect(p.useSpeechPlayback.getState()).toMatchObject({
      enabled: false,
      cards: false,
    });
    expect(localStorage.setItem).not.toHaveBeenCalled();
    p.applySpokenSettings({ replies: true });
    expect(p.useSpeechPlayback.getState()).toMatchObject({
      enabled: true,
      cards: false,
    });
  });

  it("drops a playback notice when replies are turned off", async () => {
    const p = await import("./speechPlayback");
    p.useSpeechPlayback.setState({ blocked: true, failed: true });
    p.applySpokenSettings({ replies: false });
    expect(p.useSpeechPlayback.getState()).toMatchObject({
      blocked: false,
      failed: false,
    });
  });

  it("silences the voice when replies are turned off", async () => {
    const p = await import("./speechPlayback");
    p.useSpeechPlayback.setState({ conversational: true });
    await p.unlockSpeechPlayback();
    p.beginSpeechResponse();
    p.playSpeechChunk("m1", 0, "AQIDBA==", 24000);
    expect(p.useSpeechPlayback.getState().playing).toBe(true);
    p.applySpokenSettings({ replies: false });
    expect(p.useSpeechPlayback.getState().playing).toBe(false);
    expect(stops).toHaveBeenCalled();
  });

  it("supports playback when localStorage is unavailable", async () => {
    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw new Error("Storage unavailable");
      },
      setItem: () => {
        throw new Error("Storage unavailable");
      },
    });
    const p = await import("./speechPlayback");
    expect(p.useSpeechPlayback.getState().enabled).toBe(true);
    p.useSpeechPlayback.setState({ conversational: true });
    await p.unlockSpeechPlayback();
    p.beginSpeechResponse();
    p.playSpeechChunk("m1", 0, "AQIDBA==", 24000);
    expect(starts).toHaveLength(1);
  });

  it("queues PCM in order and deduplicates replayed events", async () => {
    const p = await import("./speechPlayback");
    p.useSpeechPlayback.setState({ conversational: true });
    await p.unlockSpeechPlayback();
    p.beginSpeechResponse();
    p.playSpeechChunk("m1", 0, "AQIDBA==", 24000);
    p.playSpeechChunk("m1", 0, "AQIDBA==", 24000);
    p.playSpeechChunk("m1", 1, "AQIDBA==", 24000);
    expect(starts).toHaveLength(2);
    expect(starts[1]).toBeGreaterThan(starts[0]);
    expect(p.useSpeechPlayback.getState().playing).toBe(true);
  });
  it("plays a continuation of the same message in full, though it numbers from 0", async () => {
    const p = await import("./speechPlayback");
    p.useSpeechPlayback.setState({ conversational: true });
    await p.unlockSpeechPlayback();
    p.beginSpeechResponse("chat-1");
    for (let sequence = 0; sequence < 3; sequence++)
      p.playSpeechChunk("m1", sequence, "AQIDBA==", 24000, "chat-1");
    p.endSpeechResponse("chat-1", "m1");
    starts.length = 0;
    // The answer after the last decision on a card.
    p.beginSpeechResponse("chat-1");
    for (let sequence = 0; sequence < 5; sequence++)
      p.playSpeechChunk("m1", sequence, "AQIDBA==", 24000, "chat-1");
    expect(starts).toHaveLength(5);
  });
  it("a resumed continuation does not say again what it already said", async () => {
    const p = await import("./speechPlayback");
    p.useSpeechPlayback.setState({ conversational: true });
    await p.unlockSpeechPlayback();
    p.beginSpeechResponse("chat-1");
    for (let sequence = 0; sequence < 4; sequence++)
      p.playSpeechChunk("m1", sequence, "AQIDBA==", 24000, "chat-1");
    p.beginSpeechResponse("chat-1");
    p.playSpeechChunk("m1", 0, "AQIDBA==", 24000, "chat-1");
    p.playSpeechChunk("m1", 1, "AQIDBA==", 24000, "chat-1");
    starts.length = 0;
    // The resume replays the continuation from its first event.
    for (let sequence = 0; sequence < 4; sequence++)
      p.playSpeechChunk("m1", sequence, "AQIDBA==", 24000, "chat-1");
    expect(starts).toHaveLength(2);
  });
  it("ignores other responses and stops immediately when disabled", async () => {
    const p = await import("./speechPlayback");
    p.useSpeechPlayback.setState({ conversational: true });
    await p.unlockSpeechPlayback();
    p.beginSpeechResponse();
    p.playSpeechChunk("m1", 0, "AQIDBA==", 24000);
    p.playSpeechChunk("other", 0, "AQIDBA==", 24000);
    p.applySpokenSettings({ replies: false });
    p.playSpeechChunk("m1", 1, "AQIDBA==", 24000);
    expect(starts).toHaveLength(1);
    expect(stops).toHaveBeenCalledOnce();
    expect(p.useSpeechPlayback.getState().playing).toBe(false);
  });
  it("never autoplays history without an explicitly started response", async () => {
    const p = await import("./speechPlayback");
    p.useSpeechPlayback.setState({ conversational: true });
    await p.unlockSpeechPlayback();
    p.playSpeechChunk("historical", 0, "AQIDBA==", 24000);
    expect(starts).toHaveLength(0);
  });
});

it("keeps a new chat's stream active when its permanent ID arrives", async () => {
  const p = await import("./speechPlayback");
  p.useSpeechPlayback.setState({ conversational: true });
  await p.unlockSpeechPlayback();
  p.beginSpeechResponse("new-chat");
  p.playSpeechChunk("other", 0, "AQIDBA==", 24000, "old-chat");
  p.moveSpeechStream("new-chat", "created-chat");
  p.playSpeechChunk("m1", 0, "AQIDBA==", 24000, "created-chat");
  expect(starts).toHaveLength(1);
});

it("1.10: reads the answer after a decision back when the stopped turn was spoken", async () => {
  const p = await import("./speechPlayback");
  p.useSpeechPlayback.setState({ conversational: true, enabled: true });
  // A typed turn, approved after conversational mode was switched on.
  expect(p.readsBackContinuation("chat-1")).toBe(false);
  p.beginSpeechResponse("chat-1");
  expect(p.readsBackContinuation("chat-1")).toBe(true);
  expect(p.readsBackContinuation("chat-2")).toBe(false);
  // A stop keeps the turn spoken.
  p.stopSpeechPlayback();
  expect(p.readsBackContinuation("chat-1")).toBe(true);
});

it("fades every voice out when the user talks over it, and is up again for what plays next", async () => {
  const p = await import("./speechPlayback");
  const playback = await import("./pcmPlayback");
  p.useSpeechPlayback.setState({ conversational: true });
  await p.unlockSpeechPlayback();
  const context = playback.playbackContext() as unknown as MockAudioContext;
  const createGain = vi.spyOn(context, "createGain");
  p.beginSpeechResponse("chat-1");
  p.playSpeechChunk("m1", 0, "AQIDBA==", 24000, "chat-1");
  p.playSpeechChunk("m1", 1, "AQIDBA==", 24000, "chat-1");
  // One output for every chunk, so fading it fades the whole voice.
  expect(createGain).toHaveBeenCalledTimes(1);
  const output = createGain.mock.results[0].value as ReturnType<
    MockAudioContext["createGain"]
  >;
  p.hushVoice(true);
  expect(output.gain.linearRampToValueAtTime).toHaveBeenCalledWith(
    0,
    expect.closeTo(1.025, 9),
  );
  expect(stops).toHaveBeenCalledWith(expect.closeTo(1.025, 9));
  expect(output.gain.setValueAtTime).toHaveBeenLastCalledWith(
    1,
    expect.closeTo(1.03, 9),
  );
});

describe("talking over a reply", () => {
  const speaking = async () => {
    const p = await import("./speechPlayback");
    p.useSpeechPlayback.setState({ conversational: true });
    await p.unlockSpeechPlayback();
    p.beginSpeechResponse("chat-1");
    p.playSpeechChunk("m1", 0, "AQIDBA==", 24000, "chat-1");
    p.playSpeechChunk("m1", 1, "AQIDBA==", 24000, "chat-1");
    expect(starts).toHaveLength(2);
    return p;
  };

  it("pauses at once and keeps what was not said, and what arrives meanwhile", async () => {
    const p = await speaking();
    p.pauseSpeechPlayback();
    expect(stops).toHaveBeenCalledTimes(2);
    expect(p.useSpeechPlayback.getState()).toMatchObject({
      playing: false,
      paused: true,
    });
    p.playSpeechChunk("m1", 2, "AQIDBA==", 24000, "chat-1");
    expect(starts).toHaveLength(2);

    p.resumeSpeechPlayback();
    // Both cut chunks from their start, then the one that arrived.
    expect(starts).toHaveLength(5);
    expect(p.useSpeechPlayback.getState()).toMatchObject({
      playing: true,
      paused: false,
    });
    p.playSpeechChunk("m1", 3, "AQIDBA==", 24000, "chat-1");
    expect(starts).toHaveLength(6);
  });

  it("a turn with words drops what the paused voice kept", async () => {
    const p = await speaking();
    p.pauseSpeechPlayback();
    p.stopSpeechPlayback();
    p.resumeSpeechPlayback();
    p.playSpeechChunk("m1", 2, "AQIDBA==", 24000, "chat-1");
    expect(starts).toHaveLength(2);
    expect(p.useSpeechPlayback.getState()).toMatchObject({
      playing: false,
      paused: false,
    });
    // The turn stays spoken, so a card it stops on is still said.
    expect(p.useSpeechPlayback.getState().spokenTurn).toBeDefined();
  });

  it("a new response ends a pause", async () => {
    const p = await speaking();
    p.pauseSpeechPlayback();
    p.beginSpeechResponse("chat-1");
    expect(p.useSpeechPlayback.getState().paused).toBe(false);
    p.resumeSpeechPlayback();
    expect(starts).toHaveLength(2);
  });

  it("falls silent for speech not confirmed yet but still counts as speaking, and goes on when it was only a sound", async () => {
    const p = await speaking();
    const interrupted = vi.fn();
    const hushed = vi.fn();
    p.onSpeechInterrupted(interrupted);
    p.onSpeechHushed(hushed);
    p.hushVoice(true);
    expect(stops).toHaveBeenCalledTimes(2);
    // What else speaks for the turn falls silent but is not ended.
    expect(interrupted).not.toHaveBeenCalled();
    expect(hushed.mock.calls).toEqual([[true]]);
    expect(p.speechHushed()).toBe(true);
    expect(p.useSpeechPlayback.getState()).toMatchObject({
      playing: true,
      paused: false,
    });
    p.playSpeechChunk("m1", 2, "AQIDBA==", 24000, "chat-1");
    expect(starts).toHaveLength(2);

    p.hushVoice(false);
    expect(hushed.mock.calls).toEqual([[true], [false]]);
    expect(starts).toHaveLength(5);
    expect(p.useSpeechPlayback.getState()).toMatchObject({
      playing: true,
      paused: false,
    });
  });

  it("confirmed speech keeps the moment the voice fell silent, and whether the reply was sounding then", async () => {
    const p = await speaking();
    const { playbackContext } = await import("./pcmPlayback");
    const interrupted = vi.fn();
    p.onSpeechInterrupted(interrupted);
    p.hushVoice(true);
    Object.assign(playbackContext() as object, { currentTime: 1.4 });
    p.pauseSpeechPlayback();
    expect(stops).toHaveBeenCalledTimes(2);
    // A turn, but maybe an echo or a backchannel: nothing else ends yet.
    expect(interrupted).not.toHaveBeenCalled();
    expect(p.replySoundedAtPause()).toBe(true);
    expect(p.useSpeechPlayback.getState()).toMatchObject({
      playing: false,
      paused: true,
    });
    p.resumeSpeechPlayback();
    expect(starts).toHaveLength(4);
  });

  it("counts audio that arrives while it is silent for speech as still to be said", async () => {
    const p = await import("./speechPlayback");
    p.useSpeechPlayback.setState({ conversational: true });
    await p.unlockSpeechPlayback();
    p.beginSpeechResponse("chat-1");
    // Talked over before the reply's first audio.
    p.hushVoice(true);
    expect(p.useSpeechPlayback.getState().playing).toBe(false);
    p.playSpeechChunk("m1", 0, "AQIDBA==", 24000, "chat-1");
    expect(starts).toHaveLength(0);
    expect(p.useSpeechPlayback.getState().playing).toBe(true);
    p.hushVoice(false);
    expect(starts).toHaveLength(1);
  });

  it("goes quiet when it goes on with nothing left to say", async () => {
    const p = await speaking();
    // Talked over while it ran dry, before the stream's end came.
    Object.assign((await import("./pcmPlayback")).playbackContext() as object, {
      currentTime: 2.5,
    });
    for (const end of ended.splice(0)) end();
    expect(p.useSpeechPlayback.getState().playing).toBe(true);
    p.hushVoice(true);
    p.endSpeechResponse("chat-1");
    expect(p.useSpeechPlayback.getState().playing).toBe(true);

    p.resumeSpeechPlayback();
    expect(starts).toHaveLength(2);
    expect(p.useSpeechPlayback.getState().playing).toBe(false);
  });
});

describe("one reply, one utterance", () => {
  const replying = async () => {
    const p = await import("./speechPlayback");
    p.useSpeechPlayback.setState({ conversational: true });
    await p.unlockSpeechPlayback();
    p.beginSpeechResponse("chat-1");
    p.playSpeechChunk("m1", 0, "AQIDBA==", 24000, "chat-1");
    return p;
  };
  const playedOut = () => {
    for (const end of ended.splice(0)) end();
  };

  it("keeps speaking while the voice runs dry before the reply has ended", async () => {
    vi.useFakeTimers();
    try {
      const p = await replying();
      const flips: boolean[] = [];
      const unsubscribe = p.useSpeechPlayback.subscribe((state, before) => {
        if (state.playing !== before.playing) flips.push(state.playing);
      });
      playedOut();
      vi.advanceTimersByTime(700);
      p.playSpeechChunk("m1", 1, "AQIDBA==", 24000, "chat-1");
      playedOut();
      expect(p.useSpeechPlayback.getState().playing).toBe(true);
      p.endSpeechResponse("chat-1", "m1");
      expect(p.useSpeechPlayback.getState().playing).toBe(false);
      expect(flips).toEqual([false]);
      unsubscribe();
    } finally {
      vi.useRealTimers();
    }
  });

  it("is done with a spoken part once its audio played and the written answer began", async () => {
    const p = await replying();
    p.spokenPartBegins("chat-1");
    p.spokenPartEnds("chat-1", "m1");
    expect(p.useSpeechPlayback.getState().spokenPartDone).toBe(false);
    p.writtenPartArrives("chat-1");
    expect(p.useSpeechPlayback.getState().spokenPartDone).toBe(true);
    expect(p.useSpeechPlayback.getState().playing).toBe(true);
    playedOut();
    expect(p.useSpeechPlayback.getState().playing).toBe(false);
  });

  it("a spoken part before a tool call does not end the voice", async () => {
    vi.useFakeTimers();
    try {
      const p = await replying();
      p.spokenPartBegins("chat-1");
      p.spokenPartEnds("chat-1", "m1");
      playedOut();
      expect(p.useSpeechPlayback.getState().spokenPartDone).toBe(false);
      p.replyCallsTool("chat-1");
      p.spokenPartBegins("chat-1");
      p.playSpeechChunk("m1", 1, "AQIDBA==", 24000, "chat-1");
      playedOut();
      vi.advanceTimersByTime(700);
      expect(p.useSpeechPlayback.getState().playing).toBe(true);
      p.beginSpeechResponse("chat-1");
      expect(p.useSpeechPlayback.getState().spokenPartDone).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("a reply after a tool without a spoken part keeps the microphone closed while it is read", async () => {
    vi.useFakeTimers();
    try {
      const p = await replying();
      p.spokenPartBegins("chat-1");
      p.spokenPartEnds("chat-1", "m1");
      p.replyCallsTool("chat-1");
      playedOut();
      p.writtenPartArrives("chat-1");
      expect(p.useSpeechPlayback.getState().spokenPartDone).toBe(false);
      p.playSpeechChunk("m1", 1, "AQIDBA==", 24000, "chat-1");
      playedOut();
      expect(p.useSpeechPlayback.getState().playing).toBe(true);
      vi.advanceTimersByTime(700);
      expect(p.useSpeechPlayback.getState().playing).toBe(true);
      expect(p.useSpeechPlayback.getState().spokenPartDone).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("the end of the part before a tool, heard late, does not end the next one", async () => {
    const p = await replying();
    p.spokenPartBegins("chat-1");
    p.replyCallsTool("chat-1");
    p.spokenPartBegins("chat-1");
    p.spokenPartEnds("chat-1", "m1");
    p.writtenPartArrives("chat-1");
    expect(p.useSpeechPlayback.getState().spokenPartDone).toBe(false);
    p.spokenPartEnds("chat-1", "m1");
    expect(p.useSpeechPlayback.getState().spokenPartDone).toBe(true);
  });

  it("is done when the written answer arrived before the spoken part's end", async () => {
    const p = await replying();
    p.spokenPartBegins("chat-1");
    p.writtenPartArrives("chat-1");
    expect(p.useSpeechPlayback.getState().spokenPartDone).toBe(false);
    p.spokenPartEnds("chat-1", "m1");
    expect(p.useSpeechPlayback.getState().spokenPartDone).toBe(true);
  });

  it("is quiet as soon as the last audio of an ended reply has played", async () => {
    const p = await replying();
    p.endSpeechResponse("chat-1", "m1");
    expect(p.useSpeechPlayback.getState().playing).toBe(true);
    playedOut();
    expect(p.useSpeechPlayback.getState().playing).toBe(false);
  });

  it("counts as quiet after a while when the reply never says it ended", async () => {
    vi.useFakeTimers();
    try {
      const p = await replying();
      playedOut();
      vi.advanceTimersByTime(1499);
      expect(p.useSpeechPlayback.getState().playing).toBe(true);
      vi.advanceTimersByTime(1);
      expect(p.useSpeechPlayback.getState().playing).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("a dry spell's hold never reaches into the next response", async () => {
    vi.useFakeTimers();
    try {
      const p = await replying();
      playedOut();
      p.beginSpeechResponse("chat-1");
      p.useSpeechPlayback.setState({ playing: true });
      vi.advanceTimersByTime(1500);
      expect(p.useSpeechPlayback.getState().playing).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("an end heard while paused lets the resumed voice go quiet when it has played", async () => {
    const p = await replying();
    p.pauseSpeechPlayback();
    p.endSpeechResponse("chat-1", "m1");
    expect(p.useSpeechPlayback.getState()).toMatchObject({ paused: true });
    p.resumeSpeechPlayback();
    expect(p.useSpeechPlayback.getState().playing).toBe(true);
    playedOut();
    expect(p.useSpeechPlayback.getState().playing).toBe(false);
  });

  it("plays a short reply at once when its stream ends, not after the start wait", async () => {
    const playback = await import("./pcmPlayback");
    playback.configureVoiceStart({ bufferMs: 1000 });
    try {
      const p = await replying();
      expect(starts).toHaveLength(0);
      // The completion of another message does not end this one.
      p.endSpeechResponse("chat-1", "m0");
      expect(starts).toHaveLength(0);
      p.endSpeechResponse("chat-1", "m1");
      expect(starts).toHaveLength(1);
    } finally {
      playback.configureVoiceStart({});
    }
  });

  it("plays a reply held behind a wait line at once when it has ended meanwhile", async () => {
    const playback = await import("./pcmPlayback");
    playback.configureVoiceStart({ bufferMs: 1000 });
    try {
      const p = await import("./speechPlayback");
      p.useSpeechPlayback.setState({ conversational: true });
      await p.unlockSpeechPlayback();
      p.beginSpeechResponse("chat-1");
      p.holdReplyAudio();
      p.playSpeechChunk("m1", 0, "AQIDBA==", 24000, "chat-1");
      p.endSpeechResponse("chat-1", "m1");
      expect(starts).toHaveLength(0);
      p.releaseReplyAudio();
      expect(starts).toHaveLength(1);
      expect(p.useSpeechPlayback.getState().playing).toBe(true);
      playedOut();
      expect(p.useSpeechPlayback.getState().playing).toBe(false);
    } finally {
      playback.configureVoiceStart({});
    }
  });
});

describe("what the voice was saying when it was talked over", () => {
  const PASSAGE = "a".repeat(150) + " der Spot " + "b".repeat(150);

  it("is the stretch around the spot the passage had reached", async () => {
    const { voiceTextAt } = await import("./speechPlayback");
    // 310 characters over 20 s: the spot at 10 s is the middle.
    const log = [
      { text: PASSAGE, startsAt: 0, endsAt: 20, complete: true },
      { text: "Nächster Absatz.", startsAt: 20, endsAt: 21, complete: false },
    ];
    const heard = voiceTextAt(log, 10);
    expect(heard).toContain("der Spot");
    expect(heard).not.toContain("Nächster");
    expect(voiceTextAt(log, 20.5)).toContain("Nächster");
  });

  it("finds the spot of a long passage by its own pace (review 1)", async () => {
    const { voiceTextAt } = await import("./speechPlayback");
    // 2000 characters read in 160 s: 12.5 a second, slower than the default.
    const long = Array.from(
      { length: 200 },
      (_, at) => `w${String(at).padStart(3, "0")}xxxxx`,
    ).join(" ");
    const log = [{ text: long, startsAt: 0, endsAt: 160, complete: true }];
    // At 100 s the voice is at character 1250: word 125.
    expect(voiceTextAt(log, 100)).toContain("w124xxxxx");
    // Where a fixed pace of 15 a second would put it.
    expect(voiceTextAt(log, 100)).not.toContain("w150xxxxx");
  });

  it("is nothing when the voice had stopped sounding", async () => {
    const { voiceTextAt } = await import("./speechPlayback");
    const log = [{ text: "Kurz.", startsAt: 0, endsAt: 0.4, complete: true }];
    expect(voiceTextAt(log, 0.2)).toBe("Kurz.");
    expect(voiceTextAt(log, 5)).toBe("");
    expect(voiceTextAt([], 1)).toBe("");
  });

  it("logs each passage when it starts playing, and forgets them with the next response", async () => {
    const p = await import("./speechPlayback");
    p.useSpeechPlayback.setState({ conversational: true, enabled: true });
    await p.unlockSpeechPlayback();
    p.beginSpeechResponse("s");
    p.playSpeechChunk("m", 0, "AQIDBA==", 24000, "s", "Erster Satz.");
    p.playSpeechChunk("m", 1, "AQIDBA==", 24000, "s");
    const { playbackContext } = await import("./pcmPlayback");
    Object.assign(playbackContext() as object, { currentTime: 1.3 });
    p.pauseSpeechPlayback();
    expect(p.voiceTextAtPause()).toBe("Erster Satz.");
    p.beginSpeechResponse("t");
    expect(p.voiceTextAtPause()).toBe("");
  });

  it("goes on from the start of the phrase it was cut in, and still knows the passage", async () => {
    const p = await import("./speechPlayback");
    const { playbackContext } = await import("./pcmPlayback");
    const { pcm16 } = await import("@/test/pcm16");
    const rate = 24000;
    const loud = (ms: number) =>
      Array.from({ length: (rate * ms) / 1000 }, (_, at) =>
        at % 2 === 0 ? 8000 : -8000,
      );
    const quiet = (ms: number) => new Array<number>((rate * ms) / 1000).fill(0);
    p.useSpeechPlayback.setState({ conversational: true, enabled: true });
    await p.unlockSpeechPlayback();
    const clock = playbackContext() as unknown as { currentTime: number };
    p.beginSpeechResponse("s");
    const passage = "Ein Satz. Noch ein Satz. ".repeat(4);
    p.playSpeechChunk("m", 0, pcm16(loud(500)), rate, "s", passage);
    p.playSpeechChunk("m", 1, pcm16([...loud(300), ...quiet(200)]), rate, "s");
    p.playSpeechChunk("m", 2, pcm16(loud(500)), rate, "s");
    // 270 ms into the third chunk, which follows a 200 ms gap.
    clock.currentTime = 2.3;
    p.pauseSpeechPlayback();
    buffers.length = 0;
    clock.currentTime = 9;
    p.resumeSpeechPlayback();
    // The gap's last 40 ms, then the third chunk whole.
    expect(buffers).toEqual([(rate * 40) / 1000, (rate * 500) / 1000]);
    clock.currentTime = 9.2;
    p.pauseSpeechPlayback();
    expect(p.voiceTextAtPause()).toContain("Ein Satz.");
  });

  it("still knows the passage after the voice went on from a pause", async () => {
    const p = await import("./speechPlayback");
    const { playbackContext } = await import("./pcmPlayback");
    p.useSpeechPlayback.setState({ conversational: true, enabled: true });
    await p.unlockSpeechPlayback();
    const clock = playbackContext() as unknown as { currentTime: number };
    p.beginSpeechResponse("s");
    const passage = "Ein Satz. ".repeat(10);
    // As long as the half second each chunk stands for here.
    const { pcm16 } = await import("@/test/pcm16");
    const chunk = pcm16(new Array<number>(12000).fill(0));
    p.playSpeechChunk("m", 0, chunk, 24000, "s", passage);
    p.playSpeechChunk("m", 1, chunk, 24000, "s");
    clock.currentTime = 1.6;
    // Talked over in the passage's second chunk: it goes on from there.
    p.pauseSpeechPlayback();
    clock.currentTime = 9;
    p.resumeSpeechPlayback();
    // Talked over again while the resumed chunk plays.
    clock.currentTime = 9.4;
    p.pauseSpeechPlayback();
    expect(p.voiceTextAtPause()).toContain("Ein Satz.");
  });
});

describe("what the next message says was heard of a reply cut off", () => {
  const PASSAGE = "Morgen um zwei. Soll ich ihn eintragen?";
  const speaking = async () => {
    const p = await import("./speechPlayback");
    const { playbackContext } = await import("./pcmPlayback");
    p.useSpeechPlayback.setState({ conversational: true, enabled: true });
    await p.unlockSpeechPlayback();
    const clock = playbackContext() as unknown as { currentTime: number };
    p.beginSpeechResponse("s");
    // Starts at 1.03 s; its second chunk is still to come, so it is read at
    // the default pace of 15 characters a second.
    p.playSpeechChunk("m", 0, "AQIDBA==", 24000, "s", PASSAGE);
    p.playSpeechChunk("m", 1, "AQIDBA==", 24000, "s");
    return { p, clock };
  };

  it("is the reply's words up to where the user stopped its voice", async () => {
    const { p, clock } = await speaking();
    clock.currentTime = 2;
    p.stopSpeechPlaybackByUser();
    expect(p.takeInterruptedReply("m")).toBe("Morgen um zwei.");
    expect(p.takeInterruptedReply("m")).toBeUndefined();
  });

  it("is where the user talked over it, not where the turn then stopped it", async () => {
    const { p, clock } = await speaking();
    clock.currentTime = 2;
    p.pauseSpeechPlayback();
    clock.currentTime = 6;
    p.stopSpeechPlaybackByUser();
    expect(p.takeInterruptedReply("m")).toBe("Morgen um zwei.");
  });

  it("counts a message sent while the voice still reads", async () => {
    const { p, clock } = await speaking();
    clock.currentTime = 2;
    expect(p.takeInterruptedReply("m")).toBe("Morgen um zwei.");
  });

  it("is nothing for a reply read to its end", async () => {
    const { p, clock } = await speaking();
    p.endSpeechResponse("s", "m");
    for (const end of ended.splice(0)) end();
    clock.currentTime = 9;
    p.stopSpeechPlaybackByUser();
    expect(p.takeInterruptedReply("m")).toBeUndefined();
  });

  it("is nothing for a voice stopped by anything but the user", async () => {
    for (const stop of [
      (p: typeof import("./speechPlayback")) => p.stopSpeechPlayback("s"),
      (p: typeof import("./speechPlayback")) => p.speechFailed("s"),
      (p: typeof import("./speechPlayback")) =>
        p.applySpokenSettings({ replies: false }),
    ]) {
      vi.resetModules();
      const { p, clock } = await speaking();
      clock.currentTime = 2;
      stop(p);
      expect(p.takeInterruptedReply("m")).toBeUndefined();
    }
  });

  it("is only for a message that answers that reply, and gone with the next response or another chat", async () => {
    const { p, clock } = await speaking();
    clock.currentTime = 2;
    p.stopSpeechPlaybackByUser();
    expect(p.takeInterruptedReply("other")).toBeUndefined();
    expect(p.takeInterruptedReply("m")).toBeUndefined();

    p.putBackInterruptedReply("m", "Morgen um zwei.");
    p.forgetInterruptedReply();
    expect(p.takeInterruptedReply("m")).toBeUndefined();

    const again = await speaking();
    again.clock.currentTime = 2;
    again.p.stopSpeechPlaybackByUser();
    again.p.beginSpeechResponse("t");
    expect(again.p.takeInterruptedReply("m")).toBeUndefined();
  });

  it("is kept for the next message when this one never reached the server", async () => {
    const { p } = await speaking();
    p.putBackInterruptedReply("m", "Morgen um zwei.");
    expect(p.takeInterruptedReply("m")).toBe("Morgen um zwei.");
  });

  it("leaves out wait lines, and a passage logged again counts once", async () => {
    const { replyHeardUntil } = await import("./speechPlayback");
    const log = [
      { text: "Einen Moment.", startsAt: 0, endsAt: 1, complete: true },
      {
        text: "Morgen um zwei.",
        startsAt: 1,
        endsAt: 2,
        complete: true,
        reply: true,
      },
      {
        text: PASSAGE.slice(16),
        startsAt: 2,
        endsAt: 3,
        complete: true,
        reply: true,
      },
      // Said on after a pause, as begun that long before.
      {
        text: PASSAGE.slice(16),
        startsAt: 5,
        endsAt: 6,
        complete: false,
        reply: true,
        again: true,
      },
    ];
    expect(replyHeardUntil(log, 5.6)).toBe("Morgen um zwei. Soll ich");
    expect(replyHeardUntil(log, 0.5)).toBe("");
    // The same words said twice, before two tool calls, are both heard.
    const twice = [
      { text: "Ich schaue nach.", startsAt: 0, endsAt: 1, complete: true },
      { text: "Ich schaue nach.", startsAt: 1, endsAt: 2, complete: true },
    ].map((entry) => ({ ...entry, reply: true }));
    expect(replyHeardUntil(twice, 3)).toBe("Ich schaue nach. Ich schaue nach.");
  });

  it("leaves out a word the voice was in, and goes no further than its audio", async () => {
    const { replyHeardUntil } = await import("./speechPlayback");
    const passage = { startsAt: 0, complete: false, reply: true };
    expect(
      replyHeardUntil(
        [{ ...passage, text: "Erledigt. Der Termin steht.", endsAt: 2 }],
        0.27,
      ),
    ).toBe("");
    // Its audio so far ran out after half a second: the voice waits there.
    expect(
      replyHeardUntil([{ ...passage, text: PASSAGE, endsAt: 0.5 }], 3),
    ).toBe("Morgen");
  });

  it("reads the last passage at its own pace once all its audio has come", async () => {
    const p = await import("./speechPlayback");
    const { playbackContext } = await import("./pcmPlayback");
    p.useSpeechPlayback.setState({ conversational: true, enabled: true });
    await p.unlockSpeechPlayback();
    const clock = playbackContext() as unknown as { currentTime: number };
    p.beginSpeechResponse("s");
    // 60 characters over two chunks of half a second from 1.03 s.
    p.playSpeechChunk("m", 0, "AQIDBA==", 24000, "s", "Wort ".repeat(12));
    p.playSpeechChunk("m", 1, "AQIDBA==", 24000, "s");
    p.spokenPartBegins("s");
    p.spokenPartEnds("s", "m");
    clock.currentTime = 1.53;
    expect(p.takeInterruptedReply("m")).toBe("Wort ".repeat(6).trim());
  });

  it("keeps text without spaces to the character, and sends at most the server's limit, as its end", async () => {
    const { replyHeardUntil } = await import("./speechPlayback");
    const passage = (text: string, complete = false) => ({
      text,
      startsAt: 0,
      endsAt: 2,
      complete,
      reply: true,
    });
    expect(
      replyHeardUntil([passage("明日の午後二時です。予定を入れますか？")], 0.4),
    ).toBe("明日の午後二");
    const long = replyHeardUntil([passage("Wort ".repeat(600), true)], 2);
    expect(long.startsWith("…Wort")).toBe(true);
    expect(long.length).toBeLessThanOrEqual(2000);
    expect(replyHeardUntil([passage("Ja.", true)], 2, true)).toBe("…Ja.");
  });
});

describe("what was heard of a reply the app shell's voice played", () => {
  const RATE = 24000;
  const pcm = (ms: number) => pcm16(new Array((RATE * ms) / 1000).fill(0));
  afterEach(async () => {
    const shell = await import("./shellVoiceAudio");
    shell.closeShellVoiceAudio();
    removeHostShell();
  });

  it("is the reply's words up to where its voice was stopped, by the shell's clock", async () => {
    const request = installHostShell(
      { voiceAudio: 1 },
      shellAnswers({
        "voiceAudio.open": { sampleRate: 16000, frameSamples: 512 },
        "voiceAudio.play": null,
        "voiceAudio.stop": { unplayed: [] },
        "voiceAudio.flush": null,
        "voiceAudio.close": null,
      }),
    );
    const shell = await import("./shellVoiceAudio");
    expect(
      await shell.openShellVoiceAudio({ bufferMs: 400, maxWaitMs: 350 }),
    ).not.toBeNull();
    const p = await import("./speechPlayback");
    p.useSpeechPlayback.setState({ conversational: true, enabled: true });
    await p.unlockSpeechPlayback();
    p.beginSpeechResponse("s");
    p.playSpeechChunk(
      "m",
      0,
      pcm(3000),
      RATE,
      "s",
      "Morgen um zwei. Soll ich ihn eintragen?",
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    const [[, piece]] = request.mock.calls.filter(
      ([method]) => method === "voiceAudio.play",
    ) as [string, { id: string }][];
    emitHostShellEvent("voiceAudio.started", {
      id: piece.id,
      at: Date.now() - 1000,
    });

    p.stopSpeechPlaybackByUser();
    expect(p.takeInterruptedReply("m")).toBe("Morgen um zwei.");
  });
});

describe("a reply's voice that gives way in the app", () => {
  const RATE = 24000;
  const pcm = (ms: number) => pcm16(new Array((RATE * ms) / 1000).fill(0));
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
  afterEach(async () => {
    const shell = await import("./shellVoiceAudio");
    shell.closeShellVoiceAudio();
    removeHostShell();
    vi.useRealTimers();
  });

  const speaking = async (
    gave: unknown = { silentInMs: 300, endsAt: "sound" },
  ) => {
    const request = installHostShell(
      { voiceAudio: 2 },
      shellAnswers({
        "voiceAudio.open": { sampleRate: 16000, frameSamples: 512 },
        "voiceAudio.play": null,
        "voiceAudio.stop": { unplayed: [] },
        "voiceAudio.flush": null,
        "voiceAudio.close": null,
        "voiceAudio.giveWay": (params: { givingWay: boolean }) =>
          params.givingWay ? gave : { inMs: 50, goesOn: null },
      }),
    );
    const shell = await import("./shellVoiceAudio");
    await shell.openShellVoiceAudio({ bufferMs: 400, maxWaitMs: 350 });
    const p = await import("./speechPlayback");
    p.useSpeechPlayback.setState({ conversational: true, enabled: true });
    await p.unlockSpeechPlayback();
    p.beginSpeechResponse("s");
    p.playSpeechChunk(
      "m",
      0,
      pcm(3000),
      RATE,
      "s",
      "Morgen um zwei. Soll ich ihn eintragen?",
    );
    p.playSpeechChunk("m", 1, pcm(500), RATE, "s");
    await settle();
    const asked = (method: string) =>
      request.mock.calls
        .filter(([called]) => called === `voiceAudio.${method}`)
        .map(([, params]) => params);
    const [{ id }] = asked("play") as { id: string }[];
    emitHostShellEvent("voiceAudio.started", { id, at: Date.now() - 1000 });
    return { p, asked };
  };

  it("trails off for a sound, and goes on in place when that was no speech", async () => {
    const { p, asked } = await speaking();
    const hushed = vi.fn();
    p.onSpeechHushed(hushed);

    p.hushVoice(true);
    await settle();
    expect(asked("giveWay")).toEqual([{ givingWay: true, overMs: 300 }]);
    expect(asked("stop")).toEqual([]);
    expect(p.voiceSilentInMs()).toBeGreaterThan(200);
    expect(p.useSpeechPlayback.getState()).toMatchObject({
      playing: true,
      paused: false,
    });

    p.hushVoice(false);
    await settle();
    expect(asked("giveWay")).toEqual([
      { givingWay: true, overMs: 300 },
      { givingWay: false },
    ]);
    expect(asked("stop")).toEqual([]);
    expect(asked("play")).toHaveLength(2);
    expect(hushed.mock.calls).toEqual([[true], [false]]);
    expect(p.voiceSilentInMs()).toBe(0);
  });

  it("pauses for speech only once it has trailed off, and then says its phrase again", async () => {
    const { p, asked } = await speaking();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });

    p.hushVoice(true);
    p.pauseSpeechPlayback();
    await vi.advanceTimersByTimeAsync(100);
    expect(asked("stop")).toEqual([]);
    expect(p.useSpeechPlayback.getState()).toMatchObject({
      playing: false,
      paused: true,
    });
    // What arrives meanwhile is kept in the app, still paused.
    p.playSpeechChunk("m", 2, pcm(500), RATE, "s");
    expect(p.useSpeechPlayback.getState().playing).toBe(false);

    await vi.advanceTimersByTimeAsync(250);
    expect(asked("stop")).toHaveLength(1);
    expect(asked("giveWay")).toEqual([{ givingWay: true, overMs: 300 }]);

    p.resumeSpeechPlayback();
    await vi.advanceTimersByTimeAsync(0);
    expect(asked("play")).toHaveLength(6);
    expect(p.useSpeechPlayback.getState()).toMatchObject({
      playing: true,
      paused: false,
    });
  });

  it("says its phrase again where going on in place would leave a hole in a word, once it stays quiet", async () => {
    const { p, asked } = await speaking({ silentInMs: 0, endsAt: "sound" });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });

    p.hushVoice(true);
    await vi.advanceTimersByTimeAsync(0);
    p.hushVoice(false);
    await vi.advanceTimersByTimeAsync(350);

    expect(asked("giveWay")).toEqual([{ givingWay: true, overMs: 300 }]);
    expect(asked("play")).toHaveLength(2);
    expect(p.speechHushed()).toBe(true);

    await vi.advanceTimersByTimeAsync(100);
    expect(asked("giveWay")).toEqual([{ givingWay: true, overMs: 300 }]);
    expect(asked("stop")).toHaveLength(1);
    expect(asked("play")).toHaveLength(4);
    expect(p.speechHushed()).toBe(false);
  });

  it("silent at a gap in its own sound, goes on from there once it stays quiet", async () => {
    const { p, asked } = await speaking({ silentInMs: 0, endsAt: "gap" });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });

    p.hushVoice(true);
    await vi.advanceTimersByTimeAsync(0);
    p.hushVoice(false);
    await vi.advanceTimersByTimeAsync(350);
    expect(asked("giveWay")).toEqual([{ givingWay: true, overMs: 300 }]);
    expect(p.speechHushed()).toBe(true);

    await vi.advanceTimersByTimeAsync(100);
    expect(asked("giveWay")).toEqual([
      { givingWay: true, overMs: 300 },
      { givingWay: false },
    ]);
    // Nothing is said again.
    expect(asked("stop")).toEqual([]);
    expect(asked("play")).toHaveLength(2);
    expect(p.speechHushed()).toBe(false);
  });

  it("silent at a gap, stays silent when the person goes on within that quiet", async () => {
    const { p, asked } = await speaking({ silentInMs: 0, endsAt: "gap" });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });

    p.hushVoice(true);
    await vi.advanceTimersByTimeAsync(0);
    p.hushVoice(false);
    await vi.advanceTimersByTimeAsync(300);
    p.hushVoice(true);
    p.pauseSpeechPlayback();
    await vi.advanceTimersByTimeAsync(1000);

    expect(asked("giveWay")).toEqual([{ givingWay: true, overMs: 300 }]);
    expect(asked("stop")).toHaveLength(1);
    expect(asked("play")).toHaveLength(2);
  });

  it("stays silent when the person goes on within that quiet", async () => {
    const { p, asked } = await speaking({ silentInMs: 0, endsAt: "sound" });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });

    // "Wait," and a pause that ends the sound.
    p.hushVoice(true);
    await vi.advanceTimersByTimeAsync(0);
    p.hushVoice(false);
    await vi.advanceTimersByTimeAsync(200);
    // The sentence goes on, and is speech.
    p.hushVoice(true);
    p.pauseSpeechPlayback();
    await vi.advanceTimersByTimeAsync(1000);

    expect(asked("play")).toHaveLength(2);
    expect(asked("stop")).toHaveLength(1);
    expect(p.useSpeechPlayback.getState()).toMatchObject({
      playing: false,
      paused: true,
    });

    // Those words were no turn: nothing is left to wait for.
    p.resumeSpeechPlayback();
    await vi.advanceTimersByTimeAsync(0);
    expect(asked("play")).toHaveLength(4);
  });

  it("waits longer after a second sound that comes within that quiet", async () => {
    const { p, asked } = await speaking({ silentInMs: 0, endsAt: "sound" });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });

    p.hushVoice(true);
    await vi.advanceTimersByTimeAsync(0);
    p.hushVoice(false);
    await vi.advanceTimersByTimeAsync(300);
    p.hushVoice(true);
    // While the sound lasts nothing counts down.
    await vi.advanceTimersByTimeAsync(1000);
    p.hushVoice(false);
    await vi.advanceTimersByTimeAsync(850);
    expect(asked("play")).toHaveLength(2);

    await vi.advanceTimersByTimeAsync(100);
    expect(asked("play")).toHaveLength(4);
    expect(asked("stop")).toHaveLength(1);
  });

  it("lets a trail-off with too little left to rise from end, then says its phrase again", async () => {
    const { p, asked } = await speaking({ silentInMs: 60, endsAt: "sound" });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });

    p.hushVoice(true);
    await vi.advanceTimersByTimeAsync(0);
    p.hushVoice(false);
    await vi.advanceTimersByTimeAsync(30);
    // Not cut short, and not asked to come back out of silence.
    expect(asked("giveWay")).toEqual([{ givingWay: true, overMs: 300 }]);
    expect(asked("stop")).toEqual([]);

    await vi.advanceTimersByTimeAsync(60);
    expect(asked("stop")).toHaveLength(1);
    expect(asked("play")).toHaveLength(2);

    await vi.advanceTimersByTimeAsync(350);
    expect(asked("play")).toHaveLength(4);
    expect(p.speechHushed()).toBe(false);
  });

  it("takes its trail-off and what must be left of it from the deployment", async () => {
    const { p, asked } = await speaking({ silentInMs: 60, endsAt: "sound" });
    p.configureGivingWay({
      ...DEFAULT_GIVING_WAY_TIMES,
      trailOffMs: 450,
      inPlaceMinLeftMs: 40,
    });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });

    p.hushVoice(true);
    await vi.advanceTimersByTimeAsync(0);
    p.hushVoice(false);
    await vi.advanceTimersByTimeAsync(0);

    expect(asked("giveWay")).toEqual([
      { givingWay: true, overMs: 450 },
      { givingWay: false },
    ]);
  });

  it("waits as long as the deployment says before it says its phrase again", async () => {
    const { p, asked } = await speaking({ silentInMs: 0, endsAt: "sound" });
    p.configureGivingWay({
      ...DEFAULT_GIVING_WAY_TIMES,
      quietBeforeGoingOnMs: 700,
    });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });

    p.hushVoice(true);
    await vi.advanceTimersByTimeAsync(0);
    p.hushVoice(false);
    await vi.advanceTimersByTimeAsync(650);
    expect(asked("play")).toHaveLength(2);

    await vi.advanceTimersByTimeAsync(100);
    expect(asked("play")).toHaveLength(4);
  });

  it("stopped during that quiet, says nothing again", async () => {
    const { p, asked } = await speaking({ silentInMs: 0, endsAt: "sound" });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });

    p.hushVoice(true);
    await vi.advanceTimersByTimeAsync(0);
    p.hushVoice(false);
    await vi.advanceTimersByTimeAsync(100);
    p.stopSpeechPlayback();
    await vi.advanceTimersByTimeAsync(1000);

    expect(asked("play")).toHaveLength(2);
    expect(p.speechHushed()).toBe(false);
  });

  it("trails off again for a sound that follows its going on closely, and then leaves the floor", async () => {
    const { p, asked } = await speaking();
    p.hushVoice(true);
    await settle();
    p.hushVoice(false);
    await settle();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });

    p.hushVoice(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(asked("giveWay")).toEqual([
      { givingWay: true, overMs: 300 },
      { givingWay: false },
      { givingWay: true, overMs: 300 },
    ]);
    expect(asked("stop")).toEqual([]);

    // No speech this time either, but it does not go on in place again.
    p.hushVoice(false);
    await vi.advanceTimersByTimeAsync(350);
    expect(asked("giveWay")).toHaveLength(3);
    expect(asked("stop")).toHaveLength(1);
    expect(asked("play")).toHaveLength(2);

    await vi.advanceTimersByTimeAsync(500);
    expect(asked("play")).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(100);
    expect(asked("play")).toHaveLength(4);
    expect(p.speechHushed()).toBe(false);
  });

  it("pauses for speech that follows its going on closely, once it has trailed off", async () => {
    const { p, asked } = await speaking();
    p.hushVoice(true);
    await settle();
    p.hushVoice(false);
    await settle();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });

    // "Wait," was the first sound; the sentence goes on.
    p.hushVoice(true);
    p.pauseSpeechPlayback();
    await vi.advanceTimersByTimeAsync(100);
    expect(asked("stop")).toEqual([]);

    await vi.advanceTimersByTimeAsync(1500);
    expect(asked("stop")).toHaveLength(1);
    expect(asked("play")).toHaveLength(2);
    expect(p.useSpeechPlayback.getState()).toMatchObject({
      playing: false,
      paused: true,
    });
  });

  it("trails off again for a sound that begins while it is coming back", async () => {
    const { p, asked } = await speaking();
    p.hushVoice(true);
    await settle();

    p.hushVoice(false);
    p.hushVoice(true);
    await settle();

    expect(asked("giveWay")).toEqual([
      { givingWay: true, overMs: 300 },
      { givingWay: false },
      { givingWay: true, overMs: 300 },
    ]);
    expect(asked("stop")).toEqual([]);
    expect(p.speechHushed()).toBe(true);
  });

  it("pauses for speech confirmed while it is coming back, once it has trailed off again", async () => {
    const { p, asked } = await speaking();
    p.hushVoice(true);
    await settle();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });

    p.hushVoice(false);
    p.hushVoice(true);
    p.pauseSpeechPlayback();
    await vi.advanceTimersByTimeAsync(100);
    expect(asked("giveWay")).toHaveLength(3);
    expect(asked("stop")).toEqual([]);

    await vi.advanceTimersByTimeAsync(1500);
    expect(asked("stop")).toHaveLength(1);
    expect(asked("play")).toHaveLength(2);
    expect(p.useSpeechPlayback.getState()).toMatchObject({
      playing: false,
      paused: true,
    });
  });

  it("pauses at once for a sound after it went on twice in a few seconds", async () => {
    const { p, asked } = await speaking();
    const times = { ...DEFAULT_GIVING_WAY_TIMES, secondSoundWithinMs: 0 };
    p.configureGivingWay(times);
    for (let round = 0; round < 2; round++) {
      p.hushVoice(true);
      await settle();
      p.hushVoice(false);
      await settle();
    }
    expect(asked("giveWay")).toHaveLength(4);
    expect(asked("stop")).toEqual([]);

    p.hushVoice(true);
    await settle();
    expect(asked("giveWay")).toHaveLength(4);
    expect(asked("stop")).toHaveLength(1);
    p.configureGivingWay(DEFAULT_GIVING_WAY_TIMES);
  });

  it("pauses at once where the deployment switched giving way off", async () => {
    const { p, asked } = await speaking();
    p.configureGivingWay(DEFAULT_GIVING_WAY_TIMES, false);

    p.hushVoice(true);
    await settle();
    expect(asked("giveWay")).toEqual([]);
    expect(asked("stop")).toHaveLength(1);
    p.configureGivingWay(DEFAULT_GIVING_WAY_TIMES);
  });

  it("goes on unbroken for a sound where the app refuses to give way, and still pauses for speech", async () => {
    const { p, asked } = await speaking(null);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });

    p.hushVoice(true);
    await vi.advanceTimersByTimeAsync(0);
    p.hushVoice(false);
    await vi.advanceTimersByTimeAsync(450);
    expect(asked("stop")).toEqual([]);
    expect(asked("play")).toHaveLength(2);
    expect(p.speechHushed()).toBe(false);

    p.hushVoice(true);
    p.pauseSpeechPlayback();
    await vi.advanceTimersByTimeAsync(350);
    expect(asked("stop")).toHaveLength(1);
    expect(p.useSpeechPlayback.getState()).toMatchObject({
      playing: false,
      paused: true,
    });
  });

  it("stopped by the user while it trails off, says what was heard until then", async () => {
    const { p, asked } = await speaking();

    p.hushVoice(true);
    p.pauseSpeechPlayback();
    p.stopSpeechPlaybackByUser();
    await settle();

    expect(asked("stop")).toHaveLength(1);
    expect(p.takeInterruptedReply("m")).toBe("Morgen um zwei.");
    expect(p.voiceSilentInMs()).toBe(0);
  });
});
