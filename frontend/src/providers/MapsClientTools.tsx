import { useEffect } from "react";

import { registerClientToolExecutor } from "@/hooks/chat/clientToolExecutors";
import {
  MAPS_NAMESPACE,
  PLAN_TRIP_TOOL_NAME,
  SHOW_PLACES_TOOL_NAME,
  SHOW_ROUTE_TOOL_NAME,
  TRAVEL_TIMES_TOOL_NAME,
} from "@/lib/shell/maps/mapCalls";
import { mapsShell, mapsShell2 } from "@/lib/shell/maps/mapsShell";
import {
  planTrip,
  showPlaces,
  showRoute,
  travelTimesTool,
} from "@/lib/shell/maps/mapsTools";

import { useClientToolNamespace } from "./FeatureConfigProvider";

/**
 * The maps tools, answered by the app's `maps` capability, while the app
 * offers it and the server configures the maps tools: `show_places` and
 * `show_route` from version 1, `travel_times` and `plan_trip` only where the
 * app offers version 2. Elsewhere nothing is registered, so a server that
 * requires registration does not offer them.
 */
export function MapsClientTools() {
  const configured = useClientToolNamespace(MAPS_NAMESPACE);
  useEffect(() => {
    const shell = configured ? mapsShell() : null;
    if (!shell) return;
    const second = mapsShell2() !== null;
    const unregister = [
      registerClientToolExecutor(SHOW_PLACES_TOOL_NAME, (input, context) =>
        showPlaces(shell, input, context),
      ),
      registerClientToolExecutor(SHOW_ROUTE_TOOL_NAME, (input, context) =>
        showRoute(shell, input, context, second ? 2 : 1),
      ),
      ...(second
        ? [
            registerClientToolExecutor(
              TRAVEL_TIMES_TOOL_NAME,
              (input, context) => travelTimesTool(shell, input, context),
            ),
            registerClientToolExecutor(PLAN_TRIP_TOOL_NAME, (input, context) =>
              planTrip(shell, input, context),
            ),
          ]
        : []),
    ];
    return () => {
      unregister.forEach((remove) => {
        remove();
      });
    };
  }, [configured]);
  return null;
}
