import { describe, expect, it } from "vitest";

import { bestTours, keepsRules, timetableOf } from "./tripPlanner";

import type { LegOf, TripRules } from "./tripPlanner";

const rules = (overrides: Partial<TripRules> = {}): TripRules => ({
  startMinutes: 9 * 60,
  backByMinutes: 17 * 60,
  maxDrivingMinutes: 300,
  breakEveryMinutes: 120,
  breakMinutes: 15,
  maxStops: 4,
  ...overrides,
});

/** Legs from a table of minutes, `rows[from][to]`; km as minutes. */
const legsOf =
  (rows: (number | null)[][]): LegOf =>
  (from, to) => {
    const minutes = rows.at(from)?.at(to);
    return minutes === null || minutes === undefined
      ? undefined
      : { minutes, meters: minutes * 1000 };
  };

const stop = (place: number, stayMinutes = 60) => ({ place, stayMinutes });

describe("timetableOf", () => {
  it("leaves, stays and comes back on the minute", () => {
    const tour = timetableOf(
      [stop(1, 90)],
      0,
      0,
      legsOf([
        [0, 70],
        [59, 0],
      ]),
      rules(),
    );
    expect(tour).toEqual({
      stops: [1],
      timetable: [
        { event: "leave", at: 540, place: 0 },
        { event: "stop", at: 610, until: 700, place: 1 },
        { event: "back", at: 759, place: 0 },
      ],
      drivingMinutes: 129,
      meters: 129_000,
      backAt: 759,
    });
  });

  it("breaks inside a leg once the driving since the last rest reaches the limit", () => {
    const tour = timetableOf(
      [stop(1)],
      0,
      0,
      legsOf([
        [0, 150],
        [150, 0],
      ]),
      rules(),
    );
    expect(tour?.timetable).toEqual([
      { event: "leave", at: 540, place: 0 },
      { event: "break", at: 660, until: 675 },
      { event: "stop", at: 705, until: 765, place: 1 },
      { event: "break", at: 885, until: 900 },
      { event: "back", at: 930, place: 0 },
    ]);
    expect(tour?.drivingMinutes).toBe(300);
  });

  it("breaks twice on a long leg and not when the leg ends right at the limit", () => {
    const long = timetableOf(
      [stop(1)],
      0,
      0,
      legsOf([
        [0, 250],
        [120, 0],
      ]),
      rules({ backByMinutes: 24 * 60 }),
    );
    expect(long?.timetable.filter(({ event }) => event === "break")).toEqual([
      { event: "break", at: 660, until: 675 },
      { event: "break", at: 795, until: 810 },
    ]);
    expect(long?.timetable.at(-1)).toEqual({
      event: "back",
      at: 1000,
      place: 0,
    });
  });

  it("counts driving across stops shorter than a break", () => {
    const tour = timetableOf(
      [stop(1, 10), stop(2, 60)],
      0,
      0,
      legsOf([
        [0, 100, null],
        [null, 0, 40],
        [60, null, 0],
      ]),
      rules(),
    );
    // 100 min, a 10 min stop that is no rest, then 20 of the 40 min leg.
    expect(tour?.timetable).toEqual([
      { event: "leave", at: 540, place: 0 },
      { event: "stop", at: 640, until: 650, place: 1 },
      { event: "break", at: 670, until: 685 },
      { event: "stop", at: 705, until: 765, place: 2 },
      { event: "back", at: 825, place: 0 },
    ]);
  });

  it("takes no breaks without a break rule (transit)", () => {
    const tour = timetableOf(
      [stop(1)],
      0,
      0,
      legsOf([
        [0, 200],
        [200, 0],
      ]),
      rules({ breakEveryMinutes: null, backByMinutes: 24 * 60 }),
    );
    expect(tour?.timetable.some(({ event }) => event === "break")).toBe(false);
  });

  it("returns to another place than it left", () => {
    const tour = timetableOf(
      [stop(1)],
      0,
      2,
      legsOf([
        [0, 30, null],
        [null, 0, 45],
        [null, null, 0],
      ]),
      rules(),
    );
    expect(tour?.timetable.at(-1)).toEqual({
      event: "back",
      at: 675,
      place: 2,
    });
  });

  it("has no timetable when a leg was not measured", () => {
    expect(
      timetableOf(
        [stop(1)],
        0,
        0,
        legsOf([
          [0, 30],
          [null, 0],
        ]),
        rules(),
      ),
    ).toBeNull();
  });

  it("says when a tour breaks the daily limit or comes back too late", () => {
    const legs = legsOf([
      [0, 160],
      [160, 0],
    ]);
    const tour = timetableOf([stop(1)], 0, 0, legs, rules());
    expect(tour && keepsRules(tour, rules())).toBe(false);
    expect(tour && keepsRules(tour, rules({ maxDrivingMinutes: 320 }))).toBe(
      true,
    );
    expect(
      tour &&
        keepsRules(tour, rules({ maxDrivingMinutes: 320, backByMinutes: 900 })),
    ).toBe(false);
  });
});

