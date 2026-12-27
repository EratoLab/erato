"use client";

import { createContext, useContext, useMemo } from "react";

import { env } from "@/app/env";
import {
  chatHistorySourcesFromCreatedVia,
  type ChatHistorySource,
} from "@/hooks/chat/store/chatHistoryFilterStore";
import {
  DEFAULT_ERROR_REPORT_TEMPLATE,
  ERROR_REPORT_NONE_PLACEHOLDER,
} from "@/utils/errorReport";
import {
  DEFAULT_MAX_ASSISTANT_FILES,
  DEFAULT_MAX_FILES_PER_MESSAGE,
} from "@/utils/fileUploadLimits";

import type { AssistantToolsMenuDescriptionDisplay } from "@/app/env";
import type { ReactNode } from "react";

/**
 * Configuration for upload-related features
 */
interface UploadFeatureConfig {
  /** Whether file upload functionality is enabled */
  enabled: boolean;
  /** Maximum upload size in bytes */
  maxSizeBytes: number;
  /** Human-readable max upload size (e.g., "10 MB", "2 GB") */
  maxSizeFormatted: string;
}

/**
 * Configuration for chat input features
 */
interface ChatInputFeatureConfig {
  /** MCP visibility; inherits userPreferences.mcpServersTabEnabled when omitted. */
  mcpServersEnabled?: boolean;
  /** Whether the chat input should auto-focus on mount */
  autofocus: boolean;
  /** Whether tool toggles leave the Tools dropdown open */
  keepToolsDropdownOpen: boolean;
  /** Layout of the chat input before a conversation has started */
  emptyStateLayout: "bottom" | "centered";
  /** Whether to show the AI usage advisory below the chat input */
  showUsageAdvisory: boolean;
  /** Maximum number of files that can be attached to a message */
  maxFiles: number;
}

/** Configuration for audio transcription features */
interface AudioTranscriptionFeatureConfig {
  /** Whether audio transcription is enabled */
  enabled: boolean;
  /** Maximum recording duration in seconds for audio transcription captures */
  maxRecordingDurationSeconds: number;
  /**
   * When the chat input is in dedicated audio mode, the model selector
   * is hidden by default to keep the surface uncluttered. Flip this to
   * `true` if a deployment needs the selector visible while recording.
   */
  showModelSelectorInAudioMode: boolean;
}

/** Configuration for audio dictation features */
interface AudioDictationFeatureConfig {
  /** Whether audio dictation is enabled */
  enabled: boolean;
  /** Maximum recording duration in seconds for audio dictation captures */
  maxRecordingDurationSeconds: number;
}

/** Configuration for conversational audio features */
interface AudioConversationalFeatureConfig {
  speechEnabled?: boolean;
  /** Whether a waiting approval card listens for what the user says about it. */
  voiceCommandsEnabled?: boolean;
  /** Whether such a card may be decided by voice; only the phrase approves. */
  voiceDecisionsEnabled?: boolean;
  /** Whether conversational audio mode is enabled */
  enabled: boolean;
  /** Maximum recording duration in seconds for conversational audio captures */
  maxRecordingDurationSeconds: number;
  /** Silence in milliseconds that ends a spoken turn; 1800 when omitted. */
  endOfTurnSilenceMs?: number;
  /** The same while an approval card listens for a command; 1000 when omitted. */
  cardEndOfTurnSilenceMs?: number;
  /** Speech the voice detector counts before a turn can end; 250 when omitted. */
  minSpeechMs?: number;
  /** The same while an approval card listens; 64 when omitted. */
  cardMinSpeechMs?: number;
  /** Audio a voice starting from silence waits for; 400 when omitted. */
  voiceStartBufferMs?: number;
  /** The longest it waits for it; 350 when omitted. */
  voiceStartMaxWaitMs?: number;
  /** Words that end no conversational turn on their own; a base when omitted. */
  hesitationWords?: string[];
  /** The whole list of each language that has its own. */
  hesitationsByLanguage?: Partial<Record<string, string[]>>;
  /** Per language, the words that alone let the voice go on; none when omitted. */
  listeningWordsByLanguage?: Partial<Record<string, string[]>>;
  /** Per language, the voice commands' words that stop the voice; none when omitted. */
  stopWordsByLanguage?: Partial<
    Record<string, { stop?: string[]; fillers?: string[] }>
  >;
  /** The user can speak over the voice, and the voice yields. */
  talkOverVoice?: boolean;
  /** Speech over the voice that counts as a turn, in milliseconds; 300 when omitted. */
  talkOverVoiceMinSpeechMs?: number;
  /** The voice is conversation audio while the microphone listens; on when omitted. */
  voiceMediaStreamOutput?: boolean;
  /** The app shell's voice audio takes a conversation where offered; on when omitted. */
  shellVoice?: boolean;
}

