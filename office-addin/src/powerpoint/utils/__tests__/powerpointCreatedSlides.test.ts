import { i18n } from "@lingui/core";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from "vitest";

import { cardText } from "../../../test/helpers/powerpointCard";
import {
  installFakePowerPoint,
  removeFakePowerPoint,
  requirementsUpTo,
} from "../../../test/mocks/powerpoint/fakePowerPoint";
import { setPowerPointLimits } from "../../../test/mocks/powerpoint/limits";
import {
  MASTER_1,
  placeholder,
  templateDeck,
} from "../../../test/mocks/powerpoint/templateDeck";
import { forgetPowerPointChangesForTests } from "../powerpointAcceptedChanges";
import {
  createPowerPointApplyExecutor,
  resetPowerPointApplyForTests,
} from "../powerpointApplyCall";
import { createPowerPointSubmissionExecutor } from "../powerpointChangeSubmission";
import { bytesToBase64 } from "../powerpointGeneratedFile";
import { forgetLayoutAnalysesForTests } from "../powerpointLayouts";
import { powerpointReadSupport } from "../powerpointReadSupport";

import type {
  FakeDeck,
  FakeLayout,
  FakeShape,
  FakeSlide,
} from "../../../test/mocks/powerpoint/fakePowerPoint";
import type { TemplateDeckLayout } from "../../../test/mocks/powerpoint/templateDeck";
import type { PowerPointApplyResult } from "../powerpointChangeWrite";
import type { FileDownloader } from "../powerpointGeneratedFile";
import type { ClientToolExecutionResult } from "@erato/frontend/library";

vi.mock("@erato/frontend/library", async () => {
  const mock = await import("../../../test/helpers/eratoLibraryMock");
  return mock.createEratoLibraryMock({});
});

const MAC = powerpointReadSupport(requirementsUpTo("1.10"), {
  platform: "Mac",
  fileApi: true,
});
const MASTER_ID = `${MASTER_1}#6101`;
const live = (sldLayoutId: number) => `${sldLayoutId}#${sldLayoutId % 83}`;

interface Ph {
  id: number;
  name: string;
  xmlType: string | null;
  idx: number | null;
  /** Office.js placeholder type. */
  role: string;
  box: [number, number, number, number];
  text?: string;
}

/** One layout as the file and as Office.js describe it. */
function layout(sldLayoutId: number, name: string, type: string, phs: Ph[]) {
  const file: TemplateDeckLayout = {
    sldLayoutId,
    name,
    type,
    shapes: phs.map((ph) =>
      placeholder(ph.id, ph.name, ph.xmlType, ph.idx, ph.box, ph.text),
    ),
  };
  const shapes: FakeShape[] = phs.map((ph) => ({
    id: String(ph.id),
    name: ph.name,
    type: "Placeholder",
    role: ph.role,
    left: ph.box[0],
    top: ph.box[1],
    width: ph.box[2],
    height: ph.box[3],
    text: ph.text ?? "",
  }));
  return { file, live: { id: live(sldLayoutId), name, shapes } as FakeLayout };
}

const FOOTER: Ph = {
  id: 4,
  name: "Footer Placeholder 3",
  xmlType: "ftr",
  idx: 11,
  role: "Footer",
  box: [300, 500, 360, 30],
  text: "Presentation title",
};
const DATE: Ph = {
  id: 5,
  name: "Date Placeholder 4",
  xmlType: "dt",
  idx: 10,
  role: "Date",
  box: [40, 500, 200, 30],
  text: "12/4/2026",
};
const TITLE_SLIDE = layout(2147483649, "Title Slide", "title", [
  {
    id: 2,
    name: "Title 1",
    xmlType: "ctrTitle",
    idx: null,
    role: "CenterTitle",
    box: [80, 120, 800, 160],
  },
  {
    id: 3,
    name: "Subtitle 2",
    xmlType: "subTitle",
    idx: 1,
    role: "Subtitle",
    box: [80, 300, 800, 80],
  },
  FOOTER,
]);
const CONTENT = layout(2147483650, "Title and Content", "obj", [
  {
    id: 2,
    name: "Title 1",
    xmlType: "title",
    idx: null,
    role: "Title",
    box: [40, 30, 820, 80],
  },
  {
    id: 3,
    name: "Content Placeholder 2",
    xmlType: null,
    idx: 1,
    role: "Content",
    box: [40, 140, 880, 340],
  },
  FOOTER,
  DATE,
]);
const LAYOUTS = [TITLE_SLIDE, CONTENT];

