/* eslint-disable lingui/no-unlocalized-strings -- errors the model reads, never shown */
import { MAPS_ERROR } from "@/lib/shell/contract/maps";

import {
  hasPosition,
  routeResult,
  routeView,
  travelRow,
  travelSummary,
} from "./mapsResults";
import {
  findPlaces,
  findRoute,
  MapsAnswerError,
  rejectionCode,
  travelTimes,
  untilAborted,
} from "./mapsShell";
import { mapsPageDataOf } from "./pageData";
import { placesOutput, routeOutput } from "./storedOutput";
import {
  issuesText,
  planTripInputOf,
  showPlacesInputOf,
  showRouteInputOf,
  travelTimesInputOf,
} from "./toolInput";
import { planTripResult, TripError } from "./tripTool";
import { tripWarnings } from "./tripWarnings";

import type { FoundPlaceRead } from "./mapsShell";
import type {
  PlaceAsked,
  ShowPlacesInput,
  ShowRouteInput,
  TravelTimesInput,
} from "./toolInput";
import type { TripOptions } from "./tripTool";
import type {
  ClientToolCallContext,
  ClientToolExecutionResult,
  ClientToolValidationIssue,
} from "@/hooks/chat/clientToolExecutors";
import type { HostShell } from "@/lib/hostShell";
import type {
  Maps2PlaceQuery,
  Maps2RouteParams,
  MapsPlaceQuery,
  MapsRouteParams,
  MapsTravelTimesParams,
} from "@/lib/shell/contract/maps";

const withoutUndefined = <T extends object>(value: T): T =>
  Object.fromEntries(
    Object.entries(value).filter(([, field]) => field !== undefined),
  ) as T;

const queryOf = (place: PlaceAsked, id: string): MapsPlaceQuery =>
  withoutUndefined({ id, ...place });

/** What `maps.findPlaces` asks for a `show_places` call: ids `p1`… */
export const placeQueries = (input: ShowPlacesInput): MapsPlaceQuery[] =>
  input.places.map(({ name, near, address, latitude, longitude }, index) =>
    queryOf({ name, near, address, latitude, longitude }, `p${index + 1}`),
  );

export const routeParams = (input: ShowRouteInput): MapsRouteParams => ({
  from: queryOf(input.from, "from"),
  to: queryOf(input.to, "to"),
  mode: input.mode,
});

/** What `maps.route` asks under `maps: 2`: stops `v1`…, the time, what to avoid. */
export const routeParams2 = (input: ShowRouteInput): Maps2RouteParams => ({
  ...routeParams(input),
  ...(input.via?.length
    ? {
        via: input.via.map(
          (place, index): Maps2PlaceQuery => queryOf(place, `v${index + 1}`),
        ),
      }
    : {}),
  ...(input.departAt ? { departAt: input.departAt } : {}),
  ...(input.avoid ? { avoid: input.avoid } : {}),
});

const invalidInput = (
  issues: ClientToolValidationIssue[],
): ClientToolExecutionResult => ({
  ok: false,
  error: `The arguments are not valid: ${issuesText(issues)}`,
  validationErrors: issues,
});

/** How long `show_places` waits before asking again for places the map service was busy for. */
export const BUSY_RETRY_SECONDS = 12;

const isBusy = (place: FoundPlaceRead | undefined) =>
  place !== undefined && !place.found && place.reason === "busy";

const pause = (seconds: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, seconds * 1000));

/** What the model reads when the app could not answer; it answers without the map. */
export function failure(
  error: unknown,
  signal?: AbortSignal,
): ClientToolExecutionResult {
  if (signal?.aborted)
    return { ok: false, error: "The map lookup was stopped." };
  if (error instanceof MapsAnswerError)
    return { ok: false, error: "The map lookup failed on this device." };
  switch (rejectionCode(error)) {
    case MAPS_ERROR.unavailable:
      return {
        ok: false,
        error:
          "Maps are not available on this device right now. Answer without the map.",
      };
    case MAPS_ERROR.invalidParams:
      return { ok: false, error: "The device could not read the places." };
    default:
      return { ok: false, error: "The map lookup failed on this device." };
  }
}

/** `show_places`: finds the places on the app's map; the result is the card's. */
export async function showPlaces(
  shell: HostShell,
  input: unknown,
  context?: ClientToolCallContext,
  options: { sleep?: (seconds: number) => Promise<void> } = {},
): Promise<ClientToolExecutionResult> {
  const read = showPlacesInputOf(input);
  if (!read.ok) return invalidInput(read.issues);
  const signal = context?.signal;
  try {
    const queries = placeQueries(read.value);
    let found = await untilAborted(findPlaces(shell, queries), signal);
    // The app's share of the map service ran out for the minute: ask once
    // more for what it left, after the share has partly come back.
    const busy = queries.filter((_, index) => isBusy(found[index]));
    if (busy.length > 0) {
      await untilAborted((options.sleep ?? pause)(BUSY_RETRY_SECONDS), signal);
      const again = await untilAborted(findPlaces(shell, busy), signal);
      const byId = new Map(again.map((place) => [place.id, place]));
      found = found.map((place) => byId.get(place.id) ?? place);
    }
    return { ok: true, result: placesOutput(read.value, found) };
  } catch (error) {
    return failure(error, signal);
  }
}

/**
 * `show_route`. Under `maps: 1` the result is the app's answer, its line
 * encoded, and a call with stops or roads to avoid is refused. Under
 * `maps: 2` the model gets the places, times, facts, notices and warnings,
 * and the card its pins and line as the view.
 */
