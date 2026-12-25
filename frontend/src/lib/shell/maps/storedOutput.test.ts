import { describe, expect, it } from "vitest";

import { encodeLine } from "./encodedLine";
import {
  placesSummary,
  routeOutput,
  shownPlacesOf,
  shownRouteOf,
} from "./storedOutput";

import type { RouteRead } from "./mapsShell";

const stored = (result: unknown) => ({ status: "success", result });
const place = {
  id: "p1",
  name: "Ahoy",
  found: true,
  latitude: 52.5,
  longitude: 13.4,
};
const ends = {
  from: { name: "A" },
  to: { name: "B" },
  mode: "driving" as const,
};
const route = {
  found: true,
  mode: "driving",
  from: { id: "from", found: true, latitude: 52.5, longitude: 13.4 },
  to: { id: "to", found: true, latitude: 52.6, longitude: 13.5 },
};

describe("a stored show_places output", () => {
  it("reads a whole one", () => {
    expect(shownPlacesOf(stored({ places: [place] }))).toEqual({
      places: [place],
    });
  });

  it.each<[string, unknown]>([
    ["no wrapper", { places: [place] }],
    ["an error", { status: "error", result: { places: [place] } }],
    ["no places", stored({ places: [] })],
    [
      "eleven places",
      stored({
        places: Array.from({ length: 11 }, (_, i) => ({
          ...place,
          id: `p${i}`,
        })),
      }),
    ],
    ["a place twice", stored({ places: [place, place] })],
    ["a name as a number", stored({ places: [{ ...place, name: 7 }] })],
    [
      "a latitude without longitude",
      stored({ places: [{ ...place, longitude: undefined }] }),
    ],
    [
      "a latitude out of range",
      stored({ places: [{ ...place, latitude: 120 }] }),
    ],
    ["a rating without source", stored({ places: [{ ...place, rating: 4 }] })],
    ["an id with markup", stored({ places: [{ ...place, id: "<p>" }] })],
    ["a found flag as text", stored({ places: [{ ...place, found: "yes" }] })],
    [
      "a reason the contract lacks",
      stored({ places: [{ ...place, found: false, reason: "gone" }] }),
    ],
    ["a prototype's places", stored({ places: "p1" })],
    ["nothing", null],
  ])("reads nothing from %s", (_name, output) => {
    expect(shownPlacesOf(output)).toBeNull();
  });
});

describe("a stored show_route output", () => {
  it("names the ends as the model did", () => {
    expect(shownRouteOf(stored(route), ends)).toMatchObject({
      from: { name: "A" },
      to: { name: "B" },
    });
  });

  it("reads its encoded line back", () => {
    const path: [number, number][] = [
      [52.5, 13.4],
      [52.55123, 13.45678],
      [52.6, 13.5],
    ];
    const output = routeOutput({ ...route, path } as RouteRead);
    expect(output).not.toHaveProperty("path");
    expect(shownRouteOf(stored(output), ends)?.path).toEqual(path);
  });

  it.each<[string, unknown]>([
    ["a line that is not one", { ...route, line: "not a line!" }],
    ["a line of one point", { ...route, line: encodeLine([[1, 2]]) }],
    [
      "the points themselves",
      {
        ...route,
        path: [
          [1, 2],
          [3, 4],
        ],
      },
    ],
    ["an unknown mode", { ...route, mode: "flying" }],
    ["one end twice", { ...route, to: route.from }],
    ["no ends", { found: true, mode: "driving" }],
    ["negative meters", { ...route, meters: -1 }],
  ])("reads nothing from %s", (_name, result) => {
    expect(shownRouteOf(stored(result), ends)).toBeNull();
  });

  it("reads nothing without the call's arguments", () => {
    expect(shownRouteOf(stored(route), null)).toBeNull();
  });
});

describe("the places summary", () => {
  it("stays within 500 characters", () => {
    const places = Array.from({ length: 10 }, (_, index) => ({
      name: `${"Very long place name ".repeat(4)}${index}`,
      found: true,
    }));
    expect(Array.from(placesSummary(places)).length).toBeLessThanOrEqual(500);
  });
});
