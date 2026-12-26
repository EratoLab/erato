/* eslint-disable lingui/no-unlocalized-strings -- field names and errors the model reads, never shown */
import {
  MAPS_ADDRESS_MAX,
  MAPS_MAX_PLACES,
  MAPS_MAX_VIA,
  MAPS_NEAR_MAX,
  MAPS_PLACE_NAME_MAX,
  MAPS_TITLE_MAX,
  MAPS_TRAVEL_TIMES_PLACES,
} from "@/lib/shell/contract/maps";

import type { ClientToolValidationIssue } from "@/hooks/chat/clientToolExecutors";
import type { MapsAvoid, MapsMode } from "@/lib/shell/contract/maps";

/**
 * The inputs of `show_places` and `show_route`, read as their canonical
 * parameter schemas (`showPlaces.parameters.json`, `showRoute.parameters.json`)
 * say: what the schema refuses is refused here too. Pairs the schema cannot
 * express are mended instead: a position needs both coordinates, and a
 * rating is shown only with its source.
 */

export interface PlaceAsked {
  name: string;
  near?: string;
  address?: string;
  latitude?: number;
  longitude?: number;
}

export interface PlaceToShow extends PlaceAsked {
  rating?: number;
  ratingSource?: string;
  note?: string;
}

export interface ShowPlacesInput {
  title?: string;
  places: PlaceToShow[];
}

export interface ShowRouteInput {
  from: PlaceAsked;
  to: PlaceAsked;
  mode: MapsMode;
  via?: PlaceAsked[];
  departAt?: string;
  avoid?: MapsAvoid;
}

export interface TravelTimesInput {
  origin: PlaceAsked;
  places: PlaceAsked[];
  mode: MapsMode;
  departAt?: string;
  avoid?: MapsAvoid;
}

export interface TripCandidateAsked {
  name: string;
  near?: string;
  address?: string;
  rank?: number;
  stayMinutes?: number;
  /** The night after this stop is spent here (trips of more days). */
  overnight?: boolean;
}

export interface PlanTripInput {
  origin: PlaceAsked;
  returnTo?: PlaceAsked;
  candidates: TripCandidateAsked[];
  /** YYYY-MM-DD; the device's today when left out. */
  date?: string;
  /** HH:MM, or `now`. */
  start?: string;
  /** The most days, with a night at a stop between two; 1 when left out. */
  days?: number;
  /** `best`: the tool picks the stops and their order; `asGiven`: all candidates, in their order. */
  order?: "best" | "asGiven";
  maxStops?: number;
  maxDrivingMinutes?: number;
  breakEveryMinutes?: number;
  breakMinutes?: number;
  /** `sunset` or HH:MM. */
  backBy?: string;
  avoid?: MapsAvoid;
  mode: "driving" | "transit" | "walking";
}

export type InputReading<T> =
  | { ok: true; value: T }
  | { ok: false; issues: ClientToolValidationIssue[] };

export const RATING_SOURCE_MAX = 100;
export const NOTE_MAX = 500;
const MODES: readonly MapsMode[] = ["driving", "walking", "transit"];
const AVOIDS: readonly MapsAvoid[number][] = ["tolls", "highways"];
export const TRIP_CANDIDATES = { min: 2, max: 20 } as const;
export const TRIP_LIMITS = {
  rank: [1, 100],
  stayMinutes: [0, 600],
  maxStops: [1, 6],
  maxDrivingMinutes: [30, 900],
  breakEveryMinutes: [30, 600],
  breakMinutes: [0, 120],
  days: [1, 5],
} as const;
const DEPART_AT =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;

