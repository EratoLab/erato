import { afterEach, describe, expect, it, vi } from "vitest";

import { paintedOver, themeColor, toHex } from "./colors";

describe("toHex", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  /** A canvas whose one pixel takes the colours a browser would paint. */
  function paintLikeABrowser(pixels: Record<string, number[]>) {
    let fill = "";
    const context = {
      set fillStyle(value: string) {
        if (value in pixels || value.startsWith("rgba(0, 0, 0, 0)")) {
          fill = value;
        }
      },
      fillRect: () => {},
      getImageData: () => ({ data: pixels[fill] ?? [0, 0, 0, 0] }),
    };
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
      context as unknown as CanvasRenderingContext2D,
    );
  }

  it("turns any colour form into #rrggbb through the canvas", async () => {
    paintLikeABrowser({
      "oklch(0.97 0.01 90)": [247, 246, 243, 255],
      "color(srgb 0.04 0.18 0.26)": [11, 47, 66, 255],
      "lab(12 -2 -14 / 0.5)": [20, 30, 40, 128],
    });
    expect(toHex("oklch(0.97 0.01 90)")).toBe("#f7f6f3");
    expect(toHex("color(srgb 0.04 0.18 0.26)")).toBe("#0b2f42");
    expect(toHex("lab(12 -2 -14 / 0.5)")).toBeUndefined();
    expect(toHex("not a colour")).toBeUndefined();
  });

  it("reads rgb() as it is, with fractional channels, without a canvas", async () => {
    const canvas = vi.spyOn(HTMLCanvasElement.prototype, "getContext");
    expect(toHex("rgb(249.4, 250.6, 251)")).toBe("#f9fbfb");
    expect(toHex("rgb(17 24 39 / 100%)")).toBe("#111827");
    expect(toHex("rgba(0, 0, 0, 0.5)")).toBeUndefined();
    expect(canvas).not.toHaveBeenCalled();
  });
});

describe("themeColor", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    document.documentElement.removeAttribute("style");
  });

  it("reads a theme variable as #rrggbb, and nothing for one that holds no colour", () => {
    // What a browser computes; jsdom does not resolve variables. A missing
    // variable, or one that is no colour, leaves the background transparent.
    const computed: Record<string, string> = {
      "var(--accent, transparent)": "rgb(17, 24, 39)",
      "var(--missing, transparent)": "rgba(0, 0, 0, 0)",
      "var(--spacing, transparent)": "rgba(0, 0, 0, 0)",
    };
    vi.spyOn(window, "getComputedStyle").mockImplementation(
      (element) =>
        ({
          backgroundColor:
            computed[(element as HTMLElement).style.backgroundColor] ?? "",
        }) as CSSStyleDeclaration,
    );
    expect(themeColor("--accent")).toBe("#111827");
    expect(themeColor("--missing")).toBeUndefined();
    expect(themeColor("--spacing")).toBeUndefined();
    expect(document.querySelectorAll("span")).toHaveLength(0);
  });
});

describe("paintedOver", () => {
  it("lays a see-through colour over the one under it", () => {
    expect(paintedOver(["rgb(255, 255, 255)", "rgba(0, 0, 0, 0.5)"])).toBe(
      "#808080",
    );
    expect(paintedOver(["rgb(247, 246, 243)", "rgb(197 196 194 / 100%)"])).toBe(
      "#c5c4c2",
    );
  });

  it("leaves the colour under a transparent one as it is", () => {
    expect(paintedOver(["rgb(247, 246, 243)", "rgba(0, 0, 0, 0)"])).toBe(
      "#f7f6f3",
    );
  });

  it("needs an opaque first colour", () => {
    expect(paintedOver(["rgba(255, 255, 255, 0.72)"])).toBeUndefined();
    expect(paintedOver([])).toBeUndefined();
  });
});
