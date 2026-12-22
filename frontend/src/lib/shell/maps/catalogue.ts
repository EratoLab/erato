/* eslint-disable lingui/no-unlocalized-strings -- document names and sample places */
import { documentName } from "@/lib/shell/catalogue/catalogueDocuments";
import {
  MAPS_CAPABILITY,
  MAPS_METHOD,
  MAPS_VERSION,
} from "@/lib/shell/contract/maps";

import { renderParamsOf, showParamsOf } from "./mapCalls";
import { placeQueries, routeParams } from "./mapsTools";

import type { MapCall } from "./mapCalls";
import type { ShownPlace } from "./storedOutput";
import type { ShowPlacesInput } from "./toolInput";
import type { CapabilityCatalogue } from "@/lib/shell/catalogue/capabilityCatalogue";
import type {
  MapsAppMessage,
  MapsFoundPlace,
  MapsRejection,
  MapsRequest,
  MapsRouteResult,
} from "@/lib/shell/contract/maps";

type MapsCatalogue = CapabilityCatalogue<
  MapsRequest | MapsAppMessage,
  Record<string, never>
>;

const { findPlaces, route, render, show } = MAPS_METHOD;

const BERLIN = [
  { name: "Zum Wildschütz", near: "Kreuzberg, Berlin" },
  {
    name: "Café Einstein Stammhaus",
    address: "Kurfürstenstraße 58, 10785 Berlin",
    latitude: 52.5016,
    longitude: 13.3555,
  },
  { name: "Seehaus", near: "Tiergarten" },
];

const TEN = Array.from({ length: 10 }, (_, index) => ({
  name: `Späti ${index + 1}`,
  near: "Neukölln",
}));

const ROUTE = {
  from: { name: "Berlin Hauptbahnhof", near: "Berlin" },
  to: {
    name: "Café Einstein Stammhaus",
    address: "Kurfürstenstraße 58, 10785 Berlin",
    latitude: 52.5016,
    longitude: 13.3555,
  },
};

const PATH: [number, number][] = [
  [52.5251, 13.3694],
  [52.5145, 13.3501],
  [52.5016, 13.3555],
];

const shown = (place: Partial<ShownPlace> & { id: string; name: string }) => ({
  found: true,
  ...place,
});

const PLACES: MapCall = {
  kind: "places",
  shown: {
    title: "Cafés in Berlin",
    places: [
      shown({
        id: "p1",
        name: "Café Einstein Stammhaus",
        latitude: 52.5016,
        longitude: 13.3555,
        placeId: "I6FD7682FD36BB3BE",
        precision: "place",
      }),
      shown({
        id: "p2",
        name: "Zum Wildschütz",
        latitude: 52.4986,
        longitude: 13.4183,
        precision: "address",
      }),
    ],
  },
};

const ROUTE_CALL: MapCall = {
  kind: "route",
  shown: {
    found: true,
    mode: "walking",
    from: shown({ id: "from", name: "Berlin Hauptbahnhof", ...pointOf(0) }),
    to: shown({ id: "to", name: "Café Einstein Stammhaus", ...pointOf(2) }),
    meters: 3200,
    seconds: 2580,
    path: PATH,
  },
};

function pointOf(index: number) {
  const [latitude, longitude] = PATH[index];
  return { latitude, longitude };
}

const FOUND: MapsFoundPlace[] = [
  {
    id: "p1",
    found: true,
    name: "Zum Wildschütz",
    address: "Wiener Straße 1, 10999 Berlin",
    latitude: 52.4986,
    longitude: 13.4183,
    placeId: "I6FD7682FD36BB3BE",
    precision: "place",
  },
  {
    id: "p2",
    found: true,
    address: "Kurfürstenstraße 58, 10785 Berlin",
    latitude: 52.5016,
    longitude: 13.3555,
    precision: "address",
  },
  { id: "p3", found: false, reason: "notFound" },
  { id: "p4", found: false, reason: "ambiguous" },
  { id: "p5", found: false, reason: "busy" },
  { id: "p6", found: false, reason: "offline" },
  { id: "p7", found: false, reason: "timeout" },
  { id: "p8", found: false },
  { id: "p9", found: true },
];

const REJECTIONS: [string, MapsRejection["code"], string][] = [
  [
    findPlaces,
    "unavailable",
    "An organization's policy keeps data in the app.",
  ],
  [route, "invalidParams", "mode must be driving, walking or transit."],
  [render, "tooLarge", "The map is over the pixel budget."],
  [show, "unavailable", "Something else is presented."],
];

/**
 * The page's calls as it makes them for sample places and a route, and the
 * app's answers and rejections, each of every kind the schema has.
 */
