import { afterEach, describe, expect, it, vi } from "vitest";

import {
  installHostShell,
  removeHostShell,
  shellAnswers,
} from "@/test/hostShellStub";

import { mapsShell2 } from "./mapsShell";
import { planTrip, showRoute, travelTimesTool } from "./mapsTools";
import { shownRouteOf, shownTripOf } from "./storedOutput";
import { nextDay } from "./tripTool";
import { metersBetween } from "./tripWarnings";

import type { HostShell } from "@/lib/hostShell";
import type {
  Maps2PlaceQuery,
  Maps2RouteParams,
  MapsTravelTimesParams,
} from "@/lib/shell/contract/maps";

afterEach(() => {
  removeHostShell();
});

/** Where the stand-in app finds each name; anything else is not found. */
const WORLD: Partial<
  Record<
    string,
    { latitude: number; longitude: number; country: string; kind: string }
  >
> = {
  Starnberg: {
    latitude: 47.9988,
    longitude: 11.3399,
    country: "DE",
    kind: "town",
  },
  Eibsee: {
    latitude: 47.4567,
    longitude: 10.9732,
    country: "DE",
    kind: "nature",
  },
  Partnachklamm: {
    latitude: 47.4669,
    longitude: 11.1166,
    country: "DE",
    kind: "nature",
  },
  "Schloss Neuschwanstein": {
    latitude: 47.5576,
    longitude: 10.7498,
    country: "DE",
    kind: "culture",
  },
  Achensee: { latitude: 47.45, longitude: 11.7, country: "AT", kind: "nature" },
  Hallstatt: {
    latitude: 47.5622,
    longitude: 13.6493,
    country: "AT",
    kind: "town",
  },
  Zermatt: {
    latitude: 46.0207,
    longitude: 7.7491,
    country: "CH",
    kind: "town",
  },
  Kufstein: {
    latitude: 47.5833,
    longitude: 12.1667,
    country: "AT",
    kind: "town",
  },
};

const positionOf = (place: Maps2PlaceQuery) =>
  place.exact === true || place.placeId !== undefined
    ? {
        latitude: place.latitude as number,
        longitude: place.longitude as number,
      }
    : (WORLD[place.name] ?? { latitude: 0, longitude: 0 });

const foundOf = (place: Maps2PlaceQuery) => {
  const at = WORLD[place.name];
  if (!at) return { id: place.id, found: false, reason: "notFound" };
  return {
    id: place.id,
    found: true,
    ...positionOf(place),
    placeId: `I-${place.name}`,
    precision: "place",
    kind: at.kind,
    country: at.country,
  };
};

/** Minutes at 75 km/h as the crow flies, a little longer back. */
const secondsBetween = (from: Maps2PlaceQuery, to: Maps2PlaceQuery) => {
  const meters = metersBetween(positionOf(from), positionOf(to)) * 1.3;
  return {
    meters,
    seconds: (meters / 75_000) * 3600 + (from.id < to.id ? 0 : 120),
  };
};

