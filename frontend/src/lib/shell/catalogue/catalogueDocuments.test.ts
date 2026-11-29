import { describe, expect, it } from "vitest";

import {
  documentName,
  eventDocument,
  fixtureDocuments,
  requestDocuments,
  setResultDocuments,
} from "./catalogueDocuments";
import { CATALOGUE_ICON_PNG } from "./catalogueIcon";

import type { Named } from "@/lib/shell/icons/namedIcons";
import type { DrawnIcon } from "@/lib/shell/icons/shellIcon";

describe("documentName", () => {
  it("names calls, answers and events the same way for every capability", () => {
    expect(documentName.request("piece.set", "typical")).toBe("set.typical");
    expect(documentName.request("piece.hide")).toBe("hide");
    expect(documentName.result("piece.set", "unsupported")).toBe(
      "app.set.unsupported",
    );
    expect(documentName.event("piece.chosen", "row")).toBe(
      "app.event.chosen.row",
    );
    expect(documentName.event("piece.opened")).toBe("app.event.opened");
  });
});

describe("the answer, event and call documents", () => {
  it("hold what every piece's catalogue holds alike", () => {
    expect(setResultDocuments("piece.set", "rows[0].badge")).toEqual([
      {
        name: "app.set.set",
        document: { result: "piece.set", value: { set: true } },
      },
      {
        name: "app.set.unsupported",
        document: {
          result: "piece.set",
          value: { set: false, unsupported: ["rows[0].badge"] },
        },
      },
    ]);
    expect(
      eventDocument(
        { event: "piece.chosen", payload: { itemId: "pin" } },
        "row",
      ),
    ).toEqual({
      name: "app.event.chosen.row",
      document: { event: "piece.chosen", payload: { itemId: "pin" } },
    });
    expect(requestDocuments("piece.open", "piece.hide")).toEqual([
      { name: "open", document: { method: "piece.open" } },
      { name: "hide", document: { method: "piece.hide" } },
    ]);
  });
});

describe("fixtureDocuments", () => {
  interface Params {
    label: string;
    icon?: DrawnIcon;
  }
  const describe_ = (state: { web: boolean }): Named<Params> | null =>
    state.web ? null : { label: "Piece", icon: { name: "pin" } };

  it("draws each fixture's set, names the ones that stay web null, and adds one undrawn", () => {
    const { documents, fixtures } = fixtureDocuments({
      method: "piece.set",
      fixtures: { typical: { web: false }, kit: { web: true } },
      describe: describe_,
      undrawn: "typical",
    });
    expect(fixtures).toEqual({ typical: "set.typical", kit: null });
    expect(documents).toEqual([
      {
        name: "set.typical",
        document: {
          method: "piece.set",
          params: { label: "Piece", icon: { png: CATALOGUE_ICON_PNG } },
        },
      },
      {
        name: "set.iconsNotDrawn",
        document: { method: "piece.set", params: { label: "Piece" } },
      },
    ]);
  });

  it("will not hold the undrawn document of a fixture that stays web", () => {
    expect(() =>
      fixtureDocuments({
        method: "piece.set",
        fixtures: { typical: { web: false }, kit: { web: true } },
        describe: describe_,
        undrawn: "kit",
      }),
    ).toThrow("kit");
  });
});
