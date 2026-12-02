import { describe, expect, it } from "vitest";

import { VOICE_ACTIVITY_METHOD } from "@/lib/shell/contract/voiceActivity";
import schema from "@/lib/shell/contract/voiceActivity.v1.schema.json";
import { describeCatalogue, expectFixturesVary } from "@/test/shellCatalogue";

import {
  VOICE_ACTIVITY_FIXTURES,
  VOICE_ACTIVITY_STATE_KEYS,
} from "./__fixtures__/voiceActivity.fixtures";
import { buildCatalogue } from "./catalogue";

import type { VoiceActivity } from "@/lib/shell/contract/voiceActivity";

const catalogue = buildCatalogue();
const { fixtures } = catalogue.index;

const activityOf = (fixture: string): VoiceActivity | undefined => {
  const found = catalogue.documents.find(
    (entry) => entry.name === fixtures[fixture],
  );
  const document = found?.document as
    | { method?: string; params?: VoiceActivity }
    | undefined;
  return document?.method === VOICE_ACTIVITY_METHOD.start
    ? document.params
    : undefined;
};

describeCatalogue(catalogue, schema);

describe("the voiceActivity catalogue's rows", () => {
  expectFixturesVary(VOICE_ACTIVITY_FIXTURES, VOICE_ACTIVITY_STATE_KEYS);

  it("words each state as the composer does", () => {
    expect(activityOf("listening")?.status).toEqual({
      state: "Listening",
      muted: false,
    });
    expect(activityOf("waiting")?.status.state).toBe("Audio mode is on");
    expect(activityOf("speaking")?.status.state).toBe("Speaking");
    expect(activityOf("thinking")?.status.state).toBe("Thinking");
    expect(activityOf("muted")?.status).toEqual({
      state: "Muted",
      muted: true,
    });
    expect(activityOf("mutedSpeaking")?.status).toEqual({
      state: "Speaking",
      muted: true,
    });
  });

  it("sends a picture only where the theme has one, and the buttons' words", () => {
    expect(activityOf("listening")).not.toHaveProperty("picture");
    expect(activityOf("withPicture")?.picture?.png).toMatch(/^iVBORw0KGgo/);
    expect(activityOf("listening")?.labels).toEqual({
      mute: "Mute",
      unmute: "Unmute",
      end: "End conversation",
    });
  });
});
