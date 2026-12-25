/* eslint-disable lingui/no-unlocalized-strings -- document names and sample places */
import { documentName } from "@/lib/shell/catalogue/catalogueDocuments";
import {
  MAPS_CAPABILITY,
  MAPS_METHOD_2,
  MAPS_VERSION_2,
} from "@/lib/shell/contract/maps";

import { renderParamsOf, showParamsOf } from "./mapCalls";
import { referenceOf } from "./mapsResults";
import { placeQueries, routeParams2, travelTimesParams } from "./mapsTools";

import type { MapCall } from "./mapCalls";
import type { Positioned } from "./mapsResults";
import type { ShowPlacesInput } from "./toolInput";
import type { CapabilityCatalogue } from "@/lib/shell/catalogue/capabilityCatalogue";
import type {
  Maps2AppMessage,
  Maps2FoundPlace,
  Maps2Request,
  Maps2RouteResult,
  MapsPath,
  MapsTravelTimesResult,
} from "@/lib/shell/contract/maps";

type MapsCatalogue = CapabilityCatalogue<
  Maps2Request | Maps2AppMessage,
  Record<string, never>
>;

const { findPlaces, route, travelTimes, render, show } = MAPS_METHOD_2;

const STARNBERG = { latitude: 47.9988, longitude: 11.3399 };
const EIBSEE = { latitude: 47.4567, longitude: 10.9732 };
const PARTNACHKLAMM = { latitude: 47.4669, longitude: 11.1166 };
const NEUSCHWANSTEIN = { latitude: 47.5576, longitude: 10.7498 };

const TOUR_PATH: MapsPath = [
  [47.9988, 11.3399],
  [47.7, 11.2],
  [47.4567, 10.9732],
  [47.4669, 11.1166],
  [47.5576, 10.7498],
  [47.8, 11.0],
  [47.9988, 11.3399],
];

const found = (
  id: string,
  position: { latitude: number; longitude: number },
  extra: Partial<Extract<Maps2FoundPlace, { found: true }>> = {},
): Extract<Maps2FoundPlace, { found: true }> => ({
  id,
  found: true,
  ...position,
  ...extra,
});

const positioned = (
  id: string,
  position: { latitude: number; longitude: number },
  placeId?: string,
): Positioned => ({
  id,
  found: true,
  ...position,
  ...(placeId ? { placeId } : {}),
});

const FOUND: Maps2FoundPlace[] = [
  found("p1", EIBSEE, {
    name: "Eibsee",
    placeId: "I1A2B3C4D5E6F7",
    precision: "place",
    kind: "nature",
    country: "DE",
  }),
  found(
    "p2",
    { latitude: 47.4925, longitude: 11.0956 },
    {
      name: "Gasthof Eibsee",
      address: "Am Eibsee 1, 82491 Grainau",
      precision: "address",
      kind: "food",
      country: "DE",
    },
  ),
  found("p3", { latitude: 47.4567, longitude: 10.98 }, { kind: "lodging" }),
  found("p4", NEUSCHWANSTEIN, { kind: "culture", country: "DE" }),
  found("p5", { latitude: 47.4919, longitude: 11.0961 }, { kind: "transport" }),
  found("p6", STARNBERG, { kind: "town", country: "DE" }),
  found(
    "p7",
    { latitude: 47.2692, longitude: 11.4041 },
    {
      kind: "shop",
      country: "AT",
    },
  ),
  found("p8", { latitude: 47.0748, longitude: 12.6943 }, { kind: "other" }),
  { id: "p9", found: false, reason: "notFound" },
  { id: "p10", found: false, reason: "ambiguous" },
];

const MISSED: Maps2FoundPlace[] = (["busy", "offline", "timeout"] as const).map(
  (reason, index) => ({ id: `q${index + 1}`, found: false, reason }),
);

const FACTS = {
  hasTolls: false,
  hasHighways: true,
  walkMeters: 180,
  endGapMeters: 40,
  countries: ["DE"],
};

const TRIP_PLACES = {
  o: positioned("o", STARNBERG, "I0STARNBERG"),
  c1: positioned("c1", EIBSEE, "I1EIBSEE"),
  c2: positioned("c2", PARTNACHKLAMM),
  c3: positioned("c3", NEUSCHWANSTEIN, "I3NEUSCHWANSTEIN"),
};

const TRIP_REFERENCES = [
  referenceOf(TRIP_PLACES.o, "Starnberg", "o"),
  referenceOf(TRIP_PLACES.c1, "Eibsee", "c1"),
  referenceOf(TRIP_PLACES.c2, "Partnachklamm", "c2"),
  referenceOf(TRIP_PLACES.c3, "Schloss Neuschwanstein", "c3"),
];

const pin = (
  id: string,
  name: string,
  position: { latitude: number; longitude: number },
) => ({ id, name, ...position });

