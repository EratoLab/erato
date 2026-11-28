/* eslint-disable lingui/no-unlocalized-strings -- icon names, and ids the page reads back */
import { t } from "@lingui/core/macro";

import { addMenuTriggerLabel } from "@/lib/shell/menus/addMenuTexts";
import { describeAddMenu } from "@/lib/shell/menus/describeAddMenu";
import { toShellMenuItems } from "@/lib/shell/menus/menuEntry";

import { composerControls } from "./composerControls";
import {
  audioModeButtonLabel,
  audioModeStatusText,
  cancelQueuedLabel,
  dictationButtonLabel,
  heldHesitationText,
  queueButtonLabel,
  queuedMessagePreview,
  queuedMessageStatus,
  recordingButtonLabel,
  sendButtonLabel,
  stopButtonLabel,
} from "./composerTexts";

import type { ComposerCapturePhase, ComposerControl } from "./composerControls";
import type {
  ComposerAudioStatus,
  ComposerQueueWait,
  ComposerSendLimit,
} from "./composerTexts";
import type { ComposerMode } from "@/components/ui/Chat/ComposerContext/types";
import type {
  ShellComposerAdd,
  ShellComposerBar,
  ShellComposerButton,
  ShellComposerChip,
  ShellComposerColors,
  ShellComposerNotice,
} from "@/lib/shell/contract/composerBar";
import type { ShellMenuIcon } from "@/lib/shell/contract/systemMenus";
import type { AddMenuState } from "@/lib/shell/menus/describeAddMenu";
import type { MenuEntry, MenuIcon } from "@/lib/shell/menus/menuEntry";

/**
 * A state of the composer the bar does not draw. While one lasts the page
 * shows its web composer, whole, never half a bar.
 */
export type ComposerWebOnly =
  /** The "@" assistant picker is open. */
  | "mentionPicker"
  /** The "Choose audio mode" card shows. */
  | "audioModeChoice"
  /** The card that asks whether a mentioned assistant runs in the background. */
  | "runModeChoice"
  /** A sent message is being edited. */
  | "editingMessage"
  /** A kit draws the faces of the attachments or context chips. */
  | "kitChips"
  /** Context from the host application (an add-in's lane). */
  | "hostContext";

export interface ComposerFileChip {
  id: string;
  name: string;
  /** The size, a transcription's progress, what went wrong. */
  detail?: string;
  /** Uploading or transcribing. */
  busy?: boolean;
  failed?: boolean;
  /** Names its (x) where that does more than remove it (stops a transcription). */
  removeLabel?: string;
  /** Its (x) is off (the composer is locked). */
  locked?: boolean;
}

export interface ComposerBarNotice {
  id: string;
  tone: ShellComposerNotice["tone"];
  text: string;
  busy?: boolean;
  actions?: { id: string; label: string }[];
  dismissible?: boolean;
}

export interface ComposerBarState {
  webOnly?: ComposerWebOnly;
  /** As the empty field shows it, a limit's message included. */
  placeholder: string;
  /** Why the draft cannot be sent as it is. */
  sendLimit?: ComposerSendLimit;
  /** The draft cannot be changed now (an upload, a recording, a compaction). */
  locked?: { reason?: string };
  /** The send button would send. */
  canSend: boolean;
  replyPending: boolean;
  /** Text or files to send. */
  hasContent: boolean;
  /** The draft can be queued behind the reply that is coming. */
  canQueue: boolean;
  /** The server offers an audio mode. */
  audioMode?:
    | { on: false; disabled: boolean }
    | {
        on: true;
        /** Its microphone is not delivering audio yet. */
        starting: boolean;
        status: ComposerAudioStatus | { heldHesitation: string };
      };
  /** The server offers a transcript recording. */
  recording?: { phase: ComposerCapturePhase; disabled: boolean };
  /** The server offers dictation into the field. */
  dictation?: { phase: ComposerCapturePhase; disabled: boolean };
  /** The "+" before the field; absent where the composer has none. */
  add?: {
    menu: AddMenuState;
    /** A file is being read in. */
    busy: boolean;
    disabled: boolean;
    /** Tools switched on, where the "+" shows how many. */
    selectedToolCount: number;
  };
  files: ComposerFileChip[];
  modes: ComposerMode[];
  notices: ComposerBarNotice[];
  queued?: {
    message: string;
    attachedFiles: readonly unknown[];
    waitsFor: ComposerQueueWait;
  };
  colors: ShellComposerColors;
}

