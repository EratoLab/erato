/* eslint-disable lingui/no-unlocalized-strings -- the contract's field names and errors the model reads */
import { hostShellWithCapability } from "@/lib/hostShell";
import {
  MAPS_CAPABILITY,
  MAPS_MAX_NOTICES,
  MAPS_MAX_PATH_POINTS,
  MAPS_MAX_PLACES,
  MAPS_MAX_VIA,
  MAPS_METHOD,
  MAPS_METHOD_2,
  MAPS_NOTICE_MAX,
  MAPS_TRAVEL_TIMES_PLACES,
  MAPS_VERSION,
  MAPS_VERSION_2,
} from "@/lib/shell/contract/maps";
import {
  payloadField,
  payloadFlag,
  payloadNumber,
  payloadText,
} from "@/lib/shell/contract/shellPayload";
import { requestShell } from "@/lib/shell/contract/shellRequest";

import type { HostShell } from "@/lib/hostShell";
import type {
  Maps2FoundPlace,
  Maps2PlaceQuery,
  Maps2Request,
  Maps2RouteParams,
  Maps2RouteResult,
  MapsLeg,
  MapsMode,
  MapsPath,
  MapsPlaceKind,
  MapsPlacedPin,
  MapsRenderParams,
  MapsRouteFacts,
  MapsShowParams,
  MapsTravelTimesParams,
} from "@/lib/shell/contract/maps";

const call = requestShell<Maps2Request>();

/** The app's maps, where it offers them. */
export const mapsShell = (): HostShell | null =>
  hostShellWithCapability(MAPS_CAPABILITY, MAPS_VERSION);

/** The app's maps where it offers version 2: travel times, stops, facts. */
export const mapsShell2 = (): HostShell | null =>
  hostShellWithCapability(MAPS_CAPABILITY, MAPS_VERSION_2);

type Found = Extract<Maps2FoundPlace, { found: true }>;
type NotFound = Extract<Maps2FoundPlace, { found: false }>;
type FoundRoute = Extract<Maps2RouteResult, { found: true }>;
type MissedRoute = Extract<Maps2RouteResult, { found: false }>;

/**
 * A found place as the page reads it: an app's answer the contract rules
 * out (no position, no reason) is still read, and simply draws no pin.
 */
export type FoundPlaceRead =
  | (Omit<Found, "latitude" | "longitude"> &
      Partial<Pick<Found, "latitude" | "longitude">>)
  | (Omit<NotFound, "reason"> & Partial<Pick<NotFound, "reason">>);

export type RouteRead =
  | (Omit<FoundRoute, "from" | "to" | "via"> & {
      from: FoundPlaceRead;
      to: FoundPlaceRead;
      via?: FoundPlaceRead[];
    })
  | (Omit<MissedRoute, "from" | "to" | "via" | "reason"> &
      Partial<Pick<MissedRoute, "reason">> & {
        from: FoundPlaceRead;
        to: FoundPlaceRead;
        via?: FoundPlaceRead[];
      });

export type TravelTimeRead =
  | { from: string; to: string; found: true; seconds: number; meters: number }
  | { from: string; to: string; found: false; reason?: TravelReason };

export interface TravelTimesRead {
  places: FoundPlaceRead[];
  times: TravelTimeRead[];
  retryAfterSeconds?: number;
}

/** The app answered something this page cannot read. */
export class MapsAnswerError extends Error {
  constructor(method: string) {
    super(`The app's answer to ${method} was not readable.`);
    this.name = "MapsAnswerError";
  }
}

/** The `code` a call rejected with, when it has one. */
export const rejectionCode = (error: unknown): string | undefined =>
  payloadText(error, "code");

const FOUND_REASONS = [
  "notFound",
  "ambiguous",
  "busy",
  "offline",
  "timeout",
] as const;
const ROUTE_REASONS = [
  "notFound",
  "noRoute",
  "busy",
  "offline",
  "timeout",
] as const;
const MODES: readonly MapsMode[] = ["driving", "walking", "transit"];
const KINDS: readonly MapsPlaceKind[] = [
  "nature",
  "food",
  "lodging",
  "culture",
  "transport",
  "town",
  "shop",
  "other",
];
export type TravelReason = (typeof ROUTE_REASONS)[number];
const COUNTRY = /^[A-Z]{2}$/;
const LANGUAGE = /^[A-Za-z]{2,8}(-[A-Za-z0-9]{1,8})*$/;

