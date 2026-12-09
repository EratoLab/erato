import {
  ChatErrorBoundary,
  ChatInputControlsProvider,
  ChatMessage,
  ClientOperationPoller,
  DefaultMessageControls,
  DelegatedRunOpenProvider,
  DelegatedRunsSection,
  DocumentIcon,
  FeedbackCommentDialog,
  FeedbackViewDialog,
  FilePreviewModal,
  McpSettingsOpenProvider,
  MessageEditProvider,
  MessageList,
  SidebarToggle,
  chatMessagesQuery,
  componentRegistry,
  extractTextFromContent,
  getSupportedFileTypes,
  resolveComponentOverride,
  transformEmailFencesForCopy,
  useActiveModelSelection,
  useChatCanEdit,
  useChatHeader,
  useChatSession,
  useChatTranscript,
  useConversationDropzone,
  useFacets,
  useFileCapabilitiesContext,
  useFileUploadStore,
  useFilePreviewModal,
  useFileUploadWithTokenCheck,
  useGenerationIndicatorCount,
  useMcpBrowserAuthorization,
  useMessageFeedback,
  useModelSwitches,
  useProfile,
  useStandardMessageActions,
  useUploadFeature,
  type ActionFacetRequest,
  type AssistantMention,
  type ChatContextValue,
  type ChatInputControlsHandle,
  type ChatMessageProps,
  type DelegatedRunsSectionProps,
  type DelegationRunMode,
  type FileUploadItem,
  type MessageAction,
  type MessageControlsComponent,
  type MessageControlsContext,
  type SendMessagePreparation,
  type SidebarToggleProps,
} from "@erato/frontend/library";
import { plural, t } from "@lingui/core/macro";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useMemo, useRef, useState } from "react";

import { AddinChatInputCore } from "./AddinChatInputCore";
import { AddinHistoryDrawerCore } from "./AddinHistoryDrawerCore";
import {
  AddinSettingsDialogCore,
  type AddinSettingsTab,
} from "./AddinSettingsDialogCore";
import { useAvailableActionFacetIds } from "./clientActions/useAvailableActionFacets";

import type {
  ComponentProps,
  ComponentType,
  MutableRefObject,
  ReactNode,
} from "react";

// Links the header trigger's aria-controls to the drawer's dialog panel.
const HISTORY_DRAWER_PANEL_ID = "addin-history-drawer-panel";

export interface AddinChatHostCallbacks {
  beforeSend?: (hostContextIdentity?: string | null) => void;
  beforeEdit?: (messageId: string) => void;
  beforeRegenerate?: (assistantMessageId: string) => void;
}

/**
 * Host capture that runs after the message is shown and before the request is
 * built. A dropped send returns the draft to the composer.
 */
export interface AddinSendPreparation {
  label?: string;
  /** Resolving null drops the send. */
  run: (signal: AbortSignal) => Promise<{
    actionFacet?: ActionFacetRequest;
    hostContextIdentity: string | null;
  } | null>;
  /** Called once when the send is dropped before it reaches the server. */
  onAbandoned?: () => void;
}

/** An earlier message about to run again, as it was sent. */
export interface AddinRerunRequest {
  message: string;
  inputFileIds: string[];
  actionFacetId?: string;
}

/** A host's step for a regenerate or edit, so the run gets the host context as it is now.
 * Undefined runs it with the context stored on the message; "busy" drops the request. */
export type AddinRerunPreparer = (
  request: AddinRerunRequest,
) => AddinSendPreparation | "busy" | undefined;

export interface AddinChatInputRenderProps {
  ref: MutableRefObject<ChatInputControlsHandle | null>;
  onSendMessage: (
    message: string,
    inputFileIds?: string[],
    modelId?: string,
    selectedFacetIds?: string[],
    actionFacet?: ActionFacetRequest,
    hostContextIdentity?: string | null,
    mentionedAssistants?: AssistantMention[],
    delegationRunMode?: DelegationRunMode,
    mcpWriteToolsEnabled?: boolean,
    disabledMcpServerIds?: string[],
    disabledMcpTools?: string[],
    prepare?: AddinSendPreparation,
  ) => void;
  onFilePreview: (file: FileUploadItem) => void;
  handleFileAttachments: (files: FileUploadItem[]) => void;
  /** Where the host input registers its step for regenerates and edits. */
  rerunPreparationRef?: MutableRefObject<AddinRerunPreparer | null>;
  chatId: string | null;
  assistantId?: string;
  isLoading: boolean;
  disabled: boolean;
  controlledAvailableModels: AddinChatController["availableModels"];
  controlledSelectedModel: AddinChatController["selectedModel"];
  onControlledSelectedModelChange: AddinChatController["setSelectedModel"];
  controlledIsModelSelectionReady: boolean;
  initialSelectedFacetIds?: string[];
  onFacetSelectionChange: (facetIds: string[]) => void;
  uploadFiles: AddinChatController["uploadFiles"];
  uploadError: AddinChatController["uploadError"];
  maxFiles: number;
}

