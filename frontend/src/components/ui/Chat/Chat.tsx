import { t } from "@lingui/core/macro";
import { skipToken, useQueryClient } from "@tanstack/react-query";
import clsx from "clsx";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { FilePreviewModal } from "@/components/ui/Modal/FilePreviewModal";
import {
  componentRegistry,
  resolveComponentOverride,
} from "@/config/componentRegistry";
import {
  useActiveModelSelection,
  useChatActions,
  useModelSwitches,
  useStandardMessageActions,
} from "@/hooks/chat";
import { useCompactionStore } from "@/hooks/chat/store/compactionStore";
import { useChatCanEdit } from "@/hooks/chat/useChatCanEdit";
import { useChatReasoningEffort } from "@/hooks/chat/useChatReasoningEffort";
import { useApplyComposerPreset } from "@/hooks/chat/useComposerPreset";
import { useMessageFeedback } from "@/hooks/chat/useMessageFeedback";
import { useSendEssentials } from "@/hooks/chat/useSendEssentials";
import { useConversationDropzone } from "@/hooks/files/useConversationDropzone";
import { useFileUploadWithTokenCheck } from "@/hooks/files/useFileUploadWithTokenCheck";
import { useSharedItemsIntoComposer } from "@/hooks/files/useSharedItemsIntoComposer";
import { useSidebar, useFilePreviewModal } from "@/hooks/ui";
import { useMergedRef } from "@/hooks/ui/useMergedRef";
import { useChatShareLink } from "@/hooks/useChatShareLink";
import { useProfile } from "@/hooks/useProfile";
import { useIsNarrowTouchScreen } from "@/hooks/useResponsive";
import {
  chatMessagesQuery,
  useChatDetail,
} from "@/lib/generated/v1betaApi/v1betaApiComponents";
import { useAppLayout } from "@/lib/shell/appLayout";
import { useNativeColumn } from "@/lib/shell/panel/nativeColumn";
import { topBarButtonsOffered } from "@/lib/shell/topBar/useTopBarButtons";
import { useSystemGlass } from "@/lib/shellSystemGlass";
import { useChatSession, useChatTranscript } from "@/providers/ChatProvider";
import {
  useChatInputFeature,
  useChatSharingFeature,
  usePinnedChatsFeature,
  useSidebarFeature,
  useUploadFeature,
} from "@/providers/FeatureConfigProvider";
import { isMessageBlockedByPromptInjection } from "@/types/chat";
import { mapRecentChatToSession } from "@/utils/chat/recentChatSession";
import { createLogger } from "@/utils/debugLogger";

import { ChatEmptyStateLayout } from "./ChatEmptyStateLayout";
import { ChatHistorySidebar } from "./ChatHistorySidebar";
import { ChatInput } from "./ChatInput";
import {
  ChatInputControlsProvider,
  type AppendToDraftOptions,
  type ChatInputControlsHandle,
  type DraftMessageOptions,
} from "./ChatInputControlsContext";
import { ChatMessage as ChatMessageComponent } from "./ChatMessage";
import { ChatShareDialog } from "./ChatShareDialog";
import { ChatUsageAdvisory } from "./ChatUsageAdvisory";
import { DelegatedRunsSection } from "./DelegatedRunsSection";
import { EditChatTitleDialog } from "./EditChatTitleDialog";
import { FloatingShareButton } from "./FloatingShareButton";
import { dismissChatActionFailure, runChatAction } from "./chatActionFeedback";
import { useSidebarPage } from "./sidebarPage";
import { Button } from "../Controls/Button";
import { ChatErrorBoundary } from "../Feedback/ChatErrorBoundary";
import { FeedbackCommentDialog } from "../Feedback/FeedbackCommentDialog";
import { FeedbackViewDialog } from "../Feedback/FeedbackViewDialog";
import { DefaultMessageControls } from "../Message/DefaultMessageControls";
import { MessageEditProvider } from "../MessageList/MessageEditContext";
import { MessageList } from "../MessageList/MessageList";
import { DocumentIcon, ShareIcon } from "../icons";

import type { ChatMessage, MessageListProps } from "../MessageList/MessageList";
import type {
  FileUploadItem,
  ChatModel,
  DelegationRunMode,
  FacetInfo,
  UserProfile,
} from "@/lib/generated/v1betaApi/v1betaApiSchemas";
import type { ChatSession } from "@/types/chat";
import type {
  MessageAction,
  MessageControlsComponent,
  MessageControlsContext,
} from "@/types/message-controls";
import type { AssistantMention } from "@/utils/chat/assistantMentions";
import type { FileType } from "@/utils/fileTypes";
import type React from "react";

// Create logger for this component
const logger = createLogger("UI", "Chat");

