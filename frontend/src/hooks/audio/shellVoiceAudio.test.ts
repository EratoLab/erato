import { afterEach, describe, expect, it, vi } from "vitest";

import { registerWorkInProgress } from "@/lib/chunkLoadRecovery";
import {
  emitHostShellEvent,
  installHostShell,
  removeHostShell,
  shellAnswers,
} from "@/test/hostShellStub";
import { pcm16 } from "@/test/pcm16";

import { slicePcm16 } from "./audio-pcm-codec";
import {
  closeShellVoiceAudio,
  createShellVoiceQueue,
  openShellVoiceAudio,
  lostShellVoiceAudio,
  settledShellVoiceAudio,
  shellVoiceAudio,
} from "./shellVoiceAudio";

vi.mock("@/lib/chunkLoadRecovery", () => ({
  registerWorkInProgress: vi.fn(),
}));

const OPENED = {
  sampleRate: 16000,
  frameSamples: 512,
  output: "speaker",
  outputDelayMs: 40,
  inputDelayMs: 30,
  microphoneMode: "standard",
};
const START = { bufferMs: 400, maxWaitMs: 350 };
const RATE = 24000;

/** Base64 PCM of `ms` milliseconds of silence. */
const pcm = (ms: number) => pcm16(new Array((RATE * ms) / 1000).fill(0));
/** Base64 PCM of `ms` milliseconds of a voice at speaking level. */
const spoken = (ms: number) =>
  pcm16(
    Array.from({ length: (RATE * ms) / 1000 }, (_, at) =>
      at % 2 === 0 ? 8000 : -8000,
    ),
  );

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

function voiceShell(answers: Record<string, unknown> = {}, version = 1) {
  return installHostShell(
    { voiceAudio: version },
    shellAnswers({
      "voiceAudio.open": OPENED,
      "voiceAudio.play": null,
      "voiceAudio.stop": { unplayed: [] },
      "voiceAudio.flush": null,
      "voiceAudio.close": null,
      ...answers,
    }),
  );
}

async function opened(answers: Record<string, unknown> = {}, version = 1) {
  const request = voiceShell(answers, version);
  const voice = await openShellVoiceAudio(START);
  if (!voice) throw new Error("the shell's voice audio did not open");
  return { request, voice };
}

const asked = (request: ReturnType<typeof voiceShell>, method: string) =>
  request.mock.calls.filter(([called]) => called === method);
const played = (request: ReturnType<typeof voiceShell>) =>
  asked(request, "voiceAudio.play").map(
    ([, params]) => params as { id: string; audio: string },
  );

/** An answer the test gives when it wants to. */
function later() {
  const answers: ((value: unknown) => void)[] = [];
  return {
    answer: () => new Promise((resolve) => answers.push(resolve)),
    give: (value: unknown = null) => answers.shift()?.(value),
  };
}

afterEach(async () => {
  closeShellVoiceAudio();
  await settle();
  removeHostShell();
});

