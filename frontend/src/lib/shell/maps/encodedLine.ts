import { MAPS_MAX_PATH_POINTS } from "@/lib/shell/contract/maps";

import type { MapsPath } from "@/lib/shell/contract/maps";

/**
 * A route's line as the stored output keeps it: the encoded polyline format
 * at five decimals (about a metre), a third or less of the JSON array's
 * length. The model reads the stored output in its turn and has no use for
 * the points.
 */

const PRECISION = 1e5;
/** Twelve characters a point at most (two numbers), for 200 points. */
const MAX_CHARS = MAPS_MAX_PATH_POINTS * 12;
const CHARS = /^[?-~]+$/;

function encodeNumber(value: number): string {
  let rest = value < 0 ? ~(value << 1) : value << 1;
  let text = "";
  while (rest >= 0x20) {
    text += String.fromCharCode((0x20 | (rest & 0x1f)) + 63);
    rest >>= 5;
  }
  return text + String.fromCharCode(rest + 63);
}

export function encodeLine(path: MapsPath): string {
  let latitude = 0;
  let longitude = 0;
  return path
    .map(([lat, lon]) => {
      const nextLatitude = Math.round(lat * PRECISION);
      const nextLongitude = Math.round(lon * PRECISION);
      const text =
        encodeNumber(nextLatitude - latitude) +
        encodeNumber(nextLongitude - longitude);
      latitude = nextLatitude;
      longitude = nextLongitude;
      return text;
    })
    .join("");
}

/** The line's 2 to 200 points, or undefined for anything else. */
export function decodeLine(value: unknown): MapsPath | undefined {
  if (
    typeof value !== "string" ||
    value.length > MAX_CHARS ||
    !CHARS.test(value)
  )
    return undefined;
  const path: MapsPath = [];
  let index = 0;
  const next = (): number | undefined => {
    let result = 0;
    let shift = 0;
    for (;;) {
      if (index >= value.length || shift > 30) return undefined;
      const byte = value.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
      if (byte < 0x20) break;
    }
    return result & 1 ? ~(result >> 1) : result >> 1;
  };
  let latitude = 0;
  let longitude = 0;
  while (index < value.length) {
    const dLatitude = next();
    const dLongitude = next();
    if (dLatitude === undefined || dLongitude === undefined) return undefined;
    latitude += dLatitude;
    longitude += dLongitude;
    const point: [number, number] = [
      latitude / PRECISION,
      longitude / PRECISION,
    ];
    if (Math.abs(point[0]) > 90 || Math.abs(point[1]) > 180) return undefined;
    path.push(point);
    if (path.length > MAPS_MAX_PATH_POINTS) return undefined;
  }
  return path.length >= 2 ? path : undefined;
}
