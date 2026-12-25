import { describe, expect, it } from "vitest";

import schema from "@/lib/shell/contract/maps.v1.schema.json";
import { describeCatalogue } from "@/test/shellCatalogue";

import { buildCatalogue } from "./catalogue";

import type { MapsShowParams } from "@/lib/shell/contract/maps";

const catalogue = buildCatalogue();

const paramsOf = (name: string) =>
  (
    catalogue.documents.find((entry) => entry.name === name)?.document as
      | { params?: unknown }
      | undefined
  )?.params;

describeCatalogue(catalogue, schema);

describe("the maps catalogue's rows", () => {
  it("labels the full-screen map in English", () => {
    expect((paramsOf("show.selected") as MapsShowParams).labels).toEqual({
      close: "Close",
      ask: "Ask in chat",
      directions: "Directions",
      openInMaps: "Open in maps app",
    });
  });

  it("keeps a render's size within the contract", () => {
    expect(paramsOf("render.clamped")).toMatchObject({
      width: 40,
      height: 600,
    });
    expect(paramsOf("render.route")).toMatchObject({ width: 1000 });
  });
});
