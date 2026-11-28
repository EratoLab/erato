import { describe, expect, it } from "vitest";

import { schemaChecks } from "@/lib/shell/catalogue/schemaChecks";
import schema from "@/lib/shell/contract/chatListPanel.v1.schema.json";
import { menuRuleViolations } from "@/lib/shell/menus/menuRules";

import {
  CHAT_LIST_PANEL_FIXTURES,
  CHAT_LIST_PANEL_STATE_KEYS,
} from "./__fixtures__/chatListPanel.fixtures";
import { buildChatListPanelCatalogue } from "./catalogue";

import type { ChatListPanel } from "@/lib/shell/contract/chatListPanel";
import type { ShellMenuItem } from "@/lib/shell/contract/systemMenus";

const checks = schemaChecks(schema);
const catalogue = buildChatListPanelCatalogue();

const panels = catalogue.documents.flatMap(({ name, document }) =>
  "method" in document && "params" in document
    ? [{ name, panel: document.params }]
    : [],
);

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

describe("the chatListPanel catalogue", () => {
  it.each(catalogue.documents.map(({ name, document }) => [name, document]))(
    "%s fits the schema",
    (_name, document) => {
      expect(checks.errors(document)).toEqual([]);
    },
  );

  it("uses every property, value and alternative of the schema", () => {
    const documents = catalogue.documents.map(({ document }) => document);
    expect(checks.unused(documents)).toEqual([]);
  });

  it("holds each menu in it to the rules the schema cannot say", () => {
    const breaches = panels.flatMap(({ name, panel }) =>
      menusOf(panel).flatMap(([at, items]) =>
        menuRuleViolations(items).map((v) => `${name} ${at}: ${v}`),
      ),
    );
    expect(breaches).toEqual([]);
  });

  it("names only menus, entries and ids that are there", () => {
    const breaches = panels.flatMap(({ name, panel }) => {
      const found: string[] = [];
      const sectionIds = sectionsOf(panel).map((section) => section.id);
      if (new Set(sectionIds).size !== sectionIds.length) {
        found.push(`${name}: a section id twice`);
      }
      for (const section of sectionsOf(panel)) {
        const rowIds = section.rows.map((row) => row.id);
        if (new Set(rowIds).size !== rowIds.length) {
          found.push(`${name}: a row id twice in ${section.id}`);
        }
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

  it("sends each distinct row menu once", () => {
    for (const { panel } of panels) {
      const menus = Object.values(panel.menus ?? {}).map((menu) =>
        JSON.stringify(menu.items),
      );
      expect(new Set(menus).size).toBe(menus.length);
    }
  });

  it("names each document once", () => {
    const names = catalogue.documents.map(({ name }) => name);
    expect(new Set(names).size).toBe(names.length);
  });
});

describe("the chat list panel fixtures", () => {
  it.each(CHAT_LIST_PANEL_STATE_KEYS)(
    "take more than one value of %s",
    (key) => {
      const values = new Set(
        Object.values(CHAT_LIST_PANEL_FIXTURES).map((state) =>
          JSON.stringify(state[key]),
        ),
      );
      expect(values.size).toBeGreaterThan(1);
    },
  );
});
