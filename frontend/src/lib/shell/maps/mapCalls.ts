/* eslint-disable lingui/no-unlocalized-strings -- tool names, a namespace and URLs */
import {
  MAPS_MAX_RESERVED,
  MAPS_RENDER_HEIGHT,
  MAPS_RENDER_WIDTH,
  MAPS_TITLE_MAX,
} from "@/lib/shell/contract/maps";

import { placesTitle, routeTitle, showLabels, tripTitle } from "./mapsTexts";
import { shownPlacesOf, shownRouteOf, shownTripOf } from "./storedOutput";
import { showRouteInputOf } from "./toolInput";

import type {
  ShownPlace,
  ShownPlaces,
  ShownRoute,
  ShownTrip,
} from "./storedOutput";
import type { ContentPart } from "@/lib/generated/v1betaApi/v1betaApiSchemas";
import type {
  MapsArea,
  MapsMode,
  MapsPin,
  MapsRenderParams,
  MapsShowParams,
} from "@/lib/shell/contract/maps";

/** The client-tool namespace the maps tools are configured under. */
export const MAPS_NAMESPACE = "maps";
export const SHOW_PLACES_TOOL_NAME = "show_places";
export const SHOW_ROUTE_TOOL_NAME = "show_route";
export const TRAVEL_TIMES_TOOL_NAME = "travel_times";
export const PLAN_TRIP_TOOL_NAME = "plan_trip";

export type MapCall =
  | { kind: "places"; shown: ShownPlaces }
  | { kind: "route"; shown: ShownRoute }
  | { kind: "trip"; shown: ShownTrip };

type ToolUsePart = Extract<ContentPart, { content_type: "tool_use" }>;

/**
 * A finished call of the maps tools whose stored output reads whole, or
 * null: a tool of the same name in another namespace is not a map.
 */
export function mapCallOf(part: ContentPart): MapCall | null {
  if (part.content_type !== "tool_use") return null;
  if (!isMapsToolPart(part) || part.status !== "success") return null;
  const view = part.result_details?.view_output;
  if (part.tool_name === SHOW_PLACES_TOOL_NAME) {
    const shown = shownPlacesOf(part.output);
    return shown ? { kind: "places", shown } : null;
  }
  if (part.tool_name === PLAN_TRIP_TOOL_NAME) {
    const shown = shownTripOf(part.output, view);
    return shown ? { kind: "trip", shown } : null;
  }
  const input = showRouteInputOf(part.input);
  const shown = shownRouteOf(part.output, input.ok ? input.value : null, view);
  return shown ? { kind: "route", shown } : null;
}

/** A maps call with a card; `travel_times` has none and stays in the trace. */
export const isMapsToolPart = (part: ToolUsePart) =>
  part.display?.client_namespace === MAPS_NAMESPACE &&
  (part.tool_name === SHOW_PLACES_TOOL_NAME ||
    part.tool_name === SHOW_ROUTE_TOOL_NAME ||
    part.tool_name === PLAN_TRIP_TOOL_NAME);

/**
 * Whether a trace stretch says nothing its map cards do not: every part is a
 * successful maps call whose card drew its map, without a decision on it.
 */
export function onlyDrawnMaps(
  parts: readonly ContentPart[],
  drawn: ReadonlySet<string>,
  decided: (toolCallId: string) => boolean,
): boolean {
  return (
    parts.length > 0 &&
    parts.every(
      (part) =>
        part.content_type === "tool_use" &&
        part.tool_call_id !== undefined &&
        isMapsToolPart(part) &&
        part.status === "success" &&
        drawn.has(part.tool_call_id) &&
        !decided(part.tool_call_id),
    )
  );
}

const hasPosition = (
  place: ShownPlace,
): place is ShownPlace & { latitude: number; longitude: number } =>
  place.found && place.latitude !== undefined && place.longitude !== undefined;

const pinOf = (place: ShownPlace): MapsPin[] =>
  hasPosition(place)
    ? [
        {
          id: place.id,
          name: place.name,
          latitude: place.latitude,
          longitude: place.longitude,
          ...(place.placeId ? { placeId: place.placeId } : {}),
        },
      ]
    : [];

