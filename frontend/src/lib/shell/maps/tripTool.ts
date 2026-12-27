/* eslint-disable lingui/no-unlocalized-strings -- what the model reads, in English, never shown */
/**
 * `plan_trip`, in code: locate the start and the candidates and measure the
 * drive to each (one `maps.travelTimes` call), drop what cannot be reached
 * in the trip's days, measure the travel times among the best-ranked rest,
 * try every order of every subset with the nights at every possible stop,
 * and route the best tour through its stops. With `order: asGiven` the
 * model's own order is timed as it is: only its legs are measured and only
 * the nights' places are chosen. The model reads the question and words the
 * answer; it never adds up times itself.
 */
import { MAPS_GRID_MAX_PLACES, MAPS_MAX_VIA } from "@/lib/shell/contract/maps";

import {
  clipped,
  englishDuration,
  hasPosition,
  kilometersOf,
  legForModel,
  minutesOf,
  pinOf,
  reasonForModel,
  referenceOf,
  thinned,
} from "./mapsResults";
import { findRoute, travelTimes, untilAborted } from "./mapsShell";
import { mapsPageDataOf } from "./pageData";
import { sunsetUtc } from "./sunset";
import { bestTours, keepsRules, timetableOf } from "./tripPlanner";
import { tripWarnings } from "./tripWarnings";

import type { Positioned } from "./mapsResults";
import type { FoundPlaceRead, RouteRead, TravelReason } from "./mapsShell";
import type { MapsPageData } from "./pageData";
import type { PlanTripInput, TripCandidateAsked } from "./toolInput";
import type { TimetableEntry, Tour, TripRules, TripStop } from "./tripPlanner";
import type { TripWarning } from "./tripWarnings";
import type { HostShell } from "@/lib/hostShell";
import type {
  Maps2PlaceQuery,
  MapsAvoid,
  MapsLeg,
  MapsMode,
  MapsPath,
  MapsRouteFacts,
} from "@/lib/shell/contract/maps";

type Json = Record<string, unknown>;

/** The most candidates whose travel times among each other are measured. */
export const MEASURED_MAX = 6;
/** Rounds of asking again for pairs the app's share did not cover. */
const RETRY_ROUNDS = 3;
/** The longest the tool waits in all for the app's share to come back. */
const RETRY_WAIT_MAX_SECONDS = 75;
const DEFAULT_START = "09:00";
/** Without a sunset (polar day or night), back by the end of the day. */
const DAY_END = 23 * 60 + 59;

export interface TripOptions {
  signal?: AbortSignal;
  /** The device's date (YYYY-MM-DD) and minutes after midnight now; tests replace it. */
  now?: () => { date: string; minutes: number };
  /** Waits `seconds`; tests replace it. */
  sleep?: (seconds: number, signal?: AbortSignal) => Promise<void>;
  /** Minutes east of UTC on this device at a local date and time. */
  utcOffsetMinutes?: (date: string, minutes: number) => number;
  /** The device's time zone name, for the assumptions. */
  timeZone?: string;
}

export class TripError extends Error {}

const sleepFor = (seconds: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, seconds * 1000);
    signal?.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        reject(signal.reason);
      },
      { once: true },
    );
  });

const deviceOffset = (date: string, minutes: number) => {
  const [year, month, day] = date.split("-").map(Number);
  return -new Date(
    year,
    month - 1,
    day,
    Math.floor(minutes / 60),
    minutes % 60,
  ).getTimezoneOffset();
};

const deviceNow = () => {
  const now = new Date();
  const date = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  return { date, minutes: now.getHours() * 60 + now.getMinutes() };
};

/** The day after a YYYY-MM-DD date. */
export const nextDay = (date: string) => {
  const [year, month, day] = date.split("-").map(Number);
  const next = new Date(Date.UTC(year, month - 1, day + 1));
  return next.toISOString().slice(0, 10);
};

