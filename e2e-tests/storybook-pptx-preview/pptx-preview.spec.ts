import { expect, test, type Page } from "@playwright/test";

const SLIDE = ".rpv-viewport section.rpv-normalized-slide";
const MAX_MARGIN_BELOW_SLIDE = 26;
const DECKS = { "16:9": "widescreen-deck", "4:3": "standard-deck" };
const WINDOWS = [
  { width: 2000, height: 1346 },
  { width: 1440, height: 800 },
  { width: 1280, height: 720 },
  // The viewer's own stylesheet narrows its thumbnail strip up to 760 px.
  { width: 740, height: 800 },
  // A preview below 640 px: the task-pane layout without thumbnails.
  { width: 560, height: 800 },
];

const openDeck = async (
  page: Page,
  story: string,
  size: { width: number; height: number },
) => {
  await page.setViewportSize(size);
  await page.goto(
    `/iframe.html?id=ui-filepreviewmodal--${story}&viewMode=story`,
  );
  // The first request compiles the story bundle and the viewer's WebAssembly.
  await expect(page.locator(SLIDE)).toBeVisible({ timeout: 60_000 });
};

const measure = (page: Page) =>
  page.evaluate(() => {
    const viewport = document.querySelector(".rpv-viewport")!;
    const slide = viewport
      .querySelector("section.rpv-normalized-slide")!
      .getBoundingClientRect();
    const viewer = document.querySelector(".rpv-root")!.getBoundingClientRect();
    return {
      layout: document
        .querySelector("[data-pptx-layout]")!
        .getAttribute("data-pptx-layout"),
      overflowX: viewport.scrollWidth - viewport.clientWidth,
      overflowY: viewport.scrollHeight - viewport.clientHeight,
      slideWidth: slide.width,
      viewportWidth: viewport.clientWidth,
      viewerHeight: viewer.height,
      emptyBelowSlide: viewer.bottom - slide.bottom,
    };
  });

for (const [shape, story] of Object.entries(DECKS)) {
  for (const size of WINDOWS) {
    test(`a ${shape} slide stays inside the preview at ${size.width}x${size.height}`, async ({
      page,
    }) => {
      await openDeck(page, story, size);

      // The viewer refits once the deck reports its slide size.
      await expect
        .poll(async () => (await measure(page)).overflowX)
        .toBeLessThanOrEqual(0);
      await expect
        .poll(async () => (await measure(page)).overflowY)
        .toBeLessThanOrEqual(0);
      const { layout, viewerHeight } = await measure(page);
      if (layout === "wide") {
        expect(viewerHeight).toBeLessThanOrEqual(size.height * 0.75 + 1);
      }
    });
  }
}

test("a 16:9 slide fills the preview on a tall window", async ({ page }) => {
  await openDeck(page, DECKS["16:9"], { width: 2000, height: 1346 });

  const { slideWidth, viewportWidth, emptyBelowSlide } = await measure(page);
  expect(Math.abs(slideWidth - viewportWidth)).toBeLessThanOrEqual(1);
  expect(emptyBelowSlide).toBeLessThanOrEqual(MAX_MARGIN_BELOW_SLIDE);
});

test("the thumbnail strip scrolls to the last slide", async ({ page }) => {
  await openDeck(page, DECKS["16:9"], { width: 1280, height: 720 });

  const scrolled = await page.locator(".rpv-filmstrip").evaluate((strip) => {
    strip.scrollTop = strip.scrollHeight;
    return strip.scrollTop;
  });
  expect(scrolled).toBeGreaterThan(0);
});
