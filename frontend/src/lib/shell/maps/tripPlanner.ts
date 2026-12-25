/**
 * The arithmetic of a day trip, in whole minutes after local midnight:
 * timetables with stays and breaks, the daily driving limit, the latest
 * return, and the best orders of the best stops. Places are indices into
 * the measured travel times; nothing here asks the app.
 */

/** A measured leg: whole minutes and metres, or undefined when not measured. */
export type LegOf = (
  from: number,
  to: number,
) => { minutes: number; meters: number } | undefined;

export interface TripRules {
  startMinutes: number;
  /** The latest return, minutes after midnight. */
  backByMinutes: number;
  maxDrivingMinutes: number;
  /** A break after this much continuous driving; null for none (transit). */
  breakEveryMinutes: number | null;
  breakMinutes: number;
  maxStops: number;
}

export interface TripStop {
  place: number;
  stayMinutes: number;
}

export type TimetableEntry =
  | { event: "leave"; at: number; place: number }
  | { event: "stop"; at: number; until: number; place: number }
  | { event: "break"; at: number; until: number }
  | { event: "back"; at: number; place: number };

export interface Tour {
  /** The stops' places, in the order visited. */
  stops: number[];
  timetable: TimetableEntry[];
  drivingMinutes: number;
  meters: number;
  backAt: number;
}

interface Under {
  at: number;
  driving: number;
  /** Driving since the last break or stay of at least a break's length. */
  continuous: number;
  meters: number;
  timetable: TimetableEntry[];
}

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
    timetable.push({ event: "break", at, until: at + rules.breakMinutes });
    at += rules.breakMinutes;
    continuous = 0;
  }
  return {
    at: at + left,
    driving: under.driving + leg.minutes,
    continuous: continuous + left,
    meters: under.meters + leg.meters,
    timetable,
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
      { event: "stop", at: under.at, until, place: stop.place },
    ],
  };
}

const withinRules = (under: Under, rules: TripRules) =>
  under.driving <= rules.maxDrivingMinutes && under.at <= rules.backByMinutes;

/**
 * The timetable of visiting `stops` in order from `origin` and returning to
 * `back`, or null when a leg was not measured. It may break the rules;
 * `keepsRules` says.
 */
export function timetableOf(
  stops: readonly TripStop[],
  origin: number,
  back: number,
  legOf: LegOf,
  rules: TripRules,
): Tour | null {
  let under: Under = {
    at: rules.startMinutes,
    driving: 0,
    continuous: 0,
    meters: 0,
    timetable: [{ event: "leave", at: rules.startMinutes, place: origin }],
  };
  let from = origin;
  for (const stop of stops) {
    const leg = legOf(from, stop.place);
    if (!leg) return null;
    under = stay(drive(under, leg, rules), stop, rules);
    from = stop.place;
  }
  const home = legOf(from, back);
  if (!home) return null;
  under = drive(under, home, rules);
  return {
    stops: stops.map(({ place }) => place),
    timetable: [
      ...under.timetable,
      { event: "back", at: under.at, place: back },
    ],
    drivingMinutes: under.driving,
    meters: under.meters,
    backAt: under.at,
  };
}

export const keepsRules = (tour: Tour, rules: TripRules) =>
  tour.drivingMinutes <= rules.maxDrivingMinutes &&
  tour.backAt <= rules.backByMinutes;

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
 * `rules.maxStops` stops that keeps the rules, scored by rank, then less
 * driving, then the earlier return.
 */
export function bestTours(
  ranked: readonly TripStop[],
  origin: number,
  back: number,
  legOf: LegOf,
  rules: TripRules,
  count = 3,
): Tour[] {
  const weight = new Map(
    ranked.map(({ place }, index) => [place, ranked.length - index]),
  );
  const better = (a: Tour, b: Tour) =>
    scoreOf(b, weight) - scoreOf(a, weight) ||
    a.drivingMinutes - b.drivingMinutes ||
    a.backAt - b.backAt ||
    compareKeys(a.stops, b.stops);
  const bySet = new Map<string, Tour>();

  const visit = (order: TripStop[], under: Under, from: number) => {
    if (order.length > 0) {
      const home = legOf(from, back);
      if (home) {
        const done = drive(under, home, rules);
        if (withinRules(done, rules)) {
          const tour: Tour = {
            stops: order.map(({ place }) => place),
            timetable: [
              ...done.timetable,
              { event: "back", at: done.at, place: back },
            ],
            drivingMinutes: done.driving,
            meters: done.meters,
            backAt: done.at,
          };
          const key = [...tour.stops].sort((a, b) => a - b).join(",");
          const kept = bySet.get(key);
          if (!kept || better(tour, kept) < 0) bySet.set(key, tour);
        }
      }
    }
    if (order.length >= rules.maxStops) return;
    for (const stop of ranked) {
      if (order.includes(stop)) continue;
      const leg = legOf(from, stop.place);
      if (!leg) continue;
      const next = stay(drive(under, leg, rules), stop, rules);
      // Later stops only add driving and time.
      if (!withinRules(next, rules)) continue;
      visit([...order, stop], next, stop.place);
    }
  };

  visit(
    [],
    {
      at: rules.startMinutes,
      driving: 0,
      continuous: 0,
      meters: 0,
      timetable: [{ event: "leave", at: rules.startMinutes, place: origin }],
    },
    origin,
  );
  return [...bySet.values()].sort(better).slice(0, count);
}
