"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useInsertionEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { useBudgetStatus } from "@/hooks/budget/useBudgetStatus";
import {
  useChatHistory,
  useChatMessaging,
  useModelHistory,
} from "@/hooks/chat";
import { useGenerationStatusStore } from "@/hooks/chat/store/generationStatusStore";
import { useFileDropzone, useFileUploadStore } from "@/hooks/files";
import { isMessageBlockedByPromptInjection } from "@/types/chat";
import { mapMessageToUiMessage } from "@/utils/adapters/messageAdapter";
import { getSupportedFileTypes } from "@/utils/capabilitiesToFileTypes";
import {
  useStableChatMessages,
  useStableValue,
} from "@/utils/chat/stableValues";
import {
  createValueStore,
  useValueStore,
  useValueStoreSelector,
} from "@/utils/chat/valueStore";
import { waitingForConnectionText } from "@/utils/chat/waitingForConnection";

import { useChatInputFeature } from "./FeatureConfigProvider";
import { useFileCapabilitiesContext } from "./FileCapabilitiesProvider";

import type {
  SendHostMadeParts,
  SendMessagePreparation,
} from "@/hooks/chat/sendMessagePreparation";
import type { ContinueToolApprovalInput } from "@/hooks/chat/useChatMessaging";
import type {
  ChatsError,
  ChatMessagesError,
} from "@/lib/generated/v1betaApi/v1betaApiComponents";
import type { ErrorWrapper } from "@/lib/generated/v1betaApi/v1betaApiFetcher";
import type {
  FileUploadItem,
  ChatModel,
  ContentPart,
  DelegationRunMode,
} from "@/lib/generated/v1betaApi/v1betaApiSchemas";
import type { Message } from "@/types/chat";
import type { AssistantMention } from "@/utils/chat/assistantMentions";
import type { ValueStore, WritableValueStore } from "@/utils/chat/valueStore";
import type { FileType } from "@/utils/fileTypes";
import type { ReactNode } from "react";

// Constants removed - no longer needed for explicit navigation

// Define the ChatMessage type used by UI components
interface ChatMessage extends Message {
  sender: string;
  authorId: string;
  previous_message_id?: string;
  loading?: {
    state: "typing" | "thinking" | "done" | "error";
    context?: string;
  };
}

export interface ChatContextValue {
  // Chat history
  chats: ReturnType<typeof useChatHistory>["chats"];
  pinnedChats: ReturnType<typeof useChatHistory>["pinnedChats"];
  currentChatId: string | null;
  isHistoryLoading: boolean;
  historyError: ChatsError | null;
  createNewChat: () => Promise<string>;
  archiveChat: (chatId: string) => Promise<void>;
  unarchiveChat: (chatId: string) => Promise<void>;
  updateChatTitle: (
    chatId: string,
    titleByUserProvided?: string,
  ) => Promise<void>;
  pinChat: (chatId: string, isPinned: boolean) => Promise<void>;
  navigateToChat: (chatId: string) => void;
  refetchHistory: () => Promise<unknown>;
  fetchNextHistoryPage: () => Promise<unknown>;
  hasNextHistoryPage: boolean;
  isFetchingNextHistoryPage: boolean;

