import { test } from "@playwright/test";
import { renderStory, stories } from "./story";

const interactions = stories.filter((story) => story.tags.includes("play-fn"));
if (!interactions.length)
  throw new Error("Storybook indexed no play functions");
for (const story of interactions) {
  test(story.id, async ({ page }) => {
    await renderStory(page, story.id);
  });
}
