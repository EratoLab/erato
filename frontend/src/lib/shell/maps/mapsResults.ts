/* eslint-disable lingui/no-unlocalized-strings -- what the model reads, in English, never shown */
/**
 * What the `maps: 2` tools answer the model with, and what their cards draw
 * from (`view`, stored beside the result and never read by the model).
 * Minutes and kilometres are whole numbers; positions, place ids and lines
 * go to the view only. Each result's `summary` is the one line a later
 * turn's receipt keeps.
 */
import { MAPS_MAX_PATH_POINTS } from "@/lib/shell/contract/maps";

import type { FoundPlaceRead, RouteRead, TravelTimeRead } from "./mapsShell";
import type { TripWarning } from "./tripWarnings";
import type {
  Maps2PlaceQuery,
  MapsLeg,
  MapsMode,
  MapsPath,
  MapsPin,
  MapsRouteFacts,
} from "@/lib/shell/contract/maps";

type Json = Record<string, unknown>;

export const SUMMARY_MAX = 500;

export const minutesOf = (seconds: number) => Math.round(seconds / 60);
export const kilometersOf = (meters: number) => Math.round(meters / 1000);

/** "45 min", "3 h 7 min". */
export function englishDuration(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours === 0) return `${rest} min`;
  return rest === 0 ? `${hours} h` : `${hours} h ${rest} min`;
}

export const clipped = (line: string, max = SUMMARY_MAX) => {
  const characters = Array.from(line);
  return characters.length <= max
    ? line
    : `${characters.slice(0, max - 1).join("")}…`;
};

const withoutUndefined = <T extends object>(value: T): T =>
  Object.fromEntries(
    Object.entries(value).filter(([, field]) => field !== undefined),
  ) as T;

/** About a metre: enough for a pin. */
const rounded = (degrees: number) => Math.round(degrees * 1e5) / 1e5;

export type Positioned = FoundPlaceRead & {
  found: true;
  latitude: number;
  longitude: number;
};

export const hasPosition = (place: FoundPlaceRead): place is Positioned =>
  place.found && place.latitude !== undefined && place.longitude !== undefined;

/**
 * A found place as a later call names it: by the system's id with its
 * position as the hint, or exactly by its position. Neither costs a search.
 */
export function referenceOf(
  place: Positioned,
  name: string,
  id: string,
): Maps2PlaceQuery {
  const position = {
    latitude: place.latitude,
    longitude: place.longitude,
  };
  return place.placeId
    ? { id, name, placeId: place.placeId, ...position }
    : { id, name, ...position, exact: true };
}

/** A place for the model: its name (the model's), how it was found, what it is. */
export function placeForModel(name: string, found: FoundPlaceRead): Json {
  if (!found.found)
    return withoutUndefined({
      id: found.id,
      name,
      found: false,
      reason: found.reason ?? "notFound",
    });
  return withoutUndefined({
    id: found.id,
    name,
    found: true,
    systemName: found.name && found.name !== name ? found.name : undefined,
    precision: found.precision,
    kind: found.kind,
    country: found.country,
  });
}

export function pinOf(place: FoundPlaceRead, name: string): MapsPin[] {
  if (!hasPosition(place)) return [];
  return [
    withoutUndefined({
      id: place.id,
      name,
      latitude: rounded(place.latitude),
      longitude: rounded(place.longitude),
      placeId: place.placeId,
    }),
  ];
}

const factsForModel = (facts: MapsRouteFacts) => ({
  hasTolls: facts.hasTolls,
  hasHighways: facts.hasHighways,
  walkMeters: Math.round(facts.walkMeters),
  endGapMeters: Math.round(facts.endGapMeters),
  countries: facts.countries,
});

export const legForModel = (leg: MapsLeg) =>
  withoutUndefined({
    from: leg.from,
    to: leg.to,
    minutes: minutesOf(leg.seconds),
    km: kilometersOf(leg.meters),
    facts: leg.facts ? factsForModel(leg.facts) : undefined,
  });

/** At most `MAPS_MAX_PATH_POINTS` of a line, its ends kept. */
export function thinned(path: MapsPath): MapsPath {
  if (path.length <= MAPS_MAX_PATH_POINTS) return path;
  const step = (path.length - 1) / (MAPS_MAX_PATH_POINTS - 1);
  return Array.from(
    { length: MAPS_MAX_PATH_POINTS },
    (_, index) => path[Math.round(index * step)],
  );
}

const reasonText = (reason: string) =>
  ({
    notFound: "not found",
    ambiguous: "ambiguous",
    noRoute: "no route",
    busy: "map busy",
    offline: "offline",
    timeout: "timed out",
    tooFar: "too far for the trip",
    lowerRank: "ranked lower",
    noFit: "fits no tour",
    notMeasured: "not measured",
  })[reason] ?? reason;

