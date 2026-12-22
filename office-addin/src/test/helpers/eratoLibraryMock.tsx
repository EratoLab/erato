import { useCallback, useMemo, useState } from "react";

import type * as EratoLibrary from "@erato/frontend/library";
import type { Context, ReactNode } from "react";

/**
 * Default module body for `vi.mock("@erato/frontend/library", ...)`.
 *
 * A factory mock replaces the barrel wholesale, so every name the tree under
 * test imports has to be present or the import throws before a single
 * assertion runs. Hand-written factories therefore grow to dozens of inert
 * entries, and each new host export has to be added to all of them by hand —
 * the same failure mode a component kit hits, except it surfaces as a red
 * suite rather than a silent revert.
 *
 * `DEFAULT_STUBS` carries the inert half once; a test spreads its own
 * assertion-bearing stubs over it. The companion test checks the set against
 * the real barrel, so a name added to the host surface cannot leave a hole
 * here.
 *
 * Stubs are shape-preserving, not just name-preserving: a consumer reading
 * `FILE_PREVIEW_STYLES.progress.container` or calling `getState()` on a store
 * needs the nesting, not a bare component. Defaults are plain functions rather
 * than `vi.fn()` so no call history is shared between `it` blocks — a test
 * asserting on a call supplies its own spy through `overrides`.
 */

type StubProps = Record<string, unknown>;

const noop = () => {};

const StubNothing = () => null;

const StubPassthrough = ({ children }: { children?: ReactNode }) => children;

const StubButton = ({
  icon: _icon,
  ...props
}: StubProps & { icon?: ReactNode; ref?: unknown }) => (
  <button {...(props as Record<string, never>)} />
);

/** Opens and closes through its trigger, with the panel inline instead of in a portal. */
const StubAnchoredPopover = ({
  isOpen,
  onOpenChange,
  trigger,
  children,
}: {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  trigger: (props: Record<string, unknown>) => ReactNode;
  children?: ReactNode;
}) => (
  <>
    {trigger({
      type: "button",
      onClick: () => onOpenChange(!isOpen),
      "aria-expanded": isOpen,
    })}
    {isOpen ? children : null}
  </>
);

const StubInput = ({
  error: _error,
  ...props
}: StubProps & { error?: unknown; ref?: unknown }) => (
  <input {...(props as Record<string, never>)} />
);

// A native select, so a test can pick an option; the label names it as the field's <label> does.
const StubSelect = ({
  label,
  description: _description,
  error: _error,
  ...props
}: StubProps & {
  label?: string;
  description?: string;
  error?: string;
  ref?: unknown;
}) => <select aria-label={label} {...(props as Record<string, never>)} />;

const StubModalBase = ({
  children,
  isOpen,
}: {
  children?: ReactNode;
  isOpen?: boolean;
}) => (isOpen ? children : null);

// Mirrors the primitive's own `data-ui` default, which add-in lookups query.
const StubSidebarBand = ({
  children,
  className,
  dataUi,
  edge,
}: {
  children?: ReactNode;
  className?: string;
  dataUi?: string;
  edge?: string;
  flush?: boolean;
}) => (
  <div className={className} data-ui={dataUi ?? `sidebar-${edge}`}>
    {children}
  </div>
);

const StubSidebarToggle = ({
  label,
  expanded,
  attentionCount = 0,
  badgeTestId,
  children,
  surface: _surface,
  dataUi: _dataUi,
  ...props
}: StubProps & {
  label?: string;
  expanded?: boolean;
  attentionCount?: number;
  badgeTestId?: string;
  children?: ReactNode;
  surface?: string;
  dataUi?: string;
  ref?: unknown;
}) => (
  <button
    aria-label={label}
    aria-expanded={expanded}
    {...(props as Record<string, never>)}
  >
    {children}
    {attentionCount > 0 ? (
      // The real badge is aria-hidden; the count reaches the a11y tree
      // through the button's own label.
      <span aria-hidden="true" data-testid={badgeTestId}>
        {attentionCount}
      </span>
    ) : null}
  </button>
);

