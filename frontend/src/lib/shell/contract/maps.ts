/* eslint-disable lingui/no-unlocalized-strings -- the contract's capability, method and error names */
import type { Request } from "./maps.v1.generated";
import type {
  FoundPlace as FoundPlace2,
  Request as Request2,
} from "./maps.v2.generated";

/**
 * `maps: 1` and `maps: 2`: their names here, their shapes typed from
 * `maps.v1.schema.json` and `maps.v2.schema.json` next to this file
 * (`pnpm shell:types`). Normative are the schemas; the catalogue tests check
 * documents against them. Version 2 keeps everything of version 1.
 */
export const MAPS_CAPABILITY = "maps";
export const MAPS_VERSION = 1;
export const MAPS_VERSION_2 = 2;

export const MAPS_METHOD = {
  findPlaces: "maps.findPlaces",
  route: "maps.route",
  render: "maps.render",
  show: "maps.show",
} as const satisfies Record<string, Request["method"]>;

export const MAPS_METHOD_2 = {
  ...MAPS_METHOD,
  travelTimes: "maps.travelTimes",
} as const satisfies Record<string, Request2["method"]>;

/** The codes a call rejects with, besides the shell's own. */
export const MAPS_ERROR = {
  invalidParams: "invalidParams",
  unavailable: "unavailable",
  tooLarge: "tooLarge",
} as const;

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
/** Version 2: stops on a route, places of one travel-times call, notices. */
export const MAPS_MAX_VIA = 5;
export const MAPS_TRAVEL_TIMES_PLACES = { min: 2, max: 25 } as const;
export const MAPS_GRID_MAX_PLACES = 6;
export const MAPS_MAX_NOTICES = 10;
export const MAPS_NOTICE_MAX = 300;
export const MAPS_PLACE_ID_MAX = 500;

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
  Request as MapsRequest,
  AppMessage as MapsAppMessage,
} from "./maps.v1.generated";

export type {
  Avoid as MapsAvoid,
  Country as MapsCountry,
  FoundPlace as Maps2FoundPlace,
  Leg as MapsLeg,
  PlaceQuery as Maps2PlaceQuery,
  Request as Maps2Request,
  AppMessage as Maps2AppMessage,
  RouteFacts as MapsRouteFacts,
  RouteParams as Maps2RouteParams,
  RouteResult as Maps2RouteResult,
  TravelTime as MapsTravelTime,
  TravelTimesParams as MapsTravelTimesParams,
  TravelTimesResult as MapsTravelTimesResult,
} from "./maps.v2.generated";

/** What a found place is, as `maps: 2` sorts it. */
export type MapsPlaceKind = NonNullable<
  Extract<FoundPlace2, { found: true }>["kind"]
>;
