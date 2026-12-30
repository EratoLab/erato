import { create } from "zustand";

import {
  claimsEnd,
  DEFAULT_GIVING_WAY_TIMES,
  type GivingWayTimes,
  givesWay,
  goesOnInPlace,
  openFloor,
  quietBeforeSayingAgainMs,
  soundBegins,
  soundEnds,
  trailOffMs,
  voiceGoesOn,
} from "./givingWay";
import {
  createPcmQueue,
  fadeVoices,
  playbackContext,
  playbackOutputDelayMs,
  playbackPlays,
  resumePlaybackContext,
} from "./pcmPlayback";
import { GIVE_WAY_HANDOVER_S, ShellVoiceAudio } from "./shellVoiceAudio";

import type { OnScheduled, PcmChunk, VoicePlayback } from "./pcmPlayback";

interface SpeechState {
  conversational: boolean;
  /**
   * Replies are spoken in conversational mode: the user's setting as the
   * backend resolves it, on until it is known.
   */
  enabled: boolean;
  /**
   * Waiting approval cards are read aloud, where replies are spoken: the
   * user's setting as the backend resolves it, on until it is known.
   */
  cards: boolean;
  playing: boolean;
  /**
   * The user talked over the voice: it is silent, and keeps what it has not
   * said yet until it is known whether that was a turn or only a sound.
   */
  paused: boolean;
  blocked: boolean;
  failed: boolean;
  /**
   * The stream of the last response that was asked to be read back: a card
   * it stops on is spoken too. Unlike playback it survives a stop.
   */
  spokenTurn?: string;
  /**
   * The reply's spoken part has all its audio and the written answer is
   * streaming: once the voice is quiet the microphone may listen, and what
   * the user says waits until the answer is complete.
   */
  spokenPartDone: boolean;
  /** A tool call of the response runs, or an approved action has not reported back. */
  actionRunning: boolean;
}
export const useSpeechPlayback = create<SpeechState>(() => ({
  conversational: false,
  enabled: true,
  cards: true,
  playing: false,
  paused: false,
  blocked: false,
  failed: false,
  spokenPartDone: false,
  actionRunning: false,
}));
/**
 * What the voice says, passage by passage (its wait lines included), with
 * the playback time each passage plays from and to: words heard over the
 * voice that only repeat what it was saying then are its echo.
 */
export interface Said {
  text: string;
  startsAt: number;
  /** The end of its audio scheduled so far. */
  endsAt: number;
  /** All its audio is scheduled: the next passage has begun. */
  complete: boolean;
  /** The reply's own words, not a wait line. */
  reply?: boolean;
  /** The passage before it goes on here, from where it was. */
  again?: boolean;
}
let said: Said[] = [];
const MAX_SAID = 40;
/** The log of the current response no longer holds its first passages. */
let saidShortened = false;
/** When the user last talked over the voice, in playback time. */
let pausedAt: number | null = null;
/** Where in playback time what the paused voice says again had played. */
let replayFrom: number | null = null;
/** Whether the reply's own voice, not a wait line, was sounding then. */
let replySounded = false;
/** A voice's pace while its passage's length in time is not known yet. */
const CHARS_PER_SECOND = 15;
/**
 * Around the estimated spot: what the recording held back before the speech
 * over the voice was confirmed, with room for the estimate's error.
 */
const HEARD_BEFORE_CHARS = 150;
const HEARD_AFTER_CHARS = 40;
/** A passage that ended longer ago than this was not sounding any more. */
const STILL_SOUNDING_S = 1.5;

export function noteVoiceChunk(
  text: string | undefined,
  startsAt: number,
  endsAt: number,
  again = false,
  reply = false,
) {
  const last = said.at(-1);
  if (text === undefined) {
    if (last && !last.complete) last.endsAt = endsAt;
    return;
  }
  if (last) last.complete = true;
  saidShortened ||= said.length >= MAX_SAID;
  said = [
    ...said.slice(-(MAX_SAID - 1)),
    { text, startsAt, endsAt, complete: false, reply, again },
  ];
}

