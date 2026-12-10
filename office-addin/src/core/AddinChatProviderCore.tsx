import {
  ChatContextProviders,
  chatDetailQuery,
  DesktopSidecarConfigurationSync,
  getSupportedFileTypes,
  mapMessageToUiMessage,
  recentChatsQuery,
  removeArchivedChatFromLists,
  seedGenerationStatusFromListing,
  setClientPlatform,
  useArchiveChatEndpoint,
  useAssistantsFeature,
  useBudgetStatus,
  useChatHistoryFilterFoldback,
  useChatHistoryListFilters,
  useChatMessaging,
  useFeatureConfig,
  useFileCapabilitiesContext,
  useFileDropzone,
  useFileUploadStore,
  useGenerationStatusStore,
  useInfiniteRecentChats,
  useMessagingStore,
  useModelHistory,
  usePersistedState,
  useStableChatMessages,
  useStableValue,
  useUnarchiveChat,
  useUpdateChatTitle,
  type ArchiveChatResponse,
  type ChatContextValue,
  type ChatDetail,
  type Message,
  type PersistedStateOptions,
  type RecentChatsListFilters,
} from "@erato/frontend/library";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  AddinHistoryFilterStoreContext,
  getAddinChatHistoryFilterStore,
} from "./addinChatHistoryFilterStore";
import { placeholderContext } from "./placeholderContext";

import type { ComponentType, MutableRefObject, ReactNode } from "react";

interface AddinChatMessage extends Message {
  sender: string;
  authorId: string;
  previous_message_id?: string;
  loading?: {
    state: "typing" | "thinking" | "done" | "error";
    context?: string;
  };
}

export interface AddinSessionController {
  currentChatId: string | null;
  effectiveChatId: string | null;
  newChatCounter: number;
  beginNewChat: () => void;
  selectChat: (chatId: string) => void;
  adoptNewChatId: (chatId: string) => void;
  clearNewlyCreatedChatIdRef: MutableRefObject<() => void>;
  /**
   * What the pane is about (an Outlook item), when it can change under an open
   * pane: a new chat that arrives late is not adopted once it changed.
   */
  viewKey?: string;
}

export interface AddinSessionControllerProps {
  chats: ChatContextValue["chats"];
  children: (session: AddinSessionController) => ReactNode;
}

type RecentChatsResult = ReturnType<typeof useInfiniteRecentChats>;

// The pane has no pinned chats. Module constants, because the chat value is
// rebuilt on every streamed chunk and the session is compared field by field.
const NO_PINNED_CHATS: ChatContextValue["pinnedChats"] = [];
const pinNothing: ChatContextValue["pinChat"] = async () => {};

// The server-default listing shape (every type, archived and delegated runs
// excluded).
const SESSION_LISTING_FILTERS: RecentChatsListFilters = {
  typeFilter: "all",
  statusFilter: "active",
  delegatedFilter: "hidden",
};

export function AddinChatProviderCore({
  children,
  platform,
  SessionController = NeutralAddinSessionController,
}: {
  children: ReactNode;
  /** Host identifier stamped on sends; never inferred from a host SDK. */
  platform: string;
  SessionController?: ComponentType<AddinSessionControllerProps>;
}) {
  // Requests outside the messaging hook (e.g. the silent chat created for a
  // file upload) record the host as where the chat was created.
  useEffect(() => {
    setClientPlatform(platform);
  }, [platform]);
  const filterStore = getAddinChatHistoryFilterStore(platform);
  const { enabled: assistantsEnabled, delegationEnabled } =
    useAssistantsFeature();
  const { chatHistorySources, chatHistoryFiltersEnabled } =
    useFeatureConfig().sidebar;
  useChatHistoryFilterFoldback(
    {
      enabled: chatHistoryFiltersEnabled,
      assistantsEnabled,
      delegationEnabled,
      availableSources: chatHistorySources,
    },
    filterStore,
  );

  const filters = useChatHistoryListFilters(
    chatHistoryFiltersEnabled,
    filterStore,
  );
  const history = useInfiniteRecentChats({ filters });
  const chats = history.chats;

  // Outlook's session policy suggests and lists chats for its ask toast
  // through this unfiltered listing, never the drawer-filtered one: narrowing
  // a drawer filter must not silently change which chat the toast offers to
  // resume. Only Outlook's session controller consumes these chats — every
  // other platform reuses the drawer's filters so both hooks share one query
  // key and this second listing never runs its own request chain.
  const sessionFilters =
    platform === "outlook" ? SESSION_LISTING_FILTERS : filters;
  const sessionHistory = useInfiniteRecentChats({
    filters: sessionFilters,
  });

  return (
    <AddinHistoryFilterStoreContext.Provider value={filterStore}>
      {/* Offers the deployment's desktop UI package, as the web app does. */}
      <DesktopSidecarConfigurationSync />
      <SessionController chats={sessionHistory.chats}>
        {(session) => (
          <AddinChatDataProvider
            chats={chats}
            history={history}
            filters={filters}
            platform={platform}
            session={session}
          >
            {children}
          </AddinChatDataProvider>
        )}
      </SessionController>
    </AddinHistoryFilterStoreContext.Provider>
  );
}