export function buildCatalogue(): MapsCatalogue {
  const requests: [string, ShowPlacesInput][] = [
    ["one", { places: [{ name: "Brandenburger Tor" }] }],
    ["several", { title: "Food", places: BERLIN }],
    ["ten", { places: TEN }],
  ];
  const renderPlaces = renderParamsOf(
    PLACES,
    { width: 358, height: 220 },
    "light",
    [{ x: 314, y: 8, width: 36, height: 36 }],
  );
  const renderRoute = renderParamsOf(
    ROUTE_CALL,
    { width: 1200, height: 220 },
    "dark",
    [
      { x: 8, y: 8, width: 140, height: 30 },
      { x: 956, y: 8, width: 36, height: 36 },
    ],
  );
  const renderBare = renderParamsOf(
    PLACES,
    { width: 20, height: 900 },
    "light",
    [],
  );
  const showPlaces = showParamsOf(PLACES, "p2");
  const showPlacesPlain = showParamsOf(PLACES);
  const showRoute = showParamsOf(ROUTE_CALL);
  if (
    !renderPlaces ||
    !renderRoute ||
    !renderBare ||
    !showPlaces ||
    !showPlacesPlain ||
    !showRoute
  )
    throw new Error("The sample calls have no pins.");
  return {
    capability: MAPS_CAPABILITY,
    version: MAPS_VERSION,
    documents: [
      ...requests.map(([kase, input]) => ({
        name: documentName.request(findPlaces, kase),
        document: {
          method: findPlaces,
          params: { places: placeQueries(input) },
        },
      })),
      ...(["driving", "walking", "transit"] as const).map((mode) => ({
        name: documentName.request(route, mode),
        document: { method: route, params: routeParams({ ...ROUTE, mode }) },
      })),
      {
        name: documentName.request(render, "places"),
        document: { method: render, params: renderPlaces },
      },
      {
        name: documentName.request(render, "route"),
        document: { method: render, params: renderRoute },
      },
      {
        name: documentName.request(render, "clamped"),
        document: { method: render, params: renderBare },
      },
      {
        name: documentName.request(show, "selected"),
        document: { method: show, params: showPlaces },
      },
      {
        name: documentName.request(show, "places"),
        document: { method: show, params: showPlacesPlain },
      },
      {
        name: documentName.request(show, "route"),
        document: { method: show, params: showRoute },
      },
      {
        name: documentName.result(findPlaces, "each"),
        document: { result: findPlaces, value: { places: FOUND } },
      },
      {
        name: documentName.result(route, "found"),
        document: {
          result: route,
          value: {
            found: true,
            mode: "walking",
            from: {
              id: "from",
              found: true,
              name: "Berlin Hauptbahnhof",
              ...pointOf(0),
              precision: "place",
            },
            to: { id: "to", found: true, ...pointOf(2), precision: "address" },
            meters: 3200,
            seconds: 2580,
            path: PATH,
          },
        },
      },
      {
        name: documentName.result(route, "transit"),
        document: {
          result: route,
          value: {
            found: true,
            mode: "transit",
            from: { id: "from", found: true, ...pointOf(0) },
            to: { id: "to", found: true, ...pointOf(2) },
            meters: 4100,
            seconds: 1260,
          },
        },
      },
      ...(["notFound", "noRoute", "busy", "offline", "timeout"] as const).map(
        (reason) => ({
          name: documentName.result(route, reason),
          document: {
            result: route,
            value: {
              found: false,
              mode: "driving",
              from: { id: "from", found: true, ...pointOf(0) },
              to:
                reason === "notFound"
                  ? { id: "to", found: false, reason: "notFound" }
                  : { id: "to", found: true, ...pointOf(2) },
              reason,
            } satisfies MapsRouteResult,
          },
        }),
      ),
      {
        name: documentName.result(route, "unexplained"),
        document: {
          result: route,
          value: {
            found: false,
            mode: "driving",
            from: { id: "from", found: false },
            to: { id: "to", found: false },
          },
        },
      },
      {
        name: documentName.result(render, "drawn"),
        document: {
          result: render,
          value: {
            image: "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ==",
            pins: [
              { id: "p1", x: 112.5, y: 96 },
              { id: "p2", x: 240, y: 131.25 },
            ],
          },
        },
      },
      {
        name: documentName.result(render, "unsupported"),
        document: { result: render, value: { unsupported: ["reserved"] } },
      },
      {
        name: documentName.result(show, "asked"),
        document: { result: show, value: { ask: "p2" } },
      },
      {
        name: documentName.result(show, "closed"),
        document: { result: show, value: { ask: null } },
      },
      {
        name: documentName.result(show, "unsupported"),
        document: {
          result: show,
          value: { unsupported: ["labels.openInMaps"] },
        },
      },
      ...REJECTIONS.map(([method, code, message]) => ({
        name: documentName.result(method, code),
        document: {
          rejected: method as MapsRequest["method"],
          error: { code, message },
        },
      })),
    ],
    index: {},
  };
}
