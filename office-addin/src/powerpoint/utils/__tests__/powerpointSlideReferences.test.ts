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

import { CONTENT_LAYOUT_ID } from "../../../test/mocks/powerpoint/aurelisMaster";
import {
  BOARD,
  boardDeck,
  boardSlide,
} from "../../../test/mocks/powerpoint/boardDeck";
import { stageAndApply } from "../../../test/mocks/powerpoint/changeRun";
import { removeFakePowerPoint } from "../../../test/mocks/powerpoint/fakePowerPoint";
import {
  resultDependents,
  resultDependentsUnchecked,
} from "../../components/PowerPointApprovalItemCard";
import { forgetPowerPointChangesForTests } from "../powerpointAcceptedChanges";
import { resetPowerPointApplyForTests } from "../powerpointApplyCall";
import { continuedReferences } from "../powerpointDependents";
import { forgetLayoutAnalysesForTests } from "../powerpointLayouts";

import type {
  FakeDeck,
  FakeShape,
} from "../../../test/mocks/powerpoint/fakePowerPoint";
import type { PowerPointApplyResult } from "../powerpointChangeWrite";
import type * as dependentsModule from "../powerpointDependents";

vi.mock("@erato/frontend/library", async () => {
  const mock = await import("../../../test/helpers/eratoLibraryMock");
  return mock.createEratoLibraryMock({});
});

const failing = vi.hoisted(() => ({ check: false }));
vi.mock("../powerpointDependents", async (importOriginal) => {
  const actual = await importOriginal<typeof dependentsModule>();
  return {
    ...actual,
    findDependents: (...args: Parameters<typeof actual.findDependents>) =>
      failing.check
        ? Promise.reject(new Error("GeneralException"))
        : actual.findDependents(...args),
  };
});

const [S1, S2, S3, S4] = BOARD;

beforeAll(() => i18n.loadAndActivate({ locale: "en", messages: {} }));
beforeEach(() => {
  forgetPowerPointChangesForTests();
  forgetLayoutAnalysesForTests();
  resetPowerPointApplyForTests();
  globalThis.localStorage.clear();
  failing.check = false;
});
afterEach(() => {
  removeFakePowerPoint();
  vi.restoreAllMocks();
});

const REFERENCE = /\b(?:slides|slide|folien|folie)\s+(\d{1,3})\b/gi;

/** Every "slide N" in the deck's text, with the id of the slide it names in the deck's order. */
function namedSlides(deck: FakeDeck) {
  const named = new Map<string, string[]>();
  for (const slide of deck.slides)
    for (const shape of slide.shapes) {
      if (shape.role === "Title") continue;
      const ids = [...(shape.text ?? "").matchAll(REFERENCE)].map(
        (match) => deck.slides[Number(match[1]) - 1]?.id ?? "no slide",
      );
      if (ids.length > 0) named.set(`${slide.id}|${shape.id}`, ids);
    }
  return named;
}

/**
 * The references of the deck that no longer name the slide they named before the change, by
 * slide id, where they are now: what the pane must list, no more and no less.
 */
function wrongInDeck(before: ReadonlyMap<string, string[]>, deck: FakeDeck) {
  const after = namedSlides(deck);
  return deck.slides.flatMap((slide, i) =>
    slide.shapes.flatMap((shape) => {
      const key = `${slide.id}|${shape.id}`;
      const texts = [...(shape.text ?? "").matchAll(REFERENCE)].map(
        (match) => match[0],
      );
      return (after.get(key) ?? []).flatMap((id, k) =>
        id === before.get(key)?.[k]
          ? []
          : [{ slide: i + 1, shapeId: shape.id, text: texts[k] }],
      );
    }),
  );
}

const listed = (result: PowerPointApplyResult) =>
  (result.dependents ?? []).flatMap(({ kind, slide, shapeId, text }) =>
    kind === "reference" ? [{ slide, shapeId, text }] : [],
  );

/** Applies the change to the deck and returns the result with the deck's wrong references. */
async function run(deck: FakeDeck, changes: unknown[]) {
  const before = namedSlides(deck);
  const { result } = await stageAndApply(deck, changes);
  return { result, wrong: wrongInDeck(before, deck) };
}

const replace = (
  slideId: string,
  shapeId: string,
  find: string,
  to: string,
) => ({
  op: "replace_text",
  slideId,
  shapeId,
  find,
  replace: to,
  occurrence: null,
});

function textShape(id: string, name: string, text: string): FakeShape {
  return {
    id,
    name,
    type: "TextBox",
    text,
    left: 60,
    top: 120 + Number(id) * 10,
    width: 600,
    height: 40,
  };
}

/** The board deck with "see slide 4" (Outlook) on slide 2. */
function noteDeck(text = "Details: see slide 4"): FakeDeck {
  const deck = boardDeck();
  deck.slides[1].shapes.push(textShape("21", "Note", text));
  return deck;
}

