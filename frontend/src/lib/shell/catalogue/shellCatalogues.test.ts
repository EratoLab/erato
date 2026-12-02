import { describe, expect, it } from "vitest";

import { SHARED_SHAPES } from "./schemaCoverage";
import { shellCatalogues } from "./shellCatalogues";

const schemas = Object.keys(
  import.meta.glob("/src/lib/shell/contract/*.schema.json"),
)
  .map((source) => source.split("/").pop() ?? "")
  .filter((file) => file !== SHARED_SHAPES);

describe("shellCatalogues", () => {
  it("finds a catalogue for every capability's schema", () => {
    const written = shellCatalogues().map((build) => {
      const { capability, version } = build();
      return `${capability}.v${version}.schema.json`;
    });
    expect(written.sort()).toEqual(schemas.sort());
  });
});
