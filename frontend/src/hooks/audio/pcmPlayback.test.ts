import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  emitHostShellEvent,
  installHostShell,
  removeHostShell,
  shellAnswers,
} from "@/test/hostShellStub";
import { setPageVisibility } from "@/test/pageVisibility";
import { pcm16 } from "@/test/pcm16";

import { slicePcm16 } from "./audio-pcm-codec";
import {
  DEFAULT_START_BUFFER_MS as START_BUFFER_MS,
  DEFAULT_START_WAIT_MS as START_WAIT_MS,
  configureVoiceStart,
  createPcmQueue,
} from "./pcmPlayback";

const RATE = 24000;

const gainParam = () => ({
  value: 1,
  setTargetAtTime: vi.fn(),
  setValueAtTime: vi.fn(),
  linearRampToValueAtTime: vi.fn(),
  cancelScheduledValues: vi.fn(),
});

class MockContext {
  currentTime = 0;
  destination = {};
  started: { at: number; duration: number }[] = [];
  sources: {
    onended: (() => void) | null;
    stop: ReturnType<typeof vi.fn>;
  }[] = [];
  gains: { gain: ReturnType<typeof gainParam> }[] = [];
  createBuffer(_channels: number, length: number, rate: number) {
    const samples = new Float32Array(length);
    return { duration: length / rate, getChannelData: () => samples };
  }
  createGain() {
    const gain = { context: this, gain: gainParam(), connect: vi.fn() };
    this.gains.push(gain);
    return gain;
  }
  createBufferSource() {
    const source = {
      connect: vi.fn(),
      disconnect: vi.fn(),
      stop: vi.fn(),
      buffer: null as { duration: number } | null,
      onended: null as (() => void) | null,
      start: (at: number) =>
        this.started.push({ at, duration: source.buffer?.duration ?? 0 }),
    };
    this.sources.push(source);
    return source;
  }
}

/** Base64 PCM of `ms` milliseconds of silence. */
const pcm = (ms: number) =>
  globalThis.btoa(
    String.fromCharCode(...new Uint8Array(((RATE * ms) / 1000) * 2)),
  );
/** Base64 PCM of `ms` milliseconds of a voice at speaking level. */
const spoken = (ms: number) =>
  pcm16(
    Array.from({ length: (RATE * ms) / 1000 }, (_, at) =>
      at % 2 === 0 ? 8000 : -8000,
    ),
  );

const context = () => new MockContext() as unknown as AudioContext;

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  configureVoiceStart({});
  vi.useRealTimers();
});

describe("starting a voice from silence", () => {
  it("does not play the stream's first 200 ms alone before its pause", () => {
    const queue = createPcmQueue(vi.fn());
    const ctx = context();
    const started = (ctx as unknown as MockContext).started;
    // As measured: 171 + 29 ms at once, then nothing for 0.3 to 0.7 s.
    queue.enqueue(ctx, pcm(171), RATE);
    queue.enqueue(ctx, pcm(29), RATE);
    expect(started).toHaveLength(0);
    expect(queue.active).toBe(true);

    vi.advanceTimersByTime(300);
    queue.enqueue(ctx, pcm(240), RATE);
    // 440 ms buffered: all of it plays back to back, without a gap.
    expect(started).toHaveLength(3);
    for (let i = 1; i < started.length; i += 1)
      expect(started[i].at).toBeCloseTo(
        started[i - 1].at + started[i - 1].duration,
        6,
      );
  });

  it("waits at most a moment for the rest", () => {
    const queue = createPcmQueue(vi.fn());
    const ctx = context();
    queue.enqueue(ctx, pcm(200), RATE);
    vi.advanceTimersByTime(START_WAIT_MS - 1);
    expect((ctx as unknown as MockContext).started).toHaveLength(0);
    vi.advanceTimersByTime(1);
    expect((ctx as unknown as MockContext).started).toHaveLength(1);
  });

  it("starts at once with enough audio, or a whole short sentence", () => {
    const queue = createPcmQueue(vi.fn());
    const ctx = context();
    queue.enqueue(ctx, pcm(START_BUFFER_MS), RATE);
    expect((ctx as unknown as MockContext).started).toHaveLength(1);

    const short = createPcmQueue(vi.fn());
    const other = context();
    short.enqueue(other, pcm(150), RATE);
    short.flush();
    expect((other as unknown as MockContext).started).toHaveLength(1);
  });

  it("follows on at once while it plays, and a stop forgets what waits", () => {
    const drained = vi.fn();
    const queue = createPcmQueue(drained);
    const ctx = context();
    queue.enqueue(ctx, pcm(500), RATE);
    queue.enqueue(ctx, pcm(50), RATE);
    expect((ctx as unknown as MockContext).started).toHaveLength(2);

    const waiting = createPcmQueue(drained);
    const other = context();
    waiting.enqueue(other, pcm(100), RATE);
    waiting.stop();
    vi.advanceTimersByTime(START_WAIT_MS);
    expect((other as unknown as MockContext).started).toHaveLength(0);
    expect(waiting.active).toBe(false);
    expect(drained).not.toHaveBeenCalled();
  });

  it("takes the deployment's start buffer, and plays at once with none", () => {
    configureVoiceStart({ bufferMs: 0 });
    const ctx = context();
    createPcmQueue(vi.fn()).enqueue(ctx, pcm(100), RATE);
    expect((ctx as unknown as MockContext).started).toHaveLength(1);

    configureVoiceStart({ bufferMs: 1000, maxWaitMs: 600 });
    const other = context();
    const queue = createPcmQueue(vi.fn());
    queue.enqueue(other, pcm(500), RATE);
    vi.advanceTimersByTime(START_WAIT_MS);
    expect((other as unknown as MockContext).started).toHaveLength(0);
    vi.advanceTimersByTime(600 - START_WAIT_MS);
    expect((other as unknown as MockContext).started).toHaveLength(1);

    // Out of range: the defaults.
    configureVoiceStart({ bufferMs: -1, maxWaitMs: 99_999 });
    const third = context();
    createPcmQueue(vi.fn()).enqueue(third, pcm(START_BUFFER_MS), RATE);
    expect((third as unknown as MockContext).started).toHaveLength(1);
  });

  it("F3: a voice that runs dry in the middle goes on at once, and a stop starts afresh", () => {
    const queue = createPcmQueue(vi.fn());
    const ctx = context();
    const started = (ctx as unknown as MockContext).started;
    queue.enqueue(ctx, pcm(START_BUFFER_MS), RATE);
    expect(started).toHaveLength(1);
    // The queue runs dry; the stream goes on at its own pace.
    (ctx as unknown as MockContext).sources[0].onended?.();
    expect(queue.active).toBe(false);
    queue.enqueue(ctx, pcm(60), RATE);
    expect(started).toHaveLength(2);

    queue.stop();
    queue.enqueue(ctx, pcm(60), RATE);
    expect(started).toHaveLength(2);
    vi.advanceTimersByTime(START_WAIT_MS);
    expect(started).toHaveLength(3);
  });

  it("keeps waiting audio when paused, to be said again", () => {
    const queue = createPcmQueue(vi.fn());
    const ctx = context();
    const first = pcm(100);
    queue.enqueue(ctx, first, RATE);
    expect(queue.pause(ctx)).toEqual({
      chunks: [{ audio: first, sampleRate: RATE }],
      playedAt: null,
    });
    expect(queue.active).toBe(false);
  });
});