/**
 * Configuration for authentication/account features
 */
interface AuthFeatureConfig {
  /** Whether to show the logout button/link */
  showLogout: boolean;
}

/**
 * Configuration for assistants feature
 */
interface AssistantsFeatureConfig {
  /** MCP visibility; inherits userPreferences.mcpServersTabEnabled when omitted. */
  mcpServersEnabled?: boolean;
  /** Whether the assistants feature is enabled */
  enabled: boolean;
  /** Whether a message may delegate to other assistants via @-mentions */
  discoveryEnabled?: boolean;
  delegationEnabled: boolean;
  /** Show assistant search beside the composer tools. */
  delegationDedicatedPicker: boolean;
  /** Whether the deployment lets a delegated run be sent to the background */
  delegationAllowBackground: boolean;
  /** Whether the deployment offers delegated tasks at all */
  delegationTasksEnabled: boolean;
  /**
   * Whether the deployment can run a delegated task asynchronously — which is
   * the only run mode a retry starts, so this is what gates the retry
   * affordance. The backend derives it from the same predicate the retry
   * endpoint gates on, so a hidden control and a 404 route cannot disagree.
   */
  delegationTasksAllowAsync: boolean;
  /** Whether assistants may be shared with edit access */
  enableEditSharing: boolean;
  /** Whether the direct Share dialog offers the organization target */
  enableDirectOrganizationSharing: boolean;
  usageViewEnabled: boolean;
  toolsMenuDescriptionDisplay: AssistantToolsMenuDescriptionDisplay;
  /** Whether recent assistants should be shown in the sidebar */
  showRecentItems: boolean;
  /** Whether the recent assistants sidebar section is rendered as a collapsible section */
  showRecentItemsCollapsible: boolean;
  /** Threshold at or above which assistant editor context warnings are shown */
  contextWarningThreshold: number;
  /** Threshold at or above which files are listed as major context contributors */
  contextFileContributorThreshold: number;
  /** Maximum number of characters allowed in the system prompt, or null if no limit is configured */
  maxSystemPromptLength: number | null;
  /** Maximum number of files that can be associated with an assistant */
  maxFiles: number;
}

interface StarterPromptsFeatureConfig {
  /** Whether starter prompts are enabled */
  enabled: boolean;
}

/**
 * Configuration for user preferences feature
 */
interface UserPreferencesFeatureConfig {
  /** Whether the user preferences feature is enabled */
  enabled: boolean;
  /** Whether the data tab is shown in the preferences dialog */
  dataTabEnabled: boolean;
  /** Whether the deployment has enabled the Disclaimers tab and configured notices. */
  disclaimersTabEnabled: boolean;
  /** Whether the deployment shows the Budget tab in web Settings. */
  budgetTabEnabled: boolean;
  /** Whether the MCP servers tab is shown in the preferences dialog */
  mcpServersTabEnabled: boolean;
  /** Whether the desktop sidecar connection tab is shown in preferences */
  desktopSidecarTabEnabled: boolean;
}

/**
 * Cloud provider type
 */
export type CloudProvider = "sharepoint" | "googledrive";

/**
 * Configuration for cloud file providers
 */
interface CloudProvidersFeatureConfig {
  /** List of available cloud file providers */
  availableProviders: CloudProvider[];
  /** Whether to show the Sharepoint/OneDrive directory visibility disclaimer */
  sharepointShowDisclaimer: boolean;
  /** Whether filename search is enabled alongside drive/site search */
  sharepointFileSearchEnabled: boolean;
}

/**
 * Configuration for message feedback feature
 */
export interface MessageFeedbackFeatureConfig {
  /** Whether message feedback (thumbs up/down) is enabled */
  enabled: boolean;
  /** Whether comment text field is enabled in feedback dialog */
  commentsEnabled: boolean;
  /** Time limit in seconds for editing feedback after creation (null = unlimited) */
  editTimeLimitSeconds: number | null;
}

interface ErrorReportFeatureConfig {
  /** Whether assistant error alerts show backend-provided detailed error messages */
  showVerboseAssistantErrors: boolean;
  /** Whether assistant error alerts show a button to copy a rendered error report */
  showCopyErrorReport: boolean;
  /** Handlebars-style template used for copied frontend error reports */
  errorReportTemplate: string;
  /** Backend environment name included in copied frontend error reports */
  environment: string;
  /** Host platform included in copied frontend error reports */
  platform: string;
}