export const NEUTRAL_CURRENT_CHAT_KEY = "erato.addin.neutral.currentChat.v1";
const neutralChatPersistedOptions: PersistedStateOptions<string | null> = {
  parse: (value) =>
    typeof value === "string" || value === null ? value : null,
};

/**
 * Neutral session adapter: isolated storage and no anchor/context policy. Each
 * host passes its own key so one host's selection never moves another's.
 */
export function createNeutralAddinSessionController(
  storageKey: string,
): ComponentType<AddinSessionControllerProps> {
  return function NeutralAddinSessionController({
    children,
  }: AddinSessionControllerProps) {
    const [currentChatId, setCurrentChatId] = usePersistedState<string | null>(
      storageKey,
      null,
      neutralChatPersistedOptions,
    );
    const [newChatCounter, setNewChatCounter] = useState(0);
    const clearNewlyCreatedChatIdRef = useRef<() => void>(() => {});

    const beginNewChat = useCallback(() => {
      setNewChatCounter((value) => value + 1);
      setCurrentChatId(null);
    }, [setCurrentChatId]);
    const selectChat = useCallback(
      (chatId: string) => setCurrentChatId(chatId),
      [setCurrentChatId],
    );

    return children({
      currentChatId,
      effectiveChatId: currentChatId,
      newChatCounter,
      beginNewChat,
      selectChat,
      adoptNewChatId: selectChat,
      clearNewlyCreatedChatIdRef,
    });
  };
}

export const NeutralAddinSessionController =
  createNeutralAddinSessionController(NEUTRAL_CURRENT_CHAT_KEY);

