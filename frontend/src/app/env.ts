import {
  DEFAULT_ERROR_REPORT_TEMPLATE,
  ERROR_REPORT_NONE_PLACEHOLDER,
} from "@/utils/errorReport";
import {
  DEFAULT_MAX_ASSISTANT_FILES,
  DEFAULT_MAX_FILES_PER_MESSAGE,
} from "@/utils/fileUploadLimits";

import type {
  ConfirmationPhrases,
  SpokenCardLanguage,
} from "@/lib/toolCallGist/spokenLanguageData";
import type { NumberWords } from "@/lib/toolCallGist/spokenNumbers";

export type AssistantToolsMenuDescriptionDisplay =
  | "none"
  | "truncated"
  | "full";

export type FrontendPlatform =
  | "common"
  | "platform-office-addin"
  | "platform-desktop-ui";

export type SharingUserDisplayMode = "name" | "name_and_email";

export const sharingUserDisplayMode = (): SharingUserDisplayMode =>
  window.SHARING_USER_DISPLAY_MODE ?? "name";

export const assistantGroupSharingNotice = () =>
  window.ASSISTANT_GROUP_SHARING_NOTICE?.trim();

export type Env = {
  sharingUserDisplayMode?: SharingUserDisplayMode;
  apiRootUrl: string;
  frontendPlatform: FrontendPlatform;
  frontendPublicBasePath: string;
  commonPublicBasePath: string;
  themeCustomerName: string | null;
  /** Languages the theme has a catalog for; null when the server does not say. */
  themeTranslationLocales: string[] | null;
  /** Languages with a runtime translation override; null when the server does not say. */
  translationOverrideLocales: string[] | null;
  /** The server's theme.json walk for this page (web app only); null when the page must fetch. */
  themeStartConfig: ThemeStartConfig | null;
  faviconPath: string;
  themePath: string | null;
  themeConfigPath: string | null;
  themeLogoPath: string | null;
  themeLogoDarkPath: string | null;
  themeAssistantAvatarPath: string | null;
  disableUpload: boolean;
  maxFilesPerMessage?: number;
  disableChatInputAutofocus: boolean;
  keepToolsDropdownOpen?: boolean;
  showUsageAdvisory?: boolean;
  citationStyle?: "footnotes" | "inline_chips";
  chatInputEmptyStateLayout: "bottom" | "centered";
  disableLogout: boolean;
  assistantsEnabled: boolean;
  assistantsDiscoveryEnabled?: boolean;
  assistantsDelegationEnabled: boolean;
  assistantsDelegationAllowBackground: boolean;
  assistantsDelegationDedicatedPicker: boolean;
  delegationTasksEnabled: boolean;
  delegationTasksAllowAsync: boolean;
  assistantsEnableEditSharing?: boolean;
  assistantsEnableDirectOrganizationSharing?: boolean;
  assistantsUsageViewEnabled?: boolean;
  assistantsToolsMenuDescriptionDisplay?: AssistantToolsMenuDescriptionDisplay;
  assistantsShowRecentItems: boolean;
  assistantsShowRecentItemsCollapsible: boolean;
  assistantContextWarningThreshold: number;
  assistantContextFileContributorThreshold: number;
  assistantsMaxSystemPromptLength: number | null;
  assistantsMaxFiles?: number;
  starterPromptsEnabled: boolean;
  promptOptimizerEnabled: boolean;
  messageTextQuoteEnabled?: boolean;
  messageTextExplainEnabled?: boolean;
  chatHistoryCompactionEnabled?: boolean;
  chatHistoryCompactionThresholdPercentage?: number;
  userPreferencesEnabled: boolean;
  userPreferencesDataTabEnabled: boolean;
  disclaimersTabEnabled?: boolean;
  budgetTabEnabled?: boolean;
  mcpServersTabEnabled: boolean;
  mcpServersInChatInputEnabled?: boolean;
  mcpServersInAssistantEditorEnabled?: boolean;
  sharepointEnabled: boolean;
  sharepointFileSearchEnabled?: boolean;
  sharepointShowDisclaimer: boolean;
  chatSharingEnabled: boolean;
  messageEditingEnabled: boolean;
  messageRegenerationEnabled: boolean;
  chatHistoryFiltersEnabled: boolean;
  messageFeedbackEnabled: boolean;
  messageFeedbackCommentsEnabled: boolean;
  messageFeedbackEditTimeLimitSeconds: number | null;
  showVerboseAssistantErrors: boolean;
  showCopyErrorReport: boolean;
  errorReportTemplate: string;
  errorReportEnvironment: string;
  audioTranscriptionEnabled: boolean;
  audioTranscriptionMaxRecordingDurationSeconds: number;
  audioDictationEnabled: boolean;
  audioDictationMaxRecordingDurationSeconds: number;
  audioConversationalEnabled: boolean;
  speechEnabled?: boolean;
  readAloudEnabled?: boolean;
  approvalVoiceCommandsEnabled?: boolean;
  /** A waiting card may be decided by voice; only the phrase approves. */
  approvalVoiceDecisionsEnabled?: boolean;
  /** The deployment's natural sentence variants for spoken approval cards, by language. */
  approvalSpeechSentences?: Partial<
    Record<string, Partial<Record<string, string>>>
  >;
  /** The deployment's number words, by language, to read numbers said in words. */
  spokenNumberWords?: Partial<Record<string, NumberWords>>;
  /**
   * The words spoken approval cards say as code and read the user's words
   * with, by language: the built-in German and English ones merged with the
   * deployment's.
   */
  approvalSpeechWords?: Partial<Record<string, SpokenCardLanguage>>;
  /**
   * The confirmation phrase each language approves a card with, as shown,
   * when the deployment configures one; the built-in ones otherwise.
   */
  approvalVoicePhrases?: ConfirmationPhrases;
  audioConversationalMaxRecordingDurationSeconds: number;
  audioConversationalEndOfTurnSilenceMs?: number;
  audioConversationalCardEndOfTurnSilenceMs?: number;
  audioConversationalMinSpeechMs?: number;
  audioConversationalCardMinSpeechMs?: number;
  audioConversationalVoiceStartBufferMs?: number;
  audioConversationalVoiceStartMaxWaitMs?: number;
  audioConversationalHesitationWords?: string[];
  /**
   * The whole hesitation list of each language that has its own, for a
   * user whose interface is in it; any other uses the list above.
   */
  audioConversationalHesitations?: Partial<Record<string, string[]>>;
  /**
   * Per language, the words that alone, said briefly over the voice, let it
   * go on; a language without a list has none.
   */
  audioConversationalListeningWords?: Partial<Record<string, string[]>>;
  /**
   * Per language, the voice commands' words that stop the voice: a word said
   * over it too briefly to be a turn stops it when it says only these.
   */
  audioConversationalStopWords?: Partial<
    Record<string, { stop?: string[]; fillers?: string[] }>
  >;
  /** The user can speak over a reply's voice, and the voice yields. */
  audioConversationalTalkOverVoice?: boolean;
  /** Speech over the voice that counts as a turn, in milliseconds. */
  audioConversationalTalkOverVoiceMinSpeechMs?: number;
  /**
   * While a microphone with echo cancellation is open, the voice plays as a
   * media stream, so the browser's echo canceller removes it.
   */
  audioConversationalVoiceMediaStreamOutput?: boolean;
  /**
   * Where the app shell offers its voice audio, a conversation's voice and
   * microphone go through it instead of the page.
   */
  audioConversationalShellVoice?: boolean;
  maxUploadSizeBytes: number;
  sidebarCollapsedMode: "hidden" | "slim";
  sidebarLogoPath: string | null;
  sidebarLogoDarkPath: string | null;
  sidebarChatHistoryShowMetadata: boolean;
  pinnedChatsEnabled?: boolean;
  pinnedChatsLimit?: number;
  /** `created_via` values chats can have in this deployment. */
  chatCreatedViaSources?: string[];
  /** The namespaces of the client tools the server has configured. */
  clientToolNamespaces?: string[];
  msalClientId: string | null;
  msalAuthority: string | null;
  maskReasoningTraceText: boolean;
  desktopSidecarSettingsTabEnabled: boolean;
  browserInboxEnabled?: boolean;
  scheduledEnabled: boolean;
  /** The deployment's Teams app name, set only when its Teams bot runs. */
  teamsAppName: string | null;
};