describe("opening the app shell's voice audio", () => {
  it("opens it once for a conversation, with the page's start buffer", async () => {
    const { request, voice } = await opened();

    expect(asked(request, "voiceAudio.open")).toEqual([
      ["voiceAudio.open", { startBufferMs: 400, startMaxWaitMs: 350 }],
    ]);
    expect(voice).toMatchObject({
      sampleRate: 16000,
      frameSamples: 512,
      outputDelayMs: 40,
      inputDelayMs: 30,
      state: "running",
    });
    expect(shellVoiceAudio()).toBe(voice);
    expect(await openShellVoiceAudio(START)).toBe(voice);
    expect(request).toHaveBeenCalledTimes(1);
    const reloadGuard = vi.mocked(registerWorkInProgress).mock.calls[0][0];
    expect(reloadGuard()).toBe(true);
    closeShellVoiceAudio();
    expect(reloadGuard()).toBe(false);
  });

  it("leaves the page's own audio where the shell does not offer it or will not open it", async () => {
    const request = installHostShell({ haptics: 1 });
    expect(await openShellVoiceAudio(START)).toBeNull();
    expect(request).not.toHaveBeenCalled();

    voiceShell({
      "voiceAudio.open": () => {
        throw { code: "unavailable", message: "microphone off" };
      },
    });
    const opening = openShellVoiceAudio(START);
    expect(settledShellVoiceAudio()).toBe(opening);
    expect(await opening).toBeNull();
    expect(shellVoiceAudio()).toBeNull();
    expect(settledShellVoiceAudio()).toBeNull();
  });

  it("keeps the one engine when the conversation stops and starts again while it opens", async () => {
    const open = later();
    const request = voiceShell({ "voiceAudio.open": open.answer });
    const first = openShellVoiceAudio(START);
    await settle();
    closeShellVoiceAudio();
    const again = openShellVoiceAudio(START);
    open.give(OPENED);

    expect(again).toBe(first);
    const voice = await again;
    expect(voice?.state).toBe("running");
    expect(shellVoiceAudio()).toBe(voice);
    expect(asked(request, "voiceAudio.open")).toHaveLength(1);
    expect(asked(request, "voiceAudio.close")).toHaveLength(0);
  });

  it("lets go of an open that the conversation ended meanwhile, without the page taking over", async () => {
    const open = later();
    const request = voiceShell({ "voiceAudio.open": open.answer });
    const opening = openShellVoiceAudio(START);
    await settle();
    closeShellVoiceAudio();
    open.give(OPENED);

    const voice = await opening;
    expect(voice?.state).toBe("closed");
    expect(shellVoiceAudio()).toBeNull();
    await settle();
    expect(asked(request, "voiceAudio.close")).toHaveLength(1);
  });

  it("gives back an engine the shell closed while it opened", async () => {
    const open = later();
    const request = voiceShell({ "voiceAudio.open": open.answer });
    const opening = openShellVoiceAudio(START);
    await settle();
    emitHostShellEvent("voiceAudio.closed", { reason: "failed" });
    open.give(OPENED);

    expect(await opening).toBeNull();
    await settle();
    expect(asked(request, "voiceAudio.close")).toHaveLength(1);
  });

  it("hears the shell's events for a new session only from its own open on", async () => {
    const close = later();
    const request = voiceShell({ "voiceAudio.close": close.answer });
    const first = await openShellVoiceAudio(START);
    const queue = createShellVoiceQueue(vi.fn());
    queue.enqueue(first!, { audio: pcm(100), sampleRate: RATE });
    await settle();
    const [old] = played(request);
    closeShellVoiceAudio();
    const opening = openShellVoiceAudio(START);
    await settle();
    // The engine closed before reports its close before answering it.
    emitHostShellEvent("voiceAudio.closed", { reason: "failed" });
    close.give();
    const voice = await opening;

    expect(voice?.state).toBe("running");
    queue.enqueue(voice!, { audio: pcm(100), sampleRate: RATE });
    await settle();
    expect(played(request)[1].id).not.toBe(old.id);
    closeShellVoiceAudio();
    await settle();
    close.give();
  });

  it("sends each request only once the one before it is answered", async () => {
    const play = later();
    const { request, voice } = await opened({ "voiceAudio.play": play.answer });
    const sent = () => request.mock.calls.slice(1).map(([method]) => method);
    const queue = createShellVoiceQueue(vi.fn());
    queue.enqueue(voice, { audio: pcm(100), sampleRate: RATE });
    queue.enqueue(voice, { audio: pcm(100), sampleRate: RATE });
    await settle();
    expect(sent()).toEqual(["voiceAudio.play"]);

    play.give();
    await settle();
    expect(sent()).toEqual(["voiceAudio.play", "voiceAudio.play"]);

    // Stopped before its turn: never sent.
    queue.enqueue(voice, { audio: pcm(100), sampleRate: RATE });
    queue.stop();
    play.give();
    await settle();
    expect(sent()).toEqual([
      "voiceAudio.play",
      "voiceAudio.play",
      "voiceAudio.stop",
    ]);
  });

  it("sends no stop for pieces that never reached the shell", async () => {
    const { request, voice } = await opened();
    const queue = createShellVoiceQueue(vi.fn());
    queue.enqueue(voice, { audio: pcm(100), sampleRate: RATE });
    queue.stop();
    await settle();
    expect(request.mock.calls.slice(1)).toEqual([]);
  });
});

