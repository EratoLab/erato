import postcss from "postcss";
import { describe, expect, it } from "vitest";

import appLayout from "./appLayout.mjs";

// Whitespace aside: a copy goes in without the original's line break.
const run = async (css: string) =>
  (await postcss([appLayout()]).process(css, { from: undefined })).css
    .replace(/\s+/g, " ")
    .replace(/\}@/g, "} @");

describe("width rules follow the app's arrangement", () => {
  it("keeps a rule behind min-width out of the regular arrangement", async () => {
    expect(
      await run("@media (min-width: 640px) { .a, :root { color: red } }"),
    ).toBe(
      '@media (min-width: 640px) { :where(:root:not([data-app-layout="regular"])) .a, :root:where(:not([data-app-layout="regular"])) { color: red } }',
    );
  });

  it("adds a rule behind max-width to the regular arrangement", async () => {
    expect(
      await run(
        "@media (max-width: 639.98px) { @media (hover: none) { .a { color: red } } }",
      ),
    ).toBe(
      '@media (max-width: 639.98px) { @media (hover: none) { .a { color: red } } } @media (hover: none) { :where(:root[data-app-layout="regular"]) .a { color: red } }',
    );
  });

  it("keeps the other conditions of a max-width query", async () => {
    expect(
      await run(
        "@media (max-width: 40rem) and (pointer: fine) { .a { color: red } }",
      ),
    ).toBe(
      '@media (max-width: 40rem) and (pointer: fine) { .a { color: red } } @media (pointer: fine) { :where(:root[data-app-layout="regular"]) .a { color: red } }',
    );
  });

  it("leaves other media queries alone", async () => {
    const css = "@media (prefers-color-scheme: dark) { .a { color: red } }";
    expect(await run(css)).toBe(css);
  });
});
