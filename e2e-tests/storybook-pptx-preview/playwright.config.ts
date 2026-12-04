import { defineConfig, devices } from "@playwright/test";

// Standalone geometry harness against a running Storybook; deliberately
// outside `tests/` so the scenario projects in ../playwright.config.ts never
// pick it up.
export default defineConfig({
  testDir: ".",
  outputDir: "../test-results/storybook-pptx-preview",
  reporter: "list",
  use: {
    baseURL: process.env.STORYBOOK_URL ?? "http://localhost:6139",
    trace: "retain-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
