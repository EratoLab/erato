/* eslint-disable lingui/no-unlocalized-strings -- icon names, and ids the page reads back */
import { audioTranscriptionTileStatus } from "@/components/ui/FileUpload/audioTranscriptionStatus";
import { composerContextIconName } from "@/lib/shell/icons/composerIcons";
import { addMenuTriggerLabel } from "@/lib/shell/menus/addMenuTexts";
import { describeAddMenu } from "@/lib/shell/menus/describeAddMenu";
import { menuItems } from "@/lib/shell/menus/menuEntry";
import { shellText } from "@/lib/shell/text";
import { removeAttachmentLabel } from "@/utils/attachmentLabels";
import { mentionToken } from "@/utils/chat/assistantMentions";
import { dismissLabel } from "@/utils/dismissLabel";

import { composerControls, selectedToolCount } from "./composerControls";
import {
  AUDIO_MODE_CHOICES,
  audioModeButtonLabel,
  audioModeChoiceLabel,
  audioModeChoiceSubtitle,
  audioModeChoiceTitle,
  audioModeStatusText,
  audioMuteButtonLabel,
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
  ShellComposerBar,
  ShellComposerButton,
  ShellComposerButtonMenu,
  ShellComposerChip,
  ShellComposerColors,
  ShellComposerNotice,
  ShellComposerSlot,
} from "@/lib/shell/contract/composerBar";
import type { Named } from "@/lib/shell/icons/namedIcons";
import type { AddMenuState } from "@/lib/shell/menus/describeAddMenu";

/**
 * A state of the composer the bar does not draw. While one lasts the page
 * shows its web composer, whole, never half a bar.
 */
export type ComposerWebOnly =
  /** The "Choose audio mode" card shows. */
  | "audioModeChoice"
  /** The card that asks whether a mentioned assistant runs in the background. */
  | "runModeChoice"
  /** A sent message is being edited. */
  | "editingMessage"
  /** A kit draws the faces of the attachments or context chips. */
  | "kitChips"
  /** Context from the host application (an add-in's lane). */
  | "hostContext"
  /**
   * One of the composer's dialogs is open: on a phone it rises from the
   * foot, where the bar would cover it.
   */
  | "dialog"
  /**
   * An error offers its report to copy, which only a tap on the page can
   * put on the clipboard.
   */
  | "errorReport";

/** A staged file, with what its tile needs to draw a recording's status. */
export interface ComposerFileChip {
  id: string;
  filename: string;
  /** Its type's icon, as the theme maps it (`getFileTypeIcon`). */
  iconId: string;
  audio_transcription?: AudioTranscriptionState;
  /** The recorder still holds the recording, so its transcription can run again. */
  retryable?: boolean;
  retrying?: boolean;
  /** The composer is locked: the (x) is off unless it cancels a recording. */
  locked?: boolean;
}

