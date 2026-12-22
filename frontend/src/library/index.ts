import "./styles.css";
import "non.geist";
import "non.geist/mono";

export * from "@/shared";

export { Trans, useLingui } from "@lingui/react";
export {
  TEXT_SIZE_OPTIONS,
  ThemeProvider,
  useTheme,
  type TextSize,
  type ThemeMode,
  type ThemeProviderProps,
} from "@/components/providers/ThemeProvider";
export { ApiProvider } from "@/components/providers/ApiProvider";
export { GenerationStatusPoller } from "@/components/providers/GenerationStatusPoller";
export * from "@/components/ui/Chat";
export {
  ChatInputControlsProvider,
  useChatInputControls,
} from "@/components/ui/Chat/ChatInputControlsContext";
export {
  DelegatedRunsSection,
  type DelegatedRunsSectionProps,
} from "@/components/ui/Chat/DelegatedRunsSection";
export {
  useChatHeader,
  type ChatHeaderState,
} from "@/hooks/chat/useChatHeader";
export { useChatCanEdit } from "@/hooks/chat/useChatCanEdit";
export {
  seedGenerationStatusFromListing,
  useGenerationStatusStore,
} from "@/hooks/chat/store/generationStatusStore";
export { useGenerationIndicatorCount } from "@/hooks/chat/useGenerationIndicatorCount";
export { CountBadge } from "@/components/ui/Controls/CountBadge";
export { DelegatedRunOpenProvider } from "@/providers/DelegatedRunOpenProvider";
export {
  McpSettingsOpenProvider,
  type McpSettingsOpener,
} from "@/providers/McpSettingsOpenProvider";
export {
  OutlookSourceNavigationProvider,
  type OutlookSourceNavigator,
} from "@/providers/OutlookSourceNavigationProvider";
export { uniqueOutlookId } from "@/lib/outlookNavigation";
export {
  ChatMessage,
  type ChatMessageHostComponents,
  type ChatMessageProps,
} from "@/components/ui/Chat/ChatMessage";
export {
  MessageSentWith,
  type MessageSentWithProps,
} from "@/components/ui/Message/MessageSentWith";
export {
  registerSentWithDescriptors,
  sentWithChipsFor,
  type SentWithChip,
  type SentWithDescriptor,
} from "@/utils/chat/sentWith";
export * from "@/components/ui/MessageList";
// Named explicitly: the library build drops re-exported bindings from the
// `export *` above unless something in the bundle references them directly.
export {
  MessageEditProvider,
  useMessageEdit,
  type MessageEditContextValue,
} from "@/components/ui/MessageList/MessageEditContext";
export {
  MessageEditor,
  type MessageEditorProps,
  type MessageEditorTokenContext,
} from "@/components/ui/MessageList/MessageEditor";
export {
  HostArtifactProvider,
  MessageContent,
  useHostArtifact,
  useOutlookArtifact,
  type HostFenceRules,
} from "@/components/ui/Message/MessageContent";
export type {
  HostArtifact,
  HostSubmittedCard,
  OutlookArtifact,
} from "@/types/chat";
export { submittedCardsOf } from "@/types/chat";
export { MessageTimestamp } from "@/components/ui/Message/MessageTimestamp";
export { DefaultMessageControls } from "@/components/ui/Message/DefaultMessageControls";
export { ReadAloudButton } from "@/components/ui/Message/ReadAloudButton";
export type { ReadAloudButtonProps } from "@/components/ui/Message/ReadAloudButton";
export {
  DefaultEratoEmailCodeBlock,
  EratoEmailSuggestion,
} from "@/components/ui/Message/EratoEmailSuggestion";
export {
  DefaultEratoAppointmentCodeBlock,
  EratoAppointmentBlock,
} from "@/components/ui/Message/EratoAppointmentBlock";
export { ImageContentDisplay } from "@/components/ui/Message/ImageContentDisplay";
export {
  Trace,
  groupIntoTraceClusters,
  isTraceablePart,
  durationFromTracePartsOrLegacyMessageTimestamps,
  type TraceCluster,
  type TraceablePart,
} from "@/components/ui/Trace";
export { FilePreviewModal } from "@/components/ui/Modal/FilePreviewModal";
export { ModalBase } from "@/components/ui/Modal/ModalBase";
export {
  ActionConfirmationCard,
  type ActionConfirmationStatus,
} from "@/components/ui/Message/ActionConfirmationCard";
export { AppearanceTabContent } from "@/components/ui/Settings/AppearanceTabContent";
export { AudioInputTabContent } from "@/components/ui/Settings/AudioInputTabContent";
export { TextSizeSetting } from "@/components/ui/Settings/TextSizeSetting";
export {
  SettingsPageList,
  useSettingsPages,
  type SettingsPagesState,
} from "@/components/ui/Settings/SettingsPages";
export {
  EntityRow,
  type EntityRowStatus,
} from "@/components/ui/Settings/EntityRow";
export { McpToolApprovalSettings } from "@/components/ui/Settings/McpToolApprovalSettings";
export {
  ClientToolDecisionList,
  type ClientToolDecisionListTool,
} from "@/components/ui/Settings/ClientToolDecisionList";
export {
  approvalToolRows,
  useApprovalTools,
} from "@/components/ui/Settings/OfficeAppsToolDecisions";
export {
  addUnsetClientToolDecisions,
  controlDecisionOf,
  clientToolDecisionOf,
  saveClientToolDecision,
} from "@/lib/clientToolDecisions";
export { alwaysAllowLockedLine } from "@/lib/toolCallGist/decisionLabels";
export {
  spokenApprovalFor,
  spokenApprovalPieces,
  voiceApprovalOffered,
} from "@/lib/toolCallGist/spokenCard";
export { DisclaimersPane } from "@/components/ui/Settings/DisclaimersPane";
export {
  disclaimersSettingsHref,
  isDisclaimersSettingsLink,
  settingsClosedLocation,
} from "@/lib/disclaimersSettingsLink";
export {
  McpToolPermissionsRoster,
  type McpToolPermissionsRosterProps,
} from "@/components/ui/Settings/McpToolPermissionsRoster";
export {
  McpToolDecisionControl,
  mcpToolDecisionLabel,
  mcpToolDecisionUnavailableReason,
  mcpToolDecisionUnavailableText,
  type McpToolDecisionControlProps,
} from "@/components/ui/Settings/McpToolDecisionControl";
export {
  McpToolGroup,
  type McpToolGroupProps,
} from "@/components/ui/Settings/McpToolGroup";
export {
  groupMcpTools,
  mcpToolGroupLabel,
  MCP_TOOL_GROUP_KEYS,
  type McpToolGroupKey,
} from "@/components/ui/Settings/mcpToolGroups";
export {
  MCP_TOOL_DECISIONS,
  decisionOfEffective,
  groupChoiceChanges,
  groupCommonDecision,
  offeredDecisions,
  planDecisionChanges,
  policyDefault,
  storedDecisionFor,
  type McpToolDecision,
  type McpToolDecisionAvailability,
  type McpToolDecisionChange,
  type McpToolDecisionPlan,
  type McpToolGroupChoice,
} from "@/components/ui/Settings/mcpToolDecisions";
export {
  McpToolRow,
  mcpToolBadges,
  type McpToolRowProps,
} from "@/components/ui/Settings/McpToolRow";
export {
  mcpServerDescription,
  mcpServerStatus,
} from "@/components/ui/Settings/mcpServerStatus";
export {
  McpToolsBrowserModal,
  type McpToolsBrowserModalProps,
} from "@/components/ui/Chat/McpToolsBrowserModal";
export {
  buildMcpToolsSection,
  summarizeMcpConnectors,
  MCP_TOOLS_SECTION_ID,
  MCP_TOOLS_OPEN_ITEM_ID,
} from "@/components/ui/Chat/mcpToolsSection";
export {
  ServersToolsPane,
  type ServersToolsMcpConfig,
} from "@/components/ui/Settings/ServersToolsPane";
export {
  AssistantWelcomeLower,
  AssistantWelcomeScreen,
  type AssistantWelcomeScreenProps,
  AssistantWelcomeUpper,
} from "@/components/ui/Assistant/AssistantWelcomeScreen";
export {
  ChatHistoryList,
  ChatHistoryListSkeleton,
  type ChatHistoryListProps,
} from "@/components/ui/Chat/ChatHistoryList";
export {
  SidebarCollapsibleSection,
  sidebarInsetClassName,
  sidebarItemClassName,
} from "@/components/ui/Chat/SidebarCollapsibleSection";
export {
  SidebarNavigationItem,
  sidebarNavigationIconClassName,
  type SidebarNavigationItemProps,
} from "@/components/ui/Chat/SidebarNavigationItem";
export type { ChatTopLeftAccessoryProps } from "@/components/ui/Chat/ChatTopLeftAccessory";
export type { ChatReasoningEffort } from "@/hooks/chat/useChatReasoningEffort";
export { AttachmentNotice } from "@/components/ui/FileUpload/AttachmentNotice";
export type { AttachmentNoticeProps } from "@/components/ui/FileUpload/AttachmentNotice";
export { FilePreviewButton } from "@/components/ui/FileUpload/FilePreviewButton";
export { FilePreviewLoading } from "@/components/ui/FileUpload/FilePreviewLoading";
export {
  DefaultStarterPromptsSection,
  type StarterPromptsRendererProps,
} from "@/components/ui/Chat/StarterPromptsSection";
export {
  FileSourceSelector,
  type FileSourceSelectorProps,
} from "@/components/ui/FileUpload/FileSourceSelector";
export {
  TeamsConversationView,
  DefaultTeamsConversationView,
  type TeamsConversationViewProps,
} from "@/components/ui/Teams/TeamsConversationView";
export {
  TeamsTranscriptDetail,
  type TeamsTranscriptDetailProps,
  type TeamsTranscriptNamedUpload,
} from "@/components/ui/Teams/TeamsTranscriptDetail";
export {
  teamsTranscriptItemId,
  useTeamsTranscriptContextItems,
  type TeamsTranscriptContextEntry,
  type TeamsTranscriptContextOptions,
} from "@/components/ui/Teams/useTeamsTranscriptContextItems";
export {
  readTeamsTranscriptIndex,
  useTeamsTranscriptIndex,
  useTeamsTranscriptIndexes,
  type TeamsTranscriptIndexRead,
} from "@/hooks/teams/useTeamsTranscriptIndex";
export {
  DefaultGroupedFileAttachmentsPreview,
  GroupedFileAttachmentsPreview,
} from "@/components/ui/FileUpload/GroupedFileAttachmentsPreview";
export {
  WelcomeScreen,
  WelcomeScreenLower,
  type WelcomeScreenProps,
  WelcomeScreenUpper,
} from "@/components/ui/WelcomeScreen";
export { AnchoredPopover } from "@/components/ui/Controls/AnchoredPopover";
export {
  PopoverChrome,
  PopoverPanel,
  PopoverSectionHeader,
  PopoverSeparator,
  resolvePopoverViewportPadding,
  type PopoverChromeProps,
  type PopoverPanelProps,
  type PopoverPosition,
  type PopoverSectionHeaderProps,
  type PopoverSeparatorProps,
  type PopoverWidth,
} from "@/components/ui/Controls/PopoverPanel";
export { Button } from "@/components/ui/Controls/Button";
export { RadioCard } from "@/components/ui/Controls/RadioCard";
export {
  DropdownMenu,
  type DropdownMenuActionItem,
  type DropdownMenuItem,
  type DropdownMenuProps,
  type DropdownMenuSubmenuItem,
  type DropdownSubmenu,
} from "@/components/ui/Controls/DropdownMenu";
export { Row, type RowProps } from "@/components/ui/Controls/Row";
export {
  Checkbox,
  type CheckboxProps,
} from "@/components/ui/Controls/Checkbox";
export {
  SELECTABLE_ROW_CHECKBOX_SELECTOR,
  SelectableRow,
  type SelectableRowLayout,
  type SelectableRowProps,
  type SelectableRowTone,
} from "@/components/ui/Controls/SelectableRow";
export {
  DetailFields,
  type DetailField,
  type DetailFieldsLayout,
  type DetailFieldsProps,
} from "@/components/ui/Container/DetailFields";
export {
  ActionBar,
  type ActionBarProps,
} from "@/components/ui/Container/ActionBar";
export {
  ListToolbar,
  type ListToolbarProps,
} from "@/components/ui/Container/ListToolbar";
export {
  MASTER_DETAIL_OVERLAY_QUERY,
  MasterDetailLayout,
  type MasterDetailLayoutProps,
} from "@/components/ui/Container/MasterDetailLayout";
export {
  ListGroupHeading,
  type ListGroupHeadingProps,
} from "@/components/ui/Container/ListGroupHeading";
export {
  ComponentSlot,
  type ComponentSlotProps,
} from "@/components/ui/Feedback/ComponentSlot";
export {
  DetailPane,
  DetailPaneSection,
  type DetailPaneProps,
  type DetailPaneSectionProps,
} from "@/components/ui/Container/DetailPane";
export { type AlertProps } from "@/components/ui/Feedback/Alert";
export {
  TabRail,
  type TabRailOption,
  type TabRailProps,
} from "@/components/ui/Controls/TabRail";
export { Alert } from "@/components/ui/Feedback/Alert";
export {
  ProgressBar,
  type ProgressBarProps,
  type ProgressBarSize,
  type ProgressBarTone,
} from "@/components/ui/Feedback/ProgressBar";
export { SpinnerIcon } from "@/components/ui/Feedback/SpinnerIcon";
export {
  Toaster,
  toast,
  type ToasterPlacement,
  type ToastDescriptor,
  type ToastInput,
  type ToastVariant,
  type ToastAction,
} from "@/components/ui/Toast";
export {
  FormField,
  Input,
  Textarea,
  type FormFieldProps,
  type InputProps,
  type TextareaProps,
} from "@/components/ui/Input";
export { ChatErrorBoundary } from "@/components/ui/Feedback/ChatErrorBoundary";
export { AppErrorBoundary } from "@/components/ui/Feedback/AppErrorBoundary";
export {
  checkForNewerBuild,
  installChunkLoadRecovery,
  installUpdateCheck,
} from "@/lib/chunkLoadRecovery";
export { showUpdateAvailableNotice } from "@/components/ui/Feedback/updateAvailableNotice";
export {
  installComposeDraftReloadKeeper,
  saveComposeDraftForReload,
} from "@/hooks/chat/composeDraftReloadKeeper";
export { plainErrorMessage } from "@/utils/plainErrorMessage";
export { FeedbackCommentDialog } from "@/components/ui/Feedback/FeedbackCommentDialog";
export { FeedbackViewDialog } from "@/components/ui/Feedback/FeedbackViewDialog";
export { I18nProvider } from "@/providers/I18nProvider";
export { ProfileProvider } from "@/providers/ProfileProvider";
export {
  DesktopSidecarConfigurationSync,
  DesktopSidecarProvider,
  DEFAULT_DESKTOP_SIDECAR_ENDPOINT,
  resolveDesktopSidecarEndpoint,
  useDesktopSidecar,
  type DesktopSidecarContextValue,
  type DesktopSidecarProviderProps,
} from "@/providers/DesktopSidecarProvider";
// Protocol types the Outlook add-in needs to map a sidecar conversation.
export type {
  DesktopSidecarClient,
  OutlookAttachmentReference,
  OutlookConversationMessage,
  OutlookMessageBody,
  OutlookMessageRecipient,
  SidecarClientInfo,
  SidecarLocalTrace,
  SidecarLocalTraceStep,
  SidecarProgressV1Result,
} from "@erato/desktop-sidecar-protocol";
// Host compositions build their sidecar identity with this.
export { createBrowserClientInfo } from "@erato/desktop-sidecar-protocol";
// On-device trace of sidecar-backed tool calls: hosts record what the sidecar
// reported, the trace subtree under the tool step renders it.
export {
  clearSidecarLocalTrace,
  getSidecarLocalTrace,
  markSidecarLocalTraceStopped,
  persistedSidecarLocalTrace,
  recordSidecarLocalTrace,
  sanitizeSidecarLocalTrace,
} from "@/lib/desktopSidecar/localTraceStore";
export {
  applySidecarTraceSteps,
  mergeSidecarTraces,
  sidecarTraceRows,
  type SidecarTraceRow,
} from "@/lib/desktopSidecar/traceEvents";
export {
  NestedTraceView,
  type NestedTraceViewProps,
} from "@/components/ui/Trace/NestedTraceView";
export {
  SidecarLocalTraceView,
  type SidecarLocalTraceViewProps,
} from "@/components/ui/Trace/SidecarLocalTraceView";
export {
  SidecarLocalTraceSubtree,
  type SidecarLocalTraceSubtreeProps,
} from "@/components/ui/Trace/SidecarLocalTraceSubtree";
// On-device answers the user declined to share: kept on the device that made
// them, rendered outside the transcript.
export {
  NEW_CHAT_LOCAL_ANSWER_KEY,
  SIDECAR_LOCAL_ANSWERS_KEY,
  addSidecarLocalAnswer,
  dismissSidecarLocalAnswer,
  parseSidecarLocalAnswers,
  rekeySidecarLocalAnswers,
  removeMatchingSidecarLocalAnswer,
  sidecarLocalAnswersForChat,
  sidecarLocalAnswersPersistedOptions,
  type SidecarLocalAnswer,
} from "@/lib/desktopSidecar/localAnswers";
export {
  SidecarLocalAnswerPanel,
  type SidecarLocalAnswerPanelProps,
} from "@/components/ui/DesktopSidecar/SidecarLocalAnswerPanel";
export {
  FileCapabilitiesProvider,
  useFileCapabilitiesContext,
} from "@/providers/FileCapabilitiesProvider";
export {
  ChatProvider,
  ChatContext,
  ChatContextProviders,
  ChatSessionContext,
  ChatTranscriptContext,
  useChatContext,
  useChatSession,
  useChatTranscript,
  useChatTranscriptSelector,
  useOptionalChatSession,
  type ChatContextValue,
  type ChatSessionValue,
  type ChatTranscriptValue,
} from "@/providers/ChatProvider";
export {
  useConversationMessage,
  useConversationSelector,
} from "@/components/ui/Message/ConversationMessages";
export {
  useStableChatMessages,
  useStableValue,
} from "@/utils/chat/stableValues";
export {
  catalogLoaded,
  defaultLocale,
  dynamicActivate,
  getSupportedLocale,
  getValidLocale,
  i18n,
  inLocale,
  loadCatalog,
} from "@/lib/i18n";
export {
  VoiceRuntimeProvider,
  Ricky0123VadEngine,
  getDefaultVoiceRuntimeBasePath,
  resolveVoiceRuntimeAssets,
  createRicky0123VadAssetOptions,
  createRicky0123VadEngine,
  useVoiceRuntimeAssets,
  type Ricky0123VadAssetOptions,
  type Ricky0123VadEngineOptions,
  type Ricky0123VadRuntimeAssets,
  type VoiceVadEngine,
  type VoiceVadEngineOptions,
  type VoiceVadEvent,
  type VoiceVadEventListener,
  type VoiceVadFrame,
  type VoiceVadFrameProbabilities,
  type VoiceVadModel,
  type VoiceRuntimeAssetOverrides,
  type VoiceRuntimeAssets,
  type VoiceRuntimeProviderProps,
} from "@/lib/voice-runtime";
export { env, type Env } from "@/app/env";
export {
  useChat,
  useChatActions,
  useChatHistory,
  useChatMessaging,
  useModelHistory,
  useModelSwitches,
  useStandardMessageActions,
  useTokenManagement,
  useActiveModelSelection,
} from "@/hooks/chat";
export { useSendEssentials } from "@/hooks/chat/useSendEssentials";
export { useBudgetStatus } from "@/hooks/budget/useBudgetStatus";
export {
  useConversationDropzone,
  useFileDropzone,
  useFileUploadStore,
  useFileUploadWithTokenCheck,
  useStandaloneFileUpload,
} from "@/hooks/files";
export {
  UploadTooLargeError,
  UploadUnknownError,
  isUploadTooLarge,
  type UploadError,
} from "@/hooks/files/errors";
export { validateFileSizes } from "@/utils/validateFileSizes";
export {
  ChatBubbleIcon,
  CheckIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CloseIcon,
  ComputerIcon,
  DocumentIcon,
  FolderIcon,
  MailIcon,
  MoonIcon,
  OpenNewWindowIcon,
  PageIcon,
  SettingsIcon,
  SidebarToggleIcon,
  SunIcon,
  WarningIcon,
} from "@/components/ui/icons";
export {
  ChatHistoryFilterMenu,
  type ChatHistoryFilterMenuProps,
} from "@/components/ui/Chat/ChatHistoryFilterMenu";
export {
  NewChatItem,
  NoFilterMatchesRow,
} from "@/components/ui/Chat/ChatHistorySidebar";
export {
  SidebarBand,
  type SidebarBandEdge,
  type SidebarBandProps,
} from "@/components/ui/Chat/SidebarBand";
export {
  SidebarToggle,
  type SidebarToggleProps,
  type SidebarToggleSurface,
} from "@/components/ui/Chat/SidebarToggle";
export { EditChatTitleDialog } from "@/components/ui/Chat/EditChatTitleDialog";
export { ChatShareDialog } from "@/components/ui/Chat/ChatShareDialog";
export {
  dismissChatActionFailure,
  runChatAction,
  type ChatAction,
} from "@/components/ui/Chat/chatActionFeedback";
export {
  CHAT_HISTORY_FILTER_DEFAULTS,
  CHAT_HISTORY_SOURCE_VALUES,
  chatHistorySourcesFromCreatedVia,
  createChatHistoryFilterStore,
  hasActiveFilters,
  isDefaultFilters,
  isSourceFilterActive,
  isSourceFilterAvailable,
  sanitizeChatHistoryFilters,
  useChatHistoryFilterFoldback,
  useChatHistoryListFilters,
  useSanitizedChatHistoryFilters,
  type ChatHistoryFilterStoreHook,
  type ChatHistoryFilterValues,
  type ChatHistoryGroupBy,
  type ChatHistorySource,
  type ChatHistorySourceFilter,
  type ChatHistorySourceMode,
  type ChatHistoryStatusFilter,
  type ChatHistoryTypeFilter,
} from "@/hooks/chat/store/chatHistoryFilterStore";
export { setClientPlatform } from "@/lib/clientPlatform";
export { reportOfficeHostStart } from "@/lib/officeHostReport";
export type { OfficeHostReport } from "@/lib/officeHostReport";
export {
  buildInfiniteChatsQueryKey,
  buildRecentChatsFilterParams,
  removeArchivedChatFromLists,
  useInfiniteRecentChats,
  useUnarchiveChat,
  useUpdateChatTitle,
  type RecentChatsListFilters,
} from "@/hooks/chat/useInfiniteRecentChats";
export {
  useGroupedChatSessions,
  useGroupedLoadMorePaused,
} from "@/hooks/chat/useGroupedChatSessions";
export {
  groupChatSessions,
  resolveChatAttentionStatus,
  type ChatSessionGroup,
} from "@/utils/chatHistoryGrouping";
export {
  UNTITLED_BACKEND_SENTINEL,
  mapRecentChatToSession,
} from "@/utils/chat/recentChatSession";
export type { ChatSession } from "@/types/chat";
export {
  useChatInputHandlers,
  useSidebar,
  usePaginatedData,
  useMessageListVirtualization,
  useScrollEvents,
  useFilePreviewModal,
  useThemedIcon,
  usePageAlignment,
} from "@/hooks/ui";
export { useMessageFeedback } from "@/hooks/chat/useMessageFeedback";
export { useMessagingStore } from "@/hooks/chat/store/messagingStore";
export {
  useConfirmationRegistryStore,
  useHasPendingConfirmation,
} from "@/hooks/chat/store/confirmationRegistryStore";
export { useProfile } from "@/hooks/useProfile";
export {
  usePersistedState,
  type PersistedStateOptions,
} from "@/hooks/usePersistedState";
export {
  selectAddinSessionAction,
  type AddinSessionMode,
  type AddinSessionTrigger,
  type AddinSessionAction,
  type AddinSessionState,
  type AddinSessionPolicy,
  type AddinSessionActionInput,
} from "@/lib/addinSession";
// The generated client is part of the public library surface. Keep the
// complete operation set available to consumers, including the low-level
// fetch functions, query builders, and React Query hooks.
export * from "@/lib/generated/v1betaApi/v1betaApiComponents";
export { Chat } from "@/components/ui/Chat";
export type * from "@/lib/generated/v1betaApi/v1betaApiSchemas";
export {
  v1betaApiFetch,
  type ErrorWrapper,
  type V1betaApiFetcherOptions,
} from "@/lib/generated/v1betaApi/v1betaApiFetcher";
export {
  queryKeyFn,
  useV1betaApiContext,
  type V1betaApiContext,
} from "@/lib/generated/v1betaApi/v1betaApiContext";
export {
  FeatureConfigProvider,
  StaticFeatureConfigProvider,
  useMessageActionsFeature,
  defaultStaticFeatureConfig,
  useAudioConversationalFeature,
  useFeatureConfig,
  useAssistantsFeature,
  useChatInputFeature,
  useChatSharingFeature,
  useMessageFeedbackFeature,
  useTraceFeature,
  useUploadFeature,
  type FeatureConfig,
  type MessageFeedbackFeatureConfig,
  type TraceFeatureConfig,
} from "@/providers/FeatureConfigProvider";
export { EratoUiProvider, type EratoUiProviderProps } from "./EratoUiProvider";
export {
  applyComponentKitRegistrations,
  componentRegistry,
  resolveComponentOverride,
  type ComponentRegistry,
  type ComponentKitComponentRegistration,
  type ComponentKitRegistration,
  type EratoEmailCodeBlockProps,
  type EratoAppointmentCodeBlockProps,
  type HostCardCodeBlockProps,
  type ApprovalItemCardProps,
  type ApprovalItemDecisionExtras,
  type ChainedApplyOutcomeNoteProps,
  type NothingToApplyNoteProps,
  type ChatAddMenuExtraContentProps,
  type AddinStartViewProps,
  type AddinChatAccess,
  type AddinChatAccessProviderProps,
} from "@/config/componentRegistry";
export {
  CLIENT_ACTION_TOOL_NAME,
  CLIENT_TOOL_SCOPE_CHANGED,
  clientToolAvailabilityChanged,
  clientToolScopeChanged,
  registerClientToolExecutor,
  type ClientToolApprovalScope,
  type ClientToolApprovalScopeRef,
  type ClientToolExecutor,
  type ClientToolExecutorOptions,
  type ClientToolExecutionResult,
  type ClientToolValidationIssue,
  type ClientToolCallContext,
  type ClientToolHostGrant,
} from "@/hooks/chat/clientToolExecutors";
// Durable client operations: a shell registers handlers for parked calls and
// advertises the executor binding that may claim them.
export {
  registerClientOperationHandler,
  requestClientOperationSweep,
} from "@/lib/clientOperations/handlers";
export { ClientToolOperationHandler } from "@/lib/clientOperations/clientToolHandler";
export { registerOperationExecutor } from "@/lib/clientOperations/registration";
export { clientOperationDeviceId } from "@/lib/clientOperations/deviceId";
export type { ClientOperationHandler } from "@/lib/clientOperations/coordinator";
export type { ExecutorBinding } from "@/lib/generated/v1betaApi/v1betaApiSchemas";
export { createLogger } from "@/utils/debugLogger";
export {
  copyEmailToClipboard,
  emailDraftHtmlToText,
  htmlToPlainText,
  isEmailDraftHtml,
  transformEmailFencesForCopy,
} from "@/utils/emailClipboard";
export { mapOutsideCodeFences } from "@/utils/codeFences";
export {
  conversationKey,
  type TeamsChannelConversationRef,
  type TeamsChatConversationRef,
  type TeamsConversationRef,
  type TeamsMessageRef,
} from "@/utils/teams/teamsConversationRef";
export {
  buildTeamsMessageAttachmentGroups,
  type TeamsAttachmentPreviewGroups,
} from "@/utils/teams/teamsAttachmentGroups";
export {
  teamsTranscriptChipText,
  type TeamsTranscriptChipText,
} from "@/utils/teams/teamsTranscriptContext";
export {
  TEAMS_TRANSCRIPT_INDEX_MARKER,
  TEAMS_TRANSCRIPT_INDEX_VERSION,
  parseTeamsTranscriptIndex,
  type TeamsTranscriptIndex,
  type TeamsTranscriptIndexAsset,
  type TeamsTranscriptIndexMessage,
  type TeamsTranscriptIndexSection,
  type TeamsTranscriptIndexWindow,
} from "@/utils/teams/teamsTranscriptIndex";
export { sanitizeHtmlPreview } from "@/utils/sanitizeHtmlPreview";
export {
  extractTextFromContent,
  parseContent,
  type UiImagePart,
} from "@/utils/adapters/contentPartAdapter";
export { getSupportedFileTypes } from "@/utils/capabilitiesToFileTypes";
export {
  findCapabilityByExtension,
  hasSupportedOperations,
} from "@/utils/fileCapabilities";
export {
  mapMessageToUiMessage,
  type UiChatMessage,
} from "@/utils/adapters/messageAdapter";
export { getIdToken, setIdToken } from "@/auth/tokenStore";
export {
  fetchWithAuthRecovery,
  isSignedOutResponse,
  setAuthRecoveryHandler,
  tryRecoverAuth,
  type AuthRecoveryHandler,
} from "@/auth/authRecovery";