function AddinChatDataProvider({
  children,
  chats,
  history,
  filters,
  platform,
  session,
}: {
  children: ReactNode;
  chats: ChatContextValue["chats"];
  history: RecentChatsResult;
  filters: RecentChatsListFilters;
  platform: string;
  session: AddinSessionController;
}) {
  const { capabilities } = useFileCapabilitiesContext();
  const queryClient = useQueryClient();
  const acceptedFileTypes = useMemo(
    () => getSupportedFileTypes(capabilities),
    [capabilities],
  );
  const {
    isLoading: isHistoryLoading,
    error: historyError,
    refetch: refetchHistory,
  } = history;
  const { mutateAsync: archiveChatMutation } = useArchiveChatEndpoint();
  const { currentChatLastModel } = useModelHistory({
    currentChatId: session.currentChatId,
    chats,
  });

  // Mirror the viewed chat into the generation-status store, as the web
  // ChatProvider does: opening a settled run consumes its terminal
  // notification, and the chat in view never carries an attention marker.
  useEffect(() => {
    useGenerationStatusStore.getState().setCurrentChatId(session.currentChatId);
  }, [session.currentChatId]);

  const resetMessagingForNewChat = useCallback(() => {
    useMessagingStore.getState().abortActiveSSE();
    useMessagingStore.getState().clearUserMessages();
    useMessagingStore.getState().resetStreaming();
    session.clearNewlyCreatedChatIdRef.current();
  }, [session.clearNewlyCreatedChatIdRef]);

  const createNewChat = useCallback(async () => {
    session.beginNewChat();
    resetMessagingForNewChat();
    return `temp-${Date.now()}`;
  }, [resetMessagingForNewChat, session]);
  const navigateToChat = useCallback(
    (chatId: string) => session.selectChat(chatId),
    [session],
  );
  const archiveChat = useCallback(
    async (chatId: string) => {
      let archived: ArchiveChatResponse;
      if (filters.statusFilter === "all") {
        // The archived-inclusive result set does not shrink, which is what
        // makes refetch-driven offset skew impossible — plain invalidate.
        archived = await archiveChatMutation({
          pathParams: { chatId },
          body: {},
        });
        void queryClient.invalidateQueries({
          queryKey: recentChatsQuery({}).queryKey,
        });
      } else {
        const rollback = await removeArchivedChatFromLists(queryClient, chatId);
        try {
          archived = await archiveChatMutation({
            pathParams: { chatId },
            body: {},
          });
        } catch (error) {
          rollback();
          throw error;
        }
      }
      const detailKey = chatDetailQuery({ pathParams: { chatId } }).queryKey;
      // Seeded before the refetch starts: leaving the open chat aborts it, and
      // query-core then restores what the cache held when it began.
      queryClient.setQueryData<ChatDetail>(
        detailKey,
        (detail) => detail && { ...detail, archived_at: archived.archived_at },
      );
      void queryClient.invalidateQueries({ queryKey: detailKey });
      // An archived chat carries no marker; cleared only on success so a
      // failed archive keeps the row's marker.
      useGenerationStatusStore.getState().clearStatus(chatId);
      if (session.currentChatId === chatId) {
        session.beginNewChat();
        resetMessagingForNewChat();
      }
    },
    [
      archiveChatMutation,
      filters.statusFilter,
      queryClient,
      resetMessagingForNewChat,
      session,
    ],
  );

  const unarchiveChat = useUnarchiveChat();
  const updateChatTitle = useUpdateChatTitle();

  // Seed the status store from the backend's running and pending-approval
  // markers, so generations started (or parked) elsewhere get an indicator
  // without waiting for a poll.
  useEffect(() => {
    seedGenerationStatusFromListing(chats);
  }, [chats]);

  const silentChatId = useFileUploadStore((state) => state.silentChatId);
  const {
    messages,
    isLoading: isMessagingLoading,
    isStreaming,
    pendingLabel,
    waitingForNetwork,
    isPendingResponse,
    isFinalizing,
    streamingContent,
    error: messagingError,
    sendMessage,
    editMessage,
    regenerateMessage,
    cancelMessage,
    continueToolApproval,
    refetch: refetchMessages,
    newlyCreatedChatId,
    clearNewlyCreatedChatId,
  } = useChatMessaging({
    chatId: session.effectiveChatId,
    silentChatId,
    platform,
    ...(session.viewKey !== undefined ? { viewKey: session.viewKey } : {}),
  });
  session.clearNewlyCreatedChatIdRef.current = clearNewlyCreatedChatId;

  useEffect(() => {
    if (newlyCreatedChatId && !session.currentChatId && !isPendingResponse) {
      useMessagingStore.getState().setNavigationTransition(true);
      session.adoptNewChatId(newlyCreatedChatId);
      clearNewlyCreatedChatId();
      setTimeout(() => {
        useMessagingStore.getState().setNavigationTransition(false);
      }, 100);
    }
  }, [clearNewlyCreatedChatId, isPendingResponse, newlyCreatedChatId, session]);

  useBudgetStatus();

  const {
    uploadFiles,
    isUploading,
    uploadedFiles,
    error: uploadError,
    clearFiles: clearUploadedFiles,
  } = useFileDropzone({
    acceptedFileTypes,
    multiple: true,
    chatId: session.effectiveChatId,
    onSilentChatCreated: () => {},
  });

  const isLoading = isHistoryLoading || isMessagingLoading;
  const error = historyError ?? messagingError;
  const { fetchNextPage, hasNextPage, isFetchingNextPage } = history;
  const fetchNextHistoryPage = useCallback(async () => {
    await fetchNextPage();
  }, [fetchNextPage]);
  const mountKey = useMemo(
    () => `new-chat-session-${session.newChatCounter}`,
    [session.newChatCounter],
  );

  // Unchanged messages keep their objects across streamed updates, and the
  // order stays the same array, so consumers can skip them.
  const transformedMessages = useStableChatMessages(
    useMemo(
      () =>
        Object.entries(messages || {}).reduce(
          (accumulator, [messageId, message]) => {
            const isStreamingMessage =
              message.role === "assistant" &&
              ((isStreaming && message.status === "sending") ||
                (!isStreaming &&
                  message.status === "complete" &&
                  message.id.includes("temp-")));

            if (isStreamingMessage) {
              const context = placeholderContext(
                message.id,
                pendingLabel,
                waitingForNetwork,
              );
              const isOptimisticPlaceholder =
                !isStreaming &&
                message.status === "sending" &&
                message.id.startsWith("temp-assistant-");
              accumulator[messageId] = {
                ...message,
                sender: message.role,
                authorId: "assistant_id",
                loading: {
                  state: isOptimisticPlaceholder
                    ? "thinking"
                    : isStreaming
                      ? "typing"
                      : "done",
                  ...(context ? { context } : {}),
                },
              };
            } else {
              accumulator[messageId] = mapMessageToUiMessage(message);
            }
            return accumulator;
          },
          {} as Record<string, AddinChatMessage>,
        ),
      [messages, isStreaming, pendingLabel, waitingForNetwork],
    ),
  );
  const messageOrder = useStableValue(
    useMemo(
      () =>
        Object.keys(transformedMessages).sort(
          (left, right) =>
            new Date(transformedMessages[left].createdAt).getTime() -
            new Date(transformedMessages[right].createdAt).getTime(),
        ),
      [transformedMessages],
    ),
  );

  const contextValue = useMemo<ChatContextValue>(() => {
    return {
      chats,
      pinnedChats: NO_PINNED_CHATS,
      currentChatId: session.currentChatId,
      isHistoryLoading,
      historyError,
      createNewChat,
      archiveChat,
      unarchiveChat,
      updateChatTitle,
      pinChat: pinNothing,
      navigateToChat,
      refetchHistory,
      fetchNextHistoryPage,
      hasNextHistoryPage: hasNextPage ?? false,
      isFetchingNextHistoryPage: isFetchingNextPage,
      messages: transformedMessages,
      messageOrder,
      isMessagingLoading,
      isStreaming,
      isPendingResponse,
      isFinalizing,
      streamingContent,
      messagingError,
      sendMessage,
      editMessage,
      regenerateMessage,
      cancelMessage,
      continueToolApproval,
      refetchMessages,
      uploadFiles,
      isUploading,
      uploadedFiles,
      uploadError,
      clearUploadedFiles,
      isLoading,
      error,
      silentChatId,
      newChatCounter: session.newChatCounter,
      mountKey,
      currentChatLastModel,
    };
  }, [
    archiveChat,
    cancelMessage,
    chats,
    continueToolApproval,
    clearUploadedFiles,
    createNewChat,
    currentChatLastModel,
    editMessage,
    error,
    fetchNextHistoryPage,
    hasNextPage,
    historyError,
    isFetchingNextPage,
    isFinalizing,
    isHistoryLoading,
    isLoading,
    isMessagingLoading,
    isPendingResponse,
    isStreaming,
    isUploading,
    messageOrder,
    messagingError,
    mountKey,
    navigateToChat,
    refetchHistory,
    refetchMessages,
    regenerateMessage,
    sendMessage,
    session.currentChatId,
    session.newChatCounter,
    silentChatId,
    streamingContent,
    transformedMessages,
    unarchiveChat,
    updateChatTitle,
    uploadError,
    uploadFiles,
    uploadedFiles,
  ]);

  return (
    <ChatContextProviders value={contextValue}>{children}</ChatContextProviders>
  );
}