describe("the voice through the app shell", () => {
  it("passes the voice's base64 through as it is, and fits what the shell takes", async () => {
    const { request, voice } = await opened();
    const queue = createShellVoiceQueue(vi.fn());
    const audio = pcm(200);

    expect(queue.enqueue(voice, { audio, sampleRate: RATE })).toBe(true);
    expect(queue.active).toBe(true);
    // Over 960,000 bytes: 20 s at 24 kHz.
    expect(queue.enqueue(voice, { audio: pcm(20_001), sampleRate: RATE })).toBe(
      false,
    );
    expect(queue.enqueue(voice, { audio: pcm(5), sampleRate: RATE })).toBe(
      true,
    );
    // Unpadded, or not base64 at all: the shell would refuse it.
    for (const broken of ["AQIDBA", "AQIDBAUGB", "AQ ID"])
      expect(queue.enqueue(voice, { audio: broken, sampleRate: RATE })).toBe(
        false,
      );
    await settle();

    const [whole, short] = played(request);
    expect(whole).toEqual({ id: expect.any(String), audio, sampleRate: RATE });
    // Under the shell's 10 ms, silence follows the piece.
    expect(globalThis.atob(short.audio)).toHaveLength((RATE / 100) * 2);
  });

  it("logs each piece once as it starts to be heard, and drains once all are heard", async () => {
    const { request, voice } = await opened();
    const drained = vi.fn();
    const scheduled = vi.fn();
    const queue = createShellVoiceQueue(drained, scheduled);
    queue.enqueue(voice, { audio: pcm(500), sampleRate: RATE, text: "Hallo." });
    queue.enqueue(voice, { audio: pcm(250), sampleRate: RATE });
    await settle();
    const [first, second] = played(request);

    emitHostShellEvent("voiceAudio.started", { id: first.id, at: 1_000_000 });
    expect(scheduled).toHaveBeenLastCalledWith("Hallo.", 1000, 1000.5);
    emitHostShellEvent("voiceAudio.played", {
      id: first.id,
      at: 1_000_500,
      durationMs: 500,
    });
    emitHostShellEvent("voiceAudio.started", { id: second.id, at: 1_000_500 });
    expect(scheduled).toHaveBeenLastCalledWith(undefined, 1000.5, 1000.75);
    // After an interruption the shell plays the piece again from its start:
    // its passage goes on from there.
    emitHostShellEvent("voiceAudio.started", { id: second.id, at: 1_009_000 });
    expect(scheduled).toHaveBeenLastCalledWith("Hallo.", 1008.5, 1009.25, true);
    emitHostShellEvent("voiceAudio.played", {
      id: second.id,
      at: 1_009_250,
      durationMs: 250,
    });
    expect(scheduled).toHaveBeenCalledTimes(3);
    expect(drained).toHaveBeenCalledOnce();
    expect(queue.active).toBe(false);
  });

  it("does not say again what the shell heard to its end before a pause", async () => {
    let unplayed: string[] = [];
    const { request, voice } = await opened({
      "voiceAudio.stop": () => ({ unplayed }),
    });
    const queue = createShellVoiceQueue(vi.fn());
    const chunks = [pcm(100), pcm(200), pcm(300)].map((audio) => ({
      audio,
      sampleRate: RATE,
    }));
    for (const chunk of chunks) queue.enqueue(voice, chunk);
    await settle();
    const ids = played(request).map(({ id }) => id);
    // The first piece ended just before the stop; its event is still on its way.
    unplayed = [ids[1], ids[2]];

    const held = queue.pause().chunks;
    expect(held).toEqual(chunks);
    expect(queue.active).toBe(false);
    for (const chunk of held) queue.enqueue(voice, chunk);
    await settle();

    expect(held).toEqual(chunks);
    expect(
      played(request)
        .slice(3)
        .map(({ audio }) => audio),
    ).toEqual([chunks[1].audio, chunks[2].audio]);
    expect(queue.active).toBe(true);
  });

  it("goes back to the start of the phrase it was in, from what the shell said it played", async () => {
    const { request, voice } = await opened();
    const scheduled = vi.fn();
    const queue = createShellVoiceQueue(vi.fn(), scheduled);
    const chunks = [spoken(300), pcm(200), spoken(300), spoken(300)].map(
      (audio, at) => ({
        audio,
        sampleRate: RATE,
        ...(at === 0 ? { text: "Erster Satz. Zweiter." } : {}),
      }),
    );
    for (const chunk of chunks) queue.enqueue(voice, chunk);
    await settle();
    const ids = played(request).map(({ id }) => id);
    // The third piece has played for 100 ms.
    const start = Date.now() - 600;
    const ends = [300, 500, 800];
    emitHostShellEvent("voiceAudio.started", { id: ids[0], at: start });
    for (const [at, end] of ends.slice(0, 2).entries()) {
      emitHostShellEvent("voiceAudio.played", {
        id: ids[at],
        at: start + end,
        durationMs: end - (ends[at - 1] ?? 0),
      });
      emitHostShellEvent("voiceAudio.started", {
        id: ids[at + 1],
        at: start + end,
      });
    }

    const paused = queue.pause();

    expect(paused.chunks).toEqual([
      { ...chunks[1], audio: slicePcm16(chunks[1].audio, (RATE * 160) / 1000) },
      chunks[2],
      chunks[3],
    ]);
    expect(paused.playedAt).toBeCloseTo((start + 300 + 160) / 1000, 6);
    // Said again, with nothing skipped as heard before the pause.
    for (const chunk of paused.chunks) queue.enqueue(voice, chunk);
    await settle();
    expect(
      played(request)
        .slice(4)
        .map(({ audio }) => audio),
    ).toEqual(paused.chunks.map(({ audio }) => audio));
  });

  /** Reports `ids` heard back to back from `start`, `ms` each, the last one begun. */
  const heardFrom = (ids: string[], ms: number[], start: number) => {
    let at = start;
    emitHostShellEvent("voiceAudio.started", { id: ids[0], at });
    for (const [index, length] of ms.entries()) {
      at += length;
      emitHostShellEvent("voiceAudio.played", {
        id: ids[index],
        at,
        durationMs: length,
      });
      emitHostShellEvent("voiceAudio.started", { id: ids[index + 1], at });
    }
    return at;
  };

  it("paused again before a new phrase start, goes on from where it was, not from the same onset", async () => {
    const { request, voice } = await opened();
    const clock = vi.spyOn(Date, "now");
    try {
      const queue = createShellVoiceQueue(vi.fn());
      const chunks = [spoken(300), pcm(200), spoken(300)].map((audio) => ({
        audio,
        sampleRate: RATE,
      }));
      for (const chunk of chunks) queue.enqueue(voice, chunk);
      await settle();
      const first = played(request).map(({ id }) => id);
      clock.mockReturnValue(heardFrom(first, [300, 200], 1_000_000) + 100);
      const paused = queue.pause();
      for (const chunk of paused.chunks) queue.enqueue(voice, chunk);
      await settle();
      // The gap's last 40 ms, then the phrase, which is paused 60 ms in.
      const again = played(request)
        .slice(3)
        .map(({ id }) => id);
      clock.mockReturnValue(heardFrom(again, [40], 2_000_000) + 60);

      expect(queue.pause().chunks).toEqual([
        {
          audio: slicePcm16(chunks[2].audio, (RATE * 60) / 1000),
          sampleRate: RATE,
        },
      ]);
    } finally {
      clock.mockRestore();
    }
  });

  it("paused while nothing plays, still goes back to the start of the reply that comes next", async () => {
    const { request, voice } = await opened();
    const clock = vi.spyOn(Date, "now");
    try {
      const queue = createShellVoiceQueue(vi.fn());
      // A cough during a wait line, before the answer's audio.
      expect(queue.pause()).toEqual({ chunks: [], playedAt: null });
      const answer = [spoken(400), spoken(300)].map((audio) => ({
        audio,
        sampleRate: RATE,
      }));
      for (const chunk of answer) queue.enqueue(voice, chunk);
      await settle();
      const ids = played(request).map(({ id }) => id);
      clock.mockReturnValue(heardFrom(ids, [400], 1_000_000) + 100);
      expect(queue.pause().chunks).toEqual(answer);
    } finally {
      clock.mockRestore();
    }
  });

  it("takes a few ms between the shell's reports of two pieces for no silence", async () => {
    const { request, voice } = await opened();
    const clock = vi.spyOn(Date, "now");
    try {
      const queue = createShellVoiceQueue(vi.fn());
      // A 110 ms dip inside a word; the next piece reported 12 ms late.
      const chunks = [spoken(300), pcm(110), spoken(300)].map((audio) => ({
        audio,
        sampleRate: RATE,
      }));
      for (const chunk of chunks) queue.enqueue(voice, chunk);
      await settle();
      const ids = played(request).map(({ id }) => id);
      const start = 1_000_000;
      heardFrom(ids.slice(0, 2), [300], start);
      emitHostShellEvent("voiceAudio.played", {
        id: ids[1],
        at: start + 410,
        durationMs: 110,
      });
      emitHostShellEvent("voiceAudio.started", { id: ids[2], at: start + 422 });
      clock.mockReturnValue(start + 522);
      // No phrase start in the dip: back to the reply's own start.
      expect(queue.pause().chunks).toEqual(chunks);
    } finally {
      clock.mockRestore();
    }
  });

  it("forgets what was heard before a pause once the queue is stopped", async () => {
    let unplayed: string[] = [];
    const { request, voice } = await opened({
      "voiceAudio.stop": () => ({ unplayed }),
    });
    const queue = createShellVoiceQueue(vi.fn());
    const chunk = { audio: pcm(100), sampleRate: RATE };
    queue.enqueue(voice, chunk);
    queue.enqueue(voice, { audio: pcm(200), sampleRate: RATE });
    await settle();
    unplayed = [played(request)[1].id];
    queue.pause();
    await settle();

    queue.stop();
    queue.enqueue(voice, { ...chunk });
    await settle();
    expect(played(request).at(-1)?.audio).toBe(chunk.audio);
  });

  it("stops only what its own queue has in the shell, and plays again first what that silenced of another", async () => {
    let unplayed: string[] = [];
    const { request, voice } = await opened({
      "voiceAudio.stop": () => ({ unplayed }),
    });
    const line = createShellVoiceQueue(vi.fn());
    const reply = createShellVoiceQueue(vi.fn());

    line.stop();
    await settle();
    expect(asked(request, "voiceAudio.stop")).toHaveLength(0);

    const answer = { audio: pcm(300), sampleRate: RATE };
    reply.enqueue(voice, answer);
    line.enqueue(voice, { audio: pcm(100), sampleRate: RATE });
    await settle();
    const [replyPiece, linePiece] = played(request);
    unplayed = [replyPiece.id, linePiece.id];
    line.stop();
    const after = { audio: pcm(50), sampleRate: RATE };
    reply.enqueue(voice, after);
    await settle();

    expect(asked(request, "voiceAudio.stop")).toHaveLength(1);
    expect(
      played(request)
        .slice(2)
        .map(({ audio }) => audio),
    ).toEqual([answer.audio, after.audio]);
    expect(played(request)[2].id).not.toBe(replyPiece.id);
    expect(reply.active).toBe(true);
  });

  it("logs a piece another queue's stop cut off where it starts again", async () => {
    let unplayed: string[] = [];
    const { request, voice } = await opened({
      "voiceAudio.stop": () => ({ unplayed }),
    });
    const scheduled = vi.fn();
    const reply = createShellVoiceQueue(vi.fn(), scheduled);
    const line = createShellVoiceQueue(vi.fn());
    reply.enqueue(voice, { audio: pcm(400), sampleRate: RATE, text: "Satz." });
    line.enqueue(voice, { audio: pcm(100), sampleRate: RATE });
    await settle();
    const [replyPiece, linePiece] = played(request);
    emitHostShellEvent("voiceAudio.started", { id: replyPiece.id, at: 2000 });
    unplayed = [replyPiece.id, linePiece.id];
    line.stop();
    await settle();

    emitHostShellEvent("voiceAudio.started", {
      id: played(request)[2].id,
      at: 5000,
    });
    expect(scheduled).toHaveBeenLastCalledWith("Satz.", 5, 5.4, true);
  });

  it("plays what it has at once when told nothing more is coming", async () => {
    const { request, voice } = await opened();
    const queue = createShellVoiceQueue(vi.fn());
    queue.flush();
    queue.enqueue(voice, { audio: pcm(100), sampleRate: RATE });
    queue.flush();
    await settle();
    expect(asked(request, "voiceAudio.flush")).toHaveLength(1);
  });

  it("follows the shell's route", async () => {
    const { voice } = await opened();
    emitHostShellEvent("voiceAudio.route", {
      output: "bluetooth",
      outputDelayMs: 180,
      inputDelayMs: 90,
      microphoneMode: "voiceIsolation",
    });
    expect(voice).toMatchObject({ outputDelayMs: 180, inputDelayMs: 90 });
  });

  it("measures the microphone's system buffer from frames that share their time", async () => {
    const { voice } = await opened();
    expect(voice.bufferMs).toBe(32);
    for (const at of [1000, 1000, 1000, 1090, 1090, 1090, 1180])
      emitHostShellEvent("voiceAudio.input", { seq: 0, at, samples: "" });
    expect(voice.bufferMs).toBe(90);
    emitHostShellEvent("voiceAudio.input", { seq: 0, at: 1400, samples: "" });
    expect(voice.bufferMs).toBe(100);
  });
});