export interface AddinChatController {
  assistantId?: string;
  maxFiles: number;
  chatInputControlsRef: MutableRefObject<ChatInputControlsHandle | null>;
  rerunPreparationRef: MutableRefObject<AddinRerunPreparer | null>;
  chatInputControls: {
    setDraftMessage: (message: string, options?: { focus?: boolean }) => void;
    appendToDraft: (block: string) => void;
    focusInput: () => void;
    setSelectedFacetIds: (facetIds: string[]) => void;
    toggleFacetId: (facetId: string) => void;
    setSelectedChatProviderId: (chatProviderId: string) => void;
    addUploadedFiles: (files: FileUploadItem[]) => void;
    removeUploadedFiles: (fileIds: string[]) => void;
    clearQueuedMessage: () => void;
  };
  hostCallbacksRef: MutableRefObject<AddinChatHostCallbacks>;
  messages: ChatContextValue["messages"];
  messageOrder: string[];
  modelSwitches: ReturnType<typeof useModelSwitches>;
  isMessagingLoading: boolean;
  isPendingResponse: boolean;
  chats: ChatContextValue["chats"];
  currentChatId: string | null;
  createNewChat: ChatContextValue["createNewChat"];
  refetchHistory: ChatContextValue["refetchHistory"];
  profile: ReturnType<typeof useProfile>["profile"];
  acceptedFileTypes: ReturnType<typeof getSupportedFileTypes>;
  availableModels: ReturnType<
    typeof useActiveModelSelection
  >["availableModels"];
  selectedModel: ReturnType<typeof useActiveModelSelection>["selectedModel"];
  setSelectedModel: ReturnType<
    typeof useActiveModelSelection
  >["setSelectedModel"];
  isSelectionReady: boolean;
  uploadFiles: ReturnType<typeof useFileUploadWithTokenCheck>["uploadFiles"];
  uploadError: ReturnType<typeof useFileUploadWithTokenCheck>["uploadError"];
  isUploading: boolean;
  currentChatLastSelectedFacets?: string[];
  setActiveSelectedFacetIds: (facetIds: string[]) => void;
  editingMessageId: string | null;
  setEditingMessageId: (messageId: string | null) => void;
  messageEditValue: ComponentProps<typeof MessageEditProvider>["value"];
  handleSendMessage: AddinChatInputRenderProps["onSendMessage"];
  isPreviewModalOpen: boolean;
  fileToPreview: ReturnType<typeof useFilePreviewModal>["fileToPreview"];
  relatedFiles: ReturnType<typeof useFilePreviewModal>["relatedFiles"];
  openPreviewModal: ReturnType<typeof useFilePreviewModal>["openPreviewModal"];
  closePreviewModal: ReturnType<
    typeof useFilePreviewModal
  >["closePreviewModal"];
  controlsContext: MessageControlsContext;
  resolvedMessageControls: MessageControlsComponent;
  resolvedMessageRenderer: ComponentType<ChatMessageProps>;
  standardMessageActionHandler: ReturnType<typeof useStandardMessageActions>;
  feedback: ReturnType<typeof useMessageFeedback>;
  isSettingsOpen: boolean;
  /** Closing also forgets the tab a caller asked for. */
  setIsSettingsOpen: (isOpen: boolean) => void;
  /** The tab the settings open on, when a caller asked for one. */
  settingsTab: AddinSettingsTab | undefined;
  openSettingsOnTab: (tab: AddinSettingsTab) => void;
  isHistoryMenuOpen: boolean;
  setIsHistoryMenuOpen: (isOpen: boolean) => void;
  /** Strip explaining a state that refuses messages; null when none does. */
  chatHeader: ReactNode;
  /** A run its delegate is still writing, or an archived chat, refuses sends
   * with a 409; closing the composer is how the user learns that. */
  composerLocked: boolean;
  openDelegatedRun: NonNullable<DelegatedRunsSectionProps["onOpenRun"]>;
  /** Opens any chat in-pane via the session controller; also handed to deep
   * surfaces (the trace's open-run affordance) through context. */
  openChatById: (chatId: string) => void;
}

export interface AddinChatHostProps {
  controller: AddinChatController;
}

export interface AddinChatCoreProps {
  assistantId?: string;
  maxFiles?: number;
  Host?: ComponentType<AddinChatHostProps>;
}

/**
 * Host-neutral chat controller. A host can provide a statically-defined Host
 * component, whose hooks execute in that component, while the generic chat
 * state and actions stay here.
 */
export function AddinChatCore({
  assistantId,
  maxFiles = 5,
  Host = NeutralAddinChatHost,
}: AddinChatCoreProps = {}) {
  const controller = useAddinChatController({ assistantId, maxFiles });
  return <Host controller={controller} />;
}

