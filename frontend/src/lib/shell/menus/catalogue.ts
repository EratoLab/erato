/* eslint-disable lingui/no-unlocalized-strings -- document names and sample ids of the catalogue */
import { documentName } from "@/lib/shell/catalogue/catalogueDocuments";
import { catalogueDrawn } from "@/lib/shell/catalogue/catalogueIcon";
import {
  SYSTEM_MENUS_CAPABILITY,
  SYSTEM_MENUS_EVENT,
  SYSTEM_MENUS_METHOD,
  SYSTEM_MENUS_VERSION,
} from "@/lib/shell/contract/systemMenus";

import { ACCOUNT_MENU_FIXTURES } from "./__fixtures__/accountMenu.fixtures";
import { ADD_MENU_FIXTURES } from "./__fixtures__/addMenu.fixtures";
import { FILTER_MENU_FIXTURES } from "./__fixtures__/filterMenu.fixtures";
import { MODEL_MENU_FIXTURES } from "./__fixtures__/modelMenu.fixtures";
import { ROW_MENU_FIXTURES } from "./__fixtures__/rowMenu.fixtures";
import { describeAccountMenu } from "./describeAccountMenu";
import { describeAddMenu } from "./describeAddMenu";
import { describeEffortMenu } from "./describeEffortMenu";
import { describeFilterMenu } from "./describeFilterMenu";
import { describeModelMenu } from "./describeModelMenu";
import { describeRowMenu } from "./describeRowMenu";
import {
  CONFIRM_ACTION_ID,
  confirmParams,
  toShellMenuItems,
} from "./menuEntry";
import { SHELL_MENUS } from "./registry";

import type { MenuConfirm, MenuDescription, MenuEntry } from "./menuEntry";
import type { ShellMenuName } from "./registry";
import type { ShellAnchor } from "@/lib/hostShell";
import type { CapabilityCatalogue } from "@/lib/shell/catalogue/capabilityCatalogue";
import type {
  ShellMenuItem,
  SystemMenusAppMessage,
  SystemMenusRequest,
} from "@/lib/shell/contract/systemMenus";

const ANCHOR: ShellAnchor = { x: 12, y: 780, width: 40, height: 40 };
const MOVED_ANCHOR: ShellAnchor = { x: 12, y: 452, width: 40, height: 40 };

/** Per menu and fixture: the document's name, or null where it stays web. */
type CatalogueMenus = Record<
  ShellMenuName,
  { request: "show" | "attach"; fixtures: Record<string, string | null> }
>;

/** Document names are `<menu>.<fixture>`, or `app.<case>`. */
type SystemMenusCatalogue = CapabilityCatalogue<
  SystemMenusRequest | SystemMenusAppMessage,
  { menus: CatalogueMenus }
>;

type CatalogueDocument = SystemMenusCatalogue["documents"][number];

interface Described {
  entries: MenuDescription;
  title?: string;
}

const describedMenus = (): Record<ShellMenuName, Record<string, Described>> => {
  const each = <F>(
    fixtures: Record<string, F>,
    describe: (fixture: F) => Described,
  ) =>
    Object.fromEntries(
      Object.entries(fixtures).map(([name, fixture]) => [
        name,
        describe(fixture),
      ]),
    );
  return {
    addMenu: each(ADD_MENU_FIXTURES, (state) => ({
      entries: describeAddMenu(state),
    })),
    modelMenu: each(MODEL_MENU_FIXTURES, ({ effort, ...state }) => {
      const section = effort && describeEffortMenu(effort);
      const entries = describeModelMenu(state, { descriptions: true });
      return { entries: section ? [...entries, section] : entries };
    }),
    rowMenu: each(ROW_MENU_FIXTURES, ({ state, gates, title }) => ({
      entries: describeRowMenu(state, gates),
      title,
    })),
    filterMenu: each(FILTER_MENU_FIXTURES, ({ values, capabilities }) => ({
      entries: describeFilterMenu(values, capabilities),
    })),
    accountMenu: each(ACCOUNT_MENU_FIXTURES, (state) => ({
      entries: describeAccountMenu(state),
    })),
  };
};

const wireItems = (entries: readonly MenuEntry[]): ShellMenuItem[] =>
  toShellMenuItems(entries, catalogueDrawn);

const confirmations = (
  entries: readonly MenuEntry[],
): { id: string; confirm: MenuConfirm }[] =>
  entries.flatMap((entry) => [
    ...(entry.confirm ? [{ id: entry.id, confirm: entry.confirm }] : []),
    ...confirmations(entry.children ?? []),
  ]);

