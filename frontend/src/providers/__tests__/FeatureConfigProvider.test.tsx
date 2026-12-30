import { renderHook } from "@testing-library/react";
import { vi, describe, it, expect, beforeEach, afterEach } from "vitest";

// Mock the env function
vi.mock("@/app/env", () => ({
  env: vi.fn(),
}));

// Import the mocked env
import { env } from "@/app/env";

import {
  FeatureConfigProvider,
  useFeatureConfig,
  useUploadFeature,
  useAudioTranscriptionFeature,
  useAudioConversationalFeature,
  useChatInputFeature,
  useAuthFeature,
  useAssistantsFeature,
  useCloudProvidersFeature,
  useMessageFeedbackFeature,
  useErrorReportFeature,
  useSidebarFeature,
  useUserPreferencesFeature,
  useTraceFeature,
  useScheduledFeature,
} from "../FeatureConfigProvider";

import type { ReactNode } from "react";

const mockEnv = env as ReturnType<typeof vi.fn>;

// Helper to create wrapper with provider
function createWrapper(
  config?: Parameters<typeof FeatureConfigProvider>[0]["config"],
) {
  // eslint-disable-next-line react/display-name
  return ({ children }: { children: ReactNode }) => (
    <FeatureConfigProvider config={config}>{children}</FeatureConfigProvider>
  );
}

