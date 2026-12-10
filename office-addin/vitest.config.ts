import { defineConfig } from "vitest/config";
import path from "node:path";
import { lingui } from "@lingui/vite-plugin";
import react from "@vitejs/plugin-react";

import { unpackOfficeJsRuntime } from "./vendor/office-js/runtime.mjs";

const { version } = unpackOfficeJsRuntime(
  path.resolve(__dirname, "node_modules/.cache/office-js-runtime"),
);

export default defineConfig({
  server: { fs: { allow: [path.resolve(__dirname, "..")] } },
  define: {
    __OFFICE_JS_RUNTIME_PATH__: JSON.stringify(`office-js/${version}`),
  },
  plugins: [
    react({
      babel: {
        plugins: ["@lingui/babel-plugin-lingui-macro"],
      },
    }),
    lingui({ configPath: "../frontend/lingui.config.ts" }),
  ],
  test: {
    environment: "jsdom",
    include: ["**/*.test.{ts,tsx}"],
    setupFiles: ["./src/test/setupOffice.ts"],
  },
});
