import { t } from "@lingui/core/macro";

import { MAPS_LABEL_MAX, MAPS_TITLE_MAX } from "@/lib/shell/contract/maps";

import type {
  ShownPlace,
  ShownRoute,
  ShownTrip,
  TripEntry,
} from "./storedOutput";
import type { MapsMode, MapsShowLabels } from "@/lib/shell/contract/maps";

const clip = (text: string, max: number) => {
  const characters = Array.from(text);
  return characters.length <= max
    ? text
    : `${characters.slice(0, max - 1).join("")}…`;
};

/** The full-screen map's own texts, in the page's language. */
export const showLabels = (): MapsShowLabels => {
  const labels = {
    close: t({ id: "maps.show.close", message: "Close" }),
    ask: t({ id: "maps.show.ask", message: "Ask in chat" }),
    directions: t({ id: "maps.show.directions", message: "Directions" }),
    openInMaps: t({ id: "maps.show.openInMaps", message: "Open in maps app" }),
  };
  return {
    close: clip(labels.close, MAPS_LABEL_MAX),
    ask: clip(labels.ask, MAPS_LABEL_MAX),
    directions: clip(labels.directions, MAPS_LABEL_MAX),
    openInMaps: clip(labels.openInMaps, MAPS_LABEL_MAX),
  };
};

export const placesTitle = (title: string | undefined) =>
  clip(
    title ?? t({ id: "maps.title.places", message: "Places" }),
    MAPS_TITLE_MAX,
  );

export const routeTitle = (route: ShownRoute) => {
  const from = route.from.name;
  const to = route.to.name;
  return t({ id: "maps.title.route", message: `${from} to ${to}` });
};

export const nameList = (locale: string, names: readonly string[]) =>
  new Intl.ListFormat(locale, { type: "conjunction" }).format(names);

export const modeLabel = (mode: MapsMode) =>
  ({
    driving: t({ id: "maps.mode.driving", message: "By car" }),
    walking: t({ id: "maps.mode.walking", message: "On foot" }),
    transit: t({ id: "maps.mode.transit", message: "By public transport" }),
  })[mode];

/** "1 hr 5 min", in the locale's own words; at least a minute. */
export function durationText(locale: string, seconds: number): string {
  const minutes = Math.max(1, Math.round(seconds / 60));
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  const unit = (value: number, name: "hour" | "minute") =>
    new Intl.NumberFormat(locale, {
      style: "unit",
      unit: name,
      unitDisplay: "short",
    }).format(value);
  const parts = [
    ...(hours > 0 ? [unit(hours, "hour")] : []),
    ...(rest > 0 || hours === 0 ? [unit(rest, "minute")] : []),
  ];
  return new Intl.ListFormat(locale, { type: "unit", style: "narrow" }).format(
    parts,
  );
}

/** "850 m", "12.4 km", "120 km". */
export function distanceText(locale: string, meters: number): string {
  const kilometers = meters >= 1000;
  return new Intl.NumberFormat(locale, {
    style: "unit",
    unit: kilometers ? "kilometer" : "meter",
    unitDisplay: "short",
    maximumFractionDigits: kilometers && meters < 10_000 ? 1 : 0,
  }).format(kilometers ? meters / 1000 : meters);
}

/** A found route's time and length, as its badge shows them. */
export function routeMeasures(
  locale: string,
  route: ShownRoute,
): string | undefined {
  if (!route.found) return undefined;
  const duration =
    route.seconds !== undefined
      ? durationText(locale, route.seconds)
      : undefined;
  const distance =
    route.meters !== undefined ? distanceText(locale, route.meters) : undefined;
  if (duration && distance)
    return t({
      id: "maps.route.measures",
      message: `${duration} · ${distance}`,
    });
  return duration ?? distance;
}

export const ratingText = (locale: string, rating: number) =>
  new Intl.NumberFormat(locale, {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  }).format(rating);

/** The lines under a card naming places it could not pin, by why. */
export function placeStatusLines(
  locale: string,
  places: readonly ShownPlace[],
): string[] {
  const named = (keep: (place: ShownPlace) => boolean) => {
    const names = places.filter(keep).map(({ name }) => name);
    return names.length > 0 ? nameList(locale, names) : undefined;
  };
  const unpinned = (place: ShownPlace) =>
    !place.found || place.latitude === undefined;
  const why = (reason: ShownPlace["reason"]) => (place: ShownPlace) =>
    unpinned(place) && place.reason === reason;
  const atAddress = named(
    (place) => !unpinned(place) && place.precision === "address",
  );
  const notFound = named(
    (place) =>
      unpinned(place) &&
      (place.reason === undefined || place.reason === "notFound"),
  );
  const ambiguous = named(why("ambiguous"));
  const busy = named(why("busy"));
  const offline = named(why("offline"));
  const timeout = named(why("timeout"));
  return [
    atAddress &&
      t({
        id: "maps.status.atAddress",
        message: `Shown at their address: ${atAddress}`,
      }),
    notFound &&
      t({
        id: "maps.status.notFound",
        message: `Not found on the map: ${notFound}`,
      }),
    ambiguous &&
      t({
        id: "maps.status.ambiguous",
        message: `Several places match: ${ambiguous}`,
      }),
    busy &&
      t({
        id: "maps.status.busy",
        message: `Not looked up, the map was busy: ${busy}`,
      }),
    offline &&
      t({
        id: "maps.status.offline",
        message: `Not looked up, the device was offline: ${offline}`,
      }),
    timeout &&
      t({
        id: "maps.status.timeout",
        message: `Not looked up in time: ${timeout}`,
      }),
  ].filter((line): line is string => !!line);
}

