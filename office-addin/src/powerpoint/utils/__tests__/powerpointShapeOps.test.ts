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
import { normalizedDegrees } from "../powerpointShapeChanges";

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

/** The edit deck with its shapes stacked in list order. */
function stackedDeck(): FakeDeck {
  const deck = editDeck();
  deck.slides[1].shapes.forEach((shape, i) => (shape.z = i + 1));
  return deck;
}
const shape = (deck: FakeDeck, id: string) =>
  deck.slides[1].shapes.find((item) => item.id === id);

const place = (shapeId: string, fields: Record<string, unknown>) => ({
  op: "place_shape",
  slideId: S2,
  shapeId,
  left: null,
  top: null,
  width: null,
  height: null,
  relativeTo: null,
  x: null,
  y: null,
  gap: null,
  rotation: null,
  ...fields,
});
const textBox = (paragraphs: string[], box: Record<string, unknown> = {}) => ({
  op: "add_text_box",
  slideId: S2,
  paragraphs,
  left: null,
  top: null,
  width: null,
  height: null,
  ...box,
});

describe("shape operations", () => {
  it("adds a text box, deletes, restacks and turns shapes in one undo step", async () => {
    const deck = stackedDeck();
    const { host, receipt, result } = await stageAndApply(deck, [
      textBox(["Preliminary", "figures"], {
        left: 700,
        top: 470,
        width: 200,
        height: 40,
      }),
      { op: "delete_shape", slideId: S2, shapeId: "10" },
      { op: "set_z_order", slideId: S2, shapeId: "6", position: "front" },
      place("9", { left: 800, rotation: 45 }),
    ]);
    expect(cardText(receipt)).toContain(
      [
        "Add a text box “Preliminary / figures”",
        "Shape “Divider”",
        "  Delete from the slide",
        "Text “Margins stable”",
        "  Bring to the front",
        "Shape “Badge”",
        "  Move, turned to 45°",
      ].join("\n"),
    );
    expect(receipt.undo_steps).toBe(1);
    // A deleted shape is a plain change: it follows the user's choice, never asks every time.
    expect(receipt.approval_preview.actions).toEqual([
      "powerpoint.change_slides",
    ]);
    expect(host.writeSyncs).toEqual([
      ["box", "rotation", "zorder", "shapeDelete", "addShape"],
    ]);
    expect(shape(deck, "10")).toBeUndefined();
    expect(shape(deck, "9")).toMatchObject({ left: 800, rotation: 45 });
    expect(result).toMatchObject({
      status: "applied",
      verified: true,
      undo_steps: 1,
      newShapes: [
        { slide: 2, id: "9000", name: "TextBox 11", type: "TextBox" },
      ],
    });
    expect(result.changed).toEqual([
      "slide 2: “Badge” placed",
      "slide 2: “Divider” deleted",
      "slide 2: “Callout” moved to the front",
      "slide 2: new text box “TextBox 11”",
    ]);
  });

  it("restacks a shape one step and reads where it went", async () => {
    const deck = stackedDeck();
    const { result } = await stageAndApply(deck, [
      { op: "set_z_order", slideId: S2, shapeId: "4", position: "backward" },
    ]);
    expect(result).toMatchObject({
      status: "applied",
      verified: true,
      changed: ["slide 2: “Content Placeholder 3” moved backward"],
    });
    expect(shape(deck, "4")!.z!).toBeLessThan(shape(deck, "3")!.z!);
  });

  it("refuses no-op restacks and turns, mixed deletes, group children and boxes turned off the slide", async () => {
    const { answer } = await submitChange(stackedDeck(), [
      { op: "set_z_order", slideId: S2, shapeId: "12", position: "front" },
      place("9", { rotation: 15 }),
      { op: "delete_shape", slideId: S2, shapeId: "81" },
      textBox([" "]),
      place("6", { left: 0, top: 0, rotation: 90 }),
    ]);
    expect(issueCodes(answer)).toEqual([
      ["/changes/0/position", "invalid"],
      ["/changes/1/rotation", "invalid"],
      ["/changes/2/shapeId", "in_group"],
      ["/changes/3/paragraphs", "invalid"],
      ["/changes/4", "box_off_slide"],
    ]);
    const mixed = (
      await submitChange(stackedDeck(), [
        {
          op: "replace_text",
          slideId: S2,
          shapeId: "6",
          find: "stable",
          replace: "steady",
          occurrence: null,
        },
        { op: "delete_shape", slideId: S2, shapeId: "6" },
      ])
    ).answer;
    expect(issueCodes(mixed)).toEqual([["/changes/1", "conflict"]]);
    // The apply looks a reference up among the slide's own shapes, so a group's child is none.
    const relative = (
      await submitChange(stackedDeck(), [
        place("6", { relativeTo: "81", x: "left", y: "below" }),
      ])
    ).answer;
    expect(issueCodes(relative)).toEqual([
      ["/changes/0/relativeTo", "in_group"],
    ]);
  });

  it("turns a shape to just under a full turn as no turn at all", () => {
    expect(normalizedDegrees(359.96)).toBe(0);
    expect(normalizedDegrees(-0.04)).toBe(0);
    expect(normalizedDegrees(-90)).toBe(270);
  });
});
