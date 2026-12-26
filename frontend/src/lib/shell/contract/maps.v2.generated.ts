/* Generated from maps.v2.schema.json by `pnpm shell:types`. Do not edit. */

import type { Id } from "./shapes.v1.generated";
import type { UnsupportedPaths } from "./systemMenus.v1.generated";

/**
 * What the page sends to a host app that offers `maps: 2`, and what the app sends back. Everything of `maps: 1` stays as it was; version 2 adds exact place references (`placeId`, `exact`), the kind and country of a found place, stops (`via`), a departure time and roads to avoid on `maps.route`, the facts and notices of a found route, and `maps.travelTimes`. The page hands over places the model named and asks the app to find them on the system's map, measure travel times between them, find a route through them, draw a still map with pins, or open the map full screen. The app sends the place texts, route ends and stops, the travel date and time, and sampled points of a route's line to its map provider; it never uses the phone's location. While an organization's policy keeps its data inside the app, every call rejects with `unavailable` and an open map closes. A call the app cannot read rejects with `invalidParams` (`maps.findPlaces`, `maps.route`, `maps.travelTimes`) or answers `unsupported` (`maps.render`, `maps.show`), and `maps.render` over the app's pixel budget rejects with `tooLarge`. A document is either a request from the page or a message from the app.
 */
export type Maps2 = Request | AppMessage;
/**
 * A call the page makes with `request(method, params)`.
 */
export type Request =
  | FindPlacesRequest
  | RouteRequest
  | TravelTimesRequest
  | RenderRequest
  | ShowRequest;
export type PlaceName = string;
export type Latitude = number;
export type Longitude = number;
/**
 * `transit` finds a time and distance only, no line.
 */
export type Mode = "driving" | "walking" | "transit";
/**
 * When the trip starts, ISO 8601 with its offset: traffic for that time when driving; for transit the usual ride on that day, without timetable or wait; ignored for walking.
 */
export type DepartAt = string;
/**
 * Roads to avoid where the way allows.
 */
export type Avoid = ("tolls" | "highways")[];
/**
 * Ids unique.
 */
export type Pins = Pin[];
/**
 * `[latitude, longitude]`.
 */
export type Point = number[];
/**
 * A route line, simplified to at most 200 points.
 */
export type Path = Point[];
export type Label = string;
/**
 * A result the app resolves a request with.
 */
export type AppMessage =
  | FindPlacesResultMessage
  | RouteResultMessage
  | TravelTimesResultMessage
  | RenderResultMessage
  | ShowResultMessage;
export type FoundPlace =
  | {
      /**
       * The asked place's.
       */
      id: Id;
      found: true;
      /**
       * The system's name for the place, for the record; the page shows the model's.
       */
      name?: string;
      /**
       * The system's, on one line.
       */
      address?: string;
      latitude: Latitude;
      longitude: Longitude;
      placeId?: PlaceId;
      /**
       * `place`: the place itself. `address`: only its address.
       */
      precision?: "place" | "address";
      /**
       * What the place is: `nature` (a lake, park, mountain, beach), `food`, `lodging`, `culture` (a museum, castle, landmark), `transport` (a station, airport, parking), `town` (a town, village or area), `shop`, or `other`.
       */
      kind?:
        | "nature"
        | "food"
        | "lodging"
        | "culture"
        | "transport"
        | "town"
        | "shop"
        | "other";
      country?: Country;
    }
  | {
      /**
       * The asked place's.
       */
      id: Id;
      found: false;
      /**
       * `ambiguous`: several equally good matches. `busy`: the provider's rate limit stopped the search. Other failures are `offline` or `timeout`, never `notFound`.
       */
      reason: "notFound" | "ambiguous" | "busy" | "offline" | "timeout";
    };
/**
 * The system's own id for the place; the page never reads it.
 */
export type PlaceId = string;
/**
 * An ISO 3166-1 alpha-2 country code, upper case.
 */
export type Country = string;
export type RouteResult =
  | {
      found: true;
      mode: Mode;
      from: FoundPlace;
      to: FoundPlace;
      meters?: number;
      seconds?: number;
      path?: Path;
      /**
       * The stops as found, in order.
       */
      via?: FoundPlace[];
      /**
       * With `via`: each leg in order; `meters` and `seconds` above are their totals and `path` the whole line.
       */
      legs?: Leg[];
      facts?: RouteFacts;
      /**
       * The map service's advisory sentences for the route, in the phone's language. For the model only; the page never shows them.
       */
      notices?: string[];
      noticesLanguage?: Language;
    }
  | {
      found: false;
      mode: Mode;
      from: FoundPlace;
      to: FoundPlace;
      reason: "notFound" | "noRoute" | "busy" | "offline" | "timeout";
      /**
       * The stops as found, in order.
       */
      via?: FoundPlace[];
    };
/**
 * A BCP 47 language tag: the phone's language.
 */
export type Language = string;
export type TravelTime =
  | {
      from: Id;
      to: Id;
      found: true;
      seconds: number;
      meters: number;
    }
  | {
      from: Id;
      to: Id;
      found: false;
      /**
       * `notFound`: an end is missing or ambiguous.
       */
      reason: "notFound" | "noRoute" | "busy" | "offline" | "timeout";
    };
export type RenderResult =
  | {
      /**
       * A JPEG at most twice the CSS size.
       */
      image: string;
      /**
       * Where each pin is on the image, in CSS pixels; pins the image leaves out are not listed.
       */
      pins: PlacedPin[];
    }
  | {
      unsupported: UnsupportedPaths;
    };
export type ShowResult =
  | {
      /**
       * The pin the person chose to ask about in the chat, or null.
       */
      ask: Id | null;
    }
  | {
      unsupported: UnsupportedPaths;
    };

