import { describe, expect, it } from "vitest";

import { sunsetUtc } from "./sunset";

/** Local clock time of a sunset, from minutes after midnight UTC. */
const local = (
  date: string,
  latitude: number,
  longitude: number,
  offsetHours: number,
) => {
  const sunset = sunsetUtc(date, latitude, longitude);
  if (!("minutes" in sunset)) return sunset.none;
  return sunset.minutes + offsetHours * 60;
};

const at = (time: string) => {
  const [hours, minutes] = time.split(":").map(Number);
  return hours * 60 + minutes;
};

describe("sunsetUtc", () => {
  // Published sunset times (to the minute) for these dates and places.
  it.each([
    ["Munich, summer solstice", "2024-06-21", 48.1374, 11.5755, 2, "21:17"],
    ["Munich, winter solstice", "2024-12-21", 48.1374, 11.5755, 1, "16:22"],
    ["London, summer solstice", "2024-06-21", 51.5074, -0.1278, 1, "21:21"],
    ["London, winter solstice", "2024-12-21", 51.5074, -0.1278, 0, "15:53"],
    ["New York, winter solstice", "2024-12-21", 40.7128, -74.006, -5, "16:32"],
    ["Sydney, summer solstice", "2024-12-21", -33.8688, 151.2093, 11, "20:05"],
  ])("%s", (_place, date, latitude, longitude, offset, published) => {
    const minutes = local(date, latitude, longitude, offset);
    expect(typeof minutes).toBe("number");
    expect(Math.abs((minutes as number) - at(published))).toBeLessThanOrEqual(
      1.5,
    );
  });

  it("finds no sunset beyond the polar circle at the solstices", () => {
    expect(sunsetUtc("2024-12-21", 69.6492, 18.9553)).toEqual({
      none: "polarNight",
    });
    expect(sunsetUtc("2024-06-21", 69.6492, 18.9553)).toEqual({
      none: "polarDay",
    });
  });
});