const isCalendarDate = (date: string) => {
  const [year, month, day] = date.split("-").map(Number);
  const value = new Date(Date.UTC(year, month - 1, day));
  return (
    value.getUTCFullYear() === year &&
    value.getUTCMonth() === month - 1 &&
    value.getUTCDate() === day
  );
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Whitespace, line breaks included, as single spaces. */
export const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();

class Reader {
  readonly issues: ClientToolValidationIssue[] = [];

  fail(path: string, message: string) {
    this.issues.push({ path, code: "invalid", message });
  }

  object(value: unknown, path: string, keys: readonly string[]) {
    if (!isRecord(value)) {
      this.fail(path, "must be an object");
      return null;
    }
    for (const key of Object.keys(value)) {
      if (!keys.includes(key))
        this.fail(`${path}.${key}`, `is not a field; use ${keys.join(", ")}`);
    }
    return value;
  }

  text(value: unknown, path: string, max: number, required = false) {
    if (value === undefined) {
      if (required) this.fail(path, "is required");
      return undefined;
    }
    if (typeof value !== "string" || value.length > max) {
      this.fail(path, `must be a string of at most ${max} characters`);
      return undefined;
    }
    const text = oneLine(value);
    if (!text) this.fail(path, "must not be empty");
    return text || undefined;
  }

  number(value: unknown, path: string, min: number, max: number) {
    if (value === undefined) return undefined;
    if (
      typeof value !== "number" ||
      !Number.isFinite(value) ||
      value < min ||
      value > max
    ) {
      this.fail(path, `must be a number from ${min} to ${max}`);
      return undefined;
    }
    return value;
  }

  integer(value: unknown, path: string, [min, max]: readonly [number, number]) {
    if (value === undefined) return undefined;
    if (
      !Number.isInteger(value) ||
      (value as number) < min ||
      (value as number) > max
    ) {
      this.fail(path, `must be a whole number from ${min} to ${max}`);
      return undefined;
    }
    return value as number;
  }

  pattern(value: unknown, path: string, pattern: RegExp, what: string) {
    if (value === undefined) return undefined;
    if (typeof value !== "string" || !pattern.test(value)) {
      this.fail(path, `must be ${what}`);
      return undefined;
    }
    return value;
  }

  mode<T extends string>(value: unknown, path: string, modes: readonly T[]) {
    const mode = value === undefined ? modes[0] : value;
    if (!modes.includes(mode as T)) {
      this.fail(path, `must be one of ${modes.join(", ")}`);
      return modes[0];
    }
    return mode as T;
  }

  departAt(value: unknown, path: string) {
    const text = this.pattern(
      value,
      path,
      DEPART_AT,
      "an ISO 8601 date and time with its offset, such as 2027-01-15T09:00:00+01:00",
    );
    if (text !== undefined && Number.isNaN(Date.parse(text))) {
      this.fail(path, "must be a real date and time");
      return undefined;
    }
    return text;
  }

  avoid(value: unknown, path: string): MapsAvoid | undefined {
    if (value === undefined) return undefined;
    if (
      !Array.isArray(value) ||
      value.length === 0 ||
      value.length > AVOIDS.length ||
      new Set(value).size !== value.length ||
      !value.every((item) => AVOIDS.includes(item as MapsAvoid[number]))
    ) {
      this.fail(path, `must list ${AVOIDS.join(" and/or ")}, each once`);
      return undefined;
    }
    return value as MapsAvoid;
  }

  list(value: unknown, path: string, min: number, max: number) {
    if (!Array.isArray(value) || value.length < min || value.length > max) {
      this.fail(path, `must list ${min} to ${max} items`);
      return [];
    }
    return value as unknown[];
  }

  place(value: unknown, path: string, extra: readonly string[] = []) {
    const place = this.object(value, path, [...PLACE_KEYS, ...extra]);
    if (!place) return null;
    const name = this.text(
      place.name,
      `${path}.name`,
      MAPS_PLACE_NAME_MAX,
      true,
    );
    const near = this.text(place.near, `${path}.near`, MAPS_NEAR_MAX);
    const address = this.text(
      place.address,
      `${path}.address`,
      MAPS_ADDRESS_MAX,
    );
    const latitude = this.number(place.latitude, `${path}.latitude`, -90, 90);
    const longitude = this.number(
      place.longitude,
      `${path}.longitude`,
      -180,
      180,
    );
    if (!name) return null;
    return {
      name,
      ...(near ? { near } : {}),
      ...(address ? { address } : {}),
      ...(latitude !== undefined && longitude !== undefined
        ? { latitude, longitude }
        : {}),
    } satisfies PlaceAsked;
  }
}

const PLACE_KEYS = ["name", "near", "address", "latitude", "longitude"];
const SHOWN_PLACE_KEYS = ["rating", "rating_source", "note"];

export function showPlacesInputOf(
  input: unknown,
): InputReading<ShowPlacesInput> {
  const read = new Reader();
  const root = read.object(input, "$", ["title", "places"]);
  const title = root
    ? read.text(root.title, "$.title", MAPS_TITLE_MAX)
    : undefined;
  const places: PlaceToShow[] = [];
  if (root) {
    const list = root.places;
    if (
      !Array.isArray(list) ||
      list.length === 0 ||
      list.length > MAPS_MAX_PLACES
    ) {
      read.fail("$.places", `must list 1 to ${MAPS_MAX_PLACES} places`);
    } else {
      list.forEach((value, index) => {
        const path = `$.places[${index}]`;
        const place = read.place(value, path, SHOWN_PLACE_KEYS);
        if (!place || !isRecord(value)) return;
        const rating = read.number(value.rating, `${path}.rating`, 0, 5);
        const ratingSource = read.text(
          value.rating_source,
          `${path}.rating_source`,
          RATING_SOURCE_MAX,
        );
        const note = read.text(value.note, `${path}.note`, NOTE_MAX);
        places.push({
          ...place,
          ...(rating !== undefined && ratingSource
            ? { rating, ratingSource }
            : {}),
          ...(note ? { note } : {}),
        });
      });
    }
  }
  if (read.issues.length > 0) return { ok: false, issues: read.issues };
  return { ok: true, value: { ...(title ? { title } : {}), places } };
}

const ROUTE_KEYS = ["from", "to", "mode", "via", "departAt", "avoid"];

export function showRouteInputOf(input: unknown): InputReading<ShowRouteInput> {
  const read = new Reader();
  const root = read.object(input, "$", ROUTE_KEYS);
  const from = root ? read.place(root.from, "$.from") : null;
  const to = root ? read.place(root.to, "$.to") : null;
  const mode = root ? read.mode(root.mode, "$.mode", MODES) : "driving";
  const via =
    root?.via === undefined
      ? []
      : read
          .list(root.via, "$.via", 1, MAPS_MAX_VIA)
          .map((place, index) => read.place(place, `$.via[${index}]`));
  const departAt = root
    ? read.departAt(root.departAt, "$.departAt")
    : undefined;
  const avoid = root ? read.avoid(root.avoid, "$.avoid") : undefined;
  if (read.issues.length > 0 || !from || !to || via.some((place) => !place))
    return { ok: false, issues: read.issues };
  return {
    ok: true,
    value: {
      from,
      to,
      mode,
      ...(via.length > 0 ? { via: via as PlaceAsked[] } : {}),
      ...(departAt ? { departAt } : {}),
      ...(avoid ? { avoid } : {}),
    },
  };
}

export function travelTimesInputOf(
  input: unknown,
): InputReading<TravelTimesInput> {
  const read = new Reader();
  const root = read.object(input, "$", [
    "origin",
    "places",
    "mode",
    "departAt",
    "avoid",
  ]);
  const origin = root ? read.place(root.origin, "$.origin") : null;
  const places = root
    ? read
        .list(root.places, "$.places", 1, MAPS_TRAVEL_TIMES_PLACES.max - 1)
        .map((place, index) => read.place(place, `$.places[${index}]`))
    : [];
  const mode = root ? read.mode(root.mode, "$.mode", MODES) : "driving";
  const departAt = root
    ? read.departAt(root.departAt, "$.departAt")
    : undefined;
  const avoid = root ? read.avoid(root.avoid, "$.avoid") : undefined;
  if (read.issues.length > 0 || !origin || places.some((place) => !place))
    return { ok: false, issues: read.issues };
  return {
    ok: true,
    value: {
      origin,
      places: places as PlaceAsked[],
      mode,
      ...(departAt ? { departAt } : {}),
      ...(avoid ? { avoid } : {}),
    },
  };
}

const TRIP_KEYS = [
  "origin",
  "returnTo",
  "candidates",
  "date",
  "start",
  "maxStops",
  "maxDrivingMinutes",
  "breakEveryMinutes",
  "breakMinutes",
  "backBy",
  "avoid",
  "mode",
  "days",
  "order",
];
const CANDIDATE_KEYS = [
  "name",
  "near",
  "address",
  "rank",
  "stayMinutes",
  "overnight",
];

export function planTripInputOf(input: unknown): InputReading<PlanTripInput> {
  const read = new Reader();
  const root = read.object(input, "$", TRIP_KEYS);
  if (!root) return { ok: false, issues: read.issues };
  const origin = read.place(root.origin, "$.origin");
  const returnTo =
    root.returnTo === undefined
      ? undefined
      : read.place(root.returnTo, "$.returnTo");
  const candidates = read
    .list(
      root.candidates,
      "$.candidates",
      TRIP_CANDIDATES.min,
      TRIP_CANDIDATES.max,
    )
    .map((value, index) => {
      const path = `$.candidates[${index}]`;
      const candidate = read.object(value, path, CANDIDATE_KEYS);
      if (!candidate) return null;
      const name = read.text(
        candidate.name,
        `${path}.name`,
        MAPS_PLACE_NAME_MAX,
        true,
      );
      const near = read.text(candidate.near, `${path}.near`, MAPS_NEAR_MAX);
      const address = read.text(
        candidate.address,
        `${path}.address`,
        MAPS_ADDRESS_MAX,
      );
      const rank = read.integer(
        candidate.rank,
        `${path}.rank`,
        TRIP_LIMITS.rank,
      );
      const stayMinutes = read.integer(
        candidate.stayMinutes,
        `${path}.stayMinutes`,
        TRIP_LIMITS.stayMinutes,
      );
      if (
        candidate.overnight !== undefined &&
        typeof candidate.overnight !== "boolean"
      )
        read.fail(`${path}.overnight`, "must be true or false");
      if (!name) return null;
      return {
        name,
        ...(near ? { near } : {}),
        ...(address ? { address } : {}),
        ...(rank !== undefined ? { rank } : {}),
        ...(stayMinutes !== undefined ? { stayMinutes } : {}),
        ...(candidate.overnight === true ? { overnight: true } : {}),
      } satisfies TripCandidateAsked;
    });
  const date = read.pattern(root.date, "$.date", DATE, "a date as YYYY-MM-DD");
  if (date && !isCalendarDate(date)) read.fail("$.date", "must be a real date");
  const start =
    root.start === "now"
      ? "now"
      : read.pattern(root.start, "$.start", CLOCK, "now or a time as HH:MM");
  const backBy =
    root.backBy === "sunset"
      ? "sunset"
      : read.pattern(
          root.backBy,
          "$.backBy",
          CLOCK,
          "sunset or a time as HH:MM",
        );
  const numbers = {
    maxStops: read.integer(root.maxStops, "$.maxStops", TRIP_LIMITS.maxStops),
    maxDrivingMinutes: read.integer(
      root.maxDrivingMinutes,
      "$.maxDrivingMinutes",
      TRIP_LIMITS.maxDrivingMinutes,
    ),
    breakEveryMinutes: read.integer(
      root.breakEveryMinutes,
      "$.breakEveryMinutes",
      TRIP_LIMITS.breakEveryMinutes,
    ),
    breakMinutes: read.integer(
      root.breakMinutes,
      "$.breakMinutes",
      TRIP_LIMITS.breakMinutes,
    ),
    days: read.integer(root.days, "$.days", TRIP_LIMITS.days),
  };
  const order = read.mode(root.order, "$.order", ["best", "asGiven"] as const);
  const avoid = read.avoid(root.avoid, "$.avoid");
  const mode = read.mode(root.mode, "$.mode", [
    "driving",
    "transit",
    "walking",
  ] as const);
  if (
    read.issues.length > 0 ||
    !origin ||
    (root.returnTo !== undefined && !returnTo) ||
    candidates.some((candidate) => !candidate)
  )
    return { ok: false, issues: read.issues };
  return {
    ok: true,
    value: {
      origin,
      ...(returnTo ? { returnTo } : {}),
      candidates: candidates as TripCandidateAsked[],
      ...(date ? { date } : {}),
      ...(start ? { start } : {}),
      ...Object.fromEntries(
        Object.entries(numbers).filter(([, value]) => value !== undefined),
      ),
      ...(backBy ? { backBy } : {}),
      ...(avoid ? { avoid } : {}),
      ...(root.order !== undefined ? { order } : {}),
      mode,
    },
  };
}

/** The issues as one line for the model. */
export const issuesText = (issues: readonly ClientToolValidationIssue[]) =>
  issues.map(({ path, message }) => `${path} ${message}`).join("; ");