/**
 * Finds each place on the system's map. The app answers within 20 seconds: a place it could not finish by then comes back `timeout`, one its provider's rate limit stopped `busy`.
 */
export interface FindPlacesRequest {
  method: "maps.findPlaces";
  params: FindPlacesParams;
}
export interface FindPlacesParams {
  /**
   * Ids unique.
   */
  places: PlaceQuery[];
}
/**
 * A place as the model named it, or one found earlier. Its position is a rough hint, never trusted as exact, unless `exact` says it is.
 */
export interface PlaceQuery {
  id: Id;
  name: PlaceName;
  /**
   * A town, district or area.
   */
  near?: string;
  address?: string;
  latitude?: Latitude;
  longitude?: Longitude;
  /**
   * The system's id from an earlier answer: the app resolves it without searching, or, where it cannot, searches as for `name` with the position as a 3 km hint.
   */
  placeId?: string;
  /**
   * The position is the place: the app does not search at all, and `name` labels it.
   */
  exact?: true;
}
/**
 * Finds the ends, the stops in between, and the way through them in order, leg by leg.
 */
export interface RouteRequest {
  method: "maps.route";
  params: RouteParams;
}
export interface RouteParams {
  from: PlaceQuery;
  to: PlaceQuery;
  mode: Mode;
  /**
   * Stops between `from` and `to`, in order; ids unique among all places of the call.
   */
  via?: PlaceQuery[];
  departAt?: DepartAt;
  avoid?: Avoid;
}
/**
 * Measures travel times between places: from the first to each other one, or between every ordered pair. Each place is located once per call. The app answers within 20 seconds; pairs it could not measure by then come back `timeout`, pairs its share of the map service did not cover `busy`.
 */
export interface TravelTimesRequest {
  method: "maps.travelTimes";
  params: TravelTimesParams;
}
export interface TravelTimesParams {
  /**
   * Ids unique.
   */
  places: PlaceQuery[];
  /**
   * `fromFirst`: from the first place to each other one. `grid`: every ordered pair, for at most 6 places.
   */
  pairs: "fromFirst" | "grid";
  mode: Mode;
  departAt?: DepartAt;
  avoid?: Avoid;
}
/**
 * Draws a still map of the pins, and the route line when there is one, for the page to show in a message.
 */
export interface RenderRequest {
  method: "maps.render";
  params: RenderParams;
}
export interface RenderParams {
  pins: Pins;
  path?: Path;
  /**
   * In CSS pixels.
   */
  width: number;
  /**
   * In CSS pixels.
   */
  height: number;
  appearance: "light" | "dark";
  /**
   * Where the page draws its own things over the map (buttons, a badge): the app keeps the pins clear of them where it can.
   */
  reserved?: Area[];
}
export interface Pin {
  id: Id;
  name: PlaceName;
  latitude: Latitude;
  longitude: Longitude;
  /**
   * Lets the map open the system's card for the place.
   */
  placeId?: string;
}
/**
 * A box on the map, in CSS pixels from its top left.
 */
export interface Area {
  x: number;
  y: number;
  width: number;
  height: number;
}
/**
 * Opens the map full screen over the page; resolves once the person closes it.
 */
export interface ShowRequest {
  method: "maps.show";
  params: ShowParams;
}
/**
 * With `path`, a route from the first pin through the others in order to the last: the map then offers directions from the first to the last, opening with `mode`.
 */
export interface ShowParams {
  pins: Pins;
  path?: Path;
  mode?: Mode;
  /**
   * The pin the map opens on.
   */
  selected?: Id;
  /**
   * In the person's language.
   */
  title: string;
  labels: ShowLabels;
}
/**
 * The map's own texts, in the page's language.
 */
export interface ShowLabels {
  close: Label;
  /**
   * Ask about the selected place in the chat.
   */
  ask: string;
  directions: Label;
  /**
   * Open the selected place in the system's maps app.
   */
  openInMaps: string;
}
export interface FindPlacesResultMessage {
  result: "maps.findPlaces";
  value: FindPlacesResult;
}
export interface FindPlacesResult {
  /**
   * One for each place asked, in the same order, with the same ids.
   */
  places: FoundPlace[];
}
export interface RouteResultMessage {
  result: "maps.route";
  value: RouteResult;
}
export interface Leg {
  /**
   * The id of the place the leg starts at.
   */
  from: Id;
  /**
   * The id of the place the leg ends at.
   */
  to: Id;
  meters: number;
  seconds: number;
  facts?: RouteFacts;
}
/**
 * What the route passes, for the whole route or one leg.
 */
export interface RouteFacts {
  hasTolls: boolean;
  hasHighways: boolean;
  /**
   * The walking steps inside the route, summed.
   */
  walkMeters: number;
  /**
   * How far the route ends from the place.
   */
  endGapMeters: number;
  /**
   * The countries the line passes, ends included, in the order it first enters each.
   */
  countries: Country[];
}
export interface TravelTimesResultMessage {
  result: "maps.travelTimes";
  value: TravelTimesResult;
}
export interface TravelTimesResult {
  /**
   * Each place as found, in the asked order, with the same ids.
   */
  places: FoundPlace[];
  /**
   * One for each pair asked: `fromFirst` in the places' order, `grid` row by row.
   */
  times: TravelTime[];
  /**
   * Set when the app's share of the map service ran out before every pair was measured: when to ask again.
   */
  retryAfterSeconds?: number;
}
export interface RenderResultMessage {
  result: "maps.render";
  value: RenderResult;
}
export interface PlacedPin {
  id: Id;
  x: number;
  y: number;
}
export interface ShowResultMessage {
  result: "maps.show";
  value: ShowResult;
}
