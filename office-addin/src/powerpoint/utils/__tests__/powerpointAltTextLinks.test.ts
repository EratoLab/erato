import { i18n } from "@lingui/core";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import { cardText } from "../../../test/helpers/powerpointCard";
import { BOARD, editDeck } from "../../../test/mocks/powerpoint/boardDeck";
import {
  issueCodes,
  stageAndApply,
  submitChange,
} from "../../../test/mocks/powerpoint/changeRun";
import { removeFakePowerPoint } from "../../../test/mocks/powerpoint/fakePowerPoint";
import { forgetPowerPointChangesForTests } from "../powerpointAcceptedChanges";
import { resetPowerPointApplyForTests } from "../powerpointApplyCall";
import { forgetLayoutAnalysesForTests } from "../powerpointLayouts";

import type { FakeDeck } from "../../../test/mocks/powerpoint/fakePowerPoint";

vi.mock("@erato/frontend/library", async () => {
  const mock = await import("../../../test/helpers/eratoLibraryMock");
  return mock.createEratoLibraryMock({});
});

const S2 = BOARD[1];

beforeAll(() => i18n.loadAndActivate({ locale: "en", messages: {} }));
beforeEach(() => {
  forgetPowerPointChangesForTests();
  forgetLayoutAnalysesForTests();
  resetPowerPointApplyForTests();
  globalThis.localStorage.clear();
});
afterEach(() => removeFakePowerPoint());

function linkDeck(): FakeDeck {
  const deck = editDeck();
  deck.slides[1].shapes.push({
    id: "30",
    name: "Team photo",
    type: "Image",
    left: 700,
    top: 300,
    width: 200,
    height: 120,
  });
  return deck;
}
const shape = (deck: FakeDeck, id: string) =>
  deck.slides[1].shapes.find((item) => item.id === id)!;

const alt = (shapeId: string, fields: Record<string, unknown>) => ({
  op: "set_alt_text",
  slideId: S2,
  shapeId,
  title: null,
  description: null,
  decorative: null,
  ...fields,
});
const link = (
  shapeId: string,
  find: string | null,
  address: string | null,
  screenTip: string | null = null,
) => ({
  op: "set_link",
  slideId: S2,
  shapeId,
  find,
  occurrence: null,
  address,
  screenTip,
});

describe("set_alt_text", () => {
  it("describes a picture and marks a line decorative, and reads both back", async () => {
    const deck = linkDeck();
    const { host, receipt, result } = await stageAndApply(deck, [
      alt("30", {
        title: "Team",
        description: "The finance team at the spring offsite",
      }),
      alt("10", { decorative: true }),
    ]);
    expect(cardText(receipt)).toContain(
      [
        "Picture “Team photo”",
        "  Alt text “The finance team at the spring offsite”",
        "Shape “Divider”",
        "  Mark as decorative",
      ].join("\n"),
    );
    expect(host.writeSyncs).toEqual([["alt", "alt", "alt"]]);
    expect(shape(deck, "30")).toMatchObject({
      altTextTitle: "Team",
      altTextDescription: "The finance team at the spring offsite",
    });
    expect(shape(deck, "10").isDecorative).toBe(true);
    expect(result).toMatchObject({
      status: "applied",
      verified: true,
      undo_steps: 1,
      changed: [
        "slide 2: alt text of “Team photo”",
        "slide 2: alt text of “Divider”",
      ],
    });
  });

  it("names a cleared description as cleared alt text, whatever title comes with it", async () => {
    const { receipt } = await stageAndApply(linkDeck(), [
      alt("30", { title: "Team", description: "" }),
    ]);
    expect(cardText(receipt)).toContain(
      ["Picture “Team photo”", "  Clear the alt text"].join("\n"),
    );
  });
});

describe("set_link", () => {
  it("links a phrase and a whole picture, removes a link, and reads them back", async () => {
    const deck = linkDeck();
    const { host, receipt, result } = await stageAndApply(deck, [
      link("4", "services", "https://intranet.example/services", "Details"),
      link("30", null, "mailto:finance@example.com"),
      link("4", "Europe", null),
    ]);
    expect(cardText(receipt)).toContain(
      [
        "Text “Growth in all regions / Europe up…”",
        "  Link “services” to https://intranet.example/services",
        "  Remove the link from “Europe”",
        "Picture “Team photo”",
        "  Link to finance@example.com",
      ].join("\n"),
    );
    expect(host.writeSyncs).toEqual([["link", "link", "link"]]);
    expect(shape(deck, "4").links).toEqual([
      {
        start: 47,
        length: 8,
        address: "https://intranet.example/services",
        screenTip: "Details",
      },
    ]);
    expect(shape(deck, "30").shapeLink).toEqual({
      address: "mailto:finance@example.com",
    });
    expect(result).toMatchObject({ status: "applied", verified: true });
    expect(result.changed).toEqual([
      "slide 2: link on “services”",
      "slide 2: link on “Team photo”",
      "slide 2: link removed from “Europe”",
    ]);
  });

  it("removes the link of a whole picture, and reads that shape's links alone back", async () => {
    const deck = linkDeck();
    shape(deck, "30").shapeLink = { address: "https://intranet.example/team" };
    shape(deck, "9").shapeLink = { address: "https://intranet.example/team" };
    const { host, receipt, result } = await stageAndApply(deck, [
      link("30", null, null),
    ]);
    expect(cardText(receipt)).toContain(
      ["Picture “Team photo”", "  Remove the link"].join("\n"),
    );
    expect(host.writeSyncs).toEqual([["link"]]);
    expect(shape(deck, "30").shapeLink).toBeUndefined();
    expect(shape(deck, "9").shapeLink).toEqual({
      address: "https://intranet.example/team",
    });
    expect(result).toMatchObject({
      status: "applied",
      verified: true,
      changed: ["slide 2: link removed from “Team photo”"],
    });
  });

  it("refuses unsafe addresses, removals with nothing to remove and overlaps", async () => {
    const parsed = (
      await submitChange(linkDeck(), [
        link("4", "services", "javascript:alert(1)"),
      ])
    ).answer;
    expect(issueCodes(parsed)).toEqual([["/changes/0/address", "invalid"]]);
    const past = (
      await submitChange(linkDeck(), [
        { ...link("4", "services", "https://intranet.example"), occurrence: 2 },
      ])
    ).answer;
    expect(issueCodes(past)).toEqual([
      ["/changes/0/occurrence", "text_not_found"],
    ]);
    expect(
      (past as { validationErrors: { message: string }[] }).validationErrors[0]
        .message,
    ).toBe("find occurs only 1 time in this shape.");
    const { answer } = await submitChange(linkDeck(), [
      link("4", "Asia", null),
      link("30", null, null),
      alt("30", {}),
      alt("10", { decorative: true }),
      alt("10", { title: "Rule" }),
      {
        op: "replace_text",
        slideId: S2,
        shapeId: "4",
        find: "driven by services",
        replace: "led by services",
        occurrence: null,
      },
      link("4", "services", "https://intranet.example/services"),
    ]);
    expect(issueCodes(answer)).toEqual([
      ["/changes/0/address", "invalid"],
      ["/changes/1/address", "invalid"],
      ["/changes/2", "invalid"],
      ["/changes/4", "conflict"],
      ["/changes/6", "conflict"],
    ]);
  });
});
