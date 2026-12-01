/* eslint-disable lingui/no-unlocalized-strings -- fixture data standing in for what the page shows */
import { CATALOGUE_ICON_PNG } from "@/lib/shell/catalogue/catalogueIcon";
import { everyValue } from "@/utils/everyValue";

import type { VoiceActivityState } from "../describeVoiceActivity";

const base: VoiceActivityState = {
  name: "Assistant",
  startedAt: 1_796_049_861_000,
  status: "listening",
  muted: false,
};

const fixture = (
  more: Partial<VoiceActivityState> = {},
): VoiceActivityState => ({
  ...base,
  ...more,
});

/** Every state of a running conversation the app shows differently. */
export const VOICE_ACTIVITY_FIXTURES: Record<string, VoiceActivityState> = {
  listening: fixture(),
  // Nothing listens: a card waits for a tap, words wait in the composer.
  waiting: fixture({ status: "on" }),
  speaking: fixture({ status: "speaking" }),
  thinking: fixture({ status: "thinking" }),
  muted: fixture({ status: "muted", muted: true }),
  // Muted while the voice still speaks: the voice says what it says.
  mutedSpeaking: fixture({ status: "speaking", muted: true }),
  withPicture: fixture({
    name: "Acme Assistant",
    picture: CATALOGUE_ICON_PNG,
    startedAt: 1_796_050_000_000,
  }),
};

/** The state's own fields; each takes more than one value across the fixtures. */
export const VOICE_ACTIVITY_STATE_KEYS = everyValue<keyof VoiceActivityState>()(
  "name",
  "picture",
  "startedAt",
  "status",
  "muted",
);