describe("FeatureConfigProvider", () => {
  it("maps the Tools dropdown setting from the environment", () => {
    mockEnv.mockReturnValue({ ...env(), keepToolsDropdownOpen: true });
    const { result } = renderHook(() => useChatInputFeature(), {
      wrapper: createWrapper(),
    });
    expect(result.current.keepToolsDropdownOpen).toBe(true);
  });

  it("maps the AI usage advisory opt-in from the environment", () => {
    mockEnv.mockReturnValue({ ...env(), showUsageAdvisory: true });
    const { result } = renderHook(() => useChatInputFeature(), {
      wrapper: createWrapper(),
    });
    expect(result.current.showUsageAdvisory).toBe(true);
  });

  it("maps the actions on marked message text, each on its own flag", () => {
    mockEnv.mockReturnValue({ ...env(), messageTextExplainEnabled: true });
    const { result } = renderHook(() => useFeatureConfig(), {
      wrapper: createWrapper(),
    });
    expect(result.current.messageTextActions).toEqual({
      quoteEnabled: false,
      explainEnabled: true,
    });
  });

  it("maps deployment UI controls independently from message feedback", () => {
    mockEnv.mockReturnValue({
      ...vi.mocked(env)(),
      messageEditingEnabled: false,
      messageRegenerationEnabled: false,
      readAloudEnabled: true,
      chatHistoryFiltersEnabled: false,
      messageFeedbackEnabled: true,
    });
    const { result } = renderHook(() => useFeatureConfig(), {
      wrapper: createWrapper(),
    });
    expect(result.current.messageActions).toEqual({
      editingEnabled: false,
      regenerationEnabled: false,
      readAloudEnabled: true,
    });
    expect(result.current.sidebar.chatHistoryFiltersEnabled).toBe(false);
    expect(result.current.messageFeedback.enabled).toBe(true);
  });

  beforeEach(() => {
    vi.clearAllMocks();

    // Default mock: all features enabled (nothing disabled)
    mockEnv.mockReturnValue({
      apiRootUrl: "/api/",
      frontendPlatform: "common",
      frontendPublicBasePath: "/public/common",
      commonPublicBasePath: "/public/common",
      themeCustomerName: null,
      themePath: null,
      themeConfigPath: null,
      themeLogoPath: null,
      themeLogoDarkPath: null,
      themeAssistantAvatarPath: null,
      disableUpload: false,
      disableChatInputAutofocus: false,
      chatInputEmptyStateLayout: "centered",
      disableLogout: false,
      assistantsEnabled: false,
      assistantsShowRecentItems: false,
      assistantsShowRecentItemsCollapsible: false,
      assistantContextWarningThreshold: 0.5,
      assistantContextFileContributorThreshold: 0.05,
      assistantsMaxSystemPromptLength: null,
      starterPromptsEnabled: false,
      promptOptimizerEnabled: false,
      mcpServersTabEnabled: false,
      sharepointEnabled: false,
      sharepointShowDisclaimer: false,
      messageFeedbackEnabled: false,
      messageFeedbackCommentsEnabled: false,
      showVerboseAssistantErrors: false,
      showCopyErrorReport: true,
      errorReportTemplate: "{{error}}",
      errorReportEnvironment: "test",
      userPreferencesEnabled: true,
      userPreferencesDataTabEnabled: true,
      disclaimersTabEnabled: true,
      budgetTabEnabled: true,
      messageFeedbackEditTimeLimitSeconds: null,
      maxUploadSizeBytes: 52428800, // 50 MB - matches backend default
      audioTranscriptionEnabled: false,
      audioTranscriptionMaxRecordingDurationSeconds: 1200,
      audioDictationEnabled: false,
      audioDictationMaxRecordingDurationSeconds: 1200,
      audioConversationalEnabled: false,
      audioConversationalMaxRecordingDurationSeconds: 1200,
      sidebarCollapsedMode: "hidden",
      sidebarLogoPath: null,
      sidebarLogoDarkPath: null,
      sidebarChatHistoryShowMetadata: true,
      chatSharingEnabled: false,
      messageEditingEnabled: true,
      messageRegenerationEnabled: true,
      chatHistoryFiltersEnabled: true,
      msalClientId: null,
      msalAuthority: null,
      maskReasoningTraceText: false,
      desktopSidecarSettingsTabEnabled: false,
      scheduledEnabled: false,
      teamsAppName: null,
    });
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  describe("useFeatureConfig", () => {
    it("should throw error when used outside provider", () => {
      // Suppress console.error for this test
      const consoleErrorSpy = vi
        .spyOn(console, "error")
        .mockImplementation(() => {});

      expect(() => {
        renderHook(() => useFeatureConfig());
      }).toThrow(
        "useFeatureConfig must be used within a FeatureConfigProvider",
      );

      consoleErrorSpy.mockRestore();
    });

    it("should return complete config when all features are enabled", () => {
      const { result } = renderHook(() => useFeatureConfig(), {
        wrapper: createWrapper(),
      });

      expect(result.current).toEqual({
        upload: {
          enabled: true,
          maxSizeBytes: 52428800,
          maxSizeFormatted: "50 MB",
        },
        chatInput: {
          mcpServersEnabled: false,
          autofocus: true,
          keepToolsDropdownOpen: false,
          emptyStateLayout: "centered",
          showUsageAdvisory: false,
          maxFiles: 10,
        },
        audioTranscription: {
          enabled: false,
          maxRecordingDurationSeconds: 1200,
          showModelSelectorInAudioMode: false,
        },
        audioDictation: {
          enabled: false,
          maxRecordingDurationSeconds: 1200,
        },
        audioConversational: {
          speechEnabled: false,
          voiceCommandsEnabled: false,
          voiceDecisionsEnabled: false,
          enabled: false,
          maxRecordingDurationSeconds: 1200,
          talkOverVoice: false,
        },
        chatSharing: {
          enabled: false,
        },
        auth: {
          showLogout: true,
        },
        assistants: {
          mcpServersEnabled: false,
          enabled: false,
          discoveryEnabled: false,
          delegationEnabled: false,
          delegationAllowBackground: false,
          delegationDedicatedPicker: false,
          delegationTasksEnabled: false,
          delegationTasksAllowAsync: false,
          enableEditSharing: true,
          enableDirectOrganizationSharing: true,
          usageViewEnabled: false,
          showRecentItems: false,
          showRecentItemsCollapsible: false,
          toolsMenuDescriptionDisplay: "truncated",
          contextWarningThreshold: 0.5,
          contextFileContributorThreshold: 0.05,
          maxSystemPromptLength: null,
          maxFiles: 10,
        },
        starterPrompts: {
          enabled: false,
        },
        userPreferences: {
          enabled: true,
          dataTabEnabled: true,
          disclaimersTabEnabled: true,
          budgetTabEnabled: true,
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
        messageTextActions: { quoteEnabled: false, explainEnabled: false },
        citations: { style: "footnotes" },
        messageFeedback: {
          enabled: false,
          commentsEnabled: false,
          editTimeLimitSeconds: null,
        },
        errorReport: {
          showVerboseAssistantErrors: false,
          showCopyErrorReport: true,
          errorReportTemplate: "{{error}}",
          environment: "test",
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
      });
    });

    it("should return config with upload disabled when disableUpload is true", () => {
      mockEnv.mockReturnValue({
        apiRootUrl: "/api/",
        themeCustomerName: null,
        themePath: null,
        themeConfigPath: null,
        themeLogoPath: null,
        themeLogoDarkPath: null,
        themeAssistantAvatarPath: null,
        disableUpload: true, // Disabled
        disableChatInputAutofocus: false,
        disableLogout: false,
        assistantsEnabled: false,
        assistantsShowRecentItems: false,
        assistantsShowRecentItemsCollapsible: false,
        sharepointEnabled: false,
        sharepointShowDisclaimer: false,
        messageFeedbackEnabled: false,
        messageFeedbackCommentsEnabled: false,
        userPreferencesEnabled: true,
        userPreferencesDataTabEnabled: true,
        messageFeedbackEditTimeLimitSeconds: null,
        maxUploadSizeBytes: 52428800,
        sidebarCollapsedMode: "hidden",
        sidebarLogoPath: null,
        sidebarLogoDarkPath: null,
      });

      const { result } = renderHook(() => useFeatureConfig(), {
        wrapper: createWrapper(),
      });

      expect(result.current.upload.enabled).toBe(false);
      expect(result.current.chatInput.autofocus).toBe(true);
      expect(result.current.auth.showLogout).toBe(true);
    });

    it("should return config with autofocus disabled when disableChatInputAutofocus is true", () => {
      mockEnv.mockReturnValue({
        apiRootUrl: "/api/",
        themeCustomerName: null,
        themePath: null,
        themeConfigPath: null,
        themeLogoPath: null,
        themeLogoDarkPath: null,
        themeAssistantAvatarPath: null,
        disableUpload: false,
        maxFilesPerMessage: 7,
        disableChatInputAutofocus: true, // Disabled
        disableLogout: false,
        assistantsEnabled: false,
        assistantsShowRecentItems: false,
        assistantsShowRecentItemsCollapsible: false,
        sharepointEnabled: false,
        sharepointShowDisclaimer: false,
        messageFeedbackEnabled: false,
        messageFeedbackCommentsEnabled: false,
        userPreferencesEnabled: true,
        userPreferencesDataTabEnabled: true,
        messageFeedbackEditTimeLimitSeconds: null,
        maxUploadSizeBytes: 52428800,
        sidebarCollapsedMode: "hidden",
        sidebarLogoPath: null,
        sidebarLogoDarkPath: null,
      });

      const { result } = renderHook(() => useFeatureConfig(), {
        wrapper: createWrapper(),
      });

      expect(result.current.upload.enabled).toBe(true);
      expect(result.current.chatInput.autofocus).toBe(false);
      expect(result.current.chatInput.showUsageAdvisory).toBe(false);
      expect(result.current.chatInput.maxFiles).toBe(7);
      expect(result.current.auth.showLogout).toBe(true);
    });

    it("should allow overriding chat input advisory visibility", () => {
      const { result } = renderHook(() => useFeatureConfig(), {
        wrapper: createWrapper({
          chatInput: { showUsageAdvisory: false },
        }),
      });

      expect(result.current.chatInput).toEqual({
        mcpServersEnabled: false,
        autofocus: true,
        keepToolsDropdownOpen: false,
        emptyStateLayout: "centered",
        showUsageAdvisory: false,
        maxFiles: 10,
      });
    });

    it("should return config with logout hidden when disableLogout is true", () => {
      mockEnv.mockReturnValue({
        apiRootUrl: "/api/",
        themeCustomerName: null,
        themePath: null,
        themeConfigPath: null,
        themeLogoPath: null,
        themeLogoDarkPath: null,
        themeAssistantAvatarPath: null,
        disableUpload: false,
        disableChatInputAutofocus: false,
        disableLogout: true, // Disabled
        assistantsEnabled: false,
        assistantsShowRecentItems: false,
        assistantsShowRecentItemsCollapsible: false,
        sharepointEnabled: false,
        sharepointShowDisclaimer: false,
        messageFeedbackEnabled: false,
        messageFeedbackCommentsEnabled: false,
        userPreferencesEnabled: true,
        userPreferencesDataTabEnabled: true,
        messageFeedbackEditTimeLimitSeconds: null,
        maxUploadSizeBytes: 52428800,
        sidebarCollapsedMode: "hidden",
        sidebarLogoPath: null,
        sidebarLogoDarkPath: null,
      });

      const { result } = renderHook(() => useFeatureConfig(), {
        wrapper: createWrapper(),
      });

      expect(result.current.upload.enabled).toBe(true);
      expect(result.current.chatInput.autofocus).toBe(true);
      expect(result.current.auth.showLogout).toBe(false);
    });

    it("should handle all features disabled simultaneously", () => {
      mockEnv.mockReturnValue({
        apiRootUrl: "/api/",
        themeCustomerName: null,
        themePath: null,
        themeConfigPath: null,
        themeLogoPath: null,
        themeLogoDarkPath: null,
        themeAssistantAvatarPath: null,
        disableUpload: true,
        disableChatInputAutofocus: true,
        disableLogout: true,
        assistantsEnabled: false,
        assistantsShowRecentItems: false,
        assistantsShowRecentItemsCollapsible: false,
        sharepointEnabled: false,
        sharepointShowDisclaimer: false,
        messageFeedbackEnabled: false,
        messageFeedbackCommentsEnabled: false,
        userPreferencesEnabled: true,
        userPreferencesDataTabEnabled: true,
        messageFeedbackEditTimeLimitSeconds: null,
        maxUploadSizeBytes: 52428800,
        sidebarCollapsedMode: "hidden",
        sidebarLogoPath: null,
        sidebarLogoDarkPath: null,
      });

      const { result } = renderHook(() => useFeatureConfig(), {
        wrapper: createWrapper(),
      });

      expect(result.current.upload.enabled).toBe(false);
      expect(result.current.chatInput.autofocus).toBe(false);
      expect(result.current.auth.showLogout).toBe(false);
    });
  });

  describe("useErrorReportFeature", () => {
    it("should expose verbose assistant errors as disabled by default", () => {
      const { result } = renderHook(() => useErrorReportFeature(), {
        wrapper: createWrapper(),
      });

      expect(result.current.showVerboseAssistantErrors).toBe(false);
    });

    it("should expose verbose assistant errors when enabled by environment", () => {
      mockEnv.mockReturnValue({
        apiRootUrl: "/api/",
        frontendPlatform: "common",
        frontendPublicBasePath: "/public/common",
        commonPublicBasePath: "/public/common",
        themeCustomerName: null,
        themePath: null,
        themeConfigPath: null,
        themeLogoPath: null,
        themeLogoDarkPath: null,
        themeAssistantAvatarPath: null,
        disableUpload: false,
        disableChatInputAutofocus: false,
        chatInputEmptyStateLayout: "bottom",
        disableLogout: false,
        assistantsEnabled: false,
        assistantsShowRecentItems: false,
        assistantsShowRecentItemsCollapsible: false,
        assistantContextWarningThreshold: 0.5,
        assistantContextFileContributorThreshold: 0.05,
        assistantsMaxSystemPromptLength: null,
        starterPromptsEnabled: false,
        promptOptimizerEnabled: false,
        mcpServersTabEnabled: false,
        sharepointEnabled: false,
        sharepointShowDisclaimer: false,
        messageFeedbackEnabled: false,
        messageFeedbackCommentsEnabled: false,
        userPreferencesEnabled: true,
        userPreferencesDataTabEnabled: true,
        messageFeedbackEditTimeLimitSeconds: null,
        maxUploadSizeBytes: 52428800,
        audioTranscriptionEnabled: false,
        audioTranscriptionMaxRecordingDurationSeconds: 1200,
        audioDictationEnabled: false,
        audioDictationMaxRecordingDurationSeconds: 1200,
        audioConversationalEnabled: false,
        audioConversationalMaxRecordingDurationSeconds: 1200,
        sidebarCollapsedMode: "hidden",
        sidebarLogoPath: null,
        sidebarLogoDarkPath: null,
        sidebarChatHistoryShowMetadata: true,
        chatSharingEnabled: false,
        msalClientId: null,
        msalAuthority: null,
        maskReasoningTraceText: false,
        showVerboseAssistantErrors: true,
        showCopyErrorReport: true,
        errorReportTemplate: "{{error}}",
        errorReportEnvironment: "test",
      });

      const { result } = renderHook(() => useErrorReportFeature(), {
        wrapper: createWrapper(),
      });

      expect(result.current.showVerboseAssistantErrors).toBe(true);
    });

    it("should expose copy error report visibility from environment", () => {
      mockEnv.mockReturnValue({
        apiRootUrl: "/api/",
        frontendPlatform: "common",
        frontendPublicBasePath: "/public/common",
        commonPublicBasePath: "/public/common",
        themeCustomerName: null,
        themePath: null,
        themeConfigPath: null,
        themeLogoPath: null,
        themeLogoDarkPath: null,
        themeAssistantAvatarPath: null,
        disableUpload: false,
        disableChatInputAutofocus: false,
        chatInputEmptyStateLayout: "bottom",
        disableLogout: false,
        assistantsEnabled: false,
        assistantsShowRecentItems: false,
        assistantsShowRecentItemsCollapsible: false,
        assistantContextWarningThreshold: 0.5,
        assistantContextFileContributorThreshold: 0.05,
        assistantsMaxSystemPromptLength: null,
        starterPromptsEnabled: false,
        promptOptimizerEnabled: false,
        mcpServersTabEnabled: false,
        sharepointEnabled: false,
        sharepointShowDisclaimer: false,
        messageFeedbackEnabled: false,
        messageFeedbackCommentsEnabled: false,
        userPreferencesEnabled: true,
        userPreferencesDataTabEnabled: true,
        messageFeedbackEditTimeLimitSeconds: null,
        maxUploadSizeBytes: 52428800,
        audioTranscriptionEnabled: false,
        audioTranscriptionMaxRecordingDurationSeconds: 1200,
        audioDictationEnabled: false,
        audioDictationMaxRecordingDurationSeconds: 1200,
        audioConversationalEnabled: false,
        audioConversationalMaxRecordingDurationSeconds: 1200,
        sidebarCollapsedMode: "hidden",
        sidebarLogoPath: null,
        sidebarLogoDarkPath: null,
        sidebarChatHistoryShowMetadata: true,
        chatSharingEnabled: false,
        msalClientId: null,
        msalAuthority: null,
        maskReasoningTraceText: false,
        showVerboseAssistantErrors: false,
        showCopyErrorReport: false,
        errorReportTemplate: "{{error}}",
        errorReportEnvironment: "test",
      });

      const { result } = renderHook(() => useErrorReportFeature(), {
        wrapper: createWrapper(),
      });

      expect(result.current.showCopyErrorReport).toBe(false);
    });
  });

  describe("useUploadFeature", () => {
    it("should throw error when used outside provider", () => {
      const consoleErrorSpy = vi
        .spyOn(console, "error")
        .mockImplementation(() => {});

      expect(() => {
        renderHook(() => useUploadFeature());
      }).toThrow(
        "useFeatureConfig must be used within a FeatureConfigProvider",
      );

      consoleErrorSpy.mockRestore();
    });

    it("should return upload config with enabled true when not disabled", () => {
      const { result } = renderHook(() => useUploadFeature(), {
        wrapper: createWrapper(),
      });

      expect(result.current).toEqual({
        enabled: true,
        maxSizeBytes: 52428800,
        maxSizeFormatted: "50 MB",
      });
    });

    it("should return upload config with enabled false when disabled", () => {
      mockEnv.mockReturnValue({
        apiRootUrl: "/api/",
        themeCustomerName: null,
        themePath: null,
        themeConfigPath: null,
        themeLogoPath: null,
        themeLogoDarkPath: null,
        themeAssistantAvatarPath: null,
        disableUpload: true,
        disableChatInputAutofocus: false,
        disableLogout: false,
        assistantsEnabled: false,
        assistantsShowRecentItems: false,
        assistantsShowRecentItemsCollapsible: false,
        sharepointEnabled: false,
        sharepointShowDisclaimer: false,
        messageFeedbackEnabled: false,
        messageFeedbackCommentsEnabled: false,
        userPreferencesEnabled: true,
        userPreferencesDataTabEnabled: true,
        messageFeedbackEditTimeLimitSeconds: null,
        maxUploadSizeBytes: 52428800,
        sidebarCollapsedMode: "hidden",
        sidebarLogoPath: null,
        sidebarLogoDarkPath: null,
      });

      const { result } = renderHook(() => useUploadFeature(), {
        wrapper: createWrapper(),
      });

      expect(result.current.enabled).toBe(false);
    });
  });

  describe("useChatInputFeature", () => {
    it("should throw error when used outside provider", () => {
      const consoleErrorSpy = vi
        .spyOn(console, "error")
        .mockImplementation(() => {});

      expect(() => {
        renderHook(() => useChatInputFeature());
      }).toThrow(
        "useFeatureConfig must be used within a FeatureConfigProvider",
      );

      consoleErrorSpy.mockRestore();
    });

    it("should return chat input config with autofocus true when not disabled", () => {
      const { result } = renderHook(() => useChatInputFeature(), {
        wrapper: createWrapper(),
      });

      expect(result.current).toEqual({
        mcpServersEnabled: false,
        autofocus: true,
        keepToolsDropdownOpen: false,
        emptyStateLayout: "centered",
        showUsageAdvisory: false,
        maxFiles: 10,
      });
    });

    it("should return chat input config with autofocus false when disabled", () => {
      mockEnv.mockReturnValue({
        apiRootUrl: "/api/",
        themeCustomerName: null,
        themePath: null,
        themeConfigPath: null,
        themeLogoPath: null,
        themeLogoDarkPath: null,
        themeAssistantAvatarPath: null,
        disableUpload: false,
        disableChatInputAutofocus: true,
        disableLogout: false,
        assistantsEnabled: false,
        assistantsShowRecentItems: false,
        assistantsShowRecentItemsCollapsible: false,
        sharepointEnabled: false,
        sharepointShowDisclaimer: false,
        messageFeedbackEnabled: false,
        messageFeedbackCommentsEnabled: false,
        userPreferencesEnabled: true,
        userPreferencesDataTabEnabled: true,
        messageFeedbackEditTimeLimitSeconds: null,
        maxUploadSizeBytes: 52428800,
        sidebarCollapsedMode: "hidden",
        sidebarLogoPath: null,
        sidebarLogoDarkPath: null,
      });

      const { result } = renderHook(() => useChatInputFeature(), {
        wrapper: createWrapper(),
      });

      expect(result.current.autofocus).toBe(false);
    });

    it("should return a centered empty-state layout when configured", () => {
      mockEnv.mockReturnValue({
        apiRootUrl: "/api/",
        themeCustomerName: null,
        themePath: null,
        themeConfigPath: null,
        themeLogoPath: null,
        themeLogoDarkPath: null,
        themeAssistantAvatarPath: null,
        disableUpload: false,
        disableChatInputAutofocus: false,
        chatInputEmptyStateLayout: "centered",
        disableLogout: false,
        assistantsEnabled: false,
        assistantsShowRecentItems: false,
        assistantsShowRecentItemsCollapsible: false,
        sharepointEnabled: false,
        sharepointShowDisclaimer: false,
        messageFeedbackEnabled: false,
        messageFeedbackCommentsEnabled: false,
        userPreferencesEnabled: true,
        userPreferencesDataTabEnabled: true,
        messageFeedbackEditTimeLimitSeconds: null,
        maxUploadSizeBytes: 52428800,
        sidebarCollapsedMode: "hidden",
        sidebarLogoPath: null,
        sidebarLogoDarkPath: null,
      });

      const { result } = renderHook(() => useChatInputFeature(), {
        wrapper: createWrapper(),
      });

      expect(result.current.emptyStateLayout).toBe("centered");
    });

    it("should return a bottom empty-state layout when configured", () => {
      mockEnv.mockReturnValue({
        apiRootUrl: "/api/",
        themeCustomerName: null,
        themePath: null,
        themeConfigPath: null,
        themeLogoPath: null,
        themeLogoDarkPath: null,
        themeAssistantAvatarPath: null,
        disableUpload: false,
        disableChatInputAutofocus: false,
        chatInputEmptyStateLayout: "bottom",
        disableLogout: false,
        assistantsEnabled: false,
        assistantsShowRecentItems: false,
        assistantsShowRecentItemsCollapsible: false,
        sharepointEnabled: false,
        sharepointShowDisclaimer: false,
        messageFeedbackEnabled: false,
        messageFeedbackCommentsEnabled: false,
        userPreferencesEnabled: true,
        userPreferencesDataTabEnabled: true,
        messageFeedbackEditTimeLimitSeconds: null,
        maxUploadSizeBytes: 52428800,
        sidebarCollapsedMode: "hidden",
        sidebarLogoPath: null,
        sidebarLogoDarkPath: null,
      });

      const { result } = renderHook(() => useChatInputFeature(), {
        wrapper: createWrapper(),
      });

      expect(result.current.emptyStateLayout).toBe("bottom");
    });
  });

  describe("useAudioTranscriptionFeature", () => {
    it("should throw error when used outside provider", () => {
      const consoleErrorSpy = vi
        .spyOn(console, "error")
        .mockImplementation(() => {});

      expect(() => {
        renderHook(() => useAudioTranscriptionFeature());
      }).toThrow(
        "useFeatureConfig must be used within a FeatureConfigProvider",
      );

      consoleErrorSpy.mockRestore();
    });

    it("should disable audio transcription when env flag is false or missing", () => {
      const { result } = renderHook(() => useAudioTranscriptionFeature(), {
        wrapper: createWrapper(),
      });

      expect(result.current).toEqual({
        enabled: false,
        maxRecordingDurationSeconds: 1200,
        showModelSelectorInAudioMode: false,
      });
    });

    it("should enable audio transcription when env flag is true", () => {
      mockEnv.mockReturnValue({
        apiRootUrl: "/api/",
        frontendPlatform: "common",
        frontendPublicBasePath: "/public/common",
        commonPublicBasePath: "/public/common",
        themeCustomerName: null,
        themePath: null,
        themeConfigPath: null,
        themeLogoPath: null,
        themeLogoDarkPath: null,
        themeAssistantAvatarPath: null,
        disableUpload: false,
        disableChatInputAutofocus: false,
        chatInputEmptyStateLayout: "bottom",
        disableLogout: false,
        assistantsEnabled: false,
        assistantsShowRecentItems: false,
        assistantsShowRecentItemsCollapsible: false,
        assistantContextWarningThreshold: 0.5,
        assistantContextFileContributorThreshold: 0.05,
        starterPromptsEnabled: false,
        promptOptimizerEnabled: false,
        mcpServersTabEnabled: false,
        sharepointEnabled: false,
        sharepointShowDisclaimer: false,
        chatSharingEnabled: false,
        messageFeedbackEnabled: false,
        messageFeedbackCommentsEnabled: false,
        userPreferencesEnabled: true,
        userPreferencesDataTabEnabled: true,
        messageFeedbackEditTimeLimitSeconds: null,
        audioTranscriptionEnabled: true,
        audioTranscriptionMaxRecordingDurationSeconds: 1200,
        maxUploadSizeBytes: 52428800,
        sidebarCollapsedMode: "hidden",
        sidebarLogoPath: null,
        sidebarLogoDarkPath: null,
        sidebarChatHistoryShowMetadata: true,
        msalClientId: null,
        msalAuthority: null,
      });

      const { result } = renderHook(() => useAudioTranscriptionFeature(), {
        wrapper: createWrapper(),
      });

      expect(result.current.enabled).toBe(true);
    });
  });

  describe("useAudioConversationalFeature", () => {
    it("should disable audio conversational mode when env flag is false or missing", () => {
      const { result } = renderHook(() => useAudioConversationalFeature(), {
        wrapper: createWrapper(),
      });

      expect(result.current).toEqual({
        speechEnabled: false,
        voiceCommandsEnabled: false,
        voiceDecisionsEnabled: false,
        enabled: false,
        maxRecordingDurationSeconds: 1200,
        talkOverVoice: false,
      });
    });

    it("should enable audio conversational mode when env flag is true", () => {
      mockEnv.mockReturnValue({
        audioConversationalEnabled: true,
        audioConversationalMaxRecordingDurationSeconds: 600,
        approvalVoiceCommandsEnabled: true,
        audioConversationalTalkOverVoice: true,
        audioConversationalTalkOverVoiceMinSpeechMs: 700,
        audioConversationalGivingWay: { trail_off_ms: 250 },
      });

      const { result } = renderHook(() => useAudioConversationalFeature(), {
        wrapper: createWrapper(),
      });

      expect(result.current).toEqual({
        speechEnabled: false,
        voiceCommandsEnabled: true,
        voiceDecisionsEnabled: false,
        enabled: true,
        maxRecordingDurationSeconds: 600,
        talkOverVoice: true,
        talkOverVoiceMinSpeechMs: 700,
        givingWay: { trail_off_ms: 250 },
      });
    });
  });

  describe("useAuthFeature", () => {
    it("should throw error when used outside provider", () => {
      const consoleErrorSpy = vi
        .spyOn(console, "error")
        .mockImplementation(() => {});

      expect(() => {
        renderHook(() => useAuthFeature());
      }).toThrow(
        "useFeatureConfig must be used within a FeatureConfigProvider",
      );

      consoleErrorSpy.mockRestore();
    });

    it("should return auth config with showLogout true when not disabled", () => {
      const { result } = renderHook(() => useAuthFeature(), {
        wrapper: createWrapper(),
      });

      expect(result.current).toEqual({
        showLogout: true,
      });
    });

    it("should return auth config with showLogout false when disabled", () => {
      mockEnv.mockReturnValue({
        apiRootUrl: "/api/",
        themeCustomerName: null,
        themePath: null,
        themeConfigPath: null,
        themeLogoPath: null,
        themeLogoDarkPath: null,
        themeAssistantAvatarPath: null,
        disableUpload: false,
        disableChatInputAutofocus: false,
        disableLogout: true,
        assistantsEnabled: false,
        assistantsShowRecentItems: false,
        assistantsShowRecentItemsCollapsible: false,
        sharepointEnabled: false,
        sharepointShowDisclaimer: false,
        messageFeedbackEnabled: false,
        messageFeedbackCommentsEnabled: false,
        userPreferencesEnabled: true,
        userPreferencesDataTabEnabled: true,
        maxUploadSizeBytes: 52428800,
      });

      const { result } = renderHook(() => useAuthFeature(), {
        wrapper: createWrapper(),
      });

      expect(result.current.showLogout).toBe(false);
    });
  });

  describe("MCP surface configuration", () => {
    it.each([
      [false, undefined, undefined, false, false],
      [true, undefined, undefined, true, true],
      [true, false, undefined, false, true],
      [true, undefined, false, true, false],
      [false, true, undefined, true, false],
      [false, undefined, true, false, true],
    ])(
      "resolves tab=%s chat=%s editor=%s with Office overrides",
      (tab, chat, editor, expectedChat, expectedEditor) => {
        mockEnv.mockReturnValue({
          ...env(),
          mcpServersTabEnabled: tab,
          mcpServersInChatInputEnabled: chat,
          mcpServersInAssistantEditorEnabled: editor,
        });
        // The Office add-in overrides chat advisory visibility in its shared shell.
        const { result } = renderHook(() => useFeatureConfig(), {
          wrapper: createWrapper({ chatInput: { showUsageAdvisory: false } }),
        });
        expect(result.current.userPreferences.mcpServersTabEnabled).toBe(tab);
        expect(result.current.chatInput.mcpServersEnabled).toBe(expectedChat);
        expect(result.current.assistants.mcpServersEnabled).toBe(
          expectedEditor,
        );
        expect(result.current.chatInput.showUsageAdvisory).toBe(false);
      },
    );
  });

  describe("useAssistantsFeature", () => {
    it("should return assistants config with the default context warning threshold", () => {
      const { result } = renderHook(() => useAssistantsFeature(), {
        wrapper: createWrapper(),
      });

      expect(result.current).toEqual({
        mcpServersEnabled: false,
        enabled: false,
        discoveryEnabled: false,
        delegationEnabled: false,
        delegationAllowBackground: false,
        delegationDedicatedPicker: false,
        delegationTasksEnabled: false,
        delegationTasksAllowAsync: false,
        enableEditSharing: true,
        enableDirectOrganizationSharing: true,
        usageViewEnabled: false,
        showRecentItems: false,
        showRecentItemsCollapsible: false,
        toolsMenuDescriptionDisplay: "truncated",
        contextWarningThreshold: 0.5,
        contextFileContributorThreshold: 0.05,
        maxSystemPromptLength: null,
        maxFiles: 10,
      });
    });

    it("should return configured assistants thresholds", () => {
      mockEnv.mockReturnValue({
        apiRootUrl: "/api/",
        themeCustomerName: null,
        themePath: null,
        themeConfigPath: null,
        themeLogoPath: null,
        themeLogoDarkPath: null,
        themeAssistantAvatarPath: null,
        disableUpload: false,
        disableChatInputAutofocus: false,
        disableLogout: false,
        assistantsEnabled: true,
        assistantsEnableDirectOrganizationSharing: false,
        assistantsShowRecentItems: true,
        assistantsShowRecentItemsCollapsible: true,
        assistantsToolsMenuDescriptionDisplay: "full",
        assistantContextWarningThreshold: 0.1,
        assistantContextFileContributorThreshold: 0.02,
        assistantsMaxSystemPromptLength: 10000,
        assistantsMaxFiles: 9,
        sharepointEnabled: false,
        sharepointShowDisclaimer: false,
        messageFeedbackEnabled: false,
        messageFeedbackCommentsEnabled: false,
        userPreferencesEnabled: true,
        userPreferencesDataTabEnabled: true,
        messageFeedbackEditTimeLimitSeconds: null,
        maxUploadSizeBytes: 52428800,
        sidebarCollapsedMode: "hidden",
        sidebarLogoPath: null,
        sidebarLogoDarkPath: null,
      });

      const { result } = renderHook(() => useAssistantsFeature(), {
        wrapper: createWrapper(),
      });

      expect(result.current).toEqual({
        enabled: true,
        discoveryEnabled: false,
        delegationEnabled: false,
        delegationAllowBackground: false,
        delegationDedicatedPicker: false,
        delegationTasksEnabled: false,
        delegationTasksAllowAsync: false,
        enableEditSharing: true,
        enableDirectOrganizationSharing: false,
        usageViewEnabled: false,
        showRecentItems: true,
        showRecentItemsCollapsible: true,
        toolsMenuDescriptionDisplay: "full",
        contextWarningThreshold: 0.1,
        contextFileContributorThreshold: 0.02,
        maxSystemPromptLength: 10000,
        maxFiles: 9,
      });
    });
  });

  describe("useCloudProvidersFeature", () => {
    it("should include sharepoint and disclaimer config when enabled", () => {
      mockEnv.mockReturnValue({
        apiRootUrl: "/api/",
        frontendPlatform: "common",
        frontendPublicBasePath: "/public/common",
        commonPublicBasePath: "/public/common",
        themeCustomerName: null,
        themePath: null,
        themeConfigPath: null,
        themeLogoPath: null,
        themeLogoDarkPath: null,
        themeAssistantAvatarPath: null,
        disableUpload: false,
        disableChatInputAutofocus: false,
        chatInputEmptyStateLayout: "bottom",
        disableLogout: false,
        assistantsEnabled: false,
        assistantsShowRecentItems: false,
        assistantsShowRecentItemsCollapsible: false,
        assistantContextWarningThreshold: 0.5,
        assistantContextFileContributorThreshold: 0.05,
        starterPromptsEnabled: false,
        promptOptimizerEnabled: false,
        mcpServersTabEnabled: false,
        sharepointEnabled: true,
        sharepointShowDisclaimer: true,
        messageFeedbackEnabled: false,
        messageFeedbackCommentsEnabled: false,
        userPreferencesEnabled: true,
        userPreferencesDataTabEnabled: true,
        messageFeedbackEditTimeLimitSeconds: null,
        maxUploadSizeBytes: 52428800,
        audioTranscriptionEnabled: false,
        audioTranscriptionMaxRecordingDurationSeconds: 1200,
        audioDictationEnabled: false,
        audioDictationMaxRecordingDurationSeconds: 1200,
        audioConversationalEnabled: false,
        audioConversationalMaxRecordingDurationSeconds: 1200,
        sidebarCollapsedMode: "hidden",
        sidebarLogoPath: null,
        sidebarLogoDarkPath: null,
        sidebarChatHistoryShowMetadata: true,
        chatSharingEnabled: false,
        msalClientId: null,
        msalAuthority: null,
      });

      const { result } = renderHook(() => useCloudProvidersFeature(), {
        wrapper: createWrapper(),
      });

      expect(result.current).toEqual({
        availableProviders: ["sharepoint"],
        sharepointShowDisclaimer: true,
        sharepointFileSearchEnabled: true,
      });
    });

    it("honors disabled SharePoint file search from the backend environment", () => {
      mockEnv.mockReturnValue({
        ...vi.mocked(env)(),
        sharepointEnabled: true,
        sharepointFileSearchEnabled: false,
      });
      const { result } = renderHook(() => useCloudProvidersFeature(), {
        wrapper: createWrapper(),
      });
      expect(result.current.sharepointFileSearchEnabled).toBe(false);
      expect(result.current.availableProviders).toContain("sharepoint");
    });
  });

  describe("useMessageFeedbackFeature", () => {
    it("should throw error when used outside provider", () => {
      const consoleErrorSpy = vi
        .spyOn(console, "error")
        .mockImplementation(() => {});

      expect(() => {
        renderHook(() => useMessageFeedbackFeature());
      }).toThrow(
        "useFeatureConfig must be used within a FeatureConfigProvider",
      );

      consoleErrorSpy.mockRestore();
    });

    it("should return message feedback config with both disabled by default", () => {
      const { result } = renderHook(() => useMessageFeedbackFeature(), {
        wrapper: createWrapper(),
      });

      expect(result.current).toEqual({
        enabled: false,
        commentsEnabled: false,
        editTimeLimitSeconds: null,
      });
    });

    it("should return message feedback config with enabled true when enabled", () => {
      mockEnv.mockReturnValue({
        apiRootUrl: "/api/",
        themeCustomerName: null,
        themePath: null,
        themeConfigPath: null,
        themeLogoPath: null,
        themeLogoDarkPath: null,
        themeAssistantAvatarPath: null,
        disableUpload: false,
        disableChatInputAutofocus: false,
        disableLogout: false,
        assistantsEnabled: false,
        assistantsShowRecentItems: false,
        assistantsShowRecentItemsCollapsible: false,
        sharepointEnabled: false,
        sharepointShowDisclaimer: false,
        messageFeedbackEnabled: true,
        messageFeedbackCommentsEnabled: false,
        userPreferencesEnabled: true,
        userPreferencesDataTabEnabled: true,
        messageFeedbackEditTimeLimitSeconds: null,
        maxUploadSizeBytes: 52428800,
        sidebarCollapsedMode: "hidden",
        sidebarLogoPath: null,
        sidebarLogoDarkPath: null,
      });

      const { result } = renderHook(() => useMessageFeedbackFeature(), {
        wrapper: createWrapper(),
      });

      expect(result.current.enabled).toBe(true);
      expect(result.current.commentsEnabled).toBe(false);
      expect(result.current.editTimeLimitSeconds).toBe(null);
    });

    it("should return message feedback config with comments enabled when both are enabled", () => {
      mockEnv.mockReturnValue({
        apiRootUrl: "/api/",
        themeCustomerName: null,
        themePath: null,
        themeConfigPath: null,
        themeLogoPath: null,
        themeLogoDarkPath: null,
        themeAssistantAvatarPath: null,
        disableUpload: false,
        disableChatInputAutofocus: false,
        disableLogout: false,
        assistantsEnabled: false,
        assistantsShowRecentItems: false,
        assistantsShowRecentItemsCollapsible: false,
        sharepointEnabled: false,
        sharepointShowDisclaimer: false,
        messageFeedbackEnabled: true,
        messageFeedbackCommentsEnabled: true,
        userPreferencesEnabled: true,
        userPreferencesDataTabEnabled: true,
        messageFeedbackEditTimeLimitSeconds: null,
        maxUploadSizeBytes: 52428800,
        sidebarCollapsedMode: "hidden",
        sidebarLogoPath: null,
        sidebarLogoDarkPath: null,
      });

      const { result } = renderHook(() => useMessageFeedbackFeature(), {
        wrapper: createWrapper(),
      });

      expect(result.current.enabled).toBe(true);
      expect(result.current.commentsEnabled).toBe(true);
      expect(result.current.editTimeLimitSeconds).toBe(null);
    });
  });

  describe("useSidebarFeature", () => {
    it("should throw error when used outside provider", () => {
      const consoleErrorSpy = vi
        .spyOn(console, "error")
        .mockImplementation(() => {});

      expect(() => {
        renderHook(() => useSidebarFeature());
      }).toThrow(
        "useFeatureConfig must be used within a FeatureConfigProvider",
      );

      consoleErrorSpy.mockRestore();
    });

    it("should return default hidden mode when no config set", () => {
      const { result } = renderHook(() => useSidebarFeature(), {
        wrapper: createWrapper(),
      });

      expect(result.current).toEqual({
        collapsedMode: "hidden",
        logoPath: null,
        logoDarkPath: null,
        chatHistoryShowMetadata: true,
        chatHistoryFiltersEnabled: true,
        chatHistorySources: [],
      });
    });

    it("should return slim mode when configured", () => {
      mockEnv.mockReturnValue({
        apiRootUrl: "/api/",
        themeCustomerName: null,
        themePath: null,
        themeConfigPath: null,
        themeLogoPath: null,
        themeLogoDarkPath: null,
        themeAssistantAvatarPath: null,
        disableUpload: false,
        disableChatInputAutofocus: false,
        disableLogout: false,
        assistantsEnabled: false,
        assistantsShowRecentItems: false,
        assistantsShowRecentItemsCollapsible: false,
        sharepointEnabled: false,
        sharepointShowDisclaimer: false,
        messageFeedbackEnabled: false,
        messageFeedbackCommentsEnabled: false,
        userPreferencesEnabled: true,
        userPreferencesDataTabEnabled: true,
        messageFeedbackEditTimeLimitSeconds: null,
        maxUploadSizeBytes: 52428800,
        sidebarCollapsedMode: "slim",
        sidebarLogoPath: "/custom-theme/sidebar-logo.svg",
        sidebarLogoDarkPath: "/custom-theme/sidebar-logo-dark.svg",
      });

      const { result } = renderHook(() => useSidebarFeature(), {
        wrapper: createWrapper(),
      });

      expect(result.current.collapsedMode).toBe("slim");
      expect(result.current.logoPath).toBe("/custom-theme/sidebar-logo.svg");
      expect(result.current.logoDarkPath).toBe(
        "/custom-theme/sidebar-logo-dark.svg",
      );
    });
  });

  describe("Config memoization", () => {
    it("should call env() only once during initialization", () => {
      const { rerender } = renderHook(() => useFeatureConfig(), {
        wrapper: createWrapper(),
      });

      expect(mockEnv).toHaveBeenCalledTimes(1);

      // Rerender should not call env() again
      rerender();
      expect(mockEnv).toHaveBeenCalledTimes(1);
    });
  });

  describe("useUserPreferencesFeature", () => {
    it("should return user preferences enabled by default", () => {
      const { result } = renderHook(() => useUserPreferencesFeature(), {
        wrapper: createWrapper(),
      });

      expect(result.current.enabled).toBe(true);
    });

    it("should return user preferences disabled when configured", () => {
      mockEnv.mockReturnValue({
        apiRootUrl: "/api/",
        themeCustomerName: null,
        themePath: null,
        themeConfigPath: null,
        themeLogoPath: null,
        themeLogoDarkPath: null,
        themeAssistantAvatarPath: null,
        disableUpload: false,
        disableChatInputAutofocus: false,
        disableLogout: false,
        assistantsEnabled: false,
        assistantsShowRecentItems: false,
        assistantsShowRecentItemsCollapsible: false,
        sharepointEnabled: false,
        sharepointShowDisclaimer: false,
        messageFeedbackEnabled: false,
        messageFeedbackCommentsEnabled: false,
        userPreferencesEnabled: false,
        userPreferencesDataTabEnabled: true,
        messageFeedbackEditTimeLimitSeconds: null,
        maxUploadSizeBytes: 52428800,
        sidebarCollapsedMode: "hidden",
        sidebarLogoPath: null,
        sidebarLogoDarkPath: null,
        sidebarChatHistoryShowMetadata: true,
      });

      const { result } = renderHook(() => useUserPreferencesFeature(), {
        wrapper: createWrapper(),
      });

      expect(result.current.enabled).toBe(false);
      expect(result.current.dataTabEnabled).toBe(true);
    });

    it("should return user preferences data tab disabled when configured", () => {
      mockEnv.mockReturnValue({
        apiRootUrl: "/api/",
        themeCustomerName: null,
        themePath: null,
        themeConfigPath: null,
        themeLogoPath: null,
        themeLogoDarkPath: null,
        themeAssistantAvatarPath: null,
        disableUpload: false,
        disableChatInputAutofocus: false,
        disableLogout: false,
        assistantsEnabled: false,
        assistantsShowRecentItems: false,
        assistantsShowRecentItemsCollapsible: false,
        sharepointEnabled: false,
        sharepointShowDisclaimer: false,
        messageFeedbackEnabled: false,
        messageFeedbackCommentsEnabled: false,
        userPreferencesEnabled: true,
        userPreferencesDataTabEnabled: false,
        messageFeedbackEditTimeLimitSeconds: null,
        maxUploadSizeBytes: 52428800,
        sidebarCollapsedMode: "hidden",
        sidebarLogoPath: null,
        sidebarLogoDarkPath: null,
        sidebarChatHistoryShowMetadata: true,
      });

      const { result } = renderHook(() => useUserPreferencesFeature(), {
        wrapper: createWrapper(),
      });

      expect(result.current.enabled).toBe(true);
      expect(result.current.dataTabEnabled).toBe(false);
    });
  });

  describe("useTraceFeature", () => {
    it("should return maskReasoningText as false by default", () => {
      const { result } = renderHook(() => useTraceFeature(), {
        wrapper: createWrapper(),
      });

      expect(result.current.maskReasoningText).toBe(false);
    });

    it("should return maskReasoningText as true when env flag is set", () => {
      mockEnv.mockReturnValue({
        apiRootUrl: "/api/",
        themeCustomerName: null,
        themePath: null,
        themeConfigPath: null,
        themeLogoPath: null,
        themeLogoDarkPath: null,
        themeAssistantAvatarPath: null,
        disableUpload: false,
        disableChatInputAutofocus: false,
        disableLogout: false,
        assistantsEnabled: false,
        assistantsShowRecentItems: false,
        assistantsShowRecentItemsCollapsible: false,
        sharepointEnabled: false,
        sharepointShowDisclaimer: false,
        messageFeedbackEnabled: false,
        messageFeedbackCommentsEnabled: false,
        userPreferencesEnabled: true,
        userPreferencesDataTabEnabled: true,
        messageFeedbackEditTimeLimitSeconds: null,
        maxUploadSizeBytes: 52428800,
        sidebarCollapsedMode: "hidden",
        sidebarLogoPath: null,
        sidebarLogoDarkPath: null,
        sidebarChatHistoryShowMetadata: true,
        chatSharingEnabled: false,
        msalClientId: null,
        msalAuthority: null,
        maskReasoningTraceText: true,
      });

      const { result } = renderHook(() => useTraceFeature(), {
        wrapper: createWrapper(),
      });

      expect(result.current.maskReasoningText).toBe(true);
    });
  });

  describe("useScheduledFeature", () => {
    it("carries the deployment's Teams app name from the environment", () => {
      mockEnv.mockReturnValue({
        ...env(),
        scheduledEnabled: true,
        teamsAppName: "Hugo",
      });

      const { result } = renderHook(() => useScheduledFeature(), {
        wrapper: createWrapper(),
      });

      expect(result.current).toEqual({ enabled: true, teamsAppName: "Hugo" });
    });
  });
});