describe("pausing a voice the user talks over", () => {
  /** A phrase, a 200 ms gap, and the next phrase, playing from 0.03 s. */
  const speaking = () => {
    const queue = createPcmQueue(vi.fn());
    const mock = new MockContext();
    const ctx = mock as unknown as AudioContext;
    const chunks = [spoken(400), pcm(200), spoken(300), spoken(300)];
    for (const [at, audio] of chunks.entries())
      queue.enqueue(
        ctx,
        audio,
        RATE,
        at === 0 ? "Erster Satz. Zweiter." : undefined,
      );
    expect(mock.started).toHaveLength(4);
    return { queue, mock, ctx, chunks };
  };

  it("goes back to the start of the phrase it was in, keeping a moment of the gap", () => {
    const { queue, mock, ctx, chunks } = speaking();
    // 100 ms into the last chunk.
    mock.currentTime = 0.03 + 1.0;

    const paused = queue.pause(ctx);

    expect(paused.chunks).toEqual([
      { audio: slicePcm16(chunks[1], (RATE * 160) / 1000), sampleRate: RATE },
      { audio: chunks[2], sampleRate: RATE },
      { audio: chunks[3], sampleRate: RATE },
    ]);
    expect(paused.playedAt).toBeCloseTo(0.03 + 0.4 + 0.16, 6);
    expect(queue.active).toBe(false);
  });

  it("goes on from the start of the chunk playing when there is no gap in reach", () => {
    const { queue, mock, ctx, chunks } = speaking();
    // In the phrase before the gap: nothing quiet before it.
    mock.currentTime = 0.03 + 0.3;
    const paused = queue.pause(ctx);
    expect(paused.chunks.map(({ audio }) => audio)).toEqual(chunks);
    expect(paused.playedAt).toBeCloseTo(0.03, 6);
  });

  it("fades out over 25 ms instead of cutting the voice off, and is up again for what plays next", () => {
    const { queue, mock, ctx } = speaking();
    mock.currentTime = 0.5;
    queue.pause(ctx);

    const { gain } = mock.gains[0];
    const faded = expect.closeTo(0.525, 9);
    expect(gain.linearRampToValueAtTime).toHaveBeenCalledWith(0, faded);
    expect(gain.setValueAtTime).toHaveBeenLastCalledWith(
      1,
      expect.closeTo(0.53, 9),
    );
    for (const source of mock.sources)
      expect(source.stop).toHaveBeenCalledWith(faded);
    // What plays next starts no earlier than 30 ms ahead: at full level.
    queue.enqueue(ctx, spoken(500), RATE);
    expect(mock.started.at(-1)?.at).toBeCloseTo(0.53, 9);
  });

  /** Queues `paused` again at `at`, as a voice that goes on does. */
  const goOn = (
    queue: ReturnType<typeof createPcmQueue>,
    mock: MockContext,
    paused: { chunks: { audio: string; sampleRate: number; text?: string }[] },
    at: number,
  ) => {
    mock.currentTime = at;
    for (const chunk of paused.chunks)
      queue.enqueue(
        mock as unknown as AudioContext,
        chunk.audio,
        chunk.sampleRate,
        chunk.text,
      );
    queue.flush();
  };

  it("paused again before it passed a new phrase start, goes on from where it was, never from the same onset", () => {
    const { queue, mock, ctx, chunks } = speaking();
    mock.currentTime = 0.03 + 1.0;
    const first = queue.pause(ctx);
    // Goes on with the gap's last 40 ms, then the phrase from 5.07 s.
    goOn(queue, mock, first, 5);
    // A sound pauses it again 60 ms into the phrase, and again after that.
    mock.currentTime = 5.03 + 0.04 + 0.06;
    const again = queue.pause(ctx);
    expect(again.chunks).toEqual([
      { audio: slicePcm16(chunks[2], (RATE * 60) / 1000), sampleRate: RATE },
      { audio: chunks[3], sampleRate: RATE },
    ]);
    expect(again.playedAt).toBeCloseTo(5.13, 6);
    goOn(queue, mock, again, 9);
    mock.currentTime = 9.03 + 0.05;
    const third = queue.pause(ctx);
    expect(third.chunks[0]).toEqual({
      audio: slicePcm16(chunks[2], (RATE * 110) / 1000),
      sampleRate: RATE,
    });
  });

  it("paused while nothing plays, still goes back to the start of the reply that comes next", () => {
    const queue = createPcmQueue(vi.fn());
    const mock = new MockContext();
    const ctx = mock as unknown as AudioContext;
    // A cough during a wait line, before the answer's audio.
    expect(queue.pause(ctx)).toEqual({ chunks: [], playedAt: null });
    const answer = [spoken(400), spoken(300)];
    for (const audio of answer) queue.enqueue(ctx, audio, RATE);
    // An echo pauses it 100 ms into the answer's second chunk.
    mock.currentTime = 0.03 + 0.5;
    expect(queue.pause(ctx).chunks.map(({ audio }) => audio)).toEqual(answer);
  });

  it("after going on, goes back to a phrase start it has passed since", () => {
    const { queue, mock, ctx, chunks } = speaking();
    // In the first phrase: from the start of its chunk.
    mock.currentTime = 0.03 + 0.3;
    const first = queue.pause(ctx);
    goOn(queue, mock, first, 5);
    // 100 ms into the last chunk, after the gap it said again.
    mock.currentTime = 5.03 + 1.0;
    expect(queue.pause(ctx).chunks[0]).toEqual({
      audio: slicePcm16(chunks[1], (RATE * 160) / 1000),
      sampleRate: RATE,
    });
  });
});