export const clockOf = (minutes: number) => {
  const whole = Math.round(minutes);
  return `${String(Math.floor(whole / 60)).padStart(2, "0")}:${String(whole % 60).padStart(2, "0")}`;
};

const minutesOfClock = (clock: string) => {
  const [hours, minutes] = clock.split(":").map(Number);
  return hours * 60 + minutes;
};

const offsetText = (minutes: number) => {
  const sign = minutes < 0 ? "-" : "+";
  const absolute = Math.abs(minutes);
  return `${sign}${clockOf(absolute)}`;
};

interface Measured {
  seconds: number;
  meters: number;
}

type Times = Map<string, Measured | TravelReason>;

const pairKey = (from: string, to: string) => `${from}>${to}`;

interface Common {
  mode: MapsMode;
  departAt?: string;
  avoid?: MapsAvoid;
}

/**
 * Measures `pairs` among `places`: as one grid when they are few enough,
 * else row by row from each pair's start; pairs the app's share did not
 * cover are asked again after the wait it names.
 */
async function measure(
  shell: HostShell,
  places: readonly Maps2PlaceQuery[],
  pairs: readonly [string, string][],
  common: Common,
  options: TripOptions,
  times: Times,
  grid = false,
): Promise<FoundPlaceRead[] | undefined> {
  const sleep = options.sleep ?? sleepFor;
  const byId = new Map(places.map((place) => [place.id, place]));
  let found: FoundPlaceRead[] | undefined;
  let waited = 0;
  let open = pairs.filter(([from, to]) => !times.has(pairKey(from, to)));
  for (let round = 0; round <= RETRY_ROUNDS && open.length > 0; round += 1) {
    let retryAfter = 0;
    const whole = grid && round === 0 && places.length <= MAPS_GRID_MAX_PLACES;
    const calls: { places: Maps2PlaceQuery[]; pairs: "grid" | "fromFirst" }[] =
      whole
        ? [{ places: [...places], pairs: "grid" }]
        : [...new Set(open.map(([from]) => from))].map((from) => ({
            places: [
              byId.get(from) as Maps2PlaceQuery,
              ...open
                .filter(([start]) => start === from)
                .map(([, to]) => byId.get(to) as Maps2PlaceQuery),
            ],
            pairs: "fromFirst",
          }));
    for (const request of calls) {
      const answer = await untilAborted(
        travelTimes(shell, {
          places: request.places,
          pairs: request.pairs,
          mode: common.mode,
          ...(common.departAt ? { departAt: common.departAt } : {}),
          ...(common.avoid ? { avoid: common.avoid } : {}),
        }),
        options.signal,
      );
      found ??= answer.places;
      for (const time of answer.times) {
        const key = pairKey(time.from, time.to);
        if (time.found)
          times.set(key, { seconds: time.seconds, meters: time.meters });
        else if (time.reason !== "busy")
          times.set(key, time.reason ?? "noRoute");
      }
      retryAfter = Math.max(retryAfter, answer.retryAfterSeconds ?? 0);
    }
    open = open.filter(([from, to]) => !times.has(pairKey(from, to)));
    if (open.length === 0 || round === RETRY_ROUNDS) break;
    const wait = Math.max(retryAfter, 1);
    if (waited + wait > RETRY_WAIT_MAX_SECONDS) break;
    waited += wait;
    await sleep(wait, options.signal);
  }
  for (const [from, to] of open) times.set(pairKey(from, to), "busy");
  return found;
}

interface RouteSegment {
  route: RouteRead;
  ids: string[];
}

/**
 * The route through `points` in order, in as many `maps.route` calls as
 * the stops allowed per call need, joined into one.
 */
