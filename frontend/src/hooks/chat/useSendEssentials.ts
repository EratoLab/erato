import { useFacets } from "@/lib/generated/v1betaApi/v1betaApiComponents";

import type { ChatModel } from "@/lib/generated/v1betaApi/v1betaApiSchemas";

interface ModelsState {
  isSelectionReady: boolean;
  isModelsLoaded: boolean;
  availableModels: readonly ChatModel[];
}

/**
 * Whether a send has what it needs: the models and the tools. Without them it
 * would go out with the server's first model and no tools, and say nothing of
 * it. An empty list of models is an answer: the server picks.
 */
export function useSendEssentials(models: ModelsState) {
  const facets = useFacets({});
  const modelsReady =
    models.isSelectionReady ||
    (models.isModelsLoaded && models.availableModels.length === 0);
  const facetsReady = facets.data !== undefined;
  return {
    ready: modelsReady && facetsReady,
    modelsReady,
    facetsReady,
    facets,
  };
}
