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
import type { ModelEffortLevels } from "@/lib/shell/menus/describeEffortMenu";

const logger = createLogger("HOOK", "useChatReasoningEffort");

export interface ChatReasoningEffort {
  /**
   * Every model's level in this chat, for the model menu; null when no model
   * offers levels.
   */
  levels: ModelEffortLevels | null;
  /** Sets a model's level; null returns it to the default. */
  choose: (model: ChatModel, effort: ModelReasoningEffort | null) => void;
}

/**
 * The models' reasoning efforts in this chat, as the model picker shows them:
 * each model with levels its own.
 *
 * An existing chat keeps one effort per model in its row, read from the chat
 * detail and written through the update endpoint. Before the chat exists
 * the choices go to the draft store, which the first submit sends to seed
 * the row; the draft is dropped whenever the composer returns to a new chat.
 */
export function useChatReasoningEffort({
  chatId,
  models,
  selectedFacets,
}: {
  chatId: string | null | undefined;
  /** The models the picker offers; those with levels are tracked. */
  models: readonly ChatModel[];
  /** The tools switched on; one may set the effort "Default" stands for. */
  selectedFacets: readonly FacetInfo[];
}): ChatReasoningEffort {
  const available = models.some(
    (model) => (model.reasoning_effort_options?.length ?? 0) > 0,
  );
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
  // fails, per model.
  const [optimistic, setOptimistic] = useState<
    Record<string, ModelReasoningEffort | null>
  >({});

  // The draft outlives the null-to-id rename of a new chat (it seeded the
  // row); entering a new chat from an existing one starts from the defaults.
  const previousChatIdRef = useRef(chatId);
  useEffect(() => {
    const previousChatId = previousChatIdRef.current;
    previousChatIdRef.current = chatId;
    if (!chatId && previousChatId) clearDraft();
    setOptimistic({});
  }, [chatId, clearDraft]);

  const values = useMemo(() => {
    if (!chatId) return draft;
    const merged: Record<string, ModelReasoningEffort> = {
      ...chatDetail?.reasoning_efforts,
    };
    for (const [modelId, effort] of Object.entries(optimistic)) {
      if (effort) merged[modelId] = effort;
      else delete merged[modelId];
    }
    return merged;
  }, [chatDetail?.reasoning_efforts, chatId, draft, optimistic]);
  const toolDefault =
    selectedFacets.findLast((facet) => facet.reasoning_effort)
      ?.reasoning_effort ?? null;

  const choose = useCallback(
    (model: ChatModel, effort: ModelReasoningEffort | null) => {
      const modelId = model.chat_provider_id;
      if (!chatId) {
        setDraft(modelId, effort);
        return;
      }
      setOptimistic((previous) => ({ ...previous, [modelId]: effort }));
      const forget = () =>
        setOptimistic((previous) => {
          const next = { ...previous };
          delete next[modelId];
          return next;
        });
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
          forget();
        }
      })();
    },
    [chatId, queryClient, setDraft, updateChat],
  );

  const ready = !chatId || chatDetail !== undefined;
  const levels = useMemo(
    () => (available ? { values, toolDefault, ready } : null),
    [available, ready, toolDefault, values],
  );
  return useMemo(() => ({ levels, choose }), [levels, choose]);
}
