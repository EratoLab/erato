import { mkdir, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { test } from "@playwright/test";
import { renderStory, stories } from "./story";

const output = new URL("../../frontend/storybook-report/", import.meta.url);
const escape = (value: string) =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

function parameterTable(caption: string, entries: [string, string][]) {
  if (!entries.length) return "";
  const rows = entries.map(
    ([key, value]) =>
      `<tr><th scope="row">${escape(key)}</th><td><code>${escape(value)}</code></td></tr>`,
  );
  return `<table><caption>${caption}</caption><tbody>${rows.join("\n")}</tbody></table>`;
}

test("capture selected stories", async ({ browser, baseURL }) => {
  const ids: string[] = JSON.parse(process.env.STORYBOOK_CAPTURE_IDS!);
  test.setTimeout(60_000 * ids.length);
  const selected = ids.map((id) => {
    const story = stories.find((entry) => entry.id === id);
    if (!story) throw new Error(`Unknown story ID: ${id}`);
    return story;
  });
  await mkdir(output, { recursive: true });
  const sections: string[] = [];
  for (const { id, title, name } of selected) {
    await test.step(id, async () => {
      const page = await browser.newPage({
        baseURL,
        viewport: { width: 1280, height: 720 },
      });
      try {
        await renderStory(page, id);
        const capture = await page.evaluate(async () => {
          await document.fonts.ready;
          const preview = (
            window as typeof window & {
              __STORYBOOK_PREVIEW__: {
                currentRender: {
                  storyContext(): {
                    args: Record<string, unknown>;
                    globals: { theme: string; locale: string };
                    parameters: { docs?: { description?: { story?: string } } };
                  };
                };
              };
            }
          ).__STORYBOOK_PREVIEW__;
          const context = preview.currentRender.storyContext();
          const { theme, locale } = context.globals;
          const details = context.parameters.docs?.description?.story;
          const args = Object.entries(context.args)
            .filter(([, value]) =>
              ["string", "boolean", "number"].includes(typeof value),
            )
            .map(([key, value]): [string, string] => [key, String(value)]);
          return {
            details,
            args,
            theme: document.documentElement.dataset.theme || theme || "light",
            locale,
            viewport: `${window.innerWidth} × ${window.innerHeight}`,
          };
        });
        const filename = encodeURIComponent(id) + ".png";
        await page.screenshot({
          path: fileURLToPath(new URL(filename, output)),
          animations: "disabled",
        });
        const label = escape(`${title} / ${name}`);
        const settings = parameterTable("Capture settings", [
          ["Theme", capture.theme],
          ["Locale", capture.locale],
          ["Viewport", capture.viewport],
        ]);
        sections.push(`<section>
          <h2>${label}</h2>
          ${capture.details ? `<p>${escape(capture.details)}</p>` : ""}
          <div class="parameters">${parameterTable("Story arguments", capture.args)}${settings}</div>
          <img src="${filename}" alt="${label}">
        </section>`);
      } finally {
        await page.close();
      }
    });
  }
  await writeFile(
    new URL("index.html", output),
    `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Storybook captures</title>
    <style>
      body { font: 1rem/1.5 system-ui; max-width: 80rem; margin: auto; padding: 2rem; }
      section { margin-bottom: 3rem; }
      .parameters { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 20rem), 1fr)); gap: 1.5rem; align-items: start; margin: 1rem 0; }
      table { width: 100%; border-collapse: collapse; text-align: left; }
      caption { text-align: left; font-weight: 650; padding-bottom: .4rem; }
      th, td { padding: .35rem .65rem; border-bottom: 1px solid #ddd; overflow-wrap: anywhere; vertical-align: top; }
      th { background: #f5f5f5; font-weight: 500; }
      img { box-sizing: border-box; max-width: 100%; height: auto; border: 1px solid #ddd; }
    </style><h1>Storybook captures</h1>${sections.join("\n")}</html>`,
  );
  console.log(fileURLToPath(new URL("index.html", output)));
});
