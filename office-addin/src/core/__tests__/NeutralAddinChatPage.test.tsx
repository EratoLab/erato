import { useChatContext } from "@erato/frontend/library";
import { i18n } from "@lingui/core";
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
} from "@tanstack/react-query";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { forwardRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AddinChatCore, createNeutralAddinChatHost } from "../AddinChatCore";
import { AddinChatProviderCore } from "../AddinChatProviderCore";
import { NeutralAddinChatPage } from "../NeutralAddinChatPage";

import type { AddinChatController, AddinChatHostProps } from "../AddinChatCore";
import type { AddinChatInputCoreProps } from "../AddinChatInputCore";
import type {
  ChatContextValue,
  ChatInputControlsHandle,
  SendMessagePreparation,
} from "@erato/frontend/library";
import type { ReactNode } from "react";

const spies = vi.hoisted(() => ({
  messagingStore: {
    abortActiveSSE: vi.fn(),
    clearUserMessages: vi.fn(),
    resetStreaming: vi.fn(),
    setNavigationTransition: vi.fn(),
  },
  clearNewlyCreatedChatId: vi.fn(),
  generationIndicatorCount: { current: 0 },
  componentRegistry: {
    ChatTopLeftAccessory: undefined as (() => ReactNode) | undefined,
    AddinStartView: null as (() => ReactNode) | null,
  },
  setGenerationCurrentChatId: vi.fn(),
  unarchiveChat: vi.fn(async () => undefined),
  updateChatTitle: vi.fn(async () => undefined),
  runOpenHandler: { current: null as ((chatId: string) => void) | null },
  mcpSettingsOpenHandler: {
    current: null as ((serverId?: string) => void) | null,
  },
  authorizeMcpInBrowser: vi.fn(),
  settingsDialogProps: {
    current: null as null | { isOpen: boolean; openTab?: string },
  },
  chatContextValue: { current: null as ChatContextValue | null },
  sendMessage: vi.fn(async () => undefined),
  uploadedFiles: [] as { id: string; filename: string }[],
  controller: { current: null as AddinChatController | null },
  regenerate: { current: null as ((messageId: string) => void) | null },
  // The tools and the models an edit or a regenerate sends with.
  useFacets: vi.fn((): { data?: { action_facets: unknown[] } } => ({
    data: { action_facets: [] },
  })),
  useActiveModelSelection: vi.fn(() => ({
    availableModels: [] as { chat_provider_id: string }[],
    selectedModel: null,
    setSelectedModel: vi.fn(),
    isSelectionReady: true,
    isModelsLoaded: true,
  })),
  inputProps: {
    current: null as null | {
      onSendMessage: (
        message: string,
        inputFileIds?: string[],
        modelId?: string,
        selectedFacetIds?: string[],
        mentionedAssistants?: { id: string; name: string }[],
        delegationRunMode?: "wait" | "background",
        mcpWriteToolsEnabled?: boolean,
        disabledMcpServerIds?: string[],
        disabledMcpTools?: string[],
      ) => void;
    },
  },
  useChatHeader: vi.fn((): { header: ReactNode; composerLocked: boolean } => ({
    header: null,
    composerLocked: false,
  })),
  refetchHistory: vi.fn(async () => undefined),
  drawerProps: [] as Array<{
    isOpen: boolean;
    onClose: () => void;
    onOpenSettings: () => void;
  }>,
  filterStoreState: {
    typeFilter: "all",
    statusFilter: "active",
    delegatedFilter: "hidden",
    groupBy: "date",
  },
  useInfiniteRecentChats: vi.fn(
    (_options: { filters: { typeFilter: string; statusFilter: string } }) => ({
      chats: [],
      isLoading: false,
      error: null,
      refetch: spies.refetchHistory,
      fetchNextPage: vi.fn(async () => undefined),
      hasNextPage: false,
      isFetchingNextPage: false,
      queryKey: ["recent-chats"],
    }),
  ),
  useChatMessaging: vi.fn(() => ({
    messages: {},
    isLoading: false,
    isStreaming: false,
    isPendingResponse: false,
    isFinalizing: false,
    streamingContent: null,
    error: null,
    sendMessage: spies.sendMessage,
    editMessage: vi.fn<ChatContextValue["editMessage"]>(async () => undefined),
    regenerateMessage: vi.fn(async () => undefined),
    cancelMessage: vi.fn(),
    refetch: vi.fn(async () => undefined),
    newlyCreatedChatId: null,
    clearNewlyCreatedChatId: spies.clearNewlyCreatedChatId,
  })),
}));