describe("slide references the change renumbered itself", () => {
  it("lists none when a move and its renumbering come in one change, and the deck names the same slides", async () => {
    const deck = noteDeck();
    const { result, wrong } = await run(deck, [
      { op: "move_slide", slideId: S4, afterSlideId: S1 },
      replace(S2, "21", "slide 4", "slide 2"),
    ]);
    expect(result).toMatchObject({ status: "applied", verified: true });
    expect(deck.slides[2].shapes.at(-1)?.text).toBe("Details: see slide 2");
    expect(wrong).toEqual([]);
    expect(result.dependents).toBeUndefined();
    expect(result).not.toHaveProperty("dependentsUnchecked");
    expect(resultDependents({ result })).toEqual([]);
  });

  it("lists a reference the change left, read in the old order", async () => {
    const deck = noteDeck();
    const { result, wrong } = await run(deck, [
      { op: "move_slide", slideId: S4, afterSlideId: S1 },
    ]);
    expect(wrong).toEqual([{ slide: 3, shapeId: "21", text: "slide 4" }]);
    expect(result.dependents).toEqual([
      {
        slide: 3,
        // Named by its label, as the card names shapes; the model reads it in words.
        shape: "the text “Details: see slide 4”",
        label: { kind: "text", text: "Details: see slide 4" },
        shapeId: "21",
        kind: "reference",
        text: "slide 4",
        why: "names slide 4, which is now slide 2",
      },
    ]);
  });

  it.each([
    ["slide 3", "names slide 3, but the slide it named is now slide 2"],
    // Slide 1 did not move: read in the old order, this number looks right.
    ["slide 1", "names slide 1, but the slide it named is now slide 2"],
    ["slide 9", "names slide 9, but the slide it named is now slide 2"],
  ])(
    "lists a renumbering to %s, which names another slide",
    async (to, why) => {
      const deck = noteDeck("Details: see slide 4 (outlook)");
      const { result, wrong } = await run(deck, [
        { op: "move_slide", slideId: S4, afterSlideId: S1 },
        replace(S2, "21", "see slide 4 (outlook)", `see ${to} (outlook)`),
      ]);
      expect(wrong).toEqual([{ slide: 3, shapeId: "21", text: to }]);
      expect(listed(result)).toEqual(wrong);
      expect(result.dependents?.[0].why).toBe(why);
    },
  );

  it("lists a number the change left in a paragraph it did not touch, though it wrote the shape", async () => {
    const deck = noteDeck("Revenue: see slide 2\rDetails: see slide 4");
    const { result, wrong } = await run(deck, [
      { op: "move_slide", slideId: S4, afterSlideId: S1 },
      replace(S2, "21", "Details: see slide 4", "Details: see slide 2"),
    ]);
    // "slide 2" in the first paragraph now names Outlook, a slide the text also names.
    expect(wrong).toEqual([{ slide: 3, shapeId: "21", text: "slide 2" }]);
    expect(listed(result)).toEqual(wrong);
    expect(result.dependents?.[0].why).toBe(
      "names slide 2, which is now slide 3",
    );
  });

  it("reads a reworded paragraph against the slides its text named", async () => {
    const right = noteDeck();
    const kept = await run(right, [
      { op: "move_slide", slideId: S4, afterSlideId: S1 },
      replace(S2, "21", "Details: see slide 4", "The outlook is on slide 2"),
    ]);
    expect(kept.wrong).toEqual([]);
    expect(kept.result.dependents).toBeUndefined();

    const stale = noteDeck();
    const left = await run(stale, [
      { op: "move_slide", slideId: S4, afterSlideId: S1 },
      replace(S2, "21", "Details: see slide 4", "The outlook is on slide 4"),
    ]);
    expect(listed(left.result)).toEqual([
      { slide: 3, shapeId: "21", text: "slide 4" },
    ]);
    expect(left.result.dependents?.[0].why).toBe(
      "names slide 4, which is now slide 2",
    );

    const other = noteDeck();
    const elsewhere = await run(other, [
      { op: "move_slide", slideId: S4, afterSlideId: S1 },
      replace(S2, "21", "Details: see slide 4", "The outlook is on slide 1"),
    ]);
    expect(listed(elsewhere.result)).toEqual([
      { slide: 3, shapeId: "21", text: "slide 1" },
    ]);
    expect(elsewhere.result.dependents?.[0].why).toBe(
      "names slide 1, but the slide it named is now slide 2",
    );
  });
});

const IDS = Array.from({ length: 31 }, (_, i) => `${256 + i}#${2001 + i}`);
const id = (slide: number) => IDS[slide - 1];

const CHAPTERS = {
  en: {
    3: "Summary",
    5: "Performance",
    10: "Segments",
    15: "Cash and capex",
    19: "Efficiency programme",
    21: "Budget proposal",
    25: "Risks",
    27: "Decisions",
    29: "Appendix",
  },
  de: {
    3: "Zusammenfassung",
    5: "Geschäftsentwicklung",
    10: "Bereiche und Regionen",
    16: "Finanzen",
    20: "IT-Projekt",
    22: "Prognose",
    25: "Risiken",
    27: "Beschlüsse",
    29: "Anhang",
  },
} as const;

