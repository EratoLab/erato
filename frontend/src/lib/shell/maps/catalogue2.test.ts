import { describe, expect, it } from "vitest";

import schema from "@/lib/shell/contract/maps.v2.schema.json";
import { describeCatalogue } from "@/test/shellCatalogue";

import { buildCatalogue2 } from "./catalogue2";

const catalogue = buildCatalogue2();

describeCatalogue(catalogue, schema);

describe("the maps 2 catalogue's rows", () => {
  it("routes a day trip by the places found before, without a search", () => {
    const tour = catalogue.documents.find(({ name }) => name === "route.tour")
      ?.document as { params: { from: object; via: object[]; to: object } };
    expect(tour.params.from).toMatchObject({ placeId: "I0STARNBERG" });
    expect(tour.params.via[1]).toMatchObject({ exact: true });
    expect(tour.params.to).toMatchObject({ id: "end" });
  });
});
