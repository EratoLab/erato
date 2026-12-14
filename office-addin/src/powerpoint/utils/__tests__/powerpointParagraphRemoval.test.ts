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

import type {
  FakeDeck,
  FakeShape,
} from "../../../test/mocks/powerpoint/fakePowerPoint";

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

/** A list of decisions at two levels: a level-2 sub-item under each of the first and last. */
const ITEMS = [
  { text: "Approve budget", level: 1 },
  { text: "Capex of 24 m", level: 2 },
  { text: "Launch wave 2", level: 1 },
  { text: "Note risks", level: 2 },
];

/** The edit deck with the list on slide 2, its paragraphs split as the host's platform does. */
function listDeck(
  separator: string,
  extra: Partial<FakeShape> = {},
  items = ITEMS,
): FakeDeck {
  const deck = editDeck();
  deck.slides[1].shapes.push({
    id: "21",
    name: "Decisions",
    type: "TextBox",
    text: items.map((item) => item.text).join(separator),
    paragraphs: items.map(({ level }) => ({ level, bullet: "•" })),
    left: 520,
    top: 380,
    width: 360,
    height: 120,
    ...extra,
  });
  return deck;
}

const list = (deck: FakeDeck) =>
  deck.slides[1].shapes.find((shape) => shape.id === "21")!;

const remove = (paragraph: number, old = ITEMS[paragraph].text) => ({
  op: "set_paragraph",
  slideId: S2,
  shapeId: "21",
  paragraph,
  old,
  text: "",
  level: null,
});

const PLATFORMS = [
  { platform: "Mac", separator: "\r" },
  { platform: "the web", separator: "\n" },
] as const;

