/* eslint-disable lingui/no-unlocalized-strings -- result codes, never shown */
/**
 * Sunset by NOAA's solar calculator (the general solar position formulas of
 * its spreadsheet), to about a minute between the polar circles. Times are
 * minutes after midnight UTC of the given date.
 */

export type Sunset = { minutes: number } | { none: "polarDay" | "polarNight" };

const radians = (degrees: number) => (degrees * Math.PI) / 180;
const degrees = (value: number) => (value * 180) / Math.PI;

/** The Julian day at 0 h UTC of a Gregorian date. */
function julianDay(year: number, month: number, day: number): number {
  const a = Math.floor((14 - month) / 12);
  const y = year + 4800 - a;
  const m = month + 12 * a - 3;
  return (
    day +
    Math.floor((153 * m + 2) / 5) +
    365 * y +
    Math.floor(y / 4) -
    Math.floor(y / 100) +
    Math.floor(y / 400) -
    32045 -
    0.5
  );
}

/** The sun's declination (degrees) and the equation of time (minutes). */
function solarPosition(julian: number) {
  const t = (julian - 2451545) / 36525;
  const meanLongitude = (280.46646 + t * (36000.76983 + t * 0.0003032)) % 360;
  const meanAnomaly = 357.52911 + t * (35999.05029 - 0.0001537 * t);
  const eccentricity = 0.016708634 - t * (0.000042037 + 0.0000001267 * t);
  const center =
    Math.sin(radians(meanAnomaly)) *
      (1.914602 - t * (0.004817 + 0.000014 * t)) +
    Math.sin(radians(2 * meanAnomaly)) * (0.019993 - 0.000101 * t) +
    Math.sin(radians(3 * meanAnomaly)) * 0.000289;
  const omega = 125.04 - 1934.136 * t;
  const apparentLongitude =
    meanLongitude + center - 0.00569 - 0.00478 * Math.sin(radians(omega));
  const meanObliquity =
    23 +
    (26 + (21.448 - t * (46.815 + t * (0.00059 - t * 0.001813))) / 60) / 60;
  const obliquity = meanObliquity + 0.00256 * Math.cos(radians(omega));
  const declination = degrees(
    Math.asin(
      Math.sin(radians(obliquity)) * Math.sin(radians(apparentLongitude)),
    ),
  );
  const y = Math.tan(radians(obliquity / 2)) ** 2;
  const l0 = radians(meanLongitude);
  const m = radians(meanAnomaly);
  const equationOfTime =
    4 *
    degrees(
      y * Math.sin(2 * l0) -
        2 * eccentricity * Math.sin(m) +
        4 * eccentricity * y * Math.sin(m) * Math.cos(2 * l0) -
        0.5 * y * y * Math.sin(4 * l0) -
        1.25 * eccentricity * eccentricity * Math.sin(2 * m),
    );
  return { declination, equationOfTime };
}

/** Sunset on `date` (YYYY-MM-DD) at a position, as the sun's upper rim sets with refraction. */
export function sunsetUtc(
  date: string,
  latitude: number,
  longitude: number,
): Sunset {
  const [year, month, day] = date.split("-").map(Number);
  const midnight = julianDay(year, month, day);
  let minutes = 720 - 4 * longitude;
  // Once at local noon, once more at the sunset that gives.
  for (let pass = 0; pass < 2; pass += 1) {
    const { declination, equationOfTime } = solarPosition(
      midnight + minutes / 1440,
    );
    const cosHourAngle =
      Math.cos(radians(90.833)) /
        (Math.cos(radians(latitude)) * Math.cos(radians(declination))) -
      Math.tan(radians(latitude)) * Math.tan(radians(declination));
    if (cosHourAngle > 1) return { none: "polarNight" };
    if (cosHourAngle < -1) return { none: "polarDay" };
    minutes =
      720 -
      4 * longitude -
      equationOfTime +
      4 * degrees(Math.acos(cosHourAngle));
  }
  return { minutes };
}
