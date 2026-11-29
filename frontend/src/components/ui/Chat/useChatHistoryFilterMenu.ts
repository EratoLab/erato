import { useCallback } from "react";

import {
  sanitizeChatHistoryFilters,
  useChatHistoryFilterStore,
} from "@/hooks/chat/store/chatHistoryFilterStore";
import {
  applyFilterMenuChoice,
  filterMenuChoice,
} from "@/lib/shell/menus/describeFilterMenu";

import type {
  ChatHistoryFilterCapabilities,
  ChatHistoryFilterStoreHook,
} from "@/hooks/chat/store/chatHistoryFilterStore";

/**
 * The history filter's values, what the server lets them be, and what a
 * pick in its menu does, for the web menu and the app's panel alike.
 */
export function useChatHistoryFilterMenu(
  capabilities: Omit<ChatHistoryFilterCapabilities, "enabled">,
  store: ChatHistoryFilterStoreHook = useChatHistoryFilterStore,
) {
  const typeFilter = store((state) => state.typeFilter);
  const statusFilter = store((state) => state.statusFilter);
  const delegatedFilter = store((state) => state.delegatedFilter);
  const groupBy = store((state) => state.groupBy);
  const sourceFilter = store((state) => state.sourceFilter);
  const setTypeFilter = store((state) => state.setTypeFilter);
  const setStatusFilter = store((state) => state.setStatusFilter);
  const setDelegatedFilter = store((state) => state.setDelegatedFilter);
  const setGroupBy = store((state) => state.setGroupBy);
  const setSourceMode = store((state) => state.setSourceMode);
  const toggleSource = store((state) => state.toggleSource);
  const resetToDefaults = store((state) => state.resetToDefaults);

  const values = {
    typeFilter,
    statusFilter,
    delegatedFilter,
    groupBy,
    sourceFilter,
  };
  const filters = sanitizeChatHistoryFilters(values, capabilities);
  const setters = {
    setTypeFilter,
    setStatusFilter,
    setDelegatedFilter,
    setGroupBy,
    setSourceMode,
    toggleSource,
    resetToDefaults,
  };
  const { sources } = filters.sourceFilter;
  /** A pick, or a `keepOpen` entry flipped to `on`: a source flips only when it is not already as asked. */
  const pick = useCallback(
    (itemId: string, on = true) => {
      const choice = filterMenuChoice(itemId);
      if (!choice) return;
      if (choice.kind === "source" && sources.includes(choice.value) === on) {
        return;
      }
      applyFilterMenuChoice(choice, {
        setTypeFilter,
        setStatusFilter,
        setDelegatedFilter,
        setGroupBy,
        setSourceMode,
        toggleSource,
        resetToDefaults,
      });
    },
    [
      sources,
      setTypeFilter,
      setStatusFilter,
      setDelegatedFilter,
      setGroupBy,
      setSourceMode,
      toggleSource,
      resetToDefaults,
    ],
  );
  return { values, filters, setters, pick };
}
