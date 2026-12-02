import { describe, expect, it } from "vitest";

import {
  intendedOrder,
  newSlideKey,
  placedOrder,
  slideMoves,
} from "../powerpointSlideOrder";

import type { SlidePlacement } from "../powerpointSlideOrder";

const apply = (
  order: string[],
  moves: { slideId: string; index: number }[],
) => {
  const out = [...order];
  for (const { slideId, index } of moves) {
    out.splice(out.indexOf(slideId), 1);
    out.splice(index, 0, slideId);
  }
  return out;
};

describe("slide order of a change", () => {
  it("puts slides placed after one anchor in list order", () => {
    const placements: SlidePlacement[] = [
      { kind: "insert", index: 0, anchor: "X", count: 1 },
      { kind: "add", index: 1, anchor: "X" },
      { kind: "move", index: 2, slideId: "S", anchor: "X" },
    ];
    expect(intendedOrder(["S", "X", "Y"], placements)).toEqual([
      "X",
      newSlideKey(0),
      newSlideKey(1),
      "S",
      "Y",
    ]);
  });

  it("gives a replacement its old slide's place and drops deleted slides", () => {
    const placements: SlidePlacement[] = [
      { kind: "replace", index: 0, slideId: "B" },
      { kind: "delete", index: 1, slideId: "C" },
      { kind: "add", index: 2, anchor: "end" },
      { kind: "insert", index: 3, anchor: "start", count: 2 },
    ];
    expect(intendedOrder(["A", "B", "C"], placements)).toEqual([
      newSlideKey(3, 0),
      newSlideKey(3, 1),
      "A",
      newSlideKey(0),
      newSlideKey(2),
    ]);
  });

  it("moves only what is out of place, ignoring slides about to be deleted", () => {
    const before = ["A", "B", "C"];
    const placements: SlidePlacement[] = [
      { kind: "replace", index: 0, slideId: "B" },
      { kind: "add", index: 1, anchor: "C" },
    ];
    const current = placedOrder(before, placements);
    expect(current).toEqual(["A", "B", newSlideKey(0), "C", newSlideKey(1)]);
    const movers = new Set([newSlideKey(0), newSlideKey(1)]);
    expect(
      slideMoves(
        current,
        intendedOrder(before, placements),
        movers,
        new Set(["B"]),
      ),
    ).toEqual([]);
    const moved: SlidePlacement[] = [
      ...placements,
      { kind: "move", index: 2, slideId: "A", anchor: "end" },
    ];
    const target = intendedOrder(before, moved);
    const moves = slideMoves(
      placedOrder(before, moved),
      target,
      new Set([...movers, "A"]),
      new Set(["B"]),
    );
    expect(apply(current, moves).filter((id) => id !== "B")).toEqual(target);
  });

  it("reaches the target whatever order the movers start in", () => {
    const current = ["m2", "A", "m1", "B"];
    const target = ["A", "m1", "m2", "B"];
    const moves = slideMoves(current, target, new Set(["m1", "m2"]), new Set());
    expect(apply(current, moves)).toEqual(target);
    const reversed = ["A", "m2", "m1"];
    const goal = ["m1", "m2", "A"];
    expect(
      apply(
        reversed,
        slideMoves(reversed, goal, new Set(["m1", "m2"]), new Set()),
      ),
    ).toEqual(goal);
  });
});
