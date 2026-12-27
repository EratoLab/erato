import Ajv2020 from "ajv/dist/2020";
import { describe, expect, it } from "vitest";

import planTripSchema from "./planTrip.parameters.json";
import showPlacesSchema from "./showPlaces.parameters.json";
import showRouteSchema from "./showRoute.parameters.json";
import {
  planTripInputOf,
  showPlacesInputOf,
  showRouteInputOf,
  travelTimesInputOf,
} from "./toolInput";
import travelTimesSchema from "./travelTimes.parameters.json";

const ajv = new Ajv2020({ allErrors: true, strict: true });
const placesSchemaAccepts = ajv.compile(showPlacesSchema);
const routeSchemaAccepts = ajv.compile(showRouteSchema);
const travelSchemaAccepts = ajv.compile(travelTimesSchema);
const tripSchemaAccepts = ajv.compile(planTripSchema);

const place = { name: "Café Einstein", near: "Berlin" };
const places = (...list: unknown[]) => ({ places: list });

const placesInputs: [string, unknown][] = [
  ["one place", places(place)],
  [
    "every field",
    {
      title: "Cafés",
      places: [
        {
          ...place,
          address: "Kurfürstenstraße 58",
          latitude: 52.5,
          longitude: 13.35,
          rating: 4.5,
          rating_source: "Google",
          note: "Viennese coffee house",
        },
      ],
    },
  ],
  ["ten places", places(...Array.from({ length: 10 }, () => place))],
  ["eleven places", places(...Array.from({ length: 11 }, () => place))],
  ["no places", places()],
  ["no list", {}],
  ["a place without a name", places({ near: "Berlin" })],
  ["an empty name", places({ name: "" })],
  ["a name too long", places({ name: "x".repeat(201) })],
  ["another spelling", places({ ...place, ratingSource: "Google" })],
  ["an unknown field", { ...places(place), zoom: 3 }],
  ["a rating above 5", places({ ...place, rating: 5.5 })],
  ["a latitude out of range", places({ ...place, latitude: 91, longitude: 0 })],
  ["a position as text", places({ ...place, latitude: "52" })],
  ["a title too long", { ...places(place), title: "x".repeat(101) }],
  ["a list of strings", places("Café Einstein")],
  ["not an object", "Café Einstein"],
];

const routeInputs: [string, unknown][] = [
  ["two names", { from: { name: "A" }, to: { name: "B" } }],
  ["a mode", { from: { name: "A" }, to: { name: "B" }, mode: "transit" }],
  ["an unknown mode", { from: { name: "A" }, to: { name: "B" }, mode: "bike" }],
  ["no end", { from: { name: "A" } }],
  ["a rating on an end", { from: { name: "A", rating: 4 }, to: { name: "B" } }],
  ["a null mode", { from: { name: "A" }, to: { name: "B" }, mode: null }],
  [
    "stops, a time and roads to avoid",
    {
      from: { name: "A" },
      via: [{ name: "C", near: "D" }],
      to: { name: "B" },
      departAt: "2027-01-15T09:00:00+01:00",
      avoid: ["tolls", "highways"],
    },
  ],
  ["no stops", { from: { name: "A" }, to: { name: "B" }, via: [] }],
  [
    "six stops",
    {
      from: { name: "A" },
      to: { name: "B" },
      via: Array.from({ length: 6 }, () => ({ name: "C" })),
    },
  ],
  [
    "a time without its offset",
    { from: { name: "A" }, to: { name: "B" }, departAt: "2027-01-15T09:00" },
  ],
  [
    "a road to avoid twice",
    { from: { name: "A" }, to: { name: "B" }, avoid: ["tolls", "tolls"] },
  ],
  [
    "ferries to avoid",
    { from: { name: "A" }, to: { name: "B" }, avoid: ["ferries"] },
  ],
];

const travelInputs: [string, unknown][] = [
  ["one place", { origin: { name: "A" }, places: [{ name: "B" }] }],
  [
    "every field",
    {
      origin: { name: "A", near: "X" },
      places: [{ name: "B", address: "Y 1", latitude: 47, longitude: 11 }],
      mode: "transit",
      departAt: "2027-01-15T09:00:00Z",
      avoid: ["highways"],
    },
  ],
  [
    "twenty-four places",
    {
      origin: { name: "A" },
      places: Array.from({ length: 24 }, () => ({ name: "B" })),
    },
  ],
  [
    "twenty-five places",
    {
      origin: { name: "A" },
      places: Array.from({ length: 25 }, () => ({ name: "B" })),
    },
  ],
  ["no places", { origin: { name: "A" }, places: [] }],
  ["no origin", { places: [{ name: "B" }] }],
  ["a rating", { origin: { name: "A" }, places: [{ name: "B", rating: 4 }] }],
];