/** The places that have a position, as the map pins them. */
export const pinsOfPlaces = (shown: ShownPlaces): MapsPin[] =>
  shown.places.flatMap(pinOf);

/** The ends and stops in order, from first, or none unless all have a position. */
export const pinsOfRoute = (shown: ShownRoute): MapsPin[] => {
  const places = [shown.from, ...shown.via, shown.to];
  const pins = places.flatMap(pinOf);
  return pins.length === places.length ? pins : [];
};

/** The pins a call's map draws. */
export const pinsOfCall = (call: MapCall): MapsPin[] =>
  call.kind === "places"
    ? pinsOfPlaces(call.shown)
    : call.kind === "route"
      ? pinsOfRoute(call.shown)
      : call.shown.pins;

const pathOfCall = (call: MapCall) =>
  call.kind === "places" ? undefined : call.shown.path;

export const placesWithoutPin = (shown: ShownPlaces) =>
  shown.places.filter((place) => !hasPosition(place));

const ASK_MAX = 80;

/** What "Ask in chat" puts in the composer: the name, one line, short. */
export function askDraftOf(name: string): string {
  const line = name.replace(/\s+/g, " ").trim();
  const characters = Array.from(line);
  return characters.length <= ASK_MAX
    ? line
    : characters.slice(0, ASK_MAX).join("").trimEnd();
}

const MAPS_WEB = "https://maps.apple.com/";

/** A place in the system's maps, which opens its app where there is one. */
export function placeLink(place: ShownPlace): string {
  const url = new URL(MAPS_WEB);
  url.searchParams.set("q", place.name);
  if (hasPosition(place))
    url.searchParams.set("ll", `${place.latitude},${place.longitude}`);
  else if (place.address) url.searchParams.set("address", place.address);
  return url.toString();
}

const DIRECTIONS_FLAG: Record<MapsMode, string> = {
  driving: "d",
  walking: "w",
  transit: "r",
};

/** Directions between a route's ends in the system's maps. */
export function directionsLink(route: ShownRoute): string {
  const end = (place: ShownPlace) =>
    hasPosition(place)
      ? `${place.latitude},${place.longitude}`
      : (place.address ?? place.name);
  const url = new URL(MAPS_WEB);
  url.searchParams.set("saddr", end(route.from));
  url.searchParams.set("daddr", end(route.to));
  url.searchParams.set("dirflg", DIRECTIONS_FLAG[route.mode]);
  return url.toString();
}

/** What `maps.render` asks for a card of `width` × `height` CSS pixels. */
export function renderParamsOf(
  call: MapCall,
  size: { width: number; height: number },
  appearance: "light" | "dark",
  reserved: readonly MapsArea[],
): MapsRenderParams | null {
  const pins = pinsOfCall(call);
  if (pins.length === 0) return null;
  const path = pathOfCall(call);
  return {
    pins,
    ...(path ? { path } : {}),
    width: Math.round(
      Math.min(
        Math.max(size.width, MAPS_RENDER_WIDTH.min),
        MAPS_RENDER_WIDTH.max,
      ),
    ),
    height: Math.round(
      Math.min(
        Math.max(size.height, MAPS_RENDER_HEIGHT.min),
        MAPS_RENDER_HEIGHT.max,
      ),
    ),
    appearance,
    ...(reserved.length > 0
      ? { reserved: reserved.slice(0, MAPS_MAX_RESERVED) }
      : {}),
  };
}

/** What `maps.show` asks to open the card's map, on `selected` if given. */
export function showParamsOf(
  call: MapCall,
  selected?: string,
): MapsShowParams | null {
  const pins = pinsOfCall(call);
  if (pins.length === 0) return null;
  const path = pathOfCall(call);
  const title =
    call.kind === "places"
      ? placesTitle(call.shown.title)
      : call.kind === "route"
        ? routeTitle(call.shown)
        : tripTitle(call.shown);
  return {
    pins,
    ...(path && call.kind !== "places" ? { path, mode: call.shown.mode } : {}),
    ...(selected && pins.some(({ id }) => id === selected) ? { selected } : {}),
    title: Array.from(title).slice(0, MAPS_TITLE_MAX).join(""),
    labels: showLabels(),
  };
}