const ROUTE_CALL: MapCall = {
  kind: "route",
  shown: {
    found: true,
    mode: "driving",
    from: { id: "from", name: "Starnberg", found: true, ...STARNBERG },
    via: [{ id: "v1", name: "Partnachklamm", found: true, ...PARTNACHKLAMM }],
    to: { id: "to", name: "Eibsee", found: true, ...EIBSEE },
    meters: 98_000,
    seconds: 5400,
    path: TOUR_PATH.slice(0, 4),
  },
};

const TRIP_CALL: MapCall = {
  kind: "trip",
  shown: {
    mode: "driving",
    origin: "Starnberg",
    stops: ["Eibsee", "Partnachklamm", "Schloss Neuschwanstein"],
    timetable: [],
    drivingMinutes: 227,
    km: 241,
    backAt: "16:05",
    pins: [
      pin("o", "Starnberg", STARNBERG),
      pin("c1", "Eibsee", EIBSEE),
      pin("c2", "Partnachklamm", PARTNACHKLAMM),
      pin("c3", "Schloss Neuschwanstein", NEUSCHWANSTEIN),
    ],
    path: TOUR_PATH,
  },
};

const PLACES_CALL: MapCall = {
  kind: "places",
  shown: {
    places: [
      { id: "p1", name: "Eibsee", found: true, ...EIBSEE, placeId: "I1A2B3" },
      { id: "p2", name: "Partnachklamm", found: true, ...PARTNACHKLAMM },
    ],
  },
};

const routeResultOf = (value: Maps2RouteResult) => ({
  result: route,
  value,
});

/**
 * `maps: 2`: the page's calls for sample places, routes with stops, travel
 * times and a day trip, and every kind of answer the app sends.
 */
