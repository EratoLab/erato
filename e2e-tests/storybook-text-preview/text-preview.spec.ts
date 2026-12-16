import { expect, test } from "@playwright/test";

for (const story of ["truncated-log", "long-line"]) {
  test(`${story} scrolls inside the preview above the fixed footer`, async ({
    page,
  }) => {
    await page.goto(
      `/iframe.html?id=ui-filepreviewmodal--${story}&viewMode=story`,
    );
    const viewport = page.locator('[data-ui="text-preview-scroll"]');
    const download = page.getByRole("button", { name: "Download File" });
    await expect(viewport).toBeVisible();

    for (const [width, height] of [
      [1280, 720],
      [375, 600],
      [844, 390],
      [568, 320],
    ]) {
      await page.setViewportSize({ width, height });
      await expect(download).toBeInViewport({ ratio: 1 });
      const geometry = await viewport.evaluate((el) => {
        const footer = el
          .closest('[role="dialog"]')!
          .querySelector('[data-ui="modal-footer"]')!;
        const body = footer.previousElementSibling!;
        const gap =
          footer.getBoundingClientRect().top -
          el.getBoundingClientRect().bottom;
        el.scrollTo(el.scrollWidth, el.scrollHeight);
        return {
          gap,
          outerOverflow: body.scrollHeight - body.clientHeight,
          height: el.clientHeight,
          scrollX: el.scrollLeft,
          scrollY: el.scrollTop,
        };
      });
      expect(geometry.gap).toBeGreaterThanOrEqual(0);
      expect(geometry.outerOverflow).toBe(0);
      expect(geometry.height).toBeGreaterThanOrEqual(20);
      expect(
        story === "long-line" ? geometry.scrollX : geometry.scrollY,
      ).toBeGreaterThan(0);
    }
  });
}

test("large CSV keeps the first record and download visible at the last cell", async ({
  page,
}) => {
  await page.goto(
    "/iframe.html?id=ui-filepreviewmodal--csv-large&viewMode=story",
  );
  const viewport = page.locator('[data-ui="csv-preview-scroll"]');
  const download = page.getByRole("button", { name: "Download File" });
  await expect(viewport).toBeVisible({ timeout: 20000 });
  await expect(page.getByRole("button", { name: "Copy table" })).toHaveCount(0);
  for (const [width, height] of [
    [1280, 720],
    [375, 600],
    [568, 320],
  ]) {
    await page.setViewportSize({ width, height });
    await viewport.evaluate((el) =>
      el.scrollTo(el.scrollWidth, el.scrollHeight),
    );
    await expect(viewport.locator("thead td").last()).toBeInViewport();
    await expect(
      viewport.getByRole("cell", { name: "2000", exact: true }).last(),
    ).toBeInViewport();
    await expect(download).toBeInViewport({ ratio: 1 });
    await viewport.evaluate((el) => el.scrollTo(0, 0));
    await expect(viewport.getByRole("cell", { name: "0001" })).toBeInViewport();
  }
});

test("CSV export preserves quoted multiline cells and literal formulas", async ({
  page,
}) => {
  await page.goto(
    "/iframe.html?id=ui-filepreviewmodal--csv-export&viewMode=story",
  );
  await expect(page.getByRole("cell", { name: "0012" })).toBeVisible();
  await expect(
    page.getByRole("cell", { name: "Gift wrap; blue Deliver Friday" }),
  ).toHaveText("Gift wrap; blue\nDeliver Friday");
  await expect(page.getByRole("cell", { name: "=SUM(C2:C3)" })).toBeVisible();

  // Capture the browser's real ClipboardItem without changing the OS clipboard.
  await page.evaluate(() => {
    Object.defineProperty(navigator.clipboard, "write", {
      value: async ([item]: ClipboardItem[]) => {
        const html = await (await item.getType("text/html")).text();
        const table = new DOMParser()
          .parseFromString(html, "text/html")
          .querySelector("table")!;
        document.body.dataset.copiedRows = JSON.stringify(
          Array.from(table.rows, (row) =>
            Array.from(row.cells, (cell) => cell.innerHTML),
          ),
        );
        document.body.dataset.copiedText = await (
          await item.getType("text/plain")
        ).text();
      },
    });
  });
  await page.getByRole("button", { name: "Copy table" }).click();
  await expect(page.locator("body")).toHaveAttribute(
    "data-copied-rows",
    /Order/,
  );
  await expect(page.getByText("Copied", { exact: true })).toHaveCount(0);
  const { copiedRows, copiedText } = await page.evaluate(() => ({
    ...document.body.dataset,
  }));
  expect(JSON.parse(copiedRows!)).toEqual([
    ["Order", "Product", "Price", "Notes"],
    ["0012", 'Tea "Earl Grey"', "12,50", "Gift wrap; blue<br>Deliver Friday"],
    ["0013", "Coffee", "7,95", ""],
    ["0014", "Cocoa", "5,40", "=SUM(C2:C3)"],
  ]);
  expect(copiedText).toContain("0013\tCoffee\t7,95\t");
});

test("malformed CSV keeps text and download available", async ({ page }) => {
  await page.goto(
    "/iframe.html?id=ui-filepreviewmodal--csv-malformed&viewMode=story",
  );
  await expect(page.getByRole("dialog").locator("pre")).toContainText(
    'Tea,"unfinished field',
  );
  await expect(
    page.getByRole("button", { name: "Download File" }),
  ).toBeEnabled();
});
