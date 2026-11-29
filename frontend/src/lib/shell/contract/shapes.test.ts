import { describe, expect, it } from "vitest";

import { schemaChecks } from "@/lib/shell/catalogue/schemaChecks";

import schema from "./shapes.v1.schema.json";

// No capability's catalogue holds these shapes as its own, so each is
// checked here, every alternative once.
const checks = schemaChecks(schema);
const PNG = "iVBORw0KGgoAAAANSUhEUg";

describe("the shared shapes", () => {
  it.each([
    ["Id", "row-1"],
    ["Color", "#1A2b3C"],
    ["Picture", { png: PNG }],
    ["SpokenLabel", "Edit queued message"],
    ["Box", { x: 16, y: -8.5, width: 361, height: 58 }],
    ["Empty", {}],
    ["SetResult", { set: true }],
    ["SetResult", { set: false, unsupported: ["rows[0].badge"] }],
  ])("%s takes %j", (shape, value) => {
    expect(checks.errorsAt(`#/$defs/${shape}`, value)).toEqual([]);
  });

  it.each([
    ["Id", ""],
    ["Color", "1a2b3c"],
    ["Color", "#1a2b3c4d"],
    ["Picture", { png: "R0lGODlhAQABAAAAACw=" }],
    ["Box", { x: 16, y: 412, width: -1, height: 58 }],
    ["Box", { x: 16, y: 412, width: 361 }],
    ["Empty", { set: true }],
    ["SetResult", { set: false }],
    ["SetResult", { set: true, unsupported: ["a"] }],
  ])("%s refuses %j", (shape, value) => {
    expect(checks.errorsAt(`#/$defs/${shape}`, value)).not.toEqual([]);
  });

  it("lists every shape at its root", () => {
    const listed = schema.anyOf.map(({ $ref }) => $ref.replace("#/$defs/", ""));
    expect(listed.sort()).toEqual(Object.keys(schema.$defs).sort());
  });
});