declare global {
  // These are injected from the backend (see frontend_environment.rs and related)
  interface Window {
    BRANDING_OVERVIEW?: {
      officeEnabled: boolean;
      teamsEnabled: boolean;
      office: Record<string, string>;
      teams: Record<string, string>;
    };
    API_ROOT_URL?: string;
    FRONTEND_PLATFORM?: string;
    FRONTEND_PUBLIC_BASE_PATH?: string;
    COMMON_PUBLIC_BASE_PATH?: string;
    THEME_CUSTOMER_NAME?: string;
    THEME_TRANSLATION_LOCALES?: unknown;
    TRANSLATION_OVERRIDE_LOCALES?: unknown;
    THEME_START_COLORS?: unknown;
    THEME_START_CONFIG?: unknown;
    FAVICON_PATH?: string;
    THEME_PATH?: string;
    THEME_CONFIG_PATH?: string;
    THEME_LOGO_PATH?: string;
    THEME_LOGO_DARK_PATH?: string;
    THEME_ASSISTANT_AVATAR_PATH?: string;
    DISABLE_UPLOAD?: boolean;
    MAX_FILES_PER_MESSAGE?: number;
    DISABLE_CHAT_INPUT_AUTOFOCUS?: boolean;
    KEEP_TOOLS_DROPDOWN_OPEN?: boolean;
    SHARING_USER_DISPLAY_MODE?: SharingUserDisplayMode;
    ASSISTANT_GROUP_SHARING_NOTICE?: string;
    SHOW_USAGE_ADVISORY?: boolean;
    CITATION_STYLE?: string;
    CHAT_INPUT_EMPTY_STATE_LAYOUT?: string;
    DISABLE_LOGOUT?: boolean;
    ASSISTANTS_ENABLED?: boolean;
    ASSISTANTS_DISCOVERY_ENABLED?: boolean;
    ASSISTANTS_DELEGATION_ENABLED?: boolean;
    ASSISTANTS_DELEGATION_ALLOW_BACKGROUND?: boolean;
    ASSISTANTS_DELEGATION_DEDICATED_PICKER?: boolean;
    DELEGATION_TASKS_ENABLED?: boolean;
    DELEGATION_TASKS_ALLOW_ASYNC?: boolean;
    ASSISTANTS_ENABLE_EDIT_SHARING?: boolean;
    ASSISTANTS_ENABLE_DIRECT_ORGANIZATION_SHARING?: boolean;
    ASSISTANTS_USAGE_VIEW_ENABLED?: boolean;
    ASSISTANTS_TOOLS_MENU_DESCRIPTION_DISPLAY?: string;
    ASSISTANTS_SHOW_RECENT_ITEMS?: boolean;
    ASSISTANTS_SHOW_RECENT_ITEMS_COLLAPSIBLE?: boolean;
    ASSISTANTS_CONTEXT_WARNING_THRESHOLD?: number;
    ASSISTANTS_CONTEXT_FILE_CONTRIBUTOR_THRESHOLD?: number;
    ASSISTANTS_MAX_SYSTEM_PROMPT_LENGTH?: number;
    ASSISTANTS_MAX_FILES?: number;
    STARTER_PROMPTS_ENABLED?: boolean;
    PROMPT_OPTIMIZER_ENABLED?: boolean;
    MESSAGE_TEXT_QUOTE_ENABLED?: boolean;
    MESSAGE_TEXT_EXPLAIN_ENABLED?: boolean;
    CHAT_HISTORY_COMPACTION_ENABLED?: boolean;
    CHAT_HISTORY_COMPACTION_THRESHOLD_PERCENTAGE?: number;
    USER_PREFERENCES_ENABLED?: boolean;
    USER_PREFERENCES_DATA_TAB_ENABLED?: boolean;
    DISCLAIMERS_TAB_ENABLED?: boolean;
    BUDGET_TAB_ENABLED?: boolean;
    MCP_SERVERS_TAB_ENABLED?: boolean;
    MCP_SERVERS_IN_CHAT_INPUT_ENABLED?: boolean;
    MCP_SERVERS_IN_ASSISTANT_EDITOR_ENABLED?: boolean;
    SHAREPOINT_ENABLED?: boolean;
    SHAREPOINT_FILE_SEARCH_ENABLED?: boolean;
    SHAREPOINT_SHOW_DISCLAIMER?: boolean;
    CHAT_SHARING_ENABLED?: boolean;
    MESSAGE_EDITING_ENABLED?: boolean;
    MESSAGE_REGENERATION_ENABLED?: boolean;
    CHAT_HISTORY_FILTERS_ENABLED?: boolean;
    MESSAGE_FEEDBACK_ENABLED?: boolean;
    MESSAGE_FEEDBACK_COMMENTS_ENABLED?: boolean;
    MESSAGE_FEEDBACK_EDIT_TIME_LIMIT_SECONDS?: number;
    SHOW_VERBOSE_ASSISTANT_ERRORS?: boolean;
    SHOW_COPY_ERROR_REPORT?: boolean;
    ERROR_REPORT_TEMPLATE?: string;
    ERROR_REPORT_ENVIRONMENT?: string;
    MAX_UPLOAD_SIZE_BYTES?: number;
    SIDEBAR_COLLAPSED_MODE?: string;
    AUDIO_TRANSCRIPTION_ENABLED?: boolean;
    AUDIO_TRANSCRIPTION_MAX_RECORDING_DURATION_SECONDS?: number;
    AUDIO_DICTATION_ENABLED?: boolean;
    AUDIO_DICTATION_MAX_RECORDING_DURATION_SECONDS?: number;
    AUDIO_CONVERSATIONAL_ENABLED?: boolean;
    SPEECH_ENABLED?: boolean;
    READ_ALOUD_ENABLED?: boolean;
    APPROVAL_VOICE_COMMANDS_ENABLED?: boolean;
    APPROVAL_VOICE_DECISIONS_ENABLED?: boolean;
    APPROVAL_SPEECH_SENTENCES?: Partial<
      Record<string, Partial<Record<string, string>>>
    >;
    SPOKEN_NUMBER_WORDS?: Partial<Record<string, NumberWords>>;
    APPROVAL_SPEECH_WORDS?: Partial<Record<string, SpokenCardLanguage>>;
    APPROVAL_VOICE_PHRASES?: ConfirmationPhrases;
    AUDIO_CONVERSATIONAL_MAX_RECORDING_DURATION_SECONDS?: number;
    AUDIO_CONVERSATIONAL_END_OF_TURN_SILENCE_MS?: number;
    AUDIO_CONVERSATIONAL_CARD_END_OF_TURN_SILENCE_MS?: number;
    AUDIO_CONVERSATIONAL_MIN_SPEECH_MS?: number;
    AUDIO_CONVERSATIONAL_CARD_MIN_SPEECH_MS?: number;
    AUDIO_CONVERSATIONAL_VOICE_START_BUFFER_MS?: number;
    AUDIO_CONVERSATIONAL_VOICE_START_MAX_WAIT_MS?: number;
    AUDIO_CONVERSATIONAL_HESITATION_WORDS?: string[];
    AUDIO_CONVERSATIONAL_HESITATIONS?: Partial<Record<string, string[]>>;
    AUDIO_CONVERSATIONAL_LISTENING_WORDS?: Partial<Record<string, string[]>>;
    AUDIO_CONVERSATIONAL_STOP_WORDS?: Partial<
      Record<string, { stop?: string[]; fillers?: string[] }>
    >;
    AUDIO_CONVERSATIONAL_TALK_OVER_VOICE?: boolean;
    AUDIO_CONVERSATIONAL_TALK_OVER_VOICE_MIN_SPEECH_MS?: number;
    /** From frontend.additional_environment; only false turns it off. */
    AUDIO_CONVERSATIONAL_VOICE_MEDIA_STREAM_OUTPUT?: boolean | string;
    /** From frontend.additional_environment; only false turns it off. */
    AUDIO_CONVERSATIONAL_SHELL_VOICE?: boolean | string;
    SIDEBAR_LOGO_PATH?: string;
    SIDEBAR_LOGO_DARK_PATH?: string;
    SIDEBAR_CHAT_HISTORY_SHOW_METADATA?: boolean;
    PINNED_CHATS_ENABLED?: boolean;
    PINNED_CHATS_LIMIT?: number;
    CHAT_CREATED_VIA_SOURCES?: string[];
    CLIENT_TOOL_NAMESPACES?: string[];
    MSAL_CLIENT_ID?: string;
    MSAL_AUTHORITY?: string;
    MASK_REASONING_TRACE_TEXT?: boolean;
    DESKTOP_SIDECAR_SHOW_SETTINGS_TAB?: boolean;
    BROWSER_INBOX_ENABLED?: boolean;
    SCHEDULED_ENABLED?: boolean;
    TEAMS_APP_NAME?: string;
    __E2E_COMPONENT_VARIANT__?: string;
    __E2E_FACET_ID__?: string;
  }
}