function fakeApp(options: { busyOnce?: string[] } = {}) {
  const busy = new Set(options.busyOnce ?? []);
  return {
    "maps.travelTimes": (params: MapsTravelTimesParams) => {
      const places = params.places;
      const pairs =
        params.pairs === "fromFirst"
          ? places.slice(1).map((to) => [places[0], to])
          : places.flatMap((from) =>
              places.filter((to) => to.id !== from.id).map((to) => [from, to]),
            );
      const asked = { again: false };
      return {
        places: places.map(foundOf),
        times: pairs.map(([from, to]) => {
          const key = `${from.id}>${to.id}`;
          if (busy.delete(key)) {
            asked.again = true;
            return { from: from.id, to: to.id, found: false, reason: "busy" };
          }
          if (!WORLD[from.name] || !WORLD[to.name])
            return {
              from: from.id,
              to: to.id,
              found: false,
              reason: "notFound",
            };
          return {
            from: from.id,
            to: to.id,
            found: true,
            ...secondsBetween(from, to),
          };
        }),
        ...(asked.again ? { retryAfterSeconds: 5 } : {}),
      };
    },
    "maps.route": (params: Maps2RouteParams) => {
      const points = [params.from, ...(params.via ?? []), params.to];
      const legs = points.slice(1).map((to, index) => {
        const from = points[index];
        const { meters, seconds } = secondsBetween(from, to);
        return {
          from: from.id,
          to: to.id,
          meters,
          seconds,
          facts: {
            hasTolls: WORLD[to.name]?.country === "AT",
            hasHighways: true,
            walkMeters: to.name === "Partnachklamm" ? 1700 : 0,
            endGapMeters: 0,
            countries: [
              ...new Set([WORLD[from.name]?.country, WORLD[to.name]?.country]),
            ].filter(Boolean),
          },
        };
      });
      const via = (params.via ?? []).map(foundOf);
      return {
        found: true,
        mode: params.mode,
        from: foundOf(params.from),
        ...(params.via ? { via, legs } : {}),
        to: foundOf(params.to),
        meters: legs.reduce((sum, leg) => sum + leg.meters, 0),
        seconds: legs.reduce((sum, leg) => sum + leg.seconds, 0),
        path: points.map((point) => [
          positionOf(point).latitude,
          positionOf(point).longitude,
        ]),
        facts: {
          hasTolls: legs.some((leg) => leg.facts.hasTolls),
          hasHighways: true,
          walkMeters: legs.reduce((sum, leg) => sum + leg.facts.walkMeters, 0),
          endGapMeters: 0,
          countries: [...new Set(legs.flatMap((leg) => leg.facts.countries))],
        },
        notices: ["Gehen erforderlich"],
        noticesLanguage: "de-DE",
      };
    },
  };
}

const shellWith = (answers: Record<string, unknown>) => {
  const request = installHostShell({ maps: 2 }, shellAnswers(answers));
  return { shell: mapsShell2() as HostShell, request };
};

const PAGE_DATA = {
  defaults: { stayMinutes: 60, maxStops: 4 },
  closures: [
    {
      name: "Test pass road",
      latitude: 47.73,
      longitude: 11.23,
      radiusMeters: 5000,
      closedMonths: [11, 12, 1, 2, 3, 4],
      kind: "passRoad",
    },
  ],
  carFree: [
    {
      name: "Zermatt",
      latitude: 46.02,
      longitude: 7.75,
      radiusMeters: 3000,
      parking: "Täsch",
    },
  ],
  vignettes: ["AT", "CH"],
};

