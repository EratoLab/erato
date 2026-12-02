import { defineConfig, devices } from "@playwright/test";

const baseURL = "http://127.0.0.1:6198";
export default defineConfig({
  testDir: ".",
  outputDir: process.env.STORYBOOK_CAPTURE_IDS
    ? "test-results/storybook-captures"
    : "test-results/storybook",
  testMatch: process.env.STORYBOOK_CAPTURE_IDS
    ? "storybook/capture.spec.ts"
    : ["storybook-*/*.spec.ts", "storybook/interactions.spec.ts"],
  metadata: { retuneFixture: "/storybook-fixtures/open-webui-like" },
  workers: 2,
  reporter: "list",
  use: {
    ...devices["Desktop Chrome"],
    baseURL,
    timezoneId: "UTC",
    trace: "retain-on-failure",
  },
  webServer: {
    command: "node ../frontend/scripts/serve-storybook.mjs",
    url: baseURL + "/index.json",
    reuseExistingServer: false,
  },
});
