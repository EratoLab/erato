import { componentRegistry } from "@erato/frontend/library";
import { i18n } from "@lingui/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { documentChatKey } from "../../core/documentChats/documentChatMap";
import ExcelApp from "../../excel/ExcelApp";
import {
  EXCEL_CURRENT_CHAT_KEY,
  excelDocumentChats,
} from "../../excel/excelSession";
import PowerPointApp from "../../powerpoint/PowerPointApp";
import { installPowerPointComponentRegistrations } from "../../powerpoint/installPowerPointComponentRegistrations";
import {
  POWERPOINT_CURRENT_CHAT_KEY,
  powerpointDocumentChats,
} from "../../powerpoint/powerpointSession";

import type { LoginHintResolver } from "../../core/auth/AuthSource";
import type { ChatContextValue } from "@erato/frontend/library";
import type { ReactNode } from "react";

const spies = vi.hoisted(() => ({
  callLog: [] as string[],
  createEntraNaaAuthSource: vi.fn(),
  sessionAuthSource: vi.fn(),
  proxyLogin: vi.fn(),
  messagingStore: {
    abortActiveSSE: vi.fn(),
    clearUserMessages: vi.fn(),
    resetStreaming: vi.fn(),
    setNavigationTransition: vi.fn(),
  },
  useChatMessaging: vi.fn(() => ({
    messages: {},
    isLoading: false,
    isStreaming: false,
    isPendingResponse: false,
    isFinalizing: false,
    streamingContent: null,
    error: null,
    sendMessage: vi.fn(async () => undefined),
    editMessage: vi.fn(async () => undefined),
    regenerateMessage: vi.fn(async () => undefined),
    cancelMessage: vi.fn(),
    refetch: vi.fn(async () => undefined),
    newlyCreatedChatId: null,
    clearNewlyCreatedChatId: vi.fn(),
  })),
}));

vi.mock("../../auth/EntraNaaAuthSource", () => ({
  createEntraNaaAuthSource: (options: {
    resolveLoginHint: LoginHintResolver;
    requireBridge?: boolean;
  }) => {
    spies.callLog.push("createEntraNaaAuthSource");
    spies.createEntraNaaAuthSource(options);
    return {
      mode: "entra-msal",
      initialize: vi.fn(async () => undefined),
      acquireBootstrapToken: vi.fn(async () => ({ idToken: "id-token" })),
      acquireGraphToken: vi.fn(),
    };
  },
}));

vi.mock("../../core/Oauth2ProxyLoginProvider", () => ({
  Oauth2ProxyLoginProvider: ({ children }: { children?: ReactNode }) => {
    spies.proxyLogin();
    return children;
  },
}));

vi.mock("../../core/SessionAuthProvider", async () => ({
  SessionAuthContext: (await import("react")).createContext(null),
  SessionAuthProvider: ({
    authSource,
    children,
  }: {
    authSource: unknown;
    children?: ReactNode;
  }) => {
    spies.sessionAuthSource(authSource);
    return children;
  },
  useSessionAuth: () => ({
    isInitialized: true,
    isAuthenticated: true,
    retryAuthentication: () => Promise.resolve(),
    error: null,
  }),
  useSessionRedeem: () => ({
    redeemSessionForToken: vi.fn(),
    lastRedeemedAtRef: { current: Number.MAX_SAFE_INTEGER },
    endsAtRef: { current: null },
  }),
}));

vi.mock("../../core/AddinChatInputCore", () => ({
  AddinChatInputCore: () => <div data-testid="pane-chat-input" />,
}));
vi.mock("../../core/AddinSettingsDialogCore", () => ({
  AddinSettingsDialogCore: () => null,
}));
vi.mock("../../core/AddinHistoryDrawerCore", () => ({
  AddinHistoryDrawerCore: () => null,
}));

vi.mock("@erato/frontend/library", async () => {
  const { createContext, useContext } = await import("react");
  const mock = await import("../helpers/eratoLibraryMock");
  const ChatContext = createContext<ChatContextValue | null>(null);

  return mock.createEratoLibraryMock({
    useTheme: () => ({ setSystemThemeOverride: vi.fn() }),

    ChatContext,
    useChatContext: () => {
      const context = useContext(ChatContext);
      if (!context) {
        throw new Error("useChatContext must be used within a ChatProvider");
      }
      return context;
    },

    useChatMessaging: spies.useChatMessaging,
    useFeatureConfig: () => ({
      upload: { maxSizeBytes: 10 * 1024 * 1024 },
      sidebar: { chatHistoryShowMetadata: true, chatHistorySources: [] },
    }),
    useUploadFeature: () => ({
      enabled: true,
      maxSizeBytes: 10 * 1024 * 1024,
      maxSizeFormatted: "10 MB",
    }),
    useMessagingStore: Object.assign(() => spies.messagingStore, {
      getState: () => spies.messagingStore,
      subscribe: () => () => {},
    }),
    useUnarchiveChat: () => vi.fn(async () => undefined),
    useUpdateChatTitle: () => vi.fn(async () => undefined),

    MessageList: () => <div data-testid="pane-message-list" />,
  });
});