const REFERENCES = {
  en: {
    3: [
      "4",
      "Content 4",
      "Revenue short of budget\rFree cash flow behind budget (see slide 16)\rBudget for next year",
    ],
    7: [
      "4",
      "Text 4",
      "Source: group controlling; quarterly detail on slide 30",
    ],
    12: [
      "4",
      "Content 4",
      "Revenue up a quarter\rThe new line adds capacity from 2028 (see slide 17)",
    ],
    24: [
      "3",
      "Content 3",
      "Volume and prices up\rThe new line ramps up from Q3 (see slide 17)\rNo acquisitions planned",
    ],
    27: [
      "3",
      "Content 3",
      "Approve the budget (see slide 22)\rApprove capex for the new line\rLaunch wave 2\rNote the risk report (see slide 26)",
    ],
  },
  de: {
    3: [
      "4",
      "Content 4",
      "Umsatz über Vorjahr\rFree Cashflow solide (siehe Folie 17)\rPrognose unter Budget (siehe Folie 23)\rDrei Beschlüsse",
    ],
    12: [
      "4",
      "Content 4",
      "Fläche ausgelastet; das neue Lager schafft ab 2028 Platz (siehe Folie 18)",
    ],
    27: [
      "3",
      "Content 3",
      "Freigabe des neuen Lagers (siehe Folie 18)\rVerlängerung des Rahmenvertrags\rAnpassung der Prognose (siehe Folie 23)\rKenntnisnahme des Risikoberichts (siehe Folie 26)",
    ],
  },
} as const;

/** The board deck with a note on slide 1, which no change here moves. */
function titleNoteDeck(text: string): FakeDeck {
  const deck = boardDeck();
  deck.slides[0].shapes.push(textShape("21", "Note", text));
  return deck;
}

const [S5, S6] = ["260#1005", "261#1006"];

/** Six slides, the last two the risks and the appendix, with a note on slide 1. */
function sixSlideDeck(text: string): FakeDeck {
  const deck = titleNoteDeck(text);
  deck.slides.push(boardSlide(S5, "Risks"), boardSlide(S6, "Appendix"));
  return deck;
}

const noteText = (deck: FakeDeck) =>
  deck.slides[0].shapes.find((shape) => shape.id === "21")?.text;

const setParagraph = (paragraph: number, old: string, text: string) => ({
  op: "set_paragraph",
  slideId: S1,
  shapeId: "21",
  paragraph,
  old,
  text,
  level: null,
});

describe("paragraphs the change removed, reworded or merged", () => {
  it.each([
    ["removes", "", "Details: see slide 3"],
    [
      "rewords",
      "Order intake: covered in the appendix",
      "Order intake: covered in the appendix\rDetails: see slide 3",
    ],
  ])(
    "pairs paragraphs by place: the change %s the one for the deleted slide and renumbers its twin right",
    async (_, text, after) => {
      const deck = titleNoteDeck("Details: see slide 3\rDetails: see slide 4");
      const { result } = await stageAndApply(deck, [
        { op: "delete_slide", slideId: S3 },
        setParagraph(0, "Details: see slide 3", text),
        replace(S1, "21", "see slide 4", "see slide 3"),
      ]);
      expect(noteText(deck)).toBe(after);
      expect(deck.slides[2].id).toBe(S4);
      expect(result.dependents).toBeUndefined();
    },
  );

  // Three lines worded alike: the middle one is removed and its slide moves to the end.
  it.each([
    ["renumbered", "see slide 3", []],
    [
      "left",
      "see slide 4",
      [["slide 4", "names slide 4, which is now slide 3"]],
    ],
  ])(
    "pairs the lines after a removed middle line by place: the last one %s",
    async (_, last, listedWhys) => {
      const deck = titleNoteDeck(
        "Details: see slide 2\rDetails: see slide 3\rDetails: see slide 4",
      );
      const { result } = await stageAndApply(deck, [
        { op: "move_slide", slideId: S3, afterSlideId: S4 },
        setParagraph(1, "Details: see slide 3", ""),
        ...(last === "see slide 4"
          ? []
          : [replace(S1, "21", "see slide 4", last)]),
      ]);
      expect(deck.slides.map((slide) => slide.id)).toEqual([S1, S2, S4, S3]);
      expect(noteText(deck)).toBe(`Details: see slide 2\rDetails: ${last}`);
      expect(
        (result.dependents ?? []).map(({ text, why }) => [text, why]),
      ).toEqual(listedWhys);
    },
  );

  // The outlook line goes with its deleted slide; the orders slide moves before the revenue one.
  it.each([
    ["renumbered", "Revenue is on slide 3", []],
    [
      "left",
      "Revenue is on slide 2",
      [["slide 2", "names slide 2, which is now slide 3"]],
    ],
  ])(
    "pairs reworded lines before a removed last line by place: the revenue line %s",
    async (_, revenue, listedWhys) => {
      const deck = titleNoteDeck(
        "Revenue: see slide 2\rOrders: see slide 3\rOutlook: see slide 4",
      );
      const { result } = await stageAndApply(deck, [
        { op: "delete_slide", slideId: S4 },
        { op: "move_slide", slideId: S3, afterSlideId: S1 },
        setParagraph(0, "Revenue: see slide 2", revenue),
        setParagraph(1, "Orders: see slide 3", "Orders are on slide 2"),
        setParagraph(2, "Outlook: see slide 4", ""),
      ]);
      expect(deck.slides.map((slide) => slide.id)).toEqual([S1, S3, S2]);
      expect(noteText(deck)).toBe(`${revenue}\rOrders are on slide 2`);
      expect(
        (result.dependents ?? []).map(({ text, why }) => [text, why]),
      ).toEqual(listedWhys);
    },
  );

  it("lists numbers swapped in a reworded paragraph", async () => {
    // Outlook is slide 2 after the move, revenue slide 3: both numbers name the other slide.
    const deck = titleNoteDeck(
      "Revenue (see slide 2) and outlook (see slide 4)",
    );
    const { result } = await stageAndApply(deck, [
      { op: "move_slide", slideId: S4, afterSlideId: S1 },
      replace(
        S1,
        "21",
        "Revenue (see slide 2) and outlook (see slide 4)",
        "Outlook first (see slide 3), then revenue (see slide 2)",
      ),
    ]);
    expect(deck.slides.map((slide) => slide.id)).toEqual([S1, S4, S2, S3]);
    expect(listed(result)).toEqual([
      { slide: 1, shapeId: "21", text: "slide 3" },
      { slide: 1, shapeId: "21", text: "slide 2" },
    ]);
  });

  it("lists swapped numbers in paragraphs the change merged", async () => {
    const deck = titleNoteDeck("Revenue (see slide 2)\rOutlook (see slide 4)");
    const { result } = await stageAndApply(deck, [
      { op: "move_slide", slideId: S4, afterSlideId: S1 },
      setParagraph(
        0,
        "Revenue (see slide 2)",
        "Revenue (see slide 2), outlook (see slide 3)",
      ),
      setParagraph(1, "Outlook (see slide 4)", ""),
    ]);
    expect(listed(result)).toEqual([
      { slide: 1, shapeId: "21", text: "slide 2" },
      { slide: 1, shapeId: "21", text: "slide 3" },
    ]);
  });

  it("lists a reworded reference whose number names a slide another paragraph names", async () => {
    // After the delete, orders are slide 2 and the outlook slide 3.
    const deck = titleNoteDeck("Orders (see slide 3)\rOutlook (see slide 4)");
    const { result } = await stageAndApply(deck, [
      { op: "delete_slide", slideId: S2 },
      replace(S1, "21", "Outlook (see slide 4)", "The outlook is on slide 2"),
      replace(S1, "21", "see slide 3", "see slide 2"),
    ]);
    expect(result.dependents).toEqual([
      expect.objectContaining({
        text: "slide 2",
        why: "names slide 2, but the slide it named is now slide 3",
      }),
    ]);
  });
});

