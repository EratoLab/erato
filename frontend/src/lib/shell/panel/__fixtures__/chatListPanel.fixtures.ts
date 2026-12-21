/* eslint-disable lingui/no-unlocalized-strings -- fixture data standing in for what a server sends */
import { de, enUS } from "date-fns/locale";

import { CATALOGUE_ICON_PNG } from "@/lib/shell/catalogue/catalogueIcon";
import { FILTER_MENU_FIXTURES } from "@/lib/shell/menus/__fixtures__/filterMenu.fixtures";
import { DELEGATION_PROVENANCE_KIND } from "@/utils/chat/recentChatSession";
import { everyValue } from "@/utils/everyValue";

import type {
  ChatListPanelState,
  ListedChat,
  ListedChats,
} from "../describeChatListPanel";
import type { ChatSession } from "@/types/chat";

const NOW = new Date("2026-11-28T12:00:00Z");
const minutesAgo = (minutes: number) =>
  new Date(NOW.getTime() - minutes * 60_000).toISOString();

const session = (
  id: string,
  title: string,
  minutes: number,
  more: Partial<ChatSession> = {},
): ChatSession => ({
  id,
  title,
  titleResolved: title,
  updatedAt: minutesAgo(minutes),
  messages: [],
  canEdit: true,
  isPinned: false,
  ...more,
});

const listed = (
  of: ChatSession,
  more: Partial<Omit<ListedChat, "session">> = {},
): ListedChat => ({ session: of, status: null, waitingOnly: false, ...more });

const pinned = listed(
  session("c-pinned", "Quarterly numbers", 600, { isPinned: true }),
);
const running = listed(session("c-running", "Draft the offer", 0), {
  status: "running",
});
const finished = listed(session("c-finished", "Summarise the call", 3), {
  status: "finished",
});
const failed = listed(session("c-failed", "Translate the contract", 12), {
  status: "error",
});
const asking = listed(session("c-asking", "Send the invoices", 30), {
  status: "action_required",
});
const waiting = listed(session("c-waiting", "Book the trip", 40), {
  status: "action_required",
  waitingOnly: true,
});
const archived = listed(
  session("c-archived", "Old plan", 60 * 24 * 40, {
    archivedAt: minutesAgo(60 * 24 * 30),
  }),
);
const run = listed(
  session("c-run", "Research the supplier", 90, {
    provenanceKind: DELEGATION_PROVENANCE_KIND,
    originChatId: "c-finished",
    originChatTitle: "Summarise the call",
  }),
  { status: "running" },
);
const readOnly = listed(
  session("c-shared", "Shared with me", 200, { canEdit: false }),
);
// The backend has no title yet: the row shows the recorded first message.
const naming = listed(session("c-new", "", 1, { titleResolved: undefined }), {
  titleHint: "Plan the offsite",
});

const filters = (name: keyof typeof FILTER_MENU_FIXTURES) =>
  FILTER_MENU_FIXTURES[name];

const lists = (more: Partial<ListedChats> = {}): ListedChats => ({
  pinned: { chats: [pinned], folded: false },
  recent: {
    chats: [
      running,
      finished,
      failed,
      asking,
      waiting,
      run,
      archived,
      readOnly,
      naming,
    ],
    folded: false,
  },
  filter: filters("defaults"),
  more: { hasMore: true, loading: false, paused: false },
  ...more,
});

const groups = (folded: string[] = []) =>
  [
    { key: "today", label: "Today", chats: [running, finished, naming] },
    { key: "yesterday", label: "Yesterday", chats: [failed, asking] },
    { key: "older", label: "Older", chats: [run, archived] },
  ].map((group) => ({ ...group, folded: folded.includes(group.key) }));

const account = { name: "Robin Example", showLogout: true };

const recentAssistants = {
  collapsible: true,
  folded: false,
  loading: false,
  assistants: [
    { id: "a-legal", name: "Contract review" },
    { id: "a-travel", name: "Travel desk" },
  ],
};

const base: ChatListPanelState = {
  kitList: false,
  colors: {
    accent: "#2563eb",
    background: "#f9fafb",
    status: {
      running: "#6b7280",
      finished: "#15803d",
      error: "#b91c1c",
      action_required: "#b45309",
    },
  },
  themeIcons: {},
  activePage: null,
  assistants: true,
  scheduled: { failed: false },
  recentAssistants,
  chats: lists(),
  currentChatId: finished.session.id,
  rowMenus: {
    pinnedChatsCount: 1,
    pinnedChatsLimit: 5,
    handles: {
      pin: true,
      share: true,
      rename: true,
      archive: true,
      unarchive: true,
    },
  },
  showTimestamps: true,
  now: NOW,
  dateLocale: enUS,
  account,
  generation: {
    "c-running": { kind: "running", startedAt: minutesAgo(1), localSeenAt: 0 },
    "c-run": { kind: "running", startedAt: minutesAgo(2), localSeenAt: 0 },
  },
};

const fixture = (
  more: Partial<ChatListPanelState> = {},
): ChatListPanelState => ({ ...base, ...more });