export async function routeThrough(
  shell: HostShell,
  points: readonly Maps2PlaceQuery[],
  common: Common,
  signal?: AbortSignal,
): Promise<RouteRead> {
  const segments: RouteSegment[] = [];
  for (let start = 0; start < points.length - 1; ) {
    const end = Math.min(start + MAPS_MAX_VIA + 1, points.length - 1);
    const part = points.slice(start, end + 1);
    const via = part.slice(1, -1);
    const route = await untilAborted(
      findRoute(shell, {
        from: part[0],
        to: part[part.length - 1],
        mode: common.mode,
        ...(via.length > 0 ? { via } : {}),
        ...(common.departAt ? { departAt: common.departAt } : {}),
        ...(common.avoid ? { avoid: common.avoid } : {}),
      }),
      signal,
    );
    segments.push({ route, ids: part.map(({ id }) => id) });
    if (!route.found) return route;
    start = end;
  }
  if (segments.length === 1) return segments[0].route;
  return joinedRoute(segments);
}

function joinedFacts(
  all: (MapsRouteFacts | undefined)[],
): MapsRouteFacts | undefined {
  if (all.some((facts) => !facts)) return undefined;
  const facts = all as MapsRouteFacts[];
  return {
    hasTolls: facts.some(({ hasTolls }) => hasTolls),
    hasHighways: facts.some(({ hasHighways }) => hasHighways),
    walkMeters: facts.reduce((sum, { walkMeters }) => sum + walkMeters, 0),
    endGapMeters: Math.max(...facts.map(({ endGapMeters }) => endGapMeters)),
    countries: [...new Set(facts.flatMap(({ countries }) => countries))],
  };
}

type FoundRoute = Extract<RouteRead, { found: true }>;

/** Routes that were all found, joined: totals, one line, legs, facts. */
function joinedRoute(segments: RouteSegment[]): RouteRead {
  const routes = segments.map(({ route }) => route as FoundRoute);
  const first = routes[0];
  const last = routes[routes.length - 1];
  const sum = (key: "meters" | "seconds") =>
    routes.every((route) => route[key] !== undefined)
      ? routes.reduce((total, route) => total + (route[key] ?? 0), 0)
      : undefined;
  const legs: MapsLeg[] = routes.flatMap(
    (route, index) =>
      route.legs ??
      (route.meters !== undefined && route.seconds !== undefined
        ? [
            {
              from: segments[index].ids[0],
              to: segments[index].ids[segments[index].ids.length - 1],
              meters: route.meters,
              seconds: route.seconds,
              ...(route.facts ? { facts: route.facts } : {}),
            },
          ]
        : []),
  );
  const paths = routes.map((route) => route.path);
  const path = paths.every(Boolean)
    ? thinned(
        (paths as MapsPath[]).flatMap((line, index) =>
          index === 0 ? line : line.slice(1),
        ),
      )
    : undefined;
  const notices = [
    ...new Set(routes.flatMap((route) => route.notices ?? [])),
  ].slice(0, 10);
  const language = routes.find(
    (route) => route.noticesLanguage,
  )?.noticesLanguage;
  const meters = sum("meters");
  const seconds = sum("seconds");
  const facts = joinedFacts(routes.map((route) => route.facts));
  return {
    found: true,
    mode: first.mode,
    from: first.from,
    to: last.to,
    via: [
      ...routes.flatMap((route, index) => [
        ...(route.via ?? []),
        ...(index < routes.length - 1 ? [route.to] : []),
      ]),
    ],
    ...(meters !== undefined ? { meters } : {}),
    ...(seconds !== undefined ? { seconds } : {}),
    ...(path ? { path } : {}),
    ...(legs.length > 0 ? { legs } : {}),
    ...(facts ? { facts } : {}),
    ...(notices.length > 0 && language
      ? { notices, noticesLanguage: language }
      : {}),
  };
}

interface Candidate {
  asked: TripCandidateAsked;
  id: string;
  stayMinutes: number;
  place?: Positioned;
  drive?: Measured;
}

interface Settings {
  rules: TripRules;
  backByRule: "sunset" | "time";
  sunset: string | null;
  stayMinutes: number;
}

