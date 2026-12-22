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
import { titleShape } from "../../../test/mocks/powerpoint/boardDeck";
import {
  installFakePowerPoint,
  removeFakePowerPoint,
  requirementsUpTo,
} from "../../../test/mocks/powerpoint/fakePowerPoint";
import {
  DEFAULT_LAYOUTS,
  MASTER_1,
  MASTER_2,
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
import {
  forgetTemplateCopiesForTests,
  templateFileTool,
} from "../powerpointTemplateTool";

import type {
  FakeDeck,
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
const MASTER_ID = `${MASTER_1}#5101`;
const live = (sldLayoutId: number) => `${sldLayoutId}#${sldLayoutId % 89}`;
const [TITLE, CONTENT, SECTION, , CLOSING] = DEFAULT_LAYOUTS.map(
  (layout) => layout.sldLayoutId,
);
/** The layouts the four generated slides are built on, in order. */
const BUILT_ON = [TITLE, CONTENT, SECTION, CLOSING];

beforeAll(() => i18n.loadAndActivate({ locale: "en", messages: {} }));
beforeEach(() => {
  forgetPowerPointChangesForTests();
  forgetLayoutAnalysesForTests();
  forgetTemplateCopiesForTests();
  resetPowerPointApplyForTests();
  globalThis.localStorage.clear();
});
afterEach(() => removeFakePowerPoint());

/** Another template's copy of the layouts: the same names and placeholders, other ids. */
const OTHER_IDS = 50;
const elsewhere = (layouts: TemplateDeckLayout[]) =>
  layouts.map((layout) => ({
    ...layout,
    sldLayoutId: layout.sldLayoutId + OTHER_IDS,
  }));

/** The open deck: two slides on the fictive master, its saved file the same master. */
async function openDeck({
  layouts = DEFAULT_LAYOUTS,
  landsOn = BUILT_ON,
  otherTemplate = false,
  liveShapes = {},
}: {
  layouts?: TemplateDeckLayout[];
  landsOn?: number[];
  /** The slides are built on another template with the same layouts. */
  otherTemplate?: boolean;
  /** Live placeholders by layout name. */
  liveShapes?: Record<string, FakeShape[]>;
} = {}) {
  const generated = await templateDeck({
    photoBytes: 1000,
    footers: ["Fictive board", "Fictive board", "Fictive board", null],
    slideLayouts: otherTemplate
      ? BUILT_ON.map((id) => id + OTHER_IDS)
      : BUILT_ON,
    layouts: otherTemplate ? elsewhere(layouts) : layouts,
  });
  const deck: FakeDeck = {
    masters: [
      {
        id: MASTER_ID,
        name: "Fictive Nordwind",
        layouts: layouts.map((layout) => ({
          id: live(layout.sldLayoutId),
          name: layout.name,
          shapes: liveShapes[layout.name] ?? [],
        })),
      },
    ],
    slides: ["256#1", "257#2"].map(
      (id, i): FakeSlide => ({
        id,
        layout: "Title and Content",
        layoutId: live(CONTENT),
        masterId: MASTER_ID,
        shapes: [titleShape(`Existing ${i + 1}`)],
      }),
    ),
    file: { bytes: await templateDeck({ photoBytes: 1000, layouts }) },
    insertedSlides: (base64) =>
      base64 === bytesToBase64(generated)
        ? landsOn.map(
            (sldLayoutId, i): FakeSlide => ({
              id: `file-${i}`,
              layout: layouts.find((item) => item.sldLayoutId === sldLayoutId)
                ?.name,
              layoutId: live(sldLayoutId),
              masterId: MASTER_ID,
              shapes: [titleShape(`Fictive revenue plan 2027 ${i + 1}`)],
            }),
          )
        : [],
  };
  const download: FileDownloader = async (fileId) =>
    fileId === "generated"
      ? { ok: true, file: { name: "deck.pptx", bytes: generated } }
      : { ok: false, notFound: true, reason: "HTTP 404, not accepted" };
  return { deck, download };
}

const insert = {
  op: "insert_slides",
  fileId: "erato-file://generated",
  afterSlideId: "256#1",
  applyLayoutId: null,
};

/** The deck's second master, as the fictive file has it, with one slide on it. */
const AURORA_ID = `${MASTER_2}#5102`;
function withAurora(deck: FakeDeck) {
  deck.masters!.push({
    id: AURORA_ID,
    name: "Fictive Aurora",
    layouts: [
      { id: live(2147483661), name: "Aurora Title", shapes: [] },
      { id: live(2147483662), name: "Aurora Content", shapes: [] },
    ],
  });
  deck.slides.push({
    id: "300#3",
    layout: "Aurora Content",
    layoutId: live(2147483662),
    masterId: AURORA_ID,
    shapes: [titleShape("Existing on Aurora")],
  });
}

async function submit(
  download: FileDownloader,
  chatId = "c1",
  change: Record<string, unknown> = insert,
  support = MAC,
): Promise<ClientToolExecutionResult> {
  return createPowerPointSubmissionExecutor({
    support,
    readEnabled: () => true,
    download,
    presentationName: () => "Fictive board",
    identity: () => "https://files.example/fictive.pptx",
    mac: () => true,
  })(
    { intent: "Add the board briefing", changes: [change] },
    { toolCallId: "call-1", messageId: "m1", chatId },
  );
}

async function makeTemplate(chatId = "c1") {
  const made = await templateFileTool({
    support: MAC,
    upload: async () => "template-1",
  })(
    { masterId: null },
    { toolCallId: "t1", messageId: "m1", chatId },
    {
      maxBytes: 1 << 24,
    },
  );
  expect(made).toMatchObject({ ok: true });
}

const apply = () =>
  createPowerPointApplyExecutor({
    readEnabled: () => true,
    identity: () => "https://files.example/fictive.pptx",
  })(
    { proposal_call_id: "call-1", draft_id: "call-1", confirmation: null },
    { toolCallId: "call-1.apply", messageId: "m1", chatId: "c1" },
  );

const applied = (answer: ClientToolExecutionResult) => {
  expect(answer).toMatchObject({ ok: true });
  return (answer as { result: PowerPointApplyResult }).result;
};

const receipt = (answer: ClientToolExecutionResult) => {
  expect(answer).toMatchObject({ ok: true });
  return (answer as { result: Record<string, unknown> }).result;
};

describe("insert_slides with applyLayoutId null", () => {
  it("maps each slide built on the template copy to the deck layout it copies, and the card lists them", async () => {
    const { deck, download } = await openDeck();
    const host = installFakePowerPoint(deck);
    await makeTemplate();

    const staged = receipt(await submit(download));
    expect(staged.undo_steps).toBe(1);
    expect(cardText(staged)).toContain(
      "4 new slides after slide 1, each on its own layout: “Fictive revenue plan 2027 1” (Title Slide), “Fictive revenue plan 2027 2” (Title and Content), “Fictive revenue plan 2027 3” (Section Header), “Fictive revenue plan 2027 4” (Closing)",
    );

    const done = applied(await apply());
    expect(host.layoutApplies).toEqual([]);
    expect(done).toMatchObject({ status: "applied", undo_steps: 1 });
    expect(done.slides?.map((slide) => slide.layout)).toEqual([
      "Title Slide",
      "Title and Content",
      "Section Header",
      "Closing",
    ]);
  });

  it("puts a slide PowerPoint placed elsewhere on its own layout, and counts that step", async () => {
    const { deck, download } = await openDeck({
      landsOn: [TITLE, CONTENT, CONTENT, CLOSING],
    });
    const host = installFakePowerPoint(deck);
    await makeTemplate();
    receipt(await submit(download));
    const done = applied(await apply());
    expect(host.layoutApplies).toEqual([
      { slideId: deck.slides[3].id, layoutId: live(SECTION) },
    ]);
    expect(host.writeSyncs).toEqual([["insert"], ["applyLayout"]]);
    expect(done).toMatchObject({ status: "applied", undo_steps: 2 });
  });

  it("maps slides built on the deck's template by the deck's own file, after the pane forgot its copies", async () => {
    const { deck, download } = await openDeck();
    installFakePowerPoint(deck);
    const staged = receipt(await submit(download, "another-chat"));
    expect(staged.undo_steps).toBe(1);
    const done = applied(await apply());
    expect(done.slides?.map((slide) => slide.layout)).toEqual([
      "Title Slide",
      "Title and Content",
      "Section Header",
      "Closing",
    ]);
  });

  it("maps a file built on another template by its twins among the master's layouts", async () => {
    const { deck, download } = await openDeck({ otherTemplate: true });
    installFakePowerPoint(deck);
    const staged = receipt(await submit(download, "another-chat"));
    expect(staged.undo_steps).toBe(1);
    const done = applied(await apply());
    expect(done.slides?.map((slide) => slide.layout)).toEqual([
      "Title Slide",
      "Title and Content",
      "Section Header",
      "Closing",
    ]);
  });

  it("refuses before writing where a slide's layout has two twins in the master", async () => {
    const twin: TemplateDeckLayout = {
      sldLayoutId: 2147483659,
      name: "Section Header",
      type: "secHead",
      shapes: [
        placeholder(2, "Title 1", "title", null, [80, 200, 800, 120]),
        placeholder(3, "Text Placeholder 2", "body", 1, [80, 330, 800, 60]),
      ],
    };
    const { deck, download } = await openDeck({
      layouts: [...DEFAULT_LAYOUTS, twin],
      otherTemplate: true,
    });
    const host = installFakePowerPoint(deck);
    const answer = await submit(download, "another-chat");
    expect(answer).toMatchObject({
      ok: false,
      validationErrors: [
        {
          path: "/changes/0/fileId",
          code: "invalid",
          message:
            'Slide 3 of the file is on layout "Section Header", which matches 2 layouts of this master; build the slides on powerpoint_template_file\'s file, or give applyLayoutId.',
        },
      ],
    });
    expect(host.inserts).toEqual([]);
  });

  it("maps a slide whose layout has a twin through the copy, and predicts the layout step and its tidy-up", async () => {
    const twin: TemplateDeckLayout = {
      ...DEFAULT_LAYOUTS[2],
      sldLayoutId: 2147483659,
    };
    const section: FakeShape[] = [
      {
        id: "2",
        name: "Title 1",
        type: "Placeholder",
        role: "Title",
        left: 80,
        top: 200,
        width: 800,
        height: 120,
      },
      {
        id: "3",
        name: "Text Placeholder 2",
        type: "Placeholder",
        role: "Body",
        left: 80,
        top: 330,
        width: 800,
        height: 60,
      },
    ];
    const { deck, download } = await openDeck({
      layouts: [...DEFAULT_LAYOUTS, twin],
      liveShapes: { "Section Header": section },
    });
    installFakePowerPoint(deck);
    await makeTemplate();
    const staged = receipt(await submit(download));
    expect(staged.undo_steps).toBe(3);
  });

  it("refuses a slide whose copied layout the deck no longer has", async () => {
    const { deck, download } = await openDeck();
    installFakePowerPoint(deck);
    await makeTemplate();
    deck.masters![0].layouts.splice(4, 1);
    const answer = await submit(download);
    expect(answer).toMatchObject({
      ok: false,
      validationErrors: [
        {
          path: "/changes/0/fileId",
          code: "layout_not_found",
          message:
            'Slide 4 of the file is on layout "Closing", which this master no longer has: call powerpoint_template_file again and build the slides on its file, or give applyLayoutId.',
        },
      ],
    });
  });

  it("refuses a slide whose layout matches none of the master's", async () => {
    const renamed = DEFAULT_LAYOUTS.map((layout) =>
      layout.sldLayoutId === CLOSING ? { ...layout, name: "Finale" } : layout,
    );
    const { deck, download } = await openDeck({ layouts: renamed });
    deck.file = { bytes: await templateDeck({ photoBytes: 1000 }) };
    installFakePowerPoint(deck);
    const answer = await submit(download, "another-chat");
    // A Mac applies no master from the pane until that is measured: the message never names
    // apply_master there.
    expect(answer).toMatchObject({
      ok: false,
      validationErrors: [
        {
          code: "invalid",
          message:
            "Slide 4 of the file is on layout \"Finale\", which matches no layout of this master. To keep the presentation's master, build the slides on powerpoint_template_file's file, or give applyLayoutId; if the user wants the file's own master, the presentation's master cannot be changed from here: the user can apply that design by hand (Design > Themes > Browse for Themes) or keep these slides in a separate file.",
        },
      ],
    });
    // Windows applies it.
    installFakePowerPoint(deck);
    const windows = await submit(
      download,
      "another-chat",
      insert,
      powerpointReadSupport(requirementsUpTo("1.10"), {
        platform: "PC",
        fileApi: true,
      }),
    );
    expect(JSON.stringify(windows)).toContain(
      "if the user wants the file's own master, call apply_master with this fileId first, alone.",
    );
  });

  it("refuses slides built on one master's template after a slide on another master, naming both", async () => {
    const { deck, download } = await openDeck();
    withAurora(deck);
    const host = installFakePowerPoint(deck);
    await makeTemplate();
    const answer = await submit(download, "c1", {
      ...insert,
      afterSlideId: "300#3",
    });
    expect(answer).toMatchObject({
      ok: false,
      validationErrors: [
        {
          path: "/changes/0/fileId",
          code: "other_master",
          message:
            'Slide 1 of the file is built on layout "Title Slide" of the master "Fictive Nordwind", and the slide the new slides follow is on the master "Fictive Aurora": place them after a slide on "Fictive Nordwind", or build them on powerpoint_template_file\'s file for "Fictive Aurora".',
        },
      ],
    });
    expect(host.inserts).toEqual([]);
  });

  it("names the master of the layouts on the card where the deck has several", async () => {
    const { deck, download } = await openDeck();
    withAurora(deck);
    installFakePowerPoint(deck);
    const staged = receipt(await submit(download, "another-chat"));
    expect(cardText(staged)).toContain(
      "“Fictive revenue plan 2027 4” (Closing) (master Fictive Nordwind)",
    );
  });

  it("lists the layouts an insert added to the master as unused copies, with nothing to follow up", async () => {
    const { deck, download } = await openDeck();
    deck.insertAddsLayout = {
      id: "2147483690#7",
      name: "Closing 1",
      shapes: [],
    };
    installFakePowerPoint(deck);
    await makeTemplate();
    receipt(await submit(download));
    const done = applied(await apply());
    expect(done.layoutsAdded).toEqual([
      { master: "Fictive Nordwind", layout: "Closing 1" },
    ]);
    expect(done.warnings).toEqual([
      "The inserted file added 1 layout to the master Fictive Nordwind that the new slides do not use; Office.js cannot remove layouts, but the user can delete unused ones in View > Slide Master.",
    ]);
    expect(done.needs_follow_up).toBe(false);
  });
});