describe("show_route under maps 2", () => {
  it("asks for the stops, keeps the line for the card and gives the model facts", async () => {
    const { shell, request } = shellWith(fakeApp());
    const input = {
      from: { name: "Starnberg" },
      via: [{ name: "Partnachklamm" }],
      to: { name: "Achensee" },
      departAt: "2027-01-15T09:00:00+01:00",
      avoid: ["highways"],
    };
    const answer = await showRoute(
      shell,
      input,
      { toolCallId: "c", messageId: "m", chatId: "x", pageData: PAGE_DATA },
      2,
    );
    expect(request).toHaveBeenCalledWith("maps.route", {
      from: { id: "from", name: "Starnberg" },
      to: { id: "to", name: "Achensee" },
      mode: "driving",
      via: [{ id: "v1", name: "Partnachklamm" }],
      departAt: "2027-01-15T09:00:00+01:00",
      avoid: ["highways"],
    });
    expect(answer.ok).toBe(true);
    if (!answer.ok) return;
    const result = answer.result as Record<string, unknown>;
    expect(JSON.stringify(result)).not.toMatch(
      /latitude|longitude|placeId|path/,
    );
    expect(result).toMatchObject({
      found: true,
      from: { name: "Starnberg", kind: "town", country: "DE" },
      via: [{ id: "v1", name: "Partnachklamm", kind: "nature" }],
      legs: [
        { from: "from", to: "v1", facts: { walkMeters: 1700 } },
        {
          from: "v1",
          to: "to",
          facts: { hasTolls: true, countries: ["DE", "AT"] },
        },
      ],
      notices: ["Gehen erforderlich"],
      noticesLanguage: "de-DE",
    });
    expect(result.warnings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: "closure",
          name: "Test pass road",
          on: "route",
        }),
        { type: "vignette", countries: ["AT"] },
        { type: "tolls" },
        { type: "walking", place: "Partnachklamm", meters: 1700 },
      ]),
    );
    expect(result.summary).toMatch(
      /^Starnberg to Achensee via Partnachklamm \(driving\): 1 h \d+ min, \d+ km, tolls, through DE, AT\. Warnings: /,
    );
    const view = answer.view as { pins: { id: string }[]; path: unknown[] };
    expect(view.pins.map(({ id }) => id)).toEqual(["from", "v1", "to"]);
    expect(view.path).toHaveLength(3);
    const shown = shownRouteOf(
      { status: "success", result },
      input as never,
      view,
    );
    expect(shown?.via.map(({ name }) => name)).toEqual(["Partnachklamm"]);
    expect(shown?.path).toHaveLength(3);
    expect(shown?.from).toMatchObject({
      latitude: 47.9988,
      longitude: 11.3399,
    });
  });

  it("says which stop made the route fail", async () => {
    const { shell } = shellWith({
      "maps.route": {
        found: false,
        mode: "driving",
        from: { id: "from", found: true, latitude: 1, longitude: 1 },
        via: [{ id: "v1", found: false, reason: "ambiguous" }],
        to: { id: "to", found: true, latitude: 2, longitude: 2 },
        reason: "notFound",
      },
    });
    const answer = await showRoute(
      shell,
      { from: { name: "A" }, via: [{ name: "Weißensee" }], to: { name: "B" } },
      undefined,
      2,
    );
    expect(answer).toMatchObject({
      ok: true,
      result: {
        found: false,
        reason: "notFound",
        summary:
          "No route from A to B via Weißensee: not found; Weißensee (ambiguous).",
      },
    });
  });
});

describe("travel_times", () => {
  it("measures from the origin to each place in whole minutes and kilometres", async () => {
    const { shell, request } = shellWith({
      "maps.travelTimes": {
        places: [
          {
            id: "o",
            found: true,
            latitude: 48,
            longitude: 11.3,
            kind: "town",
            country: "DE",
          },
          {
            id: "p1",
            found: true,
            latitude: 47.46,
            longitude: 10.97,
            kind: "nature",
            country: "DE",
          },
          { id: "p2", found: false, reason: "ambiguous" },
          { id: "p3", found: true, latitude: 47.5, longitude: 11.7 },
        ],
        times: [
          { from: "o", to: "p1", found: true, seconds: 4229, meters: 86_430 },
          { from: "o", to: "p2", found: false, reason: "notFound" },
          { from: "o", to: "p3", found: false, reason: "busy" },
        ],
        retryAfterSeconds: 12,
      },
    });
    const answer = await travelTimesTool(shell, {
      origin: { name: "Starnberg" },
      places: [{ name: "Eibsee" }, { name: "Weißensee" }, { name: "Achensee" }],
    });
    expect(request).toHaveBeenCalledWith("maps.travelTimes", {
      places: [
        { id: "o", name: "Starnberg" },
        { id: "p1", name: "Eibsee" },
        { id: "p2", name: "Weißensee" },
        { id: "p3", name: "Achensee" },
      ],
      pairs: "fromFirst",
      mode: "driving",
    });
    expect(answer).toEqual({
      ok: true,
      result: {
        origin: { name: "Starnberg", found: true, kind: "town", country: "DE" },
        mode: "driving",
        rows: [
          {
            name: "Eibsee",
            found: true,
            minutes: 70,
            km: 86,
            kind: "nature",
            country: "DE",
          },
          { name: "Weißensee", found: false, reason: "ambiguous" },
          { name: "Achensee", found: false, reason: "busy" },
        ],
        summary:
          "From Starnberg (driving): Eibsee 1 h 10 min (86 km). Not measured: Weißensee (ambiguous), Achensee (map busy).",
        retryAfterSeconds: 12,
      },
    });
  });

  it("refuses a list over what one call takes", async () => {
    const { shell, request } = shellWith(fakeApp());
    const answer = await travelTimesTool(shell, {
      origin: { name: "Starnberg" },
      places: Array.from({ length: 25 }, (_, index) => ({ name: `P${index}` })),
    });
    expect(answer).toMatchObject({
      ok: false,
      validationErrors: [{ path: "$.places" }],
    });
    expect(request).not.toHaveBeenCalled();
  });
});