describe("a voice that gives way in the app", () => {
  const MID_SOUND = { silentInMs: 300, endsAt: "sound" };
  const speaking = async (gave: unknown = MID_SOUND, version = 2) => {
    const { request, voice } = await opened(
      {
        "voiceAudio.giveWay": (params: { givingWay: boolean }) =>
          params.givingWay ? gave : { inMs: 50, goesOn: null },
      },
      version,
    );
    const scheduled = vi.fn();
    const queue = createShellVoiceQueue(vi.fn(), scheduled);
    const chunks = [spoken(300), pcm(200), spoken(300), spoken(300)].map(
      (audio, at) => ({
        audio,
        sampleRate: RATE,
        ...(at === 0 ? { text: "Erster Satz. Zweiter." } : {}),
      }),
    );
    for (const chunk of chunks) queue.enqueue(voice, chunk);
    await settle();
    const ids = played(request).map(({ id }) => id);
    return { request, voice, queue, chunks, ids, scheduled };
  };
  const gaveWay = (request: ReturnType<typeof voiceShell>) =>
    asked(request, "voiceAudio.giveWay").map(([, params]) => params);
  /** The clock runs on by `ms` without the test waiting. */
  const later = (ms: number) => {
    const now = Date.now() + ms;
    return vi.spyOn(Date, "now").mockImplementation(() => now);
  };

  it("pauses in an app that cannot", async () => {
    const { request, queue } = await speaking(MID_SOUND, 1);

    expect(queue.giveWay(300)).toBe(false);
    await settle();
    expect(gaveWay(request)).toEqual([]);
  });

  it("trails off, and goes on in place while it still sounds", async () => {
    const { request, queue } = await speaking();

    expect(queue.giveWay(300)).toBe(true);
    await settle();
    expect(queue.silentInMs()).toBeGreaterThan(200);
    expect(await queue.comeBack(100)).toBe(true);

    expect(gaveWay(request)).toEqual([
      { givingWay: true, overMs: 300 },
      { givingWay: false },
    ]);
    expect(asked(request, "voiceAudio.stop")).toEqual([]);
    expect(queue.active).toBe(true);
    expect(queue.silentInMs()).toBe(0);
  });

  it("trails off as fast as it is asked to", async () => {
    const { request, queue } = await speaking();

    queue.giveWay(150);
    await settle();

    expect(gaveWay(request)).toEqual([{ givingWay: true, overMs: 150 }]);
  });

  it("goes on in place only while enough of the trail-off is left to rise from", async () => {
    const { request, queue } = await speaking();
    queue.giveWay(300);
    await settle();
    const clock = later(230);

    expect(queue.silentInMs()).toBeGreaterThan(0);
    expect(await queue.comeBack(100)).toBe(false);
    clock.mockRestore();

    expect(gaveWay(request)).toEqual([{ givingWay: true, overMs: 300 }]);
  });

  it("does not go on in place once it fell silent in the middle of a sound", async () => {
    const { request, queue } = await speaking();
    queue.giveWay(300);
    await settle();
    const clock = later(400);

    expect(await queue.comeBack(100)).toBe(false);
    clock.mockRestore();

    expect(gaveWay(request)).toEqual([{ givingWay: true, overMs: 300 }]);
    // The pause that follows ends it in the app.
    queue.pause();
    await settle();
    expect(asked(request, "voiceAudio.stop")).toHaveLength(1);
  });

  it("goes on in place after it fell silent at a gap in its own sound", async () => {
    const { queue } = await speaking({ silentInMs: 120, endsAt: "gap" });
    queue.giveWay(300);
    await settle();
    const clock = later(900);

    expect(await queue.comeBack(100)).toBe(true);
    clock.mockRestore();
  });

  it("goes on where the app had nothing to do", async () => {
    const { request, queue } = await speaking(null);
    queue.giveWay(300);
    await settle();
    const clock = later(900);

    expect(await queue.comeBack(100)).toBe(true);
    clock.mockRestore();
    expect(gaveWay(request)).toHaveLength(2);
  });

  it("pauses instead where another voice sounds with it", async () => {
    const { request, voice, queue } = await speaking();
    const other = createShellVoiceQueue(vi.fn());
    other.enqueue(voice, { audio: spoken(100), sampleRate: RATE });
    await settle();

    expect(queue.giveWay(300)).toBe(false);
    expect(gaveWay(request)).toEqual([]);
  });

  it("gives way once until it is ended", async () => {
    const { request, queue } = await speaking();

    expect(queue.giveWay(300)).toBe(true);
    expect(queue.giveWay(300)).toBe(false);
    await settle();
    expect(gaveWay(request)).toHaveLength(1);
  });

  it("paused, says again also a piece the trail-off got through", async () => {
    let unplayed: string[] = [];
    const { request, voice } = await opened(
      {
        "voiceAudio.giveWay": MID_SOUND,
        "voiceAudio.stop": () => ({ unplayed }),
      },
      2,
    );
    const queue = createShellVoiceQueue(vi.fn());
    const chunks = [pcm(100), pcm(200), pcm(300)].map((audio) => ({
      audio,
      sampleRate: RATE,
    }));
    for (const chunk of chunks) queue.enqueue(voice, chunk);
    await settle();
    const ids = played(request).map(({ id }) => id);
    queue.giveWay(300);
    await settle();
    // Heard only as it trailed off, under the person's own voice.
    unplayed = [ids[1], ids[2]];
    const clock = later(450);

    const held = queue.pause().chunks;
    clock.mockRestore();
    for (const chunk of held) queue.enqueue(voice, chunk);
    await settle();

    expect(held).toEqual(chunks);
    expect(
      played(request)
        .slice(3)
        .map(({ audio }) => audio),
    ).toEqual(chunks.map(({ audio }) => audio));
    expect(queue.silentInMs()).toBe(0);
  });

  it("paused, looks for its phrase from where it began to trail off", async () => {
    const { queue, chunks, ids } = await speaking();
    // The third piece has played for 100 ms.
    const start = Date.now() - 600;
    const ends = [300, 500];
    emitHostShellEvent("voiceAudio.started", { id: ids[0], at: start });
    for (const [at, end] of ends.entries()) {
      emitHostShellEvent("voiceAudio.played", {
        id: ids[at],
        at: start + end,
        durationMs: end - (ends[at - 1] ?? 0),
      });
      emitHostShellEvent("voiceAudio.started", {
        id: ids[at + 1],
        at: start + end,
      });
    }
    queue.giveWay(300);
    await settle();
    const clock = later(450);

    const paused = queue.pause();
    clock.mockRestore();

    expect(paused.chunks).toEqual([
      { ...chunks[1], audio: slicePcm16(chunks[1].audio, (RATE * 160) / 1000) },
      chunks[2],
      chunks[3],
    ]);
    expect(paused.playedAt).toBeCloseTo((start + 300 + 160) / 1000, 6);
  });

  it("counts a piece the voice comes back into as begun that much earlier", async () => {
    const { queue, ids, scheduled } = await speaking();
    const start = Date.now() - 200;
    emitHostShellEvent("voiceAudio.started", { id: ids[0], at: start });
    queue.giveWay(300);
    await settle();
    await queue.comeBack(100);

    emitHostShellEvent("voiceAudio.started", {
      id: ids[0],
      at: start + 900,
      fromMs: 220,
    });

    expect(scheduled.mock.calls).toEqual([
      ["Erster Satz. Zweiter.", start / 1000, start / 1000 + 0.3],
      [
        "Erster Satz. Zweiter.",
        (start + 680) / 1000,
        (start + 680) / 1000 + 0.3,
        true,
      ],
    ]);
  });

  it("is ended in the app by a stop that silences nothing", async () => {
    const { request, queue, ids } = await speaking();
    queue.giveWay(300);
    await settle();
    // Every piece is refused or done before the stop: none is left to stop.
    for (const id of ids)
      emitHostShellEvent("voiceAudio.played", {
        id,
        at: Date.now(),
        durationMs: 300,
      });

    queue.stop();
    await settle();

    expect(asked(request, "voiceAudio.stop")).toEqual([]);
    expect(gaveWay(request)).toEqual([
      { givingWay: true, overMs: 300 },
      { givingWay: false },
    ]);
  });
});

