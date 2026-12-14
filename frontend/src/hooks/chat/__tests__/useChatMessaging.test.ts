import { renderHook, act, waitFor } from "@testing-library/react";
import { createElement } from "react";
import { MemoryRouter, useLocation, useNavigate } from "react-router-dom";
import { vi, describe, it, expect, beforeEach, afterEach } from "vitest";

import { SignedOutError } from "@/auth/authRecovery";
import { setIdToken } from "@/auth/tokenStore";
import { SCHEDULED_ITEMS_QUERY_KEY } from "@/components/ui/Scheduled/scheduledApi";
import {
  forgetInterruptedReply,
  putBackInterruptedReply,
  takeInterruptedReply,
  useSpeechPlayback,
} from "@/hooks/audio/speechPlayback";
import * as waitLines from "@/hooks/audio/waitLines";
import { useFileUploadStore } from "@/hooks/files/useFileUploadStore";
import { clientOperationHandlerRegistry } from "@/lib/clientOperations/handlers";
import {
  connectivity,
  markNetworkFailure,
  markStalledStream,
} from "@/lib/connectivity/connectivity";
import {
  chatMessagesQuery,
  fetchAbortMessageStream,
  fetchChatMessages,
  recentChatsQuery,
  useChatMessages,
  useMessageSubmitSse,
  useRecentChats,
  useArchiveChatEndpoint,
  useUpdateChat,
} from "@/lib/generated/v1betaApi/v1betaApiComponents";
import { startHolds } from "@/lib/startHolds";
import { expectStartReport } from "@/lib/startPhase";
import { setPageVisibility } from "@/test/pageVisibility";
import { contentSize } from "@/utils/chat/messageUtils";
import { FrontendRequestError } from "@/utils/errorReport";
import { createSSEConnection, type SSEEvent } from "@/utils/sse/sseClient";

// Mock Zustand for testing
vi.mock("zustand", async () => {
  const { act } = await import("@testing-library/react");
  const { afterEach, vi } = await import("vitest");

  const actualZustand = await vi.importActual("zustand");

  // Store reset functions
  const storeResetFns = new Set<() => void>();

  const createUncurried = <T>(stateCreator: StateCreator<T>) => {
    const store = (actualZustand.create as any)(stateCreator);
    const initialState = store.getInitialState() ?? store.getState();

    storeResetFns.add(() => {
      store.setState(initialState, true);
    });

    return store;
  };

  const resetAllStores = () => {
    act(() => {
      storeResetFns.forEach((resetFn) => {
        try {
          resetFn();
        } catch (error) {
          console.error("MOCK: Error resetting store:", error);
        }
      });
    });
  };

  afterEach(() => {
    resetAllStores();
  });

  return {
    ...actualZustand,
    create: (<T>(stateCreator?: StateCreator<T>) => {
      if (typeof stateCreator === "function") {
        return createUncurried(stateCreator);
      }

      return createUncurried;
    }) as typeof actualZustand.create,
    createStore: (<T>(stateCreator?: StateCreator<T>) => {
      if (typeof stateCreator === "function") {
        const store = (actualZustand.createStore as any)(stateCreator);
        const initialState = store.getInitialState() ?? store.getState();

        storeResetFns.add(() => {
          store.setState(initialState, true);
        });

        return store;
      }

      return (<T>(stateCreator: StateCreator<T>) => {
        const store = (actualZustand.createStore as any)(stateCreator);
        const initialState = store.getInitialState() ?? store.getState();

        storeResetFns.add(() => {
          store.setState(initialState, true);
        });

        return store;
      }) as typeof actualZustand.createStore;
    }) as typeof actualZustand.createStore,
  };
});

// Mock the SSE client module
// Reconnect backoff would make the tests wait for real seconds.
vi.mock("@/utils/abortableDelay", () => ({
  abortableDelay: () => Promise.resolve(),
}));

vi.mock("@/utils/sse/sseClient", () => {
  return {
    createSSEConnection: vi.fn((url, options) => {
      // Store the callbacks for use in tests
      if (options.onMessage) sseCallbacks.onMessage = options.onMessage;
      if (options.onError) sseCallbacks.onError = options.onError;
      if (options.onClose) sseCallbacks.onClose = options.onClose;
      if (options.onOpen) sseCallbacks.onOpen = options.onOpen;

      // Return a cleanup function
      return vi.fn();
    }),
  };
});

vi.mock("@/hooks/audio/speechPlayback", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/audio/speechPlayback")>()),
  takeInterruptedReply: vi.fn(),
  putBackInterruptedReply: vi.fn(),
  forgetInterruptedReply: vi.fn(),
}));

vi.mock("@/hooks/audio/waitLines", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/hooks/audio/waitLines")>();
  return {
    ...actual,
    waitTurnAnswered: vi.fn(actual.waitTurnAnswered),
    waitTurnAudio: vi.fn(actual.waitTurnAudio),
    waitTurnSpeaks: vi.fn(actual.waitTurnSpeaks),
    waitTurnSpokenEnd: vi.fn(actual.waitTurnSpokenEnd),
    waitTurnTool: vi.fn(actual.waitTurnTool),
    beginWaitTurn: vi.fn(),
  };
});

import { useComposeSessionStore } from "../store/composeSessionStore";
import { useGenerationStatusStore } from "../store/generationStatusStore";
import { useMessageQueueStore } from "../store/messageQueueStore";
import { useMessagingStore } from "../store/messagingStore";
import { useReasoningEffortDraftStore } from "../store/reasoningEffortDraftStore";
import { useChatHistoryStore } from "../useChatHistory";
import { useChatMessaging } from "../useChatMessaging";
import { resetReactAttemptsForTest } from "../useReactToTaskResult";

import type {
  ContentPart,
  ToolApprovalDecision,
} from "@/lib/generated/v1betaApi/v1betaApiSchemas";
import type { Message } from "@/types/chat";
import type { ReactNode } from "react";
import type { StateCreator } from "zustand";

// Mock dependencies
vi.mock("@/lib/generated/v1betaApi/v1betaApiComponents", () => ({
  chatDetailQuery: vi.fn((variables: { pathParams: { chatId: string } }) => ({
    queryKey: ["chatDetail", { chatId: variables.pathParams.chatId }],
  })),
  chatMessagesQuery: vi.fn((variables: { pathParams: { chatId: string } }) => ({
    queryKey: ["chatMessages", { chatId: variables.pathParams.chatId }],
  })),
  fetchAbortMessageStream: vi.fn(),
  fetchChatMessages: vi.fn(),
  fetchRecentChats: vi.fn(),
  generatingChatsQuery: vi.fn(() => ({ queryKey: ["generatingChats"] })),
  listMcpServerToolsQuery: vi.fn(
    (variables: { pathParams: { serverId: string } }) => ({
      queryKey: ["mcpServerTools", variables.pathParams.serverId],
    }),
  ),
  listUserToolApprovalSettingsQuery: vi.fn(() => ({
    queryKey: ["userToolApprovalSettings"],
  })),
  profileQuery: vi.fn(() => ({ queryKey: ["profile"] })),
  recentChatsQuery: vi.fn(() => ({
    queryKey: ["recentChats"],
  })),
  useChatMessages: vi.fn(),
  getAssistantQuery: ({
    pathParams,
  }: {
    pathParams: { assistantId: string };
  }) => ({ queryKey: ["assistants", pathParams.assistantId] }),
  useMessageSubmitSse: vi.fn(),
  useRecentChats: vi.fn(),
  useArchiveChatEndpoint: vi.fn(),
  useUnarchiveChatEndpoint: vi.fn(() => ({ mutateAsync: vi.fn() })),
  useUpdateChat: vi.fn(),
}));

// Create a mock queryClient for testing invalidateQueries
const mockInvalidateQueries = vi.fn().mockResolvedValue(undefined);
const mockCancelQueries = vi.fn().mockResolvedValue(undefined);
const mockGetQueryState = vi.fn().mockReturnValue({
  status: "success",
  fetchStatus: "idle",
  isInvalidated: false,
  dataUpdatedAt: Date.now(),
});
const mockSetQueryData = vi.fn();
const mockQueryClient = {
  invalidateQueries: mockInvalidateQueries,
  cancelQueries: mockCancelQueries,
  getQueryState: mockGetQueryState,
  setQueryData: mockSetQueryData,
};

// Mock the useQueryClient hook
vi.mock("@tanstack/react-query", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tanstack/react-query")>();
  return {
    ...actual,
    useInfiniteQuery: () => ({
      data: {
        pages: [
          {
            chats: [],
            stats: {
              total_count: 0,
              returned_count: 0,
              current_offset: 0,
              has_more: false,
            },
          },
        ],
      },
      isLoading: false,
      error: null,
      refetch: vi.fn(),
      fetchNextPage: vi.fn(),
      hasNextPage: false,
      isFetchingNextPage: false,
    }),
    useQueryClient: () => mockQueryClient,
  };
});

// Mock implementations
const mockUseChatMessages = useChatMessages as unknown as ReturnType<
  typeof vi.fn
>;
const mockChatMessagesQuery = chatMessagesQuery as unknown as ReturnType<
  typeof vi.fn
>;
const mockFetchChatMessages = fetchChatMessages as unknown as ReturnType<
  typeof vi.fn
>;
const mockUseMessageSubmitSse = useMessageSubmitSse as unknown as ReturnType<
  typeof vi.fn
>;
const mockFetchAbortMessageStream = vi.mocked(fetchAbortMessageStream);
const mockCreateSSEConnection = createSSEConnection as unknown as ReturnType<
  typeof vi.fn
>;

// Removed unused mock variables - we're using the imported hooks directly

// Set up onMessage callback to capture
let sseCallbacks: {
  onMessage?: (event: SSEEvent) => void;
  onError?: (event: Error | Event) => void;
  onClose?: () => void;
  onOpen?: () => void;
} = {};

// Add mockMutateAsync function for all tests that is consistent
const mockMutateAsync = vi.fn().mockImplementation(async () => {
  // Success response
  return { success: true };
});

// Wrapper component to provide Router context for tests
const TestWrapper = ({ children }: { children: ReactNode }) =>
  createElement(
    MemoryRouter,
    {
      initialEntries: ["/chat/test"],
      future: {
        v7_startTransition: true,
        v7_relativeSplatPath: true,
      },
    },
    children,
  );