/** Presentation switches for editing and regenerating messages. */
interface MessageActionsFeatureConfig {
  editingEnabled: boolean;
  regenerationEnabled: boolean;
  /** Whether finished assistant messages offer a read aloud button. */
  readAloudEnabled: boolean;
}

export type CitationStyle = "footnotes" | "inline_chips";

/** How an answer shows the sources it cites. */
export interface CitationsFeatureConfig {
  style: CitationStyle;
}

/** Actions offered on text the user marks in a chat message. */
export interface MessageTextActionsFeatureConfig {
  quoteEnabled: boolean;
  explainEnabled: boolean;
}

/** Configuration for the sidebar feature. */
interface SidebarFeatureConfig {
  /** Whether filtering and grouping are available in chat history */
  chatHistoryFiltersEnabled: boolean;
  /** Behavior of the collapsed sidebar state: "hidden" or "slim" (icon-only) */
  collapsedMode: "hidden" | "slim";
  /** Optional path to sidebar-specific logo */
  logoPath: string | null;
  /** Optional path to sidebar-specific logo for dark mode */
  logoDarkPath: string | null;
  /** Whether to show metadata (timestamps and file count) in chat history items */
  chatHistoryShowMetadata: boolean;
  /** Sources chats can come from in this deployment, for the source filter */
  chatHistorySources: readonly ChatHistorySource[];
}

interface ChatSharingFeatureConfig {
  /** Whether chat sharing is enabled */
  enabled: boolean;
}

interface PinnedChatsFeatureConfig {
  /** Whether the pinned chats section is enabled */
  enabled: boolean;
  /** Maximum number of pinned chats displayed */
  maxItems: number;
}

/**
 * Configuration for trace/reasoning display features
 */
export interface TraceFeatureConfig {
  /** When true, model-generated reasoning title and body text are replaced with a masked label */
  maskReasoningText: boolean;
}

/** What the server offers the model to run on this device. */
export interface ClientToolsFeatureConfig {
  /** The namespaces of the client tools the server has configured. */
  namespaces: string[];
}

/** The Scheduled page: its sidebar entry and its route. */
export interface ScheduledFeatureConfig {
  enabled: boolean;
  /**
   * What the deployment's Teams app is called, for the Teams chat channel's
   * setup hints; null without a Teams bot.
   */
  teamsAppName: string | null;
}

/**
 * Complete feature configuration interface
 */
export interface FeatureConfig {
  /** Upload-related feature flags */
  upload: UploadFeatureConfig;
  /** Chat input feature flags */
  chatInput: ChatInputFeatureConfig;
  /** Audio transcription feature flags */
  audioTranscription: AudioTranscriptionFeatureConfig;
  /** Audio dictation feature flags */
  audioDictation: AudioDictationFeatureConfig;
  /** Conversational audio feature flags */
  audioConversational: AudioConversationalFeatureConfig;
  /** Authentication feature flags */
  auth: AuthFeatureConfig;
  /** Assistants feature flags */
  assistants: AssistantsFeatureConfig;
  /** User preferences feature flags */
  userPreferences: UserPreferencesFeatureConfig;
  /** Starter prompts feature flags */
  starterPrompts: StarterPromptsFeatureConfig;
  /** Cloud providers feature flags */
  cloudProviders: CloudProvidersFeatureConfig;
  /** Message feedback feature flags */
  messageFeedback: MessageFeedbackFeatureConfig;
  /** Presentation controls; these do not change API permissions */
  messageActions: MessageActionsFeatureConfig;
  messageTextActions: MessageTextActionsFeatureConfig;
  citations: CitationsFeatureConfig;
  /** Error report display flags */
  errorReport: ErrorReportFeatureConfig;
  /** Sidebar feature flags */
  sidebar: SidebarFeatureConfig;
  /** Pinned chat sidebar feature flags */
  pinnedChats: PinnedChatsFeatureConfig;
  /** Chat sharing feature flags */
  chatSharing: ChatSharingFeatureConfig;
  /** Trace/reasoning display feature flags */
  trace: TraceFeatureConfig;
  /** Scheduled page feature flags */
  scheduled: ScheduledFeatureConfig;
  clientTools: ClientToolsFeatureConfig;
}

type FeatureConfigOverrides = {
  [K in keyof FeatureConfig]?: Partial<FeatureConfig[K]>;
};

const FeatureConfigContext = createContext<FeatureConfig | null>(null);