/**
 * What the voice was saying when the user talked over it: the stretch
 * around the spot reached in the passage then playing, at that passage's
 * own pace. Empty when nothing was sounding.
 */
export function voiceTextAtPause(): string {
  return pausedAt === null ? "" : voiceTextAt(said, pausedAt);
}

/** Whether the user talked over the reply's own voice. */
export const replySoundedAtPause = (): boolean => replySounded;

/** The passage of `log` playing at `at`, or `back` passages before it. */
const passageAt = (log: readonly Said[], at: number, back = 0) =>
  log.filter((entry) => entry.startsAt <= at).at(-1 - back);

/** {@link voiceTextAtPause} for passages `log` at playback time `at`. */
export function voiceTextAt(log: readonly Said[], at: number): string {
  const current = passageAt(log, at);
  if (!current || at > current.endsAt + STILL_SOUNDING_S) return "";
  const spot = spotAt(current, at);
  const earlier =
    spot < HEARD_BEFORE_CHARS
      ? (passageAt(log, at, 1)?.text.slice(-(HEARD_BEFORE_CHARS - spot)) ?? "")
      : "";
  return `${earlier} ${current.text.slice(
    Math.max(0, spot - HEARD_BEFORE_CHARS),
    spot + HEARD_AFTER_CHARS,
  )}`.trim();
}

/**
 * How far into its passage the voice was at playback time `at`, no further
 * than the audio it had.
 */
function spotAt(entry: Said, at: number): number {
  const length = entry.text.length;
  const duration = entry.endsAt - entry.startsAt;
  const rate =
    entry.complete && duration > 0.5 ? length / duration : CHARS_PER_SECOND;
  const played = Math.min(at, entry.endsAt) - entry.startsAt;
  return Math.min(length, Math.max(0, Math.round(played * rate)));
}

/**
 * The most the server takes of what was heard (`HEARD_MAX_CHARS` in the
 * backend's `speech/heard.rs`); a longer text is sent as its end, after "…".
 */
const HEARD_MAX_CHARS = 2000;

/**
 * The reply's own words the voice had said by playback time `at`: its
 * passages begun by then, the one sounding up to the last word it reached.
 * `shortened`: the log has lost the response's first passages.
 */
export function replyHeardUntil(
  log: readonly Said[],
  at: number,
  shortened = false,
): string {
  const begun = log.filter((entry) => entry.reply && entry.startsAt <= at);
  const passages = begun.filter((_, index) => !begun[index + 1]?.again);
  const heard = passages
    .map((entry) => {
      if (entry.complete && at >= entry.endsAt) return entry.text;
      const spot = spotAt(entry, at);
      const reached = entry.text.slice(0, spot);
      // A word cut off was not heard; text without spaces is kept to the
      // character.
      return spot >= entry.text.length ||
        /\s/.test(entry.text[spot]) ||
        !/\s/.test(entry.text)
        ? reached
        : reached.replace(/\S+$/, "");
    })
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
  if (!heard || (!shortened && heard.length <= HEARD_MAX_CHARS)) return heard;
  if (heard.length < HEARD_MAX_CHARS) return `…${heard}`;
  const end = heard.slice(heard.length - (HEARD_MAX_CHARS - 1));
  const word = end.indexOf(" ");
  return `…${word < 0 ? end : end.slice(word + 1)}`;
}

/**
 * Tool calls of the current response that run, and an approved action whose
 * result has not come: speech over the voice must not stop the turn then,
 * or an action that ran would be shown as stopped.
 */
const runningCalls = new Set<string>();
let approvedAction = false;
const publishAction = () => {
  const actionRunning = runningCalls.size > 0 || approvedAction;
  if (useSpeechPlayback.getState().actionRunning !== actionRunning)
    useSpeechPlayback.setState({ actionRunning });
};

