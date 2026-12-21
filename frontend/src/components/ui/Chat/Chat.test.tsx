import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type Mock,
} from "vitest";

import { useToastStore } from "@/components/ui/Toast/toastStore";
import { componentRegistry } from "@/config/componentRegistry";
import { useGenerationStatusStore } from "@/hooks/chat/store/generationStatusStore";
import { useRecentChats } from "@/lib/generated/v1betaApi/v1betaApiComponents";
import { markSystemGlass } from "@/lib/shellSystemGlass";
import { messages as enMessages } from "@/locales/en/messages.json";
import { installHostShell, removeHostShell } from "@/test/hostShellStub";

import { Chat } from "./Chat";
import AssistantsPageStructure from "../Assistant/AssistantsPageStructure";
import { DefaultMessageControls } from "../Message/DefaultMessageControls";
import { useMessageEdit } from "../MessageList/MessageEditContext";
import SearchPageStructure from "../Search/SearchPageStructure";

import type { ChatHistorySidebarProps } from "./ChatHistorySidebar";
import type { ChatTopLeftAccessoryProps } from "./ChatTopLeftAccessory";
import type {
  ChatDetail,
  ChatModel,
  RecentChat,
} from "@/lib/generated/v1betaApi/v1betaApiSchemas";
import type { MessageControlsContext } from "@/types/message-controls";
import type { Messages } from "@lingui/core";
import type { ReactNode } from "react";

const chatLists = vi.hoisted(() => ({
  chats: [] as RecentChat[],
  pinnedChats: [] as RecentChat[],
}));

// The surface under test is Chat's own composition — which chrome mounts
// where — so heavyweight children are stubs while the delegated-runs bar
// and message controls stay real.
vi.mock("./ChatHistorySidebar", () => ({
  ChatHistorySidebar: ({
    sessions,
    pinnedSessions = [],
    onSessionEditTitle,
    onSessionArchive,
    onSessionPin,
  }: ChatHistorySidebarProps) => (
    <div data-testid="sidebar-stub">
      {[...sessions, ...pinnedSessions].map((session) => (
        <div key={session.id}>
          <button onClick={() => onSessionEditTitle?.(session.id)}>
            Rename {session.id}
          </button>
          <button onClick={() => onSessionArchive(session.id)}>
            Archive {session.id}
          </button>
          <button onClick={() => onSessionPin?.(session.id, !session.isPinned)}>
            Pin {session.id}
          </button>
        </div>
      ))}
    </div>
  ),
}));
// Mutable so a test can rerender the same tree under a different chat
// state or layout mode without swapping the mocks.
const testState = vi.hoisted(
  (): {
    chatContext: Record<string, unknown>;
    chatDetail: ChatDetail | undefined;
    selectedModel?: ChatModel;
    chatSharingEnabled: boolean;
    emptyStateLayout: "bottom" | "centered";
    showUsageAdvisory: boolean;
    // Chat reads `isOpen` as its collapsed flag, so `true` means collapsed.
    sidebar: { isOpen: boolean; collapsedMode: "slim" | "hidden" };
    /** What `useFacets` answers; undefined while the tools load. */
    facetsData: { facets: unknown[] } | undefined;
    /** The intrinsic actions Chat hands to `useStandardMessageActions`. */
    messageActions?: { handleRegenerate: (messageId: string) => void };
  } => ({
    facetsData: { facets: [] },
    chatContext: {},
    chatDetail: undefined,
    chatSharingEnabled: true,
    emptyStateLayout: "bottom",
    showUsageAdvisory: true,
    sidebar: { isOpen: false, collapsedMode: "hidden" },
  }),
);

// An uncontrolled textarea: its draft survives only if Chat keeps the node
// mounted, which is what the continuity tests check.
vi.mock("./ChatInput", () => ({
  ChatInput: (props: {
    disabled?: boolean;
    initialSelectedFacetIds?: string[];
    renderUsageAdvisory?: boolean;
    liftsWithKeyboard?: boolean;
  }) => (
    <textarea
      data-testid="chat-input-stub"
      data-lifts={String(Boolean(props.liftsWithKeyboard))}
      data-disabled={String(Boolean(props.disabled))}
      data-facets={JSON.stringify(props.initialSelectedFacetIds)}
      data-render-advisory={String(props.renderUsageAdvisory ?? true)}
    />
  ),
}));
vi.mock("../MessageList/MessageList", () => ({
  MessageList: ({
    className,
    controlsContext,
  }: {
    className?: string;
    controlsContext: MessageControlsContext;
  }) => (
    <div data-testid="message-list-stub" className={className}>
      <MessageEditProbe />
      {[true, false].map((isUser) => (
        <DefaultMessageControls
          key={String(isUser)}
          messageId={isUser ? "user-1" : "assistant-1"}
          context={controlsContext}
          onAction={vi.fn(async () => true)}
          isUserMessage={isUser}
        />
      ))}
    </div>
  ),
}));
// What an open editor's Submit reads and calls, from the row's context.
const MessageEditProbe = () => {
  const messageEdit = useMessageEdit();
  return (
    <button
      type="button"
      data-testid="edit-submit-stub"
      data-send-waiting={String(messageEdit?.isSendWaiting === true)}
      onClick={() => messageEdit?.submitEdit("user-1", "Edited", [])}
    />
  );
};
vi.mock("./ChatMessage", () => ({ ChatMessage: () => null }));
vi.mock("./ChatShareDialog", () => ({
  ChatShareDialog: ({
    isOpen,
    chatId,
  }: {
    isOpen: boolean;
    chatId: string | null;
  }) =>
    isOpen ? (
      <div data-testid="share-dialog-stub" data-chat-id={chatId ?? undefined} />
    ) : null,
}));
vi.mock("../Feedback/FeedbackCommentDialog", () => ({
  FeedbackCommentDialog: () => null,
}));
vi.mock("../Feedback/FeedbackViewDialog", () => ({
  FeedbackViewDialog: () => null,
}));
vi.mock("@/components/ui/Modal/FilePreviewModal", () => ({
  FilePreviewModal: () => null,
}));