describe("plan_trip", () => {
  const input = {
    origin: { name: "Starnberg" },
    candidates: [
      { name: "Eibsee", rank: 1, stayMinutes: 90 },
      { name: "Partnachklamm", rank: 2 },
      { name: "Schloss Neuschwanstein", rank: 3, stayMinutes: 120 },
      { name: "Hallstatt", rank: 4 },
      { name: "Zermatt", rank: 5 },
      { name: "Nowhere-am-See", rank: 6 },
      { name: "Achensee" },
    ],
    date: "2026-12-26",
  };
  const options = {
    utcOffsetMinutes: () => 60,
    now: () => ({ date: "2026-12-20", minutes: 8 * 60 }),
    timeZone: "Europe/Berlin",
    sleep: vi.fn(() => Promise.resolve()),
  };

  it("plans the day in code: locates once, drops what cannot fit, times the best tours", async () => {
    const { shell, request } = shellWith(fakeApp());
    const answer = await planTrip(
      shell,
      input,
      { toolCallId: "c", messageId: "m", chatId: "x", pageData: PAGE_DATA },
      options,
    );
    expect(answer.ok).toBe(true);
    if (!answer.ok) return;
    const result = answer.result as {
      assumptions: Record<string, unknown>;
      tours: {
        stops: { name: string }[];
        timetable: { event: string; at: string }[];
        drivingMinutes: number;
        backAt: string;
        warnings: { type: string }[];
      }[];
      left: { name: string; reason: string }[];
      summary: string;
    };
    expect(result.assumptions).toMatchObject({
      date: "2026-12-26",
      start: "09:00",
      backByRule: "sunset",
      sunset: "16:27",
      backBy: "16:27",
      timeZone: "Europe/Berlin",
      stayMinutes: 60,
      breakEveryMinutes: 120,
      breakMinutes: 15,
      maxDrivingMinutes: 300,
      maxStops: 4,
    });
    expect(result.left).toEqual(
      expect.arrayContaining([
        { name: "Nowhere-am-See", reason: "notFound" },
        { name: "Zermatt", reason: "tooFar" },
      ]),
    );
    expect(result.tours.length).toBeGreaterThan(0);
    expect(result.tours.length).toBeLessThanOrEqual(3);
    for (const tour of result.tours) {
      expect(tour.timetable[0]).toEqual({
        event: "leave",
        at: "09:00",
        place: "Starnberg",
      });
      expect(tour.timetable.at(-1)).toMatchObject({
        event: "back",
        place: "Starnberg",
      });
      expect(tour.backAt <= "16:27").toBe(true);
      expect(tour.drivingMinutes).toBeLessThanOrEqual(300);
    }
    expect(JSON.stringify(result)).not.toMatch(
      /latitude|longitude|placeId|"path"/,
    );
    expect(result.summary).toMatch(/^Best of \d: Starnberg → .+ → Starnberg, /);

    const methods = request.mock.calls.map(([method, params]) => [
      method,
      (params as { pairs?: string }).pairs,
    ]);
    // One call locates everything, one measures among the chosen, one routes.
    expect(methods).toEqual([
      ["maps.travelTimes", "fromFirst"],
      ["maps.travelTimes", "grid"],
      ["maps.route", undefined],
    ]);
    const grid = request.mock.calls[1][1] as MapsTravelTimesParams;
    expect(
      grid.places.every(
        (place) => place.placeId !== undefined || place.exact === true,
      ),
    ).toBe(true);
    expect(grid.places[0].id).toBe("o");
    const routed = request.mock.calls[2][1] as Maps2RouteParams;
    expect(routed.from.id).toBe("o");
    expect(routed.to.id).toBe("end");
    expect(routed.departAt).toBe("2026-12-26T09:00:00+01:00");

    const view = answer.view as { pins: { id: string }[]; path: unknown[] };
    expect(view.pins[0].id).toBe("o");
    const shown = shownTripOf({ status: "success", result }, view);
    expect(shown?.origin).toBe("Starnberg");
    expect(shown?.stops).toEqual(result.tours[0].stops.map(({ name }) => name));
  });

  it("asks again for pairs the app's share did not cover, after the wait it names", async () => {
    const sleep = vi.fn(() => Promise.resolve());
    const { shell, request } = shellWith(fakeApp({ busyOnce: ["o>c2"] }));
    const answer = await planTrip(shell, input, undefined, {
      ...options,
      sleep,
    });
    expect(answer.ok).toBe(true);
    expect(sleep).toHaveBeenCalledWith(5, undefined);
    const retried = request.mock.calls[1][1] as MapsTravelTimesParams;
    expect(retried.pairs).toBe("fromFirst");
    expect(retried.places.map(({ id }) => id)).toEqual(["o", "c2"]);
  });

  it("measures row by row where the chosen are too many for one grid", async () => {
    const { shell, request } = shellWith(fakeApp());
    const near = [
      "Eibsee",
      "Partnachklamm",
      "Schloss Neuschwanstein",
      "Achensee",
      "Kufstein",
      "Starnberg",
    ];
    await planTrip(
      shell,
      {
        origin: { name: "Starnberg" },
        candidates: near.map((name, index) => ({
          name,
          rank: index + 1,
          stayMinutes: 10,
        })),
        date: "2027-06-21",
        backBy: "22:00",
        maxDrivingMinutes: 900,
      },
      undefined,
      options,
    );
    const pairs = request.mock.calls
      .filter(([method]) => method === "maps.travelTimes")
      .map(([, params]) => (params as MapsTravelTimesParams).pairs);
    expect(pairs[0]).toBe("fromFirst");
    expect(pairs.slice(1).every((kind) => kind === "fromFirst")).toBe(true);
    expect(pairs).toHaveLength(7);
  });

  it("routes a tour with more stops than one route takes in parts", async () => {
    const { shell, request } = shellWith(fakeApp());
    const answer = await planTrip(
      shell,
      {
        origin: { name: "Starnberg" },
        candidates: [
          "Eibsee",
          "Partnachklamm",
          "Schloss Neuschwanstein",
          "Achensee",
          "Kufstein",
          "Starnberg",
        ].map((name, index) => ({ name, rank: index + 1, stayMinutes: 5 })),
        date: "2027-06-21",
        backBy: "23:00",
        maxDrivingMinutes: 900,
        maxStops: 6,
      },
      undefined,
      options,
    );
    const routes = request.mock.calls.filter(
      ([method]) => method === "maps.route",
    );
    expect(routes).toHaveLength(2);
    expect((routes[0][1] as Maps2RouteParams).via).toHaveLength(5);
    expect(answer.ok && (answer.view as { path: unknown[] }).path.length).toBe(
      8,
    );
  });

  it("tells the model when the start is not found", async () => {
    const { shell } = shellWith(fakeApp());
    const answer = await planTrip(
      shell,
      { ...input, origin: { name: "Atlantis" } },
      undefined,
      options,
    );
    expect(answer).toMatchObject({ ok: false });
    expect(answer.ok || answer.error).toMatch(
      /^The start Atlantis was not found on the map/,
    );
  });

  it("says when no tour fits", async () => {
    const { shell } = shellWith(fakeApp());
    const answer = await planTrip(
      shell,
      { ...input, backBy: "09:30" },
      undefined,
      options,
    );
    expect(answer).toMatchObject({ ok: true, result: { tours: [] } });
    expect(answer.ok && (answer.result as { summary: string }).summary).toMatch(
      /^No tour fits from Starnberg on 2026-12-26 in 1 day\(s\) between 09:00 and 09:30/,
    );
  });
});

describe("plan_trip's day", () => {
  it("plans tomorrow when no date is given and the day has started", () => {
    expect(nextDay("2026-12-31")).toBe("2027-01-01");
    expect(nextDay("2028-02-28")).toBe("2028-02-29");
  });
});
