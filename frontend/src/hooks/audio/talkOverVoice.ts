/**
 * Whether the user is talking over the voice, read off the speech
 * probability the voice detector gives every frame. The voice's own sound
 * from the speakers, a cough or a short "mhm" must not stop it, so speech
 * over the voice counts only when the detector is far more certain than for
 * an ordinary turn, for at least `minSpeechMs` in one stretch.
 *
 * While such a stretch lasts but is still too short, the voice is lowered:
 * the user hears at once that they were heard, and a sound that ends early
 * costs a moment of quieter voice, not the rest of the reply.
 */

/** Far above the detector's own start threshold (0.3 for Silero v5). */
export const OVER_VOICE_SPEECH_PROBABILITY = 0.75;
/** A dip this short between syllables keeps the stretch going. */
export const OVER_VOICE_MAX_DIP_MS = 100;
export const DEFAULT_OVER_VOICE_MIN_SPEECH_MS = 300;
// Same range the backend accepts; anything else falls back to the default.
const MIN_OVER_VOICE_SPEECH_MS = 200;
const MAX_OVER_VOICE_SPEECH_MS = 2000;

export function resolveOverVoiceMinSpeechMs(value: number | undefined): number {
  return typeof value === "number" &&
    Number.isFinite(value) &&
    value >= MIN_OVER_VOICE_SPEECH_MS &&
    value <= MAX_OVER_VOICE_SPEECH_MS
    ? value
    : DEFAULT_OVER_VOICE_MIN_SPEECH_MS;
}

export interface OverVoiceGate {
  /** Confident speech in the current stretch. */
  speechMs: number;
  /** Frames below the threshold since the stretch last had speech. */
  dipMs: number;
}

export const overVoiceGate = (): OverVoiceGate => ({ speechMs: 0, dipMs: 0 });

export interface OverVoiceStep {
  gate: OverVoiceGate;
  /** Speech may be starting: the voice is lowered while it lasts. */
  lowered: boolean;
  /** Speech lasted long enough: the voice yields. */
  confirmed: boolean;
}

export function overVoiceStep(
  gate: OverVoiceGate,
  probability: number,
  frameMs: number,
  minSpeechMs: number = DEFAULT_OVER_VOICE_MIN_SPEECH_MS,
): OverVoiceStep {
  let next: OverVoiceGate;
  if (probability >= OVER_VOICE_SPEECH_PROBABILITY) {
    next = { speechMs: gate.speechMs + frameMs, dipMs: 0 };
  } else if (
    gate.speechMs > 0 &&
    gate.dipMs + frameMs <= OVER_VOICE_MAX_DIP_MS
  ) {
    next = { speechMs: gate.speechMs, dipMs: gate.dipMs + frameMs };
  } else {
    next = overVoiceGate();
  }
  return {
    gate: next,
    lowered: next.speechMs > 0,
    confirmed: next.speechMs >= minSpeechMs,
  };
}

/**
 * Whether the user's speech went on once the voice had paused for it. The
 * voice's echo ends with the voice, after the output's own delay and the
 * room's ring, which are skipped; a person who cut in keeps talking.
 */
export const SPOKE_ON_SKIP_MS = 300;
export const SPOKE_ON_WINDOW_MS = 600;
export const SPOKE_ON_SPEECH_MS = 200;

export interface SpokeOn {
  /** Skipped after the pause: the room's ring and the output's delay. */
  skipMs: number;
  /** Since the voice paused. */
  sinceMs: number;
  /** Speech in the window after the skipped start. */
  speechMs: number;
}

/** `outputDelayMs`: how late the device plays what the page sends it. */
export const spokeOnStart = (outputDelayMs = 0): SpokeOn => ({
  skipMs:
    SPOKE_ON_SKIP_MS +
    (Number.isFinite(outputDelayMs) ? Math.max(0, outputDelayMs) : 0),
  sinceMs: 0,
  speechMs: 0,
});