type WithIcon<T> = Omit<T, "icon"> & { icon?: MenuIcon };

/** The bar as data, with icons named; `toShellComposerBar` draws them. */
export interface ComposerBarDescription
  extends Omit<ShellComposerBar, "add" | "chips" | "buttons"> {
  add?: Omit<ShellComposerAdd, "icon" | "items"> & {
    icon: MenuIcon;
    entries: MenuEntry[];
  };
  chips?: WithIcon<ShellComposerChip>[];
  buttons: WithIcon<ShellComposerButton>[];
}

export const COMPOSER_CHIP_PREFIX = { file: "file:", mode: "mode:" } as const;

export const COMPOSER_NOTICE_ID = { queued: "queued" } as const;

export const COMPOSER_NOTICE_ACTION = { editQueued: "edit" } as const;

/** The file or mode a chip's id names. */
export function chipChoice(
  chipId: string,
): { file: string } | { mode: string } | null {
  if (chipId.startsWith(COMPOSER_CHIP_PREFIX.file)) {
    return { file: chipId.slice(COMPOSER_CHIP_PREFIX.file.length) };
  }
  if (chipId.startsWith(COMPOSER_CHIP_PREFIX.mode)) {
    return { mode: chipId.slice(COMPOSER_CHIP_PREFIX.mode.length) };
  }
  return null;
}

const button = (
  control: ComposerControl,
  state: ComposerBarState,
): WithIcon<ShellComposerButton> => {
  const { audioMode, recording, dictation } = state;
  switch (control) {
    case "audioWhileReply":
    case "audio": {
      if (audioMode?.on !== true) {
        return {
          kind: "audio",
          label: audioModeButtonLabel(false),
          icon: { name: "audioMode" },
          on: false,
          prominent: true,
          ...(audioMode?.disabled ? { disabled: true } : {}),
        };
      }
      return {
        kind: "audio",
        label: audioModeButtonLabel(true),
        icon: { name: "stop" },
        on: true,
        ...(audioMode.starting ? { busy: true } : {}),
      };
    }
    case "recording": {
      const phase = recording?.phase ?? "off";
      return {
        kind: "audio",
        label: recordingButtonLabel(phase),
        icon: { name: "stop" },
        on: true,
        ...(phase === "capturing" ? {} : { busy: true }),
        // Starting, it can still be stopped; finishing, nothing is left to stop.
        ...(phase === "finishing" || recording?.disabled
          ? { disabled: true }
          : {}),
      };
    }
    case "dictation": {
      const phase = dictation?.phase ?? "off";
      return {
        kind: "dictation",
        label: dictationButtonLabel(phase),
        icon: { name: phase === "capturing" ? "stop" : "dictation" },
        on: phase !== "off",
        ...(phase === "starting" || phase === "finishing"
          ? { busy: true }
          : {}),
        ...(dictation?.disabled || phase === "finishing"
          ? { disabled: true }
          : {}),
      };
    }
    case "queue":
      return {
        kind: "send",
        label: queueButtonLabel(),
        icon: { name: "send" },
      };
    case "stop":
      return { kind: "stop", label: stopButtonLabel(), icon: { name: "stop" } };
    case "send":
      return {
        kind: "send",
        label: sendButtonLabel(state.sendLimit),
        icon: { name: "send" },
        prominent: true,
        ...(state.canSend ? {} : { disabled: true }),
      };
  }
};

const fileChip = (file: ComposerFileChip): WithIcon<ShellComposerChip> => ({
  id: `${COMPOSER_CHIP_PREFIX.file}${file.id}`,
  label: file.name,
  ...(file.detail ? { detail: file.detail } : {}),
  icon: { name: "file" },
  ...(file.failed ? { tone: "error" as const } : {}),
  ...(file.busy ? { busy: true as const } : {}),
  remove: {
    label:
      file.removeLabel ??
      `${t({ id: "common.remove", message: "Remove" })} ${file.name}`,
    ...(file.locked ? { disabled: true as const } : {}),
  },
});