export interface AskedRoute {
  from: string;
  to: string;
  via: string[];
}

/** What `show_route` answers the model with under `maps: 2`. */
export function routeResult(
  asked: AskedRoute,
  route: RouteRead,
  warnings: readonly TripWarning[],
): Json {
  const via = route.via ?? [];
  const names = [asked.from, ...asked.via, asked.to];
  const stops = via.length > 0 ? ` via ${asked.via.join(", ")}` : "";
  const base = withoutUndefined({
    found: route.found,
    mode: route.mode,
    from: placeForModel(asked.from, route.from),
    to: placeForModel(asked.to, route.to),
    via:
      via.length > 0
        ? via.map((place, index) => placeForModel(asked.via[index], place))
        : undefined,
  });
  if (!route.found) {
    const missing = [route.from, ...via, route.to].flatMap((place, index) =>
      place.found
        ? []
        : [`${names[index]} (${reasonText(place.reason ?? "notFound")})`],
    );
    const reason = route.reason ?? "noRoute";
    return {
      ...base,
      reason,
      summary: clipped(
        `No route from ${asked.from} to ${asked.to}${stops}: ${reasonText(reason)}${
          missing.length > 0 ? `; ${missing.join(", ")}` : ""
        }.`,
      ),
    };
  }
  const minutes =
    route.seconds !== undefined ? minutesOf(route.seconds) : undefined;
  const km =
    route.meters !== undefined ? kilometersOf(route.meters) : undefined;
  const measures = [
    minutes !== undefined ? englishDuration(minutes) : undefined,
    km !== undefined ? `${km} km` : undefined,
  ]
    .filter(Boolean)
    .join(", ");
  const facts = route.facts;
  const through =
    facts && facts.countries.length > 0
      ? `, through ${facts.countries.join(", ")}`
      : "";
  const tolls = facts?.hasTolls ? ", tolls" : "";
  const warned =
    warnings.length > 0
      ? ` Warnings: ${[...new Set(warnings.map(({ type }) => type))].join(", ")}.`
      : "";
  return withoutUndefined({
    ...base,
    meters: route.meters !== undefined ? Math.round(route.meters) : undefined,
    seconds:
      route.seconds !== undefined ? Math.round(route.seconds) : undefined,
    minutes,
    km,
    facts: facts ? factsForModel(facts) : undefined,
    legs: route.legs?.map(legForModel),
    notices: route.notices,
    noticesLanguage: route.noticesLanguage,
    warnings: warnings.length > 0 ? warnings : undefined,
    summary: clipped(
      `${asked.from} to ${asked.to}${stops} (${route.mode}): ${measures || "found"}${tolls}${through}.${warned}`,
    ),
  });
}

/** What `show_route`'s card draws: the pins in order, and the line. */
export function routeView(asked: AskedRoute, route: RouteRead): Json {
  const via = route.via ?? [];
  const pins = [
    ...pinOf(route.from, asked.from),
    ...via.flatMap((place, index) => pinOf(place, asked.via[index])),
    ...pinOf(route.to, asked.to),
  ];
  return withoutUndefined({
    pins,
    path: route.found && route.path ? route.path : undefined,
  });
}

export interface TravelRow {
  name: string;
  found: boolean;
  reason?: string;
  minutes?: number;
  km?: number;
  kind?: string;
  country?: string;
}

/** A row of `travel_times`: the place and its time from the origin. */
export function travelRow(
  name: string,
  place: FoundPlaceRead,
  time: TravelTimeRead | undefined,
): TravelRow {
  if (!place.found)
    return { name, found: false, reason: place.reason ?? "notFound" };
  const where = withoutUndefined({ kind: place.kind, country: place.country });
  if (!time?.found)
    return {
      name,
      found: false,
      reason: (time as { reason?: string } | undefined)?.reason ?? "noRoute",
      ...where,
    };
  return {
    name,
    found: true,
    minutes: minutesOf(time.seconds),
    km: kilometersOf(time.meters),
    ...where,
  };
}

export function travelSummary(
  origin: string,
  mode: MapsMode,
  rows: readonly TravelRow[],
): string {
  const measured = rows
    .filter((row) => row.found)
    .map(
      (row) =>
        `${row.name} ${englishDuration(row.minutes ?? 0)} (${row.km} km)`,
    );
  const missing = rows
    .filter((row) => !row.found)
    .map((row) => `${row.name} (${reasonText(row.reason ?? "notFound")})`);
  return clipped(
    [
      `From ${origin} (${mode}): ${measured.length > 0 ? measured.join(", ") : "nothing measured"}.`,
      missing.length > 0 ? `Not measured: ${missing.join(", ")}.` : "",
    ]
      .filter(Boolean)
      .join(" "),
  );
}

export const reasonForModel = reasonText;