export const defaultStaticFeatureConfig: FeatureConfig = {
  upload: {
    enabled: true,
    maxSizeBytes: 50 * 1024 * 1024,
    maxSizeFormatted: "50 MB",
  },
  chatInput: {
    autofocus: true,
    keepToolsDropdownOpen: false,
    emptyStateLayout: "centered",
    showUsageAdvisory: false,
    maxFiles: DEFAULT_MAX_FILES_PER_MESSAGE,
  },
  audioTranscription: {
    enabled: false,
    maxRecordingDurationSeconds: 20 * 60,
    showModelSelectorInAudioMode: false,
  },
  audioDictation: {
    enabled: false,
    maxRecordingDurationSeconds: 20 * 60,
  },
  audioConversational: {
    enabled: false,
    maxRecordingDurationSeconds: 20 * 60,
  },
  auth: {
    showLogout: false,
  },
  assistants: {
    enabled: false,
    delegationEnabled: false,
    delegationDedicatedPicker: false,
    delegationAllowBackground: false,
    delegationTasksEnabled: false,
    delegationTasksAllowAsync: false,
    enableEditSharing: true,
    enableDirectOrganizationSharing: true,
    usageViewEnabled: false,
    toolsMenuDescriptionDisplay: "truncated",
    showRecentItems: false,
    showRecentItemsCollapsible: false,
    contextWarningThreshold: 0.5,
    contextFileContributorThreshold: 0.05,
    maxSystemPromptLength: null,
    maxFiles: DEFAULT_MAX_ASSISTANT_FILES,
  },
  starterPrompts: {
    enabled: false,
  },
  userPreferences: {
    enabled: false,
    dataTabEnabled: true,
    disclaimersTabEnabled: false,
    budgetTabEnabled: false,
    mcpServersTabEnabled: false,
    desktopSidecarTabEnabled: false,
  },
  cloudProviders: {
    availableProviders: [],
    sharepointShowDisclaimer: false,
    sharepointFileSearchEnabled: true,
  },
  messageActions: {
    editingEnabled: true,
    regenerationEnabled: true,
    readAloudEnabled: false,
  },
  messageTextActions: {
    quoteEnabled: false,
    explainEnabled: false,
  },
  citations: { style: "footnotes" },
  messageFeedback: {
    enabled: false,
    commentsEnabled: false,
    editTimeLimitSeconds: null,
  },
  errorReport: {
    showVerboseAssistantErrors: false,
    showCopyErrorReport: true,
    errorReportTemplate: DEFAULT_ERROR_REPORT_TEMPLATE,
    environment: ERROR_REPORT_NONE_PLACEHOLDER,
    platform: "common",
  },
  sidebar: {
    collapsedMode: "hidden",
    logoPath: null,
    logoDarkPath: null,
    chatHistoryShowMetadata: true,
    chatHistoryFiltersEnabled: true,
    chatHistorySources: [],
  },
  pinnedChats: {
    enabled: false,
    maxItems: 5,
  },
  chatSharing: {
    enabled: false,
  },
  trace: {
    maskReasoningText: false,
  },
  scheduled: {
    enabled: false,
    teamsAppName: null,
  },
  clientTools: {
    namespaces: [],
  },
};

/**
 * Formats bytes into a human-readable string (MB or GB)
 * @param bytes - The number of bytes to format
 * @returns Formatted string like "10 MB" or "2.5 GB"
 */
function formatBytes(bytes: number): string {
  const GB = 1024 * 1024 * 1024;
  const MB = 1024 * 1024;

  if (bytes >= GB) {
    return `${(bytes / GB).toFixed(1)} GB`;
  }
  return `${Math.round(bytes / MB)} MB`;
}

