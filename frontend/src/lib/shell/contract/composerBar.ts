/* eslint-disable lingui/no-unlocalized-strings -- the contract's capability, method and event names */
import type { AppMessage, Request } from "./composerBar.v1.generated";

/**
 * `composerBar: 1`: its names here, its shapes typed from
 * `composerBar.v1.schema.json` next to this file (`pnpm shell:types`).
 * Normative is the schema; the catalogue tests check documents against it.
 */
export const COMPOSER_BAR_CAPABILITY = "composerBar";
export const COMPOSER_BAR_VERSION = 1;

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

/** The menus of the bar, as `chosen` and `toggled` name them. */
export const COMPOSER_BAR_MENU = { add: "add" } as const;

export type {
  Add as ShellComposerAdd,
  Bar as ShellComposerBar,
  Button as ShellComposerButton,
  Chip as ShellComposerChip,
  ChipEvent,
  ChosenEvent as ComposerChosenEvent,
  Colors as ShellComposerColors,
  Field as ShellComposerField,
  FocusResult,
  HeightEvent,
  Notice as ShellComposerNotice,
  NoticeActionEvent,
  NoticeDismissedEvent,
  SetResult as ComposerSetResult,
  SetTextParams,
  SetTextResult,
  Selection as ComposerSelection,
  SendEvent,
  SwitchEvent,
  TextEvent,
  ToggledEvent as ComposerToggledEvent,
  Request as ComposerBarRequest,
  AppMessage as ComposerBarAppMessage,
} from "./composerBar.v1.generated";