export function noteToolCall(
  streamKey: string | undefined,
  toolCallId: string,
  status: "preparing" | "in_progress" | "success" | "error",
) {
  if (streamKey !== undefined && acceptingStream !== streamKey) return;
  if (status === "success" || status === "error") {
    runningCalls.delete(toolCallId);
    approvedAction = false;
  } else runningCalls.add(toolCallId);
  publishAction();
}

/** The response that follows an approval runs the approved action first. */
export function noteApprovedAction(streamKey?: string) {
  if (streamKey !== undefined && acceptingStream !== streamKey) return;
  approvedAction = true;
  publishAction();
}

/**
 * The last audio chunk played for the current response, so that a resumed
 * stream's replay is not said twice. Every stream numbers its audio from 0,
 * an approval continuation too, though it speaks for the same message.
 */
let lastSequence = -1;
let activeMessage: string | undefined;
let accepting = false;
let acceptingStream: string | undefined;
/**
 * What a paused voice says again from the start of its phrase, what it had
 * not said yet, and what arrives meanwhile.
 */
let held: PcmChunk[] | null = null;
/**
 * The reply's voice trails off in the app for a sound over it, and keeps its
 * place there until it is known whether that was speech. `pausing`: it was,
 * and the voice pauses as soon as it has fallen silent. `returning`: it was
 * not, and the app is being asked to let the voice go on. `fallsSilent`: it
 * was not, and the voice goes on only from the start of its phrase.
 */
let yielding: {
  pausing: boolean;
  returning: boolean;
  fallsSilent: boolean;
  timer?: ReturnType<typeof setTimeout>;
} | null = null;
let floor = openFloor();
let floorTimes = DEFAULT_GIVING_WAY_TIMES;
let trailsOff = true;
/** The deployment's giving way, with its times for the language now spoken. */
export function configureGivingWay(times: GivingWayTimes, enabled = true) {
  floorTimes = times;
  trailsOff = enabled;
}
/** Heard as it is until the trail-off takes over, and well enough as long again. */
const HEARD_WHILE_GIVING_WAY_S = 2 * GIVE_WAY_HANDOVER_S;
/**
 * The voice falls or fell silent in a trail-off, and goes on only after some
 * quiet: a pause inside the person's sentence ends the sound over it as
 * well, and a voice that began again there would be cut off at the next word.
 */
let afterTrailOff = false;
let sayAgainTimer: ReturnType<typeof setTimeout> | undefined;
const clearSayAgain = () => {
  clearTimeout(sayAgainTimer);
  sayAgainTimer = undefined;
};
/** The answer's audio held back while a wait line finishes. */
let gate: PcmChunk[] | null = null;
/**
 * A reply whose voice runs dry before its stream has ended still counts as
 * speaking, so that it does not flicker off and on inside one utterance. If
 * the stream never says it has ended, the voice counts as quiet after this.
 */
const UNDERRUN_HOLD_MS = 1500;
/** The reply's stream has ended: no more audio comes for it. */
let audioEnded = true;
let underrunTimer: ReturnType<typeof setTimeout> | undefined;
/**
 * The spoken parts of the reply so far, counted when their first text and
 * when their last audio arrive. A part's end comes after its audio, so it
 * can arrive after the next model call has begun.
 */
let partsBegun = 0;
let partsEnded = 0;
/** Within the current model call: a spoken part is open, it spoke, it wrote. */
let partOpen = false;
let callSpoke = false;
let callWrote = false;
const resetParts = () => {
  partsBegun = 0;
  partsEnded = 0;
  partOpen = false;
  callSpoke = false;
  callWrote = false;
};
/**
 * Once the current model call's spoken part is said and its written answer
 * streams, the voice says no more for the reply.
 */
const markSpokenPartDone = () => {
  if (
    callSpoke &&
    callWrote &&
    partsEnded >= partsBegun &&
    !useSpeechPlayback.getState().spokenPartDone
  )
    useSpeechPlayback.setState({ spokenPartDone: true });
};
const clearUnderrun = () => {
  clearTimeout(underrunTimer);
  underrunTimer = undefined;
};
let quietWaiters: (() => void)[] = [];
const replyQuiet = () => !queue.active && held === null && gate === null;
const settleQuiet = () => {
  if (!replyQuiet()) return;
  const waiters = quietWaiters;
  quietWaiters = [];
  for (const resolve of waiters) resolve();
};
const noteReplyChunk: OnScheduled = (text, startsAt, endsAt, again) =>
  noteVoiceChunk(text, startsAt, endsAt, again, true);