vi.mock("@erato/frontend/library", async () => {
  const { createContext, useContext } = await import("react");
  // The core zone rule reads any `src/` import as host behavior reaching a
  // host-neutral file; a test-only stub set is neither.
  // eslint-disable-next-line import/no-restricted-paths
  const mock = await import("../../test/helpers/eratoLibraryMock");
  // A test-local context and a throwing reader, so these tests only pass when
  // AddinChatProviderCore actually provides the value AddinChatCore consumes.
  const ChatContext = createContext<ChatContextValue | null>(null);

  return mock.createEratoLibraryMock({
    ChatContext,
    useChatContext: () => {
      const context = useContext(ChatContext);
      if (!context) {
        throw new Error("useChatContext must be used within a ChatProvider");
      }
      spies.chatContextValue.current = context;
      return context;
    },

    useUnarchiveChat: () => spies.unarchiveChat,
    useChatMessaging: spies.useChatMessaging,
    useGenerationStatusStore: Object.assign(vi.fn(), {
      getState: () => ({
        setCurrentChatId: spies.setGenerationCurrentChatId,
        clearStatus: vi.fn(),
      }),
    }),
    createChatHistoryFilterStore: () => {
      // Reads through to the spies state on every call so tests can narrow a
      // filter; the store instance itself is cached per platform across tests.
      const readState = () => ({
        ...spies.filterStoreState,
        setTypeFilter: vi.fn(),
        setStatusFilter: vi.fn(),
        setDelegatedFilter: vi.fn(),
        setGroupBy: vi.fn(),
        resetToDefaults: vi.fn(),
      });
      return Object.assign(
        (selector: (s: ReturnType<typeof readState>) => unknown) =>
          selector(readState()),
        { getState: readState },
      );
    },
    useInfiniteRecentChats: spies.useInfiniteRecentChats,
    useUpdateChatTitle: () => spies.updateChatTitle,
    useStandardMessageActions: (options: {
      handleRegenerate: (messageId: string) => void;
    }) => {
      spies.regenerate.current = options.handleRegenerate;
      return async () => false;
    },
    extractTextFromContent: (content?: { text?: string }[]) =>
      (content ?? []).map((part) => part.text ?? "").join(""),
    useFileUploadStore: Object.assign(vi.fn(), {
      getState: () => ({
        silentChatId: null,
        error: null,
        setError: vi.fn(),
        uploadedFiles: spies.uploadedFiles,
      }),
    }),
    useMessagingStore: Object.assign(() => spies.messagingStore, {
      getState: () => spies.messagingStore,
    }),

    DelegatedRunOpenProvider: ({
      onOpen,
      children,
    }: {
      onOpen: (chatId: string) => void;
      children?: ReactNode;
    }) => {
      spies.runOpenHandler.current = onOpen;
      return children;
    },
    McpSettingsOpenProvider: ({
      onOpen,
      children,
    }: {
      onOpen: (serverId?: string) => void;
      children?: ReactNode;
    }) => {
      spies.mcpSettingsOpenHandler.current = onOpen;
      return children;
    },
    useMcpBrowserAuthorization: () => spies.authorizeMcpInBrowser,
    DelegatedRunsSection: ({
      chatId,
      onOpenRun,
    }: {
      chatId: string | null;
      onOpenRun?: (chat: { id: string }) => void;
    }) => (
      <button
        type="button"
        data-testid="neutral-delegated-runs"
        data-chat-id={chatId ?? ""}
        onClick={() => onOpenRun?.({ id: "run-77" })}
      />
    ),
    useChatHeader: spies.useChatHeader,
    useFacets: spies.useFacets,
    useActiveModelSelection: spies.useActiveModelSelection,
    useGenerationIndicatorCount: () => spies.generationIndicatorCount.current,
    MessageList: ({ modelSwitches }: { modelSwitches?: unknown }) => (
      <div
        data-testid="neutral-message-list"
        data-model-switches={JSON.stringify(modelSwitches ?? null)}
      />
    ),
    componentRegistry: spies.componentRegistry,
    useModelSwitches: () => ({
      "message-2": { fromModel: "Model One", toModel: "Model Two" },
    }),
  });
});

vi.mock("../AddinHistoryDrawerCore", () => ({
  AddinHistoryDrawerCore: (props: (typeof spies.drawerProps)[number]) => {
    spies.drawerProps.push(props);
    return props.isOpen ? <div data-testid="addin-history-drawer" /> : null;
  },
}));
vi.mock("../AddinChatInputCore", () => ({
  AddinChatInputCore: (
    props: NonNullable<(typeof spies.inputProps)["current"]> & {
      disabled?: boolean;
    },
  ) => {
    spies.inputProps.current = props;
    return (
      <div
        data-testid="neutral-chat-input"
        data-disabled={props.disabled ? "true" : "false"}
      />
    );
  },
}));
vi.mock("../AddinSettingsDialogCore", () => ({
  AddinSettingsDialogCore: (props: { isOpen: boolean; openTab?: string }) => {
    spies.settingsDialogProps.current = props;
    return null;
  },
}));