/** Results and events in every shape the page accepts from the app. */
const appMessages = (): CatalogueDocument[] => [
  {
    name: documentName.result(SYSTEM_MENUS_METHOD.show, "chosen"),
    document: {
      result: SYSTEM_MENUS_METHOD.show,
      value: { shown: true, chosen: "archive" },
    },
  },
  {
    name: documentName.result(SYSTEM_MENUS_METHOD.show, "dismissed"),
    document: {
      result: SYSTEM_MENUS_METHOD.show,
      value: { shown: true, chosen: null },
    },
  },
  {
    name: documentName.result(SYSTEM_MENUS_METHOD.show, "unsupported"),
    document: {
      result: SYSTEM_MENUS_METHOD.show,
      value: { shown: false, unsupported: ["items[2].badge"] },
    },
  },
  {
    name: documentName.result(SYSTEM_MENUS_METHOD.attach, "attached"),
    document: { result: SYSTEM_MENUS_METHOD.attach, value: { attached: true } },
  },
  {
    name: documentName.result(SYSTEM_MENUS_METHOD.attach, "unsupported"),
    document: {
      result: SYSTEM_MENUS_METHOD.attach,
      value: { attached: false, unsupported: ["items[0].children[1].state"] },
    },
  },
  {
    name: documentName.result(SYSTEM_MENUS_METHOD.update, "updated"),
    document: { result: SYSTEM_MENUS_METHOD.update, value: { updated: true } },
  },
  {
    name: documentName.result(SYSTEM_MENUS_METHOD.update, "gone"),
    document: { result: SYSTEM_MENUS_METHOD.update, value: { updated: false } },
  },
  {
    name: documentName.result(SYSTEM_MENUS_METHOD.update, "unsupported"),
    document: {
      result: SYSTEM_MENUS_METHOD.update,
      value: { updated: false, unsupported: ["items[1].badge"] },
    },
  },
  {
    name: documentName.result(SYSTEM_MENUS_METHOD.confirm, "chosen"),
    document: {
      result: SYSTEM_MENUS_METHOD.confirm,
      value: { chosen: CONFIRM_ACTION_ID },
    },
  },
  {
    name: documentName.result(SYSTEM_MENUS_METHOD.confirm, "cancelled"),
    document: { result: SYSTEM_MENUS_METHOD.confirm, value: { chosen: null } },
  },
  {
    name: documentName.event(SYSTEM_MENUS_EVENT.chosen),
    document: {
      event: SYSTEM_MENUS_EVENT.chosen,
      payload: { id: "addMenu", itemId: "upload:computer" },
    },
  },
  {
    name: documentName.event(SYSTEM_MENUS_EVENT.toggled),
    document: {
      event: SYSTEM_MENUS_EVENT.toggled,
      payload: { id: "addMenu", itemId: "tool:web_search", on: false },
    },
  },
  {
    name: documentName.event(SYSTEM_MENUS_EVENT.closed),
    document: { event: SYSTEM_MENUS_EVENT.closed, payload: { id: "addMenu" } },
  },
];

/**
 * Every menu the page can send in every setting the fixtures cover, as the
 * requests it would make, plus the app's answers it accepts. Labels are in
 * the active locale.
 */
export function buildCatalogue(): SystemMenusCatalogue {
  const described = describedMenus();
  const documents: CatalogueDocument[] = [];
  const menus = {} as CatalogueMenus;

  for (const [menu, fixtures] of Object.entries(described) as [
    ShellMenuName,
    Record<string, Described>,
  ][]) {
    const { request } = SHELL_MENUS[menu];
    menus[menu] = { request, fixtures: {} };
    for (const [fixture, { entries, title }] of Object.entries(fixtures)) {
      if (entries === null) {
        menus[menu].fixtures[fixture] = null;
        continue;
      }
      const name = `${menu}.${fixture}`;
      menus[menu].fixtures[fixture] = name;
      const params = { id: menu, anchor: ANCHOR, items: wireItems(entries) };
      documents.push({
        name,
        document:
          request === "show"
            ? {
                method: SYSTEM_MENUS_METHOD.show,
                params: { ...params, ...(title ? { title } : {}) },
              }
            : { method: SYSTEM_MENUS_METHOD.attach, params },
      });
      for (const { id, confirm } of confirmations(entries)) {
        documents.push({
          name: `${name}.confirm-${id}`,
          document: {
            method: SYSTEM_MENUS_METHOD.confirm,
            params: confirmParams(confirm, ANCHOR),
          },
        });
      }
    }
  }

  // While the "+" menu is open, a second tool is switched on (the page's
  // entries after `toggled`) and the keyboard moves its button.
  const { tools } = ADD_MENU_FIXTURES;
  const toggled = describeAddMenu({
    ...tools,
    selectedFacetIds: tools.facets.slice(0, 2).map((facet) => facet.id),
  });
  if (toggled) {
    documents.push({
      name: "addMenu.update-toggled",
      document: {
        method: SYSTEM_MENUS_METHOD.update,
        params: { id: "addMenu", items: wireItems(toggled) },
      },
    });
  }
  documents.push(
    {
      name: "addMenu.update-anchor",
      document: {
        method: SYSTEM_MENUS_METHOD.update,
        params: { id: "addMenu", anchor: MOVED_ANCHOR },
      },
    },
    {
      name: "addMenu.detach",
      document: {
        method: SYSTEM_MENUS_METHOD.detach,
        params: { id: "addMenu" },
      },
    },
    ...appMessages(),
  );

  return {
    capability: SYSTEM_MENUS_CAPABILITY,
    version: SYSTEM_MENUS_VERSION,
    documents,
    index: { menus },
  };
}