export function spokeOnStep(
  state: SpokeOn,
  probability: number,
  frameMs: number,
): SpokeOn {
  const sinceMs = state.sinceMs + frameMs;
  const inWindow =
    sinceMs > state.skipMs && sinceMs <= state.skipMs + SPOKE_ON_WINDOW_MS;
  return {
    ...state,
    sinceMs,
    speechMs:
      inWindow && probability >= OVER_VOICE_SPEECH_PROBABILITY
        ? state.speechMs + frameMs
        : state.speechMs,
  };
}

export const spokeOn = (state: SpokeOn | null): boolean =>
  state !== null && state.speechMs >= SPOKE_ON_SPEECH_MS;

/**
 * Echo follows the voice, a person does not. The gate's stretch lowers the
 * voice (to 30 %, about 10 dB); once that has reached the microphone, the
 * voice's own echo is that much quieter, while a person talking over it is
 * not. And a person near the phone is louder than the echo to begin with.
 * Both are measured against the microphone's own levels while the voice
 * plays, learned anew as they change.
 */

/** A frame's level in dBFS, or null for digital silence. */
export function frameLevelDb(samples: Float32Array): number | null {
  let sum = 0;
  for (const sample of samples) sum += sample * sample;
  if (samples.length === 0 || sum === 0) return null;
  return 10 * Math.log10(sum / samples.length);
}

/** Levels in dB averaged as power, as the microphone adds them. */
export function powerMeanDb(levels: readonly number[]): number | null {
  if (levels.length === 0) return null;
  const power = levels.reduce((total, db) => total + 10 ** (db / 10), 0);
  return 10 * Math.log10(power / levels.length);
}

/** The echo's levels kept: about the last 5 s of the voice. */
export const ECHO_LEVEL_FRAMES = 160;
/** About 1 s of them before the echo's level counts. */
export const ECHO_LEVEL_MIN_FRAMES = 30;
/** Older ones no longer count: the volume may have changed since. */
export const ECHO_LEVEL_MAX_AGE_MS = 60_000;
/** The echo's loud moments: this share of its frames is quieter. */
export const ECHO_LEVEL_PERCENTILE = 0.95;
/** A ceiling below this is no echo worth checking: the room's own hush. */
export const ECHO_LEVEL_MIN_DB = -75;
/** This much louder than the echo's loud moments: a person, at once. */
export const PERSON_MARGIN_DB = 10;
/** The level falls at least this much where the lowering reached the echo. */
export const ECHO_DROP_DB = 6;
/**
 * A fall between this and `ECHO_DROP_DB` is in doubt: a person's speech
 * falls so much now and then by itself, an echo the lowering reached late
 * no more. Such a turn must show it is a person's afterwards.
 */
export const ECHO_DOUBT_DB = 3;
/** The level compared against: the frames up to the stretch's start. */
export const LEVEL_BEFORE_MS = 160;
/** How long the level is measured once the lowering has reached it. */
export const LEVEL_AFTER_MS = 96;
/**
 * Beyond the output's and the microphone's delays: the lowering's own ramp
 * (30 ms in a browser) and the microphone's buffer on its way to the page.
 */
export const LEVEL_RAMP_MS = 64;

/** The echo's levels in dBFS, with when each was heard (ms). */
export type EchoLevel = readonly (readonly [at: number, db: number])[];

export const echoLevel = (): EchoLevel => [];

export const echoLevelStep = (
  levels: EchoLevel,
  level: number | null,
  at: number,
): EchoLevel =>
  level === null
    ? levels
    : [...levels, [at, level] as const].slice(-ECHO_LEVEL_FRAMES);

/** The echo's loud moments in dBFS, once enough of it was heard lately. */
export function echoCeiling(levels: EchoLevel, now: number): number | null {
  const sorted = levels
    .filter(([at]) => now - at <= ECHO_LEVEL_MAX_AGE_MS)
    .map(([, db]) => db)
    .sort((a, b) => a - b);
  if (sorted.length < ECHO_LEVEL_MIN_FRAMES) return null;
  const ceiling =
    sorted[
      Math.min(
        sorted.length - 1,
        Math.floor(ECHO_LEVEL_PERCENTILE * sorted.length),
      )
    ];
  return ceiling >= ECHO_LEVEL_MIN_DB ? ceiling : null;
}

