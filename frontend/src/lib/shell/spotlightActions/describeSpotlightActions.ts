import { t } from "@lingui/core/macro";

import { shellText } from "@/lib/shell/text";

import type { SpotlightAction } from "@/lib/shell/contract/spotlightActions";

/* eslint-disable lingui/no-unlocalized-strings -- the contract's action ids */
/** What a server may switch on, by the ids every server's page uses. */
export const SPOTLIGHT_STARTS = ["voice", "dictate", "transcribe"] as const;
/** Offered by every app without the page setting it. */
export const SPOTLIGHT_NEW_CHAT = "newChat";
/* eslint-enable lingui/no-unlocalized-strings */

export type SpotlightStart = (typeof SPOTLIGHT_STARTS)[number];
export type SpotlightChoice = typeof SPOTLIGHT_NEW_CHAT | SpotlightStart;

/** Which starts the connected server has switched on. */
export type SpotlightFeatures = Record<SpotlightStart, boolean>;

/** The schema's limits on the texts. */
const TITLE_MAX = 60;
const SUBTITLE_MAX = 100;

const texts = (start: SpotlightStart): { title: string; subtitle: string } => {
  switch (start) {
    case "voice":
      return {
        title: t({
          id: "shell.spotlight.voice.title",
          message: "Start conversation",
        }),
        subtitle: t({
          id: "shell.spotlight.voice.subtitle",
          message: "Talk, and each pause sends what you said",
        }),
      };
    case "dictate":
      return {
        title: t`Start dictation`,
        subtitle: t({
          id: "shell.spotlight.dictate.subtitle",
          message: "Speak a message, then review and send it",
        }),
      };
    case "transcribe":
      return {
        title: t({
          id: "shell.spotlight.transcribe.title",
          message: "Record audio transcript",
        }),
        subtitle: t({
          id: "shell.spotlight.transcribe.subtitle",
          message: "Record audio and attach its transcript",
        }),
      };
  }
};

/**
 * The actions a host app offers in the phone's search: one per start the
 * server has switched on, in the person's language.
 */
export function describeSpotlightActions(
  features: SpotlightFeatures,
): SpotlightAction[] {
  return SPOTLIGHT_STARTS.filter((start) => features[start]).map((start) => {
    const { title, subtitle } = texts(start);
    return {
      id: start,
      title: shellText(title, TITLE_MAX),
      subtitle: shellText(subtitle, SUBTITLE_MAX),
    };
  });
}

/**
 * What a chosen id asks of the page, or null for one it does not know or a
 * start the server no longer has on: the app does not check either.
 */
export function spotlightChoice(
  id: unknown,
  features: SpotlightFeatures,
): SpotlightChoice | null {
  if (id === SPOTLIGHT_NEW_CHAT) return SPOTLIGHT_NEW_CHAT;
  const start = SPOTLIGHT_STARTS.find((known) => known === id);
  return start && features[start] ? start : null;
}
