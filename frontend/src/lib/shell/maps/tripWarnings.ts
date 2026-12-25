/* eslint-disable lingui/no-unlocalized-strings -- warning types the model reads */
/**
 * What a route or a tour must be told with, from the page data and the
 * route's facts: a road on the way or a stop on a road that is usually
 * closed in the trip's month, a car-free stop, vignette countries, tolls,
 * walking inside the route, and a route that ends far from its place. The
 * months are typical, never a guarantee; the model is told to check.
 */
import type { CarFree, Closure, MapsPageData } from "./pageData";
import type { MapsPath, MapsRouteFacts } from "@/lib/shell/contract/maps";

export type TripWarning =
  | {
      type: "closure";
      name: string;
      kind?: string;
      closedMonths: number[];
      /** `route`: the line passes it; `stop`: a stop lies on it. */
      on: "route" | "stop";
      place?: string;
    }
  | { type: "carFree"; name: string; place: string; parking?: string }
  | { type: "vignette"; countries: string[] }
  | { type: "tolls" }
  | { type: "walking"; place: string; meters: number }
  | { type: "farFromPlace"; place: string; meters: number };

export interface NamedPosition {
  name: string;
  latitude: number;
  longitude: number;
}

const EARTH_METERS = 6_371_000;
const radians = (degrees: number) => (degrees * Math.PI) / 180;

export function metersBetween(
  a: { latitude: number; longitude: number },
  b: { latitude: number; longitude: number },
): number {
  const dLatitude = radians(b.latitude - a.latitude);
  const dLongitude = radians(b.longitude - a.longitude);
  const h =
    Math.sin(dLatitude / 2) ** 2 +
    Math.cos(radians(a.latitude)) *
      Math.cos(radians(b.latitude)) *
      Math.sin(dLongitude / 2) ** 2;
  return 2 * EARTH_METERS * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** The nearest a line's segment `a`–`b` comes to `point`, flat locally. */
function metersToSegment(
  point: { latitude: number; longitude: number },
  a: [number, number],
  b: [number, number],
): number {
  const scale = Math.cos(radians(point.latitude));
  const x = (longitude: number) => radians(longitude - point.longitude) * scale;
  const y = (latitude: number) => radians(latitude - point.latitude);
  const [ax, ay, bx, by] = [x(a[1]), y(a[0]), x(b[1]), y(b[0])];
  const dx = bx - ax;
  const dy = by - ay;
  const length = dx * dx + dy * dy;
  const t =
    length === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / length));
  return Math.hypot(ax + t * dx, ay + t * dy) * EARTH_METERS;
}

export function lineComesWithin(
  path: MapsPath,
  point: { latitude: number; longitude: number },
  meters: number,
): boolean {
  if (path.length === 1)
    return (
      metersBetween({ latitude: path[0][0], longitude: path[0][1] }, point) <=
      meters
    );
  for (let index = 1; index < path.length; index += 1) {
    const a = path[index - 1] as [number, number];
    const b = path[index] as [number, number];
    if (metersToSegment(point, a, b) <= meters) return true;
  }
  return false;
}

const within = (place: NamedPosition, area: Closure | CarFree) =>
  metersBetween(place, area) <= area.radiusMeters;

export interface WarningInput {
  pageData: MapsPageData;
  /** 1–12, the month of the trip; closures are checked only with it. */
  month?: number;
  /** The stops (not the start or the end), by the model's names. */
  stops: readonly NamedPosition[];
  /** The start and end too, for car-free places and countries. */
  ends: readonly NamedPosition[];
  path?: MapsPath;
  facts?: MapsRouteFacts;
  /** Each leg's arrival place with its facts, for walking and end gaps. */
  legs?: readonly { place: string; facts?: MapsRouteFacts }[];
  /** Countries known without a line (the found places'), in order. */
  countries?: readonly string[];
}

export function tripWarnings(input: WarningInput): TripWarning[] {
  const { pageData, month, stops, ends, path, facts, legs } = input;
  const warnings: TripWarning[] = [];
  if (month !== undefined) {
    for (const closure of pageData.closures) {
      if (!closure.closedMonths.includes(month)) continue;
      const stop = stops.find((place) => within(place, closure));
      const onRoute =
        !stop &&
        path !== undefined &&
        lineComesWithin(path, closure, closure.radiusMeters);
      if (!stop && !onRoute) continue;
      warnings.push({
        type: "closure",
        name: closure.name,
        ...(closure.kind ? { kind: closure.kind } : {}),
        closedMonths: closure.closedMonths,
        on: stop ? "stop" : "route",
        ...(stop ? { place: stop.name } : {}),
      });
    }
  }
  for (const place of [...stops, ...ends]) {
    const area = pageData.carFree.find((carFree) => within(place, carFree));
    if (
      area &&
      !warnings.some(
        (warning) => warning.type === "carFree" && warning.place === place.name,
      )
    )
      warnings.push({
        type: "carFree",
        name: area.name,
        place: place.name,
        ...(area.parking ? { parking: area.parking } : {}),
      });
  }
  const countries = [
    ...new Set([...(facts?.countries ?? []), ...(input.countries ?? [])]),
  ];
  const vignettes = countries.filter((country) =>
    pageData.vignettes.includes(country),
  );
  if (vignettes.length > 0)
    warnings.push({ type: "vignette", countries: vignettes });
  if (facts?.hasTolls) warnings.push({ type: "tolls" });
  const { walkWarnMeters, endGapWarnMeters } = pageData.defaults;
  for (const leg of legs ?? []) {
    if (!leg.facts) continue;
    if (leg.facts.walkMeters > walkWarnMeters)
      warnings.push({
        type: "walking",
        place: leg.place,
        meters: Math.round(leg.facts.walkMeters),
      });
    if (leg.facts.endGapMeters > endGapWarnMeters)
      warnings.push({
        type: "farFromPlace",
        place: leg.place,
        meters: Math.round(leg.facts.endGapMeters),
      });
  }
  return warnings;
}