describe("set_paragraph with empty text removes the paragraph", () => {
  for (const { platform, separator } of PLATFORMS)
    for (const mergeKeeps of ["first", "last"] as const)
      for (const [where, paragraph] of [
        ["the first", 0],
        ["a middle", 2],
        ["the last", 3],
      ] as const)
        it(`removes ${where} paragraph with one break on ${platform}, keeping the others' levels and bullets (merge keeps the ${mergeKeeps})`, async () => {
          const deck = listDeck(separator, { mergeKeeps });
          const { host, receipt, result } = await stageAndApply(deck, [
            remove(paragraph),
          ]);
          const left = ITEMS.filter((_, i) => i !== paragraph);
          expect(list(deck).text).toBe(
            left.map((item) => item.text).join(separator),
          );
          // Every remaining paragraph keeps its own level and its bullet.
          expect(list(deck).paragraphs).toEqual(
            left.map(({ level }) => ({ level, bullet: "•" })),
          );
          // One write, of nothing: the items after it are not retyped one place up.
          expect(host.textWrites).toEqual([{ shapeId: "21", text: "" }]);
          expect(cardText(receipt)).toContain(
            `Remove the paragraph “${ITEMS[paragraph].text}”`,
          );
          expect(result).toMatchObject({
            status: "applied",
            verified: true,
            needs_follow_up: false,
            changed: ["slide 2: text of “Decisions”"],
            left_out: [],
            warnings: [],
          });
        });

  it("writes the level back only where the merged paragraphs sat at different levels", async () => {
    // The first (level 1) joins onto "Capex of 24 m" (level 2): that level is written again.
    const first = await stageAndApply(listDeck("\r"), [remove(0)]);
    expect(first.host.paragraphWrites).toEqual([
      { shapeId: "21", key: "indentLevel", value: 2 },
    ]);
    // After the text, in the same write: one undo step.
    expect(first.host.writeSyncs).toEqual([["text", "paragraph"]]);
    expect(first.result.undo_steps).toBe(1);
    expect(cardText(first.receipt)).toContain("press Ctrl+Z once");
    const same = listDeck("\r", {}, [
      { text: "Approve budget", level: 1 },
      { text: "Launch wave 2", level: 1 },
      { text: "Note risks", level: 1 },
    ]);
    const plain = await stageAndApply(same, [remove(1, "Launch wave 2")]);
    expect(plain.host.paragraphWrites).toEqual([]);
    expect(list(same).text).toBe("Approve budget\rNote risks");
  });

  it("removes a run of paragraphs from the first, and paragraphs apart, without a conflict", async () => {
    const leading = listDeck("\r");
    const run = await stageAndApply(leading, [remove(1), remove(0)]);
    expect(list(leading).text).toBe("Launch wave 2\rNote risks");
    expect(list(leading).paragraphs?.map((p) => p.level)).toEqual([1, 2]);
    expect(run.result).toMatchObject({
      verified: true,
      needs_follow_up: false,
    });

    const apart = listDeck("\n");
    const both = await stageAndApply(apart, [remove(0), remove(2)]);
    expect(list(apart).text).toBe("Capex of 24 m\nNote risks");
    expect(list(apart).paragraphs?.map((p) => p.level)).toEqual([2, 2]);
    expect(both.result).toMatchObject({
      verified: true,
      needs_follow_up: false,
    });
  });

  it("empties the shape when every paragraph goes, which is no blank line", async () => {
    const deck = listDeck("\r");
    const { result } = await stageAndApply(deck, [
      remove(3),
      remove(1),
      remove(0),
      remove(2),
    ]);
    expect(list(deck).text).toBe("");
    expect(result).toMatchObject({ verified: true, warnings: [] });
  });

  it("removes a paragraph beside one the same call rewrites, and keeps that one's level", async () => {
    const deck = listDeck("\r");
    const { result } = await stageAndApply(deck, [
      remove(0),
      {
        op: "set_paragraph",
        slideId: S2,
        shapeId: "21",
        paragraph: 1,
        old: "Capex of 24 m",
        text: "Capex of 26 m",
        level: null,
      },
    ]);
    expect(list(deck).text).toBe("Capex of 26 m\rLaunch wave 2\rNote risks");
    expect(list(deck).paragraphs?.map((p) => p.level)).toEqual([2, 1, 2]);
    expect(result).toMatchObject({ verified: true, needs_follow_up: false });
  });

  for (const blank of ["", " "])
    it(`removes a blank line the deck already had (${JSON.stringify(blank)})`, async () => {
      const deck = listDeck("\r", {}, [
        { text: "Approve budget", level: 1 },
        { text: blank, level: 1 },
        { text: "Note risks", level: 1 },
      ]);
      const { receipt, result } = await stageAndApply(deck, [remove(1, blank)]);
      expect(list(deck).text).toBe("Approve budget\rNote risks");
      // A blank line has no words to quote: no "“/”".
      expect(cardText(receipt)).toContain("Remove a blank line");
      expect(cardText(receipt)).not.toMatch(/“\s*\/?\s*”/);
      expect(result).toMatchObject({ verified: true, needs_follow_up: false });
    });

  // The neighbour's text may get longer than the whole text as checked, or shorter: its look is
  // written back on offsets that hold in that text too.
  for (const [what, text] of [
    [
      "longer",
      "Capex of 24 m for line 3 over two years, in two phases, the second one subject to a board decision in spring",
    ],
    ["shorter", "Capex"],
  ] as const) {
    it(`keeps the level of a neighbour the same call rewrites ${what}, joined from above`, async () => {
      const deck = listDeck("\r");
      const { result } = await stageAndApply(deck, [
        remove(0),
        {
          op: "set_paragraph",
          slideId: S2,
          shapeId: "21",
          paragraph: 1,
          old: "Capex of 24 m",
          text,
          level: 1,
        },
      ]);
      expect(list(deck).text).toBe(`${text}\rLaunch wave 2\rNote risks`);
      expect(list(deck).paragraphs?.map((p) => p.level)).toEqual([1, 1, 2]);
      expect(result).toMatchObject({
        status: "applied",
        verified: true,
        needs_follow_up: false,
        left_out: [],
      });
    });

    it(`keeps the level of a neighbour the same call rewrites ${what}, joined from below`, async () => {
      const deck = listDeck("\n", { mergeKeeps: "last" });
      const { result } = await stageAndApply(deck, [
        remove(2),
        {
          op: "set_paragraph",
          slideId: S2,
          shapeId: "21",
          paragraph: 1,
          old: "Capex of 24 m",
          text,
          level: null,
        },
      ]);
      expect(list(deck).text).toBe(`Approve budget\n${text}\nNote risks`);
      expect(list(deck).paragraphs?.map((p) => p.level)).toEqual([1, 2, 2]);
      expect(result).toMatchObject({
        status: "applied",
        verified: true,
        left_out: [],
      });
    });
  }

  it("keeps the alignment a removed lead-in line would hand to the next one", async () => {
    const deck = listDeck("\r", {
      paragraphs: [
        { level: 1, bullet: "•", align: "Center" },
        { level: 2, bullet: "•" },
        { level: 1, bullet: "•" },
        { level: 2, bullet: "•" },
      ],
    });
    const { result } = await stageAndApply(deck, [remove(0)]);
    expect(list(deck).paragraphs?.[0]).toEqual({
      level: 2,
      bullet: "•",
      align: "Left",
    });
    expect(result).toMatchObject({ verified: true, left_out: [] });
  });

  it("reads the looks around a spacer on a host that refuses empty ranges", async () => {
    const deck = listDeck("\r", { emptyRangesFail: true }, [
      { text: "Lead-in", level: 1 },
      { text: "Capex of 24 m", level: 2 },
      { text: "", level: 1 },
      { text: "Launch wave 2", level: 1 },
    ]);
    const { result } = await stageAndApply(deck, [remove(0, "Lead-in")]);
    expect(list(deck).paragraphs?.map((p) => p.level)).toEqual([2, 1, 1]);
    expect(result).toMatchObject({ verified: true, left_out: [] });

    // The spacer itself, whose look the merge may hand to the line above it.
    const spacer = listDeck(
      "\r",
      {
        emptyRangesFail: true,
        mergeKeeps: "last",
        paragraphs: [
          { level: 1, bullet: "•" },
          { level: 2 },
          { level: 1, bullet: "•" },
        ],
      },
      [
        { text: "Approve budget", level: 1 },
        { text: "", level: 2 },
        { text: "Note risks", level: 1 },
      ],
    );
    const removed = await stageAndApply(spacer, [remove(1, "")]);
    expect(list(spacer).text).toBe("Approve budget\rNote risks");
    expect(list(spacer).paragraphs?.[0].level).toBe(1);
    expect(removed.result.flags).toHaveLength(1);
  });

  it("refuses a removal beside a reorder of the same shape's paragraphs", async () => {
    const { answer } = await submitChange(listDeck("\r"), [
      remove(3),
      {
        op: "reorder_paragraphs",
        slideId: S2,
        shapeId: "21",
        order: [1, 0, 2, 3],
      },
    ]);
    expect(issueCodes(answer)).toEqual([["/changes/1", "conflict"]]);
  });

  it("still empties the only paragraph of a shape", async () => {
    const deck = listDeck("\r", {}, [{ text: "Launch wave 2", level: 1 }]);
    const { receipt } = await stageAndApply(deck, [remove(0, "Launch wave 2")]);
    expect(list(deck).text).toBe("");
    // The paragraph stays, empty: the card says so, not that it goes.
    expect(cardText(receipt)).toContain("Empty the paragraph “Launch wave 2”");
  });

  it("refuses a level on a removed paragraph, and a rewrite of the paragraph it removes", async () => {
    const leveled = await submitChange(listDeck("\r"), [
      { ...remove(2), level: 2 },
    ]);
    expect(issueCodes(leveled.answer)).toEqual([
      ["/changes/0/level", "invalid"],
    ]);
    const clash = await submitChange(listDeck("\r"), [
      remove(2),
      {
        op: "replace_text",
        slideId: S2,
        shapeId: "21",
        find: "wave 2",
        replace: "wave 3",
        occurrence: null,
      },
    ]);
    expect(issueCodes(clash.answer)).toEqual([["/changes/1", "conflict"]]);
  });
});

