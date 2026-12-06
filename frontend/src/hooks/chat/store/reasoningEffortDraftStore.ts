import { create } from "zustand";

import type { ModelReasoningEffort } from "@/lib/generated/v1betaApi/v1betaApiSchemas";

/**
 * Reasoning efforts picked before the chat exists, by chat provider id. The
 * composer writes them; the first submit of a new chat sends them, which
 * seeds the chat's row at creation.
 */
export const useReasoningEffortDraftStore = create<{
  efforts: Record<string, ModelReasoningEffort>;
  set: (chatProviderId: string, effort: ModelReasoningEffort | null) => void;
  clear: () => void;
}>((set) => ({
  efforts: {},
  set: (chatProviderId, effort) =>
    set((state) => {
      const efforts = { ...state.efforts };
      if (effort) efforts[chatProviderId] = effort;
      else delete efforts[chatProviderId];
      return { efforts };
    }),
  clear: () => set({ efforts: {} }),
}));
