import { describe, expect, it } from "vitest";

import { decodeLine, encodeLine } from "./encodedLine";

describe("a route's encoded line", () => {
  it("matches the format's own example", () => {
    const path: [number, number][] = [
      [38.5, -120.2],
      [40.7, -120.95],
      [43.252, -126.453],
    ];
    expect(encodeLine(path)).toBe("_p~iF~ps|U_ulLnnqC_mqNvxq`@");
    expect(decodeLine("_p~iF~ps|U_ulLnnqC_mqNvxq`@")).toEqual(path);
  });

  it("keeps 200 points within a third of their JSON", () => {
    const metre = (degrees: number) => Math.round(degrees * 1e5) / 1e5;
    const path = Array.from(
      { length: 200 },
      (_, index) =>
        [metre(47.5 + index * 0.00731), metre(11.1 + index * 0.01287)] as [
          number,
          number,
        ],
    );
    const line = encodeLine(path);
    expect(decodeLine(line)).toEqual(path);
    expect(line.length).toBeLessThan(JSON.stringify(path).length / 3);
  });

  it.each<[string, unknown]>([
    ["not text", 42],
    ["one point", encodeLine([[1, 2]])],
    ["a cut-off number", "_p~iF~ps|U_"],
    ["characters outside the format", "abc def"],
    ["201 points", encodeLine(Array.from({ length: 201 }, () => [1, 1]))],
  ])("reads nothing from %s", (_name, value) => {
    expect(decodeLine(value)).toBeUndefined();
  });
});
