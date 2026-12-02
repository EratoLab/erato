import { skipToken, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import {
  chatDetailQuery,
  useChatDetail,
  useUpdateChat,
} from "@/lib/generated/v1betaApi/v1betaApiComponents";

import type {
  ChatDetail,
  ChatModel,
  ModelReasoningEffort,
} from "@/lib/generated/v1betaApi/v1betaApiSchemas";

export type ReasoningEfforts = Record<string, ModelReasoningEffort>;

export function useReasoningEfforts(
  chatId: string | null | undefined,
  models: ChatModel[],
) {
  const enabled = models.some(
    (model) => model.reasoning_effort_options?.length,
  );
  const query = useChatDetail(
    chatId && enabled ? { pathParams: { chatId } } : skipToken,
  );
  const mutation = useUpdateChat();
  const cache = useQueryClient();
  const [draft, setDraft] = useState<ReasoningEfforts>({});
  const [previousChat, setPreviousChat] = useState(chatId);
  if (previousChat !== chatId) {
    setPreviousChat(chatId);
    setDraft({});
  }
  const saved = chatId ? (query.data?.reasoning_efforts ?? {}) : draft;
  const values: ReasoningEfforts = {};
  for (const model of models) {
    const effort = saved[model.chat_provider_id];
    if (model.reasoning_effort_options?.includes(effort))
      values[model.chat_provider_id] = effort;
  }
  function choose(model: ChatModel, effort: ModelReasoningEffort | null) {
    const id = model.chat_provider_id;
    const next = { ...values };
    if (effort === null) delete next[id];
    else next[id] = effort;
    if (!chatId) {
      setDraft(next);
      return;
    }
    const key = chatDetailQuery({ pathParams: { chatId } }).queryKey;
    const previous = cache.getQueryData<ChatDetail>(key);
    if (previous)
      cache.setQueryData(key, { ...previous, reasoning_efforts: next });
    void mutation
      .mutateAsync({
        pathParams: { chatId },
        body: { reasoning_efforts: { [id]: effort } },
      })
      .catch(() => {
        cache.setQueryData<ChatDetail>(
          key,
          (detail) =>
            detail && {
              ...detail,
              reasoning_efforts: previous?.reasoning_efforts,
            },
        );
      })
      .finally(() => {
        void cache.invalidateQueries({ queryKey: key });
      });
  }
  return {
    enabled,
    values,
    choose,
    ready: !chatId || !!query.data,
    saving: mutation.isPending,
    error: mutation.isError,
    seed: !chatId && Object.keys(values).length ? values : undefined,
  };
}
