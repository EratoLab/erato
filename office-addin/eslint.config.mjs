import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

import { FlatCompat } from "@eslint/eslintrc";
import js from "@eslint/js";
import typescriptPlugin from "@typescript-eslint/eslint-plugin";
import typescriptParser from "@typescript-eslint/parser";
import importPlugin from "eslint-plugin-import";
import linguiPlugin from "eslint-plugin-lingui";

import { unlocalizedStringsOptions } from "../frontend/eslint/lingui-unlocalized-strings.mjs";
import { themableGeometryConfig } from "../frontend/eslint/themable-geometry.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

/**
 * The frontend's options, plus what the add-in's host code names that is never shown: Office.js
 * event names and requirement sets, Microsoft Graph scopes, facet and reason ids, routes and
 * manifest files, and the messages of errors it throws for its own logs.
 */
const addinUnlocalizedStringsOptions = {
  ...unlocalizedStringsOptions,
  ignoreNames: [...unlocalizedStringsOptions.ignoreNames, "bodyClassName"],
  ignoreFunctions: [
    ...unlocalizedStringsOptions.ignoreFunctions,
    "[A-Za-z]*Error",
    "fail",
    "lazy",
    "warnListenerThrew",
    "Office\\.context\\.requirements\\.isSetSupported",
    "window\\.open",
    "RegExp",
  ],
  ignore: [
    ...unlocalizedStringsOptions.ignore,
    // snake_case and camelCase ids: facets, reasons, statuses, tabs, tokens
    "^[a-z][a-z0-9]*(?:_[a-z0-9]+)+:?$",
    "^[a-z]+_$",
    "^[a-z]+(?:[A-Z][a-z0-9]*)+$",
    // PascalCase identifiers: Office.js events, requirement sets, error names
    "^[A-Z][a-z0-9]+(?:[A-Z][a-z0-9]*)+$",
    // Microsoft Graph scopes
    "^[A-Z][A-Za-z]+(?:\\.[A-Z][A-Za-z]+)+$",
    // routes, API paths and module paths
    "^\\.?/",
    // manifest and package files, and MIME types
    "^[\\w./-]+\\.(?:xml|json|zip|docx|html)$",
    "^[a-z]+/[a-z0-9.+-]+(?:;.*)?$",
    // what the add-in tells the server it is
    "^Microsoft (?:Excel|Office|PowerPoint|Word) add-in$",
    "^Microsoft Teams tab$",
    // developer messages of timeouts the add-in logs
    "timed out after",
    // suffixes of element and toast ids, digests and auth headers
    "^-[a-z-]+$",
    "^SHA-256$",
    "^Bearer $",
  ],
};

const compat = new FlatCompat({
  baseDirectory: __dirname,
  recommendedConfig: js.configs.recommended,
});