function useAddinChatController({
  assistantId,
  maxFiles,
}: {
  assistantId?: string;
  maxFiles: number;
}): AddinChatController {
  const chatInputControlsRef = useRef<ChatInputControlsHandle | null>(null);
  const rerunPreparationRef = useRef<AddinRerunPreparer | null>(null);
  const hostCallbacksRef = useRef<AddinChatHostCallbacks>({});
  const chatInputControls = useMemo(
    () => ({
      setDraftMessage: (message: string, options?: { focus?: boolean }) =>
        chatInputControlsRef.current?.setDraftMessage(message, options),
      appendToDraft: (block: string) =>
        chatInputControlsRef.current?.appendToDraft?.(block),
      focusInput: () => chatInputControlsRef.current?.focusInput(),
      setSelectedFacetIds: (facetIds: string[]) =>
        chatInputControlsRef.current?.setSelectedFacetIds(facetIds),
      toggleFacetId: (facetId: string) =>
        chatInputControlsRef.current?.toggleFacetId(facetId),
      setSelectedChatProviderId: (chatProviderId: string) =>
        chatInputControlsRef.current?.setSelectedChatProviderId(chatProviderId),
      addUploadedFiles: (files: FileUploadItem[]) =>
        chatInputControlsRef.current?.addUploadedFiles(files),
      removeUploadedFiles: (fileIds: string[]) =>
        chatInputControlsRef.current?.removeUploadedFiles(fileIds),
      clearQueuedMessage: () =>
        chatInputControlsRef.current?.clearQueuedMessage(),
    }),
    [],
  );
  // The composer clears its draft right after submit, before a prepared send
  // can fail, so the files are resolved while they are still attached.
  const snapshotDraft = useCallback(
    (message: string, inputFileIds?: string[]) => {
      const uploaded = useFileUploadStore.getState().uploadedFiles;
      const files = (inputFileIds ?? [])
        .map((fileId) => uploaded.find((file) => file.id === fileId))
        .filter((file): file is FileUploadItem => file !== undefined);
      return () => {
        const controls = chatInputControlsRef.current;
        if (!controls) return;
        controls.setDraftMessage(message, { focus: true });
        if (files.length > 0) controls.addUploadedFiles(files);
      };
    },
    [],
  );

  // The session keeps its identity while a reply streams, so the handlers
  // built on it, and the edit context, do too; handlers read the messages
  // through getTranscript.
  const chat = useChatSession();
  const { messages, messageOrder } = useChatTranscript();
  const { profile } = useProfile();
  const { capabilities } = useFileCapabilitiesContext();
  // In the pane a chat opens through the session controller, the same path
  // the recent-chats picker takes; the pane serves no chat routes to
  // navigate to.
  const openChatById = useCallback(
    (chatId: string) => chat.navigateToChat(chatId),
    [chat],
  );
  const runHeaderOptions = useMemo(
    () => ({ onOpenOrigin: openChatById }),
    [openChatById],
  );
  const { header: chatHeader, composerLocked: runLocked } = useChatHeader(
    chat.currentChatId,
    runHeaderOptions,
  );
  // A regenerate or edit whose host step is still reading holds the composer like a send does.
  const [rerunning, setRerunning] = useState(false);
  const rerunningRef = useRef(false);
  const composerLocked = runLocked || rerunning;
  const openDelegatedRun = useCallback<
    NonNullable<DelegatedRunsSectionProps["onOpenRun"]>
  >((run) => openChatById(run.id), [openChatById]);
  const {
    availableModels,
    selectedModel,
    setSelectedModel,
    isSelectionReady,
    isModelsLoaded,
  } = useActiveModelSelection({ initialModel: chat.currentChatLastModel });
  // Edit and regenerate are sends: like the composer's, they wait for the
  // models and the tools, or they would go out with the server's first model
  // and no tools and say nothing of it. The composer shows a failed list's
  // error and retry. Same query as the composer's, read once.
  const { data: facetsData } = useFacets({});
  const sendEssentialsReady =
    (isSelectionReady || (isModelsLoaded && availableModels.length === 0)) &&
    facetsData !== undefined;
  const modelSwitches = useModelSwitches(
    messages,
    messageOrder,
    availableModels,
  );
  const acceptedFileTypes = useMemo(
    () => getSupportedFileTypes(capabilities),
    [capabilities],
  );
  const { uploadFiles, uploadError, isUploading } = useFileUploadWithTokenCheck(
    {
      message: "",
      chatId: chat.currentChatId,
      assistantId,
      chatProviderId: selectedModel?.chat_provider_id ?? undefined,
      acceptedFileTypes,
      multiple: true,
      maxFiles,
    },
  );

  // Edit, regenerate and Share are writes, so they follow the composer's lock:
  // a run its delegate is still writing refuses them exactly as it refuses a send.
  const canEditForCurrentChat =
    useChatCanEdit(chat.currentChatId) && !composerLocked;
  const currentChatLastSelectedFacets = useMemo(() => {
    if (!Array.isArray(chat.chats)) return undefined;
    return chat.chats.find((item) => item.id === (chat.currentChatId ?? ""))
      ?.last_selected_facets;
  }, [chat.chats, chat.currentChatId]);
  const [activeSelectedFacetIds, setActiveSelectedFacetIds] = useState<
    string[]
  >(currentChatLastSelectedFacets ?? []);
  const [editingMessageId, setEditingMessageId] = useState<string | null>(null);

  const handleSendMessage = useCallback<
    AddinChatInputRenderProps["onSendMessage"]
  >(
    (
      message,
      inputFileIds,
      modelId,
      selectedFacetIds,
      actionFacet,
      hostContextIdentity,
      mentionedAssistants,
      delegationRunMode,
      mcpWriteToolsEnabled,
      disabledMcpServerIds,
      disabledMcpTools,
      prepare,
    ) => {
      if (!prepare) {
        hostCallbacksRef.current.beforeSend?.(hostContextIdentity);
      }
      const restoreDraft = prepare
        ? snapshotDraft(message, inputFileIds)
        : null;
      const preparation = prepare
        ? [
            {
              label: prepare.label,
              run: async (signal: AbortSignal) => {
                const prepared = await prepare.run(signal);
                if (!prepared || signal.aborted) return null;
                // The host context is only known once the capture has finished.
                hostCallbacksRef.current.beforeSend?.(
                  prepared.hostContextIdentity,
                );
                return { actionFacet: prepared.actionFacet };
              },
              onAbandoned: () => {
                prepare.onAbandoned?.();
                restoreDraft?.();
              },
            } satisfies SendMessagePreparation,
          ]
        : [];
      // No history refetch here: sendMessage resolves at dispatch, before
      // the server lists the chat, and the messaging pipeline already
      // invalidates the recent-chats listings when the stream completes.
      void chat.sendMessage(
        message,
        inputFileIds,
        modelId,
        assistantId,
        selectedFacetIds,
        actionFacet,
        mentionedAssistants,
        delegationRunMode,
        mcpWriteToolsEnabled,
        disabledMcpServerIds,
        disabledMcpTools,
        ...preparation,
      );
    },
    [assistantId, chat, snapshotDraft],
  );
  const cancelEdit = useCallback(() => setEditingMessageId(null), []);
  /** Runs `start` after the host's rerun step, with the action facet it prepared; false when the
   * request was refused. A dropped step runs nothing. */
  const rerun = useCallback(
    (
      request: AddinRerunRequest | undefined,
      before: () => void,
      start: (actionFacet?: ActionFacetRequest) => void,
    ): boolean => {
      if (rerunningRef.current) return false;
      const prepare = request && rerunPreparationRef.current?.(request);
      if (prepare === "busy") return false;
      // The host's own callback first: the rerun step stages what it captures after it.
      before();
      if (!prepare) {
        start();
        return true;
      }
      rerunningRef.current = true;
      setRerunning(true);
      const settle = () => {
        rerunningRef.current = false;
        setRerunning(false);
      };
      void prepare.run(new AbortController().signal).then(
        (prepared) => {
          settle();
          if (prepared) start(prepared.actionFacet);
          else prepare.onAbandoned?.();
        },
        () => {
          settle();
          prepare.onAbandoned?.();
        },
      );
      return true;
    },
    [],
  );
  const rerunRequest = useCallback(
    (
      userMessageId: string | undefined,
      overrides?: Partial<AddinRerunRequest>,
    ): AddinRerunRequest | undefined => {
      const original = userMessageId
        ? chat.getTranscript().messages[userMessageId]
        : undefined;
      if (!original || original.role !== "user") return undefined;
      return {
        message: extractTextFromContent(original.content),
        inputFileIds: original.input_files_ids ?? [],
        actionFacetId: original.action_facet_id,
        ...overrides,
      };
    },
    [chat],
  );
  const handleEditSubmit = useCallback(
    (messageId: string, newContent: string, replaceInputFileIds: string[]) => {
      if (chat.isPendingResponse || !sendEssentialsReady) return;
      // The editor stays open until the edit goes out, so a dropped one keeps its text.
      rerun(
        rerunRequest(messageId, {
          message: newContent,
          inputFileIds: replaceInputFileIds,
        }),
        () => hostCallbacksRef.current.beforeEdit?.(messageId),
        (actionFacet) => {
          chatInputControlsRef.current?.clearQueuedMessage();
          void chat.editMessage(
            messageId,
            newContent,
            replaceInputFileIds,
            activeSelectedFacetIds,
            actionFacet,
            () => setEditingMessageId(null),
          );
        },
      );
    },
    [activeSelectedFacetIds, chat, rerun, rerunRequest, sendEssentialsReady],
  );
  // An edit sends the stored facet again only while the server still offers
  // it, so the editor shows its chip only then.
  const availableActionFacetIds = useAvailableActionFacetIds();
  const isActionFacetAvailable = useCallback(
    (facetId: string) => availableActionFacetIds.has(facetId),
    [availableActionFacetIds],
  );
  const messageEditValue = useMemo(
    () => ({
      editingMessageId,
      beginEdit: setEditingMessageId,
      cancelEdit,
      submitEdit: handleEditSubmit,
      isStreaming: chat.isPendingResponse,
      isSendWaiting: !sendEssentialsReady,
      chatId: chat.currentChatId,
      assistantId,
      chatProviderId: selectedModel?.chat_provider_id,
      isActionFacetAvailable,
    }),
    [
      assistantId,
      cancelEdit,
      chat.currentChatId,
      chat.isPendingResponse,
      editingMessageId,
      handleEditSubmit,
      isActionFacetAvailable,
      selectedModel?.chat_provider_id,
      sendEssentialsReady,
    ],
  );
  const handleRegenerate = useCallback(
    (assistantMessageId: string) => {
      if (chat.isPendingResponse || !sendEssentialsReady) return;
      rerun(
        rerunRequest(
          chat.getTranscript().messages[assistantMessageId]
            ?.previous_message_id,
        ),
        () => hostCallbacksRef.current.beforeRegenerate?.(assistantMessageId),
        (actionFacet) =>
          void chat.regenerateMessage(
            assistantMessageId,
            activeSelectedFacetIds,
            actionFacet,
          ),
      );
    },
    [activeSelectedFacetIds, chat, rerun, rerunRequest, sendEssentialsReady],
  );

  const preview = useFilePreviewModal();
  const queryClient = useQueryClient();
  const handleFeedbackSuccess = useCallback(() => {
    if (!chat.currentChatId) return;
    void queryClient.invalidateQueries({
      queryKey: chatMessagesQuery({
        pathParams: { chatId: chat.currentChatId },
      }).queryKey,
    });
  }, [chat.currentChatId, queryClient]);
  const feedback = useMessageFeedback({
    onFeedbackSuccess: handleFeedbackSuccess,
  });

  const handleCopyAction = useCallback(
    async (action: MessageAction): Promise<boolean> => {
      if (action.type !== "copy") return false;
      const textContent = transformEmailFencesForCopy(
        extractTextFromContent(
          chat.getTranscript().messages[action.messageId]?.content,
        ),
      );
      if (!textContent) return false;
      try {
        if (!navigator.clipboard?.writeText)
          throw new Error("clipboard unavailable");
        await navigator.clipboard.writeText(textContent);
        return true;
      } catch {
        try {
          const textarea = document.createElement("textarea");
          textarea.value = textContent;
          textarea.style.position = "fixed";
          textarea.style.opacity = "0";
          document.body.appendChild(textarea);
          textarea.select();
          document.execCommand("copy");
          document.body.removeChild(textarea);
          return true;
        } catch (error) {
          console.warn("Failed to copy message content:", error);
          return false;
        }
      }
    },
    [chat],
  );
  const standardMessageActionHandler = useStandardMessageActions({
    messages,
    onBeginEdit: setEditingMessageId,
    handleRegenerate,
    handleFeedbackSubmit: feedback.handleFeedbackSubmit,
    feedbackConfig: feedback.feedbackConfig,
    openFeedbackDialog: feedback.openFeedbackDialog,
    onUnhandledAction: handleCopyAction,
  });
  const controlsContext = useMemo<MessageControlsContext>(
    () => ({
      currentUserId: profile?.id,
      canEdit: canEditForCurrentChat,
      canSend: sendEssentialsReady,
    }),
    [canEditForCurrentChat, profile?.id, sendEssentialsReady],
  );
  const resolvedMessageControls = useMemo(
    () =>
      resolveComponentOverride(
        componentRegistry.MessageControls,
        DefaultMessageControls,
      ) as MessageControlsComponent,
    [],
  );
  const resolvedMessageRenderer = useMemo(
    () =>
      resolveComponentOverride(
        componentRegistry.ChatMessageRenderer,
        ChatMessage,
      ) as ComponentType<ChatMessageProps>,
    [],
  );
  const [isSettingsOpen, setIsSettingsOpenState] = useState(false);
  const [settingsTab, setSettingsTab] = useState<
    AddinSettingsTab | undefined
  >();
  const setIsSettingsOpen = useCallback((isOpen: boolean) => {
    if (!isOpen) {
      setSettingsTab(undefined);
    }
    setIsSettingsOpenState(isOpen);
  }, []);
  const openSettingsOnTab = useCallback((tab: AddinSettingsTab) => {
    setSettingsTab(tab);
    setIsSettingsOpenState(true);
  }, []);
  const [isHistoryMenuOpen, setIsHistoryMenuOpen] = useState(false);

  return {
    assistantId,
    maxFiles,
    chatInputControlsRef,
    rerunPreparationRef,
    chatInputControls,
    hostCallbacksRef,
    messages,
    messageOrder,
    modelSwitches,
    isMessagingLoading: chat.isMessagingLoading,
    isPendingResponse: chat.isPendingResponse,
    chats: chat.chats,
    currentChatId: chat.currentChatId,
    createNewChat: chat.createNewChat,
    refetchHistory: chat.refetchHistory,
    profile,
    acceptedFileTypes,
    availableModels,
    selectedModel,
    setSelectedModel,
    isSelectionReady,
    uploadFiles,
    uploadError,
    isUploading,
    currentChatLastSelectedFacets,
    setActiveSelectedFacetIds,
    editingMessageId,
    setEditingMessageId,
    messageEditValue,
    handleSendMessage,
    isPreviewModalOpen: preview.isPreviewModalOpen,
    fileToPreview: preview.fileToPreview,
    relatedFiles: preview.relatedFiles,
    openPreviewModal: preview.openPreviewModal,
    closePreviewModal: preview.closePreviewModal,
    controlsContext,
    resolvedMessageControls,
    resolvedMessageRenderer,
    standardMessageActionHandler,
    feedback,
    isSettingsOpen,
    setIsSettingsOpen,
    settingsTab,
    openSettingsOnTab,
    isHistoryMenuOpen,
    setIsHistoryMenuOpen,
    chatHeader,
    composerLocked,
    openDelegatedRun,
    openChatById,
  };
}

