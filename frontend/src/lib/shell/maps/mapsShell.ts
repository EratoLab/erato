/* eslint-disable lingui/no-unlocalized-strings -- the contract's field names and errors the model reads */
import { hostShellWithCapability } from "@/lib/hostShell";
import {
  MAPS_CAPABILITY,
  MAPS_MAX_PATH_POINTS,
  MAPS_MAX_PLACES,
  MAPS_METHOD,
  MAPS_VERSION,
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
  MapsFoundPlace,
  MapsMode,
  MapsPath,
  MapsPlaceQuery,
  MapsPlacedPin,
  MapsRenderParams,
  MapsRequest,
  MapsRouteParams,
  MapsRouteResult,
  MapsShowParams,
} from "@/lib/shell/contract/maps";

const call = requestShell<MapsRequest>();

/** The app's maps, where it offers them. */
export const mapsShell = (): HostShell | null =>
  hostShellWithCapability(MAPS_CAPABILITY, MAPS_VERSION);

type Found = Extract<MapsFoundPlace, { found: true }>;
type NotFound = Extract<MapsFoundPlace, { found: false }>;
type FoundRoute = Extract<MapsRouteResult, { found: true }>;
type MissedRoute = Extract<MapsRouteResult, { found: false }>;

/**
 * A found place as the page reads it: an app's answer the contract rules
 * out (no position, no reason) is still read, and simply draws no pin.
 */
export type FoundPlaceRead =
  | (Omit<Found, "latitude" | "longitude"> &
      Partial<Pick<Found, "latitude" | "longitude">>)
  | (Omit<NotFound, "reason"> & Partial<Pick<NotFound, "reason">>);

export type RouteRead =
  | (Omit<FoundRoute, "from" | "to"> & {
      from: FoundPlaceRead;
      to: FoundPlaceRead;
    })
  | (Omit<MissedRoute, "from" | "to" | "reason"> &
      Partial<Pick<MissedRoute, "reason">> & {
        from: FoundPlaceRead;
        to: FoundPlaceRead;
      });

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
  return {
    id,
    found,
    ...(name ? { name } : {}),
    ...(address ? { address } : {}),
    ...positionOf(value),
    ...(placeId ? { placeId } : {}),
    ...(precision ? { precision } : {}),
  };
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

const nonNegative = (value: unknown, key: string) => {
  const number = payloadNumber(value, key);
  return number !== undefined && number >= 0 ? number : undefined;
};

/** Each asked place as the app found it, in the asked order. */
export async function findPlaces(
  shell: HostShell,
  places: MapsPlaceQuery[],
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

export async function findRoute(
  shell: HostShell,
  params: MapsRouteParams,
): Promise<RouteRead> {
  const answer = await call(shell, MAPS_METHOD.route, params);
  const found = payloadFlag(answer, "found");
  const mode = oneOf(MODES, payloadField(answer, "mode")) ?? params.mode;
  const from = foundPlaceOf(payloadField(answer, "from"));
  const to = foundPlaceOf(payloadField(answer, "to"));
  if (
    found === undefined ||
    from?.id !== params.from.id ||
    to?.id !== params.to.id
  )
    throw new MapsAnswerError(MAPS_METHOD.route);
  if (!found) {
    const reason = oneOf(ROUTE_REASONS, payloadField(answer, "reason"));
    return { found, mode, from, to, ...(reason ? { reason } : {}) };
  }
  const meters = nonNegative(answer, "meters");
  const seconds = nonNegative(answer, "seconds");
  const path = pathOf(payloadField(answer, "path"));
  return {
    found,
    mode,
    from,
    to,
    ...(meters !== undefined ? { meters } : {}),
    ...(seconds !== undefined ? { seconds } : {}),
    ...(path ? { path } : {}),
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
