import { useEffect } from "react";

import { registerClientToolExecutor } from "@/hooks/chat/clientToolExecutors";
import {
  MAPS_NAMESPACE,
  SHOW_PLACES_TOOL_NAME,
  SHOW_ROUTE_TOOL_NAME,
} from "@/lib/shell/maps/mapCalls";
import { mapsShell } from "@/lib/shell/maps/mapsShell";
import { showPlaces, showRoute } from "@/lib/shell/maps/mapsTools";

import { useClientToolNamespace } from "./FeatureConfigProvider";

/**
 * `show_places` and `show_route`, answered by the app's `maps` capability,
 * while the app offers it and the server configures the maps tools.
 * Elsewhere nothing is registered, so a server that requires registration
 * does not offer them.
 */
export function MapsClientTools() {
  const configured = useClientToolNamespace(MAPS_NAMESPACE);
  useEffect(() => {
    const shell = configured ? mapsShell() : null;
    if (!shell) return;
    const unregister = [
      registerClientToolExecutor(SHOW_PLACES_TOOL_NAME, (input, context) =>
        showPlaces(shell, input, context),
      ),
      registerClientToolExecutor(SHOW_ROUTE_TOOL_NAME, (input, context) =>
        showRoute(shell, input, context),
      ),
    ];
    return () => {
      unregister.forEach((remove) => {
        remove();
      });
    };
  }, [configured]);
  return null;
}