/**
 * Replays a stream as it arrived, [ms after the first chunk, ms of audio],
 * with the context's clock running, and returns the silences inside it and
 * when its first sound starts, in ms.
 */
function replay(stream: [number, number][]) {
  const mock = new MockContext();
  const base = Date.now();
  Object.defineProperty(mock, "currentTime", {
    get: () => (Date.now() - base) / 1000,
  });
  const queue = createPcmQueue(vi.fn());
  const ctx = mock as unknown as AudioContext;
  for (const [at, ms] of stream) {
    vi.advanceTimersByTime(at - (Date.now() - base));
    queue.enqueue(ctx, pcm(ms), RATE);
  }
  queue.flush();
  const gaps = mock.started
    .slice(1)
    .map((chunk, i) => {
      const before = mock.started[i];
      return Math.round((chunk.at - before.at - before.duration) * 1000);
    })
    .filter((gap) => gap > 0);
  return { gaps, first: Math.round(mock.started[0].at * 1000) };
}

/** The rest of a sentence, faster than it plays as on staging: 2 s in 0.4 s. */
const rest = (from: number): [number, number][] =>
  Array.from({ length: 20 }, (_, i) => [from + i * 20, 100]);

it("takes base64 as the browser decodes it, unpadded too", () => {
  const ctx = context();
  expect(createPcmQueue(vi.fn()).enqueue(ctx, "AQIDBA", RATE)).toBe(true);
  expect(createPcmQueue(vi.fn()).enqueue(ctx, "AQID", RATE)).toBe(false);
});

describe("streams as measured", () => {
  it("staging's voice (small chunks, steady): no silence, first sound within 0.1 s", () => {
    // A reply on MS staging, 2026-11-20: the first 12 chunks.
    const { gaps, first } = replay([
      [0, 40],
      [0, 40],
      [19, 120],
      [19, 40],
      [35, 40],
      [35, 40],
      [38, 40],
      [54, 40],
      [54, 80],
      [83, 120],
      [101, 40],
      [101, 40],
      ...rest(120),
    ]);
    expect(gaps).toEqual([]);
    expect(first).toBeLessThanOrEqual(100);
  });

  it.each([290, 450, 550])(
    "the local voice's first pause of %i ms after 200 ms of audio: no silence",
    (pause) => {
      const { gaps, first } = replay([[0, 171], [0, 29], ...rest(pause)]);
      expect(gaps).toEqual([]);
      expect(first).toBeLessThanOrEqual(START_WAIT_MS + 30);
    },
  );

  it("a pause longer than the wait and the audio it holds leaves only the excess", () => {
    // The longest pause measured on 2026-11-18.
    const { gaps } = replay([[0, 171], [0, 29], ...rest(736)]);
    expect(gaps).toEqual([736 - START_WAIT_MS - 200]);
  });
});

