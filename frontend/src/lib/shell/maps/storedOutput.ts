/* eslint-disable lingui/no-unlocalized-strings -- the stored output's field names */
import {
  MAPS_ADDRESS_MAX,
  MAPS_MAX_PLACES,
  MAPS_PLACE_NAME_MAX,
  MAPS_TITLE_MAX,
} from "@/lib/shell/contract/maps";

import { decodeLine, encodeLine } from "./encodedLine";
import { pathOf } from "./mapsShell";
import { NOTE_MAX, RATING_SOURCE_MAX } from "./toolInput";

import type { FoundPlaceRead, RouteRead } from "./mapsShell";
import type { PlaceAsked, ShowPlacesInput, ShowRouteInput } from "./toolInput";
import type {
  MapsFoundPlace,
  MapsMode,
  MapsPath,
  MapsPin,
  MapsRouteResult,
} from "@/lib/shell/contract/maps";

/**
 * What a `show_places` or `show_route` call answers the model with, which the
 * server stores as `{ status, result }` and the card draws. `show_route`'s is
 * the app's answer with its `path` as an encoded `line`; the card takes the
 * model's names from the call's arguments. `show_places`'s `summary` is what a later turn's receipt
 * keeps, as array items are out of its reach.
 */

export type FoundReason = Extract<MapsFoundPlace, { found: false }>["reason"];
export type RouteReason = Extract<MapsRouteResult, { found: false }>["reason"];

export interface ShownPlace {
  id: string;
  /** The model's name for the place, which the card shows. */
  name: string;
  found: boolean;
  reason?: NonNullable<FoundReason>;
  /** The system's own name and address, for the record. */
  systemName?: string;
  address?: string;
  latitude?: number;
  longitude?: number;
  placeId?: string;
  precision?: "place" | "address";
  rating?: number;
  ratingSource?: string;
  note?: string;
}

export interface ShownPlaces {
  title?: string;
  places: ShownPlace[];
}

export interface ShownRoute {
  found: boolean;
  mode: MapsMode;
  from: ShownPlace;
  to: ShownPlace;
  /** `maps: 2`'s stops, in order; empty without. */
  via: ShownPlace[];
  meters?: number;
  seconds?: number;
  path?: MapsPath;
  reason?: NonNullable<RouteReason>;
}

/** A trip of more days numbers each entry with its day, from 1. */
export type TripEntry = (
  | { event: "leave" | "back" | "night"; at: string; place: string }
  | { event: "stop"; at: string; until: string; place: string }
  | { event: "break"; at: string; until: string }
) & { day?: number };

/** A `plan_trip` call's best tour, as its card draws it. */
export interface ShownTrip {
  mode: "driving" | "transit" | "walking";
  origin: string;
  stops: string[];
  timetable: TripEntry[];
  drivingMinutes: number;
  km: number;
  backAt: string;
  pins: MapsPin[];
  path?: MapsPath;
}

const MODES: readonly MapsMode[] = ["driving", "walking", "transit"];
const FOUND_REASONS = ["notFound", "ambiguous", "busy", "offline", "timeout"];
const ROUTE_REASONS = ["notFound", "noRoute", "busy", "offline", "timeout"];
const ID = /^[A-Za-z0-9_-]{1,40}$/;

/** About a metre: enough for a pin, and the output stays short for the model. */
const rounded = (degrees: number) => Math.round(degrees * 1e5) / 1e5;

type Json = Record<string, unknown>;

const placeJson = (asked: PlaceAsked, found: FoundPlaceRead): Json => {
  const json: Json = { id: found.id, name: asked.name, found: found.found };
  if (!found.found) {
    if (found.reason) json.reason = found.reason;
    return json;
  }
  if (found.name && found.name !== asked.name) json.systemName = found.name;
  if (found.address) json.address = found.address;
  if (found.latitude !== undefined && found.longitude !== undefined) {
    json.latitude = rounded(found.latitude);
    json.longitude = rounded(found.longitude);
  }
  if (found.placeId) json.placeId = found.placeId;
  if (found.precision) json.precision = found.precision;
  return json;
};

