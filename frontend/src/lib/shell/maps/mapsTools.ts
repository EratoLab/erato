/* eslint-disable lingui/no-unlocalized-strings -- errors the model reads, never shown */
import { MAPS_ERROR } from "@/lib/shell/contract/maps";

import {
  findPlaces,
  findRoute,
  MapsAnswerError,
  rejectionCode,
  untilAborted,
} from "./mapsShell";
import { placesOutput, routeOutput } from "./storedOutput";
import { issuesText, showPlacesInputOf, showRouteInputOf } from "./toolInput";

import type { PlaceAsked, ShowPlacesInput, ShowRouteInput } from "./toolInput";
import type {
  ClientToolCallContext,
  ClientToolExecutionResult,
  ClientToolValidationIssue,
} from "@/hooks/chat/clientToolExecutors";
import type { HostShell } from "@/lib/hostShell";
import type {
  MapsPlaceQuery,
  MapsRouteParams,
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

const invalidInput = (
  issues: ClientToolValidationIssue[],
): ClientToolExecutionResult => ({
  ok: false,
  error: `The arguments are not valid: ${issuesText(issues)}`,
  validationErrors: issues,
});

/** What the model reads when the app could not answer; it answers without the map. */
function failure(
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
): Promise<ClientToolExecutionResult> {
  const read = showPlacesInputOf(input);
  if (!read.ok) return invalidInput(read.issues);
  const signal = context?.signal;
  try {
    const found = await untilAborted(
      findPlaces(shell, placeQueries(read.value)),
      signal,
    );
    return { ok: true, result: placesOutput(read.value, found) };
  } catch (error) {
    return failure(error, signal);
  }
}

/** `show_route`: the result is the app's answer, its line encoded. */
export async function showRoute(
  shell: HostShell,
  input: unknown,
  context?: ClientToolCallContext,
): Promise<ClientToolExecutionResult> {
  const read = showRouteInputOf(input);
  if (!read.ok) return invalidInput(read.issues);
  const signal = context?.signal;
  try {
    const route = await untilAborted(
      findRoute(shell, routeParams(read.value)),
      signal,
    );
    return { ok: true, result: routeOutput(route) };
  } catch (error) {
    return failure(error, signal);
  }
}