type ConversationDropzone = ReturnType<typeof useConversationDropzone>;

/**
 * The neutral host around a composer of the caller's choosing, so a host that
 * only adds context chips (Teams) keeps the neutral dropzone and send mapping.
 * Call it at module scope: each call is a new component type.
 */
export function createNeutralAddinChatHost(
  Input: typeof AddinChatInputCore = AddinChatInputCore,
  { supportsDisclaimers = false } = {},
): ComponentType<AddinChatHostProps> {
  return function NeutralHost({ controller }: AddinChatHostProps) {
    return (
      <NeutralAddinChatHostView
        controller={controller}
        Input={Input}
        supportsDisclaimers={supportsDisclaimers}
      />
    );
  };
}

const NeutralAddinChatHost = createNeutralAddinChatHost();

function NeutralAddinChatHostView({
  controller,
  Input,
  supportsDisclaimers,
}: AddinChatHostProps & {
  Input: typeof AddinChatInputCore;
  supportsDisclaimers: boolean;
}) {
  const { maxSizeBytes, maxSizeFormatted } = useUploadFeature();
  const dropzone = useConversationDropzone({
    uploadFiles: controller.uploadFiles,
    onUploaded: (files) => controller.chatInputControls.addUploadedFiles(files),
    acceptedFileTypes: controller.acceptedFileTypes,
    isUploading: controller.isUploading,
    disabled: controller.composerLocked,
    maxSize: maxSizeBytes,
    maxSizeFormatted,
  });

  return (
    <AddinChatCoreView
      controller={controller}
      dropzone={dropzone}
      showDropOverlay={dropzone.isDragActive && dropzone.isDragAccept}
      renderInput={(props) => (
        <Input
          {...props}
          onSendMessage={(
            message,
            inputFileIds,
            modelId,
            selectedFacetIds,
            mentionedAssistants,
            delegationRunMode,
            mcpWriteToolsEnabled,
            disabledMcpServerIds,
            disabledMcpTools,
          ) =>
            props.onSendMessage(
              message,
              inputFileIds,
              modelId,
              selectedFacetIds,
              undefined,
              undefined,
              mentionedAssistants,
              delegationRunMode,
              mcpWriteToolsEnabled,
              disabledMcpServerIds,
              disabledMcpTools,
            )
          }
        />
      )}
      renderSettings={(props) => (
        <AddinSettingsDialogCore
          {...props}
          supportsDisclaimers={supportsDisclaimers}
        />
      )}
    />
  );
}

