import { skipToken, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { useReasoningEffortDraftStore } from "@/hooks/chat/store/reasoningEffortDraftStore";
import {
  chatDetailQuery,
  useChatDetail,
  useUpdateChat,
} from "@/lib/generated/v1betaApi/v1betaApiComponents";
import { createLogger } from "@/utils/debugLogger";

import type {
  ChatDetail,
  ChatModel,
  FacetInfo,
  ModelReasoningEffort,
} from "@/lib/generated/v1betaApi/v1betaApiSchemas";
import type { EffortMenuState } from "@/lib/shell/menus/describeEffortMenu";

const logger = createLogger("HOOK", "useChatReasoningEffort");

export interface ChatReasoningEffort {
  /** The effort section's state; null when the selected model offers none. */
  menu: EffortMenuState | null;
  /** Sets the selected model's effort; null returns it to the default. */
  choose: (effort: ModelReasoningEffort | null) => void;
}

/**
 * The selected model's reasoning effort in this chat, as the model picker
 * shows it.
 *
 * An existing chat keeps one effort per model in its row, read from the chat
 * detail and written through the update endpoint. Before the chat exists
 * the choice goes to the draft store, which the first submit sends to seed
 * the row; the draft is dropped whenever the composer returns to a new chat.
 */
export function useChatReasoningEffort({
  chatId,
  model,
  selectedFacets,
}: {
  chatId: string | null | undefined;
  model: ChatModel | null;
  /** The tools switched on; one may set the effort "Default" stands for. */
  selectedFacets: readonly FacetInfo[];
}): ChatReasoningEffort {
  const options = model?.reasoning_effort_options;
  const available = !!options?.length;
  const queryClient = useQueryClient();
  const { data: chatDetail } = useChatDetail(
    chatId && available ? { pathParams: { chatId } } : skipToken,
    { retry: false, refetchOnWindowFocus: false },
  );
  const { mutateAsync: updateChat } = useUpdateChat();
  const draft = useReasoningEffortDraftStore((state) => state.efforts);
  const setDraft = useReasoningEffortDraftStore((state) => state.set);
  const clearDraft = useReasoningEffortDraftStore((state) => state.clear);

  // Shown from the user's pick until the row is next fetched or the save
  // fails; keyed by model so a model switch never shows another's pick.
  const [optimistic, setOptimistic] = useState<{
    modelId: string;
    effort: ModelReasoningEffort | null;
  } | null>(null);

  // The draft outlives the null-to-id rename of a new chat (it seeded the
  // row); entering a new chat from an existing one starts from the defaults.
  const previousChatIdRef = useRef(chatId);
  useEffect(() => {
    const previousChatId = previousChatIdRef.current;
    previousChatIdRef.current = chatId;
    if (!chatId && previousChatId) clearDraft();
    setOptimistic(null);
  }, [chatId, clearDraft]);

  const modelId = model?.chat_provider_id;
  const stored = !modelId
    ? undefined
    : chatId
      ? optimistic?.modelId === modelId
        ? optimistic.effort
        : chatDetail?.reasoning_efforts?.[modelId]
      : draft[modelId];
  // A stored effort the model no longer offers is not a choice in the menu.
  const value = stored && options?.includes(stored) ? stored : null;
  const toolDefault =
    selectedFacets.findLast((facet) => facet.reasoning_effort)
      ?.reasoning_effort ?? null;

  const choose = useCallback(
    (effort: ModelReasoningEffort | null) => {
      if (!modelId) return;
      if (!chatId) {
        setDraft(modelId, effort);
        return;
      }
      setOptimistic({ modelId, effort });
      void (async () => {
        try {
          await updateChat({
            pathParams: { chatId },
            body: { reasoning_efforts: { [modelId]: effort } },
          });
          queryClient.setQueryData<ChatDetail>(
            chatDetailQuery({ pathParams: { chatId } }).queryKey,
            (previous) => {
              if (!previous) return previous;
              const efforts = { ...previous.reasoning_efforts };
              if (effort) efforts[modelId] = effort;
              else delete efforts[modelId];
              return { ...previous, reasoning_efforts: efforts };
            },
          );
        } catch (error) {
          logger.log(`Failed to update reasoning effort for ${chatId}:`, error);
          setOptimistic(null);
        }
      })();
    },
    [chatId, modelId, queryClient, setDraft, updateChat],
  );

  const ready = !chatId || chatDetail !== undefined;
  const menu = useMemo(
    () => (model && available ? { model, value, toolDefault, ready } : null),
    [available, model, ready, toolDefault, value],
  );
  return useMemo(() => ({ menu, choose }), [menu, choose]);
}
