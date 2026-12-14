import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { FILTER_MENU_FIXTURES } from "@/lib/shell/menus/__fixtures__/filterMenu.fixtures";
import { playHaptic } from "@/lib/shellHaptics";
import { startHolds } from "@/lib/startHolds";
import { expectStartReport } from "@/lib/startPhase";
import {
  emitHostShellEvent,
  installHostShell,
  removeHostShell,
  shellAnswers,
} from "@/test/hostShellStub";

import { useNativeColumn } from "./nativeColumn";
import { useNativeChatListPanel } from "./useNativeChatListPanel";

import type { NativeChatListPanelInput } from "./useNativeChatListPanel";
import type { ChatSession } from "@/types/chat";

const chooseAssistantPin = vi.fn();
vi.mock("@/hooks/useAssistantPins", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/useAssistantPins")>()),
  useAssistantPins: () => ({
    pins: [{ id: "pinned-assistant", name: "Never opened" }],
    open: (id: string, select: (id: string) => void) => select(id),
    menu: (id: string) => ({
      items: [],
      entry: {
        id: id === "pinned-assistant" ? "unpin" : "pin",
        label: "Assistant action",
      },
      choose: () => chooseAssistantPin(id),
    }),
  }),
}));

vi.mock("@/components/providers/ThemeProvider", () => ({
  useTheme: () => ({ iconMappings: {}, effectiveTheme: "light" }),
  useOptionalTheme: () => ({ theme: {}, effectiveTheme: "light" }),
}));
vi.mock("@/providers/FeatureConfigProvider", () => ({
  useAuthFeature: () => ({ showLogout: true }),
}));
vi.mock("@/hooks/scheduled/useScheduledItems", () => ({
  useScheduledFailureAlertShown: () => false,
}));
vi.mock("@/hooks/useDateFnsLocale", () => ({
  useDateFnsLocale: () => undefined,
}));
vi.mock("@/lib/generated/v1betaApi/v1betaApiComponents", () => ({
  useFrequentAssistants: () => ({
    data: { assistants: [{ id: "a1", name: "Writer" }] },
    isLoading: false,
    error: null,
  }),
}));
vi.mock("@/lib/shellHaptics", () => ({ playHaptic: vi.fn() }));
vi.mock("@/lib/shell/colors", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/shell/colors")>()),
  themeColor: () => undefined,
}));
vi.mock("@/lib/shell/icons/drawShellIcon", () => ({
  ICON_WAIT_MS: 0,
  drawnShellIcon: () => ({ png: "iVBORw0KGgo" }),
  drawShellIcon: () => Promise.resolve({ png: "iVBORw0KGgo" }),
  drawShellIcons: () => Promise.resolve(),
}));

const chat = (id: string, more: Partial<ChatSession> = {}): ChatSession =>
  ({
    id,
    title: `Chat ${id}`,
    titleResolved: `Chat ${id}`,
    updatedAt: "2026-11-29T10:00:00Z",
    canEdit: true,
    ...more,
  }) as ChatSession;

const input = (
  more: Partial<NativeChatListPanelInput> = {},
): NativeChatListPanelInput => ({
  enabled: true,
  beside: false,
  list: {
    pinned: [],
    recent: { chats: [chat("c1"), chat("c2")], folded: false },
  },
  folds: { pinned: false, assistants: false },
  setFolded: {
    pinned: vi.fn(),
    recent: vi.fn(),
    assistants: vi.fn(),
    group: vi.fn(),
  },
  filter: null,
  more: { hasMore: true, loading: false, paused: false },
  isLoading: false,
  currentSessionId: "c1",
  showTimestamps: false,
  rows: {
    onSessionArchive: vi.fn(),
    onSessionEditTitle: vi.fn(),
    onSessionShare: vi.fn(),
    onSessionPin: vi.fn(),
    pinnedChatsCount: 0,
    pinnedChatsLimit: 5,
  },
  navigation: {
    activePage: null,
    assistants: true,
    scheduled: false,
    recentAssistants: { shown: true, collapsible: false },
  },
  accountName: "Robin Example",
  on: {
    selectSession: vi.fn(),
    newChat: vi.fn(),
    header: { search: vi.fn(), assistants: vi.fn(), scheduled: vi.fn() },
    assistant: vi.fn(),
    loadMore: vi.fn(),
    settings: vi.fn(),
    signOut: vi.fn(),
  },
  ...more,
});

const offered = () =>
  installHostShell(
    { chatListPanel: 1, systemMenus: 1 },
    shellAnswers({
      "chatListPanel.set": { set: true },
      "chatListPanel.close": null,
      "chatListPanel.open": null,
      "systemMenus.confirm": { chosen: "confirm" },
    }),
  );