/** @type {import("eslint").Linter.FlatConfig[]} */
const eslintConfig = [
  {
    ignores: ["dist/**/*", "node_modules/**/*", ".pnpm-store/**/*"],
  },
  ...compat.extends(
    "eslint:recommended",
    "plugin:react/recommended",
    "plugin:react/jsx-runtime",
    "plugin:react-hooks/recommended",
    "plugin:jsx-a11y/recommended",
  ),
  {
    languageOptions: {
      globals: {
        Office: "readonly",
        __OFFICE_JS_RUNTIME_PATH__: "readonly",
        OfficeRuntime: "readonly",
        Word: "readonly",
        PowerPoint: "readonly",
        React: "readonly",
        JSX: "readonly",
        URL: "readonly",
        atob: "readonly",
        btoa: "readonly",
        console: "readonly",
        document: "readonly",
        fetch: "readonly",
        localStorage: "readonly",
        navigator: "readonly",
        process: "readonly",
        setInterval: "readonly",
        clearInterval: "readonly",
        setTimeout: "readonly",
        clearTimeout: "readonly",
        window: "readonly",
        __dirname: "readonly",
      },
    },
    settings: {
      react: {
        version: "detect",
      },
      "import/resolver": {
        typescript: {
          alwaysTryTypes: true,
        },
        node: {
          extensions: [".js", ".jsx", ".ts", ".tsx"],
        },
      },
    },
  },
  {
    files: ["src/**/*.ts", "src/**/*.tsx", "vite.config.ts"],
    languageOptions: {
      parser: typescriptParser,
      parserOptions: {
        ecmaFeatures: { jsx: true },
        ecmaVersion: 2020,
        project: "./tsconfig.json",
        sourceType: "module",
      },
    },
    plugins: {
      "@typescript-eslint": typescriptPlugin,
      import: importPlugin,
      lingui: linguiPlugin,
    },
    rules: {
      "@typescript-eslint/consistent-type-imports": [
        "warn",
        { prefer: "type-imports" },
      ],
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/no-floating-promises": "error",
      "@typescript-eslint/no-misused-promises": "error",
      "@typescript-eslint/no-unnecessary-type-assertion": "error",
      "@typescript-eslint/no-unused-vars": [
        "error",
        {
          args: "none",
          argsIgnorePattern: "^_",
          varsIgnorePattern: "^_",
        },
      ],
      "import/no-duplicates": "error",
      "import/order": [
        "warn",
        {
          groups: [
            "builtin",
            "external",
            "internal",
            ["parent", "sibling"],
            "index",
            "object",
            "type",
          ],
          "newlines-between": "always",
          alphabetize: { order: "asc" },
        },
      ],
      "no-unused-vars": "off",
      "no-control-regex": "off",
      "react/jsx-no-target-blank": "error",
      "react/no-danger": "error",
      "react/prop-types": "off",
    },
  },
  // Lingui i18n rules - user-facing files only, with the frontend's options. Model-facing text
  // (tool results, receipts, prompts) and file formats live under utils/ and stay English on
  // purpose; the card's own words, which do live there, are listed after this block.
  {
    files: ["src/**/*.ts", "src/**/*.tsx"],
    ignores: [
      "src/**/*.test.*",
      "src/**/*.spec.*",
      "src/**/__tests__/**/*",
      "src/**/__mocks__/**/*",
      "src/test/**/*",
      "src/**/*.stories.*",
      "src/**/utils/**/*",
      "src/providers/**/*",
      "src/config/**/*",
      "src/**/types/**/*",
      "src/**/*.d.ts",
      "src/locales/**/*",
    ],
    plugins: { lingui: linguiPlugin },
    rules: {
      "lingui/no-unlocalized-strings": ["warn", addinUnlocalizedStringsOptions],
    },
  },
  // What the PowerPoint card says about a change, which a user reads.
  {
    files: [
      "src/powerpoint/utils/powerpointApprovalPreview.ts",
      "src/powerpoint/utils/powerpointCardText.ts",
      "src/powerpoint/utils/powerpointCardView.ts",
      "src/powerpoint/utils/powerpointShapeLabel.ts",
    ],
    plugins: { lingui: linguiPlugin },
    rules: {
      "lingui/no-unlocalized-strings": ["warn", addinUnlocalizedStringsOptions],
    },
  },

  // Themable corner geometry - shared with the frontend so the two cannot drift
  themableGeometryConfig({
    files: ["src/**/*.ts", "src/**/*.tsx", "vite.config.ts"],
  }),

  {
    files: ["src/core/**/*.ts", "src/core/**/*.tsx"],
    rules: {
      "import/no-restricted-paths": [
        "error",
        {
          zones: [
            {
              target: "./src/core",
              from: "./src",
              except: ["./core"],
              message:
                "Host-neutral core files must receive host behavior through explicit components or props.",
            },
          ],
        },
      ],
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: [
                "**/OfficeProvider",
                "**/Outlook*",
                "**/outlook/**",
                "**/sessionPolicy/**",
                "**/useOutlook*",
                "**/Teams*",
                "**/teams/**",
                "@microsoft/teams-js",
                "**/Word*",
                "**/word/**",
                "**/Excel*",
                "**/excel/**",
                "**/PowerPoint*",
                "**/powerpoint/**",
              ],
              message:
                "Host-neutral core files must receive host behavior through explicit components or props.",
            },
          ],
        },
      ],
      "no-restricted-globals": [
        "error",
        {
          name: "Office",
          message: "Office.js is owned by the Office.js host compositions.",
        },
        {
          name: "OfficeRuntime",
          message: "Office.js is owned by the Office.js host compositions.",
        },
      ],
    },
  },
  {
    files: [
      "src/hooks/**/*.ts",
      "src/hooks/**/*.tsx",
      "src/providers/**/*.ts",
      "src/providers/**/*.tsx",
      "src/utils/**/*.ts",
      "src/utils/**/*.tsx",
      "src/auth/**/*.ts",
    ],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: [
                "**/outlook/**",
                "!**/test/mocks/outlook/**",
                "**/teams/**",
                "!**/test/mocks/teams/**",
                "**/word/**",
                "!**/test/mocks/word/**",
                "**/excel/**",
                "!**/test/mocks/excel/**",
                "**/powerpoint/**",
                "!**/test/mocks/powerpoint/**",
              ],
              message:
                "The shared ring must not depend on a host module; move shared code out or invert the dependency.",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["src/teams/**/*.ts", "src/teams/**/*.tsx"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: [
                "**/OfficeProvider",
                "**/OfficeThemeProvider",
                "**/Outlook*",
                "**/outlook/**",
                "**/sessionPolicy/**",
                "**/useOffice*",
                "**/useOutlook*",
                "**/Word*",
                "**/word/**",
                "**/Excel*",
                "**/excel/**",
                "**/PowerPoint*",
                "**/powerpoint/**",
              ],
              message:
                "The Teams composition is a peer of the other host compositions: only one host SDK and one set of registry overrides per document.",
            },
          ],
        },
      ],
      "no-restricted-globals": [
        "error",
        {
          name: "Office",
          message: "Office.js is owned by the Office.js host compositions.",
        },
        {
          name: "OfficeRuntime",
          message: "Office.js is owned by the Office.js host compositions.",
        },
      ],
    },
  },
  {
    files: ["src/outlook/**/*.ts", "src/outlook/**/*.tsx"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: [
                "**/Teams*",
                "**/teams/**",
                "@microsoft/teams-js",
                "**/Word*",
                "**/word/**",
                "**/Excel*",
                "**/excel/**",
                "**/PowerPoint*",
                "**/powerpoint/**",
              ],
              message:
                "The Outlook composition is a peer of the other host compositions: only one host SDK and one set of registry overrides per document.",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["src/word/**/*.ts", "src/word/**/*.tsx"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: [
                "**/Outlook*",
                "**/outlook/**",
                "**/sessionPolicy/**",
                "**/useOutlook*",
                "**/Teams*",
                "**/teams/**",
                "@microsoft/teams-js",
                "**/Excel*",
                "**/excel/**",
                "**/PowerPoint*",
                "**/powerpoint/**",
              ],
              message:
                "The Word composition is a peer of the other host compositions: only one host SDK and one set of registry overrides per document.",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["src/excel/**/*.ts", "src/excel/**/*.tsx"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: [
                "**/Outlook*",
                "**/outlook/**",
                "**/sessionPolicy/**",
                "**/useOutlook*",
                "**/Teams*",
                "**/teams/**",
                "@microsoft/teams-js",
                "**/Word*",
                "**/word/**",
                "**/PowerPoint*",
                "**/powerpoint/**",
              ],
              message:
                "The Excel composition is a peer of the other host compositions: only one host SDK and one set of registry overrides per document.",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["src/powerpoint/**/*.ts", "src/powerpoint/**/*.tsx"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: [
                "**/Outlook*",
                "**/outlook/**",
                "**/sessionPolicy/**",
                "**/useOutlook*",
                "**/Teams*",
                "**/teams/**",
                "@microsoft/teams-js",
                "**/Word*",
                "**/word/**",
                "**/Excel*",
                "**/excel/**",
              ],
              message:
                "The PowerPoint composition is a peer of the other host compositions: only one host SDK and one set of registry overrides per document.",
            },
          ],
        },
      ],
    },
  },
];

export default eslintConfig;