const voiceDrained = () => {
  clearUnderrun();
  settleQuiet();
  if (audioEnded || !accepting) {
    useSpeechPlayback.setState({ playing: false });
    return;
  }
  underrunTimer = setTimeout(() => {
    underrunTimer = undefined;
    if (replyQuiet()) useSpeechPlayback.setState({ playing: false });
  }, UNDERRUN_HOLD_MS);
};
const queue = createPcmQueue(voiceDrained, noteReplyChunk);
const interruptListeners = new Set<() => void>();

/**
 * Called whenever the voice is stopped or talked over, so that whatever
 * else speaks for the turn (a wait line) falls silent with it.
 */
export function onSpeechInterrupted(listener: () => void): () => void {
  interruptListeners.add(listener);
  return () => interruptListeners.delete(listener);
}

const interrupted = () => {
  for (const listener of interruptListeners) listener();
};

/** The voice is silent for speech over it that is not confirmed yet. */
let hushed = false;
const hushListeners = new Set<(hushed: boolean) => void>();

/**
 * Hears the voice fall silent for speech over it that is not confirmed yet,
 * and go on or stop afterwards: whatever else speaks for the turn (a wait
 * line) falls silent with it, and starts nothing new meanwhile.
 */
export function onSpeechHushed(
  listener: (hushed: boolean) => void,
): () => void {
  hushListeners.add(listener);
  return () => hushListeners.delete(listener);
}

export const speechHushed = (): boolean => hushed;

const setHushed = (value: boolean) => {
  if (hushed === value) return;
  hushed = value;
  for (const listener of hushListeners) listener(value);
};

/**
 * Resolves once the reply's voice has played out the audio it has, at once
 * when it has none: a wait line after a spoken part waits for its end.
 */
export function afterReplyAudio(): Promise<void> {
  return new Promise((resolve) => {
    quietWaiters.push(resolve);
    settleQuiet();
  });
}

/**
 * A wait line plays: the answer's audio waits for it. Until it is released
 * the voice counts as speaking, so the microphone stays closed, the stop
 * button shows, and a card waits, as for the answer itself.
 */
export function holdReplyAudio() {
  gate ??= [];
  useSpeechPlayback.setState({ playing: true });
}

/** The wait line is over: what the answer sent meanwhile plays now. */
export function releaseReplyAudio() {
  const chunks = gate;
  if (chunks === null) return;
  gate = null;
  const context = playbackContext();
  if (chunks.length === 0 || !accepting || !playbackPlays(context)) {
    if (!queue.active) useSpeechPlayback.setState({ playing: false });
    settleQuiet();
    return;
  }
  for (const chunk of chunks) {
    if (!queue.enqueue(context, chunk.audio, chunk.sampleRate, chunk.text)) {
      speechFailed();
      return;
    }
  }
  if (audioEnded) queue.flush();
  useSpeechPlayback.setState({ playing: true });
}

/**
 * The user's settings for a spoken conversation, as the backend resolves
 * them. Turning replies off silences what is said now.
 */
export function applySpokenSettings(settings: {
  replies?: boolean;
  cards?: boolean;
}) {
  const { enabled, cards } = useSpeechPlayback.getState();
  const next = {
    enabled: settings.replies ?? enabled,
    cards: settings.cards ?? cards,
  };
  if (next.enabled === enabled && next.cards === cards) return;
  // A notice about a voice that is now off would stay for good.
  useSpeechPlayback.setState(
    next.enabled ? next : { ...next, blocked: false, failed: false },
  );
  if (!next.enabled) stopSpeechPlayback();
}

/**
 * Lets the browser play the voice: called from a user gesture, since
 * autoplay may be blocked until then.
 */