/**
 * Callable-and-inspectable store stub. `readState` runs per call so a state
 * a component mutates cannot leak into the next test.
 */
const createStoreStub = <S,>(readState: () => S) =>
  Object.assign(
    (selector?: (state: S) => unknown) => {
      const state = readState();
      return selector ? selector(state) : state;
    },
    { getState: readState },
  );

// Equal args give the same File, as the host's does, so identity checks on a
// chip's estimate hold under the mock too.
const stubEstimates = new Map<string, File>();
const stubActionFacetEstimate = (facet: {
  id: string;
  args?: Readonly<Record<string, string>>;
}): File => {
  const content = Object.entries(facet.args ?? {})
    .map(([name, value]) => `${name}: ${value}`)
    .join("\n\n");
  const key = `${facet.id}\u0000${content}`;
  let file = stubEstimates.get(key);
  if (!file) {
    file = new File([content], `${facet.id}.txt`, { type: "text/plain" });
    stubEstimates.set(key, file);
  }
  return file;
};

const EMPTY_TRANSCRIPT = {
  messages: {},
  messageOrder: [] as string[],
  streamingContent: [] as unknown[],
};
const EMPTY_CHAT = { ...EMPTY_TRANSCRIPT, currentChatId: null };
const EMPTY_CHAT_SESSION = {
  currentChatId: null,
  getTranscript: () => EMPTY_TRANSCRIPT,
};