describe("useChatMessaging", () => {
  // Mock chat data
  const mockMessages = [
    {
      id: "msg1",
      content: [
        {
          content_type: "text" as const,
          text: "Hello",
        },
      ],
      role: "user",
      created_at: "2023-01-01T12:00:00.000Z",
      chat_id: "chat1",
      updated_at: "2023-01-01T12:00:00.000Z",
      is_message_in_active_thread: true,
    },
    {
      id: "msg2",
      content: [
        {
          content_type: "text" as const,
          text: "Hi there",
        },
      ],
      role: "assistant",
      created_at: "2023-01-01T12:01:00.000Z",
      chat_id: "chat1",
      updated_at: "2023-01-01T12:01:00.000Z",
      is_message_in_active_thread: true,
    },
  ];

  // Extended mock chat data for pagination tests
  const mockPaginatedMessages = [
    ...mockMessages,
    {
      id: "msg3",
      content: [
        {
          content_type: "text" as const,
          text: "How are you?",
        },
      ],
      role: "user",
      created_at: "2023-01-01T12:02:00.000Z",
      chat_id: "chat1",
      updated_at: "2023-01-01T12:02:00.000Z",
      is_message_in_active_thread: true,
    },
    {
      id: "msg4",
      content: [
        {
          content_type: "text" as const,
          text: "I'm doing well, thanks!",
        },
      ],
      role: "assistant",
      created_at: "2023-01-01T12:03:00.000Z",
      chat_id: "chat1",
      updated_at: "2023-01-01T12:03:00.000Z",
      is_message_in_active_thread: true,
    },
  ];

  beforeEach(() => {
    // Reset mocks
    vi.clearAllMocks();
    sseCallbacks = {};
    setIdToken(null);
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ abort_requested: true }),
      }),
    );
    mockFetchAbortMessageStream
      .mockReset()
      .mockResolvedValue({ abort_requested: true });

    // Default mock implementations
    mockUseChatMessages.mockReturnValue({
      data: {
        messages: mockMessages,
        stats: {
          total_count: 2,
          returned_count: 2,
          current_offset: 0,
          has_more: false,
        },
      },
      isLoading: false,
      error: null,
      refetch: vi.fn().mockResolvedValue({}),
    });

    mockUseMessageSubmitSse.mockReturnValue({
      mutateAsync: mockMutateAsync,
      isPending: false,
      isError: false,
      error: null,
    });
    mockChatMessagesQuery.mockImplementation(
      (variables: { pathParams: { chatId: string } }) => ({
        queryKey: ["chatMessages", { chatId: variables.pathParams.chatId }],
      }),
    );
    mockFetchChatMessages.mockResolvedValue({
      messages: mockMessages,
    });

    // Mock useRecentChats hook for useChatHistory
    (useRecentChats as unknown as ReturnType<typeof vi.fn>).mockReturnValue({
      data: { chats: [] },
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    });

    // Mock useArchiveChatEndpoint hook for useChatHistory
    (
      useArchiveChatEndpoint as unknown as ReturnType<typeof vi.fn>
    ).mockReturnValue({
      mutateAsync: vi.fn().mockResolvedValue({}),
    });
    (useUpdateChat as unknown as ReturnType<typeof vi.fn>).mockReturnValue({
      mutateAsync: vi.fn().mockResolvedValue({}),
    });

    // Mock SSE connection creation
    mockCreateSSEConnection.mockImplementation((url, callbacks) => {
      // Ignore resumestream wiring in most tests unless explicitly asserted.
      if (url.includes("/resumestream")) {
        return vi.fn();
      }
      // Store callbacks to trigger them in tests
      sseCallbacks = callbacks;
      // Return a cleanup function
      return vi.fn();
    });
  });

  // Helper function to setup a fresh hook and SSE environment for each test
  const setupChatMessagingTest = (chatId: string | null = "chat1") => {
    // Create a clean cleanup function for this test
    const cleanupFn = vi.fn();

    // Reset any stateful callbacks
    sseCallbacks = {};

    // Setup a fresh mock for this test
    mockCreateSSEConnection.mockImplementation((url, callbacks) => {
      if (url.includes("/resumestream")) {
        return vi.fn();
      }
      sseCallbacks = callbacks;
      return cleanupFn;
    });

    // Render the hook with fresh state
    const hookResult = renderHook(() => useChatMessaging(chatId), {
      wrapper: TestWrapper,
    });

    // Helper to send a message and wait for streaming to start
    const startStreaming = async (content = "Test message") => {
      await act(async () => {
        await hookResult.result.current.sendMessage(content);
      });
    };

    // Helper to send an SSE event with accumulation
    const sendSSEEvent = async (eventData: Record<string, unknown>) => {
      await act(async () => {
        if (sseCallbacks.onMessage) {
          // For tests checking the streaming content directly
          const jsonData = JSON.stringify(eventData);
          sseCallbacks.onMessage({
            data: jsonData,
            type: "message",
          });
        }
      });
    };

    // Helper to simulate SSE connection error
    const simulateConnectionError = async () => {
      await act(async () => {
        if (sseCallbacks.onError) {
          sseCallbacks.onError(new Event("error"));
        }
      });
    };

    // Helper to simulate SSE connection close
    const simulateConnectionClose = async () => {
      await act(async () => {
        if (sseCallbacks.onClose) {
          sseCallbacks.onClose();
        }
      });
    };

    // Helper to mock a refetch with pagination
    const mockRefetchWithPagination = async (hasMore = true) => {
      await act(async () => {
        // Mock the refetch implementation to return paginated data
        const refetchMock = hookResult.result.current.refetch as jest.Mock;
        refetchMock.mockImplementationOnce(async () => {
          return {
            data: {
              messages: mockPaginatedMessages,
              stats: {
                total_count: 4,
                returned_count: 4,
                current_offset: 0,
                has_more: hasMore,
              },
            },
          };
        });
      });
    };

    return {
      ...hookResult,
      cleanupFn,
      startStreaming,
      sendSSEEvent,
      simulateConnectionError,
      simulateConnectionClose,
      mockRefetchWithPagination,
      triggerError: () => sseCallbacks.onError?.(new Event("error")),
      triggerClose: () => sseCallbacks.onClose?.(),
    };
  };

  it("should fetch messages for a chat", () => {
    const { result } = renderHook(() => useChatMessaging("chat1"), {
      wrapper: TestWrapper,
    });

    // Check that messages is an object with 2 entries
    expect(Object.keys(result.current.messages)).toHaveLength(2);
    expect(result.current.messageOrder).toHaveLength(2);

    // Check message content using messageOrder to access messages
    const firstMessageId = result.current.messageOrder[0];
    const secondMessageId = result.current.messageOrder[1];

    expect(result.current.messages[firstMessageId].content).toEqual([
      { content_type: "text", text: "Hello" },
    ]);
    expect(result.current.messages[secondMessageId].content).toEqual([
      { content_type: "text", text: "Hi there" },
    ]);
    expect(result.current.isLoading).toBe(false);
  });

  it("should attempt resumestream when entering a chat", () => {
    mockCreateSSEConnection.mockClear();

    renderHook(() => useChatMessaging("chat1"), {
      wrapper: TestWrapper,
    });

    expect(mockCreateSSEConnection).toHaveBeenCalledWith(
      "/api/v1beta/me/messages/resumestream",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ chat_id: "chat1" }),
      }),
    );
  });

  describe("server-started generation attach guard", () => {
    /**
     * The default mock swallows resumestream callbacks; these tests need to
     * close the enter-chat socket so the next trigger is not simply blocked by
     * the live-connection pre-check.
     */
    const captureSse = () => {
      const byUrl: Record<string, Record<string, (arg?: unknown) => void>> = {};
      mockCreateSSEConnection.mockImplementation(
        (url: string, callbacks: Record<string, (arg?: unknown) => void>) => {
          byUrl[url] = callbacks;
          return vi.fn();
        },
      );
      return byUrl;
    };

    const runningEntry = (startedAt: string) => ({
      kind: "running" as const,
      startedAt,
      localSeenAt: Date.now(),
    });

    beforeEach(() => {
      useGenerationStatusStore.setState({
        statusByChatId: {},
        currentChatId: null,
      });
    });

    it.each([
      [
        "an approval waiting",
        {
          kind: "action_required" as const,
          startedAt: "2026-09-19T12:00:00Z",
          localSeenAt: Date.now(),
        },
      ],
      [
        "an error",
        { kind: "error" as const, startedAt: "2026-09-19T12:00:00Z" },
      ],
    ])(
      "keeps %s when entering the chat finds nothing running",
      async (_status, entry) => {
        const byUrl = captureSse();
        useGenerationStatusStore.setState({ statusByChatId: { chat1: entry } });
        renderHook(() => useChatMessaging("chat1"), { wrapper: TestWrapper });

        await act(async () => {
          byUrl["/api/v1beta/me/messages/resumestream"].onError(
            new FrontendRequestError(
              "SSE request failed: No active generation task found for this chat",
              { method: "POST", url: "/api/v1beta/me/messages/resumestream" },
              { status: 404, statusText: "Not Found" },
            ),
          );
        });

        expect(
          useGenerationStatusStore.getState().statusByChatId.chat1,
        ).toEqual(entry);
      },
    );

    it("attaches once when the open chat flips to running underneath this client", async () => {
      const byUrl = captureSse();
      renderHook(() => useChatMessaging("chat1"), { wrapper: TestWrapper });
      expect(mockCreateSSEConnection).toHaveBeenCalledTimes(1);

      // The enter-chat resume found nothing running and closed.
      await act(async () => {
        byUrl["/api/v1beta/me/messages/resumestream"].onClose();
      });
      mockCreateSSEConnection.mockClear();

      // The poll now reports a server-started turn for the open chat.
      await act(async () => {
        useGenerationStatusStore.setState({
          statusByChatId: {
            chat1: runningEntry("2026-09-19T12:00:00.123456+00:00"),
          },
        });
      });

      expect(mockCreateSSEConnection).toHaveBeenCalledTimes(1);
      expect(mockCreateSSEConnection).toHaveBeenCalledWith(
        "/api/v1beta/me/messages/resumestream",
        expect.objectContaining({
          method: "POST",
          body: JSON.stringify({ chat_id: "chat1" }),
        }),
      );
    });

    it("does not re-attach when the same generation is re-reported in another serialization", async () => {
      const byUrl = captureSse();
      renderHook(() => useChatMessaging("chat1"), { wrapper: TestWrapper });
      await act(async () => {
        byUrl["/api/v1beta/me/messages/resumestream"].onClose();
      });
      await act(async () => {
        useGenerationStatusStore.setState({
          statusByChatId: {
            chat1: runningEntry("2026-09-19T12:00:00.123456+00:00"),
          },
        });
      });
      // That attach registered a socket; close it so only the key ref can
      // stand between us and a second connection.
      await act(async () => {
        byUrl["/api/v1beta/me/messages/resumestream"].onClose();
      });
      mockCreateSSEConnection.mockClear();

      // The 409/lease spelling of the SAME instant: truncated to the second.
      await act(async () => {
        useGenerationStatusStore.setState({
          statusByChatId: { chat1: runningEntry("2026-09-19T12:00:00Z") },
        });
      });

      expect(mockCreateSSEConnection).not.toHaveBeenCalled();
    });

    it("attaches again once a genuinely newer generation starts", async () => {
      const byUrl = captureSse();
      renderHook(() => useChatMessaging("chat1"), { wrapper: TestWrapper });
      await act(async () => {
        byUrl["/api/v1beta/me/messages/resumestream"].onClose();
      });
      await act(async () => {
        useGenerationStatusStore.setState({
          statusByChatId: { chat1: runningEntry("2026-09-19T12:00:00Z") },
        });
      });
      await act(async () => {
        byUrl["/api/v1beta/me/messages/resumestream"].onClose();
      });
      mockCreateSSEConnection.mockClear();

      await act(async () => {
        useGenerationStatusStore.setState({
          statusByChatId: { chat1: runningEntry("2026-09-19T12:00:05Z") },
        });
      });

      expect(mockCreateSSEConnection).toHaveBeenCalledTimes(1);
    });

    it("does not attach to a generation this client is itself submitting", async () => {
      captureSse();
      const { result } = renderHook(() => useChatMessaging("chat1"), {
        wrapper: TestWrapper,
      });
      await act(async () => {
        await result.current.sendMessage("hello");
      });
      mockCreateSSEConnection.mockClear();

      // Reproduce the window a browser can hit but `act` cannot schedule into:
      // a send seeds "running" BEFORE its POST goes out and tears down any
      // previous socket with an awaited delay in between, so the status store
      // can say running while no abort callback is registered. Without the
      // submitting guard the attach effect opens a second socket for this
      // client's own turn.
      await act(async () => {
        useMessagingStore.getState().setSSEAbortCallback(null, "chat1");
        useGenerationStatusStore.setState({
          statusByChatId: { chat1: runningEntry("2026-09-19T13:00:00Z") },
        });
      });

      expect(mockCreateSSEConnection).not.toHaveBeenCalled();
    });

    const deliveredTip = {
      id: "delivered-1",
      content: [{ content_type: "text" as const, text: "Task finished" }],
      role: "user",
      created_at: "2023-01-01T12:05:00.000Z",
      chat_id: "chat1",
      updated_at: "2023-01-01T12:05:00.000Z",
      is_message_in_active_thread: true,
      task_result: {
        child_chat_id: "child-1",
        delivery_id: "delivery-1",
        scheduling: "when_idle",
        sequence: 0,
        status: "completed",
      },
    };

    const withMessages = (messages: unknown[]) => {
      mockUseChatMessages.mockReturnValue({
        data: { messages },
        isLoading: false,
        error: null,
        refetch: vi.fn(),
      });
    };

    it("waits for the enter-chat resume rather than opening a second socket", async () => {
      resetReactAttemptsForTest();
      const byUrl = captureSse();
      withMessages([...mockMessages, deliveredTip]);

      renderHook(() => useChatMessaging("chat1"), { wrapper: TestWrapper });

      // The enter-chat resume holds the chat's socket, so the trigger does not
      // open a `/react` stream alongside it.
      expect(mockCreateSSEConnection.mock.calls.map((call) => call[0])).toEqual(
        ["/api/v1beta/me/messages/resumestream"],
      );

      // ...and it did not spend the row's single ask on that refusal. This is
      // the brief's own primary case — a delivered, unreacted row already on
      // disk when the chat is opened — and the resume is not a competitor for
      // the generation: nothing is running, which is why it 404s and closes.
      await act(async () => {
        byUrl["/api/v1beta/me/messages/resumestream"].onClose();
      });

      expect(mockCreateSSEConnection).toHaveBeenCalledWith(
        "/api/v1beta/me/chats/chat1/react",
        expect.objectContaining({
          body: JSON.stringify({ task_result_message_id: "delivered-1" }),
        }),
      );
    });

    it("asks for the missing reaction once the chat holds no socket", async () => {
      resetReactAttemptsForTest();
      const byUrl = captureSse();
      withMessages(mockMessages);

      const { rerender } = renderHook(() => useChatMessaging("chat1"), {
        wrapper: TestWrapper,
      });
      await act(async () => {
        byUrl["/api/v1beta/me/messages/resumestream"].onClose();
      });
      mockCreateSSEConnection.mockClear();

      // The poller's run-ended edge refetched the open chat and a delivered
      // task result is now the tip.
      withMessages([...mockMessages, deliveredTip]);
      await act(async () => {
        rerender();
      });

      expect(mockCreateSSEConnection).toHaveBeenCalledWith(
        "/api/v1beta/me/chats/chat1/react",
        expect.objectContaining({
          method: "POST",
          body: JSON.stringify({ task_result_message_id: "delivered-1" }),
        }),
      );
    });

    it("does not let an abandoned branch's row stand in for the thread tip", async () => {
      // `useReactToTaskResult` reads the LAST row and applies no active-thread
      // filter of its own, because both ingestion paths into the message
      // record already drop `is_message_in_active_thread === false`. That is a
      // guarantee this file makes and the trigger consumes, so it is pinned
      // here rather than restated there: an edited-away branch can easily
      // carry a later `created_at` than the delivered result, and if one of
      // those rows reached the record it would become the tip and the reaction
      // would never be asked for.
      resetReactAttemptsForTest();
      const byUrl = captureSse();
      withMessages(mockMessages);

      const { rerender } = renderHook(() => useChatMessaging("chat1"), {
        wrapper: TestWrapper,
      });
      await act(async () => {
        byUrl["/api/v1beta/me/messages/resumestream"].onClose();
      });
      mockCreateSSEConnection.mockClear();

      withMessages([
        ...mockMessages,
        deliveredTip,
        {
          ...deliveredTip,
          id: "abandoned-1",
          role: "assistant",
          content: [
            { content_type: "text" as const, text: "An edited-away reply" },
          ],
          created_at: "2023-01-01T12:09:00.000Z",
          updated_at: "2023-01-01T12:09:00.000Z",
          is_message_in_active_thread: false,
          task_result: undefined,
        },
      ]);
      await act(async () => {
        rerender();
      });

      expect(mockCreateSSEConnection).toHaveBeenCalledWith(
        "/api/v1beta/me/chats/chat1/react",
        expect.objectContaining({
          body: JSON.stringify({ task_result_message_id: "delivered-1" }),
        }),
      );
    });

    it("attaches and queues the draft when the chat's lease is held elsewhere", async () => {
      resetReactAttemptsForTest();
      const byUrl = captureSse();
      withMessages(mockMessages);

      const { result } = renderHook(() => useChatMessaging("chat1"), {
        wrapper: TestWrapper,
      });
      vi.mocked(takeInterruptedReply).mockReturnValueOnce("Hi");
      vi.mocked(putBackInterruptedReply).mockClear();
      await act(async () => {
        await result.current.sendMessage("Anything new?");
      });

      const refusal = new FrontendRequestError(
        "SSE request failed",
        { method: "POST", url: "/api/v1beta/me/messages/submitstream" },
        {
          status: 409,
          statusText: "Conflict",
          body: JSON.stringify({
            code: "generation_running",
            chat_id: "chat1",
            initiator: "user",
          }),
        },
      );
      mockCreateSSEConnection.mockClear();
      await act(async () => {
        byUrl["/api/v1beta/me/messages/submitstream"].onError(refusal);
      });

      // Not an error: another turn holds the lease, so attach to it. The
      // queued draft still answers the reply whose voice was cut off.
      expect(putBackInterruptedReply).toHaveBeenCalledWith("msg2", "Hi");
      expect(result.current.error).toBeNull();
      expect(mockCreateSSEConnection).toHaveBeenCalledWith(
        "/api/v1beta/me/messages/resumestream",
        expect.objectContaining({
          body: JSON.stringify({ chat_id: "chat1" }),
        }),
      );

      // The queue is keyed by composeSessionId, which is what ChatInput's
      // existing drain reads; a chatId-keyed handoff would never be seen.
      const sessionId = useComposeSessionStore
        .getState()
        .resolveSessionId("chat1");
      expect(
        useMessageQueueStore.getState().getQueued(sessionId)?.message,
      ).toBe("Anything new?");

      // The turn this client is now watching ends: the composer unlocks, which
      // is the falling edge ChatInput's drain arms on.
      expect(result.current.isPendingResponse).toBe(true);
      await act(async () => {
        byUrl["/api/v1beta/me/messages/resumestream"].onClose();
      });
      expect(result.current.isPendingResponse).toBe(false);
    });

    it("refreshes the start link when a first submit returns 404", async () => {
      const byUrl = captureSse();
      const { result } = renderHook(() => useChatMessaging(null), {
        wrapper: TestWrapper,
      });
      await act(async () => {
        await result.current.sendMessage(
          "Hello",
          [],
          undefined,
          "retired-assistant",
        );
      });
      const url = "/api/v1beta/me/messages/submitstream";
      await act(async () => {
        byUrl[url].onError(
          new FrontendRequestError(
            "Unavailable",
            { method: "POST", url },
            { status: 404, statusText: "Not Found", body: "" },
          ),
        );
      });
      expect(mockInvalidateQueries).toHaveBeenCalledWith({
        queryKey: ["assistants", "retired-assistant"],
        exact: true,
      });
    });

    it("preserves a refused draft without attaching to a stream", async () => {
      const byUrl = captureSse();
      const { result } = renderHook(() => useChatMessaging(null), {
        wrapper: TestWrapper,
      });
      await act(async () => {
        await result.current.sendMessage("Keep my draft");
      });
      const refusal = new FrontendRequestError(
        "SSE request failed",
        { method: "POST", url: "/api/v1beta/me/messages/submitstream" },
        {
          status: 403,
          statusText: "Forbidden",
          body: JSON.stringify({ code: "budget_limit_reached" }),
        },
      );
      await act(async () => {
        byUrl["/api/v1beta/me/messages/submitstream"].onError(refusal);
      });
      const store = useComposeSessionStore.getState();
      const sessionId = store.resolveSessionId("__new-chat__");
      expect(store.takeRefusedDraft(sessionId)?.message).toBe("Keep my draft");
      expect(result.current.error).toBe(refusal);
      expect(result.current.isPendingResponse).toBe(false);
      expect(result.current.messageOrder).toHaveLength(0);
      expect(byUrl["/api/v1beta/me/messages/resumestream"]).toBeUndefined();
    });

    it("keeps what was heard of the reply for a draft the budget refused", async () => {
      const byUrl = captureSse();
      withMessages(mockMessages);
      const { result } = renderHook(() => useChatMessaging("chat1"), {
        wrapper: TestWrapper,
      });
      vi.mocked(takeInterruptedReply).mockReturnValueOnce("Hi");
      vi.mocked(putBackInterruptedReply).mockClear();
      await act(async () => {
        await result.current.sendMessage("Keep my draft");
      });
      const refusal = new FrontendRequestError(
        "SSE request failed",
        { method: "POST", url: "/api/v1beta/me/messages/submitstream" },
        {
          status: 403,
          statusText: "Forbidden",
          body: JSON.stringify({ code: "budget_limit_reached" }),
        },
      );
      await act(async () => {
        byUrl["/api/v1beta/me/messages/submitstream"].onError(refusal);
      });
      expect(putBackInterruptedReply).toHaveBeenCalledWith("msg2", "Hi");
    });

    // The `refusedFiles.every(...)` conjunct on the handoff is not a dead
    // defensive check. Audio-recording attachments reach the composer through
    // `upsertAudioTranscriptionAttachment` and never enter `useFileUploadStore`,
    // so `refusedFiles` genuinely contains `undefined` on a shipping path. The
    // test above sends with no `inputFileIds` at all, which leaves `.every`
    // vacuously true — delete the conjunct and a 409 on a send whose attachment
    // is no longer in the store queues and later re-sends the message WITHOUT
    // the attachment, silently and with no error. Nothing failed.
    it("refuses to queue a draft whose attachment it can no longer name", async () => {
      resetReactAttemptsForTest();
      const byUrl = captureSse();
      withMessages(mockMessages);
      useFileUploadStore.setState({ uploadedFiles: [] });

      const { result } = renderHook(() => useChatMessaging("chat1"), {
        wrapper: TestWrapper,
      });
      await act(async () => {
        await result.current.sendMessage("Anything new?", ["file-gone"]);
      });

      const refusal = new FrontendRequestError(
        "SSE request failed",
        { method: "POST", url: "/api/v1beta/me/messages/submitstream" },
        {
          status: 409,
          statusText: "Conflict",
          body: JSON.stringify({
            code: "generation_running",
            chat_id: "chat1",
            initiator: "user",
          }),
        },
      );
      await act(async () => {
        byUrl["/api/v1beta/me/messages/submitstream"].onError(refusal);
      });

      // A visible error the user can retry, rather than a silently shortened
      // message sent later without its attachment.
      expect(result.current.error).not.toBeNull();
      const sessionId = useComposeSessionStore
        .getState()
        .resolveSessionId("chat1");
      expect(useMessageQueueStore.getState().getQueued(sessionId)).toBeNull();
    });

    it("renders assistant deltas that arrive with no user_message_saved ahead of them", async () => {
      resetReactAttemptsForTest();
      const byUrl = captureSse();
      withMessages(mockMessages);

      const { result, rerender } = renderHook(() => useChatMessaging("chat1"), {
        wrapper: TestWrapper,
      });
      await act(async () => {
        byUrl["/api/v1beta/me/messages/resumestream"].onClose();
      });
      withMessages([...mockMessages, deliveredTip]);
      await act(async () => {
        rerender();
      });

      // `/react` calls `run_generation_after_user_message` directly, so the
      // stream opens on assistant deltas with no `user_message_saved` and no
      // `chat_created` — exactly as `resumestream` does.
      const reactStream = byUrl["/api/v1beta/me/chats/chat1/react"];
      await act(async () => {
        reactStream.onMessage({
          data: JSON.stringify({
            message_type: "assistant_message_started",
            message_id: "reaction-1",
          }),
          type: "message",
        });
        reactStream.onMessage({
          data: JSON.stringify({
            message_type: "text_delta",
            message_id: "reaction-1",
            content_index: 0,
            new_text: "Here is what the task found",
          }),
          type: "message",
        });
      });

      expect(result.current.streamingContent).toEqual([
        { content_type: "text", text: "Here is what the task found" },
      ]);
    });

    it("keeps a reaction's half answer when its stream drops, until the stored one replaces it", async () => {
      resetReactAttemptsForTest();
      const byUrl = captureSse();
      withMessages(mockMessages);

      const { result, rerender } = renderHook(() => useChatMessaging("chat1"), {
        wrapper: TestWrapper,
      });
      await act(async () => {
        byUrl["/api/v1beta/me/messages/resumestream"].onClose();
      });
      withMessages([...mockMessages, deliveredTip]);
      await act(async () => {
        rerender();
      });
      const reactStream = byUrl["/api/v1beta/me/chats/chat1/react"];
      await act(async () => {
        reactStream.onMessage({
          data: JSON.stringify({
            message_type: "assistant_message_started",
            message_id: "reaction-1",
          }),
          type: "message",
        });
        reactStream.onMessage({
          data: JSON.stringify({
            message_type: "text_delta",
            message_id: "reaction-1",
            content_index: 0,
            new_text: "Here is what",
          }),
          type: "message",
        });
      });
      let deliver: (value: unknown) => void = () => {};
      mockFetchChatMessages.mockReturnValue(
        new Promise((resolve) => {
          deliver = resolve;
        }),
      );

      await act(async () => {
        reactStream.onError(markNetworkFailure(new Error("Load failed")));
      });
      expect(result.current.messages["reaction-1"].content).toEqual([
        { content_type: "text", text: "Here is what" },
      ]);

      const stored = [
        { content_type: "text", text: "Here is what the task found" },
      ];
      await act(async () => {
        deliver({
          messages: [
            ...mockMessages,
            deliveredTip,
            {
              id: "reaction-1",
              content: stored,
              role: "assistant",
              created_at: "2023-01-01T12:06:00.000Z",
              chat_id: "chat1",
              updated_at: "2023-01-01T12:06:30.000Z",
              is_message_in_active_thread: true,
            },
          ],
        });
      });
      await waitFor(() =>
        expect(result.current.messages["reaction-1"].content).toEqual(stored),
      );
      expect(result.current.isPendingResponse).toBe(false);
      expect(result.current.error).toBeNull();
    });
  });

  // Skip this test for now
  it.skip("should handle empty chat ID", () => {
    // Override the mock for this test to return no messages for null chatId
    mockUseChatMessages.mockImplementationOnce(() => ({
      data: undefined,
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    }));

    const { result } = renderHook(() => useChatMessaging(null));

    expect(mockUseChatMessages).toHaveBeenCalledWith(
      expect.objectContaining({
        pathParams: { chatId: "" },
      }),
      expect.objectContaining({
        enabled: false,
      }),
    );
    expect(Object.keys(result.current.messages)).toHaveLength(0);
  });

  it("holds a covering app's start until a reopened chat's messages are in", () => {
    expectStartReport();
    mockUseChatMessages.mockReturnValue({
      data: undefined,
      isLoading: true,
      error: null,
      refetch: vi.fn(),
    });
    const { result, rerender } = renderHook(() => useChatMessaging("chat1"), {
      wrapper: TestWrapper,
    });
    expect(startHolds()).toEqual(["messages"]);

    mockUseChatMessages.mockReturnValue({
      data: { messages: mockMessages },
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    });
    rerender();
    expect(result.current.messageOrder).toHaveLength(2);
    expect(startHolds()).toEqual([]);
  });

  it("should convert API messages to internal message format", () => {
    const { result } = renderHook(() => useChatMessaging("chat1"), {
      wrapper: TestWrapper,
    });

    // Get the first message using messageOrder
    const firstMessageId = result.current.messageOrder[0];
    const secondMessageId = result.current.messageOrder[1];

    expect(result.current.messages[firstMessageId]).toEqual({
      id: "msg1",
      content: [{ content_type: "text", text: "Hello" }],
      role: "user",
      createdAt: "2023-01-01T12:00:00.000Z",
      updatedAt: "2023-01-01T12:00:00.000Z",
      status: "complete",
      input_files_ids: undefined,
      previous_message_id: undefined,
      sender: "user",
      authorId: "user_id",
      is_message_in_active_thread: true,
      files: undefined,
      feedback: undefined,
      error: undefined,
      mcp_servers_unavailable: undefined,
      action_facet_id: undefined,
      action_facet_args: undefined,
    });

    expect(result.current.messages[secondMessageId]).toEqual({
      id: "msg2",
      content: [{ content_type: "text", text: "Hi there" }],
      role: "assistant",
      createdAt: "2023-01-01T12:01:00.000Z",
      updatedAt: "2023-01-01T12:01:00.000Z",
      status: "complete",
      input_files_ids: undefined,
      previous_message_id: undefined,
      sender: "assistant",
      authorId: "assistant_id",
      is_message_in_active_thread: true,
      files: undefined,
      feedback: undefined,
      error: undefined,
      mcp_servers_unavailable: undefined,
      action_facet_id: undefined,
      action_facet_args: undefined,
    });
  });

  // Skip this test for now
  it.skip("should send a message", async () => {
    // Override mockUseChatMessages for this test to return no assistant messages
    mockUseChatMessages.mockReturnValueOnce({
      data: {
        messages: [
          {
            id: "msg1",
            content: [
              {
                content_type: "text" as const,
                text: "Hello",
              },
            ],
            role: "user",
            created_at: "2023-01-01T12:00:00.000Z",
            chat_id: "chat1",
            updated_at: "2023-01-01T12:00:00.000Z",
            is_message_in_active_thread: true,
          },
        ],
        stats: {
          total_count: 1,
          returned_count: 1,
          current_offset: 0,
          has_more: false,
        },
      },
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    });

    const { result } = renderHook(() => useChatMessaging("chat1"), {
      wrapper: TestWrapper,
    });

    await act(async () => {
      await result.current.sendMessage("New message");
    });

    expect(mockMutateAsync).toHaveBeenCalledWith({
      body: {
        user_message: "New message",
      },
    });
  });

  // Skip complex streaming tests that test outdated internal behavior
  it.skip("should handle streaming state when sending a message", async () => {
    // This test is testing complex internal streaming behavior that has changed
  });

  it.skip("should handle stream event processing", async () => {
    // This test is testing complex internal streaming behavior that has changed
  });

  it.skip("should handle multiple streaming text deltas incrementally", async () => {
    // This test is testing complex internal streaming behavior that has changed
  });

  it.skip("should handle a sequence of real-world SSE events", async () => {
    // This test is testing complex internal streaming behavior that has changed
  });

  it.skip("should handle chat_created event type correctly", async () => {
    // This test is testing complex internal streaming behavior that has changed
  });

  it.skip("should handle user_message_saved event type correctly", async () => {
    // This test is testing complex internal streaming behavior that has changed
  });

  it.skip("should handle SSE connection closure during streaming", async () => {
    // This test is testing complex internal streaming behavior that has changed
  });

  it.skip("should handle malformed SSE event data gracefully", async () => {
    // This test is testing complex internal streaming behavior that has changed
  });

  it.skip("should attempt to reconnect when SSE connection fails", async () => {
    // This test is testing complex internal streaming behavior that has changed
  });

  // Keep the basic functionality tests
  it("should handle SSE connection errors", async () => {
    const { result, startStreaming, triggerError } = setupChatMessagingTest();

    // Start streaming
    await startStreaming("Test error handling");

    // Trigger an SSE error
    await act(async () => {
      triggerError();
    });

    // Should reset streaming state and set an error
    expect(result.current.isStreaming).toBe(false);
    expect(result.current.error).not.toBeNull();
  });

  it("should handle explicit stream error events and reset pending state", async () => {
    const { result, startStreaming, sendSSEEvent } = setupChatMessagingTest();

    await startStreaming("Test backend error event");

    expect(result.current.isPendingResponse).toBe(true);

    await sendSSEEvent({
      message_type: "error",
      error_type: "provider_error",
      error_description: "backend stream failed",
    });

    expect(result.current.isStreaming).toBe(false);
    expect(result.current.isPendingResponse).toBe(false);
    expect(result.current.error).not.toBeNull();
    expect(String(result.current.error)).toContain("backend stream failed");
  });

  it("drops the stand-in answer when the stream ends before an answer starts", async () => {
    // A repeat of a message whose answer the server already holds replays
    // only the saved message: the answer is read with the chat, not streamed.
    const { result, startStreaming, sendSSEEvent, simulateConnectionClose } =
      setupChatMessagingTest();
    await startStreaming("Answered before");
    await sendSSEEvent({
      message_type: "user_message_saved",
      message_id: "user-answered",
      message: {
        id: "user-answered",
        role: "user",
        created_at: "2026-02-18T12:00:00.000Z",
        updated_at: "2026-02-18T12:00:00.000Z",
        content: [{ content_type: "text", text: "Answered before" }],
        input_files_ids: [],
        is_message_in_active_thread: true,
      },
    });
    const standIn = () =>
      useMessagingStore.getState().getStreaming("chat1").currentMessageId;
    expect(standIn()).toMatch(/^temp-assistant-/);
    const readsBefore = mockFetchChatMessages.mock.calls.length;

    await sendSSEEvent({ message_type: "stream_end" });
    await simulateConnectionClose();

    await waitFor(() => expect(standIn()).toBeNull());
    expect(mockFetchChatMessages.mock.calls.length).toBeGreaterThan(
      readsBefore,
    );
    expect(result.current.error).toBeNull();
  });

  it("should attempt resumestream on unexpected close while actively streaming", async () => {
    const { result, startStreaming, sendSSEEvent, simulateConnectionClose } =
      setupChatMessagingTest();

    await startStreaming("Test stale closure");

    // Move store to active streaming state.
    await sendSSEEvent({
      message_type: "assistant_message_started",
      message_id: "assistant-live-id",
    });

    expect(result.current.isStreaming).toBe(true);

    mockCreateSSEConnection.mockClear();

    // onClose should now trigger resumestream recovery instead of immediate reset.
    await simulateConnectionClose();

    expect(mockCreateSSEConnection).toHaveBeenCalledWith(
      "/api/v1beta/me/messages/resumestream",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ chat_id: "chat1" }),
      }),
    );
    expect(result.current.isStreaming).toBe(true);
    expect(result.current.error).toBeNull();
  });

  it.each([
    [
      "a send",
      (current: ReturnType<typeof useChatMessaging>) =>
        current.sendMessage("Left for a new chat"),
    ],
    [
      "an edit",
      (current: ReturnType<typeof useChatMessaging>) =>
        current.editMessage("msg1", "Edited content"),
    ],
    [
      "a regenerate",
      (current: ReturnType<typeof useChatMessaging>) =>
        current.regenerateMessage("msg2"),
    ],
  ])(
    "does not follow %s again when leaving for a new chat closes its stream",
    async (_kind, start) => {
      const { result, sendSSEEvent } = setupChatMessagingTest();
      // Like the SSE client, closing calls onClose synchronously; count
      // resumestream connections opened during that call.
      let closing = false;
      let rejoinsWhileClosing = 0;
      mockCreateSSEConnection.mockImplementation((url, callbacks) => {
        if (url.includes("/resumestream")) {
          if (closing) rejoinsWhileClosing += 1;
          return vi.fn();
        }
        sseCallbacks = callbacks;
        return vi.fn(() => {
          closing = true;
          try {
            callbacks.onClose?.();
          } finally {
            closing = false;
          }
        });
      });

      await act(async () => {
        await start(result.current);
      });
      await sendSSEEvent({
        message_type: "assistant_message_started",
        message_id: "assistant-left",
      });
      expect(result.current.isStreaming).toBe(true);

      // What "New Chat" does first.
      act(() => {
        useMessagingStore.getState().abortAllSSE();
      });

      expect(rejoinsWhileClosing).toBe(0);
      expect(result.current.error).toBeNull();
    },
  );

  it("reconciles from the server when a resume closes without completing", async () => {
    const { result, startStreaming, sendSSEEvent, simulateConnectionClose } =
      setupChatMessagingTest();

    await startStreaming("Test resume close reconcile");
    await sendSSEEvent({
      message_type: "assistant_message_started",
      message_id: "assistant-resume-close",
    });
    expect(result.current.isStreaming).toBe(true);

    // Capture the resume connection's callbacks so we can drive its onClose.
    let resumeCallbacks: { onClose?: () => void } = {};
    mockCreateSSEConnection.mockImplementation((url, callbacks) => {
      if (url.includes("/resumestream")) {
        resumeCallbacks = callbacks;
        return vi.fn();
      }
      sseCallbacks = callbacks;
      return vi.fn();
    });

    // Submit closes unexpectedly → a resume is attempted, still streaming.
    await simulateConnectionClose();
    expect(mockCreateSSEConnection).toHaveBeenCalledWith(
      "/api/v1beta/me/messages/resumestream",
      expect.objectContaining({ method: "POST" }),
    );
    expect(result.current.isStreaming).toBe(true);

    // The resume closes without ever delivering a completion event: the client
    // must reconcile and clear the turn instead of spinning forever.
    await act(async () => {
      resumeCallbacks.onClose?.();
    });
    expect(result.current.isStreaming).toBe(false);
  });

  it("should attempt resumestream on unexpected close during an edit stream", async () => {
    const { result, sendSSEEvent, simulateConnectionClose } =
      setupChatMessagingTest();

    await act(async () => {
      await result.current.editMessage("msg1", "Edited content");
    });

    await sendSSEEvent({
      message_type: "assistant_message_started",
      message_id: "assistant-edit-close",
    });
    expect(result.current.isStreaming).toBe(true);

    mockCreateSSEConnection.mockClear();

    await simulateConnectionClose();

    expect(mockCreateSSEConnection).toHaveBeenCalledWith(
      "/api/v1beta/me/messages/resumestream",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ chat_id: "chat1" }),
      }),
    );
    expect(result.current.isStreaming).toBe(true);
    expect(result.current.error).toBeNull();
  });

  it("should attempt resumestream on SSE error during an edit stream", async () => {
    const { result, sendSSEEvent, simulateConnectionError } =
      setupChatMessagingTest();

    await act(async () => {
      await result.current.editMessage("msg1", "Edited content");
    });

    await sendSSEEvent({
      message_type: "assistant_message_started",
      message_id: "assistant-edit-error",
    });
    expect(result.current.isStreaming).toBe(true);

    mockCreateSSEConnection.mockClear();

    await simulateConnectionError();

    expect(mockCreateSSEConnection).toHaveBeenCalledWith(
      "/api/v1beta/me/messages/resumestream",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ chat_id: "chat1" }),
      }),
    );
    expect(result.current.isStreaming).toBe(true);
    expect(result.current.error).toBeNull();
  });

  describe("when the connection drops mid-answer", () => {
    const offlineFailure = () =>
      markNetworkFailure(new Error("Network error (Failed to fetch)"));
    const hangUntilAborted = (_variables: unknown, signal?: AbortSignal) =>
      new Promise<never>((_resolve, reject) => {
        signal?.addEventListener("abort", () =>
          reject(new Error("Network error (aborted)")),
        );
      });
    // Every size the store shows for the answer, one per store update.
    const watchAnswer = (messageId: string) => {
      const sizes: number[] = [];
      const record = () => {
        const shown = useMessagingStore
          .getState()
          .getRenderableMessages("chat1")[messageId] as Message | undefined;
        sizes.push(shown ? contentSize(shown.content) : -1);
      };
      record();
      const unsubscribe = useMessagingStore.subscribe(record);
      return {
        sizes,
        stop: unsubscribe,
        neverShrank: () =>
          sizes.every((size, index) => index === 0 || size >= sizes[index - 1]),
      };
    };
    const streamEvent = (data: object) => ({
      type: "message",
      data: JSON.stringify(data),
    });

    // What reached the server, in order: stops and new turns.
    const recordRequests = () => {
      const requests: string[] = [];
      mockFetchAbortMessageStream.mockImplementation(async () => {
        requests.push("abort");
        return { abort_requested: true };
      });
      mockCreateSSEConnection.mockImplementation((url: string, options) => {
        requests.push(url.split("/").pop() ?? url);
        if (!url.includes("/resumestream")) sseCallbacks = options;
        return vi.fn();
      });
      return requests;
    };
    type ResumeOptions = {
      onMessage?: (event: { data: string; type: string }) => void;
      onError?: (error: Error) => void;
      onClose?: () => void;
      onOpen?: () => void;
      idleTimeoutMs?: number;
    };

    const startDroppedAnswer = async (
      drop: Error | Event = new Event("error"),
    ) => {
      const harness = setupChatMessagingTest();
      const resumeCalls: ResumeOptions[] = [];
      mockCreateSSEConnection.mockImplementation((url, callbacks) => {
        if (url.includes("/resumestream")) {
          resumeCalls.push(callbacks);
          return vi.fn();
        }
        sseCallbacks = callbacks;
        return vi.fn();
      });
      await harness.startStreaming();
      await harness.sendSSEEvent({
        message_type: "assistant_message_started",
        message_id: "assistant-dropped",
      });
      await harness.sendSSEEvent({
        message_type: "text_delta",
        message_id: "assistant-dropped",
        content_index: 0,
        new_text: "read so far",
      });
      await act(async () => {
        sseCallbacks.onError?.(drop);
      });
      return { ...harness, resumeCalls };
    };

    const failLastResume = async (
      resumeCalls: ResumeOptions[],
      error: Error,
    ) => {
      await act(async () => {
        resumeCalls[resumeCalls.length - 1].onError?.(error);
      });
    };

    it("keeps the answer streaming and reattaches once the network is back", async () => {
      let networkBack: () => void = () => {};
      const waitUntilOnline = vi
        .spyOn(connectivity, "waitUntilOnline")
        .mockImplementation(
          () =>
            new Promise<void>((resolve) => {
              networkBack = resolve;
            }),
        );
      try {
        const { result, resumeCalls } = await startDroppedAnswer();
        expect(resumeCalls).toHaveLength(1);
        expect(result.current.messages["assistant-dropped"].content).toEqual([
          { content_type: "text", text: "read so far" },
        ]);

        await failLastResume(
          resumeCalls,
          markNetworkFailure(new Error("Failed to fetch")),
        );
        expect(result.current.isStreaming).toBe(true);
        expect(result.current.error).toBeNull();
        expect(resumeCalls).toHaveLength(1);

        await act(async () => {
          networkBack();
        });
        await waitFor(() => expect(resumeCalls).toHaveLength(2));
        expect(mockCreateSSEConnection).toHaveBeenLastCalledWith(
          "/api/v1beta/me/messages/resumestream",
          expect.objectContaining({
            body: JSON.stringify({ chat_id: "chat1" }),
          }),
        );
        expect(result.current.error).toBeNull();
      } finally {
        waitUntilOnline.mockRestore();
      }
    });

    it("never shows less of an answer while its reattached stream replays it", async () => {
      const { resumeCalls } = await startDroppedAnswer();
      const answer = watchAnswer("assistant-dropped");
      const replay = async (data: object) => {
        await act(async () => {
          resumeCalls[0].onMessage?.(streamEvent(data));
        });
      };
      const delta = (text: string) => ({
        message_type: "text_delta",
        message_id: "assistant-dropped",
        content_index: 0,
        new_text: text,
      });

      await replay({
        message_type: "assistant_message_started",
        message_id: "assistant-dropped",
      });
      await replay(delta("read "));
      await replay(delta("so far"));
      await replay(delta(", and the rest"));
      await replay({
        message_type: "assistant_message_completed",
        message_id: "assistant-dropped",
        content: [{ content_type: "text", text: "read so far, and the rest" }],
      });
      await act(async () => {
        resumeCalls[0].onClose?.();
      });
      answer.stop();

      expect(answer.sizes).not.toContain(-1);
      expect(answer.neverShrank()).toBe(true);
    });

    it("does not leave the chat locked when a finished answer's completion refetch fails, and reads it again once back", async () => {
      let networkBack: () => void = () => {};
      const waitUntilOnline = vi
        .spyOn(connectivity, "waitUntilOnline")
        .mockImplementation(
          () =>
            new Promise<void>((resolve) => {
              networkBack = resolve;
            }),
        );
      try {
        const harness = setupChatMessagingTest();
        await harness.startStreaming();
        await harness.sendSSEEvent({
          message_type: "assistant_message_started",
          message_id: "assistant-done",
        });
        const finished = [{ content_type: "text", text: "the whole answer" }];
        mockFetchChatMessages.mockRejectedValueOnce(offlineFailure());
        await harness.sendSSEEvent({
          message_type: "assistant_message_completed",
          message_id: "assistant-done",
          content: finished,
        });

        await waitFor(() =>
          expect(harness.result.current.isPendingResponse).toBe(false),
        );
        expect(
          harness.result.current.messages["assistant-done"].content,
        ).toEqual(finished);

        const readsBefore = mockFetchChatMessages.mock.calls.length;
        await act(async () => {
          networkBack();
        });
        await waitFor(() =>
          expect(mockFetchChatMessages.mock.calls.length).toBe(readsBefore + 1),
        );
      } finally {
        waitUntilOnline.mockRestore();
      }
    });

    it("shows the saved copy of a reattached voice reply once it finished, even when it is shorter", async () => {
      const harness = setupChatMessagingTest();
      const resumeCalls: ResumeOptions[] = [];
      mockCreateSSEConnection.mockImplementation((url, callbacks) => {
        if (url.includes("/resumestream")) {
          resumeCalls.push(callbacks);
          return vi.fn();
        }
        sseCallbacks = callbacks;
        return vi.fn();
      });
      await harness.startStreaming();
      const spoken = (text: string) => ({
        message_type: "spoken_delta",
        message_id: "assistant-voice",
        content_index: 1,
        new_text: text,
      });
      const written = (text: string) => ({
        message_type: "text_delta",
        message_id: "assistant-voice",
        content_index: 0,
        new_text: text,
      });
      await harness.sendSSEEvent({
        message_type: "assistant_message_started",
        message_id: "assistant-voice",
      });
      await harness.sendSSEEvent(written("Done, I added"));
      await harness.sendSSEEvent(spoken("Done, I added the paragraph."));
      await act(async () => {
        sseCallbacks.onError?.(
          markNetworkFailure(new Error("Failed to fetch")),
        );
      });
      const replay = async (data: object) => {
        await act(async () => {
          resumeCalls[0].onMessage?.(streamEvent(data));
        });
      };

      // The saved reply drops the spoken part that the written text repeats.
      const saved = [
        { content_type: "text", text: "Done, I added the paragraph." },
      ];
      mockFetchChatMessages.mockResolvedValueOnce({
        messages: [
          ...mockMessages,
          {
            id: "assistant-voice",
            content: saved,
            role: "assistant",
            created_at: "2023-01-01T12:02:00.000Z",
            chat_id: "chat1",
            updated_at: "2023-01-01T12:02:30.000Z",
            is_message_in_active_thread: true,
          },
        ],
      });
      await replay({
        message_type: "assistant_message_started",
        message_id: "assistant-voice",
      });
      await replay(written("Done, I added the paragraph."));
      await replay(spoken("Done, I added the paragraph."));
      await replay({
        message_type: "assistant_message_completed",
        message_id: "assistant-voice",
        content: saved,
      });
      await act(async () => {
        resumeCalls[0].onClose?.();
      });

      await waitFor(() =>
        expect(
          harness.result.current.messages["assistant-voice"].content,
        ).toEqual(saved),
      );
    });

    it("does not leave the chat locked when a reattached answer's completion refetch fails", async () => {
      const waitUntilOnline = vi
        .spyOn(connectivity, "waitUntilOnline")
        .mockReturnValue(new Promise<void>(() => {}));
      try {
        const { result, resumeCalls } = await startDroppedAnswer();
        mockFetchChatMessages.mockRejectedValueOnce(offlineFailure());
        const finished = [
          { content_type: "text", text: "read so far, and the rest" },
        ];
        await act(async () => {
          resumeCalls[0].onMessage?.(
            streamEvent({
              message_type: "assistant_message_completed",
              message_id: "assistant-dropped",
              content: finished,
            }),
          );
        });
        await act(async () => {
          resumeCalls[0].onClose?.();
        });

        await waitFor(() =>
          expect(result.current.isPendingResponse).toBe(false),
        );
        expect(result.current.messages["assistant-dropped"].content).toEqual(
          finished,
        );
      } finally {
        waitUntilOnline.mockRestore();
      }
    });

    it("keeps a reattached answer on screen until the completion refetch has it", async () => {
      const { result, resumeCalls } = await startDroppedAnswer();
      mockFetchChatMessages.mockReturnValue(new Promise(() => {}));
      const finished = [
        { content_type: "text", text: "read so far, and the rest" },
      ];

      await act(async () => {
        resumeCalls[0].onMessage?.({
          type: "message",
          data: JSON.stringify({
            message_type: "assistant_message_completed",
            message_id: "assistant-dropped",
            content: finished,
          }),
        });
      });
      await act(async () => {
        resumeCalls[0].onClose?.();
      });

      expect(result.current.messages["assistant-dropped"].content).toEqual(
        finished,
      );
    });

    it("ends the turn when the user stops it while waiting for the network", async () => {
      let networkBack: () => void = () => {};
      const waitUntilOnline = vi
        .spyOn(connectivity, "waitUntilOnline")
        .mockImplementation(
          () =>
            new Promise<void>((resolve) => {
              networkBack = resolve;
            }),
        );
      try {
        const { result, resumeCalls } = await startDroppedAnswer();
        await failLastResume(
          resumeCalls,
          markNetworkFailure(new Error("Failed to fetch")),
        );
        expect(result.current.isStreaming).toBe(true);

        await act(async () => {
          result.current.cancelMessage();
        });
        expect(result.current.isStreaming).toBe(false);
        expect(mockFetchAbortMessageStream).toHaveBeenCalledTimes(1);

        await act(async () => {
          networkBack();
        });
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(resumeCalls).toHaveLength(1);
      } finally {
        waitUntilOnline.mockRestore();
      }
    });

    it("stops watching for silence after repeated stalls within one answer", async () => {
      const waitUntilOnline = vi
        .spyOn(connectivity, "waitUntilOnline")
        .mockResolvedValue(undefined);
      try {
        const { resumeCalls } = await startDroppedAnswer();
        expect(resumeCalls[0].idleTimeoutMs).toBeGreaterThan(0);

        for (let stall = 1; stall <= 3; stall += 1) {
          await failLastResume(
            resumeCalls,
            markStalledStream(new Error("SSE stream stalled")),
          );
          await waitFor(() => expect(resumeCalls).toHaveLength(stall + 1));
        }

        expect(resumeCalls[2].idleTimeoutMs).toBeGreaterThan(0);
        expect(resumeCalls[3].idleTimeoutMs).toBeUndefined();
      } finally {
        waitUntilOnline.mockRestore();
      }
    });

    it("gives up after repeated failed reconnects while the network looks fine", async () => {
      const waitUntilOnline = vi
        .spyOn(connectivity, "waitUntilOnline")
        .mockResolvedValue(undefined);
      try {
        const { result, resumeCalls } = await startDroppedAnswer(
          markNetworkFailure(new Error("Failed to fetch")),
        );

        for (let retry = 1; retry <= 5; retry += 1) {
          await failLastResume(
            resumeCalls,
            markNetworkFailure(new Error("Failed to fetch")),
          );
          await waitFor(() => expect(resumeCalls).toHaveLength(retry + 1));
        }
        await failLastResume(
          resumeCalls,
          markNetworkFailure(new Error("Failed to fetch")),
        );

        // The sixth failed reattach is not retried; it ends the turn.
        expect(waitUntilOnline).toHaveBeenCalledTimes(5);
        expect(result.current.isStreaming).toBe(false);
      } finally {
        waitUntilOnline.mockRestore();
      }
    });

    it("still fails a resume that the server refused", async () => {
      const waitUntilOnline = vi.spyOn(connectivity, "waitUntilOnline");
      try {
        const { result, resumeCalls } = await startDroppedAnswer();
        await failLastResume(
          resumeCalls,
          new Error("SSE request failed: 500 Internal Server Error"),
        );

        expect(waitUntilOnline).not.toHaveBeenCalled();
        expect(result.current.isStreaming).toBe(false);
      } finally {
        waitUntilOnline.mockRestore();
      }
    });

    it("ends the turn at once when stopped while offline, even mid-reconnect", async () => {
      const getStatus = vi
        .spyOn(connectivity, "getStatus")
        .mockReturnValue("offline");
      const waitUntilOnline = vi
        .spyOn(connectivity, "waitUntilOnline")
        .mockReturnValue(new Promise<void>(() => {}));
      try {
        const cancelResume = vi.fn();
        const harness = setupChatMessagingTest();
        const { result } = harness;
        mockCreateSSEConnection.mockImplementation((url, callbacks) => {
          if (url.includes("/resumestream")) {
            return cancelResume;
          }
          sseCallbacks = callbacks;
          return vi.fn();
        });
        await harness.startStreaming();
        await harness.sendSSEEvent({
          message_type: "assistant_message_started",
          message_id: "assistant-dropped",
        });
        await harness.simulateConnectionError();
        expect(result.current.isStreaming).toBe(true);

        await act(async () => {
          result.current.cancelMessage();
        });

        expect(result.current.isStreaming).toBe(false);
        expect(cancelResume).toHaveBeenCalled();
      } finally {
        getStatus.mockRestore();
        waitUntilOnline.mockRestore();
      }
    });

    it("does not reattach the answer it just stopped when closing the stream", async () => {
      const getStatus = vi
        .spyOn(connectivity, "getStatus")
        .mockReturnValue("offline");
      try {
        const harness = setupChatMessagingTest();
        let resumes = 0;
        mockCreateSSEConnection.mockImplementation((url, callbacks) => {
          if (url.includes("/resumestream")) {
            resumes += 1;
            return vi.fn();
          }
          sseCallbacks = callbacks;
          // Like the real client: closing reports the close synchronously.
          return () => callbacks.onClose?.();
        });
        await harness.startStreaming();
        await harness.sendSSEEvent({
          message_type: "assistant_message_started",
          message_id: "assistant-stopped",
        });
        await harness.sendSSEEvent({
          message_type: "text_delta",
          message_id: "assistant-stopped",
          content_index: 0,
          new_text: "partial answer",
        });
        // The answer's row exists from the start of the turn, so an earlier
        // fetch holds an empty copy of it; offline, no refetch replaces it.
        mockFetchChatMessages.mockReturnValue(new Promise(() => {}));
        await act(async () => {
          const messaging = useMessagingStore.getState();
          messaging.setApiMessages(
            [
              ...Object.values(messaging.getApiMessages("chat1")),
              {
                id: "assistant-stopped",
                role: "assistant",
                content: [],
                createdAt: "2026-02-18T12:00:01.000Z",
                status: "complete",
              },
            ],
            "chat1",
          );
        });

        await act(async () => {
          harness.result.current.cancelMessage();
        });

        expect(harness.result.current.isStreaming).toBe(false);
        expect(harness.result.current.isPendingResponse).toBe(false);
        expect(resumes).toBe(0);
        expect(
          harness.result.current.messages["assistant-stopped"].content,
        ).toEqual([{ content_type: "text", text: "partial answer" }]);
      } finally {
        getStatus.mockRestore();
      }
    });

    it("keeps the text read so far until the server has saved the stopped answer", async () => {
      const getStatus = vi
        .spyOn(connectivity, "getStatus")
        .mockReturnValue("offline");
      try {
        const harness = setupChatMessagingTest();
        await harness.startStreaming();
        await harness.sendSSEEvent({
          message_type: "assistant_message_started",
          message_id: "assistant-stopped",
        });
        await harness.sendSSEEvent({
          message_type: "text_delta",
          message_id: "assistant-stopped",
          content_index: 0,
          new_text: "partial answer",
        });
        mockFetchChatMessages.mockReturnValue(new Promise(() => {}));
        await act(async () => {
          harness.result.current.cancelMessage();
        });

        const serverCopy = (text: string) => ({
          id: "assistant-stopped",
          role: "assistant" as const,
          content: text ? [{ content_type: "text" as const, text }] : [],
          createdAt: "2026-02-18T12:00:01.000Z",
          status: "complete" as const,
        });
        const refetch = async (text: string) => {
          await act(async () => {
            const messaging = useMessagingStore.getState();
            messaging.setApiMessages(
              [
                ...Object.values(messaging.getApiMessages("chat1")).filter(
                  (message) => message.id !== "assistant-stopped",
                ),
                serverCopy(text),
              ],
              "chat1",
            );
          });
        };

        // Back online, the chat is read before the server saved the stop.
        await refetch("");
        expect(
          harness.result.current.messages["assistant-stopped"].content,
        ).toEqual([{ content_type: "text", text: "partial answer" }]);

        await refetch("partial answer, and what the server wrote meanwhile");
        expect(
          harness.result.current.messages["assistant-stopped"].content,
        ).toEqual([
          {
            content_type: "text",
            text: "partial answer, and what the server wrote meanwhile",
          },
        ]);
      } finally {
        getStatus.mockRestore();
      }
    });

    it("keeps the text read so far through the next turn until the server's copy catches up", async () => {
      const getStatus = vi
        .spyOn(connectivity, "getStatus")
        .mockReturnValue("offline");
      try {
        const harness = setupChatMessagingTest();
        await harness.startStreaming();
        await harness.sendSSEEvent({
          message_type: "assistant_message_started",
          message_id: "assistant-stopped",
        });
        await harness.sendSSEEvent({
          message_type: "text_delta",
          message_id: "assistant-stopped",
          content_index: 0,
          new_text: "partial answer",
        });
        await act(async () => {
          harness.result.current.cancelMessage();
        });
        getStatus.mockReturnValue("online");
        const stopped = watchAnswer("assistant-stopped");

        // Back online, the chat is read before the server saved the stop.
        await act(async () => {
          const messaging = useMessagingStore.getState();
          messaging.setApiMessages(
            [
              ...Object.values(messaging.getApiMessages("chat1")),
              {
                id: "assistant-stopped",
                role: "assistant",
                content: [],
                createdAt: "2026-02-18T12:00:01.000Z",
                status: "complete",
              },
            ],
            "chat1",
          );
        });
        await act(async () => {
          await harness.result.current.sendMessage("Next question");
        });
        await harness.sendSSEEvent({
          message_type: "assistant_message_started",
          message_id: "assistant-next",
        });
        stopped.stop();

        expect(
          harness.result.current.messages["assistant-stopped"].content,
        ).toEqual([{ content_type: "text", text: "partial answer" }]);
        expect(stopped.sizes).not.toContain(-1);
        expect(stopped.neverShrank()).toBe(true);
      } finally {
        getStatus.mockRestore();
      }
    });

    it("reads the chat once after a stop that reached the server late", async () => {
      let networkBack: () => void = () => {};
      const waitUntilOnline = vi
        .spyOn(connectivity, "waitUntilOnline")
        .mockImplementation(
          () =>
            new Promise<void>((resolve) => {
              networkBack = resolve;
            }),
        );
      mockFetchAbortMessageStream.mockRejectedValueOnce(offlineFailure());
      try {
        const { result } = await startDroppedAnswer();
        await act(async () => {
          result.current.cancelMessage();
        });
        await waitFor(() => expect(result.current.isStreaming).toBe(false));
        const readsBefore = mockFetchChatMessages.mock.calls.length;

        await act(async () => {
          networkBack();
        });
        await waitFor(() =>
          expect(mockFetchAbortMessageStream).toHaveBeenCalledTimes(2),
        );
        await waitFor(() =>
          expect(mockFetchChatMessages.mock.calls.length).toBe(readsBefore + 1),
        );
      } finally {
        waitUntilOnline.mockRestore();
      }
    });

    it("ends the turn when the stop request cannot reach the server, and sends it again once back", async () => {
      let networkBack: () => void = () => {};
      const waitUntilOnline = vi
        .spyOn(connectivity, "waitUntilOnline")
        .mockImplementation(
          () =>
            new Promise<void>((resolve) => {
              networkBack = resolve;
            }),
        );
      mockFetchAbortMessageStream.mockRejectedValueOnce(offlineFailure());
      try {
        const { result } = await startDroppedAnswer();
        expect(result.current.isStreaming).toBe(true);

        await act(async () => {
          result.current.cancelMessage();
        });
        await waitFor(() => expect(result.current.isStreaming).toBe(false));
        expect(mockFetchAbortMessageStream).toHaveBeenCalledTimes(1);

        await act(async () => {
          networkBack();
        });
        await waitFor(() =>
          expect(mockFetchAbortMessageStream).toHaveBeenCalledTimes(2),
        );
      } finally {
        waitUntilOnline.mockRestore();
      }
    });

    it("ends the turn when the stop request hangs", async () => {
      mockFetchAbortMessageStream.mockImplementationOnce(hangUntilAborted);
      const { result } = await startDroppedAnswer();
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      try {
        await act(async () => {
          result.current.cancelMessage();
        });
        expect(result.current.isStreaming).toBe(true);

        await act(async () => {
          await vi.advanceTimersByTimeAsync(3_000);
        });
        expect(result.current.isStreaming).toBe(false);
      } finally {
        vi.useRealTimers();
      }
    });

    // Offline: the stop fails, and the network comes back before anything
    // notices. The user tries everything that starts a turn meanwhile.
    it("starts nothing new in the chat while its stop is on the way, and never sends the stop after a newer turn", async () => {
      const waits: Array<() => void> = [];
      const waitUntilOnline = vi
        .spyOn(connectivity, "waitUntilOnline")
        .mockImplementation(
          () =>
            new Promise<void>((resolve) => {
              waits.push(resolve);
            }),
        );
      try {
        const { result } = await startDroppedAnswer();
        mockFetchAbortMessageStream.mockRejectedValueOnce(offlineFailure());
        await act(async () => {
          result.current.cancelMessage();
        });
        await waitFor(() => expect(result.current.isStreaming).toBe(false));
        const requests = recordRequests();
        const userMessages = () =>
          Object.values(result.current.messages).filter(
            (message) => message.role === "user",
          ).length;
        const usersBefore = userMessages();

        expect(result.current.isPendingResponse).toBe(true);
        await act(async () => {
          await result.current.sendMessage("Next question");
          await result.current.regenerateMessage("assistant-dropped");
          await result.current.editMessage("msg1", "Edited question");
        });
        expect(requests).toEqual([]);
        expect(userMessages()).toBe(usersBefore);

        await act(async () => {
          waits.splice(0).forEach((resolve) => resolve());
        });
        await waitFor(() =>
          expect(result.current.isPendingResponse).toBe(false),
        );
        await act(async () => {
          await result.current.sendMessage("Next question");
        });
        await act(async () => {
          waits.splice(0).forEach((resolve) => resolve());
        });
        expect(requests).toEqual(["abort", "submitstream"]);
      } finally {
        waitUntilOnline.mockRestore();
      }
    });

    it("keeps the chat busy until a hanging stop is delivered, and never sends it after a newer turn", async () => {
      const waitUntilOnline = vi
        .spyOn(connectivity, "waitUntilOnline")
        .mockResolvedValue(undefined);
      const { result } = await startDroppedAnswer();
      mockFetchAbortMessageStream.mockImplementationOnce(hangUntilAborted);
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      try {
        await act(async () => {
          result.current.cancelMessage();
        });
        await act(async () => {
          await vi.advanceTimersByTimeAsync(3_000);
        });
        expect(result.current.isStreaming).toBe(false);
        expect(result.current.isPendingResponse).toBe(true);

        const requests = recordRequests();
        await act(async () => {
          await result.current.sendMessage("Next question");
        });
        expect(requests).toEqual([]);

        // It timed out, so it goes out again; only then can the chat send.
        await act(async () => {
          await vi.advanceTimersByTimeAsync(7_000);
        });
        expect(requests).toEqual(["abort"]);
        expect(result.current.isPendingResponse).toBe(false);

        await act(async () => {
          await result.current.sendMessage("Next question");
          await vi.advanceTimersByTimeAsync(20_000);
        });
        expect(requests).toEqual(["abort", "submitstream"]);
      } finally {
        vi.useRealTimers();
        waitUntilOnline.mockRestore();
      }
    });

    it("keeps trying a stop until it is delivered", async () => {
      const waits: Array<() => void> = [];
      const waitUntilOnline = vi
        .spyOn(connectivity, "waitUntilOnline")
        .mockImplementation(
          () =>
            new Promise<void>((resolve) => {
              waits.push(resolve);
            }),
        );
      try {
        const { result } = await startDroppedAnswer();
        mockFetchAbortMessageStream
          .mockRejectedValueOnce(offlineFailure())
          .mockRejectedValueOnce(offlineFailure());
        await act(async () => {
          result.current.cancelMessage();
        });
        for (const calls of [2, 3]) {
          await act(async () => {
            waits.splice(0).forEach((resolve) => resolve());
          });
          await waitFor(() =>
            expect(mockFetchAbortMessageStream).toHaveBeenCalledTimes(calls),
          );
        }
        await waitFor(() =>
          expect(result.current.isPendingResponse).toBe(false),
        );
      } finally {
        waitUntilOnline.mockRestore();
      }
    });

    it("shows the stored answer without an error when it finished while offline", async () => {
      const { result, resumeCalls } = await startDroppedAnswer();
      await failLastResume(
        resumeCalls,
        new FrontendRequestError(
          "SSE request failed: No active generation task found for this chat",
          { method: "POST", url: "/api/v1beta/me/messages/resumestream" },
          { status: 404, statusText: "Not Found" },
        ),
      );

      expect(result.current.isStreaming).toBe(false);
      expect(result.current.error).toBeNull();
    });

    describe("a break that outlasts the answer", () => {
      const generationGone = () =>
        new FrontendRequestError(
          "SSE request failed: No active generation task found for this chat",
          { method: "POST", url: "/api/v1beta/me/messages/resumestream" },
          { status: 404, statusText: "Not Found" },
        );
      const stored: ContentPart[] = [
        { content_type: "text", text: "read so far, and the end" },
      ];
      const storedAnswer = {
        id: "assistant-dropped",
        content: stored,
        role: "assistant",
        created_at: "2023-01-01T12:02:00.000Z",
        chat_id: "chat1",
        updated_at: "2023-01-01T12:02:30.000Z",
        is_message_in_active_thread: true,
      };

      // The network comes back after the server finished: the reattach the
      // reconnect opens finds nothing running.
      const reconnectAfterTheAnswerFinished = async () => {
        let networkBack: () => void = () => {};
        const waitUntilOnline = vi
          .spyOn(connectivity, "waitUntilOnline")
          .mockImplementation(
            () =>
              new Promise<void>((resolve) => {
                networkBack = resolve;
              }),
          );
        const harness = await startDroppedAnswer(
          markNetworkFailure(new Error("Load failed")),
        );
        await failLastResume(
          harness.resumeCalls,
          markNetworkFailure(new Error("Load failed")),
        );
        await act(async () => {
          networkBack();
        });
        await waitFor(() => expect(harness.resumeCalls).toHaveLength(2));
        return { ...harness, restore: () => waitUntilOnline.mockRestore() };
      };

      it("shows the stored answer by itself", async () => {
        const { result, resumeCalls, restore } =
          await reconnectAfterTheAnswerFinished();
        try {
          const readsBefore = mockFetchChatMessages.mock.calls.length;
          mockFetchChatMessages.mockResolvedValue({
            messages: [...mockMessages, storedAnswer],
          });
          await failLastResume(resumeCalls, generationGone());

          await waitFor(() =>
            expect(
              result.current.messages["assistant-dropped"].content,
            ).toEqual(stored),
          );
          expect(mockFetchChatMessages.mock.calls.length).toBe(readsBefore + 1);
          expect(result.current.isPendingResponse).toBe(false);
          expect(result.current.error).toBeNull();
          // Nothing is running, so nothing opens another reattach.
          expect(resumeCalls).toHaveLength(2);
          expect(
            useGenerationStatusStore.getState().statusByChatId.chat1?.kind,
          ).not.toBe("running");
        } finally {
          restore();
        }
      });

      it("keeps the half answer on screen until the stored one replaces it", async () => {
        const { resumeCalls, restore } =
          await reconnectAfterTheAnswerFinished();
        try {
          let deliver: (value: unknown) => void = () => {};
          mockFetchChatMessages.mockReturnValue(
            new Promise((resolve) => {
              deliver = resolve;
            }),
          );
          const answer = watchAnswer("assistant-dropped");
          await failLastResume(resumeCalls, generationGone());
          await act(async () => {
            deliver({ messages: [...mockMessages, storedAnswer] });
          });
          answer.stop();

          expect(answer.sizes).not.toContain(-1);
          expect(answer.neverShrank()).toBe(true);
          expect(answer.sizes.at(-1)).toBe(contentSize(stored));
        } finally {
          restore();
        }
      });

      it("reads the chat when the reattached stream ends without a completion", async () => {
        const { result, resumeCalls, restore } =
          await reconnectAfterTheAnswerFinished();
        try {
          const readsBefore = mockFetchChatMessages.mock.calls.length;
          mockFetchChatMessages.mockResolvedValue({
            messages: [...mockMessages, storedAnswer],
          });
          const answer = watchAnswer("assistant-dropped");
          await act(async () => {
            resumeCalls[1].onClose?.();
          });

          await waitFor(() =>
            expect(
              result.current.messages["assistant-dropped"].content,
            ).toEqual(stored),
          );
          answer.stop();
          expect(mockFetchChatMessages.mock.calls.length).toBe(readsBefore + 1);
          expect(answer.sizes).not.toContain(-1);
          expect(result.current.isPendingResponse).toBe(false);
        } finally {
          restore();
        }
      });

      it("reads the answer's own chat when the user moved to another one meanwhile", async () => {
        let networkBack: () => void = () => {};
        const waitUntilOnline = vi
          .spyOn(connectivity, "waitUntilOnline")
          .mockImplementation(
            () =>
              new Promise<void>((resolve) => {
                networkBack = resolve;
              }),
          );
        try {
          const resumeCalls: ResumeOptions[] = [];
          mockCreateSSEConnection.mockImplementation((url, callbacks) => {
            if (url.includes("/resumestream")) {
              // Entering each chat opens one too; only chat1's matter here.
              if (callbacks.body === JSON.stringify({ chat_id: "chat1" })) {
                resumeCalls.push(callbacks);
              }
              return vi.fn();
            }
            sseCallbacks = callbacks;
            return vi.fn();
          });
          const { result, rerender } = renderHook<
            ReturnType<typeof useChatMessaging>,
            { chatId: string }
          >(({ chatId }) => useChatMessaging(chatId), {
            wrapper: TestWrapper,
            initialProps: { chatId: "chat1" },
          });
          await act(async () => {
            await result.current.sendMessage("Test message");
          });
          await act(async () => {
            sseCallbacks.onMessage?.(
              streamEvent({
                message_type: "assistant_message_started",
                message_id: "assistant-dropped",
              }),
            );
            sseCallbacks.onError?.(
              markNetworkFailure(new Error("Load failed")),
            );
          });
          await failLastResume(
            resumeCalls,
            markNetworkFailure(new Error("Load failed")),
          );
          const reattachesBefore = resumeCalls.length;
          rerender({ chatId: "chat2" });
          await act(async () => {
            networkBack();
          });
          await waitFor(() =>
            expect(resumeCalls).toHaveLength(reattachesBefore + 1),
          );

          mockFetchChatMessages.mockClear();
          mockFetchChatMessages.mockResolvedValue({
            messages: [...mockMessages, storedAnswer],
          });
          await failLastResume(resumeCalls, generationGone());

          await waitFor(() =>
            expect(
              (
                useMessagingStore.getState().getRenderableMessages("chat1")[
                  "assistant-dropped"
                ] as Message | undefined
              )?.content,
            ).toEqual(stored),
          );
          expect(mockFetchChatMessages).toHaveBeenCalledWith({
            pathParams: { chatId: "chat1" },
          });
          rerender({ chatId: "chat1" });
          expect(result.current.isPendingResponse).toBe(false);
        } finally {
          waitUntilOnline.mockRestore();
        }
      });

      it.each([
        ["closes", (call: ResumeOptions) => call.onClose?.()],
        [
          "fails with a 502",
          (call: ResumeOptions) =>
            call.onError?.(
              new FrontendRequestError(
                "SSE request failed: 502 Bad Gateway",
                { method: "POST", url: "/api/v1beta/me/messages/resumestream" },
                { status: 502, statusText: "Bad Gateway" },
              ),
            ),
        ],
      ])(
        "keeps streaming an answer still running when the reattach %s and the next one takes over",
        async (_ending, endReattach) => {
          const { result, resumeCalls, restore } =
            await reconnectAfterTheAnswerFinished();
          try {
            let deliver: (value: unknown) => void = () => {};
            mockFetchChatMessages.mockReturnValue(
              new Promise((resolve) => {
                deliver = resolve;
              }),
            );
            await act(async () => {
              endReattach(resumeCalls[1]);
            });
            await waitFor(() => expect(resumeCalls).toHaveLength(3));
            const live = resumeCalls[2];
            await act(async () => {
              live.onOpen?.();
            });
            const delta = (newText: string) =>
              live.onMessage?.(
                streamEvent({
                  message_type: "text_delta",
                  message_id: "assistant-dropped",
                  content_index: 0,
                  new_text: newText,
                }),
              );
            await act(async () => {
              live.onMessage?.(
                streamEvent({
                  message_type: "assistant_message_started",
                  message_id: "assistant-dropped",
                }),
              );
              delta("read so far, and more");
            });
            // The server made the answer's row when it started.
            await act(async () => {
              deliver({
                messages: [...mockMessages, { ...storedAnswer, content: [] }],
              });
            });
            await act(async () => {
              delta(" and the live end");
            });

            expect(
              result.current.messages["assistant-dropped"].content,
            ).toEqual([
              {
                content_type: "text",
                text: "read so far, and more and the live end",
              },
            ]);
            expect(result.current.isStreaming).toBe(true);
            expect(result.current.isPendingResponse).toBe(true);
            expect(result.current.error).toBeNull();
          } finally {
            restore();
          }
        },
      );

      it("reads the stored answer again when the person comes back to the page", async () => {
        const { result, resumeCalls, restore } =
          await reconnectAfterTheAnswerFinished();
        try {
          mockFetchChatMessages.mockRejectedValue(
            new FrontendRequestError(
              "Bad Gateway",
              { method: "GET", url: "/api/v1beta/me/chats/chat1/messages" },
              { status: 502, statusText: "Bad Gateway" },
            ),
          );
          await failLastResume(resumeCalls, generationGone());
          await waitFor(() =>
            expect(result.current.isPendingResponse).toBe(false),
          );

          mockFetchChatMessages.mockReset().mockResolvedValue({
            messages: [...mockMessages, storedAnswer],
          });
          await act(async () => {
            setPageVisibility("visible");
          });
          await waitFor(() =>
            expect(
              result.current.messages["assistant-dropped"].content,
            ).toEqual(stored),
          );
          await act(async () => {
            window.dispatchEvent(new Event("focus"));
          });
          expect(mockFetchChatMessages).toHaveBeenCalledTimes(1);
        } finally {
          vi.restoreAllMocks();
          restore();
        }
      });

      it("keeps the half answer when the stored one cannot be read yet", async () => {
        const { result, resumeCalls, restore } =
          await reconnectAfterTheAnswerFinished();
        try {
          mockFetchChatMessages.mockRejectedValue(offlineFailure());
          await failLastResume(resumeCalls, generationGone());

          await waitFor(() =>
            expect(result.current.isPendingResponse).toBe(false),
          );
          expect(result.current.messages["assistant-dropped"].content).toEqual([
            { content_type: "text", text: "read so far" },
          ]);
        } finally {
          restore();
        }
      });
    });

    it("continues a short break's answer on the reattached stream", async () => {
      let networkBack: () => void = () => {};
      const waitUntilOnline = vi
        .spyOn(connectivity, "waitUntilOnline")
        .mockImplementation(
          () =>
            new Promise<void>((resolve) => {
              networkBack = resolve;
            }),
        );
      try {
        const { result, resumeCalls } = await startDroppedAnswer(
          markNetworkFailure(new Error("Load failed")),
        );
        await failLastResume(
          resumeCalls,
          markNetworkFailure(new Error("Load failed")),
        );
        await act(async () => {
          networkBack();
        });
        await waitFor(() => expect(resumeCalls).toHaveLength(2));
        const answer = watchAnswer("assistant-dropped");
        const finished = [
          { content_type: "text", text: "read so far, and the rest" },
        ];
        mockFetchChatMessages.mockResolvedValue({
          messages: [
            ...mockMessages,
            {
              id: "assistant-dropped",
              content: finished,
              role: "assistant",
              created_at: "2023-01-01T12:02:00.000Z",
              chat_id: "chat1",
              updated_at: "2023-01-01T12:02:30.000Z",
              is_message_in_active_thread: true,
            },
          ],
        });
        for (const data of [
          {
            message_type: "assistant_message_started",
            message_id: "assistant-dropped",
          },
          {
            message_type: "text_delta",
            message_id: "assistant-dropped",
            content_index: 0,
            new_text: "read so far, and the rest",
          },
          {
            message_type: "assistant_message_completed",
            message_id: "assistant-dropped",
            content: finished,
          },
        ]) {
          await act(async () => {
            resumeCalls[1].onMessage?.(streamEvent(data));
          });
        }
        await act(async () => {
          resumeCalls[1].onClose?.();
        });
        answer.stop();

        await waitFor(() =>
          expect(result.current.isPendingResponse).toBe(false),
        );
        expect(result.current.messages["assistant-dropped"].content).toEqual(
          finished,
        );
        expect(answer.sizes).not.toContain(-1);
        expect(answer.neverShrank()).toBe(true);
        expect(result.current.error).toBeNull();
      } finally {
        waitUntilOnline.mockRestore();
      }
    });

    it("reattaches a dropped answer even after earlier resumes in the chat failed", async () => {
      const waitUntilOnline = vi
        .spyOn(connectivity, "waitUntilOnline")
        .mockReturnValue(new Promise<void>(() => {}));
      try {
        const harness = setupChatMessagingTest();
        const resumeCalls: ResumeOptions[] = [];
        mockCreateSSEConnection.mockImplementation((url, callbacks) => {
          if (url.includes("/resumestream")) {
            resumeCalls.push(callbacks);
            return vi.fn();
          }
          sseCallbacks = callbacks;
          return vi.fn();
        });
        const dropAnswer = async (error: Error | Event) => {
          await harness.startStreaming();
          await harness.sendSSEEvent({
            message_type: "assistant_message_started",
            message_id: `assistant-${resumeCalls.length}`,
          });
          await act(async () => {
            sseCallbacks.onError?.(error);
          });
        };
        // A turn whose reattach the server refused uses up the chat's
        // resume budget.
        await dropAnswer(new Event("error"));
        await failLastResume(
          resumeCalls,
          new Error("SSE request failed: 502 Bad Gateway"),
        );
        await dropAnswer(new Event("error"));
        expect(harness.result.current.isStreaming).toBe(false);
        const resumesBefore = resumeCalls.length;

        await dropAnswer(markStalledStream(new Error("SSE stream stalled")));

        expect(resumeCalls).toHaveLength(resumesBefore + 1);
        expect(harness.result.current.isStreaming).toBe(true);
        expect(String(harness.result.current.error)).not.toContain(
          "SSE stream stalled",
        );
      } finally {
        waitUntilOnline.mockRestore();
      }
    });
  });

  it("should attempt resumestream on unexpected close during a regenerate stream", async () => {
    const { result, sendSSEEvent, simulateConnectionClose } =
      setupChatMessagingTest();

    await act(async () => {
      await result.current.regenerateMessage("msg2");
    });

    await sendSSEEvent({
      message_type: "assistant_message_started",
      message_id: "assistant-regen-close",
    });
    expect(result.current.isStreaming).toBe(true);

    mockCreateSSEConnection.mockClear();

    await simulateConnectionClose();

    expect(mockCreateSSEConnection).toHaveBeenCalledWith(
      "/api/v1beta/me/messages/resumestream",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ chat_id: "chat1" }),
      }),
    );
    expect(result.current.isStreaming).toBe(true);
    expect(result.current.error).toBeNull();
  });

  it("should attempt resumestream on SSE error during a regenerate stream", async () => {
    const { result, sendSSEEvent, simulateConnectionError } =
      setupChatMessagingTest();

    await act(async () => {
      await result.current.regenerateMessage("msg2");
    });

    await sendSSEEvent({
      message_type: "assistant_message_started",
      message_id: "assistant-regen-error",
    });
    expect(result.current.isStreaming).toBe(true);

    mockCreateSSEConnection.mockClear();

    await simulateConnectionError();

    expect(mockCreateSSEConnection).toHaveBeenCalledWith(
      "/api/v1beta/me/messages/resumestream",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ chat_id: "chat1" }),
      }),
    );
    expect(result.current.isStreaming).toBe(true);
    expect(result.current.error).toBeNull();
  });

  it("should keep completed assistant placeholder visible when refetch has not persisted it yet", async () => {
    mockUseChatMessages.mockReturnValue({
      data: undefined,
      isLoading: false,
      error: null,
      refetch: vi.fn().mockResolvedValue({
        data: {
          messages: [
            {
              id: "user-only-1",
              content: [{ content_type: "text", text: "request" }],
              role: "user",
              created_at: "2026-02-18T12:00:00.000Z",
              chat_id: "chat1",
              updated_at: "2026-02-18T12:00:00.000Z",
              is_message_in_active_thread: true,
            },
          ],
        },
      }),
    });

    const { result, startStreaming, sendSSEEvent } = setupChatMessagingTest();

    await startStreaming("request");

    await sendSSEEvent({
      message_type: "assistant_message_started",
      message_id: "assistant-complete-keep",
    });
    await sendSSEEvent({
      message_type: "text_delta",
      message_id: "assistant-complete-keep",
      content_index: 0,
      new_text: "final answer",
    });
    await sendSSEEvent({
      message_type: "assistant_message_completed",
      message_id: "assistant-complete-keep",
      message: {
        id: "assistant-complete-keep",
        role: "assistant",
        created_at: "2026-02-18T12:00:01.000Z",
        updated_at: "2026-02-18T12:00:01.000Z",
        content: [{ content_type: "text", text: "final answer" }],
        input_files_ids: [],
        is_message_in_active_thread: true,
      },
    });

    const assistantMessage = result.current.messages["assistant-complete-keep"];
    expect(assistantMessage).toBeDefined();
    expect(assistantMessage.role).toBe("assistant");
    expect(assistantMessage.content).toEqual([
      { content_type: "text", text: "final answer" },
    ]);
    expect(result.current.isFinalizing).toBe(false);
  });

  it("marks the chat action-required instead of finished when the turn parks on a tool approval", async () => {
    useGenerationStatusStore.setState({
      statusByChatId: {},
      currentChatId: null,
    });
    // Newer than the local running seed's client-clock timestamp, mirroring
    // the real ordering (the request part is stamped after the send).
    const requestedAt = new Date(Date.now() + 60_000).toISOString();

    const { startStreaming, sendSSEEvent } = setupChatMessagingTest();

    await startStreaming("delayed mcp approval probe");
    await sendSSEEvent({
      message_type: "assistant_message_started",
      message_id: "assistant-parked-1",
    });
    await sendSSEEvent({
      message_type: "assistant_message_completed",
      message_id: "assistant-parked-1",
      message: {
        id: "assistant-parked-1",
        role: "assistant",
        created_at: "2026-02-18T12:00:01.000Z",
        updated_at: "2026-02-18T12:00:11.000Z",
        content: [
          {
            content_type: "tool_approval_request",
            tool_call_id: "call-1",
            tool_name: "publish_approval_probe",
            mcp_server_id: "mock_mcp_approval",
            input: {},
            requested_at: requestedAt,
            preset: "restrictive",
            allow_always: true,
            annotations: {},
          },
        ],
        input_files_ids: [],
        is_message_in_active_thread: true,
      },
    });

    expect(
      useGenerationStatusStore.getState().statusByChatId["chat1"],
    ).toMatchObject({
      kind: "action_required",
      startedAt: requestedAt,
    });
  });

  it("requests a client-operation sweep when the turn parks on a client tool", async () => {
    const sweep = vi.fn<() => void>();
    const unsubscribe = clientOperationHandlerRegistry.subscribe(sweep);
    try {
      const { startStreaming, sendSSEEvent } = setupChatMessagingTest();

      await startStreaming("When am I free this week?");
      await sendSSEEvent({
        message_type: "assistant_message_started",
        message_id: "assistant-parked-2",
      });
      expect(sweep).not.toHaveBeenCalled();
      await sendSSEEvent({
        message_type: "assistant_message_completed",
        message_id: "assistant-parked-2",
        message: {
          id: "assistant-parked-2",
          role: "assistant",
          created_at: "2026-02-18T12:00:01.000Z",
          updated_at: "2026-02-18T12:00:11.000Z",
          content: [
            {
              content_type: "client_tool_pending",
              attempt_id: "attempt-1",
              tool_call_id: "call-1",
              pending_tool_calls: [],
            },
          ],
          input_files_ids: [],
          is_message_in_active_thread: true,
        },
      });

      expect(sweep).toHaveBeenCalledTimes(1);
    } finally {
      unsubscribe();
    }
  });

  it("marks a turn that parks on its own waiting call as nothing to decide", async () => {
    const { startStreaming, sendSSEEvent } = setupChatMessagingTest();

    await startStreaming("When am I free this week?");
    await sendSSEEvent({
      message_type: "assistant_message_started",
      message_id: "assistant-parked-wait",
    });
    await sendSSEEvent({
      message_type: "assistant_message_completed",
      message_id: "assistant-parked-wait",
      message: {
        id: "assistant-parked-wait",
        role: "assistant",
        created_at: "2026-02-18T12:00:01.000Z",
        updated_at: "2026-02-18T12:00:11.000Z",
        content: [
          {
            content_type: "client_tool_pending",
            attempt_id: "attempt-1",
            tool_call_id: "call-1",
            pending_tool_calls: [],
          },
        ],
        input_files_ids: [],
        is_message_in_active_thread: true,
      },
    });

    expect(
      Object.values(useGenerationStatusStore.getState().statusByChatId),
    ).toContainEqual(
      expect.objectContaining({ kind: "action_required", waitingOnly: true }),
    );
  });

  it("requests a sweep for a waiting client tool whose task asked a question behind it", async () => {
    const sweep = vi.fn<() => void>();
    const unsubscribe = clientOperationHandlerRegistry.subscribe(sweep);
    try {
      const { startStreaming, sendSSEEvent } = setupChatMessagingTest();

      await startStreaming("When am I free this week?");
      await sendSSEEvent({
        message_type: "assistant_message_started",
        message_id: "assistant-parked-3",
      });
      await sendSSEEvent({
        message_type: "assistant_message_completed",
        message_id: "assistant-parked-3",
        message: {
          id: "assistant-parked-3",
          role: "assistant",
          created_at: "2026-02-18T12:00:01.000Z",
          updated_at: "2026-02-18T12:00:11.000Z",
          content: [
            {
              content_type: "client_tool_pending",
              attempt_id: "attempt-1",
              tool_call_id: "call-1",
              pending_tool_calls: [],
            },
            {
              content_type: "tool_approval_request",
              tool_call_id: "task-1",
              tool_name: "delegate_task",
              mcp_server_id: "",
              input: {},
              requested_at: "2026-02-18T12:00:11.000Z",
              preset: "",
              allow_always: false,
              annotations: {},
              kind: "delegated_task",
            },
          ],
          input_files_ids: [],
          is_message_in_active_thread: true,
        },
      });

      expect(sweep).toHaveBeenCalledTimes(1);
    } finally {
      unsubscribe();
    }
  });

  it("should force completion refetch via newly created chat id when hook chatId is null", async () => {
    mockUseChatMessages.mockReturnValue({
      data: undefined,
      isLoading: false,
      error: null,
      refetch: vi.fn().mockResolvedValue({}),
    });
    mockFetchChatMessages.mockResolvedValue({
      messages: [
        {
          id: "user-real-new-1",
          content: [{ content_type: "text", text: "Delay" }],
          role: "user",
          created_at: "2026-02-18T12:00:00.000Z",
          chat_id: "chat-new-force-refetch-1",
          updated_at: "2026-02-18T12:00:00.000Z",
          is_message_in_active_thread: true,
        },
        {
          id: "assistant-real-new-1",
          content: [{ content_type: "text", text: "Completed reply" }],
          role: "assistant",
          created_at: "2026-02-18T12:00:01.000Z",
          chat_id: "chat-new-force-refetch-1",
          updated_at: "2026-02-18T12:00:01.000Z",
          is_message_in_active_thread: true,
        },
      ],
    });

    const { startStreaming, sendSSEEvent } = setupChatMessagingTest(null);

    await startStreaming("Delay");

    await sendSSEEvent({
      message_type: "chat_created",
      chat_id: "chat-new-force-refetch-1",
    });
    await sendSSEEvent({
      message_type: "assistant_message_started",
      message_id: "assistant-real-new-1",
    });
    await sendSSEEvent({
      message_type: "assistant_message_completed",
      message_id: "assistant-real-new-1",
      message: {
        id: "assistant-real-new-1",
        role: "assistant",
        created_at: "2026-02-18T12:00:01.000Z",
        updated_at: "2026-02-18T12:00:01.000Z",
        content: [{ content_type: "text", text: "Completed reply" }],
        input_files_ids: [],
        is_message_in_active_thread: true,
      },
    });

    expect(mockFetchChatMessages).toHaveBeenCalledWith({
      pathParams: { chatId: "chat-new-force-refetch-1" },
    });
    const persistedMessages = useMessagingStore
      .getState()
      .getApiMessages("chat-new-force-refetch-1");
    expect(persistedMessages["assistant-real-new-1"]).toBeDefined();
    expect(persistedMessages["assistant-real-new-1"].content).toEqual([
      { content_type: "text", text: "Completed reply" },
    ]);
  });

  it("invalidates the recent-chats prefix on completion so origin-filtered listings refresh", async () => {
    const { startStreaming, sendSSEEvent } = setupChatMessagingTest();

    await startStreaming("dispatch a background run");
    await sendSSEEvent({
      message_type: "assistant_message_started",
      message_id: "assistant-invalidate-recents-1",
    });

    mockInvalidateQueries.mockClear();

    await sendSSEEvent({
      message_type: "assistant_message_completed",
      message_id: "assistant-invalidate-recents-1",
      message: {
        id: "assistant-invalidate-recents-1",
        role: "assistant",
        created_at: "2026-02-18T12:00:01.000Z",
        updated_at: "2026-02-18T12:00:01.000Z",
        content: [{ content_type: "text", text: "done" }],
        input_files_ids: [],
        is_message_in_active_thread: true,
      },
    });

    // One prefix invalidation refreshes every list variant — the sidebar's
    // infinite list and the origin-filtered delegated-runs listing alike.
    // The prefix must come from the empty-variables key builder, or it would
    // stop matching the variants.
    expect(recentChatsQuery).toHaveBeenCalledWith({});
    expect(mockInvalidateQueries).toHaveBeenCalledWith({
      queryKey: ["recentChats"],
    });
    expect(mockInvalidateQueries).toHaveBeenCalledWith({
      queryKey: ["chatDetail"],
      predicate: expect.any(Function),
    });
  });

  it("refreshes the scheduled items once the chat created or cancelled a reminder", async () => {
    const { startStreaming, sendSSEEvent } = setupChatMessagingTest();

    await startStreaming("remind me on Friday");
    await sendSSEEvent({
      message_type: "assistant_message_started",
      message_id: "assistant-reminder-1",
    });
    const toolUpdate = (toolName: string, status: string) =>
      sendSSEEvent({
        message_type: "tool_call_update",
        message_id: "assistant-reminder-1",
        content_index: 0,
        tool_call_id: `call-${toolName}`,
        tool_name: toolName,
        status,
        output: {},
      });
    const scheduledRefresh = { queryKey: SCHEDULED_ITEMS_QUERY_KEY };
    mockInvalidateQueries.mockClear();

    await toolUpdate("create_reminder", "in_progress");
    await toolUpdate("list_reminders", "success");
    await toolUpdate("cancel_reminder", "error");
    expect(mockInvalidateQueries).not.toHaveBeenCalledWith(scheduledRefresh);

    await toolUpdate("create_reminder", "success");
    expect(mockInvalidateQueries).toHaveBeenCalledWith(scheduledRefresh);

    mockInvalidateQueries.mockClear();
    await toolUpdate("cancel_reminder", "success");
    expect(mockInvalidateQueries).toHaveBeenCalledWith(scheduledRefresh);
  });

  it("lets a spoken part pause the wait lines and the written answer end them", async () => {
    const { startStreaming, sendSSEEvent } = setupChatMessagingTest();
    await startStreaming("brief me on the account");
    await sendSSEEvent({
      message_type: "assistant_message_started",
      message_id: "assistant-spoken-1",
    });
    vi.mocked(waitLines.waitTurnAnswered).mockClear();
    const delta = (message_type: string, new_text: string) =>
      sendSSEEvent({
        message_type,
        message_id: "assistant-spoken-1",
        content_index: 0,
        new_text,
      });

    await delta("spoken_delta", "I'll check the account and the visit notes.");
    await sendSSEEvent({
      message_type: "audio_delta",
      message_id: "assistant-spoken-1",
      sequence: 0,
      audio: "AQIDBA==",
      sample_rate: 24000,
    });
    await sendSSEEvent({
      message_type: "spoken_end",
      message_id: "assistant-spoken-1",
    });
    await sendSSEEvent({
      message_type: "tool_call_update",
      message_id: "assistant-spoken-1",
      content_index: 1,
      tool_call_id: "call-read",
      tool_name: "crm_query",
      status: "in_progress",
      output: {},
    });
    expect(waitLines.waitTurnSpeaks).toHaveBeenCalledOnce();
    expect(waitLines.waitTurnAudio).toHaveBeenCalledOnce();
    expect(waitLines.waitTurnSpokenEnd).toHaveBeenCalledOnce();
    expect(waitLines.waitTurnTool).toHaveBeenCalled();
    expect(waitLines.waitTurnAnswered).not.toHaveBeenCalled();

    await delta("text_delta", "Here is the briefing.");
    expect(waitLines.waitTurnAnswered).toHaveBeenCalledOnce();
  });

  it("should prefer streaming content over api snapshot when ids collide during streaming", async () => {
    mockUseChatMessages.mockReturnValue({
      data: undefined,
      isLoading: false,
      error: null,
      refetch: vi.fn().mockResolvedValue({}),
    });

    const { result, startStreaming, sendSSEEvent } = setupChatMessagingTest();

    await startStreaming("Delay");

    await sendSSEEvent({
      message_type: "assistant_message_started",
      message_id: "assistant-collision-1",
    });

    act(() => {
      useMessagingStore.getState().setApiMessages(
        [
          {
            id: "assistant-collision-1",
            content: [],
            role: "assistant",
            createdAt: "2026-02-18T12:00:01.000Z",
            status: "complete",
          },
        ],
        "chat1",
      );
    });

    await sendSSEEvent({
      message_type: "text_delta",
      message_id: "assistant-collision-1",
      content_index: 0,
      new_text: "stream text",
    });

    const assistantMessage = result.current.messages["assistant-collision-1"];
    expect(assistantMessage).toBeDefined();
    expect(assistantMessage.content).toEqual([
      { content_type: "text", text: "stream text" },
    ]);
    expect(result.current.isStreaming).toBe(true);
  });

  it("should hide the old assistant message immediately when regenerating", async () => {
    const { result } = setupChatMessagingTest();

    expect(result.current.messages["msg2"]).toBeDefined();
    expect(
      useMessagingStore.getState().getApiMessages("chat1")["msg2"],
    ).toBeDefined();

    await act(async () => {
      await result.current.regenerateMessage("msg2");
    });

    expect(result.current.messages["msg2"]).toBeUndefined();
    expect(
      useMessagingStore.getState().getApiMessages("chat1")["msg2"],
    ).toBeDefined();
    expect(
      Object.values(result.current.messages).filter(
        (m) => m.role === "assistant",
      ),
    ).toHaveLength(0);
    expect(mockCreateSSEConnection).toHaveBeenCalledWith(
      "/api/v1beta/me/messages/regeneratestream",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ current_message_id: "msg2" }),
      }),
    );
  });

  it("should hide every later turn when regenerating a non-last assistant", async () => {
    const { result } = renderHook(() => useChatMessaging("chat1"), {
      wrapper: TestWrapper,
    });

    await act(async () => {
      useMessagingStore.getState().setApiMessages(
        [
          {
            id: "msg-user-first",
            content: [{ content_type: "text", text: "First" }],
            role: "user",
            createdAt: "2026-02-20T10:00:00.000Z",
            status: "complete",
          },
          {
            id: "msg-assistant-regenerate",
            content: [{ content_type: "text", text: "Old response" }],
            role: "assistant",
            createdAt: "2026-02-20T10:01:00.000Z",
            status: "complete",
          },
          {
            id: "msg-user-later",
            content: [{ content_type: "text", text: "Later message" }],
            role: "user",
            createdAt: "2026-02-20T10:02:00.000Z",
            status: "complete",
          },
          {
            id: "msg-assistant-later",
            content: [{ content_type: "text", text: "Later response" }],
            role: "assistant",
            createdAt: "2026-02-20T10:03:00.000Z",
            status: "complete",
          },
        ],
        "chat1",
      );
    });

    await act(async () => {
      await result.current.regenerateMessage("msg-assistant-regenerate");
    });

    expect(result.current.messageOrder).toEqual(["msg-user-first"]);

    // Hidden, not deleted: the API snapshot has to survive for the refetch.
    expect(
      useMessagingStore.getState().getApiMessages("chat1")["msg-user-later"],
    ).toBeDefined();
  });

  it("should drop superseded turns that are still held as local user messages", async () => {
    const { result } = renderHook(() => useChatMessaging("chat1"), {
      wrapper: TestWrapper,
    });

    await act(async () => {
      useMessagingStore.getState().setApiMessages(
        [
          {
            id: "msg-user-first",
            content: [{ content_type: "text", text: "First" }],
            role: "user",
            createdAt: "2026-02-20T10:00:00.000Z",
            status: "complete",
          },
          {
            id: "msg-assistant-regenerate",
            content: [{ content_type: "text", text: "Old response" }],
            role: "assistant",
            createdAt: "2026-02-20T10:01:00.000Z",
            status: "complete",
          },
        ],
        "chat1",
      );

      useMessagingStore.getState().addUserMessage(
        {
          id: "temp-user-later",
          content: [{ content_type: "text", text: "Later message" }],
          role: "user",
          createdAt: "2026-02-20T10:02:00.000Z",
          status: "complete",
        },
        "chat1",
      );
    });

    expect(result.current.messages["temp-user-later"]).toBeDefined();

    await act(async () => {
      await result.current.regenerateMessage("msg-assistant-regenerate");
    });

    expect(result.current.messages["temp-user-later"]).toBeUndefined();
    expect(result.current.messageOrder).toEqual(["msg-user-first"]);
  });

  it("should preserve per-chat streaming state when switching chats", async () => {
    mockUseChatMessages.mockReturnValue({
      data: undefined,
      isLoading: false,
      error: null,
      refetch: vi.fn().mockResolvedValue({}),
    });

    const connectionCallbacks: Array<{
      onMessage?: (event: SSEEvent) => void;
      onError?: (event?: Event) => void;
      onClose?: () => void;
    }> = [];
    const cleanupFns: ReturnType<typeof vi.fn>[] = [];

    mockCreateSSEConnection.mockImplementation((url, callbacks) => {
      if (url.includes("/resumestream")) {
        return vi.fn();
      }
      const cleanup = vi.fn();
      cleanupFns.push(cleanup);
      connectionCallbacks.push(callbacks);
      return cleanup;
    });

    const { result, rerender } = renderHook<
      ReturnType<typeof useChatMessaging>,
      { chatId: string | null }
    >(({ chatId }: { chatId: string | null }) => useChatMessaging(chatId), {
      wrapper: TestWrapper,
      initialProps: { chatId: "chat-a" },
    });

    const getStreamingText = () =>
      result.current.streamingContent
        .filter((part) => part.content_type === "text")
        .map((part) => part.text)
        .join("");

    await act(async () => {
      await result.current.sendMessage("Message in A");
    });

    await act(async () => {
      connectionCallbacks[0].onMessage?.({
        data: JSON.stringify({
          message_type: "user_message_saved",
          message_id: "user-a-real",
          message: {
            id: "user-a-real",
            role: "user",
            created_at: "2026-02-18T12:00:00.000Z",
            updated_at: "2026-02-18T12:00:00.000Z",
            content: [{ content_type: "text", text: "Message in A" }],
            input_files_ids: [],
            is_message_in_active_thread: true,
          },
        }),
        type: "message",
      });
      connectionCallbacks[0].onMessage?.({
        data: JSON.stringify({
          message_type: "assistant_message_started",
          message_id: "assistant-a",
        }),
        type: "message",
      });
      connectionCallbacks[0].onMessage?.({
        data: JSON.stringify({
          message_type: "text_delta",
          message_id: "assistant-a",
          content_index: 0,
          new_text: "A1",
        }),
        type: "message",
      });
    });

    expect(getStreamingText()).toContain("A1");

    act(() => {
      rerender({ chatId: "chat-b" });
    });

    expect(cleanupFns[0]).not.toHaveBeenCalled();

    await act(async () => {
      await result.current.sendMessage("Message in B");
    });

    await act(async () => {
      connectionCallbacks[1].onMessage?.({
        data: JSON.stringify({
          message_type: "assistant_message_started",
          message_id: "assistant-b",
        }),
        type: "message",
      });
      connectionCallbacks[1].onMessage?.({
        data: JSON.stringify({
          message_type: "text_delta",
          message_id: "assistant-b",
          content_index: 0,
          new_text: "B1",
        }),
        type: "message",
      });
    });

    expect(getStreamingText()).toContain("B1");
    expect(
      Object.values(result.current.messages).some((message) => {
        if (message.role !== "user") {
          return false;
        }
        return message.content.some(
          (part) =>
            part.content_type === "text" && part.text === "Message in A",
        );
      }),
    ).toBe(false);

    await act(async () => {
      connectionCallbacks[0].onMessage?.({
        data: JSON.stringify({
          message_type: "text_delta",
          message_id: "assistant-a",
          content_index: 0,
          new_text: "A2",
        }),
        type: "message",
      });
    });

    // Still on chat-b: chat-a deltas should not replace active chat-b streaming view.
    expect(getStreamingText()).toContain("B1");
    expect(getStreamingText()).not.toContain("A2");

    act(() => {
      rerender({ chatId: "chat-a" });
    });

    expect(getStreamingText()).toContain("A1");
    expect(getStreamingText()).toContain("A2");
    expect(
      Object.values(result.current.messages).some((message) => {
        if (message.role !== "user") {
          return false;
        }
        return message.content.some(
          (part) =>
            part.content_type === "text" && part.text === "Message in A",
        );
      }),
    ).toBe(true);
  });

  it("should keep optimistic user message visible across new-chat stream transition", async () => {
    mockUseChatMessages.mockReturnValue({
      data: undefined,
      isLoading: false,
      error: null,
      refetch: vi.fn().mockResolvedValue({}),
    });

    const { result, rerender } = renderHook(
      ({ chatId }: { chatId: string | null }) => useChatMessaging(chatId),
      {
        wrapper: TestWrapper,
        initialProps: { chatId: null as string | null },
      },
    );

    await act(async () => {
      await result.current.sendMessage("Hello from new chat");
    });

    await act(async () => {
      sseCallbacks.onMessage?.({
        data: JSON.stringify({
          message_type: "chat_created",
          chat_id: "chat-new-1",
        }),
        type: "message",
      });
      sseCallbacks.onMessage?.({
        data: JSON.stringify({
          message_type: "user_message_saved",
          message_id: "user-real-1",
          message: {
            id: "user-real-1",
            role: "user",
            created_at: "2026-02-18T12:00:00.000Z",
            updated_at: "2026-02-18T12:00:00.000Z",
            content: [{ content_type: "text", text: "Hello from new chat" }],
            input_files_ids: [],
            is_message_in_active_thread: true,
          },
        }),
        type: "message",
      });
      sseCallbacks.onMessage?.({
        data: JSON.stringify({
          message_type: "assistant_message_started",
          message_id: "assistant-real-1",
        }),
        type: "message",
      });
      sseCallbacks.onMessage?.({
        data: JSON.stringify({
          message_type: "text_delta",
          message_id: "assistant-real-1",
          content_index: 0,
          new_text: "Streaming reply...",
        }),
        type: "message",
      });
    });

    const preNavigationMessages = result.current.messageOrder.map(
      (id) => result.current.messages[id],
    );
    expect(preNavigationMessages.some((msg) => msg.role === "user")).toBe(true);
    expect(preNavigationMessages.some((msg) => msg.role === "assistant")).toBe(
      true,
    );

    act(() => {
      rerender({ chatId: "chat-new-1" });
    });

    const orderedMessages = result.current.messageOrder.map(
      (id) => result.current.messages[id],
    );

    expect(orderedMessages.length).toBeGreaterThanOrEqual(2);
    expect(orderedMessages[0].role).toBe("user");
    expect(orderedMessages[1].role).toBe("assistant");
    expect(
      orderedMessages.some(
        (msg) =>
          msg.role === "user" &&
          msg.content.some(
            (part) =>
              part.content_type === "text" &&
              part.text === "Hello from new chat",
          ),
      ),
    ).toBe(true);
  });

  it("starts a separate chat after returning to the assistant landing while the first chat streams", async () => {
    mockUseChatMessages.mockReturnValue({
      data: undefined,
      isLoading: false,
      error: null,
      refetch: vi.fn().mockResolvedValue({}),
    });
    const { result, rerender } = renderHook(
      ({ chatId }: { chatId: string | null }) => useChatMessaging(chatId),
      {
        wrapper: TestWrapper,
        initialProps: { chatId: null as string | null },
      },
    );
    await act(async () => {
      await result.current.sendMessage(
        "First chat",
        [],
        undefined,
        "assistant-1",
      );
    });
    const firstOnMessage = sseCallbacks.onMessage;
    const firstConnection = mockCreateSSEConnection.mock.results.at(-1)?.value;
    const emit = (onMessage: typeof firstOnMessage, data: object) => {
      act(() => onMessage?.({ data: JSON.stringify(data), type: "message" }));
    };
    emit(firstOnMessage, {
      message_type: "chat_created",
      chat_id: "chat-first",
    });
    emit(firstOnMessage, {
      message_type: "assistant_message_started",
      message_id: "reply-first",
    });
    emit(firstOnMessage, {
      message_type: "text_delta",
      message_id: "reply-first",
      content_index: 0,
      new_text: "First reply",
    });
    rerender({ chatId: "chat-first" });
    expect(result.current.messages["reply-first"]).toBeDefined();

    rerender({ chatId: null });
    expect(result.current.messages).toEqual({});
    expect(result.current.isPendingResponse).toBe(false);
    expect(result.current.isStreaming).toBe(false);
    expect(firstConnection).not.toHaveBeenCalled();

    await act(async () => {
      await result.current.sendMessage(
        "Second chat",
        [],
        undefined,
        "assistant-1",
      );
    });
    const secondRequest = JSON.parse(
      mockCreateSSEConnection.mock.calls.at(-1)?.[1].body as string,
    );
    expect(secondRequest).toMatchObject({ assistant_id: "assistant-1" });
    expect(secondRequest.existing_chat_id).toBeUndefined();
    expect(secondRequest.previous_message_id).toBeUndefined();
    emit(sseCallbacks.onMessage, {
      message_type: "chat_created",
      chat_id: "chat-second",
    });
    rerender({ chatId: "chat-second" });
    emit(firstOnMessage, {
      message_type: "text_delta",
      message_id: "reply-first",
      content_index: 0,
      new_text: " continues",
    });
    expect(result.current.messages["reply-first"]).toBeUndefined();
    rerender({ chatId: "chat-first" });
    expect(result.current.messages["reply-first"].content).toEqual([
      { content_type: "text", text: "First reply continues" },
    ]);
    expect(firstConnection).not.toHaveBeenCalled();
  });

  it("shows a fresh landing page after the provider remounts with a consumed new-chat alias", () => {
    const store = useMessagingStore.getState();
    store.setStreaming(
      {
        isStreaming: true,
        currentMessageId: "reply-first",
        content: [{ content_type: "text", text: "First reply" }],
      },
      "__new_chat__",
    );
    store.moveStreamingState("__new_chat__", "chat-first");
    store.setNewlyCreatedChatIdInStore(null);

    const { result } = renderHook(() => useChatMessaging(null), {
      wrapper: TestWrapper,
    });
    expect(result.current.messages).toEqual({});
    expect(result.current.isPendingResponse).toBe(false);
    expect(store.getStreaming("chat-first").isStreaming).toBe(true);
  });

  it("should repair invalid temp-user stream anchor on user_message_saved", async () => {
    mockUseChatMessages.mockReturnValue({
      data: undefined,
      isLoading: false,
      error: null,
      refetch: vi.fn().mockResolvedValue({}),
    });

    const { result, rerender } = renderHook(
      ({ chatId }: { chatId: string | null }) => useChatMessaging(chatId),
      {
        wrapper: TestWrapper,
        initialProps: { chatId: null as string | null },
      },
    );

    await act(async () => {
      await result.current.sendMessage("Anchor repair test");
    });

    const tempUserMessage = Object.values(result.current.messages).find(
      (message) =>
        message.role === "user" && message.id.startsWith("temp-user-"),
    );
    expect(tempUserMessage).toBeDefined();

    await act(async () => {
      sseCallbacks.onMessage?.({
        data: JSON.stringify({
          message_type: "chat_created",
          chat_id: "chat-anchor-repair-1",
        }),
        type: "message",
      });
    });

    // Simulate corrupted anchor state observed in logs: currentMessageId points to temp-user.
    act(() => {
      useMessagingStore.getState().setStreaming(
        {
          currentMessageId: tempUserMessage?.id ?? null,
          isStreaming: false,
          content: [],
          createdAt: "2026-02-18T12:00:00.000Z",
          isFinalizing: false,
        },
        "chat-anchor-repair-1",
      );
    });

    await act(async () => {
      sseCallbacks.onMessage?.({
        data: JSON.stringify({
          message_type: "user_message_saved",
          message_id: "user-real-anchor-1",
          message: {
            id: "user-real-anchor-1",
            role: "user",
            created_at: "2026-02-18T12:00:05.000Z",
            updated_at: "2026-02-18T12:00:05.000Z",
            content: [{ content_type: "text", text: "Anchor repair test" }],
            input_files_ids: [],
            is_message_in_active_thread: true,
          },
        }),
        type: "message",
      });
    });

    const streamingAfterSave = useMessagingStore
      .getState()
      .getStreaming("chat-anchor-repair-1");

    expect(streamingAfterSave.currentMessageId).toMatch(/^temp-assistant-/);
    expect(streamingAfterSave.currentMessageId).not.toBe(tempUserMessage?.id);

    act(() => {
      rerender({ chatId: "chat-anchor-repair-1" });
    });

    const orderedMessages = result.current.messageOrder.map(
      (id) => result.current.messages[id],
    );
    expect(orderedMessages.length).toBeGreaterThanOrEqual(2);
    expect(orderedMessages[0].role).toBe("user");
    expect(orderedMessages[1].role).toBe("assistant");
  });

  it("should render the replayed user message when re-entering a streaming chat", async () => {
    // The previous turn only: entering from /chat/new there is no optimistic
    // message and no refetch, so the replay is the only source.
    mockUseChatMessages.mockReturnValue({
      data: {
        messages: [
          {
            id: "msg-earlier-user",
            content: [{ content_type: "text", text: "First question" }],
            role: "user",
            created_at: "2026-02-18T12:00:00.000Z",
            chat_id: "chat-resume-1",
            updated_at: "2026-02-18T12:00:00.000Z",
            is_message_in_active_thread: true,
          },
          {
            id: "msg-earlier-assistant",
            content: [{ content_type: "text", text: "First answer" }],
            role: "assistant",
            created_at: "2026-02-18T12:00:01.000Z",
            chat_id: "chat-resume-1",
            updated_at: "2026-02-18T12:00:01.000Z",
            is_message_in_active_thread: true,
          },
        ],
        stats: {
          total_count: 2,
          returned_count: 2,
          current_offset: 0,
          has_more: false,
        },
      },
      isLoading: false,
      error: null,
      refetch: vi.fn().mockResolvedValue({}),
    });

    let resumeCallbacks: {
      onMessage?: (event: SSEEvent) => void;
    } = {};
    mockCreateSSEConnection.mockImplementation((url, callbacks) => {
      if (url.includes("/resumestream")) {
        resumeCallbacks = callbacks;
      }
      return vi.fn();
    });

    const { result } = renderHook(() => useChatMessaging("chat-resume-1"), {
      wrapper: TestWrapper,
    });

    expect(resumeCallbacks.onMessage).toBeDefined();

    const replay = async (eventData: Record<string, unknown>) => {
      await act(async () => {
        resumeCallbacks.onMessage?.({
          data: JSON.stringify(eventData),
          type: "message",
        });
      });
    };

    // Server clock ahead of the browser's: ordering must not depend on which
    // clock stamped which message.
    const serverNow = new Date(Date.now() + 60_000).toISOString();
    await replay({
      message_type: "user_message_saved",
      message_id: "msg-inflight-user",
      message: {
        id: "msg-inflight-user",
        role: "user",
        created_at: serverNow,
        updated_at: serverNow,
        content: [{ content_type: "text", text: "Second question" }],
        input_files_ids: [],
        is_message_in_active_thread: true,
      },
    });
    await replay({
      message_type: "assistant_message_started",
      message_id: "msg-inflight-assistant",
    });
    await replay({
      message_type: "text_delta",
      message_id: "msg-inflight-assistant",
      new_text: "Streaming",
    });

    const orderedMessages = result.current.messageOrder.map(
      (id) => result.current.messages[id],
    );
    const inflightUserIndex = orderedMessages.findIndex(
      (message) => message.id === "msg-inflight-user",
    );
    const inflightAssistantIndex = orderedMessages.findIndex(
      (message) => message.id === "msg-inflight-assistant",
    );

    expect(inflightUserIndex).toBeGreaterThanOrEqual(0);
    expect(inflightAssistantIndex).toBeGreaterThan(inflightUserIndex);
    expect(
      orderedMessages.filter((message) => message.id === "msg-inflight-user"),
    ).toHaveLength(1);
  });

  it("should not seed a pending sidebar chat from a replayed chat_created frame", async () => {
    // Entering a chat force-resumes its stream, and resumestream replays the
    // full event history — including a chat_created frame for a chat this
    // client never submitted (most visibly a background delegated run). The
    // replay arrives on a stream already keyed by the chat id and must not
    // trip the new-chat bookkeeping.
    mockUseChatMessages.mockReturnValue({
      data: undefined,
      isLoading: false,
      error: null,
      refetch: vi.fn().mockResolvedValue({}),
    });

    let resumeCallbacks: {
      onMessage?: (event: SSEEvent) => void;
    } = {};
    mockCreateSSEConnection.mockImplementation((url, callbacks) => {
      if (url.includes("/resumestream")) {
        resumeCallbacks = callbacks;
      }
      return vi.fn();
    });

    // Park the router on /chat/new — the one route chat_created navigates
    // away from. A resume connection can outlive its chat's route, so a
    // replay can arrive here; it must not hijack the route the user is on.
    let currentPathname = "";
    const LocationProbe = () => {
      currentPathname = useLocation().pathname;
      return null;
    };
    const NewChatRouteWrapper = ({ children }: { children: ReactNode }) =>
      createElement(
        MemoryRouter,
        {
          initialEntries: ["/chat/new"],
          future: {
            v7_startTransition: true,
            v7_relativeSplatPath: true,
          },
        },
        createElement(LocationProbe),
        children,
      );

    renderHook(() => useChatMessaging("chat-delegated-1"), {
      wrapper: NewChatRouteWrapper,
    });

    expect(resumeCallbacks.onMessage).toBeDefined();

    await act(async () => {
      resumeCallbacks.onMessage?.({
        data: JSON.stringify({
          message_type: "chat_created",
          chat_id: "chat-delegated-1",
        }),
        type: "message",
      });
    });

    expect(useChatHistoryStore.getState().pendingChat).toBeNull();
    expect(useMessagingStore.getState().newlyCreatedChatId).toBeNull();
    expect(
      useMessagingStore.getState().isAwaitingFirstStreamChunkForNewChat,
    ).toBe(false);
    expect(
      useGenerationStatusStore.getState().statusByChatId["chat-delegated-1"],
    ).toBeUndefined();
    expect(currentPathname).toBe("/chat/new");
    expect(useMessagingStore.getState().isInNavigationTransition).toBe(false);
  });

  it("should seed the pending sidebar chat for a genuine first-turn chat_created", async () => {
    mockUseChatMessages.mockReturnValue({
      data: undefined,
      isLoading: false,
      error: null,
      refetch: vi.fn().mockResolvedValue({}),
    });

    const { result } = renderHook(() => useChatMessaging(null), {
      wrapper: TestWrapper,
    });

    await act(async () => {
      await result.current.sendMessage("Hello from new chat");
    });

    await act(async () => {
      sseCallbacks.onMessage?.({
        data: JSON.stringify({
          message_type: "chat_created",
          chat_id: "chat-new-seed-1",
        }),
        type: "message",
      });
    });

    expect(useChatHistoryStore.getState().pendingChat?.id).toBe(
      "chat-new-seed-1",
    );
    expect(useMessagingStore.getState().newlyCreatedChatId).toBe(
      "chat-new-seed-1",
    );
    expect(
      useMessagingStore.getState().isAwaitingFirstStreamChunkForNewChat,
    ).toBe(true);
    expect(
      useGenerationStatusStore.getState().statusByChatId["chat-new-seed-1"]
        ?.kind,
    ).toBe("running");
    expect(
      useChatHistoryStore.getState().titleHintByChatId["chat-new-seed-1"],
    ).toBe("Hello from new chat");
  });

  it("should keep the pending chat when the turn completes while still unlisted", async () => {
    // The placeholder is the open chat's only sidebar row until the list
    // returns the chat; completion must not drop it. It is cleared by the
    // listed-row swap or by the user leaving for a new chat.
    mockUseChatMessages.mockReturnValue({
      data: undefined,
      isLoading: false,
      error: null,
      refetch: vi.fn().mockResolvedValue({}),
    });

    const { result } = renderHook(() => useChatMessaging(null), {
      wrapper: TestWrapper,
    });

    await act(async () => {
      await result.current.sendMessage("Complete me");
    });

    await act(async () => {
      sseCallbacks.onMessage?.({
        data: JSON.stringify({
          message_type: "chat_created",
          chat_id: "chat-complete-1",
        }),
        type: "message",
      });
    });
    expect(useChatHistoryStore.getState().pendingChat?.id).toBe(
      "chat-complete-1",
    );

    await act(async () => {
      sseCallbacks.onMessage?.({
        data: JSON.stringify({
          message_type: "assistant_message_completed",
          message_id: "assistant-complete-clear-1",
          message: {
            id: "assistant-complete-clear-1",
            role: "assistant",
            created_at: "2026-02-18T12:00:01.000Z",
            updated_at: "2026-02-18T12:00:01.000Z",
            content: [{ content_type: "text", text: "Done" }],
            input_files_ids: [],
            is_message_in_active_thread: true,
          },
        }),
        type: "message",
      });
    });

    expect(useChatHistoryStore.getState().pendingChat?.id).toBe(
      "chat-complete-1",
    );
  });

  it("should clear a leaked pending chat when its resume stream closes", async () => {
    mockUseChatMessages.mockReturnValue({
      data: undefined,
      isLoading: false,
      error: null,
      refetch: vi.fn().mockResolvedValue({}),
    });

    let resumeCallbacks: {
      onClose?: () => void;
    } = {};
    mockCreateSSEConnection.mockImplementation((url, callbacks) => {
      if (url.includes("/resumestream")) {
        resumeCallbacks = callbacks;
      }
      return vi.fn();
    });

    renderHook(() => useChatMessaging("chat-leak-1"), {
      wrapper: TestWrapper,
    });

    expect(resumeCallbacks.onClose).toBeDefined();

    // A placeholder leaked for this chat earlier in the session. The stream
    // is not marked as streaming, so only an unconditional clear on stream
    // end can remove it.
    act(() => {
      useChatHistoryStore.getState().setPendingChat({
        id: "chat-leak-1",
        createdAt: "2026-02-18T12:00:00.000Z",
      });
    });

    await act(async () => {
      resumeCallbacks.onClose?.();
    });

    expect(useChatHistoryStore.getState().pendingChat).toBeNull();
  });

  it("should remove the replaced user message and every later turn on edit submit", async () => {
    const { result } = renderHook(() => useChatMessaging("chat1"), {
      wrapper: TestWrapper,
    });

    await act(async () => {
      useMessagingStore.getState().setApiMessages(
        [
          {
            id: "msg-user-keep",
            content: [{ content_type: "text", text: "Keep this" }],
            role: "user",
            createdAt: "2026-02-20T10:00:00.000Z",
            status: "complete",
          },
          {
            id: "msg-user-edit",
            content: [{ content_type: "text", text: "Old edited message" }],
            role: "user",
            createdAt: "2026-02-20T10:01:00.000Z",
            status: "complete",
          },
          {
            id: "msg-assistant-following",
            content: [{ content_type: "text", text: "Old assistant response" }],
            role: "assistant",
            createdAt: "2026-02-20T10:02:00.000Z",
            status: "complete",
          },
          {
            id: "msg-user-later",
            content: [{ content_type: "text", text: "Later message" }],
            role: "user",
            createdAt: "2026-02-20T10:03:00.000Z",
            status: "complete",
          },
          {
            id: "msg-assistant-later",
            content: [{ content_type: "text", text: "Later response" }],
            role: "assistant",
            createdAt: "2026-02-20T10:04:00.000Z",
            status: "complete",
          },
        ],
        "chat1",
      );
    });

    expect(result.current.messages["msg-user-edit"]).toBeDefined();
    expect(result.current.messages["msg-assistant-following"]).toBeDefined();

    await act(async () => {
      await result.current.editMessage("msg-user-edit", "Edited content");
      sseCallbacks.onOpen?.();
    });

    expect(result.current.messages["msg-user-edit"]).toBeUndefined();
    expect(result.current.messages["msg-assistant-following"]).toBeUndefined();

    const optimisticEditedMessage = Object.values(result.current.messages).find(
      (message) =>
        message.role === "user" &&
        message.status === "sending" &&
        message.content.some(
          (part) =>
            part.content_type === "text" && part.text === "Edited content",
        ),
    );
    expect(optimisticEditedMessage).toBeDefined();

    expect(result.current.messageOrder).toEqual([
      "msg-user-keep",
      optimisticEditedMessage!.id,
    ]);
  });

  it("should handle canceling a message", async () => {
    setIdToken("test-id-token");

    const { result } = renderHook(() => useChatMessaging("chat1"), {
      wrapper: TestWrapper,
    });

    // Start a message
    await act(async () => {
      await result.current.sendMessage("Test message");
    });

    // Cancel the message
    await act(async () => {
      result.current.cancelMessage();
    });

    expect(mockFetchAbortMessageStream).toHaveBeenCalledWith(
      { body: { chat_id: "chat1" } },
      expect.any(AbortSignal),
    );
  });

  it("should show optimistic user message immediately in new chat (null chatId)", async () => {
    // Mock for new chat scenario - no API messages, no loading
    mockUseChatMessages.mockReturnValueOnce({
      data: undefined, // No API data for new chat
      isLoading: false,
      error: null,
      refetch: vi.fn().mockResolvedValue({}),
    });

    // Render hook with null chatId (new chat)
    const { result } = renderHook(() => useChatMessaging(null), {
      wrapper: TestWrapper,
    });

    // Initially should have no messages
    expect(Object.keys(result.current.messages)).toHaveLength(0);

    // Send a message (this creates optimistic user message + optimistic assistant message)
    await act(async () => {
      await result.current.sendMessage("Hello new chat!");
    });

    // Should now show both optimistic user and assistant messages (ERMAIN-88 fix)
    expect(Object.keys(result.current.messages)).toHaveLength(2);
    expect(result.current.messageOrder).toHaveLength(2);

    // Check the optimistic user message (first message)
    const userMessageId = result.current.messageOrder[0];
    const userMessage = result.current.messages[userMessageId];
    expect(userMessage.content).toEqual([
      { content_type: "text", text: "Hello new chat!" },
    ]);
    expect(userMessage.role).toBe("user");
    expect(userMessage.status).toBe("sending");

    // Check the optimistic assistant message (second message)
    const assistantMessageId = result.current.messageOrder[1];
    const assistantMessage = result.current.messages[assistantMessageId];
    expect(assistantMessage.role).toBe("assistant");
    // Status is "complete" because isStreaming is false for the optimistic placeholder
    // The UI shows "thinking" state based on temp-assistant- ID, not status
    expect(assistantMessage.status).toBe("complete");
    expect(assistantMessage.id).toMatch(/^temp-assistant-/);
    expect(assistantMessage.content).toEqual([]); // Empty content initially
  });

  it("should return empty messages when chatId is null and no local messages (after archiving)", () => {
    // Mock for post-archive scenario - no API messages, no loading
    mockUseChatMessages.mockReturnValueOnce({
      data: undefined,
      isLoading: false,
      error: null,
      refetch: vi.fn().mockResolvedValue({}),
    });

    // Render hook with null chatId and no local messages (archive scenario)
    const { result } = renderHook(() => useChatMessaging(null), {
      wrapper: TestWrapper,
    });

    // Should have no messages (empty state after archiving)
    expect(Object.keys(result.current.messages)).toHaveLength(0);
    expect(result.current.messageOrder).toHaveLength(0);
  });

  it("should clear completed messages when navigating back to assistant landing (chatId becomes null)", () => {
    // This test validates the fix for the bug where navigating from /a/:assistantId/:chatId
    // back to /a/:assistantId would show the optimistic user message but not the assistant response

    // First, render hook with a real chatId (simulating being on a specific chat)
    mockUseChatMessages.mockReturnValueOnce({
      data: {
        messages: [
          {
            id: "msg-user-1",
            content: [{ content_type: "text", text: "Hello assistant" }],
            role: "user",
            created_at: "2023-01-01T12:00:00.000Z",
            previous_message_id: null,
            sibling_message_id: null,
            is_message_in_active_thread: true,
          },
          {
            id: "msg-asst-1",
            content: [{ content_type: "text", text: "Hello! How can I help?" }],
            role: "assistant",
            created_at: "2023-01-01T12:01:00.000Z",
            previous_message_id: "msg-user-1",
            sibling_message_id: null,
            is_message_in_active_thread: true,
          },
        ],
      },
      isLoading: false,
      error: null,
      refetch: vi.fn().mockResolvedValue({}),
    });

    const initialProps: { chatId: string | null } = { chatId: "chat-123" };

    const { result, rerender } = renderHook(
      ({ chatId }: { chatId: string | null }) => useChatMessaging(chatId),
      {
        wrapper: TestWrapper,
        initialProps,
      },
    );

    // Should have both messages from API
    expect(Object.keys(result.current.messages)).toHaveLength(2);

    // Now simulate navigation back to assistant landing page (chatId becomes null)
    // Mock the API response for null chatId (no data)
    mockUseChatMessages.mockReturnValueOnce({
      data: undefined,
      isLoading: false,
      error: null,
      refetch: vi.fn().mockResolvedValue({}),
    });

    // Rerender with null chatId (navigating back to assistant landing)
    act(() => {
      rerender({ chatId: null });
    });

    // Should have no messages - the completed messages should be cleared
    // This fixes the bug where user messages were showing but assistant messages were not
    expect(Object.keys(result.current.messages)).toHaveLength(0);
    expect(result.current.messageOrder).toHaveLength(0);
  });

  const lastReplyAnswered = () =>
    mockUseChatMessages.mockReturnValue({
      data: {
        messages: [
          {
            id: "msg-user-1",
            content: [{ content_type: "text", text: "Hello assistant" }],
            role: "user",
            created_at: "2023-01-01T12:00:00.000Z",
            previous_message_id: null,
            sibling_message_id: null,
            is_message_in_active_thread: true,
          },
          {
            id: "msg-asst-1",
            content: [{ content_type: "text", text: "Hello! How can I help?" }],
            role: "assistant",
            created_at: "2023-01-01T12:01:00.000Z",
            previous_message_id: "msg-user-1",
            sibling_message_id: null,
            is_message_in_active_thread: true,
          },
        ],
      },
      isLoading: false,
      error: null,
      refetch: vi.fn().mockResolvedValue({}),
    });
  const sentFollowUp = async () => {
    const { result } = renderHook(() => useChatMessaging("chat-123"), {
      wrapper: TestWrapper,
    });
    await act(async () => {
      await result.current.sendMessage("Follow-up");
    });
    const submit = mockCreateSSEConnection.mock.calls
      .filter((call: unknown[]) =>
        (call[0] as string).endsWith("/submitstream"),
      )
      .at(-1);
    return JSON.parse(submit?.[1].body as string) as Record<string, unknown>;
  };

  it("sends the last reply as the previous message, not the placeholder it adds for the new one", async () => {
    lastReplyAnswered();
    // The connection still open from the resume attempt makes the send wait
    // before it reads the conversation, after its placeholders have rendered.
    const body = await sentFollowUp();
    expect(body).toMatchObject({ previous_message_id: "msg-asst-1" });
    expect(body).not.toHaveProperty("interrupted_reply_heard");
  });

  it("tells the server what was heard of the reply it answers when its voice was cut off", async () => {
    lastReplyAnswered();
    vi.mocked(takeInterruptedReply).mockReturnValueOnce("Hello!");
    const body = await sentFollowUp();
    expect(takeInterruptedReply).toHaveBeenLastCalledWith("msg-asst-1");
    expect(body.interrupted_reply_heard).toBe("Hello!");
  });

  it("keeps what was heard for the next send when the server never took the message", async () => {
    lastReplyAnswered();
    vi.mocked(takeInterruptedReply).mockReturnValueOnce("Hello!");
    vi.mocked(putBackInterruptedReply).mockClear();
    await sentFollowUp();
    act(() => {
      sseCallbacks.onError?.(new Event("error"));
    });
    expect(putBackInterruptedReply).toHaveBeenCalledWith(
      "msg-asst-1",
      "Hello!",
    );
  });

  it("forgets what was heard when the chat changes", () => {
    vi.mocked(forgetInterruptedReply).mockClear();
    const { rerender } = renderHook(
      ({ chatId }: { chatId: string }) => useChatMessaging(chatId),
      { wrapper: TestWrapper, initialProps: { chatId: "chat-123" } },
    );
    expect(forgetInterruptedReply).not.toHaveBeenCalled();
    rerender({ chatId: "chat-456" });
    expect(forgetInterruptedReply).toHaveBeenCalled();
  });

  describe("X-Erato-Platform header", () => {
    /**
     * Helper: find all non-resumestream createSSEConnection calls and return
     * the options object (second arg) for each.
     */
    const getSSECallOptions = () =>
      mockCreateSSEConnection.mock.calls
        .filter(
          (call: unknown[]) => !(call[0] as string).includes("/resumestream"),
        )
        .map((call: unknown[]) => call[1] as Record<string, unknown>);

    const getResumeSSECallOptions = () =>
      mockCreateSSEConnection.mock.calls
        .filter((call: unknown[]) =>
          (call[0] as string).includes("/resumestream"),
        )
        .map((call: unknown[]) => call[1] as Record<string, unknown>);

    it('should default to "web" when called with a plain string chatId', () => {
      mockCreateSSEConnection.mockClear();

      renderHook(() => useChatMessaging("chat1"), {
        wrapper: TestWrapper,
      });

      // resumestream fires on mount — its header should be "web"
      const resumeCalls = getResumeSSECallOptions();
      expect(resumeCalls.length).toBeGreaterThanOrEqual(1);
      expect(resumeCalls[0].headers).toEqual(
        expect.objectContaining({ "X-Erato-Platform": "web" }),
      );
    });

    it('should default to "web" when platform is omitted from params object', () => {
      mockCreateSSEConnection.mockClear();

      renderHook(() => useChatMessaging({ chatId: "chat1" }), {
        wrapper: TestWrapper,
      });

      const resumeCalls = getResumeSSECallOptions();
      expect(resumeCalls.length).toBeGreaterThanOrEqual(1);
      expect(resumeCalls[0].headers).toEqual(
        expect.objectContaining({ "X-Erato-Platform": "web" }),
      );
    });

    it("should send custom platform header on sendMessage (submitstream)", async () => {
      mockCreateSSEConnection.mockClear();

      const { result } = renderHook(
        () => useChatMessaging({ chatId: "chat1", platform: "Mac" }),
        { wrapper: TestWrapper },
      );

      // Clear calls from the initial resumestream so we only inspect submitstream
      mockCreateSSEConnection.mockClear();

      await act(async () => {
        await result.current.sendMessage("Hello");
      });

      const calls = getSSECallOptions();
      expect(calls.length).toBeGreaterThanOrEqual(1);
      expect(calls[0].headers).toEqual(
        expect.objectContaining({ "X-Erato-Platform": "Mac" }),
      );
    });

    it("should send custom platform header on resumestream", () => {
      mockCreateSSEConnection.mockClear();

      renderHook(
        () => useChatMessaging({ chatId: "chat1", platform: "OfficeOnline" }),
        { wrapper: TestWrapper },
      );

      const resumeCalls = getResumeSSECallOptions();
      expect(resumeCalls.length).toBeGreaterThanOrEqual(1);
      expect(resumeCalls[0].headers).toEqual(
        expect.objectContaining({ "X-Erato-Platform": "OfficeOnline" }),
      );
    });

    it("should send custom platform header on editMessage (editstream)", async () => {
      mockCreateSSEConnection.mockClear();

      const { result } = renderHook(
        () => useChatMessaging({ chatId: "chat1", platform: "PC" }),
        { wrapper: TestWrapper },
      );

      // Clear initial resumestream calls
      mockCreateSSEConnection.mockClear();

      await act(async () => {
        await result.current.editMessage("msg1", "Edited text");
      });

      const calls = mockCreateSSEConnection.mock.calls.filter(
        (call: unknown[]) => (call[0] as string).includes("/editstream"),
      );
      expect(calls.length).toBe(1);
      expect(calls[0][1].headers).toEqual(
        expect.objectContaining({ "X-Erato-Platform": "PC" }),
      );
    });

    it("should send custom platform header on regenerateMessage (regeneratestream)", async () => {
      mockCreateSSEConnection.mockClear();

      const { result } = renderHook(
        () => useChatMessaging({ chatId: "chat1", platform: "PC" }),
        { wrapper: TestWrapper },
      );

      // Clear initial resumestream calls
      mockCreateSSEConnection.mockClear();

      await act(async () => {
        await result.current.regenerateMessage("msg2");
      });

      const calls = mockCreateSSEConnection.mock.calls.filter(
        (call: unknown[]) => (call[0] as string).includes("/regeneratestream"),
      );
      expect(calls.length).toBe(1);
      expect(calls[0][1].headers).toEqual(
        expect.objectContaining({ "X-Erato-Platform": "PC" }),
      );
    });
  });

  describe("delegation run mode", () => {
    const getSubmitStreamBodies = () =>
      mockCreateSSEConnection.mock.calls
        .filter((call: unknown[]) =>
          (call[0] as string).includes("/submitstream"),
        )
        .map((call: unknown[]) =>
          JSON.parse((call[1] as { body: string }).body),
        );

    it("keeps discovery separate from named IDs on the wire", async () => {
      mockCreateSSEConnection.mockClear();
      const { result } = renderHook(() => useChatMessaging("chat1"), {
        wrapper: TestWrapper,
      });
      await act(async () => {
        await result.current.sendMessage(
          '@Any @"Any"',
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          [
            { id: "assistant-discovery", name: "Any", kind: "discovery" },
            { id: "named-any", name: '"Any"' },
          ],
        );
      });
      expect(getSubmitStreamBodies()[0]).toMatchObject({
        allow_assistant_discovery: true,
        mentioned_assistant_ids: ["named-any"],
      });
    });

    it("threads a chosen background mode into the submitstream body", async () => {
      mockCreateSSEConnection.mockClear();

      const { result } = renderHook(() => useChatMessaging("chat1"), {
        wrapper: TestWrapper,
      });

      await act(async () => {
        await result.current.sendMessage(
          "@Researcher take over",
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          [{ id: "assistant-research", name: "Researcher" }],
          "background",
        );
      });

      const bodies = getSubmitStreamBodies();
      expect(bodies.length).toBe(1);
      expect(bodies[0]).toMatchObject({
        user_message: "@Researcher take over",
        mentioned_assistant_ids: ["assistant-research"],
        delegation_run_mode: "background",
      });
    });

    it("omits delegation_run_mode when no mode was chosen", async () => {
      mockCreateSSEConnection.mockClear();

      const { result } = renderHook(() => useChatMessaging("chat1"), {
        wrapper: TestWrapper,
      });

      await act(async () => {
        await result.current.sendMessage(
          "@Researcher take over",
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          [{ id: "assistant-research", name: "Researcher" }],
        );
      });

      const bodies = getSubmitStreamBodies();
      expect(bodies.length).toBe(1);
      expect(bodies[0]).not.toHaveProperty("delegation_run_mode");
    });

    it("seeds a new chat with the write switch through the submitstream body", async () => {
      mockCreateSSEConnection.mockClear();
      const updateChat = vi.fn().mockResolvedValue({});
      (useUpdateChat as unknown as ReturnType<typeof vi.fn>).mockReturnValue({
        mutateAsync: updateChat,
      });

      const { result } = renderHook(() => useChatMessaging(null), {
        wrapper: TestWrapper,
      });

      await act(async () => {
        await result.current.sendMessage(
          "reads only please",
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          false,
        );
      });

      const bodies = getSubmitStreamBodies();
      expect(bodies.length).toBe(1);
      expect(bodies[0]).toMatchObject({ mcp_write_tools_enabled: false });
      expect(bodies[0]).not.toHaveProperty("existing_chat_id");
      expect(updateChat).not.toHaveBeenCalled();
    });

    // A silent chat already has a row and the seed is ignored once
    // existing_chat_id is set, so the switch is written onto that row.
    it("writes the switch onto a silent chat instead of seeding the body", async () => {
      mockCreateSSEConnection.mockClear();
      const updateChat = vi.fn().mockResolvedValue({});
      (useUpdateChat as unknown as ReturnType<typeof vi.fn>).mockReturnValue({
        mutateAsync: updateChat,
      });
      const { result } = renderHook(
        () => useChatMessaging({ chatId: null, silentChatId: "silent-1" }),
        { wrapper: TestWrapper },
      );

      await act(async () => {
        await result.current.sendMessage(
          "reads only please",
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          false,
        );
      });

      expect(updateChat).toHaveBeenCalledWith({
        pathParams: { chatId: "silent-1" },
        body: { mcp_write_tools_enabled: false },
      });
      const bodies = getSubmitStreamBodies();
      expect(bodies.length).toBe(1);
      expect(bodies[0]).toMatchObject({ existing_chat_id: "silent-1" });
      expect(bodies[0]).not.toHaveProperty("mcp_write_tools_enabled");
    });

    it("sends the efforts picked before a new chat existed, never for an existing chat", async () => {
      useReasoningEffortDraftStore.getState().set("solver", "high");
      try {
        mockCreateSSEConnection.mockClear();
        const fresh = renderHook(() => useChatMessaging(null), {
          wrapper: TestWrapper,
        });
        await act(async () => {
          await fresh.result.current.sendMessage("hello", undefined, "solver");
        });
        expect(getSubmitStreamBodies()).toMatchObject([
          { reasoning_efforts: { solver: "high" } },
        ]);

        mockCreateSSEConnection.mockClear();
        const existing = renderHook(() => useChatMessaging("chat1"), {
          wrapper: TestWrapper,
        });
        await act(async () => {
          await existing.result.current.sendMessage(
            "hello",
            undefined,
            "solver",
          );
        });
        const [body] = getSubmitStreamBodies();
        expect(body).not.toHaveProperty("reasoning_efforts");
      } finally {
        useReasoningEffortDraftStore.getState().clear();
      }
    });

    it("never seeds an existing chat", async () => {
      mockCreateSSEConnection.mockClear();
      const updateChat = vi.fn().mockResolvedValue({});
      (useUpdateChat as unknown as ReturnType<typeof vi.fn>).mockReturnValue({
        mutateAsync: updateChat,
      });

      const { result } = renderHook(() => useChatMessaging("chat1"), {
        wrapper: TestWrapper,
      });

      await act(async () => {
        await result.current.sendMessage(
          "reads only please",
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          false,
        );
      });

      const bodies = getSubmitStreamBodies();
      expect(bodies.length).toBe(1);
      expect(bodies[0]).not.toHaveProperty("mcp_write_tools_enabled");
      expect(updateChat).not.toHaveBeenCalled();
    });

    it("seeds a new chat with the switched-off servers through the submitstream body", async () => {
      mockCreateSSEConnection.mockClear();
      const updateChat = vi.fn().mockResolvedValue({});
      (useUpdateChat as unknown as ReturnType<typeof vi.fn>).mockReturnValue({
        mutateAsync: updateChat,
      });

      const { result } = renderHook(() => useChatMessaging(null), {
        wrapper: TestWrapper,
      });

      await act(async () => {
        await result.current.sendMessage(
          "without linear please",
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          ["linear"],
        );
      });

      const bodies = getSubmitStreamBodies();
      expect(bodies.length).toBe(1);
      expect(bodies[0]).toMatchObject({ disabled_mcp_server_ids: ["linear"] });
      expect(bodies[0]).not.toHaveProperty("mcp_write_tools_enabled");
      expect(bodies[0]).not.toHaveProperty("existing_chat_id");
      expect(updateChat).not.toHaveBeenCalled();
    });

    // Both seeds land on the silent chat's row in one update.
    it("writes both seeds onto a silent chat in a single update", async () => {
      mockCreateSSEConnection.mockClear();
      const updateChat = vi.fn().mockResolvedValue({});
      (useUpdateChat as unknown as ReturnType<typeof vi.fn>).mockReturnValue({
        mutateAsync: updateChat,
      });
      const { result } = renderHook(
        () => useChatMessaging({ chatId: null, silentChatId: "silent-1" }),
        { wrapper: TestWrapper },
      );

      await act(async () => {
        await result.current.sendMessage(
          "without linear please",
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          false,
          ["linear"],
        );
      });

      expect(updateChat).toHaveBeenCalledTimes(1);
      expect(updateChat).toHaveBeenCalledWith({
        pathParams: { chatId: "silent-1" },
        body: {
          mcp_write_tools_enabled: false,
          disabled_mcp_server_ids: ["linear"],
        },
      });
      const bodies = getSubmitStreamBodies();
      expect(bodies.length).toBe(1);
      expect(bodies[0]).toMatchObject({ existing_chat_id: "silent-1" });
      expect(bodies[0]).not.toHaveProperty("disabled_mcp_server_ids");
      expect(bodies[0]).not.toHaveProperty("mcp_write_tools_enabled");
    });

    it("seeds a new chat with the switched-off tools through the submitstream body", async () => {
      mockCreateSSEConnection.mockClear();
      const updateChat = vi.fn().mockResolvedValue({});
      (useUpdateChat as unknown as ReturnType<typeof vi.fn>).mockReturnValue({
        mutateAsync: updateChat,
      });

      const { result } = renderHook(() => useChatMessaging(null), {
        wrapper: TestWrapper,
      });

      await act(async () => {
        await result.current.sendMessage(
          "no issue creation please",
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          ["linear/create_issue"],
        );
      });

      const bodies = getSubmitStreamBodies();
      expect(bodies.length).toBe(1);
      expect(bodies[0]).toMatchObject({
        disabled_mcp_tools: ["linear/create_issue"],
      });
      expect(bodies[0]).not.toHaveProperty("disabled_mcp_server_ids");
      expect(bodies[0]).not.toHaveProperty("mcp_write_tools_enabled");
      expect(bodies[0]).not.toHaveProperty("existing_chat_id");
      expect(updateChat).not.toHaveBeenCalled();
    });

    // All three seeds land on the silent chat's row in one update.
    it("writes the tool seed onto a silent chat together with the other seeds", async () => {
      mockCreateSSEConnection.mockClear();
      const updateChat = vi.fn().mockResolvedValue({});
      (useUpdateChat as unknown as ReturnType<typeof vi.fn>).mockReturnValue({
        mutateAsync: updateChat,
      });
      const { result } = renderHook(
        () => useChatMessaging({ chatId: null, silentChatId: "silent-1" }),
        { wrapper: TestWrapper },
      );

      await act(async () => {
        await result.current.sendMessage(
          "no issue creation please",
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          false,
          ["github"],
          ["linear/create_issue"],
        );
      });

      expect(updateChat).toHaveBeenCalledTimes(1);
      expect(updateChat).toHaveBeenCalledWith({
        pathParams: { chatId: "silent-1" },
        body: {
          mcp_write_tools_enabled: false,
          disabled_mcp_server_ids: ["github"],
          disabled_mcp_tools: ["linear/create_issue"],
        },
      });
      const bodies = getSubmitStreamBodies();
      expect(bodies.length).toBe(1);
      expect(bodies[0]).toMatchObject({ existing_chat_id: "silent-1" });
      expect(bodies[0]).not.toHaveProperty("disabled_mcp_tools");
    });

    it("writes the tool seed alone onto a silent chat when it is the only seed", async () => {
      mockCreateSSEConnection.mockClear();
      const updateChat = vi.fn().mockResolvedValue({});
      (useUpdateChat as unknown as ReturnType<typeof vi.fn>).mockReturnValue({
        mutateAsync: updateChat,
      });
      const { result } = renderHook(
        () => useChatMessaging({ chatId: null, silentChatId: "silent-1" }),
        { wrapper: TestWrapper },
      );

      await act(async () => {
        await result.current.sendMessage(
          "no issue creation please",
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          ["linear/create_issue"],
        );
      });

      expect(updateChat).toHaveBeenCalledWith({
        pathParams: { chatId: "silent-1" },
        body: { disabled_mcp_tools: ["linear/create_issue"] },
      });
    });

    it("never seeds an existing chat with switched-off tools", async () => {
      mockCreateSSEConnection.mockClear();
      const updateChat = vi.fn().mockResolvedValue({});
      (useUpdateChat as unknown as ReturnType<typeof vi.fn>).mockReturnValue({
        mutateAsync: updateChat,
      });

      const { result } = renderHook(() => useChatMessaging("chat1"), {
        wrapper: TestWrapper,
      });

      await act(async () => {
        await result.current.sendMessage(
          "no issue creation please",
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          ["linear/create_issue"],
        );
      });

      const bodies = getSubmitStreamBodies();
      expect(bodies.length).toBe(1);
      expect(bodies[0]).not.toHaveProperty("disabled_mcp_tools");
      expect(updateChat).not.toHaveBeenCalled();
    });

    it("never seeds an existing chat with switched-off servers", async () => {
      mockCreateSSEConnection.mockClear();
      const updateChat = vi.fn().mockResolvedValue({});
      (useUpdateChat as unknown as ReturnType<typeof vi.fn>).mockReturnValue({
        mutateAsync: updateChat,
      });

      const { result } = renderHook(() => useChatMessaging("chat1"), {
        wrapper: TestWrapper,
      });

      await act(async () => {
        await result.current.sendMessage(
          "without linear please",
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          ["linear"],
        );
      });

      const bodies = getSubmitStreamBodies();
      expect(bodies.length).toBe(1);
      expect(bodies[0]).not.toHaveProperty("disabled_mcp_server_ids");
      expect(updateChat).not.toHaveBeenCalled();
    });
  });
  describe("continueToolApproval", () => {
    const parkedMessage = {
      id: "assistant-parked-1",
      role: "assistant" as const,
      createdAt: "2026-02-18T12:00:00.000Z",
      status: "complete" as const,
      // A real park carries whatever the turn produced before it stopped, so
      // the approval request is NOT at index 0.
      content: [
        { content_type: "text" as const, text: "Let me publish that. " },
        {
          content_type: "tool_approval_request" as const,
          tool_call_id: "call_probe",
          tool_name: "publish_approval_probe",
          mcp_server_id: "mock_mcp_approval",
          input: { channel: "release" },
          annotations: {},
          preset: "restrictive",
          allow_always: false,
          requested_at: "2026-02-18T12:00:01.000Z",
        },
      ],
    };

    const seedParkedChat = () => {
      act(() => {
        useMessagingStore
          .getState()
          .setApiMessages([parkedMessage as never], "chat1");
      });
    };

    // A batch of tasks that parked: each child's placeholder stays at the slot
    // it reserved at launch, carrying `input_required`, and the approval part is
    // appended last.
    const parkedTaskMessage = {
      id: "assistant-parked-tasks-1",
      role: "assistant" as const,
      createdAt: "2026-02-18T12:00:00.000Z",
      status: "complete" as const,
      content: [
        { content_type: "text" as const, text: "Starting two tasks. " },
        {
          content_type: "tool_use" as const,
          tool_call_id: "task-call-1",
          tool_name: "delegate_task",
          input: { task: "one" },
          output: { status: "input_required", delegate_chat_id: "child-1" },
          status: "in_progress" as const,
        },
        {
          content_type: "tool_use" as const,
          tool_call_id: "task-call-2",
          tool_name: "delegate_task",
          input: { task: "two" },
          output: { status: "input_required", delegate_chat_id: "child-2" },
          status: "in_progress" as const,
        },
        {
          content_type: "tool_approval_request" as const,
          tool_call_id: "task-call-1",
          tool_name: "delegate_task",
          mcp_server_id: "",
          input: { task: "one" },
          annotations: {},
          preset: "restrictive",
          allow_always: true,
          requested_at: "2026-02-18T12:00:01.000Z",
          kind: "delegated_task",
        },
      ],
    };

    const seedParkedTaskChat = () => {
      act(() => {
        useMessagingStore
          .getState()
          .setApiMessages([parkedTaskMessage as never], "chat1");
      });
    };

    const getContinueCall = () =>
      mockCreateSSEConnection.mock.calls.find((call: unknown[]) =>
        (call[0] as string).includes("/continuestream"),
      );

    beforeEach(() => {
      mockCreateSSEConnection.mockClear();
      sseCallbacks = {};
    });

    describe("read back in audio mode", () => {
      const item = {
        approval_id: "call_probe",
        tool_call_id: "call_probe",
        tool_name: "publish_approval_probe",
        input: { channel: "release" },
      };
      const decideWith = (
        decision: ToolApprovalDecision,
        voiceReceipt?: string,
      ) => {
        useSpeechPlayback.setState({
          conversational: true,
          enabled: true,
          spokenTurn: "chat1",
        });
        vi.mocked(waitLines.beginWaitTurn).mockClear();
        const { result } = renderHook(() => useChatMessaging("chat1"), {
          wrapper: TestWrapper,
        });
        seedParkedChat();
        act(() => {
          void result.current
            .continueToolApproval({
              messageId: parkedMessage.id,
              decision,
              toolCallId: "call_probe",
              toolName: "publish_approval_probe",
              toolInput: { channel: "release" },
              mcpServerId: "mock_mcp_approval",
              approvalIds: ["call_probe"],
              items: [item] as never,
              itemDecisions: [
                {
                  approvalId: "call_probe",
                  decision,
                  ...(voiceReceipt ? { voiceReceipt } : {}),
                },
              ],
            })
            .catch(() => {});
        });
        const [, options] = vi.mocked(waitLines.beginWaitTurn).mock
          .calls[0] as [string, { continuation?: boolean; opener?: boolean }];
        const seeded = useMessagingStore.getState().getStreaming("chat1")
          .content as { content_type: string; voice?: unknown }[];
        return {
          options,
          decision: seeded.find(
            (part) =>
              part.content_type === "tool_approval" ||
              part.content_type === "tool_rejection",
          ),
        };
      };

      afterEach(() => {
        useSpeechPlayback.setState({
          conversational: false,
          enabled: false,
          spokenTurn: undefined,
        });
      });

      it("a tap opens the wait like a turn's, with its opener", () => {
        const { options, decision } = decideWith("approve");
        expect(options).toMatchObject({ continuation: true, opener: true });
        expect(decision?.voice).toBeUndefined();
      });

      it("an approval by voice keeps the opener, which its spoken answer then keeps out, and shows it was by voice", () => {
        const { options, decision } = decideWith("approve", "receipt-1");
        expect(options).toMatchObject({ continuation: true, opener: true });
        expect(decision?.voice).toBeDefined();
      });

      it("a refusal by voice was answered aloud already: no opener", () => {
        const { options, decision } = decideWith("reject", "receipt-2");
        expect(options).toMatchObject({ continuation: true, opener: false });
        expect(decision?.voice).toBeDefined();
      });
    });

    it("tells the server which client tools this device runs, since an approved one runs here", () => {
      const { result } = renderHook(() => useChatMessaging("chat1"), {
        wrapper: TestWrapper,
      });
      seedParkedChat();

      act(() => {
        void result.current.continueToolApproval({
          messageId: parkedMessage.id,
          decision: "approve",
          toolCallId: "call_probe",
          toolName: "publish_approval_probe",
          toolInput: { channel: "release" },
          mcpServerId: "mock_mcp_approval",
        });
      });

      const options = getContinueCall()?.[1] as { headers?: object };
      expect(options.headers).toHaveProperty("X-Erato-Client-Tools");
    });

    it("releases the decision as soon as the server accepts it, not when the continuation ends", async () => {
      const { result } = renderHook(() => useChatMessaging("chat1"), {
        wrapper: TestWrapper,
      });
      seedParkedChat();

      let resolved = false;
      let pending!: Promise<void>;
      act(() => {
        pending = result.current
          .continueToolApproval({
            messageId: parkedMessage.id,
            decision: "approve",
            toolCallId: "call_probe",
            toolName: "publish_approval_probe",
            toolInput: { channel: "release" },
            mcpServerId: "mock_mcp_approval",
          })
          .then(() => {
            resolved = true;
          });
      });

      // The stream is open-ended; nothing has closed it.
      await act(async () => {
        await Promise.resolve();
      });
      expect(resolved).toBe(false);

      await act(async () => {
        sseCallbacks.onOpen?.();
        await pending;
      });
      expect(resolved).toBe(true);

      const call = getContinueCall();
      expect(call).toBeDefined();
      expect(JSON.parse((call![1] as { body: string }).body)).toEqual({
        message_id: parkedMessage.id,
        decision: "approve",
        shows_child_items: true,
        shows_limit_and_builtin_child_items: true,
      });
    });

    it("seeds the parked parts plus the decision and the gated call, so the server's delta indices line up", async () => {
      const { result } = renderHook(() => useChatMessaging("chat1"), {
        wrapper: TestWrapper,
      });
      seedParkedChat();

      await act(async () => {
        const pending = result.current.continueToolApproval({
          messageId: parkedMessage.id,
          decision: "approve",
          toolCallId: "call_probe",
          toolName: "publish_approval_probe",
          toolInput: { channel: "release" },
          mcpServerId: "mock_mcp_approval",
        });
        sseCallbacks.onOpen?.();
        await pending;
      });

      const seeded = useMessagingStore.getState().getStreaming("chat1");
      expect(seeded.isStreaming).toBe(true);
      expect(seeded.currentMessageId).toBe(parkedMessage.id);
      expect(seeded.content.map((part) => part.content_type)).toEqual([
        "text",
        "tool_approval_request",
        "tool_approval",
        "tool_use",
      ]);
      // The buffer, not the persisted copy, is what the transcript renders
      // for this id — so the consent card sees its decision at once.
      expect(
        result.current.messages[parkedMessage.id].content.map(
          (part) => part.content_type,
        ),
      ).toEqual(["text", "tool_approval_request", "tool_approval", "tool_use"]);
      expect(result.current.isPendingResponse).toBe(true);

      // The backend numbers the answer at persisted length + 2 — verified
      // against the live wire in the backend integration tests.
      await act(async () => {
        sseCallbacks.onMessage?.({
          data: JSON.stringify({
            message_type: "text_delta",
            message_id: parkedMessage.id,
            content_index: 4,
            new_text: "ANSWER",
          }),
          type: "message",
        });
      });

      const streamed = useMessagingStore.getState().getStreaming("chat1");
      expect(streamed.content).toHaveLength(5);
      expect(streamed.content[4]).toEqual({
        content_type: "text",
        text: "ANSWER",
      });

      // The server's terminal update for the gated call finds the seeded
      // part by id and settles it in place — no insertion, no drift.
      await act(async () => {
        sseCallbacks.onMessage?.({
          data: JSON.stringify({
            message_type: "tool_call_update",
            message_id: parkedMessage.id,
            content_index: 3,
            tool_call_id: "call_probe",
            tool_name: "publish_approval_probe",
            status: "success",
            output: { published: true },
          }),
          type: "message",
        });
      });
      const settled = useMessagingStore.getState().getStreaming("chat1");
      expect(settled.content).toHaveLength(5);
      expect(settled.content[3]).toEqual(
        expect.objectContaining({
          content_type: "tool_use",
          status: "success",
          output: { published: true },
        }),
      );
    });

    const taskItems = [
      {
        approval_id: "task-call-1",
        tool_call_id: "task-call-1",
        tool_name: "delegate_task",
        input: { task: "one" },
        child: { child_chat_id: "child-1", mcp_server_id: "mock_mcp_files" },
      },
      {
        approval_id: "task-call-2",
        tool_call_id: "task-call-2",
        tool_name: "delegate_task",
        input: { task: "two" },
        child: { child_chat_id: "child-2", mcp_server_id: "mock_mcp_approval" },
      },
    ];

    it("seeds only the decisions when the settled calls are children of this turn", async () => {
      const { result } = renderHook(() => useChatMessaging("chat1"), {
        wrapper: TestWrapper,
      });
      seedParkedTaskChat();

      await act(async () => {
        const pending = result.current.continueToolApproval({
          messageId: parkedTaskMessage.id,
          decision: "approve",
          toolCallId: "task-call-1",
          toolName: "delegate_task",
          mcpServerId: "",
          kind: "delegated_task",
          approvalIds: ["task-call-1", "task-call-2"],
          items: taskItems,
        });
        sseCallbacks.onOpen?.();
        await pending;
      });

      // A parked child's slot already sits on the row and is overwritten where
      // it stands, so seeding a call for it would push every later index out.
      const seeded = useMessagingStore.getState().getStreaming("chat1");
      expect(seeded.content.map((part) => part.content_type)).toEqual([
        "text",
        "tool_use",
        "tool_use",
        "tool_approval_request",
        "tool_approval",
        "tool_approval",
      ]);
      expect(seeded.content.slice(1, 3)).toEqual(
        parkedTaskMessage.content.slice(1, 3),
      );
      expect(seeded.content[4]).toEqual(
        expect.objectContaining({
          approval_id: "task-call-1",
          child_chat_id: "child-1",
        }),
      );
    });

    it("drops the roster of every server a standing answer was written on", async () => {
      const { result } = renderHook(() => useChatMessaging("chat1"), {
        wrapper: TestWrapper,
      });
      seedParkedTaskChat();
      mockInvalidateQueries.mockClear();

      await act(async () => {
        const pending = result.current.continueToolApproval({
          messageId: parkedTaskMessage.id,
          decision: "approve_always",
          toolCallId: "task-call-1",
          toolName: "delegate_task",
          mcpServerId: "",
          kind: "delegated_task",
          approvalIds: ["task-call-1", "task-call-2"],
          itemDecisions: [
            { approvalId: "task-call-1", decision: "approve_always" },
            { approvalId: "task-call-2", decision: "approve_always" },
          ],
          items: taskItems,
        });
        sseCallbacks.onOpen?.();
        await pending;
      });

      // Two children of one turn, two different servers: a grant on each is
      // written where that child's tool lives.
      const invalidated = mockInvalidateQueries.mock.calls.map(
        (call) => (call[0] as { queryKey: unknown[] }).queryKey,
      );
      expect(invalidated).toEqual(
        expect.arrayContaining([
          ["mcpServerTools", "mock_mcp_files"],
          ["mcpServerTools", "mock_mcp_approval"],
        ]),
      );
    });

    // The turn's own gated call with one of its tasks parked in the same batch:
    // the task's slot sits on the row, and the stop asks about both.
    const parkedMixedMessage = (kind: "mcp_tool" | "client_tool") => ({
      id: "assistant-parked-mixed-1",
      role: "assistant" as const,
      createdAt: "2026-02-18T12:00:00.000Z",
      status: "complete" as const,
      content: [
        { content_type: "text" as const, text: "Publishing and asking. " },
        {
          content_type: "tool_use" as const,
          tool_call_id: "task-call-1",
          tool_name: "delegate_task",
          input: { task: "one" },
          output: { status: "input_required", delegate_chat_id: "child-1" },
          status: "in_progress" as const,
        },
        {
          content_type: "tool_approval_request" as const,
          tool_call_id: "own-call",
          tool_name: "publish_approval_probe",
          mcp_server_id: kind === "mcp_tool" ? "mock_mcp_approval" : "word",
          input: { channel: "release" },
          annotations: {},
          preset: "restrictive",
          allow_always: kind === "client_tool",
          requested_at: "2026-02-18T12:00:01.000Z",
          kind,
        },
      ],
    });

    const mixedItems = [
      {
        approval_id: "own-call",
        tool_call_id: "own-call",
        tool_name: "publish_approval_probe",
        input: { channel: "release" },
        child: null,
      },
      {
        approval_id: "task-call-1",
        tool_call_id: "task-call-1",
        tool_name: "delegate_task",
        input: { task: "one" },
        child: { child_chat_id: "child-1", mcp_server_id: "mock_mcp_files" },
      },
    ];

    const continueMixed = async (
      kind: "mcp_tool" | "client_tool",
      decisions: [string, ToolApprovalDecision][],
    ) => {
      const message = parkedMixedMessage(kind);
      const { result } = renderHook(() => useChatMessaging("chat1"), {
        wrapper: TestWrapper,
      });
      act(() => {
        useMessagingStore
          .getState()
          .setApiMessages([message as never], "chat1");
      });
      mockInvalidateQueries.mockClear();
      await act(async () => {
        const pending = result.current.continueToolApproval({
          messageId: message.id,
          decision: decisions[0][1],
          toolCallId: "own-call",
          toolName: "publish_approval_probe",
          toolInput: { channel: "release" },
          mcpServerId: message.content[2].mcp_server_id as string,
          kind,
          approvalIds: mixedItems.map((item) => item.approval_id),
          itemDecisions: decisions.map(([approvalId, decision]) => ({
            approvalId,
            decision,
          })),
          items: mixedItems,
        });
        sseCallbacks.onOpen?.();
        await pending;
      });
      return useMessagingStore.getState().getStreaming("chat1").content;
    };

    it("seeds the turn's own call before its parked task on a mixed MCP stop", async () => {
      const seeded = await continueMixed("mcp_tool", [
        ["own-call", "approve"],
        ["task-call-1", "reject"],
      ]);

      // The server runs the turn's own call first, then settles each task.
      expect(seeded.map((part) => part.content_type)).toEqual([
        "text",
        "tool_use",
        "tool_approval_request",
        "tool_approval",
        "tool_use",
        "tool_rejection",
      ]);
      expect(seeded[4]).toEqual(
        expect.objectContaining({
          tool_call_id: "own-call",
          status: "in_progress",
        }),
      );
      expect(seeded[5]).toEqual(
        expect.objectContaining({
          approval_id: "task-call-1",
          child_chat_id: "child-1",
        }),
      );
    });

    it("dispatches an approved client tool after its parked task's decision", async () => {
      const seeded = await continueMixed("client_tool", [
        ["own-call", "approve"],
        ["task-call-1", "approve"],
      ]);

      // The approved call runs once the turn resumes, after every decision.
      expect(seeded.map((part) => part.content_type)).toEqual([
        "text",
        "tool_use",
        "tool_approval_request",
        "tool_approval",
        "tool_approval",
        "tool_use",
      ]);
      expect(seeded[5]).toEqual(
        expect.objectContaining({
          tool_call_id: "own-call",
          status: "in_progress",
        }),
      );
    });

    it("saves each standing answer of a mixed client-tool stop where it lives", async () => {
      await continueMixed("client_tool", [
        ["own-call", "approve_always"],
        ["task-call-1", "approve_always"],
      ]);

      const invalidated = mockInvalidateQueries.mock.calls.map(
        (call) => (call[0] as { queryKey: unknown[] }).queryKey,
      );
      expect(invalidated).toEqual(
        expect.arrayContaining([
          ["profile"],
          ["mcpServerTools", "mock_mcp_files"],
          ["userToolApprovalSettings"],
        ]),
      );
      expect(invalidated).not.toContainEqual(["mcpServerTools", "word"]);
    });

    it.each(["approve", "reject", "withdraw"] as const)(
      "seeds only the budget decision for %s so delta indices stay aligned",
      async (decision) => {
        const { result } = renderHook(() => useChatMessaging("chat1"), {
          wrapper: TestWrapper,
        });
        seedParkedChat();
        await act(async () => {
          const pending = result.current.continueToolApproval({
            messageId: parkedMessage.id,
            decision,
            toolCallId: "budget-1",
            toolName: "Tool-call budget",
            mcpServerId: "",
            kind: "tool_call_limit",
          });
          sseCallbacks.onOpen?.();
          await pending;
        });
        const seeded = useMessagingStore.getState().getStreaming("chat1");
        expect(seeded.content.map((part) => part.content_type)).toEqual([
          "text",
          "tool_approval_request",
          decision === "approve" ? "tool_approval" : "tool_rejection",
        ]);
      },
    );

    it("seeds a refusal slot only for the plan items that were declined", async () => {
      const { result } = renderHook(() => useChatMessaging("chat1"), {
        wrapper: TestWrapper,
      });
      seedParkedChat();

      await act(async () => {
        const pending = result.current.continueToolApproval({
          messageId: parkedMessage.id,
          decision: "approve",
          toolCallId: "call-a",
          toolName: "delegate_task",
          mcpServerId: "",
          kind: "task_plan",
          approvalIds: ["plan:0:0", "plan:0:1"],
          itemDecisions: [
            { approvalId: "plan:0:0", decision: "approve" },
            { approvalId: "plan:0:1", decision: "reject" },
          ],
          items: [
            {
              approval_id: "plan:0:0",
              tool_call_id: "call-a",
              tool_name: "delegate_task",
              input: { task: "one" },
            },
            {
              approval_id: "plan:0:1",
              tool_call_id: "call-b",
              tool_name: "delegate_task",
              input: { task: "two" },
            },
          ],
        });
        sseCallbacks.onOpen?.();
        await pending;
      });

      // An approved plan item is dispatched later in the turn and gets its slot
      // then; a declined one is refused right away.
      const seeded = useMessagingStore.getState().getStreaming("chat1");
      expect(seeded.content.map((part) => part.content_type)).toEqual([
        "text",
        "tool_approval_request",
        "tool_approval",
        "tool_rejection",
        "tool_use",
      ]);
      expect(seeded.content[4]).toEqual(
        expect.objectContaining({ tool_call_id: "call-b", status: "error" }),
      );
      const call = getContinueCall();
      expect(JSON.parse((call![1] as { body: string }).body)).toEqual({
        message_id: parkedMessage.id,
        decisions: [
          { approval_id: "plan:0:0", decision: "approve" },
          { approval_id: "plan:0:1", decision: "reject" },
        ],
        shows_child_items: true,
        shows_limit_and_builtin_child_items: true,
      });
    });

    it("records a withdrawal as the denial it is", async () => {
      const { result } = renderHook(() => useChatMessaging("chat1"), {
        wrapper: TestWrapper,
      });
      seedParkedChat();

      await act(async () => {
        const pending = result.current.continueToolApproval({
          messageId: parkedMessage.id,
          decision: "withdraw",
          toolCallId: "call_probe",
          toolName: "publish_approval_probe",
          mcpServerId: "mock_mcp_approval",
        });
        sseCallbacks.onOpen?.();
        await pending;
      });

      const seeded = useMessagingStore.getState().getStreaming("chat1");
      expect(seeded.content[2]).toEqual(
        expect.objectContaining({
          content_type: "tool_rejection",
          reason: "withdrawn",
        }),
      );
      // The turn goes on with the denial, so the gated call is settled as
      // failed rather than left spinning.
      expect(seeded.content[3]).toEqual(
        expect.objectContaining({ content_type: "tool_use", status: "error" }),
      );
    });

    it("marks a denial's gated call as failed rather than leaving it spinning", async () => {
      const { result } = renderHook(() => useChatMessaging("chat1"), {
        wrapper: TestWrapper,
      });
      seedParkedChat();

      await act(async () => {
        const pending = result.current.continueToolApproval({
          messageId: parkedMessage.id,
          decision: "reject",
          toolCallId: "call_probe",
          toolName: "publish_approval_probe",
          mcpServerId: "mock_mcp_approval",
        });
        sseCallbacks.onOpen?.();
        await pending;
      });

      const seeded = useMessagingStore.getState().getStreaming("chat1");
      expect(seeded.content.map((part) => part.content_type)).toEqual([
        "text",
        "tool_approval_request",
        "tool_rejection",
        "tool_use",
      ]);
      expect((seeded.content[3] as { status?: string }).status).toBe("error");
    });

    it("clears the park indicator so a stale poll cannot resurrect it", async () => {
      const { result } = renderHook(() => useChatMessaging("chat1"), {
        wrapper: TestWrapper,
      });
      seedParkedChat();
      act(() => {
        useGenerationStatusStore
          .getState()
          .seedActionRequired("chat1", "2026-02-18T12:00:01.000Z");
      });

      await act(async () => {
        const pending = result.current.continueToolApproval({
          messageId: parkedMessage.id,
          decision: "approve",
          toolCallId: "call_probe",
          toolName: "publish_approval_probe",
          mcpServerId: "mock_mcp_approval",
        });
        sseCallbacks.onOpen?.();
        await pending;
      });

      expect(
        useGenerationStatusStore.getState().statusByChatId["chat1"]?.kind,
      ).toBe("running");
    });

    it("rolls the transcript back when the server refuses the decision", async () => {
      const { result } = renderHook(() => useChatMessaging("chat1"), {
        wrapper: TestWrapper,
      });
      seedParkedChat();

      let rejection: unknown;
      await act(async () => {
        const pending = result.current
          .continueToolApproval({
            messageId: parkedMessage.id,
            decision: "approve",
            toolCallId: "call_probe",
            toolName: "publish_approval_probe",
            mcpServerId: "mock_mcp_approval",
          })
          .catch((cause: unknown) => {
            rejection = cause;
          });
        sseCallbacks.onError?.(
          new Error("SSE request failed: Message generation is not awaiting"),
        );
        await pending;
      });

      expect((rejection as Error).message).toContain("not awaiting");
      const rolledBack = useMessagingStore.getState().getStreaming("chat1");
      expect(rolledBack.isStreaming).toBe(false);
      expect(rolledBack.currentMessageId).toBeNull();
      // The park is the truth again: a running entry would outrank every
      // later re-seed of the (older) park marker and stick until reload.
      expect(
        useGenerationStatusStore.getState().statusByChatId["chat1"],
      ).toEqual(
        expect.objectContaining({
          kind: "action_required",
          startedAt: "2026-02-18T12:00:01.000Z",
        }),
      );
    });

    it("refuses a decision while the previous turn is still settling", async () => {
      const { result } = renderHook(() => useChatMessaging("chat1"), {
        wrapper: TestWrapper,
      });
      seedParkedChat();
      // A send holds the submitting flag until its completion refetch lands.
      await act(async () => {
        await result.current.sendMessage("hello");
      });

      await expect(
        result.current.continueToolApproval({
          messageId: parkedMessage.id,
          decision: "approve",
          toolCallId: "call_probe",
          toolName: "publish_approval_probe",
          mcpServerId: "mock_mcp_approval",
        }),
      ).rejects.toThrow(/still settling/);
    });

    it("refuses a decision for a message it has no local copy of", async () => {
      const { result } = renderHook(() => useChatMessaging("chat1"), {
        wrapper: TestWrapper,
      });

      await expect(
        result.current.continueToolApproval({
          messageId: "not-loaded",
          decision: "approve",
          toolCallId: "call_probe",
          toolName: "publish_approval_probe",
          mcpServerId: "mock_mcp_approval",
        }),
      ).rejects.toThrow(/not loaded/);
      expect(getContinueCall()).toBeUndefined();
      expect(
        useMessagingStore.getState().getStreaming("chat1").isStreaming,
      ).toBe(false);
    });

    it("rejects and rolls back when the connection is aborted before the server answered", async () => {
      const { result } = renderHook(() => useChatMessaging("chat1"), {
        wrapper: TestWrapper,
      });
      seedParkedChat();

      let rejection: unknown;
      await act(async () => {
        const pending = result.current
          .continueToolApproval({
            messageId: parkedMessage.id,
            decision: "approve",
            toolCallId: "call_probe",
            toolName: "publish_approval_probe",
            mcpServerId: "mock_mcp_approval",
          })
          .catch((cause: unknown) => {
            rejection = cause;
          });
        // An abort closes the connection without an error event.
        sseCallbacks.onClose?.();
        await pending;
      });

      expect((rejection as Error).message).toContain("cancelled");
      expect(
        useMessagingStore.getState().getStreaming("chat1").isStreaming,
      ).toBe(false);
    });

    it("rewinds to the seed before a resume replays the continuation's history", async () => {
      const { result } = renderHook(() => useChatMessaging("chat1"), {
        wrapper: TestWrapper,
      });
      seedParkedChat();

      await act(async () => {
        const pending = result.current.continueToolApproval({
          messageId: parkedMessage.id,
          decision: "approve",
          toolCallId: "call_probe",
          toolName: "publish_approval_probe",
          mcpServerId: "mock_mcp_approval",
        });
        sseCallbacks.onOpen?.();
        await pending;
      });
      await act(async () => {
        sseCallbacks.onMessage?.({
          data: JSON.stringify({
            message_type: "text_delta",
            message_id: parkedMessage.id,
            content_index: 4,
            new_text: "CONTINUED-",
          }),
          type: "message",
        });
      });
      expect(
        useMessagingStore.getState().getStreaming("chat1").content,
      ).toHaveLength(5);

      // The socket drops mid-answer; the hook hands off to resumestream.
      await act(async () => {
        sseCallbacks.onError?.(new Error("socket dropped"));
      });
      expect(
        mockCreateSSEConnection.mock.calls.some((call: unknown[]) =>
          (call[0] as string).includes("/resumestream"),
        ),
      ).toBe(true);
      expect(
        useMessagingStore.getState().getStreaming("chat1").content,
      ).toHaveLength(4);

      // The replay starts from the continuation's first event: the text
      // lands once, not appended to the copy that was already shown.
      await act(async () => {
        sseCallbacks.onMessage?.({
          data: JSON.stringify({
            message_type: "text_delta",
            message_id: parkedMessage.id,
            content_index: 4,
            new_text: "CONTINUED-",
          }),
          type: "message",
        });
      });
      const replayed = useMessagingStore.getState().getStreaming("chat1");
      expect(replayed.content).toHaveLength(5);
      expect(replayed.content[4]).toEqual({
        content_type: "text",
        text: "CONTINUED-",
      });
    });
  });

  describe("prepared sends", () => {
    const submitBodies = () =>
      mockCreateSSEConnection.mock.calls
        .filter((call: unknown[]) =>
          (call[0] as string).includes("/submitstream"),
        )
        .map((call: unknown[]) =>
          JSON.parse((call[1] as { body: string }).body),
        );
    const deferred = <T>() => {
      let resolve!: (value: T) => void;
      const promise = new Promise<T>((settle) => {
        resolve = settle;
      });
      return { promise, resolve };
    };
    const hasUserText = (
      messages: Record<string, { role: string; content: unknown[] }>,
      text: string,
    ) =>
      Object.values(messages).some(
        (message) =>
          message.role === "user" &&
          JSON.stringify(message.content).includes(text),
      );

    const sendPrepared = (
      result: { current: ReturnType<typeof useChatMessaging> },
      text: string,
      prepare: Parameters<
        ReturnType<typeof useChatMessaging>["sendMessage"]
      >[11],
    ) =>
      result.current.sendMessage(
        text,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        prepare,
      );

    it("shows the message before the preparation finishes and sends its action facet", async () => {
      mockCreateSSEConnection.mockClear();
      const { result } = renderHook(() => useChatMessaging("chat1"), {
        wrapper: TestWrapper,
      });
      const pending = deferred<{
        actionFacet?: { id: string; args?: Record<string, string> };
      } | null>();
      let sent: Promise<string | undefined> | undefined;
      await act(async () => {
        sent = sendPrepared(result, "Rewrite the report", {
          label: "Preparing document…",
          run: () => pending.promise,
        });
        await Promise.resolve();
      });

      expect(hasUserText(result.current.messages, "Rewrite the report")).toBe(
        true,
      );
      expect(result.current.pendingLabel).toBe("Preparing document…");
      expect(result.current.isPendingResponse).toBe(true);
      expect(submitBodies()).toHaveLength(0);

      await act(async () => {
        pending.resolve({
          actionFacet: { id: "word_document_authoring", args: { a: "1" } },
        });
        await sent;
      });

      expect(submitBodies()).toHaveLength(1);
      expect(submitBodies()[0].action_facet).toEqual({
        id: "word_document_authoring",
        args: { a: "1" },
      });
      expect(result.current.pendingLabel).toBeNull();
    });

    it("removes the message and reports the drop when the preparation resolves null", async () => {
      mockCreateSSEConnection.mockClear();
      const { result } = renderHook(() => useChatMessaging("chat1"), {
        wrapper: TestWrapper,
      });
      const onAbandoned = vi.fn();
      await act(async () => {
        await sendPrepared(result, "Changed document", {
          run: () => Promise.resolve(null),
          onAbandoned,
        });
      });

      expect(onAbandoned).toHaveBeenCalledTimes(1);
      expect(submitBodies()).toHaveLength(0);
      expect(hasUserText(result.current.messages, "Changed document")).toBe(
        false,
      );
      expect(result.current.isPendingResponse).toBe(false);
    });

    it("treats a failed preparation as a drop", async () => {
      mockCreateSSEConnection.mockClear();
      const { result } = renderHook(() => useChatMessaging("chat1"), {
        wrapper: TestWrapper,
      });
      const onAbandoned = vi.fn();
      await act(async () => {
        await sendPrepared(result, "Boom", {
          run: () => Promise.reject(new Error("capture failed")),
          onAbandoned,
        });
      });

      expect(onAbandoned).toHaveBeenCalledTimes(1);
      expect(submitBodies()).toHaveLength(0);
      expect(result.current.isPendingResponse).toBe(false);
    });

    it("stops a running preparation without asking the server to abort", async () => {
      mockCreateSSEConnection.mockClear();
      const { result } = renderHook(() => useChatMessaging("chat1"), {
        wrapper: TestWrapper,
      });
      const onAbandoned = vi.fn();
      let observed: AbortSignal | undefined;
      const pending = deferred<{ actionFacet?: undefined } | null>();
      let sent: Promise<string | undefined> | undefined;
      await act(async () => {
        sent = sendPrepared(result, "Stop me", {
          run: (signal) => {
            observed = signal;
            return pending.promise;
          },
          onAbandoned,
        });
        await Promise.resolve();
      });

      act(() => {
        result.current.cancelMessage();
      });
      expect(observed?.aborted).toBe(true);

      // A host that ignores the signal still gets its send dropped.
      await act(async () => {
        pending.resolve({});
        await sent;
      });

      expect(onAbandoned).toHaveBeenCalledTimes(1);
      expect(submitBodies()).toHaveLength(0);
      expect(hasUserText(result.current.messages, "Stop me")).toBe(false);
      expect(mockFetchAbortMessageStream).not.toHaveBeenCalled();
    });

    it("reports a prepared send refused as a duplicate", async () => {
      const { result } = renderHook(() => useChatMessaging("chat1"), {
        wrapper: TestWrapper,
      });
      const pending = deferred<null>();
      await act(async () => {
        void sendPrepared(result, "First", { run: () => pending.promise });
        await Promise.resolve();
      });
      const onAbandoned = vi.fn();
      const run = vi.fn();
      await act(async () => {
        await sendPrepared(result, "Second", { run, onAbandoned });
      });

      expect(run).not.toHaveBeenCalled();
      expect(onAbandoned).toHaveBeenCalledTimes(1);
      await act(async () => {
        pending.resolve(null);
        await Promise.resolve();
      });
    });
  });

  describe("a send that gets no answer", () => {
    const UUID =
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
    const submitOptions = () =>
      sseCallbacks as unknown as {
        body: string;
        resend?: {
          mayResend: () => boolean;
          onWaitingForNetwork?: (waiting: boolean) => void;
          onResending?: (active: boolean) => void;
        };
        onError: (error: unknown) => void;
      };
    const sentId = () =>
      (JSON.parse(submitOptions().body) as { client_message_id?: string })
        .client_message_id;
    const lostOnTheWay = () =>
      markNetworkFailure(new Error("Network error (Failed to fetch)"));

    it("names every message with a new client id", async () => {
      const { startStreaming } = setupChatMessagingTest();
      await startStreaming("First");
      const first = sentId();
      await act(async () => {
        submitOptions().onError(
          new FrontendRequestError(
            "SSE request failed",
            { method: "POST", url: "/api/v1beta/me/messages/submitstream" },
            { status: 400, statusText: "Bad Request", body: "" },
          ),
        );
      });
      await startStreaming("Second");
      expect(first).toMatch(UUID);
      expect(sentId()).toMatch(UUID);
      expect(sentId()).not.toBe(first);
    });

    it("may go again until the answer starts, and no longer after", async () => {
      const { startStreaming, sendSSEEvent } = setupChatMessagingTest();
      await startStreaming("Anyone there?");
      const { resend } = submitOptions();
      expect(resend?.mayResend()).toBe(true);
      await sendSSEEvent({
        message_type: "assistant_message_started",
        message_id: "assistant-live-id",
      });
      expect(resend?.mayResend()).toBe(false);
      // A finished answer is not streaming any more, and still never goes
      // again: a replay would stream it a second time.
      await sendSSEEvent({
        message_type: "assistant_message_completed",
        message_id: "assistant-live-id",
        message: {
          id: "assistant-live-id",
          role: "assistant",
          created_at: "2026-02-18T12:00:01.000Z",
          updated_at: "2026-02-18T12:00:01.000Z",
          content: [{ content_type: "text", text: "Here." }],
          input_files_ids: [],
          is_message_in_active_thread: true,
        },
      });
      expect(resend?.mayResend()).toBe(false);
    });

    it("may go again after the opening events alone", async () => {
      const { startStreaming, sendSSEEvent } = setupChatMessagingTest();
      await startStreaming("Saved, then lost");
      await sendSSEEvent({
        message_type: "user_message_saved",
        message_id: "user-real",
        message: {
          id: "user-real",
          role: "user",
          created_at: "2026-02-18T12:00:00.000Z",
          updated_at: "2026-02-18T12:00:00.000Z",
          content: [{ content_type: "text", text: "Saved, then lost" }],
          input_files_ids: [],
          is_message_in_active_thread: true,
        },
      });
      expect(submitOptions().resend?.mayResend()).toBe(true);
    });

    it("ends a send that waits to go again when Stop is pressed, and puts its text back", async () => {
      const { result, startStreaming } = setupChatMessagingTest(null);
      await startStreaming("Stop me");
      const { resend } = submitOptions();
      await act(async () => {
        resend?.onResending?.(true);
      });
      await act(async () => {
        result.current.cancelMessage();
      });
      expect(resend?.mayResend()).toBe(false);
      const store = useComposeSessionStore.getState();
      expect(
        store.takeRefusedDraft(store.resolveSessionId("__new-chat__"))?.message,
      ).toBe("Stop me");
      expect(result.current.messageOrder).toHaveLength(0);
      expect(result.current.isPendingResponse).toBe(false);
    });

    it("takes the usual Stop once something arrived over a resend", async () => {
      const { result, startStreaming, sendSSEEvent } = setupChatMessagingTest();
      await startStreaming("Answered over a resend");
      await act(async () => {
        submitOptions().resend?.onResending?.(true);
      });
      await sendSSEEvent({
        message_type: "user_message_saved",
        message_id: "user-real",
        message: {
          id: "user-real",
          role: "user",
          created_at: "2026-02-18T12:00:00.000Z",
          updated_at: "2026-02-18T12:00:00.000Z",
          content: [{ content_type: "text", text: "Answered over a resend" }],
          input_files_ids: [],
          is_message_in_active_thread: true,
        },
      });
      await sendSSEEvent({
        message_type: "assistant_message_started",
        message_id: "assistant-live-id",
      });
      await act(async () => {
        result.current.cancelMessage();
      });
      const store = useComposeSessionStore.getState();
      expect(
        store.takeRefusedDraft(store.resolveSessionId("chat1")),
      ).toBeUndefined();
      expect(result.current.isStreaming).toBe(true);
    });

    it("goes no more once stopped after its opening events were heard", async () => {
      const { result, startStreaming, sendSSEEvent } = setupChatMessagingTest();
      await startStreaming("Saved, then stopped");
      await sendSSEEvent({
        message_type: "user_message_saved",
        message_id: "user-real",
        message: {
          id: "user-real",
          role: "user",
          created_at: "2026-02-18T12:00:00.000Z",
          updated_at: "2026-02-18T12:00:00.000Z",
          content: [{ content_type: "text", text: "Saved, then stopped" }],
          input_files_ids: [],
          is_message_in_active_thread: true,
        },
      });
      const { resend } = submitOptions();
      await act(async () => {
        resend?.onResending?.(true);
      });
      await act(async () => {
        result.current.cancelMessage();
      });
      // A resend now would start the stopped answer again.
      expect(resend?.mayResend()).toBe(false);
      expect(mockFetchAbortMessageStream).toHaveBeenCalled();
      const store = useComposeSessionStore.getState();
      expect(
        store.takeRefusedDraft(store.resolveSessionId("chat1")),
      ).toBeUndefined();
    });

    it("goes no more when a new chat was stopped before its connection dropped", async () => {
      const { result, rerender } = renderHook(
        ({ chatId }: { chatId: string | null }) => useChatMessaging(chatId),
        {
          wrapper: TestWrapper,
          initialProps: { chatId: null as string | null },
        },
      );
      await act(async () => {
        await result.current.sendMessage("New, then stopped");
      });
      const { resend } = submitOptions();
      act(() =>
        sseCallbacks.onMessage?.({
          data: JSON.stringify({
            message_type: "chat_created",
            chat_id: "chat-stopped-new",
          }),
          type: "message",
        }),
      );
      // The redirect to the new chat's address.
      rerender({ chatId: "chat-stopped-new" });
      await act(async () => {
        result.current.cancelMessage();
      });
      expect(mockFetchAbortMessageStream).toHaveBeenCalled();
      await act(async () => {
        resend?.onResending?.(true);
      });
      expect(resend?.mayResend()).toBe(false);
    });

    it("marks a message sent again after it gave up as a resend", async () => {
      const { startStreaming } = setupChatMessagingTest(null);
      await startStreaming("Lost in a tunnel");
      const firstHeaders = (
        submitOptions() as unknown as { headers: Record<string, string> }
      ).headers;
      await act(async () => {
        submitOptions().onError(lostOnTheWay());
      });
      await startStreaming("Lost in a tunnel");
      const againHeaders = (
        submitOptions() as unknown as { headers: Record<string, string> }
      ).headers;
      expect(firstHeaders["X-Erato-Resend"]).toBeUndefined();
      expect(againHeaders["X-Erato-Resend"]).toBe("1");
    });

    it("gets a new id when the model changed before sending again", async () => {
      const { result } = setupChatMessagingTest(null);
      await act(async () => {
        await result.current.sendMessage("Same words", [], "model-a");
      });
      const firstId = sentId();
      await act(async () => {
        submitOptions().onError(lostOnTheWay());
      });
      await act(async () => {
        await result.current.sendMessage("Same words", [], "model-b");
      });
      expect(sentId()).not.toBe(firstId);
    });

    it.each([
      ["stays where the person went", "/chat/elsewhere", false],
      ["leads to its chat while the person stayed", null, true],
    ])(
      "a new chat announced over a resend %s",
      async (_name, moveTo, navigates) => {
        let currentPathname = "";
        let navigateTo: (path: string) => void = () => {};
        const Probe = () => {
          currentPathname = useLocation().pathname;
          const navigate = useNavigate();
          navigateTo = (path) => navigate(path);
          return null;
        };
        const NewChatWrapper = ({ children }: { children: ReactNode }) =>
          createElement(
            MemoryRouter,
            {
              initialEntries: ["/chat/new"],
              future: { v7_startTransition: true, v7_relativeSplatPath: true },
            },
            createElement(Probe),
            children,
          );
        mockCreateSSEConnection.mockImplementation((url, callbacks) => {
          if (!url.includes("/resumestream")) sseCallbacks = callbacks;
          return vi.fn();
        });
        const { result } = renderHook(() => useChatMessaging(null), {
          wrapper: NewChatWrapper,
        });
        await act(async () => {
          await result.current.sendMessage("Sent in a tunnel");
        });
        await act(async () => {
          submitOptions().resend?.onResending?.(true);
        });
        if (moveTo) {
          await act(async () => {
            navigateTo(moveTo);
          });
        }
        await act(async () => {
          sseCallbacks.onMessage?.({
            data: JSON.stringify({
              message_type: "chat_created",
              chat_id: "chat-late-1",
            }),
            type: "message",
          });
        });
        expect(useMessagingStore.getState().isInNavigationTransition).toBe(
          navigates,
        );
        if (moveTo) {
          expect(currentPathname).toBe(moveTo);
          // Cleared as a navigation would: a later new-chat page is not it.
          expect(useMessagingStore.getState().newlyCreatedChatId).toBeNull();
        }

        // Its answer completing does not lead there either.
        await act(async () => {
          sseCallbacks.onMessage?.({
            data: JSON.stringify({
              message_type: "assistant_message_completed",
              message_id: "assistant-late-1",
              content: [{ content_type: "text", text: "Here it is." }],
            }),
            type: "message",
          });
        });
        expect(currentPathname).toBe(moveTo ?? "/chat/chat-late-1");
      },
    );

    it.each([
      ["is not taken up once the host's view changed", "item-b", null],
      ["is taken up while the host's view stayed", "item-a", "chat-late-1"],
    ])(
      "a new chat announced over a resend %s, though the route never changes",
      async (_name, viewAtAnswer, adopted) => {
        mockCreateSSEConnection.mockImplementation((url, callbacks) => {
          if (!url.includes("/resumestream")) sseCallbacks = callbacks;
          return vi.fn();
        });
        const { result, rerender } = renderHook(
          ({ viewKey }: { viewKey: string }) =>
            useChatMessaging({ chatId: null, viewKey }),
          { wrapper: TestWrapper, initialProps: { viewKey: "item-a" } },
        );
        await act(async () => {
          await result.current.sendMessage("Sent about item A");
        });
        await act(async () => {
          submitOptions().resend?.onResending?.(true);
        });
        rerender({ viewKey: viewAtAnswer });
        await act(async () => {
          sseCallbacks.onMessage?.({
            data: JSON.stringify({
              message_type: "chat_created",
              chat_id: "chat-late-1",
            }),
            type: "message",
          });
        });
        expect(result.current.newlyCreatedChatId).toBe(adopted);
        expect(useMessagingStore.getState().newlyCreatedChatId).toBe(adopted);
      },
    );

    it("puts its text back when a proxy page answered the last try", async () => {
      const { startStreaming } = setupChatMessagingTest(null);
      await startStreaming("Behind a proxy");
      await act(async () => {
        submitOptions().onError(
          new FrontendRequestError(
            "SSE request failed: 502 Bad Gateway",
            { method: "POST", url: "/api/v1beta/me/messages/submitstream" },
            { status: 502, statusText: "Bad Gateway", body: "<html>…</html>" },
          ),
        );
      });
      const store = useComposeSessionStore.getState();
      expect(
        store.takeRefusedDraft(store.resolveSessionId("__new-chat__"))?.message,
      ).toBe("Behind a proxy");
    });

    it("puts its text back with its id when a resend finds the session over", async () => {
      const { startStreaming } = setupChatMessagingTest();
      await startStreaming("Sent as the session ran out");
      const firstId = sentId();
      await act(async () => {
        submitOptions().onError(new SignedOutError());
      });
      const store = useComposeSessionStore.getState();
      expect(
        store.takeRefusedDraft(store.resolveSessionId("chat1"))?.message,
      ).toBe("Sent as the session ran out");

      await startStreaming("Sent as the session ran out");
      expect(sentId()).toBe(firstId);
    });

    it("says it waits for the connection while it does", async () => {
      const { result, startStreaming } = setupChatMessagingTest();
      await startStreaming("Anyone there?");
      await act(async () => {
        submitOptions().resend?.onWaitingForNetwork?.(true);
      });
      expect(result.current.pendingLabel).toBe("Waiting for the connection…");
      await act(async () => {
        submitOptions().resend?.onWaitingForNetwork?.(false);
      });
      expect(result.current.pendingLabel).toBeNull();
    });

    it("puts its text back when it gives up, and sent again unchanged keeps its id", async () => {
      const { result, startStreaming } = setupChatMessagingTest(null);
      await startStreaming("Lost in a tunnel");
      const firstId = sentId();
      await act(async () => {
        submitOptions().onError(lostOnTheWay());
      });
      const store = useComposeSessionStore.getState();
      const sessionId = store.resolveSessionId("__new-chat__");
      expect(store.takeRefusedDraft(sessionId)?.message).toBe(
        "Lost in a tunnel",
      );
      expect(result.current.messageOrder).toHaveLength(0);

      await startStreaming("Lost in a tunnel");
      expect(sentId()).toBe(firstId);
    });

    describe("put back beside other text", () => {
      const sent = () =>
        JSON.parse(submitOptions().body) as {
          user_message: string;
          client_message_id?: string;
        };
      const resendHeader = () =>
        (submitOptions() as unknown as { headers: Record<string, string> })
          .headers["X-Erato-Resend"];
      const composerGetsBack = () => {
        const store = useComposeSessionStore.getState();
        return store.takeRefusedDraft(store.resolveSessionId("chat1"))?.message;
      };
      const giveUp = async () => {
        await act(async () => {
          submitOptions().onError(lostOnTheWay());
        });
        expect(composerGetsBack()).toBe("Lost in a tunnel");
      };

      it.each([
        // The composer held text typed while the send waited: the returned
        // text goes in front of it.
        ["typed while it waited", "Lost in a tunnel\nAnd one more thing"],
        // A queued follow-up comes back in front of the returned text.
        ["a queued follow-up", "And one more thing\nLost in a tunnel"],
      ])(
        "goes again alone with its id beside %s, and the rest stays in the composer",
        async (_name, composerText) => {
          const { startStreaming } = setupChatMessagingTest();
          await startStreaming("Lost in a tunnel");
          const firstId = sentId();
          await giveUp();

          await startStreaming(composerText);
          expect(sent().user_message).toBe("Lost in a tunnel");
          expect(sent().client_message_id).toBe(firstId);
          expect(resendHeader()).toBe("1");
          expect(composerGetsBack()).toBe("And one more thing");
        },
      );

      it("is a new message when its own text was changed", async () => {
        const { startStreaming } = setupChatMessagingTest();
        await startStreaming("Lost in a tunnel");
        const firstId = sentId();
        await giveUp();

        await startStreaming("Lost in a long tunnel\nAnd one more thing");
        expect(sent().user_message).toBe(
          "Lost in a long tunnel\nAnd one more thing",
        );
        expect(sent().client_message_id).not.toBe(firstId);
        expect(composerGetsBack()).toBeUndefined();
      });
    });

    describe("sent again from a host that adds parts of its own", () => {
      // As Outlook sends: the open thread uploaded again under a new id and
      // a schedule facet stamped with the time of each send.
      const sendFromHost = async (
        result: { current: ReturnType<typeof useChatMessaging> },
        text: string,
        ownFileIds: string[],
        attempt: number,
        hostMade: boolean,
        choiceKey?: string,
      ) => {
        const threadUpload = `thread-upload-${attempt}`;
        await act(async () => {
          await result.current.sendMessage(
            text,
            [...ownFileIds, threadUpload],
            "model-1",
            undefined,
            ["web-search"],
            {
              id: "outlook_schedule",
              args: { now_iso: `2026-12-11T10:0${attempt}:00+01:00` },
            },
            undefined,
            undefined,
            undefined,
            undefined,
            undefined,
            undefined,
            hostMade ? { fileIds: [threadUpload], choiceKey } : undefined,
          );
        });
      };
      const sendTwice = async (
        second: { text?: string; ownFileIds?: string[]; choiceKey?: string },
        hostMade = true,
      ) => {
        const { result } = setupChatMessagingTest(null);
        await sendFromHost(
          result,
          "Find us a slot",
          ["own-file"],
          1,
          hostMade,
          "thread with a.pdf",
        );
        const firstId = sentId();
        await act(async () => {
          submitOptions().onError(lostOnTheWay());
        });
        await sendFromHost(
          result,
          second.text ?? "Find us a slot",
          second.ownFileIds ?? ["own-file"],
          2,
          hostMade,
          second.choiceKey ?? "thread with a.pdf",
        );
        return { firstId, secondId: sentId() };
      };

      it("keeps its id when only the host's own file and time changed", async () => {
        const { firstId, secondId } = await sendTwice({});
        expect(firstId).toMatch(UUID);
        expect(secondId).toBe(firstId);
      });

      it("keeps its id when the host's choices are the same and its upload is new", async () => {
        const { firstId, secondId } = await sendTwice({
          choiceKey: "thread with a.pdf",
        });
        expect(secondId).toBe(firstId);
      });

      it("gets a new id when the same text goes with other host choices", async () => {
        const { firstId, secondId } = await sendTwice({
          choiceKey: "thread with b.pdf",
        });
        expect(secondId).toMatch(UUID);
        expect(secondId).not.toBe(firstId);
      });

      it("gets a new id when its text changed", async () => {
        const { firstId, secondId } = await sendTwice({
          text: "Find us a later slot",
        });
        expect(secondId).toMatch(UUID);
        expect(secondId).not.toBe(firstId);
      });

      it("gets a new id when the person's own files changed", async () => {
        const { firstId, secondId } = await sendTwice({
          ownFileIds: ["other-file"],
        });
        expect(secondId).toMatch(UUID);
        expect(secondId).not.toBe(firstId);
      });

      it("counts every file and the facet when the caller names no host parts", async () => {
        const { firstId, secondId } = await sendTwice({}, false);
        expect(secondId).toMatch(UUID);
        expect(secondId).not.toBe(firstId);
      });
    });

    it("gets a new id when the text was changed before sending again", async () => {
      const { startStreaming } = setupChatMessagingTest(null);
      await startStreaming("Lost in a tunnel");
      const firstId = sentId();
      await act(async () => {
        submitOptions().onError(lostOnTheWay());
      });
      await startStreaming("Lost in a long tunnel");
      expect(sentId()).toMatch(UUID);
      expect(sentId()).not.toBe(firstId);
    });

    it("leaves a message the server confirmed where it is", async () => {
      const { startStreaming, sendSSEEvent } = setupChatMessagingTest();
      await startStreaming("Saved before the drop");
      await sendSSEEvent({
        message_type: "user_message_saved",
        message_id: "user-real",
        message: {
          id: "user-real",
          role: "user",
          created_at: "2026-02-18T12:00:00.000Z",
          updated_at: "2026-02-18T12:00:00.000Z",
          content: [{ content_type: "text", text: "Saved before the drop" }],
          input_files_ids: [],
          is_message_in_active_thread: true,
        },
      });
      await act(async () => {
        submitOptions().onError(lostOnTheWay());
      });
      const store = useComposeSessionStore.getState();
      expect(
        store.takeRefusedDraft(store.resolveSessionId("chat1")),
      ).toBeUndefined();
    });
  });
});