describe("lines the change re-sorts and renumbers with set_paragraph", () => {
  const LINES = "Revenue – slide 2\rOrder intake – slide 3\rOutlook – slide 4";
  const resort = (texts: string[]) => [
    { op: "move_slide", slideId: S4, afterSlideId: S1 },
    setParagraph(0, "Revenue – slide 2", texts[0]),
    setParagraph(1, "Order intake – slide 3", texts[1]),
    setParagraph(2, "Outlook – slide 4", texts[2]),
  ];

  it("lists nothing when each line keeps its words and names its slide", async () => {
    const deck = titleNoteDeck(LINES);
    const { result } = await stageAndApply(
      deck,
      resort([
        "Outlook – slide 2",
        "Revenue – slide 3",
        "Order intake – slide 4",
      ]),
    );
    expect(deck.slides.map((slide) => slide.id)).toEqual([S1, S4, S2, S3]);
    expect(result.dependents).toBeUndefined();
  });

  it("lists the lines whose numbers moved with them, with the number each needs", async () => {
    const { result } = await stageAndApply(
      titleNoteDeck(LINES),
      resort([
        "Outlook – slide 2",
        "Revenue – slide 2",
        "Order intake – slide 3",
      ]),
    );
    expect(result.dependents?.map(({ text, why }) => [text, why])).toEqual([
      ["slide 2", "names slide 2, which is now slide 3"],
      ["slide 3", "names slide 3, which is now slide 4"],
    ]);
  });

  it("lists the line that names the slide the line before it names, not that one", async () => {
    const { result } = await stageAndApply(
      titleNoteDeck("Revenue: see slide 2\rOutlook: Folie 4"),
      [
        { op: "move_slide", slideId: S4, afterSlideId: S1 },
        setParagraph(0, "Revenue: see slide 2", "Outlook: Folie 2"),
        setParagraph(1, "Outlook: Folie 4", "Revenue: see slide 2"),
      ],
    );
    expect(result.dependents?.map(({ text, why }) => [text, why])).toEqual([
      ["slide 2", "names slide 2, which is now slide 3"],
    ]);
  });
});