describe("interruptions of the app shell's voice audio", () => {
  it("keeps playing through an interruption, and says when it begins and ends", async () => {
    const { voice } = await opened();
    const states = vi.fn(() => voice.interrupted);
    voice.onStateChange(states);

    emitHostShellEvent("voiceAudio.interrupted", { reason: "system" });
    expect(voice).toMatchObject({ state: "running", interrupted: true });
    emitHostShellEvent("voiceAudio.resumed", {});
    expect(voice.interrupted).toBe(false);
    expect(states.mock.results.map(({ value }) => value)).toEqual([
      true,
      false,
    ]);
  });

  it("ends every voice and the session when the shell closes it, and expects a new open", async () => {
    const { voice } = await opened();
    const states = vi.fn();
    const drained = vi.fn();
    voice.onStateChange(states);
    const queue = createShellVoiceQueue(drained);
    queue.enqueue(voice, { audio: pcm(200), sampleRate: RATE });

    emitHostShellEvent("voiceAudio.closed", { reason: "mediaServicesReset" });

    expect(voice.state).toBe("closed");
    expect(states).toHaveBeenCalledOnce();
    expect(shellVoiceAudio()).toBeNull();
    expect(lostShellVoiceAudio()).toBe(voice);
    expect(voice.reopens).toBe(true);
    expect(drained).toHaveBeenCalledOnce();
    expect(queue.active).toBe(false);
    expect(queue.enqueue(voice, { audio: pcm(200), sampleRate: RATE })).toBe(
      false,
    );
  });

  it("reports no loss when the page closes it itself", async () => {
    const { request, voice } = await opened();
    const states = vi.fn();
    voice.onStateChange(states);

    closeShellVoiceAudio();
    await settle();

    expect(asked(request, "voiceAudio.close")).toHaveLength(1);
    expect(voice.state).toBe("closed");
    expect(lostShellVoiceAudio()).toBeNull();
    expect(states).not.toHaveBeenCalled();
  });
});

it("is not opened again by itself after the system advised against going on", async () => {
  const { voice } = await opened();
  emitHostShellEvent("voiceAudio.closed", { reason: "interrupted" });
  expect(lostShellVoiceAudio()).toBe(voice);
  expect(voice.reopens).toBe(false);
});

describe("the microphone through the app shell", () => {
  it("hands each frame on as samples, with the time it came", async () => {
    const { voice } = await opened();
    const heard = vi.fn();
    const stop = voice.onInput(heard);

    emitHostShellEvent("voiceAudio.input", {
      seq: 1,
      at: 5000,
      samples: pcm16([0, 16384, -32768, 32767]),
    });

    expect(heard).toHaveBeenCalledOnce();
    const [{ samples, at }] = heard.mock.calls[0] as [
      { samples: Float32Array; at: number },
    ];
    expect(at).toBe(5000);
    expect(samples).toBeInstanceOf(Float32Array);
    expect([...samples]).toEqual([0, 0.5, -1, 32767 / 32768]);

    stop();
    emitHostShellEvent("voiceAudio.input", { seq: 2, at: 5032, samples: "" });
    expect(heard).toHaveBeenCalledOnce();
  });
});