describe("bestTours", () => {
  // 0 home; 1–3 stops. Asymmetric like real roads.
  const legs = legsOf([
    [0, 70, 79, 45],
    [59, 0, 40, 20],
    [80, 45, 0, 50],
    [50, 25, 55, 0],
  ]);

  it("finds the order with the least driving for the same stops", () => {
    const [best] = bestTours(
      [stop(1), stop(2), stop(3)],
      0,
      0,
      legs,
      rules({ backByMinutes: 24 * 60 }),
    );
    // Every order of 1, 2, 3 by hand: 0-3-1-2-0 drives 45+25+40+80 = 190,
    // the least of the six (the next is 0-2-1-3-0 with 194).
    expect(best.stops).toEqual([3, 1, 2]);
    expect(best.drivingMinutes).toBe(190);
  });

  it("prefers more stops of better rank to less driving", () => {
    const tours = bestTours(
      [stop(1), stop(2), stop(3)],
      0,
      0,
      legs,
      rules({ backByMinutes: 24 * 60 }),
    );
    expect(tours.map(({ stops }) => [...stops].sort())).toEqual([
      [1, 2, 3],
      [1, 2],
      [1, 3],
    ]);
  });

  it("weighs a better rank against an extra stop of worse rank", () => {
    // With two stops at most: {1,2} scores 3+2, {1,3} 3+1, and {2,3} 2+1
    // ties {1} alone, which drives less.
    const tours = bestTours(
      [stop(1), stop(2), stop(3)],
      0,
      0,
      legs,
      rules({ backByMinutes: 24 * 60, maxStops: 2 }),
    );
    expect(tours.map(({ stops }) => [...stops].sort())).toEqual([
      [1, 2],
      [1, 3],
      [1],
    ]);
  });

  it("drops what breaks the daily limit, however well ranked", () => {
    const tours = bestTours(
      [stop(1), stop(2), stop(3)],
      0,
      0,
      legs,
      rules({ backByMinutes: 24 * 60, maxDrivingMinutes: 150 }),
    );
    expect(tours.every(({ drivingMinutes }) => drivingMinutes <= 150)).toBe(
      true,
    );
    expect(tours[0].stops).toEqual([3, 1]);
    expect(tours[0].drivingMinutes).toBe(129);
  });

  it("comes back by the latest return, stays and breaks included", () => {
    const strict = rules({ backByMinutes: 9 * 60 + 200 });
    const tours = bestTours([stop(1), stop(2), stop(3)], 0, 0, legs, strict);
    expect(tours.length).toBeGreaterThan(0);
    for (const tour of tours) {
      expect(tour.backAt).toBeLessThanOrEqual(strict.backByMinutes);
      expect(keepsRules(tour, strict)).toBe(true);
    }
  });

  it("returns nothing when no stop fits", () => {
    expect(
      bestTours([stop(1)], 0, 0, legs, rules({ backByMinutes: 9 * 60 + 60 })),
    ).toEqual([]);
  });

  it("skips legs that were not measured", () => {
    const partial = legsOf([
      [0, 30, 30],
      [30, 0, null],
      [30, null, 0],
    ]);
    const tours = bestTours([stop(1), stop(2)], 0, 0, partial, rules());
    expect(tours.map(({ stops }) => stops)).toEqual([[1], [2]]);
  });

  it("keeps to the most stops allowed and tries every order of six", () => {
    const six = Array.from({ length: 7 }, (_, from) =>
      Array.from({ length: 7 }, (_, to) =>
        from === to ? 0 : 10 + ((from * 7 + to * 3) % 11),
      ),
    );
    const ranked = [1, 2, 3, 4, 5, 6].map((place) => stop(place, 10));
    const all = bestTours(
      ranked,
      0,
      0,
      legsOf(six),
      rules({ maxStops: 6, backByMinutes: 24 * 60, maxDrivingMinutes: 900 }),
    );
    expect([...all[0].stops].sort()).toEqual([1, 2, 3, 4, 5, 6]);
    const brute = permutations([1, 2, 3, 4, 5, 6])
      .map((order) =>
        timetableOf(
          order.map((place) => stop(place, 10)),
          0,
          0,
          legsOf(six),
          rules({ maxStops: 6, backByMinutes: 24 * 60 }),
        ),
      )
      .map((tour) => tour?.drivingMinutes ?? Infinity);
    expect(all[0].drivingMinutes).toBe(Math.min(...brute));
    const four = bestTours(ranked, 0, 0, legsOf(six), rules());
    expect(four[0].stops).toHaveLength(4);
  });
});