export type { Message } from "@/types/chat";
export type {
  MessageAction,
  MessageControlsComponent,
  MessageControlsContext,
  MessageReadAloudFacts,
} from "@/types/message-controls";
export type { ChatInputControlsHandle } from "@/components/ui/Chat/ChatInputControlsContext";
export type {
  SendHostMadeParts,
  SendMessagePreparation,
} from "@/hooks/chat/sendMessagePreparation";
export type { AssistantMention } from "@/utils/chat/assistantMentions";
export type { DelegationRunMode } from "@/lib/generated/v1betaApi/v1betaApiSchemas";
export type {
  ActionFacetInfo,
  ActionFacetRequest,
  ApprovalToolInfo,
  ChainedApprovalRef,
  ChatModel,
  ContentPart,
  FacetsResponse,
  FileUploadItem,
  UpdateProfilePreferencesRequest,
  UserProfile,
} from "@/lib/generated/v1betaApi/v1betaApiSchemas";
export { FileTypeUtil, type FileType } from "@/utils/fileTypes";
export type {
  FileUploadItemWithSize,
  LocalFilePreviewItem,
} from "@/components/ui/FileUpload/FilePreviewBase";
export { DEFAULT_MAX_FILES_PER_MESSAGE } from "@/utils/fileUploadLimits";
export { formatFileSize } from "@/components/ui/FileUpload/FilePreviewBase";
export { FileAttachmentsPreview } from "@/components/ui/FileUpload/FileAttachmentsPreview";
export type {
  ChatInputAttachmentPreviewProps,
  ChatInputAudioTranscriptionControls,
} from "@/components/ui/FileUpload/FileAttachmentsPreview";
export type { AttachmentTileStatus } from "@/components/ui/FileUpload/AttachmentTile";
export {
  audioTranscriptionTileStatus,
  type AudioTranscriptionTileStatus,
} from "@/components/ui/FileUpload/audioTranscriptionStatus";
export {
  actionFacetEstimate,
  ComposerContextArea,
  ComposerContextLane,
  ComposerModeChips,
  DefaultComposerContextChipFace,
  useLiveAnnouncement,
  type ActionFacetForEstimate,
  type ComposerContextAreaProps,
  type ComposerContextChipFaceProps,
  type ComposerContextDetail,
  type ComposerContextDetailAction,
  type ComposerContextDetailRenderContext,
  type ComposerContextDismissScope,
  type ComposerContextIconName,
  type ComposerContextItem,
  type ComposerContextLaneProps,
  type ComposerContextState,
  type ComposerContextTone,
  type ComposerMode,
  type ComposerModeChipsProps,
  type ComposerNotice,
} from "@/components/ui/Chat/ComposerContext";
export type { FileAttachmentsPreviewProps } from "@/components/ui/FileUpload/FileAttachmentsPreview";
export type {
  FileAttachmentGroup,
  FileAttachmentGroupItem,
  GroupedFileAttachmentsPreviewProps,
  ThreadMessageAttachmentItem,
} from "@/components/ui/FileUpload/GroupedFileAttachmentsPreview";

