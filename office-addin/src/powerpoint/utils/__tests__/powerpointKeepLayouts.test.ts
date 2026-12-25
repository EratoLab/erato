import { describe, expect, it } from "vitest";

import { layoutKeepers, lostLayoutWarnings } from "../powerpointKeepLayouts";

const on = (id: string, layoutId: string, masterId = "M1") => ({
  id,
  layoutId,
  masterId,
});

describe("layoutKeepers", () => {
  it("moves nothing where another slide stays on the layout", () => {
    expect(
      layoutKeepers(
        [on("a", "cover"), on("b", "cover"), on("c", "content")],
        new Set(["a"]),
      ),
    ).toEqual(new Map());
  });

  it("puts the last slide on a layout onto the layout of a slide that stays on its master", () => {
    expect(
      layoutKeepers(
        [on("x", "plain", "M2"), on("a", "cover"), on("c", "content")],
        new Set(["a"]),
      ),
    ).toEqual(new Map([["a", { layoutId: "content", masterId: "M1" }]]));
  });

  it("moves slides that leave one layout together, and none onto a slide that goes too", () => {
    expect(
      layoutKeepers(
        [
          on("a", "cover"),
          on("b", "cover"),
          on("c", "closing"),
          on("d", "content"),
        ],
        new Set(["a", "b", "c"]),
      ),
    ).toEqual(
      new Map([
        ["a", { layoutId: "content", masterId: "M1" }],
        ["b", { layoutId: "content", masterId: "M1" }],
        ["c", { layoutId: "content", masterId: "M1" }],
      ]),
    );
  });

  it("moves nothing where the master keeps no other slide: PowerPoint then removes the master", () => {
    expect(
      layoutKeepers([on("a", "cover"), on("x", "plain", "M2")], new Set(["a"])),
    ).toEqual(new Map());
  });
});

describe("lostLayoutWarnings", () => {
  const before = [
    { masterId: "M1", master: "Fictive North", layoutId: "1", layout: "Cover" },
    {
      masterId: "M1",
      master: "Fictive North",
      layoutId: "2",
      layout: "Content",
    },
    { masterId: "M2", master: "Plain", layoutId: "3", layout: "Plain title" },
  ];

  it("says nothing where every layout is still there", () => {
    expect(
      lostLayoutWarnings(
        before,
        before.map(({ masterId, layoutId }) => ({ masterId, layoutId })),
      ),
    ).toEqual([]);
  });

  it("names a layout and a master PowerPoint took along, and tells the model to tell the user", () => {
    expect(
      lostLayoutWarnings(before, [{ masterId: "M1", layoutId: "2" }]),
    ).toEqual([
      'PowerPoint removed the layout "Cover" from the master "Fictive North" with the last slide on it; new slides cannot use it any more. Tell the user.',
      'PowerPoint removed the master "Plain" with its last slide; new slides cannot use its layouts any more. Tell the user.',
    ]);
  });
});
