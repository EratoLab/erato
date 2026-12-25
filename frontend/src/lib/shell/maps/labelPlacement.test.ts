import { describe, expect, it } from "vitest";

import { pinAt, placeLabels } from "./labelPlacement";

const size = { width: 80, height: 24 };
const layout = {
  width: 360,
  height: 220,
  reserved: [],
  shortWidth: 50,
};

const overlaps = (
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number },
) =>
  a.x < b.x + b.width &&
  b.x < a.x + a.width &&
  a.y < b.y + b.height &&
  b.y < a.y + a.height;

describe("placeLabels", () => {
  it("puts a label above its pin first", () => {
    const spots = placeLabels({
      ...layout,
      pins: [{ id: "a", x: 180, y: 110 }],
      sizes: new Map([["a", size]]),
    });
    expect(spots.a).toEqual({ x: 140, y: 78, short: false });
  });

  it("keeps clear of a reserved box", () => {
    const reserved = { x: 120, y: 60, width: 120, height: 44 };
    const spots = placeLabels({
      ...layout,
      reserved: [reserved],
      pins: [{ id: "a", x: 180, y: 110 }],
      sizes: new Map([["a", size]]),
    });
    expect(spots.a).not.toBeNull();
    expect(overlaps({ ...spots.a!, ...size }, reserved)).toBe(false);
  });

  it("never lets two labels overlap", () => {
    const pins = Array.from({ length: 6 }, (_, index) => ({
      id: `p${index}`,
      x: 150 + index * 6,
      y: 100 + index * 4,
    }));
    const spots = placeLabels({
      ...layout,
      pins,
      sizes: new Map(pins.map(({ id }) => [id, size])),
    });
    const boxes = Object.values(spots).flatMap((spot) =>
      spot ? [{ ...spot, ...size, width: spot.short ? 50 : 80 }] : [],
    );
    boxes.forEach((box, index) => {
      boxes.slice(index + 1).forEach((other) => {
        expect(overlaps(box, other)).toBe(false);
      });
    });
  });

  it("cuts a label short, then leaves it out, where there is no room", () => {
    const narrow = { ...layout, width: 120, height: 70 };
    const spots = placeLabels({
      ...narrow,
      pins: [{ id: "a", x: 60, y: 30 }],
      sizes: new Map([["a", { width: 110, height: 20 }]]),
    });
    expect(spots.a?.short).toBe(true);
    const none = placeLabels({
      ...narrow,
      reserved: [{ x: 0, y: 0, width: 120, height: 70 }],
      pins: [{ id: "a", x: 60, y: 30 }],
      sizes: new Map([["a", { width: 110, height: 20 }]]),
    });
    expect(none.a).toBeNull();
  });

  it("stays inside the map at its edge", () => {
    const spots = placeLabels({
      ...layout,
      pins: [{ id: "a", x: 4, y: 200 }],
      sizes: new Map([["a", size]]),
    });
    expect(spots.a!.x).toBeGreaterThanOrEqual(6);
    expect(spots.a!.y + size.height).toBeLessThanOrEqual(214);
  });
});

describe("pinAt", () => {
  const pins = [
    { id: "a", x: 50, y: 50 },
    { id: "b", x: 200, y: 100 },
  ];
  it("finds a pin by its label or its point", () => {
    const labels = {
      a: { x: 10, y: 10, width: 80, height: 24, short: false },
      b: null,
    };
    expect(pinAt(20, 20, pins, labels)).toBe("a");
    expect(pinAt(205, 95, pins, labels)).toBe("b");
    expect(pinAt(300, 200, pins, labels)).toBeUndefined();
  });
});