function settingsOf(
  input: PlanTripInput,
  when: { date: string; start: string },
  pageData: MapsPageData,
  origin: Positioned,
  options: TripOptions,
): Settings {
  const { defaults } = pageData;
  const start = minutesOfClock(when.start);
  const days = input.days ?? 1;
  const sunset = sunsetUtc(when.date, origin.latitude, origin.longitude);
  const offset = (options.utcOffsetMinutes ?? deviceOffset)(when.date, 12 * 60);
  const sunsetLocal =
    "minutes" in sunset ? Math.round(sunset.minutes + offset) : null;
  const backByRule =
    input.backBy && input.backBy !== "sunset" ? "time" : "sunset";
  const backBy =
    backByRule === "time"
      ? minutesOfClock(input.backBy as string)
      : (sunsetLocal ?? DAY_END);
  return {
    rules: {
      startMinutes: start,
      backByMinutes: Math.min(backBy, DAY_END),
      maxDrivingMinutes: input.maxDrivingMinutes ?? defaults.maxDrivingMinutes,
      breakEveryMinutes:
        input.mode === "driving"
          ? (input.breakEveryMinutes ?? defaults.breakEveryMinutes)
          : null,
      breakMinutes: input.breakMinutes ?? defaults.breakMinutes,
      // A trip of more days has room for more stops.
      maxStops: Math.min(
        input.maxStops ?? defaults.maxStops * days,
        MEASURED_MAX,
      ),
      days,
    },
    backByRule,
    sunset:
      sunsetLocal !== null && sunsetLocal >= 0 && sunsetLocal < 24 * 60
        ? clockOf(sunsetLocal)
        : null,
    stayMinutes: defaults.stayMinutes,
  };
}

const notFoundError = (role: string, name: string, place: FoundPlaceRead) => {
  const reason = place.found ? "noRoute" : (place.reason ?? "notFound");
  return new TripError(
    reason === "busy"
      ? `The map service is busy; ${role} ${name} could not be looked up. Answer without the plan and say the map service is busy.`
      : `${role[0].toUpperCase()}${role.slice(1)} ${name} was not found on the map (${reasonForModel(reason)}). Give its town as near, or ask the user.`,
  );
};