const oneOf = <T extends string>(
  values: readonly T[],
  value: unknown,
): T | undefined => (values.includes(value as T) ? (value as T) : undefined);

const inRange = (value: number | undefined, limit: number) =>
  value !== undefined && Math.abs(value) <= limit ? value : undefined;

const boundedText = (value: unknown, key: string, max: number) => {
  const text = payloadText(value, key)?.trim();
  return text && text.length <= max ? text : undefined;
};

/** A position only when both coordinates are numbers in range. */
export const positionOf = (value: unknown) => {
  const latitude = inRange(payloadNumber(value, "latitude"), 90);
  const longitude = inRange(payloadNumber(value, "longitude"), 180);
  return latitude !== undefined && longitude !== undefined
    ? { latitude, longitude }
    : {};
};

/** A found place as the app described it, or null when it has no id or flag. */
export function foundPlaceOf(value: unknown): FoundPlaceRead | null {
  const id = payloadText(value, "id");
  const found = payloadFlag(value, "found");
  if (!id || found === undefined) return null;
  if (!found) {
    const reason = oneOf(FOUND_REASONS, payloadField(value, "reason"));
    return { id, found, ...(reason ? { reason } : {}) };
  }
  const name = boundedText(value, "name", 300);
  const address = boundedText(value, "address", 300);
  const placeId = boundedText(value, "placeId", 500);
  const precision = oneOf(
    ["place", "address"],
    payloadField(value, "precision"),
  );
  const kind = oneOf(KINDS, payloadField(value, "kind"));
  const country = payloadText(value, "country");
  return {
    id,
    found,
    ...(name ? { name } : {}),
    ...(address ? { address } : {}),
    ...positionOf(value),
    ...(placeId ? { placeId } : {}),
    ...(precision ? { precision } : {}),
    ...(kind ? { kind } : {}),
    ...(country && COUNTRY.test(country) ? { country } : {}),
  };
}

/** A route's facts, or undefined when any of them is missing or wrong. */
export function factsOf(value: unknown): MapsRouteFacts | undefined {
  const hasTolls = payloadFlag(value, "hasTolls");
  const hasHighways = payloadFlag(value, "hasHighways");
  const walkMeters = nonNegative(value, "walkMeters");
  const endGapMeters = nonNegative(value, "endGapMeters");
  const countries = payloadField(value, "countries");
  if (
    hasTolls === undefined ||
    hasHighways === undefined ||
    walkMeters === undefined ||
    endGapMeters === undefined ||
    !Array.isArray(countries) ||
    !countries.every(
      (country) => typeof country === "string" && COUNTRY.test(country),
    )
  )
    return undefined;
  return {
    hasTolls,
    hasHighways,
    walkMeters,
    endGapMeters,
    countries: [...new Set(countries as string[])],
  };
}

function legsOf(value: unknown, ids: readonly string[]): MapsLeg[] | undefined {
  if (!Array.isArray(value) || value.length !== ids.length - 1)
    return undefined;
  const legs: MapsLeg[] = [];
  for (const [index, leg] of value.entries()) {
    const from = payloadText(leg, "from");
    const to = payloadText(leg, "to");
    const meters = nonNegative(leg, "meters");
    const seconds = nonNegative(leg, "seconds");
    if (
      from !== ids[index] ||
      to !== ids[index + 1] ||
      meters === undefined ||
      seconds === undefined
    )
      return undefined;
    const facts = factsOf(payloadField(leg, "facts"));
    legs.push({ from, to, meters, seconds, ...(facts ? { facts } : {}) });
  }
  return legs;
}

function noticesOf(value: unknown) {
  const notices = payloadField(value, "notices");
  const language = payloadText(value, "noticesLanguage");
  if (!Array.isArray(notices) || !language || !LANGUAGE.test(language))
    return {};
  const kept = notices
    .filter(
      (notice): notice is string =>
        typeof notice === "string" &&
        notice.trim().length > 0 &&
        notice.length <= MAPS_NOTICE_MAX,
    )
    .map((notice) => notice.trim())
    .slice(0, MAPS_MAX_NOTICES);
  return kept.length > 0 ? { notices: kept, noticesLanguage: language } : {};
}