export async function showRoute(
  shell: HostShell,
  input: unknown,
  context?: ClientToolCallContext,
  version: 1 | 2 = 1,
): Promise<ClientToolExecutionResult> {
  const read = showRouteInputOf(input);
  if (!read.ok) return invalidInput(read.issues);
  const signal = context?.signal;
  if (version === 1 && (read.value.via?.length || read.value.avoid))
    return {
      ok: false,
      error:
        "The map on this device takes no stops (via) and no roads to avoid. Show the way between two places only, or answer without the map.",
    };
  try {
    if (version === 1) {
      const route = await untilAborted(
        findRoute(shell, routeParams(read.value)),
        signal,
      );
      return { ok: true, result: routeOutput(route) };
    }
    const route = await untilAborted(
      findRoute(shell, routeParams2(read.value)),
      signal,
    );
    const asked = {
      from: read.value.from.name,
      to: read.value.to.name,
      via: (read.value.via ?? []).map(({ name }) => name),
    };
    const places = [route.from, ...(route.via ?? []), route.to];
    const named = places.flatMap((place, index) =>
      hasPosition(place)
        ? [
            {
              name: [asked.from, ...asked.via, asked.to][index],
              latitude: place.latitude,
              longitude: place.longitude,
            },
          ]
        : [],
    );
    const legNames = [...asked.via, asked.to];
    const warnings = route.found
      ? tripWarnings({
          pageData: mapsPageDataOf(context?.pageData),
          month: monthOf(read.value.departAt),
          stops: named.slice(1, -1),
          ends: [named[0], named[named.length - 1]].filter(Boolean),
          ...(route.path ? { path: route.path } : {}),
          ...(route.facts ? { facts: route.facts } : {}),
          legs: route.legs
            ? route.legs.map((leg, index) => ({
                place: legNames[index],
                ...(leg.facts ? { facts: leg.facts } : {}),
              }))
            : route.facts
              ? [{ place: asked.to, facts: route.facts }]
              : [],
          countries: places.flatMap((place: FoundPlaceRead) =>
            place.found && place.country ? [place.country] : [],
          ),
        })
      : [];
    return {
      ok: true,
      result: routeResult(asked, route, warnings),
      view: routeView(asked, route),
    };
  } catch (error) {
    return failure(error, signal);
  }
}

/** The month of a departure as its own clock reads it, else this month. */
function monthOf(departAt: string | undefined): number {
  return departAt ? Number(departAt.slice(5, 7)) : new Date().getMonth() + 1;
}

/** What `maps.travelTimes` asks for a `travel_times` call: `o`, then `p1`…. */
export const travelTimesParams = (
  input: TravelTimesInput,
): MapsTravelTimesParams => ({
  places: [
    queryOf(input.origin, "o"),
    ...input.places.map((place, index) => queryOf(place, `p${index + 1}`)),
  ],
  pairs: "fromFirst",
  mode: input.mode,
  ...(input.departAt ? { departAt: input.departAt } : {}),
  ...(input.avoid ? { avoid: input.avoid } : {}),
});

/** `travel_times` (`maps: 2`): the time from the origin to each place; no card. */
export async function travelTimesTool(
  shell: HostShell,
  input: unknown,
  context?: ClientToolCallContext,
): Promise<ClientToolExecutionResult> {
  const read = travelTimesInputOf(input);
  if (!read.ok) return invalidInput(read.issues);
  const signal = context?.signal;
  const { origin, places, mode } = read.value;
  try {
    const answer = await untilAborted(
      travelTimes(shell, travelTimesParams(read.value)),
      signal,
    );
    const [from, ...to] = answer.places;
    const rows = places.map((place, index) =>
      from.found
        ? travelRow(place.name, to[index], answer.times[index])
        : travelRow(place.name, to[index], {
            from: "o",
            to: to[index].id,
            found: false,
            reason: "notFound",
          }),
    );
    return {
      ok: true,
      result: {
        origin: from.found
          ? {
              name: origin.name,
              found: true,
              ...(from.kind ? { kind: from.kind } : {}),
              ...(from.country ? { country: from.country } : {}),
            }
          : {
              name: origin.name,
              found: false,
              reason: from.reason ?? "notFound",
            },
        mode,
        rows,
        summary: from.found
          ? travelSummary(origin.name, mode, rows)
          : `The origin ${origin.name} was not found on the map (${from.reason ?? "notFound"}).`,
        ...(answer.retryAfterSeconds
          ? { retryAfterSeconds: answer.retryAfterSeconds }
          : {}),
      },
    };
  } catch (error) {
    return failure(error, signal);
  }
}

/** `plan_trip` (`maps: 2`): the best day tours, timed in code; one card. */
export async function planTrip(
  shell: HostShell,
  input: unknown,
  context?: ClientToolCallContext,
  options: Omit<TripOptions, "signal"> = {},
): Promise<ClientToolExecutionResult> {
  const read = planTripInputOf(input);
  if (!read.ok) return invalidInput(read.issues);
  const signal = context?.signal;
  try {
    const { result, view } = await planTripResult(
      shell,
      read.value,
      context?.pageData,
      {
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        ...options,
        ...(signal ? { signal } : {}),
      },
    );
    return { ok: true, result, view };
  } catch (error) {
    if (error instanceof TripError && !signal?.aborted)
      return { ok: false, error: error.message };
    return failure(error, signal);
  }
}