function createFeatureConfig(
  environment: ReturnType<typeof env>,
): FeatureConfig {
  const availableProviders: CloudProvider[] = [];
  if (environment.sharepointEnabled) {
    availableProviders.push("sharepoint");
  }

  return {
    upload: {
      enabled: !environment.disableUpload,
      maxSizeBytes: environment.maxUploadSizeBytes,
      maxSizeFormatted: formatBytes(environment.maxUploadSizeBytes),
    },
    chatInput: {
      mcpServersEnabled:
        environment.mcpServersInChatInputEnabled ??
        environment.mcpServersTabEnabled,
      autofocus: !environment.disableChatInputAutofocus,
      keepToolsDropdownOpen: environment.keepToolsDropdownOpen ?? false,
      emptyStateLayout: environment.chatInputEmptyStateLayout,
      showUsageAdvisory: environment.showUsageAdvisory ?? false,
      maxFiles: environment.maxFilesPerMessage ?? DEFAULT_MAX_FILES_PER_MESSAGE,
    },
    audioTranscription: {
      enabled: Boolean(environment.audioTranscriptionEnabled),
      maxRecordingDurationSeconds:
        environment.audioTranscriptionMaxRecordingDurationSeconds,
      showModelSelectorInAudioMode:
        defaultStaticFeatureConfig.audioTranscription
          .showModelSelectorInAudioMode,
    },
    audioDictation: {
      enabled: Boolean(environment.audioDictationEnabled),
      maxRecordingDurationSeconds:
        environment.audioDictationMaxRecordingDurationSeconds,
    },
    audioConversational: {
      speechEnabled: environment.speechEnabled ?? false,
      voiceCommandsEnabled: environment.approvalVoiceCommandsEnabled ?? false,
      voiceDecisionsEnabled:
        (environment.approvalVoiceCommandsEnabled ?? false) &&
        (environment.approvalVoiceDecisionsEnabled ?? false),
      enabled: Boolean(environment.audioConversationalEnabled),
      maxRecordingDurationSeconds:
        environment.audioConversationalMaxRecordingDurationSeconds,
      endOfTurnSilenceMs: environment.audioConversationalEndOfTurnSilenceMs,
      cardEndOfTurnSilenceMs:
        environment.audioConversationalCardEndOfTurnSilenceMs,
      minSpeechMs: environment.audioConversationalMinSpeechMs,
      cardMinSpeechMs: environment.audioConversationalCardMinSpeechMs,
      voiceStartBufferMs: environment.audioConversationalVoiceStartBufferMs,
      voiceStartMaxWaitMs: environment.audioConversationalVoiceStartMaxWaitMs,
      hesitationWords: environment.audioConversationalHesitationWords,
      hesitationsByLanguage: environment.audioConversationalHesitations,
      listeningWordsByLanguage: environment.audioConversationalListeningWords,
      stopWordsByLanguage: environment.audioConversationalStopWords,
      talkOverVoice: environment.audioConversationalTalkOverVoice ?? false,
      talkOverVoiceMinSpeechMs:
        environment.audioConversationalTalkOverVoiceMinSpeechMs,
      voiceMediaStreamOutput:
        environment.audioConversationalVoiceMediaStreamOutput,
      shellVoice: environment.audioConversationalShellVoice,
    },
    auth: {
      showLogout: !environment.disableLogout,
    },
    assistants: {
      mcpServersEnabled:
        environment.mcpServersInAssistantEditorEnabled ??
        environment.mcpServersTabEnabled,
      enabled: environment.assistantsEnabled,
      discoveryEnabled: Boolean(
        environment.assistantsDelegationEnabled &&
          environment.assistantsDiscoveryEnabled,
      ),
      delegationEnabled: Boolean(environment.assistantsDelegationEnabled),
      delegationDedicatedPicker: Boolean(
        environment.assistantsDelegationDedicatedPicker,
      ),
      delegationAllowBackground: Boolean(
        environment.assistantsDelegationAllowBackground,
      ),
      // The Env fields carry no `assistants` prefix, unlike their neighbour
      // above: they are the backend's own `DELEGATION_TASKS_*`, named after
      // the config they derive from rather than after this section.
      delegationTasksEnabled: Boolean(environment.delegationTasksEnabled),
      delegationTasksAllowAsync: Boolean(environment.delegationTasksAllowAsync),
      enableEditSharing: environment.assistantsEnableEditSharing ?? true,
      enableDirectOrganizationSharing:
        environment.assistantsEnableDirectOrganizationSharing ?? true,
      usageViewEnabled: environment.assistantsUsageViewEnabled ?? false,
      toolsMenuDescriptionDisplay:
        environment.assistantsToolsMenuDescriptionDisplay ?? "truncated",
      showRecentItems: environment.assistantsShowRecentItems,
      showRecentItemsCollapsible:
        environment.assistantsShowRecentItemsCollapsible,
      contextWarningThreshold: environment.assistantContextWarningThreshold,
      contextFileContributorThreshold:
        environment.assistantContextFileContributorThreshold,
      maxSystemPromptLength: environment.assistantsMaxSystemPromptLength,
      maxFiles: environment.assistantsMaxFiles ?? DEFAULT_MAX_ASSISTANT_FILES,
    },
    starterPrompts: {
      enabled: environment.starterPromptsEnabled,
    },
    userPreferences: {
      enabled: environment.userPreferencesEnabled,
      dataTabEnabled: environment.userPreferencesDataTabEnabled,
      disclaimersTabEnabled: environment.disclaimersTabEnabled ?? false,
      budgetTabEnabled: environment.budgetTabEnabled ?? false,
      mcpServersTabEnabled: environment.mcpServersTabEnabled,
      desktopSidecarTabEnabled: environment.desktopSidecarSettingsTabEnabled,
    },
    cloudProviders: {
      availableProviders,
      sharepointShowDisclaimer: environment.sharepointShowDisclaimer,
      sharepointFileSearchEnabled:
        environment.sharepointFileSearchEnabled ?? true,
    },
    messageActions: {
      editingEnabled: environment.messageEditingEnabled,
      regenerationEnabled: environment.messageRegenerationEnabled,
      readAloudEnabled: environment.readAloudEnabled ?? false,
    },
    messageTextActions: {
      quoteEnabled: environment.messageTextQuoteEnabled ?? false,
      explainEnabled: environment.messageTextExplainEnabled ?? false,
    },
    citations: { style: environment.citationStyle ?? "footnotes" },
    messageFeedback: {
      enabled: environment.messageFeedbackEnabled,
      commentsEnabled: environment.messageFeedbackCommentsEnabled,
      editTimeLimitSeconds: environment.messageFeedbackEditTimeLimitSeconds,
    },
    errorReport: {
      showVerboseAssistantErrors: environment.showVerboseAssistantErrors,
      showCopyErrorReport: environment.showCopyErrorReport,
      errorReportTemplate: environment.errorReportTemplate,
      environment: environment.errorReportEnvironment,
      platform: environment.frontendPlatform,
    },
    sidebar: {
      collapsedMode: environment.sidebarCollapsedMode,
      logoPath: environment.sidebarLogoPath,
      logoDarkPath: environment.sidebarLogoDarkPath,
      chatHistoryShowMetadata: environment.sidebarChatHistoryShowMetadata,
      chatHistoryFiltersEnabled: environment.chatHistoryFiltersEnabled,
      chatHistorySources: chatHistorySourcesFromCreatedVia(
        environment.chatCreatedViaSources ?? [],
      ),
    },
    pinnedChats: {
      enabled: environment.pinnedChatsEnabled ?? false,
      maxItems: environment.pinnedChatsLimit ?? 5,
    },
    chatSharing: {
      enabled: environment.chatSharingEnabled,
    },
    trace: {
      maskReasoningText: environment.maskReasoningTraceText,
    },
    scheduled: {
      enabled: environment.scheduledEnabled,
      teamsAppName: environment.teamsAppName,
    },
    clientTools: {
      namespaces: environment.clientToolNamespaces ?? [],
    },
  };
}

