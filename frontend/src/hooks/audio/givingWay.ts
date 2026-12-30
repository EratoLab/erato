/**
 * Who has the floor while the app's voice speaks and sounds come over it,
 * and what the voice does about it. Whoever gives way has not handed the
 * turn over: if the other says no more, they go on. Every rule reads one
 * thing off what is known before any word is, how likely the person wants
 * the floor, so a further practice of conversation is a further field of
 * {@link Floor}, not a timer of its own.
 */
import { byLanguageTag } from "@/lib/toolCallGist/spokenLanguageData";

/** The times of `audio_conversational.giving_way`, in milliseconds. */
export interface GivingWayTimes {
  trailOffMs: number;
  /** A come-back takes over late: with less left it would start mid-word. */
  inPlaceMinLeftMs: number;
  /** Counted from when the sound is known to have ended. */
  quietBeforeGoingOnMs: number;
  quietAfterSecondSoundMs: number;
  secondSoundWithinMs: number;
  wentOnTwiceWithinMs: number;
  pauseAtOnceForMs: number;
}

export const DEFAULT_GIVING_WAY_TIMES: GivingWayTimes = {
  trailOffMs: 300,
  inPlaceMinLeftMs: 100,
  quietBeforeGoingOnMs: 400,
  quietAfterSecondSoundMs: 900,
  secondSoundWithinMs: 2000,
  wentOnTwiceWithinMs: 5000,
  pauseAtOnceForMs: 10_000,
};

/* eslint-disable lingui/no-unlocalized-strings -- configuration keys */
const WRITTEN = {
  trailOffMs: "trail_off_ms",
  inPlaceMinLeftMs: "in_place_min_left_ms",
  quietBeforeGoingOnMs: "quiet_before_going_on_ms",
  quietAfterSecondSoundMs: "quiet_after_second_sound_ms",
  secondSoundWithinMs: "second_sound_within_ms",
  wentOnTwiceWithinMs: "went_on_twice_within_ms",
  pauseAtOnceForMs: "pause_at_once_for_ms",
} as const satisfies Record<keyof GivingWayTimes, string>;
/* eslint-enable lingui/no-unlocalized-strings */

type WrittenTimes = Partial<
  Record<(typeof WRITTEN)[keyof GivingWayTimes], number>
>;

/** `audio_conversational.giving_way` as the backend sends it. */
export type WrittenGivingWay = WrittenTimes & {
  enabled?: boolean;
  languages?: Partial<Record<string, WrittenTimes>>;
};

/**
 * The times while the user speaks `language`: what the deployment set for
 * that language, else for all, else the default.
 */
export function givingWayTimes(
  written: WrittenGivingWay | undefined,
  language: string,
): GivingWayTimes {
  const times = { ...DEFAULT_GIVING_WAY_TIMES };
  const sources = [written, byLanguageTag(written?.languages, language)];
  for (const key of Object.keys(WRITTEN) as (keyof GivingWayTimes)[])
    for (const source of sources) {
      const value: unknown = source?.[WRITTEN[key]];
      if (typeof value === "number" && Number.isFinite(value) && value >= 0)
        times[key] = value;
    }
  return times;
}

export interface Floor {
  /** When the voice last went on after a sound that was no turn. */
  wentOn: readonly number[];
  /** Sounds keep coming: until then the voice pauses instead. */
  pausesUntil: number;
  /**
   * Sounds in a row that were no speech so far: one that begins while the
   * voice still waits, or just after it went on, adds to the row.
   */
  claims: number;
  /** A sound is over the voice now. */
  sound: boolean;
  /** The voice is silent for a sound that ended, and has not gone on. */
  waiting: boolean;
}

export const openFloor = (): Floor => ({
  wentOn: [],
  pausesUntil: 0,
  claims: 0,
  sound: false,
  waiting: false,
});

export function soundBegins(
  floor: Floor,
  now: number,
  times: GivingWayTimes,
): Floor {
  const last = floor.wentOn.at(-1);
  const follows =
    floor.waiting ||
    (last !== undefined && now - last < times.secondSoundWithinMs);
  return {
    ...floor,
    claims: follows ? floor.claims + 1 : 1,
    sound: true,
    waiting: false,
  };
}

/** It was no speech. `voiceWaits`: the voice had fallen silent for it. */
export const soundEnds = (floor: Floor, voiceWaits: boolean): Floor => ({
  ...floor,
  sound: false,
  waiting: voiceWaits,
});

/** The sound was speech, or the voice stopped: the row ends. */
export const claimsEnd = (floor: Floor): Floor => ({
  ...floor,
  claims: 0,
  sound: false,
  waiting: false,
});

export function voiceGoesOn(
  floor: Floor,
  now: number,
  times: GivingWayTimes,
): Floor {
  const wentOn = [
    ...floor.wentOn.filter((t) => now - t < times.wentOnTwiceWithinMs),
    now,
  ];
  return {
    ...floor,
    wentOn,
    pausesUntil:
      wentOn.length >= 2 ? now + times.pauseAtOnceForMs : floor.pausesUntil,
    waiting: false,
  };
}

/**
 * Whether the voice trails off for a sound or pauses at once. Giving way
 * costs a dip in the voice where pausing costs a break; sounds
 * that keep coming (a keyboard, a colleague, the voice's own echo) would
 * make it waver.
 */
export const givesWay = (floor: Floor, now: number): boolean =>
  now >= floor.pausesUntil;

/**
 * Whether a voice still sounding may go on from where it is once the sound
 * has ended. After a second sound in a row it leaves the floor: a short word
 * said twice ("Stopp", "Stopp!") or a sentence begun after a pause would
 * have it carry on over the person again.
 */
export const goesOnInPlace = (floor: Floor): boolean => floor.claims <= 1;

export const quietBeforeSayingAgainMs = (
  floor: Floor,
  times: GivingWayTimes,
): number =>
  floor.claims <= 1
    ? times.quietBeforeGoingOnMs
    : times.quietAfterSecondSoundMs;

/** What the app takes as a trail-off. */
const SHORTEST_TRAIL_OFF_MS = 100;
const LONGEST_TRAIL_OFF_MS = 2000;
const LATE_OUTPUT_MS = 50;

/**
 * How long the trail-off may take at most: a device that plays the voice
 * late (Bluetooth, a car) has the person talk over it that much longer.
 */
export function trailOffMs(
  outputDelayMs: number,
  times: GivingWayTimes,
): number {
  const late = Number.isFinite(outputDelayMs)
    ? Math.max(0, outputDelayMs - LATE_OUTPUT_MS)
    : 0;
  return Math.min(
    LONGEST_TRAIL_OFF_MS,
    Math.max(SHORTEST_TRAIL_OFF_MS, Math.round(times.trailOffMs - late)),
  );
}
