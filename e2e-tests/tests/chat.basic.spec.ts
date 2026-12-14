import { test, expect } from "@playwright/test";
import { readFileSync } from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { TAG_CI } from "./tags";
import { watchView } from "./viewWatch";
import { chatIsReadyToChat } from "./shared";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

/** Filenames carry dots, which would otherwise read as regex wildcards. */
const escapeForRegExp = (value: string) =>
  value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

test(
  "Can upload a file and see it in the UI",
  { tag: TAG_CI },
  async ({ page }) => {
    await page.goto("/");
    await chatIsReadyToChat(page);
    await expect(page.getByTestId("file-upload-error")).toHaveCount(0);

    // Start waiting for file chooser before clicking the button
    const fileChooserPromise = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: "Upload Files" }).click();
    const fileChooser = await fileChooserPromise;

    const filePath = "test-files/sample-report-compressed.pdf";
    await fileChooser.setFiles(filePath);

    // Type and size share one line. Asserting the size too makes this the
    // regression test for carrying it over from the picked file, since the
    // API record has no size of its own.
    await expect(page.getByText(/^PDF · \d/)).toBeVisible();
    await expect(
      page.getByText(/sample-report-compressed\.pdf/i),
    ).toBeVisible();
  },
);

test(
  "Can submit a message and get a response",
  { tag: TAG_CI },
  async ({ page }) => {
    await page.goto("/");
    await chatIsReadyToChat(page);

    const textbox = page.getByRole("textbox", { name: "Type a message..." });
    await expect(textbox).toBeVisible();

    await page.getByLabel("expand sidebar").click();

    await textbox.fill("Please write a short poem about the sun");
    await textbox.press("Enter");

    await chatIsReadyToChat(page, {
      expectAssistantResponse: true,
      loadingTimeoutMs: 15000,
    });

    // Verify that the URL is a chat URL and save the chat ID
    await expect(page).toHaveURL(/\/chat\/[0-9a-fA-F-]+/);
    const url = page.url();
    const chatId = url.split("/").pop();

    // Verify that the new chat session appears in the sidebar
    const sidebar = page.getByRole("complementary");
    const chatSessionLink = sidebar.locator(`[data-chat-id="${chatId}"]`);
    await expect(chatSessionLink).toBeVisible();

    // Verify that ctrl-clicking the link opens a new tab
    const newPagePromise = page.context().waitForEvent("page");
    await chatSessionLink.click({ modifiers: ["ControlOrMeta"] });
    const newPage = await newPagePromise;
    await chatIsReadyToChat(newPage);
    expect(newPage.url()).toContain(`/chat/${chatId}`);
    await newPage.close();
  },
);

// Test matrix: Test submitting a message with artificial delays on different routes
test.describe("Can submit a message and get a response with slow routes", () => {
  const slowRoutes = [
    { route: "/api/v1beta/me/budget", pattern: "**/api/v1beta/me/budget*" },
    { route: "/api/v1beta/me/models", pattern: "**/api/v1beta/me/models*" },
    {
      route: "/api/v1beta/me/recent_chats",
      pattern: "**/api/v1beta/me/recent_chats*",
    },
    {
      route: "/api/v1beta/chats/*/messages",
      pattern: "**/api/v1beta/chats/*/messages*",
    },
    { route: "/api/v1beta/me/profile", pattern: "**/api/v1beta/me/profile*" },
    {
      route: "/api/v1beta/me/messages/submitstream",
      pattern: "**/api/v1beta/me/messages/submitstream*",
    },
  ];

  for (const slowRoute of slowRoutes) {
    test(`with slow ${slowRoute.route}`, { tag: TAG_CI }, async ({ page }) => {
      // Intercept the specified route and add a 2-second delay
      await page.route(slowRoute.pattern, async (route) => {
        console.log(
          `[E2E] Slowing down request to ${slowRoute.route} by 2 seconds`,
        );
        await new Promise((resolve) => setTimeout(resolve, 2000));
        await route.continue();
      });

      await page.goto("/");
      await chatIsReadyToChat(page);

      const textbox = page.getByRole("textbox", { name: "Type a message..." });
      await expect(textbox).toBeVisible();

      await page.getByLabel("expand sidebar").click();

      const view = await watchView(page);
      await textbox.fill("Please write a short poem about the sun");
      await textbox.press("Enter");

      await chatIsReadyToChat(page, {
        expectAssistantResponse: true,
        loadingTimeoutMs: 15000,
      });
      // However slow a request, the redirect is a URL rewrite in this page.
      await view.expectNoReload({ acrossRedirect: true });

      // Verify that the URL is a chat URL and save the chat ID
      await expect(page).toHaveURL(/\/chat\/[0-9a-fA-F-]+/);
      const url = page.url();
      const chatId = url.split("/").pop();

      // Verify that the new chat session appears in the sidebar
      const sidebar = page.getByRole("complementary");
      const chatSessionLink = sidebar.locator(`[data-chat-id="${chatId}"]`);
      await expect(chatSessionLink).toBeVisible();

      // Verify that ctrl-clicking the link opens a new tab
      const newPagePromise = page.context().waitForEvent("page");
      await chatSessionLink.click({ modifiers: ["ControlOrMeta"] });
      const newPage = await newPagePromise;
      await chatIsReadyToChat(newPage);
      expect(newPage.url()).toContain(`/chat/${chatId}`);
      await newPage.close();
    });
  }
});

