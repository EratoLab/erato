import { describe, expect, it } from "vitest";

import { schemaChecks } from "./schemaChecks";

// A capability whose description holds a menu of the systemMenus shape.
const schema = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  $id: "https://github.com/EratoLab/erato/blob/main/frontend/src/lib/shell/contract/sample.v1.schema.json",
  type: "object",
  required: ["menu"],
  additionalProperties: false,
  properties: {
    menu: { $ref: "systemMenus.v1.schema.json#/$defs/Items" },
    side: { enum: ["leading", "trailing"] },
    swipes: {
      type: "object",
      additionalProperties: {
        type: "object",
        additionalProperties: false,
        properties: { edge: { enum: ["leading", "trailing"] } },
      },
    },
  },
};

describe("schemaChecks", () => {
  const checks = schemaChecks(schema);

  it("reads a shape from another capability's schema", () => {
    expect(checks.errors({ menu: [{ id: "pin", label: "Pin" }] })).toEqual([]);
    expect(checks.errors({ menu: [{ id: "pin" }] })).not.toEqual([]);
  });

  it("leaves that shape's coverage to the other capability's catalogue", () => {
    expect(
      checks.unused([{ menu: [{ id: "pin", label: "Pin" }] }]).sort(),
    ).toEqual([
      "#.side",
      "#.swipes",
      "#/properties/side=leading",
      "#/properties/side=trailing",
      "#/properties/swipes/additionalProperties.edge",
      "#/properties/swipes/additionalProperties/properties/edge=leading",
      "#/properties/swipes/additionalProperties/properties/edge=trailing",
    ]);
  });

  it("follows a shared shape, which no catalogue covers as its own", () => {
    const piece = schemaChecks({
      $schema: "https://json-schema.org/draft/2020-12/schema",
      $id: "https://github.com/EratoLab/erato/blob/main/frontend/src/lib/shell/contract/piece.v1.schema.json",
      $ref: "shapes.v1.schema.json#/$defs/SetResult",
    });
    expect(piece.unused([{ set: true }])).toEqual([
      "shapes.v1.schema.json#/$defs/SetResult/oneOf/1",
      "shapes.v1.schema.json#/$defs/SetResult/oneOf/1.set",
      "shapes.v1.schema.json#/$defs/SetResult/oneOf/1.unsupported",
    ]);
    expect(
      piece.unused([{ set: true }, { set: false, unsupported: ["a"] }]),
    ).toEqual([]);
  });

  it("counts what a map's values use", () => {
    const used = checks.unused([
      {
        menu: [{ id: "pin", label: "Pin" }],
        side: "leading",
        swipes: { a: { edge: "leading" }, b: { edge: "trailing" } },
      },
    ]);
    expect(used).toEqual(["#/properties/side=trailing"]);
  });
});