  // Messaging
  messages: Record<string, ChatMessage>;
  messageOrder: string[];
  isStreaming: boolean;
  isPendingResponse: boolean; // True immediately when send is clicked (for input disabling)
  isFinalizing: boolean;
  streamingContent: ContentPart[];
  isMessagingLoading: boolean;
  messagingError: Error | ChatMessagesError | null;
  sendMessage: (
    content: string,
    inputFileIds?: string[],
    modelId?: string,
    assistantId?: string,
    selectedFacetIds?: string[],
    actionFacet?: { id: string; args?: Record<string, string> },
    mentionedAssistants?: AssistantMention[],
    delegationRunMode?: DelegationRunMode,
    mcpWriteToolsEnabled?: boolean,
    disabledMcpServerIds?: string[],
    disabledMcpTools?: string[],
    prepare?: SendMessagePreparation,
    hostMade?: SendHostMadeParts,
  ) => Promise<string | undefined>;
  editMessage: (
    messageId: string,
    newContent: string,
    replaceInputFileIds?: string[],
    selectedFacetIds?: string[],
    actionFacet?: { id: string; args?: Record<string, string> },
    onAdmitted?: () => void,
  ) => Promise<void>;
  regenerateMessage: (
    currentMessageId: string,
    selectedFacetIds?: string[],
    actionFacet?: { id: string; args?: Record<string, string> },
  ) => Promise<void>;
  cancelMessage: () => void;
  /**
   * Resume a turn parked on an MCP tool approval. Optional: a host that does
   * not wire it makes the consent card fall back to buffering the
   * continuation itself, which keeps the card on screen until it ends.
   */
  continueToolApproval?: (input: ContinueToolApprovalInput) => Promise<void>;
  refetchMessages: () => Promise<unknown>;

  // File upload
  uploadFiles: (files: File[]) => Promise<FileUploadItem[] | undefined>;
  isUploading: boolean;
  uploadError: Error | string | null;
  uploadedFiles: FileUploadItem[];
  clearUploadedFiles: () => void;

  // Combined states
  isLoading: boolean;
  error: Error | ErrorWrapper<unknown> | null;

  // New state from store
  silentChatId: string | null;

  // New states for mount key logic
  newChatCounter: number;
  mountKey: string | number;

  // Model history (read-only historical context)
  currentChatLastModel: ChatModel | null;
}

type ChatTranscriptKey = "messages" | "messageOrder" | "streamingContent";

export type ChatTranscriptValue = Pick<ChatContextValue, ChatTranscriptKey>;

/** The chat context without the transcript, so it stays put while a reply streams. */
export type ChatSessionValue = Omit<ChatContextValue, ChatTranscriptKey> & {
  hasMessages: boolean;
  isLastMessageBlockedByPromptInjection: boolean;
  /** The latest transcript for event handlers; reading it does not subscribe. */
  getTranscript: () => ChatTranscriptValue;
};

/**
 * The chat, for readers outside the hooks. Its identity follows the session,
 * and its transcript fields read the latest transcript when they are read: a
 * reader sees the latest messages whenever it renders, but no longer
 * re-renders on every streamed token. `useChatContext` or `useChatTranscript`
 * re-render on every token.
 */
export const ChatContext = createContext<ChatContextValue | null>(null);

/** The session, for readers outside the hooks; it changes only with the session. */
export const ChatSessionContext = createContext<ChatSessionValue | null>(null);

/**
 * The transcript, for readers outside the hooks: one object for the provider's
 * lifetime whose fields read the latest transcript, so, as with `ChatContext`,
 * a reader sees the latest messages whenever it renders but is not re-rendered
 * by a token.
 */
export const ChatTranscriptContext = createContext<ChatTranscriptValue | null>(
  null,
);

interface ChatStores {
  value: WritableValueStore<ChatContextValue>;
  session: WritableValueStore<ChatSessionValue>;
  transcript: WritableValueStore<ChatTranscriptValue>;
}

// Stores rather than context values: a value that changes with every
// streamed token would make React search the whole chat below it for
// readers on each token, even though almost none of them read the messages.
const ChatStoresContext = createContext<ChatStores | null>(null);

const NO_STORE: ValueStore<null> = {
  get: () => null,
  subscribe: () => () => {},
};

const useStoredOrNull = <T,>(store: ValueStore<T> | undefined): T | null =>
  useValueStore<T | null>(store ?? NO_STORE);

const transcriptGetters = (
  getTranscript: () => ChatTranscriptValue,
): PropertyDescriptorMap => ({
  messages: { enumerable: true, get: () => getTranscript().messages },
  messageOrder: { enumerable: true, get: () => getTranscript().messageOrder },
  streamingContent: {
    enumerable: true,
    get: () => getTranscript().streamingContent,
  },
});

