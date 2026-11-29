import { describe, expect, it } from "vitest";

import schema from "@/lib/shell/contract/chatListPanel.v1.schema.json";
import { describeCatalogue, expectFixturesVary } from "@/test/shellCatalogue";

import {
  CHAT_LIST_PANEL_FIXTURES,
  CHAT_LIST_PANEL_STATE_KEYS,
} from "./__fixtures__/chatListPanel.fixtures";
import { buildCatalogue } from "./catalogue";

import type { ChatListPanel } from "@/lib/shell/contract/chatListPanel";
import type { ShellMenuItem } from "@/lib/shell/contract/systemMenus";

const catalogue = buildCatalogue();

const panelOf = (document: unknown): ChatListPanel | undefined => {
  const { method, params } = document as {
    method?: string;
    params?: ChatListPanel;
  };
  return method && params ? params : undefined;
};

const panels = catalogue.documents.flatMap(({ name, document }) => {
  const panel = panelOf(document);
  return panel ? [{ name, panel }] : [];
});

const sectionsOf = (panel: ChatListPanel) => [
  ...(panel.recentAssistants ? [panel.recentAssistants] : []),
  ...("sections" in panel.chats ? panel.chats.sections : []),
];

/** Every menu a panel holds, by where it sits. */
const menusOf = (panel: ChatListPanel): [string, ShellMenuItem[]][] =>
  [
    ...(panel.account ? [["account", panel.account.items] as const] : []),
    ...sectionsOf(panel).flatMap((section) =>
      section.filter
        ? [[`${section.id}.filter`, section.filter.items] as const]
        : [],
    ),
    ...Object.entries(panel.menus ?? {}).map(
      ([key, menu]) => [`menus.${key}`, menu.items] as const,
    ),
  ].map(([at, items]) => [at, [...items]]);

describeCatalogue(catalogue, schema, (document) => {
  const panel = panelOf(document);
  return panel ? menusOf(panel) : [];
});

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
