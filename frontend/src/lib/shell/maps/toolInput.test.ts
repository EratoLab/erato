import Ajv2020 from "ajv/dist/2020";
import { describe, expect, it } from "vitest";

import showPlacesSchema from "./showPlaces.parameters.json";
import showRouteSchema from "./showRoute.parameters.json";
import { showPlacesInputOf, showRouteInputOf } from "./toolInput";

const ajv = new Ajv2020({ allErrors: true, strict: true });
const placesSchemaAccepts = ajv.compile(showPlacesSchema);
const routeSchemaAccepts = ajv.compile(showRouteSchema);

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