export const DEFAULT_STUBS = {
  holdComposeReload: () => () => {},
  installAudioCaptureAccessPolicy: () => () => {},
  saveComposeDraftForReload: () => {},
  installComposeDraftReloadKeeper: () => () => {},
  useMessagingStore: {
    getState: () => ({
      activeStreamKey: "__new_chat__",
      getStreaming: () => ({ currentMessageId: null, isStreaming: false }),
      streamKeyAliases: {},
    }),
    subscribe: () => noop,
  },
  useMcpBrowserAuthorization: () => noop,
  // The wide layout: every tab is a tab panel, as before the narrow pages.
  useSettingsPages: <T extends string>({
    activeTab,
    title,
  }: {
    activeTab: T;
    title: string;
  }) => ({
    isNarrow: false,
    showList: false,
    shownTab: activeTab,
    modalProps: { title, placement: "center" as const },
    listProps: { pages: [], onOpen: noop, label: title, listRef: null },
    panelProps: (tab: T, ids: { tabId: string; panelId: string }) => ({
      id: ids.panelId,
      hidden: tab !== activeTab,
      role: "tabpanel" as const,
      "aria-labelledby": ids.tabId,
    }),
  }),
  SettingsPageList: StubNothing,
  ActionBar: StubPassthrough,
  ComponentSlot: StubNothing,
  ListGroupHeading: StubPassthrough,
  ListToolbar: StubPassthrough,
  MASTER_DETAIL_OVERLAY_QUERY: "(max-width: 40rem)",
  MasterDetailLayout: StubNothing,
  Select: StubSelect,
  TextComparison: StubNothing,
  useThemedIcon: () => null,
  getChatUrl: () => "",
  ModelSelector: StubNothing,
  StarterPromptsSection: StubNothing,
  AssistantWelcomeUpper: StubNothing,
  splitFilenameForDisplay: () => ({ stem: "", extension: "" }),
  isEmailDraftHtml: () => false,
  isImageFileResource: () => false,
  getFilePreviewUrl: () => undefined,
  FileAttachmentsPreview: StubNothing,
  ComposerContextArea: StubNothing,
  ComposerContextLane: StubNothing,
  MessageSentWith: StubNothing,
  registerSentWithDescriptors: noop,
  sentWithChipsFor: () => [],
  actionFacetEstimate: stubActionFacetEstimate,
  // The declared kit surface. Covered wholesale so a name pinned by
  // `kit-surface.ts` can never be the one missing entry that breaks linking.
  Alert: StubNothing,
  AnchoredPopover: StubAnchoredPopover,
  ArchivedChatPill: StubNothing,
  ArchiveIcon: StubNothing,
  AttachmentNotice: StubNothing,
  AttachmentTile: StubNothing,
  AttachmentTileList: StubNothing,
  audioTranscriptionTileStatus: () => null,
  Avatar: StubNothing,
  Button: StubButton,
  Card: StubPassthrough,
  // Mirrored rather than left neutral: a consumer reads an id off these to
  // find a row or an action, so a blank record is a crash, not an inert stub.
  CHAT_HISTORY_ROW_MENU_ID: {
    pin: "pin",
    share: "share",
    rename: "rename",
    archive: "archive",
    unarchive: "unarchive",
  },
  CHAT_HISTORY_ROW_TEST_ID: {
    row: "data-chat-id",
    archived: "chat-history-item-archived",
    runOrigin: "chat-history-item-run-origin",
    status: "chat-generation-status",
  },
  ChatAttentionStatusDot: StubNothing,
  ChatBubbleIcon: StubNothing,
  ChatHistoryListSkeleton: StubNothing,
  Checkbox: StubNothing,
  ChevronDownIcon: StubNothing,
  ChevronRightIcon: StubNothing,
  CloseIcon: StubNothing,
  CopyErrorButton: StubNothing,
  CountBadge: StubNothing,
  DefaultComposerContextChipFace: StubNothing,
  DefaultMessageControls: StubNothing,
  DetailFields: StubNothing,
  DetailPane: StubPassthrough,
  DetailPaneSection: StubPassthrough,
  DisclosureChevron: StubNothing,
  DocumentIcon: StubNothing,
  DropdownMenu: StubNothing,
  EditIcon: StubNothing,
  EntityRow: StubNothing,
  ErrorIcon: StubNothing,
  FilePreviewButton: StubNothing,
  FilePreviewLoading: StubNothing,
  FileUploadLoading: StubNothing,
  ImageLightbox: StubNothing,
  InfoIcon: StubNothing,
  Input: StubInput,
  InteractiveContainer: StubPassthrough,
  JsonDisplay: StubNothing,
  LoadingIndicator: StubNothing,
  LogOutIcon: StubNothing,
  MailIcon: StubNothing,
  MediaVideoIcon: StubNothing,
  MessageContent: StubNothing,
  MessageErrorAlert: StubNothing,
  MessageTimestamp: StubNothing,
  ModalBase: StubModalBase,
  MoreVertical: StubNothing,
  MultiplePagesIcon: StubNothing,
  MusicNoteIcon: StubNothing,
  OpenNewWindowIcon: StubNothing,
  PageHeader: StubPassthrough,
  PageIcon: StubNothing,
  PinIcon: StubNothing,
  PopoverChrome: StubPassthrough,
  PopoverPanel: StubPassthrough,
  PopoverSectionHeader: StubPassthrough,
  PopoverSeparator: StubNothing,
  ProgressBar: StubNothing,
  RadioCard: StubNothing,
  ReadAloudButton: StubNothing,
  ResolvedIcon: StubNothing,
  Row: StubPassthrough,
  // Mirrored, like the other string stubs: a consumer queries the DOM with it.
  SELECTABLE_ROW_CHECKBOX_SELECTOR:
    '[data-selectable-row] input[type="checkbox"]:not(:disabled)',
  SelectableRow: StubNothing,
  ShareIcon: StubNothing,
  SidebarBand: StubSidebarBand,
  SidebarCollapsibleSection: StubPassthrough,
  SidebarNavigationItem: StubNothing,
  SidebarToggle: StubSidebarToggle,
  SpinnerIcon: StubNothing,
  TabRail: StubNothing,
  ThemeProvider: StubPassthrough,
  ThreadMessageCard: StubNothing,
  ToolCallInput: StubNothing,
  ToolCallOutput: StubNothing,
  Tooltip: StubPassthrough,
  messageStyles: {
    container: { user: "", assistant: "" },
    avatar: { user: "", assistant: "" },
    hover: "",
  },
  resolvePopoverViewportPadding: () => 0,
  useChatHistoryRowPresentation: () => ({}),
  // A renderer destructures the whole state in one go, so the neutral value
  // carries every key rather than the handful a caller happens to read first.
  useChatMessageRenderer: () => ({
    isUser: false,
    role: "assistant",
    userDisplayName: "",
    isEmpty: false,
    isAttachmentOnly: false,
    showsLoading: false,
    attachmentIds: [],
    filesById: {},
    relatedFiles: [],
    contentProps: { content: [] },
    controlsProps: {},
    lightbox: {
      selectedImage: null,
      isOpen: false,
      openLightbox: noop,
      closeLightbox: noop,
    },
  }),
  useGetFile: () => ({ data: undefined, isLoading: false, error: null }),
  useGetFilePreview: () => ({ data: undefined, isLoading: false, error: null }),
  useGroupedFileAttachmentsPreview: () => [],
  useGroupedLoadMorePaused: () => false,
  getFileName: (file: { filename?: string; name?: string }) =>
    file.filename ?? file.name ?? "",
  useMessageAttachmentFiles: () => ({
    items: [],
    relatedFiles: [],
    teamsGrouping: null,
  }),
  // The surface's own metadata. Only the major is pinned to the host's value
  // and checked against it: kits compare it with a strict `!==`, so a bump is
  // a breaking change the add-in has to see. The other two are deliberately
  // neutral — copying the minor would redden this suite on every additive
  // release, and copying the export list would restate what the coverage
  // assertion already checks. A test that reads either supplies its own.
  ERATO_KIT_SURFACE_EXPORTS: [] as readonly string[],
  ERATO_SHARED_SURFACE_VERSION: 1,
  ERATO_SHARED_SURFACE_MINOR: 0,
  // Empty for the same reason as the export list: no add-in module reads a
  // class off the record, and mirroring 60-odd host class names here would be
  // a second copy to keep in step with globals.css. A test that renders
  // something reading one supplies the entry it needs.
  ERATO_GEOMETRY_CLASS: {} as Record<string, string>,

  // Host chrome the add-in compositions mount but never assert on.
  ApiProvider: StubPassthrough,
  ChatErrorBoundary: StubPassthrough,
  ChatInputControlsProvider: StubPassthrough,
  ChatMessage: StubNothing,
  ClientOperationPoller: StubNothing,
  DelegatedRunOpenProvider: StubPassthrough,
  McpSettingsOpenProvider: StubPassthrough,
  DelegatedRunsSection: StubNothing,
  DesktopSidecarClientTools: StubNothing,
  DesktopSidecarConfigurationSync: StubNothing,
  DesktopSidecarProvider: StubPassthrough,
  FeatureConfigProvider: StubPassthrough,
  FeedbackCommentDialog: StubNothing,
  FeedbackViewDialog: StubNothing,
  FileCapabilitiesProvider: StubPassthrough,
  FilePreviewModal: StubNothing,
  GenerationStatusPoller: StubNothing,
  I18nProvider: StubPassthrough,
  MessageEditProvider: StubPassthrough,
  MessageList: StubNothing,
  ProfileProvider: StubPassthrough,
  SettingsIcon: StubNothing,
  Toaster: StubNothing,
  McpAuthorizationToasts: StubNothing,

  // Class names and style records the add-in pastes into its own markup.
  // `sidebarInsetClassName` is the host's `ERATO_GEOMETRY_CLASS` entry, so the
  // literal here is checked against the real export rather than trusted.
  sidebarInsetClassName: "sidebar-inset-geometry",
  FILE_PREVIEW_STYLES: {
    progress: { container: "", bar: "" },
    group: {
      header: "",
      title: "",
      meta: "",
      toggleButton: "",
      moreButton: "",
    },
  },

  // Pure helpers: the real implementations are exercised by the frontend's own
  // tests, so the add-in only needs the identity or empty result.
  chatDetailQuery: () => ({ queryKey: ["chat-detail"] }),
  chatMessagesQuery: () => ({ queryKey: ["chat-messages"] }),
  clientOperationDeviceId: () => undefined,
  ClientToolOperationHandler: class {},
  componentRegistry: {},
  createBrowserClientInfo: (info: unknown) => info,
  dynamicActivate: async () => {},
  // No other catalog than the interface's: text meant for the conversation's language stays in
  // the interface's. Suites that check that language spread `chatCatalogStubs()` over these.
  catalogLoaded: () => false,
  checkForNewerBuild: async () => {},
  inLocale: <T,>(_locale: string, compose: () => T): T => compose(),
  loadCatalog: async () => false,
  clientToolAvailabilityChanged: noop,
  extractTextFromContent: () => "",
  findCapabilityByExtension: () => null,
  getSupportedFileTypes: () => [],
  getSupportedLocale: () => null,
  hasSupportedOperations: () => false,
  mapMessageToUiMessage: (message: unknown) => message,
  recentChatsQuery: () => ({ queryKey: ["recent-chats"] }),
  registerClientOperationHandler: () => noop,
  registerClientToolExecutor: () => noop,
  registerOperationExecutor: () => noop,
  removeArchivedChatFromLists: async () => noop,
  runChatAction: async (
    _action: string,
    _chatId: string,
    perform: () => Promise<unknown>,
  ) => {
    try {
      await perform();
      return true;
    } catch {
      return false;
    }
  },
  requestClientOperationSweep: noop,
  reportOfficeHostStart: () => Promise.resolve(),
  dismissChatActionFailure: noop,
  resolveComponentOverride: (override: unknown, fallback: unknown) =>
    override ?? fallback,
  seedGenerationStatusFromListing: noop,
  setAuthRecoveryHandler: noop,
  setClientPlatform: noop,
  setWordLiveCards: noop,
  toast: {
    info: noop,
    success: noop,
    warning: noop,
    error: noop,
    dismissKey: noop,
  },
  transformEmailFencesForCopy: (value: string) => value,
  wordShowInWordLabel: () => "Show in Word",
  UploadUnknownError: class extends Error {},
  UploadTooLargeError: class extends Error {},
  readTeamsTranscriptIndex: async () => null,
  validateFileSizes: () => ({ valid: true }),

  // Hooks. Shapes match what the host returns; a test that asserts on one
  // supplies its own.
  useActiveModelSelection: () => ({
    availableModels: [],
    selectedModel: null,
    setSelectedModel: noop,
    isSelectionReady: true,
    isModelsLoaded: true,
  }),
  useArchiveChatEndpoint: () => ({
    mutateAsync: async () => ({
      archived_at: "2026-01-01T00:00:00Z",
      chat_id: "chat",
    }),
  }),
  useAssistantsFeature: () => ({
    enabled: false,
    delegationEnabled: false,
    delegationAllowBackground: false,
  }),
  useBudgetStatus: () => undefined,
  useChatCanEdit: () => false,
  useChatHeader: () => ({ header: null, composerLocked: false }),
  useChatHistoryRow: () => ({ menuItems: [] }),
  useChatHistoryRowMenuItems: () => [],
  useChatHistoryFilterFoldback: () => undefined,
  useChatHistoryListFilters: (
    enabled: boolean,
    store: (selector: (state: Record<string, unknown>) => unknown) => unknown,
  ) => {
    const typeFilter = store((state) => state.typeFilter);
    const statusFilter = store((state) => state.statusFilter);
    const delegatedFilter = store((state) => state.delegatedFilter);
    const sourceFilter = store((state) => state.sourceFilter);
    return useMemo(
      () =>
        enabled
          ? { typeFilter, statusFilter, delegatedFilter, sourceFilter }
          : {
              typeFilter: "all",
              statusFilter: "active",
              delegatedFilter: "hidden",
              sourceFilter: { mode: "all", sources: [] },
            },
      [enabled, typeFilter, statusFilter, delegatedFilter, sourceFilter],
    );
  },
  useConversationDropzone: () => ({
    getRootProps: () => ({}),
    getInputProps: () => ({}),
    isDragActive: false,
    isDragAccept: false,
  }),
  useDesktopSidecar: () => ({ client: null }),
  useFacets: () => ({ data: { action_facets: [] } }),
  useSendEssentials: () => ({ ready: true }),
  useFeatureConfig: () => ({
    sidebar: {
      chatHistoryShowMetadata: true,
      chatHistoryFiltersEnabled: true,
      chatHistorySources: [],
    },
  }),
  useFileCapabilities: () => ({ data: undefined, isLoading: false }),
  useFileCapabilitiesContext: () => ({ capabilities: [] }),
  useFileDropzone: () => ({
    uploadFiles: async () => [],
    isUploading: false,
    uploadedFiles: [],
    error: null,
    clearFiles: noop,
  }),
  useFilePreviewModal: () => ({
    isPreviewModalOpen: false,
    fileToPreview: null,
    openPreviewModal: noop,
    closePreviewModal: noop,
  }),
  useFileUploadWithTokenCheck: () => ({
    uploadFiles: async () => [],
    uploadError: null,
    isUploading: false,
  }),
  useGenerationIndicatorCount: () => 0,
  useInfiniteRecentChats: () => ({
    chats: [],
    isLoading: false,
    error: null,
    refetch: async () => undefined,
    fetchNextPage: async () => undefined,
    hasNextPage: false,
    isFetchingNextPage: false,
    queryKey: ["recent-chats"],
  }),
  useMessageFeedback: () => ({
    feedbackDialogState: { isOpen: false },
    feedbackViewDialogState: { isOpen: false, feedback: null },
    feedbackConfig: undefined,
    handleFeedbackSubmit: noop,
    handleFeedbackViewDialogRemove: noop,
    closeFeedbackDialog: noop,
    closeFeedbackViewDialog: noop,
    handleFeedbackDialogSubmit: noop,
    openFeedbackDialog: noop,
    openFeedbackViewDialog: noop,
    switchToEditMode: noop,
    canEditFeedback: () => false,
  }),
  useModelHistory: () => ({ currentChatLastModel: null }),
  useModelSwitches: () => ({}),
  usePersistedState: <T,>(_key: string, initialValue: T) =>
    useState(initialValue),
  useProfile: () => ({ profile: undefined }),
  useApprovalTools: () => [],
  approvalToolRows: () => [],
  ClientToolDecisionList: () => null,
  addUnsetClientToolDecisions: async () => [],
  alwaysAllowLockedLine: () => "",
  HostArtifactProvider: ({ children }: { children?: ReactNode }) => children,
  submittedCardsOf: (
    artifact:
      | { submittedCard?: unknown; submittedCards?: readonly unknown[] }
      | null
      | undefined,
  ) =>
    artifact?.submittedCards ??
    (artifact?.submittedCard ? [artifact.submittedCard] : []),
  useStandardMessageActions: () => noop,
  useUnarchiveChat: () => async () => undefined,
  useChatInputControls: () => ({
    setDraftMessage: noop,
    focusInput: noop,
    setSelectedFacetIds: noop,
    setSelectedChatProviderId: noop,
    toggleFacetId: noop,
    addUploadedFiles: noop,
    removeUploadedFiles: noop,
    clearQueuedMessage: noop,
  }),
  useTeamsTranscriptContextItems: () => [],
  // Keeps the library's one rule a test can see: a repeat still changes the
  // region's text.
  useLiveAnnouncement: () => {
    const [text, setText] = useState("");
    const announce = useCallback(
      (next: string) =>
        setText((current) => (current === next ? `${next}\u200b` : next)),
      [],
    );
    return [text, announce];
  },
  useUploadFeature: () => ({
    enabled: true,
    maxSizeBytes: 20 * 1024 * 1024,
    maxSizeFormatted: "20 MB",
  }),

  // Stores: callable for the selector form, with `getState` for the
  // imperative reads the add-in makes outside render.
  createChatHistoryFilterStore: () =>
    createStoreStub(() => ({
      typeFilter: "all",
      statusFilter: "active",
      delegatedFilter: "all",
      groupBy: "date",
      setTypeFilter: noop,
      setStatusFilter: noop,
      setDelegatedFilter: noop,
      setGroupBy: noop,
      resetToDefaults: noop,
    })),
  useFileUploadStore: createStoreStub(() => ({
    silentChatId: null,
    error: null,
    setError: noop,
    uploadedFiles: [],
  })),
  useGenerationStatusStore: createStoreStub(() => ({
    setCurrentChatId: noop,
    clearStatus: noop,
  })),
  ChatContextProviders: StubPassthrough,
  // An empty chat; a test that describes its own chat through `useChatContext`
  // gets hooks derived from it instead.
  useChatContext: () => EMPTY_CHAT,
  useChatSession: () => EMPTY_CHAT_SESSION,
  useChatTranscript: () => EMPTY_TRANSCRIPT,
  useChatTranscriptSelector: <T,>(
    select: (transcript: typeof EMPTY_TRANSCRIPT) => T,
  ) => select(EMPTY_TRANSCRIPT),
  useStableChatMessages: <T,>(messages: T) => messages,
  useStableValue: <T,>(value: T) => value,
} satisfies Partial<Record<keyof typeof EratoLibrary, unknown>>;

