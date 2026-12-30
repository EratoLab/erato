import { describe, expect, it } from "vitest";

import {
  claimsEnd,
  DEFAULT_GIVING_WAY_TIMES as TIMES,
  givesWay,
  givingWayTimes,
  goesOnInPlace,
  openFloor,
  quietBeforeSayingAgainMs,
  soundBegins,
  soundEnds,
  trailOffMs,
  voiceGoesOn,
} from "./givingWay";

import type { Floor } from "./givingWay";

/** A sound that was no speech, and the voice goes on at `wentOn`. */
const soundAndGoOn = (floor: Floor, began: number, wentOn: number) =>
  voiceGoesOn(soundEnds(soundBegins(floor, began, TIMES), true), wentOn, TIMES);

describe("who has the floor when a sound comes over the voice", () => {
  it("gives way to a first sound, and may go on in place after it", () => {
    const floor = soundBegins(openFloor(), 1000, TIMES);
    expect(givesWay(floor, 1000)).toBe(true);
    expect(goesOnInPlace(floor)).toBe(true);
    expect(quietBeforeSayingAgainMs(floor, TIMES)).toBe(400);
  });

  it("leaves the floor for a sound that follows its going on within two seconds", () => {
    const once = soundAndGoOn(openFloor(), 9800, 10_000);
    const again = soundBegins(once, 11_999, TIMES);
    expect(givesWay(again, 11_999)).toBe(true);
    expect(goesOnInPlace(again)).toBe(false);
    expect(quietBeforeSayingAgainMs(again, TIMES)).toBe(900);
  });

  it("takes a sound two seconds after it went on as a first one", () => {
    const once = soundAndGoOn(openFloor(), 9800, 10_000);
    const later = soundBegins(once, 12_000, TIMES);
    expect(goesOnInPlace(later)).toBe(true);
    expect(quietBeforeSayingAgainMs(later, TIMES)).toBe(400);
  });

  it("leaves the floor for a sound that comes while it still waits", () => {
    const waiting = soundEnds(soundBegins(openFloor(), 1000, TIMES), true);
    const again = soundBegins(waiting, 1300, TIMES);
    expect(goesOnInPlace(again)).toBe(false);
    expect(quietBeforeSayingAgainMs(again, TIMES)).toBe(900);
  });

  it("does not count a sound the voice never fell silent for", () => {
    const unheard = soundEnds(soundBegins(openFloor(), 1000, TIMES), false);
    expect(goesOnInPlace(soundBegins(unheard, 1300, TIMES))).toBe(true);
  });

  it("starts the row anew once a sound was speech", () => {
    const once = soundAndGoOn(openFloor(), 9800, 10_000);
    const spoke = claimsEnd(soundBegins(once, 10_300, TIMES));
    expect(spoke.sound).toBe(false);
    expect(goesOnInPlace(spoke)).toBe(true);
  });

  it("pauses for ten seconds once it went on twice within five", () => {
    const twice = soundAndGoOn(
      soundAndGoOn(openFloor(), 9800, 10_000),
      13_000,
      14_000,
    );
    expect(givesWay(twice, 20_000)).toBe(false);
    expect(givesWay(twice, 23_999)).toBe(false);
    expect(givesWay(twice, 24_000)).toBe(true);
  });

  it("counts goings-on further apart one by one", () => {
    const apart = soundAndGoOn(
      soundAndGoOn(openFloor(), 9800, 10_000),
      15_800,
      16_000,
    );
    expect(givesWay(apart, 18_000)).toBe(true);
  });

  it("trails off faster where the device plays the voice late", () => {
    expect(trailOffMs(12, TIMES)).toBe(300);
    expect(trailOffMs(150, TIMES)).toBe(200);
    expect(trailOffMs(400, TIMES)).toBe(100);
    expect(trailOffMs(Number.NaN, TIMES)).toBe(300);
    expect(trailOffMs(150, { ...TIMES, trailOffMs: 450 })).toBe(350);
    expect(trailOffMs(0, { ...TIMES, trailOffMs: 9000 })).toBe(2000);
  });

  it("reads its times from the deployment", () => {
    const times = {
      ...TIMES,
      quietBeforeGoingOnMs: 600,
      quietAfterSecondSoundMs: 1500,
      secondSoundWithinMs: 500,
      wentOnTwiceWithinMs: 1000,
      pauseAtOnceForMs: 3000,
    };
    const once = voiceGoesOn(
      soundEnds(soundBegins(openFloor(), 9800, times), true),
      10_000,
      times,
    );
    expect(quietBeforeSayingAgainMs(once, times)).toBe(600);
    const soon = soundBegins(once, 10_499, times);
    expect(goesOnInPlace(soon)).toBe(false);
    expect(quietBeforeSayingAgainMs(soon, times)).toBe(1500);
    expect(goesOnInPlace(soundBegins(once, 10_500, times))).toBe(true);
    const twice = voiceGoesOn(soundEnds(soon, true), 10_900, times);
    expect(givesWay(twice, 13_899)).toBe(false);
    expect(givesWay(twice, 13_900)).toBe(true);
  });
});

describe("the deployment's times for giving way", () => {
  it("are the defaults where nothing is set", () => {
    expect(givingWayTimes(undefined, "de")).toEqual(TIMES);
  });

  it("read every time under its written name", () => {
    const written = {
      trail_off_ms: 110,
      in_place_min_left_ms: 20,
      quiet_before_going_on_ms: 30,
      quiet_after_second_sound_ms: 40,
      second_sound_within_ms: 50,
      went_on_twice_within_ms: 60,
      pause_at_once_for_ms: 70,
    };
    expect(givingWayTimes(written, "en")).toEqual({
      trailOffMs: 110,
      inPlaceMinLeftMs: 20,
      quietBeforeGoingOnMs: 30,
      quietAfterSecondSoundMs: 40,
      secondSoundWithinMs: 50,
      wentOnTwiceWithinMs: 60,
      pauseAtOnceForMs: 70,
    });
  });

  it("take a language's own value before the one of all languages", () => {
    const written = {
      trail_off_ms: 250,
      quiet_before_going_on_ms: 500,
      languages: { fr: { trail_off_ms: 350 } },
    };
    expect(givingWayTimes(written, "fr-CA")).toEqual({
      ...TIMES,
      trailOffMs: 350,
      quietBeforeGoingOnMs: 500,
    });
    expect(givingWayTimes(written, "en")).toEqual({
      ...TIMES,
      trailOffMs: 250,
      quietBeforeGoingOnMs: 500,
    });
  });

  it("keep the default for a value that is no time", () => {
    const written = { trail_off_ms: -1, pause_at_once_for_ms: "long" } as never;
    expect(givingWayTimes(written, "en")).toEqual(TIMES);
  });
});
