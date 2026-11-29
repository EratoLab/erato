import { skipToken } from "@tanstack/react-query";
import { enUS } from "date-fns/locale";
import { useCallback, useEffect, useMemo, useState } from "react";

import { useTheme } from "@/components/providers/ThemeProvider";
import { CHAT_HISTORY_ROW_MENU_ID } from "@/components/ui/Chat/chatHistoryRowMenuIds";
import { waitsOnly } from "@/hooks/chat/store/generationStatusStore";
import { useChatsAskingForDecision } from "@/hooks/chat/useChatAsksForDecision";
import { useChatHistoryStore } from "@/hooks/chat/useChatHistory";
import { useScheduledFailureAlertShown } from "@/hooks/scheduled/useScheduledItems";
import { useDateFnsLocale } from "@/hooks/useDateFnsLocale";
import { useFrequentAssistants } from "@/lib/generated/v1betaApi/v1betaApiComponents";
import { hostShellWithCapability } from "@/lib/hostShell";
import { themeColor } from "@/lib/shell/colors";
import {
  CHAT_LIST_PANEL_CAPABILITY,
  CHAT_LIST_PANEL_EVENT,
  CHAT_LIST_PANEL_METHOD,
  CHAT_LIST_PANEL_VERSION,
  requestChatListPanel,
} from "@/lib/shell/contract/chatListPanel";
import {
  menuPickOf,
  payloadFlag,
  payloadText,
} from "@/lib/shell/contract/shellPayload";
import { describeAccountMenu } from "@/lib/shell/menus/describeAccountMenu";
import { rowMenu } from "@/lib/shell/menus/web/rowMenuDropdownItems";
import { useDescribedPiece } from "@/lib/shell/piece/useDescribedPiece";
import { chooseMenuEntry } from "@/lib/shell/systemMenus/chooseMenuEntry";
import { useAuthFeature } from "@/providers/FeatureConfigProvider";
import { resolveSessionRowStatus } from "@/utils/chatHistoryGrouping";

import { rowMenuState } from "./chatRowFacts";
import {
  PANEL_ROW_ID,
  PANEL_SECTION_ID,
  describeChatListPanel,
  sectionGroupKey,
} from "./describeChatListPanel";

import type {
  ChatListPanelState,
  ListedChat,
  ListedChats,
} from "./describeChatListPanel";
import type {
  ChatHistoryFilterCapabilities,
  ChatHistoryFilterValues,
} from "@/hooks/chat/store/chatHistoryFilterStore";
import type { ChatSession } from "@/types/chat";
import type { ChatSessionGroup } from "@/utils/chatHistoryGrouping";

/** How often the rows' times are written again as they age. */
const CLOCK_MS = 60_000;

/** What the web sidebar knows of the list, as it holds it. */
export interface NativeChatListPanelInput {
  /** The phone's drawer, with no kit drawing the list. */
  enabled: boolean;
  sessions: ChatSession[];
  /** Null where pinning is not handled. */
  pinnedSessions: ChatSession[] | null;
  groups: ChatSessionGroup[] | null;
  folds: {
    pinned: boolean;
    recent: boolean;
    assistants: boolean;
    groups: ReadonlySet<string>;
  };
  setFolded: {
    pinned: (folded: boolean) => void;
    recent: (folded: boolean) => void;
    assistants: (folded: boolean) => void;
    group: (key: string, folded: boolean) => void;
  };
  filter: {
    values: ChatHistoryFilterValues;
    capabilities: ChatHistoryFilterCapabilities;
    pick: (itemId: string, on?: boolean) => void;
  } | null;
  more: { hasMore: boolean; loading: boolean; paused: boolean };
  isLoading: boolean;
  error?: Error;
  currentSessionId: string | null;
  showTimestamps: boolean;
  pinnedChatsLimit: number;
  navigation: {
    activePage: ChatListPanelState["activePage"];
    assistants: boolean;
    scheduled: boolean;
    recentAssistants: { shown: boolean; collapsible: boolean };
  };
  /** The person's name, where the page has it. */
  accountName?: string;
  generation: ChatListPanelState["generation"];
  on: {
    selectSession: (id: string) => void;
    newChat: () => void;
    header: (id: keyof typeof PANEL_ROW_ID) => void;
    assistant: (id: string) => void;
    archive?: (id: string) => void;
    unarchive?: (id: string) => void;
    editTitle?: (id: string) => void;
    share?: (id: string) => void;
    pin?: (id: string, pinned: boolean) => void;
    loadMore?: () => void;
    settings: () => void;
    signOut: () => void;
  };
}

