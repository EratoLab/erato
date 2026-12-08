import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  buildDeck,
  deckSlideId,
} from "../../../test/mocks/powerpoint/deckReadFixture";
import {
  installFakePowerPoint,
  removeFakePowerPoint,
  requirementsUpTo,
} from "../../../test/mocks/powerpoint/fakePowerPoint";
import { readPowerPointDeck } from "../powerpointDeckRead";
import { forgetDeckSnapshotForTests } from "../powerpointDeckSnapshot";
import { resetDeckVersionForTests } from "../powerpointDeckVersion";
import { powerpointReadSupport } from "../powerpointReadSupport";
import {
  readPowerPointPresentation,
  readPowerPointSlide,
} from "../powerpointReads";

import type {
  DeckShapeSpec,
  DeckSlideSpec,
} from "../../../test/mocks/powerpoint/deckReadFixture";
import type { ClientToolExecutionResult } from "@erato/frontend/library";

/**
 * What the deck read costs on fictive decks of 31 and 60 slides, against today's route: the
 * overview and then powerpoint_read_slide for every slide. The numbers are printed for the PR.
 */
const MAC = powerpointReadSupport(requirementsUpTo("1.10"), {
  fileApi: true,
  platform: "Mac",
});

beforeEach(() => {
  forgetDeckSnapshotForTests();
  resetDeckVersionForTests();
  vi.spyOn(console, "info").mockImplementation(() => {});
});
afterEach(() => {
  removeFakePowerPoint();
  vi.restoreAllMocks();
});

const WORDS = [
  "order",
  "intake",
  "service",
  "margin",
  "pumps",
  "region",
  "plan",
  "tender",
  "pipeline",
  "growth",
  "cost",
  "contract",
  "renewal",
  "capacity",
  "plant",
  "quality",
  "delivery",
  "backlog",
  "pricing",
  "customers",
  "segment",
  "target",
];
let seed = 11;
const next = () => {
  seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
  return seed >>> 8;
};
const phrase = (n: number) =>
  Array.from({ length: n }, () => WORDS[next() % WORDS.length]).join(" ");
const number = () => `${(next() % 900) / 10 + 10}`;

const footers = (position: number): DeckShapeSpec[] => [
  {
    kind: "date",
    id: "4",
    text: "21 October 2026",
    box: { left: 40, top: 510 },
  },
  {
    kind: "footer",
    id: "5",
    text: "Quillmere Pumps · fictive figures",
    box: { left: 300, top: 510 },
  },
  {
    kind: "slideNumber",
    id: "6",
    text: String(position),
    box: { left: 880, top: 510 },
  },
];

function contentSlide(sldId: number, position: number): DeckSlideSpec {
  const shapes: DeckShapeSpec[] = [
    {
      kind: "text",
      id: "2",
      role: "Title",
      paragraphs: [`${phrase(1)} ${phrase(5)} grows ${number()} % in Q3 2026`],
      box: { left: 40, top: 20, width: 880, height: 50 },
    },
    {
      kind: "text",
      id: "3",
      role: "Body",
      paragraphs: Array.from(
        { length: 5 },
        (_, i) => `${phrase(i % 2 ? 9 : 6)}: €${number()} m`,
      ),
      levels: [1, 2, 2, 1, 2],
      bullets: ["•", "–", "–", "•", "–"],
      box: { left: 40, top: 90, width: 420, height: 380 },
    },
    ...footers(position),
  ];
  if (position % 3 === 0)
    shapes.push({
      kind: "table",
      id: "8",
      box: { left: 500, top: 90, width: 420, height: 200 },
      rows: [
        ["€ m", "Q1", "Q2", "Q3"],
        ...["North", "South", "East", "Total"].map((name) => [
          name,
          number(),
          number(),
          number(),
        ]),
      ],
    });
  if (position % 4 === 0)
    shapes.push({
      kind: "chart",
      id: "7",
      box: { left: 500, top: 300, width: 420, height: 180 },
      chart: {
        title: "Order intake, € m",
        categories: ["Jan", "Feb", "Mar", "Apr", "May", "Jun"],
        series: [2025, 2026].map((year) => ({
          name: String(year),
          values: Array.from({ length: 6 }, () => Number(number())),
          format: "#,##0.0",
        })),
      },
    });
  if (position % 5 === 0)
    shapes.push(
      {
        kind: "picture",
        id: "9",
        alt: `Photo of the ${phrase(3)}`,
        box: { left: 500, top: 300, width: 200, height: 150 },
      },
      {
        kind: "group",
        id: "10",
        box: { left: 760, top: 20, width: 160, height: 40 },
        children: [
          {
            kind: "text",
            id: "11",
            paragraphs: ["Since 1998"],
            box: { left: 760, top: 20 },
          },
          {
            kind: "picture",
            id: "12",
            alt: "Company logo",
            box: { left: 860, top: 20, width: 60, height: 40 },
          },
        ],
      },
    );
  return {
    sldId,
    ...(position % 2 === 0 ? { notes: `${phrase(14)}. ${phrase(10)}.` } : {}),
    shapes,
  };
}