export async function unlockSpeechPlayback() {
  useSpeechPlayback.setState({ blocked: false, failed: false });
  try {
    const context = await resumePlaybackContext();
    useSpeechPlayback.setState({ blocked: context.state !== "running" });
  } catch {
    useSpeechPlayback.setState({ blocked: true });
  }
}
/**
 * The reply whose voice the user stopped before its end, and what of it had
 * been said by then: the next message tells the model.
 */
let interruptedReply: { messageId: string; heard: string } | null = null;

function noteInterruptedReply() {
  const context = playbackContext();
  if (!accepting || activeMessage === undefined || !context) return;
  const at = held === null && !yielding ? context.currentTime : pausedAt;
  const unsaid =
    held === null ? queue.active || Boolean(gate?.length) : held.length > 0;
  if (at === null || (!unsaid && audioEnded)) return;
  const heard = replyHeardUntil(said, at, saidShortened);
  if (heard) interruptedReply = { messageId: activeMessage, heard };
}

/**
 * The user stops the voice (the Stop button, words over it that make a
 * message, leaving conversation mode): what it had said of the reply goes
 * with the next message.
 */
export function stopSpeechPlaybackByUser() {
  noteInterruptedReply();
  stopSpeechPlayback();
}

/**
 * For a message that answers `messageId`: what the user heard of that reply
 * when they stopped its voice before the end, sending this message while it
 * reads included. Taken once.
 */
export function takeInterruptedReply(
  messageId: string | undefined,
): string | undefined {
  noteInterruptedReply();
  const taken = interruptedReply;
  interruptedReply = null;
  return taken && taken.messageId === messageId ? taken.heard : undefined;
}

/** A message that never reached the server leaves it for the next one. */
export function putBackInterruptedReply(messageId: string, heard: string) {
  interruptedReply ??= { messageId, heard };
}

/** What was heard in another chat goes with no message here. */
export function forgetInterruptedReply() {
  interruptedReply = null;
}

export function stopSpeechPlayback(streamKey?: string) {
  if (streamKey !== undefined && acceptingStream !== streamKey) return;
  accepting = false;
  held = null;
  replayFrom = null;
  gate = null;
  clearUnderrun();
  clearTimeout(yielding?.timer);
  yielding = null;
  clearSayAgain();
  afterTrailOff = false;
  floor = claimsEnd(floor);
  queue.stop();
  useSpeechPlayback.setState({ playing: false, paused: false });
  settleQuiet();
  interrupted();
  setHushed(false);
}

/** The reply's voice stops, and keeps what it says again and has not said. */
function holdReply(context: VoicePlayback) {
  const paused = queue.pause(context, audioEnded);
  held = paused.chunks;
  replayFrom = paused.playedAt;
  if (gate) held.push(...gate);
  gate = null;
}

/**
 * The user may be talking over the voice: every voice fades out at once,
 * but what the reply has not said yet is kept, and so is what still arrives
 * for it. It still counts as speaking until the speech is confirmed
 * ({@link pauseSpeechPlayback}) or was only a sound ({@link hushVoice}).
 * Where the app plays the reply's voice and can, the voice trails off there
 * instead and keeps its place ({@link yielding}).
 */
function hushSpeechPlayback() {
  clearSayAgain();
  // Already silent: the moment it fell silent is the one that counts.
  if (hushed) return;
  const context = playbackContext();
  pausedAt = context?.currentTime ?? null;
  replySounded = queue.active;
  // Passages queued but not begun are said again later, if at all.
  const at = pausedAt;
  if (at !== null) said = said.filter((entry) => entry.startsAt <= at);
  fadeVoices();
  if (accepting && context) {
    clearUnderrun();
    if (
      gate === null &&
      trailsOff &&
      givesWay(floor, Date.now()) &&
      queue.giveWay(context, trailOffMs(playbackOutputDelayMs(), floorTimes))
    ) {
      yielding = { pausing: false, returning: false, fallsSilent: false };
      if (pausedAt !== null) pausedAt += HEARD_WHILE_GIVING_WAY_S;
    } else holdReply(context);
  }
  setHushed(true);
}

