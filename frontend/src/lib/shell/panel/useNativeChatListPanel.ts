import { skipToken } from "@tanstack/react-query";
import { enUS } from "date-fns/locale";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { useTheme } from "@/components/providers/ThemeProvider";
import {
  DEFAULT_PINNED_CHATS_LIMIT,
  chatHistoryRowMenuOptions,
} from "@/components/ui/Chat/ChatHistoryList";
import { FREQUENT_ASSISTANTS_LIMIT } from "@/components/ui/Chat/FrequentAssistantsList";
import { CHAT_HISTORY_ROW_MENU_ID } from "@/components/ui/Chat/chatHistoryRowMenuIds";
import {
  useGenerationStatusStore,
  waitsOnly,
} from "@/hooks/chat/store/generationStatusStore";
import { useChatsAskingForDecision } from "@/hooks/chat/useChatAsksForDecision";
import { useChatHistoryStore } from "@/hooks/chat/useChatHistory";
import { useScheduledFailureAlertShown } from "@/hooks/scheduled/useScheduledItems";
import { themedIconId } from "@/hooks/ui/useThemedIcon";
import { sidebarAssistants, useAssistantPins } from "@/hooks/useAssistantPins";
import { useDateFnsLocale } from "@/hooks/useDateFnsLocale";
import { useFrequentAssistants } from "@/lib/generated/v1betaApi/v1betaApiComponents";
import { hostShellWithCapability } from "@/lib/hostShell";
import { themeColor } from "@/lib/shell/colors";
import {
  CHAT_LIST_PANEL_ACCOUNT_BUTTON_VERSION,
  CHAT_LIST_PANEL_BESIDE_VERSION,
  CHAT_LIST_PANEL_CAPABILITY,
  CHAT_LIST_PANEL_DIVIDER_VERSION,
  CHAT_LIST_PANEL_EVENT,
  CHAT_LIST_PANEL_MENU,
  CHAT_LIST_PANEL_METHOD,
  CHAT_LIST_PANEL_VERSION,
  requestChatListPanel,
} from "@/lib/shell/contract/chatListPanel";
import {
  menuPickOf,
  payloadFlag,
  payloadText,
} from "@/lib/shell/contract/shellPayload";
import {
  ACCOUNT_MENU_ID,
  describeAccountMenu,
} from "@/lib/shell/menus/describeAccountMenu";
import { describeFilterMenu } from "@/lib/shell/menus/describeFilterMenu";
import { rowMenu } from "@/lib/shell/menus/web/rowMenuDropdownItems";
import { useDescribedPiece } from "@/lib/shell/piece/useDescribedPiece";
import { usePageCovered } from "@/lib/shell/piece/usePageCovered";
import { chooseMenuEntry } from "@/lib/shell/systemMenus/chooseMenuEntry";
import { useThemeColors } from "@/lib/shell/useThemeColors";
import { playHaptic } from "@/lib/shellHaptics";
import { useStartHold } from "@/lib/startHolds";
import { useAuthFeature } from "@/providers/FeatureConfigProvider";
import {
  chatAttentionStatusColorVariable,
  resolveSessionRowStatus,
} from "@/utils/chatHistoryGrouping";

import { rowMenuState } from "./chatRowFacts";
import {
  PANEL_ROW_ID,
  PANEL_SECTION_ID,
  describeChatListPanel,
  sectionGroupKey,
} from "./describeChatListPanel";
import { setNativeColumn } from "./nativeColumn";
import { sidebarBackground, sidebarEdge } from "./sidebarSurface";

import type { ChatListSectionsInput } from "./chatListSections";
import type {
  ChatListPanelState,
  ListedChat,
  ListedChats,
} from "./describeChatListPanel";
import type { ChatHistoryRowActions } from "@/components/ui/Chat/ChatHistoryList";
import type {
  ChatHistoryFilterCapabilities,
  ChatHistoryFilterValues,
} from "@/hooks/chat/store/chatHistoryFilterStore";
import type { ChatSession } from "@/types/chat";
import type { ChatAttentionStatus } from "@/utils/chatHistoryGrouping";

