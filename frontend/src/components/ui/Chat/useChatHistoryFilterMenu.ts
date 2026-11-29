import {
  useChatHistoryFilterStore,
  useSanitizedChatHistoryFilters,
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
 * The history filter's values as the server lets them be, and what a pick in
 * its menu does, for the web menu and the app's panel alike.
 */
export function useChatHistoryFilterMenu(
  capabilities: ChatHistoryFilterCapabilities,
  store: ChatHistoryFilterStoreHook = useChatHistoryFilterStore,
) {
  const filters = useSanitizedChatHistoryFilters(capabilities, store);
  const setters = {
    setTypeFilter: store((state) => state.setTypeFilter),
    setStatusFilter: store((state) => state.setStatusFilter),
    setDelegatedFilter: store((state) => state.setDelegatedFilter),
    setGroupBy: store((state) => state.setGroupBy),
    setSourceMode: store((state) => state.setSourceMode),
    toggleSource: store((state) => state.toggleSource),
    resetToDefaults: store((state) => state.resetToDefaults),
  };
  /** A pick, or a `keepOpen` entry flipped to `on`: a source flips only when it is not already as asked. */
  const pick = (itemId: string, on = true) => {
    const choice = filterMenuChoice(itemId);
    if (!choice) return;
    if (
      choice.kind === "source" &&
      filters.sourceFilter.sources.includes(choice.value) === on
    ) {
      return;
    }
    applyFilterMenuChoice(choice, setters);
  };
  return { filters, setters, pick };
}
