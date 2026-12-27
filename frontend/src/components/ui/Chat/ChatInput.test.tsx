import { I18nProvider } from "@lingui/react";
import {
  QueryClient,
  QueryClientProvider,
  skipToken,
} from "@tanstack/react-query";
import {
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { act, createRef, useCallback, useMemo, useRef, useState } from "react";
import { userEvent } from "storybook/test";
import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";

import { ThemeProvider } from "@/components/providers/ThemeProvider";
import { useTeamsTranscriptContextItems } from "@/components/ui/Teams/useTeamsTranscriptContextItems";
import { componentRegistry } from "@/config/componentRegistry";
import {
  dropChange,
  noteChangeSending,
  noteChangeSent,
  useApprovalChanges,
} from "@/hooks/audio/approvalChanges";
import { useApprovalListening } from "@/hooks/audio/approvalListening";
import { useApprovalSpeech } from "@/hooks/audio/approvalSpeech";
import { dictatedTurnFor } from "@/hooks/audio/dictatedTurns";
import { playbackContext } from "@/hooks/audio/pcmPlayback";
import {
  closeShellVoiceAudio,
  ShellVoiceAudio,
  shellVoiceAudio,
} from "@/hooks/audio/shellVoiceAudio";
import {
  beginSpeechResponse,
  noteApprovedAction,
  noteToolCall,
  unlockSpeechPlayback,
  playSpeechChunk,
  useSpeechPlayback,
} from "@/hooks/audio/speechPlayback";
import { waitLinesSounding } from "@/hooks/audio/waitLines";
import { useComposeSessionStore } from "@/hooks/chat/store/composeSessionStore";
import { useConfirmationRegistryStore } from "@/hooks/chat/store/confirmationRegistryStore";
import { useMessageQueueStore } from "@/hooks/chat/store/messageQueueStore";
import { UploadTooLargeError } from "@/hooks/files/errors";
import { useFileUploadStore } from "@/hooks/files/useFileUploadStore";
import { readTeamsTranscriptIndex } from "@/hooks/teams/useTeamsTranscriptIndex";
import { useVirtualKeyboardViewport } from "@/hooks/ui/useVirtualKeyboardViewport";
import { ADD_MENU_FIXTURES } from "@/lib/shell/menus/__fixtures__/addMenu.fixtures";
import { describeAddMenu } from "@/lib/shell/menus/describeAddMenu";
import { startHolds } from "@/lib/startHolds";
import { expectStartReport, markStartOver } from "@/lib/startPhase";
import { messages as enMessages } from "@/locales/en/messages.json";
import {
  emitHostShellEvent,
  installHostShell,
  removeHostShell,
  shellAnswers,
} from "@/test/hostShellStub";
import {
  clipboardCases,
  describeClipboardUpload,
  readClipboardEvent,
} from "@/test/officeClipboard";
import { setPageVisibility } from "@/test/pageVisibility";
import {
  teamsIndex,
  teamsMessage,
  teamsSection,
  teamsTranscriptFile,
} from "@/test/teamsTranscriptFixtures";

import { ChatInput, type ComposerSizeLimit } from "./ChatInput";
import { buildAssistantMentionSection } from "./assistantMentionSection";
import { useStagedAttachmentRow } from "../FileUpload/stagedAttachmentRow";
import { useToastStore } from "../Toast/toastStore";

import type {
  ChatInputAddMenuActions,
  ChatInputAddMenuData,
} from "./ChatInputAddControls";
import type { AddMenuActionItem, AddMenuSection } from "./ChatInputAddMenu";
import type { ChatInputControlsHandle } from "./ChatInputControlsContext";
import type {
  ComposerContextChipFaceProps,
  ComposerContextItem,
  ComposerMode,
} from "./ComposerContext/types";
import type { ChatInputAttachmentPreviewProps } from "@/components/ui/FileUpload/FileAttachmentsPreview";
import type { TeamsTranscriptContextEntry } from "@/components/ui/Teams/useTeamsTranscriptContextItems";
import type { FileUploadItem } from "@/lib/generated/v1betaApi/v1betaApiSchemas";
import type { ChatContextValue } from "@/providers/ChatProvider";
import type { I18n, Messages } from "@lingui/core";
import type {
  ButtonHTMLAttributes,
  ComponentProps,
  FormEvent,
  ReactElement,
  HTMLAttributes,
  ReactNode,
  Ref,
} from "react";

const mockUseChatContext = vi.fn();
const mockUseBudgetStatus = vi.fn();
const mockUseChatCompaction = vi.fn();
const mockUseUploadFeature = vi.fn();
const mockUseChatInputFeature = vi.fn();
const mockUseAudioTranscriptionFeature = vi.fn();
const mockUseAudioDictationFeature = vi.fn();
const mockUseAudioConversationalFeature = vi.fn();
const mockUseAssistantsFeature = vi.fn();
const mockUseUserPreferencesFeature = vi.fn();
const mockUseListAssistants = vi.fn();
const mockUseAssistantHubConfig = vi.fn();
const mockUseListAssistantHubAssistants = vi.fn();
const mockUseFrequentAssistants = vi.fn();
const mockUseListMcpServers = vi.fn();
const mockUseGetAssistant = vi.fn();
const mockUseChatDetail = vi.fn();
const mockUseUpdateChat = vi.fn();
const mockUseOptionalTranslation = vi.fn();
const mockUseActiveModelSelection = vi.fn();
const mockUseTokenManagement = vi.fn();
const mockUseChatInputHandlers = vi.fn();
const mockUseFacets = vi.fn();
const mockUseCreateChat = vi.fn();
const mockFetchGetFile = vi.fn();
const mockModelSelector = vi.fn();
const mockFacetSelector = vi.fn();
const mockFileUploadControl = vi.fn();
const mockUseAudioDictationRecorder = vi.fn();
const mockUseAudioTranscriptionRecorder = vi.fn();
const mockUseIsMobile = vi.fn();
const mockUseIsNarrowTouchScreen = vi.fn();
const mockUseIsTouchPointer = vi.fn();
const mockChatInputAddControls = vi.fn();

// The wait lines sounding at a moment; none unless a test says otherwise.
vi.mock("@/hooks/audio/waitLines", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/audio/waitLines")>()),
  waitLinesSounding: vi.fn(() => []),
}));

vi.mock("@/providers/ChatProvider", async () =>
  (await import("@/test/chatProviderMock")).createChatProviderMock(() =>
    mockUseChatContext(),
  ),
);

vi.mock("@/providers/FeatureConfigProvider", () => ({
  useUploadFeature: () => mockUseUploadFeature(),
  useChatInputFeature: () => mockUseChatInputFeature(),
  useAudioTranscriptionFeature: () => mockUseAudioTranscriptionFeature(),
  useAudioDictationFeature: () => mockUseAudioDictationFeature(),
  useAudioConversationalFeature: () => mockUseAudioConversationalFeature(),
  useAssistantsFeature: () => mockUseAssistantsFeature(),
  useUserPreferencesFeature: () => mockUseUserPreferencesFeature(),
  useErrorReportFeature: () => ({
    showVerboseAssistantErrors: false,
    showCopyErrorReport: false,
    errorReportTemplate: "",
    environment: "test",
    platform: "web",
  }),
}));

vi.mock("@/hooks/i18n", () => ({
  useOptionalTranslation: (id: string) => mockUseOptionalTranslation(id),
  getOptionalTranslation: () => undefined,
}));

vi.mock("@/hooks/chat", () => ({
  useTokenManagement: () => mockUseTokenManagement(),
  useActiveModelSelection: () => mockUseActiveModelSelection(),
}));

vi.mock("@/hooks/ui", () => ({
  useChatInputHandlers: (...args: unknown[]) =>
    mockUseChatInputHandlers(...args),
}));

// A recording that is dropped goes through `cancelDictation`; mocks that give
// only `toggleDictation` see it there, so "the microphone closes" still counts.
// Mocks measure nothing about a recording.
vi.mock("@/hooks/audio/useAudioDictationRecorder", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@/hooks/audio/useAudioDictationRecorder")
  >()),
  useAudioDictationRecorder: (...args: unknown[]) => {
    const recorder = mockUseAudioDictationRecorder(...args) as {
      toggleDictation?: () => void;
      cancelDictation?: () => void;
      readRecordingSignals?: () => null;
    } | null;
    return (
      recorder && {
        ...recorder,
        cancelDictation: recorder.cancelDictation ?? recorder.toggleDictation,
        readRecordingSignals: recorder.readRecordingSignals ?? (() => null),
      }
    );
  },
}));

const mockFetchReplySpeechStyle = vi.fn((..._args: unknown[]) =>
  Promise.reject(new Error("no reply speech style in tests")),
);
const mockHeardApprovalWords = vi.fn();
vi.mock("@/hooks/audio/approvalListening", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/audio/approvalListening")>()),
  heardApprovalWords: (...args: unknown[]) => mockHeardApprovalWords(...args),
}));

vi.mock("@/hooks/audio/useAudioTranscriptionRecorder", () => ({
  useAudioTranscriptionRecorder: (...args: unknown[]) =>
    mockUseAudioTranscriptionRecorder(...args),
}));

vi.mock("@/hooks/chat/useChatCompaction", () => ({
  useChatCompaction: () => mockUseChatCompaction(),
}));

vi.mock("@/lib/generated/v1betaApi/v1betaApiComponents", () => ({
  fetchWaitLines: () => Promise.reject(new Error("no wait lines in tests")),
  fetchReplySpeechStyle: (...args: unknown[]) =>
    mockFetchReplySpeechStyle(...args),
  fetchApprovalSpeechStyle: () =>
    Promise.reject(new Error("no approval speech style in tests")),
  fetchGetFile: (...args: unknown[]) => mockFetchGetFile(...args),
  useCreateChat: (...args: unknown[]) => mockUseCreateChat(...args),
  useFacets: (...args: unknown[]) => mockUseFacets(...args),
  useListAssistants: (...args: unknown[]) => mockUseListAssistants(...args),
  useAssistantHubConfig: (...args: unknown[]) =>
    mockUseAssistantHubConfig(...args),
  useListAssistantHubAssistants: (...args: unknown[]) =>
    mockUseListAssistantHubAssistants(...args),
  useFrequentAssistants: (...args: unknown[]) =>
    mockUseFrequentAssistants(...args),
  useListMcpServers: (...args: unknown[]) => mockUseListMcpServers(...args),
  useGetAssistant: (...args: unknown[]) => mockUseGetAssistant(...args),
  useChatDetail: (...args: unknown[]) => mockUseChatDetail(...args),
  useUpdateChat: (...args: unknown[]) => mockUseUpdateChat(...args),
  chatDetailQuery: (variables: { pathParams: { chatId: string } }) => ({
    queryKey: ["me", "chats", variables.pathParams.chatId],
  }),
  recentChatsQuery: () => ({ queryKey: ["me", "recent_chats"] }),
}));

// Staged recordings are checked on the real tiles; everything else counts files.
const stagedPreview = vi.hoisted(() => ({ real: false }));

vi.mock("@/components/ui/FileUpload", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/components/ui/FileUpload")>();
  const { ThemeProvider: Themed } = await import(
    "@/components/providers/ThemeProvider"
  );
  const Real = actual.FileAttachmentsPreview;
  return {
    FileAttachmentsPreview: (props: Parameters<typeof Real>[0]) =>
      stagedPreview.real ? (
        <Themed
          enableCustomTheme={false}
          initialThemeMode="light"
          persistThemeMode={false}
        >
          <Real {...props} />
        </Themed>
      ) : (
        <CountingPreview {...props} />
      ),
  };
});

function CountingPreview({
  attachedFiles,
  onRemoveFile,
  onRemoveAllFiles,
}: {
  attachedFiles: FileUploadItem[];
  onRemoveFile: (id: string) => void;
  onRemoveAllFiles: () => void;
}) {
  const inRow = useStagedAttachmentRow();
  return (
    <div data-in-row={inRow || undefined}>
      <div data-testid="attachments-preview">{attachedFiles.length}</div>
      {attachedFiles.map((file) => (
        <button
          type="button"
          key={file.id}
          onClick={() => onRemoveFile(file.id)}
          data-testid={`remove-file-${file.id}`}
        >
          remove-file
        </button>
      ))}
      <button
        type="button"
        onClick={onRemoveAllFiles}
        data-testid="remove-all-files"
      >
        remove-all
      </button>
    </div>
  );
}

vi.mock("@/components/ui/FileUpload/FileUploadWithTokenCheck", () => ({
  FileUploadWithTokenCheck: (props: { disabled?: boolean }) => {
    mockFileUploadControl(props);
    return (
      <div
        data-testid="file-upload-control"
        data-disabled={String(Boolean(props.disabled))}
      />
    );
  },
}));

const mockChatInputTokenUsage = vi.fn();
vi.mock("./ChatInputTokenUsage", () => ({
  ChatInputTokenUsage: (props: unknown) => {
    mockChatInputTokenUsage(props);
    return null;
  },
}));

vi.mock("@/hooks/useResponsive", () => ({
  useIsMobile: () => mockUseIsMobile(),
  useIsNarrowTouchScreen: () => mockUseIsNarrowTouchScreen(),
  useIsTouchPointer: () => mockUseIsTouchPointer(),
  // useIsNarrowScreen (the web drawer pushes the page) reads `sm` here.
  useIsBelow: (breakpoint: string) =>
    breakpoint === "sm" ? mockUseIsNarrowTouchScreen() : mockUseIsMobile(),
}));

// The "+" menu's own rendering of the section is covered against the real
// component in ChatInputAddControls.test.tsx; here only the wiring matters.
vi.mock("./ChatInputAddControls", () => ({
  ChatInputAddControls: (props: unknown) => {
    mockChatInputAddControls(props);
    return <div data-testid="chat-input-add-controls" />;
  },
}));

// jsdom computes no theme colours; the app's bar needs two.
vi.mock("@/lib/shell/colors", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/shell/colors")>()),
  themeColor: () => "#1f6feb",
}));

vi.mock("./FacetSelector", () => ({
  FacetSelector: (props: { disabled?: boolean }) => {
    mockFacetSelector(props);
    return (
      <div
        data-testid="facet-selector"
        data-disabled={String(Boolean(props.disabled))}
      />
    );
  },
}));

vi.mock("./ModelSelector", () => ({
  ModelSelector: (props: unknown) => {
    mockModelSelector(props);
    return <div data-testid="model-selector" />;
  },
  ModelSelectorOptionContent: ({
    model,
  }: {
    model: { model_display_name: string };
  }) => <span>{model.model_display_name}</span>,
}));

vi.mock("../Controls/Button", () => ({
  // Mirrors the real button's busy/loading contract: both mark aria-busy and
  // put a ring in the icon slot, but only `loading` disables.
  Button: ({
    children,
    icon,
    loading = false,
    busy = false,
    disabled = false,
    ...props
  }: ButtonHTMLAttributes<HTMLButtonElement> & {
    icon?: ReactNode;
    loading?: boolean;
    busy?: boolean;
  }) => (
    <button
      {...props}
      disabled={loading || disabled}
      aria-busy={loading || busy || undefined}
    >
      {loading || busy ? <span data-ui="spinner" /> : icon}
      {children}
    </button>
  ),
}));

vi.mock("../Feedback/Alert", () => ({
  Alert: ({
    children,
    dismissible,
    onDismiss,
    geometryVariant: _geometryVariant,
    action,
    ...props
  }: {
    children: ReactNode;
    dismissible?: boolean;
    onDismiss?: () => void;
    geometryVariant?: string;
    action?: ReactNode;
  } & HTMLAttributes<HTMLDivElement>) => (
    <div data-ui="alert" {...props}>
      {children}
      {action}
      {dismissible && onDismiss && (
        <button type="button" aria-label="Dismiss" onClick={onDismiss}>
          dismiss
        </button>
      )}
    </div>
  ),
}));

vi.mock("@/hooks/budget/useBudgetStatus", () => ({
  useBudgetStatus: () => mockUseBudgetStatus(),
}));

// The browser dialog is covered against the real component in its own test;
// here only the wiring (gate + open/close) matters.
vi.mock("./McpToolsBrowserModal", () => ({
  McpToolsBrowserModal: (props: {
    isOpen: boolean;
    servers: { id: string }[];
    disabledToolPatterns?: string[];
    disabledServerIds?: string[];
    toolSwitchesLocked?: boolean;
    serverSwitchesLocked?: boolean;
    writeToolsEnabled?: boolean;
    pausesHostActions?: boolean;
    onToggleTool?: (serverId: string, toolName: string) => void;
    onToggleServer?: (serverId: string) => void;
    onToggleWriteTools?: () => void;
  }) => (
    <div
      data-testid="mcp-tools-browser-modal"
      data-open={String(props.isOpen)}
      data-server-ids={props.servers.map((server) => server.id).join(",")}
      data-disabled-tools={(props.disabledToolPatterns ?? []).join(",")}
      data-disabled-servers={(props.disabledServerIds ?? []).join(",")}
      data-switches-locked={String(props.toolSwitchesLocked ?? false)}
      data-server-switches-locked={String(props.serverSwitchesLocked ?? false)}
      data-write-enabled={String(props.writeToolsEnabled ?? true)}
      data-pauses-host-actions={String(props.pausesHostActions ?? false)}
    >
      {/* Stand in for one tool row's switch, the linear row's switch and the
          footer's write switch, so the wiring can be flipped. */}
      <button
        type="button"
        data-testid="mcp-tools-browser-tool-probe"
        onClick={() => props.onToggleTool?.("linear", "create_issue")}
      />
      <button
        type="button"
        data-testid="mcp-tools-browser-server-probe"
        onClick={() => props.onToggleServer?.("linear")}
      />
      <button
        type="button"
        data-testid="mcp-tools-browser-write-probe"
        onClick={() => props.onToggleWriteTools?.()}
      />
    </div>
  ),
}));

vi.mock("../icons", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../icons")>()),
  ArrowUpIcon: () => <span>send</span>,
  CloseIcon: () => <span>close</span>,
  EditIcon: () => <span>edit</span>,
  LoadingIcon: (props: HTMLAttributes<HTMLSpanElement>) => (
    <span {...props}>loading</span>
  ),
  StopIcon: () => <span>stop</span>,
  VoiceIcon: () => <span>record</span>,
}));

describe("ChatInput", () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    mockUseBudgetStatus.mockReturnValue({ data: undefined });
    stagedPreview.real = false;
    mockUseChatCompaction.mockReturnValue({
      available: false,
      isPending: false,
      compact: vi.fn(),
      error: null,
    });
    componentRegistry.ChatInputAttachmentPreview = null;
    componentRegistry.ChatTopLeftAccessory = null;
    vi.stubGlobal("localStorage", {
      getItem: vi.fn(() => null),
      setItem: vi.fn(),
      removeItem: vi.fn(),
      clear: vi.fn(),
    });
    useToastStore.setState({ toasts: [] });
    useComposeSessionStore.setState({
      sessionIdByChatKey: {},
      draftsBySessionId: {},
    });

    const { i18n } = await import("@lingui/core");
    i18n.load("en", enMessages as unknown as Messages);
    i18n.activate("en");

    mockUseChatContext.mockReturnValue({
      isPendingResponse: false,
      isMessagingLoading: false,
      isUploading: false,
      cancelMessage: vi.fn(),
    });

    mockUseIsMobile.mockReturnValue(false);
    mockUseIsNarrowTouchScreen.mockReturnValue(false);
    mockUseIsTouchPointer.mockReturnValue(false);
    mockUseUploadFeature.mockReturnValue({ enabled: false });
    mockUseAssistantsFeature.mockReturnValue({
      enabled: false,
      delegationEnabled: false,
    });
    mockUseListAssistants.mockReturnValue({ data: undefined });
    mockUseAssistantHubConfig.mockReturnValue({ data: { enabled: false } });
    mockUseListAssistantHubAssistants.mockReturnValue({ data: undefined });
    mockUseFrequentAssistants.mockReturnValue({ data: undefined });
    mockUseUserPreferencesFeature.mockReturnValue({
      mcpServersTabEnabled: false,
    });
    mockUseListMcpServers.mockReturnValue({ data: undefined });
    mockUseGetAssistant.mockReturnValue({ data: undefined, isPending: false });
    mockUseChatDetail.mockReturnValue({ data: undefined });
    mockUseUpdateChat.mockReturnValue({
      mutateAsync: vi.fn().mockResolvedValue({}),
      isPending: false,
    });
    mockUseAudioTranscriptionFeature.mockReturnValue({ enabled: false });
    mockUseAudioDictationFeature.mockReturnValue({ enabled: false });
    mockUseAudioConversationalFeature.mockReturnValue({ enabled: false });
    mockUseChatInputFeature.mockReturnValue({
      autofocus: false,
      showUsageAdvisory: true,
    });
    mockUseOptionalTranslation.mockReturnValue(null);
    mockUseActiveModelSelection.mockReturnValue({
      availableModels: [],
      selectedModel: null,
      setSelectedModel: vi.fn(),
      isSelectionReady: true,
    });
    mockUseTokenManagement.mockReturnValue({
      isAnyTokenLimitExceeded: false,
      handleMessageTokenLimitExceeded: vi.fn(),
      handleFileTokenLimitExceeded: vi.fn(),
      resetTokenLimits: vi.fn(),
      resetTokenLimitsOnFileRemoval: vi.fn(),
    });
    mockUseChatInputHandlers.mockReturnValue({
      attachedFiles: [],
      fileError: null,
      setFileError: vi.fn(),
      handleFilesUploaded: vi.fn(),
      handleRemoveFile: vi.fn(),
      handleRemoveAllFiles: vi.fn(),
      setAttachedFiles: vi.fn(),
      createSubmitHandler: () => (event: FormEvent) => event.preventDefault(),
    });
    mockUseFacets.mockReturnValue({
      data: { facets: [], global_facet_settings: undefined },
      error: null,
    });
    mockUseCreateChat.mockReturnValue({
      mutateAsync: vi.fn().mockResolvedValue({ chat_id: "silent-chat-id" }),
    });
    mockFetchGetFile.mockRejectedValue(new Error("fetchGetFile not mocked"));
    mockUseAudioDictationRecorder.mockReturnValue({
      isDictating: false,
      isDictationStarting: false,
      isDictationCompleting: false,
      dictationError: null,
      setDictationError: vi.fn(),
      dictationBars: [2, 2, 2, 2, 2],
      toggleDictation: vi.fn(),
    });
    mockUseAudioTranscriptionRecorder.mockReturnValue({
      isRecording: false,
      isRecordingUpload: false,
      recordedDurationsMs: {},
      recordingError: null,
      setRecordingError: vi.fn(),
      recordingBars: [2, 2, 2, 2, 2],
      retryingAudioFileId: null,
      retryAudioTranscription: vi.fn(),
      removeRecordedAudioFile: vi.fn(),
      clearRecordedAudioFiles: vi.fn(),
      hasRecordedAudioFile: () => false,
      toggleAudioRecording: vi.fn(),
    });
  });

  it.each([false, true])(
    "restores composer focus when dismissing the budget warning in audio mode %s",
    async (audioMode) => {
      stagedPreview.real = true;
      mockUseBudgetStatus.mockReturnValue({
        data: {
          enabled: true,
          current_spending: 75,
          budget_limit: 100,
          warn_threshold: 0.7,
          budget_currency: "USD",
        },
        isSuccess: true,
        fetchStatus: "idle",
      });
      mockUseAudioDictationFeature.mockReturnValue({ enabled: audioMode });
      mockUseAudioConversationalFeature.mockReturnValue({ enabled: audioMode });
      const queryClient = new QueryClient({
        defaultOptions: { queries: { retry: false } },
      });
      const { i18n } = await import("@lingui/core");
      render(
        <QueryClientProvider client={queryClient}>
          <I18nProvider i18n={i18n}>
            <ChatInput
              onSendMessage={vi.fn()}
              controlledIsAudioMode={audioMode}
              onControlledIsAudioModeChange={vi.fn()}
            />
          </I18nProvider>
        </QueryClientProvider>,
      );

      const dismiss = screen.getByRole("button", { name: "Dismiss" });
      dismiss.focus();
      fireEvent.click(dismiss);

      expect(dismiss).not.toBeInTheDocument();
      // In audio mode the first of its controls: the conversation's mute.
      const target = audioMode
        ? screen.getByRole("button", { name: "Mute" })
        : screen.getByPlaceholderText("Type a message...");
      expect(target).toHaveFocus();
    },
  );

  it("holds a covering app's start until the models and the tools are in", async () => {
    expectStartReport();
    const selection = {
      availableModels: [],
      selectedModel: null,
      setSelectedModel: vi.fn(),
      isSelectionReady: false,
    };
    mockUseActiveModelSelection.mockReturnValue({
      ...selection,
      isModelsLoading: true,
    });
    mockUseFacets.mockReturnValue({ data: undefined, isLoading: true });
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const { i18n } = await import("@lingui/core");
    const ui = () => (
      <QueryClientProvider client={queryClient}>
        <I18nProvider i18n={i18n}>
          <ChatInput onSendMessage={vi.fn()} />
        </I18nProvider>
      </QueryClientProvider>
    );
    const view = render(ui());
    expect(startHolds().sort()).toEqual(["facets", "models"]);

    mockUseActiveModelSelection.mockReturnValue({
      ...selection,
      isModelsLoading: false,
    });
    view.rerender(ui());
    expect(startHolds()).toEqual(["facets"]);

    // A failed load holds nothing: its error shows.
    mockUseFacets.mockReturnValue({
      data: undefined,
      error: new Error("down"),
      isLoading: false,
    });
    view.rerender(ui());
    expect(startHolds()).toEqual([]);
  });

  describe("a send waits for the models and the tools", () => {
    const heldNotice = () =>
      screen.queryByText(
        "Your message goes as soon as the models and tools are in.",
      );
    const model = { chat_provider_id: "model-a", model_display_name: "A" };
    const loadedModels = {
      availableModels: [model],
      selectedModel: model,
      setSelectedModel: vi.fn(),
      isSelectionReady: true,
      isModelsLoading: false,
      isModelsLoaded: true,
      modelsError: null,
      refetchModels: vi.fn(),
    };
    const loadingModels = {
      ...loadedModels,
      availableModels: [],
      selectedModel: null,
      isSelectionReady: false,
      isModelsLoading: true,
      isModelsLoaded: false,
    };
    const loadedFacets = {
      data: { facets: [], global_facet_settings: undefined },
      error: null,
      isLoading: false,
      refetch: vi.fn(),
    };
    const loadingFacets = {
      ...loadedFacets,
      data: undefined,
      isLoading: true,
    };

    const renderComposer = async (
      initialProps: Partial<ComponentProps<typeof ChatInput>> = {},
    ) => {
      let props = initialProps;
      // A submit that goes unless the composer says it is busy or disabled.
      mockUseChatInputHandlers.mockReturnValue({
        attachedFiles: [],
        fileError: null,
        setFileError: vi.fn(),
        handleFilesUploaded: vi.fn(),
        handleRemoveFile: vi.fn(),
        handleRemoveAllFiles: vi.fn(),
        setAttachedFiles: vi.fn(),
        createSubmitHandler:
          (
            message: string,
            _files: unknown,
            send: (text: string) => void,
            busy: boolean,
            disabled: boolean,
            clear: () => void,
          ) =>
          (event: FormEvent) => {
            event.preventDefault();
            if (busy || disabled) return;
            send(message.trim());
            clear();
          },
      });
      const onSendMessage = vi.fn();
      const queryClient = new QueryClient({
        defaultOptions: { queries: { retry: false } },
      });
      const { i18n } = await import("@lingui/core");
      const ui = () => (
        <QueryClientProvider client={queryClient}>
          <I18nProvider i18n={i18n}>
            <ChatInput onSendMessage={onSendMessage} {...props} />
          </I18nProvider>
        </QueryClientProvider>
      );
      const view = render(ui());
      const field = screen.getByPlaceholderText("Type a message...");
      fireEvent.change(field, { target: { value: "Hello" } });
      return {
        ...view,
        field,
        onSendMessage,
        rerender: (
          nextProps: Partial<ComponentProps<typeof ChatInput>> = props,
        ) => {
          props = nextProps;
          view.rerender(ui());
        },
        send: () => fireEvent.submit(field.closest("form")!),
        sendButton: () => screen.getByTestId("chat-input-send-message"),
      };
    };

    it("holds a send made while they load and sends it with them once in", async () => {
      mockUseActiveModelSelection.mockReturnValue(loadingModels);
      mockUseFacets.mockReturnValue(loadingFacets);
      const composer = await renderComposer();

      // Send is offered at once; pressed early, it is held, not dropped.
      expect(composer.sendButton()).toBeEnabled();
      composer.send();
      expect(composer.onSendMessage).not.toHaveBeenCalled();
      expect(composer.field).toHaveValue("Hello");
      expect(heldNotice()).toBeInTheDocument();

      // The models alone are not enough: the tools would go as none.
      mockUseActiveModelSelection.mockReturnValue(loadedModels);
      composer.rerender();
      expect(composer.onSendMessage).not.toHaveBeenCalled();

      mockUseFacets.mockReturnValue(loadedFacets);
      composer.rerender();
      await waitFor(() =>
        expect(composer.onSendMessage).toHaveBeenCalledWith(
          "Hello",
          undefined,
          "model-a",
          [],
          [],
        ),
      );
      expect(composer.onSendMessage).toHaveBeenCalledTimes(1);
      expect(heldNotice()).not.toBeInTheDocument();
    });

    it("sends a held draft as it reads when they come in", async () => {
      mockUseActiveModelSelection.mockReturnValue(loadingModels);
      mockUseFacets.mockReturnValue(loadingFacets);
      const composer = await renderComposer();
      composer.send();
      fireEvent.change(composer.field, { target: { value: "Hello there" } });

      mockUseActiveModelSelection.mockReturnValue(loadedModels);
      mockUseFacets.mockReturnValue(loadedFacets);
      composer.rerender();
      await waitFor(() =>
        expect(composer.onSendMessage).toHaveBeenCalledWith(
          "Hello there",
          undefined,
          "model-a",
          [],
          [],
        ),
      );
    });

    it("ends a held send when the composer is emptied", async () => {
      mockUseActiveModelSelection.mockReturnValue(loadingModels);
      mockUseFacets.mockReturnValue(loadingFacets);
      const composer = await renderComposer();
      composer.send();
      expect(heldNotice()).toBeInTheDocument();

      fireEvent.change(composer.field, { target: { value: "" } });
      expect(heldNotice()).not.toBeInTheDocument();
      fireEvent.change(composer.field, { target: { value: "Later" } });

      mockUseActiveModelSelection.mockReturnValue(loadedModels);
      mockUseFacets.mockReturnValue(loadedFacets);
      composer.rerender();
      await act(async () => {});
      expect(composer.onSendMessage).not.toHaveBeenCalled();
      expect(composer.field).toHaveValue("Later");
    });

    it("ends a held send with a switch to another chat, sending nothing on return", async () => {
      mockUseActiveModelSelection.mockReturnValue(loadingModels);
      mockUseFacets.mockReturnValue(loadingFacets);
      const composer = await renderComposer({ chatId: "held-chat-a" });
      composer.send();
      expect(heldNotice()).toBeInTheDocument();

      composer.rerender({ chatId: "held-chat-b" });
      await waitFor(() => expect(composer.field).toHaveValue(""));
      expect(heldNotice()).not.toBeInTheDocument();
      fireEvent.change(composer.field, { target: { value: "B's draft" } });

      mockUseActiveModelSelection.mockReturnValue(loadedModels);
      mockUseFacets.mockReturnValue(loadedFacets);
      composer.rerender();
      await act(async () => {});

      composer.rerender({ chatId: "held-chat-a" });
      await waitFor(() => expect(composer.field).toHaveValue("Hello"));
      await act(async () => {});
      expect(composer.onSendMessage).not.toHaveBeenCalled();
      expect(composer.field).toHaveValue("Hello");
      expect(heldNotice()).not.toBeInTheDocument();

      composer.rerender({ chatId: "held-chat-b" });
      await waitFor(() => expect(composer.field).toHaveValue("B's draft"));
      expect(composer.onSendMessage).not.toHaveBeenCalled();
    });

    it("keeps a held send while the composer is disabled, and sends it once free", async () => {
      mockUseActiveModelSelection.mockReturnValue(loadingModels);
      mockUseFacets.mockReturnValue(loadingFacets);
      const composer = await renderComposer();
      composer.send();

      // The add-in raises `disabled` while it stages an email.
      composer.rerender({ disabled: true });
      mockUseActiveModelSelection.mockReturnValue(loadedModels);
      mockUseFacets.mockReturnValue(loadedFacets);
      composer.rerender();
      await act(async () => {});
      expect(composer.onSendMessage).not.toHaveBeenCalled();
      expect(composer.field).toHaveValue("Hello");
      expect(heldNotice()).toBeInTheDocument();

      composer.rerender({ disabled: false });
      await waitFor(() =>
        expect(composer.onSendMessage).toHaveBeenCalledWith(
          "Hello",
          undefined,
          "model-a",
          [],
          [],
        ),
      );
      expect(composer.onSendMessage).toHaveBeenCalledTimes(1);
      expect(heldNotice()).not.toBeInTheDocument();
    });

    it("keeps a held send while a file uploads, and sends it once done", async () => {
      mockUseActiveModelSelection.mockReturnValue(loadingModels);
      mockUseFacets.mockReturnValue(loadingFacets);
      const composer = await renderComposer();
      composer.send();

      mockUseChatContext.mockReturnValue({
        isPendingResponse: false,
        isMessagingLoading: false,
        isUploading: true,
        cancelMessage: vi.fn(),
      });
      mockUseActiveModelSelection.mockReturnValue(loadedModels);
      mockUseFacets.mockReturnValue(loadedFacets);
      composer.rerender();
      await act(async () => {});
      expect(composer.onSendMessage).not.toHaveBeenCalled();
      expect(heldNotice()).toBeInTheDocument();

      mockUseChatContext.mockReturnValue({
        isPendingResponse: false,
        isMessagingLoading: false,
        isUploading: false,
        cancelMessage: vi.fn(),
      });
      composer.rerender();
      await waitFor(() =>
        expect(composer.onSendMessage).toHaveBeenCalledTimes(1),
      );
    });

    it("queues a held send behind a reply that began meanwhile", async () => {
      useMessageQueueStore.setState({ queuedBySessionId: {} });
      onTestFinished(() =>
        useMessageQueueStore.setState({ queuedBySessionId: {} }),
      );
      mockUseActiveModelSelection.mockReturnValue(loadingModels);
      mockUseFacets.mockReturnValue(loadingFacets);
      const composer = await renderComposer({ chatId: "held-chat-reply" });
      composer.send();

      // A reopened chat's running answer reattached.
      mockUseChatContext.mockReturnValue({
        isPendingResponse: true,
        isMessagingLoading: false,
        isUploading: false,
        cancelMessage: vi.fn(),
      });
      mockUseActiveModelSelection.mockReturnValue(loadedModels);
      mockUseFacets.mockReturnValue(loadedFacets);
      composer.rerender();
      await waitFor(() =>
        expect(
          Object.values(useMessageQueueStore.getState().queuedBySessionId),
        ).toEqual([expect.objectContaining({ message: "Hello" })]),
      );
      expect(composer.onSendMessage).not.toHaveBeenCalled();
      expect(composer.field).toHaveValue("");
      expect(heldNotice()).not.toBeInTheDocument();
    });

    it("sends a held send with a default tool that came in last", async () => {
      mockUseActiveModelSelection.mockReturnValue(loadedModels);
      mockUseFacets.mockReturnValue(loadingFacets);
      const composer = await renderComposer();
      composer.send();
      expect(composer.onSendMessage).not.toHaveBeenCalled();

      mockUseFacets.mockReturnValue({
        ...loadedFacets,
        data: {
          facets: [
            { id: "search", display_name: "Search", default_enabled: true },
            { id: "files", display_name: "Files", default_enabled: false },
          ],
          global_facet_settings: undefined,
        },
      });
      composer.rerender();
      await waitFor(() =>
        expect(composer.onSendMessage).toHaveBeenCalledTimes(1),
      );
      expect(composer.onSendMessage).toHaveBeenCalledWith(
        "Hello",
        undefined,
        "model-a",
        ["search"],
        [],
      );
    });

    it("holds for a model to be chosen, not only for the list", async () => {
      const choosing = {
        ...loadedModels,
        selectedModel: null,
        isSelectionReady: false,
      };
      mockUseActiveModelSelection.mockReturnValue(choosing);
      mockUseFacets.mockReturnValue(loadedFacets);
      const composer = await renderComposer();

      composer.send();
      expect(composer.onSendMessage).not.toHaveBeenCalled();
      expect(heldNotice()).toBeInTheDocument();

      mockUseActiveModelSelection.mockReturnValue(loadedModels);
      composer.rerender();
      await waitFor(() =>
        expect(composer.onSendMessage).toHaveBeenCalledWith(
          "Hello",
          undefined,
          "model-a",
          [],
          [],
        ),
      );
    });

    it("sends when the models came as an empty list, as before", async () => {
      mockUseActiveModelSelection.mockReturnValue({
        ...loadedModels,
        availableModels: [],
        selectedModel: null,
        isSelectionReady: false,
      });
      mockUseFacets.mockReturnValue(loadedFacets);
      const composer = await renderComposer();

      expect(composer.sendButton()).toBeEnabled();
    });

    it("shows the models' error with a retry, and a held send goes once they load", async () => {
      const refetchModels = vi.fn();
      mockUseActiveModelSelection.mockReturnValue({
        ...loadingModels,
        isModelsLoading: false,
        modelsError: new Error("down"),
        refetchModels,
      });
      mockUseFacets.mockReturnValue(loadedFacets);
      const composer = await renderComposer();

      expect(
        screen.getByText(
          "Failed to load the models. You can send once they load.",
        ),
      ).toBeInTheDocument();
      composer.send();
      expect(composer.onSendMessage).not.toHaveBeenCalled();
      // Held: the error says the message goes, and offers the retry.
      expect(heldNotice()).not.toBeInTheDocument();
      const alert = screen
        .getByText(
          "Failed to load the models. Your message goes once they load.",
        )
        .closest<HTMLElement>('[data-ui="alert"]')!;
      fireEvent.click(within(alert).getByRole("button", { name: "Retry" }));
      expect(refetchModels).toHaveBeenCalledTimes(1);

      mockUseActiveModelSelection.mockReturnValue(loadedModels);
      composer.rerender();
      await waitFor(() =>
        expect(composer.onSendMessage).toHaveBeenCalledTimes(1),
      );
    });

    it("shows the tools' error with a retry, and a held send goes once they load", async () => {
      const refetch = vi.fn().mockResolvedValue({});
      mockUseActiveModelSelection.mockReturnValue(loadedModels);
      mockUseFacets.mockReturnValue({
        ...loadingFacets,
        isLoading: false,
        error: new Error("down"),
        refetch,
      });
      const composer = await renderComposer();

      expect(
        screen.getByText(
          "Failed to load tools for this workspace. You can send once they load.",
        ),
      ).toBeInTheDocument();
      composer.send();
      expect(composer.onSendMessage).not.toHaveBeenCalled();
      const alert = screen
        .getByText(
          "Failed to load tools for this workspace. Your message goes once they load.",
        )
        .closest<HTMLElement>('[data-ui="alert"]')!;
      fireEvent.click(within(alert).getByRole("button", { name: "Retry" }));
      expect(refetch).toHaveBeenCalledTimes(1);

      mockUseFacets.mockReturnValue(loadedFacets);
      composer.rerender();
      await waitFor(() =>
        expect(composer.onSendMessage).toHaveBeenCalledTimes(1),
      );
    });

    it("still sends with tools that came once when a later refresh failed", async () => {
      mockUseActiveModelSelection.mockReturnValue(loadedModels);
      mockUseFacets.mockReturnValue({
        ...loadedFacets,
        error: new Error("down"),
      });
      const composer = await renderComposer();

      expect(
        screen.getByText("Failed to load tools for this workspace."),
      ).toBeInTheDocument();
      expect(composer.sendButton()).toBeEnabled();
    });
  });

  it("clears the shared upload error when the file error alert is dismissed", async () => {
    const queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    });
    const setFileError = vi.fn();
    const uploadError = new UploadTooLargeError("50 MB");
    mockUseChatInputHandlers.mockReturnValue({
      attachedFiles: [],
      fileError: uploadError.message,
      setFileError,
      handleFilesUploaded: vi.fn(),
      handleRemoveFile: vi.fn(),
      handleRemoveAllFiles: vi.fn(),
      setAttachedFiles: vi.fn(),
      createSubmitHandler: () => (event: FormEvent) => event.preventDefault(),
    });
    useFileUploadStore.getState().setError(uploadError);

    const { i18n } = await import("@lingui/core");
    render(
      <QueryClientProvider client={queryClient}>
        <I18nProvider i18n={i18n}>
          <ChatInput onSendMessage={vi.fn()} uploadError={uploadError} />
        </I18nProvider>
      </QueryClientProvider>,
    );

    expect(screen.getByTestId("file-upload-error")).toBeInTheDocument();

    fireEvent.click(
      within(screen.getByTestId("file-upload-error")).getByRole("button", {
        name: "Dismiss",
      }),
    );

    expect(setFileError).toHaveBeenCalledWith(null);
    expect(useFileUploadStore.getState().error).toBeNull();
  });

  it.each(clipboardCases)(
    "pastes the recorded Office selection %s",
    async (caseId) => {
      const uploadFiles = vi.fn(
        async (files: File[]): Promise<FileUploadItem[]> =>
          files.map((file, index) => ({
            id: `fixture-${index + 1}`,
            filename: file.name,
            download_url: "",
            file_capability: {
              id: "image",
              extensions: [],
              mime_types: [file.type],
              operations: [],
            },
            is_sharepoint_file: false,
            file_contents_unavailable_missing_permissions: false,
          })),
      );
      const { i18n } = await import("@lingui/core");
      render(
        <QueryClientProvider client={new QueryClient()}>
          <I18nProvider i18n={i18n}>
            <ChatInput onSendMessage={vi.fn()} uploadFiles={uploadFiles} />
          </I18nProvider>
        </QueryClientProvider>,
      );
      const field = screen.getByRole<HTMLTextAreaElement>("textbox");
      await act(async () => {
        fireEvent.paste(field, { clipboardData: readClipboardEvent(caseId) });
      });
      const files = uploadFiles.mock.calls.flatMap(([batch]) => batch);
      expect({
        markdown: field.value,
        uploads: await Promise.all(files.map(describeClipboardUpload)),
      }).toMatchSnapshot();
    },
  );

  it("routes pasted images through the preflighted uploadFiles", async () => {
    const queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    });
    mockUseChatInputHandlers.mockReturnValue({
      attachedFiles: [],
      fileError: null,
      setFileError: vi.fn(),
      handleFilesUploaded: vi.fn(),
      handleRemoveFile: vi.fn(),
      handleRemoveAllFiles: vi.fn(),
      setAttachedFiles: vi.fn(),
      createSubmitHandler: () => (event: FormEvent) => event.preventDefault(),
    });

    const uploadFiles = vi.fn(async (files: File[]) => {
      void files;
      return [];
    });
    const pasted = new File([], "screenshot.png", { type: "image/png" });
    Object.defineProperty(pasted, "size", { value: 60 * 1024 * 1024 });

    const { i18n } = await import("@lingui/core");
    render(
      <QueryClientProvider client={queryClient}>
        <I18nProvider i18n={i18n}>
          <ChatInput onSendMessage={vi.fn()} uploadFiles={uploadFiles} />
        </I18nProvider>
      </QueryClientProvider>,
    );

    fireEvent.paste(screen.getByRole("textbox"), {
      clipboardData: {
        types: ["Files"],
        files: [],
        items: [{ kind: "file", type: "image/png", getAsFile: () => pasted }],
        getData: () => "",
      },
    });

    // The size gate lives in the injected uploadFiles, so what matters here is
    // that paste goes through it rather than reaching the API another way.
    expect(uploadFiles).toHaveBeenCalledTimes(1);
    expect(uploadFiles.mock.calls[0][0]).toHaveLength(1);
  });

  it("replaces the selected text and references only successful pasted uploads", async () => {
    const setFileError = vi.fn();
    const handleFilesUploaded = vi.fn();
    mockUseChatInputHandlers.mockReturnValue({
      attachedFiles: [],
      fileError: null,
      setFileError,
      handleFilesUploaded,
      handleRemoveFile: vi.fn(),
      handleRemoveAllFiles: vi.fn(),
      setAttachedFiles: vi.fn(),
      createSubmitHandler: () => (event: FormEvent) => event.preventDefault(),
    });
    const uploaded = {
      id: "pasted-1",
      filename: "image2.png",
    } as FileUploadItem;
    const uploadFiles = vi.fn().mockResolvedValue([uploaded]);
    const { i18n } = await import("@lingui/core");
    render(
      <QueryClientProvider client={new QueryClient()}>
        <I18nProvider i18n={i18n}>
          <ChatInput onSendMessage={vi.fn()} uploadFiles={uploadFiles} />
        </I18nProvider>
      </QueryClientProvider>,
    );
    const field = screen.getByRole<HTMLTextAreaElement>("textbox");
    fireEvent.change(field, { target: { value: "A selected Z" } });
    field.setSelectionRange(2, 10);
    fireEvent.paste(field, {
      clipboardData: {
        types: ["text/html"],
        files: [],
        items: [],
        getData: (type: string) =>
          type === "text/html"
            ? '<p class=MsoNormal>First <img alt="one" src="data:image/png;base64,AQ=="> then <img alt="two" src="data:image/png;base64,Ag=="></p>'
            : "",
      },
    });
    await waitFor(() =>
      expect(field.value).toBe(
        "A First one then ![two](erato-file://pasted-1) Z",
      ),
    );
    expect(uploadFiles).toHaveBeenCalledTimes(1);
    expect(handleFilesUploaded).toHaveBeenCalledWith([uploaded]);
    expect(setFileError).toHaveBeenCalledWith(
      "Some pasted attachments could not be added.",
    );
    expect(field.selectionStart).toBe(field.value.length - 2);
  });

  it("re-focuses the chat textarea when a response finishes streaming", async () => {
    const queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    });
    const onSendMessage = vi.fn();

    const { i18n } = await import("@lingui/core");
    const { rerender } = render(
      <QueryClientProvider client={queryClient}>
        <I18nProvider i18n={i18n}>
          <ChatInput onSendMessage={onSendMessage} />
        </I18nProvider>
      </QueryClientProvider>,
    );

    const textarea = screen.getByPlaceholderText("Type a message...");

    mockUseChatContext.mockReturnValue({
      isPendingResponse: true,
      isMessagingLoading: false,
      isUploading: false,
      cancelMessage: vi.fn(),
    });
    rerender(
      <QueryClientProvider client={queryClient}>
        <I18nProvider i18n={i18n}>
          <ChatInput onSendMessage={onSendMessage} />
        </I18nProvider>
      </QueryClientProvider>,
    );

    // Whatever held focus during the turn went away, leaving it on the body.
    await act(async () => {
      textarea.focus();
      textarea.blur();
    });
    expect(document.activeElement).toBe(document.body);

    mockUseChatContext.mockReturnValue({
      isPendingResponse: false,
      isMessagingLoading: false,
      isUploading: false,
      cancelMessage: vi.fn(),
    });
    rerender(
      <QueryClientProvider client={queryClient}>
        <I18nProvider i18n={i18n}>
          <ChatInput onSendMessage={onSendMessage} />
        </I18nProvider>
      </QueryClientProvider>,
    );

    await act(async () => {
      await new Promise((resolve) =>
        requestAnimationFrame(() => resolve(undefined)),
      );
    });

    expect(textarea).toHaveFocus();
  });

  it("keeps the composer interactive while a response is generating (only send is blocked)", async () => {
    const queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    });

    mockUseUploadFeature.mockReturnValue({ enabled: true });
    mockUseFacets.mockReturnValue({
      data: {
        facets: [{ id: "facet-1", name: "Tool", default_enabled: false }],
        global_facet_settings: undefined,
      },
      error: null,
    });
    mockUseChatContext.mockReturnValue({
      isPendingResponse: true,
      isMessagingLoading: false,
      isUploading: false,
      cancelMessage: vi.fn(),
    });

    const { i18n } = await import("@lingui/core");
    render(
      <QueryClientProvider client={queryClient}>
        <I18nProvider i18n={i18n}>
          <ChatInput onSendMessage={vi.fn()} handleFileAttachments={vi.fn()} />
        </I18nProvider>
      </QueryClientProvider>,
    );

    expect(screen.getByPlaceholderText("Type a message...")).not.toBeDisabled();
    expect(screen.getByTestId("file-upload-control")).toHaveAttribute(
      "data-disabled",
      "false",
    );
    expect(screen.getByTestId("facet-selector")).toHaveAttribute(
      "data-disabled",
      "false",
    );

    expect(
      screen.getByTestId("chat-input-stop-generation"),
    ).toBeInTheDocument();
    expect(
      screen.queryByTestId("chat-input-send-message"),
    ).not.toBeInTheDocument();
  });

  it("does not submit on Enter while a response is generating", async () => {
    const queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    });
    const onSendMessage = vi.fn();

    // Mirrors the real createSubmitHandler guard, wrapped in a spy so the test
    // also pins ChatInput's wiring: it must feed the generation state into the
    // handler's lock argument rather than relying on the mock's own guard.
    const createSubmitHandler = vi.fn(
      (
        message: string,
        _attachedFiles: FileUploadItem[],
        innerOnSend: (message: string, inputFileIds?: string[]) => void,
        isLoading: boolean,
        disabled: boolean,
      ) =>
        (event: FormEvent) => {
          event.preventDefault();
          if (isLoading || disabled) return;
          const trimmed = message.trim();
          if (trimmed) innerOnSend(trimmed);
        },
    );

    mockUseChatInputHandlers.mockReturnValue({
      attachedFiles: [],
      fileError: null,
      setFileError: vi.fn(),
      handleFilesUploaded: vi.fn(),
      handleRemoveFile: vi.fn(),
      handleRemoveAllFiles: vi.fn(),
      setAttachedFiles: vi.fn(),
      createSubmitHandler,
    });
    mockUseChatContext.mockReturnValue({
      isPendingResponse: true,
      isMessagingLoading: false,
      isUploading: false,
      cancelMessage: vi.fn(),
    });

    const { i18n } = await import("@lingui/core");
    render(
      <QueryClientProvider client={queryClient}>
        <I18nProvider i18n={i18n}>
          <ChatInput onSendMessage={onSendMessage} />
        </I18nProvider>
      </QueryClientProvider>,
    );

    const textarea = screen.getByPlaceholderText("Type a message...");
    fireEvent.change(textarea, { target: { value: "next message" } });
    fireEvent.keyDown(textarea, { key: "Enter", shiftKey: false });

    expect(createSubmitHandler.mock.calls.at(-1)?.[3]).toBe(true);
    expect(onSendMessage).not.toHaveBeenCalled();
  });

  it("manual compaction preserves the draft and blocks submission while pending", async () => {
    const compact = vi.fn();
    mockUseChatCompaction.mockReturnValue({
      available: true,
      isPending: false,
      compact,
      error: null,
    });
    const queryClient = new QueryClient();
    const { i18n } = await import("@lingui/core");
    const onSendMessage = vi.fn();
    const element = () => (
      <QueryClientProvider client={queryClient}>
        <I18nProvider i18n={i18n}>
          <ChatInput
            chatId="chat-1"
            previousMessageId="tip-1"
            onSendMessage={onSendMessage}
          />
        </I18nProvider>
      </QueryClientProvider>
    );
    const { rerender } = render(element());
    const textarea = screen.getByPlaceholderText("Type a message...");
    fireEvent.change(textarea, { target: { value: "unsent draft" } });
    fireEvent.click(
      screen.getByRole("button", { name: "Compact chat history" }),
    );
    expect(compact).toHaveBeenCalledOnce();
    expect(textarea).toHaveValue("unsent draft");
    mockUseChatCompaction.mockReturnValue({
      available: true,
      isPending: true,
      compact,
      error: null,
    });
    rerender(element());
    expect(textarea).toBeDisabled();
    expect(textarea).toHaveValue("unsent draft");
    fireEvent.keyDown(textarea, { key: "Enter", shiftKey: false });
    expect(onSendMessage).not.toHaveBeenCalled();
    expect(screen.getByText("Compacting chat history…")).toBeInTheDocument();
  });

  describe("mid-stream facet persistence (ERMAIN-466)", () => {
    const facets = [
      { id: "facet-1", name: "Tool One", default_enabled: false },
      { id: "facet-2", name: "Tool Two", default_enabled: false },
    ];

    const latestFacetProps = () =>
      mockFacetSelector.mock.calls.at(-1)?.[0] as {
        selectedFacetIds: string[];
        onSelectionChange: (ids: string[]) => void;
      };

    const renderChatInput = async (
      chatId: string | null,
      ref?: Ref<ChatInputControlsHandle>,
    ) => {
      const queryClient = new QueryClient({
        defaultOptions: {
          queries: { retry: false },
          mutations: { retry: false },
        },
      });
      const { i18n } = await import("@lingui/core");
      const ui = (id: string | null) => (
        <QueryClientProvider client={queryClient}>
          <I18nProvider i18n={i18n}>
            <ChatInput
              ref={ref}
              onSendMessage={vi.fn()}
              handleFileAttachments={vi.fn()}
              chatId={id}
            />
          </I18nProvider>
        </QueryClientProvider>
      );
      const { rerender } = render(ui(chatId));
      return { rerender: (id: string | null) => rerender(ui(id)) };
    };

    beforeEach(() => {
      mockUseUploadFeature.mockReturnValue({ enabled: true });
      mockUseFacets.mockReturnValue({
        data: { facets, global_facet_settings: undefined },
        error: null,
      });
    });

    it("keeps a facet chosen mid-stream when a new chat acquires its real id", async () => {
      const { rerender } = await renderChatInput(null);

      // User picks a tool while the first response is still generating.
      act(() => {
        latestFacetProps().onSelectionChange(["facet-1"]);
      });
      expect(latestFacetProps().selectedFacetIds).toEqual(["facet-1"]);

      // chat_created flips chatId null -> real id (same compose session).
      rerender("real-chat-id");

      expect(latestFacetProps().selectedFacetIds).toEqual(["facet-1"]);
    });

    it("keeps facets set from outside, such as a new-chat preset, when the chat acquires its id", async () => {
      const controls = createRef<ChatInputControlsHandle>();
      const { rerender } = await renderChatInput(null, controls);

      act(() => {
        controls.current?.setSelectedFacetIds(["facet-2"]);
      });
      rerender("real-chat-id");

      expect(latestFacetProps().selectedFacetIds).toEqual(["facet-2"]);
    });

    it("keeps a typed draft when a draft is offered only for an empty composer", async () => {
      const controls = createRef<ChatInputControlsHandle>();
      await renderChatInput(null, controls);
      const textarea = screen.getByRole("textbox");

      act(() => {
        controls.current?.setDraftMessage("Offered", { onlyIfEmpty: true });
      });
      expect(textarea).toHaveValue("Offered");
      fireEvent.change(textarea, { target: { value: "Typed" } });
      act(() => {
        controls.current?.setDraftMessage("Offered again", {
          onlyIfEmpty: true,
        });
      });
      expect(textarea).toHaveValue("Typed");
    });

    it("appends a block after the typed text, with the caret behind it and the composer focused", async () => {
      const controls = createRef<ChatInputControlsHandle>();
      await renderChatInput(null, controls);
      const textarea = screen.getByRole<HTMLTextAreaElement>("textbox");

      act(() => {
        controls.current?.appendToDraft?.("> first quote");
      });
      expect(textarea).toHaveValue("> first quote\n\n");
      expect(textarea).toHaveFocus();
      expect(textarea.selectionStart).toBe(textarea.value.length);

      fireEvent.change(textarea, {
        target: { value: "> first quote\n\nI have a question:" },
      });
      act(() => {
        controls.current?.appendToDraft?.("> one paragraph\n>\n> another");
      });
      const expected =
        "> first quote\n\nI have a question:\n\n> one paragraph\n>\n> another\n\n";
      expect(textarea).toHaveValue(expected);
      expect(textarea.selectionStart).toBe(expected.length);
      expect(textarea.selectionEnd).toBe(expected.length);
    });

    it("appends plain text with the caret on its line", async () => {
      const controls = createRef<ChatInputControlsHandle>();
      await renderChatInput(null, controls);
      const textarea = screen.getByRole<HTMLTextAreaElement>("textbox");

      act(() => {
        controls.current?.appendToDraft?.("https://example.com/", {
          emptyLineAfter: false,
        });
      });
      expect(textarea).toHaveValue("https://example.com/ ");
      expect(textarea.selectionStart).toBe(textarea.value.length);
    });

    it("re-initializes facets on a genuine chat switch", async () => {
      const { rerender } = await renderChatInput("chat-a");

      act(() => {
        latestFacetProps().onSelectionChange(["facet-1"]);
      });
      expect(latestFacetProps().selectedFacetIds).toEqual(["facet-1"]);

      rerender("chat-b");

      expect(latestFacetProps().selectedFacetIds).toEqual([]);
    });
  });

  it("locks the composer while an upload is in progress", async () => {
    const queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    });

    mockUseChatContext.mockReturnValue({
      isPendingResponse: false,
      isMessagingLoading: false,
      isUploading: true,
      cancelMessage: vi.fn(),
    });

    const { i18n } = await import("@lingui/core");
    render(
      <QueryClientProvider client={queryClient}>
        <I18nProvider i18n={i18n}>
          <ChatInput onSendMessage={vi.fn()} />
        </I18nProvider>
      </QueryClientProvider>,
    );

    expect(screen.getByPlaceholderText("Type a message...")).toBeDisabled();
  });

  it("does not leak the previous chat's draft into a newly opened chat", async () => {
    // Regression: switching chatId caused the persist effect to write the
    // outgoing message under the *new* session id before the switch effect
    // loaded the incoming draft, polluting the destination chat with the
    // previous chat's text. The persist effect now writes through a ref
    // that the switch effect advances atomically with the swap.
    const queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    });
    const onSendMessage = vi.fn();
    const { i18n } = await import("@lingui/core");

    const { rerender } = render(
      <QueryClientProvider client={queryClient}>
        <I18nProvider i18n={i18n}>
          <ChatInput onSendMessage={onSendMessage} chatId="chat-a" />
        </I18nProvider>
      </QueryClientProvider>,
    );

    const textarea =
      screen.getByPlaceholderText<HTMLTextAreaElement>("Type a message...");

    await act(async () => {
      fireEvent.change(textarea, { target: { value: "chat-a draft text" } });
    });
    expect(textarea.value).toBe("chat-a draft text");

    rerender(
      <QueryClientProvider client={queryClient}>
        <I18nProvider i18n={i18n}>
          <ChatInput onSendMessage={onSendMessage} chatId="chat-b" />
        </I18nProvider>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(textarea.value).toBe("");
    });

    rerender(
      <QueryClientProvider client={queryClient}>
        <I18nProvider i18n={i18n}>
          <ChatInput onSendMessage={onSendMessage} chatId="chat-a" />
        </I18nProvider>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(textarea.value).toBe("chat-a draft text");
    });
  });

  describe("AI usage advisory", () => {
    const plainAdvisory =
      "You are interacting with an AI chatbot. Generated answers may contain factual errors and should be verified before use.";

    const renderComposer = async (renderUsageAdvisory?: boolean) => {
      const queryClient = new QueryClient({
        defaultOptions: {
          queries: { retry: false },
          mutations: { retry: false },
        },
      });
      const { i18n } = await import("@lingui/core");
      return render(
        <QueryClientProvider client={queryClient}>
          <I18nProvider i18n={i18n}>
            <ChatInput
              onSendMessage={vi.fn()}
              className="p-2 sm:p-4"
              renderUsageAdvisory={renderUsageAdvisory}
            />
          </I18nProvider>
        </QueryClientProvider>,
      );
    };

    it.each([plainAdvisory, "Read our policy at https://example.com/ai."])(
      "renders plain text as written (%s)",
      async (advisory) => {
        mockUseOptionalTranslation.mockReturnValue(advisory);
        const { container } = await renderComposer();

        const text = screen.getByText(advisory);
        expect(text).toBeInTheDocument();
        expect(within(text).queryByRole("link")).not.toBeInTheDocument();
        expect(container.querySelector("form")).toHaveClass("pb-0");
      },
    );

    it("renders a policy link and emphasis in the advisory", async () => {
      mockUseOptionalTranslation.mockReturnValue(
        "**Verify answers.** Read our [AI policy](https://example.com/ai).",
      );
      await renderComposer();

      const link = screen.getByRole("link", { name: "AI policy" });
      expect(link).toHaveAttribute("href", "https://example.com/ai");
      expect(link).toHaveAttribute("target", "_blank");
      expect(link).toHaveAttribute("rel", "noopener noreferrer");
      expect(
        link.closest('[data-ui="chat-usage-advisory"]'),
      ).toBeInTheDocument();
      expect(
        screen.getByText("Verify answers.", { selector: "strong" }),
      ).toBeInTheDocument();
    });

    it("renders raw HTML and links with disallowed URLs as plain text", async () => {
      mockUseOptionalTranslation.mockReturnValue(
        '<span data-advisory-html="true">Read this.</span> [Policy](javascript:void(0))',
      );
      const { container } = await renderComposer();
      const advisory = container.querySelector<HTMLElement>(
        '[data-ui="chat-usage-advisory"]',
      )!;

      expect(advisory).toHaveTextContent("Read this. Policy");
      expect(advisory.querySelector("[data-advisory-html]")).toBeNull();
      expect(within(advisory).queryByRole("link")).not.toBeInTheDocument();
    });

    it("omits the advisory and keeps form padding when the translation is missing", async () => {
      const { container } = await renderComposer();

      expect(
        container.querySelector('[data-ui="chat-usage-advisory"]'),
      ).toBeNull();
      expect(container.querySelector("form")).not.toHaveClass("pb-0");
    });

    it("hides the AI usage advisory when disabled by feature config", async () => {
      mockUseChatInputFeature.mockReturnValue({
        autofocus: false,
        showUsageAdvisory: false,
      });
      mockUseOptionalTranslation.mockReturnValue(plainAdvisory);

      const { container } = await renderComposer();

      expect(screen.queryByText(plainAdvisory)).not.toBeInTheDocument();
      expect(container.querySelector("form")).not.toHaveClass("pb-0");
    });

    it("shows nothing below the composer on a phone, even when enabled", async () => {
      mockUseIsMobile.mockReturnValue(true);
      mockUseOptionalTranslation.mockReturnValue(plainAdvisory);

      const { container } = await renderComposer();

      expect(
        container.querySelector('[data-ui="chat-usage-advisory"]'),
      ).toBeNull();
      expect(container.querySelector("form")).not.toHaveClass("pb-0");
    });

    it("leaves the advisory and the form padding to the parent when renderUsageAdvisory is false", async () => {
      mockUseOptionalTranslation.mockReturnValue(plainAdvisory);

      const { container } = await renderComposer(false);

      expect(screen.queryByText(plainAdvisory)).not.toBeInTheDocument();
      const form = container.querySelector("form");
      expect(form).toHaveClass("p-2", "sm:p-4");
      expect(form).not.toHaveClass("pb-0");
    });
  });

  it("uses externally controlled model selection when provided", async () => {
    const queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    });
    const onSendMessage = vi.fn();
    const onControlledSelectedModelChange = vi.fn();
    const controlledModel = {
      chat_provider_id: "external-model",
      model_display_name: "External Model",
    };
    const availableModels = [controlledModel];

    const { i18n } = await import("@lingui/core");
    render(
      <QueryClientProvider client={queryClient}>
        <I18nProvider i18n={i18n}>
          <ChatInput
            onSendMessage={onSendMessage}
            controlledAvailableModels={availableModels as never}
            controlledSelectedModel={controlledModel as never}
            onControlledSelectedModelChange={
              onControlledSelectedModelChange as never
            }
            controlledIsModelSelectionReady={false}
          />
        </I18nProvider>
      </QueryClientProvider>,
    );

    expect(mockModelSelector).toHaveBeenCalled();
    const lastCallProps = mockModelSelector.mock.calls.at(-1)?.[0] as {
      availableModels: typeof availableModels;
      selectedModel: typeof controlledModel;
      onModelChange: typeof onControlledSelectedModelChange;
      disabled: boolean;
    };

    expect(lastCallProps.availableModels).toBe(availableModels);
    expect(lastCallProps.selectedModel).toBe(controlledModel);
    expect(lastCallProps.disabled).toBe(true);

    lastCallProps.onModelChange(controlledModel);
    expect(onControlledSelectedModelChange).toHaveBeenCalledWith(
      controlledModel,
    );
  });

  describe("on a narrow touch screen", () => {
    const models = [
      { chat_provider_id: "model-a", model_display_name: "Model A" },
      { chat_provider_id: "model-b", model_display_name: "Model B" },
    ];

    const renderPhoneComposer = async ({
      touch,
      enforceTools = false,
      availableModels = models,
      audioMode,
      centered,
      selectionReady = true,
      facets = {
        data: {
          facets: [
            { id: "search", display_name: "Search", default_enabled: true },
            { id: "files", display_name: "Files", default_enabled: false },
          ],
          global_facet_settings: undefined,
        },
        error: null,
      },
    }: {
      touch: boolean;
      enforceTools?: boolean;
      availableModels?: typeof models;
      audioMode?: boolean;
      centered?: boolean;
      selectionReady?: boolean;
      /** What `useFacets` answers. */
      facets?: object;
    }) => {
      mockUseIsMobile.mockReturnValue(true);
      mockUseIsNarrowTouchScreen.mockReturnValue(touch);
      mockUseFacets.mockReturnValue(facets);
      const onModelChange = vi.fn();
      const queryClient = new QueryClient({
        defaultOptions: { queries: { retry: false } },
      });
      const { i18n } = await import("@lingui/core");
      const composer = (inAudioMode: boolean | undefined) => (
        <QueryClientProvider client={queryClient}>
          <I18nProvider i18n={i18n}>
            <ChatInput
              onSendMessage={vi.fn()}
              controlledAvailableModels={availableModels}
              controlledSelectedModel={availableModels[0]}
              onControlledSelectedModelChange={onModelChange as never}
              controlledIsModelSelectionReady={selectionReady}
              enforceSelectedFacetIds={enforceTools}
              controlledIsAudioMode={inAudioMode}
              onControlledIsAudioModeChange={
                inAudioMode === undefined ? undefined : vi.fn()
              }
              centered={centered}
            />
          </I18nProvider>
        </QueryClientProvider>
      );
      const view = render(composer(audioMode));
      const setAudioMode = (next: boolean) => view.rerender(composer(next));
      return { ...view, onModelChange, setAudioMode };
    };

    const addControlsProps = () =>
      mockChatInputAddControls.mock.calls.at(-1)?.[0] as {
        menu: ChatInputAddMenuData;
        actions: ChatInputAddMenuActions;
        selectedToolCount?: number;
      };

    it("holds a covering app's start until the app answered its bar", async () => {
      expectStartReport();
      let answer: () => void = () => {};
      const request = installHostShell(
        { composerBar: 1, systemMenus: 1 },
        shellAnswers({
          "composerBar.set": () =>
            new Promise((resolve) => {
              answer = () => resolve({ set: true });
            }),
          "composerBar.setText": { set: true },
          "composerBar.hide": null,
        }),
      );
      onTestFinished(removeHostShell);
      const { container } = await renderPhoneComposer({ touch: true });
      expect(startHolds()).toEqual(["composerBar"]);
      const { composerBar } = mockChatInputAddControls.mock.calls.at(
        -1,
      )?.[0] as { composerBar?: { onAddMenu: (add: unknown) => void } };
      act(() =>
        composerBar?.onAddMenu({
          menu: ADD_MENU_FIXTURES.tools,
          entries: describeAddMenu(ADD_MENU_FIXTURES.tools),
          busy: false,
          disabled: false,
          choose: vi.fn(),
          toggle: vi.fn(),
        }),
      );
      // Sent, not yet answered: the page's composer may still show.
      await waitFor(() =>
        expect(request).toHaveBeenCalledWith(
          "composerBar.set",
          expect.anything(),
        ),
      );
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 50));
      });
      expect(startHolds()).toEqual(["composerBar"]);

      act(() => answer());
      await waitFor(() =>
        expect(container.querySelector("form")).toHaveAttribute(
          "aria-hidden",
          "true",
        ),
      );
      expect(startHolds()).toEqual([]);
    });

    // Connectors alone make the "+" here, and their listing comes after the
    // start: the bar still holds the cover, so it shows first, not the page's
    // composer it would replace.
    it("holds a covering app's start for its bar when only connectors make the +", async () => {
      expectStartReport();
      mockUseUserPreferencesFeature.mockReturnValue({
        mcpServersTabEnabled: true,
      });
      mockUseListMcpServers.mockReturnValue({ data: undefined });
      installHostShell(
        { composerBar: 1, systemMenus: 1 },
        shellAnswers({
          "composerBar.set": () => new Promise(() => {}),
          "composerBar.setText": { set: true },
          "composerBar.hide": null,
        }),
      );
      onTestFinished(removeHostShell);
      await renderPhoneComposer({
        touch: true,
        facets: {
          data: { facets: [], global_facet_settings: undefined },
          error: null,
        },
      });

      expect(mockUseListMcpServers).toHaveBeenLastCalledWith(
        skipToken,
        expect.any(Object),
      );
      expect(startHolds()).toEqual(["composerBar"]);
    });

    it("offers the app's bar's send while the models failed to load, with a retry", async () => {
      const refetchModels = vi.fn();
      mockUseActiveModelSelection.mockReturnValue({
        availableModels: [],
        selectedModel: null,
        setSelectedModel: vi.fn(),
        isSelectionReady: false,
        isModelsLoading: false,
        isModelsLoaded: false,
        modelsError: new Error("down"),
        refetchModels,
      });
      const request = installHostShell(
        { composerBar: 1, systemMenus: 1 },
        shellAnswers({
          "composerBar.set": { set: true },
          "composerBar.setText": { set: true },
          "composerBar.hide": null,
        }),
      );
      onTestFinished(removeHostShell);
      await renderPhoneComposer({ touch: true, selectionReady: false });
      const { composerBar } = mockChatInputAddControls.mock.calls.at(
        -1,
      )?.[0] as { composerBar?: { onAddMenu: (add: unknown) => void } };
      act(() =>
        composerBar?.onAddMenu({
          menu: ADD_MENU_FIXTURES.tools,
          entries: describeAddMenu(ADD_MENU_FIXTURES.tools),
          busy: false,
          disabled: false,
          choose: vi.fn(),
          toggle: vi.fn(),
        }),
      );
      act(() =>
        emitHostShellEvent("composerBar.text", {
          text: "Hello",
          selection: { start: 5, end: 5 },
        }),
      );
      type Bar = {
        buttons: { kind: string; disabled?: boolean }[];
        notices?: { id: string; text?: string; actions?: { id: string }[] }[];
      };
      const lastBar = () =>
        request.mock.calls
          .filter(([method]) => method === "composerBar.set")
          .at(-1)?.[1] as Bar | undefined;
      await waitFor(() =>
        expect(lastBar()?.notices).toContainEqual(
          expect.objectContaining({
            id: "modelsError",
            actions: [expect.objectContaining({ id: "retry" })],
          }),
        ),
      );
      // Send stays offered: pressed, it is held until the models load.
      expect(
        lastBar()?.buttons.find((button) => button.kind === "send")?.disabled,
      ).toBeFalsy();

      act(() =>
        emitHostShellEvent("composerBar.noticeAction", {
          noticeId: "modelsError",
          actionId: "retry",
        }),
      );
      expect(refetchModels).toHaveBeenCalledTimes(1);

      // A send from the bar is held, and its notice says the message goes.
      act(() => emitHostShellEvent("composerBar.send", { text: "Hello" }));
      await waitFor(() =>
        expect(lastBar()?.notices).toContainEqual(
          expect.objectContaining({
            id: "modelsError",
            text: "Failed to load the models. Your message goes once they load.",
          }),
        ),
      );
    });

    it("hands the composer to an app's bar that offers one, keeping the page's in its place", async () => {
      const request = installHostShell(
        { composerBar: 1, systemMenus: 1 },
        shellAnswers({
          "composerBar.set": { set: true },
          "composerBar.setText": { set: true },
          "composerBar.hide": null,
        }),
      );
      onTestFinished(removeHostShell);
      const { container } = await renderPhoneComposer({ touch: true });
      const { composerBar } = mockChatInputAddControls.mock.calls.at(
        -1,
      )?.[0] as {
        composerBar?: {
          onAddMenu: (add: unknown) => void;
        };
      };
      const choose = vi.fn();
      act(() =>
        composerBar?.onAddMenu({
          menu: ADD_MENU_FIXTURES.tools,
          entries: describeAddMenu(ADD_MENU_FIXTURES.tools),
          busy: false,
          disabled: false,
          choose,
          toggle: vi.fn(),
        }),
      );

      await waitFor(() =>
        expect(request).toHaveBeenCalledWith(
          "composerBar.set",
          expect.objectContaining({
            field: expect.objectContaining({ placeholder: expect.any(String) }),
          }),
        ),
      );
      await waitFor(() =>
        expect(container.querySelector("form")).toHaveAttribute(
          "aria-hidden",
          "true",
        ),
      );

      // What the person types is the page's draft; the field keeps it.
      act(() =>
        emitHostShellEvent("composerBar.text", {
          text: "Hello",
          selection: { start: 5, end: 5 },
        }),
      );
      expect(
        request.mock.calls.filter(
          ([method, params]) =>
            method === "composerBar.setText" &&
            (params as { text: string }).text === "Hello",
        ),
      ).toEqual([]);
      expect(
        container.querySelector<HTMLTextAreaElement>("textarea")?.value,
      ).toBe("Hello");

      // A pick in its "+" runs the page's own.
      act(() =>
        emitHostShellEvent("composerBar.chosen", {
          menu: "add",
          itemId: "upload:computer",
        }),
      );
      await waitFor(() =>
        expect(choose).toHaveBeenCalledWith("upload:computer"),
      );
    });

    it.each([
      [true, "covers"],
      [false, "open"],
    ])(
      "lets the app's keyboard cover the page while its bar sits on a centered composer (%s)",
      async (centered, marked) => {
        installHostShell(
          { composerBar: 1, systemMenus: 1 },
          shellAnswers({
            "composerBar.set": { set: true },
            "composerBar.hide": null,
          }),
        );
        onTestFinished(removeHostShell);
        const viewport = Object.assign(new EventTarget(), {
          height: 852,
          offsetTop: 0,
          pageTop: 0,
          scale: 1,
        });
        vi.stubGlobal("visualViewport", viewport);
        onTestFinished(() => {
          vi.unstubAllGlobals();
        });
        vi.spyOn(
          document.documentElement,
          "clientHeight",
          "get",
        ).mockReturnValue(852);
        const page = renderHook(() => useVirtualKeyboardViewport());
        onTestFinished(() => page.unmount());
        const { container } = await renderPhoneComposer({
          touch: true,
          centered,
        });
        const { composerBar } = mockChatInputAddControls.mock.calls.at(
          -1,
        )?.[0] as { composerBar?: { onAddMenu: (add: unknown) => void } };
        act(() =>
          composerBar?.onAddMenu({
            menu: ADD_MENU_FIXTURES.tools,
            entries: describeAddMenu(ADD_MENU_FIXTURES.tools),
            busy: false,
            disabled: false,
            choose: vi.fn(),
            toggle: vi.fn(),
          }),
        );
        await waitFor(() =>
          expect(container.querySelector("form")).toHaveAttribute(
            "aria-hidden",
            "true",
          ),
        );

        viewport.height = 456;
        act(() => viewport.dispatchEvent(new Event("resize")));
        // At once: the claim comes with the commit that hid the form.
        expect(document.documentElement.dataset.virtualKeyboard).toBe(marked);
      },
    );

    it("steps the app's bar aside while a dialog of the page's covers the chat", async () => {
      const request = installHostShell(
        { composerBar: 1, systemMenus: 1 },
        shellAnswers({
          "composerBar.set": { set: true },
          "composerBar.hide": null,
        }),
      );
      onTestFinished(removeHostShell);
      // jsdom lays nothing out: a dialog in the document counts as shown.
      const rects = Element.prototype.getClientRects;
      vi.spyOn(Element.prototype, "getClientRects").mockImplementation(
        function (this: Element) {
          return this.getAttribute("role") === "dialog"
            ? ([new DOMRect()] as unknown as DOMRectList)
            : rects.call(this);
        },
      );
      await renderPhoneComposer({ touch: true });
      const { composerBar } = mockChatInputAddControls.mock.calls.at(
        -1,
      )?.[0] as { composerBar?: { onAddMenu: (add: unknown) => void } };
      act(() =>
        composerBar?.onAddMenu({
          menu: ADD_MENU_FIXTURES.tools,
          entries: describeAddMenu(ADD_MENU_FIXTURES.tools),
          busy: false,
          disabled: false,
          choose: vi.fn(),
          toggle: vi.fn(),
        }),
      );
      await waitFor(() =>
        expect(request).toHaveBeenCalledWith(
          "composerBar.set",
          expect.anything(),
        ),
      );
      const sets = () =>
        request.mock.calls.filter(([method]) => method === "composerBar.set")
          .length;
      const shown = sets();

      // The settings page, a share or rename dialog over the chat.
      const dialog = document.createElement("div");
      dialog.setAttribute("role", "dialog");
      document.body.append(dialog);
      await waitFor(() =>
        expect(request).toHaveBeenCalledWith("composerBar.hide"),
      );

      dialog.remove();
      await waitFor(() => expect(sets()).toBeGreaterThan(shown));
    });

    it("marks the shell one-line, drops the tool chips and model picker, and hands the model and tool count to the + menu", async () => {
      const { container, onModelChange } = await renderPhoneComposer({
        touch: true,
      });

      expect(
        container.querySelector('[data-ui="chat-input-shell"]'),
      ).toHaveAttribute("data-layout", "one-line");
      expect(screen.queryByTestId("model-selector")).toBeNull();
      expect(
        container.querySelector('[data-ui="composer-tool-chips"]'),
      ).toBeNull();

      const { menu, actions, selectedToolCount } = addControlsProps();
      expect(selectedToolCount).toBe(1);
      expect(menu.model).toEqual({
        models,
        selectedId: models[0].chat_provider_id,
        ready: true,
      });
      actions.selectModel(models[1].chat_provider_id);
      expect(onModelChange).toHaveBeenCalledWith(models[1]);
    });

    it("reads +, the field, then the buttons in the order they show", async () => {
      const { container } = await renderPhoneComposer({ touch: true });

      const controls = container.querySelector(
        '[data-ui="chat-input-controls"]',
      )!;
      const textarea = screen.getByPlaceholderText("Type a message...");
      expect(controls).toContainElement(textarea);
      expect(
        screen
          .getByTestId("chat-input-add-controls")
          .compareDocumentPosition(textarea) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    });

    it("fills send with the primary colour on a phone, and keeps it secondary otherwise", async () => {
      const { unmount } = await renderPhoneComposer({ touch: true });
      fireEvent.change(screen.getByPlaceholderText("Type a message..."), {
        target: { value: "Hello" },
      });
      // The mocked Button passes `variant` straight through to the element.
      expect(screen.getByTestId("chat-input-send-message")).toHaveAttribute(
        "variant",
        "primary",
      );
      unmount();

      await renderPhoneComposer({ touch: false });
      fireEvent.change(screen.getByPlaceholderText("Type a message..."), {
        target: { value: "Hello" },
      });
      expect(screen.getByTestId("chat-input-send-message")).toHaveAttribute(
        "variant",
        "secondary",
      );
    });

    it("still names the one model there is, in the + menu", async () => {
      await renderPhoneComposer({ touch: true, availableModels: [models[0]] });

      expect(addControlsProps().menu.model?.models).toEqual([models[0]]);
    });

    it("says in the + menu why an assistant's tools cannot be changed", async () => {
      await renderPhoneComposer({ touch: true, enforceTools: true });

      expect(addControlsProps().menu.toolsLocked).toEqual({
        reason: "This assistant sets the tools for its chats.",
      });
    });

    // An app's bar is drawn once the "+" menu's entries are known.
    const offerBarMenu = () => {
      const { composerBar } = mockChatInputAddControls.mock.calls.at(
        -1,
      )?.[0] as { composerBar?: { onAddMenu: (add: unknown) => void } };
      act(() =>
        composerBar?.onAddMenu({
          menu: ADD_MENU_FIXTURES.tools,
          entries: describeAddMenu(ADD_MENU_FIXTURES.tools),
          busy: false,
          disabled: false,
          choose: vi.fn(),
          toggle: vi.fn(),
        }),
      );
    };
    const lastBar = (request: ReturnType<typeof shellAnswers>) =>
      request.mock.calls
        .filter(([method]) => method === "composerBar.set")
        .at(-1)?.[1] as
        | { buttons: { kind: string; on?: boolean; menu?: unknown }[] }
        | undefined;
    const barAnswers = () =>
      shellAnswers({
        "composerBar.set": { set: true },
        "composerBar.setText": { set: true },
        "composerBar.setHighlights": { set: true },
        "composerBar.hide": null,
      });

    const RESEARCHER = {
      id: "assistant-research",
      name: "Researcher",
      description: "Finds and cites sources",
    };
    // The app's bar holds "Ask @Re now" with its caret after "@Re".
    const typeMentionInBar = async (version = 1) => {
      mockUseAssistantsFeature.mockReturnValue({
        enabled: true,
        delegationEnabled: true,
      });
      mockUseListAssistants.mockReturnValue({ data: [RESEARCHER] });
      mockUseFrequentAssistants.mockReturnValue({
        data: { assistants: [RESEARCHER] },
      });
      const request = installHostShell(
        { composerBar: version, systemMenus: 1 },
        barAnswers(),
      );
      onTestFinished(removeHostShell);
      const { container } = await renderPhoneComposer({ touch: true });
      offerBarMenu();
      await waitFor(() =>
        expect(container.querySelector("form")).toHaveAttribute(
          "aria-hidden",
          "true",
        ),
      );
      act(() =>
        emitHostShellEvent("composerBar.text", {
          text: "Ask @Re now",
          selection: { start: 7, end: 7 },
        }),
      );
      const option = await screen.findByTestId(
        "chat-input-mention-option-assistant-research",
      );
      return { request, container, option };
    };

    it('scrolls the "@" list by finger over the app\'s bar and picks nothing, even when the finger comes back', async () => {
      const { request, container, option } = await typeMentionInBar();
      const rows = container.ownerDocument.querySelector<HTMLElement>(
        '[data-ui="chat-input-mention-menu-content"]',
      );
      expect(rows).not.toBeNull();
      const scrolled = vi.fn();
      Object.defineProperty(rows, "scrollTop", {
        configurable: true,
        get: () => 0,
        set: scrolled,
      });

      fireEvent.touchStart(option, {
        touches: [{ clientX: 20, clientY: 100 }],
      });
      fireEvent.touchMove(option, { touches: [{ clientX: 20, clientY: 40 }] });
      fireEvent.touchMove(option, { touches: [{ clientX: 20, clientY: 98 }] });
      fireEvent.touchEnd(option, {
        changedTouches: [{ clientX: 20, clientY: 98 }],
      });

      expect(scrolled).toHaveBeenCalledWith(60);
      expect(request).not.toHaveBeenCalledWith(
        "composerBar.setText",
        expect.objectContaining({ text: "Ask @Researcher now" }),
      );
      expect(
        screen.getByTestId("chat-input-mention-option-assistant-research"),
      ).toBeInTheDocument();
    });

    it('tells a screen reader the "@" list is above the app\'s bar, outside the hidden form', async () => {
      const { container } = await typeMentionInBar();
      const status = await screen.findByText(
        "Assistant suggestions available above the message field.",
      );
      expect(status).toHaveAttribute("role", "status");
      expect(container.querySelector("form")).not.toContainElement(status);
    });

    it('closes the "@" list once a send from the app\'s bar empties the draft', async () => {
      mockUseChatInputHandlers.mockReturnValue({
        attachedFiles: [],
        fileError: null,
        setFileError: vi.fn(),
        handleFilesUploaded: vi.fn(),
        handleRemoveFile: vi.fn(),
        handleRemoveAllFiles: vi.fn(),
        setAttachedFiles: vi.fn(),
        createSubmitHandler:
          (
            message: string,
            _files: unknown,
            send: (text: string) => void,
            _busy: boolean,
            _disabled: boolean,
            clear: () => void,
          ) =>
          (event: FormEvent) => {
            event.preventDefault();
            send(message.trim());
            clear();
          },
      });
      const { container } = await typeMentionInBar();
      act(() =>
        emitHostShellEvent("composerBar.send", { text: "Ask @Re now" }),
      );
      await waitFor(() =>
        expect(container.querySelector("textarea")).toHaveValue(""),
      );
      await waitFor(() =>
        expect(
          screen.queryByTestId("chat-input-mention-option-assistant-research"),
        ).not.toBeInTheDocument(),
      );
    });

    it("keeps the app's bar up while the \"@\" list is open, cancels the tap on it and puts the pick at the bar's caret", async () => {
      const { request, container, option } = await typeMentionInBar();
      expect(container.querySelector("form")).toHaveAttribute(
        "aria-hidden",
        "true",
      );
      expect(container.querySelector("textarea")).not.toHaveFocus();

      const touch = { clientX: 20, clientY: 20 };
      const started = fireEvent.touchStart(option, { touches: [touch] });
      expect(started).toBe(false);
      fireEvent.touchEnd(option, { changedTouches: [touch] });

      await waitFor(() =>
        expect(request).toHaveBeenCalledWith("composerBar.setText", {
          text: "Ask @Researcher now",
          draftId: expect.any(String),
          selection: { start: 16, end: 16 },
        }),
      );
      expect(
        screen.queryByTestId("chat-input-mention-option-assistant-research"),
      ).not.toBeInTheDocument();
      expect(container.querySelector("textarea")).not.toHaveFocus();
      expect(request).not.toHaveBeenCalledWith("composerBar.hide");
    });

    it("marks the picked assistant's name in the app's bar, as the page's composer does, and no chip", async () => {
      const { request, option } = await typeMentionInBar(4);
      const touch = { clientX: 20, clientY: 20 };
      fireEvent.touchStart(option, { touches: [touch] });
      fireEvent.touchEnd(option, { changedTouches: [touch] });

      await waitFor(() =>
        expect(request).toHaveBeenCalledWith("composerBar.setText", {
          text: "Ask @Researcher now",
          draftId: expect.any(String),
          selection: { start: 16, end: 16 },
          highlights: [{ start: 4, end: 15 }],
        }),
      );
      const bar = lastBar(request) as
        | { chips?: unknown[]; colors?: Record<string, string> }
        | undefined;
      expect(bar?.chips).toBeUndefined();
      expect(bar?.colors).toEqual(
        expect.objectContaining({
          highlight: expect.any(String),
          highlightLine: expect.any(String),
        }),
      );

      // Typing into the name takes its mark away.
      act(() =>
        emitHostShellEvent("composerBar.text", {
          text: "Ask @Researche now",
          selection: { start: 14, end: 14 },
        }),
      );
      await waitFor(() =>
        expect(request).toHaveBeenCalledWith("composerBar.setHighlights", {
          text: "Ask @Researche now",
          draftId: expect.any(String),
          highlights: [],
        }),
      );
    });

    it("leaves an app that cannot mark text with the plain name", async () => {
      const { request, option } = await typeMentionInBar(3);
      const touch = { clientX: 20, clientY: 20 };
      fireEvent.touchStart(option, { touches: [touch] });
      fireEvent.touchEnd(option, { changedTouches: [touch] });

      await waitFor(() =>
        expect(request).toHaveBeenCalledWith("composerBar.setText", {
          text: "Ask @Researcher now",
          draftId: expect.any(String),
          selection: { start: 16, end: 16 },
        }),
      );
      const bar = lastBar(request) as
        | { chips?: unknown[]; colors?: Record<string, string> }
        | undefined;
      expect(bar?.chips).toBeUndefined();
      expect(bar?.colors).not.toHaveProperty("highlight");
      expect(
        request.mock.calls.filter(
          ([method]) => method === "composerBar.setHighlights",
        ),
      ).toEqual([]);
    });

    it("lists the assistants as phone rows, initials first and a checkmark on one the draft already mentions", async () => {
      const { option } = await typeMentionInBar();
      expect(option).toHaveAttribute("data-pick-row");
      expect(
        option.querySelector('[data-ui="assistant-monogram"]'),
      ).toHaveTextContent("R");
      expect(
        option.querySelector('[data-ui="assistant-chosen-mark"]'),
      ).toBeNull();

      const touch = { clientX: 20, clientY: 20 };
      fireEvent.touchStart(option, { touches: [touch] });
      fireEvent.touchEnd(option, { changedTouches: [touch] });
      await waitFor(() =>
        expect(
          screen.queryByTestId("chat-input-mention-option-assistant-research"),
        ).not.toBeInTheDocument(),
      );
      act(() =>
        emitHostShellEvent("composerBar.text", {
          text: "Ask @Researcher now @",
          selection: { start: 21, end: 21 },
        }),
      );

      const again = await screen.findByTestId(
        "chat-input-mention-option-assistant-research",
      );
      expect(
        again.querySelector('[data-ui="assistant-chosen-mark"]'),
      ).toHaveTextContent("Already mentioned");

      fireEvent.click(screen.getByTestId("chat-input-mention-browse"));
      const sheetRow = await screen.findByTestId(
        "chat-input-mention-browse-option-assistant-research",
      );
      expect(sheetRow).toHaveAttribute("data-pick-row");
      expect(
        sheetRow.querySelector('[data-ui="assistant-chosen-mark"]'),
      ).not.toBeNull();
    });

    it('keeps the text after the "@" for a pick from the browse dialog, and the bar\'s caret after the mention', async () => {
      const { request, container } = await typeMentionInBar();

      fireEvent.click(await screen.findByTestId("chat-input-mention-browse"));
      await waitFor(() =>
        expect(request).toHaveBeenCalledWith("composerBar.hide"),
      );
      fireEvent.click(
        await screen.findByTestId(
          "chat-input-mention-browse-option-assistant-research",
        ),
      );

      await waitFor(() =>
        expect(container.querySelector("textarea")?.value).toBe(
          "Ask @Researcher now",
        ),
      );
      await waitFor(() =>
        expect(request).toHaveBeenCalledWith("composerBar.setText", {
          text: "Ask @Researcher now",
          draftId: expect.any(String),
          selection: { start: 16, end: 16 },
        }),
      );
    });

    describe("choosing the audio mode in an app's bar", () => {
      const bothModes = () => {
        const toggleDictation = vi.fn();
        const toggleAudioRecording = vi.fn();
        mockUseAudioTranscriptionFeature.mockReturnValue({
          enabled: true,
          maxRecordingDurationSeconds: 1200,
          showModelSelectorInAudioMode: false,
        });
        mockUseAudioDictationFeature.mockReturnValue({
          enabled: true,
          maxRecordingDurationSeconds: 1200,
        });
        mockUseAudioConversationalFeature.mockReturnValue({
          enabled: true,
          maxRecordingDurationSeconds: 1200,
        });
        mockUseAudioDictationRecorder.mockReturnValue({
          isDictating: false,
          isDictationStarting: false,
          isDictationCompleting: false,
          isCapturingAudio: false,
          dictationError: null,
          setDictationError: vi.fn(),
          dictationBars: [2, 2, 2, 2, 2],
          toggleDictation,
        });
        mockUseAudioTranscriptionRecorder.mockReturnValue({
          isRecording: false,
          isRecordingUpload: false,
          recordedDurationsMs: {},
          recordingError: null,
          setRecordingError: vi.fn(),
          recordingBars: [2, 2, 2, 2, 2],
          retryingAudioFileId: null,
          retryAudioTranscription: vi.fn(),
          removeRecordedAudioFile: vi.fn(),
          clearRecordedAudioFiles: vi.fn(),
          hasRecordedAudioFile: () => false,
          toggleAudioRecording,
        });
        return { toggleDictation, toggleAudioRecording };
      };
      const audioButton = (request: ReturnType<typeof shellAnswers>) =>
        lastBar(request)?.buttons.find((button) => button.kind === "audio");
      const choiceCard = () =>
        useToastStore
          .getState()
          .toasts.find(
            (toast) => toast.id === "chat-input-audio-mode-selector-toast",
          );

      it("asks in a menu from the bar's audio button of composerBar 3, keeping the bar, and starts the mode picked", async () => {
        const { toggleAudioRecording, toggleDictation } = bothModes();
        const request = installHostShell(
          { composerBar: 3, systemMenus: 1 },
          barAnswers(),
        );
        onTestFinished(removeHostShell);
        const { container } = await renderPhoneComposer({ touch: true });
        offerBarMenu();

        await waitFor(() => {
          expect(audioButton(request)?.menu).toEqual({
            title: "Choose audio mode",
            items: [
              {
                id: "conversation",
                label: "Conversational",
                subtitle: "Auto-send after a pause",
              },
              {
                id: "transcript",
                label: "Transcript",
                subtitle: "Manual audio attachment",
              },
            ],
          });
        });
        act(() => {
          emitHostShellEvent("composerBar.chosen", {
            menu: "audio",
            itemId: "transcript",
          });
        });

        await waitFor(() => {
          expect(toggleAudioRecording).toHaveBeenCalledTimes(1);
        });
        expect(toggleDictation).not.toHaveBeenCalled();
        expect(choiceCard()).toBeUndefined();
        expect(container.querySelector("form")).toHaveAttribute(
          "aria-hidden",
          "true",
        );
      });

      it("starts a conversation picked in the bar's menu", async () => {
        const { toggleAudioRecording, toggleDictation } = bothModes();
        const request = installHostShell(
          { composerBar: 3, systemMenus: 1 },
          barAnswers(),
        );
        onTestFinished(removeHostShell);
        await renderPhoneComposer({ touch: true });
        offerBarMenu();
        await waitFor(() => {
          expect(audioButton(request)?.menu).toBeDefined();
        });

        act(() => {
          emitHostShellEvent("composerBar.chosen", {
            menu: "audio",
            itemId: "conversation",
          });
        });

        await waitFor(() => {
          expect(toggleDictation).toHaveBeenCalledTimes(1);
        });
        expect(toggleAudioRecording).not.toHaveBeenCalled();
      });

      it("sends no menu where only one audio mode is on", async () => {
        bothModes();
        mockUseAudioTranscriptionFeature.mockReturnValue({
          enabled: false,
          maxRecordingDurationSeconds: 1200,
          showModelSelectorInAudioMode: false,
        });
        const request = installHostShell(
          { composerBar: 3, systemMenus: 1 },
          barAnswers(),
        );
        onTestFinished(removeHostShell);
        await renderPhoneComposer({ touch: true });
        offerBarMenu();

        await waitFor(() => {
          expect(audioButton(request)).toBeDefined();
        });
        expect(audioButton(request)?.menu).toBeUndefined();
      });

      it("keeps the page's card for an app's bar of composerBar 2", async () => {
        bothModes();
        const request = installHostShell(
          { composerBar: 2, systemMenus: 1 },
          barAnswers(),
        );
        onTestFinished(removeHostShell);
        await renderPhoneComposer({ touch: true });
        offerBarMenu();

        await waitFor(() => {
          expect(audioButton(request)).toBeDefined();
        });
        expect(audioButton(request)?.menu).toBeUndefined();
        act(() => {
          emitHostShellEvent("composerBar.audio", { on: true });
        });
        expect(choiceCard()?.title).toBe("Choose audio mode");
      });
    });

    describe("in audio mode", () => {
      const microphone = (open: boolean, completing = false) => {
        const cancelDictation = vi.fn();
        const toggleDictation = vi.fn();
        mockUseAudioDictationFeature.mockReturnValue({
          enabled: true,
          maxRecordingDurationSeconds: 1200,
        });
        mockUseAudioConversationalFeature.mockReturnValue({
          enabled: true,
          maxRecordingDurationSeconds: 1200,
        });
        mockUseAudioDictationRecorder.mockReturnValue({
          isDictating: open,
          isDictationStarting: false,
          isDictationCompleting: completing,
          isCapturingAudio: open,
          dictationError: null,
          setDictationError: vi.fn(),
          dictationBars: [3, 6, 9, 6, 3],
          toggleDictation,
          cancelDictation,
        });
        return { cancelDictation, toggleDictation };
      };

      afterEach(() => {
        useSpeechPlayback.setState({ playing: false });
      });

      it("mutes the conversation's microphone with its own button, and says so where the field was", async () => {
        microphone(false);

        await renderPhoneComposer({ touch: true, audioMode: true });

        const mute = screen.getByTestId("chat-input-audio-mute");
        const status = screen.getByTestId("chat-input-audio-mode-status");
        expect(mute).toHaveAccessibleName("Mute");
        expect(mute).toHaveAttribute("aria-pressed", "false");
        fireEvent.click(mute);
        expect(mute).toHaveAttribute("aria-pressed", "true");
        expect(status).toHaveTextContent("Muted");
        fireEvent.click(mute);
        expect(mute).toHaveAttribute("aria-pressed", "false");
        expect(status).toHaveTextContent("Audio mode is on");
      });

      it("puts the conversation's mute in an app's bar of composerBar 2, and takes the bar's taps", async () => {
        microphone(false);
        const request = installHostShell(
          { composerBar: 2, systemMenus: 1 },
          shellAnswers({
            "composerBar.set": { set: true },
            "composerBar.setText": { set: true },
            "composerBar.hide": null,
          }),
        );
        onTestFinished(removeHostShell);

        await renderPhoneComposer({ touch: true, audioMode: true });
        offerBarMenu();

        await waitFor(() => {
          expect(lastBar(request)?.buttons[0]).toEqual(
            expect.objectContaining({ kind: "mute", on: false }),
          );
        });
        act(() => {
          emitHostShellEvent("composerBar.mute", { on: true });
        });
        await waitFor(() => {
          expect(lastBar(request)?.buttons[0]).toEqual(
            expect.objectContaining({ kind: "mute", on: true }),
          );
        });
        act(() => {
          emitHostShellEvent("composerBar.mute", { on: false });
        });
        await waitFor(() => {
          expect(lastBar(request)?.buttons[0]).toEqual(
            expect.objectContaining({ kind: "mute", on: false }),
          );
        });
      });

      it("keeps the page's composer, with its mute, for a conversation in an app's bar of composerBar 1", async () => {
        microphone(false);
        const request = installHostShell(
          { composerBar: 1, systemMenus: 1 },
          shellAnswers({
            "composerBar.set": { set: true },
            "composerBar.setText": { set: true },
            "composerBar.hide": null,
          }),
        );
        onTestFinished(removeHostShell);

        const { container } = await renderPhoneComposer({
          touch: true,
          audioMode: true,
        });
        offerBarMenu();
        await act(async () => {
          await Promise.resolve();
        });

        expect(lastBar(request)).toBeUndefined();
        expect(container.querySelector("form")).not.toHaveAttribute(
          "aria-hidden",
        );
        expect(screen.getByTestId("chat-input-audio-mute")).toBeVisible();
      });

      it("drops what it heard of the turn when muted while it listens", async () => {
        const { cancelDictation } = microphone(true);

        await renderPhoneComposer({ touch: true, audioMode: true });
        fireEvent.click(screen.getByTestId("chat-input-audio-mute"));

        expect(cancelDictation).toHaveBeenCalledOnce();
      });

      it("listens again once unmuted", async () => {
        const { toggleDictation } = microphone(false);

        await renderPhoneComposer({ touch: true, audioMode: true });
        const mute = screen.getByTestId("chat-input-audio-mute");
        fireEvent.click(mute);
        expect(toggleDictation).not.toHaveBeenCalled();
        fireEvent.click(mute);

        await waitFor(() => {
          expect(toggleDictation).toHaveBeenCalledOnce();
        });
      });

      it("does not listen after the voice while muted, and does once unmuted", async () => {
        const { toggleDictation } = microphone(false);
        useSpeechPlayback.setState({ playing: true });

        await renderPhoneComposer({ touch: true, audioMode: true });
        const mute = screen.getByTestId("chat-input-audio-mute");
        // Unmuted while the voice speaks: it would listen after the voice.
        fireEvent.click(mute);
        fireEvent.click(mute);
        // Muted again before the voice ends.
        fireEvent.click(mute);
        act(() => {
          useSpeechPlayback.setState({ playing: false });
        });
        expect(toggleDictation).not.toHaveBeenCalled();

        fireEvent.click(mute);
        await waitFor(() => {
          expect(toggleDictation).toHaveBeenCalledOnce();
        });
      });

      it("shows the conversation in an app that offers voiceActivity, takes its mute, and says once where to find it", async () => {
        window.localStorage.removeItem("voiceActivity.hintSeen");
        microphone(false);
        const request = installHostShell(
          { voiceActivity: 1 },
          shellAnswers({
            "voiceActivity.start": { started: true },
            "voiceActivity.update": null,
            "voiceActivity.end": null,
          }),
        );
        onTestFinished(removeHostShell);

        await renderPhoneComposer({ touch: true, audioMode: true });

        await waitFor(() => {
          expect(request).toHaveBeenCalledWith(
            "voiceActivity.start",
            expect.objectContaining({
              name: "Assistant",
              // Nothing listens yet in this test: not "Listening".
              status: { state: "Audio mode is on", muted: false },
            }),
          );
        });
        expect(screen.getByTestId("voice-activity-hint")).toHaveTextContent(
          "You can control the conversation from the Lock Screen.",
        );
        act(() => {
          emitHostShellEvent("voiceActivity.mute", {});
        });
        expect(screen.getByTestId("chat-input-audio-mute")).toHaveAttribute(
          "aria-pressed",
          "true",
        );
        await waitFor(() => {
          expect(request).toHaveBeenLastCalledWith("voiceActivity.update", {
            state: "Muted",
            muted: true,
          });
        });
      });

      it.each([
        ["Listening", "the microphone is open"],
        ["Speaking", "the voice speaks"],
        ["Speaking", "the voice speaks and the microphone listens over it"],
        ["Thinking", "what was said is written down"],
        ["Thinking", "the answer is coming"],
        ["Audio mode is on", "nothing else happens"],
      ] as const)(
        "writes %s where the field was while %s",
        async (label, state) => {
          microphone(
            state === "the microphone is open" ||
              state === "the voice speaks and the microphone listens over it",
            state === "what was said is written down",
          );
          if (state.startsWith("the voice speaks"))
            useSpeechPlayback.setState({ playing: true });
          if (state === "the answer is coming")
            mockUseChatContext.mockReturnValue({
              isPendingResponse: true,
              isMessagingLoading: false,
              isUploading: false,
              cancelMessage: vi.fn(),
            });

          const { container } = await renderPhoneComposer({
            touch: true,
            audioMode: true,
          });

          const status = screen.getByTestId("chat-input-audio-mode-status");
          expect(status).toHaveTextContent(label);
          expect(
            container.querySelector('[data-ui="chat-input-controls"]'),
          ).toContainElement(status);
        },
      );

      it("writes nothing in the rows of a narrow window under a mouse", async () => {
        microphone(true);

        await renderPhoneComposer({ touch: false, audioMode: true });

        expect(screen.queryByTestId("chat-input-audio-mode-status")).toBeNull();
      });

      it.each([
        ["leaves the keyboard closed", "on a narrow touch screen", true, false],
        ["leaves the keyboard closed", "on a wide touch screen", false, false],
        ["focuses the field", "under a mouse", false, true],
      ] as const)(
        "%s when audio mode ends %s",
        async (_, __, narrowTouch, hoveringPointer) => {
          mockUseChatInputFeature.mockReturnValue({ autofocus: true });
          mockUseIsTouchPointer.mockReturnValue(!hoveringPointer);
          microphone(true);
          const { setAudioMode } = await renderPhoneComposer({
            touch: narrowTouch,
            audioMode: true,
          });
          microphone(false);
          setAudioMode(false);

          const field = screen.getByPlaceholderText("Type a message...");
          if (hoveringPointer) expect(field).toHaveFocus();
          else expect(field).not.toHaveFocus();
        },
      );

      it("writes no second listening state beside a held hesitation", async () => {
        microphone(true);
        mockUseAudioDictationRecorder.mockReturnValue({
          ...mockUseAudioDictationRecorder(),
          heldHesitation: "äh",
        });

        await renderPhoneComposer({ touch: true, audioMode: true });

        expect(
          screen.getByTestId("chat-input-audio-hesitation"),
        ).toBeInTheDocument();
        expect(screen.queryByTestId("chat-input-audio-mode-status")).toBeNull();
      });
    });

    it("keeps the rows of a narrow window under a mouse", async () => {
      const { container } = await renderPhoneComposer({ touch: false });

      expect(
        container.querySelector('[data-ui="chat-input-shell"]'),
      ).not.toHaveAttribute("data-layout");
      expect(screen.getByTestId("model-selector")).toBeInTheDocument();
      expect(addControlsProps().menu.model).toBeUndefined();
      expect(addControlsProps().selectedToolCount).toBeUndefined();
    });
  });

  it("hides the inline model selector when a top-left accessory override is registered", async () => {
    const queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    });
    const onSendMessage = vi.fn();

    const MockTopLeftAccessory = () => <div data-testid="top-left-accessory" />;
    MockTopLeftAccessory.displayName = "MockTopLeftAccessory";
    componentRegistry.ChatTopLeftAccessory = MockTopLeftAccessory;

    const { i18n } = await import("@lingui/core");
    render(
      <QueryClientProvider client={queryClient}>
        <I18nProvider i18n={i18n}>
          <ChatInput onSendMessage={onSendMessage} />
        </I18nProvider>
      </QueryClientProvider>,
    );

    expect(mockModelSelector).not.toHaveBeenCalled();
    expect(screen.queryByTestId("model-selector")).toBeNull();
  });

  it("exposes stable shell hooks for theme.css selectors", async () => {
    const queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    });
    const onSendMessage = vi.fn();

    const { i18n } = await import("@lingui/core");
    const { container } = render(
      <QueryClientProvider client={queryClient}>
        <I18nProvider i18n={i18n}>
          <ChatInput onSendMessage={onSendMessage} />
        </I18nProvider>
      </QueryClientProvider>,
    );

    expect(
      container.querySelector('[data-ui="chat-input-shell"]'),
    ).toBeTruthy();
    expect(
      container.querySelector('[data-ui="chat-input-controls"]'),
    ).toBeTruthy();

    expect(container.firstElementChild).toHaveStyle({
      maxWidth: "var(--theme-layout-chat-input-max-width)",
    });
    expect(container.querySelector('[data-ui="chat-input-shell"]')).toHaveClass(
      "chat-input-shell-skin",
    );
    expect(
      container.querySelector('[data-ui="chat-input-shell"]')?.className,
    ).toContain("border-[var(--theme-border-chat-input)]");
    expect(
      container.querySelector('[data-ui="chat-input-shell"]')?.className,
    ).toContain("focus-within:border-[var(--theme-border-chat-input-focus)]");
    expect(
      container.querySelector('[data-ui="chat-input-shell"]')?.className,
    ).toContain("chat-input-shell-geometry");
    expect(container.querySelector("textarea")?.className).toContain(
      "chat-input-textarea-geometry",
    );
    expect(
      container.querySelector('[data-ui="chat-input-controls"] > div')
        ?.className,
    ).toContain("chat-input-controls-geometry");
  });

  it("renders the default external attachment preview when no override is registered", async () => {
    const queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    });
    const attachedFiles = [
      {
        id: "file-1",
        filename: "report.pdf",
        download_url: "/files/report.pdf",
        preview_url: undefined,
        file_contents_unavailable_missing_permissions: false,
        file_capability: {
          extensions: ["pdf"],
          id: "pdf",
          mime_types: ["application/pdf"],
          operations: ["extract_text"],
        },
      },
    ] as unknown as FileUploadItem[];

    mockUseChatInputHandlers.mockReturnValue({
      attachedFiles,
      fileError: null,
      setFileError: vi.fn(),
      handleFilesUploaded: vi.fn(),
      handleRemoveFile: vi.fn(),
      handleRemoveAllFiles: vi.fn(),
      setAttachedFiles: vi.fn(),
      createSubmitHandler: () => (event: FormEvent) => event.preventDefault(),
    });

    const onSendMessage = vi.fn();
    const { i18n } = await import("@lingui/core");
    const { container } = render(
      <QueryClientProvider client={queryClient}>
        <I18nProvider i18n={i18n}>
          <ChatInput onSendMessage={onSendMessage} />
        </I18nProvider>
      </QueryClientProvider>,
    );

    expect(screen.getByTestId("attachments-preview")).toHaveTextContent("1");
    expect(
      container.querySelector('[data-testid="inline-attachment-preview"]'),
    ).toBeNull();
  });

  it("renders the attachment preview override inline inside the input shell and suppresses the external preview", async () => {
    const queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    });
    const removeFile = vi.fn();
    const attachedFiles = [
      {
        id: "file-1",
        filename: "diagram.png",
        download_url: "/files/diagram.png",
        preview_url: undefined,
        file_contents_unavailable_missing_permissions: false,
        file_capability: {
          extensions: ["png"],
          id: "image",
          mime_types: ["image/png"],
          operations: ["analyze_image"],
        },
      },
    ] as unknown as FileUploadItem[];

    mockUseChatInputHandlers.mockReturnValue({
      attachedFiles,
      fileError: null,
      setFileError: vi.fn(),
      handleFilesUploaded: vi.fn(),
      handleRemoveFile: removeFile,
      handleRemoveAllFiles: vi.fn(),
      setAttachedFiles: vi.fn(),
      createSubmitHandler: () => (event: FormEvent) => event.preventDefault(),
    });

    const MockAttachmentPreview = ({
      attachedFiles: files,
      onRemoveFile,
    }: {
      attachedFiles: { id: string }[];
      onRemoveFile: (fileId: string) => void;
    }) => (
      <div data-testid="inline-attachment-preview">
        {files.length}
        <button
          type="button"
          onClick={() => onRemoveFile(files[0].id)}
          data-testid="inline-remove-file"
        >
          remove
        </button>
      </div>
    );
    MockAttachmentPreview.displayName = "MockAttachmentPreview";
    componentRegistry.ChatInputAttachmentPreview = MockAttachmentPreview;

    const onSendMessage = vi.fn();
    const { i18n } = await import("@lingui/core");
    const { container } = render(
      <QueryClientProvider client={queryClient}>
        <I18nProvider i18n={i18n}>
          <ChatInput onSendMessage={onSendMessage} />
        </I18nProvider>
      </QueryClientProvider>,
    );

    expect(screen.queryByTestId("attachments-preview")).toBeNull();
    expect(screen.getByTestId("inline-attachment-preview")).toHaveTextContent(
      "1",
    );

    const shell = container.querySelector('[data-ui="chat-input-shell"]');
    const inlinePreview = container.querySelector(
      '[data-testid="inline-attachment-preview"]',
    );
    const textarea = container.querySelector("textarea");

    expect(shell?.firstElementChild).toBe(inlinePreview);
    expect(inlinePreview?.nextElementSibling).toContainElement(textarea);

    // The override drives removal through the same handler the default uses.
    fireEvent.click(screen.getByTestId("inline-remove-file"));
    expect(removeFile).toHaveBeenCalledWith("file-1");
  });

  describe("the phone's sideways row of staged files", () => {
    const staged = [
      {
        id: "file-1",
        filename: "notes.txt",
        download_url: "/files/notes.txt",
        file_contents_unavailable_missing_permissions: false,
      },
    ] as unknown as FileUploadItem[];

    const renderComposer = async (props: { stagedFilesInRow?: boolean }) => {
      mockUseChatInputHandlers.mockReturnValue({
        attachedFiles: staged,
        fileError: null,
        setFileError: vi.fn(),
        handleFilesUploaded: vi.fn(),
        handleRemoveFile: vi.fn(),
        handleRemoveAllFiles: vi.fn(),
        setAttachedFiles: vi.fn(),
        createSubmitHandler: () => (event: FormEvent) => event.preventDefault(),
      });
      const queryClient = new QueryClient({
        defaultOptions: { queries: { retry: false } },
      });
      const { i18n } = await import("@lingui/core");
      return render(
        <QueryClientProvider client={queryClient}>
          <I18nProvider i18n={i18n}>
            <ChatInput onSendMessage={vi.fn()} {...props} />
          </I18nProvider>
        </QueryClientProvider>,
      );
    };
    const inRow = () =>
      screen.getByTestId("attachments-preview").parentElement?.dataset.inRow;

    it("stands the web chat's files in the row on a phone", async () => {
      mockUseIsNarrowTouchScreen.mockReturnValue(true);
      await renderComposer({ stagedFilesInRow: true });
      expect(inRow()).toBe("true");
    });

    it("keeps the bands in an Office pane on the same phone", async () => {
      mockUseIsNarrowTouchScreen.mockReturnValue(true);
      await renderComposer({});
      expect(inRow()).toBeUndefined();
    });

    it("keeps the bands on a wide screen", async () => {
      mockUseIsNarrowTouchScreen.mockReturnValue(false);
      await renderComposer({ stagedFilesInRow: true });
      expect(inRow()).toBeUndefined();
    });

    it("leaves a kit's own preview out of the row", async () => {
      mockUseIsNarrowTouchScreen.mockReturnValue(true);
      const KitPreview = () => (
        <div data-testid="kit-preview">{String(useStagedAttachmentRow())}</div>
      );
      componentRegistry.ChatInputAttachmentPreview = KitPreview;
      try {
        await renderComposer({ stagedFilesInRow: true });
        expect(screen.getByTestId("kit-preview")).toHaveTextContent("false");
      } finally {
        componentRegistry.ChatInputAttachmentPreview = null;
      }
    });
  });

  // Guard against the prop chain silently breaking. The Outlook add-in
  // relies on ChatInput forwarding virtualFiles into ChatInputTokenUsage so
  // the previewed email body counts toward the estimate without going
  // through the upload pipeline.
  it("forwards virtualFiles to ChatInputTokenUsage", async () => {
    const queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    });

    mockUseChatInputHandlers.mockReturnValue({
      attachedFiles: [],
      fileError: null,
      setFileError: vi.fn(),
      handleFilesUploaded: vi.fn(),
      handleRemoveFile: vi.fn(),
      handleRemoveAllFiles: vi.fn(),
      setAttachedFiles: vi.fn(),
      createSubmitHandler: () => (event: FormEvent) => event.preventDefault(),
    });

    const previewBody = new File(["body"], "preview.eml", {
      type: "message/rfc822",
    });
    const onSendMessage = vi.fn();
    const { i18n } = await import("@lingui/core");
    render(
      <QueryClientProvider client={queryClient}>
        <I18nProvider i18n={i18n}>
          <ChatInput
            onSendMessage={onSendMessage}
            virtualFiles={[previewBody]}
          />
        </I18nProvider>
      </QueryClientProvider>,
    );

    expect(mockChatInputTokenUsage).toHaveBeenCalled();
    const lastCall =
      mockChatInputTokenUsage.mock.calls[
        mockChatInputTokenUsage.mock.calls.length - 1
      ][0];
    expect(lastCall.virtualFiles).toEqual([previewBody]);
  });

  it("blocks compose send when attached audio transcription is incomplete", async () => {
    stagedPreview.real = true;
    const queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    });

    mockUseChatInputHandlers.mockReturnValue({
      attachedFiles: [
        {
          id: "audio-file-1",
          filename: "voicemail.mp3",
          download_url: "/files/voicemail.mp3",
          preview_url: undefined,
          file_contents_unavailable_missing_permissions: false,
          file_capability: {
            extensions: ["mp3"],
            id: "audio",
            mime_types: ["audio/mpeg"],
            operations: ["extract_text"],
          },
          audio_transcription: {
            status: "processing",
          },
        },
      ] as unknown as FileUploadItem[],
      fileError: null,
      setFileError: vi.fn(),
      handleFilesUploaded: vi.fn(),
      handleRemoveFile: vi.fn(),
      handleRemoveAllFiles: vi.fn(),
      setAttachedFiles: vi.fn(),
      createSubmitHandler: () => (event: FormEvent) => event.preventDefault(),
    });

    const onSendMessage = vi.fn();
    const { i18n } = await import("@lingui/core");
    render(
      <QueryClientProvider client={queryClient}>
        <I18nProvider i18n={i18n}>
          <ChatInput onSendMessage={onSendMessage} />
        </I18nProvider>
      </QueryClientProvider>,
    );

    expect(
      screen.queryByTestId("chat-audio-transcription-blocker"),
    ).not.toBeInTheDocument();
    expect(screen.getByTestId("chat-input-send-message")).toBeDisabled();
    // The status rides on the file's own tile; no card above the composer.
    expect(
      document.querySelector('[data-testid^="chat-audio-transcription-"]'),
    ).toBeNull();
    const tile = document.querySelector<HTMLElement>(
      '[data-ui="attachment-tile"]',
    )!;
    expect(tile).toHaveAttribute("data-status", "busy");
    expect(tile).toHaveTextContent("Transcribing…");
    expect(
      tile.querySelector(
        '[data-ui="attachment-tile-icon"] [data-ui="spinner"]',
      ),
    ).not.toBeNull();
  });

  it("shows a ready recording's status on its tile, with no card above the composer", async () => {
    stagedPreview.real = true;
    const queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    });

    mockUseChatInputHandlers.mockReturnValue({
      attachedFiles: [
        {
          id: "audio-file-1",
          filename: "voicemail.mp3",
          download_url: "/files/voicemail.mp3",
          preview_url: undefined,
          file_contents_unavailable_missing_permissions: false,
          file_capability: {
            extensions: ["mp3"],
            id: "audio",
            mime_types: ["audio/mpeg"],
            operations: ["extract_text"],
          },
          audio_transcription: {
            status: "completed",
            transcript: "Hello team, this is the transcribed text for testing.",
          },
        },
      ] as unknown as FileUploadItem[],
      fileError: null,
      setFileError: vi.fn(),
      handleFilesUploaded: vi.fn(),
      handleRemoveFile: vi.fn(),
      handleRemoveAllFiles: vi.fn(),
      setAttachedFiles: vi.fn(),
      createSubmitHandler: () => (event: FormEvent) => event.preventDefault(),
    });

    const onSendMessage = vi.fn();
    const { i18n } = await import("@lingui/core");
    render(
      <QueryClientProvider client={queryClient}>
        <I18nProvider i18n={i18n}>
          <ChatInput onSendMessage={onSendMessage} />
        </I18nProvider>
      </QueryClientProvider>,
    );

    expect(
      document.querySelector('[data-testid^="chat-audio-transcription-"]'),
    ).toBeNull();
    const tile = document.querySelector<HTMLElement>(
      '[data-ui="attachment-tile"]',
    )!;
    expect(tile).not.toHaveAttribute("data-status");
    expect(tile).toHaveTextContent("Transcript ready");
    // The transcript itself opens with the file's preview.
    expect(tile).not.toHaveTextContent("Hello team");
  });

  it("refreshes incomplete audio transcription attachment metadata", async () => {
    const queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    });
    const setAttachedFiles = vi.fn();
    const processingFile = {
      id: "audio-file-refresh",
      filename: "refresh.mp3",
      download_url: "/files/refresh.mp3",
      preview_url: undefined,
      file_contents_unavailable_missing_permissions: false,
      file_capability: {
        extensions: ["mp3"],
        id: "audio",
        mime_types: ["audio/mpeg"],
        operations: ["extract_text"],
      },
      audio_transcription: {
        status: "processing",
        progress: 0.2,
      },
    } as unknown as FileUploadItem;
    const completedFile = {
      ...processingFile,
      audio_transcription: {
        status: "completed",
        progress: 1,
        transcript: "Refreshed transcript.",
      },
    } as unknown as FileUploadItem;

    mockUseChatInputHandlers.mockReturnValue({
      attachedFiles: [processingFile],
      fileError: null,
      setFileError: vi.fn(),
      handleFilesUploaded: vi.fn(),
      handleRemoveFile: vi.fn(),
      handleRemoveAllFiles: vi.fn(),
      setAttachedFiles,
      createSubmitHandler: () => (event: FormEvent) => event.preventDefault(),
    });
    mockFetchGetFile.mockResolvedValue(completedFile);

    const onSendMessage = vi.fn();
    const { i18n } = await import("@lingui/core");
    render(
      <QueryClientProvider client={queryClient}>
        <I18nProvider i18n={i18n}>
          <ChatInput onSendMessage={onSendMessage} />
        </I18nProvider>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(mockFetchGetFile).toHaveBeenCalledWith(
        expect.objectContaining({
          pathParams: { fileId: "audio-file-refresh" },
        }),
      );
      expect(setAttachedFiles).toHaveBeenCalledWith([completedFile]);
    });
  });

  it("shows transcript section error details when transcription fails", async () => {
    stagedPreview.real = true;
    const queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    });

    mockUseChatInputHandlers.mockReturnValue({
      attachedFiles: [
        {
          id: "audio-file-2",
          filename: "voicemail.wav",
          download_url: "/files/voicemail.wav",
          preview_url: undefined,
          file_contents_unavailable_missing_permissions: false,
          file_capability: {
            extensions: ["wav"],
            id: "audio",
            mime_types: ["audio/wav"],
            operations: ["extract_text"],
          },
          audio_transcription: {
            status: "failed",
            error: "Chunk transcription failed after all retries.",
          },
        },
      ] as unknown as FileUploadItem[],
      fileError: null,
      setFileError: vi.fn(),
      handleFilesUploaded: vi.fn(),
      handleRemoveFile: vi.fn(),
      handleRemoveAllFiles: vi.fn(),
      setAttachedFiles: vi.fn(),
      createSubmitHandler: () => (event: FormEvent) => event.preventDefault(),
    });

    const onSendMessage = vi.fn();
    const { i18n } = await import("@lingui/core");
    render(
      <QueryClientProvider client={queryClient}>
        <I18nProvider i18n={i18n}>
          <ChatInput onSendMessage={onSendMessage} />
        </I18nProvider>
      </QueryClientProvider>,
    );

    expect(
      document.querySelector('[data-testid^="chat-audio-transcription-"]'),
    ).toBeNull();
    const tile = document.querySelector<HTMLElement>(
      '[data-ui="attachment-tile"]',
    )!;
    expect(tile).toHaveAttribute("data-status", "error");
    expect(tile).toHaveTextContent("Couldn't transcribe");
    expect(tile.closest("[title]")?.getAttribute("title")).toContain(
      "Chunk transcription failed after all retries.",
    );
    // Today's gate: a failed recording blocks the send until it is removed.
    expect(screen.getByTestId("chat-input-send-message")).toBeDisabled();
    // Not held by the recorder, so nothing to retry.
    expect(
      screen.queryByRole("button", { name: /Retry transcription/ }),
    ).toBeNull();
  });

  describe("staged recordings", () => {
    beforeEach(() => {
      stagedPreview.real = true;
    });

    const recording = (
      status: string,
      over: Record<string, unknown> = {},
    ): FileUploadItem =>
      ({
        id: "audio-rec-1",
        filename: "audio-recording-20261020-1200.wav",
        download_url: "/files/rec.wav",
        preview_url: undefined,
        file_contents_unavailable_missing_permissions: false,
        file_capability: {
          extensions: ["wav"],
          id: "audio",
          mime_types: ["audio/wav"],
          operations: ["extract_text"],
        },
        audio_transcription: { status, ...over },
      }) as unknown as FileUploadItem;

    const stage = (files: FileUploadItem[]) =>
      mockUseChatInputHandlers.mockReturnValue({
        attachedFiles: files,
        fileError: null,
        setFileError: vi.fn(),
        handleFilesUploaded: vi.fn(),
        handleRemoveFile: vi.fn(),
        handleRemoveAllFiles: vi.fn(),
        setAttachedFiles: vi.fn(),
        createSubmitHandler: () => (event: FormEvent) => event.preventDefault(),
      });

    const renderComposer = async (
      props: Partial<Parameters<typeof ChatInput>[0]> = {},
    ) => {
      const queryClient = new QueryClient({
        defaultOptions: { queries: { retry: false } },
      });
      const { i18n } = await import("@lingui/core");
      const ui = (next: Partial<Parameters<typeof ChatInput>[0]> = {}) => (
        <QueryClientProvider client={queryClient}>
          <I18nProvider i18n={i18n}>
            <ChatInput onSendMessage={vi.fn()} {...props} {...next} />
          </I18nProvider>
        </QueryClientProvider>
      );
      const view = render(ui());
      return { ...view, rerenderComposer: () => view.rerender(ui()) };
    };

    const audioLive = () =>
      document.querySelector('[data-ui="chat-audio-status-live"]');

    it("retries a recording the recorder still holds from inside its tile", async () => {
      const retryAudioTranscription = vi.fn();
      mockUseAudioTranscriptionRecorder.mockReturnValue({
        ...mockUseAudioTranscriptionRecorder(),
        retryAudioTranscription,
        hasRecordedAudioFile: (id: string) => id === "audio-rec-1",
      });
      stage([recording("failed", { error: "Provider timed out." })]);
      await renderComposer({ onFilePreview: vi.fn() });

      const tile = document.querySelector<HTMLElement>(
        '[data-ui="attachment-tile"]',
      )!;
      const retry = within(tile).getByRole("button", {
        name: "Retry transcription: audio-recording-20261020-1200.wav",
      });
      expect(retry).toHaveAttribute("data-ui", "attachment-tile-action");
      expect(retry).toHaveTextContent("Retry transcription");
      const activation = within(tile).getByRole("button", {
        name: /^Preview attachment audio-recording-20261020-1200\.wav, Couldn't transcribe$/,
      });
      expect(activation.contains(retry)).toBe(false);
      fireEvent.click(retry);
      expect(retryAudioTranscription).toHaveBeenCalledWith("audio-rec-1");
    });

    it("says what a transcription ended in, never on mount", async () => {
      mockUseAudioTranscriptionFeature.mockReturnValue({ enabled: true });
      stage([recording("completed")]);
      const view = await renderComposer({ chatId: "chat-1" });
      expect(audioLive()).toBeEmptyDOMElement();

      stage([recording("transcribing")]);
      view.rerenderComposer();
      expect(audioLive()).toBeEmptyDOMElement();

      stage([recording("completed", { transcript: "Hello." })]);
      view.rerenderComposer();
      expect(audioLive()).toHaveTextContent(
        "audio-recording-20261020-1200.wav: transcript ready.",
      );

      stage([recording("processing")]);
      view.rerenderComposer();
      stage([recording("failed")]);
      view.rerenderComposer();
      expect(audioLive()).toHaveTextContent(
        "audio-recording-20261020-1200.wav: couldn't transcribe.",
      );
    });

    it("cancels a recording from its tile while it records, without asking", async () => {
      const removeRecordedAudioFile = vi.fn();
      const handleRemoveFile = vi.fn();
      const confirm = vi.spyOn(window, "confirm");
      mockUseAudioTranscriptionRecorder.mockReturnValue({
        ...mockUseAudioTranscriptionRecorder(),
        isRecording: true,
        removeRecordedAudioFile,
      });
      stage([recording("recording")]);
      mockUseChatInputHandlers.mockReturnValue({
        ...mockUseChatInputHandlers(),
        handleRemoveFile,
      });
      await renderComposer({ onFilePreview: vi.fn() });

      expect(screen.getByRole("textbox")).toBeDisabled();
      const cancel = screen.getByRole("button", {
        name: "Cancel transcription: audio-recording-20261020-1200.wav",
      });
      expect(cancel).toBeEnabled();
      fireEvent.click(cancel);

      expect(confirm).not.toHaveBeenCalled();
      expect(removeRecordedAudioFile).toHaveBeenCalledWith("audio-rec-1");
      expect(handleRemoveFile).toHaveBeenCalledWith("audio-rec-1");
    });

    it("still asks before removing a transcribed recording", async () => {
      const handleRemoveFile = vi.fn();
      const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
      stage([recording("completed", { transcript: "Hello." })]);
      mockUseChatInputHandlers.mockReturnValue({
        ...mockUseChatInputHandlers(),
        handleRemoveFile,
      });
      await renderComposer();

      fireEvent.click(
        screen.getByRole("button", {
          name: "Remove audio-recording-20261020-1200.wav",
        }),
      );

      expect(confirm).toHaveBeenCalled();
      expect(handleRemoveFile).not.toHaveBeenCalled();
    });

    it("shows a stopped recording's length from the recorder and keeps Send off until the transcript is ready", async () => {
      mockUseAudioTranscriptionRecorder.mockReturnValue({
        ...mockUseAudioTranscriptionRecorder(),
        recordedDurationsMs: { "audio-rec-1": 38_290 },
      });
      stage([
        recording("recording", {
          chunks: [{ status: "completed", end_ms: 30_000 }],
        }),
      ]);
      const onFilePreview = vi.fn();
      await renderComposer({ onFilePreview });

      const tile = document.querySelector<HTMLElement>(
        '[data-ui="attachment-tile"]',
      )!;
      expect(
        tile.querySelector('[data-ui="attachment-tile-meta"]'),
      ).toHaveTextContent("Transcribing · 0:38");
      expect(screen.getByRole("textbox")).toBeEnabled();
      fireEvent.change(screen.getByRole("textbox"), {
        target: { value: "Summarise it." },
      });
      expect(screen.getByTestId("chat-input-send-message")).toBeDisabled();

      fireEvent.click(
        screen.getByRole("button", {
          name: "Preview attachment audio-recording-20261020-1200.wav, Transcribing · 0:38",
        }),
      );
      expect(onFilePreview).toHaveBeenCalledWith(
        expect.objectContaining({
          id: "audio-rec-1",
          audio_transcription: expect.objectContaining({
            recorded_duration_ms: 38_290,
          }),
        }),
      );
    });

    it("counts a running recording up from the recorder and shows its latest words instead of its name", async () => {
      mockUseAudioTranscriptionRecorder.mockReturnValue({
        ...mockUseAudioTranscriptionRecorder(),
        liveRecordingDuration: {
          fileUploadId: "audio-rec-1",
          durationMs: 41_400,
        },
      });
      stage([
        recording("recording", {
          chunks: [
            {
              status: "completed",
              end_ms: 30_000,
              transcript: "This is what I said first.",
            },
          ],
        }),
      ]);
      const onFilePreview = vi.fn();
      await renderComposer({ onFilePreview });

      const tile = document.querySelector<HTMLElement>(
        '[data-ui="attachment-tile"]',
      )!;
      expect(
        tile.querySelector('[data-ui="attachment-tile-meta"]'),
      ).toHaveTextContent("Recording · 0:41");
      expect(
        tile.querySelector('[data-ui="attachment-tile-excerpt"]'),
      ).toHaveTextContent("This is what I said first.");
      expect(tile).not.toHaveTextContent("audio-recording-20261020-1200.wav");

      fireEvent.click(
        screen.getByRole("button", {
          name: "More: audio-recording-20261020-1200.wav, Recording · 0:41",
        }),
      );
      expect(onFilePreview).toHaveBeenCalledWith(
        expect.objectContaining({ id: "audio-rec-1" }),
      );
    });

    it("says a recording that left the composer while in progress was canceled", async () => {
      mockUseAudioTranscriptionFeature.mockReturnValue({ enabled: true });
      stage([recording("transcribing")]);
      const view = await renderComposer({ chatId: "chat-1" });
      expect(audioLive()).toBeEmptyDOMElement();

      stage([]);
      view.rerenderComposer();
      expect(audioLive()).toHaveTextContent(
        "audio-recording-20261020-1200.wav: transcription canceled.",
      );
    });

    it("hands a kit's attachment slot the retry controls, with or without the lane", async () => {
      const slotProps = vi.fn();
      componentRegistry.ChatInputAttachmentPreview = function KitFiles(
        props: ChatInputAttachmentPreviewProps,
      ) {
        slotProps(props);
        return <div data-testid="kit-files" />;
      };
      mockUseAudioTranscriptionRecorder.mockReturnValue({
        ...mockUseAudioTranscriptionRecorder(),
        retryingAudioFileId: "audio-rec-1",
        hasRecordedAudioFile: (id: string) => id === "audio-rec-1",
      });
      try {
        stage([recording("failed")]);
        const view = await renderComposer();
        const legacy = slotProps.mock.calls.at(-1)?.[0] as
          | ChatInputAttachmentPreviewProps
          | undefined;
        expect(legacy?.audioTranscription?.canRetry("audio-rec-1")).toBe(true);
        expect(legacy?.audioTranscription?.canRetry("other")).toBe(false);
        expect(legacy?.audioTranscription?.retryingFileId).toBe("audio-rec-1");
        view.unmount();

        await renderComposer({ contextItems: [] });
        const lane = slotProps.mock.calls.at(-1)?.[0] as
          | ChatInputAttachmentPreviewProps
          | undefined;
        expect(lane?.sharedHeightCap).toBe(true);
        expect(lane?.audioTranscription?.canRetry("audio-rec-1")).toBe(true);
      } finally {
        componentRegistry.ChatInputAttachmentPreview = null;
      }
    });
  });

  it("shows the dictation button when audio dictation is enabled", async () => {
    const queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    });

    mockUseUploadFeature.mockReturnValue({ enabled: false });
    mockUseAudioDictationFeature.mockReturnValue({ enabled: true });

    const onSendMessage = vi.fn();
    const { i18n } = await import("@lingui/core");
    render(
      <QueryClientProvider client={queryClient}>
        <I18nProvider i18n={i18n}>
          <ChatInput onSendMessage={onSendMessage} />
        </I18nProvider>
      </QueryClientProvider>,
    );

    expect(screen.getByTestId("chat-input-record-audio")).toBeInTheDocument();
    expect(screen.getByTestId("chat-input-record-audio")).toHaveAccessibleName(
      "Start dictation",
    );
    expect(screen.getByTestId("chat-input-record-audio")).not.toHaveTextContent(
      "Record",
    );
  });

  it("shows an audio-level dictation waveform that swaps to stop affordance", async () => {
    const queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    });

    mockUseUploadFeature.mockReturnValue({ enabled: false });
    mockUseAudioDictationFeature.mockReturnValue({ enabled: true });
    mockUseAudioDictationRecorder.mockReturnValue({
      isDictating: true,
      isDictationStarting: false,
      isDictationCompleting: false,
      // Real audio is flowing — the waveform shows at full opacity and
      // the status announces active dictation (when false, the button
      // dims and announces the mic warm-up instead).
      isCapturingAudio: true,
      dictationError: null,
      setDictationError: vi.fn(),
      dictationBars: [2, 5, 8, 5, 2],
      toggleDictation: vi.fn(),
    });

    const { i18n } = await import("@lingui/core");
    render(
      <QueryClientProvider client={queryClient}>
        <I18nProvider i18n={i18n}>
          <ChatInput onSendMessage={vi.fn()} />
        </I18nProvider>
      </QueryClientProvider>,
    );

    const button = screen.getByTestId("chat-input-record-audio");
    const waveform = screen.getByTestId("chat-input-dictation-waveform");
    const stopIcon = screen.getByTestId("chat-input-dictation-stop-icon");

    expect(button).toHaveAccessibleName("Stop dictation");
    expect(button).toHaveClass("group", "relative", "overflow-hidden");
    expect(waveform).toHaveClass(
      "group-hover:opacity-0",
      "group-focus-visible:opacity-0",
    );
    expect(waveform.children[2]).toHaveClass(
      "motion-safe:transition-[height]",
      "motion-safe:duration-75",
    );
    expect(waveform.children[2]).not.toHaveClass("dictation-wave-bar");
    expect(waveform.children[2]).toHaveStyle({ height: "14px" });
    expect(stopIcon).toHaveClass(
      "group-hover:opacity-100",
      "group-focus-visible:opacity-100",
    );
    expect(stopIcon).toHaveTextContent("stop");

    const statusNodes = screen
      .getAllByRole("status", { hidden: true })
      .map((node) => node.textContent);
    expect(statusNodes).toContain("Dictating audio");
  });

  it("shows a loading indicator while dictation is finishing", async () => {
    const queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    });

    mockUseAudioDictationFeature.mockReturnValue({ enabled: true });
    mockUseAudioDictationRecorder.mockReturnValue({
      isDictating: false,
      isDictationStarting: false,
      isDictationCompleting: true,
      dictationError: null,
      setDictationError: vi.fn(),
      dictationBars: [2, 2, 2, 2, 2],
      toggleDictation: vi.fn(),
    });

    const { i18n } = await import("@lingui/core");
    render(
      <QueryClientProvider client={queryClient}>
        <I18nProvider i18n={i18n}>
          <ChatInput onSendMessage={vi.fn()} />
        </I18nProvider>
      </QueryClientProvider>,
    );

    const button = screen.getByTestId("chat-input-record-audio");
    const textarea = screen.getByPlaceholderText("Type a message...");
    fireEvent.change(textarea, { target: { value: "Pending text" } });

    expect(button).toHaveAccessibleName("Finishing dictation");
    expect(button).toBeDisabled();
    expect(screen.getByTestId("chat-input-send-message")).toBeDisabled();
    expect(button).toHaveAttribute("aria-busy", "true");
    expect(button.querySelector('[data-ui="spinner"]')).not.toBeNull();
  });

  it("does not show the record button when audio dictation is disabled", async () => {
    const queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    });

    mockUseUploadFeature.mockReturnValue({ enabled: true });
    mockUseAudioDictationFeature.mockReturnValue({ enabled: false });

    const onSendMessage = vi.fn();
    const { i18n } = await import("@lingui/core");
    render(
      <QueryClientProvider client={queryClient}>
        <I18nProvider i18n={i18n}>
          <ChatInput onSendMessage={onSendMessage} />
        </I18nProvider>
      </QueryClientProvider>,
    );

    expect(
      screen.queryByTestId("chat-input-record-audio"),
    ).not.toBeInTheDocument();
  });

  it("appends completed dictation chunks to the current textarea text", async () => {
    const queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    });

    mockUseAudioDictationFeature.mockReturnValue({ enabled: true });

    const onSendMessage = vi.fn();
    const { i18n } = await import("@lingui/core");
    render(
      <QueryClientProvider client={queryClient}>
        <I18nProvider i18n={i18n}>
          <ChatInput onSendMessage={onSendMessage} />
        </I18nProvider>
      </QueryClientProvider>,
    );

    const textarea = screen.getByPlaceholderText("Type a message...");
    fireEvent.change(textarea, { target: { value: "Existing" } });
    fireEvent.click(screen.getByTestId("chat-input-record-audio"));

    const dictationOptions =
      mockUseAudioDictationRecorder.mock.calls.at(-1)?.[0];
    await act(async () => {
      dictationOptions.onTranscriptChunk({
        chunkIndex: 0,
        transcript: " dictated text ",
      });
    });

    expect(textarea).toHaveValue("Existing dictated text");
  });

  it("remembers which words of a sent message were dictated, not typed", async () => {
    mockUseAudioDictationFeature.mockReturnValue({ enabled: true });
    mockUseChatInputHandlers.mockReturnValue({
      attachedFiles: [],
      fileError: null,
      setFileError: vi.fn(),
      handleFilesUploaded: vi.fn(),
      handleRemoveFile: vi.fn(),
      handleRemoveAllFiles: vi.fn(),
      setAttachedFiles: vi.fn(),
      createSubmitHandler:
        (
          message: string,
          _attachedFiles: FileUploadItem[],
          innerOnSend: (message: string) => void,
        ) =>
        (event: FormEvent) => {
          event.preventDefault();
          innerOnSend(message.trim());
        },
    });
    const onSendMessage = vi.fn();
    const { i18n } = await import("@lingui/core");
    render(
      <QueryClientProvider client={new QueryClient()}>
        <I18nProvider i18n={i18n}>
          <ChatInput onSendMessage={onSendMessage} />
        </I18nProvider>
      </QueryClientProvider>,
    );

    const textarea = screen.getByPlaceholderText("Type a message...");
    fireEvent.change(textarea, { target: { value: "Typed first:" } });
    fireEvent.click(screen.getByTestId("chat-input-record-audio"));
    const dictationOptions =
      mockUseAudioDictationRecorder.mock.calls.at(-1)?.[0];
    await act(async () => {
      dictationOptions.onTranscriptChunk({
        chunkIndex: 0,
        transcript: "the dictated words",
      });
    });
    fireEvent.keyDown(textarea, { key: "Enter", shiftKey: false });

    expect(onSendMessage).toHaveBeenCalled();
    const sessionId =
      useComposeSessionStore.getState().sessionIdByChatKey["__new-chat__"];
    expect(
      dictatedTurnFor(sessionId ?? "", "Typed first: the dictated words"),
    ).toEqual({
      text: "Typed first: the dictated words",
      passages: ["the dictated words"],
      whole: false,
    });
  });

  it("lets a host app play a haptic for a dictation tap and a sent message", async () => {
    const shellRequest = installHostShell({ haptics: 1 });
    try {
      mockUseAudioDictationFeature.mockReturnValue({ enabled: true });
      mockUseChatInputHandlers.mockReturnValue({
        attachedFiles: [],
        fileError: null,
        setFileError: vi.fn(),
        handleFilesUploaded: vi.fn(),
        handleRemoveFile: vi.fn(),
        handleRemoveAllFiles: vi.fn(),
        setAttachedFiles: vi.fn(),
        createSubmitHandler:
          (
            message: string,
            _attachedFiles: FileUploadItem[],
            innerOnSend: (message: string) => void,
          ) =>
          (event: FormEvent) => {
            event.preventDefault();
            innerOnSend(message.trim());
          },
      });
      const onSendMessage = vi.fn();
      const { i18n } = await import("@lingui/core");
      render(
        <QueryClientProvider client={new QueryClient()}>
          <I18nProvider i18n={i18n}>
            <ChatInput onSendMessage={onSendMessage} />
          </I18nProvider>
        </QueryClientProvider>,
      );
      const haptics = () =>
        shellRequest.mock.calls.filter(([method]) => method === "haptics.play");

      const textarea = screen.getByPlaceholderText("Type a message...");
      fireEvent.change(textarea, { target: { value: "Hello" } });
      expect(haptics()).toHaveLength(0);
      fireEvent.click(screen.getByTestId("chat-input-record-audio"));
      expect(haptics()).toEqual([["haptics.play", { kind: "light" }]]);
      fireEvent.keyDown(textarea, { key: "Enter", shiftKey: false });
      expect(onSendMessage).toHaveBeenCalled();
      expect(haptics()).toEqual([
        ["haptics.play", { kind: "light" }],
        ["haptics.play", { kind: "light" }],
      ]);
    } finally {
      removeHostShell();
    }
  });

  describe("textarea scroll during dictation", () => {
    const renderDictatingTextarea = async () => {
      mockUseAudioDictationFeature.mockReturnValue({ enabled: true });
      const { i18n } = await import("@lingui/core");
      render(
        <QueryClientProvider client={new QueryClient()}>
          <I18nProvider i18n={i18n}>
            <ChatInput onSendMessage={vi.fn()} />
          </I18nProvider>
        </QueryClientProvider>,
      );

      const textarea =
        screen.getByPlaceholderText<HTMLTextAreaElement>("Type a message...");
      // jsdom has no layout, so derive scrollHeight from the content.
      Object.defineProperty(textarea, "scrollHeight", {
        configurable: true,
        get: () => textarea.value.length * 20,
      });
      fireEvent.change(textarea, { target: { value: "Existing" } });
      fireEvent.click(screen.getByTestId("chat-input-record-audio"));
      mockUseAudioDictationRecorder.mockReturnValue({
        ...mockUseAudioDictationRecorder.mock.results.at(-1)?.value,
        isDictating: true,
      });

      const sendChunk = (chunkIndex: number, transcript: string) =>
        act(async () => {
          mockUseAudioDictationRecorder.mock.calls
            .at(-1)?.[0]
            .onTranscriptChunk({ chunkIndex, transcript });
        });

      return { textarea, sendChunk };
    };

    it("follows dictated text to the end of the textarea", async () => {
      const { textarea, sendChunk } = await renderDictatingTextarea();
      expect(textarea.scrollTop).toBe(0);

      await sendChunk(0, "first");
      expect(textarea).toHaveValue("Existing first");
      expect(textarea.scrollTop).toBe(textarea.scrollHeight);

      await sendChunk(1, "second");
      expect(textarea).toHaveValue("Existing first second");
      expect(textarea.scrollTop).toBe(textarea.scrollHeight);
    });

    it("leaves the scroll position alone for typing, empty chunks, and after the user scrolls up", async () => {
      const { textarea, sendChunk } = await renderDictatingTextarea();
      await sendChunk(0, "first");
      textarea.scrollTop = 100;

      fireEvent.change(textarea, { target: { value: "Edited first" } });
      expect(textarea.scrollTop).toBe(100);

      await sendChunk(1, "");
      fireEvent.change(textarea, { target: { value: "Edited first!" } });
      expect(textarea.scrollTop).toBe(100);

      await sendChunk(2, "second");
      expect(textarea).toHaveValue("Edited first! second");
      expect(textarea.scrollTop).toBe(100);
    });
  });

  it("warns before removing an audio attachment", async () => {
    const queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    });
    const removeFile = vi.fn();
    const attachedFiles = [
      {
        id: "audio-file-3",
        filename: "conference-call.mp3",
        download_url: "/files/conference-call.mp3",
        preview_url: undefined,
        file_contents_unavailable_missing_permissions: false,
        file_capability: {
          extensions: ["mp3"],
          id: "audio",
          mime_types: ["audio/mpeg"],
          operations: ["extract_text"],
        },
        audio_transcription: {
          status: "completed",
          transcript: "Transcript ready.",
        },
      },
    ] as unknown as FileUploadItem[];

    mockUseChatInputHandlers.mockReturnValue({
      attachedFiles,
      fileError: null,
      setFileError: vi.fn(),
      handleFilesUploaded: vi.fn(),
      handleRemoveFile: removeFile,
      handleRemoveAllFiles: vi.fn(),
      setAttachedFiles: vi.fn(),
      createSubmitHandler: () => (event: FormEvent) => event.preventDefault(),
    });

    const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(false);
    const onSendMessage = vi.fn();
    const { i18n } = await import("@lingui/core");
    render(
      <QueryClientProvider client={queryClient}>
        <I18nProvider i18n={i18n}>
          <ChatInput onSendMessage={onSendMessage} />
        </I18nProvider>
      </QueryClientProvider>,
    );

    fireEvent.click(screen.getByTestId("remove-file-audio-file-3"));
    expect(confirmSpy).toHaveBeenCalledTimes(1);
    expect(removeFile).not.toHaveBeenCalled();
    confirmSpy.mockRestore();
  });

  it("does remove an audio attachment when confirmation is accepted", async () => {
    const queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    });
    const removeFile = vi.fn();
    const attachedFiles = [
      {
        id: "audio-file-4",
        filename: "interview.mp3",
        download_url: "/files/interview.mp3",
        preview_url: undefined,
        file_contents_unavailable_missing_permissions: false,
        file_capability: {
          extensions: ["mp3"],
          id: "audio",
          mime_types: ["audio/mpeg"],
          operations: ["extract_text"],
        },
        audio_transcription: {
          status: "completed",
          transcript: "Transcript ready.",
        },
      },
    ] as unknown as FileUploadItem[];

    mockUseChatInputHandlers.mockReturnValue({
      attachedFiles,
      fileError: null,
      setFileError: vi.fn(),
      handleFilesUploaded: vi.fn(),
      handleRemoveFile: removeFile,
      handleRemoveAllFiles: vi.fn(),
      setAttachedFiles: vi.fn(),
      createSubmitHandler: () => (event: FormEvent) => event.preventDefault(),
    });

    const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(true);
    const onSendMessage = vi.fn();
    const { i18n } = await import("@lingui/core");
    render(
      <QueryClientProvider client={queryClient}>
        <I18nProvider i18n={i18n}>
          <ChatInput onSendMessage={onSendMessage} />
        </I18nProvider>
      </QueryClientProvider>,
    );

    fireEvent.click(screen.getByTestId("remove-file-audio-file-4"));
    expect(removeFile).toHaveBeenCalledWith("audio-file-4");
    confirmSpy.mockRestore();
  });

  describe("audio mode button (conversational dictation)", () => {
    it.each([
      { speechEnabled: true, preference: true },
      { speechEnabled: true, preference: false },
      { speechEnabled: false, preference: true },
    ])(
      "speaks replies on entering audio mode without a button (voice configured=$speechEnabled, replies setting=$preference)",
      async ({ speechEnabled, preference }) => {
        const resume = vi.fn(async () => {});
        mockFetchReplySpeechStyle.mockClear();
        const AudioContextMock = vi.fn(function () {
          return { resume, state: "running" };
        });
        vi.stubGlobal("AudioContext", AudioContextMock);
        // A notice left from an earlier session.
        useSpeechPlayback.setState({ enabled: preference, blocked: true });
        mockUseAudioConversationalFeature.mockReturnValue({
          enabled: true,
          speechEnabled,
          maxRecordingDurationSeconds: 1200,
        });
        const queryClient = new QueryClient({
          defaultOptions: { queries: { retry: false } },
        });
        const { i18n } = await import("@lingui/core");
        render(
          <QueryClientProvider client={queryClient}>
            <I18nProvider i18n={i18n}>
              <ChatInput onSendMessage={vi.fn()} />
            </I18nProvider>
          </QueryClientProvider>,
        );

        fireEvent.click(screen.getByTestId("chat-input-audio-mode-start"));

        // The setting decides; the composer has no switch of its own.
        expect(screen.queryByRole("button", { name: "Audio-back" })).toBeNull();
        expect(useSpeechPlayback.getState().enabled).toBe(preference);
        // Unlocked from the click wherever a voice is configured, so turning
        // replies on during the mode still plays them; the settings are
        // asked again.
        await waitFor(() =>
          expect(useSpeechPlayback.getState().blocked).toBe(!speechEnabled),
        );
        expect(mockFetchReplySpeechStyle).toHaveBeenCalledTimes(
          speechEnabled ? 1 : 0,
        );
      },
    );

    it("hands a conversation's audio to an app shell that offers it before the voice unlocks, and takes it back with audio mode", async () => {
      const AudioContextMock = vi.fn(function () {
        return { resume: vi.fn(async () => {}), state: "running" };
      });
      vi.stubGlobal("AudioContext", AudioContextMock);
      const request = installHostShell(
        { voiceAudio: 1 },
        shellAnswers({
          "voiceAudio.open": { sampleRate: 16000, frameSamples: 512 },
          "voiceAudio.stop": { unplayed: [] },
          "voiceAudio.close": null,
        }),
      );
      try {
        useSpeechPlayback.setState({ enabled: true, blocked: true });
        mockUseAudioConversationalFeature.mockReturnValue({
          enabled: true,
          speechEnabled: true,
          maxRecordingDurationSeconds: 1200,
        });
        const onAudioModeChange = vi.fn();
        const queryClient = new QueryClient({
          defaultOptions: { queries: { retry: false } },
        });
        const { i18n } = await import("@lingui/core");
        const composer = (audioMode: boolean) => (
          <QueryClientProvider client={queryClient}>
            <I18nProvider i18n={i18n}>
              <ChatInput
                onSendMessage={vi.fn()}
                controlledIsAudioMode={audioMode}
                onControlledIsAudioModeChange={onAudioModeChange}
              />
            </I18nProvider>
          </QueryClientProvider>
        );
        const { rerender } = render(composer(false));
        // A context an earlier test left must not be what the voice plays on.
        const leftover = playbackContext();
        const resumed = leftover
          ? vi.spyOn(leftover as AudioContext, "resume")
          : undefined;

        fireEvent.click(screen.getByTestId("chat-input-audio-mode-start"));
        await waitFor(() =>
          expect(request).toHaveBeenCalledWith("voiceAudio.open", {
            startBufferMs: 400,
            startMaxWaitMs: 350,
          }),
        );
        rerender(composer(true));
        await waitFor(() =>
          expect(playbackContext()).toBeInstanceOf(ShellVoiceAudio),
        );
        await act(async () => {});
        expect(useSpeechPlayback.getState().blocked).toBe(false);
        expect(AudioContextMock).not.toHaveBeenCalled();
        expect(resumed?.mock.calls ?? []).toHaveLength(0);
        resumed?.mockRestore();

        rerender(composer(false));
        await waitFor(() =>
          expect(request).toHaveBeenCalledWith("voiceAudio.close", undefined),
        );
        expect(shellVoiceAudio()).toBeNull();
      } finally {
        closeShellVoiceAudio();
        removeHostShell();
        vi.unstubAllGlobals();
      }
    });

    it("keeps a conversation's audio in the page where the deployment turns the app shell's voice off", async () => {
      const request = installHostShell(
        { voiceAudio: 1 },
        shellAnswers({ "voiceAudio.open": {}, "voiceAudio.close": null }),
      );
      try {
        mockUseAudioConversationalFeature.mockReturnValue({
          enabled: true,
          speechEnabled: true,
          maxRecordingDurationSeconds: 1200,
          shellVoice: false,
        });
        const { i18n } = await import("@lingui/core");
        render(
          <QueryClientProvider client={new QueryClient()}>
            <I18nProvider i18n={i18n}>
              <ChatInput onSendMessage={vi.fn()} />
            </I18nProvider>
          </QueryClientProvider>,
        );

        fireEvent.click(screen.getByTestId("chat-input-audio-mode-start"));
        await waitFor(() =>
          expect(useSpeechPlayback.getState().conversational).toBe(true),
        );
        expect(
          request.mock.calls.filter(([method]) => method === "voiceAudio.open"),
        ).toHaveLength(0);
        expect(shellVoiceAudio()).toBeNull();
      } finally {
        closeShellVoiceAudio();
        removeHostShell();
      }
    });

    const createSubmitHandlerThatSends =
      (
        message: string,
        attachedFiles: FileUploadItem[],
        innerOnSendMessage: (message: string, inputFileIds?: string[]) => void,
        isLoading: boolean,
        disabled: boolean,
        resetMessage: () => void,
      ) =>
      (event: FormEvent) => {
        event.preventDefault();
        if (isLoading || disabled) return;
        const trimmed = message.trim();
        const fileIds = attachedFiles.map((file) => file.id);
        if (trimmed || fileIds.length > 0) {
          innerOnSendMessage(trimmed, fileIds.length > 0 ? fileIds : undefined);
          resetMessage();
        }
      };

    it("shows the audio-mode button instead of send when input is empty", async () => {
      const queryClient = new QueryClient({
        defaultOptions: {
          queries: { retry: false },
          mutations: { retry: false },
        },
      });
      mockUseAudioConversationalFeature.mockReturnValue({
        enabled: true,
        maxRecordingDurationSeconds: 1200,
      });

      const { i18n } = await import("@lingui/core");
      render(
        <QueryClientProvider client={queryClient}>
          <I18nProvider i18n={i18n}>
            <ChatInput onSendMessage={vi.fn()} />
          </I18nProvider>
        </QueryClientProvider>,
      );

      expect(
        screen.getByTestId("chat-input-audio-mode-start"),
      ).toBeInTheDocument();
      expect(
        screen.queryByTestId("chat-input-send-message"),
      ).not.toBeInTheDocument();
    });

    it("flips to the send button when the user types and back when cleared", async () => {
      const queryClient = new QueryClient({
        defaultOptions: {
          queries: { retry: false },
          mutations: { retry: false },
        },
      });
      mockUseAudioConversationalFeature.mockReturnValue({
        enabled: true,
        maxRecordingDurationSeconds: 1200,
      });

      const { i18n } = await import("@lingui/core");
      render(
        <QueryClientProvider client={queryClient}>
          <I18nProvider i18n={i18n}>
            <ChatInput onSendMessage={vi.fn()} />
          </I18nProvider>
        </QueryClientProvider>,
      );

      const textarea = screen.getByPlaceholderText("Type a message...");
      fireEvent.change(textarea, { target: { value: "hi" } });

      expect(screen.getByTestId("chat-input-send-message")).toBeInTheDocument();
      expect(
        screen.queryByTestId("chat-input-audio-mode-start"),
      ).not.toBeInTheDocument();

      fireEvent.change(textarea, { target: { value: "" } });

      expect(
        screen.getByTestId("chat-input-audio-mode-start"),
      ).toBeInTheDocument();
      expect(
        screen.queryByTestId("chat-input-send-message"),
      ).not.toBeInTheDocument();
    });

    it("does not show the audio-mode button when conversational audio is disabled", async () => {
      const queryClient = new QueryClient({
        defaultOptions: {
          queries: { retry: false },
          mutations: { retry: false },
        },
      });

      const { i18n } = await import("@lingui/core");
      render(
        <QueryClientProvider client={queryClient}>
          <I18nProvider i18n={i18n}>
            <ChatInput onSendMessage={vi.fn()} />
          </I18nProvider>
        </QueryClientProvider>,
      );

      expect(
        screen.queryByTestId("chat-input-audio-mode-start"),
      ).not.toBeInTheDocument();
      expect(screen.getByTestId("chat-input-send-message")).toBeInTheDocument();
    });

    it("starts conversational dictation only after audio mode is rendered", async () => {
      const queryClient = new QueryClient({
        defaultOptions: {
          queries: { retry: false },
          mutations: { retry: false },
        },
      });
      const toggleDictation = vi.fn();
      const onAudioModeChange = vi.fn();
      mockUseAudioDictationFeature.mockReturnValue({
        enabled: true,
        maxRecordingDurationSeconds: 1200,
      });
      mockUseAudioConversationalFeature.mockReturnValue({
        enabled: true,
        maxRecordingDurationSeconds: 1200,
      });
      mockUseAudioDictationRecorder.mockReturnValue({
        isDictating: false,
        isDictationStarting: false,
        isDictationCompleting: false,
        isCapturingAudio: false,
        dictationError: null,
        setDictationError: vi.fn(),
        dictationBars: [2, 2, 2, 2, 2],
        toggleDictation,
      });

      const { i18n } = await import("@lingui/core");
      const { rerender } = render(
        <QueryClientProvider client={queryClient}>
          <I18nProvider i18n={i18n}>
            <ChatInput
              onSendMessage={vi.fn()}
              controlledIsAudioMode={false}
              onControlledIsAudioModeChange={onAudioModeChange}
            />
          </I18nProvider>
        </QueryClientProvider>,
      );

      fireEvent.click(screen.getByTestId("chat-input-audio-mode-start"));
      expect(onAudioModeChange).toHaveBeenCalledWith(true);
      expect(toggleDictation).not.toHaveBeenCalled();
      expect(
        mockUseAudioDictationRecorder.mock.calls.at(-1)?.[0],
      ).toMatchObject({
        vadAutoStopEnabled: false,
      });

      rerender(
        <QueryClientProvider client={queryClient}>
          <I18nProvider i18n={i18n}>
            <ChatInput
              onSendMessage={vi.fn()}
              controlledIsAudioMode={true}
              onControlledIsAudioModeChange={onAudioModeChange}
            />
          </I18nProvider>
        </QueryClientProvider>,
      );

      await waitFor(() => expect(toggleDictation).toHaveBeenCalledTimes(1));
      expect(
        mockUseAudioDictationRecorder.mock.calls.at(-1)?.[0],
      ).toMatchObject({
        vadAutoStopEnabled: true,
      });
    });

    it("listens again only once the page is shown after a phone lock ended the turn", async () => {
      const queryClient = new QueryClient({
        defaultOptions: { queries: { retry: false } },
      });
      let listening = false;
      const toggleDictation = vi.fn();
      mockUseAudioDictationFeature.mockReturnValue({
        enabled: true,
        maxRecordingDurationSeconds: 1200,
      });
      mockUseAudioConversationalFeature.mockReturnValue({
        enabled: true,
        maxRecordingDurationSeconds: 1200,
      });
      mockUseAudioDictationRecorder.mockImplementation(() => ({
        isDictating: listening,
        isDictationStarting: false,
        isDictationCompleting: false,
        isCapturingAudio: listening,
        dictationError: null,
        setDictationError: vi.fn(),
        dictationBars: [2, 2, 2, 2, 2],
        toggleDictation,
      }));

      const { i18n } = await import("@lingui/core");
      const composer = (audioMode: boolean) => (
        <QueryClientProvider client={queryClient}>
          <I18nProvider i18n={i18n}>
            <ChatInput
              onSendMessage={vi.fn()}
              controlledIsAudioMode={audioMode}
              onControlledIsAudioModeChange={vi.fn()}
            />
          </I18nProvider>
        </QueryClientProvider>
      );
      const { rerender } = render(composer(false));
      fireEvent.click(screen.getByTestId("chat-input-audio-mode-start"));
      rerender(composer(true));
      await waitFor(() => expect(toggleDictation).toHaveBeenCalledTimes(1));
      listening = true;
      rerender(composer(true));

      const options = mockUseAudioDictationRecorder.mock.calls.at(-1)?.[0] as {
        onStoppedByHiddenPage?: () => void;
      };
      act(() => {
        setPageVisibility("hidden");
        listening = false;
        options.onStoppedByHiddenPage?.();
      });
      rerender(composer(true));
      expect(toggleDictation).toHaveBeenCalledTimes(1);

      act(() => setPageVisibility("visible"));
      await waitFor(() => expect(toggleDictation).toHaveBeenCalledTimes(2));
      vi.restoreAllMocks();
    });

    it("asks which audio mode to start when transcript and conversational modes are available", async () => {
      const queryClient = new QueryClient({
        defaultOptions: {
          queries: { retry: false },
          mutations: { retry: false },
        },
      });
      let vadAutoStopEnabledAtToggle: boolean | undefined;
      const toggleDictation = vi.fn(() => {
        vadAutoStopEnabledAtToggle =
          mockUseAudioDictationRecorder.mock.calls.at(-1)?.[0]
            ?.vadAutoStopEnabled;
      });
      const toggleAudioRecording = vi.fn();
      mockUseAudioTranscriptionFeature.mockReturnValue({
        enabled: true,
        maxRecordingDurationSeconds: 1200,
        showModelSelectorInAudioMode: false,
      });
      mockUseAudioDictationFeature.mockReturnValue({
        enabled: true,
        maxRecordingDurationSeconds: 1200,
      });
      mockUseAudioConversationalFeature.mockReturnValue({
        enabled: true,
        maxRecordingDurationSeconds: 1200,
      });
      mockUseAudioDictationRecorder.mockReturnValue({
        isDictating: false,
        isDictationStarting: false,
        isDictationCompleting: false,
        isCapturingAudio: false,
        dictationError: null,
        setDictationError: vi.fn(),
        dictationBars: [2, 2, 2, 2, 2],
        toggleDictation,
      });
      mockUseAudioTranscriptionRecorder.mockReturnValue({
        isRecording: false,
        isRecordingUpload: false,
        recordedDurationsMs: {},
        recordingError: null,
        setRecordingError: vi.fn(),
        recordingBars: [2, 2, 2, 2, 2],
        retryingAudioFileId: null,
        retryAudioTranscription: vi.fn(),
        removeRecordedAudioFile: vi.fn(),
        clearRecordedAudioFiles: vi.fn(),
        hasRecordedAudioFile: () => false,
        toggleAudioRecording,
      });

      const { i18n } = await import("@lingui/core");
      render(
        <QueryClientProvider client={queryClient}>
          <I18nProvider i18n={i18n}>
            <ChatInput onSendMessage={vi.fn()} />
          </I18nProvider>
        </QueryClientProvider>,
      );

      expect(screen.getByTestId("chat-input-record-audio")).toBeInTheDocument();
      expect(
        screen.queryByTestId("chat-input-record-audio-transcript"),
      ).not.toBeInTheDocument();

      fireEvent.click(screen.getByTestId("chat-input-audio-mode-start"));

      const audioModeToast = useToastStore
        .getState()
        .toasts.find(
          (toast) => toast.id === "chat-input-audio-mode-selector-toast",
        );
      expect(audioModeToast).toMatchObject({
        variant: "info",
        hideIcon: true,
        dedupeKey: "chat-input-audio-mode-selector",
        title: "Choose audio mode",
      });
      expect(audioModeToast?.actions?.map((action) => action.label)).toEqual([
        "Conversational",
        "Transcript",
      ]);

      act(() => {
        audioModeToast?.actions?.[0]?.onClick?.();
      });

      await waitFor(() => expect(toggleDictation).toHaveBeenCalledTimes(1));
      expect(vadAutoStopEnabledAtToggle).toBe(true);
      expect(toggleAudioRecording).not.toHaveBeenCalled();
    });

    it("starts transcript directly when transcription is the only audio mode option", async () => {
      const queryClient = new QueryClient({
        defaultOptions: {
          queries: { retry: false },
          mutations: { retry: false },
        },
      });
      const toggleAudioRecording = vi.fn();
      mockUseAudioTranscriptionFeature.mockReturnValue({
        enabled: true,
        maxRecordingDurationSeconds: 1200,
        showModelSelectorInAudioMode: false,
      });
      mockUseAudioDictationFeature.mockReturnValue({
        enabled: true,
        maxRecordingDurationSeconds: 1200,
      });
      mockUseAudioConversationalFeature.mockReturnValue({
        enabled: false,
        maxRecordingDurationSeconds: 1200,
      });
      mockUseAudioTranscriptionRecorder.mockReturnValue({
        isRecording: false,
        isRecordingUpload: false,
        recordedDurationsMs: {},
        recordingError: null,
        setRecordingError: vi.fn(),
        recordingBars: [2, 2, 2, 2, 2],
        retryingAudioFileId: null,
        retryAudioTranscription: vi.fn(),
        removeRecordedAudioFile: vi.fn(),
        clearRecordedAudioFiles: vi.fn(),
        hasRecordedAudioFile: () => false,
        toggleAudioRecording,
      });

      const { i18n } = await import("@lingui/core");
      render(
        <QueryClientProvider client={queryClient}>
          <I18nProvider i18n={i18n}>
            <ChatInput onSendMessage={vi.fn()} />
          </I18nProvider>
        </QueryClientProvider>,
      );

      fireEvent.click(screen.getByTestId("chat-input-audio-mode-start"));

      expect(
        useToastStore
          .getState()
          .toasts.some(
            (toast) => toast.id === "chat-input-audio-mode-selector-toast",
          ),
      ).toBe(false);
      expect(toggleAudioRecording).toHaveBeenCalledTimes(1);
    });

    it("starts transcript recording from the audio-mode selector", async () => {
      const queryClient = new QueryClient({
        defaultOptions: {
          queries: { retry: false },
          mutations: { retry: false },
        },
      });
      const toggleDictation = vi.fn();
      const toggleAudioRecording = vi.fn();
      mockUseAudioTranscriptionFeature.mockReturnValue({
        enabled: true,
        maxRecordingDurationSeconds: 1200,
        showModelSelectorInAudioMode: false,
      });
      mockUseAudioDictationFeature.mockReturnValue({
        enabled: true,
        maxRecordingDurationSeconds: 1200,
      });
      mockUseAudioConversationalFeature.mockReturnValue({
        enabled: true,
        maxRecordingDurationSeconds: 1200,
      });
      mockUseAudioDictationRecorder.mockReturnValue({
        isDictating: false,
        isDictationStarting: false,
        isDictationCompleting: false,
        isCapturingAudio: false,
        dictationError: null,
        setDictationError: vi.fn(),
        dictationBars: [2, 2, 2, 2, 2],
        toggleDictation,
      });
      mockUseAudioTranscriptionRecorder.mockReturnValue({
        isRecording: false,
        isRecordingUpload: false,
        recordedDurationsMs: {},
        recordingError: null,
        setRecordingError: vi.fn(),
        recordingBars: [2, 2, 2, 2, 2],
        retryingAudioFileId: null,
        retryAudioTranscription: vi.fn(),
        removeRecordedAudioFile: vi.fn(),
        clearRecordedAudioFiles: vi.fn(),
        hasRecordedAudioFile: () => false,
        toggleAudioRecording,
      });

      const { i18n } = await import("@lingui/core");
      render(
        <QueryClientProvider client={queryClient}>
          <I18nProvider i18n={i18n}>
            <ChatInput onSendMessage={vi.fn()} />
          </I18nProvider>
        </QueryClientProvider>,
      );

      fireEvent.click(screen.getByTestId("chat-input-audio-mode-start"));
      const audioModeToast = useToastStore
        .getState()
        .toasts.find(
          (toast) => toast.id === "chat-input-audio-mode-selector-toast",
        );
      act(() => {
        audioModeToast?.actions?.[1]?.onClick?.();
      });

      expect(toggleAudioRecording).toHaveBeenCalledTimes(1);
      expect(toggleDictation).not.toHaveBeenCalled();
      expect(
        screen.getByPlaceholderText("Type a message..."),
      ).toBeInTheDocument();
    });

    it("keeps the audio-mode button (in stop state) while listening", async () => {
      const queryClient = new QueryClient({
        defaultOptions: {
          queries: { retry: false },
          mutations: { retry: false },
        },
      });
      mockUseAudioDictationFeature.mockReturnValue({
        enabled: true,
        maxRecordingDurationSeconds: 1200,
      });
      mockUseAudioConversationalFeature.mockReturnValue({
        enabled: true,
        maxRecordingDurationSeconds: 1200,
      });
      mockUseAudioDictationRecorder.mockReturnValue({
        isDictating: true,
        isDictationStarting: false,
        isDictationCompleting: false,
        isCapturingAudio: true,
        dictationError: null,
        setDictationError: vi.fn(),
        dictationBars: [3, 6, 9, 6, 3],
        toggleDictation: vi.fn(),
      });

      const { i18n } = await import("@lingui/core");
      render(
        <QueryClientProvider client={queryClient}>
          <I18nProvider i18n={i18n}>
            <ChatInput
              onSendMessage={vi.fn()}
              controlledIsAudioMode={true}
              onControlledIsAudioModeChange={vi.fn()}
            />
          </I18nProvider>
        </QueryClientProvider>,
      );

      const stopButton = screen.getByTestId("chat-input-audio-mode-stop");
      expect(stopButton).toBeInTheDocument();
      expect(stopButton).toHaveAccessibleName("Stop audio mode");
      expect(
        screen.getByTestId("chat-input-audio-mode-recording-waveform"),
      ).toBeInTheDocument();
      // Ending the conversation is the ×, not the square that stops an answer.
      expect(
        screen.getByTestId("chat-input-audio-mode-stop-icon"),
      ).toHaveTextContent("close");
    });

    it("shows the cancel-generation button (not audio-mode) while a response is pending", async () => {
      const queryClient = new QueryClient({
        defaultOptions: {
          queries: { retry: false },
          mutations: { retry: false },
        },
      });
      mockUseAudioTranscriptionFeature.mockReturnValue({
        enabled: true,
        maxRecordingDurationSeconds: 1200,
      });
      mockUseChatContext.mockReturnValue({
        isPendingResponse: true,
        isMessagingLoading: false,
        isUploading: false,
        cancelMessage: vi.fn(),
      });

      const { i18n } = await import("@lingui/core");
      render(
        <QueryClientProvider client={queryClient}>
          <I18nProvider i18n={i18n}>
            <ChatInput onSendMessage={vi.fn()} />
          </I18nProvider>
        </QueryClientProvider>,
      );

      expect(
        screen.getByTestId("chat-input-stop-generation"),
      ).toBeInTheDocument();
      expect(
        screen.queryByTestId("chat-input-audio-mode-start"),
      ).not.toBeInTheDocument();
    });

    it("shows a listening control in audio mode while a response is pending", async () => {
      const queryClient = new QueryClient({
        defaultOptions: {
          queries: { retry: false },
          mutations: { retry: false },
        },
      });
      const toggleDictation = vi.fn();
      mockUseAudioDictationFeature.mockReturnValue({
        enabled: true,
        maxRecordingDurationSeconds: 1200,
      });
      mockUseAudioConversationalFeature.mockReturnValue({
        enabled: true,
        maxRecordingDurationSeconds: 1200,
      });
      mockUseChatContext.mockReturnValue({
        isPendingResponse: true,
        isMessagingLoading: false,
        isUploading: false,
        cancelMessage: vi.fn(),
      });
      mockUseAudioDictationRecorder.mockReturnValue({
        isDictating: true,
        isDictationStarting: false,
        isDictationCompleting: false,
        isCapturingAudio: true,
        dictationError: null,
        setDictationError: vi.fn(),
        dictationBars: [3, 6, 9, 6, 3],
        toggleDictation,
      });

      const { i18n } = await import("@lingui/core");
      render(
        <QueryClientProvider client={queryClient}>
          <I18nProvider i18n={i18n}>
            <ChatInput
              onSendMessage={vi.fn()}
              controlledIsAudioMode={true}
              onControlledIsAudioModeChange={vi.fn()}
            />
          </I18nProvider>
        </QueryClientProvider>,
      );

      const listeningControl = screen.getByTestId(
        "chat-input-audio-mode-pending-recording",
      );
      expect(listeningControl).toBeInTheDocument();
      expect(listeningControl).toHaveAccessibleName("Stop audio mode");
      expect(
        screen.getByTestId("chat-input-audio-mode-pending-recording-waveform"),
      ).toBeInTheDocument();
      expect(
        screen.getByTestId("chat-input-stop-generation"),
      ).toBeInTheDocument();

      fireEvent.click(listeningControl);
      expect(toggleDictation).toHaveBeenCalledTimes(1);
    });

    it("hides the audio-mode button when only an attachment is present", async () => {
      const queryClient = new QueryClient({
        defaultOptions: {
          queries: { retry: false },
          mutations: { retry: false },
        },
      });
      mockUseAudioDictationFeature.mockReturnValue({
        enabled: true,
        maxRecordingDurationSeconds: 1200,
      });
      mockUseAudioConversationalFeature.mockReturnValue({
        enabled: true,
        maxRecordingDurationSeconds: 1200,
      });
      mockUseChatInputHandlers.mockReturnValue({
        attachedFiles: [
          {
            id: "f-1",
            filename: "notes.pdf",
            download_url: "/files/f-1",
          },
        ] as unknown as FileUploadItem[],
        fileError: null,
        setFileError: vi.fn(),
        handleFilesUploaded: vi.fn(),
        handleRemoveFile: vi.fn(),
        handleRemoveAllFiles: vi.fn(),
        setAttachedFiles: vi.fn(),
        createSubmitHandler: () => (event: FormEvent) => event.preventDefault(),
      });

      const { i18n } = await import("@lingui/core");
      render(
        <QueryClientProvider client={queryClient}>
          <I18nProvider i18n={i18n}>
            <ChatInput onSendMessage={vi.fn()} />
          </I18nProvider>
        </QueryClientProvider>,
      );

      expect(
        screen.queryByTestId("chat-input-audio-mode-start"),
      ).not.toBeInTheDocument();
      expect(screen.getByTestId("chat-input-send-message")).toBeInTheDocument();
    });

    it("hides the audio-mode button while regular dictation is active", async () => {
      const queryClient = new QueryClient({
        defaultOptions: {
          queries: { retry: false },
          mutations: { retry: false },
        },
      });
      mockUseAudioDictationFeature.mockReturnValue({
        enabled: true,
        maxRecordingDurationSeconds: 1200,
      });
      mockUseAudioConversationalFeature.mockReturnValue({
        enabled: true,
        maxRecordingDurationSeconds: 1200,
      });
      mockUseAudioDictationRecorder.mockReturnValue({
        isDictating: true,
        isDictationStarting: false,
        isDictationCompleting: false,
        isCapturingAudio: true,
        dictationError: null,
        setDictationError: vi.fn(),
        dictationBars: [2, 5, 8, 5, 2],
        toggleDictation: vi.fn(),
      });

      const { i18n } = await import("@lingui/core");
      render(
        <QueryClientProvider client={queryClient}>
          <I18nProvider i18n={i18n}>
            <ChatInput onSendMessage={vi.fn()} />
          </I18nProvider>
        </QueryClientProvider>,
      );

      expect(
        screen.queryByTestId("chat-input-audio-mode-start"),
      ).not.toBeInTheDocument();
    });

    it("hides the textarea and shows the exit button after entering audio mode", async () => {
      const queryClient = new QueryClient({
        defaultOptions: {
          queries: { retry: false },
          mutations: { retry: false },
        },
      });
      const toggleDictation = vi.fn();
      mockUseAudioDictationFeature.mockReturnValue({
        enabled: true,
        maxRecordingDurationSeconds: 1200,
      });
      mockUseAudioConversationalFeature.mockReturnValue({
        enabled: true,
        maxRecordingDurationSeconds: 1200,
      });
      mockUseAudioDictationRecorder.mockReturnValue({
        isDictating: false,
        isDictationStarting: false,
        isDictationCompleting: false,
        isCapturingAudio: false,
        dictationError: null,
        setDictationError: vi.fn(),
        dictationBars: [2, 2, 2, 2, 2],
        toggleDictation,
      });

      const { i18n } = await import("@lingui/core");
      render(
        <QueryClientProvider client={queryClient}>
          <I18nProvider i18n={i18n}>
            <ChatInput onSendMessage={vi.fn()} />
          </I18nProvider>
        </QueryClientProvider>,
      );

      expect(
        screen.getByPlaceholderText("Type a message..."),
      ).toBeInTheDocument();

      fireEvent.click(screen.getByTestId("chat-input-audio-mode-start"));

      await waitFor(() => expect(toggleDictation).toHaveBeenCalledTimes(1));
      expect(
        screen.queryByPlaceholderText("Type a message..."),
      ).not.toBeInTheDocument();
      // The audio-mode button is the one way out; no second exit button.
      expect(
        screen.getByRole("button", { name: "Stop audio mode" }),
      ).toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: "Exit audio mode" }),
      ).toBeNull();
    });

    it("hides the dictation button while in audio mode", async () => {
      const queryClient = new QueryClient({
        defaultOptions: {
          queries: { retry: false },
          mutations: { retry: false },
        },
      });
      mockUseAudioDictationFeature.mockReturnValue({
        enabled: true,
        maxRecordingDurationSeconds: 1200,
      });
      mockUseAudioConversationalFeature.mockReturnValue({
        enabled: true,
        maxRecordingDurationSeconds: 1200,
      });

      const { i18n } = await import("@lingui/core");
      render(
        <QueryClientProvider client={queryClient}>
          <I18nProvider i18n={i18n}>
            <ChatInput onSendMessage={vi.fn()} />
          </I18nProvider>
        </QueryClientProvider>,
      );

      expect(screen.getByTestId("chat-input-record-audio")).toBeInTheDocument();

      fireEvent.click(screen.getByTestId("chat-input-audio-mode-start"));

      expect(
        screen.queryByTestId("chat-input-record-audio"),
      ).not.toBeInTheDocument();
    });

    it("exits audio mode and stops active conversational dictation when the audio-mode button is clicked", async () => {
      const queryClient = new QueryClient({
        defaultOptions: {
          queries: { retry: false },
          mutations: { retry: false },
        },
      });
      const toggleDictation = vi.fn();
      mockUseAudioDictationFeature.mockReturnValue({
        enabled: true,
        maxRecordingDurationSeconds: 1200,
      });
      mockUseAudioConversationalFeature.mockReturnValue({
        enabled: true,
        maxRecordingDurationSeconds: 1200,
      });
      mockUseAudioDictationRecorder.mockReturnValue({
        isDictating: true,
        isDictationStarting: false,
        isDictationCompleting: false,
        isCapturingAudio: true,
        dictationError: null,
        setDictationError: vi.fn(),
        dictationBars: [3, 6, 9, 6, 3],
        toggleDictation,
      });

      const { i18n } = await import("@lingui/core");
      const { rerender } = render(
        <QueryClientProvider client={queryClient}>
          <I18nProvider i18n={i18n}>
            <ChatInput
              onSendMessage={vi.fn()}
              controlledIsAudioMode={true}
              onControlledIsAudioModeChange={vi.fn()}
            />
          </I18nProvider>
        </QueryClientProvider>,
      );

      fireEvent.click(screen.getByTestId("chat-input-audio-mode-stop"));
      expect(toggleDictation).toHaveBeenCalled();

      mockUseAudioDictationRecorder.mockReturnValue({
        isDictating: false,
        isDictationStarting: false,
        isDictationCompleting: false,
        isCapturingAudio: false,
        dictationError: null,
        setDictationError: vi.fn(),
        dictationBars: [2, 2, 2, 2, 2],
        toggleDictation,
      });
      rerender(
        <QueryClientProvider client={queryClient}>
          <I18nProvider i18n={i18n}>
            <ChatInput
              onSendMessage={vi.fn()}
              controlledIsAudioMode={false}
              onControlledIsAudioModeChange={vi.fn()}
            />
          </I18nProvider>
        </QueryClientProvider>,
      );

      expect(
        screen.queryByTestId("chat-input-audio-mode-stop"),
      ).not.toBeInTheDocument();
      expect(
        screen.getByPlaceholderText("Type a message..."),
      ).toBeInTheDocument();
    });

    it("disables the audio-mode button while an attachment is still transcribing", async () => {
      const queryClient = new QueryClient({
        defaultOptions: {
          queries: { retry: false },
          mutations: { retry: false },
        },
      });
      mockUseAudioTranscriptionFeature.mockReturnValue({
        enabled: true,
        maxRecordingDurationSeconds: 1200,
      });
      mockUseChatInputHandlers.mockReturnValue({
        attachedFiles: [
          {
            id: "audio-in-progress",
            filename: "voice-memo.wav",
            download_url: "/files/audio-in-progress",
            audio_transcription: { status: "transcribing" },
          },
        ] as unknown as FileUploadItem[],
        fileError: null,
        setFileError: vi.fn(),
        handleFilesUploaded: vi.fn(),
        handleRemoveFile: vi.fn(),
        handleRemoveAllFiles: vi.fn(),
        setAttachedFiles: vi.fn(),
        createSubmitHandler: () => (event: FormEvent) => event.preventDefault(),
      });

      const { i18n } = await import("@lingui/core");
      render(
        <QueryClientProvider client={queryClient}>
          <I18nProvider i18n={i18n}>
            <ChatInput onSendMessage={vi.fn()} />
          </I18nProvider>
        </QueryClientProvider>,
      );

      // An in-progress transcription counts as an attachment, so the slot
      // shows the send button (also disabled). The audio-mode button is not
      // available while another transcription is still running.
      expect(
        screen.queryByTestId("chat-input-audio-mode-start"),
      ).not.toBeInTheDocument();
      expect(screen.getByTestId("chat-input-send-message")).toBeDisabled();
    });

    it("hides the model selector in audio mode by default", async () => {
      const queryClient = new QueryClient({
        defaultOptions: {
          queries: { retry: false },
          mutations: { retry: false },
        },
      });
      mockUseAudioTranscriptionFeature.mockReturnValue({
        enabled: true,
        maxRecordingDurationSeconds: 1200,
        showModelSelectorInAudioMode: false,
      });
      mockUseAudioDictationFeature.mockReturnValue({
        enabled: true,
        maxRecordingDurationSeconds: 1200,
      });
      mockUseAudioConversationalFeature.mockReturnValue({
        enabled: true,
        maxRecordingDurationSeconds: 1200,
      });

      const { i18n } = await import("@lingui/core");
      render(
        <QueryClientProvider client={queryClient}>
          <I18nProvider i18n={i18n}>
            <ChatInput onSendMessage={vi.fn()} />
          </I18nProvider>
        </QueryClientProvider>,
      );

      expect(screen.getByTestId("model-selector")).toBeInTheDocument();

      fireEvent.click(screen.getByTestId("chat-input-audio-mode-start"));
      const audioModeToast = useToastStore
        .getState()
        .toasts.find(
          (toast) => toast.id === "chat-input-audio-mode-selector-toast",
        );
      act(() => {
        audioModeToast?.actions?.[0]?.onClick?.();
      });

      expect(screen.queryByTestId("model-selector")).not.toBeInTheDocument();
    });

    it("keeps the model selector in audio mode when the override flag is on", async () => {
      const queryClient = new QueryClient({
        defaultOptions: {
          queries: { retry: false },
          mutations: { retry: false },
        },
      });
      mockUseAudioTranscriptionFeature.mockReturnValue({
        enabled: true,
        maxRecordingDurationSeconds: 1200,
        showModelSelectorInAudioMode: true,
      });
      mockUseAudioDictationFeature.mockReturnValue({
        enabled: true,
        maxRecordingDurationSeconds: 1200,
      });
      mockUseAudioConversationalFeature.mockReturnValue({
        enabled: true,
        maxRecordingDurationSeconds: 1200,
      });

      const { i18n } = await import("@lingui/core");
      render(
        <QueryClientProvider client={queryClient}>
          <I18nProvider i18n={i18n}>
            <ChatInput onSendMessage={vi.fn()} />
          </I18nProvider>
        </QueryClientProvider>,
      );

      fireEvent.click(screen.getByTestId("chat-input-audio-mode-start"));
      const audioModeToast = useToastStore
        .getState()
        .toasts.find(
          (toast) => toast.id === "chat-input-audio-mode-selector-toast",
        );
      act(() => {
        audioModeToast?.actions?.[0]?.onClick?.();
      });

      expect(screen.getByTestId("model-selector")).toBeInTheDocument();
    });

    it("auto-submits dictated text after VAD completes conversational audio", async () => {
      // A turn sent by itself is felt by no haptic.
      const shellRequest = installHostShell({ haptics: 1 });
      onTestFinished(removeHostShell);
      const queryClient = new QueryClient({
        defaultOptions: {
          queries: { retry: false },
          mutations: { retry: false },
        },
      });
      const onSendMessage = vi.fn();
      const requestSubmitSpy = vi.spyOn(
        HTMLFormElement.prototype,
        "requestSubmit",
      );
      const createSubmitHandler = createSubmitHandlerThatSends;
      mockUseAudioDictationFeature.mockReturnValue({
        enabled: true,
        maxRecordingDurationSeconds: 1200,
      });
      mockUseAudioConversationalFeature.mockReturnValue({
        enabled: true,
        maxRecordingDurationSeconds: 1200,
      });
      mockUseChatInputHandlers.mockReturnValue({
        attachedFiles: [],
        fileError: null,
        setFileError: vi.fn(),
        handleFilesUploaded: vi.fn(),
        handleRemoveFile: vi.fn(),
        handleRemoveAllFiles: vi.fn(),
        setAttachedFiles: vi.fn(),
        createSubmitHandler,
      });

      const { i18n } = await import("@lingui/core");
      const { rerender } = render(
        <QueryClientProvider client={queryClient}>
          <I18nProvider i18n={i18n}>
            <ChatInput onSendMessage={onSendMessage} />
          </I18nProvider>
        </QueryClientProvider>,
      );

      const textarea = screen.getByPlaceholderText("Type a message...");
      fireEvent.change(textarea, { target: { value: "hello there" } });
      rerender(
        <QueryClientProvider client={queryClient}>
          <I18nProvider i18n={i18n}>
            <ChatInput
              onSendMessage={onSendMessage}
              controlledIsAudioMode={true}
              onControlledIsAudioModeChange={vi.fn()}
            />
          </I18nProvider>
        </QueryClientProvider>,
      );
      const dictationOptions =
        mockUseAudioDictationRecorder.mock.calls.at(-1)?.[0];

      await act(async () => {
        dictationOptions.onVadAutoStop();
      });
      rerender(
        <QueryClientProvider client={queryClient}>
          <I18nProvider i18n={i18n}>
            <ChatInput
              onSendMessage={onSendMessage}
              controlledIsAudioMode={true}
              onControlledIsAudioModeChange={vi.fn()}
            />
          </I18nProvider>
        </QueryClientProvider>,
      );

      await waitFor(() => expect(requestSubmitSpy).toHaveBeenCalledTimes(1));
      expect(onSendMessage).toHaveBeenCalledWith(
        "hello there",
        undefined,
        undefined,
        [],
        [],
      );
      expect(
        mockUseAudioDictationRecorder.mock.calls.at(-1)?.[0],
      ).toMatchObject({
        vadAutoStopEnabled: true,
      });
      expect(shellRequest).not.toHaveBeenCalledWith(
        "haptics.play",
        expect.anything(),
      );
      requestSubmitSpy.mockRestore();
    });

    it("drops a turn that only repeats the voice's wait line, and listens again", async () => {
      // The phone heard the voice's own opener, sounding as the turn began;
      // sent, it would be answered.
      vi.mocked(waitLinesSounding).mockReturnValue(["Einen Moment."]);
      onTestFinished(() => {
        vi.mocked(waitLinesSounding).mockReturnValue([]);
      });
      const speechAt = Date.now();
      mockUseAudioDictationRecorder.mockReturnValue({
        isDictating: false,
        isDictationStarting: false,
        isDictationCompleting: false,
        dictationError: null,
        setDictationError: vi.fn(),
        dictationBars: [2, 2, 2, 2, 2],
        toggleDictation: vi.fn(),
        readRecordingSignals: () => ({ firstSpeechAt: speechAt }),
      });
      // A host shell, as in the app.
      installHostShell({ haptics: 1 });
      onTestFinished(removeHostShell);
      const queryClient = new QueryClient({
        defaultOptions: {
          queries: { retry: false },
          mutations: { retry: false },
        },
      });
      const onSendMessage = vi.fn();
      const requestSubmitSpy = vi.spyOn(
        HTMLFormElement.prototype,
        "requestSubmit",
      );
      const createSubmitHandler = createSubmitHandlerThatSends;
      mockUseAudioDictationFeature.mockReturnValue({
        enabled: true,
        maxRecordingDurationSeconds: 1200,
      });
      mockUseAudioConversationalFeature.mockReturnValue({
        enabled: true,
        maxRecordingDurationSeconds: 1200,
      });
      mockUseChatInputHandlers.mockReturnValue({
        attachedFiles: [],
        fileError: null,
        setFileError: vi.fn(),
        handleFilesUploaded: vi.fn(),
        handleRemoveFile: vi.fn(),
        handleRemoveAllFiles: vi.fn(),
        setAttachedFiles: vi.fn(),
        createSubmitHandler,
      });

      const { i18n } = await import("@lingui/core");
      const { rerender } = render(
        <QueryClientProvider client={queryClient}>
          <I18nProvider i18n={i18n}>
            <ChatInput onSendMessage={onSendMessage} />
          </I18nProvider>
        </QueryClientProvider>,
      );

      const textarea = screen.getByPlaceholderText("Type a message...");
      fireEvent.change(textarea, { target: { value: "Einen Moment" } });
      rerender(
        <QueryClientProvider client={queryClient}>
          <I18nProvider i18n={i18n}>
            <ChatInput
              onSendMessage={onSendMessage}
              controlledIsAudioMode={true}
              onControlledIsAudioModeChange={vi.fn()}
            />
          </I18nProvider>
        </QueryClientProvider>,
      );
      const dictationOptions =
        mockUseAudioDictationRecorder.mock.calls.at(-1)?.[0];

      await act(async () => {
        dictationOptions.onVadAutoStop();
      });
      rerender(
        <QueryClientProvider client={queryClient}>
          <I18nProvider i18n={i18n}>
            <ChatInput
              onSendMessage={onSendMessage}
              controlledIsAudioMode={true}
              onControlledIsAudioModeChange={vi.fn()}
            />
          </I18nProvider>
        </QueryClientProvider>,
      );

      // The turn was weighed against the lines sounding as it began.
      await waitFor(() =>
        expect(waitLinesSounding).toHaveBeenCalledWith(speechAt),
      );
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 50));
      });
      expect(requestSubmitSpy).not.toHaveBeenCalled();
      expect(onSendMessage).not.toHaveBeenCalled();
      requestSubmitSpy.mockRestore();
    });

    it("sends the same words when no wait line sounded as the turn began", async () => {
      // "Einen Moment" said by the person, with no line sounding then.
      vi.mocked(waitLinesSounding).mockReturnValue([]);
      onTestFinished(() => {
        vi.mocked(waitLinesSounding).mockReturnValue([]);
      });
      const speechAt = Date.now();
      mockUseAudioDictationRecorder.mockReturnValue({
        isDictating: false,
        isDictationStarting: false,
        isDictationCompleting: false,
        dictationError: null,
        setDictationError: vi.fn(),
        dictationBars: [2, 2, 2, 2, 2],
        toggleDictation: vi.fn(),
        readRecordingSignals: () => ({ firstSpeechAt: speechAt }),
      });
      // A host shell, as in the app.
      installHostShell({ haptics: 1 });
      onTestFinished(removeHostShell);
      const queryClient = new QueryClient({
        defaultOptions: {
          queries: { retry: false },
          mutations: { retry: false },
        },
      });
      const onSendMessage = vi.fn();
      const requestSubmitSpy = vi.spyOn(
        HTMLFormElement.prototype,
        "requestSubmit",
      );
      const createSubmitHandler = createSubmitHandlerThatSends;
      mockUseAudioDictationFeature.mockReturnValue({
        enabled: true,
        maxRecordingDurationSeconds: 1200,
      });
      mockUseAudioConversationalFeature.mockReturnValue({
        enabled: true,
        maxRecordingDurationSeconds: 1200,
      });
      mockUseChatInputHandlers.mockReturnValue({
        attachedFiles: [],
        fileError: null,
        setFileError: vi.fn(),
        handleFilesUploaded: vi.fn(),
        handleRemoveFile: vi.fn(),
        handleRemoveAllFiles: vi.fn(),
        setAttachedFiles: vi.fn(),
        createSubmitHandler,
      });

      const { i18n } = await import("@lingui/core");
      const { rerender } = render(
        <QueryClientProvider client={queryClient}>
          <I18nProvider i18n={i18n}>
            <ChatInput onSendMessage={onSendMessage} />
          </I18nProvider>
        </QueryClientProvider>,
      );

      const textarea = screen.getByPlaceholderText("Type a message...");
      fireEvent.change(textarea, { target: { value: "Einen Moment" } });
      rerender(
        <QueryClientProvider client={queryClient}>
          <I18nProvider i18n={i18n}>
            <ChatInput
              onSendMessage={onSendMessage}
              controlledIsAudioMode={true}
              onControlledIsAudioModeChange={vi.fn()}
            />
          </I18nProvider>
        </QueryClientProvider>,
      );
      const dictationOptions =
        mockUseAudioDictationRecorder.mock.calls.at(-1)?.[0];

      await act(async () => {
        dictationOptions.onVadAutoStop();
      });
      rerender(
        <QueryClientProvider client={queryClient}>
          <I18nProvider i18n={i18n}>
            <ChatInput
              onSendMessage={onSendMessage}
              controlledIsAudioMode={true}
              onControlledIsAudioModeChange={vi.fn()}
            />
          </I18nProvider>
        </QueryClientProvider>,
      );

      await waitFor(() => expect(requestSubmitSpy).toHaveBeenCalledTimes(1));
      expect(onSendMessage).toHaveBeenCalledWith(
        "Einen Moment",
        undefined,
        undefined,
        [],
        [],
      );
      requestSubmitSpy.mockRestore();
    });

    it("waits for the final dictation text after conversational VAD stops", async () => {
      const queryClient = new QueryClient({
        defaultOptions: {
          queries: { retry: false },
          mutations: { retry: false },
        },
      });
      const toggleDictation = vi.fn();
      const onSendMessage = vi.fn();
      const requestSubmitSpy = vi.spyOn(
        HTMLFormElement.prototype,
        "requestSubmit",
      );
      const createSubmitHandler = createSubmitHandlerThatSends;
      let isDictationCompleting = false;
      let latestDictationOptions:
        | {
            vadAutoStopEnabled?: boolean;
            onVadAutoStop?: () => void;
            onTranscriptChunk?: (chunk: {
              chunkIndex: number;
              transcript: string;
            }) => void;
          }
        | undefined;
      mockUseAudioDictationFeature.mockReturnValue({
        enabled: true,
        maxRecordingDurationSeconds: 1200,
      });
      mockUseAudioConversationalFeature.mockReturnValue({
        enabled: true,
        maxRecordingDurationSeconds: 1200,
      });
      mockUseAudioDictationRecorder.mockImplementation((options) => {
        latestDictationOptions = options as typeof latestDictationOptions;
        return {
          isDictating: false,
          isDictationStarting: false,
          isDictationCompleting,
          isCapturingAudio: false,
          dictationError: null,
          setDictationError: vi.fn(),
          dictationBars: [2, 2, 2, 2, 2],
          toggleDictation,
        };
      });
      mockUseChatInputHandlers.mockReturnValue({
        attachedFiles: [],
        fileError: null,
        setFileError: vi.fn(),
        handleFilesUploaded: vi.fn(),
        handleRemoveFile: vi.fn(),
        handleRemoveAllFiles: vi.fn(),
        setAttachedFiles: vi.fn(),
        createSubmitHandler,
      });

      const { i18n } = await import("@lingui/core");
      const { rerender } = render(
        <QueryClientProvider client={queryClient}>
          <I18nProvider i18n={i18n}>
            <ChatInput onSendMessage={onSendMessage} />
          </I18nProvider>
        </QueryClientProvider>,
      );

      fireEvent.click(screen.getByTestId("chat-input-audio-mode-start"));
      await waitFor(() => expect(toggleDictation).toHaveBeenCalledTimes(1));
      expect(latestDictationOptions).toMatchObject({
        vadAutoStopEnabled: true,
      });

      isDictationCompleting = true;
      rerender(
        <QueryClientProvider client={queryClient}>
          <I18nProvider i18n={i18n}>
            <ChatInput onSendMessage={onSendMessage} />
          </I18nProvider>
        </QueryClientProvider>,
      );

      await act(async () => {
        latestDictationOptions?.onVadAutoStop?.();
      });
      expect(requestSubmitSpy).not.toHaveBeenCalled();

      await act(async () => {
        latestDictationOptions?.onTranscriptChunk?.({
          chunkIndex: 0,
          transcript: "hello after pause",
        });
      });
      expect(requestSubmitSpy).not.toHaveBeenCalled();

      isDictationCompleting = false;
      rerender(
        <QueryClientProvider client={queryClient}>
          <I18nProvider i18n={i18n}>
            <ChatInput onSendMessage={onSendMessage} />
          </I18nProvider>
        </QueryClientProvider>,
      );

      await waitFor(() => expect(requestSubmitSpy).toHaveBeenCalledTimes(1));
      expect(onSendMessage).toHaveBeenCalledWith(
        "hello after pause",
        undefined,
        undefined,
        [],
        [],
      );
      requestSubmitSpy.mockRestore();
    });

    it("drops stale conversational auto-send when no final dictation text arrives", async () => {
      const queryClient = new QueryClient({
        defaultOptions: {
          queries: { retry: false },
          mutations: { retry: false },
        },
      });
      const toggleDictation = vi.fn();
      const onSendMessage = vi.fn();
      const requestSubmitSpy = vi.spyOn(
        HTMLFormElement.prototype,
        "requestSubmit",
      );
      const createSubmitHandler = createSubmitHandlerThatSends;
      mockUseAudioDictationFeature.mockReturnValue({
        enabled: true,
        maxRecordingDurationSeconds: 1200,
      });
      mockUseAudioConversationalFeature.mockReturnValue({
        enabled: true,
        maxRecordingDurationSeconds: 1200,
      });
      mockUseAudioDictationRecorder.mockReturnValue({
        isDictating: false,
        isDictationStarting: false,
        isDictationCompleting: false,
        isCapturingAudio: false,
        dictationError: null,
        setDictationError: vi.fn(),
        dictationBars: [2, 2, 2, 2, 2],
        toggleDictation,
      });
      mockUseChatInputHandlers.mockReturnValue({
        attachedFiles: [],
        fileError: null,
        setFileError: vi.fn(),
        handleFilesUploaded: vi.fn(),
        handleRemoveFile: vi.fn(),
        handleRemoveAllFiles: vi.fn(),
        setAttachedFiles: vi.fn(),
        createSubmitHandler,
      });

      const { i18n } = await import("@lingui/core");
      render(
        <QueryClientProvider client={queryClient}>
          <I18nProvider i18n={i18n}>
            <ChatInput onSendMessage={onSendMessage} />
          </I18nProvider>
        </QueryClientProvider>,
      );

      fireEvent.click(screen.getByTestId("chat-input-audio-mode-start"));
      await waitFor(() => expect(toggleDictation).toHaveBeenCalledTimes(1));
      const dictationOptions =
        mockUseAudioDictationRecorder.mock.calls.at(-1)?.[0];

      vi.useFakeTimers();
      try {
        await act(async () => {
          dictationOptions.onVadAutoStop();
        });
        expect(requestSubmitSpy).not.toHaveBeenCalled();

        act(() => {
          vi.advanceTimersByTime(8000);
        });

        await act(async () => {
          dictationOptions.onTranscriptChunk({
            chunkIndex: 0,
            transcript: "late transcript",
          });
        });

        expect(requestSubmitSpy).not.toHaveBeenCalled();
        expect(onSendMessage).not.toHaveBeenCalled();
      } finally {
        vi.useRealTimers();
        requestSubmitSpy.mockRestore();
      }
    });

    it("does not auto-submit transcript attachments after manual transcript stop", async () => {
      const queryClient = new QueryClient({
        defaultOptions: {
          queries: { retry: false },
          mutations: { retry: false },
        },
      });
      const toggleAudioRecording = vi.fn();
      const onSendMessage = vi.fn();
      const requestSubmitSpy = vi.spyOn(
        HTMLFormElement.prototype,
        "requestSubmit",
      );
      // Use a faithful createSubmitHandler mock that actually invokes the
      // inner submit callback — that is the path that would have flipped
      // audio mode off if the implicit reset were still in place.
      const createSubmitHandler =
        (
          message: string,
          attachedFiles: FileUploadItem[],
          innerOnSendMessage: (
            message: string,
            inputFileIds?: string[],
          ) => void,
          isLoading: boolean,
          disabled: boolean,
          resetMessage: () => void,
        ) =>
        (event: FormEvent) => {
          event.preventDefault();
          if (isLoading || disabled) return;
          const trimmed = message.trim();
          const fileIds = attachedFiles.map((file) => file.id);
          if (trimmed || fileIds.length > 0) {
            innerOnSendMessage(
              trimmed,
              fileIds.length > 0 ? fileIds : undefined,
            );
            resetMessage();
          }
        };
      mockUseAudioTranscriptionFeature.mockReturnValue({
        enabled: true,
        maxRecordingDurationSeconds: 1200,
        showModelSelectorInAudioMode: false,
      });
      mockUseAudioTranscriptionRecorder.mockReturnValue({
        isRecording: true,
        isRecordingUpload: false,
        recordedDurationsMs: {},
        recordingError: null,
        setRecordingError: vi.fn(),
        recordingBars: [3, 6, 9, 6, 3],
        retryingAudioFileId: null,
        retryAudioTranscription: vi.fn(),
        removeRecordedAudioFile: vi.fn(),
        clearRecordedAudioFiles: vi.fn(),
        hasRecordedAudioFile: () => false,
        toggleAudioRecording,
      });
      mockUseChatInputHandlers.mockReturnValue({
        attachedFiles: [],
        fileError: null,
        setFileError: vi.fn(),
        handleFilesUploaded: vi.fn(),
        handleRemoveFile: vi.fn(),
        handleRemoveAllFiles: vi.fn(),
        setAttachedFiles: vi.fn(),
        createSubmitHandler,
      });

      const { i18n } = await import("@lingui/core");
      const { rerender } = render(
        <QueryClientProvider client={queryClient}>
          <I18nProvider i18n={i18n}>
            <ChatInput onSendMessage={onSendMessage} />
          </I18nProvider>
        </QueryClientProvider>,
      );

      // Manual transcript stop should only finish the attachment; it must
      // not arm conversational auto-send.
      fireEvent.click(screen.getByTestId("chat-input-record-audio-transcript"));
      expect(toggleAudioRecording).toHaveBeenCalledTimes(1);
      expect(requestSubmitSpy).not.toHaveBeenCalled();

      // Simulate the recorder finishing: no longer recording, no upload
      // pending, and a completed transcription attachment is present.
      mockUseAudioTranscriptionRecorder.mockReturnValue({
        isRecording: false,
        isRecordingUpload: false,
        recordedDurationsMs: {},
        recordingError: null,
        setRecordingError: vi.fn(),
        recordingBars: [2, 2, 2, 2, 2],
        retryingAudioFileId: null,
        retryAudioTranscription: vi.fn(),
        removeRecordedAudioFile: vi.fn(),
        clearRecordedAudioFiles: vi.fn(),
        hasRecordedAudioFile: () => false,
        toggleAudioRecording,
      });
      mockUseChatInputHandlers.mockReturnValue({
        attachedFiles: [
          {
            id: "audio-completed",
            filename: "voice-memo.wav",
            download_url: "/files/audio-completed",
            audio_transcription: {
              status: "completed",
              transcript: "hello world",
            },
          },
        ] as unknown as FileUploadItem[],
        fileError: null,
        setFileError: vi.fn(),
        handleFilesUploaded: vi.fn(),
        handleRemoveFile: vi.fn(),
        handleRemoveAllFiles: vi.fn(),
        setAttachedFiles: vi.fn(),
        createSubmitHandler,
      });

      rerender(
        <QueryClientProvider client={queryClient}>
          <I18nProvider i18n={i18n}>
            <ChatInput onSendMessage={onSendMessage} />
          </I18nProvider>
        </QueryClientProvider>,
      );

      expect(requestSubmitSpy).not.toHaveBeenCalled();
      expect(onSendMessage).not.toHaveBeenCalled();
      expect(screen.getByTestId("chat-input-send-message")).toBeInTheDocument();
      expect(
        screen.queryByTestId("chat-input-audio-mode-stop"),
      ).not.toBeInTheDocument();
      requestSubmitSpy.mockRestore();
    });

    it("does not restart conversational dictation for manual transcript recordings", async () => {
      const queryClient = new QueryClient({
        defaultOptions: {
          queries: { retry: false },
          mutations: { retry: false },
        },
      });
      const toggleAudioRecording = vi.fn();
      const onSendMessage = vi.fn();
      const requestSubmitSpy = vi.spyOn(
        HTMLFormElement.prototype,
        "requestSubmit",
      );
      let isPendingResponse = false;
      mockUseChatContext.mockImplementation(() => ({
        isPendingResponse,
        isMessagingLoading: false,
        isUploading: false,
        cancelMessage: vi.fn(),
        messagingError: null,
      }));
      const createSubmitHandler =
        (
          message: string,
          attachedFiles: FileUploadItem[],
          innerOnSendMessage: (
            message: string,
            inputFileIds?: string[],
          ) => void,
          isLoading: boolean,
          disabled: boolean,
          resetMessage: () => void,
        ) =>
        (event: FormEvent) => {
          event.preventDefault();
          if (isLoading || disabled) return;
          const trimmed = message.trim();
          const fileIds = attachedFiles.map((file) => file.id);
          if (trimmed || fileIds.length > 0) {
            innerOnSendMessage(
              trimmed,
              fileIds.length > 0 ? fileIds : undefined,
            );
            resetMessage();
          }
        };
      mockUseAudioTranscriptionFeature.mockReturnValue({
        enabled: true,
        maxRecordingDurationSeconds: 1200,
        showModelSelectorInAudioMode: false,
      });
      mockUseAudioTranscriptionRecorder.mockReturnValue({
        isRecording: true,
        isRecordingUpload: false,
        recordedDurationsMs: {},
        recordingError: null,
        setRecordingError: vi.fn(),
        recordingBars: [3, 6, 9, 6, 3],
        retryingAudioFileId: null,
        retryAudioTranscription: vi.fn(),
        removeRecordedAudioFile: vi.fn(),
        clearRecordedAudioFiles: vi.fn(),
        hasRecordedAudioFile: () => false,
        toggleAudioRecording,
      });
      mockUseChatInputHandlers.mockReturnValue({
        attachedFiles: [],
        fileError: null,
        setFileError: vi.fn(),
        handleFilesUploaded: vi.fn(),
        handleRemoveFile: vi.fn(),
        handleRemoveAllFiles: vi.fn(),
        setAttachedFiles: vi.fn(),
        createSubmitHandler,
      });

      const { i18n } = await import("@lingui/core");
      const { rerender } = render(
        <QueryClientProvider client={queryClient}>
          <I18nProvider i18n={i18n}>
            <ChatInput onSendMessage={onSendMessage} />
          </I18nProvider>
        </QueryClientProvider>,
      );

      fireEvent.click(screen.getByTestId("chat-input-record-audio-transcript"));
      expect(toggleAudioRecording).toHaveBeenCalledTimes(1);

      mockUseAudioTranscriptionRecorder.mockReturnValue({
        isRecording: false,
        isRecordingUpload: false,
        recordedDurationsMs: {},
        recordingError: null,
        setRecordingError: vi.fn(),
        recordingBars: [2, 2, 2, 2, 2],
        retryingAudioFileId: null,
        retryAudioTranscription: vi.fn(),
        removeRecordedAudioFile: vi.fn(),
        clearRecordedAudioFiles: vi.fn(),
        hasRecordedAudioFile: () => false,
        toggleAudioRecording,
      });
      mockUseChatInputHandlers.mockReturnValue({
        attachedFiles: [
          {
            id: "audio-completed",
            filename: "voice-memo.wav",
            download_url: "/files/audio-completed",
            audio_transcription: {
              status: "completed",
              transcript: "hello world",
            },
          },
        ] as unknown as FileUploadItem[],
        fileError: null,
        setFileError: vi.fn(),
        handleFilesUploaded: vi.fn(),
        handleRemoveFile: vi.fn(),
        handleRemoveAllFiles: vi.fn(),
        setAttachedFiles: vi.fn(),
        createSubmitHandler,
      });

      rerender(
        <QueryClientProvider client={queryClient}>
          <I18nProvider i18n={i18n}>
            <ChatInput onSendMessage={onSendMessage} />
          </I18nProvider>
        </QueryClientProvider>,
      );

      expect(requestSubmitSpy).not.toHaveBeenCalled();
      expect(onSendMessage).not.toHaveBeenCalled();
      expect(toggleAudioRecording).toHaveBeenCalledTimes(1);

      mockUseChatInputHandlers.mockReturnValue({
        attachedFiles: [],
        fileError: null,
        setFileError: vi.fn(),
        handleFilesUploaded: vi.fn(),
        handleRemoveFile: vi.fn(),
        handleRemoveAllFiles: vi.fn(),
        setAttachedFiles: vi.fn(),
        createSubmitHandler,
      });
      isPendingResponse = true;
      rerender(
        <QueryClientProvider client={queryClient}>
          <I18nProvider i18n={i18n}>
            <ChatInput onSendMessage={onSendMessage} />
          </I18nProvider>
        </QueryClientProvider>,
      );
      expect(toggleAudioRecording).toHaveBeenCalledTimes(1);

      isPendingResponse = false;
      rerender(
        <QueryClientProvider client={queryClient}>
          <I18nProvider i18n={i18n}>
            <ChatInput onSendMessage={onSendMessage} />
          </I18nProvider>
        </QueryClientProvider>,
      );

      expect(toggleAudioRecording).toHaveBeenCalledTimes(1);
      requestSubmitSpy.mockRestore();
    });

    it("does not queue manual transcript attachment while a response is pending", async () => {
      const queryClient = new QueryClient({
        defaultOptions: {
          queries: { retry: false },
          mutations: { retry: false },
        },
      });
      const toggleAudioRecording = vi.fn();
      const onSendMessage = vi.fn();
      const requestSubmitSpy = vi.spyOn(
        HTMLFormElement.prototype,
        "requestSubmit",
      );
      let isPendingResponse = false;
      mockUseChatContext.mockImplementation(() => ({
        isPendingResponse,
        isMessagingLoading: false,
        isUploading: false,
        cancelMessage: vi.fn(),
        messagingError: null,
      }));
      const createSubmitHandler =
        (
          message: string,
          attachedFiles: FileUploadItem[],
          innerOnSendMessage: (
            message: string,
            inputFileIds?: string[],
          ) => void,
          isLoading: boolean,
          disabled: boolean,
          resetMessage: () => void,
        ) =>
        (event: FormEvent) => {
          event.preventDefault();
          if (isLoading || disabled) return;
          const trimmed = message.trim();
          const fileIds = attachedFiles.map((file) => file.id);
          if (trimmed || fileIds.length > 0) {
            innerOnSendMessage(
              trimmed,
              fileIds.length > 0 ? fileIds : undefined,
            );
            resetMessage();
          }
        };
      mockUseAudioTranscriptionFeature.mockReturnValue({
        enabled: true,
        maxRecordingDurationSeconds: 1200,
        showModelSelectorInAudioMode: false,
      });
      mockUseAudioTranscriptionRecorder.mockReturnValue({
        isRecording: true,
        isRecordingUpload: false,
        recordedDurationsMs: {},
        recordingError: null,
        setRecordingError: vi.fn(),
        recordingBars: [3, 6, 9, 6, 3],
        retryingAudioFileId: null,
        retryAudioTranscription: vi.fn(),
        removeRecordedAudioFile: vi.fn(),
        clearRecordedAudioFiles: vi.fn(),
        hasRecordedAudioFile: () => false,
        toggleAudioRecording,
      });
      mockUseChatInputHandlers.mockReturnValue({
        attachedFiles: [],
        fileError: null,
        setFileError: vi.fn(),
        handleFilesUploaded: vi.fn(),
        handleRemoveFile: vi.fn(),
        handleRemoveAllFiles: vi.fn(),
        setAttachedFiles: vi.fn(),
        createSubmitHandler,
      });

      const { i18n } = await import("@lingui/core");
      const { rerender } = render(
        <QueryClientProvider client={queryClient}>
          <I18nProvider i18n={i18n}>
            <ChatInput onSendMessage={onSendMessage} />
          </I18nProvider>
        </QueryClientProvider>,
      );

      fireEvent.click(screen.getByTestId("chat-input-record-audio-transcript"));
      expect(toggleAudioRecording).toHaveBeenCalledTimes(1);

      mockUseAudioTranscriptionRecorder.mockReturnValue({
        isRecording: false,
        isRecordingUpload: false,
        recordedDurationsMs: {},
        recordingError: null,
        setRecordingError: vi.fn(),
        recordingBars: [2, 2, 2, 2, 2],
        retryingAudioFileId: null,
        retryAudioTranscription: vi.fn(),
        removeRecordedAudioFile: vi.fn(),
        clearRecordedAudioFiles: vi.fn(),
        hasRecordedAudioFile: () => false,
        toggleAudioRecording,
      });
      mockUseChatInputHandlers.mockReturnValue({
        attachedFiles: [
          {
            id: "queued-audio",
            filename: "queued.wav",
            download_url: "/files/queued-audio",
            audio_transcription: {
              status: "completed",
              transcript: "queued message",
            },
          },
        ] as unknown as FileUploadItem[],
        fileError: null,
        setFileError: vi.fn(),
        handleFilesUploaded: vi.fn(),
        handleRemoveFile: vi.fn(),
        handleRemoveAllFiles: vi.fn(),
        setAttachedFiles: vi.fn(),
        createSubmitHandler,
      });
      isPendingResponse = true;
      rerender(
        <QueryClientProvider client={queryClient}>
          <I18nProvider i18n={i18n}>
            <ChatInput onSendMessage={onSendMessage} />
          </I18nProvider>
        </QueryClientProvider>,
      );

      expect(requestSubmitSpy).not.toHaveBeenCalled();
      expect(onSendMessage).not.toHaveBeenCalled();

      isPendingResponse = false;
      rerender(
        <QueryClientProvider client={queryClient}>
          <I18nProvider i18n={i18n}>
            <ChatInput onSendMessage={onSendMessage} />
          </I18nProvider>
        </QueryClientProvider>,
      );

      expect(requestSubmitSpy).not.toHaveBeenCalled();
      expect(onSendMessage).not.toHaveBeenCalled();
      requestSubmitSpy.mockRestore();
    });

    it("keeps manual transcript recording outside conversational audio mode", async () => {
      const queryClient = new QueryClient({
        defaultOptions: {
          queries: { retry: false },
          mutations: { retry: false },
        },
      });
      const toggleAudioRecording = vi.fn();
      const requestSubmitSpy = vi.spyOn(
        HTMLFormElement.prototype,
        "requestSubmit",
      );
      mockUseAudioTranscriptionFeature.mockReturnValue({
        enabled: true,
        maxRecordingDurationSeconds: 1200,
        showModelSelectorInAudioMode: false,
      });
      mockUseAudioTranscriptionRecorder.mockReturnValue({
        isRecording: true,
        isRecordingUpload: false,
        recordedDurationsMs: {},
        recordingError: null,
        setRecordingError: vi.fn(),
        recordingBars: [3, 6, 9, 6, 3],
        retryingAudioFileId: null,
        retryAudioTranscription: vi.fn(),
        removeRecordedAudioFile: vi.fn(),
        clearRecordedAudioFiles: vi.fn(),
        hasRecordedAudioFile: () => false,
        toggleAudioRecording,
      });

      const { i18n } = await import("@lingui/core");
      const { rerender } = render(
        <QueryClientProvider client={queryClient}>
          <I18nProvider i18n={i18n}>
            <ChatInput onSendMessage={vi.fn()} />
          </I18nProvider>
        </QueryClientProvider>,
      );

      fireEvent.click(screen.getByTestId("chat-input-record-audio-transcript"));

      // Transcript upload continues outside conversational audio mode.
      mockUseAudioTranscriptionRecorder.mockReturnValue({
        isRecording: false,
        isRecordingUpload: true,
        recordedDurationsMs: {},
        recordingError: null,
        setRecordingError: vi.fn(),
        recordingBars: [2, 2, 2, 2, 2],
        retryingAudioFileId: null,
        retryAudioTranscription: vi.fn(),
        removeRecordedAudioFile: vi.fn(),
        clearRecordedAudioFiles: vi.fn(),
        hasRecordedAudioFile: () => false,
        toggleAudioRecording,
      });
      rerender(
        <QueryClientProvider client={queryClient}>
          <I18nProvider i18n={i18n}>
            <ChatInput onSendMessage={vi.fn()} />
          </I18nProvider>
        </QueryClientProvider>,
      );

      expect(
        screen.queryByTestId("chat-input-audio-mode-stop"),
      ).not.toBeInTheDocument();

      // Transcription then completes — manual transcript attachments still
      // require the user to press send explicitly.
      mockUseChatInputHandlers.mockReturnValue({
        attachedFiles: [
          {
            id: "audio-completed",
            filename: "voice-memo.wav",
            download_url: "/files/audio-completed",
            audio_transcription: {
              status: "completed",
              transcript: "hello world",
            },
          },
        ] as unknown as FileUploadItem[],
        fileError: null,
        setFileError: vi.fn(),
        handleFilesUploaded: vi.fn(),
        handleRemoveFile: vi.fn(),
        handleRemoveAllFiles: vi.fn(),
        setAttachedFiles: vi.fn(),
        createSubmitHandler: () => (event: FormEvent) => event.preventDefault(),
      });
      mockUseAudioTranscriptionRecorder.mockReturnValue({
        isRecording: false,
        isRecordingUpload: false,
        recordedDurationsMs: {},
        recordingError: null,
        setRecordingError: vi.fn(),
        recordingBars: [2, 2, 2, 2, 2],
        retryingAudioFileId: null,
        retryAudioTranscription: vi.fn(),
        removeRecordedAudioFile: vi.fn(),
        clearRecordedAudioFiles: vi.fn(),
        hasRecordedAudioFile: () => false,
        toggleAudioRecording,
      });

      rerender(
        <QueryClientProvider client={queryClient}>
          <I18nProvider i18n={i18n}>
            <ChatInput onSendMessage={vi.fn()} />
          </I18nProvider>
        </QueryClientProvider>,
      );

      expect(requestSubmitSpy).not.toHaveBeenCalled();
      requestSubmitSpy.mockRestore();
    });
  });

  describe("message queue (ERMAIN-470)", () => {
    const CHAT_ID = "chat-q";

    const flushTimers = async () => {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 5));
      });
    };

    const renderQueue = (
      initialContext: Partial<ChatContextValue>,
      onSendMessage: (
        message: string,
        inputFileIds?: string[],
        modelId?: string,
        selectedFacetIds?: string[],
      ) => void,
      i18n: I18n,
    ) => {
      const queryClient = new QueryClient({
        defaultOptions: {
          queries: { retry: false },
          mutations: { retry: false },
        },
      });
      const ui = (
        context: Partial<ChatContextValue>,
        props: {
          disabled?: boolean;
          remountKey?: number;
          chatId?: string | null;
          sizeLimitExceeded?: ComposerSizeLimit | null;
        } = {},
      ) => {
        const { remountKey = 1, chatId = CHAT_ID, ...inputProps } = props;
        mockUseChatContext.mockReturnValue({
          isPendingResponse: false,
          isMessagingLoading: false,
          isUploading: false,
          cancelMessage: vi.fn(),
          messagingError: null,
          ...context,
        });
        return (
          <QueryClientProvider client={queryClient}>
            <I18nProvider i18n={i18n}>
              <ChatInput
                key={remountKey}
                onSendMessage={onSendMessage}
                chatId={chatId}
                {...inputProps}
              />
            </I18nProvider>
          </QueryClientProvider>
        );
      };
      const { rerender } = render(ui(initialContext));
      return (
        context: Partial<ChatContextValue>,
        props: {
          disabled?: boolean;
          remountKey?: number;
          chatId?: string | null;
          sizeLimitExceeded?: ComposerSizeLimit | null;
        } = {},
      ) => rerender(ui(context, props));
    };

    beforeEach(() => {
      useConfirmationRegistryStore.setState({ pendingIdsByChatId: {} });
      useMessageQueueStore.setState({ queuedBySessionId: {} });
    });

    it("explains a held queue while a confirmation card is pending", async () => {
      const { i18n } = await import("@lingui/core");
      const onSendMessage = vi.fn();
      const rerender = renderQueue(
        { isPendingResponse: true },
        onSendMessage,
        i18n,
      );

      const textarea = screen.getByPlaceholderText("Type a message...");
      fireEvent.change(textarea, { target: { value: "next message" } });
      fireEvent.keyDown(textarea, { key: "Enter", shiftKey: false });

      expect(
        screen.getByText("Queued — sends when response finishes"),
      ).toBeInTheDocument();

      // The turn completes into a pending consent card: the queue is held,
      // and the chip says why instead of a separate action-required banner.
      act(() => {
        useConfirmationRegistryStore
          .getState()
          .registerConfirmation(CHAT_ID, "card-1");
      });
      rerender({ isPendingResponse: false });
      await flushTimers();
      expect(onSendMessage).not.toHaveBeenCalled();
      expect(
        screen.getByText(
          "Queued — sends after you respond to the confirmation",
        ),
      ).toBeInTheDocument();
    });

    it("says the queue waits for tasks when only waiting tasks hold it", async () => {
      const { i18n } = await import("@lingui/core");
      const onSendMessage = vi.fn();
      const rerender = renderQueue(
        { isPendingResponse: true },
        onSendMessage,
        i18n,
      );

      const textarea = screen.getByPlaceholderText("Type a message...");
      fireEvent.change(textarea, { target: { value: "next message" } });
      fireEvent.keyDown(textarea, { key: "Enter", shiftKey: false });

      act(() => {
        useConfirmationRegistryStore
          .getState()
          .registerConfirmation(CHAT_ID, "card-1", { waitingOnly: true });
      });
      rerender({ isPendingResponse: false });
      await flushTimers();
      expect(onSendMessage).not.toHaveBeenCalled();
      expect(
        screen.getByText("Queued — sends when the waiting tasks finish"),
      ).toBeInTheDocument();

      // A card that asks something brings the confirmation wording back.
      act(() => {
        useConfirmationRegistryStore
          .getState()
          .registerConfirmation(CHAT_ID, "card-2");
      });
      expect(
        screen.getByText(
          "Queued — sends after you respond to the confirmation",
        ),
      ).toBeInTheDocument();
      act(() => {
        useConfirmationRegistryStore
          .getState()
          .unregisterConfirmation(CHAT_ID, "card-1");
        useConfirmationRegistryStore
          .getState()
          .unregisterConfirmation(CHAT_ID, "card-2");
      });
    });

    it("queues the draft on Enter while generating instead of sending", async () => {
      const { i18n } = await import("@lingui/core");
      const onSendMessage = vi.fn();
      renderQueue({ isPendingResponse: true }, onSendMessage, i18n);

      const textarea = screen.getByPlaceholderText("Type a message...");
      fireEvent.change(textarea, { target: { value: "next message" } });
      fireEvent.keyDown(textarea, { key: "Enter", shiftKey: false });

      expect(
        screen.getByTestId("chat-input-queued-message-edit"),
      ).toHaveTextContent("next message");
      expect(onSendMessage).not.toHaveBeenCalled();
      expect(textarea).toHaveValue("");
    });

    it("auto-sends the queued message once the turn fully completes", async () => {
      const { i18n } = await import("@lingui/core");
      const onSendMessage = vi.fn();
      const rerender = renderQueue(
        { isPendingResponse: true },
        onSendMessage,
        i18n,
      );

      const textarea = screen.getByPlaceholderText("Type a message...");
      fireEvent.change(textarea, { target: { value: "next message" } });
      fireEvent.keyDown(textarea, { key: "Enter", shiftKey: false });

      rerender({ isPendingResponse: false });
      await flushTimers();

      expect(onSendMessage).toHaveBeenCalledTimes(1);
      expect(onSendMessage).toHaveBeenCalledWith(
        "next message",
        undefined,
        undefined,
        [],
        [],
      );
      expect(
        screen.queryByTestId("chat-input-queued-message"),
      ).not.toBeInTheDocument();
    });

    it("returns the queued message to the composer when the chip is clicked", async () => {
      const { i18n } = await import("@lingui/core");
      const onSendMessage = vi.fn();
      renderQueue({ isPendingResponse: true }, onSendMessage, i18n);

      const textarea = screen.getByPlaceholderText("Type a message...");
      fireEvent.change(textarea, { target: { value: "next message" } });
      fireEvent.keyDown(textarea, { key: "Enter", shiftKey: false });

      fireEvent.click(screen.getByTestId("chat-input-queued-message-edit"));

      expect(textarea).toHaveValue("next message");
      expect(
        screen.queryByTestId("chat-input-queued-message"),
      ).not.toBeInTheDocument();
      expect(onSendMessage).not.toHaveBeenCalled();
    });

    it("cancels the queued message from the chip without sending", async () => {
      const { i18n } = await import("@lingui/core");
      const onSendMessage = vi.fn();
      const rerender = renderQueue(
        { isPendingResponse: true },
        onSendMessage,
        i18n,
      );

      const textarea = screen.getByPlaceholderText("Type a message...");
      fireEvent.change(textarea, { target: { value: "next message" } });
      fireEvent.keyDown(textarea, { key: "Enter", shiftKey: false });

      fireEvent.click(screen.getByTestId("chat-input-queued-message-cancel"));
      expect(
        screen.queryByTestId("chat-input-queued-message"),
      ).not.toBeInTheDocument();

      rerender({ isPendingResponse: false });
      await flushTimers();
      expect(onSendMessage).not.toHaveBeenCalled();
    });

    it("restores the queued message to the composer on Stop and never auto-sends", async () => {
      const { i18n } = await import("@lingui/core");
      const onSendMessage = vi.fn();
      const cancelMessage = vi.fn();
      const rerender = renderQueue(
        { isPendingResponse: true, cancelMessage },
        onSendMessage,
        i18n,
      );

      const textarea = screen.getByPlaceholderText("Type a message...");
      fireEvent.change(textarea, { target: { value: "next message" } });
      fireEvent.keyDown(textarea, { key: "Enter", shiftKey: false });

      fireEvent.click(screen.getByTestId("chat-input-stop-generation"));

      expect(cancelMessage).toHaveBeenCalledTimes(1);
      expect(textarea).toHaveValue("next message");
      expect(
        screen.queryByTestId("chat-input-queued-message"),
      ).not.toBeInTheDocument();

      rerender({ isPendingResponse: false, cancelMessage });
      await flushTimers();
      expect(onSendMessage).not.toHaveBeenCalled();
    });

    it("keeps a queued message across a remount instead of dropping it", async () => {
      const { i18n } = await import("@lingui/core");
      const onSendMessage = vi.fn();
      const rerender = renderQueue(
        { isPendingResponse: true },
        onSendMessage,
        i18n,
      );

      fireEvent.change(screen.getByPlaceholderText("Type a message..."), {
        target: { value: "next message" },
      });
      fireEvent.keyDown(screen.getByPlaceholderText("Type a message..."), {
        key: "Enter",
        shiftKey: false,
      });
      expect(
        screen.getByTestId("chat-input-queued-message-edit"),
      ).toHaveTextContent("next message");

      // Clicking "New Chat" bumps ChatProvider's newChatCounter, which is the
      // `key` on <Chat> in ChatPageStructure — so the ChatInput subtree
      // remounts underneath the queued message.
      rerender({ isPendingResponse: true }, { remountKey: 2 });
      await flushTimers();

      // The payload becomes the chat's draft rather than staying queued: the
      // user returns to it in a later render, and nothing is left in the queue
      // to fire once the abandoned turn settles.
      const sessionId = Object.keys(
        useComposeSessionStore.getState().sessionIdByChatKey,
      ).map(
        (chatKey) =>
          useComposeSessionStore.getState().sessionIdByChatKey[chatKey],
      )[0];
      expect(
        useComposeSessionStore.getState().draftsBySessionId[sessionId!],
      ).toEqual({
        message: "next message",
        attachedFiles: [],
        mentionedAssistants: [],
      });
      expect(useMessageQueueStore.getState().queuedBySessionId).toEqual({});

      rerender({ isPendingResponse: false }, { remountKey: 2 });
      await flushTimers();
      expect(onSendMessage).not.toHaveBeenCalled();
    });

    it("restores the dropped draft into the composer on returning to the chat", async () => {
      const { i18n } = await import("@lingui/core");
      const onSendMessage = vi.fn();
      const rerender = renderQueue(
        { isPendingResponse: true },
        onSendMessage,
        i18n,
      );

      fireEvent.change(screen.getByPlaceholderText("Type a message..."), {
        target: { value: "next message" },
      });
      fireEvent.keyDown(screen.getByPlaceholderText("Type a message..."), {
        key: "Enter",
        shiftKey: false,
      });

      // The New Chat button remounts (mountKey) and navigates (chatId -> null).
      // Which lands first is not guaranteed, so the drop-to-draft has to hold
      // either way: here the remount is observed before the navigation.
      rerender({ isPendingResponse: true }, { remountKey: 2 });
      await flushTimers();
      rerender({ isPendingResponse: false }, { remountKey: 2, chatId: null });
      await flushTimers();

      rerender({ isPendingResponse: false }, { remountKey: 2 });
      await flushTimers();

      expect(screen.getByPlaceholderText("Type a message...")).toHaveValue(
        "next message",
      );
      expect(onSendMessage).not.toHaveBeenCalled();
    });

    it("restores the dropped draft when navigation lands before the remount", async () => {
      const { i18n } = await import("@lingui/core");
      const onSendMessage = vi.fn();
      const rerender = renderQueue(
        { isPendingResponse: true },
        onSendMessage,
        i18n,
      );

      fireEvent.change(screen.getByPlaceholderText("Type a message..."), {
        target: { value: "next message" },
      });
      fireEvent.keyDown(screen.getByPlaceholderText("Type a message..."), {
        key: "Enter",
        shiftKey: false,
      });

      rerender({ isPendingResponse: false }, { remountKey: 2, chatId: null });
      await flushTimers();

      rerender({ isPendingResponse: false }, { remountKey: 2 });
      await flushTimers();

      expect(screen.getByPlaceholderText("Type a message...")).toHaveValue(
        "next message",
      );
      expect(onSendMessage).not.toHaveBeenCalled();
    });

    it("restores the queued message when the turn errors instead of sending", async () => {
      const { i18n } = await import("@lingui/core");
      const onSendMessage = vi.fn();
      const rerender = renderQueue(
        { isPendingResponse: true },
        onSendMessage,
        i18n,
      );

      const textarea = screen.getByPlaceholderText("Type a message...");
      fireEvent.change(textarea, { target: { value: "next message" } });
      fireEvent.keyDown(textarea, { key: "Enter", shiftKey: false });

      rerender({
        isPendingResponse: false,
        messagingError: new Error("stream failed"),
      });
      await flushTimers();

      expect(onSendMessage).not.toHaveBeenCalled();
      expect(textarea).toHaveValue("next message");
      expect(
        screen.queryByTestId("chat-input-queued-message"),
      ).not.toBeInTheDocument();
    });

    it("holds the auto-send while a confirmation card is pending, then sends when it resolves", async () => {
      const { i18n } = await import("@lingui/core");
      const onSendMessage = vi.fn();
      const rerender = renderQueue(
        { isPendingResponse: true },
        onSendMessage,
        i18n,
      );

      const textarea = screen.getByPlaceholderText("Type a message...");
      fireEvent.change(textarea, { target: { value: "next message" } });
      fireEvent.keyDown(textarea, { key: "Enter", shiftKey: false });

      // A tool-consent card is pending for this chat when the turn completes.
      act(() => {
        useConfirmationRegistryStore
          .getState()
          .registerConfirmation(CHAT_ID, "card-1");
      });
      rerender({ isPendingResponse: false });
      await flushTimers();
      expect(onSendMessage).not.toHaveBeenCalled();

      // Resolving the card releases the drain.
      act(() => {
        useConfirmationRegistryStore
          .getState()
          .unregisterConfirmation(CHAT_ID, "card-1");
      });
      await flushTimers();
      expect(onSendMessage).toHaveBeenCalledTimes(1);
      expect(onSendMessage).toHaveBeenCalledWith(
        "next message",
        undefined,
        undefined,
        [],
        [],
      );
    });

    // A reopened chat whose answer still streams takes a queued draft before
    // this page sent anything; it must not go out without the tools.
    it("keeps a queued draft while the tools failed to load, and sends it once they are in", async () => {
      const { i18n } = await import("@lingui/core");
      const onSendMessage = vi.fn();
      const failedFacets = {
        data: undefined,
        error: new Error("down"),
        isLoading: false,
        refetch: vi.fn(),
      };
      mockUseFacets.mockReturnValue(failedFacets);
      const rerender = renderQueue(
        { isPendingResponse: true },
        onSendMessage,
        i18n,
      );

      const textarea = screen.getByPlaceholderText("Type a message...");
      fireEvent.change(textarea, { target: { value: "next message" } });
      fireEvent.keyDown(textarea, { key: "Enter", shiftKey: false });
      expect(
        screen.getByTestId("chat-input-queued-message-edit"),
      ).toHaveTextContent("next message");

      rerender({ isPendingResponse: false });
      await flushTimers();
      expect(onSendMessage).not.toHaveBeenCalled();
      expect(
        screen.getByTestId("chat-input-queued-message-edit"),
      ).toHaveTextContent("next message");
      expect(
        screen.getByText(
          "Failed to load tools for this workspace. You can send once they load.",
        ),
      ).toBeInTheDocument();

      mockUseFacets.mockReturnValue({
        data: {
          facets: [
            { id: "search", display_name: "Search", default_enabled: true },
          ],
          global_facet_settings: undefined,
        },
        error: null,
        isLoading: false,
      });
      rerender({ isPendingResponse: false });
      await flushTimers();
      expect(onSendMessage).toHaveBeenCalledTimes(1);
      expect(onSendMessage).toHaveBeenCalledWith(
        "next message",
        undefined,
        undefined,
        ["search"],
        [],
      );
    });

    it("keeps a queued draft while the models are still loading", async () => {
      const { i18n } = await import("@lingui/core");
      const onSendMessage = vi.fn();
      const selection = {
        availableModels: [],
        selectedModel: null,
        setSelectedModel: vi.fn(),
        isSelectionReady: false,
        isModelsLoading: true,
        isModelsLoaded: false,
        modelsError: null,
        refetchModels: vi.fn(),
      };
      mockUseActiveModelSelection.mockReturnValue(selection);
      const rerender = renderQueue(
        { isPendingResponse: true },
        onSendMessage,
        i18n,
      );

      const textarea = screen.getByPlaceholderText("Type a message...");
      fireEvent.change(textarea, { target: { value: "next message" } });
      fireEvent.keyDown(textarea, { key: "Enter", shiftKey: false });

      rerender({ isPendingResponse: false });
      await flushTimers();
      expect(onSendMessage).not.toHaveBeenCalled();

      const model = { chat_provider_id: "model-a", model_display_name: "A" };
      mockUseActiveModelSelection.mockReturnValue({
        ...selection,
        availableModels: [model],
        selectedModel: model,
        isSelectionReady: true,
        isModelsLoading: false,
        isModelsLoaded: true,
      });
      rerender({ isPendingResponse: false });
      await flushTimers();
      expect(onSendMessage).toHaveBeenCalledTimes(1);
      expect(onSendMessage).toHaveBeenCalledWith(
        "next message",
        undefined,
        "model-a",
        [],
        [],
      );
    });

    it("holds the auto-send while the composer is disabled (add-in busy), then sends when it clears", async () => {
      const { i18n } = await import("@lingui/core");
      const onSendMessage = vi.fn();
      const rerender = renderQueue(
        { isPendingResponse: true },
        onSendMessage,
        i18n,
      );

      const textarea = screen.getByPlaceholderText("Type a message...");
      fireEvent.change(textarea, { target: { value: "next message" } });
      fireEvent.keyDown(textarea, { key: "Enter", shiftKey: false });

      // Turn completes while the composer is still busy (e.g. the add-in is
      // expanding a dropped email) — must not send ahead of staged attachments.
      rerender({ isPendingResponse: false }, { disabled: true });
      await flushTimers();
      expect(onSendMessage).not.toHaveBeenCalled();

      // The busy gate clears and the queued message drains.
      rerender({ isPendingResponse: false }, { disabled: false });
      await flushTimers();
      expect(onSendMessage).toHaveBeenCalledTimes(1);
    });

    it("holds the auto-send while the owner reports a size limit, then sends when it clears", async () => {
      const { i18n } = await import("@lingui/core");
      const onSendMessage = vi.fn();
      const rerender = renderQueue(
        { isPendingResponse: true },
        onSendMessage,
        i18n,
      );

      const textarea = screen.getByPlaceholderText("Type a message...");
      fireEvent.change(textarea, { target: { value: "next message" } });
      fireEvent.keyDown(textarea, { key: "Enter", shiftKey: false });

      // A staged part grew past the limit while the message waited.
      rerender(
        { isPendingResponse: false },
        {
          sizeLimitExceeded: {
            names: ["thread.eml"],
            formatted: "50 MB",
            kind: "size",
          },
        },
      );
      await flushTimers();
      expect(onSendMessage).not.toHaveBeenCalled();

      rerender({ isPendingResponse: false }, { sizeLimitExceeded: null });
      await flushTimers();
      expect(onSendMessage).toHaveBeenCalledTimes(1);
    });

    it("auto-sends the queued attachments' file ids on completion", async () => {
      const attachedFiles = [
        {
          id: "file-1",
          filename: "report.pdf",
          download_url: "/files/report.pdf",
          preview_url: undefined,
          file_contents_unavailable_missing_permissions: false,
          file_capability: {
            extensions: ["pdf"],
            id: "pdf",
            mime_types: ["application/pdf"],
            operations: ["extract_text"],
          },
        },
      ] as unknown as FileUploadItem[];
      mockUseChatInputHandlers.mockReturnValue({
        attachedFiles,
        fileError: null,
        setFileError: vi.fn(),
        handleFilesUploaded: vi.fn(),
        handleRemoveFile: vi.fn(),
        handleRemoveAllFiles: vi.fn(),
        setAttachedFiles: vi.fn(),
        createSubmitHandler: () => (event: FormEvent) => event.preventDefault(),
      });

      const { i18n } = await import("@lingui/core");
      const onSendMessage = vi.fn();
      const rerender = renderQueue(
        { isPendingResponse: true },
        onSendMessage,
        i18n,
      );

      const textarea = screen.getByPlaceholderText("Type a message...");
      fireEvent.change(textarea, { target: { value: "with attachment" } });
      fireEvent.keyDown(textarea, { key: "Enter", shiftKey: false });

      rerender({ isPendingResponse: false });
      await flushTimers();

      expect(onSendMessage).toHaveBeenCalledTimes(1);
      expect(onSendMessage).toHaveBeenCalledWith(
        "with attachment",
        ["file-1"],
        undefined,
        [],
        [],
      );
    });

    it("sends exactly once across a multi-step turn that bounces pending true->false->true->false", async () => {
      const { i18n } = await import("@lingui/core");
      const onSendMessage = vi.fn();
      const rerender = renderQueue(
        { isPendingResponse: true },
        onSendMessage,
        i18n,
      );

      const textarea = screen.getByPlaceholderText("Type a message...");
      fireEvent.change(textarea, { target: { value: "next message" } });
      fireEvent.keyDown(textarea, { key: "Enter", shiftKey: false });

      // First completion edge arms the drain, but a follow-up tool step flips
      // pending back true before the deferred send fires — it must not send yet.
      rerender({ isPendingResponse: false });
      rerender({ isPendingResponse: true });
      await flushTimers();
      expect(onSendMessage).not.toHaveBeenCalled();

      // Only the final completion drains, exactly once.
      rerender({ isPendingResponse: false });
      await flushTimers();
      expect(onSendMessage).toHaveBeenCalledTimes(1);
    });

    it("shows a Send/Queue button beside Stop while streaming with content", async () => {
      const { i18n } = await import("@lingui/core");
      const onSendMessage = vi.fn();
      renderQueue({ isPendingResponse: true }, onSendMessage, i18n);

      // Empty composer while streaming → only Stop.
      expect(
        screen.getByTestId("chat-input-stop-generation"),
      ).toBeInTheDocument();
      expect(
        screen.queryByTestId("chat-input-queue-message"),
      ).not.toBeInTheDocument();

      // Typing surfaces the Send/Queue button alongside Stop (two controls).
      const textarea = screen.getByPlaceholderText("Type a message...");
      fireEvent.change(textarea, { target: { value: "next message" } });
      expect(
        screen.getByTestId("chat-input-queue-message"),
      ).toBeInTheDocument();
      expect(
        screen.getByTestId("chat-input-stop-generation"),
      ).toBeInTheDocument();
    });

    it("queues via the Send/Queue button just like Enter", async () => {
      const { i18n } = await import("@lingui/core");
      const onSendMessage = vi.fn();
      renderQueue({ isPendingResponse: true }, onSendMessage, i18n);

      const textarea = screen.getByPlaceholderText("Type a message...");
      fireEvent.change(textarea, { target: { value: "clicked queue" } });
      fireEvent.click(screen.getByTestId("chat-input-queue-message"));

      expect(
        screen.getByTestId("chat-input-queued-message-edit"),
      ).toHaveTextContent("clicked queue");
      expect(onSendMessage).not.toHaveBeenCalled();
      expect(textarea).toHaveValue("");
    });

    it("confirms before overwriting an existing queued message, then replaces", async () => {
      const { i18n } = await import("@lingui/core");
      const onSendMessage = vi.fn();
      renderQueue({ isPendingResponse: true }, onSendMessage, i18n);

      const textarea = screen.getByPlaceholderText("Type a message...");
      fireEvent.change(textarea, { target: { value: "first" } });
      fireEvent.keyDown(textarea, { key: "Enter", shiftKey: false });
      expect(
        screen.getByTestId("chat-input-queued-message-edit"),
      ).toHaveTextContent("first");

      // Queuing again raises the confirm; the store is not touched yet and the
      // new draft stays in the composer.
      fireEvent.change(textarea, { target: { value: "second" } });
      fireEvent.keyDown(textarea, { key: "Enter", shiftKey: false });
      expect(
        screen.getByText("Replace the queued message?"),
      ).toBeInTheDocument();
      expect(
        screen.getByTestId("chat-input-queued-message-edit"),
      ).toHaveTextContent("first");
      expect(textarea).toHaveValue("second");
      expect(onSendMessage).not.toHaveBeenCalled();

      // Replace swaps in the new draft and clears the composer.
      fireEvent.click(screen.getByText("Replace"));
      expect(
        screen.queryByText("Replace the queued message?"),
      ).not.toBeInTheDocument();
      expect(
        screen.getByTestId("chat-input-queued-message-edit"),
      ).toHaveTextContent("second");
      expect(textarea).toHaveValue("");
    });

    it("keeps both the queued message and the new draft when overwrite is declined", async () => {
      const { i18n } = await import("@lingui/core");
      const onSendMessage = vi.fn();
      renderQueue({ isPendingResponse: true }, onSendMessage, i18n);

      const textarea = screen.getByPlaceholderText("Type a message...");
      fireEvent.change(textarea, { target: { value: "first" } });
      fireEvent.keyDown(textarea, { key: "Enter", shiftKey: false });

      fireEvent.change(textarea, { target: { value: "second" } });
      fireEvent.keyDown(textarea, { key: "Enter", shiftKey: false });
      expect(
        screen.getByText("Replace the queued message?"),
      ).toBeInTheDocument();

      fireEvent.click(screen.getByText("Keep queued"));
      expect(
        screen.queryByText("Replace the queued message?"),
      ).not.toBeInTheDocument();
      // Original queue kept; new draft still in the composer — nothing lost.
      expect(
        screen.getByTestId("chat-input-queued-message-edit"),
      ).toHaveTextContent("first");
      expect(textarea).toHaveValue("second");
    });
  });

  describe("assistant @-mentions (ERMAIN-618)", () => {
    const RESEARCHER = {
      id: "assistant-research",
      name: "Researcher",
      description: "Finds and cites sources",
      owner_email: "research@example.com",
    };
    const EDITOR = {
      id: "assistant-editor",
      name: "Editor",
      description: "Tightens prose",
      owner_email: "editor@example.com",
    };

    const submitHandlerThatSends =
      (
        message: string,
        attachedFiles: FileUploadItem[],
        innerOnSendMessage: (message: string, inputFileIds?: string[]) => void,
        isLoading: boolean,
        disabled: boolean,
        resetMessage: () => void,
      ) =>
      (event: FormEvent) => {
        event.preventDefault();
        if (isLoading || disabled) return;
        const trimmed = message.trim();
        const fileIds = attachedFiles.map((file) => file.id);
        if (trimmed || fileIds.length > 0) {
          innerOnSendMessage(trimmed, fileIds.length > 0 ? fileIds : undefined);
          resetMessage();
        }
      };

    const enableDelegation = (
      delegationDedicatedPicker?: boolean,
      attachedFiles: FileUploadItem[] = [],
    ) => {
      mockUseAssistantsFeature.mockReturnValue({
        enabled: true,
        delegationEnabled: true,
        delegationDedicatedPicker,
      });
      mockUseListAssistants.mockReturnValue({ data: [RESEARCHER, EDITOR] });
      mockUseFrequentAssistants.mockReturnValue({
        data: { assistants: [RESEARCHER, EDITOR] },
      });
      mockUseChatInputHandlers.mockReturnValue({
        attachedFiles,
        fileError: null,
        setFileError: vi.fn(),
        handleFilesUploaded: vi.fn(),
        handleRemoveFile: vi.fn(),
        handleRemoveAllFiles: vi.fn(),
        setAttachedFiles: vi.fn(),
        createSubmitHandler: submitHandlerThatSends,
      });
    };

    const renderComposer = async (
      onSendMessage: () => void,
      props: Partial<Parameters<typeof ChatInput>[0]> = {},
    ) => {
      const queryClient = new QueryClient({
        defaultOptions: {
          queries: { retry: false },
          mutations: { retry: false },
        },
      });
      const { i18n } = await import("@lingui/core");
      render(
        <QueryClientProvider client={queryClient}>
          <I18nProvider i18n={i18n}>
            <ChatInput
              onSendMessage={onSendMessage}
              chatId="chat-1"
              {...props}
            />
          </I18nProvider>
        </QueryClientProvider>,
      );
      return screen.getByPlaceholderText("Type a message...");
    };

    // The popover primitive places focus one frame after opening, so anything
    // asserting where the caret ended up has to let that frame run.
    const flushFrame = async () => {
      await act(async () => {
        await new Promise((resolve) => requestAnimationFrame(resolve));
      });
    };

    const typeWithCaretAtEnd = (textarea: HTMLElement, value: string) => {
      fireEvent.change(textarea, { target: { value } });
      (textarea as HTMLTextAreaElement).setSelectionRange(
        value.length,
        value.length,
      );
      fireEvent.select(textarea);
    };

    beforeEach(() => {
      useMessageQueueStore.setState({ queuedBySessionId: {} });
    });

    it("issues no assistant queries and offers no mention surface while delegation is off", async () => {
      const textarea = await renderComposer(vi.fn());

      expect(mockUseListAssistants).toHaveBeenCalledWith(skipToken);
      expect(mockUseFrequentAssistants).toHaveBeenCalledWith(skipToken);

      typeWithCaretAtEnd(textarea, "@Res");

      expect(
        screen.queryByTestId("chat-input-mention-anchor"),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByTestId("chat-input-mention-option-assistant-research"),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByTestId("chat-input-mention-backdrop"),
      ).not.toBeInTheDocument();
      expect(mockFacetSelector).not.toHaveBeenCalled();
    });

    it("sends discovery only for the selected @Any token and resets it after sending", async () => {
      enableDelegation();
      mockUseAssistantsFeature.mockReturnValue({
        enabled: true,
        delegationEnabled: true,
        discoveryEnabled: true,
      });
      mockUseListAssistants.mockReturnValue({
        data: [{ id: "real-any", name: "Any" }],
      });
      const send = vi.fn();
      const textarea = await renderComposer(send);
      typeWithCaretAtEnd(textarea, "@Any");
      fireEvent.click(screen.getByTestId("chat-input-mention-option-real-any"));
      typeWithCaretAtEnd(textarea, '@"Any" @A');
      fireEvent.click(
        screen.getByTestId("chat-input-mention-option-assistant-discovery"),
      );
      fireEvent.keyDown(textarea, { key: "Enter" });
      expect(send.mock.lastCall?.[4]).toEqual([
        { id: "real-any", name: "Any", token: '@"Any"' },
        expect.objectContaining({ kind: "discovery" }),
      ]);
      typeWithCaretAtEnd(textarea, "pasted @Any text");
      fireEvent.keyDown(textarea, { key: "Enter" });
      expect(send.mock.lastCall?.[4]).toEqual([]);
    });

    it("opens the picker on a typed @ and inserts the token on selection", async () => {
      enableDelegation();
      const textarea = await renderComposer(vi.fn());

      typeWithCaretAtEnd(textarea, "@Res");

      const option = screen.getByTestId(
        "chat-input-mention-option-assistant-research",
      );
      expect(option).toHaveTextContent("Researcher");
      expect(option).toHaveTextContent("Finds and cites sources");
      expect(
        screen.queryByTestId("chat-input-mention-option-assistant-editor"),
      ).not.toBeInTheDocument();

      fireEvent.click(option);

      expect(textarea).toHaveValue("@Researcher ");
      expect(
        screen.queryByTestId("chat-input-mention-option-assistant-research"),
      ).not.toBeInTheDocument();
    });

    it("announces the open picker to a screen reader without repeating per keystroke", async () => {
      enableDelegation();
      const textarea = await renderComposer(vi.fn());

      const liveRegion = screen.getByRole("status");
      expect(liveRegion).toHaveTextContent("");

      typeWithCaretAtEnd(textarea, "@Res");
      expect(liveRegion).toHaveTextContent(/down arrow to browse/i);

      const announced = liveRegion.textContent;
      typeWithCaretAtEnd(textarea, "@Resea");
      expect(liveRegion.textContent).toBe(announced);

      typeWithCaretAtEnd(textarea, "@Researcher zzz");
      expect(liveRegion).toHaveTextContent("");
    });

    it("does not open the picker for an address-like @", async () => {
      enableDelegation();
      const textarea = await renderComposer(vi.fn());

      typeWithCaretAtEnd(textarea, "mail me at research@ex");

      expect(
        screen.queryByTestId("chat-input-mention-option-assistant-research"),
      ).not.toBeInTheDocument();
    });

    it("selects the top match on Enter instead of sending", async () => {
      enableDelegation();
      const onSendMessage = vi.fn();
      const textarea = await renderComposer(onSendMessage);

      typeWithCaretAtEnd(textarea, "@Res");
      fireEvent.keyDown(textarea, { key: "Enter", shiftKey: false });

      expect(onSendMessage).not.toHaveBeenCalled();
      expect(textarea).toHaveValue("@Researcher ");
    });

    it("moves into the picker with the arrows and selects with Enter", async () => {
      enableDelegation();
      const onSendMessage = vi.fn();
      const textarea = await renderComposer(onSendMessage);

      typeWithCaretAtEnd(textarea, "@");
      fireEvent.keyDown(textarea, { key: "ArrowDown" });
      expect(
        screen.getByTestId("chat-input-mention-option-assistant-research"),
      ).toHaveFocus();

      fireEvent.keyDown(document.activeElement as HTMLElement, {
        key: "ArrowDown",
      });
      const editorRow = screen.getByTestId(
        "chat-input-mention-option-assistant-editor",
      );
      expect(editorRow).toHaveFocus();

      fireEvent.click(editorRow);
      expect(textarea).toHaveValue("@Editor ");
      expect(onSendMessage).not.toHaveBeenCalled();
    });

    it("leaves the caret in the composer while the picker is open", async () => {
      enableDelegation();
      const textarea = await renderComposer(vi.fn());
      textarea.focus();

      typeWithCaretAtEnd(textarea, "@Res");
      await flushFrame();

      expect(
        screen.getByTestId("chat-input-mention-option-assistant-research"),
      ).toBeInTheDocument();
      expect(textarea).toHaveFocus();
    });

    it("closes on Escape and hands focus back to the composer", async () => {
      enableDelegation();
      const textarea = await renderComposer(vi.fn());

      typeWithCaretAtEnd(textarea, "@");
      expect(
        screen.getByTestId("chat-input-mention-option-assistant-research"),
      ).toBeInTheDocument();

      fireEvent.keyDown(textarea, { key: "ArrowDown" });
      fireEvent.keyDown(document.activeElement as HTMLElement, {
        key: "Escape",
      });

      expect(
        screen.queryByTestId("chat-input-mention-option-assistant-research"),
      ).not.toBeInTheDocument();
      expect(textarea).toHaveFocus();
    });

    // The keyup of the dismissing Escape re-reads the same text and caret, so
    // without a dismissal latch the picker is back before the key is released.
    it("stays dismissed for the rest of the key press and lets Enter send", async () => {
      enableDelegation();
      const onSendMessage = vi.fn();
      const textarea = await renderComposer(onSendMessage);

      typeWithCaretAtEnd(textarea, "ping @Res");
      fireEvent.keyDown(textarea, { key: "Escape" });
      fireEvent.keyUp(textarea, { key: "Escape" });
      fireEvent.select(textarea);
      await flushFrame();

      expect(
        screen.queryByTestId("chat-input-mention-option-assistant-research"),
      ).not.toBeInTheDocument();

      fireEvent.keyDown(textarea, { key: "Enter", shiftKey: false });

      expect(onSendMessage).toHaveBeenCalledWith(
        "ping @Res",
        undefined,
        undefined,
        [],
        [],
      );
    });

    it("re-arms the picker once the fragment is edited again", async () => {
      enableDelegation();
      const textarea = await renderComposer(vi.fn());

      typeWithCaretAtEnd(textarea, "ping @Res");
      fireEvent.keyDown(textarea, { key: "Escape" });
      fireEvent.keyUp(textarea, { key: "Escape" });
      typeWithCaretAtEnd(textarea, "ping @Rese");

      expect(
        screen.getByTestId("chat-input-mention-option-assistant-research"),
      ).toBeInTheDocument();
    });

    it("sends the mentioned ids resolved from the text", async () => {
      enableDelegation();
      const onSendMessage = vi.fn();
      const textarea = await renderComposer(onSendMessage);

      typeWithCaretAtEnd(textarea, "@Res");
      fireEvent.click(
        screen.getByTestId("chat-input-mention-option-assistant-research"),
      );
      typeWithCaretAtEnd(textarea, "@Researcher please summarize");
      fireEvent.keyDown(textarea, { key: "Enter", shiftKey: false });

      expect(onSendMessage).toHaveBeenCalledWith(
        "@Researcher please summarize",
        undefined,
        undefined,
        [],
        [{ id: "assistant-research", name: "Researcher" }],
      );
    });

    // The highlight exists to show which tokens actually delegate, so it has to
    // mark exactly what the send resolves — never a hand-typed look-alike.
    it("highlights the picked mention only, matching what it sends", async () => {
      enableDelegation();
      const onSendMessage = vi.fn();
      const textarea = await renderComposer(onSendMessage);

      typeWithCaretAtEnd(textarea, "@Editor please");

      expect(
        screen.queryAllByTestId("chat-input-mention-highlight"),
      ).toHaveLength(0);

      typeWithCaretAtEnd(textarea, "@Editor please @Res");
      fireEvent.click(
        screen.getByTestId("chat-input-mention-option-assistant-research"),
      );

      expect(textarea).toHaveValue("@Editor please @Researcher ");
      expect(
        screen
          .getAllByTestId("chat-input-mention-highlight")
          .map((span) => span.textContent),
      ).toEqual(["@Researcher"]);
      expect(
        screen.getByTestId("chat-input-mention-backdrop").textContent,
      ).toBe("@Editor please @Researcher ");

      fireEvent.keyDown(textarea, { key: "Enter", shiftKey: false });

      expect(onSendMessage).toHaveBeenCalledWith(
        "@Editor please @Researcher",
        undefined,
        undefined,
        [],
        [{ id: "assistant-research", name: "Researcher" }],
      );
    });

    it("drops the mention when its token is deleted from the text", async () => {
      enableDelegation();
      const onSendMessage = vi.fn();
      const textarea = await renderComposer(onSendMessage);

      typeWithCaretAtEnd(textarea, "@Res");
      fireEvent.click(
        screen.getByTestId("chat-input-mention-option-assistant-research"),
      );
      typeWithCaretAtEnd(textarea, "please summarize");
      fireEvent.keyDown(textarea, { key: "Enter", shiftKey: false });

      expect(onSendMessage).toHaveBeenCalledWith(
        "please summarize",
        undefined,
        undefined,
        [],
        [],
      );
    });

    it("carries the queued message's mentions through the drain", async () => {
      enableDelegation();
      mockUseAssistantsFeature.mockReturnValue({
        enabled: true,
        delegationEnabled: true,
        discoveryEnabled: true,
      });
      const onSendMessage = vi.fn();
      const queryClient = new QueryClient({
        defaultOptions: {
          queries: { retry: false },
          mutations: { retry: false },
        },
      });
      const { i18n } = await import("@lingui/core");
      const ui = (isPendingResponse: boolean) => {
        mockUseChatContext.mockReturnValue({
          isPendingResponse,
          isMessagingLoading: false,
          isUploading: false,
          cancelMessage: vi.fn(),
          messagingError: null,
        });
        return (
          <QueryClientProvider client={queryClient}>
            <I18nProvider i18n={i18n}>
              <ChatInput onSendMessage={onSendMessage} chatId="chat-1" />
            </I18nProvider>
          </QueryClientProvider>
        );
      };
      const { rerender } = render(ui(true));

      const textarea = screen.getByPlaceholderText("Type a message...");
      typeWithCaretAtEnd(textarea, "@Res");
      fireEvent.click(
        screen.getByTestId("chat-input-mention-option-assistant-research"),
      );
      typeWithCaretAtEnd(textarea, "@Researcher @A");
      fireEvent.click(
        screen.getByTestId("chat-input-mention-option-assistant-discovery"),
      );
      typeWithCaretAtEnd(textarea, "@Researcher @Any take over");
      fireEvent.keyDown(textarea, { key: "Enter", shiftKey: false });
      expect(textarea).toHaveValue("");

      rerender(ui(false));
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 5));
      });

      expect(onSendMessage).toHaveBeenCalledWith(
        "@Researcher @Any take over",
        undefined,
        undefined,
        [],
        [
          { id: "assistant-research", name: "Researcher" },
          expect.objectContaining({ kind: "discovery" }),
        ],
      );
    });

    // The seeded draft carries its mentions; a remount that keeps only the text
    // would submit an ordinary run behind an unchanged @token.
    it("keeps a draft's mentions across a remount", async () => {
      enableDelegation();
      const onSendMessage = vi.fn();
      const queryClient = new QueryClient({
        defaultOptions: {
          queries: { retry: false },
          mutations: { retry: false },
        },
      });
      const { i18n } = await import("@lingui/core");
      const ui = (mountKey: number) => (
        <QueryClientProvider client={queryClient}>
          <I18nProvider i18n={i18n}>
            <ChatInput
              key={mountKey}
              onSendMessage={onSendMessage}
              chatId="chat-1"
            />
          </I18nProvider>
        </QueryClientProvider>
      );
      const { rerender } = render(ui(1));

      const textarea = screen.getByPlaceholderText("Type a message...");
      typeWithCaretAtEnd(textarea, "@Res");
      fireEvent.click(
        screen.getByTestId("chat-input-mention-option-assistant-research"),
      );
      typeWithCaretAtEnd(textarea, "@Researcher hello");

      rerender(ui(2));

      const remounted = screen.getByPlaceholderText("Type a message...");
      expect(remounted).toHaveValue("@Researcher hello");
      fireEvent.keyDown(remounted, { key: "Enter", shiftKey: false });

      expect(onSendMessage).toHaveBeenCalledWith(
        "@Researcher hello",
        undefined,
        undefined,
        [],
        [{ id: "assistant-research", name: "Researcher" }],
      );
    });

    // The tracked list is restored from the draft and outlives the assistant
    // query, so a highlight gated on that query would leave a token that still
    // delegates reading as plain text.
    it("keeps highlighting a restored mention while the assistant list is unavailable", async () => {
      enableDelegation();
      const onSendMessage = vi.fn();
      const queryClient = new QueryClient({
        defaultOptions: {
          queries: { retry: false },
          mutations: { retry: false },
        },
      });
      const { i18n } = await import("@lingui/core");
      const ui = (mountKey: number) => (
        <QueryClientProvider client={queryClient}>
          <I18nProvider i18n={i18n}>
            <ChatInput
              key={mountKey}
              onSendMessage={onSendMessage}
              chatId="chat-1"
            />
          </I18nProvider>
        </QueryClientProvider>
      );
      const { rerender } = render(ui(1));

      const textarea = screen.getByPlaceholderText("Type a message...");
      typeWithCaretAtEnd(textarea, "@Res");
      fireEvent.click(
        screen.getByTestId("chat-input-mention-option-assistant-research"),
      );
      typeWithCaretAtEnd(textarea, "@Researcher please review");

      // The cached list is gone by the time the composer comes back, so the
      // mention affordances have nothing to offer.
      mockUseListAssistants.mockReturnValue({ data: undefined });
      mockUseFrequentAssistants.mockReturnValue({ data: undefined });
      rerender(ui(2));

      const remounted = screen.getByPlaceholderText("Type a message...");
      expect(remounted).toHaveValue("@Researcher please review");
      expect(
        screen
          .getAllByTestId("chat-input-mention-highlight")
          .map((span) => span.textContent),
      ).toEqual(["@Researcher"]);

      fireEvent.keyDown(remounted, { key: "Enter", shiftKey: false });

      expect(onSendMessage).toHaveBeenCalledWith(
        "@Researcher please review",
        undefined,
        undefined,
        [],
        [{ id: "assistant-research", name: "Researcher" }],
      );
    });

    it("fades the highlight with the composer text while the draft is locked", async () => {
      enableDelegation();
      const queryClient = new QueryClient({
        defaultOptions: {
          queries: { retry: false },
          mutations: { retry: false },
        },
      });
      const { i18n } = await import("@lingui/core");
      const ui = (disabled: boolean) => (
        <QueryClientProvider client={queryClient}>
          <I18nProvider i18n={i18n}>
            <ChatInput
              onSendMessage={vi.fn()}
              chatId="chat-1"
              disabled={disabled}
            />
          </I18nProvider>
        </QueryClientProvider>
      );
      const { rerender } = render(ui(false));

      const textarea = screen.getByPlaceholderText("Type a message...");
      typeWithCaretAtEnd(textarea, "@Res");
      fireEvent.click(
        screen.getByTestId("chat-input-mention-option-assistant-research"),
      );
      expect(screen.getByTestId("chat-input-mention-backdrop")).not.toHaveClass(
        "opacity-50",
      );

      rerender(ui(true));

      expect(textarea).toBeDisabled();
      expect(screen.getByTestId("chat-input-mention-backdrop")).toHaveClass(
        "opacity-50",
      );
    });

    it("searches and delegates to a Hub assistant using its published assistant ID", async () => {
      enableDelegation();
      mockUseListAssistants.mockReturnValue({ data: [] });
      mockUseFrequentAssistants.mockReturnValue({ data: { assistants: [] } });
      mockUseAssistantHubConfig.mockReturnValue({ data: { enabled: true } });
      mockUseListAssistantHubAssistants.mockReturnValue({
        data: {
          versions: [
            {
              hub_assistant_id: "hub-stable-id",
              assistant_id: "published-assistant-id",
              assistant: {
                name: "Hub researcher",
                description: "Finds sources",
              },
            },
          ],
        },
      });
      const onSendMessage = vi.fn();
      const textarea = await renderComposer(onSendMessage);
      typeWithCaretAtEnd(textarea, "@");
      fireEvent.click(screen.getByTestId("chat-input-mention-browse"));
      fireEvent.change(screen.getByTestId("chat-input-mention-browse-search"), {
        target: { value: "researcher" },
      });
      fireEvent.click(
        screen.getByTestId(
          "chat-input-mention-browse-option-published-assistant-id",
        ),
      );
      expect(textarea).toHaveValue("@Hub researcher ");
      fireEvent.keyDown(textarea, { key: "Enter", shiftKey: false });
      expect(onSendMessage).toHaveBeenCalledWith(
        "@Hub researcher",
        undefined,
        undefined,
        [],
        [{ id: "published-assistant-id", name: "Hub researcher" }],
      );
    });

    it("inserts a mention picked from the browse dialog", async () => {
      enableDelegation();
      const textarea = await renderComposer(vi.fn());

      typeWithCaretAtEnd(textarea, "@");
      fireEvent.click(screen.getByTestId("chat-input-mention-browse"));

      fireEvent.change(screen.getByTestId("chat-input-mention-browse-search"), {
        target: { value: "Editor" },
      });
      expect(
        screen.queryByTestId(
          "chat-input-mention-browse-option-assistant-research",
        ),
      ).not.toBeInTheDocument();

      fireEvent.click(
        screen.getByTestId("chat-input-mention-browse-option-assistant-editor"),
      );

      expect(textarea).toHaveValue("@Editor ");
      expect(
        screen.queryByTestId("chat-input-mention-browse-search"),
      ).not.toBeInTheDocument();
    });

    // A pick has to place the caret before the browser can deliver the next
    // key. Keys that arrive in between must land after the token, in order.
    describe("caret after a pick", () => {
      const nativeValueSetter = Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value",
      )?.set;

      // Inserts each character at the live selection, the way a keystroke does,
      // so a caret moved out from under the typist shows as reordered text.
      const typeAtCaret = (textarea: HTMLTextAreaElement, text: string) => {
        for (const char of text) {
          const { selectionStart, selectionEnd, value } = textarea;
          nativeValueSetter?.call(
            textarea,
            value.slice(0, selectionStart) + char + value.slice(selectionEnd),
          );
          textarea.setSelectionRange(selectionStart + 1, selectionStart + 1);
          fireEvent.input(textarea);
        }
      };

      const selectionOf = (textarea: HTMLTextAreaElement) => [
        textarea.selectionStart,
        textarea.selectionEnd,
      ];

      const renderFocusedComposer = async () => {
        enableDelegation();
        const textarea = (await renderComposer(vi.fn())) as HTMLTextAreaElement;
        textarea.focus();
        return textarea;
      };

      const picks: Record<string, (textarea: HTMLTextAreaElement) => void> = {
        click: () =>
          fireEvent.click(
            screen.getByTestId("chat-input-mention-option-assistant-research"),
          ),
        Enter: (textarea) => fireEvent.keyDown(textarea, { key: "Enter" }),
        Tab: (textarea) => fireEvent.keyDown(textarea, { key: "Tab" }),
        "focused row": (textarea) => {
          fireEvent.keyDown(textarea, { key: "ArrowDown" });
          const row = screen.getByTestId(
            "chat-input-mention-option-assistant-research",
          );
          expect(row).toHaveFocus();
          fireEvent.click(row);
        },
      };

      it.each(Object.keys(picks))(
        "keeps keys typed right after a %s pick in order",
        async (pick) => {
          const textarea = await renderFocusedComposer();

          typeWithCaretAtEnd(textarea, "@Res");
          picks[pick](textarea);

          expect(textarea).toHaveValue("@Researcher ");
          expect(textarea).toHaveFocus();
          expect(selectionOf(textarea)).toEqual([12, 12]);

          typeAtCaret(textarea, "dele");
          await flushFrame();
          typeAtCaret(textarea, "gate");

          expect(textarea).toHaveValue("@Researcher delegate");
        },
      );

      it("puts the caret right after a token picked mid-draft", async () => {
        const textarea = await renderFocusedComposer();

        fireEvent.change(textarea, { target: { value: "ping @Res world" } });
        textarea.setSelectionRange(9, 9);
        fireEvent.select(textarea);
        fireEvent.keyDown(textarea, { key: "Enter" });

        expect(textarea).toHaveValue("ping @Researcher world");
        expect(textarea).toHaveFocus();
        expect(selectionOf(textarea)).toEqual([17, 17]);

        typeAtCaret(textarea, "please ");
        await flushFrame();

        expect(textarea).toHaveValue("ping @Researcher please world");
        expect(selectionOf(textarea)).toEqual([24, 24]);
      });

      it("steps past the space when the pick leaves the text unchanged", async () => {
        const textarea = await renderFocusedComposer();

        fireEvent.change(textarea, { target: { value: "@Researcher world" } });
        textarea.setSelectionRange(11, 11);
        fireEvent.select(textarea);
        fireEvent.keyDown(textarea, { key: "Enter" });

        expect(textarea).toHaveValue("@Researcher world");
        expect(selectionOf(textarea)).toEqual([12, 12]);
      });

      it("lands a menu pick at the end of the draft with focus and caret after it", async () => {
        const textarea = await renderFocusedComposer();

        fireEvent.change(textarea, { target: { value: "please review" } });
        textarea.setSelectionRange(3, 3);
        fireEvent.select(textarea);
        textarea.blur();

        const section = mockFacetSelector.mock.calls.at(-1)?.[0]
          .assistantSection as AddMenuSection;
        act(() => (section.items[0] as AddMenuActionItem).onSelect());
        fireEvent.click(
          screen.getByTestId(
            "chat-input-mention-browse-option-assistant-research",
          ),
        );

        expect(textarea).toHaveValue("please review @Researcher ");
        expect(textarea).toHaveFocus();
        expect(selectionOf(textarea)).toEqual([26, 26]);

        typeAtCaret(textarea, "dele");
        await flushFrame();
        typeAtCaret(textarea, "gate");

        expect(textarea).toHaveValue("please review @Researcher delegate");
      });

      it("keeps keys typed right after a browse-dialog pick in order", async () => {
        const textarea = await renderFocusedComposer();

        typeWithCaretAtEnd(textarea, "@");
        fireEvent.click(screen.getByTestId("chat-input-mention-browse"));
        fireEvent.click(
          screen.getByTestId(
            "chat-input-mention-browse-option-assistant-editor",
          ),
        );

        expect(textarea).toHaveValue("@Editor ");
        expect(textarea).toHaveFocus();
        expect(selectionOf(textarea)).toEqual([8, 8]);

        typeAtCaret(textarea, "dele");
        await flushFrame();
        typeAtCaret(textarea, "gate");

        expect(textarea).toHaveValue("@Editor delegate");
      });
    });

    it("browses the whole accessible list and filters on one character", async () => {
      enableDelegation();
      const archivist = {
        id: "assistant-archivist",
        name: "Archivist",
        description: "Keeps the record",
      };
      mockUseListAssistants.mockReturnValue({
        data: [
          RESEARCHER,
          EDITOR,
          ...Array.from({ length: 4 }, (_, index) => ({
            id: `assistant-extra-${index}`,
            name: `Extra ${index}`,
          })),
          archivist,
        ],
      });
      const textarea = await renderComposer(vi.fn());

      typeWithCaretAtEnd(textarea, "@");
      // Only the frequent handful is suggested inline.
      expect(
        screen.queryByTestId("chat-input-mention-option-assistant-archivist"),
      ).not.toBeInTheDocument();

      fireEvent.click(screen.getByTestId("chat-input-mention-browse"));
      await flushFrame();

      const search = screen.getByTestId("chat-input-mention-browse-search");
      expect(search).toHaveFocus();
      expect(
        screen.getByTestId(
          "chat-input-mention-browse-option-assistant-archivist",
        ),
      ).toBeInTheDocument();

      fireEvent.change(search, { target: { value: "A" } });
      fireEvent.click(
        screen.getByTestId(
          "chat-input-mention-browse-option-assistant-archivist",
        ),
      );

      expect(textarea).toHaveValue("@Archivist ");
    });

    it("clears the browse filter when the dialog is dismissed", async () => {
      enableDelegation();
      const textarea = await renderComposer(vi.fn());

      typeWithCaretAtEnd(textarea, "@");
      fireEvent.click(screen.getByTestId("chat-input-mention-browse"));
      fireEvent.change(screen.getByTestId("chat-input-mention-browse-search"), {
        target: { value: "Editor" },
      });
      fireEvent.keyDown(document, { key: "Escape" });

      expect(textarea).toHaveFocus();

      typeWithCaretAtEnd(textarea, "@ ");
      typeWithCaretAtEnd(textarea, "@");
      fireEvent.click(screen.getByTestId("chat-input-mention-browse"));

      expect(
        screen.getByTestId("chat-input-mention-browse-search"),
      ).toHaveValue("");
      expect(
        screen.getByTestId(
          "chat-input-mention-browse-option-assistant-research",
        ),
      ).toBeInTheDocument();
    });

    it.each([false, true])(
      "moves assistant search out of the menu (mobile=%s)",
      async (mobile) => {
        enableDelegation(true, [
          {
            id: "file-1",
            filename: "report.pdf",
            download_url: "/report.pdf",
            file_contents_unavailable_missing_permissions: false,
            is_sharepoint_file: false,
            file_capability: {
              id: "pdf",
              mime_types: ["application/pdf"],
              extensions: ["pdf"],
              operations: [],
            },
          },
        ]);
        mockUseIsMobile.mockReturnValue(mobile);
        mockUseFacets.mockReturnValue({
          data: { facets: [{ id: "tool", name: "Tool" }] },
          error: null,
        });
        const onSend = vi.fn();
        const textarea = await renderComposer(onSend, {
          contextItems: [
            {
              id: "doc",
              kind: "word.document",
              origin: "ambient",
              dismissScope: "chat",
              state: "included",
              label: "Supply agreement",
              icon: "document",
            },
          ],
        });
        typeWithCaretAtEnd(textarea, "Please review");
        const trigger = screen.getByRole("button", {
          name: "Assistants",
        });
        expect(trigger).toHaveTextContent(/^Assistants$/);
        expect(trigger).toHaveAttribute("title", "Assistants");
        expect(trigger).toHaveAttribute("aria-haspopup", "dialog");
        expect(trigger).toHaveAttribute("aria-expanded", "false");
        if (mobile) {
          expect(
            mockChatInputAddControls.mock.lastCall?.[0].menu.assistants,
          ).toBeUndefined();
        } else {
          expect(
            mockFacetSelector.mock.lastCall?.[0].assistantSection,
          ).toBeUndefined();
        }

        trigger.focus();
        await userEvent.keyboard("{Enter}");
        expect(trigger).toHaveAttribute("aria-expanded", "true");
        const search = screen.getByRole("searchbox");
        expect(search).toHaveFocus();
        fireEvent.change(search, { target: { value: "zzzzzz" } });
        expect(
          screen.getByText("No assistants match your search"),
        ).toBeInTheDocument();
        expect(search).toHaveFocus();
        await userEvent.keyboard("{Escape}");
        expect(trigger).toHaveFocus();
        expect(textarea).toHaveValue("Please review");

        await userEvent.keyboard(" ");
        fireEvent.change(screen.getByRole("searchbox"), {
          target: { value: "Tightens prose" },
        });
        await userEvent.tab();
        expect(
          screen.getByRole("button", { name: /Editor.*Tightens prose/ }),
        ).toHaveFocus();
        await userEvent.keyboard("{Enter}");
        expect(textarea).toHaveFocus();
        expect(textarea).toHaveValue("Please review @Editor ");
        expect(screen.getByText("Supply agreement")).toBeInTheDocument();
        fireEvent.keyDown(textarea, { key: "Enter" });
        expect(onSend).toHaveBeenCalledWith(
          "Please review @Editor",
          ["file-1"],
          undefined,
          [],
          [{ id: EDITOR.id, name: EDITOR.name }],
        );
      },
    );

    it("disables the dedicated picker while the composer is locked", async () => {
      enableDelegation(true);
      await renderComposer(vi.fn(), { disabled: true });
      expect(screen.getByRole("button", { name: "Assistants" })).toBeDisabled();
    });

    it("keeps the dedicated picker hidden when delegation is unavailable", async () => {
      mockUseAssistantsFeature.mockReturnValue({
        enabled: true,
        delegationEnabled: false,
        delegationDedicatedPicker: true,
      });
      await renderComposer(vi.fn());
      expect(screen.queryByRole("button", { name: "Assistants" })).toBeNull();
      expect(mockUseListAssistants).toHaveBeenCalledWith(skipToken);
    });

    it.each([false, undefined])(
      "keeps assistants in the mobile add menu for dedicated_picker=%s",
      async (setting) => {
        enableDelegation(setting);
        mockUseIsMobile.mockReturnValue(true);
        await renderComposer(vi.fn());

        // Neither uploads nor facets are available here: the assistants alone
        // are what puts the "+" menu on screen.
        expect(
          screen.getByTestId("chat-input-add-controls"),
        ).toBeInTheDocument();
        const { menu } = mockChatInputAddControls.mock.calls.at(-1)?.[0] as {
          menu: ChatInputAddMenuData;
        };
        const section = buildAssistantMentionSection({
          ...menu.assistants!,
          onOpen: vi.fn(),
        });
        expect(section.header).toBeUndefined();
        expect(section.items.map((item) => item.label)).toEqual([
          "Ask an assistant…",
        ]);
        expect(section.items[0].description).toBe(
          "Researcher and 1 more you use often",
        );
      },
    );

    it.each([false, undefined])(
      "keeps assistants in the desktop tool menu for dedicated_picker=%s",
      async (setting) => {
        enableDelegation(setting);
        mockUseFacets.mockReturnValue({
          data: {
            facets: [{ id: "facet-1", name: "Tool", default_enabled: false }],
            global_facet_settings: undefined,
          },
          error: null,
        });
        await renderComposer(vi.fn());

        const section = mockFacetSelector.mock.calls.at(-1)?.[0]
          .assistantSection as AddMenuSection;
        expect(section.header).toBeUndefined();
        expect(section.items.map((item) => item.label)).toEqual([
          "Ask an assistant…",
        ]);
      },
    );

    it("keeps the desktop tool surface mounted for assistants when no facet exists", async () => {
      enableDelegation();
      await renderComposer(vi.fn());

      expect(screen.getByTestId("facet-selector")).toBeInTheDocument();
      expect(mockFacetSelector.mock.calls.at(-1)?.[0].facets).toEqual([]);
    });

    // Enforced facet settings lock the tools; delegating out of that chat is
    // still allowed, so the gate must not take the whole control down with it.
    it("locks only the tools when facet settings are enforced", async () => {
      enableDelegation();
      mockUseFacets.mockReturnValue({
        data: {
          facets: [
            { id: "facet-1", display_name: "Tool", default_enabled: false },
          ],
          global_facet_settings: undefined,
        },
        error: null,
      });
      await renderComposer(vi.fn(), { enforceSelectedFacetIds: true });

      const props = mockFacetSelector.mock.calls.at(-1)?.[0];
      expect(props.disabled).toBe(false);
      expect(props.toolsDisabled).toBe(true);
    });
  });

  describe("IME keys and focus (ERMAIN-997)", () => {
    const RESEARCHER = {
      id: "assistant-research",
      name: "Researcher",
      description: "Finds and cites sources",
    };

    const submitHandlerThatSends =
      (
        message: string,
        _attachedFiles: FileUploadItem[],
        innerOnSendMessage: (message: string) => void,
        isLoading: boolean,
        disabled: boolean,
        resetMessage: () => void,
      ) =>
      (event: FormEvent) => {
        event.preventDefault();
        if (isLoading || disabled) return;
        const trimmed = message.trim();
        if (trimmed) {
          innerOnSendMessage(trimmed);
          resetMessage();
        }
      };

    const enableDelegation = () => {
      mockUseAssistantsFeature.mockReturnValue({
        enabled: true,
        delegationEnabled: true,
      });
      mockUseListAssistants.mockReturnValue({ data: [RESEARCHER] });
      mockUseFrequentAssistants.mockReturnValue({
        data: { assistants: [RESEARCHER] },
      });
    };

    const chatContext = (isPendingResponse: boolean) => ({
      isPendingResponse,
      isMessagingLoading: false,
      isUploading: false,
      cancelMessage: vi.fn(),
      messagingError: null,
    });

    const renderComposer = async ({ pending = false } = {}) => {
      const onSendMessage = vi.fn();
      const queryClient = new QueryClient({
        defaultOptions: {
          queries: { retry: false },
          mutations: { retry: false },
        },
      });
      const { i18n } = await import("@lingui/core");
      const ui = () => (
        <QueryClientProvider client={queryClient}>
          <I18nProvider i18n={i18n}>
            <ChatInput onSendMessage={onSendMessage} chatId="chat-1" />
          </I18nProvider>
        </QueryClientProvider>
      );
      mockUseChatContext.mockReturnValue(chatContext(pending));
      const { rerender } = render(ui());
      const textarea =
        screen.getByPlaceholderText<HTMLTextAreaElement>("Type a message...");
      textarea.focus();
      return {
        textarea,
        onSendMessage,
        // A streamed chunk re-renders the composer with the same props.
        rerender: () => rerender(ui()),
        endTurn: () => {
          mockUseChatContext.mockReturnValue(chatContext(false));
          rerender(ui());
        },
      };
    };

    const flushFrame = async () => {
      await act(async () => {
        await new Promise((resolve) => requestAnimationFrame(resolve));
      });
    };

    const typeWithCaretAtEnd = (
      textarea: HTMLTextAreaElement,
      value: string,
    ) => {
      fireEvent.change(textarea, { target: { value } });
      textarea.setSelectionRange(value.length, value.length);
      fireEvent.select(textarea);
    };

    const composeInto = (textarea: HTMLTextAreaElement, value: string) => {
      fireEvent.compositionStart(textarea);
      typeWithCaretAtEnd(textarea, value);
    };

    // Chromium and Firefox deliver the key that confirms a candidate while the
    // composition is open; WebKit ends the composition first and marks the key
    // with keyCode 229 only.
    const imeKey: Record<string, (target: HTMLElement, key: string) => void> = {
      chromium: (target, key) => {
        fireEvent.keyDown(target, { key, keyCode: 229, isComposing: true });
        fireEvent.compositionEnd(target);
      },
      webkit: (target, key) => {
        fireEvent.compositionEnd(target);
        fireEvent.keyDown(target, { key, keyCode: 229 });
      },
    };

    beforeEach(() => {
      useMessageQueueStore.setState({ queuedBySessionId: {} });
      mockUseChatInputHandlers.mockReturnValue({
        attachedFiles: [],
        fileError: null,
        setFileError: vi.fn(),
        handleFilesUploaded: vi.fn(),
        handleRemoveFile: vi.fn(),
        handleRemoveAllFiles: vi.fn(),
        setAttachedFiles: vi.fn(),
        createSubmitHandler: submitHandlerThatSends,
      });
    });

    it.each(Object.keys(imeKey))(
      "does not send on the Enter that confirms an IME candidate (%s order)",
      async (order) => {
        const { textarea, onSendMessage } = await renderComposer();

        composeInto(textarea, "こんにちは");
        imeKey[order](textarea, "Enter");

        expect(onSendMessage).not.toHaveBeenCalled();
        expect(textarea).toHaveValue("こんにちは");
      },
    );

    it.each(Object.keys(imeKey))(
      "does not queue on the Enter that confirms an IME candidate while generating (%s order)",
      async (order) => {
        const { textarea } = await renderComposer({ pending: true });

        composeInto(textarea, "次の質問");
        imeKey[order](textarea, "Enter");

        expect(
          screen.queryByText("Queued — sends when response finishes"),
        ).not.toBeInTheDocument();
        expect(textarea).toHaveValue("次の質問");
      },
    );

    it("sends on an Enter pressed after the composition ended", async () => {
      const { textarea, onSendMessage } = await renderComposer();

      composeInto(textarea, "こんにちは");
      fireEvent.compositionEnd(textarea);
      fireEvent.keyDown(textarea, { key: "Enter", keyCode: 13 });

      expect(onSendMessage).toHaveBeenCalledTimes(1);
      expect(onSendMessage.mock.calls[0][0]).toBe("こんにちは");
    });

    it.each(["Enter", "Tab"])(
      "does not pick an assistant on a %s that drives an IME candidate",
      async (key) => {
        enableDelegation();
        const { textarea } = await renderComposer();

        composeInto(textarea, "@Res");
        expect(
          screen.getByTestId("chat-input-mention-option-assistant-research"),
        ).toBeInTheDocument();
        imeKey.chromium(textarea, key);

        expect(textarea).toHaveValue("@Res");
      },
    );

    it("keeps focus in the composer on an arrow key that browses IME candidates", async () => {
      enableDelegation();
      const { textarea } = await renderComposer();

      composeInto(textarea, "@Res");
      fireEvent.keyDown(textarea, {
        key: "ArrowDown",
        keyCode: 229,
        isComposing: true,
      });

      expect(textarea).toHaveFocus();
    });

    it("does not pull focus out of an open dialog when the turn ends", async () => {
      enableDelegation();
      const { textarea, endTurn } = await renderComposer({ pending: true });

      typeWithCaretAtEnd(textarea, "@");
      fireEvent.click(screen.getByTestId("chat-input-mention-browse"));
      await flushFrame();
      const search = screen.getByTestId("chat-input-mention-browse-search");
      expect(search).toHaveFocus();

      endTurn();
      await flushFrame();

      expect(search).toHaveFocus();
    });

    it("does not pull focus out of an open menu when the turn ends", async () => {
      enableDelegation();
      const { textarea, endTurn } = await renderComposer({ pending: true });

      typeWithCaretAtEnd(textarea, "@Res");
      fireEvent.keyDown(textarea, { key: "ArrowDown" });
      const row = screen.getByTestId(
        "chat-input-mention-option-assistant-research",
      );
      expect(row).toHaveFocus();

      endTurn();
      await flushFrame();

      expect(row).toHaveFocus();
    });

    it("moves focus from a composer control back to the textarea when the turn ends", async () => {
      mockUseChatCompaction.mockReturnValue({
        available: true,
        isPending: false,
        compact: vi.fn(),
        error: null,
      });
      const { textarea, endTurn } = await renderComposer({ pending: true });

      const compact = screen.getByRole("button", {
        name: "Compact chat history",
      });
      compact.focus();
      expect(compact).toHaveFocus();

      endTurn();
      await flushFrame();

      expect(textarea).toHaveFocus();
    });

    it("leaves text selected in the page selected when the turn ends", async () => {
      const { textarea, endTurn } = await renderComposer({ pending: true });
      const answer = document.createElement("p");
      answer.textContent = "An earlier answer";
      document.body.appendChild(answer);
      textarea.blur();
      document.getSelection()?.selectAllChildren(answer);

      endTurn();
      await flushFrame();

      expect(textarea).not.toHaveFocus();
      expect(document.getSelection()?.toString()).toBe("An earlier answer");
      document.getSelection()?.removeAllRanges();
      answer.remove();
    });

    it("still refocuses the textarea when only a caret sits in the page", async () => {
      const { textarea, endTurn } = await renderComposer({ pending: true });
      const answer = document.createElement("p");
      answer.textContent = "An earlier answer";
      document.body.appendChild(answer);
      textarea.blur();
      document.getSelection()?.collapse(answer.firstChild, 3);

      endTurn();
      await flushFrame();

      expect(textarea).toHaveFocus();
      answer.remove();
    });

    it("focuses the browse search before the next frame", async () => {
      enableDelegation();
      const { textarea } = await renderComposer();

      typeWithCaretAtEnd(textarea, "@");
      fireEvent.keyDown(textarea, { key: "ArrowUp" });
      const browse = screen.getByTestId("chat-input-mention-browse");
      expect(browse).toHaveFocus();
      // Enter activates the focused row with a click.
      fireEvent.click(browse);

      expect(
        screen.getByTestId("chat-input-mention-browse-search"),
      ).toHaveFocus();
    });

    it("keeps the browse search focused across a composer re-render", async () => {
      enableDelegation();
      const { textarea, rerender } = await renderComposer({ pending: true });

      typeWithCaretAtEnd(textarea, "@");
      fireEvent.click(screen.getByTestId("chat-input-mention-browse"));
      await flushFrame();
      const search = screen.getByTestId("chat-input-mention-browse-search");
      expect(search).toHaveFocus();

      rerender();

      expect(search).toHaveFocus();
    });
  });

  describe("wait-or-background choice", () => {
    const RESEARCHER = {
      id: "assistant-research",
      name: "Researcher",
      description: "Finds and cites sources",
      owner_email: "research@example.com",
    };

    const submitHandlerThatSends =
      (
        message: string,
        attachedFiles: FileUploadItem[],
        innerOnSendMessage: (message: string, inputFileIds?: string[]) => void,
        isLoading: boolean,
        disabled: boolean,
        resetMessage: () => void,
      ) =>
      (event: FormEvent) => {
        event.preventDefault();
        if (isLoading || disabled) return;
        const trimmed = message.trim();
        const fileIds = attachedFiles.map((file) => file.id);
        if (trimmed || fileIds.length > 0) {
          innerOnSendMessage(trimmed, fileIds.length > 0 ? fileIds : undefined);
          resetMessage();
        }
      };

    const enableDelegation = ({ allowBackground = true } = {}) => {
      mockUseAssistantsFeature.mockReturnValue({
        enabled: true,
        delegationEnabled: true,
        delegationAllowBackground: allowBackground,
      });
      mockUseListAssistants.mockReturnValue({ data: [RESEARCHER] });
      mockUseFrequentAssistants.mockReturnValue({
        data: { assistants: [RESEARCHER] },
      });
      mockUseChatInputHandlers.mockReturnValue({
        attachedFiles: [],
        fileError: null,
        setFileError: vi.fn(),
        handleFilesUploaded: vi.fn(),
        handleRemoveFile: vi.fn(),
        handleRemoveAllFiles: vi.fn(),
        setAttachedFiles: vi.fn(),
        createSubmitHandler: submitHandlerThatSends,
      });
    };

    const flushFrame = async () => {
      await act(async () => {
        await new Promise((resolve) => requestAnimationFrame(resolve));
      });
    };

    const typeWithCaretAtEnd = (textarea: HTMLElement, value: string) => {
      fireEvent.change(textarea, { target: { value } });
      (textarea as HTMLTextAreaElement).setSelectionRange(
        value.length,
        value.length,
      );
      fireEvent.select(textarea);
    };

    const renderComposer = async (
      onSendMessage: (...args: unknown[]) => void,
      { isPendingResponse = false, isMessagingLoading = false } = {},
    ) => {
      const queryClient = new QueryClient({
        defaultOptions: {
          queries: { retry: false },
          mutations: { retry: false },
        },
      });
      const { i18n } = await import("@lingui/core");
      const ui = (pending: boolean) => {
        mockUseChatContext.mockReturnValue({
          isPendingResponse: pending,
          isMessagingLoading,
          isUploading: false,
          cancelMessage: vi.fn(),
          messagingError: null,
        });
        return (
          <QueryClientProvider client={queryClient}>
            <I18nProvider i18n={i18n}>
              <ChatInput onSendMessage={onSendMessage} chatId="chat-1" />
            </I18nProvider>
          </QueryClientProvider>
        );
      };
      const view = render(ui(isPendingResponse));
      return {
        textarea: screen.getByPlaceholderText("Type a message..."),
        rerenderWithPending: (pending: boolean) => view.rerender(ui(pending)),
      };
    };

    const draftWithMention = (textarea: HTMLElement, text: string) => {
      typeWithCaretAtEnd(textarea, "@Res");
      fireEvent.click(
        screen.getByTestId("chat-input-mention-option-assistant-research"),
      );
      typeWithCaretAtEnd(textarea, text);
    };

    const popover = () =>
      screen.queryByTestId("chat-input-delegation-run-mode");

    beforeEach(() => {
      useMessageQueueStore.setState({ queuedBySessionId: {} });
    });

    it("sends a plain draft straight through without asking", async () => {
      enableDelegation();
      const onSendMessage = vi.fn();
      const { textarea } = await renderComposer(onSendMessage);

      typeWithCaretAtEnd(textarea, "no delegation here");
      fireEvent.keyDown(textarea, { key: "Enter", shiftKey: false });

      expect(popover()).not.toBeInTheDocument();
      expect(onSendMessage).toHaveBeenCalledWith(
        "no delegation here",
        undefined,
        undefined,
        [],
        [],
      );
    });

    it("asks before a mentioned send and holds the draft until a choice is made", async () => {
      enableDelegation();
      const onSendMessage = vi.fn();
      const { textarea } = await renderComposer(onSendMessage);

      draftWithMention(textarea, "@Researcher please dig in");
      fireEvent.keyDown(textarea, { key: "Enter", shiftKey: false });

      expect(popover()).toBeInTheDocument();
      expect(onSendMessage).not.toHaveBeenCalled();
      expect(textarea).toHaveValue("@Researcher please dig in");
    });

    it("choosing to wait sends without a run mode", async () => {
      enableDelegation();
      const onSendMessage = vi.fn();
      const { textarea } = await renderComposer(onSendMessage);

      draftWithMention(textarea, "@Researcher please dig in");
      fireEvent.keyDown(textarea, { key: "Enter", shiftKey: false });
      fireEvent.click(
        screen.getByTestId("chat-input-delegation-run-mode-wait"),
      );

      expect(popover()).not.toBeInTheDocument();
      expect(onSendMessage).toHaveBeenCalledTimes(1);
      expect(onSendMessage).toHaveBeenCalledWith(
        "@Researcher please dig in",
        undefined,
        undefined,
        [],
        [{ id: "assistant-research", name: "Researcher" }],
      );
      expect(textarea).toHaveValue("");
    });

    it("choosing background sends delegation_run_mode background", async () => {
      enableDelegation();
      const onSendMessage = vi.fn();
      const { textarea } = await renderComposer(onSendMessage);

      draftWithMention(textarea, "@Researcher please dig in");
      fireEvent.keyDown(textarea, { key: "Enter", shiftKey: false });
      fireEvent.click(
        screen.getByTestId("chat-input-delegation-run-mode-background"),
      );

      expect(onSendMessage).toHaveBeenCalledTimes(1);
      expect(onSendMessage).toHaveBeenCalledWith(
        "@Researcher please dig in",
        undefined,
        undefined,
        [],
        [{ id: "assistant-research", name: "Researcher" }],
        "background",
      );
    });

    it("forgets a choice made for a held send that ended unsent", async () => {
      enableDelegation();
      mockUseActiveModelSelection.mockReturnValue({
        availableModels: [],
        selectedModel: null,
        setSelectedModel: vi.fn(),
        isSelectionReady: false,
        isModelsLoading: true,
        isModelsLoaded: false,
      });
      mockUseFacets.mockReturnValue({
        data: undefined,
        error: null,
        isLoading: true,
      });
      const onSendMessage = vi.fn();
      const { textarea, rerenderWithPending } =
        await renderComposer(onSendMessage);

      draftWithMention(textarea, "@Researcher please dig in");
      fireEvent.keyDown(textarea, { key: "Enter", shiftKey: false });
      fireEvent.click(
        screen.getByTestId("chat-input-delegation-run-mode-background"),
      );
      // Held while the models and the tools load; emptied, it ends unsent.
      expect(onSendMessage).not.toHaveBeenCalled();
      fireEvent.change(textarea, { target: { value: "" } });

      mockUseActiveModelSelection.mockReturnValue({
        availableModels: [],
        selectedModel: null,
        setSelectedModel: vi.fn(),
        isSelectionReady: true,
      });
      mockUseFacets.mockReturnValue({
        data: { facets: [], global_facet_settings: undefined },
        error: null,
      });
      rerenderWithPending(false);
      await act(async () => {});

      // A later mentioned send is asked about again, not sent in background.
      draftWithMention(textarea, "@Researcher another question");
      fireEvent.keyDown(textarea, { key: "Enter", shiftKey: false });
      expect(popover()).toBeInTheDocument();
      expect(onSendMessage).not.toHaveBeenCalled();
    });

    it("resolves Enter to wait: the safe option holds focus and a stray Enter never backgrounds", async () => {
      enableDelegation();
      const onSendMessage = vi.fn();
      const { textarea } = await renderComposer(onSendMessage);

      draftWithMention(textarea, "@Researcher please dig in");
      fireEvent.keyDown(textarea, { key: "Enter", shiftKey: false });
      await flushFrame();

      // A real browser's Enter activates the focused row, which must be the
      // wait option.
      expect(
        screen.getByTestId("chat-input-delegation-run-mode-wait"),
      ).toHaveFocus();

      // An Enter landing in the panel outside any row also resolves to wait.
      fireEvent.keyDown(screen.getByTestId("chat-input-delegation-run-mode"), {
        key: "Enter",
      });

      expect(onSendMessage).toHaveBeenCalledTimes(1);
      expect(onSendMessage).toHaveBeenCalledWith(
        "@Researcher please dig in",
        undefined,
        undefined,
        [],
        [{ id: "assistant-research", name: "Researcher" }],
      );
    });

    it("cancels on Escape, keeping the draft", async () => {
      enableDelegation();
      const onSendMessage = vi.fn();
      const { textarea } = await renderComposer(onSendMessage);

      draftWithMention(textarea, "@Researcher please dig in");
      fireEvent.keyDown(textarea, { key: "Enter", shiftKey: false });
      expect(popover()).toBeInTheDocument();

      fireEvent.keyDown(document, { key: "Escape" });

      expect(popover()).not.toBeInTheDocument();
      expect(onSendMessage).not.toHaveBeenCalled();
      expect(textarea).toHaveValue("@Researcher please dig in");
    });

    it("does not ask when the server does not allow background", async () => {
      enableDelegation({ allowBackground: false });
      const onSendMessage = vi.fn();
      const { textarea } = await renderComposer(onSendMessage);

      draftWithMention(textarea, "@Researcher please dig in");
      fireEvent.keyDown(textarea, { key: "Enter", shiftKey: false });

      expect(popover()).not.toBeInTheDocument();
      expect(onSendMessage).toHaveBeenCalledWith(
        "@Researcher please dig in",
        undefined,
        undefined,
        [],
        [{ id: "assistant-research", name: "Researcher" }],
      );
    });

    it("does not ask when the delegation feature is off, even for a draft carrying mentions", async () => {
      enableDelegation();
      const onSendMessage = vi.fn();
      const { textarea, rerenderWithPending } =
        await renderComposer(onSendMessage);

      draftWithMention(textarea, "@Researcher please dig in");
      // The tracked mention outlives the feature flip (e.g. a restored draft
      // in a deployment that later turned delegation off).
      mockUseAssistantsFeature.mockReturnValue({
        enabled: true,
        delegationEnabled: false,
        delegationAllowBackground: true,
      });
      rerenderWithPending(false);
      fireEvent.keyDown(textarea, { key: "Enter", shiftKey: false });

      expect(popover()).not.toBeInTheDocument();
      expect(onSendMessage).toHaveBeenCalledWith(
        "@Researcher please dig in",
        undefined,
        undefined,
        [],
        [{ id: "assistant-research", name: "Researcher" }],
      );
    });

    it("asks at queue time and drains the snapshotted background mode", async () => {
      enableDelegation();
      const onSendMessage = vi.fn();
      const { textarea, rerenderWithPending } = await renderComposer(
        onSendMessage,
        { isPendingResponse: true },
      );

      draftWithMention(textarea, "@Researcher take over");
      fireEvent.keyDown(textarea, { key: "Enter", shiftKey: false });

      expect(popover()).toBeInTheDocument();
      expect(
        screen.queryByTestId("chat-input-queued-message"),
      ).not.toBeInTheDocument();

      fireEvent.click(
        screen.getByTestId("chat-input-delegation-run-mode-background"),
      );

      // The choice is snapshotted with the queued draft, not read live later.
      expect(
        screen.getByTestId("chat-input-queued-message"),
      ).toBeInTheDocument();
      expect(textarea).toHaveValue("");
      expect(
        Object.values(useMessageQueueStore.getState().queuedBySessionId).map(
          (queued) => queued?.delegationRunMode,
        ),
      ).toEqual(["background"]);

      rerenderWithPending(false);
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 5));
      });

      expect(onSendMessage).toHaveBeenCalledWith(
        "@Researcher take over",
        undefined,
        undefined,
        [],
        [{ id: "assistant-research", name: "Researcher" }],
        "background",
      );
    });

    it("drains a queued wait choice without the run mode argument", async () => {
      enableDelegation();
      const onSendMessage = vi.fn();
      const { textarea, rerenderWithPending } = await renderComposer(
        onSendMessage,
        { isPendingResponse: true },
      );

      draftWithMention(textarea, "@Researcher take over");
      fireEvent.keyDown(textarea, { key: "Enter", shiftKey: false });
      fireEvent.click(
        screen.getByTestId("chat-input-delegation-run-mode-wait"),
      );

      expect(
        screen.getByTestId("chat-input-queued-message"),
      ).toBeInTheDocument();

      rerenderWithPending(false);
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 5));
      });

      expect(onSendMessage).toHaveBeenCalledWith(
        "@Researcher take over",
        undefined,
        undefined,
        [],
        [{ id: "assistant-research", name: "Researcher" }],
      );
    });

    it("asks again on the next mentioned send instead of remembering the choice", async () => {
      enableDelegation();
      const onSendMessage = vi.fn();
      const { textarea } = await renderComposer(onSendMessage);

      draftWithMention(textarea, "@Researcher first task");
      fireEvent.keyDown(textarea, { key: "Enter", shiftKey: false });
      fireEvent.click(
        screen.getByTestId("chat-input-delegation-run-mode-background"),
      );
      expect(onSendMessage).toHaveBeenCalledTimes(1);

      draftWithMention(textarea, "@Researcher second task");
      fireEvent.keyDown(textarea, { key: "Enter", shiftKey: false });

      expect(popover()).toBeInTheDocument();
      expect(onSendMessage).toHaveBeenCalledTimes(1);
    });

    it("carries the background choice through a confirmed queue replace", async () => {
      enableDelegation();
      const onSendMessage = vi.fn();
      const { textarea } = await renderComposer(onSendMessage, {
        isPendingResponse: true,
      });

      // A plain draft is already queued for the running turn.
      typeWithCaretAtEnd(textarea, "plain draft first");
      fireEvent.keyDown(textarea, { key: "Enter", shiftKey: false });
      expect(
        screen.getByTestId("chat-input-queued-message"),
      ).toBeInTheDocument();

      // The replacing draft answers wait-or-background before the depth-1
      // overwrite guard asks for confirmation.
      draftWithMention(textarea, "@Researcher replace with this");
      fireEvent.keyDown(textarea, { key: "Enter", shiftKey: false });
      fireEvent.click(
        screen.getByTestId("chat-input-delegation-run-mode-background"),
      );

      expect(
        screen.getByText("Replace the queued message?"),
      ).toBeInTheDocument();
      fireEvent.click(screen.getByText("Replace"));

      // The choice rode setQueueReplacePending -> commitQueueReplace into the
      // queued snapshot; the earlier plain draft is gone.
      expect(
        Object.values(useMessageQueueStore.getState().queuedBySessionId),
      ).toEqual([
        expect.objectContaining({
          message: "@Researcher replace with this",
          delegationRunMode: "background",
        }),
      ]);
      expect(onSendMessage).not.toHaveBeenCalled();
    });

    it("leaves the run mode off the replacing snapshot when the choice was wait", async () => {
      enableDelegation();
      const onSendMessage = vi.fn();
      const { textarea } = await renderComposer(onSendMessage, {
        isPendingResponse: true,
      });

      typeWithCaretAtEnd(textarea, "plain draft first");
      fireEvent.keyDown(textarea, { key: "Enter", shiftKey: false });

      draftWithMention(textarea, "@Researcher replace with this");
      fireEvent.keyDown(textarea, { key: "Enter", shiftKey: false });
      fireEvent.click(
        screen.getByTestId("chat-input-delegation-run-mode-wait"),
      );
      fireEvent.click(screen.getByText("Replace"));

      const queued = Object.values(
        useMessageQueueStore.getState().queuedBySessionId,
      );
      expect(queued).toEqual([
        expect.objectContaining({ message: "@Researcher replace with this" }),
      ]);
      expect(queued[0]).not.toHaveProperty("delegationRunMode");
    });

    it("sends directly when the turn completed while the popover was open", async () => {
      enableDelegation();
      const onSendMessage = vi.fn();
      const { textarea, rerenderWithPending } = await renderComposer(
        onSendMessage,
        { isPendingResponse: true },
      );

      // The popover opened for a queue intent...
      draftWithMention(textarea, "@Researcher take over");
      fireEvent.keyDown(textarea, { key: "Enter", shiftKey: false });
      expect(popover()).toBeInTheDocument();

      // ...but the turn finishes before the user answers.
      rerenderWithPending(false);
      fireEvent.click(
        screen.getByTestId("chat-input-delegation-run-mode-background"),
      );

      // Exactly one direct send with the chosen mode; nothing was queued.
      expect(onSendMessage).toHaveBeenCalledTimes(1);
      expect(onSendMessage).toHaveBeenCalledWith(
        "@Researcher take over",
        undefined,
        undefined,
        [],
        [{ id: "assistant-research", name: "Researcher" }],
        "background",
      );
      expect(
        Object.values(useMessageQueueStore.getState().queuedBySessionId),
      ).toEqual([]);
      expect(
        screen.queryByTestId("chat-input-queued-message"),
      ).not.toBeInTheDocument();
    });

    it("neither asks nor sends when the send gate is closed", async () => {
      enableDelegation();
      const onSendMessage = vi.fn();
      const { textarea } = await renderComposer(onSendMessage, {
        isMessagingLoading: true,
      });

      draftWithMention(textarea, "@Researcher please dig in");
      fireEvent.keyDown(textarea, { key: "Enter", shiftKey: false });

      // A submit that would not actually fire must not open the popover
      // either — it would outlive a send that was never going to happen.
      expect(popover()).not.toBeInTheDocument();
      expect(onSendMessage).not.toHaveBeenCalled();
      expect(textarea).toHaveValue("@Researcher please dig in");
    });
  });

  describe("owner size gate", () => {
    const submitHandlerThatSends =
      (
        message: string,
        attachedFiles: FileUploadItem[],
        innerOnSendMessage: (message: string, inputFileIds?: string[]) => void,
        isLoading: boolean,
        disabled: boolean,
        resetMessage: () => void,
      ) =>
      (event: FormEvent) => {
        event.preventDefault();
        if (isLoading || disabled) return;
        const trimmed = message.trim();
        const fileIds = attachedFiles.map((file) => file.id);
        if (trimmed || fileIds.length > 0) {
          innerOnSendMessage(trimmed, fileIds.length > 0 ? fileIds : undefined);
          resetMessage();
        }
      };

    const renderGated = async (
      onSendMessage: () => void,
      sizeLimitExceeded: ComposerSizeLimit | null,
    ) => {
      const queryClient = new QueryClient({
        defaultOptions: {
          queries: { retry: false },
          mutations: { retry: false },
        },
      });
      mockUseChatInputHandlers.mockReturnValue({
        attachedFiles: [],
        fileError: null,
        setFileError: vi.fn(),
        handleFilesUploaded: vi.fn(),
        handleRemoveFile: vi.fn(),
        handleRemoveAllFiles: vi.fn(),
        setAttachedFiles: vi.fn(),
        createSubmitHandler: submitHandlerThatSends,
      });
      const { i18n } = await import("@lingui/core");
      render(
        <QueryClientProvider client={queryClient}>
          <I18nProvider i18n={i18n}>
            <ChatInput
              onSendMessage={onSendMessage}
              chatId="chat-1"
              sizeLimitExceeded={sizeLimitExceeded}
            />
          </I18nProvider>
        </QueryClientProvider>,
      );
    };

    it("disables send and names the oversized parts and the limit", async () => {
      await renderGated(vi.fn(), {
        names: ["thread.eml", "deck.pdf"],
        formatted: "50 MB",
        kind: "size",
      });

      const textarea = screen.getByPlaceholderText(
        "Cannot send: thread.eml, deck.pdf exceed the 50 MB limit. Remove them to send.",
      );
      fireEvent.change(textarea, { target: { value: "hello" } });
      expect(textarea).not.toBeDisabled();

      const send = screen.getByTestId("chat-input-send-message");
      expect(send).toBeDisabled();
      expect(send).toHaveAccessibleName(
        "Cannot send: File size limit exceeded",
      );
    });

    it("names the file count limit", async () => {
      await renderGated(vi.fn(), {
        names: [],
        formatted: "10",
        kind: "count",
      });

      expect(
        screen.getByPlaceholderText(
          "Cannot send: a message can carry at most 10 files. Remove some to send.",
        ),
      ).toBeInTheDocument();
      expect(
        screen.getByTestId("chat-input-send-message"),
      ).toHaveAccessibleName("Cannot send: File count limit exceeded");
    });

    it("refuses a submit while the owner reports a limit, and sends once it clears", async () => {
      const onSendMessage = vi.fn();
      await renderGated(onSendMessage, {
        names: ["thread.eml"],
        formatted: "50 MB",
        kind: "size",
      });

      const textarea = screen.getByRole("textbox");
      fireEvent.change(textarea, { target: { value: "hello" } });
      fireEvent.keyDown(textarea, { key: "Enter", shiftKey: false });
      expect(onSendMessage).not.toHaveBeenCalled();
      expect(textarea).toHaveValue("hello");
    });

    it("sends normally when the owner reports no limit", async () => {
      const onSendMessage = vi.fn();
      await renderGated(onSendMessage, null);

      const textarea = screen.getByPlaceholderText("Type a message...");
      fireEvent.change(textarea, { target: { value: "hello" } });
      fireEvent.keyDown(textarea, { key: "Enter", shiftKey: false });
      expect(onSendMessage).toHaveBeenCalledTimes(1);
      expect(
        screen.getByTestId("chat-input-send-message"),
      ).toHaveAccessibleName("Send message");
    });
  });

  describe("lane send gate (ERMAIN-1027)", () => {
    const staged = (id: string, size?: number): FileUploadItem =>
      ({
        id,
        filename: `${id}.pdf`,
        download_url: `https://example.com/${id}`,
        file_contents_unavailable_missing_permissions: false,
        is_sharepoint_file: false,
        ...(size === undefined ? {} : { size }),
      }) as FileUploadItem;

    const bytes = (name: string, length: number) =>
      new File(["x".repeat(length)], name, { type: "message/rfc822" });

    const chip = (
      id: string,
      over: Partial<Extract<ComposerContextItem, { origin: "ambient" }>> = {},
    ): ComposerContextItem => ({
      id,
      kind: "outlook.thread",
      origin: "ambient",
      dismissScope: "item",
      state: "included",
      label: id,
      icon: "mail",
      onRemove: vi.fn(),
      ...over,
    });

    const renderLane = async (
      files: FileUploadItem[],
      props: Partial<Parameters<typeof ChatInput>[0]>,
    ) => {
      mockUseUploadFeature.mockReturnValue({
        enabled: true,
        maxSizeBytes: 10,
        maxSizeFormatted: "10 B",
      });
      mockUseChatInputFeature.mockReturnValue({
        autofocus: false,
        showUsageAdvisory: true,
        maxFiles: 3,
      });
      mockUseChatInputHandlers.mockReturnValue({
        attachedFiles: files,
        fileError: null,
        setFileError: vi.fn(),
        handleFilesUploaded: vi.fn(),
        handleRemoveFile: vi.fn(),
        handleRemoveAllFiles: vi.fn(),
        setAttachedFiles: vi.fn(),
        createSubmitHandler: () => (event: FormEvent) => event.preventDefault(),
      });
      const queryClient = new QueryClient({
        defaultOptions: { queries: { retry: false } },
      });
      const { i18n } = await import("@lingui/core");
      const ui = (next: Partial<Parameters<typeof ChatInput>[0]>) => (
        <QueryClientProvider client={queryClient}>
          <I18nProvider i18n={i18n}>
            <ChatInput onSendMessage={vi.fn()} {...props} {...next} />
          </I18nProvider>
        </QueryClientProvider>
      );
      const view = render(ui({}));
      return {
        rerenderWith: (next: Partial<Parameters<typeof ChatInput>[0]>) =>
          view.rerender(ui(next)),
      };
    };

    const send = () => screen.getByTestId("chat-input-send-message");

    it("blocks an included upload over the per-file limit, naming its chip and marking it", async () => {
      await renderLane([], {
        contextItems: [
          chip("drop", {
            label: "Re: Offsite agenda",
            meta: "Lena Hoffmann",
            estimate: bytes("Re_ Offsite agenda.eml", 20),
            estimateUpload: true,
          }),
          chip("thread", {
            estimate: bytes("thread.eml", 5),
            estimateUpload: true,
          }),
        ],
      });

      const textarea = screen.getByPlaceholderText(
        "Cannot send: Re: Offsite agenda exceeds the 10 B limit. Remove it to send.",
      );
      const chips = document.querySelectorAll<HTMLElement>(
        '[data-ui="composer-context-chip"]',
      );
      const [over, fits] = Array.from(chips);
      expect(over).toHaveAttribute("data-tone", "error");
      expect(
        over.querySelector('[data-ui="composer-context-chip-meta"]'),
      ).toHaveTextContent("Over the 10 B limit · Lena Hoffmann");
      expect(fits).toHaveAttribute("data-tone", "neutral");
      expect(textarea).toHaveClass("placeholder:text-[var(--theme-error-fg)]");
      expect(textarea).not.toHaveClass(
        "placeholder:text-[var(--theme-fg-muted)]",
      );
      expect(send()).toBeDisabled();
      expect(send()).toHaveAccessibleName(
        "Cannot send: File size limit exceeded",
      );
    });

    it("counts included uploads with the staged files against the message's cap", async () => {
      await renderLane([staged("a"), staged("b")], {
        contextItems: [
          chip("thread", {
            estimate: bytes("thread.eml", 1),
            estimateUpload: true,
          }),
          chip("drop", {
            estimate: bytes("drop.eml", 1),
            estimateUpload: true,
          }),
        ],
      });

      expect(
        screen.getByPlaceholderText(
          "Cannot send: a message can carry at most 3 files. Remove some to send.",
        ),
      ).toBeInTheDocument();
      expect(send()).toHaveAccessibleName(
        "Cannot send: File count limit exceeded",
      );
    });

    it("blocks staged files alone over the cap while a host passes items", async () => {
      await renderLane([staged("a"), staged("b"), staged("c"), staged("d")], {
        contextItems: [],
      });

      expect(
        screen.getByPlaceholderText(
          "Cannot send: a message can carry at most 3 files. Remove some to send.",
        ),
      ).toBeInTheDocument();
    });

    it("never counts a facet estimate, nor an item that is not included", async () => {
      await renderLane([staged("a")], {
        contextItems: [
          chip("selection", { estimate: bytes("word_selection.txt", 50) }),
          chip("off", {
            state: "suggested",
            onRestore: vi.fn(),
            estimate: bytes("off.eml", 50),
            estimateUpload: true,
          }),
        ],
      });

      expect(
        screen.getByPlaceholderText("Type a message..."),
      ).toBeInTheDocument();
      expect(send()).toHaveAccessibleName("Send message");
    });

    it("lets the owner's verdict win", async () => {
      await renderLane([], {
        contextItems: [
          chip("thread", {
            estimate: bytes("thread.eml", 20),
            estimateUpload: true,
          }),
        ],
        sizeLimitExceeded: { names: [], formatted: "7", kind: "count" },
      });

      expect(
        screen.getByPlaceholderText(
          "Cannot send: a message can carry at most 7 files. Remove some to send.",
        ),
      ).toBeInTheDocument();
    });

    it("leaves a composer without items ungated", async () => {
      await renderLane(
        [staged("a", 50), staged("b"), staged("c"), staged("d")],
        {},
      );

      expect(
        screen.getByPlaceholderText("Type a message..."),
      ).toBeInTheDocument();
    });

    it("hands included estimates to the token check with a stable identity", async () => {
      const facet = bytes("word_selection.txt", 5);
      const items = [chip("selection", { estimate: facet })];
      const { rerenderWith } = await renderLane([], { contextItems: items });
      const first = (
        mockChatInputTokenUsage.mock.calls.at(-1)?.[0] as {
          virtualFiles?: File[];
        }
      ).virtualFiles;
      expect(first).toEqual([facet]);

      rerenderWith({ contextItems: [chip("selection", { estimate: facet })] });
      expect(
        (
          mockChatInputTokenUsage.mock.calls.at(-1)?.[0] as {
            virtualFiles?: File[];
          }
        ).virtualFiles,
      ).toBe(first);
    });
  });

  describe("tool chips next to + (ERMAIN-1027)", () => {
    const facets = [
      {
        id: "web_search",
        display_name: "Web search",
        icon: "iconoir-globe",
        default_enabled: false,
      },
      {
        id: "thinking",
        display_name: "Extended thinking",
        icon: "iconoir-brain",
        default_enabled: false,
      },
      {
        id: "code",
        display_name: "Code",
        icon: "iconoir-code",
        default_enabled: false,
      },
    ];

    beforeEach(() => {
      mockUseUploadFeature.mockReturnValue({ enabled: true });
      mockUseFacets.mockReturnValue({
        data: { facets, global_facet_settings: undefined },
        error: null,
      });
    });

    const renderTools = async (
      props: Partial<Parameters<typeof ChatInput>[0]> = {},
    ) => {
      const queryClient = new QueryClient({
        defaultOptions: { queries: { retry: false } },
      });
      const { i18n } = await import("@lingui/core");
      render(
        <QueryClientProvider client={queryClient}>
          <I18nProvider i18n={i18n}>
            <ChatInput
              onSendMessage={vi.fn()}
              handleFileAttachments={vi.fn()}
              chatId="chat-1"
              initialSelectedFacetIds={["code", "web_search"]}
              {...props}
            />
          </I18nProvider>
        </QueryClientProvider>,
      );
    };

    const chipNames = () =>
      Array.from(
        document.querySelectorAll('[data-ui="composer-tool-chip"]'),
      ).map((chip) => chip.getAttribute("aria-label"));

    describe.each(["mobile", "Office add-in"])("%s facet labels", (layout) => {
      it.each([
        { global: false, own: undefined, labelled: false },
        { global: true, own: undefined, labelled: true },
        { global: false, own: true, labelled: true },
        { global: true, own: false, labelled: false },
      ])(
        "respects the display-name settings: %o",
        async ({ global, own, labelled }) => {
          mockUseIsMobile.mockReturnValue(layout === "mobile");
          const previousExtraContent =
            componentRegistry.ChatAddMenuExtraContent;
          if (layout === "Office add-in") {
            componentRegistry.ChatAddMenuExtraContent =
              function MockChatAddMenuExtraContent() {
                return null;
              };
          }
          mockUseFacets.mockReturnValue({
            data: {
              facets: facets.map((facet) => ({
                ...facet,
                show_indicator_with_display_name: own,
              })),
              global_facet_settings: {
                show_facet_indicator_with_display_name: global,
              },
            },
            error: null,
          });

          try {
            const onFacetSelectionChange = vi.fn();
            await renderTools({ onFacetSelectionChange });
            const chip = screen.getByRole("button", {
              name: "Deselect Web search",
            });
            expect(chip.textContent.includes("Web search")).toBe(labelled);
            expect(chip.querySelector("svg")).not.toBeNull();
            expect(chip).toHaveAttribute("title", "Deselect Web search");
            chip.focus();
            expect(chip).toHaveFocus();
            fireEvent.click(chip);
            expect(onFacetSelectionChange).toHaveBeenLastCalledWith(["code"]);
            expect(
              screen.getByRole("button", { name: "Deselect Code" }),
            ).toHaveFocus();
          } finally {
            componentRegistry.ChatAddMenuExtraContent = previousExtraContent;
          }
        },
      );
    });

    it("draws the selected tools after + and the modes, in the server's order", async () => {
      mockUseIsMobile.mockReturnValue(true);
      await renderTools({
        composerModes: [
          {
            id: "outlook.scheduling",
            label: "Scheduling",
            icon: "calendar",
            endLabel: "End scheduling",
            onEnd: vi.fn(),
          },
        ],
      });

      expect(chipNames()).toEqual(["Deselect Web search", "Deselect Code"]);
      const controls = document.querySelector(
        '[data-ui="chat-input-controls"]',
      )!;
      const plus = screen.getByTestId("chat-input-add-controls");
      const mode = controls.querySelector('[data-ui="composer-mode-chip"]')!;
      const group = screen.getByRole("group", { name: "Selected tools" });
      expect(controls.contains(group)).toBe(true);
      expect(
        plus.compareDocumentPosition(mode) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      expect(
        mode.compareDocumentPosition(group) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    });

    it("puts the tools next to +, before the model selector", async () => {
      mockUseIsMobile.mockReturnValue(true);
      await renderTools();

      const model = screen.getByTestId("model-selector");
      const group = screen.getByRole("group", { name: "Selected tools" });
      const add = screen.getByTestId("chat-input-add-controls");
      expect(model.parentElement).toBe(group.parentElement);
      expect(
        add.compareDocumentPosition(group) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      expect(
        group.compareDocumentPosition(model) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    });

    it("deselects through the same path as the menu, then hands focus to +", async () => {
      mockUseIsMobile.mockReturnValue(true);
      const onFacetSelectionChange = vi.fn();
      await renderTools({ onFacetSelectionChange });
      const trigger = document.createElement("button");
      trigger.dataset.testid = "chat-input-add-menu-trigger";
      screen.getByTestId("chat-input-add-controls").appendChild(trigger);

      fireEvent.click(
        screen.getByRole("button", { name: "Deselect Web search" }),
      );
      expect(onFacetSelectionChange).toHaveBeenLastCalledWith(["code"]);
      expect(
        screen.getByRole("button", { name: "Deselect Code" }),
      ).toHaveFocus();
      expect(
        document.querySelector('[data-ui="composer-tool-live"]'),
      ).toHaveTextContent("Web search deselected.");
      expect(
        (
          mockChatInputAddControls.mock.calls.at(-1)?.[0] as {
            selectedFacetIds: string[];
          }
        ).selectedFacetIds,
      ).toEqual(["code"]);

      fireEvent.click(screen.getByRole("button", { name: "Deselect Code" }));
      expect(onFacetSelectionChange).toHaveBeenLastCalledWith([]);
      expect(trigger).toHaveFocus();
      expect(
        document.querySelector('[data-ui="composer-tool-live"]'),
      ).toHaveTextContent("Code deselected.");
    });

    it("locks the chips an assistant enforces, and says why", async () => {
      mockUseIsMobile.mockReturnValue(true);
      const onFacetSelectionChange = vi.fn();
      await renderTools({
        enforceSelectedFacetIds: true,
        onFacetSelectionChange,
      });
      onFacetSelectionChange.mockClear();

      const chip = screen.getByRole("button", { name: "Deselect Web search" });
      expect(chip).toHaveAttribute("aria-disabled", "true");
      expect(chip).toHaveAttribute(
        "title",
        "This assistant sets the tools for its chats.",
      );
      fireEvent.click(chip);
      expect(onFacetSelectionChange).not.toHaveBeenCalled();
      expect(chipNames()).toHaveLength(2);
    });

    it("keeps the desktop Tools dropdown and draws no chips there", async () => {
      mockUseIsMobile.mockReturnValue(false);
      await renderTools();

      expect(screen.getByTestId("facet-selector")).toBeInTheDocument();
      expect(
        document.querySelector('[data-ui="composer-tool-chip"]'),
      ).toBeNull();
      expect(
        document.querySelector('[data-ui="composer-tool-live"]'),
      ).toBeNull();
    });
  });

  describe("connectors", () => {
    const CONNECTED = {
      id: "linear",
      display_name: "Linear",
      connection_status: "SUCCESS",
      authentication_mode: "oauth2",
    };
    const UNCONNECTED = {
      id: "jira",
      display_name: "Jira",
      connection_status: "NEEDS_AUTHENTICATION",
      authentication_mode: "oauth2",
    };

    const submitHandlerThatSends =
      (
        message: string,
        attachedFiles: FileUploadItem[],
        innerOnSendMessage: (message: string, inputFileIds?: string[]) => void,
        isLoading: boolean,
        disabled: boolean,
        resetMessage: () => void,
      ) =>
      (event: FormEvent) => {
        event.preventDefault();
        if (isLoading || disabled) return;
        const trimmed = message.trim();
        if (trimmed) {
          innerOnSendMessage(trimmed, undefined);
          resetMessage();
        }
      };

    const enableConnectors = (servers: unknown[] = [CONNECTED]) => {
      mockUseUserPreferencesFeature.mockReturnValue({
        mcpServersTabEnabled: true,
      });
      mockUseListMcpServers.mockReturnValue({ data: { servers } });
      mockUseChatInputHandlers.mockReturnValue({
        attachedFiles: [],
        fileError: null,
        setFileError: vi.fn(),
        handleFilesUploaded: vi.fn(),
        handleRemoveFile: vi.fn(),
        handleRemoveAllFiles: vi.fn(),
        setAttachedFiles: vi.fn(),
        createSubmitHandler: submitHandlerThatSends,
      });
    };

    const renderComposer = async (
      chatId: string | null,
      onSendMessage: (...args: unknown[]) => void = vi.fn(),
      props: {
        pausesHostActionsWhenWritesOff?: boolean;
        assistantId?: string;
        composerModes?: ComposerMode[];
      } = {},
    ) => {
      const queryClient = new QueryClient({
        defaultOptions: {
          queries: { retry: false },
          mutations: { retry: false },
        },
      });
      const { i18n } = await import("@lingui/core");
      render(
        <QueryClientProvider client={queryClient}>
          <I18nProvider i18n={i18n}>
            <ChatInput
              onSendMessage={onSendMessage}
              chatId={chatId}
              {...props}
            />
          </I18nProvider>
        </QueryClientProvider>,
      );
      return screen.getByPlaceholderText("Type a message...");
    };

    const latestConnectorsSection = () =>
      (
        mockFacetSelector.mock.calls.at(-1)?.[0] as {
          mcpToolsSection?: AddMenuSection;
        }
      ).mcpToolsSection;

    const connectorsRow = () => {
      const item = latestConnectorsSection()?.items[0];
      if (!item || "onToggle" in item || "page" in item) {
        throw new Error("connectors row not offered");
      }
      return item;
    };

    const browser = () => screen.getByTestId("mcp-tools-browser-modal");
    const flipInBrowser = async (probe: "tool" | "server" | "write") => {
      await act(async () => {
        fireEvent.click(screen.getByTestId(`mcp-tools-browser-${probe}-probe`));
      });
    };

    it("offers one connectors row that opens the connectors dialog", async () => {
      enableConnectors([UNCONNECTED, CONNECTED]);
      await renderComposer("chat-1");

      expect(latestConnectorsSection()?.header).toBeUndefined();
      expect(connectorsRow().label).toBe("Connectors…");
      expect(connectorsRow().description).toBe("1 on · 1 to connect");
      expect(browser()).toHaveAttribute("data-open", "false");
      expect(browser()).toHaveAttribute("data-server-ids", "jira,linear");

      await act(async () => {
        connectorsRow().onSelect();
      });
      expect(browser()).toHaveAttribute("data-open", "true");
    });

    // A server the user still has to authorize is listed too: the browser is
    // where its Authorize affordance lives, so the group must be reachable.
    it("offers the group while the only listed server awaits authorization", async () => {
      enableConnectors([UNCONNECTED]);
      await renderComposer("chat-1");

      expect(connectorsRow().description).toBe("1 to connect");
      expect(browser()).toHaveAttribute("data-write-enabled", "true");
    });

    it("withholds the group while no server is listed for the user", async () => {
      enableConnectors([]);
      await renderComposer("chat-1");

      expect(mockFacetSelector).not.toHaveBeenCalled();
      expect(
        screen.queryByTestId("mcp-tools-browser-modal"),
      ).not.toBeInTheDocument();
    });

    it("stays silent while the settings tab is off, even with servers listed", async () => {
      enableConnectors([CONNECTED]);
      mockUseUserPreferencesFeature.mockReturnValue({
        mcpServersTabEnabled: false,
      });
      await renderComposer("chat-1");

      expect(mockFacetSelector).not.toHaveBeenCalled();
    });

    it.each([true, false])(
      "uses explicit chat visibility %s independently of preferences",
      async (enabled) => {
        // The listing is asked once the start is over; this test does not
        // depend on an earlier one having ended it.
        markStartOver();
        enableConnectors([CONNECTED, UNCONNECTED]);
        mockUseUserPreferencesFeature.mockReturnValue({
          mcpServersTabEnabled: !enabled,
        });
        mockUseChatInputFeature.mockReturnValue({
          autofocus: false,
          showUsageAdvisory: true,
          mcpServersEnabled: enabled,
        });
        await renderComposer("chat-1");
        if (enabled) {
          expect(connectorsRow().label).toBe("Connectors…");
          expect(mockUseListMcpServers).toHaveBeenLastCalledWith(
            {},
            expect.any(Object),
          );
        } else {
          expect(mockFacetSelector).not.toHaveBeenCalled();
          expect(mockUseListMcpServers).toHaveBeenLastCalledWith(
            skipToken,
            expect.any(Object),
          );
        }
      },
    );

    it("turns writes off on an existing chat through the update endpoint", async () => {
      enableConnectors();
      const mutateAsync = vi.fn().mockResolvedValue({});
      mockUseUpdateChat.mockReturnValue({ mutateAsync, isPending: false });
      mockUseChatDetail.mockReturnValue({
        data: { id: "chat-1", mcp_write_tools_enabled: true },
      });
      const onSendMessage = vi.fn();
      const textarea = await renderComposer("chat-1", onSendMessage);

      expect(browser()).toHaveAttribute("data-write-enabled", "true");
      await flipInBrowser("write");

      expect(mutateAsync).toHaveBeenCalledWith({
        pathParams: { chatId: "chat-1" },
        body: { mcp_write_tools_enabled: false },
      });
      expect(browser()).toHaveAttribute("data-write-enabled", "false");
      expect(connectorsRow().description).toBe("1 on · read only");

      // The row is the writer for an existing chat: nothing rides on the send.
      fireEvent.change(textarea, { target: { value: "now read only" } });
      fireEvent.keyDown(textarea, { key: "Enter", shiftKey: false });
      expect(onSendMessage).toHaveBeenCalledWith(
        "now read only",
        undefined,
        undefined,
        [],
        [],
      );
    });

    it("carries writes-off into the first send of a new chat", async () => {
      enableConnectors();
      const mutateAsync = vi.fn().mockResolvedValue({});
      mockUseUpdateChat.mockReturnValue({ mutateAsync, isPending: false });
      const onSendMessage = vi.fn();
      const textarea = await renderComposer(null, onSendMessage);

      await flipInBrowser("write");
      expect(browser()).toHaveAttribute("data-write-enabled", "false");
      expect(mutateAsync).not.toHaveBeenCalled();

      fireEvent.change(textarea, { target: { value: "first message" } });
      fireEvent.keyDown(textarea, { key: "Enter", shiftKey: false });

      expect(onSendMessage).toHaveBeenCalledWith(
        "first message",
        undefined,
        undefined,
        [],
        [],
        undefined,
        false,
      );
    });

    it("sends a new chat that keeps the default without the seed", async () => {
      enableConnectors();
      const onSendMessage = vi.fn();
      const textarea = await renderComposer(null, onSendMessage);

      fireEvent.change(textarea, { target: { value: "first message" } });
      fireEvent.keyDown(textarea, { key: "Enter", shiftKey: false });

      expect(onSendMessage).toHaveBeenCalledWith(
        "first message",
        undefined,
        undefined,
        [],
        [],
      );
    });

    it("tells the dialog to name the paused host actions when the host asks for it", async () => {
      enableConnectors();
      await renderComposer("chat-1", vi.fn(), {
        pausesHostActionsWhenWritesOff: true,
      });

      expect(browser()).toHaveAttribute("data-pauses-host-actions", "true");
    });

    it("shows a Read only mode while changes are off, whose end allows them again", async () => {
      enableConnectors();
      const mutateAsync = vi.fn().mockResolvedValue({});
      mockUseUpdateChat.mockReturnValue({ mutateAsync, isPending: false });
      mockUseChatDetail.mockReturnValue({
        data: { id: "chat-1", mcp_write_tools_enabled: false },
      });
      await renderComposer("chat-1");

      const mode = screen.getByRole("group", { name: "Read only" });
      await act(async () => {
        fireEvent.click(
          within(mode).getByRole("button", { name: "Allow changes again" }),
        );
      });

      expect(mutateAsync).toHaveBeenCalledWith({
        pathParams: { chatId: "chat-1" },
        body: { mcp_write_tools_enabled: true },
      });
      expect(
        screen.queryByRole("group", { name: "Read only" }),
      ).not.toBeInTheDocument();
    });

    it("lists only the assistant's servers in a new chat with an assistant", async () => {
      enableConnectors([CONNECTED, UNCONNECTED]);
      mockUseGetAssistant.mockReturnValue({
        data: { id: "assistant-1", mcp_server_ids: ["linear"] },
        isPending: false,
      });
      await renderComposer(null, vi.fn(), { assistantId: "assistant-1" });

      expect(browser()).toHaveAttribute("data-server-ids", "linear");
      expect(connectorsRow().description).toBe("1 on");
    });

    // The web app hands the assistant in only until the chat exists.
    it("keeps the assistant's servers once the chat exists, from the chat itself", async () => {
      enableConnectors([CONNECTED, UNCONNECTED]);
      mockUseChatDetail.mockReturnValue({
        data: {
          id: "chat-1",
          assistant_id: "assistant-1",
          mcp_write_tools_enabled: true,
        },
      });
      mockUseGetAssistant.mockReturnValue({
        data: { id: "assistant-1", mcp_server_ids: ["linear"] },
        isPending: false,
      });
      await renderComposer("chat-1");

      expect(browser()).toHaveAttribute("data-server-ids", "linear");
    });

    // The listing probes every server and comes after the start; the chat's
    // own row already says changes are off.
    it("shows the Read only mode before the server listing has answered", async () => {
      enableConnectors();
      mockUseListMcpServers.mockReturnValue({ data: undefined });
      mockUseChatDetail.mockReturnValue({
        data: { id: "chat-1", mcp_write_tools_enabled: false },
      });
      await renderComposer("chat-1");

      expect(
        screen.getByRole("group", { name: "Read only" }),
      ).toBeInTheDocument();
    });

    it("drops the Read only mode once the listing finds no servers", async () => {
      enableConnectors([]);
      mockUseChatDetail.mockReturnValue({
        data: { id: "chat-1", mcp_write_tools_enabled: false },
      });
      await renderComposer("chat-1");

      expect(
        screen.queryByRole("group", { name: "Read only" }),
      ).not.toBeInTheDocument();
    });

    it("shows the Read only mode while the listing is out and drops it when the listing finds none", async () => {
      enableConnectors();
      mockUseListMcpServers.mockReturnValue({ data: undefined });
      mockUseChatDetail.mockReturnValue({
        data: { id: "chat-1", mcp_write_tools_enabled: false },
      });
      const queryClient = new QueryClient({
        defaultOptions: { queries: { retry: false } },
      });
      const { i18n } = await import("@lingui/core");
      const ui = () => (
        <QueryClientProvider client={queryClient}>
          <I18nProvider i18n={i18n}>
            <ChatInput onSendMessage={vi.fn()} chatId="chat-1" />
          </I18nProvider>
        </QueryClientProvider>
      );
      const view = render(ui());
      expect(
        screen.getByRole("group", { name: "Read only" }),
      ).toBeInTheDocument();

      mockUseListMcpServers.mockReturnValue({ data: { servers: [] } });
      view.rerender(ui());
      expect(
        screen.queryByRole("group", { name: "Read only" }),
      ).not.toBeInTheDocument();
    });

    // On a phone the listing decides, with nothing else in it, whether the
    // composer has a "+" (and so whether an app draws its own bar). It comes
    // after the start, so the first screen counts on it.
    it("keeps the phone's + menu while the listing is out, and drops it only when it finds none", async () => {
      mockUseIsMobile.mockReturnValue(true);
      enableConnectors();
      mockUseListMcpServers.mockReturnValue({ data: undefined });
      const queryClient = new QueryClient({
        defaultOptions: { queries: { retry: false } },
      });
      const { i18n } = await import("@lingui/core");
      const ui = () => (
        <QueryClientProvider client={queryClient}>
          <I18nProvider i18n={i18n}>
            <ChatInput onSendMessage={vi.fn()} chatId="chat-1" showControls />
          </I18nProvider>
        </QueryClientProvider>
      );
      const view = render(ui());
      expect(screen.getByTestId("chat-input-add-controls")).toBeInTheDocument();

      mockUseListMcpServers.mockReturnValue({ data: { servers: [CONNECTED] } });
      view.rerender(ui());
      expect(screen.getByTestId("chat-input-add-controls")).toBeInTheDocument();

      mockUseListMcpServers.mockReturnValue({ data: { servers: [] } });
      view.rerender(ui());
      expect(
        screen.queryByTestId("chat-input-add-controls"),
      ).not.toBeInTheDocument();
    });

    it("draws the Read only mode after the host's own modes", async () => {
      enableConnectors();
      mockUseChatDetail.mockReturnValue({
        data: { id: "chat-1", mcp_write_tools_enabled: false },
      });
      await renderComposer("chat-1", vi.fn(), {
        composerModes: [
          {
            id: "outlook.scheduling",
            label: "Scheduling",
            icon: "calendar",
            endLabel: "End scheduling",
            onEnd: vi.fn(),
          },
        ],
      });

      expect(
        Array.from(
          document.querySelectorAll('[data-ui="composer-mode-chip"]'),
        ).map((chip) => chip.getAttribute("aria-label")),
      ).toEqual(["Scheduling", "Read only"]);
    });

    it("waits for the assistant before offering its servers", async () => {
      enableConnectors([CONNECTED]);
      mockUseGetAssistant.mockReturnValue({ data: undefined, isPending: true });
      await renderComposer("chat-1", vi.fn(), { assistantId: "assistant-1" });

      expect(
        screen.queryByTestId("mcp-tools-browser-modal"),
      ).not.toBeInTheDocument();
    });

    it("switches a server off on an existing chat through the update endpoint", async () => {
      enableConnectors();
      const mutateAsync = vi.fn().mockResolvedValue({});
      mockUseUpdateChat.mockReturnValue({ mutateAsync, isPending: false });
      mockUseChatDetail.mockReturnValue({
        data: {
          id: "chat-1",
          mcp_write_tools_enabled: true,
          disabled_mcp_server_ids: [],
        },
      });
      const onSendMessage = vi.fn();
      const textarea = await renderComposer("chat-1", onSendMessage);

      await flipInBrowser("server");

      expect(mutateAsync).toHaveBeenCalledWith({
        pathParams: { chatId: "chat-1" },
        body: { disabled_mcp_server_ids: ["linear"] },
      });
      expect(browser()).toHaveAttribute("data-disabled-servers", "linear");
      expect(connectorsRow().description).toBe("Off: Linear");

      // The row is the writer for an existing chat: nothing rides on the send.
      fireEvent.change(textarea, { target: { value: "without linear" } });
      fireEvent.keyDown(textarea, { key: "Enter", shiftKey: false });
      expect(onSendMessage).toHaveBeenCalledWith(
        "without linear",
        undefined,
        undefined,
        [],
        [],
      );
    });

    it("locks the server switches on an existing chat until its row is read", async () => {
      enableConnectors();
      const mutateAsync = vi.fn().mockResolvedValue({});
      mockUseUpdateChat.mockReturnValue({ mutateAsync, isPending: false });
      await renderComposer("chat-1");

      // The update replaces the whole list, so a flip without the row as its
      // base would re-enable whatever the row holds.
      expect(browser()).toHaveAttribute("data-server-switches-locked", "true");
      await flipInBrowser("server");
      expect(mutateAsync).not.toHaveBeenCalled();
      expect(browser()).toHaveAttribute("data-disabled-servers", "");
    });

    it("carries the switched-off servers into the first send of a new chat", async () => {
      enableConnectors();
      const mutateAsync = vi.fn().mockResolvedValue({});
      mockUseUpdateChat.mockReturnValue({ mutateAsync, isPending: false });
      const onSendMessage = vi.fn();
      const textarea = await renderComposer(null, onSendMessage);

      await flipInBrowser("server");
      expect(browser()).toHaveAttribute("data-disabled-servers", "linear");
      expect(mutateAsync).not.toHaveBeenCalled();

      fireEvent.change(textarea, { target: { value: "first message" } });
      fireEvent.keyDown(textarea, { key: "Enter", shiftKey: false });

      expect(onSendMessage).toHaveBeenCalledWith(
        "first message",
        undefined,
        undefined,
        [],
        [],
        undefined,
        undefined,
        ["linear"],
      );
    });

    it("switches a tool off on an existing chat through the update endpoint and tells the browser and the server row", async () => {
      enableConnectors();
      const mutateAsync = vi.fn().mockResolvedValue({});
      mockUseUpdateChat.mockReturnValue({ mutateAsync, isPending: false });
      mockUseChatDetail.mockReturnValue({
        data: {
          id: "chat-1",
          mcp_write_tools_enabled: true,
          disabled_mcp_server_ids: ["jira"],
          disabled_mcp_tools: [],
        },
      });
      const onSendMessage = vi.fn();
      const textarea = await renderComposer("chat-1", onSendMessage);

      expect(browser()).toHaveAttribute("data-switches-locked", "false");
      expect(browser()).toHaveAttribute("data-disabled-servers", "jira");

      await flipInBrowser("tool");

      expect(mutateAsync).toHaveBeenCalledWith({
        pathParams: { chatId: "chat-1" },
        body: { disabled_mcp_tools: ["linear/create_issue"] },
      });
      expect(browser()).toHaveAttribute(
        "data-disabled-tools",
        "linear/create_issue",
      );

      // The row is the writer for an existing chat: nothing rides on the send.
      fireEvent.change(textarea, { target: { value: "without creating" } });
      fireEvent.keyDown(textarea, { key: "Enter", shiftKey: false });
      expect(onSendMessage).toHaveBeenCalledWith(
        "without creating",
        undefined,
        undefined,
        [],
        [],
      );
    });

    it("locks the browser's tool switches until an existing chat's row is read", async () => {
      enableConnectors();
      mockUseChatDetail.mockReturnValue({ data: undefined });
      await renderComposer("chat-1");

      expect(browser()).toHaveAttribute("data-switches-locked", "true");
    });

    it("carries the switched-off tools into the first send of a new chat", async () => {
      enableConnectors();
      const mutateAsync = vi.fn().mockResolvedValue({});
      mockUseUpdateChat.mockReturnValue({ mutateAsync, isPending: false });
      const onSendMessage = vi.fn();
      const textarea = await renderComposer(null, onSendMessage);

      expect(browser()).toHaveAttribute("data-switches-locked", "false");
      await flipInBrowser("tool");
      expect(browser()).toHaveAttribute(
        "data-disabled-tools",
        "linear/create_issue",
      );
      expect(mutateAsync).not.toHaveBeenCalled();

      fireEvent.change(textarea, { target: { value: "first message" } });
      fireEvent.keyDown(textarea, { key: "Enter", shiftKey: false });

      expect(onSendMessage).toHaveBeenCalledWith(
        "first message",
        undefined,
        undefined,
        [],
        [],
        undefined,
        undefined,
        undefined,
        ["linear/create_issue"],
      );
    });

    it("carries both switched-off lists into the first send when both were set", async () => {
      enableConnectors();
      mockUseUpdateChat.mockReturnValue({
        mutateAsync: vi.fn().mockResolvedValue({}),
        isPending: false,
      });
      const onSendMessage = vi.fn();
      const textarea = await renderComposer(null, onSendMessage);

      await flipInBrowser("server");
      await flipInBrowser("tool");

      fireEvent.change(textarea, { target: { value: "first message" } });
      fireEvent.keyDown(textarea, { key: "Enter", shiftKey: false });

      expect(onSendMessage).toHaveBeenCalledWith(
        "first message",
        undefined,
        undefined,
        [],
        [],
        undefined,
        undefined,
        ["linear"],
        ["linear/create_issue"],
      );
    });
  });

  describe("context lane (ERMAIN-1022)", () => {
    const fileItem = (id: string): FileUploadItem =>
      ({
        id,
        filename: `${id}.pdf`,
        download_url: `https://example.com/${id}`,
        file_contents_unavailable_missing_permissions: false,
        is_sharepoint_file: false,
      }) as FileUploadItem;

    const documentChip = (
      over: Partial<Extract<ComposerContextItem, { origin: "ambient" }>> = {},
    ): ComposerContextItem => ({
      id: "doc",
      kind: "word.document",
      origin: "ambient",
      dismissScope: "chat",
      state: "included",
      label: "Supply agreement",
      icon: "document",
      onRemove: vi.fn(),
      ...over,
    });

    const stageFiles = (
      files: FileUploadItem[],
      handlers: Partial<{
        handleRemoveFile: (id: string) => void;
        handleRemoveAllFiles: () => void;
      }> = {},
    ) =>
      mockUseChatInputHandlers.mockReturnValue({
        attachedFiles: files,
        fileError: null,
        setFileError: vi.fn(),
        handleFilesUploaded: vi.fn(),
        handleRemoveFile: handlers.handleRemoveFile ?? vi.fn(),
        handleRemoveAllFiles: handlers.handleRemoveAllFiles ?? vi.fn(),
        setAttachedFiles: vi.fn(),
        createSubmitHandler: () => (event: FormEvent) => event.preventDefault(),
      });

    const renderComposer = async (
      props: Partial<Parameters<typeof ChatInput>[0]> = {},
    ) => {
      const queryClient = new QueryClient({
        defaultOptions: { queries: { retry: false } },
      });
      const { i18n } = await import("@lingui/core");
      const ui = (next: Partial<Parameters<typeof ChatInput>[0]>) => (
        <QueryClientProvider client={queryClient}>
          <I18nProvider i18n={i18n}>
            <ChatInput onSendMessage={vi.fn()} {...props} {...next} />
          </I18nProvider>
        </QueryClientProvider>
      );
      const view = render(ui({}));
      return {
        ...view,
        rerenderWith: (next: Partial<Parameters<typeof ChatInput>[0]>) =>
          view.rerender(ui(next)),
      };
    };

    const shell = () =>
      document.querySelector<HTMLElement>('[data-ui="chat-input-shell"]')!;

    const lastTokenUsageFiles = () =>
      (
        mockChatInputTokenUsage.mock.calls.at(-1)?.[0] as {
          virtualFiles?: File[];
        }
      ).virtualFiles;

    it("leaves today's composer alone when no host passes items", async () => {
      stageFiles([fileItem("f1")]);
      await renderComposer();

      expect(shell().querySelector('[data-ui^="composer-"]')).toBeNull();
      // The slot is still a direct child of the shell, as before the lane.
      expect(
        screen.getByTestId("attachments-preview").parentElement?.parentElement,
      ).toBe(shell());
    });

    it("keeps an empty area out of the flow but mounted", async () => {
      stageFiles([]);
      await renderComposer({ contextItems: [] });

      const area = shell().querySelector('[data-ui="composer-staged-area"]');
      expect(area).toHaveClass("hidden");
      expect(area?.querySelector('[role="list"]')).toBeNull();
      expect(
        shell().querySelector('[data-ui="composer-staged-files"]'),
      ).toHaveClass("empty:hidden");
      // The live region is out of flow (sr-only) and already in place.
      expect(
        shell().querySelector('[data-ui="composer-context-live"]'),
      ).toHaveClass("sr-only");
    });

    it("draws the notice, then the chips before the files, then the textarea", async () => {
      stageFiles([fileItem("f1")]);
      await renderComposer({
        contextItems: [documentChip()],
        composerNotice: {
          id: "n",
          tone: "info",
          text: "Reading the document…",
        },
      });

      const children = [...shell().children];
      const notice = shell().querySelector('[data-ui="composer-notice"]')!;
      const area = shell().querySelector<HTMLElement>(
        '[data-ui="composer-staged-area"]',
      )!;
      const textarea = screen.getByPlaceholderText("Type a message...");
      expect(children.indexOf(notice)).toBeLessThan(children.indexOf(area));
      expect(
        area.compareDocumentPosition(textarea) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      expect(area).toHaveClass("flex");
      const lane = within(area).getByRole("list", { name: "Message context" });
      const files = area.querySelector<HTMLElement>(
        '[data-ui="composer-staged-files"]',
      )!;
      expect(
        lane.compareDocumentPosition(files) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      expect(
        within(files).getByTestId("attachments-preview"),
      ).toHaveTextContent("1");
    });

    it("puts focus back in the textarea when a notice action settles the notice", async () => {
      stageFiles([]);
      const view = await renderComposer({
        contextItems: [],
        composerNotice: {
          id: "slow",
          tone: "info",
          text: "Word is still handing over the document.",
          actions: [
            { id: "skip", label: "Send without document", onSelect: vi.fn() },
          ],
        },
      });
      const action = screen.getByRole("button", {
        name: "Send without document",
      });
      action.focus();
      view.rerenderWith({ contextItems: [], composerNotice: null });
      expect(screen.getByPlaceholderText("Type a message...")).toHaveFocus();
    });

    it("renders the lane even when a kit replaces the files slot", async () => {
      const slotProps = vi.fn();
      componentRegistry.ChatInputAttachmentPreview = function KitFiles(
        props: ChatInputAttachmentPreviewProps,
      ) {
        slotProps(props);
        return <div data-testid="kit-files" />;
      };
      try {
        stageFiles([fileItem("f1"), fileItem("f2")]);
        await renderComposer({
          contextItems: [
            {
              id: "transcript",
              kind: "teams.transcript",
              origin: "user",
              state: "included",
              label: "Weekly sync",
              icon: "chats",
              claimsFileIds: ["f2"],
              onRemove: vi.fn(),
            },
          ],
        });
        expect(screen.getByTestId("kit-files")).toBeInTheDocument();
        expect(
          screen.getByRole("list", { name: "Message context" }),
        ).toBeInTheDocument();
        const props = slotProps.mock.calls.at(
          -1,
        )?.[0] as ChatInputAttachmentPreviewProps & Record<string, unknown>;
        expect(props.sharedHeightCap).toBe(true);
        expect(props.attachedFiles.map((file) => file.id)).toEqual(["f1"]);
        // The default preview's extra prop never reaches a kit.
        expect(props).not.toHaveProperty("stagedCount");
      } finally {
        componentRegistry.ChatInputAttachmentPreview = null;
      }
    });

    it("estimates tokens from included items only, with a stable array", async () => {
      const hostBody = new File(["body"], "email-body.txt");
      const docEstimate = new File(["doc"], "document.txt");
      const hostFiles = [hostBody];
      const items = [
        documentChip({ estimate: docEstimate }),
        documentChip({
          id: "sel",
          label: "Passage",
          state: "suggested",
          onRestore: vi.fn(),
          estimate: new File(["sel"], "selection.txt"),
        }),
      ];
      const { rerenderWith } = await renderComposer({
        virtualFiles: hostFiles,
        contextItems: items,
      });
      const first = lastTokenUsageFiles();
      expect(first).toEqual([hostBody, docEstimate]);

      fireEvent.change(screen.getByPlaceholderText("Type a message..."), {
        target: { value: "typing" },
      });
      expect(lastTokenUsageFiles()).toBe(first);

      // A new but equal items array keeps the same estimate array.
      rerenderWith({ virtualFiles: hostFiles, contextItems: [...items] });
      expect(lastTokenUsageFiles()).toBe(first);

      rerenderWith({
        virtualFiles: hostFiles,
        contextItems: [
          documentChip({
            state: "suggested",
            onRestore: vi.fn(),
            estimate: docEstimate,
          }),
        ],
      });
      expect(lastTokenUsageFiles()).toBe(hostFiles);
    });

    const transcript = (
      over: Partial<Extract<ComposerContextItem, { origin: "user" }>> = {},
    ): ComposerContextItem => ({
      id: "transcript",
      kind: "teams.transcript",
      origin: "user",
      state: "included",
      label: "Weekly sync",
      icon: "chats",
      claimsFileIds: ["f2", "f3"],
      onRemove: vi.fn(),
      ...over,
    });

    it("hides claimed files from the row, still counts them, and unstages them once the host drops their chip", async () => {
      const handleRemoveFile = vi.fn();
      const handleRemoveAllFiles = vi.fn();
      const onRemove = vi.fn();
      mockUseUploadFeature.mockReturnValue({ enabled: true });
      stageFiles([fileItem("f1"), fileItem("f2"), fileItem("f3")], {
        handleRemoveFile,
        handleRemoveAllFiles,
      });
      const { rerenderWith } = await renderComposer({
        maxFiles: 3,
        handleFileAttachments: vi.fn(),
        contextItems: [transcript({ onRemove })],
      });

      expect(screen.getByTestId("attachments-preview")).toHaveTextContent("1");
      expect(screen.getByTestId("file-upload-control")).toHaveAttribute(
        "data-disabled",
        "true",
      );

      fireEvent.click(screen.getByTestId("remove-all-files"));
      expect(handleRemoveAllFiles).not.toHaveBeenCalled();
      expect(handleRemoveFile.mock.calls).toEqual([["f1"]]);

      handleRemoveFile.mockClear();
      fireEvent.click(
        screen.getByRole("button", { name: "Remove Weekly sync" }),
      );
      expect(onRemove).toHaveBeenCalledTimes(1);
      // A host that keeps the chip keeps its files staged.
      expect(handleRemoveFile).not.toHaveBeenCalled();

      rerenderWith({
        maxFiles: 3,
        handleFileAttachments: vi.fn(),
        contextItems: [],
      });
      expect(handleRemoveFile.mock.calls).toEqual([["f2"], ["f3"]]);
    });

    it("shows a claimed file in the row while its chip says it is not sent", async () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      const handleRemoveFile = vi.fn();
      const onRemove = vi.fn();
      stageFiles([fileItem("f1")], { handleRemoveFile });
      const draftAttachments = (
        over: Partial<Extract<ComposerContextItem, { origin: "ambient" }>>,
      ) =>
        documentChip({
          id: "atts",
          claimsFileIds: ["f1"],
          label: "Draft attachments",
          ...over,
        });
      try {
        const { rerenderWith } = await renderComposer({
          contextItems: [draftAttachments({ onRemove })],
        });
        expect(screen.queryByTestId("attachments-preview")).toHaveTextContent(
          "0",
        );
        fireEvent.click(
          screen.getByRole("button", { name: "Remove Draft attachments" }),
        );
        expect(onRemove).toHaveBeenCalledTimes(1);

        for (const state of ["suggested", "superseded", "error"] as const) {
          rerenderWith({
            contextItems: [
              draftAttachments({ state, onRestore: vi.fn(), onRemove }),
            ],
          });
          // Still staged, so still sent: the row says so, not the chip.
          expect(screen.getByTestId("attachments-preview")).toHaveTextContent(
            "1",
          );
        }
        expect(handleRemoveFile).not.toHaveBeenCalled();
        expect(warn).toHaveBeenCalledTimes(1);
        expect(warn.mock.calls[0][0]).toContain('"atts" is suggested');
      } finally {
        warn.mockRestore();
      }
    });

    it("locks a chip standing for staged files while the composer is locked", async () => {
      const handleRemoveFile = vi.fn();
      const onRemove = vi.fn();
      stageFiles([fileItem("f1"), fileItem("f2"), fileItem("f3")], {
        handleRemoveFile,
      });
      mockUseChatContext.mockReturnValue({
        isPendingResponse: false,
        isMessagingLoading: false,
        isUploading: true,
        cancelMessage: vi.fn(),
      });
      await renderComposer({
        contextItems: [transcript({ onRemove }), documentChip()],
      });
      const remove = screen.getByRole("button", {
        name: "Remove Weekly sync",
      });
      expect(remove).toBeDisabled();
      fireEvent.click(remove);
      fireEvent.keyDown(screen.getByRole("button", { name: /^Weekly sync/ }), {
        key: "Delete",
      });
      expect(onRemove).not.toHaveBeenCalled();
      expect(handleRemoveFile).not.toHaveBeenCalled();
      // A chip without files keeps its own lock.
      expect(
        screen.getByRole("button", { name: "Remove Supply agreement" }),
      ).toBeEnabled();
    });

    it("tells a claim-holding item's detail about the composer's lock", async () => {
      const renderBody = vi.fn(() => null);
      stageFiles([fileItem("f1"), fileItem("f2"), fileItem("f3")]);
      mockUseChatContext.mockReturnValue({
        isPendingResponse: false,
        isMessagingLoading: false,
        isUploading: true,
        cancelMessage: vi.fn(),
      });
      const { rerenderWith } = await renderComposer({
        contextItems: [
          transcript({
            detail: { title: "Teams transcript", render: renderBody },
          }),
        ],
      });
      fireEvent.click(screen.getByRole("button", { name: /^Weekly sync/ }));
      expect(renderBody).toHaveBeenLastCalledWith(
        expect.objectContaining({ locked: true }),
      );

      mockUseChatContext.mockReturnValue({
        isPendingResponse: false,
        isMessagingLoading: false,
        isUploading: false,
        cancelMessage: vi.fn(),
      });
      rerenderWith({
        contextItems: [
          transcript({
            detail: { title: "Teams transcript", render: renderBody },
          }),
        ],
      });
      expect(renderBody).toHaveBeenLastCalledWith(
        expect.objectContaining({ locked: false }),
      );
    });

    it("does not re-render the chips on a keystroke", async () => {
      let faceRenders = 0;
      componentRegistry.ComposerContextChipFace = function CountingFace({
        item,
      }: ComposerContextChipFaceProps) {
        faceRenders += 1;
        return <span>{item.label}</span>;
      };
      try {
        const contextItems = [transcript()];
        stageFiles([fileItem("f1"), fileItem("f2"), fileItem("f3")]);
        await renderComposer({ contextItems });
        const before = faceRenders;
        const textarea = screen.getByPlaceholderText("Type a message...");
        fireEvent.change(textarea, { target: { value: "a" } });
        fireEvent.change(textarea, { target: { value: "ab" } });
        expect(faceRenders).toBe(before);
      } finally {
        componentRegistry.ComposerContextChipFace = null;
      }
    });

    it("leaves a keyboard user on their chip when the turn ends", async () => {
      const contextItems = [documentChip()];
      const { rerenderWith } = await renderComposer({ contextItems });
      mockUseChatContext.mockReturnValue({
        isPendingResponse: true,
        isMessagingLoading: false,
        isUploading: false,
        cancelMessage: vi.fn(),
      });
      rerenderWith({ contextItems });

      const chipButton = screen.getByRole("button", {
        name: /^Supply agreement/,
      });
      chipButton.focus();

      mockUseChatContext.mockReturnValue({
        isPendingResponse: false,
        isMessagingLoading: false,
        isUploading: false,
        cancelMessage: vi.fn(),
      });
      rerenderWith({ contextItems });
      await act(async () => {
        await new Promise((resolve) =>
          requestAnimationFrame(() => resolve(undefined)),
        );
      });
      expect(chipButton).toHaveFocus();
    });

    it("does not move focus or the caret when ambient context changes", async () => {
      const { rerenderWith } = await renderComposer({
        contextItems: [documentChip({ id: "sel", label: "Passage" })],
      });
      const textarea =
        screen.getByPlaceholderText<HTMLTextAreaElement>("Type a message...");
      fireEvent.change(textarea, { target: { value: "Check this passage" } });
      textarea.focus();
      textarea.setSelectionRange(5, 5);

      rerenderWith({
        contextItems: [documentChip({ id: "sel", label: "Another passage" })],
      });

      expect(textarea).toHaveFocus();
      expect(textarea.selectionStart).toBe(5);
      expect(
        document.querySelector('[data-ui="composer-context-live"]'),
      ).toHaveTextContent("");
    });

    describe("composer modes (ERMAIN-1024)", () => {
      const schedulingMode = () => ({
        id: "outlook.scheduling",
        label: "Scheduling",
        icon: "clock",
        endLabel: "End scheduling",
        onEnd: vi.fn(),
      });

      const withFacetAndModel = () => {
        mockUseFacets.mockReturnValue({
          data: {
            facets: [{ id: "facet-1", name: "Tool", default_enabled: false }],
            global_facet_settings: undefined,
          },
          error: null,
        });
        const model = { chat_provider_id: "m1", model_display_name: "M1" };
        mockUseActiveModelSelection.mockReturnValue({
          availableModels: [model],
          selectedModel: model,
          setSelectedModel: vi.fn(),
          isSelectionReady: true,
        });
      };

      const controls = () =>
        document.querySelector<HTMLElement>('[data-ui="chat-input-controls"]')!;

      const precedes = (first: Element, second: Element) =>
        Boolean(
          first.compareDocumentPosition(second) &
            Node.DOCUMENT_POSITION_FOLLOWING,
        );

      it("draws a mode after the + menu and before the model selector", async () => {
        withFacetAndModel();
        mockUseIsMobile.mockReturnValue(true);
        await renderComposer({ composerModes: [schedulingMode()] });

        const chip = controls().querySelector(
          '[data-ui="composer-mode-chip"]',
        )!;
        expect(chip).not.toBeNull();
        expect(
          precedes(screen.getByTestId("chat-input-add-controls"), chip),
        ).toBe(true);
        expect(precedes(chip, screen.getByTestId("model-selector"))).toBe(true);
      });

      it("draws a mode after the tools in the desktop controls", async () => {
        withFacetAndModel();
        await renderComposer({ composerModes: [schedulingMode()] });

        const chip = controls().querySelector(
          '[data-ui="composer-mode-chip"]',
        )!;
        expect(chip).not.toBeNull();
        expect(precedes(screen.getByTestId("facet-selector"), chip)).toBe(true);
        expect(precedes(chip, screen.getByTestId("model-selector"))).toBe(true);
      });

      it("leaves the controls row as it was without modes", async () => {
        withFacetAndModel();
        const childOrder = () =>
          [...controls().querySelectorAll("*")].map(
            (node) =>
              node.getAttribute("data-testid") ??
              node.getAttribute("data-ui") ??
              node.tagName,
          );
        const { rerenderWith, unmount } = await renderComposer();
        const before = childOrder();
        expect(
          controls().querySelector('[data-ui^="composer-mode"]'),
        ).toBeNull();

        rerenderWith({ composerModes: [] });
        expect(
          controls().querySelector('[data-ui="composer-mode-chip"]'),
        ).toBeNull();
        expect(
          controls().querySelector('[data-ui="composer-mode-live"]'),
        ).not.toBeNull();

        rerenderWith({ composerModes: undefined });
        expect(childOrder()).toEqual(before);
        unmount();
      });
    });
  });

  describe("staged files for hosts (ERMAIN-1025)", () => {
    const upload = (id: string): FileUploadItem =>
      ({
        id,
        filename: `${id}.pdf`,
        download_url: `https://example.com/${id}`,
        file_contents_unavailable_missing_permissions: false,
        is_sharepoint_file: false,
      }) as FileUploadItem;

    const useRealHandlers = async () => {
      const actual = await vi.importActual<
        typeof import("@/hooks/ui/useChatInputHandlers")
      >("@/hooks/ui/useChatInputHandlers");
      mockUseChatInputHandlers.mockImplementation((...args: unknown[]) =>
        actual.useChatInputHandlers(
          ...(args as Parameters<typeof actual.useChatInputHandlers>),
        ),
      );
    };

    const renderStaged = async (
      props: Partial<Parameters<typeof ChatInput>[0]> = {},
    ) => {
      const queryClient = new QueryClient({
        defaultOptions: { queries: { retry: false } },
      });
      const { i18n } = await import("@lingui/core");
      const ref = createRef<ChatInputControlsHandle>();
      const onSendMessage = vi.fn();
      const ui = (next: Partial<Parameters<typeof ChatInput>[0]>) => (
        <QueryClientProvider client={queryClient}>
          <I18nProvider i18n={i18n}>
            <ChatInput
              ref={ref}
              onSendMessage={onSendMessage}
              {...props}
              {...next}
            />
          </I18nProvider>
        </QueryClientProvider>
      );
      const view = render(ui({}));
      return {
        ...view,
        ref,
        onSendMessage,
        rerenderWith: (next: Partial<Parameters<typeof ChatInput>[0]>) =>
          view.rerender(ui(next)),
      };
    };

    const stagedIds = (onStagedFilesChange: ReturnType<typeof vi.fn>) =>
      (onStagedFilesChange.mock.calls.at(-1)?.[0] as FileUploadItem[]).map(
        (file) => file.id,
      );

    it("reports the staged files on mount, add, remove and send", async () => {
      await useRealHandlers();
      const onStagedFilesChange = vi.fn();
      const { ref, onSendMessage } = await renderStaged({
        onStagedFilesChange,
        initialFiles: [upload("f1")],
      });
      expect(stagedIds(onStagedFilesChange)).toEqual(["f1"]);

      act(() => ref.current!.addUploadedFiles([upload("f2"), upload("f3")]));
      expect(stagedIds(onStagedFilesChange)).toEqual(["f1", "f2", "f3"]);

      act(() => ref.current!.removeUploadedFiles(["f2"]));
      expect(stagedIds(onStagedFilesChange)).toEqual(["f1", "f3"]);

      fireEvent.change(screen.getByPlaceholderText("Type a message..."), {
        target: { value: "hello" },
      });
      fireEvent.keyDown(screen.getByPlaceholderText("Type a message..."), {
        key: "Enter",
        shiftKey: false,
      });
      expect(onSendMessage.mock.calls[0][1]).toEqual(["f1", "f3"]);
      expect(stagedIds(onStagedFilesChange)).toEqual([]);
    });

    it("reports each chat's own files across a draft switch", async () => {
      await useRealHandlers();
      const onStagedFilesChange = vi.fn();
      const { ref, rerenderWith } = await renderStaged({
        onStagedFilesChange,
        chatId: "chat-a",
      });
      act(() => ref.current!.addUploadedFiles([upload("a1")]));
      expect(stagedIds(onStagedFilesChange)).toEqual(["a1"]);

      rerenderWith({ chatId: "chat-b" });
      await waitFor(() => expect(stagedIds(onStagedFilesChange)).toEqual([]));

      rerenderWith({ chatId: "chat-a" });
      await waitFor(() =>
        expect(stagedIds(onStagedFilesChange)).toEqual(["a1"]),
      );
    });

    it("reports the files a queued message brings back", async () => {
      await useRealHandlers();
      mockUseChatContext.mockReturnValue({
        isPendingResponse: true,
        isMessagingLoading: false,
        isUploading: false,
        cancelMessage: vi.fn(),
        messagingError: null,
      });
      useMessageQueueStore.setState({ queuedBySessionId: {} });
      const onStagedFilesChange = vi.fn();
      const { ref } = await renderStaged({
        onStagedFilesChange,
        chatId: "chat-q",
      });
      act(() => ref.current!.addUploadedFiles([upload("q1")]));
      const textarea = screen.getByPlaceholderText("Type a message...");
      fireEvent.change(textarea, { target: { value: "later" } });
      fireEvent.keyDown(textarea, { key: "Enter", shiftKey: false });
      expect(stagedIds(onStagedFilesChange)).toEqual([]);

      fireEvent.click(screen.getByTestId("chat-input-queued-message-edit"));
      expect(stagedIds(onStagedFilesChange)).toEqual(["q1"]);
    });

    it("removes files by id while the composer is uploading, and resets limits for the rest", async () => {
      await useRealHandlers();
      const resetTokenLimitsOnFileRemoval = vi.fn();
      mockUseTokenManagement.mockReturnValue({
        isAnyTokenLimitExceeded: false,
        handleMessageTokenLimitExceeded: vi.fn(),
        handleFileTokenLimitExceeded: vi.fn(),
        resetTokenLimits: vi.fn(),
        resetTokenLimitsOnFileRemoval,
      });
      mockUseChatContext.mockReturnValue({
        isPendingResponse: false,
        isMessagingLoading: false,
        isUploading: true,
        cancelMessage: vi.fn(),
      });
      const onStagedFilesChange = vi.fn();
      const { ref } = await renderStaged({
        onStagedFilesChange,
        initialFiles: [upload("f1"), upload("f2"), upload("f3")],
      });

      act(() => {
        ref.current!.removeUploadedFiles(["f1", "f3", "missing"]);
        ref.current!.addUploadedFiles([upload("f4")]);
      });
      expect(stagedIds(onStagedFilesChange)).toEqual(["f2", "f4"]);
      expect(resetTokenLimitsOnFileRemoval).toHaveBeenCalledWith(1, 0);
      expect(
        mockUseAudioTranscriptionRecorder.mock.results.at(-1)?.value
          .removeRecordedAudioFile,
      ).toHaveBeenCalledWith("f1");

      act(() => ref.current!.removeUploadedFiles(["f2", "f4"]));
      expect(stagedIds(onStagedFilesChange)).toEqual([]);
      expect(resetTokenLimitsOnFileRemoval).toHaveBeenLastCalledWith(0, 0);
    });

    it("keeps the web composer's file row as it was without the callback", async () => {
      await useRealHandlers();
      mockUseUploadFeature.mockReturnValue({ enabled: true });
      const { ref } = await renderStaged({ initialFiles: [upload("f1")] });
      expect(screen.getByTestId("attachments-preview")).toHaveTextContent("1");
      act(() => ref.current!.removeUploadedFiles(["f1"]));
      expect(screen.getByTestId("attachments-preview")).toHaveTextContent("0");
    });
  });

  describe("a Teams transcript chip agrees with the send (ERMAIN-1025)", () => {
    const upload = (filename: string, id: string): FileUploadItem =>
      ({
        id,
        filename,
        download_url: `https://example.com/${id}`,
        file_contents_unavailable_missing_permissions: false,
        is_sharepoint_file: false,
      }) as FileUploadItem;
    const transcriptUpload = upload("teams-chats-2.md", "t");
    const roadmap = upload("teams-file-1a2b3c4d-roadmap-q1.pdf", "a1");
    const shot = upload("teams-img-0123456789abcdef.png", "a2");
    const holiday = upload("holiday.pdf", "u");
    const transcriptFile = teamsTranscriptFile(
      teamsIndex(
        [teamsSection(), teamsSection({ title: "Design review" })],
        [
          teamsMessage("m1", {
            assets: [
              {
                name: roadmap.filename,
                displayName: "roadmap-q1.pdf",
                kind: "file",
              },
              { name: shot.filename, displayName: null, kind: "image" },
            ],
          }),
        ],
      ),
      transcriptUpload.filename,
    );

    /** The add-in's part: entries from the staged list, keyed by upload id. */
    function TeamsHost({
      onSendMessage,
      initialFiles,
    }: {
      onSendMessage: Parameters<typeof ChatInput>[0]["onSendMessage"];
      initialFiles: FileUploadItem[];
    }) {
      const ref = useRef<ChatInputControlsHandle>(null);
      const [staged, setStaged] = useState<FileUploadItem[]>([]);
      const [forgotten, setForgotten] = useState(false);
      const entries = useMemo((): TeamsTranscriptContextEntry[] => {
        const ids = new Set(staged.map((file) => file.id));
        if (forgotten || !ids.has(transcriptUpload.id)) {
          return [];
        }
        return [
          {
            id: "lineage",
            transcript: transcriptFile,
            uploads: {
              transcript: transcriptUpload,
              assets: [roadmap, shot].filter((file) => ids.has(file.id)),
            },
            onRemove: () => setForgotten(true),
          },
        ];
      }, [staged, forgotten]);
      const onRemoveFile = useCallback(
        (fileId: string) => ref.current?.removeUploadedFiles([fileId]),
        [],
      );
      const contextItems = useTeamsTranscriptContextItems(entries, {
        onRemoveFile,
      });
      return (
        <ChatInput
          ref={ref}
          onSendMessage={onSendMessage}
          initialFiles={initialFiles}
          onStagedFilesChange={setStaged}
          contextItems={contextItems}
        />
      );
    }

    const renderHost = async (initialFiles: FileUploadItem[]) => {
      await readTeamsTranscriptIndex(transcriptFile);
      const actual = await vi.importActual<
        typeof import("@/hooks/ui/useChatInputHandlers")
      >("@/hooks/ui/useChatInputHandlers");
      mockUseChatInputHandlers.mockImplementation((...args: unknown[]) =>
        actual.useChatInputHandlers(
          ...(args as Parameters<typeof actual.useChatInputHandlers>),
        ),
      );
      mockUseUploadFeature.mockReturnValue({ enabled: true });
      const { i18n } = await import("@lingui/core");
      const onSendMessage = vi.fn();
      render(
        <QueryClientProvider client={new QueryClient()}>
          <I18nProvider i18n={i18n}>
            <ThemeProvider
              enableCustomTheme={false}
              initialThemeMode="light"
              persistThemeMode={false}
            >
              <TeamsHost
                onSendMessage={onSendMessage}
                initialFiles={initialFiles}
              />
            </ThemeProvider>
          </I18nProvider>
        </QueryClientProvider>,
      );
      return onSendMessage;
    };

    const send = (text: string) => {
      const textarea = screen.getByPlaceholderText("Type a message...");
      fireEvent.change(textarea, { target: { value: text } });
      fireEvent.keyDown(textarea, { key: "Enter", shiftKey: false });
    };
    const sentIds = (onSendMessage: ReturnType<typeof vi.fn>) =>
      onSendMessage.mock.calls.at(-1)?.[1] as string[] | undefined;
    const chipCount = () =>
      [...document.querySelectorAll('[data-ui="composer-context-chip"]')]
        .length;

    it("shows one chip for the transcript and its files, and sends them all", async () => {
      const onSendMessage = await renderHost([
        transcriptUpload,
        roadmap,
        shot,
        holiday,
      ]);
      expect(chipCount()).toBe(1);
      expect(
        screen.getByRole("button", { name: /^Product sync \+1/ }),
      ).toBeInTheDocument();
      expect(screen.getByTestId("attachments-preview")).toHaveTextContent("1");
      expect(screen.getByTestId("remove-file-u")).toBeInTheDocument();

      fireEvent.click(screen.getByTestId("remove-all-files"));
      expect(chipCount()).toBe(1);

      send("summarise");
      expect(sentIds(onSendMessage)).toEqual(["t", "a1", "a2"]);
      expect(chipCount()).toBe(0);
    });

    it("sends none of the transcript's files once its chip is removed", async () => {
      const onSendMessage = await renderHost([
        transcriptUpload,
        roadmap,
        shot,
        holiday,
      ]);
      fireEvent.click(
        screen.getByRole("button", { name: "Remove Teams transcript" }),
      );
      expect(chipCount()).toBe(0);
      expect(
        document.querySelector('[data-ui="composer-context-live"]'),
      ).toHaveTextContent("Teams transcript removed, with 2 shared files.");
      send("only the holiday");
      expect(sentIds(onSendMessage)).toEqual(["u"]);
    });

    it("drops a file removed in the detail from the send, and keeps the chip", async () => {
      const onSendMessage = await renderHost([
        transcriptUpload,
        roadmap,
        shot,
        holiday,
      ]);
      fireEvent.click(
        screen.getByRole("button", { name: /^Product sync \+1/ }),
      );
      fireEvent.click(
        screen.getByRole("button", { name: "Remove roadmap-q1.pdf" }),
      );
      expect(chipCount()).toBe(1);
      send("without the roadmap");
      expect(sentIds(onSendMessage)).toEqual(["t", "a2", "u"]);
    });

    it("claims only what is staged when the composer took fewer files", async () => {
      const onSendMessage = await renderHost([transcriptUpload, roadmap]);
      expect(chipCount()).toBe(1);
      expect(screen.getByTestId("attachments-preview")).toHaveTextContent("0");
      send("short");
      expect(sentIds(onSendMessage)).toEqual(["t", "a1"]);
    });
  });

  describe("conversational mode while a card waits for a decision", () => {
    const CARD_CHAT = "chat-with-card";

    const conversational = (toggleDictation: () => void, listening = false) => {
      mockUseAudioDictationFeature.mockReturnValue({
        enabled: true,
        maxRecordingDurationSeconds: 1200,
      });
      mockUseAudioConversationalFeature.mockReturnValue({
        enabled: true,
        maxRecordingDurationSeconds: 1200,
      });
      mockUseAudioDictationRecorder.mockReturnValue({
        isDictating: listening,
        isDictationStarting: false,
        isDictationCompleting: false,
        isCapturingAudio: listening,
        dictationError: null,
        setDictationError: vi.fn(),
        dictationBars: [2, 2, 2, 2, 2],
        toggleDictation,
      });
    };

    /** The composer of the card's chat, in audio mode or not. */
    const composer = async (
      onSendMessage: (...args: unknown[]) => void = vi.fn(),
    ) => {
      const { i18n } = await import("@lingui/core");
      const queryClient = new QueryClient({
        defaultOptions: { queries: { retry: false } },
      });
      function composerIn(audioMode: boolean) {
        return (
          <QueryClientProvider client={queryClient}>
            <I18nProvider i18n={i18n}>
              <ChatInput
                onSendMessage={onSendMessage}
                chatId={CARD_CHAT}
                controlledIsAudioMode={audioMode}
                onControlledIsAudioModeChange={vi.fn()}
              />
            </I18nProvider>
          </QueryClientProvider>
        );
      }
      return composerIn;
    };

    const showCard = () =>
      act(() => {
        useConfirmationRegistryStore
          .getState()
          .registerConfirmation(CARD_CHAT, "card");
      });
    const decideCard = () =>
      act(() => {
        useConfirmationRegistryStore
          .getState()
          .unregisterConfirmation(CARD_CHAT, "card");
      });

    beforeEach(() => {
      useConfirmationRegistryStore.setState({
        pendingIdsByChatId: {},
        waitingOnlyIds: {},
      });
    });

    describe("leaving audio mode with the audio-mode button", () => {
      const inAudioMode = async () => {
        const onAudioModeChange = vi.fn();
        const { i18n } = await import("@lingui/core");
        const queryClient = new QueryClient({
          defaultOptions: { queries: { retry: false } },
        });
        render(
          <QueryClientProvider client={queryClient}>
            <I18nProvider i18n={i18n}>
              <ChatInput
                onSendMessage={vi.fn()}
                chatId={CARD_CHAT}
                controlledIsAudioMode
                onControlledIsAudioModeChange={onAudioModeChange}
              />
            </I18nProvider>
          </QueryClientProvider>,
        );
        return onAudioModeChange;
      };
      const removedControls = [
        "Audio-back",
        "Stop playback",
        "Skip",
        "Read the card aloud",
        "Exit audio mode",
      ];

      beforeEach(() => {
        mockUseAudioConversationalFeature.mockReturnValue({
          enabled: true,
          speechEnabled: true,
          maxRecordingDurationSeconds: 1200,
        });
        useSpeechPlayback.setState({
          enabled: true,
          cards: true,
          playing: false,
        });
        useApprovalSpeech.setState({ speaking: false });
      });

      it.each([
        ["the voice speaks a reply", "voice"],
        ["a card waits for a decision", "card"],
        ["a card is read aloud", "card-voice"],
      ] as const)(
        "ends it in one click while %s, with the microphone closed",
        async (_, state) => {
          const toggleDictation = vi.fn();
          conversational(toggleDictation, false);
          mockUseAudioConversationalFeature.mockReturnValue({
            enabled: true,
            speechEnabled: true,
            maxRecordingDurationSeconds: 1200,
          });
          if (state === "voice") useSpeechPlayback.setState({ playing: true });
          if (state !== "voice") showCard();
          if (state === "card-voice")
            useApprovalSpeech.setState({ speaking: true });
          const onAudioModeChange = await inAudioMode();

          for (const name of removedControls)
            expect(screen.queryByRole("button", { name })).toBeNull();
          const stop = screen.getByTestId("chat-input-audio-mode-stop");
          expect(stop).toHaveAccessibleName("Stop audio mode");
          expect(stop).toHaveAttribute("title", "Stop audio mode");
          expect(stop).toBeEnabled();

          fireEvent.click(stop);
          expect(onAudioModeChange).toHaveBeenCalledWith(false);
          expect(useSpeechPlayback.getState().playing).toBe(false);
          expect(useApprovalSpeech.getState().speaking).toBe(false);
          expect(toggleDictation).not.toHaveBeenCalled();
        },
      );

      it("ends it while the answer is still coming, next to Stop", async () => {
        const toggleDictation = vi.fn();
        conversational(toggleDictation, false);
        mockUseAudioConversationalFeature.mockReturnValue({
          enabled: true,
          speechEnabled: true,
          maxRecordingDurationSeconds: 1200,
        });
        mockUseChatContext.mockReturnValue({
          isPendingResponse: true,
          isMessagingLoading: false,
          isUploading: false,
          cancelMessage: vi.fn(),
        });
        const onAudioModeChange = await inAudioMode();

        expect(
          screen.getByTestId("chat-input-stop-generation"),
        ).toBeInTheDocument();
        const stop = screen.getByTestId(
          "chat-input-audio-mode-pending-recording",
        );
        expect(stop).toHaveAccessibleName("Stop audio mode");
        fireEvent.click(stop);
        expect(onAudioModeChange).toHaveBeenCalledWith(false);
      });
    });

    it("keeps the microphone closed until the card is decided", async () => {
      const toggleDictation = vi.fn();
      conversational(toggleDictation);
      showCard();
      const ui = await composer();
      const { rerender } = render(ui(false));

      fireEvent.click(screen.getByTestId("chat-input-audio-mode-start"));
      rerender(ui(true));
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
      });
      expect(toggleDictation).not.toHaveBeenCalled();

      decideCard();
      rerender(ui(true));
      await waitFor(() => expect(toggleDictation).toHaveBeenCalledTimes(1));
    });

    it("1.7: drops what it heard as a card appears, and listens again after the decision", async () => {
      const toggleDictation = vi.fn();
      conversational(toggleDictation);
      const ui = await composer();
      const { rerender } = render(ui(false));
      // The composer starts the capture, so its words have a place to go.
      fireEvent.click(screen.getByTestId("chat-input-audio-mode-start"));
      rerender(ui(true));
      await waitFor(() => expect(toggleDictation).toHaveBeenCalledTimes(1));
      conversational(toggleDictation, true);
      rerender(ui(true));

      showCard();
      rerender(ui(true));
      await waitFor(() => expect(toggleDictation).toHaveBeenCalledTimes(2));
      // The closed capture's last words arrive after the card.
      const dictationOptions =
        mockUseAudioDictationRecorder.mock.calls.at(-1)?.[0];
      await act(async () => {
        dictationOptions.onTranscriptChunk({ chunkIndex: 0, transcript: "ja" });
      });
      conversational(toggleDictation, false);
      rerender(ui(true));

      decideCard();
      rerender(ui(true));
      await waitFor(() => expect(toggleDictation).toHaveBeenCalledTimes(3));
      rerender(ui(false));
      expect(screen.getByPlaceholderText("Type a message...")).toHaveValue("");
    });

    it("keeps the microphone closed while a change asked for by voice waits for its answer", async () => {
      const toggleDictation = vi.fn();
      const voiced = (listening: boolean) => {
        conversational(toggleDictation, listening);
        mockUseAudioConversationalFeature.mockReturnValue({
          enabled: true,
          speechEnabled: true,
          voiceCommandsEnabled: false,
          maxRecordingDurationSeconds: 1200,
        });
      };
      useSpeechPlayback.setState({ enabled: true, playing: false });
      useApprovalChanges.setState({ records: {} });
      voiced(false);
      const ui = await composer();
      const { rerender } = render(ui(false));
      fireEvent.click(screen.getByTestId("chat-input-audio-mode-start"));
      rerender(ui(true));
      await waitFor(() => expect(toggleDictation).toHaveBeenCalledTimes(1));
      voiced(true);
      rerender(ui(true));

      showCard();
      rerender(ui(true));
      await waitFor(() => expect(toggleDictation).toHaveBeenCalledTimes(2));
      voiced(false);
      rerender(ui(true));

      // The card was withdrawn for a change; its answer is still to come.
      act(() => {
        noteChangeSending({
          messageId: "message-1",
          approvalId: "call-1",
          approval: { type: "pointer" },
          heard: [],
          words: "nimm den 22.",
        });
        noteChangeSent("call-1");
      });
      decideCard();
      rerender(ui(true));
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 50));
      });
      expect(toggleDictation).toHaveBeenCalledTimes(2);

      act(() => dropChange("call-1"));
      rerender(ui(true));
      await waitFor(() => expect(toggleDictation).toHaveBeenCalledTimes(3));
    });

    it("says that a hesitation was heard and the microphone still listens", async () => {
      const toggleDictation = vi.fn();
      conversational(toggleDictation, true);
      mockUseAudioDictationRecorder.mockReturnValue({
        ...(mockUseAudioDictationRecorder.getMockImplementation()?.() ??
          mockUseAudioDictationRecorder()),
        isDictating: true,
        heldHesitation: "Äh.",
        toggleDictation,
      });
      const ui = await composer();
      render(ui(true));
      expect(
        screen.getByTestId("chat-input-audio-hesitation"),
      ).toHaveTextContent("“Äh.” · Still listening");
    });

    it("holds back the hesitations of the interface language", async () => {
      const { i18n } = await import("@lingui/core");
      const previous = i18n.locale;
      conversational(vi.fn(), true);
      mockUseAudioConversationalFeature.mockReturnValue({
        enabled: true,
        maxRecordingDurationSeconds: 1200,
        hesitationWords: ["äh"],
        hesitationsByLanguage: { fr: ["äh", "euh"] },
      });
      const heldBack = (text: string) => {
        const [options] = mockUseAudioDictationRecorder.mock.lastCall as [
          { isHesitationOnly: (text: string) => boolean },
        ];
        return options.isHesitationOnly(text);
      };
      try {
        const ui = await composer();
        i18n.loadAndActivate({ locale: "fr", messages: {} });
        const { unmount } = render(ui(true));
        expect(heldBack("Euh…")).toBe(true);
        expect(heldBack("Äh.")).toBe(true);
        unmount();
        i18n.activate(previous);
        render(ui(true));
        expect(heldBack("Euh…")).toBe(false);
        expect(heldBack("Äh.")).toBe(true);
      } finally {
        i18n.activate(previous);
      }
    });

    it("ERMAIN-1234: switched on while a card waits, it stays closed while a change asked for by voice waits for its answer", async () => {
      const toggleDictation = vi.fn();
      conversational(toggleDictation);
      mockUseAudioConversationalFeature.mockReturnValue({
        enabled: true,
        speechEnabled: true,
        voiceCommandsEnabled: false,
        maxRecordingDurationSeconds: 1200,
      });
      useSpeechPlayback.setState({ enabled: true, playing: false });
      useApprovalChanges.setState({ records: {} });
      showCard();
      const ui = await composer();
      const { rerender } = render(ui(false));
      // Audio mode left during the card and switched on again.
      fireEvent.click(screen.getByTestId("chat-input-audio-mode-start"));
      rerender(ui(true));
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
      });
      expect(toggleDictation).not.toHaveBeenCalled();

      act(() => {
        noteChangeSending({
          messageId: "message-1",
          approvalId: "call-1",
          approval: { type: "pointer" },
          heard: [],
          words: "Setz den Status auf offen",
        });
        noteChangeSent("call-1");
      });
      decideCard();
      rerender(ui(true));
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 50));
      });
      expect(toggleDictation).not.toHaveBeenCalled();

      // The answer was said: now the conversation listens.
      act(() => dropChange("call-1"));
      rerender(ui(true));
      await waitFor(() => expect(toggleDictation).toHaveBeenCalledTimes(1));
    });

    it("closes a listening microphone when a card appears", async () => {
      const toggleDictation = vi.fn();
      conversational(toggleDictation, true);
      const ui = await composer();
      const { rerender } = render(ui(true));
      expect(toggleDictation).not.toHaveBeenCalled();

      showCard();
      rerender(ui(true));
      await waitFor(() => expect(toggleDictation).toHaveBeenCalledTimes(1));
    });

    it("sends nothing it heard while a card waits", async () => {
      const onSendMessage = vi.fn();
      const requestSubmitSpy = vi.spyOn(
        HTMLFormElement.prototype,
        "requestSubmit",
      );
      conversational(vi.fn());
      mockUseChatInputHandlers.mockReturnValue({
        attachedFiles: [],
        fileError: null,
        setFileError: vi.fn(),
        handleFilesUploaded: vi.fn(),
        handleRemoveFile: vi.fn(),
        handleRemoveAllFiles: vi.fn(),
        setAttachedFiles: vi.fn(),
        createSubmitHandler:
          (
            message: string,
            _files: FileUploadItem[],
            send: (message: string) => void,
          ) =>
          (event: FormEvent) => {
            event.preventDefault();
            if (message.trim()) send(message.trim());
          },
      });
      showCard();
      const ui = await composer(onSendMessage);
      const { rerender } = render(ui(false));
      fireEvent.change(screen.getByPlaceholderText("Type a message..."), {
        target: { value: "ja" },
      });
      rerender(ui(true));
      const dictationOptions =
        mockUseAudioDictationRecorder.mock.calls.at(-1)?.[0];
      await act(async () => {
        dictationOptions.onVadAutoStop();
      });
      rerender(ui(true));
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
      });

      expect(requestSubmitSpy).not.toHaveBeenCalled();
      expect(onSendMessage).not.toHaveBeenCalled();
      requestSubmitSpy.mockRestore();
    });

    describe("listening for a spoken card", () => {
      const KEY = "message-1:stop-1";

      const withVoice = (
        toggleDictation: () => void,
        listening: boolean,
        voiceCommandsEnabled = true,
        dictationError: string | null = null,
      ) => {
        conversational(toggleDictation, listening);
        if (dictationError) {
          mockUseAudioDictationRecorder.mockReturnValue({
            isDictating: false,
            isDictationStarting: false,
            isDictationCompleting: false,
            isCapturingAudio: false,
            dictationError,
            setDictationError: vi.fn(),
            dictationBars: [2, 2, 2, 2, 2],
            toggleDictation,
          });
        }
        mockUseAudioConversationalFeature.mockReturnValue({
          enabled: true,
          speechEnabled: true,
          voiceCommandsEnabled,
          maxRecordingDurationSeconds: 1200,
        });
      };

      beforeEach(() => {
        mockHeardApprovalWords.mockReset();
        useSpeechPlayback.setState({
          enabled: true,
          cards: true,
          playing: false,
        });
        useApprovalListening.setState({
          pending: null,
          quiet: null,
          heard: null,
        });
        // The voice has said the card and is silent.
        useApprovalSpeech.setState({
          key: KEY,
          available: {
            key: KEY,
            messageId: "message-1",
            pieces: [],
            language: "en",
          },
          speaking: false,
          failed: false,
          closed: false,
        });
      });

      it("with the card's own timings, a change asked for by voice keeps the microphone closed until its answer", async () => {
        const toggleDictation = vi.fn();
        const cancelDictation = vi.fn();
        const recorder = (listening: boolean) => {
          withVoice(toggleDictation, listening);
          mockUseAudioDictationRecorder.mockReturnValue({
            isDictating: listening,
            isDictationStarting: false,
            isDictationCompleting: false,
            isCapturingAudio: listening,
            dictationError: null,
            setDictationError: vi.fn(),
            dictationBars: [2, 2, 2, 2, 2],
            toggleDictation,
            cancelDictation,
          });
        };
        useApprovalChanges.setState({ records: {} });
        recorder(false);
        showCard();
        const ui = await composer();
        const { rerender } = render(ui(false));
        fireEvent.click(screen.getByTestId("chat-input-audio-mode-start"));
        rerender(ui(true));
        // The card listens, with its own timings.
        await waitFor(() =>
          expect(toggleDictation).toHaveBeenCalledWith({
            endOfTurnSilenceMs: 1000,
            minSpeechMs: 64,
            keepHesitations: true,
            // The voice's own echo is never the card's answer.
            burstsOverVoice: false,
          }),
        );
        expect(toggleDictation).toHaveBeenCalledTimes(1);
        recorder(true);
        rerender(ui(true));

        // A change by voice: its turn ended, the card stops listening and
        // the request goes out; then the card is withdrawn.
        const options = mockUseAudioDictationRecorder.mock.calls.at(-1)?.[0];
        await act(async () => {
          options.onTranscriptChunk({
            chunkIndex: 0,
            transcript: "nimm den 22.",
          });
          options.onVadAutoStop();
        });
        recorder(false);
        act(() => {
          useApprovalListening.setState({ quiet: KEY });
          noteChangeSending({
            messageId: "message-1",
            approvalId: "call-1",
            approval: { type: "pointer" },
            heard: [],
            words: "nimm den 22.",
          });
          noteChangeSent("call-1");
          useApprovalSpeech.setState({ closed: true });
        });
        decideCard();
        rerender(ui(true));
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 50));
        });
        expect(toggleDictation).toHaveBeenCalledTimes(1);

        // The answer was said: the conversation listens, with its own timings.
        act(() => dropChange("call-1"));
        rerender(ui(true));
        await waitFor(() => expect(toggleDictation).toHaveBeenCalledTimes(2));
        expect(toggleDictation).toHaveBeenLastCalledWith();
      });

      it("opens once the voice is silent; what it hears goes to the card, never into a message", async () => {
        const onSendMessage = vi.fn();
        const requestSubmitSpy = vi.spyOn(
          HTMLFormElement.prototype,
          "requestSubmit",
        );
        const toggleDictation = vi.fn();
        withVoice(toggleDictation, false);
        showCard();
        const ui = await composer(onSendMessage);
        const { rerender } = render(ui(true));
        await waitFor(() => expect(toggleDictation).toHaveBeenCalledTimes(1));
        // A card listens for short commands: a shorter silence ends them,
        // and two detector frames of speech are enough.
        expect(toggleDictation).toHaveBeenCalledWith({
          endOfTurnSilenceMs: 1000,
          minSpeechMs: 64,
          keepHesitations: true,
          burstsOverVoice: false,
        });

        withVoice(toggleDictation, true);
        rerender(ui(true));
        const dictationOptions =
          mockUseAudioDictationRecorder.mock.calls.at(-1)?.[0];
        await act(async () => {
          dictationOptions.onTranscriptChunk({
            chunkIndex: 0,
            transcript: "ja",
          });
          dictationOptions.onVadAutoStop();
        });
        // Shown at once, before the words are understood.
        expect(useApprovalListening.getState().heard).toMatchObject({
          key: KEY,
        });
        withVoice(toggleDictation, false);
        rerender(ui(true));

        await waitFor(() =>
          expect(mockHeardApprovalWords).toHaveBeenCalledWith(
            KEY,
            "ja",
            undefined,
          ),
        );
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 20));
        });
        expect(requestSubmitSpy).not.toHaveBeenCalled();
        expect(onSendMessage).not.toHaveBeenCalled();
        rerender(ui(false));
        expect(screen.getByPlaceholderText("Type a message...")).toHaveValue(
          "",
        );
        requestSubmitSpy.mockRestore();
      });

      it("closes when the voice speaks again", async () => {
        const toggleDictation = vi.fn();
        withVoice(toggleDictation, false);
        showCard();
        const ui = await composer();
        const { rerender } = render(ui(true));
        await waitFor(() => expect(toggleDictation).toHaveBeenCalledTimes(1));
        withVoice(toggleDictation, true);
        rerender(ui(true));

        act(() => useApprovalSpeech.setState({ speaking: true }));
        rerender(ui(true));
        await waitFor(() => expect(toggleDictation).toHaveBeenCalledTimes(2));
        expect(mockHeardApprovalWords).not.toHaveBeenCalled();
      });

      it.each([
        null,
        "Dictation stopped automatically after the configured maximum duration.",
      ])(
        "review 1: after the card's recording ends (error: %s), the conversation listens again once the card is decided",
        async (error) => {
          const toggleDictation = vi.fn();
          withVoice(toggleDictation, false);
          const ui = await composer();
          const { rerender } = render(ui(false));
          // Normal listening, then a card closes the microphone.
          fireEvent.click(screen.getByTestId("chat-input-audio-mode-start"));
          rerender(ui(true));
          await waitFor(() => expect(toggleDictation).toHaveBeenCalledTimes(1));
          withVoice(toggleDictation, true);
          rerender(ui(true));
          showCard();
          rerender(ui(true));
          await waitFor(() => expect(toggleDictation).toHaveBeenCalledTimes(2));
          // The card's voice is silent: the microphone listens for the card,
          // and that recording ends, with or without an error.
          withVoice(toggleDictation, false);
          rerender(ui(true));
          await waitFor(() => expect(toggleDictation).toHaveBeenCalledTimes(3));
          withVoice(toggleDictation, true);
          rerender(ui(true));
          withVoice(toggleDictation, false, true, error);
          rerender(ui(true));
          expect(toggleDictation).toHaveBeenCalledTimes(3);

          // Decided on screen, the answer played: listening again.
          act(() => useApprovalSpeech.setState({ closed: true }));
          decideCard();
          rerender(ui(true));
          await waitFor(() => expect(toggleDictation).toHaveBeenCalledTimes(4));
        },
      );

      it("keeps the microphone closed over the card when cards are not read aloud", async () => {
        const toggleDictation = vi.fn();
        withVoice(toggleDictation, false);
        useSpeechPlayback.setState({ cards: false });
        showCard();
        const ui = await composer();
        render(ui(true));
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 20));
        });
        expect(toggleDictation).not.toHaveBeenCalled();
      });

      it("the audio-mode button drops what was said to the card and ends audio mode", async () => {
        const toggleDictation = vi.fn();
        const cancelDictation = vi.fn();
        const onAudioModeChange = vi.fn();
        withVoice(toggleDictation, false);
        showCard();
        const { i18n } = await import("@lingui/core");
        const queryClient = new QueryClient({
          defaultOptions: { queries: { retry: false } },
        });
        const ui = () => (
          <QueryClientProvider client={queryClient}>
            <I18nProvider i18n={i18n}>
              <ChatInput
                onSendMessage={vi.fn()}
                chatId={CARD_CHAT}
                controlledIsAudioMode
                onControlledIsAudioModeChange={onAudioModeChange}
              />
            </I18nProvider>
          </QueryClientProvider>
        );
        const { rerender } = render(ui());
        // The card's own listening opens.
        await waitFor(() => expect(toggleDictation).toHaveBeenCalledTimes(1));
        withVoice(toggleDictation, true);
        mockUseAudioDictationRecorder.mockReturnValue({
          isDictating: true,
          isDictationStarting: false,
          isDictationCompleting: false,
          isCapturingAudio: true,
          dictationError: null,
          setDictationError: vi.fn(),
          dictationBars: [2, 2, 2, 2, 2],
          toggleDictation,
          cancelDictation,
        });
        rerender(ui());

        fireEvent.click(screen.getByTestId("chat-input-audio-mode-stop"));
        expect(cancelDictation).toHaveBeenCalled();
        expect(toggleDictation).toHaveBeenCalledTimes(1);
        expect(onAudioModeChange).toHaveBeenCalledWith(false);
      });

      it("keeps the microphone closed over the card with voice commands off", async () => {
        const toggleDictation = vi.fn();
        withVoice(toggleDictation, false, false);
        showCard();
        const ui = await composer();
        render(ui(true));
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 20));
        });
        expect(toggleDictation).not.toHaveBeenCalled();
      });
    });

    describe("talking over the voice", () => {
      const KEY = "message-1:stop-1";

      /** Audio mode with read-back; `talkOverVoice` is the deployment's setting. */
      const withTalkOver = (
        toggleDictation: () => void,
        recorder: {
          live?: boolean;
          waiting?: boolean;
          error?: string | null;
          spokeOn?: boolean;
          speechMs?: number;
          burst?: boolean;
        } = {},
        talkOverVoice = true,
      ) => {
        conversational(toggleDictation);
        mockUseAudioConversationalFeature.mockReturnValue({
          enabled: true,
          speechEnabled: true,
          voiceCommandsEnabled: true,
          talkOverVoice,
          talkOverVoiceMinSpeechMs: 500,
          // The interface language of these tests.
          listeningWordsByLanguage: { en: ["ja", "genau", "mhm", "好的"] },
          // As the voice commands give them: folded, fillers left out.
          stopWordsByLanguage: {
            en: { stop: ["stopp", "stop", "hoer auf"], fillers: ["bitte"] },
          },
          maxRecordingDurationSeconds: 1200,
        });
        mockUseAudioDictationRecorder.mockReturnValue({
          isDictating: recorder.live ?? false,
          isDictationStarting: recorder.waiting ?? false,
          isDictationCompleting: false,
          isCapturingAudio: recorder.live ?? false,
          isListeningOverVoice: recorder.waiting ?? false,
          dictationError: recorder.error ?? null,
          setDictationError: vi.fn(),
          dictationBars: [2, 2, 2, 2, 2],
          toggleDictation,
          spokeOnAfterVoice: () => recorder.spokeOn ?? true,
          speechOverVoiceMs: () => recorder.speechMs ?? 2000,
          burstOverVoice: () => recorder.burst ?? false,
        });
      };
      const recorderOptions = () =>
        mockUseAudioDictationRecorder.mock.calls.at(-1)?.[0] as {
          voiceSpeaking: boolean;
          onSpeechOverVoice: () => void;
          onVoicePaused: (paused: boolean) => void;
          onTranscriptChunk: (chunk: {
            chunkIndex: number;
            transcript: string;
          }) => void;
          onVadAutoStop: () => void;
        };
      const pending = (isPendingResponse: boolean) =>
        mockUseChatContext.mockReturnValue({
          isPendingResponse,
          isMessagingLoading: false,
          isUploading: false,
          cancelMessage: vi.fn(),
        });
      const cardSpeaking = (speaking: boolean) =>
        act(() =>
          useApprovalSpeech.setState({
            key: KEY,
            available: {
              key: KEY,
              messageId: "message-1",
              pieces: [],
              language: "de",
            },
            speaking,
            failed: false,
            closed: false,
          }),
        );

      beforeEach(() => {
        mockHeardApprovalWords.mockReset();
        useSpeechPlayback.setState({
          enabled: true,
          playing: false,
          spokenTurn: undefined,
        });
        useApprovalListening.setState({
          pending: null,
          quiet: null,
          heard: null,
        });
        useApprovalSpeech.setState({
          key: null,
          available: null,
          speaking: false,
          failed: false,
          closed: false,
        });
      });

      it("tells the recorder the voice speaks only with the setting on", async () => {
        const ui = await composer();
        withTalkOver(vi.fn(), {}, false);
        const { rerender } = render(ui(true));
        act(() => useSpeechPlayback.setState({ playing: true }));
        rerender(ui(true));
        expect(recorderOptions().voiceSpeaking).toBe(false);

        withTalkOver(vi.fn());
        rerender(ui(true));
        expect(recorderOptions().voiceSpeaking).toBe(true);
        act(() => useSpeechPlayback.setState({ playing: false }));
        rerender(ui(true));
        expect(recorderOptions().voiceSpeaking).toBe(false);
      });

      it("counts a spoken reply that is still coming as the voice speaking, but not over a waiting card", async () => {
        const ui = await composer();
        withTalkOver(vi.fn());
        pending(true);
        const { rerender } = render(ui(true));
        expect(recorderOptions().voiceSpeaking).toBe(true);
        showCard();
        rerender(ui(true));
        expect(recorderOptions().voiceSpeaking).toBe(false);
      });

      it.each([true, false])(
        "after a spoken turn, opens the microphone while the reply is still coming only with the setting on (%s)",
        async (talkOverVoice) => {
          const onSendMessage = vi.fn();
          const toggleDictation = vi.fn();
          mockUseChatInputHandlers.mockReturnValue({
            attachedFiles: [],
            fileError: null,
            setFileError: vi.fn(),
            handleFilesUploaded: vi.fn(),
            handleRemoveFile: vi.fn(),
            handleRemoveAllFiles: vi.fn(),
            setAttachedFiles: vi.fn(),
            createSubmitHandler:
              (
                message: string,
                _files: FileUploadItem[],
                send: (message: string) => void,
                _loading: boolean,
                _disabled: boolean,
                resetMessage: () => void,
              ) =>
              (event: FormEvent) => {
                event.preventDefault();
                if (message.trim()) send(message.trim());
                resetMessage();
              },
          });
          withTalkOver(toggleDictation, {}, talkOverVoice);
          const ui = await composer(onSendMessage);
          const { rerender } = render(ui(false));
          fireEvent.change(screen.getByPlaceholderText("Type a message..."), {
            target: { value: "wie wird das Wetter?" },
          });
          rerender(ui(true));
          await act(async () => {
            recorderOptions().onVadAutoStop();
          });
          rerender(ui(true));
          await waitFor(() => expect(onSendMessage).toHaveBeenCalledTimes(1));

          // The reply streams and its voice plays.
          pending(true);
          act(() => useSpeechPlayback.setState({ playing: true }));
          rerender(ui(true));
          rerender(ui(true));
          await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 20));
          });
          expect(toggleDictation).toHaveBeenCalledTimes(talkOverVoice ? 1 : 0);
          if (talkOverVoice) expect(recorderOptions().voiceSpeaking).toBe(true);

          // The reply and its voice end: today the microphone opens only now.
          pending(false);
          act(() => useSpeechPlayback.setState({ playing: false }));
          rerender(ui(true));
          await waitFor(() => expect(toggleDictation).toHaveBeenCalledTimes(1));
        },
      );

      /** A voice that really plays, so it can be paused and go on. */
      class PlayingAudioContext {
        state = "running";
        currentTime = 1;
        destination = {};
        resume = vi.fn(async () => {});
        createBuffer(_channels: number, length: number, rate: number) {
          return {
            duration: length / rate,
            getChannelData: () => new Float32Array(length),
          };
        }
        createGain() {
          return {
            context: this,
            gain: {
              value: 1,
              setValueAtTime: vi.fn(),
              linearRampToValueAtTime: vi.fn(),
              cancelScheduledValues: vi.fn(),
            },
            connect: vi.fn(),
          };
        }
        createBufferSource() {
          return {
            connect: vi.fn(),
            disconnect: vi.fn(),
            stop: vi.fn(),
            start: vi.fn(),
            buffer: null,
            onended: null,
          };
        }
      }

      /**
       * Audio mode is on and listening, then a reply streams and its voice
       * plays; the microphone waits over it, and the user talks over it.
       */
      const talkedOverReply = async (
        toggleDictation: () => void,
        onSendMessage = vi.fn(),
        { confirmed = true } = {},
      ) => {
        vi.stubGlobal("AudioContext", PlayingAudioContext);
        const ui = await composer(onSendMessage);
        withTalkOver(toggleDictation);
        const view = render(ui(false));
        fireEvent.click(screen.getByTestId("chat-input-audio-mode-start"));
        view.rerender(ui(true));
        await waitFor(() => expect(toggleDictation).toHaveBeenCalledTimes(1));
        await act(async () => {
          await unlockSpeechPlayback();
        });
        // The voice keeps one context for the whole file; make it play.
        const playable = new PlayingAudioContext();
        Object.assign(playbackContext() as object, {
          state: "running",
          currentTime: 1,
          destination: {},
          createBuffer: playable.createBuffer.bind(playable),
          createGain: playable.createGain.bind(playable),
          createBufferSource: playable.createBufferSource.bind(playable),
        });
        pending(true);
        act(() => {
          beginSpeechResponse("stream-1");
          playSpeechChunk(
            "m1",
            0,
            "AQIDBA==",
            24000,
            "stream-1",
            "Ich habe drei offene Angebote für Müller gefunden.",
          );
        });
        // The chunk leaves the start buffer and plays (30 ms ahead, two
        // samples long); it is talked over while it does.
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 400));
        });
        Object.assign(playbackContext() as object, { currentTime: 1.03004 });
        withTalkOver(toggleDictation, { waiting: true });
        view.rerender(ui(true));
        expect(recorderOptions().voiceSpeaking).toBe(true);
        act(() => recorderOptions().onVoicePaused(true));
        if (!confirmed) return { ui, ...view };
        act(() => recorderOptions().onSpeechOverVoice());
        expect(useSpeechPlayback.getState()).toMatchObject({
          playing: false,
          paused: true,
        });
        withTalkOver(toggleDictation, { live: true });
        view.rerender(ui(true));
        return { ui, ...view };
      };

      it("review 2: a false alarm over a reply lets the voice go on and keeps listening", async () => {
        const toggleDictation = vi.fn();
        const { ui, rerender } = await talkedOverReply(toggleDictation);
        try {
          // The turn ends with no words: a cough, a colleague, an echo.
          await act(async () => {
            recorderOptions().onVadAutoStop();
          });
          withTalkOver(toggleDictation);
          rerender(ui(true));

          expect(useSpeechPlayback.getState()).toMatchObject({
            playing: true,
            paused: false,
          });
          // The microphone waits over the voice again.
          await waitFor(() => expect(toggleDictation).toHaveBeenCalledTimes(2));
          expect(recorderOptions().voiceSpeaking).toBe(true);
        } finally {
          vi.unstubAllGlobals();
        }
      });

      it("review 1: words over a reply that then stops on a card are shown, not sent, and listening goes on after the decision", async () => {
        const onSendMessage = vi.fn();
        const toggleDictation = vi.fn();
        useToastStore.setState({ toasts: [] });
        const { ui, rerender } = await talkedOverReply(
          toggleDictation,
          onSendMessage,
        );
        try {
          await act(async () => {
            recorderOptions().onTranscriptChunk({
              chunkIndex: 0,
              transcript: "Moment, lieber morgen",
            });
            recorderOptions().onVadAutoStop();
          });
          withTalkOver(toggleDictation);
          rerender(ui(true));
          // Words are a turn: the rest of the reply is not said.
          expect(useSpeechPlayback.getState()).toMatchObject({
            playing: false,
            paused: false,
          });

          // The reply ends on a card before the words could be sent.
          showCard();
          pending(false);
          rerender(ui(true));
          await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 20));
          });

          expect(onSendMessage).not.toHaveBeenCalled();
          expect(useToastStore.getState().toasts).toEqual([
            expect.objectContaining({
              title: "Not sent: a confirmation is waiting",
              description: "“Moment, lieber morgen”",
            }),
          ]);
          expect(toggleDictation).toHaveBeenCalledTimes(1);

          decideCard();
          rerender(ui(true));
          await waitFor(() => expect(toggleDictation).toHaveBeenCalledTimes(2));
          rerender(ui(false));
          expect(screen.getByPlaceholderText("Type a message...")).toHaveValue(
            "",
          );
        } finally {
          vi.unstubAllGlobals();
        }
      });

      /** Submits what the composer holds, as the real handlers do. */
      const sendingHandlers = () =>
        mockUseChatInputHandlers.mockReturnValue({
          attachedFiles: [],
          fileError: null,
          setFileError: vi.fn(),
          handleFilesUploaded: vi.fn(),
          handleRemoveFile: vi.fn(),
          handleRemoveAllFiles: vi.fn(),
          setAttachedFiles: vi.fn(),
          createSubmitHandler:
            (
              message: string,
              _files: FileUploadItem[],
              send: (message: string) => void,
              _loading: boolean,
              _disabled: boolean,
              resetMessage: () => void,
            ) =>
            (event: FormEvent) => {
              event.preventDefault();
              if (message.trim()) send(message.trim());
              resetMessage();
            },
        });
      const pendingWithStop = (
        isPendingResponse: boolean,
        cancel: () => void,
      ) =>
        mockUseChatContext.mockReturnValue({
          isPendingResponse,
          isMessagingLoading: false,
          isUploading: false,
          cancelMessage: cancel,
        });
      /** The turn over the voice ends with `transcript`. */
      const endTurn = async (
        transcript: string,
        toggleDictation: () => void,
        rerender: (ui: ReactElement) => void,
        ui: (isAudioMode: boolean) => ReactElement,
        recorder: {
          spokeOn?: boolean;
          speechMs?: number;
          burst?: boolean;
        } = {},
      ) => {
        await act(async () => {
          recorderOptions().onTranscriptChunk({ chunkIndex: 0, transcript });
          recorderOptions().onVadAutoStop();
        });
        withTalkOver(toggleDictation, recorder);
        rerender(ui(true));
      };

      it("words over a reply still coming stop it and are sent at once", async () => {
        sendingHandlers();
        const onSendMessage = vi.fn();
        const toggleDictation = vi.fn();
        const cancel = vi.fn();
        const { ui, rerender } = await talkedOverReply(
          toggleDictation,
          onSendMessage,
        );
        try {
          pendingWithStop(true, cancel);
          await endTurn(
            "Zeig mir lieber die Angebote von Schmidt",
            toggleDictation,
            rerender,
            ui,
          );
          expect(useSpeechPlayback.getState()).toMatchObject({
            playing: false,
            paused: false,
          });
          await waitFor(() => expect(cancel).toHaveBeenCalledTimes(1));
          expect(onSendMessage).not.toHaveBeenCalled();

          // The reply has stopped: the words go out, once.
          pendingWithStop(false, cancel);
          rerender(ui(true));
          await waitFor(() => expect(onSendMessage).toHaveBeenCalledTimes(1));
          expect(onSendMessage.mock.calls[0][0]).toBe(
            "Zeig mir lieber die Angebote von Schmidt",
          );
          rerender(ui(true));
          expect(onSendMessage).toHaveBeenCalledTimes(1);
          expect(cancel).toHaveBeenCalledTimes(1);
        } finally {
          vi.unstubAllGlobals();
        }
      });

      it.each([
        [
          "one of its tool calls runs",
          () => noteToolCall("stream-1", "call-1", "in_progress"),
        ],
        [
          "an approved action has not reported back",
          () => noteApprovedAction("stream-1"),
        ],
      ])(
        "words over a reply while %s stop its voice but not the reply; they go out once it is complete (review 3)",
        async (_, running) => {
          sendingHandlers();
          const onSendMessage = vi.fn();
          const toggleDictation = vi.fn();
          const cancel = vi.fn();
          const { ui, rerender } = await talkedOverReply(
            toggleDictation,
            onSendMessage,
          );
          try {
            act(running);
            pendingWithStop(true, cancel);
            await endTurn("Danke", toggleDictation, rerender, ui);
            expect(useSpeechPlayback.getState()).toMatchObject({
              playing: false,
              paused: false,
            });
            await act(async () => {
              await new Promise((resolve) => setTimeout(resolve, 20));
            });
            expect(cancel).not.toHaveBeenCalled();
            expect(onSendMessage).not.toHaveBeenCalled();

            pendingWithStop(false, cancel);
            rerender(ui(true));
            await waitFor(() => expect(onSendMessage).toHaveBeenCalledTimes(1));
            expect(onSendMessage.mock.calls[0][0]).toBe("Danke");
            expect(cancel).not.toHaveBeenCalled();
          } finally {
            vi.unstubAllGlobals();
          }
        },
      );

      it("words once the action has reported back stop the reply and go out (review 3)", async () => {
        sendingHandlers();
        const onSendMessage = vi.fn();
        const toggleDictation = vi.fn();
        const cancel = vi.fn();
        const { ui, rerender } = await talkedOverReply(
          toggleDictation,
          onSendMessage,
        );
        try {
          act(() => {
            noteToolCall("stream-1", "call-1", "in_progress");
            noteToolCall("stream-1", "call-1", "success");
          });
          pendingWithStop(true, cancel);
          await endTurn(
            "Zeig mir lieber die Kosten",
            toggleDictation,
            rerender,
            ui,
          );
          await waitFor(() => expect(cancel).toHaveBeenCalledTimes(1));
        } finally {
          vi.unstubAllGlobals();
        }
      });

      it("words that only repeat the voice are its echo: dropped, and the voice goes on", async () => {
        sendingHandlers();
        const onSendMessage = vi.fn();
        const toggleDictation = vi.fn();
        const cancel = vi.fn();
        const { ui, rerender } = await talkedOverReply(
          toggleDictation,
          onSendMessage,
        );
        try {
          pendingWithStop(true, cancel);
          await endTurn("drei offene Angebote", toggleDictation, rerender, ui, {
            spokeOn: false,
          });
          expect(useSpeechPlayback.getState()).toMatchObject({
            playing: true,
            paused: false,
          });
          await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 20));
          });
          expect(cancel).not.toHaveBeenCalled();
          expect(onSendMessage).not.toHaveBeenCalled();
          rerender(ui(false));
          expect(screen.getByPlaceholderText("Type a message...")).toHaveValue(
            "",
          );
        } finally {
          vi.unstubAllGlobals();
        }
      });

      it("a word too short to confirm that only says stop stops the reply, as said over it", async () => {
        sendingHandlers();
        const onSendMessage = vi.fn();
        const toggleDictation = vi.fn();
        const cancel = vi.fn();
        const { ui, rerender } = await talkedOverReply(
          toggleDictation,
          onSendMessage,
        );
        try {
          pendingWithStop(true, cancel);
          await endTurn("Stopp!", toggleDictation, rerender, ui, {
            spokeOn: false,
            speechMs: 190,
            burst: true,
          });
          expect(useSpeechPlayback.getState()).toMatchObject({
            playing: false,
          });
          await waitFor(() => expect(cancel).toHaveBeenCalledTimes(1));
        } finally {
          vi.unstubAllGlobals();
        }
      });

      it.each(["Fertigungsstraße", "Berlin"])(
        "a word too short to confirm that says anything else (%j) is no turn: the voice goes on",
        async (said) => {
          sendingHandlers();
          const onSendMessage = vi.fn();
          const toggleDictation = vi.fn();
          const cancel = vi.fn();
          const { ui, rerender } = await talkedOverReply(
            toggleDictation,
            onSendMessage,
          );
          try {
            pendingWithStop(true, cancel);
            await endTurn(said, toggleDictation, rerender, ui, {
              spokeOn: false,
              speechMs: 190,
              burst: true,
            });
            expect(useSpeechPlayback.getState()).toMatchObject({
              playing: true,
              paused: false,
            });
            await act(async () => {
              await new Promise((resolve) => setTimeout(resolve, 20));
            });
            expect(cancel).not.toHaveBeenCalled();
            expect(onSendMessage).not.toHaveBeenCalled();
          } finally {
            vi.unstubAllGlobals();
          }
        },
      );

      it("the voice falls silent at once for speech not confirmed yet, still speaking, and goes on when it was only a sound", async () => {
        const toggleDictation = vi.fn();
        const { ui, rerender } = await talkedOverReply(
          toggleDictation,
          vi.fn(),
          { confirmed: false },
        );
        try {
          expect(useSpeechPlayback.getState()).toMatchObject({
            playing: true,
            paused: false,
          });
          rerender(ui(true));
          expect(recorderOptions().voiceSpeaking).toBe(true);

          act(() => recorderOptions().onVoicePaused(false));
          expect(useSpeechPlayback.getState()).toMatchObject({
            playing: true,
            paused: false,
          });
          expect(toggleDictation).toHaveBeenCalledTimes(1);
        } finally {
          vi.unstubAllGlobals();
        }
      });

      it.each([
        ["Ja, genau.", 600],
        ["Mhm.", 300],
        ["好的", 500],
      ])(
        "a word or two said briefly over the voice (%j in %i ms) is no message: the voice goes on",
        async (transcript, speechMs) => {
          sendingHandlers();
          const onSendMessage = vi.fn();
          const toggleDictation = vi.fn();
          const cancel = vi.fn();
          const { ui, rerender } = await talkedOverReply(
            toggleDictation,
            onSendMessage,
          );
          try {
            pendingWithStop(true, cancel);
            await endTurn(transcript, toggleDictation, rerender, ui, {
              speechMs,
            });
            expect(useSpeechPlayback.getState()).toMatchObject({
              playing: true,
              paused: false,
            });
            await act(async () => {
              await new Promise((resolve) => setTimeout(resolve, 20));
            });
            expect(cancel).not.toHaveBeenCalled();
            expect(onSendMessage).not.toHaveBeenCalled();
            rerender(ui(false));
            expect(
              screen.getByPlaceholderText("Type a message..."),
            ).toHaveValue("");
          } finally {
            vi.unstubAllGlobals();
          }
        },
      );

      it.each([
        ["Ja, mach das.", 600],
        // The deployment's 500 ms for a turn, and 700 ms more.
        ["Nein.", 1232],
        ["Warum?", 400],
        ["Stopp.", 400],
        ["Nein.", 400],
      ])(
        "words over the voice that are three or more, said at length, a question, or not only listening words (%j in %i ms), are the next message",
        async (transcript, speechMs) => {
          sendingHandlers();
          const toggleDictation = vi.fn();
          const cancel = vi.fn();
          const { ui, rerender } = await talkedOverReply(toggleDictation);
          try {
            pendingWithStop(true, cancel);
            await endTurn(transcript, toggleDictation, rerender, ui, {
              speechMs,
            });
            expect(useSpeechPlayback.getState()).toMatchObject({
              playing: false,
              paused: false,
            });
            await waitFor(() => expect(cancel).toHaveBeenCalledTimes(1));
          } finally {
            vi.unstubAllGlobals();
          }
        },
      );

      it("shows the open microphone while it waits over the voice, not a spinner", async () => {
        const ui = await composer();
        withTalkOver(vi.fn(), { waiting: true });
        pending(true);
        render(ui(true));
        expect(
          screen.getByTestId(
            "chat-input-audio-mode-pending-recording-waveform",
          ),
        ).toBeInTheDocument();
      });

      it("keeps the microphone closed over a card's voice; the card listens once it is quiet", async () => {
        const toggleDictation = vi.fn();
        withTalkOver(toggleDictation);
        cardSpeaking(true);
        showCard();
        const ui = await composer();
        const { rerender } = render(ui(true));
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 20));
        });
        expect(toggleDictation).not.toHaveBeenCalled();

        cardSpeaking(false);
        rerender(ui(true));
        await waitFor(() => expect(toggleDictation).toHaveBeenCalledTimes(1));
      });

      it("with the setting off, a card's voice keeps the microphone closed (as today)", async () => {
        const toggleDictation = vi.fn();
        withTalkOver(toggleDictation, {}, false);
        cardSpeaking(true);
        showCard();
        const ui = await composer();
        render(ui(true));
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 20));
        });
        expect(toggleDictation).not.toHaveBeenCalled();
        expect(recorderOptions().voiceSpeaking).toBe(false);
      });

      it.each([
        null,
        "Dictation stopped automatically after the configured maximum duration.",
      ])(
        "review 1: a card recording that ends (error: %s) keeps the conversation's restart",
        async (error) => {
          const toggleDictation = vi.fn();
          withTalkOver(toggleDictation);
          const ui = await composer();
          const { rerender } = render(ui(false));
          fireEvent.click(screen.getByTestId("chat-input-audio-mode-start"));
          rerender(ui(true));
          await waitFor(() => expect(toggleDictation).toHaveBeenCalledTimes(1));
          withTalkOver(toggleDictation, { live: true });
          rerender(ui(true));
          // A card appears and closes the conversation's microphone.
          cardSpeaking(true);
          showCard();
          rerender(ui(true));
          await waitFor(() => expect(toggleDictation).toHaveBeenCalledTimes(2));
          withTalkOver(toggleDictation);
          rerender(ui(true));
          // The card's listening waits for its voice, then opens and ends.
          await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 20));
          });
          expect(toggleDictation).toHaveBeenCalledTimes(2);
          cardSpeaking(false);
          rerender(ui(true));
          await waitFor(() => expect(toggleDictation).toHaveBeenCalledTimes(3));
          withTalkOver(toggleDictation, { waiting: true });
          rerender(ui(true));
          withTalkOver(toggleDictation, { error });
          rerender(ui(true));

          act(() =>
            useApprovalSpeech.setState({ closed: true, speaking: false }),
          );
          decideCard();
          rerender(ui(true));
          await waitFor(() => expect(toggleDictation).toHaveBeenCalledTimes(4));
        },
      );
    });
  });
});
