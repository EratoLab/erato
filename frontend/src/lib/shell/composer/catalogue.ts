/* eslint-disable lingui/no-unlocalized-strings -- document names and sample ids of the catalogue */
import {
  documentName,
  eventDocument,
  fixtureDocuments,
  requestDocuments,
  setResultDocuments,
} from "@/lib/shell/catalogue/catalogueDocuments";
import {
  COMPOSER_BAR_CAPABILITY,
  COMPOSER_BAR_EVENT,
  COMPOSER_BAR_MENU,
  COMPOSER_BAR_METHOD,
  COMPOSER_BAR_VERSION,
} from "@/lib/shell/contract/composerBar";
import { ADD_MENU_ID } from "@/lib/shell/menus/describeAddMenu";

import { COMPOSER_BAR_FIXTURES } from "./__fixtures__/composerBar.fixtures";
import {
  COMPOSER_CHIP_PREFIX,
  COMPOSER_NOTICE_ACTION,
  COMPOSER_NOTICE_ID,
  describeComposerBar,
} from "./describeComposerBar";

import type { CapabilityCatalogue } from "@/lib/shell/catalogue/capabilityCatalogue";
import type {
  ComposerBarAppMessage,
  ComposerBarRequest,
} from "@/lib/shell/contract/composerBar";