vi.mock("@/providers/ChatProvider", async () =>
  (await import("@/test/chatProviderMock")).createChatProviderMock(() => ({
    ...baseChatContext,
    chats: chatLists.chats,
    pinnedChats: chatLists.pinnedChats,
    ...testState.chatContext,
  })),
);

const baseChatContext = {
  sendMessage: vi.fn(),
  editMessage: vi.fn(),
  regenerateMessage: vi.fn(),
  isMessagingLoading: false,
  isPendingResponse: false,
  currentChatId: "origin-1",
  navigateToChat: vi.fn(),
  archiveChat: vi.fn(),
  updateChatTitle: vi.fn(),
  pinChat: vi.fn(),
  createNewChat: vi.fn(),
  isHistoryLoading: false,
  historyError: null,
  refetchHistory: vi.fn(),
  fetchNextHistoryPage: vi.fn(),
  hasNextHistoryPage: false,
  isFetchingNextHistoryPage: false,
  currentChatLastModel: null,
};

vi.mock("@/hooks/chat", () => ({
  useActiveModelSelection: () => ({
    availableModels: testState.selectedModel ? [testState.selectedModel] : [],
    selectedModel: testState.selectedModel ?? null,
    setSelectedModel: vi.fn(),
    isSelectionReady: true,
  }),
  useChatActions: () => ({
    handleSendMessage: vi.fn().mockResolvedValue(undefined),
    handleMessageAction: vi.fn(),
  }),
  useModelSwitches: () => ({}),
  useStandardMessageActions: (actions: {
    handleRegenerate: (messageId: string) => void;
  }) => {
    testState.messageActions = actions;
    return vi.fn();
  },
}));

vi.mock("@/hooks/chat/useMessageFeedback", () => ({
  useMessageFeedback: () => ({
    feedbackDialogState: { isOpen: false },
    feedbackViewDialogState: { isOpen: false, feedback: null, error: null },
    feedbackConfig: {},
    handleFeedbackSubmit: vi.fn(),
    handleFeedbackViewDialogRemove: vi.fn(),
    closeFeedbackDialog: vi.fn(),
    closeFeedbackViewDialog: vi.fn(),
    handleFeedbackDialogSubmit: vi.fn(),
    openFeedbackDialog: vi.fn(),
    openFeedbackViewDialog: vi.fn(),
    switchToEditMode: vi.fn(),
    canEditFeedback: () => false,
  }),
}));

const dropzoneCalls = vi.hoisted(() => [] as { disabled?: boolean }[]);
vi.mock("@/hooks/files/useConversationDropzone", () => ({
  useConversationDropzone: (options: { disabled?: boolean }) => {
    dropzoneCalls.push(options);
    return {
      getRootProps: () => ({}),
      getInputProps: () => ({}),
      isDragActive: false,
      isDragAccept: false,
    };
  },
}));

const uploadState = vi.hoisted(() => ({ isUploading: false }));
vi.mock("@/hooks/files/useFileUploadWithTokenCheck", () => ({
  useFileUploadWithTokenCheck: () => ({
    uploadFiles: vi.fn(),
    uploadError: null,
    isUploading: uploadState.isUploading,
  }),
}));

vi.mock("@/hooks/ui", () => ({
  useSidebar: () => ({ ...testState.sidebar, toggle: vi.fn() }),
  useIsNarrowScreen: () => false,
  useFilePreviewModal: () => ({
    isPreviewModalOpen: false,
    fileToPreview: null,
    relatedFiles: [],
    openPreviewModal: vi.fn(),
    closePreviewModal: vi.fn(),
  }),
}));

vi.mock("@/hooks/useChatShareLink", () => ({
  useChatShareLink: () => ({ shareLink: null }),
}));

vi.mock("@/hooks/useProfile", () => ({
  useProfile: () => ({ profile: undefined }),
}));

vi.mock("@/providers/FeatureConfigProvider", () => ({
  useMessageActionsFeature: () => ({
    editingEnabled: true,
    regenerationEnabled: true,
  }),
  useChatInputFeature: () => ({
    emptyStateLayout: testState.emptyStateLayout,
    showUsageAdvisory: testState.showUsageAdvisory,
    maxFiles: 5,
  }),
  useChatSharingFeature: () => ({ enabled: testState.chatSharingEnabled }),
  usePinnedChatsFeature: () => ({ enabled: true, maxItems: 5 }),
  useSidebarFeature: () => ({ chatHistoryShowMetadata: false }),
  useAssistantsFeature: () => ({ enabled: true, delegationEnabled: true }),
  useUploadFeature: () => ({
    enabled: true,
    maxSizeBytes: 50 * 1024 * 1024,
    maxSizeFormatted: "50 MB",
  }),
}));

vi.mock("@/lib/generated/v1betaApi/v1betaApiComponents", () => ({
  chatMessagesQuery: vi.fn(() => ({ queryKey: ["chatMessages"] })),
  useRecentChats: vi.fn(() => ({ data: undefined, isLoading: false })),
  useChatDetail: vi.fn(() => ({ data: testState.chatDetail })),
  useFacets: vi.fn(() => ({ data: testState.facetsData })),
  useUpdateChat: vi.fn(() => ({ mutateAsync: vi.fn() })),
  chatDetailQuery: vi.fn(() => ({ queryKey: ["chatDetail"] })),
}));

const chatDetail = (overrides: Partial<ChatDetail> = {}): ChatDetail => ({
  id: "origin-1",
  created_via: "web",
  title_resolved: "Origin",
  is_pinned: false,
  can_edit: true,
  mcp_write_tools_enabled: true,
  disabled_mcp_server_ids: [],
  disabled_mcp_tools: [],
  ...overrides,
});

