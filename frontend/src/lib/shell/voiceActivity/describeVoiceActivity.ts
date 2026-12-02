import {
  audioModeStatusText,
  audioMuteButtonLabel,
  endConversationLabel,
} from "@/lib/shell/composer/composerTexts";
import { shellText } from "@/lib/shell/text";

import type { ComposerAudioStatus } from "@/lib/shell/composer/composerTexts";
import type {
  VoiceActivity,
  VoiceActivityStatus,
} from "@/lib/shell/contract/voiceActivity";

/** A running spoken conversation, as the page knows it. */
export interface VoiceActivityState {
  /** Who the person talks to: the assistant's name the page shows. */
  name: string;
  /** The organisation's picture for the assistant: a square PNG, base64. */
  picture?: string;
  /** When the conversation started, `Date.now()`. */
  startedAt: number;
  status: ComposerAudioStatus;
  muted: boolean;
}

/** The schema's limits on the state word and on the other texts. */
const STATE_MAX = 40;
const TEXT_MAX = 100;

/** What changes while it runs: the composer's own word for the state. */
export function describeVoiceActivityStatus(
  status: ComposerAudioStatus,
  muted: boolean,
): VoiceActivityStatus {
  return { state: shellText(audioModeStatusText(status), STATE_MAX), muted };
}

/** The conversation as a host app shows it while it runs. */
export function describeVoiceActivity(
  state: VoiceActivityState,
): VoiceActivity {
  return {
    name: shellText(state.name, TEXT_MAX),
    ...(state.picture ? { picture: { png: state.picture } } : {}),
    startedAt: Math.max(1, Math.round(state.startedAt)),
    status: describeVoiceActivityStatus(state.status, state.muted),
    labels: {
      mute: shellText(audioMuteButtonLabel(false), TEXT_MAX),
      unmute: shellText(audioMuteButtonLabel(true), TEXT_MAX),
      end: shellText(endConversationLabel(), TEXT_MAX),
    },
  };
}