test(
  "A too-large file shows a dismissable error and leaves the upload button usable",
  { tag: TAG_CI },
  async ({ page }) => {
    await page.goto("/");
    await chatIsReadyToChat(page);

    const uploadButton = page.getByRole("button", { name: "Upload Files" });

    // Start waiting for file chooser before clicking the button
    const fileChooserPromise = page.waitForEvent("filechooser");
    await uploadButton.click();
    const fileChooser = await fileChooserPromise;

    const filePath = "test-files/big-file-60mb.pdf";
    await fileChooser.setFiles(filePath);

    // Use data-testid for robust error checking
    await expect(page.getByTestId("file-upload-error")).toBeVisible({
      // Increased timeout, as uploading a 60MB file can take a while
      timeout: 30000,
    });

    // Verify the error message content
    await expect(page.getByTestId("file-upload-error")).toContainText(
      "File is too large",
      { timeout: 30000 },
    );

    await page
      .getByTestId("file-upload-error")
      .getByRole("button", { name: "Dismiss" })
      .click();
    await expect(page.getByTestId("file-upload-error")).toHaveCount(0);

    await expect(uploadButton).toBeEnabled();
    const retryChooserPromise = page.waitForEvent("filechooser");
    await uploadButton.click();
    const retryChooser = await retryChooserPromise;
    await retryChooser.setFiles("test-files/sample-report-compressed.pdf");

    await expect(
      page.getByText(/sample-report-compressed\.pdf/i),
    ).toBeVisible();
    await expect(page.getByTestId("file-upload-error")).toHaveCount(0);
  },
);

test(
  "Uploading an unsupported file type shows an error and blocks upload",
  { tag: TAG_CI },
  async ({ page }) => {
    // Track network requests to verify no upload request is made
    const uploadRequests: string[] = [];
    await page.route("**/api/v1beta/me/files*", async (route) => {
      uploadRequests.push(route.request().url());
      await route.continue();
    });

    await page.goto("/");
    await chatIsReadyToChat(page);

    // Start waiting for file chooser before clicking the button
    const fileChooserPromise = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: "Upload Files" }).click();
    const fileChooser = await fileChooserPromise;

    // Create a test file with an unsupported extension (.zip)
    // Using a Buffer to create an in-memory file
    await fileChooser.setFiles({
      name: "test-archive.zip",
      mimeType: "application/zip",
      buffer: Buffer.from("fake zip content for testing"),
    });

    // Use data-testid for robust error checking
    await expect(page.getByTestId("file-upload-error")).toBeVisible({
      timeout: 10000,
    });

    // Verify the error message mentions the file cannot be processed
    await expect(page.getByTestId("file-upload-error")).toContainText(
      "cannot be processed",
      { timeout: 10000 },
    );

    // Verify that the specific filename is mentioned
    await expect(page.getByTestId("file-upload-error")).toContainText(
      "test-archive.zip",
      { timeout: 10000 },
    );

    // Verify that no upload request was made (file was blocked before upload)
    expect(uploadRequests.length).toBe(0);

    // Verify no file appears in the attachments
    await expect(page.locator("[data-filetype]")).toHaveCount(0);
  },
);