export { useMcpBrowserAuthorization } from "@/hooks/ui/useMcpBrowserAuthorization";

// Mount beside the host's <Toaster />: a host that can authorize an MCP
// server has to be able to report how that authorization ended, including
// after the user has closed the settings surface they started it from.
export { McpAuthorizationToasts } from "@/components/ui/Settings/mcpAuthorizationToasts";

// Optional local tools and mailbox access are shared; host SDK adapters stay in the add-in.
export { DesktopSidecarClientTools } from "@/providers/DesktopSidecarClientTools";
export {
  readSidecarConversation,
  resolveSidecarMailbox,
  resolveSidecarMailboxId,
  SidecarConversationUnavailableError,
} from "@/lib/desktopSidecar/mailboxAccess";
export { sidecarSourceError } from "@/lib/desktopSidecar/sourceCapabilities";

export { Select, type SelectProps } from "@/components/ui/Input/Select";
export {
  TextComparison,
  type TextComparisonView,
} from "@/components/ui/Message/TextComparison";

export { ClientOperationPoller } from "@/providers/ClientOperationPoller";

// Word review: the plan model and the review card, read-only unless a host
// that can write to the document supplies an adapter.
export * from "@/lib/wordReview";
export * from "@/components/ui/WordReview";

export {
  installAudioCaptureAccessPolicy,
  type AudioCaptureAccessPolicy,
} from "@/hooks/audio/audioCaptureAccess";
export { holdComposeReload } from "@/hooks/chat/composeReloadState";

export { default as BrandingOverviewPage } from "@/pages/BrandingOverviewPage";

export { AssistantWelcomeContent } from "@/components/ui/Assistant/AssistantWelcomeContent";