function mergeFeatureConfig(
  overrides?: FeatureConfigOverrides,
  baseConfig = defaultStaticFeatureConfig,
): FeatureConfig {
  if (!overrides) {
    return baseConfig;
  }

  return {
    upload: { ...baseConfig.upload, ...overrides.upload },
    chatInput: {
      ...baseConfig.chatInput,
      ...overrides.chatInput,
    },
    audioTranscription: {
      ...baseConfig.audioTranscription,
      ...overrides.audioTranscription,
    },
    audioDictation: {
      ...baseConfig.audioDictation,
      ...overrides.audioDictation,
    },
    audioConversational: {
      ...baseConfig.audioConversational,
      ...overrides.audioConversational,
    },
    auth: { ...baseConfig.auth, ...overrides.auth },
    assistants: {
      ...baseConfig.assistants,
      ...overrides.assistants,
    },
    starterPrompts: {
      ...baseConfig.starterPrompts,
      ...overrides.starterPrompts,
    },
    userPreferences: {
      ...baseConfig.userPreferences,
      ...overrides.userPreferences,
    },
    cloudProviders: {
      ...baseConfig.cloudProviders,
      ...overrides.cloudProviders,
    },
    messageActions: {
      ...baseConfig.messageActions,
      ...overrides.messageActions,
    },
    messageTextActions: {
      ...baseConfig.messageTextActions,
      ...overrides.messageTextActions,
    },
    citations: { ...baseConfig.citations, ...overrides.citations },
    messageFeedback: {
      ...baseConfig.messageFeedback,
      ...overrides.messageFeedback,
    },
    errorReport: {
      ...baseConfig.errorReport,
      ...overrides.errorReport,
    },
    sidebar: { ...baseConfig.sidebar, ...overrides.sidebar },
    pinnedChats: { ...baseConfig.pinnedChats, ...overrides.pinnedChats },
    chatSharing: {
      ...baseConfig.chatSharing,
      ...overrides.chatSharing,
    },
    trace: {
      ...baseConfig.trace,
      ...overrides.trace,
    },
    scheduled: {
      ...baseConfig.scheduled,
      ...overrides.scheduled,
    },
    clientTools: {
      ...baseConfig.clientTools,
      ...overrides.clientTools,
    },
  };
}