/* eslint-disable lingui/no-unlocalized-strings -- CSS variables and colours, never shown */
/** The theme's colours for the appearance shown now; the defaults where a variable gives none. */
const colors = (): ChatListPanelState["colors"] => ({
  accent: themeColor("--theme-action-primary-bg") ?? "#1f2937",
  background: themeColor("--theme-shell-sidebar") ?? "#ffffff",
  status: {
    running: themeColor("--theme-fg-muted") ?? "#6b7280",
    finished: themeColor("--theme-success-fg") ?? "#15803d",
    error: themeColor("--theme-error-fg") ?? "#b91c1c",
    action_required: themeColor("--theme-warning-fg") ?? "#b45309",
  },
});
/* eslint-enable lingui/no-unlocalized-strings */

/** A clock for the rows' times, written again as they age. */
function useNow(enabled: boolean): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    if (!enabled) return;
    const timer = window.setInterval(() => setNow(new Date()), CLOCK_MS);
    return () => window.clearInterval(timer);
  }, [enabled]);
  return now;
}

/**
 * The web sidebar's list drawn as the app's own panel, where the app offers
 * `chatListPanel` on a phone: it describes what the sidebar shows, and each
 * pick does what the sidebar's own does. `drawn` while the app draws it; the
 * sidebar then keeps its drawer, its edge and its gesture to itself.
 */