describe("the shared playback context after a phone lock", () => {
  const SAFARI_UA =
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15";

  /** Runs from creation; after `lock()` it says "running" with a standing clock. */
  class LockableContext {
    static last: LockableContext | undefined;
    state: AudioContextState = "running";
    private standsAt: number | null = null;
    private offset = 0;
    /** Suspend and resume leave the clock standing, as the phone did at times. */
    wedged = false;
    constructor() {
      LockableContext.last = this;
    }
    get currentTime() {
      return this.standsAt ?? Date.now() / 1000 - this.offset;
    }
    lock() {
      this.standsAt = this.currentTime;
    }
    suspend = vi.fn(async () => {
      this.state = "suspended";
    });
    resume = vi.fn(async () => {
      if (
        this.state === "suspended" &&
        this.standsAt !== null &&
        !this.wedged
      ) {
        this.offset = Date.now() / 1000 - this.standsAt;
        this.standsAt = null;
      }
      this.state = "running";
    });
  }

  beforeEach(() => {
    vi.resetModules();
    vi.stubGlobal("navigator", { userAgent: SAFARI_UA });
    vi.stubGlobal("AudioContext", LockableContext);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("starts its standing clock again once the page is shown", async () => {
    const { resumePlaybackContext } = await import("./pcmPlayback");
    await resumePlaybackContext();
    const playback = LockableContext.last!;

    setPageVisibility("hidden");
    playback.lock();
    setPageVisibility("visible");
    await vi.advanceTimersByTimeAsync(2000);

    const before = playback.currentTime;
    vi.advanceTimersByTime(500);
    expect(playback.currentTime).toBeGreaterThan(before);
    expect(playback.state).toBe("running");
  });

  it("hands read aloud a moving clock when it is tapped right after unlocking", async () => {
    const { resumePlaybackContext } = await import("./pcmPlayback");
    await resumePlaybackContext();
    const playback = LockableContext.last!;
    setPageVisibility("hidden");
    playback.lock();
    setPageVisibility("visible");

    let handed = false;
    const tapped = resumePlaybackContext().then((context) => {
      handed = true;
      return context;
    });
    await vi.advanceTimersByTimeAsync(100);
    // `resume()` alone leaves the clock where it stands.
    expect(handed).toBe(false);
    await vi.advanceTimersByTimeAsync(2000);
    const context = await tapped;

    expect(playback.suspend).toHaveBeenCalledOnce();
    const before = context.currentTime;
    vi.advanceTimersByTime(500);
    expect(context.currentTime).toBeGreaterThan(before);
  });

  it("keeps taking a voice's audio during the moment the revival suspends it", async () => {
    const { resumePlaybackContext, playbackPlays } = await import(
      "./pcmPlayback"
    );
    await resumePlaybackContext();
    const playback = LockableContext.last!;
    playback.resume.mockImplementation(() => new Promise<void>(() => {}));
    setPageVisibility("hidden");
    playback.lock();
    setPageVisibility("visible");
    await vi.advanceTimersByTimeAsync(400);

    expect(playback.state).toBe("suspended");
    expect(playbackPlays(playback as unknown as AudioContext)).toBe(true);
  });

  it("does not hold voices back for good when a resume never settles", async () => {
    const { resumePlaybackContext } = await import("./pcmPlayback");
    await resumePlaybackContext();
    const playback = LockableContext.last!;
    playback.resume.mockImplementationOnce(() => new Promise<void>(() => {}));
    setPageVisibility("hidden");
    playback.lock();
    setPageVisibility("visible");

    let handed = false;
    void resumePlaybackContext().then(() => {
      handed = true;
    });
    await vi.advanceTimersByTimeAsync(3000);
    expect(handed).toBe(true);
  });

  it("tries again when a voice is about to play, after the revival on return did not take", async () => {
    const { resumePlaybackContext, playbackPlays } = await import(
      "./pcmPlayback"
    );
    await resumePlaybackContext();
    const playback = LockableContext.last!;
    playback.wedged = true;
    setPageVisibility("hidden");
    playback.lock();
    setPageVisibility("visible");
    await vi.advanceTimersByTimeAsync(3000);
    const standing = playback.currentTime;
    vi.advanceTimersByTime(500);
    expect(playback.currentTime).toBe(standing);

    playback.wedged = false;
    expect(playbackPlays(playback as unknown as AudioContext)).toBe(true);
    await vi.advanceTimersByTimeAsync(2000);

    const before = playback.currentTime;
    vi.advanceTimersByTime(500);
    expect(playback.currentTime).toBeGreaterThan(before);
  });

  it("does not count a context that is not running as playing while a retry is due", async () => {
    const { resumePlaybackContext, playbackPlays } = await import(
      "./pcmPlayback"
    );
    await resumePlaybackContext();
    const playback = LockableContext.last!;
    playback.wedged = true;
    setPageVisibility("hidden");
    playback.lock();
    setPageVisibility("visible");
    await vi.advanceTimersByTimeAsync(3000);
    vi.advanceTimersByTime(2500);

    playback.state = "interrupted" as AudioContextState;
    expect(playbackPlays(playback as unknown as AudioContext)).toBe(false);
    expect(playback.suspend).toHaveBeenCalledTimes(3);
  });

  it("tries a clock that stays standing again at most every 2 s and five times per return", async () => {
    const { resumePlaybackContext, playbackPlays } = await import(
      "./pcmPlayback"
    );
    await resumePlaybackContext();
    const playback = LockableContext.last!;
    playback.wedged = true;
    setPageVisibility("hidden");
    playback.lock();
    setPageVisibility("visible");
    await vi.advanceTimersByTimeAsync(3000);
    expect(playback.suspend).toHaveBeenCalledTimes(3);

    for (let chunk = 0; chunk < 40; chunk++) {
      playbackPlays(playback as unknown as AudioContext);
      await vi.advanceTimersByTimeAsync(500);
    }

    expect(playback.suspend).toHaveBeenCalledTimes(3 + 5 * 3);
  });

  it("tries again when read aloud is tapped, after the revival on return did not take", async () => {
    const { resumePlaybackContext } = await import("./pcmPlayback");
    await resumePlaybackContext();
    const playback = LockableContext.last!;
    playback.wedged = true;
    setPageVisibility("hidden");
    playback.lock();
    setPageVisibility("visible");
    await vi.advanceTimersByTimeAsync(3000);

    playback.wedged = false;
    const tapped = resumePlaybackContext();
    await vi.advanceTimersByTimeAsync(2000);
    const context = await tapped;

    const before = context.currentTime;
    vi.advanceTimersByTime(500);
    expect(context.currentTime).toBeGreaterThan(before);
  });

  it("leaves a clock alone that moves on after the page is shown", async () => {
    const { resumePlaybackContext } = await import("./pcmPlayback");
    await resumePlaybackContext();
    const playback = LockableContext.last!;

    setPageVisibility("hidden");
    setPageVisibility("visible");
    await vi.advanceTimersByTimeAsync(2000);

    expect(playback.suspend).not.toHaveBeenCalled();
  });
});

/** The page's own context, with a media stream output. */
class StreamContext {
  static last: StreamContext | undefined;
  state: AudioContextState = "running";
  currentTime = 0;
  destination = { name: "speakers" };
  gains: {
    connect: ReturnType<typeof vi.fn>;
    disconnect: ReturnType<typeof vi.fn>;
    gain: ReturnType<typeof gainParam>;
  }[] = [];
  streams: {
    context: StreamContext;
    stream: { getTracks: () => { stop: ReturnType<typeof vi.fn> }[] };
    track: { stop: ReturnType<typeof vi.fn> };
  }[] = [];
  constructor() {
    StreamContext.last = this;
  }
  resume = vi.fn(async () => {});
  suspend = vi.fn(async () => {});
  createMediaStreamDestination() {
    const track = { stop: vi.fn() };
    const node = {
      context: this,
      stream: { getTracks: () => [track] },
      track,
    };
    this.streams.push(node);
    return node;
  }
  createGain() {
    const gain = {
      context: this,
      gain: gainParam(),
      connect: vi.fn(),
      disconnect: vi.fn(),
    };
    this.gains.push(gain);
    return gain;
  }
  createBuffer(_channels: number, length: number, rate: number) {
    return {
      duration: length / rate,
      getChannelData: () => new Float32Array(length),
    };
  }
  createBufferSource() {
    return {
      connect: vi.fn(),
      disconnect: vi.fn(),
      stop: vi.fn(),
      start: vi.fn(),
      buffer: null,
      onended: null,
    };
  }
}

describe("the voice as conversation audio", () => {
  let elements: HTMLAudioElement[];
  let paused: boolean;
  let pauses: number;
  let answer: () => Promise<void>;
  const hadSrcObject = "srcObject" in HTMLMediaElement.prototype;

  beforeEach(() => {
    vi.resetModules();
    vi.stubGlobal("AudioContext", StreamContext);
    if (!hadSrcObject)
      Object.defineProperty(HTMLMediaElement.prototype, "srcObject", {
        configurable: true,
        writable: true,
        value: null,
      });
    elements = [];
    paused = true;
    pauses = 0;
    answer = async () => {
      paused = false;
    };
    vi.spyOn(HTMLMediaElement.prototype, "paused", "get").mockImplementation(
      () => paused,
    );
    vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(function (
      this: HTMLMediaElement,
    ) {
      if (!elements.includes(this)) elements.push(this);
      return answer();
    });
    vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(function (
      this: HTMLMediaElement,
    ) {
      pauses += 1;
      paused = true;
      this.dispatchEvent(new Event("pause"));
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    if (!hadSrcObject)
      delete (HTMLMediaElement.prototype as { srcObject?: unknown }).srcObject;
  });

  /** A microphone with echo cancellation, as the recorder hands it over. */
  const microphone = (track = { readyState: "live" }) =>
    ({ getAudioTracks: () => [track] }) as unknown as MediaStream;

  /** Queues enough audio to start a voice, so its output exists. */
  const speak = (
    playback: import("./pcmPlayback").VoicePlayback,
    { createPcmQueue }: typeof import("./pcmPlayback"),
  ) => createPcmQueue(vi.fn()).enqueue(playback, pcm(500), RATE);
  const sink = (playback: StreamContext) =>
    playback.gains[0].connect.mock.calls.at(-1)?.[0];
  const plays = () =>
    vi.mocked(HTMLMediaElement.prototype.play).mock.calls.length;

  it("plays the voice as a media stream while a microphone with echo cancellation is open, started within the tap", async () => {
    const playback = await import("./pcmPlayback");
    playback.voiceHeardBy(microphone());
    const tapped = playback.resumePlaybackContext();
    expect(elements).toHaveLength(1);
    const context = await tapped;
    speak(context, playback);

    const shared = StreamContext.last!;
    expect(elements[0].srcObject).toBe(shared.streams[0].stream);
    expect(sink(shared)).toBe(shared.streams[0]);
  });

  it("plays through the context's output while no microphone listens, as for read aloud", async () => {
    const playback = await import("./pcmPlayback");
    const context = await playback.resumePlaybackContext();
    speak(context, playback);

    expect(elements).toHaveLength(0);
    const shared = StreamContext.last!;
    expect(sink(shared)).toBe(shared.destination);
  });

  it("moves the voice to the stream when a microphone opens while it plays, leaving the speakers", async () => {
    const playback = await import("./pcmPlayback");
    const context = await playback.resumePlaybackContext();
    speak(context, playback);
    const shared = StreamContext.last!;
    expect(sink(shared)).toBe(shared.destination);

    playback.voiceHeardBy(microphone());
    await vi.advanceTimersByTimeAsync(0);

    expect(shared.gains[0].disconnect).toHaveBeenLastCalledWith();
    expect(sink(shared)).toBe(shared.streams[0]);
  });

  it("releases the element and goes back to the speakers once the microphone closes", async () => {
    const playback = await import("./pcmPlayback");
    const opened = microphone();
    playback.voiceHeardBy(opened);
    const context = await playback.resumePlaybackContext();
    await vi.advanceTimersByTimeAsync(0);
    speak(context, playback);
    const shared = StreamContext.last!;

    playback.voiceNoLongerHeardBy(opened);

    expect(pauses).toBe(1);
    expect(elements[0].srcObject).toBeNull();
    expect(shared.streams[0].track.stop).toHaveBeenCalled();
    expect(sink(shared)).toBe(shared.destination);
  });

  it("makes a new element for the next microphone", async () => {
    const playback = await import("./pcmPlayback");
    const first = microphone();
    playback.voiceHeardBy(first);
    const context = await playback.resumePlaybackContext();
    await vi.advanceTimersByTimeAsync(0);
    playback.voiceNoLongerHeardBy(first);

    playback.voiceHeardBy(microphone());
    await vi.advanceTimersByTimeAsync(0);
    speak(context, playback);

    const shared = StreamContext.last!;
    expect(elements).toHaveLength(2);
    expect(sink(shared)).toBe(shared.streams[1]);
  });

  it("releases the element when a microphone's track ends without being handed back", async () => {
    const playback = await import("./pcmPlayback");
    const track = { readyState: "live" };
    playback.voiceHeardBy(microphone(track));
    const context = await playback.resumePlaybackContext();
    await vi.advanceTimersByTimeAsync(0);
    speak(context, playback);

    track.readyState = "ended";
    await vi.advanceTimersByTimeAsync(5000);

    expect(pauses).toBe(1);
    const shared = StreamContext.last!;
    expect(sink(shared)).toBe(shared.destination);
  });

  it("keeps the voice on the speakers while the microphone closes during a pending start", async () => {
    let start!: () => void;
    answer = () =>
      new Promise<void>((resolve) => {
        start = () => {
          paused = false;
          resolve();
        };
      });
    const playback = await import("./pcmPlayback");
    const opened = microphone();
    playback.voiceHeardBy(opened);
    const context = await playback.resumePlaybackContext();
    speak(context, playback);

    playback.voiceNoLongerHeardBy(opened);
    start();
    elements[0].dispatchEvent(new Event("playing"));
    await vi.advanceTimersByTimeAsync(0);

    const shared = StreamContext.last!;
    expect(sink(shared)).toBe(shared.destination);
  });

  it("plays through the speakers when the element may not play, and moves to the stream on the next tap", async () => {
    answer = () => Promise.reject(new DOMException("", "NotAllowedError"));
    const playback = await import("./pcmPlayback");
    playback.voiceHeardBy(microphone());
    const context = await playback.resumePlaybackContext();
    await vi.advanceTimersByTimeAsync(10_000);
    speak(context, playback);
    const shared = StreamContext.last!;
    expect(sink(shared)).toBe(shared.destination);
    expect(plays()).toBe(1);

    answer = async () => {
      paused = false;
    };
    await playback.resumePlaybackContext();
    await vi.advanceTimersByTimeAsync(0);

    expect(sink(shared)).toBe(shared.streams[0]);
    expect(elements).toHaveLength(1);
  });

  it("stays on the speakers after the browser pauses the element, until the page is shown or the next turn", async () => {
    const playback = await import("./pcmPlayback");
    const opened = microphone();
    playback.voiceHeardBy(opened);
    const context = await playback.resumePlaybackContext();
    await vi.advanceTimersByTimeAsync(0);
    speak(context, playback);
    const shared = StreamContext.last!;

    paused = true;
    elements[0].dispatchEvent(new Event("pause"));
    setPageVisibility("hidden");
    await vi.advanceTimersByTimeAsync(10_000);
    expect(sink(shared)).toBe(shared.destination);
    expect(plays()).toBe(1);

    setPageVisibility("visible");
    await vi.advanceTimersByTimeAsync(0);
    expect(sink(shared)).toBe(shared.streams[0]);

    elements[0].dispatchEvent(new Event("pause"));
    playback.voiceHeardBy(opened);
    await vi.advanceTimersByTimeAsync(0);
    expect(sink(shared)).toBe(shared.streams[0]);
  });

  it("fades out the voice that feeds the stream when it pauses", async () => {
    const playback = await import("./pcmPlayback");
    playback.voiceHeardBy(microphone());
    const context = await playback.resumePlaybackContext();
    await vi.advanceTimersByTimeAsync(0);
    const queue = playback.createPcmQueue(vi.fn());
    queue.enqueue(context, pcm(500), RATE);
    const shared = StreamContext.last!;
    expect(sink(shared)).toBe(shared.streams[0]);

    queue.pause(context);

    expect(shared.gains[0].gain.linearRampToValueAtTime).toHaveBeenCalledWith(
      0,
      expect.any(Number),
    );
  });

  it("plays through the context's output where the browser has no media stream output", async () => {
    vi.stubGlobal(
      "AudioContext",
      class extends StreamContext {
        constructor() {
          super();
          Object.assign(this, { createMediaStreamDestination: undefined });
        }
      },
    );
    const playback = await import("./pcmPlayback");
    playback.voiceHeardBy(microphone());
    const context = await playback.resumePlaybackContext();
    speak(context, playback);

    expect(elements).toHaveLength(0);
    const shared = StreamContext.last!;
    expect(sink(shared)).toBe(shared.destination);
  });

  it("comes back to the media stream from the same tap when the app shell will not open its voice audio", async () => {
    installHostShell(
      { voiceAudio: 1 },
      shellAnswers({
        "voiceAudio.open": () => {
          throw { code: "unavailable", message: "microphone off" };
        },
      }),
    );
    try {
      const playback = await import("./pcmPlayback");
      void playback.openConversationAudio();
      playback.voiceHeardBy(microphone());
      const context = await playback.resumePlaybackContext();
      speak(context, playback);

      const shared = StreamContext.last!;
      expect(context).toBe(shared);
      expect(elements).toHaveLength(1);
      expect(sink(shared)).toBe(shared.streams[0]);
    } finally {
      removeHostShell();
    }
  });

  it("plays through the context's output when the deployment turns the stream off, also from playing", async () => {
    const playback = await import("./pcmPlayback");
    playback.voiceHeardBy(microphone());
    const context = await playback.resumePlaybackContext();
    await vi.advanceTimersByTimeAsync(0);
    speak(context, playback);
    const shared = StreamContext.last!;
    expect(sink(shared)).toBe(shared.streams[0]);

    playback.configureVoiceOutput({ mediaStream: false });
    expect(sink(shared)).toBe(shared.destination);

    playback.voiceHeardBy(microphone());
    await playback.resumePlaybackContext();
    expect(elements).toHaveLength(1);
    expect(sink(shared)).toBe(shared.destination);
  });
});

describe("while the app shell's voice audio has the conversation", () => {
  const microphone = () =>
    ({
      getAudioTracks: () => [{ readyState: "live" }],
    }) as unknown as MediaStream;
  let request: ReturnType<typeof shellAnswers>;
  const shellWith = (answers: Record<string, unknown> = {}) => {
    request = shellAnswers({
      "voiceAudio.open": {
        sampleRate: 16000,
        frameSamples: 512,
        output: "speaker",
        outputDelayMs: 40,
        inputDelayMs: 30,
        microphoneMode: "standard",
      },
      "voiceAudio.play": null,
      "voiceAudio.stop": { unplayed: [] },
      "voiceAudio.close": null,
      ...answers,
    });
    installHostShell({ voiceAudio: 1 }, request);
  };
  const asked = (method: string) =>
    request.mock.calls.filter(([called]) => called === method);

  beforeEach(() => {
    vi.resetModules();
    StreamContext.last = undefined;
    vi.stubGlobal("AudioContext", StreamContext);
    vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
    shellWith();
  });
  afterEach(() => {
    removeHostShell();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("plays the voice through the shell, with no context or element of its own", async () => {
    const playback = await import("./pcmPlayback");
    const shell = await playback.openConversationAudio();
    playback.voiceHeardBy(microphone());

    const voice = await playback.resumePlaybackContext();
    expect(voice).toBe(shell);
    expect(playback.playbackContext()).toBe(shell);
    expect(playback.playbackPlays(voice)).toBe(true);
    const audio = pcm(500);
    expect(playback.createPcmQueue(vi.fn()).enqueue(voice, audio, RATE)).toBe(
      true,
    );
    await vi.advanceTimersByTimeAsync(0);

    expect(StreamContext.last).toBeUndefined();
    expect(HTMLMediaElement.prototype.play).not.toHaveBeenCalled();
    expect(asked("voiceAudio.play")).toEqual([
      ["voiceAudio.play", { id: expect.any(String), audio, sampleRate: RATE }],
    ]);
    expect(playback.playbackOutputDelayMs()).toBe(40);
  });

  it("asks the shell for the deployment's start buffer", async () => {
    const playback = await import("./pcmPlayback");
    playback.configureVoiceStart({ bufferMs: 600, maxWaitMs: 200 });
    await playback.openConversationAudio();
    expect(asked("voiceAudio.open")).toEqual([
      ["voiceAudio.open", { startBufferMs: 600, startMaxWaitMs: 200 }],
    ]);
  });

  it("keeps playing while the shell is interrupted: it keeps the voice queued", async () => {
    const playback = await import("./pcmPlayback");
    const shell = await playback.openConversationAudio();
    emitHostShellEvent("voiceAudio.interrupted", { reason: "system" });
    expect(playback.playbackPlays(shell ?? undefined)).toBe(true);
  });

  it("waits for a shell that is still opening before it plays anything", async () => {
    let answer!: (value: unknown) => void;
    shellWith({
      "voiceAudio.open": () => new Promise((resolve) => (answer = resolve)),
    });
    const playback = await import("./pcmPlayback");
    const opening = playback.openConversationAudio();
    const unlocked = playback.resumePlaybackContext();
    await vi.advanceTimersByTimeAsync(0);
    answer({ sampleRate: 16000, frameSamples: 512 });

    expect(await unlocked).toBe(await opening);
    expect(StreamContext.last).toBeUndefined();
  });

  it("hands read aloud the page's own context once the conversation ended while the shell opened", async () => {
    let answer!: (value: unknown) => void;
    shellWith({
      "voiceAudio.open": () => new Promise((resolve) => (answer = resolve)),
    });
    const playback = await import("./pcmPlayback");
    const held = playback.holdConversationAudio();
    void playback.openConversationAudio();
    const unlocked = playback.resumePlaybackContext();
    held();
    await vi.advanceTimersByTimeAsync(0);
    // Read aloud, after the conversation, while the open is still answered.
    const readAloud = playback.resumePlaybackContext();
    expect(StreamContext.last).toBeDefined();
    answer({ sampleRate: 16000, frameSamples: 512 });

    expect(await readAloud).toBe(StreamContext.last);
    expect(await unlocked).toBe(StreamContext.last);
  });

  it("opens the shell's voice audio again for the conversation after the shell closed it", async () => {
    const playback = await import("./pcmPlayback");
    playback.holdConversationAudio();
    await playback.openConversationAudio();
    emitHostShellEvent("voiceAudio.closed", { reason: "mediaServicesReset" });
    expect(playback.playbackContext()).toBeUndefined();

    const again = await playback.resumePlaybackContext();
    expect(asked("voiceAudio.open")).toHaveLength(2);
    expect(playback.playbackContext()).toBe(again);
    expect(again.state).toBe("running");
    expect(StreamContext.last).toBeUndefined();
  });

  it("waits for the person's next start after the system advised against going on", async () => {
    const playback = await import("./pcmPlayback");
    playback.holdConversationAudio();
    const first = await playback.openConversationAudio();
    emitHostShellEvent("voiceAudio.closed", { reason: "interrupted" });

    expect(playback.conversationShellAudio()).toBe(first);
    expect((await playback.resumePlaybackContext()).state).toBe("closed");
    expect(asked("voiceAudio.open")).toHaveLength(1);
    expect(StreamContext.last).toBeUndefined();

    const again = await playback.openConversationAudio();
    expect(again?.state).toBe("running");
    expect(playback.conversationShellAudio()).toBe(again);
  });

  it("plays what is queued at once through the shell when told nothing more is coming", async () => {
    shellWith({ "voiceAudio.flush": null });
    const playback = await import("./pcmPlayback");
    const shell = await playback.openConversationAudio();
    const queue = playback.createPcmQueue(vi.fn());
    queue.enqueue(shell!, pcm(100), RATE);
    queue.flush();
    await vi.advanceTimersByTimeAsync(0);
    expect(asked("voiceAudio.flush")).toHaveLength(1);
  });

  it("plays the conversation itself when the shell will not open again after closing it", async () => {
    const playback = await import("./pcmPlayback");
    playback.holdConversationAudio();
    await playback.openConversationAudio();
    emitHostShellEvent("voiceAudio.closed", { reason: "failed" });
    shellWith({
      "voiceAudio.open": () => {
        throw { code: "unavailable", message: "cannot start" };
      },
    });

    expect(await playback.conversationShellAudio()).toBeNull();
    await vi.advanceTimersByTimeAsync(0);
    expect(StreamContext.last?.resume).toHaveBeenCalled();
    expect(playback.playbackContext()).toBe(StreamContext.last);
  });

  it("silences a context left from read aloud while the shell has the conversation, and hands it back after", async () => {
    const playback = await import("./pcmPlayback");
    const page =
      (await playback.resumePlaybackContext()) as unknown as StreamContext;
    const held = playback.holdConversationAudio();
    await playback.openConversationAudio();
    expect(page.suspend).toHaveBeenCalled();

    held();
    await vi.advanceTimersByTimeAsync(0);
    expect(asked("voiceAudio.close")).toHaveLength(1);
    expect(playback.playbackContext()).toBe(page);
    expect(await playback.resumePlaybackContext()).toBe(page);
    expect(page.resume).toHaveBeenCalledTimes(2);
    expect(StreamContext.last).toBe(page);
  });

  it("keeps the conversation's audio for a composer shown anew, and closes it after the last", async () => {
    const playback = await import("./pcmPlayback");
    const shown = playback.holdConversationAudio();
    await playback.openConversationAudio();

    shown();
    const again = playback.holdConversationAudio();
    await vi.advanceTimersByTimeAsync(0);
    expect(asked("voiceAudio.close")).toHaveLength(0);
    expect(playback.playbackContext()).not.toBeUndefined();

    again();
    await vi.advanceTimersByTimeAsync(0);
    expect(asked("voiceAudio.close")).toHaveLength(1);
    expect(playback.playbackContext()).toBeUndefined();
  });

  it("does not close a conversation that starts while the last one's close is still due", async () => {
    const playback = await import("./pcmPlayback");
    playback.holdConversationAudio()();
    const opening = playback.openConversationAudio();
    await vi.advanceTimersByTimeAsync(0);
    playback.holdConversationAudio();

    expect((await opening)?.state).toBe("running");
    expect(asked("voiceAudio.close")).toHaveLength(0);
  });

  it("plays as before where the shell will not open its voice audio", async () => {
    shellWith({
      "voiceAudio.open": () => {
        throw { code: "unavailable", message: "microphone off" };
      },
    });
    const playback = await import("./pcmPlayback");
    expect(await playback.openConversationAudio()).toBeNull();
    const context = await playback.resumePlaybackContext();
    expect(context).toBe(StreamContext.last);
    expect(playback.playbackContext()).toBe(context);
  });

  it("plays as before where the deployment turns the shell's voice off", async () => {
    const playback = await import("./pcmPlayback");
    playback.configureVoiceOutput({ shellVoice: false });
    expect(await playback.openConversationAudio()).toBeNull();
    expect(asked("voiceAudio.open")).toHaveLength(0);
    expect(StreamContext.last).toBeUndefined();
    await playback.resumePlaybackContext();
    expect(StreamContext.last).toBeDefined();
  });
});
