/* eslint-disable lingui/no-unlocalized-strings -- ids of the panel's own rows and sections */
import { CHAT_HISTORY_ROW_MENU_ID } from "@/components/ui/Chat/chatHistoryRowMenuIds";
import {
  hasActiveFilters,
  sanitizeChatHistoryFilters,
} from "@/hooks/chat/store/chatHistoryFilterStore";
import {
  describeAccountMenu,
  settingsLabel,
} from "@/lib/shell/menus/describeAccountMenu";
import { describeFilterMenu } from "@/lib/shell/menus/describeFilterMenu";
import { describeRowMenu } from "@/lib/shell/menus/describeRowMenu";
import { menuItems } from "@/lib/shell/menus/menuEntry";
import { SHELL_TEXT_MAX, shellText } from "@/lib/shell/text";
import { personInitials } from "@/utils/personInitials";
import { relativeTime } from "@/utils/relativeTime";

import { chatListSections } from "./chatListSections";
import { chatRowFacts, chatRowTitle, rowMenuState } from "./chatRowFacts";
import { generationSummary, panelTexts } from "./panelTexts";

import type { ChatListGroup } from "./chatListSections";
import type {
  ChatHistoryFilterCapabilities,
  ChatHistoryFilterValues,
} from "@/hooks/chat/store/chatHistoryFilterStore";
import type { ChatGenerationStatus } from "@/hooks/chat/store/generationStatusStore";
import type {
  ChatListPanel,
  PanelChats,
  PanelHeaderRow,
  PanelRow,
  PanelRowMenu,
  PanelSection,
} from "@/lib/shell/contract/chatListPanel";
import type { ShellMenuItem } from "@/lib/shell/contract/systemMenus";
import type { ChatListIconName } from "@/lib/shell/icons/chatListIcons";
import type { Named } from "@/lib/shell/icons/namedIcons";
import type { RowMenuGates } from "@/lib/shell/menus/describeRowMenu";
import type { MenuEntry } from "@/lib/shell/menus/menuEntry";
import type { ChatSession } from "@/types/chat";
import type { ChatAttentionStatus } from "@/utils/chatHistoryGrouping";
import type { Locale } from "date-fns";

/** The header rows: the chat list's own rows but New Chat. */
export const PANEL_ROW_ID = {
  search: "search",
  assistants: "assistants",
  scheduled: "scheduled",
} as const satisfies Record<Exclude<ChatListIconName, "newChat">, string>;

export const PANEL_SECTION_ID = {
  recentAssistants: "recentAssistants",
  pinned: "pinned",
  recent: "recent",
} as const;

/** The schema's most rows in a section; a longer list ends there. */
export const PANEL_ROWS_LIMIT = 10_000;

/** A row's title, with room for what a screen reader hears after it. */
export const PANEL_TITLE_MAX = SHELL_TEXT_MAX - 100;

const GROUP_PREFIX = "group:";
const groupSectionId = (key: string) => `${GROUP_PREFIX}${key}`;
/** The date group a section shows, or null for another section. */
export const sectionGroupKey = (sectionId: string): string | null =>
  sectionId.startsWith(GROUP_PREFIX)
    ? sectionId.slice(GROUP_PREFIX.length)
    : null;

/** A chat in the list, with what the stores say of it. */
export interface ListedChat {
  session: ChatSession;
  /** The recorded first message, while the chat has no title yet. */
  titleHint?: string;
  status: ChatAttentionStatus | null;
  waitingOnly: boolean;
}

export interface ListedChats {
  /** Null where pinning is not handled. */
  pinned: { chats: ListedChat[]; folded: boolean } | null;
  recent:
    | { chats: ListedChat[]; folded: boolean }
    | { groups: ChatListGroup<ListedChat>[] };
  /** Where the server offers filters. */
  filter?: {
    values: ChatHistoryFilterValues;
    capabilities: ChatHistoryFilterCapabilities;
  };
  more: {
    hasMore: boolean;
    loading: boolean;
    /** In groups, the next page would only fill a folded one. */
    paused: boolean;
  };
}