function permutations(items: number[]): number[][] {
  if (items.length <= 1) return [items];
  return items.flatMap((item, index) =>
    permutations([...items.slice(0, index), ...items.slice(index + 1)]).map(
      (rest) => [item, ...rest],
    ),
  );
}

describe("trips of more days", () => {
  // 0 home; 1 and 2 four hours out, close to each other; 3 near home.
  const far = legsOf([
    [0, 240, 250, 30],
    [240, 0, 20, 230],
    [250, 20, 0, 240],
    [30, 230, 240, 0],
  ]);
  const ranked = [stop(1), stop(2), stop(3)];

  it("finds no far tour in one day and sleeps at a stop on two", () => {
    const one = bestTours(ranked, 0, 0, far, rules({ backByMinutes: 16 * 60 }));
    expect(one.map(({ stops }) => stops)).toEqual([[3]]);
    const two = bestTours(
      ranked,
      0,
      0,
      far,
      rules({ backByMinutes: 16 * 60, days: 2 }),
    );
    expect(two[0].stops).toEqual(expect.arrayContaining([1, 2]));
    expect(two[0].nights).toHaveLength(1);
    expect(two[0].drivingByDay).toHaveLength(2);
    expect(two[0].drivingByDay?.every((minutes) => minutes <= 300)).toBe(
      true,
    );
    const nightAt = two[0].timetable.findIndex(
      ({ event }) => event === "night",
    );
    expect(two[0].timetable[nightAt + 1]).toMatchObject({
      event: "leave",
      at: 9 * 60,
      day: 2,
    });
    expect(two[0].timetable.at(-1)).toMatchObject({ event: "back", day: 2 });
    expect(keepsRules(two[0], rules({ backByMinutes: 16 * 60, days: 2 }))).toBe(
      true,
    );
  });

  it("numbers no days on a trip of one day", () => {
    const [tour] = bestTours(ranked, 0, 0, far, rules());
    expect(tour.timetable.every((entry) => entry.day === undefined)).toBe(true);
    expect(tour.nights).toBeUndefined();
  });

  it("sleeps where the plan says", () => {
    const [tour] = bestTours(
      [stop(3), { ...stop(1), overnight: true }, stop(2)],
      0,
      0,
      far,
      rules({ backByMinutes: 20 * 60, days: 2, maxDrivingMinutes: 600 }),
      3,
      true,
    );
    expect(tour.stops).toEqual([3, 1, 2]);
    expect(tour.nights).toEqual([1]);
  });

  it("keeps a given order and only picks where to sleep", () => {
    const tours = bestTours(
      [stop(2), stop(1)],
      0,
      0,
      far,
      rules({ backByMinutes: 16 * 60, days: 2 }),
      3,
      true,
    );
    expect(tours).toHaveLength(1);
    expect(tours[0].stops).toEqual([2, 1]);
  });

  it("times a given order that breaks the rules, so the model can say where", () => {
    const tour = timetableOf(
      [stop(1), stop(2)],
      0,
      0,
      far,
      rules({ backByMinutes: 16 * 60 }),
    );
    expect(tour).not.toBeNull();
    expect(keepsRules(tour as NonNullable<typeof tour>, rules())).toBe(false);
  });

  it("sleeps when going on would break the day, timing a given order", () => {
    const tour = timetableOf(
      [stop(1), stop(2)],
      0,
      0,
      far,
      rules({ backByMinutes: 16 * 60, days: 2 }),
    );
    expect(tour?.nights).toHaveLength(1);
  });
});
