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

import { titleShape } from "../../../test/mocks/powerpoint/boardDeck";
import {
  installFakePowerPoint,
  removeFakePowerPoint,
  requirementsUpTo,
} from "../../../test/mocks/powerpoint/fakePowerPoint";
import {
  DEFAULT_LAYOUTS,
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
import {
  forgetTemplateCopiesForTests,
  templateFileTool,
} from "../powerpointTemplateTool";

import type {
  FakeDeck,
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

/** The open deck: two slides on the fictive master, its saved file the same master. */
async function openDeck({
  layouts = DEFAULT_LAYOUTS,
  landsOn = BUILT_ON,
}: { layouts?: TemplateDeckLayout[]; landsOn?: number[] } = {}) {
  const generated = await templateDeck({
    photoBytes: 1000,
    footers: ["Fictive board", "Fictive board", "Fictive board", null],
    slideLayouts: BUILT_ON,
    layouts,
  });
  const deck: FakeDeck = {
    masters: [
      {
        id: MASTER_ID,
        name: "Fictive Nordwind",
        layouts: layouts.map((layout) => ({
          id: live(layout.sldLayoutId),
          name: layout.name,
          shapes: [],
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

async function submit(
  download: FileDownloader,
  chatId = "c1",
): Promise<ClientToolExecutionResult> {
  return createPowerPointSubmissionExecutor({
    support: MAC,
    readEnabled: () => true,
    download,
    presentationName: () => "Fictive board",
    identity: () => "https://files.example/fictive.pptx",
    mac: () => true,
  })(
    { intent: "Add the board briefing", changes: [insert] },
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
    expect((staged.approval_preview as { summary: string }).summary).toContain(
      "insert 4 slides (“Fictive revenue plan 2027 1”, …) after slide 1, each on its own layout: Title Slide, Title and Content, Section Header, Closing",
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

  it("maps a file not built on a copy by its twins among the master's layouts", async () => {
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
    const { deck, download } = await openDeck({
      layouts: [...DEFAULT_LAYOUTS, twin],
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
    expect(answer).toMatchObject({
      ok: false,
      validationErrors: [
        {
          code: "invalid",
          message:
            'Slide 4 of the file is on layout "Finale", which matches 0 layouts of this master; build the slides on powerpoint_template_file\'s file, or give applyLayoutId.',
        },
      ],
    });
  });

  it("lists the layouts an insert added to the master", async () => {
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
    expect(done.needs_follow_up).toBe(true);
  });
});