type ChatContextHook = () => Record<string, unknown>;

const TRANSCRIPT_KEYS = new Set([
  "messages",
  "messageOrder",
  "streamingContent",
]);

const sameFields = (
  previous: Record<string, unknown>,
  next: Record<string, unknown>,
) => {
  const keys = Object.keys(previous);
  return (
    keys.length === Object.keys(next).length &&
    keys.every((key) => Object.is(previous[key], next[key]))
  );
};

/**
 * The session, transcript and conversation hooks, derived from a test's
 * `useChatContext`, so a test describes its chat in one place. A factory that
 * does not go through `createEratoLibraryMock` spreads this next to it.
 */
export const chatHooksFrom = (useChatContext: ChatContextHook) => {
  const useMessages = () =>
    (useChatContext().messages ?? {}) as Record<string, unknown>;
  // As the real provider does, the session keeps its object while only the
  // transcript changes, and getTranscript reads the latest one rendered.
  let latest: Record<string, unknown> = {};
  let lastSession: Record<string, unknown> | null = null;
  const getTranscript = () => latest;
  const useChatTranscript = () => {
    latest = useChatContext();
    return latest;
  };
  const useChatSession = () => {
    latest = useChatContext();
    const next: Record<string, unknown> = Object.fromEntries(
      Object.entries(latest).filter(([key]) => !TRANSCRIPT_KEYS.has(key)),
    );
    next.getTranscript = getTranscript;
    if (!lastSession || !sameFields(lastSession, next)) lastSession = next;
    return lastSession;
  };
  return {
    useChatSession,
    useOptionalChatSession: useChatSession,
    useChatTranscript,
    useConversationMessage: (messageId?: string) => {
      const messages = useMessages();
      return messageId === undefined ? undefined : messages[messageId];
    },
    useConversationSelector: (
      select: (messages: Record<string, unknown>) => unknown,
    ) => select(useMessages()),
  };
};

/**
 * Module body for `vi.mock("@erato/frontend/library", ...)`: the inert
 * defaults with `overrides` spread over them. The spread is shallow, so an
 * override replaces a default outright rather than merging into it. A
 * `useChatContext` override also backs the narrower chat hooks, and a
 * test's own `ChatContext` override is what the mocked chat providers fill.
 */
export const createEratoLibraryMock = (
  overrides: Record<string, unknown> = {},
): Record<string, unknown> => {
  const derived: Record<string, unknown> = {};
  const useChatContext = overrides.useChatContext as
    | ChatContextHook
    | undefined;
  if (useChatContext) Object.assign(derived, chatHooksFrom(useChatContext));
  const ChatContext = overrides.ChatContext as Context<unknown> | undefined;
  if (ChatContext) {
    derived.ChatContextProviders = function ChatContextProviders({
      value,
      children,
    }: {
      value: unknown;
      children?: ReactNode;
    }) {
      return (
        <ChatContext.Provider value={value}>{children}</ChatContext.Provider>
      );
    };
  }
  return { ...DEFAULT_STUBS, ...derived, ...overrides };
};