const SUMMARY_MAX = 500;

/** What `show_route` answers the model with: the app's answer, its line encoded. */
export function routeOutput(route: RouteRead): Json {
  if (!("path" in route) || route.path === undefined) return { ...route };
  const { path, ...rest } = route;
  return { ...rest, line: encodeLine(path) };
}

/** One line in English for a later turn's model: names by how they were found. */
export function placesSummary(places: readonly Json[]): string {
  const names = (keep: (place: Json) => boolean, withReason = false) =>
    places
      .filter(keep)
      .map((place) =>
        withReason && typeof place.reason === "string"
          ? `${String(place.name)} (${place.reason})`
          : String(place.name),
      )
      .join(", ");
  const atPlace = names(
    (place) => place.found === true && place.precision !== "address",
  );
  const atAddress = names(
    (place) => place.found === true && place.precision === "address",
  );
  const notFound = names((place) => place.found !== true, true);
  const line = [
    atPlace && `Found: ${atPlace}.`,
    notFound && `Not found: ${notFound}.`,
    atAddress && `Shown at their address: ${atAddress}.`,
  ]
    .filter(Boolean)
    .join(" ");
  const characters = Array.from(line);
  return characters.length <= SUMMARY_MAX
    ? line
    : `${characters.slice(0, SUMMARY_MAX - 1).join("")}…`;
}

export function placesOutput(
  input: ShowPlacesInput,
  found: readonly FoundPlaceRead[],
): Json {
  const places = input.places.map((asked, index) => {
    const json = placeJson(asked, found[index]);
    if (asked.rating !== undefined && asked.ratingSource) {
      json.rating = asked.rating;
      json.rating_source = asked.ratingSource;
    }
    if (asked.note) json.note = asked.note;
    return json;
  });
  return {
    ...(input.title ? { title: input.title } : {}),
    places,
    summary: placesSummary(places),
  };
}

const isRecord = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** The executor's result inside a stored output (`{ status, result }`). */
export const resultOf = (output: unknown): unknown =>
  isRecord(output) && output.status === "success" ? output.result : undefined;

/** Throws on anything the stored output must not hold. */
class Invalid extends Error {}
const invalid = (): never => {
  throw new Invalid();
};

const text = (value: unknown, max: number): string | undefined => {
  if (value === undefined) return undefined;
  if (typeof value !== "string") return invalid();
  const trimmed = value.trim();
  return trimmed && trimmed.length <= max ? trimmed : invalid();
};

const number = (value: unknown, min: number, max: number) => {
  if (value === undefined) return undefined;
  return typeof value === "number" &&
    Number.isFinite(value) &&
    value >= min &&
    value <= max
    ? value
    : invalid();
};

const oneOf = <T extends string>(values: readonly string[], value: unknown) =>
  value === undefined
    ? undefined
    : values.includes(value as string)
      ? (value as T)
      : invalid();

const withoutUndefined = <T extends object>(value: T): T =>
  Object.fromEntries(
    Object.entries(value).filter(([, field]) => field !== undefined),
  ) as T;

/** A place as found, its shown name `name` (the model's) given or stored. */
const shownPlaceOf = (
  value: unknown,
  name: string | undefined,
  systemName: unknown,
): ShownPlace => {
  if (!isRecord(value) || typeof value.found !== "boolean") return invalid();
  const id = typeof value.id === "string" && ID.test(value.id) ? value.id : "";
  if (!id || !name) return invalid();
  const latitude = number(value.latitude, -90, 90);
  const longitude = number(value.longitude, -180, 180);
  if ((latitude === undefined) !== (longitude === undefined)) invalid();
  return withoutUndefined<ShownPlace>({
    id,
    name,
    found: value.found,
    reason: value.found
      ? undefined
      : oneOf<NonNullable<FoundReason>>(FOUND_REASONS, value.reason),
    systemName: text(systemName, 300),
    address: text(value.address, MAPS_ADDRESS_MAX),
    latitude: value.found ? latitude : undefined,
    longitude: value.found ? longitude : undefined,
    placeId: text(value.placeId, 500),
    precision: oneOf<"place" | "address">(
      ["place", "address"],
      value.precision,
    ),
  });
};