/** Why a route has no way, where the app said. */
export const routeReasonText = (route: ShownRoute): string | undefined => {
  if (route.found) return undefined;
  switch (route.reason) {
    case "noRoute":
      return t({ id: "maps.route.noRoute", message: "No route found." });
    case "busy":
      return t({
        id: "maps.route.busy",
        message: "The map was busy. Ask again in a minute.",
      });
    case "offline":
      return t({
        id: "maps.route.offline",
        message: "The device was offline.",
      });
    case "timeout":
      return t({
        id: "maps.route.timeout",
        message: "The route took too long to find.",
      });
    default:
      return undefined;
  }
};

/** Where the ratings come from, once under the card. */
export function ratingSourcesLine(
  locale: string,
  places: readonly ShownPlace[],
): string | undefined {
  const sources = [
    ...new Set(places.flatMap(({ ratingSource }) => ratingSource ?? [])),
  ];
  if (sources.length === 0) return undefined;
  const list = nameList(locale, sources);
  return t({ id: "maps.ratings.sources", message: `Ratings: ${list}` });
}

export const ratedLabel = (rating: string) =>
  t({ id: "maps.rating.label", message: `Rated ${rating} of 5` });

export const openPlacesLabel = (locale: string, names: readonly string[]) => {
  const places = nameList(locale, names);
  return t({
    id: "maps.card.openPlaces",
    message: `Map of ${places}. Open it full screen.`,
  });
};

export const openRouteLabel = (route: ShownRoute, measures?: string) => {
  const from = route.from.name;
  const to = route.to.name;
  const mode = modeLabel(route.mode);
  return measures
    ? t({
        id: "maps.card.openRouteMeasured",
        message: `Route from ${from} to ${to}, ${mode}: ${measures}. Open it full screen.`,
      })
    : t({
        id: "maps.card.openRoute",
        message: `Route from ${from} to ${to}. Open it full screen.`,
      });
};

/** How many days the trip's timetable spans. */
export const tripDays = (trip: ShownTrip) =>
  Math.max(1, ...trip.timetable.map((entry) => entry.day ?? 1));

export const tripTitle = (trip: ShownTrip) => {
  const origin = trip.origin;
  const days = tripDays(trip);
  if (trip.mode === "walking")
    return t({ id: "maps.title.walk", message: `Walk from ${origin}` });
  return days > 1
    ? t({
        id: "maps.title.tripDays",
        message: `Trip of ${days} days from ${origin}`,
      })
    : t({ id: "maps.title.trip", message: `Day trip from ${origin}` });
};

/** "16:20" or "4:20 PM", as the locale writes a time of day. */
export function clockText(locale: string, clock: string): string {
  const [hours, minutes] = clock.split(":").map(Number);
  return new Intl.DateTimeFormat(locale, {
    hour: "numeric",
    // eslint-disable-next-line lingui/no-unlocalized-strings -- an Intl option
    minute: "2-digit",
    timeZone: "UTC",
  }).format(Date.UTC(2000, 0, 1, hours, minutes));
}

/** The best tour's driving (or travel) time and distance. */
export function tripMeasures(locale: string, trip: ShownTrip): string {
  const duration = durationText(locale, trip.drivingMinutes * 60);
  const distance = distanceText(locale, trip.km * 1000);
  if (trip.mode === "walking")
    return t({
      id: "maps.trip.measuresWalking",
      message: `${duration} walking · ${distance}`,
    });
  return trip.mode === "transit"
    ? t({
        id: "maps.trip.measuresTransit",
        message: `${duration} travelling · ${distance}`,
      })
    : t({
        id: "maps.trip.measures",
        message: `${duration} driving · ${distance}`,
      });
}

export const timetableLabel = () =>
  t({ id: "maps.trip.timetable", message: "Timetable" });

/** A timetable row's time: one time, or from–until. */
export function entryTime(locale: string, entry: TripEntry): string {
  const at = clockText(locale, entry.at);
  if (entry.event !== "stop" && entry.event !== "break") return at;
  const until = clockText(locale, entry.until);
  return t({ id: "maps.trip.timeRange", message: `${at}–${until}` });
}

/** A trip's day heading over its timetable. */
export const dayHeading = (day: number) =>
  t({ id: "maps.trip.day", message: `Day ${day}` });

/** A timetable row's words; `origin` tells a return from an arrival elsewhere. */
export function entryText(
  locale: string,
  entry: TripEntry,
  origin?: string,
): string {
  switch (entry.event) {
    case "leave": {
      const place = entry.place;
      return t({ id: "maps.trip.leave", message: `Leave ${place}` });
    }
    case "back": {
      const place = entry.place;
      return origin !== undefined && place !== origin
        ? t({ id: "maps.trip.arrive", message: `Arrive in ${place}` })
        : t({ id: "maps.trip.back", message: `Back in ${place}` });
    }
    case "night": {
      const place = entry.place;
      return t({ id: "maps.trip.night", message: `Night in ${place}` });
    }
    case "stop":
      return entry.place;
    case "break": {
      const [fromHours, fromMinutes] = entry.at.split(":").map(Number);
      const [toHours, toMinutes] = entry.until.split(":").map(Number);
      const length = durationText(
        locale,
        (toHours * 60 + toMinutes - fromHours * 60 - fromMinutes) * 60,
      );
      return t({ id: "maps.trip.break", message: `Break, ${length}` });
    }
  }
}

export const openTripLabel = (
  locale: string,
  trip: ShownTrip,
  measures: string,
) => {
  const title = tripTitle(trip);
  const stops = nameList(locale, trip.stops);
  return t({
    id: "maps.card.openTripTitled",
    message: `${title} to ${stops}: ${measures}. Open it full screen.`,
  });
};