export function buildCatalogue2(): MapsCatalogue {
  const requests: [string, ShowPlacesInput][] = [
    ["one", { places: [{ name: "Eibsee", near: "Grainau" }] }],
    [
      "several",
      {
        places: [
          { name: "Partnachklamm", near: "Garmisch-Partenkirchen" },
          {
            name: "Gasthof Eibsee",
            address: "Am Eibsee 1, 82491 Grainau",
            ...EIBSEE,
          },
        ],
      },
    ],
  ];
  const plain = {
    from: { name: "Starnberg" },
    to: { name: "Eibsee", near: "Grainau" },
  };
  const renders = {
    places: renderParamsOf(PLACES_CALL, { width: 358, height: 220 }, "light", [
      { x: 314, y: 8, width: 36, height: 36 },
    ]),
    route: renderParamsOf(ROUTE_CALL, { width: 640, height: 220 }, "dark", [
      { x: 8, y: 8, width: 160, height: 30 },
    ]),
    trip: renderParamsOf(TRIP_CALL, { width: 2000, height: 10 }, "light", []),
  };
  const shows = {
    selected: showParamsOf(PLACES_CALL, "p2"),
    route: showParamsOf(ROUTE_CALL),
    trip: showParamsOf(TRIP_CALL),
  };
  if (
    !renders.places ||
    !renders.route ||
    !renders.trip ||
    !shows.selected ||
    !shows.route ||
    !shows.trip
  )
    throw new Error("The sample calls have no pins.");

  const legs = [
    { from: "from", to: "v1", meters: 75_000, seconds: 2700, facts: FACTS },
    {
      from: "v1",
      to: "to",
      meters: 23_000,
      seconds: 2700,
      facts: { ...FACTS, hasHighways: false, walkMeters: 0, endGapMeters: 0 },
    },
  ];
  const fromFirst: MapsTravelTimesResult = {
    places: [
      found("o", STARNBERG, { kind: "town", country: "DE" }),
      found("p1", EIBSEE, { kind: "nature", country: "DE" }),
      found("p2", PARTNACHKLAMM, { kind: "nature", country: "DE" }),
      { id: "p3", found: false, reason: "ambiguous" },
    ],
    times: [
      { from: "o", to: "p1", found: true, seconds: 4200, meters: 86_000 },
      { from: "o", to: "p2", found: false, reason: "busy" },
      { from: "o", to: "p3", found: false, reason: "notFound" },
    ],
    retryAfterSeconds: 20,
  };
  const ids = ["o", "c1", "c2"];
  const grid: MapsTravelTimesResult = {
    places: [
      found("o", STARNBERG, { placeId: "I0STARNBERG", kind: "town" }),
      found("c1", EIBSEE, { placeId: "I1EIBSEE" }),
      found("c2", PARTNACHKLAMM),
    ],
    times: ids.flatMap((from) =>
      ids
        .filter((to) => to !== from)
        .map((to, index) =>
          index === 0
            ? { from, to, found: true as const, seconds: 2400, meters: 30_000 }
            : {
                from,
                to,
                found: false as const,
                reason: (["noRoute", "offline", "timeout"] as const)[
                  ids.indexOf(from)
                ],
              },
        ),
    ),
  };

  return {
    capability: MAPS_CAPABILITY,
    version: MAPS_VERSION_2,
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
        document: { method: route, params: routeParams2({ ...plain, mode }) },
      })),
      {
        name: documentName.request(route, "stops"),
        document: {
          method: route,
          params: routeParams2({
            ...plain,
            mode: "driving",
            via: [
              { name: "Partnachklamm", near: "Garmisch-Partenkirchen" },
              { name: "Murnau am Staffelsee" },
            ],
            departAt: "2027-01-15T09:00:00+01:00",
            avoid: ["tolls", "highways"],
          }),
        },
      },
      {
        name: documentName.request(route, "tour"),
        document: {
          method: route,
          params: {
            from: TRIP_REFERENCES[0],
            via: TRIP_REFERENCES.slice(1),
            to: { ...TRIP_REFERENCES[0], id: "end" },
            mode: "driving",
            departAt: "2026-12-26T09:00:00+01:00",
          },
        },
      },
      {
        name: documentName.request(travelTimes, "fromFirst"),
        document: {
          method: travelTimes,
          params: travelTimesParams({
            origin: { name: "Starnberg" },
            places: [
              { name: "Eibsee", near: "Grainau" },
              { name: "Partnachklamm", near: "Garmisch-Partenkirchen" },
              { name: "Weißensee" },
            ],
            mode: "driving",
            departAt: "2026-12-26T09:00:00+01:00",
            avoid: ["tolls"],
          }),
        },
      },
      {
        name: documentName.request(travelTimes, "walking"),
        document: {
          method: travelTimes,
          params: travelTimesParams({
            origin: { name: "Bahnhof Garmisch-Partenkirchen" },
            places: [{ name: "Partnachklamm" }],
            mode: "walking",
          }),
        },
      },
      {
        name: documentName.request(travelTimes, "grid"),
        document: {
          method: travelTimes,
          params: {
            places: TRIP_REFERENCES.slice(0, 3),
            pairs: "grid",
            mode: "transit",
          },
        },
      },
      ...Object.entries(renders).map(([kase, params]) => ({
        name: documentName.request(render, kase),
        document: {
          method: render,
          params: params as NonNullable<typeof params>,
        },
      })),
      ...Object.entries(shows).map(([kase, params]) => ({
        name: documentName.request(show, kase),
        document: {
          method: show,
          params: params as NonNullable<typeof params>,
        },
      })),
      {
        name: documentName.result(findPlaces, "each"),
        document: { result: findPlaces, value: { places: FOUND } },
      },
      {
        name: documentName.result(findPlaces, "missed"),
        document: { result: findPlaces, value: { places: MISSED } },
      },
      {
        name: documentName.result(route, "found"),
        document: routeResultOf({
          found: true,
          mode: "driving",
          from: found("from", STARNBERG, {
            name: "Starnberg",
            precision: "place",
            kind: "town",
            country: "DE",
          }),
          to: found("to", EIBSEE, { kind: "nature", country: "DE" }),
          meters: 86_000,
          seconds: 4200,
          path: TOUR_PATH.slice(0, 3),
          facts: FACTS,
          notices: ["Walking required near the destination."],
          noticesLanguage: "en-GB",
        }),
      },
      {
        name: documentName.result(route, "stops"),
        document: routeResultOf({
          found: true,
          mode: "driving",
          from: found("from", STARNBERG, { kind: "town", country: "DE" }),
          via: [found("v1", PARTNACHKLAMM, { kind: "nature", country: "DE" })],
          to: found("to", EIBSEE, { kind: "nature", country: "DE" }),
          legs,
          meters: 98_000,
          seconds: 5400,
          path: TOUR_PATH.slice(0, 4),
          facts: { ...FACTS, countries: ["DE", "AT"] },
          notices: ["Grenzübergang", "Mautpflichtige Straße"],
          noticesLanguage: "de-DE",
        }),
      },
      {
        name: documentName.result(route, "transit"),
        document: routeResultOf({
          found: true,
          mode: "transit",
          from: found("from", STARNBERG),
          via: [found("v1", PARTNACHKLAMM)],
          to: found("to", EIBSEE),
          legs: legs.map(({ facts: _facts, ...leg }) => leg),
          meters: 98_000,
          seconds: 9000,
        }),
      },
      ...(["notFound", "noRoute", "busy", "offline", "timeout"] as const).map(
        (reason) => ({
          name: documentName.result(route, reason),
          document: routeResultOf({
            found: false,
            mode: "driving",
            from: found("from", STARNBERG),
            ...(reason === "notFound"
              ? { via: [{ id: "v1", found: false, reason: "ambiguous" }] }
              : {}),
            to: found("to", EIBSEE),
            reason,
          }),
        }),
      ),
      {
        name: documentName.result(travelTimes, "fromFirst"),
        document: { result: travelTimes, value: fromFirst },
      },
      {
        name: documentName.result(travelTimes, "grid"),
        document: { result: travelTimes, value: grid },
      },
      {
        name: documentName.result(render, "drawn"),
        document: {
          result: render,
          value: {
            image: "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ==",
            pins: [
              { id: "o", x: 300, y: 40 },
              { id: "c1", x: 120, y: 180 },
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
        document: { result: show, value: { ask: "c2" } },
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
    ],
    index: {},
  };
}