describe("NeutralAddinChatPage host boundary", () => {
  const originalOffice = Object.getOwnPropertyDescriptor(globalThis, "Office");

  beforeEach(() => {
    spies.componentRegistry.ChatTopLeftAccessory = undefined;
    spies.componentRegistry.AddinStartView = null;
    i18n.activate("en");
    Reflect.deleteProperty(globalThis, "Office");
    spies.drawerProps.length = 0;
    spies.filterStoreState.typeFilter = "all";
    spies.filterStoreState.statusFilter = "active";
    spies.filterStoreState.delegatedFilter = "hidden";
    spies.filterStoreState.groupBy = "date";
    spies.generationIndicatorCount.current = 0;
    // vi.restoreAllMocks does not reach vi.fn mocks, so a per-test
    // mockReturnValue would otherwise leak into later tests.
    spies.useChatHeader.mockImplementation(() => ({
      header: null,
      composerLocked: false,
    }));
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    if (originalOffice) {
      Object.defineProperty(globalThis, "Office", originalOffice);
    }
  });

  const renderPage = () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    return render(
      <QueryClientProvider client={queryClient}>
        <NeutralAddinChatPage />
      </QueryClientProvider>,
    );
  };

  it("renders the full neutral page without Office.js or its runtime scripts", () => {
    const appendChild = vi.spyOn(document.head, "appendChild");

    expect(renderPage).not.toThrow();

    expect(
      screen.getByTestId("addin-history-drawer-trigger"),
    ).toBeInTheDocument();
    expect(screen.getByTestId("neutral-message-list")).toBeInTheDocument();
    expect(screen.getByTestId("neutral-chat-input")).toBeInTheDocument();
    expect(
      appendChild.mock.calls.some(
        ([node]) =>
          node instanceof HTMLScriptElement &&
          URL.canParse(node.src) &&
          /\/(?:office|microsoftajax)\.js$/i.test(new URL(node.src).pathname),
      ),
    ).toBe(false);
  });

  it("shows model switches in the transcript, like the web surface", () => {
    renderPage();

    expect(screen.getByTestId("neutral-message-list")).toHaveAttribute(
      "data-model-switches",
      JSON.stringify({
        "message-2": { fromModel: "Model One", toModel: "Model Two" },
      }),
    );
  });

  it("uses the chat body surface behind both messages and the composer", () => {
    renderPage();

    const conversation = screen.getByRole("region", {
      name: "Chat conversation",
    });

    expect(conversation).toHaveClass("chat-body-skin");
    expect(conversation).not.toHaveClass("bg-theme-bg-secondary");
  });

  it("threads the default neutral platform into messaging", () => {
    renderPage();

    expect(spies.useChatMessaging).toHaveBeenCalledWith(
      expect.objectContaining({ platform: "addin-neutral" }),
    );
  });

  it("does not render the chat surface without the provider", async () => {
    const { AddinChatCore } = await import("../AddinChatCore");
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    expect(() =>
      render(
        <QueryClientProvider client={queryClient}>
          <AddinChatCore />
        </QueryClientProvider>,
      ),
    ).toThrow(/within a ChatProvider/);
    consoleError.mockRestore();
  });

  it("lists chats through the filtered infinite query, keeping delegated runs out by default", () => {
    spies.useInfiniteRecentChats.mockClear();
    renderPage();

    expect(spies.useInfiniteRecentChats).toHaveBeenCalledWith({
      filters: {
        typeFilter: "all",
        statusFilter: "active",
        delegatedFilter: "hidden",
      },
    });
    // Every listing the provider mounts — the drawer history and the session
    // listing — carries these defaults; none opts into anything wider.
    for (const [options] of spies.useInfiniteRecentChats.mock.calls) {
      expect(options.filters).toEqual({
        typeFilter: "all",
        statusFilter: "active",
        delegatedFilter: "hidden",
      });
    }
  });

  it("carries a widened delegated facet into the drawer's listing", () => {
    spies.filterStoreState.delegatedFilter = "shown";
    spies.useInfiniteRecentChats.mockClear();

    renderPage();

    expect(spies.useInfiniteRecentChats).toHaveBeenCalledWith({
      filters: {
        typeFilter: "all",
        statusFilter: "active",
        delegatedFilter: "shown",
      },
    });
  });

  // Only Outlook's session controller consumes the second (session) listing;
  // on every other platform it must collapse onto the drawer's filters so
  // both hooks share one query-cache entry instead of running a duplicate
  // unfiltered request chain for nobody.
  it("collapses the session listing onto the drawer filters when narrowed", () => {
    spies.filterStoreState.typeFilter = "assistant";
    spies.useInfiniteRecentChats.mockClear();

    renderPage();

    const filterArgs = spies.useInfiniteRecentChats.mock.calls.map(
      ([options]) => options.filters,
    );
    // Two listings per render pass: drawer history + session listing.
    expect(filterArgs.length).toBeGreaterThanOrEqual(2);
    for (const filters of filterArgs) {
      expect(filters).toEqual({
        typeFilter: "assistant",
        statusFilter: "active",
        delegatedFilter: "hidden",
      });
    }
  });

  it("wires New Chat through the provider's context value", () => {
    renderPage();

    // The header button is gone; New Chat now lives in the drawer, which
    // reaches the same context action this drives directly.
    act(() => {
      void spies.chatContextValue.current?.createNewChat();
    });

    expect(spies.messagingStore.abortActiveSSE).toHaveBeenCalled();
    expect(spies.messagingStore.clearUserMessages).toHaveBeenCalled();
    expect(spies.messagingStore.resetStreaming).toHaveBeenCalled();
    expect(spies.clearNewlyCreatedChatId).toHaveBeenCalled();
  });

  it("refreshes the archived chat's detail after archiving", async () => {
    const invalidateQueries = vi.spyOn(
      QueryClient.prototype,
      "invalidateQueries",
    );
    renderPage();

    await act(async () => {
      await spies.chatContextValue.current?.archiveChat("chat-1");
    });

    expect(invalidateQueries).toHaveBeenCalledWith({
      queryKey: ["chat-detail"],
    });
  });

  it("keeps the archive in the cached detail of the chat it leaves", async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    queryClient.setQueryData(["chat-detail"], { id: "chat-1" });
    function OpenChatDetail() {
      useQuery({
        queryKey: ["chat-detail"],
        // Reads the signal like the generated fetcher, which is what makes
        // query-core abort and revert the refetch once this unmounts.
        queryFn: ({ signal }) =>
          new Promise((_, reject) => {
            signal.addEventListener("abort", () => reject(signal.reason));
          }),
        staleTime: Infinity,
      });
      return null;
    }
    function OpenChat() {
      const { currentChatId } = useChatContext();
      return currentChatId === "chat-1" ? <OpenChatDetail /> : null;
    }
    render(
      <QueryClientProvider client={queryClient}>
        <AddinChatProviderCore platform="addin-neutral">
          <OpenChat />
        </AddinChatProviderCore>
      </QueryClientProvider>,
    );
    act(() => {
      spies.chatContextValue.current?.navigateToChat("chat-1");
    });

    await act(async () => {
      await spies.chatContextValue.current?.archiveChat("chat-1");
    });

    expect(spies.chatContextValue.current?.currentChatId).toBeNull();
    expect(queryClient.getQueryState(["chat-detail"])).toMatchObject({
      data: { id: "chat-1", archived_at: "2026-01-01T00:00:00Z" },
      fetchStatus: "idle",
      isInvalidated: true,
    });
  });

  it("hands the session's chat to the delegated-runs bar and opens a run in-pane", () => {
    renderPage();

    const bar = screen.getByTestId("neutral-delegated-runs");
    expect(bar).toHaveAttribute("data-chat-id", "");

    // The bar's open callback goes through the session controller, so the
    // pane itself rebinds: messaging re-keys and the bar follows the run.
    fireEvent.click(bar);

    expect(screen.getByTestId("neutral-delegated-runs")).toHaveAttribute(
      "data-chat-id",
      "run-77",
    );
    expect(spies.useChatMessaging).toHaveBeenLastCalledWith(
      expect.objectContaining({ chatId: "run-77" }),
    );
  });

  it("routes deep-surface run opens through the session controller", () => {
    renderPage();
    expect(spies.runOpenHandler.current).toBeTypeOf("function");

    // The trace's open-run affordance reaches this handler via context; it
    // must land on the same in-pane path as a picker selection.
    act(() => spies.runOpenHandler.current?.("run-88"));

    expect(spies.useChatMessaging).toHaveBeenLastCalledWith(
      expect.objectContaining({ chatId: "run-88" }),
    );
  });

  // The pane has its own settings with a servers tab; only the OAuth
  // round-trip of connecting one server is web-shaped.
  it("opens the pane's own settings on the servers tab to manage MCP servers", () => {
    renderPage();
    expect(spies.mcpSettingsOpenHandler.current).toBeTypeOf("function");
    expect(spies.settingsDialogProps.current?.isOpen).toBe(false);

    act(() => spies.mcpSettingsOpenHandler.current?.());

    expect(spies.settingsDialogProps.current).toMatchObject({
      isOpen: true,
      openTab: "serversTools",
    });
    expect(spies.authorizeMcpInBrowser).not.toHaveBeenCalled();
  });

  it("connects one MCP server through the browser, leaving the settings closed", () => {
    renderPage();

    act(() => spies.mcpSettingsOpenHandler.current?.("linear"));

    expect(spies.authorizeMcpInBrowser).toHaveBeenCalledWith("linear");
    expect(spies.settingsDialogProps.current?.isOpen).toBe(false);
  });

  it("carries the background run-mode choice through to the send", () => {
    renderPage();

    // The composer's wait-or-background decision arrives as ChatInput's
    // sixth argument; every hop of the add-in chain must hand it on, or a
    // "background" dispatch silently degrades to an awaited one.
    spies.inputProps.current?.onSendMessage(
      "look into this",
      undefined,
      undefined,
      undefined,
      [{ id: "assistant-9", name: "Research" }],
      "background",
    );

    expect(spies.sendMessage).toHaveBeenCalledWith(
      "look into this",
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      [{ id: "assistant-9", name: "Research" }],
      "background",
      undefined,
      undefined,
      undefined,
    );
  });

  it("renders a host's own Host in place of the neutral one", () => {
    const CaptureHost = ({ controller }: AddinChatHostProps) => {
      spies.controller.current = controller;
      return <div data-testid="custom-host" />;
    };
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <QueryClientProvider client={queryClient}>
        <NeutralAddinChatPage Host={CaptureHost} />
      </QueryClientProvider>,
    );

    expect(screen.getByTestId("custom-host")).toBeInTheDocument();
    expect(screen.queryByTestId("neutral-chat-input")).toBeNull();
    expect(spies.controller.current?.chatInputControls).toHaveProperty(
      "removeUploadedFiles",
    );
  });

  it("maps a custom composer's send exactly as the neutral host does", () => {
    let customInput: (typeof spies.inputProps)["current"] = null;
    const CustomInput = forwardRef<
      ChatInputControlsHandle,
      AddinChatInputCoreProps
    >(function CustomInput(props, _ref) {
      customInput = props;
      return <div data-testid="custom-chat-input" />;
    });
    const args: Parameters<
      NonNullable<(typeof spies.inputProps)["current"]>["onSendMessage"]
    > = [
      "look into this",
      ["file-1"],
      "model-1",
      ["facet-1"],
      [{ id: "assistant-9", name: "Research" }],
      "background",
      false,
      ["server-1"],
      ["server-1/tool"],
    ];
    const sendThrough = (
      host?: ReturnType<typeof createNeutralAddinChatHost>,
    ) => {
      const queryClient = new QueryClient({
        defaultOptions: { queries: { retry: false } },
      });
      const view = render(
        <QueryClientProvider client={queryClient}>
          <NeutralAddinChatPage Host={host} />
        </QueryClientProvider>,
      );
      spies.sendMessage.mockClear();
      const input = host ? customInput : spies.inputProps.current;
      input!.onSendMessage(...args);
      const call = spies.sendMessage.mock.calls[0] as unknown[];
      view.unmount();
      return call;
    };

    const neutral = sendThrough();
    const custom = sendThrough(createNeutralAddinChatHost(CustomInput));
    expect(custom).toEqual(neutral);
    expect(custom).toContain("background");
  });

  it("carries a new chat's writes-off seed through to the send", () => {
    renderPage();

    // The seed only exists on the first send of a chat that does not exist
    // yet; a hop that drops it creates the row with writes on while the
    // composer's switch shows off.
    spies.inputProps.current?.onSendMessage(
      "read only please",
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      false,
    );

    expect(spies.sendMessage).toHaveBeenCalledWith(
      "read only please",
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      false,
      undefined,
      undefined,
    );
  });

  it("carries a new chat's switched-off servers through to the send", () => {
    renderPage();

    // Same first-send-only seed as the write switch, one slot further on;
    // dropped, the row is created with every server on.
    spies.inputProps.current?.onSendMessage(
      "without linear",
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      ["linear"],
    );

    expect(spies.sendMessage).toHaveBeenCalledWith(
      "without linear",
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      ["linear"],
      undefined,
    );
  });

  it("carries a new chat's switched-off tools seed through to the send", () => {
    renderPage();

    // The single-tool seed is the last of the three first-send seeds; a hop
    // that stops one slot short creates the row with every tool on.
    spies.inputProps.current?.onSendMessage(
      "without issue creation",
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      ["linear/create_issue"],
    );

    expect(spies.sendMessage).toHaveBeenCalledWith(
      "without issue creation",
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

  // The drawer's row handlers key on its onClose identity; a fresh arrow
  // from this call site would re-mint them all every page render.
  it("hands the drawer identity-stable close and settings handlers", () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const pageAt = () => (
      <QueryClientProvider client={queryClient}>
        <NeutralAddinChatPage />
      </QueryClientProvider>
    );
    const { rerender } = render(pageAt());
    const first = spies.drawerProps.at(-1);
    expect(first).toBeDefined();

    rerender(pageAt());
    const second = spies.drawerProps.at(-1);

    // A fresh props object proves the drawer actually re-rendered.
    expect(second).not.toBe(first);
    expect(second?.onClose).toBe(first?.onClose);
    expect(second?.onOpenSettings).toBe(first?.onOpenSettings);
  });

  // The messaging pipeline invalidates the recent-chats listings when the
  // stream completes; sendMessage resolves already at dispatch, so a refetch
  // chained onto it would land before the server lists the chat.
  it("does not refetch history at dispatch time", async () => {
    renderPage();

    await act(async () => {
      spies.inputProps.current?.onSendMessage("hello");
    });

    expect(spies.sendMessage).toHaveBeenCalled();
    expect(spies.refetchHistory).not.toHaveBeenCalled();
  });

  it("mirrors the open chat into the generation-status store", () => {
    renderPage();
    expect(spies.setGenerationCurrentChatId).toHaveBeenLastCalledWith(null);

    // Opening a run marks it viewed, which consumes a settled run's
    // attention notification exactly like the web ChatProvider does.
    fireEvent.click(screen.getByTestId("neutral-delegated-runs"));

    expect(spies.setGenerationCurrentChatId).toHaveBeenLastCalledWith("run-77");
  });

  it("locks the composer while a delegate still writes the open run", () => {
    spies.useChatHeader.mockReturnValue({
      header: <div data-testid="neutral-run-banner" />,
      composerLocked: true,
    });

    renderPage();

    expect(screen.getByTestId("neutral-run-banner")).toBeInTheDocument();
    expect(screen.getByTestId("neutral-chat-input")).toHaveAttribute(
      "data-disabled",
      "true",
    );
  });

  // The floating drawer trigger is an opaque click-intercepting button over
  // the top-left corner; without left clearance it sits on the run header's
  // title whenever nothing renders above the header.
  it("clears the delegated-run header past the floating drawer trigger", () => {
    spies.useChatHeader.mockReturnValue({
      header: <div data-testid="neutral-run-banner" />,
      composerLocked: false,
    });

    renderPage();

    expect(screen.getByTestId("neutral-run-banner").parentElement).toHaveClass(
      "pl-10",
    );
  });

  it("clears the start-view toggle only while the drawer trigger floats", () => {
    spies.useChatHeader.mockReturnValue({
      header: <div data-testid="neutral-run-banner" />,
      composerLocked: false,
    });
    function StartView() {
      return null;
    }
    function KitAccessory() {
      return <div data-testid="kit-accessory" />;
    }
    spies.componentRegistry.AddinStartView = StartView;

    const { unmount } = renderPage();
    expect(screen.getByTestId("neutral-run-banner").parentElement).toHaveClass(
      "pr-10",
    );
    unmount();

    spies.componentRegistry.ChatTopLeftAccessory = KitAccessory;
    renderPage();
    const strip = screen.getByTestId("neutral-run-banner").parentElement;
    expect(strip).not.toHaveClass("pl-10");
    expect(strip).not.toHaveClass("pr-10");
  });

  it("puts a kit accessory and the drawer trigger in one header row", () => {
    function KitAccessory() {
      return <div data-testid="kit-accessory" />;
    }
    spies.componentRegistry.ChatTopLeftAccessory = KitAccessory;

    renderPage();

    const header = screen
      .getByTestId("kit-accessory")
      .closest('[data-ui="addin-chat-header"]');
    const trigger = screen.getByTestId("addin-history-drawer-trigger");
    expect(header).not.toBeNull();
    expect(header).toContainElement(trigger);
    expect(trigger).not.toHaveClass("absolute");
  });

  it("keeps the trigger floating without a kit accessory", () => {
    renderPage();

    expect(screen.getByTestId("addin-history-drawer-trigger")).toHaveClass(
      "absolute",
    );
    expect(document.querySelector('[data-ui="addin-chat-header"]')).toBeNull();
  });

  // The pane's only aggregate signal: with the drawer shut there is no row to
  // carry a status dot, so a run that ended in another chat has nowhere else
  // to announce itself.
  describe("drawer trigger attention badge", () => {
    it("stays bare while nothing wants attention", () => {
      renderPage();

      expect(
        screen.queryByTestId("addin-history-drawer-attention-badge"),
      ).not.toBeInTheDocument();
      expect(
        screen.getByTestId("addin-history-drawer-trigger"),
      ).toHaveAccessibleName("Open menu");
    });

    it("shows the count and says it in the trigger's name", () => {
      spies.generationIndicatorCount.current = 3;

      renderPage();

      expect(
        screen.getByTestId("addin-history-drawer-attention-badge"),
      ).toHaveTextContent("3");
      // CountBadge is aria-hidden, so the button's own label has to carry it.
      expect(
        screen.getByTestId("addin-history-drawer-trigger"),
      ).toHaveAccessibleName("Open menu, 3 chats need attention");
    });

    it("singularizes a lone chat", () => {
      spies.generationIndicatorCount.current = 1;

      renderPage();

      expect(
        screen.getByTestId("addin-history-drawer-trigger"),
      ).toHaveAccessibleName("Open menu, 1 chat needs attention");
    });
  });
});

