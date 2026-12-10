import { expect, Page, test } from "@playwright/test";

import { chatIsReadyToChat } from "./shared";
import { TAG_CI } from "./tags";
import { watchView } from "./viewWatch";

/**
 * A send pressed before the models and the tools are in is held, not
 * dropped: the text stays in the composer with a note, and goes once they
 * are, as if sent then. Its new chat's redirect is the usual URL rewrite.
 *
 * The tools are slowed, not the models, so the mock model can be picked
 * first and the answer is known ("fast" → "Quick response!").
 */

const FACETS = "**/api/v1beta/me/facets*";
const HELD = "Your message goes as soon as the models and tools are in.";

const textbox = (page: Page) =>
  page.getByRole("textbox", { name: "Type a message..." });

const selectMockModel = async (page: Page) => {
  const modelSelectorButton = page.locator(
    'button[aria-controls="model-selector-dropdown"]',
  );
  await expect(modelSelectorButton).toBeVisible();
  await modelSelectorButton.click();
  await page.getByRole("menuitem", { name: "Mock-LLM", exact: true }).click();
  await expect(modelSelectorButton).toContainText("Mock-LLM");
};

test(
  "a send before the tools are in is held, goes once they are, and its redirect does not reload",
  { tag: TAG_CI },
  async ({ page }) => {
    // The tools answer only once the test lets them.
    let releaseFacets: () => void = () => {};
    const facetsReleased = new Promise<void>((resolve) => {
      releaseFacets = resolve;
    });
    await page.route(FACETS, async (route) => {
      await facetsReleased;
      await route.continue();
    });

    await page.goto("/");
    await chatIsReadyToChat(page);
    await selectMockModel(page);

    const text = `fast held-${Math.random().toString(16).slice(2, 10)}`;
    const submits: string[] = [];
    page.on("request", (request) => {
      if (request.url().includes("/api/v1beta/me/messages/submitstream")) {
        submits.push(request.url());
      }
    });

    const view = await watchView(page);
    await textbox(page).fill(text);
    await textbox(page).press("Enter");

    // Held: nothing sent, the text stays, and the note says it will go.
    await expect(page.getByText(HELD)).toBeVisible();
    await expect(textbox(page)).toHaveValue(text);
    expect(submits, "held, not sent").toHaveLength(0);

    releaseFacets();

    await expect(page).toHaveURL(/\/chat\/[0-9a-fA-F-]+/, { timeout: 15000 });
    await expect(page.getByTestId("message-assistant").last()).toContainText(
      "Quick response!",
      { timeout: 15000 },
    );
    await expect(
      page.getByTestId("message-user").filter({ hasText: text }),
    ).toHaveCount(1);
    await expect(page.getByText(HELD)).toHaveCount(0);
    await expect(textbox(page)).toHaveValue("");
    expect(submits, "sent once").toHaveLength(1);
    await view.expectNoReload({ acrossRedirect: true });
  },
);
