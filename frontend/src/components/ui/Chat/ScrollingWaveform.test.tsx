import { describe, expect, it } from "vitest";

import { barsToLevel } from "./ScrollingWaveform";

describe("barsToLevel", () => {
  it("is 0 in silence and 1 at the loudest bar", () => {
    expect(barsToLevel([2, 2, 2, 2, 2])).toBe(0);
    expect(barsToLevel([2, 16, 2, 2, 2])).toBe(1);
  });

  it("follows the loudest bar", () => {
    expect(barsToLevel([2, 5, 9, 5, 2])).toBe(0.5);
  });

  it("stays in range for short or out-of-range input", () => {
    expect(barsToLevel([])).toBe(0);
    expect(barsToLevel([40])).toBe(1);
  });
});
