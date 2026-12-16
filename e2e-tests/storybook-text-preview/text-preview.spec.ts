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