describe("the check after a removal", () => {
  it("fails and asks for a follow-up where the host leaves the break: the paragraph count is off", async () => {
    const deck = listDeck("\r", { breaksStay: true });
    const { result } = await stageAndApply(deck, [remove(2)]);
    expect(list(deck).text).toBe("Approve budget\rCapex of 24 m\r\rNote risks");
    expect(result).toMatchObject({
      status: "partial",
      verified: false,
      needs_follow_up: true,
      left_out: [
        "slide 2: text of “Decisions” not as intended: 4 paragraphs where 3 were planned",
      ],
      warnings: [
        'slide 2: “Decisions” has a new blank line between its lines: paragraph 2 is empty (counted from 0). set_paragraph with old "" and text "" removes it, unless the user wants it.',
      ],
    });
  });

  it("counts a replacement whose own line reads as planned as made, though the removal beside it is not", async () => {
    const twins = [
      { text: "Intro", level: 1 },
      { text: "Details: see slide 3", level: 1 },
      { text: "Details: see slide 4", level: 1 },
    ];
    const deck = listDeck("\r", { breaksStay: true }, twins);
    const { result } = await stageAndApply(deck, [
      remove(1, "Details: see slide 3"),
      {
        op: "replace_text",
        slideId: S2,
        shapeId: "21",
        find: "see slide 4",
        replace: "see slide 3",
        occurrence: null,
      },
    ]);
    expect(list(deck).text).toBe("Intro\r\rDetails: see slide 3");
    expect(result).toMatchObject({
      status: "partial",
      changed: ["slide 2: text of “Decisions”"],
      left_out: [
        "slide 2: text of “Decisions” not as intended: 3 paragraphs where 2 were planned",
      ],
    });
  });

  it("counts a replacement whose line the deck does not hold as not made", async () => {
    const deck = listDeck("\r", { breaksStay: true });
    deck.failWrite = "text";
    const { result } = await stageAndApply(deck, [
      remove(1),
      {
        op: "replace_text",
        slideId: S2,
        shapeId: "21",
        find: "wave 2",
        replace: "wave 3",
        occurrence: null,
      },
    ]);
    expect(list(deck).text).not.toContain("wave 3");
    expect(result.changed).toEqual([]);
  });

  it("reports a blank line that a text replacement leaves, and asks for a follow-up", async () => {
    const deck = listDeck("\n");
    const { result } = await stageAndApply(deck, [
      {
        op: "replace_text",
        slideId: S2,
        shapeId: "21",
        find: "Note risks",
        replace: "",
        occurrence: null,
      },
    ]);
    expect(list(deck).text).toBe(
      "Approve budget\nCapex of 24 m\nLaunch wave 2\n",
    );
    expect(result).toMatchObject({
      verified: true,
      needs_follow_up: true,
      warnings: [
        'slide 2: “Decisions” has a new blank line at its end: paragraph 3 is empty (counted from 0). set_paragraph with old "" and text "" removes it, unless the user wants it.',
      ],
    });
  });

  it("reports a blank line a removal leaves at the top, above a spacer", async () => {
    const deck = listDeck("\r", {}, [
      { text: "Lead-in", level: 1 },
      { text: "", level: 1 },
      { text: "Capex of 24 m", level: 2 },
    ]);
    const { result } = await stageAndApply(deck, [remove(0, "Lead-in")]);
    expect(list(deck).text).toBe("\rCapex of 24 m");
    expect(result).toMatchObject({
      verified: true,
      needs_follow_up: true,
      warnings: [
        'slide 2: “Decisions” has a new blank line at its start: paragraph 0 is empty (counted from 0). set_paragraph with old "" and text "" removes it, unless the user wants it.',
      ],
    });
  });

  it("reports a paragraph left with only a bullet", async () => {
    const deck = listDeck("\r");
    const { result } = await stageAndApply(deck, [
      {
        op: "set_paragraph",
        slideId: S2,
        shapeId: "21",
        paragraph: 2,
        old: "Launch wave 2",
        text: "–",
        level: null,
      },
    ]);
    expect(result).toMatchObject({
      verified: true,
      needs_follow_up: true,
      warnings: [
        'slide 2: “Decisions” has a new line that only shows a bullet: paragraph 2 (counted from 0). set_paragraph with text "" removes it, unless the user wants it.',
      ],
    });
  });

  it("lists a bullet the merge took away for the user, since no operation sets bullets", async () => {
    // A lead-in line without a bullet: removing it hands its look to the first item.
    const deck = listDeck("\r", {
      paragraphs: [
        { level: 1 },
        { level: 2, bullet: "•" },
        { level: 1, bullet: "•" },
        { level: 2, bullet: "•" },
      ],
    });
    const { result } = await stageAndApply(deck, [remove(0)]);
    expect(list(deck).paragraphs?.[0]).toEqual({ level: 2 });
    expect(result).toMatchObject({
      verified: true,
      needs_follow_up: false,
      left_out: [],
      warnings: [
        'slide 2: the bullet of “Capex of 24 m” in “Decisions” changed with the removal; no operation sets bullets, so it is listed for the user under "Check this".',
      ],
      flags: [
        {
          from: "/changes/0",
          slide: 2,
          kind: "other",
          shape: "the text “Approve budget / Capex of 24 m…”",
          proposed: "",
          check: "bullet_changed",
        },
      ],
    });
  });

  it("lists a bullet that still shows but changed its character for the user", async () => {
    const deck = listDeck("\r", {
      paragraphs: [
        { level: 1, bullet: "–" },
        { level: 2, bullet: "•" },
        { level: 1, bullet: "•" },
        { level: 2, bullet: "•" },
      ],
    });
    const { result } = await stageAndApply(deck, [remove(0)]);
    expect(list(deck).paragraphs?.[0]).toEqual({ level: 2, bullet: "–" });
    expect(result).toMatchObject({
      verified: true,
      needs_follow_up: false,
      flags: [
        {
          kind: "other",
          shape: "the text “Approve budget / Capex of 24 m…”",
          proposed: "",
          check: "bullet_changed",
        },
      ],
    });
  });

  for (const mergeKeeps of ["first", "last"] as const)
    it(`joins a removed first item onto the item below, not the heading above it (merge keeps the ${mergeKeeps})`, async () => {
      // An unbulleted heading over bulleted items: the item below looks like the removed one.
      const deck = listDeck("\r", {
        mergeKeeps,
        paragraphs: [
          { level: 1 },
          { level: 1, bullet: "•" },
          { level: 1, bullet: "•" },
          { level: 1, bullet: "•" },
        ],
      });
      const { result } = await stageAndApply(deck, [remove(1)]);
      expect(list(deck).text).toBe("Approve budget\rLaunch wave 2\rNote risks");
      expect(list(deck).paragraphs).toEqual([
        { level: 1 },
        { level: 1, bullet: "•" },
        { level: 1, bullet: "•" },
      ]);
      expect(result).toMatchObject({ verified: true, warnings: [] });
      expect(result.flags).toBeUndefined();
    });

  it("reports a level and an alignment the host did not write back", async () => {
    const deck = listDeck("\r", {
      paragraphFormatsStay: true,
      paragraphs: [
        { level: 1, bullet: "•", align: "Center" },
        { level: 2, bullet: "•" },
        { level: 1, bullet: "•" },
        { level: 2, bullet: "•" },
      ],
    });
    const { result } = await stageAndApply(deck, [remove(0)]);
    expect(list(deck).paragraphs?.[0]).toMatchObject({
      level: 1,
      align: "Center",
    });
    // The removal counts as not made, with the reason: one left out, none made.
    expect(result).toMatchObject({
      status: "partial",
      verified: false,
      changed: [],
      left_out: [
        "slide 2: removal of “Approve budget” from “Decisions” not as intended: indent level and alignment of “Capex of 24 m” not kept",
      ],
    });
  });

  it("still counts another text change of the same shape as made", async () => {
    const deck = listDeck("\r", { paragraphFormatsStay: true });
    const { result } = await stageAndApply(deck, [
      remove(0),
      {
        op: "replace_text",
        slideId: S2,
        shapeId: "21",
        find: "risks",
        replace: "the risks",
        occurrence: null,
      },
    ]);
    expect(result).toMatchObject({
      status: "partial",
      changed: ["slide 2: text of “Decisions”"],
      left_out: [
        "slide 2: removal of “Approve budget” from “Decisions” not as intended: indent level of “Capex of 24 m” not kept",
      ],
    });
  });

  it("never reports a removal verified where PowerPoint did not hand over the looks", async () => {
    const deck = listDeck("\r", { bulletsUnread: true });
    const { result } = await stageAndApply(deck, [remove(2)]);
    expect(list(deck).text).toBe("Approve budget\rCapex of 24 m\rNote risks");
    expect(result).toMatchObject({
      status: "partial",
      verified: false,
      needs_follow_up: true,
      changed: [],
      left_out: [
        "slide 2: removal of “Launch wave 2” from “Decisions” not confirmed: PowerPoint did not hand over the level, alignment and bullet of the lines next to it",
      ],
    });
  });

  it("finds nothing new in a shape that had a blank line before the change", async () => {
    const deck = listDeck("\r", {}, [
      { text: "Approve budget", level: 1 },
      { text: "Launch wave 2", level: 1 },
      { text: "", level: 1 },
    ]);
    const { result } = await stageAndApply(deck, [
      {
        op: "set_paragraph",
        slideId: S2,
        shapeId: "21",
        paragraph: 1,
        old: "Launch wave 2",
        text: "Launch wave 3",
        level: null,
      },
    ]);
    expect(result).toMatchObject({
      verified: true,
      needs_follow_up: false,
      warnings: [],
    });
  });
});
