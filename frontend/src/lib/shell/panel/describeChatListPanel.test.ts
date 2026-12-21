import { describe, expect, it } from "vitest";

import { catalogueDrawn } from "@/lib/shell/catalogue/catalogueIcon";
import schema from "@/lib/shell/contract/chatListPanel.v1.schema.json";
import { drawIcons, namedIcons } from "@/lib/shell/icons/namedIcons";
import { FILTER_MENU_FIXTURES } from "@/lib/shell/menus/__fixtures__/filterMenu.fixtures";

import { CHAT_LIST_PANEL_FIXTURES } from "./__fixtures__/chatListPanel.fixtures";
import {
  PANEL_ROWS_LIMIT,
  PANEL_SECTION_ID,
  PANEL_TITLE_MAX,
  describeChatListPanel,
} from "./describeChatListPanel";

import type { ChatListPanelState, ListedChats } from "./describeChatListPanel";
import type { ChatListPanel } from "@/lib/shell/contract/chatListPanel";

const describe_ = (state: ChatListPanelState) => {
  const panel = describeChatListPanel(state);
  if (!panel) throw new Error("the panel stays web");
  const wire: ChatListPanel = drawIcons(panel, catalogueDrawn);
  return wire;
};
const sections = (panel: ChatListPanel) =>
  "sections" in panel.chats ? panel.chats.sections : [];
const withLists = (more: Partial<ListedChats>): ChatListPanelState => {
  const { typical } = CHAT_LIST_PANEL_FIXTURES;
  return { ...typical, chats: { ...(typical.chats as ListedChats), ...more } };
};

describe("describeChatListPanel", () => {
  it("stays web while a kit draws the list", () => {
    expect(describeChatListPanel(CHAT_LIST_PANEL_FIXTURES.kitList)).toBeNull();
  });

  it("asks the theme's icons, with the list's own where it names none", () => {
    const asked = namedIcons(
      describeChatListPanel(CHAT_LIST_PANEL_FIXTURES.themedIcons),
    );
    expect(asked).toEqual(
      expect.arrayContaining([
        { iconId: "custom-search", fallback: "search" },
        { iconId: "custom-new-chat", fallback: "newChat" },
        { iconId: "custom-chat" },
      ]),
    );
    const plain = namedIcons(
      describeChatListPanel(CHAT_LIST_PANEL_FIXTURES.typical),
    );
    expect(plain).toEqual(expect.arrayContaining([{ name: "search" }]));
    expect(plain).not.toContainEqual({ iconId: "custom-chat" });
  });

  it("sends the sidebar's line beside the page only", () => {
    const line = { color: "#c5c4c2", width: 1 };
    expect(
      describe_(CHAT_LIST_PANEL_FIXTURES.besideWithDivider).divider,
    ).toEqual(line);
    expect(describe_(CHAT_LIST_PANEL_FIXTURES.beside).divider).toBeUndefined();
    expect(
      describe_({ ...CHAT_LIST_PANEL_FIXTURES.typical, divider: line }).divider,
    ).toBeUndefined();
  });

  it("keeps the recent assistants while the chats load", () => {
    const panel = describe_(CHAT_LIST_PANEL_FIXTURES.loading);
    expect(panel.chats).toEqual({ loading: true });
    expect(panel.recentAssistants?.rows).toHaveLength(2);
  });

  it("gives a chat without a readable date no time", () => {
    const [recent] = sections(
      describe_(CHAT_LIST_PANEL_FIXTURES.unreadableDate),
    ).filter((section) => section.id === PANEL_SECTION_ID.recent);
    expect(recent.rows[0].time).toBeUndefined();
  });

  it("asks for no more chats while Recent is folded", () => {
    const recent = sections(
      describe_(CHAT_LIST_PANEL_FIXTURES.foldedSections),
    ).find((section) => section.id === PANEL_SECTION_ID.recent);
    expect(recent?.folded).toBe(true);
    expect(recent?.more).toBeUndefined();
  });

  it("reads a filter the server does not offer as not set, as its menu does", () => {
    const state = withLists({
      filter: {
        values: {
          ...FILTER_MENU_FIXTURES.defaults.values,
          typeFilter: "assistant",
        },
        capabilities: {
          ...FILTER_MENU_FIXTURES.defaults.capabilities,
          assistantsEnabled: false,
        },
      },
      recent: { chats: [], folded: false },
    });
    const recent = sections(describe_(state)).find(
      (section) => section.id === PANEL_SECTION_ID.recent,
    );
    expect(recent?.filter?.active).toBeUndefined();
    expect(recent?.empty).toBeUndefined();
  });

  it("keeps a row's menu key when chats come in above it", () => {
    const { typical } = CHAT_LIST_PANEL_FIXTURES;
    const { recent } = typical.chats as ListedChats;
    if (!("chats" in recent)) throw new Error("typical lists its chats flat");
    const keyOf = (state: ChatListPanelState) =>
      sections(describe_(state))
        .flatMap((section) => section.rows)
        .find((row) => row.id === "c-shared")?.menuKey;
    const alone = withLists({
      recent: {
        chats: recent.chats.filter((chat) => chat.session.id === "c-shared"),
        folded: false,
      },
    });
    expect(keyOf(alone)).toBeDefined();
    expect(keyOf(alone)).toBe(keyOf(typical));
  });

  it("says what a screen reader reads where it is more than the title", () => {
    const rows = sections(describe_(CHAT_LIST_PANEL_FIXTURES.typical)).flatMap(
      (section) => section.rows,
    );
    expect(rows.find((row) => row.id === "c-archived")?.spokenLabel).toBe(
      "Old plan, Archived",
    );
    expect(
      rows.find((row) => row.id === "c-shared")?.spokenLabel,
    ).toBeUndefined();
  });

  it("sends no initials for a person without a name, and a name for the button", () => {
    const account = describe_(CHAT_LIST_PANEL_FIXTURES.withoutName).account;
    expect(account?.initials).toBeUndefined();
    expect(account?.label).toBe("Account");
    expect(describe_(CHAT_LIST_PANEL_FIXTURES.typical).account?.initials).toBe(
      "RE",
    );
  });

  it("cuts a title past the contract's limit, so the panel is still drawn", () => {
    const { typical } = CHAT_LIST_PANEL_FIXTURES;
    const { recent } = typical.chats as ListedChats;
    if (!("chats" in recent)) throw new Error("typical lists its chats flat");
    const [first] = recent.chats;
    const longTitle = "a".repeat(5000);
    const long = withLists({
      recent: {
        chats: [
          {
            ...first,
            session: {
              ...first.session,
              title: longTitle,
              titleResolved: longTitle,
            },
          },
        ],
        folded: false,
      },
    });
    const [row] = sections(describe_(long))
      .filter((section) => section.id === PANEL_SECTION_ID.recent)
      .flatMap((section) => section.rows);
    expect(Array.from(row.title)).toHaveLength(PANEL_TITLE_MAX);
  });

  it("keeps the schema's most rows in a section", () => {
    expect(PANEL_ROWS_LIMIT).toBe(
      schema.$defs.Section.properties.rows.maxItems,
    );
  });
});