// Default maximum body limit in bytes (50MB) - must match backend default
const DEFAULT_MAX_BODY_LIMIT_BYTES = 50 * 1024 * 1024;
// These are static runtime mount paths, not user-facing strings.
// eslint-disable-next-line lingui/no-unlocalized-strings
const COMMON_PUBLIC_BASE_PATH = "/public/common";
// eslint-disable-next-line lingui/no-unlocalized-strings
const OFFICE_ADDIN_PUBLIC_BASE_PATH = "/public/platform-office-addin";
// eslint-disable-next-line lingui/no-unlocalized-strings
const DESKTOP_UI_PUBLIC_BASE_PATH = "/public/platform-desktop-ui";

function asLocaleList(value: unknown): string[] | null {
  return Array.isArray(value) &&
    value.every((entry): entry is string => typeof entry === "string")
    ? value
    : null;
}

/**
 * What the theme.json walk would find on this server: `absent` are the URLs,
 * in order, it answers with 404; then `path` is the first one it has, with
 * `json` its text as the server answers it, or null when it has none.
 */
export type ThemeStartConfig =
  | { absent: string[]; path: string; json: string }
  | { absent: string[]; path: null };

function asThemeStartConfig(value: unknown): ThemeStartConfig | null {
  if (typeof value !== "object" || value === null) return null;
  const { absent: listed, path, json } = value as Record<string, unknown>;
  const absent = asLocaleList(listed);
  if (!absent) return null;
  if (path === null) return { absent, path };
  return typeof path === "string" && typeof json === "string"
    ? { absent, path, json }
    : null;
}

function asFrontendPlatform(value: string | undefined): FrontendPlatform {
  return value === "platform-office-addin" || value === "platform-desktop-ui"
    ? value
    : "common";
}