/** A route line, or undefined when any point of it is not a position. */
export function pathOf(value: unknown): MapsPath | undefined {
  if (
    !Array.isArray(value) ||
    value.length < 2 ||
    value.length > MAPS_MAX_PATH_POINTS
  )
    return undefined;
  const path: MapsPath = [];
  for (const point of value) {
    if (!Array.isArray(point) || point.length !== 2) return undefined;
    const [latitude, longitude] = point as unknown[];
    if (
      typeof latitude !== "number" ||
      typeof longitude !== "number" ||
      inRange(latitude, 90) === undefined ||
      inRange(longitude, 180) === undefined
    )
      return undefined;
    path.push([latitude, longitude]);
  }
  return path;
}

function nonNegative(value: unknown, key: string) {
  const number = payloadNumber(value, key);
  return number !== undefined && number >= 0 ? number : undefined;
}

/** Each asked place as the app found it, in the asked order. */
export async function findPlaces(
  shell: HostShell,
  places: Maps2PlaceQuery[],
): Promise<FoundPlaceRead[]> {
  const answer = await call(shell, MAPS_METHOD.findPlaces, { places });
  const list = payloadField(answer, "places");
  if (!Array.isArray(list) || list.length > MAPS_MAX_PLACES)
    throw new MapsAnswerError(MAPS_METHOD.findPlaces);
  const found = list.map(foundPlaceOf);
  const sameOrder =
    found.length === places.length &&
    found.every((place, index) => place?.id === places[index].id);
  if (!sameOrder) throw new MapsAnswerError(MAPS_METHOD.findPlaces);
  return found as FoundPlaceRead[];
}

/** The stops as the app found them, in the asked order, or null. */
function viaOf(
  value: unknown,
  asked: readonly Maps2PlaceQuery[],
): FoundPlaceRead[] | null {
  if (value === undefined) return asked.length === 0 ? [] : null;
  if (!Array.isArray(value) || value.length > MAPS_MAX_VIA) return null;
  const via = value.map(foundPlaceOf);
  return via.length === asked.length &&
    via.every((place, index) => place?.id === asked[index].id)
    ? (via as FoundPlaceRead[])
    : null;
}

/**
 * The route through `params`' places; `maps: 2`'s stops, legs, facts and
 * notices where the app sent them.
 */
export async function findRoute(
  shell: HostShell,
  params: Maps2RouteParams,
): Promise<RouteRead> {
  const answer = await call(shell, MAPS_METHOD.route, params);
  const found = payloadFlag(answer, "found");
  const mode = oneOf(MODES, payloadField(answer, "mode")) ?? params.mode;
  const from = foundPlaceOf(payloadField(answer, "from"));
  const to = foundPlaceOf(payloadField(answer, "to"));
  const asked = params.via ?? [];
  const via = viaOf(payloadField(answer, "via"), asked);
  if (
    found === undefined ||
    from?.id !== params.from.id ||
    to?.id !== params.to.id ||
    !via
  )
    throw new MapsAnswerError(MAPS_METHOD.route);
  const stops = asked.length > 0 ? { via } : {};
  if (!found) {
    const reason = oneOf(ROUTE_REASONS, payloadField(answer, "reason"));
    return { found, mode, from, to, ...stops, ...(reason ? { reason } : {}) };
  }
  const meters = nonNegative(answer, "meters");
  const seconds = nonNegative(answer, "seconds");
  const path = pathOf(payloadField(answer, "path"));
  const facts = factsOf(payloadField(answer, "facts"));
  const legs =
    asked.length > 0
      ? legsOf(payloadField(answer, "legs"), [
          from.id,
          ...via.map(({ id }) => id),
          to.id,
        ])
      : undefined;
  return {
    found,
    mode,
    from,
    to,
    ...stops,
    ...(meters !== undefined ? { meters } : {}),
    ...(seconds !== undefined ? { seconds } : {}),
    ...(path ? { path } : {}),
    ...(legs ? { legs } : {}),
    ...(facts ? { facts } : {}),
    ...noticesOf(answer),
  };
}

function travelTimeOf(value: unknown): TravelTimeRead | null {
  const from = payloadText(value, "from");
  const to = payloadText(value, "to");
  const found = payloadFlag(value, "found");
  if (!from || !to || found === undefined) return null;
  if (!found) {
    const reason = oneOf(ROUTE_REASONS, payloadField(value, "reason"));
    return { from, to, found, ...(reason ? { reason } : {}) };
  }
  const seconds = nonNegative(value, "seconds");
  const meters = nonNegative(value, "meters");
  return seconds !== undefined && meters !== undefined
    ? { from, to, found, seconds, meters }
    : { from, to, found: false };
}