describe("a removal the check finds not made", () => {
  const noteShape = (deck: FakeDeck) => deck.slides[0].shapes.at(-1)!;

  // Slide 3 is deleted, so the old slide 4 is slide 3: the change renumbers its line right.
  it("reads what the deck holds when the host keeps the break of a removed twin", async () => {
    const deck = titleNoteDeck(
      "Intro\rDetails: see slide 3\rDetails: see slide 4",
    );
    Object.assign(noteShape(deck), { breaksStay: true });
    const { result } = await stageAndApply(deck, [
      { op: "delete_slide", slideId: S3 },
      setParagraph(1, "Details: see slide 3", ""),
      replace(S1, "21", "see slide 4", "see slide 3"),
    ]);
    expect(noteText(deck)).toBe("Intro\r\rDetails: see slide 3");
    expect(deck.slides[2].id).toBe(S4);
    expect(result.left_out).not.toEqual([]);
    expect(result.dependents).toBeUndefined();
  });

  it("reads what the deck holds when the host ignores the level of a renumbered line", async () => {
    const deck = titleNoteDeck("Intro\rDetails: see slide 4");
    Object.assign(noteShape(deck), {
      paragraphFormatsStay: true,
      paragraphs: [1, 1].map((level) => ({ level, bullet: "•" })),
    });
    const { result } = await stageAndApply(deck, [
      { op: "delete_slide", slideId: S3 },
      {
        ...setParagraph(1, "Details: see slide 4", "Details: see slide 3"),
        level: 2,
      },
    ]);
    expect(noteText(deck)).toBe("Intro\rDetails: see slide 3");
    expect(deck.slides[2].id).toBe(S4);
    expect(result.left_out).not.toEqual([]);
    expect(result.dependents).toBeUndefined();
  });

  it("lists the numbers the change left stale beside it", async () => {
    const deck = titleNoteDeck(
      "Revenue: see slide 2\rOrders: see slide 3\rOutlook: see slide 4",
    );
    Object.assign(noteShape(deck), {
      bulletsUnread: true,
      paragraphs: [1, 2, 3].map(() => ({ level: 1, bullet: "•" })),
    });
    const { result } = await stageAndApply(deck, [
      { op: "delete_slide", slideId: S2 },
      setParagraph(0, "Revenue: see slide 2", ""),
    ]);
    expect(result.left_out).toEqual([expect.stringContaining("not confirmed")]);
    expect(noteText(deck)).toBe("Orders: see slide 3\rOutlook: see slide 4");
    expect(result.dependents?.map(({ text, why }) => [text, why])).toEqual([
      ["slide 3", "names slide 3, which is now slide 2"],
      ["slide 4", "names slide 4, which is now slide 3"],
    ]);
  });
});

describe("re-sorted lines, one of them reworded", () => {
  it("pairs a reworded line with the line at its place only where nothing was re-sorted", async () => {
    // The reworded revenue line sits where the orders line was; slide 4 is now the orders slide.
    const { result } = await stageAndApply(
      titleNoteDeck(
        "Revenue: see slide 2\rOrders: see slide 3\rOutlook: see slide 4",
      ),
      [
        { op: "move_slide", slideId: S4, afterSlideId: S1 },
        setParagraph(0, "Revenue: see slide 2", "Outlook: see slide 2"),
        setParagraph(1, "Orders: see slide 3", "The revenue is on slide 4"),
        setParagraph(2, "Outlook: see slide 4", "Order intake: slide 4"),
      ],
    );
    expect(listed(result).map(({ text }) => text)).toEqual([
      "slide 4",
      "slide 4",
    ]);
  });
});

describe("a new reference counted in the old order", () => {
  it("is listed, though the reference beside it matches", async () => {
    // After slide 3 is deleted the risks are slide 4; slide 5 is the appendix.
    const { result } = await stageAndApply(
      sixSlideDeck("Revenue grew strongly (see slide 2) in all regions."),
      [
        { op: "delete_slide", slideId: S3 },
        replace(
          S1,
          "21",
          "in all regions.",
          "in all regions; risks are on slide 5.",
        ),
      ],
    );
    expect(result.dependents).toEqual([
      expect.objectContaining({
        text: "slide 5",
        why: "names slide 5 in text the change rewrote: check this reference",
      }),
    ]);
  });
});

describe("reworded text that cannot be matched to the text as checked", () => {
  it("says to check a number it cannot match, not how to change it", async () => {
    const { result } = await stageAndApply(
      titleNoteDeck("Compare revenue (slide 2) with the outlook (slide 4)"),
      [
        { op: "move_slide", slideId: S4, afterSlideId: S1 },
        replace(
          S1,
          "21",
          "Compare revenue (slide 2) with the outlook (slide 4)",
          "Outlook first (slide 2), then revenue (slide 3)",
        ),
      ],
    );
    expect(result.dependents?.map(({ why }) => why)).toEqual([
      "names slide 2 in text the change rewrote: check this reference",
      "names slide 3 in text the change rewrote: check this reference",
    ]);
  });

  it("keeps the warning, but not for a slide the change inserts", async () => {
    const deck = titleNoteDeck("Details: see slide 4");
    const { result } = await stageAndApply(deck, [
      {
        op: "add_slide",
        layoutId: CONTENT_LAYOUT_ID,
        afterSlideId: S1,
        fill: [{ key: "title", paragraphs: ["New section"] }],
      },
      replace(
        S1,
        "21",
        "Details: see slide 4",
        "New section on slide 2, details on slide 5",
      ),
    ]);
    expect(result.dependents).toEqual([
      expect.objectContaining({
        text: "slide 5",
        why: "names slide 5 in text the change rewrote: check this reference",
      }),
    ]);
  });

  it("keeps the warning, but not for a number it named before whose slide kept its place", async () => {
    const deck = titleNoteDeck(
      "Revenue (see slide 2) and outlook (see slide 4)",
    );
    const { result } = await stageAndApply(deck, [
      { op: "delete_slide", slideId: S3 },
      replace(
        S1,
        "21",
        "Revenue (see slide 2) and outlook (see slide 4)",
        "Outlook (see slide 3) after revenue (see slide 2)",
      ),
    ]);
    expect(listed(result)).toEqual([
      { slide: 1, shapeId: "21", text: "slide 3" },
    ]);
  });
});