const CLOCK_MS = 60_000;
const NO_TITLE_HINTS: Readonly<Record<string, string | undefined>> = {};

/** What the web sidebar knows of the list, as it holds it. */
export interface NativeChatListPanelInput {
  /** The list as the app's, with no kit drawing it. */
  enabled: boolean;
  /**
   * The page is laid out wide: the app draws a column beside it, from
   * `chatListPanel: 3`; an older app draws none there.
   */
  beside: boolean;
  /** The app opened or closed the panel (a swipe, a switch of arrangement). */
  onOpenChange?: (open: boolean) => void;
  /** The chats as the sidebar lays them out, with the recent section's folds. */
  list: Pick<ChatListSectionsInput<ChatSession>, "pinned" | "recent">;
  folds: { pinned: boolean; assistants: boolean };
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
  rows: ChatHistoryRowActions;
  navigation: {
    activePage: ChatListPanelState["activePage"];
    assistants: boolean;
    scheduled: boolean;
    recentAssistants: { shown: boolean; collapsible: boolean };
  };
  accountName?: string;
  on: {
    selectSession: (id: string) => void;
    newChat: () => void;
    header: Record<keyof typeof PANEL_ROW_ID, () => void>;
    assistant: (id: string) => void;
    loadMore?: () => void;
    settings: () => void;
    signOut: () => void;
  };
}

/* eslint-disable lingui/no-unlocalized-strings -- colours, never shown */
const STATUS_FALLBACK: Record<ChatAttentionStatus, string> = {
  running: "#6b7280",
  finished: "#15803d",
  error: "#b91c1c",
  action_required: "#b45309",
};

/** The defaults stand where a variable gives no colour. */
const panelColors = (): ChatListPanelState["colors"] => {
  const status = { ...STATUS_FALLBACK };
  for (const kind of Object.keys(status) as ChatAttentionStatus[]) {
    status[kind] =
      themeColor(chatAttentionStatusColorVariable[kind]) ?? status[kind];
  }
  return {
    accent: themeColor("--theme-action-primary-bg") ?? "#1f2937",
    background: panelBackground(),
    status,
  };
};

/** The sidebar's own, where the page shows it; else the theme's variable. */
const panelBackground = (): string =>
  sidebarBackground() ?? themeColor("--theme-shell-sidebar") ?? "#ffffff";

/** The line of the sidebar laid out wide, over the background sent with it. */
const panelDivider = () => sidebarEdge(panelBackground()) ?? null;
/* eslint-enable lingui/no-unlocalized-strings */

/** A clock for the rows' times, written again as they age. */
function useNow(enabled: boolean): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    if (!enabled) return;
    // Off for a while, the last time read is old.
    setNow(new Date());
    const timer = window.setInterval(() => setNow(new Date()), CLOCK_MS);
    return () => window.clearInterval(timer);
  }, [enabled]);
  return now;
}

/** Whether the app draws the list as a column beside a page laid out wide. */
export const offersChatListColumn = (): boolean =>
  hostShellWithCapability(
    CHAT_LIST_PANEL_CAPABILITY,
    CHAT_LIST_PANEL_BESIDE_VERSION,
  ) !== null;

/**
 * The web sidebar's list drawn as the app's own panel, where the app offers
 * `chatListPanel`: it describes what the sidebar shows, and each pick does
 * what the sidebar's own does. On a page laid out narrow it is a panel the
 * page is pushed aside for; on one laid out wide a column beside the page
 * (`beside`), whose width `useNativeColumn` tells. `drawn` while the app
 * draws it; the sidebar then keeps its drawer, its edge and its gesture to
 * itself, and on a wide page draws none of its own.
 */
