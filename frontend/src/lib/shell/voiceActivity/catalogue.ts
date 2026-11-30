/* eslint-disable lingui/no-unlocalized-strings -- document names and a JSON path */
import {
  documentName,
  eventDocument,
  requestDocuments,
} from "@/lib/shell/catalogue/catalogueDocuments";
import {
  VOICE_ACTIVITY_CAPABILITY,
  VOICE_ACTIVITY_EVENT,
  VOICE_ACTIVITY_METHOD,
  VOICE_ACTIVITY_VERSION,
} from "@/lib/shell/contract/voiceActivity";

import { VOICE_ACTIVITY_FIXTURES } from "./__fixtures__/voiceActivity.fixtures";
import {
  describeVoiceActivity,
  describeVoiceActivityStatus,
} from "./describeVoiceActivity";

import type { CapabilityCatalogue } from "@/lib/shell/catalogue/capabilityCatalogue";
import type {
  VoiceActivityAppMessage,
  VoiceActivityRequest,
} from "@/lib/shell/contract/voiceActivity";

/** Documents are named by `documentName`; `fixtures` names each fixture's `start`. */
type VoiceActivityCatalogue = CapabilityCatalogue<
  VoiceActivityRequest | VoiceActivityAppMessage,
  { fixtures: Record<string, string> }
>;

const { start, update } = VOICE_ACTIVITY_METHOD;
const UNSUPPORTED_PATH = "picture";

/**
 * The conversation the page can describe in every state the fixtures cover,
 * the changes it tells while it runs, its end, and the app's answers and
 * events it accepts. Texts are as the fixtures and the page's catalogs hold
 * them.
 */
export function buildCatalogue(): VoiceActivityCatalogue {
  const fixtures: Record<string, string> = {};
  const starts = Object.entries(VOICE_ACTIVITY_FIXTURES).map(
    ([fixture, state]) => {
      const name = documentName.request(start, fixture);
      fixtures[fixture] = name;
      return {
        name,
        document: { method: start, params: describeVoiceActivity(state) },
      };
    },
  );
  const updates = (
    [
      ["speaking", "speaking", false],
      ["muted", "muted", true],
    ] as const
  ).map(([kase, status, muted]) => ({
    name: documentName.request(update, kase),
    document: {
      method: update,
      params: describeVoiceActivityStatus(status, muted),
    },
  }));
  return {
    capability: VOICE_ACTIVITY_CAPABILITY,
    version: VOICE_ACTIVITY_VERSION,
    documents: [
      ...starts,
      ...updates,
      ...requestDocuments(VOICE_ACTIVITY_METHOD.end),
      {
        name: documentName.result(start, "started"),
        document: { result: start, value: { started: true } },
      },
      {
        name: documentName.result(start, "notStarted"),
        document: { result: start, value: { started: false } },
      },
      {
        name: documentName.result(start, "unsupported"),
        document: {
          result: start,
          value: { started: false, unsupported: [UNSUPPORTED_PATH] },
        },
      },
      ...Object.values(VOICE_ACTIVITY_EVENT).map((event) =>
        eventDocument({ event, payload: {} }),
      ),
    ],
    index: { fixtures },
  };
}
