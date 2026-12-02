import { defineConfig, devices } from "@playwright/test";
import dotenv from "dotenv";
import path from "path";
import { execFileSync } from "node:child_process";
import dns from "node:dns";
import { fileURLToPath } from "node:url";

/**
 * Read environment variables from file.
 * https://github.com/motdotla/dotenv
 */
dotenv.config({ path: ".env" });

const buildBaseUrl = async () => {
  const url = process.env.BASE_URL;
  if (url) {
    return url;
  } else {
    console.warn(
      "BASE_URL environment variable is not set. Using http://localhost:4180 as default",
    );
    return "http://localhost:4180";
  }
};

const selected = process.env.E2E_INSTANCE
  ? (JSON.parse(
      execFileSync(
        fileURLToPath(
          new URL("../infrastructure/scripts/local-instance", import.meta.url),
        ),
        ["urls", "--json"],
        { encoding: "utf8" },
      ),
    ) as { app: string; sandbox: string; state: string })
  : undefined;
const baseUrl = selected?.app ?? (await buildBaseUrl());
const scenarioName =
  selected && (process.env.E2E_SCENARIO ?? "basic").replace("_", "-");
if (scenarioName === "nginx-auth") {
  throw new Error(
    "The nginx-auth scenario has no Playwright project. Use its embedded host URL for browser testing.",
  );
}
const authDir = selected
  ? path.join(selected.state, "auth")
  : "playwright/.auth";
if (selected) {
  // Browsers resolve *.localhost themselves. Playwright's APIRequestContext
  // uses Node's system resolver, which does not do this on macOS.
  const domain = new URL(selected.app).hostname.slice("app".length);
  dns.promises.lookup = new Proxy(dns.promises.lookup, {
    apply(lookup, receiver, [hostname, ...options]) {
      return Reflect.apply(lookup, receiver, [
        hostname.endsWith(domain) ? "127.0.0.1" : hostname,
        ...options,
      ]);
    },
  });
  process.env.E2E_AUTH_DIR = authDir;
  process.env.E2E_SANDBOX_URL = selected.sandbox;
}

const browsers = [
  { name: "chromium", device: devices["Desktop Chrome"] },
  { name: "firefox", device: devices["Desktop Firefox"] },
];

const standardScenarios = [
  "basic",
  "tight-budget",
  "tight-budget-enforced",
  "assistants",
  "approvals",
  "many-models",
  "multi-replica",
].map((name) => ({ name, storageState: path.join(authDir, "user.json") }));

const entraIdScenario = {
  name: "entra-id",
  storageState: path.join(authDir, "entra-id.json"),
  setupDependency: "setup-entra-id",
};

const buildScenarioSetupProjects = (
  scenarios: Array<{ name: string; storageState: string }>,
) =>
  scenarios.map((scenario) => ({
    name: `setup-${scenario.name}`,
    testMatch: new RegExp(`${scenario.name}\\.setup\\.ts`),
    use: {
      storageState: scenario.storageState,
    },
    dependencies: ["setup"],
  }));

const buildScenarioProjects = ({
  scenarioName,
  storageState,
  setupDependency,
}: {
  scenarioName: string;
  storageState: string;
  setupDependency: string;
}) =>
  browsers.map((browser) => ({
    name: `${browser.name}-${scenarioName}`,
    testMatch: new RegExp(`.*\\.${scenarioName}\\.spec\\.ts$`),
    use: {
      ...browser.device,
      storageState,
    },
    dependencies: [setupDependency],
  }));

/**
 * See https://playwright.dev/docs/test-configuration.
 */
export default defineConfig({
  testDir: "./tests",
  ...(selected && { outputDir: path.join(selected.state, "test-results") }),
  /* Run tests in files in parallel */
  fullyParallel: true,
  /* Fail the build on CI if you accidentally left test.only in the source code. */
  forbidOnly: !!process.env.CI,
  /* Retry on CI only */
  retries: process.env.CI ? 2 : 0,
  /* In CI the worker count comes from the workflow matrix; scenarios whose
   * tests share mutable state (entra-id: real AAD tenant, tight-budget:
   * shared per-user budget) must stay at 1. */
  workers: process.env.CI ? Number(process.env.PW_WORKERS ?? "1") : undefined,
  /* Blob reporter on CI so sharded jobs can be merged into one HTML report. */
  reporter: process.env.CI
    ? "blob"
    : selected
      ? [["html", { outputFolder: path.join(selected.state, "report") }]]
      : "html",
  /* Shared settings for all the projects below. See https://playwright.dev/docs/api/class-testoptions. */
  use: {
    /* Base URL to use in actions like `await page.goto('/')`. */
    baseURL: baseUrl,
    ignoreHTTPSErrors:
      !!selected || baseUrl.startsWith("https://app.erato.internal"),

    /* Collect trace when retrying the failed test. See https://playwright.dev/docs/trace-viewer */
    trace: "on-first-retry",
    contextOptions: {
      // Required for our local auth setup
      // permissions: ['http://0.0.0.0:*/*']
    },
  },

  /* Configure projects for major browsers */
  /* Projects are organized by test scenario with dedicated setup projects.
   * Each scenario has its own setup project that switches to the required k3d scenario.
   * Tests depend on their scenario's setup project to ensure the correct environment.
   */
  projects: [
    // Authentication setup - runs first
    { name: "setup", testMatch: /\/auth\.setup\.ts/ },

    // Scenario setup projects
    ...buildScenarioSetupProjects(standardScenarios),

    // Entra ID authentication setup - runs independently using Entra ID credentials
    { name: "setup-entra-id-auth", testMatch: /entra-id\.auth\.setup\.ts/ },

    // Entra ID scenario setup - switches to entra-id scenario
    {
      name: "setup-entra-id",
      testMatch: /entra-id\.setup\.ts/,
      use: {
        storageState: path.join(authDir, "entra-id.json"),
      },
      dependencies: ["setup-entra-id-auth"],
    },

    ...standardScenarios.flatMap((scenario) =>
      buildScenarioProjects({
        scenarioName: scenario.name,
        storageState: scenario.storageState,
        setupDependency: `setup-${scenario.name}`,
      }),
    ),
    ...buildScenarioProjects({
      scenarioName: entraIdScenario.name,
      storageState: entraIdScenario.storageState,
      setupDependency: entraIdScenario.setupDependency,
    }),

    // TODO: Currently deactivated, because there are issues with using `0.0.0.0` as host during auth flow
    // {
    //   name: 'webkit',
    //   use: { ...devices['Desktop Safari'] },
    // },

    /* Test against mobile viewports. */
    // {
    //   name: 'Mobile Chrome',
    //   use: { ...devices['Pixel 5'] },
    // },
    // {
    //   name: 'Mobile Safari',
    //   use: { ...devices['iPhone 12'] },
    // },

    /* Test against branded browsers. */
    // {
    //   name: 'Microsoft Edge',
    //   use: { ...devices['Desktop Edge'], channel: 'msedge' },
    // },
    // {
    //   name: 'Google Chrome',
    //   use: { ...devices['Desktop Chrome'], channel: 'chrome' },
    // },
  ].filter(
    (project) =>
      !scenarioName ||
      [
        "setup-" + scenarioName,
        "chromium-" + scenarioName,
        "firefox-" + scenarioName,
        scenarioName === "entra-id" ? "setup-entra-id-auth" : "setup",
      ].includes(project.name),
  ),

  /* Run your local dev server before starting the tests */
  // webServer: {
  //   command: 'npm run start',
  //   url: 'http://127.0.0.1:3000',
  //   reuseExistingServer: !process.env.CI,
  // },
});
