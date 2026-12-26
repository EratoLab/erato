/**
 * The arithmetic of a trip of one or more days, in whole minutes after local
 * midnight: timetables with stays, breaks and nights, the daily driving
 * limit, the latest arrival each day, and the best orders of the best stops
 * (or the times of an order given). Places are indices into the measured
 * travel times; nothing here asks the app.
 */

/** A measured leg: whole minutes and metres, or undefined when not measured. */
export type LegOf = (
  from: number,
  to: number,
) => { minutes: number; meters: number } | undefined;

export interface TripRules {
  startMinutes: number;
  /** The latest arrival each day (home, or the night's place), minutes after midnight. */
  backByMinutes: number;
  /** The most driving a day. */
  maxDrivingMinutes: number;
  /** A break after this much continuous driving; null for none (transit). */
  breakEveryMinutes: number | null;
  breakMinutes: number;
  maxStops: number;
  /** The most days; a night is spent at a stop between two days. 1 when left out. */
  days?: number;
}

export interface TripStop {
  place: number;
  stayMinutes: number;
  /** The night after this stop is spent here (trips of more days). */
  overnight?: boolean;
}

/** A trip of more days numbers each entry with its day, from 1. */
export type TimetableEntry = (
  | { event: "leave"; at: number; place: number }
  | { event: "stop"; at: number; until: number; place: number }
  | { event: "break"; at: number; until: number }
  | { event: "night"; at: number; place: number }
  | { event: "back"; at: number; place: number }
) & { day?: number };

export interface Tour {
  /** The stops' places, in the order visited. */
  stops: number[];
  timetable: TimetableEntry[];
  /** All the driving, every day. */
  drivingMinutes: number;
  meters: number;
  /** The arrival at the end, on the last day. */
  backAt: number;
  /** Trips of more days: the places of the nights, in order. */
  nights?: number[];
  /** Trips of more days: each day's driving. */
  drivingByDay?: number[];
}

interface Under {
  at: number;
  driving: number;
  /** Today's driving. */
  today: number;
  day: number;
  /** Driving since the last break or stay of at least a break's length. */
  continuous: number;
  meters: number;
  timetable: TimetableEntry[];
  nights: number[];
  drivingByDay: number[];
}

const daysOf = (rules: TripRules) => Math.max(1, rules.days ?? 1);

/** An entry, numbered with its day where the trip may have more. */
const entry = (
  value: TimetableEntry,
  under: Pick<Under, "day">,
  rules: TripRules,
): TimetableEntry => (daysOf(rules) > 1 ? { ...value, day: under.day } : value);

const startOf = (origin: number, rules: TripRules): Under => ({
  at: rules.startMinutes,
  driving: 0,
  today: 0,
  day: 1,
  continuous: 0,
  meters: 0,
  timetable: [
    entry(
      { event: "leave", at: rules.startMinutes, place: origin },
      { day: 1 },
      rules,
    ),
  ],
  nights: [],
  drivingByDay: [0],
});

/** Drives one leg, stopping for a break inside it whenever the rules say. */
function drive(
  under: Under,
  leg: { minutes: number; meters: number },
  rules: TripRules,
): Under {
  let { at, continuous } = under;
  const timetable = [...under.timetable];
  let left = leg.minutes;
  const every = rules.breakEveryMinutes;
  while (every !== null && continuous + left > every) {
    const part = every - continuous;
    at += part;
    left -= part;
    timetable.push(
      entry(
        { event: "break", at, until: at + rules.breakMinutes },
        under,
        rules,
      ),
    );
    at += rules.breakMinutes;
    continuous = 0;
  }
  const drivingByDay = [...under.drivingByDay];
  drivingByDay[under.day - 1] += leg.minutes;
  return {
    ...under,
    at: at + left,
    driving: under.driving + leg.minutes,
    today: under.today + leg.minutes,
    continuous: continuous + left,
    meters: under.meters + leg.meters,
    timetable,
    drivingByDay,
  };
}

function stay(under: Under, stop: TripStop, rules: TripRules): Under {
  const until = under.at + stop.stayMinutes;
  return {
    ...under,
    at: until,
    continuous: stop.stayMinutes >= rules.breakMinutes ? 0 : under.continuous,
    timetable: [
      ...under.timetable,
      entry(
        { event: "stop", at: under.at, until, place: stop.place },
        under,
        rules,
      ),
    ],
  };
}

/** The night at `place`, and the next morning's start from it. */
function night(under: Under, place: number, rules: TripRules): Under {
  const next = { day: under.day + 1 };
  return {
    ...under,
    at: rules.startMinutes,
    today: 0,
    day: next.day,
    continuous: 0,
    timetable: [
      ...under.timetable,
      entry({ event: "night", at: under.at, place }, under, rules),
      entry({ event: "leave", at: rules.startMinutes, place }, next, rules),
    ],
    nights: [...under.nights, place],
    drivingByDay: [...under.drivingByDay, 0],
  };
}

const withinRules = (under: Under, rules: TripRules) =>
  under.today <= rules.maxDrivingMinutes && under.at <= rules.backByMinutes;

/** The tour that ends after driving home from `done`'s place. */
function tourOf(
  order: readonly TripStop[],
  done: Under,
  back: number,
  rules: TripRules,
): Tour {
  return {
    stops: order.map(({ place }) => place),
    timetable: [
      ...done.timetable,
      entry({ event: "back", at: done.at, place: back }, done, rules),
    ],
    drivingMinutes: done.driving,
    meters: done.meters,
    backAt: done.at,
    ...(daysOf(rules) > 1
      ? { nights: done.nights, drivingByDay: done.drivingByDay }
      : {}),
  };
}