const reading = <T>(read: () => T | null): T | null => {
  try {
    return read();
  } catch (error) {
    if (error instanceof Invalid) return null;
    throw error;
  }
};

/** A stored `show_places` output, read whole, or null for anything else. */
export function shownPlacesOf(output: unknown): ShownPlaces | null {
  return reading(() => {
    const result = resultOf(output);
    if (!isRecord(result) || !Array.isArray(result.places)) return null;
    const { places: list } = result;
    if (list.length === 0 || list.length > MAPS_MAX_PLACES) return null;
    const places = list.map((value) => {
      if (!isRecord(value)) return invalid();
      const place = shownPlaceOf(
        value,
        text(value.name, MAPS_PLACE_NAME_MAX),
        value.systemName,
      );
      const rating = number(value.rating, 0, 5);
      const ratingSource = text(value.rating_source, RATING_SOURCE_MAX);
      if (rating !== undefined && !ratingSource) invalid();
      return withoutUndefined<ShownPlace>({
        ...place,
        rating,
        ratingSource,
        note: text(value.note, NOTE_MAX),
      });
    });
    if (new Set(places.map(({ id }) => id)).size !== places.length) return null;
    const title = text(result.title, MAPS_TITLE_MAX);
    return title ? { title, places } : { places };
  });
}

/** A view's pins by id, where they read whole. */
function viewPinsOf(view: unknown): Map<string, MapsPin> | null {
  if (!isRecord(view) || !Array.isArray(view.pins)) return null;
  const pins = new Map<string, MapsPin>();
  for (const pin of view.pins) {
    if (!isRecord(pin)) return null;
    const id = typeof pin.id === "string" && ID.test(pin.id) ? pin.id : "";
    const name = text(pin.name, MAPS_PLACE_NAME_MAX);
    const latitude = number(pin.latitude, -90, 90);
    const longitude = number(pin.longitude, -180, 180);
    if (!id || !name || latitude === undefined || longitude === undefined)
      return null;
    const placeId = text(pin.placeId, 500);
    pins.set(id, {
      id,
      name,
      latitude,
      longitude,
      ...(placeId ? { placeId } : {}),
    });
  }
  return pins;
}

/**
 * A stored `show_route` output, read whole with the call's arguments for
 * the names the model gave, or null for anything else. A `maps: 1` output
 * holds the positions and the encoded line; a `maps: 2` one leaves them to
 * the call's view.
 */