/** The whole chat; re-renders on every streamed token. */
export const useChatContext = () => {
  const context = useStoredOrNull(useContext(ChatStoresContext)?.value);
  if (!context) {
    throw new Error("useChatContext must be used within a ChatProvider");
  }
  return context;
};

export const useChatSession = () => {
  const session = useOptionalChatSession();
  if (!session) {
    throw new Error("useChatSession must be used within a ChatProvider");
  }
  return session;
};

/** The session, or null outside a chat provider (isolated stories and tests). */
export function useOptionalChatSession(): ChatSessionValue | null {
  return useStoredOrNull(useContext(ChatStoresContext)?.session);
}

/** The transcript; re-renders on every streamed token. */
export const useChatTranscript = () => {
  const transcript = useStoredOrNull(useContext(ChatStoresContext)?.transcript);
  if (!transcript) {
    throw new Error("useChatTranscript must be used within a ChatProvider");
  }
  return transcript;
};

/**
 * A value derived from the transcript, or from null outside a chat provider;
 * re-renders only when `isEqual` says the derived value changed, so tokens
 * streamed into other messages pass by.
 */
export function useChatTranscriptSelector<T>(
  select: (transcript: ChatTranscriptValue | null) => T,
  isEqual: (previous: T, next: T) => boolean = Object.is,
): T {
  return useValueStoreSelector<ChatTranscriptValue | null, T>(
    useContext(ChatStoresContext)?.transcript ?? NO_STORE,
    select,
    isEqual,
  );
}

/**
 * Provides a chat context value whole, for `useChatContext`, and in two
 * halves: the session, which keeps its identity while only messages change,
 * and the transcript, which changes on every streamed token.
 *
 * Readers get a new value right after this provider commits and before the
 * browser paints. A component that something else re-renders in the same pass
 * as the provider still renders, and runs its effects, with the previous
 * session and transcript; it gets the new ones in the pass that follows.
 */
export function ChatContextProviders({
  value,
  children,
}: {
  value: ChatContextValue;
  children: ReactNode;
}) {
  const { messages, messageOrder, streamingContent, ...rest } = value;
  const transcript = useMemo<ChatTranscriptValue>(
    () => ({ messages, messageOrder, streamingContent }),
    [messages, messageOrder, streamingContent],
  );
  const latestTranscript = useRef(transcript);
  useInsertionEffect(() => {
    latestTranscript.current = transcript;
  });
  const getTranscript = useCallback(() => latestTranscript.current, []);
  const session = useStableValue<ChatSessionValue>({
    ...rest,
    hasMessages: messageOrder.length > 0,
    isLastMessageBlockedByPromptInjection: isMessageBlockedByPromptInjection(
      messages[messageOrder[messageOrder.length - 1]],
    ),
    getTranscript,
  });
  const [stores] = useState<ChatStores>(() => ({
    value: createValueStore(value),
    session: createValueStore(session),
    transcript: createValueStore(transcript),
  }));
  // All three in one effect, so readers of any of them re-render together.
  useLayoutEffect(() => {
    stores.session.set(session);
    stores.transcript.set(transcript);
    stores.value.set(value);
  }, [stores, session, transcript, value]);
  const contextView = useMemo(
    () =>
      Object.defineProperties({ ...session }, transcriptGetters(getTranscript)),
    [session, getTranscript],
  ) as unknown as ChatContextValue;
  const transcriptView = useMemo(
    () => Object.defineProperties({}, transcriptGetters(getTranscript)),
    [getTranscript],
  ) as ChatTranscriptValue;

  return (
    <ChatStoresContext.Provider value={stores}>
      <ChatSessionContext.Provider value={session}>
        <ChatContext.Provider value={contextView}>
          <ChatTranscriptContext.Provider value={transcriptView}>
            {children}
          </ChatTranscriptContext.Provider>
        </ChatContext.Provider>
      </ChatSessionContext.Provider>
    </ChatStoresContext.Provider>
  );
}

