import { describe, expect, it } from "vitest";

import { menuPickOf, payloadNumber } from "./shellPayload";

describe("the payload readers", () => {
  it("read a number only where it is one", () => {
    expect(payloadNumber({ height: 44.5 }, "height")).toBe(44.5);
    expect(payloadNumber({ height: "44" }, "height")).toBeUndefined();
    expect(payloadNumber({ height: Number.NaN }, "height")).toBeUndefined();
    expect(payloadNumber(null, "height")).toBeUndefined();
  });

  it("read a pick in a piece's menu, with its state where it flipped", () => {
    expect(menuPickOf({ menu: "row", row: "c1", itemId: "pin" })).toEqual({
      menu: "row",
      itemId: "pin",
    });
    expect(menuPickOf({ menu: "add", itemId: "web", on: false })).toEqual({
      menu: "add",
      itemId: "web",
      on: false,
    });
    expect(menuPickOf({ id: "m", itemId: "pin" })).toBeNull();
  });
});
