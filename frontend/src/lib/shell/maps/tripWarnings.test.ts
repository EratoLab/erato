import { describe, expect, it } from "vitest";

import { mapsPageDataOf, TRIP_DEFAULTS } from "./pageData";
import { lineComesWithin, metersBetween, tripWarnings } from "./tripWarnings";

const pageData = mapsPageDataOf({
  defaults: { stayMinutes: 45, maxStops: 9, walkWarnMeters: "far" },
  closures: [
    {
      name: "Großglockner Hochalpenstraße",
      latitude: 47.07,
      longitude: 12.82,
      radiusMeters: 6000,
      closedMonths: [11, 12, 1, 2, 3, 4],
      kind: "passRoad",
    },
    {
      name: "No months",
      latitude: 47,
      longitude: 12,
      radiusMeters: 100,
      closedMonths: [],
    },
    "not an entry",
  ],
  carFree: [
    {
      name: "Zermatt",
      latitude: 46.02,
      longitude: 7.75,
      radiusMeters: 3000,
      parking: "Täsch",
    },
    { name: "No radius", latitude: 46, longitude: 7 },
  ],
  vignettes: ["AT", "CH", "ch", 7],
});

describe("mapsPageDataOf", () => {
  it("reads what reads and leaves out the rest", () => {
    expect(pageData.defaults).toEqual({
      ...TRIP_DEFAULTS,
      stayMinutes: 45,
    });
    expect(pageData.closures.map(({ name }) => name)).toEqual([
      "Großglockner Hochalpenstraße",
    ]);
    expect(pageData.carFree.map(({ name }) => name)).toEqual(["Zermatt"]);
    expect(pageData.vignettes).toEqual(["AT", "CH"]);
  });

  it("falls back to the defaults without page data", () => {
    expect(mapsPageDataOf(undefined)).toEqual({
      defaults: TRIP_DEFAULTS,
      closures: [],
      carFree: [],
      vignettes: [],
    });
  });
});

describe("tripWarnings", () => {
  const heiligenblut = {
    name: "Heiligenblut",
    latitude: 47.04,
    longitude: 12.84,
  };
  const fusch = { name: "Fusch", latitude: 47.23, longitude: 12.83 };

  it("names a road on the way that is usually closed in the trip's month", () => {
    const path: [number, number][] = [
      [47.23, 12.83],
      [47.04, 12.84],
    ];
    const winter = tripWarnings({
      pageData,
      month: 1,
      stops: [],
      ends: [fusch, heiligenblut],
      path,
    });
    expect(winter).toEqual([
      {
        type: "closure",
        name: "Großglockner Hochalpenstraße",
        kind: "passRoad",
        closedMonths: [11, 12, 1, 2, 3, 4],
        on: "route",
      },
    ]);
    expect(
      tripWarnings({ pageData, month: 7, stops: [], ends: [], path }),
    ).toEqual([]);
  });

  it("names a stop on such a road, and checks nothing without a month", () => {
    const summit = {
      name: "Kaiser-Franz-Josefs-Höhe",
      latitude: 47.075,
      longitude: 12.75,
    };
    expect(
      tripWarnings({ pageData, month: 12, stops: [summit], ends: [] }),
    ).toEqual([
      expect.objectContaining({
        type: "closure",
        on: "stop",
        place: "Kaiser-Franz-Josefs-Höhe",
      }),
    ]);
    expect(tripWarnings({ pageData, stops: [summit], ends: [] })).toEqual([]);
  });

  it("names car-free places, vignette countries, tolls, walking and far ends", () => {
    const zermatt = { name: "Zermatt", latitude: 46.0207, longitude: 7.7491 };
    expect(
      tripWarnings({
        pageData,
        month: 8,
        stops: [zermatt],
        ends: [],
        facts: {
          hasTolls: true,
          hasHighways: true,
          walkMeters: 2000,
          endGapMeters: 1500,
          countries: ["DE", "CH"],
        },
        legs: [
          {
            place: "Zermatt",
            facts: {
              hasTolls: false,
              hasHighways: true,
              walkMeters: 2000,
              endGapMeters: 1500,
              countries: ["CH"],
            },
          },
        ],
        countries: ["AT"],
      }),
    ).toEqual([
      { type: "carFree", name: "Zermatt", place: "Zermatt", parking: "Täsch" },
      { type: "vignette", countries: ["CH", "AT"] },
      { type: "tolls" },
      { type: "walking", place: "Zermatt", meters: 2000 },
      { type: "farFromPlace", place: "Zermatt", meters: 1500 },
    ]);
  });
});

describe("distances", () => {
  it("measures great-circle metres", () => {
    // Munich to Innsbruck, about 99 km as the crow flies.
    const meters = metersBetween(
      { latitude: 48.1374, longitude: 11.5755 },
      { latitude: 47.2692, longitude: 11.4041 },
    );
    expect(meters).toBeGreaterThan(96_000);
    expect(meters).toBeLessThan(98_500);
  });

  it("finds a point near a segment between two far line points", () => {
    const line: [number, number][] = [
      [47.0, 12.0],
      [47.0, 13.0],
    ];
    expect(
      lineComesWithin(line, { latitude: 47.02, longitude: 12.5 }, 3000),
    ).toBe(true);
    expect(
      lineComesWithin(line, { latitude: 47.1, longitude: 12.5 }, 3000),
    ).toBe(false);
  });
});
