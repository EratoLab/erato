import { describe, expect, it } from "vitest";

import { CHAT_LIST_PANEL_METHOD } from "@/lib/shell/contract/chatListPanel";
import schema from "@/lib/shell/contract/chatListPanel.v1.schema.json";
import { describeCatalogue, expectFixturesVary } from "@/test/shellCatalogue";

import {
  CHAT_LIST_PANEL_FIXTURES,
  CHAT_LIST_PANEL_STATE_KEYS,
} from "./__fixtures__/chatListPanel.fixtures";
import { buildCatalogue } from "./catalogue";

import type { ChatListPanel } from "@/lib/shell/contract/chatListPanel";

const catalogue = buildCatalogue();

const panelOf = (document: unknown): ChatListPanel | undefined => {
  const { method, params } = document as {
    method?: string;
    params?: ChatListPanel;
  };
  return method === CHAT_LIST_PANEL_METHOD.set && params ? params : undefined;
};

const panels = catalogue.documents.flatMap(({ name, document }) => {
  const panel = panelOf(document);
  return panel ? [{ name, panel }] : [];
});

const sectionsOf = (panel: ChatListPanel) => [
  ...(panel.recentAssistants ? [panel.recentAssistants] : []),
  ...("sections" in panel.chats ? panel.chats.sections : []),
];

describeCatalogue(catalogue, schema);

describe("the chatListPanel catalogue's panels", () => {
  it("name only menus and entries that are there", () => {
    const breaches = panels.flatMap(({ name, panel }) => {
      const found: string[] = [];
      for (const section of sectionsOf(panel)) {
        for (const row of section.rows) {
          if (row.menuKey && !panel.menus?.[row.menuKey]) {
            found.push(`${name}: ${row.id} names ${row.menuKey}`);
          }
        }
      }
      for (const [key, menu] of Object.entries(panel.menus ?? {})) {
        const ids = new Set(menu.items.map((item) => item.id));
        const swiped = [
          ...(menu.swipe?.leading ?? []),
          ...(menu.swipe?.trailing ?? []),
        ];
        for (const id of swiped) {
          if (!ids.has(id)) found.push(`${name}: ${key} swipes ${id}`);
        }
      }
      return found;
    });
    expect(breaches).toEqual([]);
  });

  it("give no two sections one id, the recent assistants' among them", () => {
    for (const { name, panel } of panels) {
      const ids = sectionsOf(panel).map((section) => section.id);
      expect(new Set(ids).size, name).toBe(ids.length);
    }
  });

  it("send each distinct row menu once", () => {
    for (const { panel } of panels) {
      const menus = Object.values(panel.menus ?? {}).map((menu) =>
        JSON.stringify(menu.items),
      );
      expect(new Set(menus).size).toBe(menus.length);
    }
  });

  it("keep the web panel while a kit draws the list", () => {
    expect(catalogue.index.fixtures.kitList).toBeNull();
  });
});

describe("the chat list panel fixtures", () => {
  expectFixturesVary(CHAT_LIST_PANEL_FIXTURES, CHAT_LIST_PANEL_STATE_KEYS);
});