/** Everything the chat list shows, as the sidebar reads it. */
export interface ChatListPanelState {
  /** A customer kit draws the list (`ChatHistoryList`): the panel stays web. */
  kitList: boolean;
  /** From the theme, for the system's current appearance. */
  colors: {
    accent: string;
    background: string;
    status: Record<ChatAttentionStatus, string>;
  };
  /** Icons the theme names for the panel's own rows and for each chat. */
  themeIcons: Partial<Record<ChatListIconName | "chatItem", string>>;
  /** Which header row's place the page shows. */
  activePage: keyof typeof PANEL_ROW_ID | null;
  /** Assistants or the assistant hub are on. */
  assistants: boolean;
  /** Scheduling is on; `failed` while something could not be carried out. */
  scheduled?: { failed: boolean };
  recentAssistants?: {
    collapsible: boolean;
    folded: boolean;
    loading: boolean;
    assistants: { id: string; name: string; pinAction?: MenuEntry }[];
  };
  chats: { loading: true } | { error: string } | ListedChats;
  currentChatId: string | null;
  rowMenus: RowMenuGates;
  showTimestamps: boolean;
  now: Date;
  dateLocale: Locale;
  account?: {
    name?: string;
    /** Drawn by the page, a square PNG in base64. */
    picture?: string;
    showLogout: boolean;
    /**
     * A button, not a menu (`chatListPanel: 2`): a tap opens Settings, where
     * Sign out is.
     */
    asButton?: boolean;
  };
  generation: Readonly<Record<string, ChatGenerationStatus | undefined>>;
  /** A dialog, a sheet or a settings page of the page's is over it. */
  covered?: boolean;
  /**
   * The page lays itself out wide: a column beside it (`chatListPanel: 3`).
   */
  beside?: boolean;
  /**
   * The line the sidebar draws at its right edge as the theme shows it, for
   * an app that draws it (`chatListPanel: 4`); sent beside the page only.
   */
  divider?: { color: string; width: number };
}

const STATUS_KIND = {
  running: "running",
  finished: "finished",
  error: "error",
  action_required: "actionRequired",
} as const satisfies Record<ChatAttentionStatus, string>;

/**
 * The chat list as the app's native panel draws it, from the same facts,
 * sections, menus and texts as the web sidebar, with its icons named
 * (`drawIcons` draws them), or `null` while a kit draws the list.
 */
export function describeChatListPanel(
  state: ChatListPanelState,
): Named<ChatListPanel> | null {
  if (state.kitList) return null;
  const rowIcon = (name: ChatListIconName) => {
    const iconId = state.themeIcons[name];
    return { icon: iconId ? { iconId, fallback: name } : { name } };
  };
  const headerRow = (
    id: keyof typeof PANEL_ROW_ID,
    label: string,
    warning?: string,
  ): Named<PanelHeaderRow> => ({
    id: PANEL_ROW_ID[id],
    label,
    ...rowIcon(id),
    ...(state.activePage === id ? { active: true } : {}),
    ...(warning ? { warning } : {}),
  });

  const header = [headerRow("search", panelTexts.search())];
  if (state.assistants) {
    header.push(headerRow("assistants", panelTexts.assistants()));
  }
  if (state.scheduled) {
    header.push(
      headerRow(
        "scheduled",
        panelTexts.scheduled(),
        state.scheduled.failed ? panelTexts.scheduledFailed() : undefined,
      ),
    );
  }

  const menus = new RowMenus();
  const panel: Named<ChatListPanel> = {
    colors: {
      accent: state.colors.accent,
      background: state.colors.background,
    },
    header,
    chats: chatsOf(state, menus),
    newChat: { label: panelTexts.newChat(), ...rowIcon("newChat") },
  };
  const chatItem = state.themeIcons.chatItem;
  if (chatItem) panel.rowIcon = { iconId: chatItem };
  const assistants = recentAssistantsOf(state, menus);
  if (assistants) panel.recentAssistants = assistants;
  if (state.account) {
    const { name, picture, showLogout, asButton } = state.account;
    const initials = personInitials(name);
    panel.account = {
      // A button says what a tap opens, as the web's does.
      label: asButton
        ? settingsLabel()
        : name?.trim()
          ? shellText(name.trim())
          : panelTexts.account(),
      ...(initials ? { initials } : {}),
      ...(picture ? { picture: { png: picture } } : {}),
      ...(asButton
        ? {}
        : { items: menuItems(describeAccountMenu({ showLogout })) }),
    };
  }
  if (menus.size > 0) panel.menus = menus.table();
  const announcement = generationSummary(state.generation, state.currentChatId);
  if (announcement) panel.announcement = announcement;
  if (state.covered) panel.covered = true;
  if (state.beside) panel.beside = true;
  if (state.beside && state.divider) panel.divider = { ...state.divider };
  return panel;
}

