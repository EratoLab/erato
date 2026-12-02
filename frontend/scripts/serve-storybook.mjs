import { fileURLToPath, URL } from "node:url";
import { preview } from "vite";

// Serve only built files so missing theme assets and API routes return 404.
await preview({
  root: fileURLToPath(new URL("../", import.meta.url)),
  configFile: false,
  appType: "mpa",
  build: { outDir: "storybook-static" },
  preview: { host: "127.0.0.1", port: 6198, strictPort: true },
});
