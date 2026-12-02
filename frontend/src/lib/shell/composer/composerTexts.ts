import { plural, t } from "@lingui/core/macro";

import type { ComposerCapturePhase } from "./composerControls";

/** What stands in the way of a send, as the send button names it. */
export type ComposerSendLimit = "tokens" | "size" | "count";

export const sendButtonLabel = (limit?: ComposerSendLimit): string =>
  limit === "tokens"
    ? t`Cannot send: Token limit exceeded`
    : limit === "size"
      ? t({
          id: "chat.input.sendLimit.sizeButton",
          message: "Cannot send: File size limit exceeded",
        })
      : limit === "count"
        ? t({
            id: "chat.input.sendLimit.countButton",
            message: "Cannot send: File count limit exceeded",
          })
        : t`Send message`;

export const queueButtonLabel = (): string => t`Queue message`;

export const stopButtonLabel = (): string => t`Stop`;

export const dictationButtonLabel = (phase: ComposerCapturePhase): string =>
  phase === "capturing"
    ? t`Stop dictation`
    : phase === "starting"
      ? t`Starting dictation`
      : phase === "finishing"
        ? t`Finishing dictation`
        : t`Start dictation`;

export const recordingButtonLabel = (phase: ComposerCapturePhase): string =>
  phase === "capturing"
    ? t`Stop audio transcript recording`
    : phase === "starting"
      ? t`Starting audio transcript recording`
      : t`Finishing audio transcript`;

export const audioModeButtonLabel = (on: boolean): string =>
  on ? t`Stop audio mode` : t`Start audio mode`;

/** The audio modes a person chooses between where both are on. */
export type AudioModeChoice = "conversation" | "transcript";

export const AUDIO_MODE_CHOICES: readonly AudioModeChoice[] = [
  "conversation",
  "transcript",
];

export const isAudioModeChoice = (id: string): id is AudioModeChoice =>
  (AUDIO_MODE_CHOICES as readonly string[]).includes(id);

/** The choice's title, on the web composer's card and the app's menu. */
export const audioModeChoiceTitle = (): string => t`Choose audio mode`;

export const audioModeChoiceLabel = (mode: AudioModeChoice): string =>
  mode === "conversation" ? t`Conversational` : t`Transcript`;

/** What a mode does, under its name in the app's menu: the card's explanation, split. */
export const audioModeChoiceSubtitle = (mode: AudioModeChoice): string =>
  mode === "conversation"
    ? t({
        id: "chat.audio.mode.choice.conversation",
        message: "Auto-send after a pause",
      })
    : t({
        id: "chat.audio.mode.choice.transcript",
        message: "Manual audio attachment",
      });

/** What audio mode is doing, where the field was. */
export type ComposerAudioStatus =
  | "speaking"
  | "listening"
  | "thinking"
  | "muted"
  | "on";

export const audioModeStatusText = (status: ComposerAudioStatus): string =>
  status === "speaking"
    ? t({ id: "chat.audio.mode.speaking", message: "Speaking" })
    : status === "listening"
      ? t`Listening`
      : status === "thinking"
        ? t`Thinking`
        : status === "muted"
          ? t({ id: "chat.audio.mode.muted", message: "Muted" })
          : t`Audio mode is on`;

/** The conversation's mute: the microphone off while it goes on. */
export const audioMuteButtonLabel = (muted: boolean): string =>
  muted
    ? t({ id: "chat.audio.mode.unmute", message: "Unmute" })
    : t({ id: "chat.audio.mode.mute", message: "Mute" });

export const endConversationLabel = (): string =>
  t({ id: "chat.audio.mode.end", message: "End conversation" });

/** A hesitation heard and held back while audio mode still listens. */
export const heldHesitationText = (heldHesitation: string): string =>
  t({
    id: "chat.audio.hesitation_held",
    message: `“${heldHesitation}” · Still listening`,
  });

/** What the queued message waits for before it sends. */
export type ComposerQueueWait = "reply" | "decision" | "tasks";

export const queuedMessageStatus = (waitsFor: ComposerQueueWait): string =>
  waitsFor === "tasks"
    ? t`Queued — sends when the waiting tasks finish`
    : waitsFor === "decision"
      ? t`Queued — sends after you respond to the confirmation`
      : t`Queued — sends when response finishes`;

/** The queued message as its line shows it: its text, or its files. */
export const queuedMessagePreview = (queued: {
  message: string;
  attachedFiles: readonly unknown[];
}): string =>
  queued.message.trim() ||
  plural(queued.attachedFiles.length, {
    one: "# attachment ready to send",
    other: "# attachments ready to send",
  });

export const editQueuedLabel = (): string => t`Edit queued message`;

export const cancelQueuedLabel = (): string => t`Cancel queued message`;
