import { expect, test, type Page } from "@playwright/test";
import { assistantCardButton } from "./shared";

const createAssistantAndOpenChat = async (
  page: Page,
  assistantName: string,
) => {
  await page.goto("/assistants/new");

  await expect(
    page.getByRole("heading", { name: /create assistant/i }),
  ).toBeVisible();

  await page.getByLabel(/name/i).fill(assistantName);
  await page.getByLabel(/system prompt/i).fill("You are a helpful assistant.");
  await page.getByRole("button", { name: /create assistant/i }).click();

  await expect(page.getByText(/assistant created successfully/i)).toBeVisible({
    timeout: 5000,
  });
  await page.waitForURL("/assistants/created", { timeout: 5000 });

  const assistantButton = assistantCardButton(page, assistantName);
  await expect(assistantButton).toBeVisible();
  await assistantButton.click();

  await expect(
    page.getByRole("textbox", { name: /type a message/i }),
  ).toBeVisible();
};

const buildAssistantName = (prefix: string) => {
  const randomSuffix = Math.floor(Math.random() * 16777215)
    .toString(16)
    .padStart(6, "0");
  return `${prefix}-${randomSuffix}`;
};

test.describe("Assistant file source selector overrides", () => {
  // Without cloud providers or a registry override the assistant chat falls
  // back to the plain upload button; see the note in the basic variant spec.
  test("falls back to the plain upload button without providers or overrides", async ({
    page,
  }) => {
    const assistantName = buildAssistantName("FileSelector-default");
    await createAssistantAndOpenChat(page, assistantName);

    await expect(
      page.getByRole("button", { name: "Upload Files" }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: /upload from computer/i }),
    ).toHaveCount(0);
  });

  test("shows override assistant file source selector with variant", async ({
    page,
  }) => {
    await page.addInitScript(() => {
      (
        window as Window & { __E2E_COMPONENT_VARIANT__?: string }
      ).__E2E_COMPONENT_VARIANT__ = "welcome-screen-example";
    });

    const assistantName = buildAssistantName("FileSelector-override");
    await createAssistantAndOpenChat(page, assistantName);

    await expect(
      page.getByRole("button", { name: /upload from computer/i }),
    ).toBeVisible();
  });
});