function defaultFrontendPublicBasePath(platform: FrontendPlatform): string {
  switch (platform) {
    case "platform-office-addin":
      return OFFICE_ADDIN_PUBLIC_BASE_PATH;
    case "platform-desktop-ui":
      return DESKTOP_UI_PUBLIC_BASE_PATH;
    case "common":
      return COMMON_PUBLIC_BASE_PATH;
  }
}
// A browser URL, not a user-facing string.
// eslint-disable-next-line lingui/no-unlocalized-strings
const DEFAULT_FAVICON_PATH = "/favicon.svg";

function normalizeChatInputEmptyStateLayout(
  value: string | null | undefined,
): "bottom" | "centered" {
  return value === "bottom" ? "bottom" : "centered";
}

export const env = (): Env => {
  const apiRootUrl = import.meta.env.VITE_API_ROOT_URL ?? window.API_ROOT_URL;
  if (!apiRootUrl) {
    throw new Error(
      "API_ROOT_URL not set (checked VITE_API_ROOT_URL and window.API_ROOT_URL)",
    );
  }
  const frontendPlatform = asFrontendPlatform(
    import.meta.env.VITE_FRONTEND_PLATFORM ?? window.FRONTEND_PLATFORM,
  );
  const frontendPublicBasePath =
    import.meta.env.VITE_FRONTEND_PUBLIC_BASE_PATH ??
    window.FRONTEND_PUBLIC_BASE_PATH ??
    defaultFrontendPublicBasePath(frontendPlatform);
  const commonPublicBasePath =
    import.meta.env.VITE_COMMON_PUBLIC_BASE_PATH ??
    window.COMMON_PUBLIC_BASE_PATH ??
    COMMON_PUBLIC_BASE_PATH;

  let customerName =
    import.meta.env.VITE_CUSTOMER_NAME ?? window.THEME_CUSTOMER_NAME ?? null;
  if (customerName === "") {
    customerName = null;
  }
  let themePath = import.meta.env.VITE_THEME_PATH ?? window.THEME_PATH ?? null;
  if (themePath === "") {
    themePath = null;
  }
  let themeConfigPath =
    import.meta.env.VITE_THEME_CONFIG_PATH ?? window.THEME_CONFIG_PATH ?? null;
  if (themeConfigPath === "") {
    themeConfigPath = null;
  }
  let themeLogoPath =
    import.meta.env.VITE_LOGO_PATH ?? window.THEME_LOGO_PATH ?? null;
  if (themeLogoPath === "") {
    themeLogoPath = null;
  }
  let themeLogoDarkPath =
    import.meta.env.VITE_LOGO_DARK_PATH ?? window.THEME_LOGO_DARK_PATH ?? null;
  if (themeLogoDarkPath === "") {
    themeLogoDarkPath = null;
  }
  let themeAssistantAvatarPath =
    import.meta.env.VITE_ASSISTANT_AVATAR_PATH ??
    window.THEME_ASSISTANT_AVATAR_PATH ??
    null;
  if (themeAssistantAvatarPath === "") {
    themeAssistantAvatarPath = null;
  }

  const disableUpload =
    import.meta.env.VITE_DISABLE_UPLOAD === "true"
      ? true
      : (window.DISABLE_UPLOAD ?? false);
  const maxFilesPerMessage = import.meta.env.VITE_MAX_FILES_PER_MESSAGE
    ? Number(import.meta.env.VITE_MAX_FILES_PER_MESSAGE)
    : (window.MAX_FILES_PER_MESSAGE ?? DEFAULT_MAX_FILES_PER_MESSAGE);
  const disableChatInputAutofocus =
    import.meta.env.VITE_DISABLE_CHAT_INPUT_AUTOFOCUS === "true"
      ? true
      : (window.DISABLE_CHAT_INPUT_AUTOFOCUS ?? false);
  const chatInputEmptyStateLayout = normalizeChatInputEmptyStateLayout(
    import.meta.env.VITE_CHAT_INPUT_EMPTY_STATE_LAYOUT ??
      window.CHAT_INPUT_EMPTY_STATE_LAYOUT ??
      "centered",
  );
  const keepToolsDropdownOpen =
    import.meta.env.VITE_KEEP_TOOLS_DROPDOWN_OPEN !== undefined
      ? import.meta.env.VITE_KEEP_TOOLS_DROPDOWN_OPEN === "true"
      : (window.KEEP_TOOLS_DROPDOWN_OPEN ?? false);
  const showUsageAdvisory =
    import.meta.env.VITE_SHOW_USAGE_ADVISORY !== undefined
      ? import.meta.env.VITE_SHOW_USAGE_ADVISORY === "true"
      : (window.SHOW_USAGE_ADVISORY ?? false);
  /* eslint-disable lingui/no-unlocalized-strings */
  const citationStyle =
    (import.meta.env.VITE_CITATION_STYLE ?? window.CITATION_STYLE) ===
    "inline_chips"
      ? "inline_chips"
      : "footnotes";
  /* eslint-enable lingui/no-unlocalized-strings */
  const disableLogout =
    import.meta.env.VITE_DISABLE_LOGOUT === "true"
      ? true
      : (window.DISABLE_LOGOUT ?? false);
  const assistantsEnabled =
    import.meta.env.VITE_ASSISTANTS_ENABLED === "true"
      ? true
      : (window.ASSISTANTS_ENABLED ?? false);
  const assistantsDelegationEnabled =
    import.meta.env.VITE_ASSISTANTS_DELEGATION_ENABLED === "true"
      ? true
      : (window.ASSISTANTS_DELEGATION_ENABLED ?? false);
  const assistantsDelegationDedicatedPicker =
    window.ASSISTANTS_DELEGATION_DEDICATED_PICKER ??
    import.meta.env.VITE_ASSISTANTS_DELEGATION_DEDICATED_PICKER === "true";
  const assistantsDelegationAllowBackground =
    import.meta.env.VITE_ASSISTANTS_DELEGATION_ALLOW_BACKGROUND === "true"
      ? true
      : (window.ASSISTANTS_DELEGATION_ALLOW_BACKGROUND ?? false);
  const delegationTasksEnabled =
    import.meta.env.VITE_DELEGATION_TASKS_ENABLED === "true"
      ? true
      : (window.DELEGATION_TASKS_ENABLED ?? false);
  const delegationTasksAllowAsync =
    import.meta.env.VITE_DELEGATION_TASKS_ALLOW_ASYNC === "true"
      ? true
      : (window.DELEGATION_TASKS_ALLOW_ASYNC ?? false);
  const assistantsUsageViewEnabled =
    import.meta.env.VITE_ASSISTANTS_USAGE_VIEW_ENABLED === "true" ||
    (window.ASSISTANTS_USAGE_VIEW_ENABLED ?? false);
  const assistantsEnableEditSharing =
    import.meta.env.VITE_ASSISTANTS_ENABLE_EDIT_SHARING === "false"
      ? false
      : (window.ASSISTANTS_ENABLE_EDIT_SHARING ?? true);
  const assistantsEnableDirectOrganizationSharing =
    window.ASSISTANTS_ENABLE_DIRECT_ORGANIZATION_SHARING ?? true;
  const descriptionDisplay =
    import.meta.env.VITE_ASSISTANTS_TOOLS_MENU_DESCRIPTION_DISPLAY ??
    window.ASSISTANTS_TOOLS_MENU_DESCRIPTION_DISPLAY;
  const assistantsToolsMenuDescriptionDisplay: AssistantToolsMenuDescriptionDisplay =
    descriptionDisplay === "none" || descriptionDisplay === "full"
      ? descriptionDisplay
      : "truncated";
  const assistantsShowRecentItems =
    import.meta.env.VITE_ASSISTANTS_SHOW_RECENT_ITEMS === "true"
      ? true
      : (window.ASSISTANTS_SHOW_RECENT_ITEMS ?? false);
  const assistantsShowRecentItemsCollapsible =
    import.meta.env.VITE_ASSISTANTS_SHOW_RECENT_ITEMS_COLLAPSIBLE === "true"
      ? true
      : (window.ASSISTANTS_SHOW_RECENT_ITEMS_COLLAPSIBLE ?? false);
  const assistantContextWarningThreshold = import.meta.env
    .VITE_ASSISTANTS_CONTEXT_WARNING_THRESHOLD
    ? Number(import.meta.env.VITE_ASSISTANTS_CONTEXT_WARNING_THRESHOLD)
    : (window.ASSISTANTS_CONTEXT_WARNING_THRESHOLD ?? 0.5);
  const assistantContextFileContributorThreshold = import.meta.env
    .VITE_ASSISTANTS_CONTEXT_FILE_CONTRIBUTOR_THRESHOLD
    ? Number(import.meta.env.VITE_ASSISTANTS_CONTEXT_FILE_CONTRIBUTOR_THRESHOLD)
    : (window.ASSISTANTS_CONTEXT_FILE_CONTRIBUTOR_THRESHOLD ?? 0.05);
  const assistantsMaxSystemPromptLength = import.meta.env
    .VITE_ASSISTANTS_MAX_SYSTEM_PROMPT_LENGTH
    ? Number(import.meta.env.VITE_ASSISTANTS_MAX_SYSTEM_PROMPT_LENGTH)
    : (window.ASSISTANTS_MAX_SYSTEM_PROMPT_LENGTH ?? null);
  const assistantsMaxFiles = import.meta.env.VITE_ASSISTANTS_MAX_FILES
    ? Number(import.meta.env.VITE_ASSISTANTS_MAX_FILES)
    : (window.ASSISTANTS_MAX_FILES ?? DEFAULT_MAX_ASSISTANT_FILES);
  const starterPromptsEnabled =
    import.meta.env.VITE_STARTER_PROMPTS_ENABLED === "true"
      ? true
      : (window.STARTER_PROMPTS_ENABLED ?? false);
  const promptOptimizerEnabled =
    import.meta.env.VITE_PROMPT_OPTIMIZER_ENABLED === "true"
      ? true
      : (window.PROMPT_OPTIMIZER_ENABLED ?? false);
  const userPreferencesEnabled =
    import.meta.env.VITE_USER_PREFERENCES_ENABLED === "false"
      ? false
      : (window.USER_PREFERENCES_ENABLED ?? true);
  const userPreferencesDataTabEnabled =
    import.meta.env.VITE_USER_PREFERENCES_DATA_TAB_ENABLED === "false"
      ? false
      : (window.USER_PREFERENCES_DATA_TAB_ENABLED ?? true);
  const mcpServersTabEnabled =
    import.meta.env.VITE_MCP_SERVERS_TAB_ENABLED === "true"
      ? true
      : (window.MCP_SERVERS_TAB_ENABLED ?? false);
  const mcpServersInChatInputEnabled =
    import.meta.env.VITE_MCP_SERVERS_IN_CHAT_INPUT_ENABLED !== undefined
      ? import.meta.env.VITE_MCP_SERVERS_IN_CHAT_INPUT_ENABLED === "true"
      : (window.MCP_SERVERS_IN_CHAT_INPUT_ENABLED ?? mcpServersTabEnabled);
  const mcpServersInAssistantEditorEnabled =
    import.meta.env.VITE_MCP_SERVERS_IN_ASSISTANT_EDITOR_ENABLED !== undefined
      ? import.meta.env.VITE_MCP_SERVERS_IN_ASSISTANT_EDITOR_ENABLED === "true"
      : (window.MCP_SERVERS_IN_ASSISTANT_EDITOR_ENABLED ??
        mcpServersTabEnabled);
  const sharepointEnabled =
    import.meta.env.VITE_SHAREPOINT_ENABLED === "true"
      ? true
      : (window.SHAREPOINT_ENABLED ?? false);
  const sharepointShowDisclaimer =
    import.meta.env.VITE_SHAREPOINT_SHOW_DISCLAIMER === "true"
      ? true
      : (window.SHAREPOINT_SHOW_DISCLAIMER ?? false);
  const sharepointFileSearchEnabled =
    import.meta.env.VITE_SHAREPOINT_FILE_SEARCH_ENABLED !== undefined
      ? import.meta.env.VITE_SHAREPOINT_FILE_SEARCH_ENABLED === "true"
      : (window.SHAREPOINT_FILE_SEARCH_ENABLED ?? true);
  const chatSharingEnabled =
    import.meta.env.VITE_CHAT_SHARING_ENABLED === "true"
      ? true
      : (window.CHAT_SHARING_ENABLED ?? false);
  const messageEditingEnabled =
    import.meta.env.VITE_MESSAGE_EDITING_ENABLED !== undefined
      ? import.meta.env.VITE_MESSAGE_EDITING_ENABLED === "true"
      : (window.MESSAGE_EDITING_ENABLED ?? true);
  const messageRegenerationEnabled =
    import.meta.env.VITE_MESSAGE_REGENERATION_ENABLED !== undefined
      ? import.meta.env.VITE_MESSAGE_REGENERATION_ENABLED === "true"
      : (window.MESSAGE_REGENERATION_ENABLED ?? true);
  const chatHistoryFiltersEnabled =
    import.meta.env.VITE_CHAT_HISTORY_FILTERS_ENABLED !== undefined
      ? import.meta.env.VITE_CHAT_HISTORY_FILTERS_ENABLED === "true"
      : (window.CHAT_HISTORY_FILTERS_ENABLED ?? true);
  const messageFeedbackEnabled =
    import.meta.env.VITE_MESSAGE_FEEDBACK_ENABLED === "true"
      ? true
      : (window.MESSAGE_FEEDBACK_ENABLED ?? false);
  const messageFeedbackCommentsEnabled =
    import.meta.env.VITE_MESSAGE_FEEDBACK_COMMENTS_ENABLED === "true"
      ? true
      : (window.MESSAGE_FEEDBACK_COMMENTS_ENABLED ?? false);
  const messageFeedbackEditTimeLimitSeconds = import.meta.env
    .VITE_MESSAGE_FEEDBACK_EDIT_TIME_LIMIT_SECONDS
    ? Number(import.meta.env.VITE_MESSAGE_FEEDBACK_EDIT_TIME_LIMIT_SECONDS)
    : (window.MESSAGE_FEEDBACK_EDIT_TIME_LIMIT_SECONDS ?? null);
  const showVerboseAssistantErrors =
    import.meta.env.VITE_SHOW_VERBOSE_ASSISTANT_ERRORS === "true"
      ? true
      : (window.SHOW_VERBOSE_ASSISTANT_ERRORS ?? false);
  const showCopyErrorReport =
    import.meta.env.VITE_SHOW_COPY_ERROR_REPORT === "false"
      ? false
      : (window.SHOW_COPY_ERROR_REPORT ?? true);
  const errorReportTemplate =
    import.meta.env.VITE_ERROR_REPORT_TEMPLATE ??
    window.ERROR_REPORT_TEMPLATE ??
    DEFAULT_ERROR_REPORT_TEMPLATE;
  const errorReportEnvironment =
    import.meta.env.VITE_ERROR_REPORT_ENVIRONMENT ??
    window.ERROR_REPORT_ENVIRONMENT ??
    ERROR_REPORT_NONE_PLACEHOLDER;
  const maxUploadSizeBytes = import.meta.env.VITE_MAX_UPLOAD_SIZE_BYTES
    ? Number(import.meta.env.VITE_MAX_UPLOAD_SIZE_BYTES)
    : (window.MAX_UPLOAD_SIZE_BYTES ?? DEFAULT_MAX_BODY_LIMIT_BYTES);
  const audioTranscriptionEnabled =
    import.meta.env.VITE_AUDIO_TRANSCRIPTION_ENABLED === "true"
      ? true
      : (window.AUDIO_TRANSCRIPTION_ENABLED ?? false);
  const audioTranscriptionMaxRecordingDurationSeconds = import.meta.env
    .VITE_AUDIO_TRANSCRIPTION_MAX_RECORDING_DURATION_SECONDS
    ? Number(
        import.meta.env.VITE_AUDIO_TRANSCRIPTION_MAX_RECORDING_DURATION_SECONDS,
      )
    : (window.AUDIO_TRANSCRIPTION_MAX_RECORDING_DURATION_SECONDS ?? 20 * 60);
  const audioDictationEnabled =
    import.meta.env.VITE_AUDIO_DICTATION_ENABLED === "true"
      ? true
      : (window.AUDIO_DICTATION_ENABLED ?? false);
  const audioDictationMaxRecordingDurationSeconds = import.meta.env
    .VITE_AUDIO_DICTATION_MAX_RECORDING_DURATION_SECONDS
    ? Number(
        import.meta.env.VITE_AUDIO_DICTATION_MAX_RECORDING_DURATION_SECONDS,
      )
    : (window.AUDIO_DICTATION_MAX_RECORDING_DURATION_SECONDS ?? 20 * 60);
  const audioConversationalEnabled =
    import.meta.env.VITE_AUDIO_CONVERSATIONAL_ENABLED === "true"
      ? true
      : (window.AUDIO_CONVERSATIONAL_ENABLED ?? false);
  const audioConversationalMaxRecordingDurationSeconds = import.meta.env
    .VITE_AUDIO_CONVERSATIONAL_MAX_RECORDING_DURATION_SECONDS
    ? Number(
        import.meta.env
          .VITE_AUDIO_CONVERSATIONAL_MAX_RECORDING_DURATION_SECONDS,
      )
    : (window.AUDIO_CONVERSATIONAL_MAX_RECORDING_DURATION_SECONDS ?? 20 * 60);
  const audioConversationalEndOfTurnSilenceMs = import.meta.env
    .VITE_AUDIO_CONVERSATIONAL_END_OF_TURN_SILENCE_MS
    ? Number(import.meta.env.VITE_AUDIO_CONVERSATIONAL_END_OF_TURN_SILENCE_MS)
    : window.AUDIO_CONVERSATIONAL_END_OF_TURN_SILENCE_MS;
  const audioConversationalCardEndOfTurnSilenceMs = import.meta.env
    .VITE_AUDIO_CONVERSATIONAL_CARD_END_OF_TURN_SILENCE_MS
    ? Number(
        import.meta.env.VITE_AUDIO_CONVERSATIONAL_CARD_END_OF_TURN_SILENCE_MS,
      )
    : window.AUDIO_CONVERSATIONAL_CARD_END_OF_TURN_SILENCE_MS;
  const audioConversationalMinSpeechMs = import.meta.env
    .VITE_AUDIO_CONVERSATIONAL_MIN_SPEECH_MS
    ? Number(import.meta.env.VITE_AUDIO_CONVERSATIONAL_MIN_SPEECH_MS)
    : window.AUDIO_CONVERSATIONAL_MIN_SPEECH_MS;
  const audioConversationalCardMinSpeechMs = import.meta.env
    .VITE_AUDIO_CONVERSATIONAL_CARD_MIN_SPEECH_MS
    ? Number(import.meta.env.VITE_AUDIO_CONVERSATIONAL_CARD_MIN_SPEECH_MS)
    : window.AUDIO_CONVERSATIONAL_CARD_MIN_SPEECH_MS;
  const audioConversationalVoiceStartBufferMs = import.meta.env
    .VITE_AUDIO_CONVERSATIONAL_VOICE_START_BUFFER_MS
    ? Number(import.meta.env.VITE_AUDIO_CONVERSATIONAL_VOICE_START_BUFFER_MS)
    : window.AUDIO_CONVERSATIONAL_VOICE_START_BUFFER_MS;
  const audioConversationalVoiceStartMaxWaitMs = import.meta.env
    .VITE_AUDIO_CONVERSATIONAL_VOICE_START_MAX_WAIT_MS
    ? Number(import.meta.env.VITE_AUDIO_CONVERSATIONAL_VOICE_START_MAX_WAIT_MS)
    : window.AUDIO_CONVERSATIONAL_VOICE_START_MAX_WAIT_MS;
  const audioConversationalHesitationWords = import.meta.env
    .VITE_AUDIO_CONVERSATIONAL_HESITATION_WORDS
    ? String(import.meta.env.VITE_AUDIO_CONVERSATIONAL_HESITATION_WORDS)
        .split(",")
        .map((word) => word.trim())
        .filter(Boolean)
    : window.AUDIO_CONVERSATIONAL_HESITATION_WORDS;
  const audioConversationalTalkOverVoice =
    import.meta.env.VITE_AUDIO_CONVERSATIONAL_TALK_OVER_VOICE !== undefined
      ? import.meta.env.VITE_AUDIO_CONVERSATIONAL_TALK_OVER_VOICE === "true"
      : (window.AUDIO_CONVERSATIONAL_TALK_OVER_VOICE ?? false);
  const audioConversationalTalkOverVoiceMinSpeechMs = import.meta.env
    .VITE_AUDIO_CONVERSATIONAL_TALK_OVER_VOICE_MIN_SPEECH_MS
    ? Number(
        import.meta.env.VITE_AUDIO_CONVERSATIONAL_TALK_OVER_VOICE_MIN_SPEECH_MS,
      )
    : window.AUDIO_CONVERSATIONAL_TALK_OVER_VOICE_MIN_SPEECH_MS;
  const voiceMediaStreamOutput =
    import.meta.env.VITE_AUDIO_CONVERSATIONAL_VOICE_MEDIA_STREAM_OUTPUT ??
    window.AUDIO_CONVERSATIONAL_VOICE_MEDIA_STREAM_OUTPUT;
  const shellVoice =
    import.meta.env.VITE_AUDIO_CONVERSATIONAL_SHELL_VOICE ??
    window.AUDIO_CONVERSATIONAL_SHELL_VOICE;

  const sidebarCollapsedMode =
    import.meta.env.VITE_SIDEBAR_COLLAPSED_MODE ??
    window.SIDEBAR_COLLAPSED_MODE ??
    "hidden";

  let sidebarLogoPath =
    import.meta.env.VITE_SIDEBAR_LOGO_PATH ?? window.SIDEBAR_LOGO_PATH ?? null;
  if (sidebarLogoPath === "") {
    sidebarLogoPath = null;
  }

  let sidebarLogoDarkPath =
    import.meta.env.VITE_SIDEBAR_LOGO_DARK_PATH ??
    window.SIDEBAR_LOGO_DARK_PATH ??
    null;
  if (sidebarLogoDarkPath === "") {
    sidebarLogoDarkPath = null;
  }

  const sidebarChatHistoryShowMetadata =
    import.meta.env.VITE_SIDEBAR_CHAT_HISTORY_SHOW_METADATA === "false"
      ? false
      : (window.SIDEBAR_CHAT_HISTORY_SHOW_METADATA ?? true);
  const pinnedChatsEnabled =
    import.meta.env.VITE_PINNED_CHATS_ENABLED === "true"
      ? true
      : (window.PINNED_CHATS_ENABLED ?? false);
  const pinnedChatsLimit = import.meta.env.VITE_PINNED_CHATS_LIMIT
    ? Number(import.meta.env.VITE_PINNED_CHATS_LIMIT)
    : (window.PINNED_CHATS_LIMIT ?? 5);
  const chatCreatedViaSources = import.meta.env.VITE_CHAT_CREATED_VIA_SOURCES
    ? String(import.meta.env.VITE_CHAT_CREATED_VIA_SOURCES).split(",")
    : Array.isArray(window.CHAT_CREATED_VIA_SOURCES)
      ? window.CHAT_CREATED_VIA_SOURCES.filter(
          (value): value is string => typeof value === "string",
        )
      : undefined;
  const clientToolNamespaces = import.meta.env.VITE_CLIENT_TOOL_NAMESPACES
    ? String(import.meta.env.VITE_CLIENT_TOOL_NAMESPACES).split(",")
    : Array.isArray(window.CLIENT_TOOL_NAMESPACES)
      ? window.CLIENT_TOOL_NAMESPACES.filter(
          (value): value is string => typeof value === "string",
        )
      : undefined;
  const msalClientId =
    import.meta.env.VITE_MSAL_CLIENT_ID ?? window.MSAL_CLIENT_ID ?? null;
  const msalAuthority =
    import.meta.env.VITE_MSAL_AUTHORITY ?? window.MSAL_AUTHORITY ?? null;
  const maskReasoningTraceText =
    import.meta.env.VITE_MASK_REASONING_TRACE_TEXT === "true"
      ? true
      : (window.MASK_REASONING_TRACE_TEXT ?? false);
  const desktopSidecarSettingsTabEnabled =
    import.meta.env.VITE_DESKTOP_SIDECAR_SHOW_SETTINGS_TAB === "true"
      ? true
      : (window.DESKTOP_SIDECAR_SHOW_SETTINGS_TAB ?? false);
  const scheduledEnabled =
    import.meta.env.VITE_SCHEDULED_ENABLED === "true"
      ? true
      : (window.SCHEDULED_ENABLED ?? false);
  let teamsAppName: string | null =
    import.meta.env.VITE_TEAMS_APP_NAME ?? window.TEAMS_APP_NAME ?? null;
  if (!teamsAppName?.trim()) {
    teamsAppName = null;
  }

  return {
    apiRootUrl,
    frontendPlatform,
    frontendPublicBasePath,
    commonPublicBasePath,
    themeCustomerName: customerName,
    themeTranslationLocales: asLocaleList(window.THEME_TRANSLATION_LOCALES),
    translationOverrideLocales: asLocaleList(
      window.TRANSLATION_OVERRIDE_LOCALES,
    ),
    themeStartConfig: asThemeStartConfig(window.THEME_START_CONFIG),
    themePath,
    themeConfigPath,
    themeLogoPath,
    themeLogoDarkPath,
    themeAssistantAvatarPath,
    faviconPath:
      import.meta.env.VITE_FAVICON_PATH ??
      window.FAVICON_PATH ??
      DEFAULT_FAVICON_PATH,
    disableUpload,
    maxFilesPerMessage,
    disableChatInputAutofocus,
    keepToolsDropdownOpen,
    sharingUserDisplayMode: sharingUserDisplayMode(),
    showUsageAdvisory,
    citationStyle,
    chatInputEmptyStateLayout,
    disableLogout,
    assistantsEnabled,
    assistantsDiscoveryEnabled: window.ASSISTANTS_DISCOVERY_ENABLED ?? false,
    assistantsDelegationEnabled,
    assistantsDelegationAllowBackground,
    assistantsDelegationDedicatedPicker,
    delegationTasksEnabled,
    delegationTasksAllowAsync,
    assistantsEnableEditSharing,
    assistantsEnableDirectOrganizationSharing,
    assistantsUsageViewEnabled,
    assistantsToolsMenuDescriptionDisplay,
    assistantsShowRecentItems,
    assistantsShowRecentItemsCollapsible,
    assistantContextWarningThreshold,
    assistantContextFileContributorThreshold,
    assistantsMaxSystemPromptLength,
    assistantsMaxFiles,
    starterPromptsEnabled,
    promptOptimizerEnabled,
    messageTextQuoteEnabled:
      import.meta.env.VITE_MESSAGE_TEXT_QUOTE_ENABLED === "true"
        ? true
        : (window.MESSAGE_TEXT_QUOTE_ENABLED ?? false),
    messageTextExplainEnabled:
      import.meta.env.VITE_MESSAGE_TEXT_EXPLAIN_ENABLED === "true"
        ? true
        : (window.MESSAGE_TEXT_EXPLAIN_ENABLED ?? false),
    chatHistoryCompactionEnabled:
      import.meta.env.VITE_CHAT_HISTORY_COMPACTION_ENABLED === "true"
        ? true
        : (window.CHAT_HISTORY_COMPACTION_ENABLED ?? false),
    chatHistoryCompactionThresholdPercentage:
      window.CHAT_HISTORY_COMPACTION_THRESHOLD_PERCENTAGE ?? 80,
    userPreferencesEnabled,
    userPreferencesDataTabEnabled,
    disclaimersTabEnabled: window.DISCLAIMERS_TAB_ENABLED ?? false,
    budgetTabEnabled: window.BUDGET_TAB_ENABLED ?? false,
    mcpServersTabEnabled,
    mcpServersInChatInputEnabled,
    mcpServersInAssistantEditorEnabled,
    sharepointEnabled,
    sharepointFileSearchEnabled,
    sharepointShowDisclaimer,
    chatSharingEnabled,
    messageEditingEnabled,
    messageRegenerationEnabled,
    chatHistoryFiltersEnabled,
    messageFeedbackEnabled,
    messageFeedbackCommentsEnabled,
    messageFeedbackEditTimeLimitSeconds,
    showVerboseAssistantErrors,
    showCopyErrorReport,
    errorReportTemplate,
    errorReportEnvironment,
    audioTranscriptionEnabled,
    audioTranscriptionMaxRecordingDurationSeconds,
    audioDictationEnabled,
    audioDictationMaxRecordingDurationSeconds,
    audioConversationalEnabled,
    speechEnabled:
      import.meta.env.VITE_SPEECH_ENABLED !== undefined
        ? import.meta.env.VITE_SPEECH_ENABLED === "true"
        : (window.SPEECH_ENABLED ?? false),
    readAloudEnabled:
      import.meta.env.VITE_READ_ALOUD_ENABLED !== undefined
        ? import.meta.env.VITE_READ_ALOUD_ENABLED === "true"
        : (window.READ_ALOUD_ENABLED ?? false),
    approvalVoiceCommandsEnabled:
      import.meta.env.VITE_APPROVAL_VOICE_COMMANDS_ENABLED !== undefined
        ? import.meta.env.VITE_APPROVAL_VOICE_COMMANDS_ENABLED === "true"
        : (window.APPROVAL_VOICE_COMMANDS_ENABLED ?? false),
    approvalVoiceDecisionsEnabled:
      import.meta.env.VITE_APPROVAL_VOICE_DECISIONS_ENABLED !== undefined
        ? import.meta.env.VITE_APPROVAL_VOICE_DECISIONS_ENABLED === "true"
        : (window.APPROVAL_VOICE_DECISIONS_ENABLED ?? false),
    approvalSpeechSentences: window.APPROVAL_SPEECH_SENTENCES,
    spokenNumberWords: window.SPOKEN_NUMBER_WORDS,
    approvalSpeechWords: window.APPROVAL_SPEECH_WORDS,
    approvalVoicePhrases: window.APPROVAL_VOICE_PHRASES,
    audioConversationalMaxRecordingDurationSeconds,
    audioConversationalEndOfTurnSilenceMs,
    audioConversationalCardEndOfTurnSilenceMs,
    audioConversationalMinSpeechMs,
    audioConversationalCardMinSpeechMs,
    audioConversationalVoiceStartBufferMs,
    audioConversationalVoiceStartMaxWaitMs,
    audioConversationalHesitationWords,
    audioConversationalHesitations: window.AUDIO_CONVERSATIONAL_HESITATIONS,
    audioConversationalListeningWords:
      window.AUDIO_CONVERSATIONAL_LISTENING_WORDS,
    audioConversationalStopWords: window.AUDIO_CONVERSATIONAL_STOP_WORDS,
    audioConversationalTalkOverVoice,
    audioConversationalTalkOverVoiceMinSpeechMs,
    audioConversationalVoiceMediaStreamOutput:
      voiceMediaStreamOutput !== false && voiceMediaStreamOutput !== "false",
    audioConversationalShellVoice:
      shellVoice !== false && shellVoice !== "false",
    maxUploadSizeBytes,
    sidebarCollapsedMode: sidebarCollapsedMode as "hidden" | "slim",
    sidebarLogoPath,
    sidebarLogoDarkPath,
    sidebarChatHistoryShowMetadata,
    pinnedChatsEnabled,
    pinnedChatsLimit,
    chatCreatedViaSources,
    clientToolNamespaces,
    msalClientId,
    msalAuthority,
    maskReasoningTraceText,
    desktopSidecarSettingsTabEnabled,
    browserInboxEnabled: window.BROWSER_INBOX_ENABLED ?? false,
    scheduledEnabled,
    teamsAppName,
  };
};