/**
 * How long until a voice that gave way is silent, in ms: its own sound, and
 * so its echo, lasts that much longer than a voice that paused.
 */
export const voiceSilentInMs = (): number =>
  yielding ? queue.silentInMs() : 0;

/** The voice that gave way has fallen silent: it pauses like any other. */
function pauseYielded() {
  if (!yielding) return;
  clearTimeout(yielding.timer);
  yielding = null;
  const context = playbackContext();
  if (context) holdReply(context);
  else queue.stop();
}

/** Speech over the voice may be starting, or it was only a sound. */
export function hushVoice(paused: boolean) {
  if (paused) {
    floor = soundBegins(floor, Date.now(), floorTimes);
    hushSpeechPlayback();
  } else {
    floor = soundEnds(floor, hushed);
    resumeSpeechPlayback();
  }
}

/**
 * The user talks over the voice: it is silent, and keeps what it has not
 * said yet until it is known whether that was a turn or only a sound. What
 * else speaks for the turn stays silent; it ends only with the reply's
 * voice, once the words are a message.
 */
export function pauseSpeechPlayback() {
  hushSpeechPlayback();
  // Speech: the voice goes on only once its words are known to be no turn.
  afterTrailOff = false;
  floor = claimsEnd(floor);
  if (yielding) {
    yielding.pausing = true;
    yielding.fallsSilent = false;
    // A come-back on its way is settled first, and pauses the voice then.
    if (!yielding.returning) holdOnceSilent(yielding);
    useSpeechPlayback.setState({ playing: false, paused: true });
    return;
  }
  if (held !== null)
    useSpeechPlayback.setState({ playing: false, paused: true });
}

/**
 * Talking over the voice was only a sound: it goes on from the start of
 * the phrase it was cut off in.
 */
export function resumeSpeechPlayback() {
  if (!hushed) return;
  if (yielding) comeBackOrSayAgain(yielding);
  else if (afterTrailOff) goOnAfterQuiet();
  else sayAgain();
}

/** Stopped before it has trailed off, the voice would be cut short. */
function holdOnceSilent(mine: NonNullable<typeof yielding>) {
  mine.timer ??= setTimeout(pauseYielded, queue.silentInMs());
}

function goOnAfterQuiet() {
  clearSayAgain();
  // The sound that follows ends first, or is speech.
  if (floor.sound) return;
  sayAgainTimer = setTimeout(
    takeFloorBack,
    quietBeforeSayingAgainMs(floor, floorTimes),
  );
}

/** The person stayed quiet: from a gap the voice stopped at, or its phrase. */
function takeFloorBack() {
  clearSayAgain();
  const mine = yielding;
  if (mine && !mine.fallsSilent && !mine.returning)
    comeBackInPlace(mine, sayAgain);
  else sayAgain();
}

/** The voice goes on after a sound that was no turn. */
function noteWentOn() {
  if (floor.waiting) floor = voiceGoesOn(floor, Date.now(), floorTimes);
}

function sayAgain() {
  clearSayAgain();
  pauseYielded();
  afterTrailOff = false;
  noteWentOn();
  const chunks = held;
  held = null;
  const from = replayFrom ?? pausedAt;
  replayFrom = null;
  if (chunks !== null) goOn(chunks, from);
  setHushed(false);
}

/**
 * A voice that gave way goes on in place after a first sound, at once while
 * it still sounds and the app can let it without a hole in a word. Silent
 * already, it waits for the person to stay quiet; with too little left to
 * rise from, or after a second sound, it trails off to its end and says its
 * phrase again then.
 */
function comeBackOrSayAgain(mine: NonNullable<typeof yielding>) {
  if (mine.returning) return;
  if (mine.fallsSilent || !goesOnInPlace(floor)) fallSilentAndSayAgain(mine);
  else if (queue.silentInMs() <= 0) {
    afterTrailOff = true;
    goOnAfterQuiet();
  } else comeBackInPlace(mine, () => fallSilentAndSayAgain(mine));
}

