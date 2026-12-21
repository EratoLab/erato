import { expect, test, type Page } from "@playwright/test";

const openWorkbook = async (page: Page, story: string) => {
  await page.goto(
    `/iframe.html?id=ui-filepreviewmodal--${story}&viewMode=story`,
  );
  await expect(page.getByTestId("file-preview-xlsx")).toBeVisible({
    timeout: 15000,
  });
};

const checkDownload = async (page: Page, filename: string) => {
  const request = page
    .context()
    .waitForEvent(
      "request",
      (req) => req.isNavigationRequest() && req.url().endsWith(filename),
    );
  await page.getByRole("button", { name: "Download File" }).click();
  await request;
};

test("shows read-only BIFF8 cells and switches worksheets without opening links", async ({
  page,
}) => {
  const requests: string[] = [];
  page.context().on("request", (request) => {
    if (request.url().includes("example.invalid")) requests.push(request.url());
  });
  await openWorkbook(page, "legacy-excel");
  const sales = page.getByRole("button", { name: "Sales" });
  await expect(sales).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText("1234.5", { exact: true })).toBeVisible();
  await expect(page.getByText("2025-03-14")).toBeVisible();
  await page.getByRole("cell", { name: "External link" }).click();
  await page.getByRole("cell", { name: "Berlin" }).dblclick();
  await page.keyboard.type("edited");
  await expect(page.getByText("Berlin", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Refunds" }).click();
  await expect(page.getByText("-42.75")).toBeVisible();
  await sales.click();
  await expect(page.getByText("Berlin")).toBeVisible();
  expect(requests).toEqual([]);
  await checkDownload(page, ".xls");
});

for (const kind of ["encrypted", "truncated", "oversized"]) {
  test(`keeps download available for ${kind} XLS`, async ({ page }) => {
    if (kind !== "encrypted") {
      await page.route(
        "**/sales*.xls",
        async (route) => {
          const response = await route.fetch();
          const body =
            kind === "oversized"
              ? Buffer.alloc(25 * 1024 * 1024 + 1)
              : (await response.body()).subarray(0, 128);
          await route.fulfill({ response, body });
        },
        { times: 1 },
      );
    }
    await openWorkbook(
      page,
      kind === "encrypted" ? "encrypted-excel" : "legacy-excel",
    );
    const warning =
      kind === "oversized"
        ? page.getByText(/25 MiB/)
        : page.getByTestId("file-preview-xlsx-error");
    await expect(warning).toBeVisible({ timeout: 15000 });
    await checkDownload(page, kind === "encrypted" ? "encrypted.xls" : ".xls");
  });
}

test("renders modern XLSX values and keeps the independent theme toggle", async ({
  page,
}) => {
  // The modern viewer paints its values onto a canvas.
  await page.addInitScript(() => {
    const paint = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function (text, ...args) {
      if (text === "Year") this.canvas.dataset.paintedYear = "true";
      return paint.call(this, text, ...args);
    };
  });
  await openWorkbook(page, "modern-excel");
  await expect(page.locator("canvas[data-painted-year]").first()).toBeVisible({
    timeout: 15000,
  });
  const viewer = page.getByTestId("file-preview-xlsx");
  const theme = await viewer.getAttribute("data-xlsx-theme");
  await page.getByRole("button", { name: /spreadsheet theme/ }).click();
  await expect(viewer).toHaveAttribute(
    "data-xlsx-theme",
    theme === "light" ? "dark" : "light",
  );
  await checkDownload(page, ".xlsx");
});
