/* eslint-disable lingui/no-unlocalized-strings -- field names and errors the model reads, never shown */
import {
  MAPS_ADDRESS_MAX,
  MAPS_MAX_PLACES,
  MAPS_NEAR_MAX,
  MAPS_PLACE_NAME_MAX,
  MAPS_TITLE_MAX,
} from "@/lib/shell/contract/maps";

import type { ClientToolValidationIssue } from "@/hooks/chat/clientToolExecutors";
import type { MapsMode } from "@/lib/shell/contract/maps";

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
}

export type InputReading<T> =
  | { ok: true; value: T }
  | { ok: false; issues: ClientToolValidationIssue[] };

export const RATING_SOURCE_MAX = 100;
export const NOTE_MAX = 500;
const MODES: readonly MapsMode[] = ["driving", "walking", "transit"];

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

export function showRouteInputOf(input: unknown): InputReading<ShowRouteInput> {
  const read = new Reader();
  const root = read.object(input, "$", ["from", "to", "mode"]);
  const from = root ? read.place(root.from, "$.from") : null;
  const to = root ? read.place(root.to, "$.to") : null;
  const mode = root?.mode === undefined ? "driving" : root.mode;
  if (root && !MODES.includes(mode as MapsMode))
    read.fail("$.mode", `must be one of ${MODES.join(", ")}`);
  if (read.issues.length > 0 || !from || !to)
    return { ok: false, issues: read.issues };
  return { ok: true, value: { from, to, mode: mode as MapsMode } };
}

/** The issues as one line for the model. */
export const issuesText = (issues: readonly ClientToolValidationIssue[]) =>
  issues.map(({ path, message }) => `${path} ${message}`).join("; ");