/** Every server setting and list state that changes what the panel holds. */
export const CHAT_LIST_PANEL_FIXTURES: Record<string, ChatListPanelState> = {
  typical: fixture(),
  withPicture: fixture({
    account: { ...account, picture: CATALOGUE_ICON_PNG },
  }),
  withoutName: fixture({ account: { showLogout: true } }),
  loading: fixture({ chats: { loading: true } }),
  failed: fixture({ chats: { error: "The server did not answer." } }),
  failedWithoutReason: fixture({ chats: { error: "" } }),
  foldedSections: fixture({
    recentAssistants: { ...recentAssistants, folded: true },
    chats: lists({
      pinned: { chats: [pinned], folded: true },
      recent: { chats: [finished], folded: true },
    }),
  }),
  loadingMore: fixture({
    chats: lists({ more: { hasMore: true, loading: true, paused: false } }),
  }),
  allLoaded: fixture({
    chats: lists({ more: { hasMore: false, loading: false, paused: false } }),
  }),
  groupedByDate: fixture({
    chats: lists({
      recent: { groups: groups(["older"]) },
      filter: filters("groupBy-date"),
    }),
  }),
  groupedLoadingMore: fixture({
    chats: lists({
      recent: { groups: groups() },
      filter: filters("groupBy-date"),
      more: { hasMore: true, loading: true, paused: false },
    }),
  }),
  // The next page would only fill a folded group, so none asks for it.
  groupedPaused: fixture({
    chats: lists({
      recent: { groups: groups(["older"]) },
      filter: filters("groupBy-date"),
      more: { hasMore: true, loading: false, paused: true },
    }),
  }),
  groupedWithoutHeader: fixture({
    chats: lists({
      recent: {
        groups: [{ key: "all", label: null, chats: [finished], folded: false }],
      },
      filter: filters("groupBy-unread"),
    }),
  }),
  noFilterMatches: fixture({
    chats: lists({
      recent: { chats: [], folded: false },
      filter: {
        ...filters("changed"),
        values: { ...filters("changed").values, groupBy: "none" },
      },
    }),
  }),
  groupedNoFilterMatches: fixture({
    chats: lists({ recent: { groups: [] }, filter: filters("changed") }),
  }),
  groupedEmpty: fixture({
    chats: lists({ recent: { groups: [] }, filter: undefined }),
  }),
  withoutFilters: fixture({ chats: lists({ filter: undefined }) }),
  pinLimitReached: fixture({
    rowMenus: { ...base.rowMenus, pinnedChatsCount: 5 },
  }),
  onSearchPage: fixture({ activePage: "search", currentChatId: null }),
  onAssistantsPage: fixture({ activePage: "assistants", currentChatId: null }),
  onScheduledPageWithAFailure: fixture({
    activePage: "scheduled",
    scheduled: { failed: true },
    currentChatId: null,
  }),
  themedIcons: fixture({
    themeIcons: {
      newChat: "custom-new-chat",
      search: "custom-search",
      assistants: "custom-assistants",
      scheduled: "custom-scheduled",
      chatItem: "custom-chat",
    },
  }),
  recentAssistantsLoading: fixture({
    recentAssistants: { ...recentAssistants, loading: true, assistants: [] },
  }),
  recentAssistantsWithoutHeader: fixture({
    recentAssistants: { ...recentAssistants, collapsible: false },
  }),
  withoutTimestamps: fixture({ showTimestamps: false }),
  // A date the server sent that does not parse: the row goes without a time.
  unreadableDate: fixture({
    chats: lists({
      recent: {
        chats: [listed(session("c-odd", "Odd date", 0, { updatedAt: "?" }))],
        folded: false,
      },
    }),
  }),
  dark: fixture({
    colors: {
      accent: "#60a5fa",
      background: "#111827",
      status: {
        running: "#9ca3af",
        finished: "#4ade80",
        error: "#f87171",
        action_required: "#fbbf24",
      },
    },
  }),
  anHourLater: fixture({ now: new Date(NOW.getTime() + 60 * 60_000) }),
  inGerman: fixture({ dateLocale: de }),
  withoutSignOut: fixture({ account: { ...account, showLogout: false } }),
  // An app that draws the account as a button: a tap opens Settings.
  accountAsButton: fixture({
    account: { ...account, asButton: true },
  }),
  plain: fixture({
    assistants: false,
    scheduled: undefined,
    recentAssistants: undefined,
    chats: lists({
      pinned: null,
      recent: { chats: [finished, readOnly], folded: false },
      filter: filters("plain"),
      more: { hasMore: false, loading: false, paused: false },
    }),
    account: undefined,
    generation: {},
  }),
  // A host that handles no row action: no pinning, rows without menus.
  withoutRowActions: fixture({
    rowMenus: { ...base.rowMenus, handles: {} },
    chats: lists({ pinned: null }),
  }),
  kitList: fixture({ kitList: true }),
  covered: fixture({ covered: true }),
  // A page laid out wide, from version 3: the column beside it.
  beside: fixture({ beside: true }),
  // From version 4, the line the sidebar draws there, as the theme shows it.
  besideWithDivider: fixture({
    beside: true,
    divider: { color: "#c5c4c2", width: 1 },
  }),
};

/** The state's own fields; each takes more than one value across the fixtures. */
export const CHAT_LIST_PANEL_STATE_KEYS = everyValue<
  keyof ChatListPanelState
>()(
  "kitList",
  "colors",
  "themeIcons",
  "activePage",
  "assistants",
  "scheduled",
  "recentAssistants",
  "chats",
  "currentChatId",
  "rowMenus",
  "showTimestamps",
  "now",
  "dateLocale",
  "account",
  "generation",
  "covered",
  "beside",
  "divider",
);