/**
 * Provider component that makes feature configuration available throughout the app.
 *
 * This provider reads environment configuration once during initialization and provides
 * it via React Context, following the same pattern as ThemeProvider and ApiProvider.
 *
 * Usage:
 * ```tsx
 * <FeatureConfigProvider>
 *   <App />
 * </FeatureConfigProvider>
 * ```
 *
 * @example
 * // In a component:
 * const { enabled } = useUploadFeature();
 * if (enabled) {
 *   return <FileUploadButton />;
 * }
 */
export function FeatureConfigProvider({
  children,
  config,
}: {
  children: ReactNode;
  config?: FeatureConfigOverrides;
}) {
  // Runtime providers use backend/VITE-derived feature flags as the base so
  // app-specific partial overrides do not accidentally disable server config.
  const resolvedConfig = useMemo<FeatureConfig>(
    () => mergeFeatureConfig(config, createFeatureConfig(env())),
    [config],
  );

  return (
    <FeatureConfigContext.Provider value={resolvedConfig}>
      {children}
    </FeatureConfigContext.Provider>
  );
}

export function StaticFeatureConfigProvider({
  children,
  config,
}: {
  children: ReactNode;
  config?: FeatureConfigOverrides;
}) {
  // Library/static consumers do not have backend-injected environment config;
  // their explicit overrides are layered over the static defaults.
  const mergedConfig = useMemo(() => mergeFeatureConfig(config), [config]);

  return (
    <FeatureConfigContext.Provider value={mergedConfig}>
      {children}
    </FeatureConfigContext.Provider>
  );
}

/** Optional access for hooks and controls that also support standalone use. */
export function useOptionalFeatureConfig(): FeatureConfig | null {
  return useContext(FeatureConfigContext);
}

/**
 * Hook to access the complete feature configuration.
 *
 * @throws {Error} If used outside of FeatureConfigProvider
 *
 * @example
 * ```tsx
 * const config = useFeatureConfig();
 * if (config.upload.enabled && config.auth.showLogout) {
 *   // Both features are enabled
 * }
 * ```
 */
export function useFeatureConfig(): FeatureConfig {
  const context = useContext(FeatureConfigContext);
  if (!context) {
    throw new Error(
      "useFeatureConfig must be used within a FeatureConfigProvider",
    );
  }
  return context;
}

/**
 * Convenience hook for accessing upload feature configuration.
 *
 * @returns Upload feature configuration
 * @throws {Error} If used outside of FeatureConfigProvider
 *
 * @example
 * ```tsx
 * const { enabled } = useUploadFeature();
 * return enabled ? <FileUploadButton /> : null;
 * ```
 */
export function useUploadFeature(): UploadFeatureConfig {
  const config = useFeatureConfig();
  return config.upload;
}

/**
 * Convenience hook for accessing chat input feature configuration.
 *
 * @returns Chat input feature configuration
 * @throws {Error} If used outside of FeatureConfigProvider
 *
 * @example
 * ```tsx
 * const { autofocus } = useChatInputFeature();
 * return <textarea autoFocus={autofocus} />;
 * ```
 */
export function useChatInputFeature(): ChatInputFeatureConfig {
  const config = useFeatureConfig();
  return config.chatInput;
}

/**
 * Convenience hook for accessing audio transcription feature configuration.
 *
 * @returns Audio transcription feature configuration
 * @throws {Error} If used outside of FeatureConfigProvider
 */
export function useAudioTranscriptionFeature(): AudioTranscriptionFeatureConfig {
  const config = useFeatureConfig();
  return config.audioTranscription;
}

/**
 * Convenience hook for accessing audio dictation feature configuration.
 *
 * @returns Audio dictation feature configuration
 * @throws {Error} If used outside of FeatureConfigProvider
 */
export function useAudioDictationFeature(): AudioDictationFeatureConfig {
  const config = useFeatureConfig();
  return config.audioDictation;
}

/**
 * Convenience hook for accessing conversational audio feature configuration.
 *
 * @returns Conversational audio feature configuration
 * @throws {Error} If used outside of FeatureConfigProvider
 */
export function useAudioConversationalFeature(): AudioConversationalFeatureConfig {
  const config = useFeatureConfig();
  return config.audioConversational;
}