/** The trip's answer for the model and the card's view. */
export async function planTripResult(
  shell: HostShell,
  input: PlanTripInput,
  pageDataValue: unknown,
  options: TripOptions = {},
): Promise<{ result: Json; view: Json }> {
  const pageData = mapsPageDataOf(pageDataValue);
  const returnsElsewhere = input.returnTo !== undefined;
  const fixed = input.order === "asGiven";
  const days = input.days ?? 1;
  // Without a date: today from now when the model asked for now, or while
  // the usual start is still ahead; else tomorrow. A date of today starts
  // now (rounded up to five minutes) once the usual start has passed.
  const now = (options.now ?? deviceNow)();
  const date =
    input.date ??
    (input.start === "now" || now.minutes <= minutesOfClock(DEFAULT_START)
      ? now.date
      : nextDay(now.date));
  const fromNow = clockOf(Math.min(Math.ceil(now.minutes / 5) * 5, DAY_END));
  const start =
    input.start === "now"
      ? fromNow
      : (input.start ??
        (date === now.date && now.minutes > minutesOfClock(DEFAULT_START)
          ? fromNow
          : DEFAULT_START));
  const when = { date, start };
  const offset = (options.utcOffsetMinutes ?? deviceOffset)(
    date,
    minutesOfClock(start),
  );
  const common: Common = {
    mode: input.mode,
    // The traffic when driving, the timetable on transit.
    ...(input.mode !== "walking"
      ? { departAt: `${date}T${start}:00${offsetText(offset)}` }
      : {}),
    ...(input.avoid ? { avoid: input.avoid } : {}),
  };
  const candidates: Candidate[] = input.candidates.map((asked, index) => ({
    asked,
    id: `c${index + 1}`,
    stayMinutes: asked.stayMinutes ?? pageData.defaults.stayMinutes,
  }));
  const query = (
    place: {
      name: string;
      near?: string;
      address?: string;
      latitude?: number;
      longitude?: number;
    },
    id: string,
  ): Maps2PlaceQuery => ({
    id,
    name: place.name,
    ...(place.near ? { near: place.near } : {}),
    ...(place.address ? { address: place.address } : {}),
    ...(place.latitude !== undefined && place.longitude !== undefined
      ? { latitude: place.latitude, longitude: place.longitude }
      : {}),
  });

  // 1. Locate everything once and measure the drive from the start to each.
  const first = [
    query(input.origin, "o"),
    ...candidates.map(({ asked, id }) => query(asked, id)),
    ...(input.returnTo ? [query(input.returnTo, "b")] : []),
  ];
  const times: Times = new Map();
  const located =
    (await measure(
      shell,
      first,
      first.slice(1).map(({ id }): [string, string] => ["o", id]),
      common,
      options,
      times,
    )) ?? [];
  const foundById = new Map(located.map((place) => [place.id, place]));
  const origin = foundById.get("o");
  if (!origin || !hasPosition(origin))
    throw notFoundError(
      "the start",
      input.origin.name,
      origin ?? { id: "o", found: false },
    );
  let back: Positioned = origin;
  if (input.returnTo) {
    const end = foundById.get("b");
    if (!end || !hasPosition(end))
      throw notFoundError(
        "the end",
        input.returnTo.name,
        end ?? { id: "b", found: false },
      );
    back = end;
  }
  const settings = settingsOf(input, when, pageData, origin, options);
  const { rules } = settings;
  const left: { name: string; reason: string }[] = [];

  // 2. Drop what was not found, and what cannot be reached and left again in the day.
  for (const candidate of candidates) {
    const place = foundById.get(candidate.id);
    const drive = times.get(pairKey("o", candidate.id));
    if (!place || !hasPosition(place)) {
      left.push({
        name: candidate.asked.name,
        reason:
          place && !place.found ? (place.reason ?? "notFound") : "notFound",
      });
      continue;
    }
    if (drive === undefined || typeof drive === "string") {
      left.push({ name: candidate.asked.name, reason: drive ?? "noRoute" });
      continue;
    }
    candidate.place = place;
    candidate.drive = drive;
    // The model's own order is timed as it is, however far.
    if (fixed) continue;
    const outAndBack = minutesOf(drive.seconds);
    if (days > 1 || returnsElsewhere) {
      // Somewhere on the way, or a night away: out of reach only when the
      // drive there alone is more than all the days allow.
      if (outAndBack > days * rules.maxDrivingMinutes) {
        left.push({ name: candidate.asked.name, reason: "tooFar" });
        candidate.place = undefined;
      }
      continue;
    }
    const driving = 2 * outAndBack;
    const withBreaks =
      rules.breakEveryMinutes === null
        ? 0
        : Math.max(0, Math.ceil(outAndBack / rules.breakEveryMinutes) - 1) *
          2 *
          rules.breakMinutes;
    if (
      driving > rules.maxDrivingMinutes ||
      rules.startMinutes + driving + withBreaks + candidate.stayMinutes >
        rules.backByMinutes
    ) {
      left.push({ name: candidate.asked.name, reason: "tooFar" });
      candidate.place = undefined;
    }
  }

  // 3. The best-ranked rest: rank first, the unranked last, then the shorter drive.
  const reachable = candidates.filter((candidate) => candidate.place);
  if (!fixed)
    reachable.sort(
      (a, b) =>
        (a.asked.rank ?? Infinity) - (b.asked.rank ?? Infinity) ||
        (a.drive?.seconds ?? 0) - (b.drive?.seconds ?? 0),
    );
  const chosen = fixed ? reachable : reachable.slice(0, MEASURED_MAX);
  for (const candidate of reachable.slice(chosen.length))
    left.push({ name: candidate.asked.name, reason: "lowerRank" });

  // 4. Measure among them and try every order of every subset.
  const backId = returnsElsewhere ? "b" : "o";
  const references = new Map<string, Maps2PlaceQuery>([
    ["o", referenceOf(origin, input.origin.name, "o")],
    ...chosen.map(({ id, asked, place }): [string, Maps2PlaceQuery] => [
      id,
      referenceOf(place as Positioned, asked.name, id),
    ]),
    ...(returnsElsewhere
      ? [
          ["b", referenceOf(back, input.returnTo?.name ?? "", "b")] as [
            string,
            Maps2PlaceQuery,
          ],
        ]
      : []),
  ]);
  const ids = chosen.map(({ id }) => id);
  const needed: [string, string][] = fixed
    ? [...ids, backId]
        .slice(1)
        .map((to, position): [string, string] => [ids[position], to])
    : [
        ...ids.flatMap((from) =>
          [...ids, backId].flatMap((to): [string, string][] =>
            from === to ? [] : [[from, to]],
          ),
        ),
      ];
  if (fixed && chosen.length > 0) {
    await measure(
      shell,
      [...references.values()],
      needed,
      common,
      options,
      times,
    );
  } else if (chosen.length > 0) {
    // The grid holds the start too, so the app can answer in one call.
    const gridPlaces = [...references.values()];
    const all = gridPlaces.length <= MAPS_GRID_MAX_PLACES;
    await measure(
      shell,
      gridPlaces,
      all
        ? gridPlaces.flatMap((from) =>
            gridPlaces.flatMap((to): [string, string][] =>
              from.id === to.id ? [] : [[from.id, to.id]],
            ),
          )
        : needed,
      common,
      options,
      times,
      all,
    );
  }
  const index = ["o", ...ids, ...(returnsElsewhere ? ["b"] : [])];
  const legOf = (from: number, to: number) => {
    const measured = times.get(pairKey(index[from], index[to]));
    return measured === undefined || typeof measured === "string"
      ? undefined
      : { minutes: minutesOf(measured.seconds), meters: measured.meters };
  };
  const ranked: TripStop[] = chosen.map((candidate, position) => ({
    place: position + 1,
    stayMinutes: candidate.stayMinutes,
    ...(candidate.asked.overnight ? { overnight: true } : {}),
  }));
  const backIndex = returnsElsewhere ? index.length - 1 : 0;
  let tours = bestTours(ranked, 0, backIndex, legOf, rules, 3, fixed);
  // The model's own order that breaks the rules is still timed, so it can
  // say which day does not work.
  let broken = false;
  if (fixed && tours.length === 0 && ranked.length > 0) {
    const timed = timetableOf(ranked, 0, backIndex, legOf, rules);
    if (timed) {
      tours = [timed];
      broken = !keepsRules(timed, rules);
    }
  }
  const used = new Set(tours.flatMap(({ stops }) => stops));
  chosen.forEach((candidate, position) => {
    if (!used.has(position + 1))
      left.push({
        name: candidate.asked.name,
        reason: fixed ? "notMeasured" : "noFit",
      });
  });

  // 5. Route the best tour for its line, facts and notices.
  const nameAt = (position: number) =>
    position === 0
      ? input.origin.name
      : returnsElsewhere && position === index.length - 1
        ? (input.returnTo?.name ?? "")
        : chosen[position - 1].asked.name;
  const placeAt = (position: number): Positioned =>
    position === 0
      ? origin
      : returnsElsewhere && position === index.length - 1
        ? back
        : (chosen[position - 1].place as Positioned);
  let route: RouteRead | undefined;
  if (tours.length > 0) {
    const stops = tours[0].stops;
    const points = [
      references.get("o") as Maps2PlaceQuery,
      ...stops.map(
        (position) => references.get(index[position]) as Maps2PlaceQuery,
      ),
      { ...(references.get(backId) as Maps2PlaceQuery), id: "end" },
    ];
    route = await routeThrough(shell, points, common, options.signal);
  }
  const month = Number(date.slice(5, 7));
  const result = tripResultOf({
    input,
    when,
    now,
    broken,
    settings,
    tours,
    left,
    route,
    month,
    pageData,
    nameAt,
    placeAt,
    candidateAt: (position) => chosen[position - 1],
    backIndex,
    timeZone: options.timeZone,
  });
  const firstTour = tours.at(0);
  const view: Json = firstTour
    ? {
        mode: input.mode,
        pins: [
          ...pinOf(origin, input.origin.name),
          ...firstTour.stops.flatMap((position) =>
            pinOf(placeAt(position), nameAt(position)),
          ),
          ...(returnsElsewhere ? pinOf(back, input.returnTo?.name ?? "") : []),
        ],
        ...(route?.found && route.path ? { path: route.path } : {}),
      }
    : { mode: input.mode, pins: pinOf(origin, input.origin.name) };
  return { result, view };
}