export type LevelVerdict = "pending" | "person" | "echo";

export interface LevelCheck {
  verdict: LevelVerdict;
  /** Louder than the echo's loud moments by the margin, at one of its frames. */
  loud: boolean;
  /** A person's by its level, but it fell part way when the voice was lowered. */
  doubtful: boolean;
  ceiling: number | null;
  /** Since the stretch's first frame ended. */
  sinceMs: number;
  /** Until the lowering can be heard at all: the output's and input's delays. */
  heardFromMs: number;
  /** Until it is heard in full: the ramp and the microphone's buffer after. */
  fullFromMs: number;
  /** The stretch's frames that ended before the lowering could be heard. */
  unlowered: readonly number[];
  /** Its frames from the lowering heard in full, `LEVEL_AFTER_MS` of them. */
  after: readonly number[];
}

const delay = (ms: number) => (Number.isFinite(ms) ? Math.max(0, ms) : 0);

/**
 * A stretch has begun with a frame at `level`. Without an echo level to go
 * by, or louder than it, the stretch is a person's, as before this check.
 */
export function levelCheckStart({
  level,
  ceiling,
  outputDelayMs,
  inputDelayMs,
}: {
  level: number | null;
  ceiling: number | null;
  outputDelayMs: number;
  inputDelayMs: number;
}): LevelCheck {
  const loud =
    ceiling !== null && level !== null && level >= ceiling + PERSON_MARGIN_DB;
  const heardFromMs = delay(outputDelayMs) + delay(inputDelayMs);
  return {
    verdict: loud || ceiling === null ? "person" : "pending",
    loud,
    doubtful: false,
    ceiling,
    sinceMs: 0,
    heardFromMs,
    fullFromMs: heardFromMs + LEVEL_RAMP_MS,
    unlowered: level === null ? [] : [level],
    after: [],
  };
}

/** The stretch's next frame. */
export function levelCheckStep(
  check: LevelCheck,
  level: number | null,
  frameMs: number,
): LevelCheck {
  const sinceMs = check.sinceMs + frameMs;
  const loud =
    check.loud ||
    (level !== null &&
      check.ceiling !== null &&
      level >= check.ceiling + PERSON_MARGIN_DB);
  if (check.verdict !== "pending") return { ...check, sinceMs, loud };
  if (loud) return { ...check, sinceMs, loud, verdict: "person" };
  const unlowered =
    level !== null && sinceMs <= check.heardFromMs
      ? [...check.unlowered, level]
      : check.unlowered;
  const after =
    level !== null && sinceMs - frameMs >= check.fullFromMs
      ? [...check.after, level]
      : check.after;
  if (sinceMs - check.fullFromMs < LEVEL_AFTER_MS)
    return { ...check, sinceMs, unlowered, after };
  const before = powerMeanDb(unlowered);
  const heard = powerMeanDb(after);
  const change = before === null || heard === null ? null : heard - before;
  if (change !== null && change <= -ECHO_DROP_DB)
    return { ...check, sinceMs, unlowered, after, verdict: "echo" };
  return {
    ...check,
    sinceMs,
    unlowered,
    after,
    verdict: "person",
    doubtful: change !== null && change <= -ECHO_DOUBT_DB,
  };
}

/** A frame's level, and whether it may teach the echo's level once old. */
type Heard = { level: number | null; echo: boolean };

/** Listening over the voice: the gate and, for each stretch, its level check. */
export interface OverVoiceListen {
  gate: OverVoiceGate;
  check: LevelCheck | null;
  /** The last frames, `LEVEL_BEFORE_MS` of them. */
  recent: readonly Heard[];
  /** The frames before the stretch: the echo's, if the stretch was. */
  before: readonly number[];
  /**
   * After an echo the voice is back up: until that is heard, no stretch
   * begins.
   */
  settleMs: number;
}

export const overVoiceListen = (): OverVoiceListen => ({
  gate: overVoiceGate(),
  check: null,
  recent: [],
  before: [],
  settleMs: 0,
});

