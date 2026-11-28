/* eslint-disable lingui/no-unlocalized-strings -- document names and sample ids of the catalogue */
import {
  COMPOSER_BAR_CAPABILITY,
  COMPOSER_BAR_EVENT,
  COMPOSER_BAR_MENU,
  COMPOSER_BAR_METHOD,
  COMPOSER_BAR_VERSION,
} from "@/lib/shell/contract/composerBar";
import { CATALOGUE_ICON_PNG } from "@/lib/shell/menus/catalogue";
import { ADD_MENU_ID } from "@/lib/shell/menus/describeAddMenu";

import {
  COMPOSER_BAR_COLORS,
  COMPOSER_BAR_FIXTURES,
} from "./__fixtures__/composerBar.fixtures";
import {
  COMPOSER_CHIP_PREFIX,
  COMPOSER_NOTICE_ACTION,
  COMPOSER_NOTICE_ID,
  describeComposerBar,
  toShellComposerBar,
} from "./describeComposerBar";

import type { ComposerBarDescription } from "./describeComposerBar";
import type { CapabilityCatalogue } from "@/lib/shell/catalogue/capabilityCatalogue";
import type {
  ComposerBarAppMessage,
  ComposerBarRequest,
} from "@/lib/shell/contract/composerBar";

/**
 * Document names are `set.<fixture>`, `<method>.<case>` or `app.<case>`;
 * `fixtures` names each fixture's `set` document, or null where the web
 * composer shows.
 */
type ComposerBarCatalogue = CapabilityCatalogue<
  ComposerBarRequest | ComposerBarAppMessage,
  { fixtures: Record<string, string | null> }
>;

type CatalogueDocument = ComposerBarCatalogue["documents"][number];

const DRAFT_ID = "chat-1";

/** The page's other calls, besides the bar itself. */
const calls = (): CatalogueDocument[] => [
  {
    name: "setText.draft",
    document: {
      method: COMPOSER_BAR_METHOD.setText,
      params: { text: "Summarise the attached report.", draftId: DRAFT_ID },
    },
  },
  {
    name: "setText.empty",
    document: {
      method: COMPOSER_BAR_METHOD.setText,
      params: { text: "", draftId: DRAFT_ID },
    },
  },
  // A quote put in before the draft, the caret after it.
  {
    name: "setText.caret",
    document: {
      method: COMPOSER_BAR_METHOD.setText,
      params: {
        text: "> The second quarter\n\nSummarise the attached report.",
        draftId: DRAFT_ID,
        selection: { start: 22, end: 22 },
      },
    },
  },
  { name: "focus", document: { method: COMPOSER_BAR_METHOD.focus } },
  { name: "hide", document: { method: COMPOSER_BAR_METHOD.hide } },
];

const event = (
  name: string,
  document: Extract<ComposerBarAppMessage, { event: string }>,
): CatalogueDocument => ({ name: `app.event.${name}`, document });

/** Results and events in every shape the page accepts from the app. */
const appMessages = (): CatalogueDocument[] => [
  {
    name: "app.set.set",
    document: { result: COMPOSER_BAR_METHOD.set, value: { set: true } },
  },
  {
    name: "app.set.unsupported",
    document: {
      result: COMPOSER_BAR_METHOD.set,
      value: { set: false, unsupported: ["chips[0].badge"] },
    },
  },
  {
    name: "app.setText.set",
    document: { result: COMPOSER_BAR_METHOD.setText, value: { set: true } },
  },
  {
    name: "app.setText.noBar",
    document: { result: COMPOSER_BAR_METHOD.setText, value: { set: false } },
  },
  {
    name: "app.focus.focused",
    document: { result: COMPOSER_BAR_METHOD.focus, value: { focused: true } },
  },
  {
    name: "app.focus.notFocused",
    document: { result: COMPOSER_BAR_METHOD.focus, value: { focused: false } },
  },
  event("text", {
    event: COMPOSER_BAR_EVENT.text,
    payload: {
      text: "Summarise the",
      draftId: DRAFT_ID,
      selection: { start: 13, end: 13 },
    },
  }),
  event("text-beforeDraft", {
    event: COMPOSER_BAR_EVENT.text,
    payload: { text: "Hello", selection: { start: 0, end: 5 } },
  }),
  event("send", {
    event: COMPOSER_BAR_EVENT.send,
    payload: { text: "Summarise the attached report.", draftId: DRAFT_ID },
  }),
  event("stop", { event: COMPOSER_BAR_EVENT.stop, payload: {} }),
  event("audio-on", { event: COMPOSER_BAR_EVENT.audio, payload: { on: true } }),
  event("audio-off", {
    event: COMPOSER_BAR_EVENT.audio,
    payload: { on: false },
  }),
  event("dictation-on", {
    event: COMPOSER_BAR_EVENT.dictation,
    payload: { on: true },
  }),
  event("chosen", {
    event: COMPOSER_BAR_EVENT.chosen,
    payload: {
      menu: COMPOSER_BAR_MENU.add,
      itemId: ADD_MENU_ID.uploadComputer,
    },
  }),
  event("toggled", {
    event: COMPOSER_BAR_EVENT.toggled,
    payload: {
      menu: COMPOSER_BAR_MENU.add,
      itemId: "tool:web_search",
      on: false,
    },
  }),
  event("chipRemoved", {
    event: COMPOSER_BAR_EVENT.chipRemoved,
    payload: { chipId: `${COMPOSER_CHIP_PREFIX.file}f-1` },
  }),
  event("chipAction", {
    event: COMPOSER_BAR_EVENT.chipAction,
    payload: { chipId: `${COMPOSER_CHIP_PREFIX.file}f-3` },
  }),
  event("noticeAction", {
    event: COMPOSER_BAR_EVENT.noticeAction,
    payload: {
      noticeId: COMPOSER_NOTICE_ID.queued,
      actionId: COMPOSER_NOTICE_ACTION.editQueued,
    },
  }),
  event("noticeDismissed", {
    event: COMPOSER_BAR_EVENT.noticeDismissed,
    payload: { noticeId: COMPOSER_NOTICE_ID.queued },
  }),
  event("height", {
    event: COMPOSER_BAR_EVENT.height,
    payload: { height: 58 },
  }),
];

/**
 * The bar the page can send in every state the fixtures cover, its other
 * calls, and the app's answers and events it accepts. Labels are in the
 * active locale.
 */
export function buildComposerBarCatalogue(): ComposerBarCatalogue {
  const documents: CatalogueDocument[] = [];
  const fixtures: Record<string, string | null> = {};

  const set = (name: string, bar: ComposerBarDescription) =>
    documents.push({
      name,
      document: {
        method: COMPOSER_BAR_METHOD.set,
        params: toShellComposerBar(bar, () => ({ png: CATALOGUE_ICON_PNG })),
      },
    });
  for (const [fixture, state] of Object.entries(COMPOSER_BAR_FIXTURES)) {
    const bar = describeComposerBar(state, COMPOSER_BAR_COLORS.light);
    fixtures[fixture] = bar ? `set.${fixture}` : null;
    if (bar) set(`set.${fixture}`, bar);
  }
  const dark = describeComposerBar(
    COMPOSER_BAR_FIXTURES.typed,
    COMPOSER_BAR_COLORS.dark,
  );
  if (dark) set("set.typed-dark", dark);
  documents.push(...calls(), ...appMessages());

  return {
    capability: COMPOSER_BAR_CAPABILITY,
    version: COMPOSER_BAR_VERSION,
    documents,
    index: { fixtures },
  };
}