export interface ComposerBarState extends ComposerControlsState {
  webOnly?: ComposerWebOnly;
  /** The app draws a mute button (`composerBar` 2). */
  muteDrawn?: boolean;
  /** As the empty field shows it, a limit's message included. */
  placeholder: string;
  /** Why the draft cannot be sent as it is. */
  sendLimit?: ComposerSendLimit;
  /** The draft cannot be changed now (an upload, a recording, a compaction). */
  locked?: { reason?: string };
  canSend: boolean;
  audioMode?:
    | {
        on: false;
        disabled: boolean;
        /**
         * Both modes are on and the app's bar opens a menu from its audio
         * button (`composerBar` 3): a tap asks which mode first, as the web
         * composer's card does.
         */
        choice?: boolean;
      }
    | {
        on: true;
        /** Its microphone is off while it goes on. */
        muted: boolean;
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
  /**
   * The assistants the draft hands to, as picked from the "@" list: the bar's
   * field draws plain text, so the chips say which `@Name` counts.
   */
  mentions: { id: string; name: string }[];
  modes: ComposerMode[];
  notices: ComposerNotice[];
  queued?: {
    message: string;
    attachedFiles: readonly unknown[];
    waitsFor: ComposerQueueWait;
  };
  /** The theme's, for the appearance the page shows now. */
  colors: ShellComposerColors;
  /** Where the page's own composer is, which the bar takes. */
  slot?: ShellComposerSlot;
}

export const COMPOSER_CHIP_PREFIX = {
  file: "file:",
  mention: "mention:",
  mode: "mode:",
} as const;

export const COMPOSER_NOTICE_ID = { queued: "queued" } as const;

export const COMPOSER_NOTICE_ACTION = { editQueued: "edit" } as const;

/** The file, mentioned assistant or mode a chip's id names. */
export function chipChoice(
  chipId: string,
): { file: string } | { mention: string } | { mode: string } | null {
  if (chipId.startsWith(COMPOSER_CHIP_PREFIX.file)) {
    return { file: chipId.slice(COMPOSER_CHIP_PREFIX.file.length) };
  }
  if (chipId.startsWith(COMPOSER_CHIP_PREFIX.mention)) {
    return { mention: chipId.slice(COMPOSER_CHIP_PREFIX.mention.length) };
  }
  if (chipId.startsWith(COMPOSER_CHIP_PREFIX.mode)) {
    return { mode: chipId.slice(COMPOSER_CHIP_PREFIX.mode.length) };
  }
  return null;
}

// The schema's limits; past them the page keeps its web composer.
const LIMITS = {
  chips: 50,
  notices: 6,
  noticeActions: 2,
  count: 99,
};
/** A queued message shows as one short line. */
const PREVIEW_LENGTH = 120;

/** The audio button's menu: which mode, as the web composer's card asks. */
const audioModeMenu = (): Named<ShellComposerButtonMenu> => ({
  title: audioModeChoiceTitle(),
  items: menuItems(
    AUDIO_MODE_CHOICES.map((mode) => ({
      id: mode,
      label: audioModeChoiceLabel(mode),
      subtitle: audioModeChoiceSubtitle(mode),
    })),
  ),
});

const button = (
  control: ComposerControl,
  state: ComposerBarState,
): Named<ShellComposerButton> => {
  const { audioMode, recording, microphone } = state;
  switch (control) {
    case "mute":
      return {
        kind: "mute",
        label: audioMuteButtonLabel(false),
        icon: { name: "mute" },
        on: audioMode?.on === true && audioMode.muted,
      };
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
          ...(audioMode?.choice ? { menu: audioModeMenu() } : {}),
        };
      }
      // The ×, so it is not taken for the square that stops an answer.
      return {
        kind: "audio",
        label: audioModeButtonLabel(true),
        icon: { name: "end" },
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

const fileChip = (file: ComposerFileChip): Named<ShellComposerChip> => {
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
    label: shellText(words?.excerpt ?? words?.placeholder ?? filename),
    ...(transcription?.metaLabel
      ? { detail: shellText(transcription.metaLabel) }
      : {}),
    icon: { iconId: file.iconId, fallback: "file" },
    ...(transcription?.tone ? { tone: transcription.tone } : {}),
    ...(transcription?.busy ? { busy: true as const } : {}),
    ...(action
      ? {
          action: {
            label: action.label,
            spokenLabel: shellText(action.name),
            ...(action.disabled ? { disabled: true as const } : {}),
          },
        }
      : {}),
    remove: {
      label: shellText(cancel?.name ?? removeAttachmentLabel(filename)),
      ...(locked && !cancel ? { disabled: true as const } : {}),
    },
  };
};

const mentionChip = (
  mention: { id: string; name: string },
  locked: boolean,
): Named<ShellComposerChip> => ({
  id: `${COMPOSER_CHIP_PREFIX.mention}${mention.id}`,
  label: shellText(mention.name),
  icon: { name: "mention" },
  remove: {
    label: shellText(removeAttachmentLabel(mentionToken(mention.name))),
    ...(locked ? { disabled: true as const } : {}),
  },
});

const modeChip = (mode: ComposerMode): Named<ShellComposerChip> => ({
  id: `${COMPOSER_CHIP_PREFIX.mode}${mode.id}`,
  label: shellText(mode.label),
  icon: { name: composerContextIconName(mode.icon) },
  remove: {
    label: shellText(mode.endLabel),
    ...(mode.locked ? { disabled: true as const } : {}),
  },
});

const notice = (entry: ComposerNotice): ShellComposerNotice => ({
  id: entry.id,
  tone: entry.tone,
  text: shellText(entry.text),
  ...(entry.progressLabel ? { progress: shellText(entry.progressLabel) } : {}),
  ...(entry.busy ? { busy: true } : {}),
  ...(entry.actions?.length
    ? {
        actions: entry.actions.map(({ id, label }) => ({
          id,
          label: shellText(label),
        })),
      }
    : {}),
  ...(entry.onDismiss ? { dismissLabel: dismissLabel() } : {}),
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
      label: shellText(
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
 * web composer's own, in the active locale.
 */
export function describeComposerBar(
  state: ComposerBarState,
): Named<ShellComposerBar> | null {
  if (state.webOnly) return null;
  // A bar without the mute (composerBar 1) leaves a conversation to the
  // page's composer, which has it: neither offers a button the other does not.
  if (state.audioMode?.on === true && state.muteDrawn !== true) return null;
  const notices = [
    ...state.notices.map(notice),
    ...(state.queued ? [queuedNotice(state.queued)] : []),
  ];
  const chips = [
    ...state.mentions.map((mention) =>
      mentionChip(mention, state.locked !== undefined),
    ),
    ...state.files.map(fileChip),
    ...state.modes.map(modeChip),
  ];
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
        : shellText(heldHesitationText(audioMode.status.heldHesitation))
      : undefined;
  const toolCount = state.add
    ? Math.min(selectedToolCount(state.add.menu), LIMITS.count)
    : 0;

  return {
    field: {
      placeholder: shellText(state.placeholder),
      ...(state.sendLimit ? { error: true } : {}),
      ...(state.locked ? { locked: true } : {}),
      ...(state.locked?.reason
        ? { lockedReason: shellText(state.locked.reason) }
        : {}),
    },
    ...(status ? { status } : {}),
    ...(state.add && entries && entries.length > 0
      ? {
          add: {
            label: addMenuTriggerLabel(toolCount),
            icon: { name: "add" },
            items: menuItems(entries),
            ...(toolCount > 0 ? { count: toolCount } : {}),
            ...(state.add.busy ? { busy: true } : {}),
            ...(state.add.disabled ? { disabled: true } : {}),
          },
        }
      : {}),
    ...(chips.length > 0 ? { chips } : {}),
    ...(notices.length > 0 ? { notices } : {}),
    buttons: composerControls(state).map((control) => button(control, state)),
    colors: state.colors,
    ...(state.slot ? { slot: state.slot } : {}),
  };
}
