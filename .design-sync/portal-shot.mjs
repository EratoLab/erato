// design-sync helper: full-viewport captures for PORTAL stories (dialogs, menus,
// toasts) that compare.mjs reports as `sb-error: no storybook root content` -
// they render into document.body, outside #storybook-root, so the harness sees an
// empty root. This screenshots the whole viewport on BOTH sides for manual grading.
// Run from the repo root (after a build):
//   node .design-sync/portal-shot.mjs <Component> <storyId>:<ExportName> [...]
// Writes ds-bundle/_screenshots/portal/<Component>__<Export>__{sb,ds}.png
import { chromium } from '../.ds-sync/node_modules/playwright/index.mjs';
import { serveDir } from '../.ds-sync/storybook/http-serve.mjs';
import { mkdirSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const [comp, ...pairs] = process.argv.slice(2);
const group = readdirSync('ds-bundle/components').find((g) => existsSync(join('ds-bundle/components', g, comp, `${comp}.html`)));
if (!group) throw new Error(`no ds-bundle/components/*/${comp}/${comp}.html`);
const outDir = 'ds-bundle/_screenshots/portal';
mkdirSync(outDir, { recursive: true });
const listen = (dir) => serveDir(dir); // resolves { srv, port }
const sb = await listen('.design-sync/sb-reference');
const ds = await listen('ds-bundle');
const browser = await chromium.launch();
const vp = { width: 900, height: 700 };
for (const pair of pairs) {
  const [id, exp] = pair.split(':');
  const p1 = await browser.newPage({ viewport: vp, reducedMotion: 'reduce' });
  await p1.goto(`http://127.0.0.1:${sb.port}/iframe.html?id=${encodeURIComponent(id)}&viewMode=story`, { waitUntil: 'networkidle' }).catch(() => {});
  await p1.waitForTimeout(1500);
  await p1.screenshot({ path: join(outDir, `${comp}__${exp}__sb.png`), animations: 'disabled' });
  const p2 = await browser.newPage({ viewport: vp, reducedMotion: 'reduce' });
  await p2.goto(`http://127.0.0.1:${ds.port}/components/${group}/${comp}/${comp}.html?story=${encodeURIComponent(exp)}`, { waitUntil: 'networkidle' }).catch(() => {});
  await p2.waitForTimeout(1500);
  await p2.screenshot({ path: join(outDir, `${comp}__${exp}__ds.png`), animations: 'disabled' });
  await p1.close(); await p2.close();
  console.log(`${comp} ${exp}: ${outDir}/${comp}__${exp}__{sb,ds}.png`);
}
await browser.close();
sb.srv.close(); ds.srv.close();
