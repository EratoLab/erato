import { spawnSync } from "node:child_process";

const ids = [...new Set(process.argv.slice(2))];
if (!ids.length) {
  console.error("Usage: pnpm storybook:screenshots STORY_ID [STORY_ID ...]");
  process.exit(1);
}
for (const [directory, args] of [
  ["../../frontend/", ["build-storybook"]],
  [
    "../",
    ["exec", "playwright", "test", "-c", "playwright.storybook.config.ts"],
  ],
]) {
  const run = spawnSync("pnpm", args, {
    cwd: new URL(directory, import.meta.url),
    env: { ...process.env, STORYBOOK_CAPTURE_IDS: JSON.stringify(ids) },
    stdio: "inherit",
  });
  if (run.error) throw run.error;
  if (run.status !== 0) process.exit(run.status ?? 1);
}