export function useNativeChatListPanel(input: NativeChatListPanelInput): {
  drawn: boolean;
  open: () => void;
} {
  const {
    enabled: wanted,
    navigation,
    sessions,
    pinnedSessions,
    groups,
    folds,
    filter,
    more,
    isLoading,
    error,
    currentSessionId,
    showTimestamps,
    pinnedChatsLimit,
    accountName,
    generation,
  } = input;
  // Nothing is described where no app would draw it.
  const [offered] = useState(
    () =>
      hostShellWithCapability(
        CHAT_LIST_PANEL_CAPABILITY,
        CHAT_LIST_PANEL_VERSION,
      ) !== null,
  );
  const enabled = wanted && offered;
  const { showLogout } = useAuthFeature();
  const filterValues = filter?.values;
  const filterCapabilities = filter?.capabilities;
  const { hasMore, loading: loadingMore, paused } = more;
  const { iconMappings, effectiveTheme } = useTheme();
  const titleHints = useChatHistoryStore((state) => state.titleHintByChatId);
  const asking = useChatsAskingForDecision();
  const scheduledFailed = useScheduledFailureAlertShown(
    enabled && navigation.scheduled,
  );
  const recentShown = enabled && navigation.recentAssistants.shown;
  const frequent = useFrequentAssistants(
    recentShown ? { queryParams: { limit: 5 } } : skipToken,
  );
  const dateLocale = useDateFnsLocale() ?? enUS;
  const now = useNow(enabled && input.showTimestamps);
  // The colours come from the page's styles, so they are read again when
  // the theme or its appearance changes.
  const themeColors = useMemo(
    () => (enabled ? colors() : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- see above
    [enabled, effectiveTheme],
  );

  const listed = useCallback(
    (session: ChatSession): ListedChat => {
      const status = generation[session.id];
      return {
        session,
        titleHint: titleHints[session.id],
        status: resolveSessionRowStatus(
          session,
          status?.kind === "cleared" ? undefined : status,
          asking.has(session.id),
        ),
        waitingOnly: waitsOnly(status),
      };
    },
    [generation, titleHints, asking],
  );

  // Which row actions the page handles; the same object while that holds.
  const pins = input.on.pin !== undefined;
  const shares = input.on.share !== undefined;
  const renames = input.on.editTitle !== undefined;
  const archives = input.on.archive !== undefined;
  const unarchives = input.on.unarchive !== undefined;
  const handles = useMemo(
    () => ({
      [CHAT_HISTORY_ROW_MENU_ID.pin]: pins,
      [CHAT_HISTORY_ROW_MENU_ID.share]: shares,
      [CHAT_HISTORY_ROW_MENU_ID.rename]: renames,
      [CHAT_HISTORY_ROW_MENU_ID.archive]: archives,
      [CHAT_HISTORY_ROW_MENU_ID.unarchive]: unarchives,
    }),
    [pins, shares, renames, archives, unarchives],
  );
  const state = useMemo((): ChatListPanelState | null => {
    if (!enabled || !themeColors) return null;
    const navigationIcons = iconMappings?.navigation ?? {};
    const chats: ChatListPanelState["chats"] = error
      ? { error: error.message }
      : isLoading
        ? { loading: true }
        : ({
            pinned: pinnedSessions
              ? {
                  chats: pinnedSessions.map(listed),
                  folded: folds.pinned,
                }
              : null,
            recent: groups
              ? {
                  groups: groups.map((group) => ({
                    key: group.key,
                    label: group.label,
                    chats: group.sessions.map(listed),
                    folded: folds.groups.has(group.key),
                  })),
                }
              : { chats: sessions.map(listed), folded: folds.recent },
            ...(filterValues && filterCapabilities
              ? {
                  filter: {
                    values: filterValues,
                    capabilities: filterCapabilities,
                  },
                }
              : {}),
            more: { hasMore, loading: loadingMore, paused },
          } satisfies ListedChats);
    return {
      kitList: false,
      colors: themeColors,
      themeIcons: {
        newChat: navigationIcons.newChat,
        search: navigationIcons.search,
        assistants: navigationIcons.assistants,
        scheduled: navigationIcons.scheduled,
        chatItem: navigationIcons.chatItem,
      },
      activePage: navigation.activePage,
      assistants: navigation.assistants,
      ...(navigation.scheduled
        ? { scheduled: { failed: scheduledFailed } }
        : {}),
      ...(navigation.recentAssistants.shown
        ? {
            recentAssistants: {
              collapsible: navigation.recentAssistants.collapsible,
              folded: folds.assistants,
              loading: frequent.isLoading,
              assistants: frequent.error
                ? []
                : (frequent.data?.assistants ?? []).map(({ id, name }) => ({
                    id,
                    name,
                  })),
            },
          }
        : {}),
      chats,
      currentChatId: currentSessionId,
      rowMenus: {
        pinnedChatsCount: pinnedSessions?.length ?? 0,
        pinnedChatsLimit: pinnedChatsLimit,
        handles,
      },
      showTimestamps: showTimestamps,
      now,
      dateLocale,
      account: {
        ...(accountName ? { name: accountName } : {}),
        showLogout,
      },
      generation: generation,
    };
  }, [
    enabled,
    themeColors,
    iconMappings,
    error,
    isLoading,
    pinnedSessions,
    groups,
    sessions,
    folds.pinned,
    folds.recent,
    folds.assistants,
    folds.groups,
    filterValues,
    filterCapabilities,
    hasMore,
    loadingMore,
    paused,
    currentSessionId,
    pinnedChatsLimit,
    showTimestamps,
    handles,
    listed,
    navigation.activePage,
    navigation.assistants,
    navigation.scheduled,
    navigation.recentAssistants.shown,
    navigation.recentAssistants.collapsible,
    scheduledFailed,
    frequent.isLoading,
    frequent.error,
    frequent.data,
    now,
    dateLocale,
    accountName,
    showLogout,
    generation,
  ]);
  const described = useMemo(
    () => (state ? describeChatListPanel(state) : null),
    [state],
  );

  const findSession = (id: string) =>
    input.sessions.find((session) => session.id === id) ??
    input.pinnedSessions?.find((session) => session.id === id);

  const { drawn, shell } = useDescribedPiece({
    capability: CHAT_LIST_PANEL_CAPABILITY,
    version: CHAT_LIST_PANEL_VERSION,
    described,
    events: {
      [CHAT_LIST_PANEL_EVENT.selected]: (payload) => {
        const id = payloadText(payload, "id");
        const section = payloadText(payload, "section");
        if (!id) return;
        if (section === undefined) {
          const header = (
            Object.keys(PANEL_ROW_ID) as (keyof typeof PANEL_ROW_ID)[]
          ).find((key) => PANEL_ROW_ID[key] === id);
          if (header) input.on.header(header);
        } else if (section === PANEL_SECTION_ID.recentAssistants) {
          input.on.assistant(id);
        } else {
          input.on.selectSession(id);
        }
      },
      [CHAT_LIST_PANEL_EVENT.newChat]: () => input.on.newChat(),
      [CHAT_LIST_PANEL_EVENT.chosen]: (payload) => {
        const pick = menuPickOf(payload);
        if (!pick || !shell) return;
        if (pick.menu === "filter") {
          input.filter?.pick(pick.itemId);
          return;
        }
        if (pick.menu === "account") {
          const entries = describeAccountMenu({
            showLogout,
          });
          void chooseMenuEntry(shell, entries, pick.itemId).then((entry) => {
            if (!entry) return;
            void requestChatListPanel(
              shell,
              CHAT_LIST_PANEL_METHOD.close,
            ).catch(() => {});
            if (entry.id === "signOut") input.on.signOut();
            else input.on.settings();
          });
          return;
        }
        const rowId = payloadText(payload, "row");
        const session = rowId ? findSession(rowId) : undefined;
        if (!session) return;
        const status = listed(session);
        const menu = rowMenu(
          rowMenuState(session, status.status, status.waitingOnly),
          {
            pinnedChatsCount: input.pinnedSessions?.length ?? 0,
            pinnedChatsLimit: input.pinnedChatsLimit,
            onPin: input.on.pin
              ? () => input.on.pin?.(session.id, !(session.isPinned ?? false))
              : undefined,
            onShare: input.on.share
              ? () => input.on.share?.(session.id)
              : undefined,
            onEditTitle: input.on.editTitle
              ? () => input.on.editTitle?.(session.id)
              : undefined,
            onArchive: input.on.archive
              ? () => input.on.archive?.(session.id)
              : undefined,
            onUnarchive: input.on.unarchive
              ? () => input.on.unarchive?.(session.id)
              : undefined,
          },
        );
        void chooseMenuEntry(shell, menu.entries, pick.itemId).then((entry) => {
          if (!entry) return;
          // A dialog of the page's own opens over the page, not the panel.
          if (
            entry.id === CHAT_HISTORY_ROW_MENU_ID.rename ||
            entry.id === CHAT_HISTORY_ROW_MENU_ID.share
          ) {
            void requestChatListPanel(
              shell,
              CHAT_LIST_PANEL_METHOD.close,
            ).catch(() => {});
          }
          menu.choose(entry.id);
        });
      },
      [CHAT_LIST_PANEL_EVENT.toggled]: (payload) => {
        const pick = menuPickOf(payload);
        if (pick?.menu === "filter") input.filter?.pick(pick.itemId, pick.on);
      },
      [CHAT_LIST_PANEL_EVENT.folded]: (payload) => {
        const section = payloadText(payload, "section");
        const folded = payloadFlag(payload, "folded");
        if (section === undefined || folded === undefined) return;
        if (section === PANEL_SECTION_ID.pinned) input.setFolded.pinned(folded);
        else if (section === PANEL_SECTION_ID.recent) {
          input.setFolded.recent(folded);
        } else if (section === PANEL_SECTION_ID.recentAssistants) {
          input.setFolded.assistants(folded);
        } else {
          const key = sectionGroupKey(section);
          if (key !== null) input.setFolded.group(key, folded);
        }
      },
      [CHAT_LIST_PANEL_EVENT.loadMore]: () => input.on.loadMore?.(),
    },
  });

  const open = useCallback(() => {
    if (shell) {
      void requestChatListPanel(shell, CHAT_LIST_PANEL_METHOD.open).catch(
        () => {},
      );
    }
  }, [shell]);
  return { drawn, open };
}