/** The pairs `params` asks for, in the order the app answers them. */
export function travelPairs(
  params: Pick<MapsTravelTimesParams, "places" | "pairs">,
): [string, string][] {
  const ids = params.places.map(({ id }) => id);
  if (params.pairs === "fromFirst")
    return ids.slice(1).map((to): [string, string] => [ids[0], to]);
  return ids.flatMap((from) =>
    ids.flatMap((to): [string, string][] => (from === to ? [] : [[from, to]])),
  );
}

/**
 * Travel times between `params`' places: each place as found in the asked
 * order, and one time for each pair asked, in its order.
 */
export async function travelTimes(
  shell: HostShell,
  params: MapsTravelTimesParams,
): Promise<TravelTimesRead> {
  const method = MAPS_METHOD_2.travelTimes;
  const answer = await call(shell, method, params);
  const list = payloadField(answer, "places");
  const timesList = payloadField(answer, "times");
  if (
    !Array.isArray(list) ||
    list.length > MAPS_TRAVEL_TIMES_PLACES.max ||
    !Array.isArray(timesList)
  )
    throw new MapsAnswerError(method);
  const places = list.map(foundPlaceOf);
  if (
    places.length !== params.places.length ||
    !places.every((place, index) => place?.id === params.places[index].id)
  )
    throw new MapsAnswerError(method);
  const pairs = travelPairs(params);
  const times = timesList.map(travelTimeOf);
  if (
    times.length !== pairs.length ||
    !times.every(
      (time, index) =>
        time?.from === pairs[index][0] && time.to === pairs[index][1],
    )
  )
    throw new MapsAnswerError(method);
  const retry = payloadNumber(answer, "retryAfterSeconds");
  return {
    places: places as FoundPlaceRead[],
    times: times as TravelTimeRead[],
    ...(retry !== undefined && retry >= 1 && retry <= 60
      ? { retryAfterSeconds: Math.round(retry) }
      : {}),
  };
}

export interface RenderedMap {
  /** A `data:image/jpeg;base64,` URL. */
  image: string;
  pins: MapsPlacedPin[];
}

const JPEG = /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/;

/** The still map, or null where the app does not read the description. */
export async function renderMap(
  shell: HostShell,
  params: MapsRenderParams,
): Promise<RenderedMap | null> {
  const answer = await call(shell, MAPS_METHOD.render, params);
  if (Array.isArray(payloadField(answer, "unsupported"))) return null;
  const image = payloadText(answer, "image");
  const pins = payloadField(answer, "pins");
  if (!image || !JPEG.test(image) || !Array.isArray(pins))
    throw new MapsAnswerError(MAPS_METHOD.render);
  const asked = new Set(params.pins.map(({ id }) => id));
  return {
    image,
    pins: pins.flatMap((pin) => {
      const id = payloadText(pin, "id");
      const x = payloadNumber(pin, "x");
      const y = payloadNumber(pin, "y");
      return id && asked.has(id) && x !== undefined && y !== undefined
        ? [{ id, x, y }]
        : [];
    }),
  };
}

/**
 * Opens the map full screen. Resolves with the pin the person chose to ask
 * about, null when they just closed it, or undefined where the app does not
 * read the description and opened nothing.
 */
export async function showMap(
  shell: HostShell,
  params: MapsShowParams,
): Promise<string | null | undefined> {
  const answer = await call(shell, MAPS_METHOD.show, params);
  if (Array.isArray(payloadField(answer, "unsupported"))) return undefined;
  const ask = payloadText(answer, "ask");
  return ask !== undefined && params.pins.some(({ id }) => id === ask)
    ? ask
    : null;
}

/** Rejects once `signal` aborts, whatever the app still does. */
export function untilAborted<T>(
  promise: Promise<T>,
  signal: AbortSignal | undefined,
): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(signal.reason);
  return new Promise<T>((resolve, reject) => {
    const abort = () => {
      reject(signal.reason);
    };
    signal.addEventListener("abort", abort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", abort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener("abort", abort);
        reject(error);
      },
    );
  });
}