const offeredWithColumn = () =>
  installHostShell(
    { chatListPanel: 3, systemMenus: 1 },
    shellAnswers({
      "chatListPanel.set": { set: true },
      "chatListPanel.close": null,
      "chatListPanel.open": null,
      "systemMenus.confirm": { chosen: "confirm" },
    }),
  );

const offeredWithLine = () =>
  installHostShell(
    { chatListPanel: 4, systemMenus: 1 },
    shellAnswers({
      "chatListPanel.set": { set: true },
      "chatListPanel.close": null,
      "chatListPanel.open": null,
      "systemMenus.confirm": { chosen: "confirm" },
    }),
  );

const drawn = async (options: NativeChatListPanelInput) => {
  const hook = renderHook(() => useNativeChatListPanel(options));
  await waitFor(() => expect(hook.result.current.drawn).toBe(true));
  return hook;
};

const rowPick = (section: string, row: string, itemId: string) =>
  emitHostShellEvent("chatListPanel.chosen", {
    menu: "row",
    section,
    row,
    itemId,
  });

describe("useNativeChatListPanel", () => {
  afterEach(() => removeHostShell());

  it("describes nothing where no app offers the panel", () => {
    const request = installHostShell({ systemMenus: 1 });
    const { result } = renderHook(() => useNativeChatListPanel(input()));
    expect(result.current.drawn).toBe(false);
    expect(request).not.toHaveBeenCalled();
  });

  describe("a covering app's start", () => {
    it("waits for the app's first answer, not for the list", async () => {
      expectStartReport();
      let answer: () => void = () => {};
      installHostShell(
        { chatListPanel: 1, systemMenus: 1 },
        shellAnswers({
          "chatListPanel.set": () =>
            new Promise((resolve) => {
              answer = () => resolve({ set: true });
            }),
        }),
      );
      const { result } = renderHook(() =>
        useNativeChatListPanel(input({ isLoading: true })),
      );
      expect(startHolds()).toEqual(["chatListPanel"]);
      await act(() => Promise.resolve());
      act(() => answer());
      await waitFor(() => expect(result.current.drawn).toBe(true));
      expect(startHolds()).toEqual([]);
    });

    it("does not wait where the app offers no panel, or on a wide screen", () => {
      expectStartReport();
      installHostShell({ systemMenus: 1 });
      renderHook(() => useNativeChatListPanel(input()));
      removeHostShell();
      offered();
      renderHook(() => useNativeChatListPanel(input({ enabled: false })));
      expect(startHolds()).toEqual([]);
    });
  });

  it("sends the sidebar's list, and opens it on the page's ask", async () => {
    const request = offered();
    const { result } = await drawn(input());
    const [, panel] = request.mock.calls.find(
      ([method]) => method === "chatListPanel.set",
    ) as [string, { header: { id: string }[]; chats: unknown }];
    expect(panel.header.map(({ id }) => id)).toEqual(["search", "assistants"]);
    expect(JSON.stringify(panel.chats)).toContain("Chat c2");
    act(() => result.current.open());
    expect(request).toHaveBeenCalledWith("chatListPanel.open");
  });

  it("takes each pick to where the sidebar's own goes", async () => {
    offered();
    const options = input();
    await drawn(options);
    emitHostShellEvent("chatListPanel.selected", {
      section: "recent",
      id: "c2",
    });
    emitHostShellEvent("chatListPanel.selected", { id: "search" });
    emitHostShellEvent("chatListPanel.selected", {
      section: "recentAssistants",
      id: "a1",
    });
    emitHostShellEvent("chatListPanel.newChat", {});
    emitHostShellEvent("chatListPanel.loadMore", { section: "recent" });
    expect(options.on.selectSession).toHaveBeenCalledWith("c2");
    expect(options.on.header.search).toHaveBeenCalled();
    expect(options.on.assistant).toHaveBeenCalledWith("a1");
    expect(options.on.newChat).toHaveBeenCalled();
    expect(options.on.loadMore).toHaveBeenCalledTimes(1);
  });

  it("tells the app while a dialog of the page's covers it", async () => {
    // jsdom lays nothing out; a dialog in the document counts as shown.
    vi.spyOn(Element.prototype, "getClientRects").mockReturnValue([
      new DOMRect(),
    ] as unknown as DOMRectList);
    const request = offered();
    await drawn(input());
    const lastSet = () =>
      request.mock.calls
        .filter(([method]) => method === "chatListPanel.set")
        .at(-1)?.[1] as { covered?: true } | undefined;
    expect(lastSet()?.covered).toBeUndefined();

    const dialog = document.createElement("div");
    dialog.setAttribute("role", "dialog");
    document.body.append(dialog);
    try {
      await waitFor(() => expect(lastSet()?.covered).toBe(true));
    } finally {
      dialog.remove();
    }
    await waitFor(() => expect(lastSet()?.covered).toBeUndefined());
    expect(request).not.toHaveBeenCalledWith("chatListPanel.close");
  });

  it("asks for no page while one is loading", async () => {
    offered();
    const options = input({
      more: { hasMore: true, loading: true, paused: false },
    });
    await drawn(options);
    emitHostShellEvent("chatListPanel.loadMore", { section: "recent" });
    expect(options.on.loadMore).not.toHaveBeenCalled();
  });

  it("loads more in an ungrouped list even after a page that added nothing", async () => {
    offered();
    const options = input({
      more: { hasMore: true, loading: false, paused: true },
    });
    await drawn(options);
    emitHostShellEvent("chatListPanel.loadMore", { section: "recent" });
    expect(options.on.loadMore).toHaveBeenCalledTimes(1);
  });

  it("does a row's pick, closing the panel before a dialog of the page's", async () => {
    const request = offered();
    const options = input();
    await drawn(options);
    rowPick("recent", "c2", "rename");
    await waitFor(() =>
      expect(options.rows.onSessionEditTitle).toHaveBeenCalledWith("c2"),
    );
    expect(request).toHaveBeenCalledWith("chatListPanel.close");
    request.mockClear();
    rowPick("recent", "c1", "share");
    await waitFor(() =>
      expect(options.rows.onSessionShare).toHaveBeenCalledWith("c1"),
    );
    expect(request).toHaveBeenCalledWith("chatListPanel.close");
    rowPick("recent", "c1", "archive");
    await waitFor(() =>
      expect(options.rows.onSessionArchive).toHaveBeenCalledWith("c1"),
    );
    rowPick("recent", "gone", "archive");
    expect(options.rows.onSessionArchive).toHaveBeenCalledTimes(1);
  });

  it("keeps assistant pins actionable when recent suggestions are hidden", async () => {
    const request = offered();
    const options = input();
    options.navigation.recentAssistants.shown = false;
    await drawn(options);
    const [, panel] = request.mock.calls.find(
      ([method]) => method === "chatListPanel.set",
    ) as [
      string,
      { recentAssistants: { rows: { id: string; menuKey: string }[] } },
    ];
    expect(panel.recentAssistants.rows).toEqual([
      expect.objectContaining({
        id: "pinned-assistant",
        menuKey: expect.any(String),
      }),
    ]);
    rowPick("recentAssistants", "pinned-assistant", "unpin");
    expect(chooseAssistantPin).toHaveBeenCalledWith("pinned-assistant");
    expect(options.on.assistant).not.toHaveBeenCalled();
  });

  it("reads a pinned row from the pinned section", async () => {
    offered();
    const options = input({
      list: {
        pinned: [chat("c1", { isPinned: true })],
        recent: { chats: [chat("c1", { isPinned: false })], folded: false },
      },
      rows: { ...input().rows, pinnedChatsCount: 1 },
    });
    await drawn(options);
    rowPick("pinned", "c1", "pin");
    await waitFor(() =>
      expect(options.rows.onSessionPin).toHaveBeenCalledWith("c1", false),
    );
  });

  it("folds, filters and opens the account's entries as the sidebar does", async () => {
    offered();
    const pick = vi.fn();
    const options = input({
      filter: { ...FILTER_MENU_FIXTURES.defaults, pick },
    });
    await drawn(options);
    emitHostShellEvent("chatListPanel.folded", {
      section: "pinned",
      folded: true,
    });
    emitHostShellEvent("chatListPanel.folded", {
      section: "group:today",
      folded: true,
    });
    emitHostShellEvent("chatListPanel.chosen", {
      menu: "filter",
      section: "recent",
      itemId: "groupBy:date",
    });
    emitHostShellEvent("chatListPanel.toggled", {
      menu: "filter",
      section: "recent",
      itemId: "source:outlook",
      on: false,
    });
    emitHostShellEvent("chatListPanel.chosen", {
      menu: "account",
      itemId: "settings",
    });
    emitHostShellEvent("chatListPanel.chosen", {
      menu: "account",
      itemId: "signOut",
    });
    expect(options.setFolded.pinned).toHaveBeenCalledWith(true);
    expect(options.setFolded.group).toHaveBeenCalledWith("today", true);
    expect(pick).toHaveBeenCalledWith("source:outlook", false);
    expect(playHaptic).toHaveBeenCalledWith("selection");
    await waitFor(() => expect(pick).toHaveBeenCalledWith("groupBy:date"));
    await waitFor(() => expect(options.on.settings).toHaveBeenCalled());
    await waitFor(() => expect(options.on.signOut).toHaveBeenCalled());
  });

  it.each([
    [1, true],
    [2, false],
  ])(
    "gives the account its menu only where the app cannot draw it as a button (version %i)",
    async (version, menu) => {
      const request = installHostShell(
        { chatListPanel: version, systemMenus: 1 },
        shellAnswers({ "chatListPanel.set": { set: true } }),
      );
      await drawn(input());
      const [, panel] = request.mock.calls.find(
        ([method]) => method === "chatListPanel.set",
      ) as [string, { account: Record<string, unknown> }];
      expect("items" in panel.account).toBe(menu);
      expect(panel.account.label).toBe(menu ? "Robin Example" : "Settings");
    },
  );

  it("opens Settings for a tap on the account drawn as a button", async () => {
    installHostShell(
      { chatListPanel: 2, systemMenus: 1 },
      shellAnswers({ "chatListPanel.set": { set: true } }),
    );
    const options = input();
    await drawn(options);
    emitHostShellEvent("chatListPanel.account", {});
    expect(options.on.settings).toHaveBeenCalled();
  });

  describe("beside a page laid out wide", () => {
    afterEach(() => removeHostShell());

    it("draws nothing there for an app before the column", () => {
      const request = offered();
      const { result } = renderHook(() =>
        useNativeChatListPanel(input({ beside: true })),
      );
      expect(result.current.drawn).toBe(false);
      expect(request).not.toHaveBeenCalled();
    });

    it("asks for the column and keeps the page clear of its width", async () => {
      const request = offeredWithColumn();
      const onOpenChange = vi.fn();
      const hook = renderHook(() => ({
        panel: useNativeChatListPanel(input({ beside: true, onOpenChange })),
        column: useNativeColumn(),
      }));
      await waitFor(() => expect(hook.result.current.column.drawn).toBe(true));
      const [, panel] = request.mock.calls.find(
        ([method]) => method === "chatListPanel.set",
      ) as [string, { beside?: boolean }];
      expect(panel.beside).toBe(true);

      act(() => {
        emitHostShellEvent("chatListPanel.opened", {});
        emitHostShellEvent("chatListPanel.column", { width: 317 });
      });
      expect(hook.result.current.panel.isOpen).toBe(true);
      expect(onOpenChange).toHaveBeenCalledWith(true);
      expect(hook.result.current.column.width).toBe(317);
      expect(
        document.documentElement.style.getPropertyValue("--app-column-left"),
      ).toBe("317px");

      act(() => emitHostShellEvent("chatListPanel.column", { width: 0 }));
      expect(
        document.documentElement.style.getPropertyValue("--app-column-left"),
      ).toBe("");
      hook.unmount();
      expect(document.documentElement.style.length).toBe(0);
    });

    it("sends the line the sidebar draws to an app that draws it", async () => {
      const sidebar = document.createElement("aside");
      sidebar.setAttribute("data-ui", "sidebar");
      Object.assign(sidebar.style, {
        backgroundColor: "rgb(247, 246, 243)",
        borderRightStyle: "solid",
        borderRightWidth: "1px",
        borderRightColor: "rgb(197, 196, 194)",
      });
      document.body.append(sidebar);
      const lineOf = async (request: ReturnType<typeof offered>) => {
        const hook = renderHook(() =>
          useNativeChatListPanel(input({ beside: true })),
        );
        await waitFor(() =>
          expect(
            request.mock.calls.some(
              ([method]) => method === "chatListPanel.set",
            ),
          ).toBe(true),
        );
        const sets = request.mock.calls.filter(
          ([method]) => method === "chatListPanel.set",
        ) as [string, { divider?: unknown; colors: { background: string } }][];
        const [, panel] = sets[sets.length - 1];
        hook.unmount();
        removeHostShell();
        return panel;
      };
      try {
        const withLine = await lineOf(offeredWithLine());
        await waitFor(() => expect(withLine.colors.background).toBe("#f7f6f3"));
        const latest = await lineOf(offeredWithLine());
        expect(latest.divider).toEqual({ color: "#c5c4c2", width: 1 });
        expect((await lineOf(offeredWithColumn())).divider).toBeUndefined();
      } finally {
        sidebar.remove();
      }
    });

    it("leaves the column open for a dialog of the page's", async () => {
      const request = offeredWithColumn();
      const options = input({ beside: true });
      await drawn(options);
      rowPick("recent", "c2", "rename");
      await waitFor(() =>
        expect(options.rows.onSessionEditTitle).toHaveBeenCalledWith("c2"),
      );
      expect(request).not.toHaveBeenCalledWith("chatListPanel.close");
    });
  });
});