const candidates = [{ name: "B", rank: 1 }, { name: "C" }];
const tripInputs: [string, unknown][] = [
  ["the least", { origin: { name: "A" }, candidates, date: "2026-12-26" }],
  [
    "every field",
    {
      origin: { name: "A" },
      returnTo: { name: "Z" },
      candidates: [
        { name: "B", near: "X", rank: 2, stayMinutes: 90 },
        { name: "C", address: "Y 1" },
      ],
      date: "2026-12-26",
      start: "08:30",
      maxStops: 6,
      maxDrivingMinutes: 360,
      breakEveryMinutes: 90,
      breakMinutes: 20,
      backBy: "17:45",
      avoid: ["tolls"],
      mode: "transit",
    },
  ],
  [
    "back by sunset",
    { origin: { name: "A" }, candidates, date: "2026-12-26", backBy: "sunset" },
  ],
  [
    "one candidate",
    { origin: { name: "A" }, candidates: [{ name: "B" }], date: "2026-12-26" },
  ],
  [
    "twenty-one candidates",
    {
      origin: { name: "A" },
      candidates: Array.from({ length: 21 }, () => ({ name: "B" })),
      date: "2026-12-26",
    },
  ],
  ["no date", { origin: { name: "A" }, candidates }],
  [
    "a date as words",
    { origin: { name: "A" }, candidates, date: "Boxing Day" },
  ],
  [
    "a start at 24:00",
    { origin: { name: "A" }, candidates, date: "2026-12-26", start: "24:00" },
  ],
  [
    "seven stops",
    { origin: { name: "A" }, candidates, date: "2026-12-26", maxStops: 7 },
  ],
  [
    "a rank of 0",
    {
      origin: { name: "A" },
      candidates: [{ name: "B", rank: 0 }, { name: "C" }],
      date: "2026-12-26",
    },
  ],
  [
    "a rank of 1.5",
    {
      origin: { name: "A" },
      candidates: [{ name: "B", rank: 1.5 }, { name: "C" }],
      date: "2026-12-26",
    },
  ],
  [
    "walking",
    { origin: { name: "A" }, candidates, date: "2026-12-26", mode: "walking" },
  ],
  [
    "back by dusk",
    { origin: { name: "A" }, candidates, date: "2026-12-26", backBy: "dusk" },
  ],
  [
    "an unknown field",
    { origin: { name: "A" }, candidates, date: "2026-12-26", zoom: 3 },
  ],
  ["three days", { origin: { name: "A" }, candidates, days: 3 }],
  ["six days", { origin: { name: "A" }, candidates, days: 6 }],
  ["a start now", { origin: { name: "A" }, candidates, start: "now" }],
  ["an order asGiven", { origin: { name: "A" }, candidates, order: "asGiven" }],
  ["a random order", { origin: { name: "A" }, candidates, order: "random" }],
  [
    "a night at a stop",
    {
      origin: { name: "A" },
      candidates: [{ name: "B", overnight: true }, { name: "C" }],
      days: 2,
    },
  ],
  [
    "a night as words",
    {
      origin: { name: "A" },
      candidates: [{ name: "B", overnight: "yes" }, { name: "C" }],
    },
  ],
];

describe("show_places input", () => {
  it.each(placesInputs)(
    "agrees with the canonical schema on %s",
    (_name, input) => {
      expect(showPlacesInputOf(input).ok).toBe(placesSchemaAccepts(input));
    },
  );

  it("refuses a name of only spaces, which the schema lets through", () => {
    expect(showPlacesInputOf(places({ name: "  " })).ok).toBe(false);
  });

  it("keeps a rating only with its source, and a position only whole", () => {
    const read = showPlacesInputOf(
      places(
        { name: "A", rating: 4.2 },
        { name: "B", rating: 4.2, rating_source: "Tripadvisor" },
        { name: "C", latitude: 52.5 },
      ),
    );
    expect(read).toEqual({
      ok: true,
      value: {
        places: [
          { name: "A" },
          { name: "B", rating: 4.2, ratingSource: "Tripadvisor" },
          { name: "C" },
        ],
      },
    });
  });

  it("puts each text on one line", () => {
    const read = showPlacesInputOf(places({ name: " Zum\n Wildschütz " }));
    expect(read.ok && read.value.places[0].name).toBe("Zum Wildschütz");
  });

  it("names the field the model got wrong", () => {
    const read = showPlacesInputOf(places({ ...place, ratingSource: "G" }));
    expect(read.ok ? [] : read.issues.map(({ path }) => path)).toEqual([
      "$.places[0].ratingSource",
    ]);
  });
});

describe("show_route input", () => {
  it.each(routeInputs)(
    "agrees with the canonical schema on %s",
    (_name, input) => {
      expect(showRouteInputOf(input).ok).toBe(routeSchemaAccepts(input));
    },
  );

  it("drives when no mode is given", () => {
    const read = showRouteInputOf({ from: { name: "A" }, to: { name: "B" } });
    expect(read.ok && read.value.mode).toBe("driving");
  });
});

describe("show_route's stops", () => {
  it("reads stops, the time and roads to avoid", () => {
    expect(
      showRouteInputOf({
        from: { name: "A" },
        via: [{ name: " C ", near: "D" }],
        to: { name: "B" },
        departAt: "2027-01-15T09:00:00+01:00",
        avoid: ["tolls"],
      }),
    ).toEqual({
      ok: true,
      value: {
        from: { name: "A" },
        to: { name: "B" },
        mode: "driving",
        via: [{ name: "C", near: "D" }],
        departAt: "2027-01-15T09:00:00+01:00",
        avoid: ["tolls"],
      },
    });
  });
});

describe("travel_times input", () => {
  it.each(travelInputs)(
    "agrees with the canonical schema on %s",
    (_name, input) => {
      expect(travelTimesInputOf(input).ok).toBe(travelSchemaAccepts(input));
    },
  );
});

describe("plan_trip input", () => {
  it.each(tripInputs)(
    "agrees with the canonical schema on %s",
    (_name, input) => {
      expect(planTripInputOf(input).ok).toBe(tripSchemaAccepts(input));
    },
  );

  it("refuses a day the calendar does not have", () => {
    expect(
      planTripInputOf({ origin: { name: "A" }, candidates, date: "2026-02-30" })
        .ok,
    ).toBe(false);
  });

  it("drives and leaves the rest to the defaults", () => {
    expect(
      planTripInputOf({
        origin: { name: "A" },
        candidates,
        date: "2026-12-26",
      }),
    ).toEqual({
      ok: true,
      value: {
        origin: { name: "A" },
        candidates: [{ name: "B", rank: 1 }, { name: "C" }],
        date: "2026-12-26",
        mode: "driving",
      },
    });
  });
});