beforeAll(() => i18n.loadAndActivate({ locale: "en", messages: {} }));
beforeEach(() => {
  forgetPowerPointChangesForTests();
  forgetLayoutAnalysesForTests();
  resetPowerPointApplyForTests();
  globalThis.localStorage.clear();
});
afterEach(() => removeFakePowerPoint());

/** Two slides on the content layout; their footers carry `footers` where given. */
async function openDeck(
  footers: (string | null)[],
  overrides: Partial<FakeDeck> = {},
): Promise<FakeDeck> {
  return {
    masters: [
      {
        id: MASTER_ID,
        name: "Fictive Nordwind",
        layouts: LAYOUTS.map((item) => item.live),
      },
    ],
    slides: footers.map(
      (footer, i): FakeSlide => ({
        id: `${256 + i}#${i + 1}`,
        layout: "Title and Content",
        layoutId: CONTENT.live.id,
        masterId: MASTER_ID,
        shapes: [
          {
            id: "2",
            name: "Title 1",
            type: "Placeholder",
            role: "Title",
            text: `Existing ${i + 1}`,
          },
          ...(footer === null
            ? []
            : [
                {
                  id: "4",
                  name: "Footer Placeholder 3",
                  type: "Placeholder",
                  role: "Footer",
                  text: footer,
                },
              ]),
        ],
      }),
    ),
    file: {
      bytes: await templateDeck({
        photoBytes: 1000,
        layouts: LAYOUTS.map((item) => item.file),
        footers: [null],
        slideLayouts: [CONTENT.file.sldLayoutId],
      }),
    },
    ...overrides,
  };
}

/** The deck's file as saved: `footers` per slide on the content layout, `hidden` the example slides. */
async function savedAs(
  deck: FakeDeck,
  footers: (string | null)[],
  hiddenSlides: number[],
) {
  deck.file = {
    bytes: await templateDeck({
      photoBytes: 1000,
      layouts: LAYOUTS.map((item) => item.file),
      footers,
      hiddenSlides,
      slideLayouts: footers.map(() => CONTENT.file.sldLayoutId),
    }),
  };
}

const footerShape = (text: string): FakeShape => ({
  id: "4",
  name: "Footer Placeholder 3",
  type: "Placeholder",
  role: "Footer",
  text,
});

/** A generated file of slides on the content layout whose footers carry `footers`. */
async function generatedFile(
  deck: FakeDeck,
  footers: string[],
): Promise<FileDownloader> {
  const bytes = await templateDeck({
    photoBytes: 1000,
    layouts: LAYOUTS.map((item) => item.file),
    footers,
    slideLayouts: footers.map(() => CONTENT.file.sldLayoutId),
  });
  deck.insertedSlides = (base64) =>
    base64 === bytesToBase64(bytes)
      ? footers.map(
          (footer, i): FakeSlide => ({
            id: `file-${i}`,
            layout: "Title and Content",
            layoutId: CONTENT.live.id,
            masterId: MASTER_ID,
            shapes: [
              {
                id: "2",
                name: "Title 1",
                type: "Placeholder",
                role: "Title",
                text: `Generated ${i + 1}`,
              },
              footerShape(footer),
            ],
          }),
        )
      : [];
  return async (fileId) =>
    fileId === "generated"
      ? { ok: true, file: { name: "deck.pptx", bytes } }
      : { ok: false, notFound: true, reason: "HTTP 404, not accepted" };
}

const insertGenerated = {
  op: "insert_slides",
  fileId: "erato-file://generated",
  afterSlideId: "end",
  applyLayoutId: CONTENT.live.id,
};

const submit = (changes: unknown[], download?: FileDownloader) =>
  createPowerPointSubmissionExecutor({
    support: MAC,
    readEnabled: () => true,
    ...(download ? { download } : {}),
    presentationName: () => "Fictive board",
    identity: () => "https://files.example/fictive.pptx",
    mac: () => true,
  })(
    { intent: "Add a slide", changes },
    { toolCallId: "call-1", messageId: "m1", chatId: "c1" },
  );