function comeBackInPlace(
  mine: NonNullable<typeof yielding>,
  otherwise: () => void,
) {
  clearTimeout(mine.timer);
  mine.timer = undefined;
  mine.returning = true;
  const settle = (back: boolean) => {
    // Stopped meanwhile.
    if (yielding !== mine) return;
    mine.returning = false;
    // What began while the app was asked is answered now.
    const speech = mine.pausing;
    const sound = floor.sound;
    if (!back) {
      if (speech) holdOnceSilent(mine);
      else if (sound) fallSilentAndSayAgain(mine);
      else otherwise();
      return;
    }
    yielding = null;
    afterTrailOff = false;
    noteWentOn();
    useSpeechPlayback.setState({ paused: false, playing: true });
    if (!queue.active) voiceDrained();
    setHushed(false);
    if (speech) pauseSpeechPlayback();
    else if (sound) hushSpeechPlayback();
  };
  queue.comeBack(floorTimes.inPlaceMinLeftMs).then(settle, () => settle(false));
}

function fallSilentAndSayAgain(mine: NonNullable<typeof yielding>) {
  mine.fallsSilent = true;
  afterTrailOff = true;
  if (queue.silentInMs() > 0) holdOnceSilent(mine);
  else pauseYielded();
  goOnAfterQuiet();
}

function goOn(chunks: PcmChunk[], from: number | null) {
  useSpeechPlayback.setState({ paused: false });
  const context = playbackContext();
  if (!playbackPlays(context) || chunks.length === 0) {
    voiceDrained();
    return;
  }
  // The passage it goes on in is logged again as begun that long before
  // now, so a later talk-over finds it.
  const cut = from === null ? undefined : passageAt(said, from);
  if (cut && from !== null && !chunks[0].text) {
    const shift = context.currentTime - from;
    said = [
      ...said,
      {
        ...cut,
        startsAt: cut.startsAt + shift,
        endsAt: cut.complete ? cut.endsAt + shift : context.currentTime,
        again: true,
      },
    ];
  }
  for (const chunk of chunks) {
    if (!queue.enqueue(context, chunk.audio, chunk.sampleRate, chunk.text)) {
      speechFailed();
      return;
    }
  }
  // Already there: it goes on at once.
  queue.flush();
  useSpeechPlayback.setState({ playing: true });
}
export function beginSpeechResponse(streamKey?: string) {
  acceptingStream = streamKey;
  stopSpeechPlayback();
  interruptedReply = null;
  activeMessage = undefined;
  lastSequence = -1;
  accepting =
    useSpeechPlayback.getState().enabled &&
    useSpeechPlayback.getState().conversational;
  audioEnded = !accepting;
  resetParts();
  said = [];
  saidShortened = false;
  pausedAt = null;
  replayFrom = null;
  replySounded = false;
  runningCalls.clear();
  approvedAction = false;
  publishAction();
  useSpeechPlayback.setState({
    spokenPartDone: false,
    failed: false,
    spokenTurn: accepting ? streamKey : undefined,
  });
}

/**
 * Whether the answer after a decision in `streamKey` is read back: when the
 * turn that stopped was, and the voice can still play it.
 */
export function readsBackContinuation(streamKey: string): boolean {
  const { spokenTurn, conversational, enabled } = useSpeechPlayback.getState();
  return spokenTurn === streamKey && conversational && enabled;
}

/**
 * The reply's stream has sent its last audio. What waits for the start
 * buffer plays now, and the voice counts as quiet once it has played out.
 */
export function endSpeechResponse(streamKey?: string, messageId?: string) {
  if (streamKey !== undefined && acceptingStream !== streamKey) return;
  if (messageId && activeMessage && activeMessage !== messageId) return;
  audioEnded = true;
  // A paused voice or one behind a wait line is finished by its release.
  if (held !== null || gate !== null) return;
  queue.flush();
  // All its audio is scheduled now, so its passage's pace is known; the app
  // shell logs a passage's pieces only as they start to be heard.
  if (!(playbackContext() instanceof ShellVoiceAudio)) {
    const last = said.findLast((entry) => entry.reply);
    if (last) last.complete = true;
  }
  if (!queue.active) {
    clearUnderrun();
    useSpeechPlayback.setState({ playing: false });
  }
}