interface ResultParts {
  input: PlanTripInput;
  when: { date: string; start: string };
  now: { date: string; minutes: number };
  /** The model's own order, which breaks the rules somewhere. */
  broken: boolean;
  settings: Settings;
  tours: Tour[];
  left: { name: string; reason: string }[];
  route?: RouteRead;
  month: number;
  pageData: MapsPageData;
  nameAt: (position: number) => string;
  placeAt: (position: number) => Positioned;
  candidateAt: (position: number) => Candidate;
  backIndex: number;
  timeZone?: string;
}

function timetableForModel(
  timetable: readonly TimetableEntry[],
  nameAt: (position: number) => string,
) {
  return timetable.map((entry) => {
    const day = entry.day !== undefined ? { day: entry.day } : {};
    switch (entry.event) {
      case "leave":
      case "back":
      case "night":
        return {
          ...day,
          event: entry.event,
          at: clockOf(entry.at),
          place: nameAt(entry.place),
        };
      case "stop":
        return {
          ...day,
          event: "stop",
          at: clockOf(entry.at),
          until: clockOf(entry.until),
          place: nameAt(entry.place),
        };
      case "break":
        return {
          ...day,
          event: "break",
          at: clockOf(entry.at),
          until: clockOf(entry.until),
        };
    }
  });
}

