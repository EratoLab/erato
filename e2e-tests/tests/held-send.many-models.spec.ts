import { expect, Page, test } from "@playwright/test";

import {
  chatIsReadyToChat,
  ensureOpenSidebar,
  sendFirstMessage,
} from "./shared";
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

const sidebarRowLink = (page: Page, chatId: string) =>
  page.getByRole("complementary").locator(`a:has([data-chat-id="${chatId}"])`);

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

test(
  "a held send ends with a switch to another chat: nothing goes, and each chat keeps its draft",
  { tag: TAG_CI },
  async ({ page }) => {
    test.setTimeout(90000);

    // Two chats to switch between.
    await page.goto("/");
    await chatIsReadyToChat(page);
    await selectMockModel(page);
    const chatA = await sendFirstMessage(page, "fast held-switch one");
    await chatIsReadyToChat(page, { expectAssistantResponse: true });
    await ensureOpenSidebar(page);
    await page
      .getByRole("complementary")
      .getByRole("link", { name: "New Chat", exact: true })
      .filter({ has: page.locator('[data-ui="sidebar-new-chat-item"]') })
      .click();
    await expect(page).toHaveURL(/\/chat\/new$/);
    const chatB = await sendFirstMessage(page, "fast held-switch two");
    await chatIsReadyToChat(page, { expectAssistantResponse: true });

    // A fresh start in the first chat, its tools slowed.
    let releaseFacets: () => void = () => {};
    const facetsReleased = new Promise<void>((resolve) => {
      releaseFacets = resolve;
    });
    await page.route(FACETS, async (route) => {
      await facetsReleased;
      await route.continue();
    });
    await page.goto(`/chat/${chatA}`);
    await expect(page.getByTestId("message-user")).toHaveCount(1);
    await expect(textbox(page)).toBeEnabled();

    const submits: string[] = [];
    page.on("request", (request) => {
      if (request.url().includes("/api/v1beta/me/messages/submitstream")) {
        submits.push(request.url());
      }
    });
    const held = `held-switch ${Math.random().toString(16).slice(2, 10)}`;
    await textbox(page).fill(held);
    await textbox(page).press("Enter");
    await expect(page.getByText(HELD)).toBeVisible();

    // Away to the other chat: the hold ends there, with nothing sent.
    await ensureOpenSidebar(page);
    await sidebarRowLink(page, chatB).click();
    await expect(page).toHaveURL(new RegExp(`/chat/${chatB}$`));
    await expect(page.getByText(HELD)).toHaveCount(0);
    await textbox(page).fill("the other chat's draft");

    const facetsAnswered = page.waitForResponse((response) =>
      response.url().includes("/api/v1beta/me/facets"),
    );
    releaseFacets();
    await facetsAnswered;

    // Back: the held text is a draft again, and nothing goes.
    await ensureOpenSidebar(page);
    await sidebarRowLink(page, chatA).click();
    await expect(page).toHaveURL(new RegExp(`/chat/${chatA}$`));
    await expect(textbox(page)).toHaveValue(held);
    // eslint-disable-next-line playwright/no-wait-for-timeout -- nothing to wait for: a send that should not happen
    await page.waitForTimeout(1500);
    expect(submits, "nothing sent").toHaveLength(0);
    await expect(textbox(page)).toHaveValue(held);
    await expect(page.getByTestId("message-user")).toHaveCount(1);

    await ensureOpenSidebar(page);
    await sidebarRowLink(page, chatB).click();
    await expect(textbox(page)).toHaveValue("the other chat's draft");
    expect(submits, "nothing sent").toHaveLength(0);
  },
);