const backgroundRun = (id: string) =>
  ({
    id,
    title_resolved: id,
    created_via: "web",
    can_edit: false,
    file_uploads: [],
    is_pinned: false,
    mcp_write_tools_enabled: true,
    disabled_mcp_server_ids: [],
    disabled_mcp_tools: [],
    last_message_at: "2026-08-19T12:00:00.000Z",
    assistant_id: "assistant-1",
    assistant_name: "Research Assistant",
    provenance_kind: "delegation",
    provenance_run_mode: "background",
    origin_chat_id: "origin-1",
    // This row IS the delegated run, not an origin awaiting one.
    delegated_runs_in_flight: false,
  }) as RecentChat;

const mockRuns = (chats: RecentChat[]) => {
  (useRecentChats as Mock).mockReturnValue({
    data: {
      chats,
      stats: {
        current_offset: 0,
        has_more: false,
        returned_count: chats.length,
        total_count: chats.length,
      },
    },
    isLoading: false,
  });
};

const chatTree = (props: Partial<Parameters<typeof Chat>[0]> = {}) => (
  <I18nProvider i18n={i18n}>
    <MemoryRouter>
      <Chat messages={{}} messageOrder={[]} controlsContext={{}} {...props} />
    </MemoryRouter>
  </I18nProvider>
);

const renderChat = (props: Partial<Parameters<typeof Chat>[0]> = {}) => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const result = render(
    <QueryClientProvider client={queryClient}>
      {chatTree(props)}
    </QueryClientProvider>,
  );
  return {
    ...result,
    rerenderChat: (nextProps: Partial<Parameters<typeof Chat>[0]> = {}) => {
      result.rerender(
        <QueryClientProvider client={queryClient}>
          {chatTree(nextProps)}
        </QueryClientProvider>,
      );
    },
  };
};

const welcome = <div data-testid="welcome-stub">Welcome</div>;
const supplementary = <div data-testid="below-stub">More</div>;
const firstMessage = {
  messages: {
    "user-1": {
      id: "user-1",
      content: [],
      role: "user" as const,
      sender: "user" as const,
      authorId: "user-1",
      createdAt: "2026-08-25T12:00:00.000Z",
      status: "complete" as const,
    },
  },
  messageOrder: ["user-1"],
};
const layoutModes = ["centered", "bottom"] as const;