export interface OverVoiceListenStep {
  listen: OverVoiceListen;
  /** Speech may be starting: the voice is lowered while it lasts. */
  lowered: boolean;
  /** A person's speech lasted long enough: the voice yields. */
  confirmed: boolean;
  /** The stretch was the voice's echo: it ends, and the voice comes back. */
  echo: boolean;
  /**
   * On confirmation: no louder than the echo, and its level fell part way
   * when the voice was lowered. The turn must show it is a person's.
   */
  doubtful: boolean;
  /** Levels of the voice's echo heard at full voice, for `echoLevelStep`. */
  heardEcho: readonly number[];
}

/**
 * One detector frame over the voice. `ceiling` is `echoCeiling` of the
 * echo heard so far; `level` the frame's `frameLevelDb`.
 *
 * The echo's level is taught only what is surely the echo: frames no
 * stretch followed within `LEVEL_BEFORE_MS` (a person's first sounds come
 * before the detector is sure of them), and a stretch's frames at full
 * voice once it was found to be echo. Not a stretch that ended undecided:
 * that may be a person's short "ja".
 */
export function overVoiceListenStep(
  listen: OverVoiceListen,
  {
    probability,
    level,
    frameMs,
    minSpeechMs = DEFAULT_OVER_VOICE_MIN_SPEECH_MS,
    ceiling,
    outputDelayMs,
    inputDelayMs,
  }: {
    probability: number;
    level: number | null;
    frameMs: number;
    minSpeechMs?: number;
    ceiling: number | null;
    outputDelayMs: number;
    inputDelayMs: number;
  },
): OverVoiceListenStep {
  const keep = Math.max(1, Math.round(LEVEL_BEFORE_MS / frameMs));
  const all = [...listen.recent, { level, echo: true }];
  const gone = all.slice(0, Math.max(0, all.length - keep));
  const recent = all.slice(-keep);
  const quiet = {
    lowered: false,
    confirmed: false,
    echo: false,
    doubtful: false,
  };
  /** The frames now kept from teaching: a stretch's, or the voice's return. */
  const held = (frames: readonly Heard[]) =>
    frames.map((frame) => ({ ...frame, echo: false }));

  if (listen.settleMs > 0)
    return {
      ...quiet,
      listen: {
        ...overVoiceListen(),
        recent: held(recent),
        settleMs: Math.max(0, listen.settleMs - frameMs),
      },
      heardEcho: [],
    };

  const step = overVoiceStep(listen.gate, probability, frameMs, minSpeechMs);
  if (step.gate.speechMs === 0)
    return {
      ...quiet,
      listen: { ...overVoiceListen(), recent },
      heardEcho: gone.flatMap((old) =>
        old.echo && old.level !== null ? [old.level] : [],
      ),
    };

  if (listen.check === null) {
    // A stretch begins: the frames before it are the person's, or the echo's.
    const check = levelCheckStart({
      level,
      ceiling,
      outputDelayMs,
      inputDelayMs,
    });
    const confirmed = step.confirmed && check.verdict === "person";
    return {
      ...quiet,
      listen: {
        ...listen,
        gate: step.gate,
        check,
        recent: held(recent),
        before: listen.recent.flatMap((frame) =>
          frame.echo && frame.level !== null ? [frame.level] : [],
        ),
      },
      lowered: step.lowered,
      confirmed,
      heardEcho: gone.flatMap((old) =>
        old.echo && old.level !== null ? [old.level] : [],
      ),
    };
  }

  const check = levelCheckStep(listen.check, level, frameMs);
  if (check.verdict === "echo")
    return {
      ...quiet,
      echo: true,
      listen: {
        ...overVoiceListen(),
        recent: held(recent),
        settleMs: check.fullFromMs,
      },
      heardEcho: [...listen.before, ...check.unlowered],
    };
  const confirmed = step.confirmed && check.verdict === "person";
  return {
    listen: { ...listen, gate: step.gate, check, recent: held(recent) },
    lowered: step.lowered,
    confirmed,
    echo: false,
    doubtful: confirmed && check.doubtful,
    heardEcho: [],
  };
}