describe.each([
  {
    host: "Excel",
    platform: "excel",
    App: ExcelApp,
    legacyKey: EXCEL_CURRENT_CHAT_KEY,
    chats: excelDocumentChats,
    otherChats: powerpointDocumentChats,
    fileUrl: "https://files.example.com/Shared%20Documents/plan.xlsx",
    copyUrl: "https://files.example.com/Shared%20Documents/plan%20(copy).xlsx",
    install: () => {},
    registryKeys: [],
  },
  {
    host: "PowerPoint",
    platform: "powerpoint",
    App: PowerPointApp,
    legacyKey: POWERPOINT_CURRENT_CHAT_KEY,
    chats: powerpointDocumentChats,
    otherChats: excelDocumentChats,
    fileUrl: "/Users/someone/Documents/review.pptx",
    copyUrl: "/Users/someone/Documents/review copy.pptx",
    install: installPowerPointComponentRegistrations,
    // The "+" menu's slide picture row, and the "Check this" list on the change card, under the
    // change's outcome and after an answer whose change has nothing to apply.
    registryKeys: [
      "ChatAddMenuExtraContent",
      "ApprovalItemCard",
      "ChainedApplyOutcomeNote",
      "NothingToApplyNote",
    ],
  },
])(
  "$host task pane composition",
  ({
    host,
    platform,
    App,
    legacyKey,
    chats,
    otherChats,
    fileUrl,
    copyUrl,
    install,
    registryKeys,
  }) => {
    beforeEach(() => {
      i18n.activate("en");
      spies.callLog.length = 0;
      const office = Office as unknown as Record<string, unknown>;
      const context = Office.context as unknown as Record<string, unknown>;
      context.requirements = { isSetSupported: () => true };
      // Bypasses the CDN script, which cannot load in jsdom.
      office.onReady = () => {
        spies.callLog.push("Office.onReady");
        return Promise.resolve({ host, platform: "OfficeOnline" });
      };
    });

    afterEach(() => {
      cleanup();
      const office = Office as unknown as Record<string, unknown>;
      const context = Office.context as unknown as Record<string, unknown>;
      delete context.requirements;
      delete context.document;
      delete office.onReady;
      localStorage.clear();
      vi.clearAllMocks();
    });

    const renderPane = async () => {
      const queryClient = new QueryClient({
        defaultOptions: { queries: { retry: false } },
      });
      render(
        <QueryClientProvider client={queryClient}>
          <App />
        </QueryClientProvider>,
      );
      // The pane remounts once when the sign-in probe settles on a path.
      await waitFor(() =>
        expect(
          spies.sessionAuthSource.mock.calls.length +
            spies.proxyLogin.mock.calls.length,
        ).toBeGreaterThan(0),
      );
      await screen.findByTestId("pane-message-list");
    };

    it("renders the neutral chat surface", async () => {
      await renderPane();

      expect(screen.getByTestId("pane-message-list")).toBeInTheDocument();
      expect(screen.getByTestId("pane-chat-input")).toBeInTheDocument();
    });

    it("stamps its own platform on messaging", async () => {
      await renderPane();

      expect(spies.useChatMessaging).toHaveBeenCalledWith(
        expect.objectContaining({ platform }),
      );
    });

    // A pane evaluates only its own route module; this file imports both, so each host's
    // registrations are installed alone here and the shared registry is restored afterwards.
    it("contributes only its own entries to the component registry", async () => {
      const registry = componentRegistry as unknown as Record<string, unknown>;
      const atImport = { ...registry };
      try {
        for (const key of registryKeys) expect(atImport).toHaveProperty(key);
        for (const key of Object.keys(registry)) delete registry[key];
        install();
        await renderPane();

        expect(Object.keys(registry)).toEqual(registryKeys);
      } finally {
        for (const key of Object.keys(registry)) delete registry[key];
        Object.assign(registry, atImport);
      }
    });

    describe("the chat it opens", () => {
      const openFile = (url: string | null) => {
        (Office.context as unknown as Record<string, unknown>).document = {
          url,
        };
      };
      const openedChatId = () =>
        (
          spies.useChatMessaging.mock.calls.at(-1) as unknown as [
            { chatId: string | null },
          ]
        )[0].chatId;

      it("resumes the chat last used with the same file", async () => {
        chats.record((await documentChatKey(fileUrl))!, "chat-file");
        openFile(fileUrl);

        await renderPane();

        expect(openedChatId()).toBe("chat-file");
      });

      it("starts a new chat in a copy of that file", async () => {
        chats.record((await documentChatKey(fileUrl))!, "chat-file");
        openFile(copyUrl);

        await renderPane();

        expect(openedChatId()).toBeNull();
      });

      it("starts a new chat in an unsaved file, whatever was open before", async () => {
        localStorage.setItem(legacyKey, '"chat-elsewhere"');
        openFile(null);

        await renderPane();

        expect(openedChatId()).toBeNull();
        expect(localStorage.getItem(legacyKey)).toBeNull();
      });

      it("does not resume a chat another host used with a file at the same path", async () => {
        otherChats.record((await documentChatKey(fileUrl))!, "chat-other");
        openFile(fileUrl);

        await renderPane();

        expect(openedChatId()).toBeNull();
      });
    });

    it("signs in through NAA once office.js is ready", async () => {
      await renderPane();

      expect(spies.callLog).toContain("Office.onReady");
      expect(spies.sessionAuthSource).toHaveBeenCalledWith(
        expect.objectContaining({ mode: "entra-msal" }),
      );
      expect(spies.createEntraNaaAuthSource).toHaveBeenCalledWith(
        expect.objectContaining({ requireBridge: true }),
      );
      expect(spies.proxyLogin).not.toHaveBeenCalled();
      expect(spies.callLog.indexOf("createEntraNaaAuthSource")).toBeGreaterThan(
        spies.callLog.indexOf("Office.onReady"),
      );
    });
  },
);