export function shownRouteOf(
  output: unknown,
  input: ShowRouteInput | null,
  view?: unknown,
): ShownRoute | null {
  if (!input) return null;
  return reading(() => {
    const result = resultOf(output);
    if (!isRecord(result) || typeof result.found !== "boolean") return null;
    const mode = oneOf<MapsMode>(MODES, result.mode);
    if (!mode || !isRecord(result.from) || !isRecord(result.to)) return null;
    if (result.path !== undefined) return null;
    const pins = result.line === undefined ? viewPinsOf(view) : undefined;
    const placed = (value: Record<string, unknown>) => {
      const pin =
        typeof value.id === "string" ? pins?.get(value.id) : undefined;
      return pin
        ? { ...value, latitude: pin.latitude, longitude: pin.longitude }
        : value;
    };
    const systemName = (value: Record<string, unknown>) =>
      result.line === undefined ? value.systemName : value.name;
    const from = shownPlaceOf(
      placed(result.from),
      input.from.name,
      systemName(result.from),
    );
    const to = shownPlaceOf(
      placed(result.to),
      input.to.name,
      systemName(result.to),
    );
    const asked = input.via ?? [];
    const viaList = result.via === undefined ? [] : result.via;
    if (!Array.isArray(viaList) || viaList.length !== asked.length) return null;
    const via = viaList.map((value, index) => {
      if (!isRecord(value)) return invalid();
      return shownPlaceOf(placed(value), asked[index].name, value.systemName);
    });
    const ids = [from.id, ...via.map(({ id }) => id), to.id];
    if (new Set(ids).size !== ids.length) return null;
    let path: MapsPath | undefined;
    if (result.line !== undefined) {
      path = decodeLine(result.line);
      if (!path) return null;
    } else if (isRecord(view) && view.path !== undefined) {
      path = pathOf(view.path);
      if (!path) return null;
    }
    return withoutUndefined<ShownRoute>({
      found: result.found,
      mode,
      from,
      to,
      via,
      meters: number(result.meters, 0, Number.MAX_SAFE_INTEGER),
      seconds: number(result.seconds, 0, Number.MAX_SAFE_INTEGER),
      path: result.found ? path : undefined,
      reason: result.found
        ? undefined
        : oneOf<NonNullable<RouteReason>>(ROUTE_REASONS, result.reason),
    });
  });
}

const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;
const clock = (value: unknown) =>
  typeof value === "string" && CLOCK.test(value) ? value : invalid();

/** The most days a trip's card numbers. */
const TRIP_DAYS_MAX = 5;

function tripEntryOf(value: unknown): TripEntry {
  if (!isRecord(value)) return invalid();
  const at = clock(value.at);
  const day =
    value.day === undefined
      ? {}
      : { day: number(value.day, 1, TRIP_DAYS_MAX) ?? invalid() };
  switch (value.event) {
    case "leave":
    case "back":
    case "night":
      return {
        ...day,
        event: value.event,
        at,
        place: text(value.place, MAPS_PLACE_NAME_MAX) ?? invalid(),
      };
    case "stop":
      return {
        ...day,
        event: "stop",
        at,
        until: clock(value.until),
        place: text(value.place, MAPS_PLACE_NAME_MAX) ?? invalid(),
      };
    case "break":
      return { ...day, event: "break", at, until: clock(value.until) };
    default:
      return invalid();
  }
}

/** A stored `plan_trip` output's best tour with its view, or null. */
export function shownTripOf(output: unknown, view: unknown): ShownTrip | null {
  return reading(() => {
    const result = resultOf(output);
    if (!isRecord(result) || !Array.isArray(result.tours)) return null;
    const [tour] = result.tours as unknown[];
    const assumptions = result.assumptions;
    if (!isRecord(tour) || !isRecord(assumptions)) return null;
    const mode = oneOf<"driving" | "transit" | "walking">(
      ["driving", "transit", "walking"],
      assumptions.mode,
    );
    if (!mode || !Array.isArray(tour.stops) || !Array.isArray(tour.timetable))
      return null;
    const stops = tour.stops.map((stop) =>
      isRecord(stop)
        ? (text(stop.name, MAPS_PLACE_NAME_MAX) ?? invalid())
        : invalid(),
    );
    const timetable = tour.timetable.map(tripEntryOf);
    const first = timetable.at(0);
    if (stops.length === 0 || first?.event !== "leave") return null;
    const pins = viewPinsOf(view);
    if (!pins || pins.size === 0) return null;
    const path =
      isRecord(view) && view.path !== undefined ? pathOf(view.path) : undefined;
    if (isRecord(view) && view.path !== undefined && !path) return null;
    return withoutUndefined<ShownTrip>({
      mode,
      origin: first.place,
      stops,
      timetable,
      drivingMinutes:
        number(tour.drivingMinutes, 0, TRIP_DAYS_MAX * 24 * 60) ?? invalid(),
      km: number(tour.km, 0, 100_000) ?? invalid(),
      backAt: clock(tour.backAt),
      pins: [...pins.values()],
      path,
    });
  });
}