function fictiveDeck(count: number): DeckSlideSpec[] {
  seed = 11;
  return Array.from({ length: count }, (_, i) => {
    const sldId = 256 + i;
    const position = i + 1;
    if (position === 1)
      return {
        sldId,
        layout: "Title Slide",
        notes: "Welcome. All figures are fictive.",
        shapes: [
          {
            kind: "text",
            id: "2",
            role: "CenterTitle",
            paragraphs: ["Quillmere Pumps · Q3 2026 review"],
            box: { left: 60, top: 160 },
          },
          {
            kind: "text",
            id: "3",
            role: "Subtitle",
            paragraphs: ["Board meeting, 21 October 2026"],
            box: { left: 60, top: 260 },
          },
        ],
      };
    if (position === 2)
      return {
        sldId,
        shapes: [
          {
            kind: "text",
            id: "2",
            role: "Title",
            paragraphs: ["Agenda"],
            box: { left: 40, top: 20 },
          },
          {
            kind: "text",
            id: "3",
            role: "Body",
            paragraphs: [
              "Results",
              "Order intake",
              "Service",
              "Outlook",
              "Decisions",
            ],
            bullets: Array(5).fill("ArabicPeriod"),
            box: { left: 40, top: 90 },
          },
          ...footers(position),
        ],
      };
    if (position % 8 === 0)
      return {
        sldId,
        layout: "Section Header",
        shapes: [
          {
            kind: "text",
            id: "2",
            role: "Title",
            paragraphs: [`Part ${position / 8}: ${phrase(2)}`],
            box: { left: 60, top: 200 },
          },
          ...footers(position),
        ],
      };
    return contentSlide(sldId, position);
  });
}

const bytes = (value: unknown) =>
  new TextEncoder().encode(JSON.stringify(value)).length;
const result = (read: ClientToolExecutionResult) => {
  if (!read.ok) throw new Error(read.error);
  return read.result as Record<string, unknown>;
};

async function measure(count: number) {
  const slides = fictiveDeck(count);
  installFakePowerPoint(buildDeck(slides));
  const context = { toolCallId: "t", messageId: `m${count}`, chatId: "c" };
  const deckPages: Record<string, unknown>[] = [];
  let read = result(await readPowerPointDeck(MAC, {}, context));
  deckPages.push(read);
  while (typeof read.nextCursor === "string") {
    read = result(
      await readPowerPointDeck(MAC, { cursor: read.nextCursor }, context),
    );
    deckPages.push(read);
  }
  const markdown = deckPages.map((page) => page.markdown as string).join("");

  let todayBytes = 0;
  let todayCalls = 0;
  let start: number | undefined = 1;
  while (start !== undefined) {
    const overview = result(
      await readPowerPointPresentation(MAC, { startSlide: start }),
    );
    todayBytes += bytes(overview);
    todayCalls += 1;
    start = overview.nextStartSlide as number | undefined;
  }
  for (const spec of slides) {
    let startShape: number | undefined = 0;
    while (startShape !== undefined) {
      const slide = result(
        await readPowerPointSlide(MAC, {
          slideId: deckSlideId(spec.sldId),
          startShape,
        }),
      );
      todayBytes += bytes(slide);
      todayCalls += 1;
      startShape = slide.nextStartShape as number | undefined;
    }
  }
  const deckBytes = deckPages.reduce((sum, page) => sum + bytes(page), 0);
  return {
    slides: count,
    pages: deckPages.length,
    deckBytes,
    markdownChars: markdown.length,
    approxTokens: Math.round(markdown.length / 4),
    todayCalls,
    todayBytes,
    todayApproxTokens: Math.round(todayBytes / 4),
  };
}

describe("deck read size", () => {
  it("reads a 31-slide deck in one call and a 60-slide deck in one or two", async () => {
    const small = await measure(31);
    removeFakePowerPoint();
    forgetDeckSnapshotForTests();
    const large = await measure(60);
    console.log("deck read size", JSON.stringify([small, large], null, 2));
    expect(small.pages).toBe(1);
    expect(large.pages).toBeLessThanOrEqual(2);
    expect(small.deckBytes).toBeLessThan(small.todayBytes);
    expect(large.deckBytes).toBeLessThan(large.todayBytes);
  });
});
