import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { expect, test, type Download } from "@playwright/test";

const notice = /Some content was blocked for safety/;

const story = (name: string) =>
  `/iframe.html?id=ui-filepreviewmodal--html-${name}&viewMode=story`;

test("styled report renders embedded images and keeps download accessible", async ({
  page,
}) => {
  await page.goto(story("report"));
  const frame = page.frameLocator('iframe[title="HTML preview"]');
  await expect(frame.getByRole("heading", { name: "Trail visits" })).toHaveCSS(
    "color",
    "rgb(18, 92, 89)",
  );
  await expect(frame.getByRole("columnheader").first()).toHaveCSS(
    "background-color",
    "rgb(233, 246, 243)",
  );
  for (const name of ["66%", "34%"]) {
    await expect(frame.getByRole("img", { name })).toHaveJSProperty(
      "naturalWidth",
      2,
    );
  }
  await expect(page.getByText(notice)).toHaveCount(0);
  await page.setViewportSize({ width: 375, height: 600 });
  const download = page.getByRole("button", { name: "Download File" });
  await expect(download).toBeInViewport({ ratio: 1 });
  await page.getByRole("tab", { name: "Preview" }).press("ArrowRight");
  await expect(page.getByRole("tab", { name: "Source" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(page.getByRole("tabpanel").locator("pre")).toContainText(
    "<h1 style=",
  );
  await expect(download).toBeInViewport({ ratio: 1 });
});

test("keeps the static table and blocks a local calculation", async ({
  page,
}) => {
  await page.goto(story("monthly-sales"));
  const frame = page.frameLocator('iframe[title="HTML preview"]');
  await expect(frame.getByRole("row")).toHaveCount(4);
  await expect(
    frame.getByText("The quarterly total requires JavaScript."),
  ).toBeVisible();
  await expect(frame.locator("script")).toHaveCount(0);
  await expect(page.getByText(notice)).toBeVisible();
});

test("blocks requests, navigation, scripts and parent access throughout preview", async ({
  page,
  context,
}) => {
  const requests: string[] = [];
  await context.route(/tracker\.invalid|\/html-test\//, async (route) => {
    requests.push(route.request().url());
    await route.abort();
  });
  const popups: string[] = [];
  context.on("page", (popup) => popups.push(popup.url()));
  await page.goto(story("isolation"));
  const original = page.url();
  const element = page.locator('iframe[title="HTML preview"]');
  await expect(element).toHaveAttribute("sandbox", "");
  await expect(page.getByText(notice)).toBeVisible();
  const frame = element.contentFrame();
  await expect(frame.getByRole("heading")).toHaveText("Static content");
  expect(
    await frame.locator("body").evaluate(() => {
      try {
        void window.parent.document;
        return false;
      } catch (error) {
        return error instanceof DOMException && error.name === "SecurityError";
      }
    }),
  ).toBe(true);
  await expect(
    frame.locator("form, button, a[href], iframe, script, [onerror]"),
  ).toHaveCount(0);
  await frame.getByText("Link label").click();
  await expect(frame.getByRole("heading")).toHaveText("Static content");
  await page.getByRole("tab", { name: "Source" }).click();
  await expect(page.getByRole("tabpanel").locator("pre")).toContainText(
    "<script>",
  );
  await expect(page.getByText(notice)).toHaveCount(0);
  await page.getByRole("tab", { name: "Preview" }).click();
  await expect(page.getByText(notice)).toBeVisible();
  await expect(frame.getByRole("heading")).toHaveText("Static content");
  expect(page.url()).toBe(original);
  expect(popups).toEqual([]);
  expect(requests).toEqual([]);
});

test("source fallback downloads the original document", async ({ page }) => {
  await page.goto(story("source-only"));
  await expect(page.getByRole("tab", { name: "Preview" })).toBeDisabled();
  await expect(page.getByText(notice)).toHaveCount(0);
  const source = await readFile(
    resolve(
      test.info().project.testDir,
      "test-files/html-preview/interactive.html",
    ),
    "utf8",
  );
  await expect(page.getByRole("tabpanel").locator("pre")).toHaveText(source);
  // The modal opens the download URL in a new tab. Chromium may associate
  // the download with either the opener or that tab.
  const downloaded = new Promise<Download>((resolve) => {
    page.once("download", resolve);
    page.context().once("page", (popup) => popup.once("download", resolve));
  });
  await page.getByRole("button", { name: "Download File" }).click();
  expect(await readFile(await (await downloaded).path(), "utf8")).toBe(source);
});