describe("references matched by the words around them in a reworded paragraph", () => {
  const SUMMARY =
    "In short: revenue grew strongly (see slide 2) and the outlook holds (see slide 4)";
  it.each([
    ["slide 3", "slide 2", []],
    [
      "slide 2",
      "slide 3",
      [
        "names slide 2, which is now slide 3",
        "names slide 3, but the slide it named is now slide 2",
      ],
    ],
  ])("renumbered to %s and %s", async (revenue, outlook, whys) => {
    const deck = titleNoteDeck(SUMMARY);
    const { result } = await stageAndApply(deck, [
      { op: "move_slide", slideId: S4, afterSlideId: S1 },
      replace(
        S1,
        "21",
        SUMMARY,
        `In brief: revenue grew strongly (see ${revenue}) and the outlook holds (see ${outlook})`,
      ),
    ]);
    expect((result.dependents ?? []).map(({ why }) => why)).toEqual(whys);
  });

  it("keeps the warning for a new number of a slide that kept its place", async () => {
    const deck = titleNoteDeck(
      "Revenue (see slide 2) and outlook (see slide 4)",
    );
    const { result } = await stageAndApply(deck, [
      { op: "move_slide", slideId: S4, afterSlideId: S1 },
      replace(
        S1,
        "21",
        "Revenue (see slide 2) and outlook (see slide 4)",
        "Outlook first (see slide 1), then revenue (see slide 3)",
      ),
    ]);
    expect(listed(result)).toEqual([
      { slide: 1, shapeId: "21", text: "slide 1" },
      { slide: 1, shapeId: "21", text: "slide 3" },
    ]);
  });
});

describe("lists and ranges of slides", () => {
  it.each([
    ["slides 3–4", "slides 2–3", []],
    ["slides 3–4", "slides 2–4", ["slides 2–4"]],
    ["Folien 3 und 4", "Folien 2 und 4", ["Folien 2 und 4"]],
    ["slides 3, 4 and 2", "slides 2, 3 and 4", ["slides 2, 3 and 4"]],
  ])("checks every number of %s renumbered to %s", async (from, to, wrong) => {
    const deck = titleNoteDeck(`Details on ${from}`);
    const { result } = await stageAndApply(deck, [
      { op: "delete_slide", slideId: S2 },
      replace(S1, "21", from, to),
    ]);
    expect(listed(result).map(({ text }) => text)).toEqual(wrong);
  });

  it("lists a range the change left once, by its first wrong number", async () => {
    const deck = titleNoteDeck("Details on slides 1–3");
    const { result } = await stageAndApply(deck, [
      { op: "delete_slide", slideId: S2 },
    ]);
    expect(result.dependents).toEqual([
      expect.objectContaining({
        text: "slides 1–3",
        why: "names slide 2, which was deleted",
      }),
    ]);
  });

  it("takes a range the change left as right while it covers the same slides", async () => {
    const same = await stageAndApply(titleNoteDeck("Details on slides 2–4"), [
      { op: "move_slide", slideId: S4, afterSlideId: S1 },
    ]);
    expect(same.result.dependents).toBeUndefined();
    const other = await stageAndApply(
      titleNoteDeck("Details on slides 2 and 4"),
      [{ op: "move_slide", slideId: S4, afterSlideId: S1 }],
    );
    expect(other.result.dependents?.map(({ why }) => why)).toEqual([
      "names slide 2, which is now slide 3",
    ]);
  });

  it.each([
    ["slide 2–4", "en"],
    ["Folie 2–4", "de"],
    ["slide 2 to 4", "en"],
  ])(
    "checks both ends of a singular range %s, left or written",
    async (range) => {
      // Slide 4 of six names the risks slide after slide 3 is deleted.
      const left = await stageAndApply(sixSlideDeck(`Details on ${range}`), [
        { op: "delete_slide", slideId: S3 },
      ]);
      expect(listed(left.result).map(({ text }) => text)).toEqual([range]);
      const written = await stageAndApply(
        sixSlideDeck(`Details on ${range}. Intro.`),
        [
          { op: "delete_slide", slideId: S3 },
          replace(S1, "21", "Intro.", "Introduction."),
        ],
      );
      expect(listed(written.result).map(({ text }) => text)).toEqual([range]);
    },
  );

  it.each([
    ["slides 2–4", "slides 2–3", S2],
    ["slides 2, 3 and 4", "slides 2 and 3", S2],
    ["Folien 3 bis 5", "Folien 3 bis 4", S3],
  ])(
    "takes %s renumbered to %s right when the slide at its end is deleted",
    async (from, to, gone) => {
      const deck = sixSlideDeck(`Details on ${from}`);
      const { result } = await stageAndApply(deck, [
        { op: "delete_slide", slideId: gone },
        replace(S1, "21", from, to),
      ]);
      expect(result).toMatchObject({ status: "applied", verified: true });
      expect(result.dependents).toBeUndefined();
    },
  );
});