describe("AddinChatCore prepared sends", () => {
  const CaptureHost = ({ controller }: AddinChatHostProps) => {
    spies.controller.current = controller;
    return null;
  };
  const controls = {
    setDraftMessage: vi.fn(),
    addUploadedFiles: vi.fn(),
    removeUploadedFiles: vi.fn(),
    focusInput: vi.fn(),
    setSelectedFacetIds: vi.fn(),
    toggleFacetId: vi.fn(),
    setSelectedChatProviderId: vi.fn(),
    clearQueuedMessage: vi.fn(),
  };

  const renderCore = () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <QueryClientProvider client={queryClient}>
        <AddinChatProviderCore platform="addin-neutral">
          <AddinChatCore Host={CaptureHost} />
        </AddinChatProviderCore>
      </QueryClientProvider>,
    );
    const controller = spies.controller.current!;
    controller.chatInputControlsRef.current = controls;
    return controller;
  };
  const beforeSend = vi.fn();
  const lastPreparation = () =>
    (spies.sendMessage.mock.calls.at(-1) as unknown[] | undefined)?.[11] as
      | SendMessagePreparation
      | undefined;

  beforeEach(() => {
    i18n.activate("en");
    spies.sendMessage.mockClear();
    spies.uploadedFiles = [{ id: "file-1", filename: "chart.png" }];
    Object.values(controls).forEach((fn) => fn.mockClear());
    beforeSend.mockClear();
  });

  afterEach(() => {
    cleanup();
  });

  const sendPrepared = (
    controller: AddinChatController,
    prepare: NonNullable<
      Parameters<AddinChatController["handleSendMessage"]>[11]
    >,
  ) => {
    controller.hostCallbacksRef.current = { beforeSend };
    act(() => {
      controller.handleSendMessage(
        "Rewrite it",
        ["file-1"],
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
    });
  };

  it("keeps the unprepared send shape for other hosts", () => {
    const controller = renderCore();
    controller.hostCallbacksRef.current = { beforeSend };

    act(() => controller.handleSendMessage("plain", undefined));

    expect(beforeSend).toHaveBeenCalledWith(undefined);
    expect(spies.sendMessage.mock.calls.at(-1)).toHaveLength(11);
  });

  it("runs beforeSend with the prepared identity only once the capture finished", async () => {
    const controller = renderCore();
    sendPrepared(controller, {
      label: "Preparing document…",
      run: async () => ({
        actionFacet: { id: "word_document_review" },
        hostContextIdentity: "doc-1",
      }),
    });

    const preparation = lastPreparation();
    expect(preparation?.label).toBe("Preparing document…");
    expect(beforeSend).not.toHaveBeenCalled();

    const prepared = await preparation!.run(new AbortController().signal);

    expect(prepared).toEqual({ actionFacet: { id: "word_document_review" } });
    expect(beforeSend).toHaveBeenCalledWith("doc-1");
  });

  it("returns the draft and its files to the composer when the send is dropped", async () => {
    const controller = renderCore();
    const onAbandoned = vi.fn();
    sendPrepared(controller, { run: async () => null, onAbandoned });
    // The composer removes the attachments right after submitting.
    spies.uploadedFiles = [];

    const preparation = lastPreparation()!;
    expect(await preparation.run(new AbortController().signal)).toBeNull();
    act(() => preparation.onAbandoned?.());

    expect(onAbandoned).toHaveBeenCalledTimes(1);
    expect(beforeSend).not.toHaveBeenCalled();
    expect(controls.setDraftMessage).toHaveBeenCalledWith("Rewrite it", {
      focus: true,
    });
    expect(controls.addUploadedFiles).toHaveBeenCalledWith([
      { id: "file-1", filename: "chart.png" },
    ]);
  });

  it("drops a preparation that finishes after the send was stopped", async () => {
    const controller = renderCore();
    sendPrepared(controller, {
      run: async () => ({ hostContextIdentity: "doc-1" }),
    });
    const aborted = new AbortController();
    aborted.abort();

    expect(await lastPreparation()!.run(aborted.signal)).toBeNull();
    expect(beforeSend).not.toHaveBeenCalled();
  });
});

