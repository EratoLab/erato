/* eslint-disable lingui/no-unlocalized-strings -- icon names, and ids the page reads back */
import { t } from "@lingui/core/macro";

import { audioTranscriptionTileStatus } from "@/components/ui/FileUpload/audioTranscriptionStatus";
import { addMenuTriggerLabel } from "@/lib/shell/menus/addMenuTexts";
import { describeAddMenu } from "@/lib/shell/menus/describeAddMenu";
import { toShellMenuItems } from "@/lib/shell/menus/menuEntry";
import { removeAttachmentLabel } from "@/utils/attachmentLabels";

import { composerControls } from "./composerControls";
import {
  audioModeButtonLabel,
  audioModeStatusText,
  cancelQueuedLabel,
  dictationButtonLabel,
  editQueuedLabel,
  heldHesitationText,
  queueButtonLabel,
  queuedMessagePreview,
  queuedMessageStatus,
  recordingButtonLabel,
  sendButtonLabel,
  stopButtonLabel,
} from "./composerTexts";

import type {
  ComposerCapturePhase,
  ComposerControl,
  ComposerControlsState,
} from "./composerControls";
import type {
  ComposerAudioStatus,
  ComposerQueueWait,
  ComposerSendLimit,
} from "./composerTexts";
import type {
  ComposerMode,
  ComposerNotice,
} from "@/components/ui/Chat/ComposerContext/types";
import type { AudioTranscriptionState } from "@/components/ui/FileUpload/audioTranscriptionStatus";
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

/** A staged file, with what its tile needs to draw a recording's status. */
export interface ComposerFileChip {
  id: string;
  filename: string;
  audio_transcription?: AudioTranscriptionState;
  /** The recorder still holds the recording, so its transcription can run again. */
  retryable?: boolean;
  retrying?: boolean;
  /** The composer is locked: the (x) is off unless it cancels a recording. */
  locked?: boolean;
}

export interface ComposerBarState extends ComposerControlsState {
  webOnly?: ComposerWebOnly;
  /** As the empty field shows it, a limit's message included. */
  placeholder: string;
  /** Why the draft cannot be sent as it is. */
  sendLimit?: ComposerSendLimit;
  /** The draft cannot be changed now (an upload, a recording, a compaction). */
  locked?: { reason?: string };
  canSend: boolean;
  audioMode?:
    | { on: false; disabled: boolean }
    | {
        on: true;
        /** Its microphone is not delivering audio yet. */
        starting: boolean;
        status: ComposerAudioStatus | { heldHesitation: string };
      };
  /** `disabled` as the web composer's button is in this phase. */
  recording?: { phase: ComposerCapturePhase; disabled: boolean };
  dictationDisabled: boolean;
  /** The "+" before the field; absent where the composer has none. */
  add?: {
    menu: AddMenuState;
    /** A file is being read in. */
    busy: boolean;
    disabled: boolean;
  };
  files: ComposerFileChip[];
  modes: ComposerMode[];
  notices: ComposerNotice[];
  queued?: {
    message: string;
    attachedFiles: readonly unknown[];
    waitsFor: ComposerQueueWait;
  };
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

// The schema's limits; past them the page keeps its web composer.
const LIMITS = {
  text: 1000,
  chips: 50,
  notices: 6,
  noticeActions: 2,
  count: 99,
};
/** A queued message shows as one short line. */
const PREVIEW_LENGTH = 120;

/** At most `max` code points, as JSON Schema counts them. */
const clamp = (text: string, max = LIMITS.text): string => {
  const points = Array.from(text);
  return points.length <= max ? text : `${points.slice(0, max - 1).join("")}…`;
};

const button = (
  control: ComposerControl,
  state: ComposerBarState,
): WithIcon<ShellComposerButton> => {
  const { audioMode, recording, microphone } = state;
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
    case "dictation":
      return {
        kind: "dictation",
        label: dictationButtonLabel(microphone),
        icon: { name: microphone === "capturing" ? "stop" : "dictation" },
        on: microphone !== "off",
        ...(microphone === "starting" || microphone === "finishing"
          ? { busy: true }
          : {}),
        ...(state.dictationDisabled || microphone === "finishing"
          ? { disabled: true }
          : {}),
      };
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

const fileChip = (file: ComposerFileChip): WithIcon<ShellComposerChip> => {
  const { id, filename, locked } = file;
  const transcription = audioTranscriptionTileStatus(file, {
    retryable: file.retryable ?? false,
    retrying: file.retrying ?? false,
    locked,
    cancelable: true,
  });
  const words = transcription?.transcript;
  const cancel = transcription?.cancel;
  const action = transcription?.action;
  return {
    id: `${COMPOSER_CHIP_PREFIX.file}${id}`,
    label: clamp(words?.excerpt ?? words?.placeholder ?? filename),
    ...(transcription?.metaLabel
      ? { detail: clamp(transcription.metaLabel) }
      : {}),
    icon: { name: "file" },
    ...(transcription?.tone ? { tone: transcription.tone } : {}),
    ...(transcription?.busy ? { busy: true as const } : {}),
    ...(action
      ? {
          action: {
            label: action.label,
            spokenLabel: clamp(action.name),
            ...(action.disabled ? { disabled: true as const } : {}),
          },
        }
      : {}),
    remove: {
      label: clamp(cancel?.name ?? removeAttachmentLabel(filename)),
      ...(locked && !cancel ? { disabled: true as const } : {}),
    },
  };
};

const modeChip = (mode: ComposerMode): WithIcon<ShellComposerChip> => ({
  id: `${COMPOSER_CHIP_PREFIX.mode}${mode.id}`,
  label: clamp(mode.label),
  ...(mode.icon === "lock" ? { icon: { name: "lock" as const } } : {}),
  remove: {
    label: clamp(mode.endLabel),
    ...(mode.locked ? { disabled: true as const } : {}),
  },
});

const notice = (entry: ComposerNotice): ShellComposerNotice => ({
  id: entry.id,
  tone: entry.tone,
  text: clamp(entry.text),
  ...(entry.progressLabel ? { progress: clamp(entry.progressLabel) } : {}),
  ...(entry.busy ? { busy: true } : {}),
  ...(entry.actions?.length
    ? {
        actions: entry.actions.map(({ id, label }) => ({
          id,
          label: clamp(label),
        })),
      }
    : {}),
  ...(entry.onDismiss ? { dismissLabel: t`Dismiss` } : {}),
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
      label: clamp(
        queuedMessagePreview(queued).split("\n")[0] ?? "",
        PREVIEW_LENGTH,
      ),
      spokenLabel: editQueuedLabel(),
    },
  ],
  dismissLabel: cancelQueuedLabel(),
});