function tripResultOf(parts: ResultParts): Json {
  const {
    input,
    settings,
    tours,
    left,
    route,
    month,
    pageData,
    nameAt,
    placeAt,
  } = parts;
  const { rules } = settings;
  const routed = route?.found ? route : undefined;
  const toursForModel = tours.map((tour, tourIndex) => {
    const stops = tour.stops.map((position) => {
      const candidate = parts.candidateAt(position);
      const place = placeAt(position);
      return {
        name: candidate.asked.name,
        ...(candidate.asked.rank !== undefined
          ? { rank: candidate.asked.rank }
          : {}),
        stayMinutes: candidate.stayMinutes,
        ...(place.kind ? { kind: place.kind } : {}),
        ...(place.country ? { country: place.country } : {}),
      };
    });
    const ends = [placeAt(0), placeAt(parts.backIndex)];
    const named = (position: number) => ({
      name: nameAt(position),
      latitude: placeAt(position).latitude,
      longitude: placeAt(position).longitude,
    });
    const legPlaces = [...tour.stops, parts.backIndex].map(nameAt);
    const warnings: TripWarning[] = tripWarnings({
      pageData,
      month,
      stops: tour.stops.map(named),
      ends: [
        named(0),
        ...(parts.backIndex !== 0 ? [named(parts.backIndex)] : []),
      ],
      ...(tourIndex === 0 && routed
        ? {
            ...(routed.path ? { path: routed.path } : {}),
            ...(routed.facts ? { facts: routed.facts } : {}),
            legs: (routed.legs ?? []).map((leg, legIndex) => ({
              place: legPlaces[legIndex] ?? "",
              ...(leg.facts ? { facts: leg.facts } : {}),
            })),
          }
        : {}),
      countries: [...ends, ...tour.stops.map(placeAt)].flatMap((place) =>
        place.country ? [place.country] : [],
      ),
    });
    return {
      stops,
      timetable: timetableForModel(tour.timetable, nameAt),
      drivingMinutes: tour.drivingMinutes,
      ...(tour.drivingByDay
        ? {
            days: tour.drivingByDay.length,
            drivingMinutesByDay: tour.drivingByDay,
            nights: (tour.nights ?? []).map(nameAt),
          }
        : {}),
      km: kilometersOf(tour.meters),
      backAt: clockOf(tour.backAt),
      ...(tourIndex === 0 && parts.broken ? { keepsRules: false } : {}),
      warnings,
    };
  });
  const assumptions = {
    today: parts.now.date,
    now: clockOf(parts.now.minutes),
    date: parts.when.date,
    days: rules.days ?? 1,
    order: input.order ?? "best",
    start: clockOf(rules.startMinutes),
    backBy: clockOf(rules.backByMinutes),
    backByRule: settings.backByRule,
    sunset: settings.sunset,
    ...(parts.timeZone ? { timeZone: parts.timeZone } : {}),
    returnTo: input.returnTo?.name ?? input.origin.name,
    mode: input.mode,
    stayMinutes: settings.stayMinutes,
    breakEveryMinutes: rules.breakEveryMinutes,
    breakMinutes: rules.breakMinutes,
    maxDrivingMinutes: rules.maxDrivingMinutes,
    maxStops: rules.maxStops,
  };
  const best = toursForModel.at(0);
  const travel = input.mode === "driving" ? "driving" : input.mode;
  const nightsText =
    best && "nights" in best && best.nights && best.nights.length > 0
      ? `, nights in ${best.nights.join(", ")}`
      : "";
  const leftText =
    left.length > 0
      ? ` Left out: ${left.map(({ name, reason }) => `${name} (${reasonForModel(reason)})`).join(", ")}.`
      : "";
  const summary = best
    ? `${parts.broken ? "Your order breaks the rules (see keepsRules and the timetable)" : `Best of ${toursForModel.length}`}: ${[input.origin.name, ...best.stops.map(({ name }) => name), assumptions.returnTo].join(" → ")}, ${englishDuration(best.drivingMinutes)} ${travel}${nightsText}, ${best.km} km, ${(rules.days ?? 1) > 1 ? "arrives" : "back"} ${best.backAt} (latest ${assumptions.backBy} each day).${
        best.warnings.length > 0
          ? ` Warnings: ${[...new Set(best.warnings.map(({ type }) => type))].join(", ")}.`
          : ""
      }${leftText}`
    : `No tour fits from ${input.origin.name} on ${parts.when.date} in ${rules.days ?? 1} day(s) between ${assumptions.start} and ${assumptions.backBy} with at most ${englishDuration(rules.maxDrivingMinutes)} ${travel} a day.${leftText}`;
  return {
    assumptions,
    tours: toursForModel,
    left,
    ...(routed?.facts ? { facts: factsLine(routed.facts) } : {}),
    ...(routed?.legs ? { legs: routed.legs.map(legForModel) } : {}),
    ...(routed?.notices
      ? { notices: routed.notices, noticesLanguage: routed.noticesLanguage }
      : {}),
    ...(route && !route.found
      ? { routeNotDrawn: route.reason ?? "noRoute" }
      : {}),
    summary: clipped(summary),
  };
}

const factsLine = (facts: MapsRouteFacts) => ({
  hasTolls: facts.hasTolls,
  hasHighways: facts.hasHighways,
  walkMeters: Math.round(facts.walkMeters),
  endGapMeters: Math.round(facts.endGapMeters),
  countries: facts.countries,
});
