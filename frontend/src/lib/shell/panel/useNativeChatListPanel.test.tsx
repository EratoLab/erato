import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { FILTER_MENU_FIXTURES } from "@/lib/shell/menus/__fixtures__/filterMenu.fixtures";
import {
  emitHostShellEvent,
  installHostShell,
  removeHostShell,
  shellAnswers,
} from "@/test/hostShellStub";

import { useNativeChatListPanel } from "./useNativeChatListPanel";

import type { NativeChatListPanelInput } from "./useNativeChatListPanel";
import type { ChatSession } from "@/types/chat";

vi.mock("@/components/providers/ThemeProvider", () => ({
  useTheme: () => ({ iconMappings: {}, effectiveTheme: "light" }),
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
vi.mock("@/lib/shell/colors", () => ({ themeColor: () => undefined }));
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
  sessions: [chat("c1"), chat("c2")],
  pinnedSessions: [],
  groups: null,
  folds: { pinned: false, recent: false, assistants: false, groups: new Set() },
  setFolded: {
    pinned: vi.fn(),
    recent: vi.fn(),
    assistants: vi.fn(),
    group: vi.fn(),
  },
  filter: null,
  more: { hasMore: false, loading: false, paused: false },
  isLoading: false,
  currentSessionId: "c1",
  showTimestamps: false,
  pinnedChatsLimit: 5,
  navigation: {
    activePage: null,
    assistants: true,
    scheduled: false,
    recentAssistants: { shown: true, collapsible: false },
  },
  accountName: "Robin Example",
  generation: {},
  on: {
    selectSession: vi.fn(),
    newChat: vi.fn(),
    header: vi.fn(),
    assistant: vi.fn(),
    archive: vi.fn(),
    editTitle: vi.fn(),
    pin: vi.fn(),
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

const drawn = async (options: NativeChatListPanelInput) => {
  const hook = renderHook(() => useNativeChatListPanel(options));
  await waitFor(() => expect(hook.result.current.drawn).toBe(true));
  return hook;
};

describe("useNativeChatListPanel", () => {
  afterEach(() => removeHostShell());

  it("describes nothing where no app offers the panel", () => {
    const request = installHostShell({ systemMenus: 1 });
    const { result } = renderHook(() => useNativeChatListPanel(input()));
    expect(result.current.drawn).toBe(false);
    expect(request).not.toHaveBeenCalled();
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
    expect(options.on.header).toHaveBeenCalledWith("search");
    expect(options.on.assistant).toHaveBeenCalledWith("a1");
    expect(options.on.newChat).toHaveBeenCalled();
    expect(options.on.loadMore).toHaveBeenCalled();
  });

  it("does a row's pick, closing the panel before a dialog of the page's", async () => {
    const request = offered();
    const options = input();
    await drawn(options);
    emitHostShellEvent("chatListPanel.chosen", {
      menu: "row",
      section: "recent",
      row: "c2",
      itemId: "rename",
    });
    await waitFor(() =>
      expect(options.on.editTitle).toHaveBeenCalledWith("c2"),
    );
    expect(request).toHaveBeenCalledWith("chatListPanel.close");
    emitHostShellEvent("chatListPanel.chosen", {
      menu: "row",
      section: "recent",
      row: "c1",
      itemId: "archive",
    });
    await waitFor(() => expect(options.on.archive).toHaveBeenCalledWith("c1"));
    emitHostShellEvent("chatListPanel.chosen", {
      menu: "row",
      section: "recent",
      row: "gone",
      itemId: "archive",
    });
    expect(options.on.archive).toHaveBeenCalledTimes(1);
  });

  it("folds, filters and opens the account's settings as the sidebar does", async () => {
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
    expect(options.setFolded.pinned).toHaveBeenCalledWith(true);
    expect(options.setFolded.group).toHaveBeenCalledWith("today", true);
    expect(pick).toHaveBeenCalledWith("groupBy:date");
    expect(pick).toHaveBeenCalledWith("source:outlook", false);
    await waitFor(() => expect(options.on.settings).toHaveBeenCalled());
  });
});