function recentAssistantsOf(
  { recentAssistants }: ChatListPanelState,
  menus: RowMenus,
): Named<PanelSection> | undefined {
  if (
    !recentAssistants ||
    (!recentAssistants.loading && recentAssistants.assistants.length === 0)
  ) {
    return undefined;
  }
  return {
    id: PANEL_SECTION_ID.recentAssistants,
    ...(recentAssistants.collapsible
      ? {
          title: panelTexts.assistants(),
          foldable: true,
          folded: recentAssistants.folded,
        }
      : {}),
    rows: recentAssistants.assistants.map(({ id, name, pinAction }) => ({
      ...(pinAction ? { menuKey: menus.key(menuItems([pinAction])) } : {}),
      id,
      title: shellText(name),
    })),
    ...(recentAssistants.loading ? { loading: true } : {}),
  };
}

function chatsOf(
  state: ChatListPanelState,
  menus: RowMenus,
): Named<PanelChats> {
  const { chats } = state;
  if ("loading" in chats) return { loading: true };
  if ("error" in chats) {
    return {
      error: {
        title: panelTexts.failed(),
        ...(chats.error ? { message: shellText(chats.error) } : {}),
      },
    };
  }

  const rowOf = ({
    session,
    titleHint,
    status,
    waitingOnly,
  }: ListedChat): Named<PanelRow> => {
    const title = shellText(chatRowTitle(session, titleHint), PANEL_TITLE_MAX);
    const facts = chatRowFacts(session, title, status);
    const row: Named<PanelRow> = { id: session.id, title };
    if (facts.ariaLabel !== title) {
      row.spokenLabel = shellText(facts.ariaLabel);
    }
    if (status && facts.statusLabel) {
      row.status = {
        kind: STATUS_KIND[status],
        label: facts.statusLabel,
        color: state.colors.status[status],
      };
    }
    if (facts.archivedLabel) row.tag = facts.archivedLabel;
    if (facts.runOrigin) row.subtitle = shellText(facts.runOrigin.label);
    const updated = new Date(session.updatedAt);
    if (state.showTimestamps && !Number.isNaN(updated.getTime())) {
      row.time = relativeTime(updated, state.now, state.dateLocale);
    }
    if (session.id === state.currentChatId) row.active = true;
    const entries = describeRowMenu(
      rowMenuState(session, status, waitingOnly),
      state.rowMenus,
    );
    if (entries.length > 0) {
      row.menuKey = menus.key(menuItems(entries));
    }
    return row;
  };
  const rowsOf = (listed: readonly ListedChat[]) =>
    listed.slice(0, PANEL_ROWS_LIMIT).map(rowOf);

  // The menu sanitizes the values itself; what "filtered" means must agree.
  const values =
    chats.filter &&
    sanitizeChatHistoryFilters(chats.filter.values, chats.filter.capabilities);
  const filtered = values ? hasActiveFilters(values) : false;
  const filter = chats.filter && {
    label: panelTexts.filter(),
    ...(filtered ? { active: true } : {}),
    items: menuItems(
      describeFilterMenu(chats.filter.values, chats.filter.capabilities),
    ),
  };
  const more = (loadsMore: boolean) =>
    loadsMore && chats.more.hasMore
      ? {
          more: chats.more.loading
            ? ("loading" as const)
            : ("available" as const),
        }
      : {};
  const withFilter = (shown: boolean) => (shown && filter ? { filter } : {});
  const noMatches = (shown: boolean) =>
    shown ? { empty: panelTexts.noFilterMatches() } : {};

  const sections: Named<PanelSection>[] = [];
  const plan = chatListSections({
    pinned: chats.pinned?.chats ?? null,
    recent: chats.recent,
    filters: filter !== undefined,
    filtered,
    loadMorePaused: chats.more.paused,
  });
  for (const section of plan) {
    switch (section.kind) {
      case "pinned":
        sections.push({
          id: PANEL_SECTION_ID.pinned,
          title: panelTexts.pinned(),
          foldable: true,
          folded: chats.pinned?.folded ?? false,
          rows: rowsOf(section.chats),
        });
        break;
      case "recent":
        sections.push({
          id: PANEL_SECTION_ID.recent,
          title: panelTexts.recent(),
          foldable: true,
          folded: section.folded,
          ...withFilter(section.filter),
          rows: section.noMatches ? [] : rowsOf(section.chats),
          ...noMatches(section.noMatches),
          ...more(section.loadsMore),
        });
        break;
      case "filterRow":
        if (section.filter || section.noMatches) {
          sections.push({
            id: PANEL_SECTION_ID.recent,
            ...withFilter(section.filter),
            rows: [],
            ...noMatches(section.noMatches),
          });
        }
        break;
      case "group":
        sections.push({
          id: groupSectionId(section.group.key),
          ...(section.group.label
            ? {
                title: section.group.label,
                foldable: true,
                folded: section.group.folded,
              }
            : {}),
          ...withFilter(section.filter),
          rows: rowsOf(section.group.chats),
          ...more(section.loadsMore),
        });
        break;
    }
  }
  return { sections };
}