/**
 * How surfaces deep in the messages and the composer open what the web app
 * reaches through routes: a delegated run opens through the session
 * controller, and the MCP server settings open in the pane's own settings.
 * Connecting one server authorizes it in the browser, as those settings do,
 * because the OAuth round-trip is web-shaped.
 */
function AddinPaneOpenProviders({
  controller,
  children,
}: {
  controller: AddinChatController;
  children: ReactNode;
}) {
  const authorizeInBrowser = useMcpBrowserAuthorization();
  const { openChatById, openSettingsOnTab } = controller;
  const openMcpSettings = useCallback(
    (serverId?: string) => {
      if (serverId) {
        authorizeInBrowser(serverId);
        return;
      }
      openSettingsOnTab("serversTools");
    },
    [authorizeInBrowser, openSettingsOnTab],
  );
  return (
    <DelegatedRunOpenProvider onOpen={openChatById}>
      <McpSettingsOpenProvider onOpen={openMcpSettings}>
        {children}
      </McpSettingsOpenProvider>
    </DelegatedRunOpenProvider>
  );
}

export function AddinChatCoreView({
  controller,
  dropzone,
  showDropOverlay,
  messages = controller.messages,
  beforeMessages,
  renderInput,
  renderSettings,
  drawerSectionsBeforeHistory,
  drawerSectionsAfterHistory,
}: {
  controller: AddinChatController;
  dropzone: Pick<
    ConversationDropzone,
    "getRootProps" | "getInputProps" | "isDragActive" | "isDragAccept"
  >;
  showDropOverlay: boolean;
  messages?: AddinChatController["messages"];
  beforeMessages?: ReactNode;
  renderInput: (props: AddinChatInputRenderProps) => ReactNode;
  renderSettings: (props: {
    isOpen: boolean;
    onClose: () => void;
    openTab?: AddinSettingsTab;
  }) => ReactNode;
  /** Forwarded into the history drawer's future-section slots. */
  drawerSectionsBeforeHistory?: ReactNode;
  drawerSectionsAfterHistory?: ReactNode;
}) {
  const { maxSizeFormatted } = useUploadFeature();
  const TopLeftAccessory = componentRegistry.ChatTopLeftAccessory;
  // When a kit registers a start view, its toggle floats at the top RIGHT
  // (mirroring the drawer trigger), so the trigger-clearance rows need the
  // symmetric pr-10 as well.
  const hasStartViewToggle = componentRegistry.AddinStartView !== null;
  const feedback = controller.feedback;
  const { setIsHistoryMenuOpen, setIsSettingsOpen } = controller;
  // Stable identities for the drawer: fresh arrows here would churn its
  // onClose/onOpenSettings props every render and defeat the stable-handler
  // contract its list memoization depends on.
  const closeHistoryDrawer = useCallback(
    () => setIsHistoryMenuOpen(false),
    [setIsHistoryMenuOpen],
  );
  const openSettingsFromDrawer = useCallback(
    () => setIsSettingsOpen(true),
    [setIsSettingsOpen],
  );
  // With the drawer shut no row carries a status dot, so this is the pane's
  // only aggregate signal. The name says the count; the badge is aria-hidden.
  const attentionCount = useGenerationIndicatorCount();
  // One bag for both placements: they differ in paint and position only.
  const historyTriggerProps = {
    expanded: controller.isHistoryMenuOpen,
    // Sits behind the open drawer, where a flipped chevron points at nothing —
    // and it never flipped before the primitive existed.
    flipOnExpand: false,
    onClick: () => setIsHistoryMenuOpen(true),
    label:
      attentionCount > 0
        ? t({
            id: "officeAddin.historyDrawer.openWithAttention",
            message: plural(attentionCount, {
              one: "Open menu, # chat needs attention",
              other: "Open menu, # chats need attention",
            }),
          })
        : t({
            id: "officeAddin.historyDrawer.open",
            message: "Open menu",
          }),
    attentionCount,
    badgeTestId: "addin-history-drawer-attention-badge",
    "aria-haspopup": "dialog",
    "aria-controls": HISTORY_DRAWER_PANEL_ID,
    "data-testid": "addin-history-drawer-trigger",
  } satisfies Omit<SidebarToggleProps, "surface" | "className">;
  const inputProps: AddinChatInputRenderProps = {
    ref: controller.chatInputControlsRef,
    onSendMessage: controller.handleSendMessage,
    onFilePreview: controller.openPreviewModal,
    handleFileAttachments: () => {},
    rerunPreparationRef: controller.rerunPreparationRef,
    chatId: controller.currentChatId,
    assistantId: controller.assistantId,
    isLoading: controller.isMessagingLoading,
    disabled: controller.composerLocked,
    controlledAvailableModels: controller.availableModels,
    controlledSelectedModel: controller.selectedModel,
    onControlledSelectedModelChange: controller.setSelectedModel,
    controlledIsModelSelectionReady: controller.isSelectionReady,
    initialSelectedFacetIds: controller.currentChatLastSelectedFacets,
    onFacetSelectionChange: controller.setActiveSelectedFacetIds,
    uploadFiles: controller.uploadFiles,
    uploadError: controller.uploadError,
    maxFiles: controller.maxFiles,
  };

  return (
    <ChatInputControlsProvider value={controller.chatInputControls}>
      {/* Deep message and composer surfaces open delegated runs and the MCP
          server settings through the pane instead of routes it lacks. */}
      <AddinPaneOpenProviders controller={controller}>
        <ClientOperationPoller />
        <div className="app-shell-skin relative flex size-full min-w-0 flex-col">
          {TopLeftAccessory ? (
            // A kit accessory earns a header row and the trigger joins it in
            // flow, so neither can land on the other at any pane width.
            // pr-12, not pr-10: the start-view toggle is 8px plus up to 36px,
            // and up to the touch target on a phone-sized touch pane.
            <div
              className={`flex min-w-0 items-center${hasStartViewToggle ? " pr-12 touch-phone:pr-[calc(var(--touch-target-min)+0.75rem)]" : ""}`}
              data-ui="addin-chat-header"
            >
              {/* In flow beside the accessory, where the frame is all the
                  separation the trigger needs. */}
              <SidebarToggle
                {...historyTriggerProps}
                surface="framed"
                className="relative my-2 ml-2 shrink-0"
              />
              <div className="min-w-0 flex-1">
                <TopLeftAccessory
                  availableModels={controller.availableModels}
                  selectedModel={controller.selectedModel}
                  onModelChange={controller.setSelectedModel}
                  isModelSelectionReady={controller.isSelectionReady}
                />
              </div>
            </div>
          ) : (
            /* Floats over the conversation: the pane is too narrow to spend
               a header row on a single trigger, and New Chat lives in the
               drawer it opens. */
            <SidebarToggle
              {...historyTriggerProps}
              surface="floating"
              className="absolute left-2 top-2 z-20"
            />
          )}

          <ChatErrorBoundary onReset={() => void controller.refetchHistory()}>
            <div
              {...dropzone.getRootProps()}
              className="chat-body-skin relative flex min-h-0 min-w-0 flex-1 flex-col"
              role="region"
              aria-label={t({
                id: "officeAddin.chat.conversation.aria",
                message: "Chat conversation",
              })}
              data-ui="addin-chat-conversation-dropzone"
            >
              <input
                {...dropzone.getInputProps()}
                aria-label={t({
                  id: "officeAddin.chat.conversation.dropzone.ariaLabel",
                  message: "Drop files anywhere in the conversation to upload",
                })}
              />
              {showDropOverlay ? (
                <div
                  className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center overflow-hidden bg-[color:color-mix(in_srgb,var(--theme-shell-chat-body)_75%,transparent)]"
                  data-testid="addin-chat-drop-overlay"
                >
                  <div className="relative flex flex-col items-center gap-2 px-6 py-5 text-center">
                    <DocumentIcon className="size-10 text-[var(--theme-fg-primary)] drop-shadow-[0_8px_24px_rgba(0,0,0,0.18)]" />
                    <p className="text-sm font-medium text-[var(--theme-fg-primary)]">
                      {t({
                        id: "officeAddin.chat.fileDrop.overlay.label",
                        message: "Drop to upload",
                      })}
                    </p>
                    {maxSizeFormatted && (
                      <p
                        className="text-xs text-[var(--theme-fg-muted)]"
                        data-testid="addin-chat-drop-overlay-max-size"
                      >
                        {t({
                          id: "officeAddin.chat.fileDrop.overlay.maxSize",
                          message: `Maximum file size: ${maxSizeFormatted}`,
                        })}
                      </p>
                    )}
                  </div>
                </div>
              ) : null}
              {beforeMessages}
              {controller.chatHeader ? (
                // pl-10 clears the floating drawer trigger, which otherwise
                // sits on the header's title; with a header row the trigger
                // is in flow and needs no clearance.
                <div
                  className={`relative z-10 shrink-0 border-b border-theme-border bg-[var(--theme-shell-page)] p-3${TopLeftAccessory ? "" : " pl-10 touch-phone:pl-[calc(var(--touch-target-min)+0.75rem)]"}${hasStartViewToggle && !TopLeftAccessory ? " pr-10 touch-phone:pr-[calc(var(--touch-target-min)+0.75rem)]" : ""}`}
                >
                  {controller.chatHeader}
                </div>
              ) : null}
              <MessageEditProvider value={controller.messageEditValue}>
                <MessageList
                  messages={messages}
                  messageOrder={controller.messageOrder}
                  loadOlderMessages={() => {}}
                  hasOlderMessages={false}
                  isPending={controller.isMessagingLoading}
                  currentSessionId={controller.currentChatId ?? ""}
                  pageSize={6}
                  maxWidth={768}
                  showTimestamps={true}
                  showAvatars={false}
                  userProfile={controller.profile ?? undefined}
                  controls={controller.resolvedMessageControls}
                  messageRenderer={controller.resolvedMessageRenderer}
                  controlsContext={controller.controlsContext}
                  onMessageAction={controller.standardMessageActionHandler}
                  useVirtualization={controller.messageOrder.length > 30}
                  virtualizationThreshold={30}
                  onFilePreview={controller.openPreviewModal}
                  onViewFeedback={feedback.openFeedbackViewDialog}
                  modelSwitches={controller.modelSwitches}
                  className="overscroll-none"
                />
              </MessageEditProvider>
              <DelegatedRunsSection
                chatId={controller.currentChatId}
                onOpenRun={controller.openDelegatedRun}
              />
              {renderInput(inputProps)}
            </div>
          </ChatErrorBoundary>

          <FilePreviewModal
            isOpen={controller.isPreviewModalOpen}
            onClose={controller.closePreviewModal}
            file={controller.fileToPreview}
            relatedFiles={controller.relatedFiles}
          />
          <FeedbackViewDialog
            isOpen={feedback.feedbackViewDialogState.isOpen}
            onClose={feedback.closeFeedbackViewDialog}
            onEdit={feedback.switchToEditMode}
            onRemove={() => void feedback.handleFeedbackViewDialogRemove()}
            feedback={feedback.feedbackViewDialogState.feedback}
            canEdit={
              feedback.feedbackViewDialogState.feedback
                ? feedback.canEditFeedback(
                    feedback.feedbackViewDialogState.feedback,
                  )
                : false
            }
            error={feedback.feedbackViewDialogState.error}
            isRemoving={feedback.feedbackViewDialogState.isRemoving}
          />
          <FeedbackCommentDialog
            isOpen={feedback.feedbackDialogState.isOpen}
            onClose={feedback.closeFeedbackDialog}
            onSubmit={feedback.handleFeedbackDialogSubmit}
            sentiment={feedback.feedbackDialogState.sentiment}
            mode={feedback.feedbackDialogState.mode}
            initialComment={feedback.feedbackDialogState.initialComment}
            error={feedback.feedbackDialogState.error}
          />
          {renderSettings({
            isOpen: controller.isSettingsOpen,
            onClose: () => controller.setIsSettingsOpen(false),
            openTab: controller.settingsTab,
          })}
          <AddinHistoryDrawerCore
            isOpen={controller.isHistoryMenuOpen}
            onClose={closeHistoryDrawer}
            onOpenSettings={openSettingsFromDrawer}
            panelId={HISTORY_DRAWER_PANEL_ID}
            sectionsBeforeHistory={drawerSectionsBeforeHistory}
            sectionsAfterHistory={drawerSectionsAfterHistory}
          />
        </div>
      </AddinPaneOpenProviders>
    </ChatInputControlsProvider>
  );
}