const apply = async () => {
  const answer = await createPowerPointApplyExecutor({
    readEnabled: () => true,
    identity: () => "https://files.example/fictive.pptx",
  })(
    { proposal_call_id: "call-1", draft_id: "call-1", confirmation: null },
    { toolCallId: "call-1.apply", messageId: "m1", chatId: "c1" },
  );
  expect(answer).toMatchObject({ ok: true });
  return (answer as { result: PowerPointApplyResult }).result;
};

const summary = (answer: ClientToolExecutionResult) => {
  expect(answer).toMatchObject({ ok: true });
  return cardText((answer as { result: unknown }).result);
};

const addTitleSlide = (fill: { key: string; paragraphs: string[] }[]) => ({
  op: "add_slide",
  layoutId: TITLE_SLIDE.live.id,
  afterSlideId: "end",
  fill,
});

describe("slides a change creates", () => {
  it("leaves off the text placeholders an add_slide with fills did not fill, and says so on the card", async () => {
    const deck = await openDeck([null, null]);
    const host = installFakePowerPoint(deck);
    expect(
      summary(
        await submit([
          addTitleSlide([{ key: "title", paragraphs: ["Outlook"] }]),
        ]),
      ),
    ).toContain("Placeholders the new slides leave empty are left off.");
    const done = await apply();
    const added = deck.slides.at(-1)!;
    expect(added.shapes.map((shape) => shape.role)).toEqual(["CenterTitle"]);
    expect(host.writeSyncs).toEqual([["add"], ["shapeDelete", "text"]]);
    expect(done).toMatchObject({
      status: "applied",
      undo_steps: 2,
      leftOff: [{ slide: 3, name: "Subtitle 2", type: "Subtitle" }],
    });
    expect(done.slides?.[0].checks?.emptyPlaceholders).toEqual([]);
  });

  it("keeps the placeholders of an add_slide without fills for a later change", async () => {
    const deck = await openDeck([null, null]);
    installFakePowerPoint(deck);
    expect(summary(await submit([addTitleSlide([])]))).not.toContain(
      "left off",
    );
    const done = await apply();
    expect(deck.slides.at(-1)!.shapes.map((shape) => shape.role)).toEqual([
      "CenterTitle",
      "Subtitle",
    ]);
    expect(done.leftOff).toBeUndefined();
  });

  it("writes the footer most of the deck's slides carry into a new slide's footer instead of the layout's sample text", async () => {
    const deck = await openDeck(
      ["Fictive board · Q3", "Fictive board · Q3", "Draft"],
      { addKeepsFooters: true },
    );
    installFakePowerPoint(deck);
    expect(
      summary(
        await submit([
          addTitleSlide([{ key: "title", paragraphs: ["Outlook"] }]),
        ]),
      ),
    ).toContain("New slides get the footer the deck's slides carry.");
    const done = await apply();
    const footer = deck.slides
      .at(-1)!
      .shapes.find((shape) => shape.role === "Footer");
    expect(footer?.text).toBe("Fictive board · Q3");
    expect(done.slides?.[0].checks?.templateText).toBeUndefined();
    expect(done.status).toBe("applied");
  });

  it("leaves a new slide's footer off where the deck's slides carry none", async () => {
    const deck = await openDeck([null, null, null], { addKeepsFooters: true });
    installFakePowerPoint(deck);
    expect(
      summary(
        await submit([
          addTitleSlide([{ key: "title", paragraphs: ["Outlook"] }]),
        ]),
      ),
    ).toContain("New slides get no footer, as the deck's slides carry none.");
    const done = await apply();
    expect(
      deck.slides.at(-1)!.shapes.some((shape) => shape.role === "Footer"),
    ).toBe(false);
    expect(done.leftOff).toEqual([
      { slide: 4, name: "Subtitle 2", type: "Subtitle" },
      { slide: 4, name: "Footer Placeholder 3", type: "Footer" },
    ]);
    expect(done.slides?.[0].checks?.footers).toBeUndefined();
  });

  it("leaves the layout's sample footer off where no slide carries a footer and no title slide gives one", async () => {
    const deck = await openDeck([null], { addKeepsFooters: true });
    installFakePowerPoint(deck);
    expect(summary(await submit([addTitleSlide([])]))).toContain(
      "New slides get no footer",
    );
    const done = await apply();
    expect(
      deck.slides.at(-1)!.shapes.some((shape) => shape.role === "Footer"),
    ).toBe(false);
    expect(done).toMatchObject({ status: "applied", undo_steps: 2 });
  });

  it("gives a new slide the title slide's subtitle as footer where the slides do not tell", async () => {
    const deck = await openDeck([null, null], { addKeepsFooters: true });
    deck.file = {
      bytes: await templateDeck({
        photoBytes: 1000,
        layouts: LAYOUTS.map((item) => item.file),
        footers: [null, null],
        slideLayouts: [TITLE_SLIDE.file.sldLayoutId, CONTENT.file.sldLayoutId],
        subtitles: ["Fictive fleet review\nQ3", null],
      }),
    };
    installFakePowerPoint(deck);
    expect(
      summary(
        await submit([
          addTitleSlide([{ key: "title", paragraphs: ["Outlook"] }]),
        ]),
      ),
    ).toContain("New slides get a footer from the title slide.");
    await apply();
    expect(
      deck.slides.at(-1)!.shapes.find((shape) => shape.role === "Footer")?.text,
    ).toBe("Fictive fleet review");
  });

  it("leaves a new slide's footer off where the visible slides carry an empty one, though a title slide gives a line", async () => {
    const deck = await openDeck(["", "", ""], { addKeepsFooters: true });
    deck.file = {
      bytes: await templateDeck({
        photoBytes: 1000,
        layouts: LAYOUTS.map((item) => item.file),
        footers: [null, "", ""],
        slideLayouts: [
          TITLE_SLIDE.file.sldLayoutId,
          CONTENT.file.sldLayoutId,
          CONTENT.file.sldLayoutId,
        ],
        subtitles: ["Fictive fleet review", null, null],
      }),
    };
    installFakePowerPoint(deck);
    expect(
      summary(
        await submit([
          {
            ...addTitleSlide([{ key: "title", paragraphs: ["Outlook"] }]),
            afterSlideId: deck.slides[0].id,
          },
        ]),
      ),
    ).toContain("New slides get no footer");
    await apply();
    expect(deck.slides[1].shapes.some((shape) => shape.role === "Footer")).toBe(
      false,
    );
  });

  it("takes the footer of the slide the new one follows where the deck's slides agree on none", async () => {
    const deck = await openDeck(["Fictive A", "Fictive B", "Fictive C"], {
      addKeepsFooters: true,
    });
    installFakePowerPoint(deck);
    await submit([
      {
        ...addTitleSlide([{ key: "title", paragraphs: ["Outlook"] }]),
        afterSlideId: deck.slides[1].id,
      },
    ]);
    await apply();
    expect(
      deck.slides[2].shapes.find((shape) => shape.role === "Footer")?.text,
    ).toBe("Fictive B");
  });

  it.each([
    [undefined, "Fictive A"],
    [4, "Fictive B"],
  ])(
    "with footer_evidence_slides %s, gives a slide added after another the footer %s",
    async (floor, expected) => {
      if (floor)
        onTestFinished(setPowerPointLimits({ footer_evidence_slides: floor }));
      const deck = await openDeck(["Fictive A", "Fictive A", "Fictive B"], {
        addKeepsFooters: true,
      });
      installFakePowerPoint(deck);
      await submit([
        {
          ...addTitleSlide([{ key: "title", paragraphs: ["Outlook"] }]),
          afterSlideId: deck.slides[2].id,
        },
      ]);
      await apply();
      expect(
        deck.slides[3].shapes.find((shape) => shape.role === "Footer")?.text,
      ).toBe(expected);
    },
  );

  it("counts no hidden example slide toward a new slide's footer", async () => {
    const deck = await openDeck(["Notes", "Notes", "Notes", ""], {
      addKeepsFooters: true,
    });
    await savedAs(deck, ["Notes", "Notes", "Notes", ""], [0, 1, 2]);
    installFakePowerPoint(deck);
    expect(
      summary(
        await submit([
          addTitleSlide([{ key: "title", paragraphs: ["Outlook"] }]),
        ]),
      ),
    ).toContain("New slides get no footer");
    await apply();
    expect(
      deck.slides.at(-1)!.shapes.some((shape) => shape.role === "Footer"),
    ).toBe(false);
  });

  it.each([
    ["a hidden slide", ["Fictive A", "Fictive B", "Fictive C"], [1], null],
    // A layout's own text a visible slide shows is the deck's, not a sample.
    [
      "a visible slide that shows the layouts' text",
      ["Fictive A", "Presentation  title", "Fictive C"],
      [],
      "Presentation  title",
    ],
  ])(
    "takes the footer of %s the new one follows only where it is visible",
    async (_, footers, hidden, expected) => {
      const deck = await openDeck(footers, { addKeepsFooters: true });
      await savedAs(deck, footers, hidden);
      installFakePowerPoint(deck);
      await submit([
        {
          ...addTitleSlide([{ key: "title", paragraphs: ["Outlook"] }]),
          afterSlideId: deck.slides[1].id,
        },
      ]);
      await apply();
      expect(
        deck.slides[2].shapes.find((shape) => shape.role === "Footer")?.text ??
          null,
      ).toBe(expected);
    },
  );

  it("keeps the footer inserted slides carry, and gives the deck's only to an empty one", async () => {
    const live = ["Fictive board", "Fictive board", "Fictive board"];
    const deck = await openDeck(live, { addKeepsFooters: true });
    await savedAs(deck, live, []);
    installFakePowerPoint(deck);
    const download = await generatedFile(deck, ["Fictive programme", ""]);
    await submit([insertGenerated], download);
    const done = await apply();
    expect(done.status).toBe("applied");
    expect(
      deck.slides
        .slice(3)
        .map((slide) => slide.shapes.find((s) => s.role === "Footer")?.text),
    ).toEqual(["Fictive programme", "Fictive board"]);
  });

  it("leaves the footer inserted slides carry where the deck's visible slides carry none", async () => {
    const deck = await openDeck(["Notes", "Notes", "", "", ""], {
      addKeepsFooters: true,
    });
    await savedAs(deck, ["Notes", "Notes", "", "", ""], [0, 1]);
    installFakePowerPoint(deck);
    const download = await generatedFile(deck, ["Fictive programme"]);
    expect(summary(await submit([insertGenerated], download))).not.toContain(
      "footer",
    );
    const done = await apply();
    expect(done.leftOff ?? []).toEqual([]);
    expect(
      deck.slides.at(-1)!.shapes.find((shape) => shape.role === "Footer")?.text,
    ).toBe("Fictive programme");
  });

  it.each([
    [
      "a sample text",
      ["presentation", "Title"],
      [],
      "the layouts' own sample text",
    ],
    [
      "a text only hidden slides carry",
      ["Notes"],
      [0],
      "only the deck's hidden slides carry it",
    ],
  ])(
    "gives an added slide the deck's footer where its Footer fill is %s, and tells the model",
    async (_, given, hidden, why) => {
      const live = ["Notes", "Fictive board", "Fictive board", "Fictive board"];
      const deck = await openDeck(live, { addKeepsFooters: true });
      await savedAs(deck, live, hidden);
      installFakePowerPoint(deck);
      const staged = await submit([
        addTitleSlide([
          { key: "title", paragraphs: ["Outlook"] },
          { key: "idx:11", paragraphs: given },
        ]),
      ]);
      expect(staged).toMatchObject({
        ok: true,
        result: { warnings: [expect.stringContaining(why)] },
      });
      await apply();
      expect(
        deck.slides.at(-1)!.shapes.find((shape) => shape.role === "Footer")
          ?.text,
      ).toBe("Fictive board");
    },
  );

  it("gives an inserted slide the deck's footer where it carries the layouts' sample text", async () => {
    const live = ["Fictive board", "Fictive board", "Fictive board"];
    const deck = await openDeck(live, { addKeepsFooters: true });
    await savedAs(deck, live, []);
    installFakePowerPoint(deck);
    const download = await generatedFile(deck, ["Presentation Title"]);
    expect(await submit([insertGenerated], download)).toMatchObject({
      ok: true,
      result: { warnings: [expect.stringContaining("sample text")] },
    });
    await apply();
    expect(
      deck.slides.at(-1)!.shapes.find((shape) => shape.role === "Footer")?.text,
    ).toBe("Fictive board");
  });

  it("keeps a footer the deck's slides hold as a field, which plain text would replace", async () => {
    const deck = await openDeck(["12/5/2026", "12/5/2026", "12/5/2026"], {
      addKeepsFooters: true,
    });
    deck.file = {
      bytes: await templateDeck({
        photoBytes: 1000,
        layouts: LAYOUTS.map((item) => item.file),
        footers: ["12/4/2026", "12/4/2026", "12/4/2026"],
        fieldFooters: [0, 1, 2],
        slideLayouts: [CONTENT.file.sldLayoutId],
      }),
    };
    installFakePowerPoint(deck);
    await submit([addTitleSlide([{ key: "title", paragraphs: ["Outlook"] }])]);
    await apply();
    expect(
      deck.slides.at(-1)!.shapes.find((shape) => shape.role === "Footer")?.text,
    ).toBe("Presentation title");
  });

  it("counts the final batch of a footer-only tidy, as the write does", async () => {
    const deck = await openDeck(
      ["Fictive board", "Fictive board", "Fictive board"],
      { addKeepsFooters: true },
    );
    const host = installFakePowerPoint(deck);
    const staged = await submit([addTitleSlide([])]);
    expect(staged).toMatchObject({ ok: true, result: { undo_steps: 2 } });
    const done = await apply();
    expect(host.writeSyncs).toEqual([["add"], ["text"]]);
    expect(done.undo_steps).toBe(2);
  });

  it("leaves the date and footer lines a new slide shares with its layout out of the layout-text check", async () => {
    const deck = await openDeck(["Fictive board"], { addKeepsFooters: true });
    installFakePowerPoint(deck);
    await submit([
      {
        op: "add_slide",
        layoutId: CONTENT.live.id,
        afterSlideId: "end",
        fill: [{ key: "title", paragraphs: ["Agenda"] }],
      },
    ]);
    const done = await apply();
    expect(
      deck.slides.at(-1)!.shapes.find((shape) => shape.role === "Date")?.text,
    ).toBe("12/4/2026");
    expect(done.slides?.[0].checks?.templateText).toBeUndefined();
  });

  it("takes a footer key on add_slide, and reports footers missing where PowerPoint made none", async () => {
    const deck = await openDeck(["Fictive board", "Fictive board"]);
    installFakePowerPoint(deck);
    const staged = await submit([
      addTitleSlide([
        { key: "title", paragraphs: ["Outlook"] },
        { key: "idx:11", paragraphs: ["Fictive board"] },
      ]),
    ]);
    expect(staged).toMatchObject({ ok: true });
    const done = await apply();
    expect(done.left_out).toEqual([]);
    expect(done.slides?.[0].checks?.footers).toBe("missing");
    expect(done.status).toBe("applied");
  });

  it("reports no missing footer on a new slide whose layout has no footer placeholder", async () => {
    const section = layout(2147483651, "Section Header", "secHead", [
      {
        id: 2,
        name: "Title 1",
        xmlType: "title",
        idx: null,
        role: "Title",
        box: [40, 200, 820, 120],
      },
    ]);
    const layouts = [...LAYOUTS, section];
    const deck = await openDeck(["Fictive board", "Fictive board"], {
      masters: [
        {
          id: MASTER_ID,
          name: "Fictive Nordwind",
          layouts: layouts.map((item) => item.live),
        },
      ],
      file: {
        bytes: await templateDeck({
          photoBytes: 1000,
          layouts: layouts.map((item) => item.file),
          footers: [null],
          slideLayouts: [CONTENT.file.sldLayoutId],
        }),
      },
    });
    installFakePowerPoint(deck);
    const staged = await submit([
      {
        op: "add_slide",
        layoutId: section.live.id,
        afterSlideId: "end",
        fill: [{ key: "title", paragraphs: ["Strategy"] }],
      },
    ]);
    expect(staged).toMatchObject({ ok: true });
    const done = await apply();
    expect(done.status).toBe("applied");
    expect(done.slides?.[0].checks?.footers).toBeUndefined();
  });
});
