import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

// What `data-virtual-keyboard` (useVirtualKeyboardViewport) does: jsdom loads
// no CSS, so the rules are read here.
const css = readFileSync(
  join(process.cwd(), "src/styles/globals.css"),
  "utf8",
).replace(/\/\*[\s\S]*?\*\//g, " ");
const rules = [
  ...css.matchAll(/([^{}]*\[data-virtual-keyboard[^{}]*)\{([^}]*)\}/g),
].map((match) => ({
  selector: match[1].replace(/\s+/g, " ").trim(),
  body: match[2].replace(/\s/g, ""),
}));

describe("the stylesheet's keyboard rules", () => {
  it("resize the page and its bottom safe area only while it is open", () => {
    const pageRules = rules
      .map(({ selector }) => selector)
      .filter(
        (selector) =>
          selector.endsWith(".app-viewport") ||
          /^:root\[data-virtual-keyboard(="[a-z]+")?\]$/.test(selector),
      );
    expect(pageRules).toEqual([
      ':root[data-virtual-keyboard="open"]',
      ':root[data-virtual-keyboard="open"] .app-viewport',
    ]);
  });

  it("keep the layers over the page above the keyboard either way", () => {
    for (const layer of [
      ".viewport-layer)",
      ".viewport-layer-top",
      ".viewport-layer-bottom",
    ]) {
      const rule = rules.find(
        ({ selector }) =>
          selector.endsWith(layer) &&
          selector.startsWith(":root[data-virtual-keyboard] "),
      );
      expect(rule, layer).toBeDefined();
    }
  });

  it("let the layers stop at a covering keyboard without the home indicator's gap", () => {
    const covers = rules.find(({ selector }) =>
      selector.startsWith(':root[data-virtual-keyboard="covers"]'),
    );
    expect(covers?.selector).toContain(".viewport-layer-bottom");
    expect(covers?.body).toBe("--safe-area-bottom:0px;");
  });
});