/**
 * The reply speaks a spoken part: its audio is still to come, so a dry spell
 * between its sentences does not count as quiet.
 */
export function spokenPartBegins(streamKey?: string) {
  if (streamKey !== undefined && acceptingStream !== streamKey) return;
  if (!partOpen) {
    partOpen = true;
    partsBegun += 1;
    callSpoke = true;
    callWrote = false;
  }
  if (accepting) audioEnded = false;
  if (useSpeechPlayback.getState().spokenPartDone)
    useSpeechPlayback.setState({ spokenPartDone: false });
}

/** A spoken part has sent its last audio. */
export function spokenPartEnds(streamKey?: string, messageId?: string) {
  if (streamKey !== undefined && acceptingStream !== streamKey) return;
  partsEnded += 1;
  // The end of an earlier call's part: the current call may still speak.
  if (!callSpoke || partsEnded < partsBegun) return;
  endSpeechResponse(streamKey, messageId);
  markSpokenPartDone();
}

/** Written text arrived: after a spoken part, the written answer has begun. */
export function writtenPartArrives(streamKey?: string) {
  if (streamKey !== undefined && acceptingStream !== streamKey) return;
  partOpen = false;
  callWrote = true;
  markSpokenPartDone();
}

/**
 * The model calls a tool: the next call may speak again, or reply without
 * a spoken part, which the voice then reads as it streams.
 */
export function replyCallsTool(streamKey?: string) {
  if (streamKey !== undefined && acceptingStream !== streamKey) return;
  partOpen = false;
  callSpoke = false;
  callWrote = false;
  if (accepting) audioEnded = false;
  if (useSpeechPlayback.getState().spokenPartDone)
    useSpeechPlayback.setState({ spokenPartDone: false });
}

export function moveSpeechStream(from: string, to: string) {
  if (acceptingStream === from) acceptingStream = to;
  const { spokenTurn } = useSpeechPlayback.getState();
  if (spokenTurn === from) useSpeechPlayback.setState({ spokenTurn: to });
}
export function speechFailed(streamKey?: string) {
  if (streamKey !== undefined && acceptingStream !== streamKey) return;
  stopSpeechPlayback();
  useSpeechPlayback.setState({ failed: true });
}
export function playSpeechChunk(
  messageId: string,
  sequence: number,
  audio: string,
  sampleRate: number,
  streamKey?: string,
  /** On a passage's first chunk, what the voice says from here on. */
  text?: string,
) {
  const state = useSpeechPlayback.getState();
  if (
    (acceptingStream !== undefined && acceptingStream !== streamKey) ||
    !accepting ||
    !state.enabled ||
    !state.conversational ||
    (activeMessage && activeMessage !== messageId)
  )
    return;
  if (sequence <= lastSequence) return;
  lastSequence = sequence;
  activeMessage = messageId;
  if (held !== null) {
    held.push({ audio, sampleRate, text });
    // Still to be said: the voice counts as speaking until it is known
    // whether it goes on.
    if (!state.playing && !state.paused)
      useSpeechPlayback.setState({ playing: true });
    return;
  }
  if (gate !== null) {
    gate.push({ audio, sampleRate, text });
    return;
  }
  const context = playbackContext();
  if (!playbackPlays(context)) {
    useSpeechPlayback.setState({ blocked: true });
    return; // The completed response remains available for explicit replay.
  }
  if (!queue.enqueue(context, audio, sampleRate, text)) {
    speechFailed();
    return;
  }
  clearUnderrun();
  // A voice that gave way to speech keeps it in the app, still paused.
  if (!yielding?.pausing) useSpeechPlayback.setState({ playing: true });
}