describe("references the change adds", () => {
  it("lists none for a new reference to a slide the change inserts", async () => {
    const deck = titleNoteDeck("Details: see slide 4\rNew section: tbd");
    const { result } = await stageAndApply(deck, [
      {
        op: "add_slide",
        layoutId: CONTENT_LAYOUT_ID,
        afterSlideId: S1,
        fill: [{ key: "title", paragraphs: ["New section"] }],
      },
      replace(S1, "21", "see slide 4", "see slide 5"),
      replace(S1, "21", "New section: tbd", "New section: see slide 2"),
    ]);
    expect(result).toMatchObject({ status: "applied", verified: true });
    expect(deck.slides[4].id).toBe(S4);
    expect(deck.slides[1].shapes[0].text).toBe("New section");
    expect(result.dependents).toBeUndefined();
  });

  it("lists a reference in a text box the change adds unless its number names one slide in both orders", async () => {
    const box = (paragraphs: string[]) => ({
      op: "add_text_box",
      slideId: S1,
      paragraphs,
      left: 60,
      top: 400,
      width: 300,
      height: 40,
    });
    // Whether "slide 2" counts the outlook after the move or the revenue before it cannot be told.
    const ambiguous = await stageAndApply(titleNoteDeck("Unrelated"), [
      { op: "move_slide", slideId: S4, afterSlideId: S1 },
      box(["Outlook: see slide 2", "Board review: see slide 1"]),
    ]);
    expect(ambiguous.result.dependents).toEqual([
      expect.objectContaining({
        text: "slide 2",
        why: "names slide 2 in text the change rewrote: check this reference",
      }),
    ]);
    const missing = await stageAndApply(titleNoteDeck("Unrelated"), [
      { op: "move_slide", slideId: S4, afterSlideId: S1 },
      box(["Outlook: see slide 9"]),
    ]);
    expect(missing.result.dependents).toEqual([
      expect.objectContaining({
        text: "slide 9",
        why: "names slide 9, which the presentation does not have",
      }),
    ]);
  });
});

describe("continuedReferences", () => {
  const BEFORE = ["s1", "s2", "s3", "s4"];
  const twins = "Details: see slide 3\rDetails: see slide 4";
  const continuing = (written: dependentsModule.WrittenText, raw: string) =>
    continuedReferences(written, raw, BEFORE).reads.map(({ was }) => was);

  it("takes a paragraph the change removed as gone", () => {
    expect(
      continuing({ raw: twins, removed: [0] }, "Details: see slide 3"),
    ).toEqual([[4]]);
    expect([
      ...continuedReferences({ raw: twins, removed: [0] }, "x", BEFORE).left,
    ]).toEqual(["s3", "s4"]);
  });

  it("pairs paragraphs by their words in any order, also when the count changed", () => {
    expect(
      continuing(
        { raw: "Orders: slide 2\rRevenue: slide 3\rOutlook: slide 4" },
        "Outlook: slide 2\rRevenue: slide 3",
      ),
    ).toEqual([[4], [3]]);
  });

  it("follows reorder_paragraphs' order for paragraphs worded alike", () => {
    const raw = "Details: slide 2\rDetails: slide 4";
    const moved = "Details: slide 4\rDetails: slide 2";
    expect(continuing({ raw, order: [1, 0] }, moved)).toEqual([[4], [2]]);
    expect(continuing({ raw }, moved)).toEqual([[2], [4]]);
  });

  it("covers every slide of a range", () => {
    expect(
      continuing({ raw: "See slide 2–4" }, "See slides 2 to 3 and 5"),
    ).toEqual([[2, 3, 4]]);
  });
});

/**
 * A fictive 31-slide board deck shaped like the benchmark's two decks: chapter slides listed on an
 * agenda on slide 2 and "see slide N" references on slides 3, 7, 12, 24 and 27 (English) or 3, 12
 * and 27 (German).
 */
function benchDeck(language: "en" | "de"): FakeDeck {
  const chapters: Record<number, string> = CHAPTERS[language];
  const references: Record<number, readonly string[]> = REFERENCES[language];
  const deck = boardDeck({
    slides: IDS.map((slideId, i) =>
      boardSlide(
        slideId,
        chapters[i + 1] ?? (i === 1 ? "Agenda" : `Topic ${i + 1}`),
      ),
    ),
  });
  deck.slides[1].shapes.push(
    textShape("20", "Agenda list", Object.values(chapters).join("\r")),
  );
  for (const [slide, [shapeId, name, text]] of Object.entries(references))
    deck.slides[Number(slide) - 1].shapes.push(textShape(shapeId, name, text));
  return deck;
}

/** A benchmark pattern: its slide operations, and the renumbering the model sent with them. */
interface Pattern {
  language: "en" | "de";
  slides: unknown[];
  renumber: unknown[];
  /** One renumbering of `renumber` made wrong, with the reference it leaves wrong. */
  mutation: {
    index: number;
    change: unknown;
    wrong: { slide: number; shapeId: string; text: string }[];
  };
}