/**
 * Documents are named by `documentName`; `fixtures` names each fixture's
 * `set` document, or null where the web composer shows.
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
    name: documentName.request(COMPOSER_BAR_METHOD.setText, "draft"),
    document: {
      method: COMPOSER_BAR_METHOD.setText,
      params: { text: "Summarise the attached report.", draftId: DRAFT_ID },
    },
  },
  {
    name: documentName.request(COMPOSER_BAR_METHOD.setText, "empty"),
    document: {
      method: COMPOSER_BAR_METHOD.setText,
      params: { text: "", draftId: DRAFT_ID },
    },
  },
  // A quote put in before the draft, the caret after it.
  {
    name: documentName.request(COMPOSER_BAR_METHOD.setText, "caret"),
    document: {
      method: COMPOSER_BAR_METHOD.setText,
      params: {
        text: "> The second quarter\n\nSummarise the attached report.",
        draftId: DRAFT_ID,
        selection: { start: 22, end: 22 },
      },
    },
  },
  // A picked assistant's `@Name`, marked.
  {
    name: documentName.request(COMPOSER_BAR_METHOD.setText, "highlights"),
    document: {
      method: COMPOSER_BAR_METHOD.setText,
      params: {
        text: "Ask @Research Helper for sources",
        draftId: DRAFT_ID,
        selection: { start: 21, end: 21 },
        highlights: [{ start: 4, end: 20 }],
      },
    },
  },
  {
    name: documentName.request(COMPOSER_BAR_METHOD.setHighlights, "two"),
    document: {
      method: COMPOSER_BAR_METHOD.setHighlights,
      params: {
        text: "@Research Helper and @Contract Review, compare",
        draftId: DRAFT_ID,
        highlights: [
          { start: 0, end: 16 },
          { start: 21, end: 37 },
        ],
      },
    },
  },
  {
    name: documentName.request(COMPOSER_BAR_METHOD.setHighlights, "none"),
    document: {
      method: COMPOSER_BAR_METHOD.setHighlights,
      params: { text: "@Research Helpe", draftId: DRAFT_ID, highlights: [] },
    },
  },
  ...requestDocuments(COMPOSER_BAR_METHOD.focus, COMPOSER_BAR_METHOD.hide),
  // The microphone's level for the bar's wave, from silence to its loudest.
  ...Object.entries({ silent: 0, speaking: 0.42, loudest: 1 }).map(
    ([kase, level]) => ({
      name: documentName.request(COMPOSER_BAR_METHOD.level, kase),
      document: { method: COMPOSER_BAR_METHOD.level, params: { level } },
    }),
  ),
];

/** Results and events in every shape the page accepts from the app. */
const appMessages = (): CatalogueDocument[] => [
  ...setResultDocuments(COMPOSER_BAR_METHOD.set, "chips[0].badge"),
  {
    name: documentName.result(COMPOSER_BAR_METHOD.setText, "set"),
    document: { result: COMPOSER_BAR_METHOD.setText, value: { set: true } },
  },
  {
    name: documentName.result(COMPOSER_BAR_METHOD.setText, "noBar"),
    document: { result: COMPOSER_BAR_METHOD.setText, value: { set: false } },
  },
  {
    name: documentName.result(COMPOSER_BAR_METHOD.setHighlights, "set"),
    document: {
      result: COMPOSER_BAR_METHOD.setHighlights,
      value: { set: true },
    },
  },
  {
    name: documentName.result(COMPOSER_BAR_METHOD.setHighlights, "stale"),
    document: {
      result: COMPOSER_BAR_METHOD.setHighlights,
      value: { set: false },
    },
  },
  {
    name: documentName.result(COMPOSER_BAR_METHOD.focus, "focused"),
    document: { result: COMPOSER_BAR_METHOD.focus, value: { focused: true } },
  },
  {
    name: documentName.result(COMPOSER_BAR_METHOD.focus, "notFocused"),
    document: { result: COMPOSER_BAR_METHOD.focus, value: { focused: false } },
  },
  eventDocument({
    event: COMPOSER_BAR_EVENT.text,
    payload: {
      text: "Summarise the",
      draftId: DRAFT_ID,
      selection: { start: 13, end: 13 },
    },
  }),
  eventDocument(
    {
      event: COMPOSER_BAR_EVENT.text,
      payload: { text: "Hello", selection: { start: 0, end: 5 } },
    },
    "beforeDraft",
  ),
  eventDocument({
    event: COMPOSER_BAR_EVENT.send,
    payload: { text: "Summarise the attached report.", draftId: DRAFT_ID },
  }),
  eventDocument({ event: COMPOSER_BAR_EVENT.stop, payload: {} }),
  eventDocument(
    { event: COMPOSER_BAR_EVENT.audio, payload: { on: true } },
    "on",
  ),
  eventDocument(
    { event: COMPOSER_BAR_EVENT.audio, payload: { on: false } },
    "off",
  ),
  eventDocument(
    { event: COMPOSER_BAR_EVENT.dictation, payload: { on: true } },
    "on",
  ),
  eventDocument(
    { event: COMPOSER_BAR_EVENT.mute, payload: { on: true } },
    "on",
  ),
  eventDocument(
    { event: COMPOSER_BAR_EVENT.mute, payload: { on: false } },
    "off",
  ),
  eventDocument({
    event: COMPOSER_BAR_EVENT.chosen,
    payload: {
      menu: COMPOSER_BAR_MENU.add,
      itemId: ADD_MENU_ID.uploadComputer,
    },
  }),
  eventDocument(
    {
      event: COMPOSER_BAR_EVENT.chosen,
      payload: { menu: COMPOSER_BAR_MENU.audio, itemId: "transcript" },
    },
    "audio",
  ),
  eventDocument({
    event: COMPOSER_BAR_EVENT.toggled,
    payload: {
      menu: COMPOSER_BAR_MENU.add,
      itemId: "tool:web_search",
      on: false,
    },
  }),
  eventDocument({
    event: COMPOSER_BAR_EVENT.chipRemoved,
    payload: { chipId: `${COMPOSER_CHIP_PREFIX.file}f-1` },
  }),
  eventDocument({
    event: COMPOSER_BAR_EVENT.chipAction,
    payload: { chipId: `${COMPOSER_CHIP_PREFIX.file}f-3` },
  }),
  eventDocument({
    event: COMPOSER_BAR_EVENT.noticeAction,
    payload: {
      noticeId: COMPOSER_NOTICE_ID.queued,
      actionId: COMPOSER_NOTICE_ACTION.editQueued,
    },
  }),
  eventDocument({
    event: COMPOSER_BAR_EVENT.noticeDismissed,
    payload: { noticeId: COMPOSER_NOTICE_ID.queued },
  }),
  eventDocument({ event: COMPOSER_BAR_EVENT.height, payload: { height: 58 } }),
  eventDocument({
    event: COMPOSER_BAR_EVENT.keyboard,
    payload: { overlap: 335, duration: 0.25 },
  }),
];

/**
 * The bar the page can send in every state the fixtures cover, its other
 * calls, and the app's answers and events it accepts. Labels are in the
 * active locale.
 */
export function buildCatalogue(): ComposerBarCatalogue {
  const { documents, fixtures } = fixtureDocuments({
    method: COMPOSER_BAR_METHOD.set,
    fixtures: COMPOSER_BAR_FIXTURES,
    describe: describeComposerBar,
    undrawn: "files",
  });
  return {
    capability: COMPOSER_BAR_CAPABILITY,
    version: COMPOSER_BAR_VERSION,
    documents: [...documents, ...calls(), ...appMessages()],
    index: { fixtures },
  };
}
