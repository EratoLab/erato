/* eslint-disable lingui/no-unlocalized-strings -- the contract's capability, method and event names */
import { requestShell } from "./shellRequest";

import type {
  AppMessage,
  ChosenEvent,
  Request,
} from "./composerBar.v1.generated";

/**
 * `composerBar`: its names here, its shapes typed from
 * `composerBar.v1.schema.json` next to this file (`pnpm shell:types`).
 * Normative is the schema; the catalogue tests check documents against it.
 * Version 2 only adds (the conversation's mute), marked "from version 2"
 * there; the page checks it with its own constant below.
 */
export const COMPOSER_BAR_CAPABILITY = "composerBar";
/**
 * The lowest version the page draws with, and the schema's and catalogue's
 * (`composerBar.v1`): it stays 1 while later versions only add.
 */
export const COMPOSER_BAR_VERSION = 1;
/** From this version the app draws the conversation's mute button. */
export const COMPOSER_BAR_MUTE_VERSION = 2;

export const COMPOSER_BAR_METHOD = {
  set: "composerBar.set",
  setText: "composerBar.setText",
  focus: "composerBar.focus",
  hide: "composerBar.hide",
} as const satisfies Record<string, Request["method"]>;

export const COMPOSER_BAR_EVENT = {
  text: "composerBar.text",
  send: "composerBar.send",
  stop: "composerBar.stop",
  audio: "composerBar.audio",
  dictation: "composerBar.dictation",
  mute: "composerBar.mute",
  chosen: "composerBar.chosen",
  toggled: "composerBar.toggled",
  chipRemoved: "composerBar.chipRemoved",
  chipAction: "composerBar.chipAction",
  noticeAction: "composerBar.noticeAction",
  noticeDismissed: "composerBar.noticeDismissed",
  height: "composerBar.height",
} as const satisfies Record<
  string,
  Extract<AppMessage, { event: string }>["event"]
>;

/** The bar's calls, each method's parameters typed by the contract. */
export const requestComposerBar = requestShell<Request>();

/** The menus of the bar, as `chosen` and `toggled` name them. */
export const COMPOSER_BAR_MENU = { add: "add" } as const satisfies Record<
  string,
  ChosenEvent["menu"]
>;

export type {
  Bar as ShellComposerBar,
  Button as ShellComposerButton,
  Chip as ShellComposerChip,
  Colors as ShellComposerColors,
  Notice as ShellComposerNotice,
  Selection as ComposerSelection,
  Request as ComposerBarRequest,
  AppMessage as ComposerBarAppMessage,
} from "./composerBar.v1.generated";
export type { Box as ShellComposerSlot } from "./shapes.v1.generated";