/**
 * The row menus, each distinct one once. A key follows from the menu itself,
 * so a row keeps its key when chats are added above it.
 */
class RowMenus {
  private readonly menus: Record<string, Named<PanelRowMenu>> = {};
  private readonly keys = new Map<string, string>();

  get size() {
    return this.keys.size;
  }

  key(items: Named<ShellMenuItem>[]): string {
    const json = JSON.stringify(items);
    const known = this.keys.get(json);
    if (known) return known;
    let key = `menu-${fnv1a(json)}`;
    while (key in this.menus) key = `${key}-`;
    this.keys.set(json, key);
    this.menus[key] = { items, ...swipeOf(items) };
    return key;
  }

  table(): Record<string, Named<PanelRowMenu>> {
    return this.menus;
  }
}

const fnv1a = (text: string): string => {
  let value = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    value ^= text.charCodeAt(index);
    value = Math.imul(value, 0x01000193) >>> 0;
  }
  return value.toString(36);
};

const swipeOf = (
  items: readonly Named<ShellMenuItem>[],
): Pick<PanelRowMenu, "swipe"> => {
  const has = (id: string) => items.some((item) => item.id === id);
  const leading = [CHAT_HISTORY_ROW_MENU_ID.pin].filter(has);
  const trailing = [
    CHAT_HISTORY_ROW_MENU_ID.archive,
    CHAT_HISTORY_ROW_MENU_ID.unarchive,
  ].filter(has);
  if (leading.length === 0 && trailing.length === 0) return {};
  return {
    swipe: {
      ...(leading.length > 0 ? { leading } : {}),
      ...(trailing.length > 0 ? { trailing } : {}),
    },
  };
};