/**
 * The timetable of visiting `stops` in order from `origin` and returning to
 * `back`, or null when a leg was not measured. A trip of more days spends
 * the night after each `overnight` stop, and otherwise after the stop where
 * going on would break the day's rules. It may break the rules; `keepsRules`
 * says.
 */
export function timetableOf(
  stops: readonly TripStop[],
  origin: number,
  back: number,
  legOf: LegOf,
  rules: TripRules,
): Tour | null {
  let under = startOf(origin, rules);
  let from = origin;
  for (const [index, stop] of stops.entries()) {
    const leg = legOf(from, stop.place);
    if (!leg) return null;
    under = stay(drive(under, leg, rules), stop, rules);
    from = stop.place;
    if (under.day >= daysOf(rules)) continue;
    // Going on: to the next stop and its stay, or home after the last.
    const next = stops.at(index + 1);
    const nextLeg = legOf(from, next?.place ?? back);
    if (!nextLeg) return null;
    const driven = drive(under, nextLeg, rules);
    const goingOn = next ? stay(driven, next, rules) : driven;
    if (stop.overnight || !withinRules(goingOn, rules))
      under = night(under, from, rules);
  }
  const home = legOf(from, back);
  if (!home) return null;
  return tourOf(stops, drive(under, home, rules), back, rules);
}

/** Whether the tour keeps every day's driving limit and latest arrival. */
export const keepsRules = (tour: Tour, rules: TripRules) => {
  const byDay = tour.drivingByDay ?? [tour.drivingMinutes];
  const arrivals = tour.timetable.filter(
    (entry) => entry.event === "night" || entry.event === "back",
  );
  return (
    byDay.every((minutes) => minutes <= rules.maxDrivingMinutes) &&
    arrivals.every(({ at }) => at <= rules.backByMinutes)
  );
};

/**
 * How a tour scores: each stop counts by its place in `ranked` (the best
 * stop as many points as there are stops to choose from, the last one
 * point), so more stops of better rank come first.
 */
const scoreOf = (tour: Tour, weight: ReadonlyMap<number, number>) =>
  tour.stops.reduce((sum, place) => sum + (weight.get(place) ?? 0), 0);

const compareKeys = (a: readonly number[], b: readonly number[]) => {
  for (let i = 0; i < Math.min(a.length, b.length); i += 1) {
    if (a[i] !== b[i]) return a[i] - b[i];
  }
  return a.length - b.length;
};

/**
 * The best tours over `ranked` (best first), each a different set of
 * stops in its best order: every order of every subset of up to
 * `rules.maxStops` stops, with the nights at every possible stop on a trip
 * of more days, that keeps the rules, scored by rank, then less driving,
 * then fewer days, then the earlier return. With `fixed`, only that order
 * of all its stops, and the nights' places are what is chosen.
 */
export function bestTours(
  ranked: readonly TripStop[],
  origin: number,
  back: number,
  legOf: LegOf,
  rules: TripRules,
  count = 3,
  fixed = false,
): Tour[] {
  const weight = new Map(
    ranked.map(({ place }, index) => [place, ranked.length - index]),
  );
  const days = daysOf(rules);
  const daysUsed = (tour: Tour) => (tour.nights?.length ?? 0) + 1;
  const better = (a: Tour, b: Tour) =>
    scoreOf(b, weight) - scoreOf(a, weight) ||
    a.drivingMinutes - b.drivingMinutes ||
    daysUsed(a) - daysUsed(b) ||
    a.backAt - b.backAt ||
    compareKeys(a.stops, b.stops);
  const bySet = new Map<string, Tour>();
  const most = fixed ? ranked.length : rules.maxStops;

  const visit = (order: TripStop[], under: Under, from: number) => {
    const last = order.at(-1);
    const mustSleep = last?.overnight === true && under.day < days;
    if (
      order.length > 0 &&
      (!fixed || order.length === ranked.length) &&
      !mustSleep
    ) {
      const home = legOf(from, back);
      if (home) {
        const done = drive(under, home, rules);
        if (withinRules(done, rules)) {
          const tour = tourOf(order, done, back, rules);
          const key = [...tour.stops].sort((a, b) => a - b).join(",");
          const kept = bySet.get(key);
          if (!kept || better(tour, kept) < 0) bySet.set(key, tour);
        }
      }
    }
    // Sleep here and go on the next day.
    if (last && under.day < days && under.at <= rules.backByMinutes) {
      const slept = night(under, from, rules);
      if (mustSleep) {
        extend(order, slept, from);
        return;
      }
      extend(order, slept, from, true);
    }
    if (!mustSleep) extend(order, under, from);
  };

  const extend = (
    order: TripStop[],
    under: Under,
    from: number,
    afterNight = false,
  ) => {
    if (afterNight) {
      // After a night, going home at once is also a way to end.
      const home = legOf(from, back);
      if (home && (!fixed || order.length === ranked.length)) {
        const done = drive(under, home, rules);
        if (withinRules(done, rules)) {
          const tour = tourOf(order, done, back, rules);
          const key = [...tour.stops].sort((a, b) => a - b).join(",");
          const kept = bySet.get(key);
          if (!kept || better(tour, kept) < 0) bySet.set(key, tour);
        }
      }
    }
    if (order.length >= most) return;
    const nextStops = fixed ? [ranked[order.length]] : ranked;
    for (const stop of nextStops) {
      if (order.includes(stop)) continue;
      const leg = legOf(from, stop.place);
      if (!leg) continue;
      const next = stay(drive(under, leg, rules), stop, rules);
      // Later stops only add driving and time to the day.
      if (!withinRules(next, rules)) continue;
      visit([...order, stop], next, stop.place);
    }
  };

  extend([], startOf(origin, rules), origin);
  return [...bySet.values()].sort(better).slice(0, count);
}