/**
 * The composer as the app's bar draws it, or `null` while it is in a state
 * the bar does not cover; the page then shows its web composer. Texts are the
 * web composer's own, in the active locale; `colors` are the theme's, for
 * the appearance the page shows now.
 */
export function describeComposerBar(
  state: ComposerBarState,
  colors: ShellComposerColors,
): ComposerBarDescription | null {
  if (state.webOnly) return null;
  const notices = [
    ...state.notices.map(notice),
    ...(state.queued ? [queuedNotice(state.queued)] : []),
  ];
  const chips = [...state.files.map(fileChip), ...state.modes.map(modeChip)];
  if (
    notices.length > LIMITS.notices ||
    chips.length > LIMITS.chips ||
    notices.some((n) => (n.actions?.length ?? 0) > LIMITS.noticeActions)
  ) {
    return null;
  }
  const entries = state.add ? describeAddMenu(state.add.menu) : undefined;
  if (entries === null) return null;

  const { audioMode } = state;
  const status =
    audioMode?.on === true
      ? typeof audioMode.status === "string"
        ? audioModeStatusText(audioMode.status)
        : clamp(heldHesitationText(audioMode.status.heldHesitation))
      : undefined;
  const toolCount = Math.min(
    state.add?.menu.selectedFacetIds.length ?? 0,
    LIMITS.count,
  );

  return {
    field: {
      placeholder: clamp(state.placeholder),
      ...(state.sendLimit ? { error: true } : {}),
      ...(state.locked ? { locked: true } : {}),
      ...(state.locked?.reason
        ? { lockedReason: clamp(state.locked.reason) }
        : {}),
    },
    ...(status ? { status } : {}),
    ...(state.add && entries && entries.length > 0
      ? {
          add: {
            label: addMenuTriggerLabel(toolCount),
            icon: { name: "add" },
            entries,
            ...(toolCount > 0 ? { count: toolCount } : {}),
            ...(state.add.busy ? { busy: true } : {}),
            ...(state.add.disabled ? { disabled: true } : {}),
          },
        }
      : {}),
    ...(chips.length > 0 ? { chips } : {}),
    ...(notices.length > 0 ? { notices } : {}),
    buttons: composerControls(state).map((control) => button(control, state)),
    colors,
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
          add: (({ entries, ...trigger }) => ({
            ...drawn(trigger),
            items: toShellMenuItems(entries, drawIcon),
          }))(add),
        }
      : {}),
    ...(chips ? { chips: chips.map(drawn) } : {}),
    buttons: buttons.map(drawn),
  };
}