export function useNativeChatListPanel(input: NativeChatListPanelInput): {
  drawn: boolean;
  isOpen: boolean;
  open: () => void;
  close: () => void;
} {
  const {
    enabled: wanted,
    beside,
    navigation,
    list,
    folds,
    filter,
    more,
    isLoading,
    error,
    currentSessionId,
    showTimestamps,
    rows,
    accountName,
  } = input;
  // Nothing is described where no app would draw it.
  const [offered] = useState(
    () =>
      hostShellWithCapability(
        CHAT_LIST_PANEL_CAPABILITY,
        CHAT_LIST_PANEL_VERSION,
      ) !== null,
  );
  // An app that draws the account as a button opens Settings with it.
  const [accountAsButton] = useState(
    () =>
      hostShellWithCapability(
        CHAT_LIST_PANEL_CAPABILITY,
        CHAT_LIST_PANEL_ACCOUNT_BUTTON_VERSION,
      ) !== null,
  );
  const [besideOffered] = useState(offersChatListColumn);
  // An older app reads a description with a line as one it cannot draw.
  const [dividerOffered] = useState(
    () =>
      hostShellWithCapability(
        CHAT_LIST_PANEL_CAPABILITY,
        CHAT_LIST_PANEL_DIVIDER_VERSION,
      ) !== null,
  );
  const enabled = wanted && offered && (!beside || besideOffered);
  const [isOpen, setOpen] = useState(false);
  const [columnWidth, setColumnWidth] = useState(0);
  const onOpenChange = useRef(input.onOpenChange);
  useLayoutEffect(() => {
    onOpenChange.current = input.onOpenChange;
  });
  // Only the column's moves are the person's to follow: the app closes the
  // panel itself as it switches between the arrangements.
  const columnDrawn = useRef(false);
  const opened = useCallback((open: boolean) => {
    setOpen(open);
    if (columnDrawn.current) onOpenChange.current?.(open);
  }, []);
  const { showLogout } = useAuthFeature();
  const filterValues = filter?.values;
  const filterCapabilities = filter?.capabilities;
  const { hasMore, loading: loadingMore, paused } = more;
  const { iconMappings } = useTheme();
  const titleHints = useChatHistoryStore((state) =>
    enabled ? state.titleHintByChatId : NO_TITLE_HINTS,
  );
  const generation = useGenerationStatusStore((state) => state.statusByChatId);
  const asking = useChatsAskingForDecision();
  const scheduledFailed = useScheduledFailureAlertShown(
    enabled && navigation.scheduled,
  );
  const recentShown = enabled && navigation.recentAssistants.shown;
  const assistantPins = useAssistantPins(enabled && navigation.assistants);
  const frequent = useFrequentAssistants(
    recentShown
      ? {
          queryParams: {
            limit: FREQUENT_ASSISTANTS_LIMIT + assistantPins.pins.length,
          },
        }
      : skipToken,
  );
  const dateLocale = useDateFnsLocale() ?? enUS;
  const now = useNow(enabled && showTimestamps);
  const themeColors = useThemeColors(enabled, panelColors);
  // Read once the sidebar is laid out wide: only then has it its line.
  const divider = useThemeColors(
    enabled && beside && dividerOffered,
    panelDivider,
  );
  // A dialog of the page's over it: the app closes the panel and keeps its
  // edge until it goes.
  const covered = usePageCovered(enabled);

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
  const pins = rows.onSessionPin !== undefined;
  const shares = rows.onSessionShare !== undefined;
  const renames = rows.onSessionEditTitle !== undefined;
  const archives = rows.onSessionArchive !== undefined;
  const unarchives = rows.onSessionUnarchive !== undefined;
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
  const pinnedChatsCount = rows.pinnedChatsCount ?? 0;
  const pinnedChatsLimit = rows.pinnedChatsLimit ?? DEFAULT_PINNED_CHATS_LIMIT;
  const described = useMemo(() => {
    if (!enabled || !themeColors) return null;
    const { pinned, recent } = list;
    const chats: ChatListPanelState["chats"] = error
      ? { error: error.message }
      : isLoading
        ? { loading: true }
        : ({
            pinned: pinned
              ? { chats: pinned.map(listed), folded: folds.pinned }
              : null,
            recent:
              "groups" in recent
                ? {
                    groups: recent.groups.map((group) => ({
                      ...group,
                      chats: group.chats.map(listed),
                    })),
                  }
                : { chats: recent.chats.map(listed), folded: recent.folded },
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
    const icon = (key: keyof ChatListPanelState["themeIcons"]) =>
      themedIconId(iconMappings, "navigation", key);
    return describeChatListPanel({
      kitList: false,
      colors: themeColors,
      /* eslint-disable lingui/no-unlocalized-strings -- theme icon keys, never shown */
      themeIcons: {
        newChat: icon("newChat"),
        search: icon("search"),
        assistants: icon("assistants"),
        scheduled: icon("scheduled"),
        chatItem: icon("chatItem"),
      },
      /* eslint-enable lingui/no-unlocalized-strings */
      activePage: navigation.activePage,
      assistants: navigation.assistants,
      ...(navigation.scheduled
        ? { scheduled: { failed: scheduledFailed } }
        : {}),
      ...(navigation.assistants
        ? {
            recentAssistants: {
              collapsible: navigation.recentAssistants.collapsible,
              folded: folds.assistants,
              loading: frequent.isLoading,
              assistants: sidebarAssistants(
                assistantPins.pins,
                recentShown ? (frequent.data?.assistants ?? []) : [],
                FREQUENT_ASSISTANTS_LIMIT,
              ).map(({ id, name }) => ({
                id,
                name,
                pinAction: assistantPins.menu(id).entry,
              })),
            },
          }
        : {}),
      chats,
      currentChatId: currentSessionId,
      rowMenus: {
        pinnedChatsCount,
        pinnedChatsLimit,
        handles,
      },
      showTimestamps,
      now,
      dateLocale,
      account: {
        ...(accountName ? { name: accountName } : {}),
        showLogout,
        asButton: accountAsButton,
      },
      generation,
      covered,
      beside,
      ...(divider ? { divider } : {}),
    });
  }, [
    divider,
    enabled,
    themeColors,
    iconMappings,
    error,
    isLoading,
    list,
    folds.pinned,
    folds.assistants,
    filterValues,
    filterCapabilities,
    hasMore,
    loadingMore,
    paused,
    currentSessionId,
    pinnedChatsCount,
    pinnedChatsLimit,
    showTimestamps,
    handles,
    listed,
    navigation.activePage,
    navigation.assistants,
    navigation.scheduled,
    navigation.recentAssistants.collapsible,
    scheduledFailed,
    frequent.isLoading,
    assistantPins,
    recentShown,
    frequent.data,
    now,
    dateLocale,
    accountName,
    showLogout,
    accountAsButton,
    generation,
    covered,
    beside,
  ]);

  /** The chat a row of `section` shows, as that section holds it. */
  const sessionIn = (section: string | undefined, id: string) => {
    const { pinned, recent } = input.list;
    const chats =
      section === PANEL_SECTION_ID.pinned
        ? (pinned ?? [])
        : "groups" in recent
          ? recent.groups.flatMap((group) => group.chats)
          : recent.chats;
    return chats.find((session) => session.id === id);
  };
  const { drawn, drawnAs, shell, answered } = useDescribedPiece({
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
          if (header) input.on.header[header]();
        } else if (section === PANEL_SECTION_ID.recentAssistants) {
          void assistantPins.open(id, input.on.assistant);
        } else {
          input.on.selectSession(id);
        }
      },
      [CHAT_LIST_PANEL_EVENT.newChat]: () => input.on.newChat(),
      [CHAT_LIST_PANEL_EVENT.account]: () => input.on.settings(),
      [CHAT_LIST_PANEL_EVENT.chosen]: (payload) => {
        const pick = menuPickOf(payload);
        if (!pick || !shell) return;
        if (pick.menu === CHAT_LIST_PANEL_MENU.filter) {
          const { filter } = input;
          if (!filter) return;
          const entries = describeFilterMenu(
            filter.values,
            filter.capabilities,
          );
          void chooseMenuEntry(shell, entries, pick.itemId).then((entry) => {
            if (entry) filter.pick(entry.id);
          });
        } else if (pick.menu === CHAT_LIST_PANEL_MENU.account) {
          const actions: Partial<Record<string, () => void>> = {
            [ACCOUNT_MENU_ID.settings]: input.on.settings,
            [ACCOUNT_MENU_ID.signOut]: input.on.signOut,
          };
          const entries = describeAccountMenu({ showLogout });
          void chooseMenuEntry(shell, entries, pick.itemId).then((entry) => {
            if (!entry) return;
            if (!beside) closePanel();
            actions[entry.id]?.();
          });
        } else if (pick.menu === CHAT_LIST_PANEL_MENU.row) {
          const rowId = payloadText(payload, "row");
          if (
            rowId &&
            payloadText(payload, "section") ===
              PANEL_SECTION_ID.recentAssistants
          ) {
            const action = assistantPins.menu(rowId);
            if (pick.itemId === action.entry.id) action.choose();
            return;
          }
          const session = rowId
            ? sessionIn(payloadText(payload, "section"), rowId)
            : undefined;
          if (!session) return;
          const { status, waitingOnly } = listed(session);
          const menu = rowMenu(
            rowMenuState(session, status, waitingOnly),
            chatHistoryRowMenuOptions(input.rows, session),
          );
          void chooseMenuEntry(shell, menu.entries, pick.itemId).then(
            (entry) => {
              if (!entry) return;
              // A dialog of the page's own opens over the page, not the
              // panel; the column beside a wide page stays, dimmed under it.
              if (
                !beside &&
                (entry.id === CHAT_HISTORY_ROW_MENU_ID.rename ||
                  entry.id === CHAT_HISTORY_ROW_MENU_ID.share)
              ) {
                closePanel();
              }
              menu.choose(entry.id);
            },
          );
        }
      },
      [CHAT_LIST_PANEL_EVENT.toggled]: (payload) => {
        const pick = menuPickOf(payload);
        if (pick?.menu !== CHAT_LIST_PANEL_MENU.filter || !input.filter) return;
        playHaptic("selection");
        input.filter.pick(pick.itemId, pick.on);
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
      [CHAT_LIST_PANEL_EVENT.loadMore]: () => {
        // One page at a time, as the web list asks; a paused list offers none.
        if (hasMore && !loadingMore) input.on.loadMore?.();
      },
      [CHAT_LIST_PANEL_EVENT.opened]: () => opened(true),
      [CHAT_LIST_PANEL_EVENT.closed]: () => opened(false),
      [CHAT_LIST_PANEL_EVENT.column]: (payload) => {
        const width = (payload as { width?: unknown } | undefined)?.width;
        if (typeof width === "number" && width >= 0) setColumnWidth(width);
      },
    },
  });

  // The column from the app's answer to a description with `beside`, not
  // from the page's own width: until then the app may still draw the narrow
  // panel, and an `open` would open that. Gone or narrow, it tells no width.
  const besideDrawn = drawnAs?.beside === true;
  useLayoutEffect(() => {
    columnDrawn.current = besideDrawn;
  }, [besideDrawn]);
  useLayoutEffect(() => {
    setNativeColumn({
      drawn: besideDrawn,
      width: besideDrawn ? columnWidth : 0,
    });
  }, [besideDrawn, columnWidth]);
  useEffect(() => () => setNativeColumn({ drawn: false, width: 0 }), []);
  useEffect(() => {
    if (!drawn) {
      setOpen(false);
      setColumnWidth(0);
    }
  }, [drawn]);

  // A covering app's start waits for its first answer: until then the edge
  // and the drawer would be the page's.
  // eslint-disable-next-line lingui/no-unlocalized-strings -- a name, never shown
  useStartHold("chatListPanel", enabled && !answered);

  const closePanel = useCallback(() => {
    if (shell) {
      void requestChatListPanel(shell, CHAT_LIST_PANEL_METHOD.close).catch(
        () => {},
      );
    }
  }, [shell]);

  const open = useCallback(() => {
    if (shell) {
      void requestChatListPanel(shell, CHAT_LIST_PANEL_METHOD.open).catch(
        () => {},
      );
    }
  }, [shell]);
  return { drawn, isOpen: drawn && isOpen, open, close: closePanel };
}