test(
  "Uploading multiple files with one unsupported uploads the rest and names only that one",
  { tag: TAG_CI },
  async ({ page }) => {
    // Track upload requests to verify the supported file is sent exactly once
    const uploadRequests: string[] = [];
    await page.route("**/api/v1beta/me/files*", async (route) => {
      if (route.request().method() === "POST") {
        uploadRequests.push(route.request().url());
      }
      await route.continue();
    });

    await page.goto("/");
    await chatIsReadyToChat(page);

    // Start waiting for file chooser before clicking the button
    const fileChooserPromise = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: "Upload Files" }).click();
    const fileChooser = await fileChooserPromise;

    // Upload multiple files: one valid PDF and one invalid ZIP
    await fileChooser.setFiles([
      {
        name: "sample-report-compressed.pdf",
        mimeType: "application/pdf",
        buffer: readFileSync(
          path.join(__dirname, "../test-files/sample-report-compressed.pdf"),
        ),
      },
      {
        name: "invalid-archive.zip",
        mimeType: "application/zip",
        buffer: Buffer.from("fake zip content"),
      },
    ]);

    // Use data-testid for robust error checking
    await expect(page.getByTestId("file-upload-error")).toBeVisible({
      timeout: 10000,
    });

    // Verify the error names the invalid file and only that one
    await expect(page.getByTestId("file-upload-error")).toContainText(
      "invalid-archive.zip",
      { timeout: 10000 },
    );
    await expect(page.getByTestId("file-upload-error")).not.toContainText(
      "sample-report-compressed.pdf",
    );

    // Verify the valid file was uploaded and appears in the attachments
    await expect(
      page.getByText(/sample-report-compressed\.pdf/i),
    ).toBeVisible();
    await expect(page.locator("[data-filetype]")).toHaveCount(1);

    // Verify exactly one upload request was made, for the valid file
    expect(uploadRequests.length).toBe(1);
  },
);

// no-ci for right now, as sometimes the LLM doesn't accept that it has ability to analyze images
test.describe("Can upload a file and get an AI response about its contents", () => {
  const uploadCases = [
    {
      title: "image_1.png",
      filePath: "test-files/image_1.png",
      message: "What animal can you see on this image?.",
      tags: TAG_CI,
      expectedText: ["cat"],
      unexpectedText: [],
    },
    {
      title: "Acme_Inc_Headcount_By_Department.csv",
      filePath: "test-files/Acme_Inc_Headcount_By_Department.csv",
      message: "How many employees did Engineering have in 2025?",
      tags: TAG_CI,
      expectedText: ["220"],
      unexpectedText: [],
    },
    {
      title: "Acme_Inc_Organizational_Data.xlsx",
      filePath: "test-files/Acme_Inc_Organizational_Data.xlsx",
      message: "Who is the head of the Engineering department?",
      tags: TAG_CI,
      expectedText: ["Alice", "Johnson"],
      unexpectedText: [],
    },
    {
      title: "Acme_Inc_Organizational_Data.docx",
      filePath: "test-files/Acme_Inc_Organizational_Data.docx",
      message: "Who is the head of the Engineering department?",
      tags: TAG_CI,
      expectedText: ["Alice", "Johnson"],
      unexpectedText: [],
    },
    {
      title: "Acme_Inc_Company_Overview.pptx",
      filePath: "test-files/Acme_Inc_Company_Overview.pptx",
      message: "Who is the head of the Engineering department?",
      tags: TAG_CI,
      expectedText: ["Alice", "Johnson"],
      unexpectedText: [],
    },
    {
      title: "sample-report-compressed.pdf",
      filePath: "test-files/sample-report-compressed.pdf",
      message: "What headings can you see on page 3?",
      tags: TAG_CI,
      expectedText: ["Introduction"],
      unexpectedText: [],
    },
  ];

  for (const {
    title,
    filePath,
    message,
    tags,
    expectedText,
    unexpectedText,
  } of uploadCases) {
    test(
      `Can upload ${title} and get AI response about its contents`,
      { tag: tags },
      async ({ page }) => {
        await page.goto("/");
        await chatIsReadyToChat(page);
        await expect(page.getByTestId("file-upload-error")).toHaveCount(0);

        const fileName = filePath.split("/").pop() ?? filePath;
        const fileChooserPromise = page.waitForEvent("filechooser");
        await page.getByRole("button", { name: "Upload Files" }).click();
        const fileChooser = await fileChooserPromise;
        await fileChooser.setFiles(filePath);

        // Verify the file appears in the UI. Asserted through the remove
        // control because an image stages as a caption-less thumbnail, so
        // unlike a document it exposes no visible filename.
        await expect(
          page.getByRole("button", {
            name: new RegExp(`remove ${escapeForRegExp(fileName)}`, "i"),
          }),
        ).toBeVisible();

        // Submit a message asking about the file contents
        const textbox = page.getByRole("textbox", {
          name: "Type a message...",
        });
        await expect(textbox).toBeVisible();
        await textbox.fill(message);
        await textbox.press("Enter");

        // Wait for the assistant response
        await chatIsReadyToChat(page, {
          expectAssistantResponse: true,
          loadingTimeoutMs: 30000,
        });

        // Get the assistant message content
        const assistantMessage = page.getByTestId("message-assistant");
        await expect(assistantMessage).toBeVisible();

        const messageText = (await assistantMessage.textContent()) ?? "";
        for (const snippet of expectedText) {
          expect(messageText.toLowerCase()).toContain(snippet.toLowerCase());
        }
        for (const snippet of unexpectedText) {
          expect(messageText.toLowerCase()).not.toContain(
            snippet.toLowerCase(),
          );
        }
      },
    );
  }
});
