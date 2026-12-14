import { dirname } from "path";
import { fileURLToPath } from "url";
import { FlatCompat } from "@eslint/eslintrc";
import typescriptParser from "@typescript-eslint/parser";
import typescriptPlugin from "@typescript-eslint/eslint-plugin";
import linguiPlugin from "eslint-plugin-lingui";
import importPlugin from "eslint-plugin-import";
import js from "@eslint/js";

import { unlocalizedStringsOptions } from "./eslint/lingui-unlocalized-strings.mjs";
import { themableGeometryConfig } from "./eslint/themable-geometry.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const compat = new FlatCompat({
  baseDirectory: __dirname,
  recommendedConfig: js.configs.recommended,
});

/** @type {import('eslint').Linter.FlatConfig[]} */
const eslintConfig = [
  {
    ignores: [
      "src/lib/generated/**/*",
      "src/locales/**/*.ts", // Ignore generated Lingui translation files
      // "src/stories/**/*",
      ".next/**/*", // Old Next.js build directory
      "dist/**/*", // Vite build output
      "dist-library/**/*", // Library build output
      "dist-package/**/*", // Packed library tarball output
      "node_modules/**/*",
      "out/**/*",
      "storybook-static/**/*",
      "src/customer/components/**/*", // Local customer component overrides
      ".pnpm-store/**/*", // pnpm store directory
      "src/hooks/chat/__tests__/useChatHistory.test.tsx",
    ],
  },
  // Base configuration for all files - Updated for Vite/React instead of Next.js
  ...compat.extends(
    "eslint:recommended",
    "plugin:react/recommended",
    "plugin:react/jsx-runtime", // For React 17+ JSX transform
    "plugin:react-hooks/recommended",
    "plugin:jsx-a11y/recommended",
    "plugin:tailwindcss/recommended",
  ),

  // Global browser environment configuration
  {
    languageOptions: {
      globals: {
        // Browser globals
        window: "readonly",
        document: "readonly",
        console: "readonly",
        localStorage: "readonly",
        sessionStorage: "readonly",
        fetch: "readonly",
        setTimeout: "readonly",
        clearTimeout: "readonly",
        setInterval: "readonly",
        clearInterval: "readonly",
        requestAnimationFrame: "readonly",
        navigator: "readonly",

        // Node.js globals for scripts and configs
        process: "readonly",
        global: "readonly",
        __dirname: "readonly",
        require: "readonly",
        module: "readonly",

        // Testing globals
        describe: "readonly",
        it: "readonly",
        test: "readonly",
        expect: "readonly",
        beforeEach: "readonly",
        afterEach: "readonly",
        beforeAll: "readonly",
        afterAll: "readonly",
        jest: "readonly",

        // TypeScript/React globals
        React: "readonly",
        JSX: "readonly",
        NodeJS: "readonly",
        HTMLElement: "readonly",
      },
    },
    settings: {
      react: {
        version: "detect", // Automatically detect React version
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

  // Storybook configuration - less strict
  {
    files: [".storybook/**/*.ts", ".storybook/**/*.tsx"],
    languageOptions: {
      parser: typescriptParser,
      parserOptions: {
        ecmaFeatures: { jsx: true },
        ecmaVersion: 2020,
        sourceType: "module",
      },
    },
    plugins: {
      "@typescript-eslint": typescriptPlugin,
    },
    rules: {
      // Basic TypeScript rules for Storybook
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_" },
      ],
      "@typescript-eslint/explicit-module-boundary-types": "off",
      "@typescript-eslint/no-explicit-any": "off",
      "@typescript-eslint/no-floating-promises": "off",
    },
  },

  // TypeScript specific configuration (general rules for all TS files)
  {
    files: ["src/**/*.ts", "src/**/*.tsx"],
    languageOptions: {
      parser: typescriptParser,
      parserOptions: {
        project: "./tsconfig.json",
        ecmaFeatures: { jsx: true },
        ecmaVersion: 2020,
        sourceType: "module",
      },
    },
    plugins: {
      "@typescript-eslint": typescriptPlugin,
      import: importPlugin,
    },
    rules: {
      // Basic TypeScript rules
      "@typescript-eslint/no-unused-vars": [
        "error",
        {
          argsIgnorePattern: "^_",
          varsIgnorePattern: "^_",
          // Allow unused parameters in function signatures (common in interfaces/types)
          args: "none",
        },
      ],
      // Turn off base rule in favor of TypeScript rule
      "no-unused-vars": "off",
      "@typescript-eslint/explicit-module-boundary-types": "off",
      "@typescript-eslint/no-explicit-any": "error",

      // React specific rules
      "react/prop-types": "off", // TypeScript handles this better
      "react/jsx-uses-react": "off", // Not needed in React 17+
      "react/react-in-jsx-scope": "off", // Not needed in React 17+
      "react/no-danger": "error", // Prevent dangerous HTML injection
      "react/jsx-no-target-blank": "error", // Security for _blank links

      // React hooks rules
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "warn",

      // Type checking rules - these catch actual runtime bugs
      "@typescript-eslint/no-unnecessary-type-assertion": "error",
      "@typescript-eslint/no-floating-promises": "error",
      "@typescript-eslint/await-thenable": "error",
      "@typescript-eslint/no-misused-promises": "error",
      "@typescript-eslint/no-for-in-array": "error",
      "@typescript-eslint/restrict-plus-operands": "error",
      "@typescript-eslint/restrict-template-expressions": "error",
      "@typescript-eslint/unbound-method": "error",

      // Additional TypeScript safety rules
      "@typescript-eslint/prefer-optional-chain": "warn",
      "@typescript-eslint/prefer-nullish-coalescing": "warn",
      "@typescript-eslint/no-unnecessary-condition": "warn",
      "@typescript-eslint/no-non-null-assertion": "warn",
      "@typescript-eslint/consistent-type-imports": [
        "warn",
        { prefer: "type-imports" },
      ],

      // Import rules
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
    },
  },

  // Lingui i18n rules - ONLY for user-facing files
  {
    files: ["src/**/*.ts", "src/**/*.tsx"],
    ignores: [
      // Test files
      "src/**/*.test.*",
      "src/**/*.spec.*",
      "src/**/__tests__/**/*",
      "src/**/__mocks__/**/*",
      "src/**/test/**/*",
      "src/**/tests/**/*",

      // Storybook files
      "src/**/*.stories.*",
      "src/**/stories/**/*",
      "src/.storybook/**/*",

      // Mock and utility files that aren't user-facing
      "src/**/mocks/**/*",
      "src/**/mock/**/*",
      "src/test/**/*",

      // Config and setup files
      "src/config/**/*",
      "src/utils/**/*", // Often contains dev utilities
      "src/lib/generated/**/*",
      "src/lib/setupTests.ts", // Test setup
      "src/lib/i18n.ts", // i18n setup itself
      "src/locales/**/*", // Translation files themselves

      // Provider files (often contain dev-oriented strings)
      "src/providers/**/*",

      // Type definition files (usually don't contain user strings)
      "src/**/types/**/*",
      "src/**/*.d.ts",

      // Deep hook files with mostly dev/debug strings
      "src/hooks/**/handlers/**/*", // Event handlers with debug strings
      "src/hooks/**/store/**/*", // State management with debug strings
    ],
    plugins: {
      lingui: linguiPlugin,
    },
    rules: {
      // Lingui i18n rules - detect hardcoded strings in user-facing code only
      "lingui/no-unlocalized-strings": ["warn", unlocalizedStringsOptions],
      "lingui/no-single-variables-to-translate": "error",
      "lingui/no-expression-in-message": "error",
      "lingui/no-single-tag-to-translate": "error",
      "lingui/no-trans-inside-trans": "error",
    },
  },

  // Themable corner geometry - every rendered surface, tests and stories aside
  themableGeometryConfig({
    files: ["src/**/*.tsx"],
    ignores: [
      "src/**/*.test.tsx",
      "src/**/*.spec.tsx",
      "src/**/__tests__/**/*",
      "src/**/__mocks__/**/*",
      "src/test/**/*",
      "src/**/*.stories.tsx",
      "src/stories/**/*",
    ],
  }),

  // Customer examples - allow hardcoded strings without Lingui
  {
    files: ["src/customer/examples/**/*"],
    rules: {
      "lingui/no-unlocalized-strings": "off",
    },
  },

  // Favicon composition - SVG markup, selectors and media queries, no UI text
  {
    files: ["src/lib/favicon/**/*"],
    rules: {
      "lingui/no-unlocalized-strings": "off",
    },
  },

  // Word plan model - OOXML names, namespaces and parser paths, no UI text.
  // It validates untrusted model JSON and document XML, so runtime checks the
  // types call unnecessary are deliberate, and XML 1.0 forbids the control
  // characters its patterns reject.
  {
    files: ["src/lib/wordReview/**/*"],
    rules: {
      "lingui/no-unlocalized-strings": "off",
      "no-control-regex": "off",
      "@typescript-eslint/no-unnecessary-condition": "off",
      "@typescript-eslint/no-non-null-assertion": "off",
      "@typescript-eslint/prefer-nullish-coalescing": "off",
    },
  },

  // Test files configuration - more lenient rules for testing needs
  {
    files: [
      "src/**/*.test.ts",
      "src/**/*.test.tsx",
      "src/**/*.spec.ts",
      "src/**/*.spec.tsx",
      "src/**/__tests__/**/*",
      "src/**/__mocks__/**/*",
      "src/**/test/**/*",
      "src/**/tests/**/*",
    ],
    languageOptions: {
      parser: typescriptParser,
      parserOptions: {
        project: "./tsconfig.json",
        ecmaFeatures: { jsx: true },
        ecmaVersion: 2020,
        sourceType: "module",
      },
    },
    plugins: {
      "@typescript-eslint": typescriptPlugin,
      import: importPlugin,
    },
    rules: {
      // Allow any types in test files for mocking purposes
      "@typescript-eslint/no-explicit-any": "off",

      // Allow import() type annotations in test mocks
      "@typescript-eslint/consistent-type-imports": "off",

      // More lenient rules for test files
      "@typescript-eslint/no-unused-vars": [
        "error",
        {
          argsIgnorePattern: "^_",
          varsIgnorePattern: "^_",
          args: "none",
        },
      ],
      "@typescript-eslint/explicit-module-boundary-types": "off",
      "@typescript-eslint/no-floating-promises": "off", // Tests often have floating promises
      "@typescript-eslint/unbound-method": "off", // Common in test mocks
      "@typescript-eslint/no-non-null-assertion": "off", // Sometimes needed in tests

      // Keep important safety rules even in tests
      "@typescript-eslint/no-unnecessary-type-assertion": "error",
      "@typescript-eslint/await-thenable": "error",
      "@typescript-eslint/no-misused-promises": "error",

      // React rules still apply
      "react/prop-types": "off",
      "react/jsx-uses-react": "off",
      "react/react-in-jsx-scope": "off",

      // Import rules with relaxed ordering for test files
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
    },
  },
];

export default eslintConfig;
