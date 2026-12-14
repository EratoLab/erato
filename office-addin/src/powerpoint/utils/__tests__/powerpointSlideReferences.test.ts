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
        shape: "Note",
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

describe("paragraphs the change emptied, reworded or merged", () => {
  it.each([
    ["empties", ""],
    ["rewords", "Order intake: covered in the appendix"],
  ])(
    "pairs paragraphs by place: the change %s the one for the deleted slide and renumbers its twin right",
    async (_, text) => {
      const deck = titleNoteDeck("Details: see slide 3\rDetails: see slide 4");
      const { result } = await stageAndApply(deck, [
        { op: "delete_slide", slideId: S3 },
        setParagraph(0, "Details: see slide 3", text),
        replace(S1, "21", "see slide 4", "see slide 3"),
      ]);
      expect(noteText(deck)).toBe(`${text}\rDetails: see slide 3`);
      expect(deck.slides[2].id).toBe(S4);
      expect(result.dependents).toBeUndefined();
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

describe("reworded text that cannot be matched to the text as checked", () => {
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
        why: "names slide 5 in text the change reworded, so the slide it should name is not known",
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
        why: "names slide 3, which is now slide 2",
      }),
    ]);
  });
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

  it("reads a text box the change adds in the new order", async () => {
    const box = (paragraphs: string[]) => ({
      op: "add_text_box",
      slideId: S1,
      paragraphs,
      left: 60,
      top: 400,
      width: 300,
      height: 40,
    });
    const right = await stageAndApply(titleNoteDeck("Unrelated"), [
      { op: "move_slide", slideId: S4, afterSlideId: S1 },
      box(["Outlook: see slide 2", "Revenue: see slide 3"]),
    ]);
    expect(right.result.dependents).toBeUndefined();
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

  it("takes a paragraph the change emptied as gone when the text has one paragraph fewer", () => {
    const { reads, left } = continuedReferences(
      { raw: twins, emptied: [0] },
      "Details: see slide 3",
      BEFORE,
    );
    expect(reads.map(({ named }) => named)).toEqual([
      [{ number: 4, slideId: "s4" }],
    ]);
    expect([...left]).toEqual(["s3"]);
  });

  it("pairs paragraphs by their words, in order, when the count changed otherwise", () => {
    const { reads } = continuedReferences(
      { raw: "Orders: slide 2\rRevenue: slide 3\rOutlook: slide 4" },
      "Revenue: slide 2\rOutlook: slide 3",
      BEFORE,
    );
    expect(reads.map(({ named }) => named[0]?.slideId)).toEqual(["s3", "s4"]);
  });

  it("follows reorder_paragraphs' order", () => {
    const { reads } = continuedReferences(
      { raw: "Revenue: slide 2\rOutlook: slide 4", order: [1, 0] },
      "Outlook: slide 2\rRevenue: slide 3",
      BEFORE,
    );
    expect(reads.map(({ named }) => named[0]?.slideId)).toEqual(["s4", "s2"]);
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