describe("AddinChatCore reruns", () => {
  const CaptureHost = ({ controller }: AddinChatHostProps) => {
    spies.controller.current = controller;
    return null;
  };
  const DOCUMENT_FACET = {
    id: "word_document_authoring",
    args: { document_text: "now" },
  };
  const editMessage = vi.fn<ChatContextValue["editMessage"]>(
    async () => undefined,
  );
  const regenerateMessage = vi.fn(async () => undefined);
  const order: string[] = [];
  const beforeRegenerate = vi.fn(() => order.push("beforeRegenerate"));
  const beforeEdit = vi.fn(() => order.push("beforeEdit"));
  const messages = {
    u1: {
      id: "u1",
      role: "user",
      content: [{ content_type: "text", text: "Rewrite it" }],
      input_files_ids: ["file-1"],
      action_facet_id: "word_document_authoring",
      createdAt: "2026-11-19T09:00:00Z",
    },
    a1: {
      id: "a1",
      role: "assistant",
      content: [],
      previous_message_id: "u1",
      createdAt: "2026-11-19T09:00:01Z",
    },
  };

  const messaging = spies.useChatMessaging.getMockImplementation()!;
  const renderCore = (extra: Record<string, unknown> = {}) => {
    spies.useChatMessaging.mockImplementation(() => ({
      ...messaging(),
      messages,
      editMessage,
      regenerateMessage,
      ...extra,
    }));
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <QueryClientProvider client={queryClient}>
        <AddinChatProviderCore platform="addin-neutral">
          <AddinChatCore Host={CaptureHost} />
        </AddinChatProviderCore>
      </QueryClientProvider>,
    );
    const controller = spies.controller.current!;
    controller.hostCallbacksRef.current = { beforeRegenerate, beforeEdit };
    return controller;
  };
  const step = (
    prepared: { actionFacet?: typeof DOCUMENT_FACET } | null,
    onAbandoned = vi.fn(),
  ) => ({
    run: vi.fn(async () => {
      order.push("run");
      return prepared && { ...prepared, hostContextIdentity: "doc-1" };
    }),
    onAbandoned,
  });

  beforeEach(() => {
    i18n.activate("en");
    order.length = 0;
    editMessage.mockClear();
    regenerateMessage.mockClear();
    beforeRegenerate.mockClear();
    beforeEdit.mockClear();
  });

  const facets = spies.useFacets.getMockImplementation()!;
  const models = spies.useActiveModelSelection.getMockImplementation()!;

  afterEach(() => {
    cleanup();
    spies.useChatMessaging.mockImplementation(messaging);
    spies.useFacets.mockImplementation(facets);
    spies.useActiveModelSelection.mockImplementation(models);
  });

  it("takes no edit or regenerate until the tools are in", async () => {
    spies.useFacets.mockImplementation(() => ({ data: undefined }));
    const controller = renderCore();
    const preparer = vi.fn(() => step({ actionFacet: DOCUMENT_FACET }));
    controller.rerunPreparationRef.current = preparer;

    expect(controller.controlsContext.canSend).toBe(false);
    expect(controller.messageEditValue.isSendWaiting).toBe(true);
    act(() => spies.regenerate.current!("a1"));
    await act(async () =>
      controller.messageEditValue.submitEdit("u1", "Shorter", []),
    );

    expect(preparer).not.toHaveBeenCalled();
    expect(beforeRegenerate).not.toHaveBeenCalled();
    expect(beforeEdit).not.toHaveBeenCalled();
    expect(regenerateMessage).not.toHaveBeenCalled();
    expect(editMessage).not.toHaveBeenCalled();
  });

  it("takes no regenerate while models are listed but none is picked yet", () => {
    spies.useActiveModelSelection.mockImplementation(() => ({
      ...models(),
      availableModels: [{ chat_provider_id: "model-1" }],
      isSelectionReady: false,
    }));
    const controller = renderCore();

    expect(controller.controlsContext.canSend).toBe(false);
    act(() => spies.regenerate.current!("a1"));
    expect(regenerateMessage).not.toHaveBeenCalled();
  });

  it("lets edit and regenerate go once the tools and the models are in", () => {
    const controller = renderCore();

    expect(controller.controlsContext.canSend).toBe(true);
    expect(controller.messageEditValue.isSendWaiting).toBe(false);
  });

  it("regenerates with the context stored on the message when the host prepares nothing", () => {
    renderCore();
    act(() => spies.regenerate.current!("a1"));

    expect(beforeRegenerate).toHaveBeenCalledWith("a1");
    expect(regenerateMessage).toHaveBeenCalledWith("a1", [], undefined);
  });

  it("regenerates with the context the host's step took now, from the message it answers", async () => {
    const controller = renderCore();
    const prepare = step({ actionFacet: DOCUMENT_FACET });
    const preparer = vi.fn(() => prepare);
    controller.rerunPreparationRef.current = preparer;

    await act(async () => spies.regenerate.current!("a1"));

    expect(preparer).toHaveBeenCalledWith({
      message: "Rewrite it",
      inputFileIds: ["file-1"],
      actionFacetId: "word_document_authoring",
    });
    expect(order).toEqual(["beforeRegenerate", "run"]);
    expect(regenerateMessage).toHaveBeenCalledWith("a1", [], DOCUMENT_FACET);
  });

  it("does not regenerate when the host's step is dropped", async () => {
    const controller = renderCore();
    const onAbandoned = vi.fn();
    controller.rerunPreparationRef.current = () => step(null, onAbandoned);

    await act(async () => spies.regenerate.current!("a1"));

    expect(onAbandoned).toHaveBeenCalledTimes(1);
    expect(regenerateMessage).not.toHaveBeenCalled();
  });

  it("ignores a regenerate while the host is still preparing", async () => {
    const controller = renderCore();
    controller.rerunPreparationRef.current = () => "busy";

    await act(async () => spies.regenerate.current!("a1"));

    expect(beforeRegenerate).not.toHaveBeenCalled();
    expect(regenerateMessage).not.toHaveBeenCalled();
  });

  it("holds the composer while the host's step reads, and takes no second rerun meanwhile", async () => {
    const controller = renderCore();
    let finish!: (value: { actionFacet: typeof DOCUMENT_FACET }) => void;
    const pending = new Promise<{ actionFacet: typeof DOCUMENT_FACET }>(
      (resolve) => {
        finish = resolve;
      },
    );
    const preparer = vi.fn(() => ({
      run: () =>
        pending.then((prepared) => ({
          ...prepared,
          hostContextIdentity: "doc-1",
        })),
    }));
    controller.rerunPreparationRef.current = preparer;

    act(() => spies.regenerate.current!("a1"));
    expect(spies.controller.current!.composerLocked).toBe(true);
    act(() => spies.regenerate.current!("a1"));
    expect(preparer).toHaveBeenCalledTimes(1);

    await act(async () => finish({ actionFacet: DOCUMENT_FACET }));
    expect(spies.controller.current!.composerLocked).toBe(false);
    expect(regenerateMessage).toHaveBeenCalledTimes(1);
  });

  it("takes no regenerate while a reply is still coming in", () => {
    const controller = renderCore({ isPendingResponse: true });
    const preparer = vi.fn(() => step({ actionFacet: DOCUMENT_FACET }));
    controller.rerunPreparationRef.current = preparer;

    act(() => spies.regenerate.current!("a1"));

    expect(preparer).not.toHaveBeenCalled();
    expect(regenerateMessage).not.toHaveBeenCalled();
  });

  it("keeps an edit open until the server admits it", async () => {
    const controller = renderCore();
    act(() => controller.setEditingMessageId("u1"));
    controller.rerunPreparationRef.current = () => step(null);

    await act(async () =>
      spies.controller.current!.messageEditValue.submitEdit(
        "u1",
        "Shorter",
        [],
      ),
    );
    expect(spies.controller.current!.editingMessageId).toBe("u1");
    expect(editMessage).not.toHaveBeenCalled();

    controller.rerunPreparationRef.current = () =>
      step({ actionFacet: DOCUMENT_FACET });
    await act(async () =>
      spies.controller.current!.messageEditValue.submitEdit(
        "u1",
        "Shorter",
        [],
      ),
    );
    expect(spies.controller.current!.editingMessageId).toBe("u1");
    expect(editMessage).toHaveBeenCalledTimes(1);
    const onAdmitted = editMessage.mock.calls[0][5];
    act(() => onAdmitted?.());
    expect(spies.controller.current!.editingMessageId).toBeNull();
  });

  it("runs the host's step on the edited text and files", async () => {
    const controller = renderCore();
    const preparer = vi.fn(() => step({ actionFacet: DOCUMENT_FACET }));
    controller.rerunPreparationRef.current = preparer;

    await act(async () =>
      controller.messageEditValue.submitEdit("u1", "Rewrite it shorter", [
        "file-2",
      ]),
    );

    expect(preparer).toHaveBeenCalledWith({
      message: "Rewrite it shorter",
      inputFileIds: ["file-2"],
      actionFacetId: "word_document_authoring",
    });
    expect(order).toEqual(["beforeEdit", "run"]);
    expect(editMessage).toHaveBeenCalledWith(
      "u1",
      "Rewrite it shorter",
      ["file-2"],
      [],
      DOCUMENT_FACET,
      expect.any(Function),
    );
  });
});