const modeChip = (mode: ComposerMode): WithIcon<ShellComposerChip> => ({
  id: `${COMPOSER_CHIP_PREFIX.mode}${mode.id}`,
  label: mode.label,
  ...(mode.icon === "lock" ? { icon: { name: "lock" as const } } : {}),
  remove: {
    label: mode.endLabel,
    ...(mode.locked ? { disabled: true as const } : {}),
  },
});

const notice = (entry: ComposerBarNotice): ShellComposerNotice => ({
  id: entry.id,
  tone: entry.tone,
  text: entry.text,
  ...(entry.busy ? { busy: true } : {}),
  ...(entry.actions?.length ? { actions: entry.actions } : {}),
  ...(entry.dismissible ? { dismissLabel: t`Dismiss` } : {}),
});

const queuedNotice = (
  queued: NonNullable<ComposerBarState["queued"]>,
): ShellComposerNotice => ({
  id: COMPOSER_NOTICE_ID.queued,
  tone: "info",
  text: queuedMessageStatus(queued.waitsFor),
  actions: [
    {
      id: COMPOSER_NOTICE_ACTION.editQueued,
      label: queuedMessagePreview(queued),
    },
  ],
  dismissLabel: cancelQueuedLabel(),
});

/** At most this many actions fit a notice's one line. */
const NOTICE_ACTIONS = 2;

/**
 * The composer as the app's bar draws it, or `null` while it is in a state
 * the bar does not cover; the page then shows its web composer. Texts are the
 * web composer's own, in the active locale.
 */
export function describeComposerBar(
  state: ComposerBarState,
): ComposerBarDescription | null {
  if (state.webOnly) return null;
  if (state.notices.some((n) => (n.actions?.length ?? 0) > NOTICE_ACTIONS)) {
    return null;
  }
  const entries = state.add ? describeAddMenu(state.add.menu) : undefined;
  if (entries === null) return null;

  const { audioMode } = state;
  const chips = [...state.files.map(fileChip), ...state.modes.map(modeChip)];
  const notices = [
    ...state.notices.map(notice),
    ...(state.queued ? [queuedNotice(state.queued)] : []),
  ];
  const status =
    audioMode?.on === true
      ? typeof audioMode.status === "string"
        ? audioModeStatusText(audioMode.status)
        : heldHesitationText(audioMode.status.heldHesitation)
      : undefined;

  return {
    field: {
      placeholder: state.placeholder,
      ...(state.sendLimit ? { error: true } : {}),
      ...(state.locked ? { locked: true } : {}),
      ...(state.locked?.reason ? { lockedReason: state.locked.reason } : {}),
    },
    ...(status ? { status } : {}),
    ...(state.add && entries
      ? {
          add: {
            label: addMenuTriggerLabel(state.add.selectedToolCount),
            icon: { name: "add" },
            entries,
            ...(state.add.selectedToolCount > 0
              ? { count: state.add.selectedToolCount }
              : {}),
            ...(state.add.busy ? { busy: true } : {}),
            ...(state.add.disabled ? { disabled: true } : {}),
          },
        }
      : {}),
    ...(chips.length > 0 ? { chips } : {}),
    ...(notices.length > 0 ? { notices } : {}),
    buttons: composerControls(state).map((control) => button(control, state)),
    colors: state.colors,
  };
}

/**
 * The wire's bar. An icon without a drawing is left out, so the app draws
 * its own for that button and a failed drawing costs the picture only.
 */
export function toShellComposerBar(
  bar: ComposerBarDescription,
  drawIcon: (icon: MenuIcon) => ShellMenuIcon | undefined,
): ShellComposerBar {
  const drawn = <T extends { icon?: MenuIcon }>({ icon, ...rest }: T) => {
    const png = icon ? drawIcon(icon) : undefined;
    return { ...rest, ...(png ? { icon: png } : {}) };
  };
  const { add, chips, buttons, ...rest } = bar;
  return {
    ...rest,
    ...(add
      ? {
          add: (({ entries, ...button }) => ({
            ...drawn(button),
            items: toShellMenuItems(entries, drawIcon),
          }))(add),
        }
      : {}),
    ...(chips ? { chips: chips.map(drawn) } : {}),
    buttons: buttons.map(drawn),
  };
}
