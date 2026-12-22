/* eslint-disable lingui/no-unlocalized-strings -- the contract's capability, method and error names */
import type { Request, Rejection } from "./maps.v1.generated";

/**
 * `maps: 1`: its names here, its shapes typed from `maps.v1.schema.json`
 * next to this file (`pnpm shell:types`). Normative is the schema; the
 * catalogue tests check documents against it.
 */
export const MAPS_CAPABILITY = "maps";
export const MAPS_VERSION = 1;

export const MAPS_METHOD = {
  findPlaces: "maps.findPlaces",
  route: "maps.route",
  render: "maps.render",
  show: "maps.show",
} as const satisfies Record<string, Request["method"]>;

export const MAPS_ERROR = {
  invalidParams: "invalidParams",
  unavailable: "unavailable",
  tooLarge: "tooLarge",
} as const satisfies Record<string, Rejection["code"]>;

/** How many places one call finds, and one map pins. */
export const MAPS_MAX_PLACES = 10;
export const MAPS_MAX_PATH_POINTS = 200;
export const MAPS_MAX_RESERVED = 4;
export const MAPS_RENDER_WIDTH = { min: 40, max: 1000 } as const;
export const MAPS_RENDER_HEIGHT = { min: 40, max: 600 } as const;
export const MAPS_PLACE_NAME_MAX = 200;
export const MAPS_NEAR_MAX = 200;
export const MAPS_ADDRESS_MAX = 300;
export const MAPS_TITLE_MAX = 100;
export const MAPS_LABEL_MAX = 40;

export type {
  FindPlacesParams as MapsFindPlacesParams,
  FindPlacesResult as MapsFindPlacesResult,
  FoundPlace as MapsFoundPlace,
  Mode as MapsMode,
  Path as MapsPath,
  Pin as MapsPin,
  PlaceQuery as MapsPlaceQuery,
  PlacedPin as MapsPlacedPin,
  Area as MapsArea,
  RenderParams as MapsRenderParams,
  RenderResult as MapsRenderResult,
  RouteParams as MapsRouteParams,
  RouteResult as MapsRouteResult,
  ShowLabels as MapsShowLabels,
  ShowParams as MapsShowParams,
  ShowResult as MapsShowResult,
  Rejection as MapsRejection,
  Request as MapsRequest,
  AppMessage as MapsAppMessage,
} from "./maps.v1.generated";
