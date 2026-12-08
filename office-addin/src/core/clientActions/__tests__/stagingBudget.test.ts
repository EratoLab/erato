import { describe, expect, it } from "vitest";

import { MAX_STAGED_BYTES, stageWithinBudget } from "../stagingBudget";

const MB = 1024 * 1024;
const size = (bytes: number) => bytes;

describe("stageWithinBudget", () => {
  it("drops the oldest while the staged bytes exceed the budget", () => {
    const staged = new Map<string, number>();
    stageWithinBudget(staged, "a", 25 * MB, 16, size);
    stageWithinBudget(staged, "b", 25 * MB, 16, size);
    stageWithinBudget(staged, "c", 25 * MB, 16, size);

    expect([...staged.keys()]).toEqual(["b", "c"]);
  });

  it("keeps the newest even when it alone exceeds the budget", () => {
    const staged = new Map<string, number>([["a", 1]]);
    stageWithinBudget(staged, "b", MAX_STAGED_BYTES + 1, 16, size);

    expect([...staged.keys()]).toEqual(["b"]);
  });

  it("drops the oldest beyond the count and moves a restaged key to the end", () => {
    const staged = new Map<string, number>();
    for (const key of ["a", "b", "c"])
      stageWithinBudget(staged, key, 0, 2, size);
    stageWithinBudget(staged, "b", 0, 2, size);

    expect([...staged.keys()]).toEqual(["c", "b"]);
  });
});