/**
 * Convenience hook for accessing authentication feature configuration.
 *
 * @returns Authentication feature configuration
 * @throws {Error} If used outside of FeatureConfigProvider
 *
 * @example
 * ```tsx
 * const { showLogout } = useAuthFeature();
 * return showLogout ? <LogoutButton /> : null;
 * ```
 */
export function useAuthFeature(): AuthFeatureConfig {
  const config = useFeatureConfig();
  return config.auth;
}

/**
 * Convenience hook for accessing assistants feature configuration.
 *
 * @returns Assistants feature configuration
 * @throws {Error} If used outside of FeatureConfigProvider
 *
 * @example
 * ```tsx
 * const { enabled } = useAssistantsFeature();
 * return enabled ? <FrequentAssistantsList /> : null;
 * ```
 */
export function useAssistantsFeature(): AssistantsFeatureConfig {
  const config = useFeatureConfig();
  return config.assistants;
}

export function useStarterPromptsFeature(): StarterPromptsFeatureConfig {
  const config = useFeatureConfig();
  return config.starterPrompts;
}

/**
 * Convenience hook for accessing user preferences feature configuration.
 *
 * @returns User preferences feature configuration
 * @throws {Error} If used outside of FeatureConfigProvider
 */
export function useUserPreferencesFeature(): UserPreferencesFeatureConfig {
  const config = useFeatureConfig();
  return config.userPreferences;
}

/**
 * Convenience hook for accessing cloud providers feature configuration.
 *
 * @returns Cloud providers feature configuration
 * @throws {Error} If used outside of FeatureConfigProvider
 *
 * @example
 * ```tsx
 * const { availableProviders } = useCloudProvidersFeature();
 * const hasCloudProviders = availableProviders.length > 0;
 * ```
 */
export function useCloudProvidersFeature(): CloudProvidersFeatureConfig {
  const config = useFeatureConfig();
  return config.cloudProviders;
}

export function useCitationsFeature(): CitationsFeatureConfig {
  return (
    useOptionalFeatureConfig()?.citations ??
    defaultStaticFeatureConfig.citations
  );
}

export function useMessageActionsFeature(): MessageActionsFeatureConfig {
  return (
    useOptionalFeatureConfig()?.messageActions ??
    defaultStaticFeatureConfig.messageActions
  );
}

/**
 * Convenience hook for accessing message feedback feature configuration.
 *
 * @returns Message feedback feature configuration
 * @throws {Error} If used outside of FeatureConfigProvider
 *
 * @example
 * ```tsx
 * const { enabled, commentsEnabled } = useMessageFeedbackFeature();
 * if (enabled) {
 *   return <FeedbackButtons showComments={commentsEnabled} />;
 * }
 * ```
 */
export function useMessageFeedbackFeature(): MessageFeedbackFeatureConfig {
  const config = useFeatureConfig();
  return config.messageFeedback;
}

export function useErrorReportFeature(): ErrorReportFeatureConfig {
  const config = useFeatureConfig();
  return config.errorReport;
}

/**
 * Convenience hook for accessing sidebar feature configuration.
 *
 * @returns Sidebar feature configuration
 * @throws {Error} If used outside of FeatureConfigProvider
 *
 * @example
 * ```tsx
 * const { collapsedMode, logoPath } = useSidebarFeature();
 * const isSlimMode = collapsed && collapsedMode === "slim";
 * ```
 */
export function useSidebarFeature(): SidebarFeatureConfig {
  const config = useFeatureConfig();
  return config.sidebar;
}

export function usePinnedChatsFeature(): PinnedChatsFeatureConfig {
  const config = useFeatureConfig();
  return config.pinnedChats;
}

export function useChatSharingFeature(): ChatSharingFeatureConfig {
  const config = useFeatureConfig();
  return config.chatSharing;
}

/**
 * Convenience hook for accessing trace/reasoning display feature configuration.
 *
 * @returns Trace feature configuration
 * @throws {Error} If used outside of FeatureConfigProvider
 */
export function useTraceFeature(): TraceFeatureConfig {
  const config = useFeatureConfig();
  return config.trace;
}

export function useMessageTextActionsFeature(): MessageTextActionsFeatureConfig {
  const config = useFeatureConfig();
  return config.messageTextActions;
}

export function useScheduledFeature(): ScheduledFeatureConfig {
  const config = useFeatureConfig();
  return config.scheduled;
}

/** Whether the server has configured client tools in `namespace`. */
export function useClientToolNamespace(namespace: string): boolean {
  return (
    useOptionalFeatureConfig()?.clientTools.namespaces.includes(namespace) ??
    false
  );
}
