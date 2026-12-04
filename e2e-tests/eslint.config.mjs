import tsParser from "@typescript-eslint/parser";
import playwright from "eslint-plugin-playwright";

export default [
  {
    ignores: [
      "tests-examples/**",
      "node_modules/**",
      "playwright-report/**",
      "test-results/**",
    ],
  },
  {
    files: [
      "tests/**/*.ts",
      "storybook/**/*.ts",
      "playwright.storybook.config.ts",
      "storybook-welcome-layout/**/*.ts",
      "storybook-chip-retune/**/*.ts",
      "storybook-tabrail-retune/**/*.ts",
      "storybook-composer-context-fixes/**/*.ts",
      "storybook-composer-context-lane/**/*.ts",
      "storybook-word-context-chips/**/*.ts",
      "storybook-outlook-context-chips/**/*.ts",
      "storybook-teams-context-chips/**/*.ts",
      "storybook-word-comments-notices-audio/**/*.ts",
      "storybook-pptx-preview/**/*.ts",
    ],
    languageOptions: { parser: tsParser },
    plugins: { playwright },
    rules: {
      "playwright/missing-playwright-await": "error",
      // Sleeps are never synchronization: wait on an observable (response,
      // rendered state, stream frame) instead. Bounded absence-window
      // exceptions carry a justified disable comment.
      "playwright/no-wait-for-timeout": "error",
    },
  },
];
