/* Generated from maps.v1.schema.json by `pnpm shell:types`. Do not edit. */

import type { Id } from "./shapes.v1.generated";
import type { UnsupportedPaths } from "./systemMenus.v1.generated";

/**
 * What the page sends to a host app that offers `maps: 1`, and what the app sends back. The page hands over places the model named and asks the app to find them on the system's map, find a route between two of them, draw a still map with pins, or open the map full screen. The app sends the place texts and route ends to its map provider; it never uses the phone's location. While an organization's policy keeps its data inside the app, every call rejects with `unavailable` and an open map closes. A call the app cannot read rejects with `invalidParams`, and `maps.render` over the app's pixel budget with `tooLarge`. A document is either a request from the page or a message from the app.
 */
export type Maps1 = Request | AppMessage;
/**
 * A call the page makes with `request(method, params)`.
 */
export type Request =
  | FindPlacesRequest
  | RouteRequest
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
 * A result the app resolves a request with, or the error it rejects one with.
 */
export type AppMessage =
  | FindPlacesResultMessage
  | RouteResultMessage
  | RenderResultMessage
  | ShowResultMessage
  | RejectionMessage;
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
      latitude?: Latitude;
      longitude?: Longitude;
      placeId?: PlaceId;
      /**
       * `place`: the place itself. `address`: only its address.
       */
      precision?: "place" | "address";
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
      reason?: "notFound" | "ambiguous" | "busy" | "offline" | "timeout";
    };
/**
 * The system's own id for the place; the page never reads it.
 */
export type PlaceId = string;
export type RouteResult =
  | {
      found: true;
      mode: Mode;
      from: FoundPlace;
      to: FoundPlace;
      meters?: number;
      seconds?: number;
      path?: Path;
    }
  | {
      found: false;
      mode: Mode;
      from: FoundPlace;
      to: FoundPlace;
      reason?: "notFound" | "noRoute" | "busy" | "offline" | "timeout";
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
 * A place as the model named it. Its position is a rough hint, never trusted as exact.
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
}
/**
 * Finds both ends and the way between them.
 */
export interface RouteRequest {
  method: "maps.route";
  params: RouteParams;
}
export interface RouteParams {
  from: PlaceQuery;
  to: PlaceQuery;
  mode: Mode;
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
 * With `path`, a route from the first pin to the last: the map then offers directions between them, opening with `mode`.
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
/**
 * The `{ code, message }` a call rejects with, for the method it answers.
 */
export interface RejectionMessage {
  rejected: "maps.findPlaces" | "maps.route" | "maps.render" | "maps.show";
  error: Rejection;
}
export interface Rejection {
  /**
   * `invalidParams`: the call is malformed. `unavailable`: the page is not on screen, something else is presented, or an organization's policy keeps data inside the app; `message` says which. `tooLarge`: a render over the app's pixel budget.
   */
  code: "invalidParams" | "unavailable" | "tooLarge";
  /**
   * For a developer, in English; the page does not show it.
   */
  message: string;
}