export interface ChatProps {
  /**
   * Messages to display. Omit both to read them from the ChatProvider, which
   * keeps the rest of the chat from re-rendering on every streamed token.
   */
  messages?: Record<string, ChatMessage>;
  /**
   * Order of message IDs
   */
  messageOrder?: string[];
  className?: string;
  /**
   * Layout configuration
   */
  layout?: "default" | "compact" | "comfortable";
  /**
   * Maximum width of messages
   */
  maxWidth?: number;
  /**
   * Whether to show avatars
   */
  showAvatars?: boolean;
  /**
   * Whether to show timestamps
   */
  showTimestamps?: boolean;
  // New unified handler
  onMessageAction?: (action: MessageAction) => Promise<boolean>;
  // Context for controls
  controlsContext: MessageControlsContext;
  // Optional custom controls component
  messageControls?: MessageControlsComponent;
  onNewChat?: () => void;
  onRegenerate?: () => void;
  // Sidebar collapsed state is now handled by context, so these are optional
  sidebarCollapsed?: boolean;
  onToggleCollapse?: () => void;
  /** Optional array of accepted file types */
  acceptedFileTypes?: FileType[];
  /** Optional custom session select handler to override default behavior */
  customSessionSelect?: (sessionId: string) => void;
  /** Optional custom component to show when there are no messages */
  emptyStateComponent?: React.ReactNode;
  /** Optional supplementary empty-state content rendered on the composer's far side from `emptyStateComponent` */
  emptyStateBelowComponent?: React.ReactNode;
  /** Force the centered empty-state layout regardless of feature config */
  forceCenteredEmptyState?: boolean;
  /** Optional content rendered at the top of the conversation area */
  topContent?: React.ReactNode;
  /**
   * Closes the composer while the chat cannot accept a message — a delegated
   * run its delegate is still writing, or an archived one. The backend
   * refuses both with a 409; the surface explaining why belongs in
   * `topContent`, not in a toast the user triggers by trying.
   */
  composerDisabled?: boolean;
  /** Optional override for the display name of user-authored messages */
  userMessageDisplayName?: string;
  /** Optional override for the profile of user-authored messages */
  userMessageProfile?: UserProfile;
  /** Optional assistant ID for context-aware sending */
  assistantId?: string;
  /** Optional initial model to use (overrides chat history model) */
  initialModelOverride?: ChatModel | null;
  /** Optional assistant default files to include for erato-file link resolution */
  assistantFiles?: FileUploadItem[];
  /** Optional default facets configured for the assistant backing this chat */
  assistantConfiguredFacetIds?: string[];
  /** Whether the assistant facet selection is enforced for derived chats */
  assistantFacetSettingsEnforced?: boolean;
  /** Whether the chat should be rendered in read-only mode */
  readOnly?: boolean;
}

type ChatTranscriptListProps = Omit<
  MessageListProps,
  "messages" | "messageOrder" | "modelSwitches" | "onMessageAction"
> & {
  messages?: Record<string, ChatMessage>;
  messageOrder?: string[];
  availableModels: Parameters<typeof useModelSwitches>[2];
  messageActions: Omit<
    Parameters<typeof useStandardMessageActions>[0],
    "messages"
  >;
};

/** The part of `Chat` that needs the messages, and so renders per streamed token. */
function ChatTranscriptList({
  messages: messagesProp,
  messageOrder: messageOrderProp,
  availableModels,
  messageActions,
  ...listProps
}: ChatTranscriptListProps) {
  const transcript = useChatTranscript();
  const messages = messagesProp ?? transcript.messages;
  const messageOrder = messageOrderProp ?? transcript.messageOrder;
  const modelSwitches = useModelSwitches(
    messages,
    messageOrder,
    availableModels,
  );
  const onMessageAction = useStandardMessageActions({
    messages,
    ...messageActions,
  });

  return (
    <MessageList
      {...listProps}
      messages={messages}
      messageOrder={messageOrder}
      modelSwitches={modelSwitches}
      onMessageAction={onMessageAction}
      useVirtualization={messageOrder.length > 30}
    />
  );
}

/**
 * Main Chat component that integrates chat UI, history, and messaging functionality.
 * This is the top-level component that coordinates all chat-related components.
 */
const NO_FACETS: readonly FacetInfo[] = [];
const NO_MODELS: readonly ChatModel[] = [];

