/* eslint-disable lingui/no-unlocalized-strings -- the contract's capability, method and event names */
import type { AppMessage, Request } from "./voiceActivity.v1.generated";

/**
 * `voiceActivity: 1`: its names here, its shapes typed from
 * `voiceActivity.v1.schema.json` next to this file (`pnpm shell:types`).
 * Normative is the schema; the catalogue tests check documents against it.
 */
export const VOICE_ACTIVITY_CAPABILITY = "voiceActivity";
export const VOICE_ACTIVITY_VERSION = 1;

export const VOICE_ACTIVITY_METHOD = {
  start: "voiceActivity.start",
  update: "voiceActivity.update",
  end: "voiceActivity.end",
} as const satisfies Record<string, Request["method"]>;

export const VOICE_ACTIVITY_EVENT = {
  mute: "voiceActivity.mute",
  unmute: "voiceActivity.unmute",
  end: "voiceActivity.end",
} as const satisfies Record<
  string,
  Extract<AppMessage, { event: string }>["event"]
>;

export type {
  Activity as VoiceActivity,
  Status as VoiceActivityStatus,
  StartResult as VoiceActivityStartResult,
  Request as VoiceActivityRequest,
  AppMessage as VoiceActivityAppMessage,
} from "./voiceActivity.v1.generated";
