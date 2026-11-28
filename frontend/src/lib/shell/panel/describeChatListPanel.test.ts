import { describe, expect, it } from "vitest";

import { CATALOGUE_ICON_PNG } from "@/lib/shell/catalogue/catalogueIcon";
import { FILTER_MENU_FIXTURES } from "@/lib/shell/menus/__fixtures__/filterMenu.fixtures";

import { CHAT_LIST_PANEL_FIXTURES } from "./__fixtures__/chatListPanel.fixtures";
import {
  PANEL_SECTION_ID,
  describeChatListPanel,
} from "./describeChatListPanel";

import type { ChatListPanelState, ListedChats } from "./describeChatListPanel";
import type { ChatListPanel } from "@/lib/shell/contract/chatListPanel";
import type { MenuIcon } from "@/lib/shell/menus/menuEntry";

const drawn = () => ({ png: CATALOGUE_ICON_PNG });
const describe_ = (state: ChatListPanelState) => {
  const panel = describeChatListPanel(state, drawn);
  if (!panel) throw new Error("the panel stays web");
  return panel;
};
const sections = (panel: ChatListPanel) =>
  "sections" in panel.chats ? panel.chats.sections : [];
const withLists = (more: Partial<ListedChats>): ChatListPanelState => {
  const { typical } = CHAT_LIST_PANEL_FIXTURES;
  return { ...typical, chats: { ...(typical.chats as ListedChats), ...more } };
};

describe("describeChatListPanel", () => {
  it("stays web while a kit draws the list", () => {
    expect(
      describeChatListPanel(CHAT_LIST_PANEL_FIXTURES.kitList, drawn),
    ).toBeNull();
  });

  it("asks the theme's icons, with the list's own where it names none", () => {
    const asked: MenuIcon[] = [];
    describeChatListPanel(CHAT_LIST_PANEL_FIXTURES.themedIcons, (icon) => {
      asked.push(icon);
      return undefined;
    });
    expect(asked).toEqual(
      expect.arrayContaining([
        { iconId: "custom-search", fallback: "search" },
        { iconId: "custom-new-chat", fallback: "newChat" },
        { iconId: "custom-chat" },
      ]),
    );
    const plain: MenuIcon[] = [];
    describeChatListPanel(CHAT_LIST_PANEL_FIXTURES.typical, (icon) => {
      plain.push(icon);
      return undefined;
    });
    expect(plain).toEqual(expect.arrayContaining([{ name: "search" }]));
    expect(plain).not.toContainEqual({ iconId: "custom-chat" });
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
    expect(rows.find((row) => row.id === "c-archived")?.label).toBe(
      "Old plan, Archived",
    );
    expect(rows.find((row) => row.id === "c-shared")?.label).toBeUndefined();
  });
});