export const Chat = ({
  messages: messagesProp,
  messageOrder: messageOrderProp,
  className,
  layout = "default",
  maxWidth,
  showAvatars = false,
  showTimestamps = true,
  onMessageAction,
  controlsContext,
  messageControls,
  onNewChat,
  onRegenerate,
  // Prefix unused props with underscore
  sidebarCollapsed: _sidebarCollapsed,
  onToggleCollapse: _onToggleCollapse,
  acceptedFileTypes,
  customSessionSelect,
  emptyStateComponent,
  emptyStateBelowComponent,
  forceCenteredEmptyState = false,
  topContent,
  composerDisabled = false,
  userMessageDisplayName,
  userMessageProfile,
  assistantId,
  initialModelOverride,
  assistantFiles = [],
  assistantConfiguredFacetIds,
  assistantFacetSettingsEnforced = false,
  readOnly = false,
}: ChatProps) => {
  // Use the sidebar context
  const {
    isOpen: sidebarCollapsed,
    toggle: onToggleCollapse,
    collapsedMode,
  } = useSidebar();

  const chatInputControlsRef = useRef<ChatInputControlsHandle | null>(null);
  const chatInputControls = useMemo(
    () => ({
      setDraftMessage: (message: string, options?: DraftMessageOptions) => {
        chatInputControlsRef.current?.setDraftMessage(message, options);
      },
      appendToDraft: (block: string, options?: AppendToDraftOptions) => {
        chatInputControlsRef.current?.appendToDraft?.(block, options);
      },
      focusInput: () => {
        chatInputControlsRef.current?.focusInput();
      },
      setSelectedFacetIds: (facetIds: string[]) => {
        chatInputControlsRef.current?.setSelectedFacetIds(facetIds);
      },
      setSelectedChatProviderId: (chatProviderId: string) => {
        chatInputControlsRef.current?.setSelectedChatProviderId(chatProviderId);
      },
      toggleFacetId: (facetId: string) => {
        chatInputControlsRef.current?.toggleFacetId(facetId);
      },
      addUploadedFiles: (files: FileUploadItem[]) => {
        chatInputControlsRef.current?.addUploadedFiles(files);
      },
      removeUploadedFiles: (fileIds: string[]) => {
        chatInputControlsRef.current?.removeUploadedFiles(fileIds);
      },
      clearQueuedMessage: () => {
        chatInputControlsRef.current?.clearQueuedMessage();
      },
    }),
    [],
  );
  useApplyComposerPreset(chatInputControlsRef);

  // Resolve message controls from registry if not explicitly provided
  const resolvedMessageControls = useMemo(
    () =>
      (messageControls ??
        resolveComponentOverride(
          componentRegistry.MessageControls,
          DefaultMessageControls,
        )) as MessageControlsComponent,
    [messageControls],
  );

  // Resolve message renderer from registry
  const resolvedMessageRenderer = useMemo(
    () =>
      resolveComponentOverride(
        componentRegistry.ChatMessageRenderer,
        ChatMessageComponent,
      ),
    [],
  );
  const TopLeftAccessory = componentRegistry.ChatTopLeftAccessory;

  // Get chat data and actions from context provider
  const {
    sendMessage,
    editMessage,
    regenerateMessage,
    isMessagingLoading: chatLoading,
    isPendingResponse,
    chats: chatHistory,
    currentChatId,
    navigateToChat: switchSession,
    archiveChat,
    unarchiveChat,
    updateChatTitle,
    pinChat,
    pinnedChats: pinnedChatHistory,
    createNewChat: createChat,
    isHistoryLoading: chatHistoryLoading,
    historyError: chatHistoryError,
    refetchHistory: refreshChats,
    fetchNextHistoryPage,
    hasNextHistoryPage,
    isFetchingNextHistoryPage,
    currentChatLastModel,
    hasMessages: sessionHasMessages,
    isLastMessageBlockedByPromptInjection: sessionLastMessageBlocked,
  } = useChatSession();

  const {
    availableModels,
    selectedModel,
    setSelectedModel,
    isSelectionReady,
    isModelsLoaded,
  } = useActiveModelSelection({
    initialModel: initialModelOverride ?? currentChatLastModel,
  });
  // Edit and regenerate wait for the models and tools, like the composer's
  // send (which shows a failed list's retry).
  const { ready: sendEssentialsReady } = useSendEssentials({
    isSelectionReady,
    isModelsLoaded,
    availableModels,
  });
  // A kit's top-left accessory draws the model picker in place of the
  // composer's, so it gets the levels here. The tools are the composer's own
  // state, so its "Default" names the model's level, not a tool's.
  const reasoningEffort = useChatReasoningEffort({
    chatId: currentChatId,
    models: TopLeftAccessory ? availableModels : NO_MODELS,
    selectedFacets: NO_FACETS,
  });
  const { emptyStateLayout, maxFiles } = useChatInputFeature();

  const { uploadFiles, uploadError, isUploading } = useFileUploadWithTokenCheck(
    {
      message: "",
      chatId: currentChatId,
      assistantId,
      chatProviderId: selectedModel?.chat_provider_id ?? undefined,
      acceptedFileTypes,
      multiple: true,
      maxFiles,
    },
  );

  const {
    enabled: uploadsEnabled,
    maxSizeBytes,
    maxSizeFormatted,
  } = useUploadFeature();

  const { profile } = useProfile();
  const { enabled: chatSharingEnabled } = useChatSharingFeature();
  const { enabled: pinnedChatsEnabled, maxItems: pinnedChatsLimit } =
    usePinnedChatsFeature();

  // Get sidebar feature configuration
  const { chatHistoryShowMetadata } = useSidebarFeature();

  // Convert the chat history data to the format expected by the sidebar
  const sessions: ChatSession[] = useMemo(
    () =>
      Array.isArray(chatHistory) ? chatHistory.map(mapRecentChatToSession) : [],
    [chatHistory],
  );
  const pinnedSessions: ChatSession[] = useMemo(
    () => pinnedChatHistory.map(mapRecentChatToSession),
    [pinnedChatHistory],
  );

  const { data: currentChat } = useChatDetail(
    currentChatId ? { pathParams: { chatId: currentChatId } } : skipToken,
  );
  // Edit, regenerate and Share are writes, so they follow the composer's lock:
  // a run its delegate is still writing refuses them exactly as it refuses a send.
  const canEditForCurrentChat =
    useChatCanEdit(currentChatId) && !composerDisabled;
  const isCompacting = useCompactionStore(
    (state) => !!currentChatId && state.pending[currentChatId] === true,
  );
  // A host passing its own transcript gets the same derived state from it.
  const hasMessages = messageOrderProp
    ? messageOrderProp.length > 0
    : sessionHasMessages;
  const isLastMessageBlockedByPromptInjection =
    messagesProp && messageOrderProp
      ? isMessageBlockedByPromptInjection(
          messagesProp[messageOrderProp[messageOrderProp.length - 1]],
        )
      : sessionLastMessageBlocked;
  const { shareLink: currentChatShareLink } = useChatShareLink(
    chatSharingEnabled && currentChatId && hasMessages ? currentChatId : null,
  );

  const currentChatLastSelectedFacets = currentChat?.last_selected_facets;

  const effectiveInitialSelectedFacetIds = useMemo(() => {
    if (assistantFacetSettingsEnforced) {
      return assistantConfiguredFacetIds ?? [];
    }

    if (currentChatLastSelectedFacets !== undefined) {
      return currentChatLastSelectedFacets;
    }

    return assistantConfiguredFacetIds;
  }, [
    assistantConfiguredFacetIds,
    assistantFacetSettingsEnforced,
    currentChatLastSelectedFacets,
  ]);

  const [activeSelectedFacetIds, setActiveSelectedFacetIds] = useState<
    string[]
  >(effectiveInitialSelectedFacetIds ?? []);

  useEffect(() => {
    setActiveSelectedFacetIds(effectiveInitialSelectedFacetIds ?? []);
  }, [currentChatId, effectiveInitialSelectedFacetIds]);

  // Use chat actions hook for handlers
  const { handleSendMessage: baseHandleSendMessage, handleMessageAction } =
    useChatActions({
      switchSession,
      sendMessage,
      onMessageAction,
    });

  const handleSendMessage = useCallback(
    (
      message: string,
      inputFileIds?: string[],
      modelId?: string,
      selectedFacetIds?: string[],
      mentionedAssistants?: AssistantMention[],
      delegationRunMode?: DelegationRunMode,
      mcpWriteToolsEnabled?: boolean,
      disabledMcpServerIds?: string[],
      disabledMcpTools?: string[],
    ) => {
      logger.log("[CHAT_FLOW] Chat - handleSendMessage called", {
        files: inputFileIds,
        model: modelId,
        assistantId,
        selectedFacetIds,
        mentionedAssistants,
        delegationRunMode,
        mcpWriteToolsEnabled,
        disabledMcpServerIds,
        disabledMcpTools,
      });

      baseHandleSendMessage(
        message,
        inputFileIds,
        modelId,
        assistantId,
        selectedFacetIds,
        mentionedAssistants,
        delegationRunMode,
        mcpWriteToolsEnabled,
        disabledMcpServerIds,
        disabledMcpTools,
      ).catch((error) => {
        logger.log("[CHAT_FLOW] Error sending message:", error);
      });
    },
    [baseHandleSendMessage, assistantId],
  );

  const [editingMessageId, setEditingMessageId] = useState<string | null>(null);

  const cancelEdit = useCallback(() => setEditingMessageId(null), []);

  const handleEditSubmit = useCallback(
    (messageId: string, newContent: string, replaceInputFileIds: string[]) => {
      // `editMessage` drops the submission while a turn is in flight, so bail
      // before the destructive steps rather than closing the editor on a no-op.
      if (isPendingResponse || !sendEssentialsReady) {
        return;
      }
      // The queued follow-up was written against the branch this edit
      // supersedes, so it must not auto-send into the new one.
      chatInputControlsRef.current?.clearQueuedMessage();
      // `action_facet` is deliberately not passed: the backend restores the
      // edited message's own stored facet, while the composer holds whatever
      // is currently selected.
      void editMessage(
        messageId,
        newContent,
        replaceInputFileIds,
        activeSelectedFacetIds,
        undefined,
        () => setEditingMessageId(null),
      );
    },
    [
      activeSelectedFacetIds,
      editMessage,
      isPendingResponse,
      sendEssentialsReady,
    ],
  );

  const messageEditValue = useMemo(
    () => ({
      editingMessageId,
      beginEdit: setEditingMessageId,
      cancelEdit,
      submitEdit: handleEditSubmit,
      isStreaming: isPendingResponse,
      isSendWaiting: !sendEssentialsReady,
      chatId: currentChatId,
      assistantId,
      chatProviderId: selectedModel?.chat_provider_id,
    }),
    [
      assistantId,
      cancelEdit,
      currentChatId,
      editingMessageId,
      handleEditSubmit,
      isPendingResponse,
      selectedModel?.chat_provider_id,
      sendEssentialsReady,
    ],
  );

  const handleRegenerate = useCallback(
    (assistantMessageId: string) => {
      if (!sendEssentialsReady) return;
      void regenerateMessage(assistantMessageId, activeSelectedFacetIds);
    },
    [activeSelectedFacetIds, regenerateMessage, sendEssentialsReady],
  );

  // Handler for when the error boundary resets
  const handleErrorReset = useCallback(() => {
    // Refresh chats on error reset
    void refreshChats();
  }, [refreshChats]);

  // Handle session select with void return type
  const handleSessionSelectWrapper = useCallback(
    (sessionId: string) => {
      logger.log(
        `[CHAT_FLOW] Handling session select in Chat component for session: ${sessionId}`,
      );
      // Call handleSessionSelect or directly use switchSession if that's not working
      if (customSessionSelect) {
        customSessionSelect(sessionId);
      } else {
        logger.log(
          `[CHAT_FLOW] Directly calling switchSession with ID: ${sessionId}`,
        );
        switchSession(sessionId);
      }
    },
    [customSessionSelect, switchSession],
  );

  // Handle archiving a session
  const handleArchiveSession = useCallback(
    (sessionId: string) => {
      void runChatAction("archive", sessionId, () => archiveChat(sessionId));
    },
    [archiveChat],
  );

  const handleUnarchiveSession = useCallback(
    (sessionId: string) => {
      void runChatAction("unarchive", sessionId, () =>
        unarchiveChat(sessionId),
      );
    },
    [unarchiveChat],
  );

  const [titleDialogChatId, setTitleDialogChatId] = useState<string | null>(
    null,
  );
  const [shareDialogChatId, setShareDialogChatId] = useState<string | null>(
    null,
  );
  const [isUpdatingChatTitle, setIsUpdatingChatTitle] = useState(false);
  const [isAudioMode, setIsAudioMode] = useState(false);

  const handleEditTitleSession = useCallback((sessionId: string) => {
    setTitleDialogChatId(sessionId);
  }, []);

  const handleCloseEditTitleDialog = useCallback(() => {
    if (isUpdatingChatTitle) return;
    if (titleDialogChatId) {
      dismissChatActionFailure("rename", titleDialogChatId);
    }
    setTitleDialogChatId(null);
  }, [isUpdatingChatTitle, titleDialogChatId]);
  const handleOpenShareDialog = useCallback((chatId: string) => {
    setShareDialogChatId(chatId);
  }, []);
  const handleCloseShareDialog = useCallback(() => {
    setShareDialogChatId(null);
  }, []);

  const activeTitleDialogSession = useMemo(
    () =>
      pinnedSessions.find((session) => session.id === titleDialogChatId) ??
      sessions.find((session) => session.id === titleDialogChatId) ??
      null,
    [pinnedSessions, sessions, titleDialogChatId],
  );

  const handleSubmitEditTitleDialog = useCallback(
    async (title: string) => {
      if (!titleDialogChatId) {
        return;
      }

      try {
        setIsUpdatingChatTitle(true);
        // updateChatTitle already invalidates the recent-chats query, which
        // refetches every loaded page — no extra refetch needed here.
        if (
          await runChatAction("rename", titleDialogChatId, () =>
            updateChatTitle(titleDialogChatId, title),
          )
        ) {
          setTitleDialogChatId(null);
        }
      } finally {
        setIsUpdatingChatTitle(false);
      }
    },
    [titleDialogChatId, updateChatTitle],
  );

  // Function to capture the scrollToBottom from MessageList
  const scrollToBottomRef = useRef<(() => void) | null>(null);
  const handleMessageListRef = useCallback((scrollToBottom: () => void) => {
    scrollToBottomRef.current = scrollToBottom;
  }, []);

  // Handle creating a new chat
  const handleNewChat = useCallback(async () => {
    logger.log("[CHAT_FLOW] New chat button clicked");

    try {
      if (onNewChat) {
        // Use custom handler if provided
        onNewChat();
      } else {
        // Otherwise use the default behavior from context
        // Don't chain with then() - use await for cleaner flow
        await createChat();
        logger.log("[CHAT_FLOW] New chat creation completed");
      }
    } catch (error) {
      logger.log("[CHAT_FLOW] Error creating new chat:", error);
    }
  }, [onNewChat, createChat]);

  // The sidebar is memoized; per-render handlers would re-render it, and every
  // history row with it, on each streamed token.
  const handleSidebarNewChat = useCallback(() => {
    void handleNewChat();
  }, [handleNewChat]);
  const handleSessionPin = useCallback(
    (sessionId: string, isPinned: boolean) => {
      void runChatAction(isPinned ? "pin" : "unpin", sessionId, () =>
        pinChat(sessionId, isPinned),
      );
    },
    [pinChat],
  );
  const handleLoadMoreSessions = useCallback(() => {
    void fetchNextHistoryPage();
  }, [fetchNextHistoryPage]);

  // Use the file preview modal hook
  const {
    isPreviewModalOpen,
    fileToPreview,
    relatedFiles: previewRelatedFiles,
    openPreviewModal,
    closePreviewModal,
  } = useFilePreviewModal();

  // Query client for cache invalidation after feedback submission
  const queryClient = useQueryClient();

  // Callback to invalidate chat messages cache after feedback submission
  const handleFeedbackSuccess = useCallback(() => {
    if (currentChatId) {
      void queryClient.invalidateQueries({
        queryKey: chatMessagesQuery({
          pathParams: { chatId: currentChatId },
        }).queryKey,
      });
    }
  }, [queryClient, currentChatId]);

  // Use the message feedback hook for all feedback-related logic
  const {
    feedbackDialogState,
    feedbackViewDialogState,
    feedbackConfig,
    handleFeedbackSubmit,
    handleFeedbackViewDialogRemove,
    closeFeedbackDialog,
    closeFeedbackViewDialog,
    handleFeedbackDialogSubmit,
    openFeedbackDialog,
    openFeedbackViewDialog,
    switchToEditMode,
    canEditFeedback,
  } = useMessageFeedback({
    onFeedbackSuccess: handleFeedbackSuccess,
  });

  const messageActions = {
    onBeginEdit: setEditingMessageId,
    handleRegenerate,
    handleFeedbackSubmit,
    feedbackConfig,
    openFeedbackDialog,
    onUnhandledAction: handleMessageAction,
  };

  // Restore placeholder definitions for props passed to MessageList
  const hasOlderMessages = false;
  const loadOlderMessages = () => {
    // Pagination not yet implemented
  };

  // Restore a basic handleFileAttachments function needed by ChatInput
  const handleFileAttachments = useCallback((files: FileUploadItem[]) => {
    logger.log(
      `handleFileAttachments in Chat.tsx called with: ${files.length} files. (Currently only enables button rendering)`,
    );
    // This function might be needed later if we want Chat.tsx
    // to be aware of files attached in ChatInput before sending.
    // For now, its presence enables the button in ChatInput.
  }, []);

  const handleDropUploaded = useCallback((uploaded: FileUploadItem[]) => {
    chatInputControlsRef.current?.addUploadedFiles(uploaded);
  }, []);

  const {
    getRootProps: getConversationDropzoneRootProps,
    getInputProps: getConversationDropzoneInputProps,
    isDragActive,
    isDragAccept,
  } = useConversationDropzone({
    uploadFiles,
    onUploaded: handleDropUploaded,
    acceptedFileTypes,
    isUploading,
    disabled: composerDisabled,
    maxSize: maxSizeBytes,
    maxSizeFormatted,
  });

  useSharedItemsIntoComposer({
    ready:
      !readOnly &&
      !composerDisabled &&
      !isLastMessageBlockedByPromptInjection &&
      !chatLoading &&
      !isUploading,
    uploadFiles,
    addUploadedFiles: chatInputControls.addUploadedFiles,
    appendToDraft: chatInputControls.appendToDraft,
    uploadsEnabled,
    maxSizeBytes,
    maxSizeFormatted,
  });

  if (process.env.NODE_ENV === "development") {
    logger.log(
      `Chat.tsx rendering. chatLoading: ${chatLoading}, currentChatId: ${currentChatId ?? ""}, sidebarCollapsed: ${sidebarCollapsed}, hasMessages: ${hasMessages}`,
    );
  }

  // A closed composer drops the welcome: its starter prompts fill a composer
  // that cannot send, and the centered layout hides `topContent` with it.
  const showEmptyState =
    !!emptyStateComponent &&
    !hasMessages &&
    !chatLoading &&
    !isPendingResponse &&
    !composerDisabled &&
    editingMessageId === null;
  const centeredEmpty =
    (forceCenteredEmptyState || emptyStateLayout === "centered") &&
    showEmptyState;
  const bottomEmpty = !centeredEmpty && showEmptyState;
  const layoutMode = centeredEmpty
    ? "centered"
    : bottomEmpty
      ? "bottom"
      : "conversation";
  const canShareCurrentChat =
    chatSharingEnabled &&
    !!currentChatId &&
    hasMessages &&
    canEditForCurrentChat;
  // In the app on a phone the top buttons float over the chat as round glass
  // controls, the share button as an icon like the sidebar's on the left. In
  // the app's wide arrangement too (the open iPhone Duo on its side), as the
  // system's bar floats over the content it scrolls: the messages start below
  // the buttons and scroll up under them, the chat list open or closed.
  const systemGlass = useSystemGlass();
  const isNarrowTouchScreen = useIsNarrowTouchScreen();
  const wideApp = useAppLayout() === "wide";
  const floatsTopBar =
    systemGlass &&
    (isNarrowTouchScreen || wideApp) &&
    layoutMode === "conversation";
  // In an app that draws the top buttons, Share is its button at any width;
  // on a wide page it stays in the top bar's row.
  const [appDrawsTopButtons] = useState(topBarButtonsOffered);
  const shareIsAppButton =
    floatsTopBar ||
    (systemGlass && appDrawsTopButtons && layoutMode === "conversation");
  // Beside the app's column, the corner toggle floats over the page while
  // the column is closed, whatever the configured mode.
  const besideColumn = useNativeColumn().drawn;
  const topBarRef = useRef<HTMLDivElement>(null);
  const hasTopBar = Boolean(TopLeftAccessory) || canShareCurrentChat;

  // The list pads its top by the floating bar's height (globals.css); CSS
  // cannot read it, and a theme's accessory may be taller than one row.
  useLayoutEffect(() => {
    const bar = topBarRef.current;
    const page = bar?.parentElement;
    if (!floatsTopBar || !bar || !page) return;
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      page.style.setProperty("--chat-top-bar-height", `${bar.offsetHeight}px`);
    });
    observer.observe(bar);
    return () => {
      observer.disconnect();
      page.style.removeProperty("--chat-top-bar-height");
    };
  }, [floatsTopBar, hasTopBar]);

  const currentShareButtonLabel = currentChatShareLink?.enabled
    ? t({
        id: "chat.share.button.shared",
        message: "Shared",
      })
    : t({
        id: "chat.share.button",
        message: "Share",
      });

  const chatInputElement = (
    <ChatInput
      ref={chatInputControlsRef}
      onSendMessage={handleSendMessage}
      acceptedFileTypes={acceptedFileTypes}
      onFilePreview={openPreviewModal}
      handleFileAttachments={handleFileAttachments}
      chatId={currentChatId}
      assistantId={assistantId}
      className="p-[var(--chat-composer-gutter)]"
      isLoading={chatLoading}
      disabled={composerDisabled || isLastMessageBlockedByPromptInjection}
      editingMessage={editingMessageId !== null}
      showControls
      maxFiles={maxFiles}
      onRegenerate={onRegenerate}
      showFileTypes={true}
      initialModel={initialModelOverride ?? currentChatLastModel}
      controlledAvailableModels={availableModels}
      controlledSelectedModel={selectedModel}
      onControlledSelectedModelChange={setSelectedModel}
      controlledIsModelSelectionReady={isSelectionReady}
      initialSelectedFacetIds={effectiveInitialSelectedFacetIds}
      enforceSelectedFacetIds={assistantFacetSettingsEnforced}
      onFacetSelectionChange={setActiveSelectedFacetIds}
      uploadFiles={uploadFiles}
      uploadError={uploadError}
      controlledIsAudioMode={isAudioMode}
      onControlledIsAudioModeChange={setIsAudioMode}
      renderUsageAdvisory={false}
      centered={centeredEmpty}
      liftsWithKeyboard={layoutMode === "conversation"}
      stagedFilesInRow
    />
  );

  const aboveComposerContent = (
    <>
      {!centeredEmpty && topContent ? (
        <div
          className="shrink-0 border-b border-theme-border bg-[var(--theme-shell-page)] p-3 sm:px-4"
          data-ui="chat-top-content"
        >
          {topContent}
        </div>
      ) : null}
      {showEmptyState ? (
        <>
          {emptyStateComponent}
          {bottomEmpty ? emptyStateBelowComponent : null}
        </>
      ) : (
        <MessageEditProvider value={messageEditValue}>
          <ChatTranscriptList
            messages={messagesProp}
            messageOrder={messageOrderProp}
            availableModels={availableModels}
            messageActions={messageActions}
            loadOlderMessages={loadOlderMessages}
            hasOlderMessages={hasOlderMessages}
            isPending={chatLoading}
            currentSessionId={currentChatId ?? ""}
            pageSize={6}
            maxWidth={maxWidth}
            showTimestamps={showTimestamps}
            showAvatars={showAvatars}
            userProfile={userMessageProfile ?? profile}
            userDisplayNameOverride={userMessageDisplayName}
            controls={resolvedMessageControls}
            messageRenderer={resolvedMessageRenderer}
            controlsContext={{
              ...controlsContext,
              canEdit: canEditForCurrentChat && !isCompacting,
              canSend: sendEssentialsReady,
            }}
            className={layout}
            virtualizationThreshold={30}
            onScrollToBottomRef={handleMessageListRef}
            onFilePreview={openPreviewModal}
            onViewFeedback={openFeedbackViewDialog}
            assistantFiles={assistantFiles}
          />
        </MessageEditProvider>
      )}
    </>
  );

  // Background runs launched from this chat sit right above the composer —
  // in view even on small screens, where the sidebar is hidden. Renders
  // nothing while the chat has none.
  const composerContent = readOnly ? null : (
    <>
      <DelegatedRunsSection chatId={currentChatId} />
      {chatInputElement}
    </>
  );

  const belowComposerContent = readOnly ? null : (
    <>
      <ChatUsageAdvisory />
      {centeredEmpty ? emptyStateBelowComponent : null}
    </>
  );

  const { ref: sidebarPageRef, ...sidebarPageProps } = useSidebarPage(
    sidebarCollapsed,
    collapsedMode,
  );
  const { ref: dropzoneRootRef, ...dropzoneRootProps } =
    getConversationDropzoneRootProps();
  const pageRef = useMergedRef(
    sidebarPageRef,
    dropzoneRootRef as React.ForwardedRef<HTMLDivElement>,
  );

  return (
    <ChatInputControlsProvider value={chatInputControls}>
      <div
        className="app-shell-skin flex size-full flex-col sm:flex-row"
        data-ui="app-shell"
      >
        <ChatHistorySidebar
          pageRef={sidebarPageRef}
          collapsed={sidebarCollapsed}
          onNewChat={handleSidebarNewChat}
          onToggleCollapse={onToggleCollapse}
          sessions={sessions}
          currentSessionId={currentChatId ?? ""}
          onSessionSelect={handleSessionSelectWrapper}
          onSessionArchive={handleArchiveSession}
          onSessionUnarchive={handleUnarchiveSession}
          onSessionEditTitle={handleEditTitleSession}
          pinnedSessions={pinnedSessions}
          pinnedChatsLimit={pinnedChatsLimit}
          onSessionPin={pinnedChatsEnabled ? handleSessionPin : undefined}
          onSessionShare={
            chatSharingEnabled ? handleOpenShareDialog : undefined
          }
          showTimestamps={chatHistoryShowMetadata}
          isLoading={chatHistoryLoading}
          hasMoreSessions={hasNextHistoryPage}
          isLoadingMoreSessions={isFetchingNextHistoryPage}
          onLoadMoreSessions={handleLoadMoreSessions}
          error={
            chatHistoryError instanceof Error ? chatHistoryError : undefined
          }
          userProfile={profile}
        />
        <ChatErrorBoundary onReset={handleErrorReset}>
          <div
            {...dropzoneRootProps}
            {...sidebarPageProps}
            ref={pageRef}
            className={clsx(
              "page-shell-skin relative flex h-full min-w-0 flex-1 flex-col",
              "sm:mt-0",
              sidebarPageProps.className,
              className,
            )}
            role="region"
            data-top-bar={floatsTopBar ? "floating" : undefined}
            aria-label={t({
              id: "chat.conversation.aria",
              message: "Chat conversation",
            })}
            data-ui="chat-conversation-dropzone"
          >
            <input
              {...getConversationDropzoneInputProps()}
              aria-label={t({
                id: "chat.conversation.dropzone.ariaLabel",
                message: "Drop files anywhere in the conversation to upload",
              })}
            />
            {isDragActive && isDragAccept && (
              <div
                className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center overflow-hidden bg-[color:color-mix(in_srgb,var(--theme-shell-chat-body)_75%,transparent)]"
                data-testid="chat-drop-overlay"
              >
                <div className="relative flex flex-col items-center gap-3 px-8 py-7 text-center">
                  <DocumentIcon className="size-12 text-[var(--theme-fg-primary)] drop-shadow-[0_8px_24px_rgba(0,0,0,0.18)]" />
                  <p className="text-sm font-medium text-[var(--theme-fg-primary)] [text-shadow:0_1px_12px_rgba(255,255,255,0.18)]">
                    {t({
                      id: "chat.fileDrop.overlay.label",
                      message: "Drop to upload",
                    })}
                  </p>
                  {maxSizeFormatted && (
                    <p
                      className="text-xs text-[var(--theme-fg-muted)]"
                      data-testid="chat-drop-overlay-max-size"
                    >
                      {t({
                        id: "upload.maxSizeHint",
                        message: `Maximum file size: ${maxSizeFormatted}`,
                      })}
                    </p>
                  )}
                </div>
              </div>
            )}
            {hasTopBar ? (
              <div
                ref={topBarRef}
                className={clsx(
                  "flex min-w-0 shrink-0 items-center",
                  // In hidden mode the sidebar's toggle floats over this corner.
                  sidebarCollapsed &&
                    (collapsedMode === "hidden" || besideColumn) &&
                    "pl-[var(--chat-top-bar-toggle-column)]",
                )}
                data-ui="chat-top-bar"
              >
                <div className="min-w-0 flex-1">
                  {TopLeftAccessory ? (
                    <TopLeftAccessory
                      availableModels={availableModels}
                      selectedModel={selectedModel}
                      onModelChange={setSelectedModel}
                      isModelSelectionReady={isSelectionReady}
                      reasoningEffort={reasoningEffort}
                    />
                  ) : null}
                </div>
                {canShareCurrentChat ? (
                  <div
                    className={clsx(
                      "shrink-0 py-2",
                      floatsTopBar
                        ? "pr-[var(--phone-edge-inset)]"
                        : "pr-3 sm:pr-4",
                    )}
                  >
                    {shareIsAppButton ? (
                      <FloatingShareButton
                        label={currentShareButtonLabel}
                        shared={currentChatShareLink?.enabled === true}
                        onShare={() => handleOpenShareDialog(currentChatId)}
                      />
                    ) : (
                      <Button
                        variant="ghost"
                        size="sm"
                        icon={<ShareIcon className="size-4" />}
                        data-ui="chat-share-button"
                        onClick={() => {
                          handleOpenShareDialog(currentChatId);
                        }}
                      >
                        {currentShareButtonLabel}
                      </Button>
                    )}
                  </div>
                ) : null}
              </div>
            ) : null}
            <ChatEmptyStateLayout
              mode={layoutMode}
              above={aboveComposerContent}
              composer={composerContent}
              below={belowComposerContent}
            />
          </div>
        </ChatErrorBoundary>

        {/* Render the File Preview Modal */}
        <FilePreviewModal
          isOpen={isPreviewModalOpen}
          onClose={closePreviewModal}
          file={fileToPreview}
          relatedFiles={previewRelatedFiles}
        />

        {/* Render the Feedback View Dialog */}
        <FeedbackViewDialog
          isOpen={feedbackViewDialogState.isOpen}
          onClose={closeFeedbackViewDialog}
          onEdit={switchToEditMode}
          onRemove={() => void handleFeedbackViewDialogRemove()}
          feedback={feedbackViewDialogState.feedback}
          canEdit={
            feedbackViewDialogState.feedback
              ? canEditFeedback(feedbackViewDialogState.feedback)
              : false
          }
          error={feedbackViewDialogState.error}
          isRemoving={feedbackViewDialogState.isRemoving}
        />

        {/* Render the Feedback Comment Dialog */}
        <FeedbackCommentDialog
          isOpen={feedbackDialogState.isOpen}
          onClose={closeFeedbackDialog}
          onSubmit={handleFeedbackDialogSubmit}
          sentiment={feedbackDialogState.sentiment}
          mode={feedbackDialogState.mode}
          initialComment={feedbackDialogState.initialComment}
          error={feedbackDialogState.error}
        />

        <EditChatTitleDialog
          isOpen={!!activeTitleDialogSession}
          generatedTitle={
            activeTitleDialogSession?.titleBySummary ??
            t({
              id: "chat.history.rename.generated.fallback",
              message: "Untitled Chat",
            })
          }
          initialUserProvidedTitle={
            activeTitleDialogSession?.titleByUserProvided ?? null
          }
          isSubmitting={isUpdatingChatTitle}
          onClose={handleCloseEditTitleDialog}
          onSubmit={handleSubmitEditTitleDialog}
        />

        <ChatShareDialog
          isOpen={shareDialogChatId !== null}
          chatId={shareDialogChatId}
          onClose={handleCloseShareDialog}
        />
      </div>
    </ChatInputControlsProvider>
  );
};