interface ChatProviderProps {
  children: ReactNode;
  /**
   * Optional override for accepted file types.
   * If not provided, will derive from backend file capabilities.
   */
  acceptedFileTypes?: FileType[];
}

export function ChatProvider({
  children,
  acceptedFileTypes: acceptedFileTypesProp,
}: ChatProviderProps) {
  // Get file capabilities to derive accepted types
  const { capabilities } = useFileCapabilitiesContext();

  // Use provided types or derive from capabilities
  const acceptedFileTypes = useMemo(() => {
    if (acceptedFileTypesProp) {
      return acceptedFileTypesProp;
    }
    return getSupportedFileTypes(capabilities);
  }, [acceptedFileTypesProp, capabilities]);

  const { maxFiles: maxFilesPerMessage } = useChatInputFeature();

  // Get the chat history functionality
  const {
    chats,
    currentChatId,
    isLoading: isHistoryLoading,
    error: historyError,
    createNewChat: createNewChatFromHistory,
    archiveChat,
    unarchiveChat,
    updateChatTitle,
    navigateToChat,
    refetch: refetchHistory,
    fetchNextPage: fetchNextHistoryPage,
    hasNextPage: hasNextHistoryPage,
    isFetchingNextPage: isFetchingNextHistoryPage,
    isNewChatPending,
    pinnedChats,
    pinChat,
  } = useChatHistory();

  const [newChatCounter, setNewChatCounter] = useState(0);

  // Mirror the viewed chat into the generation-status store: terminal
  // indicators are suppressed for the chat the user is looking at.
  useEffect(() => {
    useGenerationStatusStore.getState().setCurrentChatId(currentChatId);
  }, [currentChatId]);

  // Use model history hook for historical model information
  const { currentChatLastModel } = useModelHistory({ currentChatId });

  // Custom createNewChat that also increments the counter
  const createNewChat = useMemo(() => {
    return async () => {
      setNewChatCounter((prev) => prev + 1);
      // When a genuinely new chat is created, we expect a new mount key based on the counter.
      // If an existing chat is loaded, and newChatCounter is 0, it uses chatId.
      return createNewChatFromHistory();
    };
  }, [createNewChatFromHistory]);

  // Calculate the mount key based on the amount of new chats created.
  // This allows us to keep the chat component mounted across navigation.
  const mountKey = useMemo(() => {
    return `new-chat-session-${newChatCounter}`;
  }, [newChatCounter]);

  // Get silentChatId directly from the store
  const silentChatId = useFileUploadStore((state) => state.silentChatId);

  // Get the messaging functionality for the current chat
  const {
    messages,
    isLoading: isMessagingLoading,
    isStreaming,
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
  } = useChatMessaging({
    chatId: isNewChatPending ? null : currentChatId,
    silentChatId: silentChatId,
  });

  // Removed newlyCreatedChatId store access - now handled in explicit navigation

  // Removed automatic navigation logic - now handled explicitly in message completion

  // Budget/Usage tracking: Initialize on mount and auto-refresh after streaming
  // The query is fetched on mount and automatically refreshed via query invalidation
  // in useChatMessaging's handleRefetchAndClear function after streaming completes.
  useBudgetStatus(); // Fetches on mount, caches result, auto-refreshes after messages

  // Get file upload functionality
  const {
    uploadFiles,
    isUploading,
    uploadedFiles,
    error: uploadError,
    clearFiles: clearUploadedFiles,
  } = useFileDropzone({
    acceptedFileTypes,
    multiple: true,
    maxFiles: maxFilesPerMessage,
    chatId: currentChatId,
    onSilentChatCreated: () => {
      // Callback no longer needed for explicit navigation
    },
  });

  // Combine loading states and errors
  const isLoading = isHistoryLoading || isMessagingLoading;
  const error = historyError ?? messagingError;

  // Unchanged messages keep their objects across streamed updates, so the
  // transcript's consumers can skip them; the order stays the same array too.
  const transformedMessages = useStableChatMessages(
    useMemo(
      () =>
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- isUserMessage can be undefined based on props type
        Object.entries(messages || {}).reduce(
          (acc, [id, msg]) => {
            // Check if this is a streaming message (either actively streaming or completed but waiting for real message)
            const isStreamingMessage =
              msg.role === "assistant" &&
              ((isStreaming && msg.status === "sending") || // Actively streaming
                (!isStreaming &&
                  msg.status === "complete" &&
                  msg.id.includes("temp-"))); // Streaming completed but placeholder

            if (isStreamingMessage) {
              // Determine loading state based on streaming status
              // "thinking" - optimistic placeholder before backend confirms (isStreaming=false, status="sending", temp ID)
              // "typing" - backend confirmed and actively streaming (isStreaming=true)
              // "done" - streaming completed, waiting for refetch
              const isOptimisticPlaceholder =
                !isStreaming &&
                msg.status === "sending" &&
                msg.id.startsWith("temp-assistant-");
              const loadingState = isOptimisticPlaceholder
                ? "thinking"
                : isStreaming
                  ? "typing"
                  : "done";

              acc[id] = {
                ...msg,
                sender: msg.role,
                authorId: "assistant_id",
                loading: {
                  state: loadingState,
                  ...(waitingForNetwork && msg.id.startsWith("temp-assistant-")
                    ? { context: waitingForConnectionText() }
                    : {}),
                },
              };
            } else {
              acc[id] = mapMessageToUiMessage(msg);
            }
            return acc;
          },
          {} as Record<string, ChatMessage>,
        ),
      [messages, isStreaming, waitingForNetwork],
    ),
  );
  const orderedMessageIds = useStableValue(
    useMemo(
      () =>
        // With the refetch pattern, we prioritize server ordering
        // and just sort by created timestamp for simplicity
        Object.keys(transformedMessages).sort(
          (a, b) =>
            new Date(transformedMessages[a].createdAt).getTime() -
            new Date(transformedMessages[b].createdAt).getTime(),
        ),
      [transformedMessages],
    ),
  );

  // Memoize the context value to prevent unnecessary re-renders
  const contextValue = useMemo(() => {
    return {
      // Chat history
      chats,
      pinnedChats,
      currentChatId,
      isHistoryLoading,
      historyError,
      createNewChat,
      archiveChat,
      unarchiveChat,
      updateChatTitle,
      pinChat,
      navigateToChat,
      refetchHistory,
      fetchNextHistoryPage,
      hasNextHistoryPage: Boolean(hasNextHistoryPage),
      isFetchingNextHistoryPage,

      // Messaging
      messages: transformedMessages,
      messageOrder: orderedMessageIds, // Add the ordered message IDs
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

      // File upload
      uploadFiles,
      isUploading,
      uploadedFiles,
      uploadError,
      clearUploadedFiles,

      // Combined states
      isLoading,
      error,

      // New state from store
      silentChatId,

      // New states for mount key logic
      newChatCounter,
      mountKey,

      // Model history (read-only historical context)
      currentChatLastModel,
    };
  }, [
    // Chat history dependencies
    chats,
    pinnedChats,
    currentChatId,
    isHistoryLoading,
    historyError,
    createNewChat,
    archiveChat,
    unarchiveChat,
    updateChatTitle,
    pinChat,
    navigateToChat,
    refetchHistory,
    fetchNextHistoryPage,
    hasNextHistoryPage,
    isFetchingNextHistoryPage,

    // Messaging dependencies
    transformedMessages,
    orderedMessageIds,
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

    // File upload dependencies
    uploadFiles,
    isUploading,
    uploadedFiles,
    uploadError,
    clearUploadedFiles,

    // Combined states
    isLoading,
    error,

    // New state from store
    silentChatId,

    // New states for mount key logic
    newChatCounter,
    mountKey,

    // Model history dependencies
    currentChatLastModel,
  ]);

  return (
    <ChatContextProviders value={contextValue}>{children}</ChatContextProviders>
  );
}
