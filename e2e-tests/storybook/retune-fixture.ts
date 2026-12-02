import type { Page, TestInfo } from "@playwright/test";

// Standalone configs can still exercise an installed customer pack.
export async function useRetuneFixture(
  { page }: { page: Page },
  info: TestInfo,
) {
  const path = info.config.metadata.retuneFixture;
  if (path) {
    await page.addInitScript((themePath) => {
      Object.assign(window, { THEME_PATH: themePath });
    }, path);
  }
}
