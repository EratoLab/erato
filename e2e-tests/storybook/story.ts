import { readFileSync } from "node:fs";
import type { Page } from "@playwright/test";

interface Story {
  id: string;
  type: string;
  title: string;
  name: string;
  tags: string[];
}

const index = JSON.parse(
  readFileSync(
    new URL("../../frontend/storybook-static/index.json", import.meta.url),
    "utf8",
  ),
);
export const stories = (Object.values(index.entries) as Story[]).filter(
  (entry) => entry.type === "story",
);

export async function renderStory(page: Page, id: string) {
  await page.goto(`/iframe.html?id=${encodeURIComponent(id)}&viewMode=story`);
  // Storybook 8 retains the last event even if play finished during navigation.
  const result = await page.waitForFunction(() => {
    const channel = (
      window as typeof window & {
        __STORYBOOK_ADDONS_CHANNEL__?: {
          last(event: string): unknown[] | undefined;
        };
      }
    ).__STORYBOOK_ADDONS_CHANNEL__;
    for (const event of [
      "playFunctionThrewException",
      "storyThrewException",
      "storyErrored",
      "storyMissing",
      "unhandledErrorsWhilePlaying",
    ]) {
      const error = channel?.last(event);
      if (error) {
        const cause = error[0];
        return {
          error:
            cause instanceof Error
              ? cause.message
              : (JSON.stringify(cause) ?? event),
        };
      }
    }
    return channel?.last("storyFinished")?.[0] as
      | { storyId: string; status: string }
      | undefined;
  });
  const outcome = await result.jsonValue();
  if (
    !outcome ||
    "error" in outcome ||
    outcome.storyId !== id ||
    outcome.status !== "success"
  ) {
    throw new Error(`${id}: ${JSON.stringify(outcome)}`);
  }
}