const PATTERNS: Record<string, Pattern> = {
  "D08: delete a slide": {
    language: "en",
    slides: [{ op: "delete_slide", slideId: id(18) }],
    renumber: [
      replace(id(7), "4", "slide 30", "slide 29"),
      replace(id(27), "3", "see slide 22", "see slide 21"),
      replace(id(27), "3", "see slide 26", "see slide 25"),
    ],
    mutation: {
      index: 2,
      change: replace(id(27), "3", "see slide 26", "see slide 24"),
      wrong: [{ slide: 26, shapeId: "3", text: "slide 24" }],
    },
  },
  "D09: move two slides": {
    language: "en",
    slides: [
      { op: "move_slide", slideId: id(25), afterSlideId: id(20) },
      { op: "move_slide", slideId: id(26), afterSlideId: id(20) },
    ],
    renumber: [
      {
        op: "reorder_paragraphs",
        slideId: id(2),
        shapeId: "20",
        order: [0, 1, 2, 3, 4, 6, 5, 7, 8],
      },
      replace(id(27), "3", "see slide 22", "see slide 24"),
      replace(id(27), "3", "see slide 26", "see slide 22"),
    ],
    // The budget reference left at 22 now names the risk slide, which the same text also names.
    mutation: {
      index: 1,
      change: replace(id(27), "3", "Launch wave 2", "Launch wave 2 now"),
      wrong: [{ slide: 27, shapeId: "3", text: "slide 22" }],
    },
  },
  "D20: move a slide to the end of the appendix": {
    language: "de",
    slides: [{ op: "move_slide", slideId: id(15), afterSlideId: id(31) }],
    renumber: [
      replace(id(3), "4", "siehe Folie 17", "siehe Folie 16"),
      replace(id(3), "4", "siehe Folie 23", "siehe Folie 22"),
      replace(id(12), "4", "siehe Folie 18", "siehe Folie 17"),
      replace(id(27), "3", "siehe Folie 18", "siehe Folie 17"),
      replace(id(27), "3", "siehe Folie 23", "siehe Folie 22"),
      replace(id(27), "3", "siehe Folie 26", "siehe Folie 25"),
    ],
    mutation: {
      index: 2,
      change: replace(id(12), "4", "ab 2028", "ab 2029"),
      wrong: [{ slide: 12, shapeId: "4", text: "Folie 18" }],
    },
  },
  "D21: delete two slides": {
    language: "de",
    slides: [
      { op: "delete_slide", slideId: id(20) },
      { op: "delete_slide", slideId: id(21) },
    ],
    renumber: [
      {
        op: "set_paragraph",
        slideId: id(2),
        shapeId: "20",
        paragraph: 4,
        old: "IT-Projekt",
        text: "",
        level: null,
      },
      replace(id(3), "4", "siehe Folie 23", "siehe Folie 21"),
      replace(id(27), "3", "siehe Folie 23", "siehe Folie 21"),
      replace(id(27), "3", "siehe Folie 26", "siehe Folie 24"),
    ],
    mutation: {
      index: 3,
      change: replace(id(27), "3", "siehe Folie 26", "siehe Folie 25"),
      wrong: [{ slide: 25, shapeId: "3", text: "Folie 25" }],
    },
  },
};

describe.each(Object.entries(PATTERNS))("%s", (_, pattern) => {
  it("lists exactly the references the slide operations alone leave wrong", async () => {
    const deck = benchDeck(pattern.language);
    const { result, wrong } = await run(deck, pattern.slides);
    expect(result).toMatchObject({ status: "applied", verified: true });
    expect(wrong.length).toBeGreaterThan(0);
    expect(listed(result)).toEqual(wrong);
  });

  it("lists nothing when the same change renumbers them, and the deck names the slides it named", async () => {
    const deck = benchDeck(pattern.language);
    const { result, wrong } = await run(deck, [
      ...pattern.slides,
      ...pattern.renumber,
    ]);
    expect(result).toMatchObject({ status: "applied", verified: true });
    expect(deck.slides.map((slide) => slide.id)).not.toEqual(IDS);
    expect(wrong).toEqual([]);
    expect(result.dependents).toBeUndefined();
  });

  it("lists a renumbering that went wrong, and only that one", async () => {
    const deck = benchDeck(pattern.language);
    const renumber = pattern.renumber.map((change, i) =>
      i === pattern.mutation.index ? pattern.mutation.change : change,
    );
    const { result, wrong } = await run(deck, [...pattern.slides, ...renumber]);
    expect(result).toMatchObject({ status: "applied", verified: true });
    expect(wrong).toEqual(pattern.mutation.wrong);
    expect(listed(result)).toEqual(wrong);
    expect(
      (result.dependents ?? []).filter((item) => item.kind === "agenda"),
    ).toEqual([]);
  });
});

describe("a check of agendas and slide references that fails", () => {
  it("says so in the result and under the change, and the change stands", async () => {
    failing.check = true;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const deck = noteDeck();
    const { result } = await run(deck, [
      { op: "move_slide", slideId: S4, afterSlideId: S1 },
    ]);
    expect(result).toMatchObject({
      status: "applied",
      verified: true,
      dependentsUnchecked: true,
    });
    expect(result.dependents).toBeUndefined();
    expect(result.warnings).toContain(
      "Agenda lines and slide references were not checked against the new slide order.",
    );
    expect(resultDependentsUnchecked({ result })).toBe(true);
    expect(warn).toHaveBeenCalledWith(
      "[PowerPoint] checking agendas and slide references",
      expect.objectContaining({ message: "GeneralException" }),
    );
  });
});