describe("Chat surface composition", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    chatLists.chats = [];
    chatLists.pinnedChats = [];
    testState.chatContext = {};
    testState.chatDetail = undefined;
    testState.chatSharingEnabled = true;
    testState.emptyStateLayout = "bottom";
    testState.showUsageAdvisory = true;
    testState.sidebar = { isOpen: false, collapsedMode: "hidden" };
    testState.facetsData = { facets: [] };
    testState.messageActions = undefined;
    useGenerationStatusStore.getState().reset();
    (useRecentChats as Mock).mockReturnValue({
      data: undefined,
      isLoading: false,
    });
    i18n.load("en", enMessages as unknown as Messages);
    i18n.activate("en");
  });

  it.each(
    [
      {
        name: "chat",
        renderPage: () => (
          <Chat messages={{}} messageOrder={[]} controlsContext={{}} />
        ),
      },
      {
        name: "search",
        renderPage: () => <SearchPageStructure>{null}</SearchPageStructure>,
      },
      {
        name: "assistants",
        renderPage: () => (
          <AssistantsPageStructure>{null}</AssistantsPageStructure>
        ),
      },
    ].flatMap((page) =>
      [false, true].map((isPinned) => ({ ...page, isPinned })),
    ),
  )(
    "opens and saves the sidebar rename dialog on $name (pinned: $isPinned)",
    async ({ renderPage, isPinned }) => {
      const chat = {
        ...backgroundRun("rename-target"),
        can_edit: true,
        is_pinned: isPinned,
        title_by_summary: "Generated title",
        title_by_user_provided: "Original custom title",
      };
      chatLists[isPinned ? "pinnedChats" : "chats"] = [chat];

      render(
        <QueryClientProvider client={new QueryClient()}>
          <I18nProvider i18n={i18n}>
            <MemoryRouter>{renderPage()}</MemoryRouter>
          </I18nProvider>
        </QueryClientProvider>,
      );

      fireEvent.click(
        screen.getByRole("button", { name: "Rename rename-target" }),
      );
      expect(
        screen.getByRole("dialog", { name: "Rename chat" }),
      ).toBeInTheDocument();
      expect(screen.getByLabelText("Generated title")).toHaveValue(
        "Generated title",
      );
      expect(screen.getByLabelText("Custom title")).toHaveValue(
        "Original custom title",
      );

      fireEvent.change(screen.getByLabelText("Custom title"), {
        target: { value: "Renamed chat" },
      });
      fireEvent.click(screen.getByRole("button", { name: "Rename" }));
      await waitFor(() => {
        expect(baseChatContext.updateChatTitle).toHaveBeenCalledWith(
          "rename-target",
          "Renamed chat",
        );
        expect(
          screen.queryByRole("dialog", { name: "Rename chat" }),
        ).not.toBeInTheDocument();
      });
    },
  );

  const sidebarPages = [
    {
      name: "chat",
      renderPage: () => (
        <Chat messages={{}} messageOrder={[]} controlsContext={{}} />
      ),
    },
    {
      name: "search",
      renderPage: () => <SearchPageStructure>{null}</SearchPageStructure>,
    },
    {
      name: "assistants",
      renderPage: () => (
        <AssistantsPageStructure>{null}</AssistantsPageStructure>
      ),
    },
  ];

  const renderSidebarPage = (renderPage: () => ReactNode) =>
    render(
      <QueryClientProvider client={new QueryClient()}>
        <I18nProvider i18n={i18n}>
          <MemoryRouter>{renderPage()}</MemoryRouter>
        </I18nProvider>
      </QueryClientProvider>,
    );

  const errorToastTitles = () =>
    useToastStore
      .getState()
      .toasts.filter((toast) => toast.variant === "error")
      .map((toast) => toast.title);

  it.each(sidebarPages)(
    "keeps the rename dialog open with one failure toast across retries on $name",
    async ({ renderPage }) => {
      useToastStore.getState().clear();
      const updateChatTitle = vi.fn().mockRejectedValue(new Error("nope"));
      testState.chatContext = { updateChatTitle };
      chatLists.chats = [{ ...backgroundRun("rename-target"), can_edit: true }];
      renderSidebarPage(renderPage);

      fireEvent.click(
        screen.getByRole("button", { name: "Rename rename-target" }),
      );
      fireEvent.change(screen.getByLabelText("Custom title"), {
        target: { value: "Renamed chat" },
      });
      for (const attempt of [1, 2]) {
        fireEvent.click(screen.getByRole("button", { name: "Rename" }));
        await waitFor(() =>
          expect(updateChatTitle).toHaveBeenCalledTimes(attempt),
        );
        await waitFor(() =>
          expect(screen.getByRole("button", { name: "Rename" })).toBeEnabled(),
        );
      }

      expect(
        screen.getByRole("dialog", { name: "Rename chat" }),
      ).toBeInTheDocument();
      expect(screen.getByLabelText("Custom title")).toHaveValue("Renamed chat");
      expect(errorToastTitles()).toEqual(["Couldn't rename the chat"]);

      updateChatTitle.mockResolvedValue(undefined);
      fireEvent.click(screen.getByRole("button", { name: "Rename" }));

      await waitFor(() =>
        expect(
          screen.queryByRole("dialog", { name: "Rename chat" }),
        ).not.toBeInTheDocument(),
      );
      expect(errorToastTitles()).toEqual([]);
    },
  );

  it.each(sidebarPages)(
    "toasts a failed archive and a failed pin on $name",
    async ({ renderPage }) => {
      useToastStore.getState().clear();
      testState.chatContext = {
        archiveChat: vi.fn().mockRejectedValue(new Error("nope")),
        pinChat: vi.fn().mockRejectedValue(new Error("nope")),
      };
      chatLists.chats = [backgroundRun("row-1")];
      renderSidebarPage(renderPage);

      fireEvent.click(screen.getByRole("button", { name: "Archive row-1" }));
      fireEvent.click(screen.getByRole("button", { name: "Pin row-1" }));

      await waitFor(() =>
        expect(errorToastTitles()).toEqual([
          "Couldn't archive the chat",
          "Couldn't pin the chat",
        ]),
      );
    },
  );

  it("restores facets for a chat outside the sidebar page", () => {
    testState.chatDetail = chatDetail({
      last_selected_facets: ["active-facet"],
    });
    renderChat({ messageOrder: ["user-1"] });
    expect(screen.getByTestId("chat-input-stub")).toHaveAttribute(
      "data-facets",
      JSON.stringify(["active-facet"]),
    );
  });

  it.each([false, true])(
    "shows edit, regenerate and share for an editable chat (pinned: %s)",
    (isPinned) => {
      const chat = {
        ...backgroundRun("origin-1"),
        is_pinned: isPinned,
        last_selected_facets: ["stale-sidebar-facet"],
      };
      chatLists[isPinned ? "pinnedChats" : "chats"] = [chat];
      testState.chatDetail = chatDetail({
        last_selected_facets: ["selected-facet"],
      });

      renderChat({ messageOrder: ["user-1"] });

      expect(screen.getByTestId("chat-input-stub")).toHaveAttribute(
        "data-facets",
        JSON.stringify(["selected-facet"]),
      );
      expect(screen.getByLabelText("Edit message")).toBeInTheDocument();
      expect(screen.getByLabelText("Regenerate response")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Share" })).toBeInTheDocument();
    },
  );

  it("offers editing and sharing on a finished delegated run", () => {
    chatLists.chats = [];
    testState.chatDetail = chatDetail({ provenance_kind: "delegation" });

    renderChat({ messageOrder: ["user-1"] });

    expect(screen.getByLabelText("Edit message")).toBeInTheDocument();
    expect(screen.getByLabelText("Regenerate response")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Share" })).toBeInTheDocument();
  });

  it("keeps editing and sharing unavailable for a pinned chat without permission", () => {
    chatLists.pinnedChats = [{ ...backgroundRun("origin-1"), is_pinned: true }];
    testState.chatDetail = chatDetail({ can_edit: false });

    renderChat({ messageOrder: ["user-1"] });

    expect(screen.queryByLabelText("Edit message")).not.toBeInTheDocument();
    expect(
      screen.queryByLabelText("Regenerate response"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Share" }),
    ).not.toBeInTheDocument();
  });

  it("withdraws editing and sharing from an archived chat the user owns", () => {
    chatLists.chats = [backgroundRun("origin-1")];
    testState.chatDetail = chatDetail({
      archived_at: "2026-09-01T12:00:00.000Z",
    });

    renderChat({ messageOrder: ["user-1"] });

    expect(screen.queryByLabelText("Edit message")).not.toBeInTheDocument();
    expect(
      screen.queryByLabelText("Regenerate response"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Share" }),
    ).not.toBeInTheDocument();
  });

  it("withdraws editing and sharing wherever the composer is closed", () => {
    chatLists.chats = [backgroundRun("origin-1")];
    testState.chatDetail = chatDetail();

    renderChat({ messageOrder: ["user-1"], composerDisabled: true });

    expect(screen.queryByLabelText("Edit message")).not.toBeInTheDocument();
    expect(
      screen.queryByLabelText("Regenerate response"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Share" }),
    ).not.toBeInTheDocument();
  });

  it("waits for the chat itself before offering editing and sharing", () => {
    chatLists.chats = [backgroundRun("origin-1")];
    testState.chatDetail = undefined;

    const { rerenderChat } = renderChat({ messageOrder: ["user-1"] });

    expect(screen.queryByLabelText("Edit message")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Share" }),
    ).not.toBeInTheDocument();

    testState.chatDetail = chatDetail();
    rerenderChat({ messageOrder: ["user-1"] });

    expect(screen.getByLabelText("Edit message")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Share" })).toBeInTheDocument();
  });

  // Edit and regenerate are sends: without the tools they would go out with
  // none, and say nothing of it.
  it("holds edit's submit and regenerate until the tools are in", () => {
    chatLists.chats = [backgroundRun("origin-1")];
    testState.chatDetail = chatDetail({
      last_selected_facets: ["selected-facet"],
    });
    testState.facetsData = undefined;
    const editMessage = vi.fn();
    const regenerateMessage = vi.fn();
    testState.chatContext = { editMessage, regenerateMessage };

    const { rerenderChat } = renderChat({ messageOrder: ["user-1"] });

    expect(screen.getByLabelText("Regenerate response")).toBeDisabled();
    expect(screen.getByTestId("edit-submit-stub")).toHaveAttribute(
      "data-send-waiting",
      "true",
    );
    fireEvent.click(screen.getByTestId("edit-submit-stub"));
    act(() => testState.messageActions?.handleRegenerate("assistant-1"));
    expect(editMessage).not.toHaveBeenCalled();
    expect(regenerateMessage).not.toHaveBeenCalled();

    testState.facetsData = { facets: [{ id: "selected-facet" }] };
    rerenderChat({ messageOrder: ["user-1"] });

    expect(screen.getByLabelText("Regenerate response")).toBeEnabled();
    expect(screen.getByTestId("edit-submit-stub")).toHaveAttribute(
      "data-send-waiting",
      "false",
    );
    fireEvent.click(screen.getByTestId("edit-submit-stub"));
    act(() => testState.messageActions?.handleRegenerate("assistant-1"));
    expect(editMessage).toHaveBeenCalledWith(
      "user-1",
      "Edited",
      [],
      ["selected-facet"],
      undefined,
      expect.any(Function),
    );
    expect(regenerateMessage).toHaveBeenCalledWith("assistant-1", [
      "selected-facet",
    ]);
  });

  it("mounts the delegated-runs bar directly above the composer", () => {
    mockRuns([backgroundRun("run-1")]);

    const { container } = renderChat();

    const bar = container.querySelector('[data-ui="delegated-runs-section"]');
    const input = screen.getByTestId("chat-input-stub");
    expect(bar).not.toBeNull();
    // The bar precedes the composer in the same conversation column.
    expect(
      bar!.compareDocumentPosition(input) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    // The hook marks the framed bar; the width wrapper around it is what
    // shares the composer's parent.
    expect(bar!.parentElement!.parentElement).toBe(input.parentElement);
    // It queries the open chat's own runs.
    expect(useRecentChats).toHaveBeenCalledWith({
      queryParams: {
        origin_chat_id: "origin-1",
        include_delegated: true,
        limit: 50,
      },
    });
  });

  it("mounts no bar while the chat has no background runs", () => {
    mockRuns([]);

    const { container } = renderChat();

    expect(
      container.querySelector('[data-ui="delegated-runs-section"]'),
    ).toBeNull();
    expect(screen.getByTestId("chat-input-stub")).toBeInTheDocument();
  });

  it("disables the composer after a prompt injection guardrail blocks the last message", () => {
    mockRuns([]);

    renderChat({
      messages: {
        "assistant-error": {
          id: "assistant-error",
          content: [],
          role: "assistant",
          sender: "assistant",
          authorId: "assistant-1",
          createdAt: "2026-08-25T12:00:00.000Z",
          status: "error",
          error: {
            error_type: "content_filter",
            error_description: "blocked",
            filter_details: {
              pattern_id: "ignore-previous-instructions",
              matched_text: "Ignore previous instructions",
              source: { kind: "user_text", role: "user", part_index: 0 },
            },
          },
        },
      },
      messageOrder: ["assistant-error"],
    });

    expect(screen.getByTestId("chat-input-stub")).toHaveAttribute(
      "data-disabled",
      "true",
    );
  });

  // A tool result or file that matched is withheld and the chat goes on; an
  // old row without a source is scanned again on the next send.
  it.each([
    [
      "a tool result",
      {
        kind: "tool_result" as const,
        role: "tool",
        part_index: 0,
        tool_name: "search_web",
        tool_call_id: "call-1",
      },
    ],
    ["a row from before the source was recorded", undefined],
  ])(
    "does not disable the composer when the guardrail matched %s",
    (_name, source) => {
      mockRuns([]);

      renderChat({
        messages: {
          "assistant-error": {
            id: "assistant-error",
            content: [],
            role: "assistant",
            sender: "assistant",
            authorId: "assistant-1",
            createdAt: "2026-08-25T12:00:00.000Z",
            status: "error",
            error: {
              error_type: "content_filter",
              error_description: "blocked",
              filter_details: {
                pattern_id: "ignore-previous-instructions",
                matched_text: "Ignore previous instructions",
                ...(source ? { source } : {}),
              },
            },
          },
        },
        messageOrder: ["assistant-error"],
      });

      expect(screen.getByTestId("chat-input-stub")).toHaveAttribute(
        "data-disabled",
        "false",
      );
    },
  );

  it("does not disable the composer for a non-prompt content filter", () => {
    mockRuns([]);

    renderChat({
      messages: {
        "assistant-error": {
          id: "assistant-error",
          content: [],
          role: "assistant",
          sender: "assistant",
          authorId: "assistant-1",
          createdAt: "2026-08-25T12:00:00.000Z",
          status: "error",
          error: {
            error_type: "content_filter",
            error_description: "filtered",
            filter_details: {
              sexual: { filtered: true, severity: "high" },
            },
          },
        },
      },
      messageOrder: ["assistant-error"],
    });

    expect(screen.getByTestId("chat-input-stub")).toHaveAttribute(
      "data-disabled",
      "false",
    );
  });

  it("mounts neither the bar nor the composer in read-only mode", () => {
    mockRuns([backgroundRun("run-1")]);

    const { container } = renderChat({ readOnly: true });

    expect(
      container.querySelector('[data-ui="delegated-runs-section"]'),
    ).toBeNull();
    expect(screen.queryByTestId("chat-input-stub")).toBeNull();
  });
});

describe("Chat empty-state shell", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    chatLists.chats = [];
    chatLists.pinnedChats = [];
    testState.chatContext = {};
    testState.chatDetail = undefined;
    testState.chatSharingEnabled = true;
    testState.emptyStateLayout = "centered";
    testState.showUsageAdvisory = true;
    testState.sidebar = { isOpen: false, collapsedMode: "hidden" };
    dropzoneCalls.length = 0;
    useGenerationStatusStore.getState().reset();
    mockRuns([]);
    i18n.loadAndActivate({
      locale: "en",
      messages: { ...(enMessages as unknown as Messages) },
    });
  });

  const shell = (container: HTMLElement, hook: string) =>
    container.querySelector(`[data-ui="${hook}"]`);

  it("centers the welcome by default and swaps to the bottom shell when configured", () => {
    const { container, rerenderChat } = renderChat({
      emptyStateComponent: welcome,
    });

    expect(shell(container, "chat-empty-state-centered-shell")).not.toBeNull();
    expect(screen.getByTestId("welcome-stub")).toBeInTheDocument();
    expect(screen.queryByTestId("message-list-stub")).toBeNull();

    testState.emptyStateLayout = "bottom";
    rerenderChat({ emptyStateComponent: welcome });

    expect(shell(container, "chat-empty-state-bottom-shell")).not.toBeNull();
    expect(shell(container, "chat-empty-state-centered-shell")).toBeNull();
    expect(screen.getByTestId("welcome-stub")).toBeInTheDocument();
    expect(screen.queryByTestId("message-list-stub")).toBeNull();
  });

  it("closes the drop target with the composer, not only the textarea", () => {
    const { rerenderChat } = renderChat();
    expect(dropzoneCalls.at(-1)?.disabled).toBe(false);

    rerenderChat({ composerDisabled: true });

    expect(screen.getByTestId("chat-input-stub")).toHaveAttribute(
      "data-disabled",
      "true",
    );
    expect(dropzoneCalls.at(-1)?.disabled).toBe(true);
  });

  it("drops the welcome while the composer is closed, keeping the strip", () => {
    const { container } = renderChat({
      emptyStateComponent: welcome,
      emptyStateBelowComponent: supplementary,
      topContent: <div data-testid="top-content-stub" />,
      composerDisabled: true,
    });

    expect(shell(container, "chat-empty-state-centered-shell")).toBeNull();
    expect(screen.queryByTestId("welcome-stub")).toBeNull();
    expect(screen.queryByTestId("below-stub")).toBeNull();
    expect(screen.getByTestId("top-content-stub")).toBeInTheDocument();
  });

  it.each(layoutModes)(
    "keeps the same composer node and draft through pending and first message (%s)",
    (mode) => {
      testState.emptyStateLayout = mode;
      const { container, rerenderChat } = renderChat({
        emptyStateComponent: welcome,
      });
      const textbox = screen.getByTestId("chat-input-stub");
      // Only a conversation's composer rides up with the app's keyboard.
      expect(textbox).toHaveAttribute("data-lifts", "false");
      fireEvent.change(textbox, { target: { value: "draft in progress" } });

      testState.chatContext = { isPendingResponse: true };
      rerenderChat({ emptyStateComponent: welcome });
      expect(screen.queryByTestId("welcome-stub")).toBeNull();
      expect(screen.getByTestId("message-list-stub")).toBeInTheDocument();
      expect(screen.getByTestId("chat-input-stub")).toBe(textbox);

      testState.chatContext = {};
      rerenderChat({ emptyStateComponent: welcome, ...firstMessage });
      expect(shell(container, "chat-conversation-shell")).not.toBeNull();
      expect(screen.getByTestId("message-list-stub")).toBeInTheDocument();
      expect(screen.getByTestId("chat-input-stub")).toBe(textbox);
      expect((textbox as HTMLTextAreaElement).value).toBe("draft in progress");
      expect(textbox).toHaveAttribute("data-lifts", "true");
    },
  );

  it.each([...layoutModes, "conversation"] as const)(
    "renders the linked usage advisory once, in the row below the composer (%s)",
    (mode) => {
      if (mode !== "conversation") testState.emptyStateLayout = mode;
      i18n.load("en", {
        "chat.ai_usage_advisory":
          "Read our [AI usage policy](https://example.com/ai-policy).",
      });
      const { container } = renderChat({
        emptyStateComponent: welcome,
        ...(mode === "conversation" ? firstMessage : {}),
      });

      const advisories = container.querySelectorAll(
        '[data-ui="chat-usage-advisory"]',
      );
      expect(advisories).toHaveLength(1);
      expect(advisories[0].closest('[data-ui="welcome-below"]')).not.toBeNull();
      const policyLink = screen.getByRole("link", { name: "AI usage policy" });
      expect(advisories[0]).toContainElement(policyLink);
      const composerStub = screen.getByTestId("chat-input-stub");
      expect(
        composerStub.closest('[data-ui="composer-cluster"]'),
      ).not.toBeNull();
      expect(composerStub).toHaveAttribute("data-render-advisory", "false");
    },
  );

  it("omits the advisory when the feature is off", () => {
    testState.showUsageAdvisory = false;
    const { container } = renderChat({ emptyStateComponent: welcome });

    expect(
      container.querySelector('[data-ui="chat-usage-advisory"]'),
    ).toBeNull();
  });

  it("omits the advisory on a phone even when the feature is on", () => {
    const matchMedia = vi
      .spyOn(window, "matchMedia")
      .mockImplementation((query: string) => ({
        matches: query === "(max-width: 767.98px)",
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      }));
    try {
      const { container } = renderChat({ emptyStateComponent: welcome });

      expect(
        container.querySelector('[data-ui="chat-usage-advisory"]'),
      ).toBeNull();
    } finally {
      matchMedia.mockRestore();
    }
  });

  it("omits the advisory when the translation is blank", () => {
    i18n.load("en", { "chat.ai_usage_advisory": "   " });
    const { container } = renderChat({ emptyStateComponent: welcome });

    expect(
      container.querySelector('[data-ui="chat-usage-advisory"]'),
    ).toBeNull();
  });

  it("places supplementary content after the advisory in centered mode", () => {
    const { container } = renderChat({
      emptyStateComponent: welcome,
      emptyStateBelowComponent: supplementary,
    });

    const below = shell(container, "welcome-below")!;
    const advisory = below.querySelector('[data-ui="chat-usage-advisory"]')!;
    const extra = screen.getByTestId("below-stub");
    expect(below.contains(extra)).toBe(true);
    expect(
      advisory.compareDocumentPosition(extra) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(shell(container, "welcome-above")!.contains(extra)).toBe(false);
  });

  it("places supplementary content after the welcome, above the composer, in bottom mode", () => {
    testState.emptyStateLayout = "bottom";
    const { container } = renderChat({
      emptyStateComponent: welcome,
      emptyStateBelowComponent: supplementary,
    });

    const above = shell(container, "welcome-above")!;
    const extra = screen.getByTestId("below-stub");
    expect(above.contains(extra)).toBe(true);
    expect(
      screen.getByTestId("welcome-stub").compareDocumentPosition(extra) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(shell(container, "welcome-below")!.contains(extra)).toBe(false);
  });

  it("drops supplementary content once messages exist", () => {
    renderChat({
      emptyStateComponent: welcome,
      emptyStateBelowComponent: supplementary,
      ...firstMessage,
    });

    expect(screen.queryByTestId("below-stub")).toBeNull();
    expect(screen.queryByTestId("welcome-stub")).toBeNull();
  });

  it("renders a read-only forced-centered state without composer or advisory", () => {
    testState.emptyStateLayout = "bottom";
    const { container } = renderChat({
      emptyStateComponent: welcome,
      forceCenteredEmptyState: true,
      readOnly: true,
    });

    expect(shell(container, "chat-empty-state-centered-shell")).not.toBeNull();
    expect(screen.getByTestId("welcome-stub")).toBeInTheDocument();
    expect(screen.queryByTestId("chat-input-stub")).toBeNull();
    expect(
      container.querySelector('[data-ui="chat-usage-advisory"]'),
    ).toBeNull();
  });
});

describe("Chat top bar", () => {
  const TopLeftAccessoryStub = () => <div data-testid="accessory-stub" />;
  const toggleColumn = "pl-[var(--chat-top-bar-toggle-column)]";
  const topBar = (container: HTMLElement) =>
    container.querySelector('[data-ui="chat-top-bar"]');

  beforeEach(() => {
    vi.clearAllMocks();
    chatLists.chats = [backgroundRun("origin-1")];
    chatLists.pinnedChats = [];
    testState.chatContext = {};
    testState.chatDetail = chatDetail();
    testState.chatSharingEnabled = true;
    testState.emptyStateLayout = "bottom";
    testState.showUsageAdvisory = true;
    testState.sidebar = { isOpen: false, collapsedMode: "hidden" };
    testState.selectedModel = undefined;
    useGenerationStatusStore.getState().reset();
    mockRuns([]);
    i18n.load("en", enMessages as unknown as Messages);
    i18n.activate("en");
  });

  afterEach(() => {
    componentRegistry.ChatTopLeftAccessory = null;
  });

  it("holds the kit accessory and the share button in one in-flow bar", () => {
    componentRegistry.ChatTopLeftAccessory = TopLeftAccessoryStub;

    const { container } = renderChat({ messageOrder: ["user-1"] });

    const bar = topBar(container)!;
    expect(bar.contains(screen.getByTestId("accessory-stub"))).toBe(true);
    expect(bar.contains(screen.getByRole("button", { name: "Share" }))).toBe(
      true,
    );
    const listClasses = screen.getByTestId("message-list-stub").className;
    expect(listClasses).not.toContain("pt-12");
    expect(listClasses).not.toContain("pt-14");
  });

  it("hands the accessory the selected model's reasoning effort", () => {
    const seen: ChatTopLeftAccessoryProps[] = [];
    function RecordingAccessory(props: ChatTopLeftAccessoryProps) {
      seen.push(props);
      return null;
    }
    componentRegistry.ChatTopLeftAccessory = RecordingAccessory;
    testState.selectedModel = {
      chat_provider_id: "solver",
      model_display_name: "Solver",
      reasoning_effort_options: ["low", "high"],
    };
    testState.chatDetail = chatDetail({
      reasoning_efforts: { solver: "high" },
    });

    renderChat({ messageOrder: ["user-1"] });

    expect(seen.at(-1)?.reasoningEffort?.levels).toMatchObject({
      values: { solver: "high" },
      ready: true,
    });
  });

  it("reserves the toggle column only while collapsed in hidden mode", () => {
    testState.sidebar = { isOpen: true, collapsedMode: "hidden" };
    const { container, rerenderChat } = renderChat({
      messageOrder: ["user-1"],
    });
    expect(topBar(container)!.classList.contains(toggleColumn)).toBe(true);

    testState.sidebar = { isOpen: false, collapsedMode: "hidden" };
    rerenderChat({ messageOrder: ["user-1"] });
    expect(topBar(container)!.classList.contains(toggleColumn)).toBe(false);

    testState.sidebar = { isOpen: true, collapsedMode: "slim" };
    rerenderChat({ messageOrder: ["user-1"] });
    expect(topBar(container)!.classList.contains(toggleColumn)).toBe(false);
  });

  it("opens the share dialog for the current chat from the bar", () => {
    renderChat({ messageOrder: ["user-1"] });

    expect(screen.queryByTestId("share-dialog-stub")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Share" }));
    expect(screen.getByTestId("share-dialog-stub")).toHaveAttribute(
      "data-chat-id",
      "origin-1",
    );
  });

  it("drops the bar without an accessory once sharing is off", () => {
    const { container, rerenderChat } = renderChat({
      messageOrder: ["user-1"],
    });
    const bar = topBar(container)!;
    expect(bar.contains(screen.getByRole("button", { name: "Share" }))).toBe(
      true,
    );

    testState.chatSharingEnabled = false;
    rerenderChat({ messageOrder: ["user-1"] });

    expect(topBar(container)).toBeNull();
    expect(screen.queryByRole("button", { name: "Share" })).toBeNull();
  });

  it("keeps the accessory bar above the centred empty state without a share button", () => {
    testState.emptyStateLayout = "centered";
    componentRegistry.ChatTopLeftAccessory = TopLeftAccessoryStub;

    const { container } = renderChat({ emptyStateComponent: welcome });

    const bar = topBar(container)!;
    expect(bar.contains(screen.getByTestId("accessory-stub"))).toBe(true);
    expect(screen.queryByRole("button", { name: "Share" })).toBeNull();
    const centredShell = container.querySelector(
      '[data-ui="chat-empty-state-centered-shell"]',
    )!;
    expect(
      bar.compareDocumentPosition(centredShell) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  describe("in the app on a phone", () => {
    beforeEach(() => {
      vi.spyOn(window, "matchMedia").mockImplementation((query: string) => ({
        matches: query.includes("max-width: 639.98px"),
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      }));
      vi.stubGlobal(
        "ResizeObserver",
        class {
          constructor(private readonly callback: ResizeObserverCallback) {}
          observe() {
            this.callback([], this);
          }
          unobserve() {}
          disconnect() {}
        },
      );
      vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(
        60,
      );
      installHostShell({ systemGlass: 1 });
      markSystemGlass(document.documentElement);
    });

    afterEach(() => {
      removeHostShell();
      markSystemGlass(document.documentElement);
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    });

    it("shows share as a round glass button named by its label", () => {
      renderChat({ messageOrder: ["user-1"] });

      const share = screen.getByRole("button", { name: "Share" });
      expect(share).toHaveClass("floating-control-skin");
      expect(share).toHaveAttribute("data-geometry", "icon-sm");
      expect(share.textContent).toBe("");
      fireEvent.click(share);
      expect(screen.getByTestId("share-dialog-stub")).toHaveAttribute(
        "data-chat-id",
        "origin-1",
      );
    });

    it("tells the list how tall the floating bar is", () => {
      const { container } = renderChat({ messageOrder: ["user-1"] });

      const page = topBar(container)!.parentElement!;
      expect(page.style.getPropertyValue("--chat-top-bar-height")).toBe("60px");
    });
  });

  it("keeps the worded share button outside the app", () => {
    renderChat({ messageOrder: ["user-1"] });

    const share = screen.getByRole("button", { name: "Share" });
    expect(share).not.toHaveClass("floating-control-skin");
    expect(share.textContent).toBe("Share");
  });

  it("leaves the top strip's corner unreserved while sharing is on", () => {
    const { container } = renderChat({
      messageOrder: ["user-1"],
      topContent: <div data-testid="top-content-stub" />,
    });

    expect(topBar(container)).not.toBeNull();
    const strip = screen.getByTestId("top-content-stub").parentElement!;
    expect(strip.className).not.toContain("pr-28");
  });
});

describe("Chat shared items", () => {
  const installShell = () => {
    const request = vi.fn(() => Promise.resolve({ batches: [] }));
    window.ERATO_SHELL = {
      contract: 1,
      capabilities: { share: 1 },
      request,
      on: () => () => {},
    };
    return request;
  };

  afterEach(() => {
    delete window.ERATO_SHELL;
    testState.chatContext = {};
    uploadState.isUploading = false;
  });

  it("takes shared items into an open composer", async () => {
    const request = installShell();

    renderChat();

    await waitFor(() =>
      expect(request).toHaveBeenCalledWith("share.takePending"),
    );
  });

  it.each([
    ["closed", { composerDisabled: true }],
    ["read-only", { readOnly: true }],
  ])(
    "leaves them with the shell while the composer is %s",
    async (_, props) => {
      const request = installShell();

      renderChat(props);

      await act(async () => {});
      expect(request).not.toHaveBeenCalled();
    },
  );

  it("leaves them with the shell while the chat loads or an upload runs", async () => {
    const request = installShell();
    testState.chatContext = { isMessagingLoading: true };
    const { rerenderChat } = renderChat();
    await act(async () => {});

    testState.chatContext = {};
    uploadState.isUploading = true;
    rerenderChat();
    await act(async () => {});
    expect(request).not.toHaveBeenCalled();

    uploadState.isUploading = false;
    rerenderChat();
    await waitFor(() => expect(request).toHaveBeenCalledTimes(1));
  });

  it("leaves them with the shell after a prompt injection blocked the last message", async () => {
    const request = installShell();

    renderChat({
      messages: {
        "assistant-error": {
          id: "assistant-error",
          content: [],
          role: "assistant",
          sender: "assistant",
          authorId: "assistant-1",
          createdAt: "2026-08-25T12:00:00.000Z",
          status: "error",
          error: {
            error_type: "content_filter",
            error_description: "blocked",
            filter_details: {
              pattern_id: "ignore-previous-instructions",
              matched_text: "Ignore previous instructions",
              source: { kind: "user_text", role: "user", part_index: 0 },
            },
          },
        },
      },
      messageOrder: ["assistant-error"],
    });

    await act(async () => {});
    expect(request).not.toHaveBeenCalled();
  });
});
