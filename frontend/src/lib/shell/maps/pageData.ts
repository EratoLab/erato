/**
 * The maps tools' page data, which a configuration package keeps
 * (`[client_tools.tools.<id>] page_data`): trip defaults, roads that close
 * in winter, car-free places and the countries that sell a vignette. Read
 * leniently: an entry that does not read is left out, and without page data
 * the code's defaults apply and nothing is checked.
 */

export interface TripDefaults {
  stayMinutes: number;
  breakEveryMinutes: number;
  breakMinutes: number;
  maxDrivingMinutes: number;
  maxStops: number;
  /** A leg with more walking inside it than this is said. */
  walkWarnMeters: number;
  /** A route that ends further than this from its place is said. */
  endGapWarnMeters: number;
}

export interface Closure {
  name: string;
  latitude: number;
  longitude: number;
  radiusMeters: number;
  /** 1–12. */
  closedMonths: number[];
  kind?: string;
}

export interface CarFree {
  name: string;
  latitude: number;
  longitude: number;
  radiusMeters: number;
  parking?: string;
}

export interface MapsPageData {
  defaults: TripDefaults;
  closures: Closure[];
  carFree: CarFree[];
  vignettes: string[];
}

export const TRIP_DEFAULTS: TripDefaults = {
  stayMinutes: 60,
  breakEveryMinutes: 120,
  breakMinutes: 15,
  maxDrivingMinutes: 300,
  maxStops: 4,
  walkWarnMeters: 300,
  endGapWarnMeters: 1000,
};

const DEFAULT_LIMITS: Record<keyof TripDefaults, [number, number]> = {
  stayMinutes: [0, 600],
  breakEveryMinutes: [30, 600],
  breakMinutes: [0, 120],
  maxDrivingMinutes: [30, 900],
  maxStops: [1, 6],
  walkWarnMeters: [0, 100_000],
  endGapWarnMeters: [0, 100_000],
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const text = (value: unknown, max = 200) =>
  typeof value === "string" && value.trim() && value.length <= max
    ? value.trim()
    : undefined;

const number = (value: unknown, min: number, max: number) =>
  typeof value === "number" &&
  Number.isFinite(value) &&
  value >= min &&
  value <= max
    ? value
    : undefined;

function positionOf(value: Record<string, unknown>) {
  const latitude = number(value.latitude, -90, 90);
  const longitude = number(value.longitude, -180, 180);
  const radiusMeters = number(value.radiusMeters, 1, 100_000);
  const name = text(value.name);
  return latitude !== undefined &&
    longitude !== undefined &&
    radiusMeters !== undefined &&
    name
    ? { name, latitude, longitude, radiusMeters }
    : undefined;
}

const list = (value: unknown) => (Array.isArray(value) ? value : []);

export function mapsPageDataOf(value: unknown): MapsPageData {
  const data = isRecord(value) ? value : {};
  const given = isRecord(data.defaults) ? data.defaults : {};
  const defaults = { ...TRIP_DEFAULTS };
  for (const key of Object.keys(DEFAULT_LIMITS) as (keyof TripDefaults)[]) {
    const [min, max] = DEFAULT_LIMITS[key];
    const read = number(given[key], min, max);
    if (read !== undefined) defaults[key] = Math.round(read);
  }
  const closures = list(data.closures).flatMap((entry): Closure[] => {
    if (!isRecord(entry)) return [];
    const at = positionOf(entry);
    const months = list(entry.closedMonths).filter(
      (month): month is number =>
        Number.isInteger(month) &&
        (month as number) >= 1 &&
        (month as number) <= 12,
    );
    const kind = text(entry.kind, 40);
    return at && months.length > 0
      ? [
          {
            ...at,
            closedMonths: [...new Set(months)],
            ...(kind ? { kind } : {}),
          },
        ]
      : [];
  });
  const carFree = list(data.carFree).flatMap((entry): CarFree[] => {
    if (!isRecord(entry)) return [];
    const at = positionOf(entry);
    const parking = text(entry.parking);
    return at ? [{ ...at, ...(parking ? { parking } : {}) }] : [];
  });
  const vignettes = list(data.vignettes).filter(
    (code): code is string =>
      typeof code === "string" && /^[A-Z]{2}$/.test(code),
  );
  return { defaults, closures, carFree, vignettes: [...new Set(vignettes)] };
}
