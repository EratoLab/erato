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
  },
};

describe("schemaChecks", () => {
  const checks = schemaChecks(schema);

  it("reads a shape from another capability's schema", () => {
    expect(checks.errors({ menu: [{ id: "pin", label: "Pin" }] })).toEqual([]);
    expect(checks.errors({ menu: [{ id: "pin" }] })).not.toEqual([]);
  });

  it("leaves that shape's coverage to the other capability's catalogue", () => {
    expect(checks.unused([{ menu: [{ id: "pin", label: "Pin" }] }])).toEqual([
      "#.side",
      "#/properties/side=leading",
      "#/properties/side=trailing",
    ]);
  });
});
