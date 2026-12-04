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

import {
  installFakePowerPoint,
  removeFakePowerPoint,
  requirementsUpTo,
} from "../../../test/mocks/powerpoint/fakePowerPoint";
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

const submit = (changes: unknown[]) =>
  createPowerPointSubmissionExecutor({
    support: MAC,
    readEnabled: () => true,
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
  return (answer as { result: { approval_preview: { summary: string } } })
    .result.approval_preview.summary;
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
    const deck = await openDeck([null, null], { addKeepsFooters: true });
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
      { slide: 3, name: "Subtitle 2", type: "Subtitle" },
      { slide: 3, name: "Footer Placeholder 3", type: "Footer" },
    ]);
  });

  it("flags a placeholder that shows its layout's own text, which the change did not write", async () => {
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
    const date = deck.slides
      .at(-1)!
      .shapes.find((shape) => shape.role === "Date");
    expect(done.slides?.[0].checks?.templateText).toEqual([
      { id: date!.id, key: "idx:10", name: "Date Placeholder 4", type: "Date" },
    ]);
    expect(done.needs_follow_up).toBe(true);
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
});
