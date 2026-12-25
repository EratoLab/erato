import { cleanup, render, screen } from "@testing-library/react";
import { createElement } from "react";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import { activateEnglish } from "../../../test/helpers/chatCatalogs";
import { cardText } from "../../../test/helpers/powerpointCard";
import { titleShape } from "../../../test/mocks/powerpoint/boardDeck";
import {
  installFakePowerPoint,
  removeFakePowerPoint,
  requirementsUpTo,
} from "../../../test/mocks/powerpoint/fakePowerPoint";
import {
  DEFAULT_LAYOUTS,
  placeholder,
  templateDeckParts,
  withMasterCustomXml,
} from "../../../test/mocks/powerpoint/templateDeck";
import { bytesSource, openOfficeZip } from "../../../utils/officeZipReader";
import { writeOfficeZip } from "../../../utils/officeZipWriter";
import { PowerPointApplyOutcomeNote } from "../../components/PowerPointApplyOutcomeNote";
import { PowerPointApprovalItemCard } from "../../components/PowerPointApprovalItemCard";
import { forgetPowerPointChangesForTests } from "../powerpointAcceptedChanges";
import {
  createPowerPointApplyExecutor,
  resetPowerPointApplyForTests,
} from "../powerpointApplyCall";
import { explicitRuns } from "../powerpointApplyMaster";
import { createPowerPointSubmissionExecutor } from "../powerpointChangeSubmission";
import {
  parsePowerPointChanges,
  powerpointChangeActions,
} from "../powerpointChanges";
import { plainFileId } from "../powerpointGeneratedFile";
import { forgetLayoutAnalysesForTests } from "../powerpointLayouts";
import { powerpointReadSupport } from "../powerpointReadSupport";
import {
  forgetReplacedSlidesForTests,
  rememberReplacedSlide,
} from "../powerpointRoundTrip";
import { CARRIER_TAG, buildTemplateFile } from "../powerpointTemplateFile";
import { rememberAppliedMaster } from "../powerpointTemplateTool";

import type {
  FakeDeck,
  FakeMaster,
  FakeShape,
  FakeSlide,
} from "../../../test/mocks/powerpoint/fakePowerPoint";
import type { TemplateDeckLayout } from "../../../test/mocks/powerpoint/templateDeck";
import type { PowerPointApplyResult } from "../powerpointChangeWrite";
import type { FileDownloader } from "../powerpointGeneratedFile";
import type {
  ApprovalItemCardProps,
  ChainedApplyOutcomeNoteProps,
  ClientToolExecutionResult,
} from "@erato/frontend/library";

const { mockUseChatContext } = vi.hoisted(() => ({
  mockUseChatContext: vi.fn(),
}));

vi.mock("@erato/frontend/library", async () => {
  const mock = await import("../../../test/helpers/eratoLibraryMock");
  const { chatCatalogStubs } = await import(
    "../../../test/helpers/chatCatalogs"
  );
  return mock.createEratoLibraryMock({
    ...chatCatalogStubs(),
    useChatContext: () => mockUseChatContext(),
  });
});

const MAC = powerpointReadSupport(requirementsUpTo("1.10"), {
  platform: "Mac",
  fileApi: true,
});
const PC = powerpointReadSupport(requirementsUpTo("1.10"), {
  platform: "PC",
  fileApi: true,
});

beforeAll(() => activateEnglish());
beforeEach(() => {
  forgetReplacedSlidesForTests();
  forgetPowerPointChangesForTests();
  forgetLayoutAnalysesForTests();
  resetPowerPointApplyForTests();
  globalThis.localStorage.clear();
});
afterEach(() => {
  cleanup();
  removeFakePowerPoint();
});

/** The fictive "Nordwind" master: the default layouts under its own names and ids. */
const NORDWIND: TemplateDeckLayout[] = DEFAULT_LAYOUTS.map((layout, i) => ({
  ...layout,
  sldLayoutId: 2147483700 + i,
  name: [
    "NW Titel",
    "NW Inhalt",
    "NW Kapitel",
    "NW Zwei Spalten",
    "NW Abschluss",
  ][i],
}));
const live = (sldLayoutId: number) => `${sldLayoutId}#${sldLayoutId % 97}`;
const OFFICE_ID = "2147483648#11";
const NW_ID = "2147483648#77";

/** A package with the given layouts as its first master, at the given slide size in points. */
async function masterFile(
  layouts: TemplateDeckLayout[],
  size: [number, number] = [960, 540],
  photoBytes = 1000,
) {
  const parts = templateDeckParts({
    layouts,
    photoBytes,
    slideLayouts: [layouts[0].sldLayoutId],
  });
  const main = "ppt/presentation.xml";
  const xml = new TextDecoder().decode(parts.get(main));
  parts.set(
    main,
    new TextEncoder().encode(
      xml.replace(
        '<p:sldSz cx="12192000" cy="6858000"/>',
        `<p:sldSz cx="${size[0] * 12700}" cy="${size[1] * 12700}"/>`,
      ),
    ),
  );
  return writeOfficeZip([...parts].map(([name, data]) => ({ name, data })));
}

const liveLayouts = (layouts: TemplateDeckLayout[]) =>
  layouts.map((layout) => ({
    id: live(layout.sldLayoutId),
    name: layout.name,
    shapes: [
      {
        id: "2",
        type: "Placeholder",
        role: layout.type === "title" ? "CenterTitle" : "Title",
        left: 80,
        top: layout.type === "title" ? 120 : 30,
        width: 800,
        height: layout.type === "title" ? 160 : 80,
      },
      ...(layout.type === "title" || layout.type === "obj"
        ? [
            {
              id: "3",
              type: "Placeholder",
              role: layout.type === "title" ? "Subtitle" : "Body",
              left: 80,
              top: 300,
              width: 800,
              height: 80,
            },
          ]
        : []),
    ] as FakeShape[],
  }));

/** The open deck on the default layouts, its saved file the same; the Nordwind master ready to come in. */
async function openDeck({
  slides = [{ id: "256#1", layout: "Title Slide", shapes: [] as FakeShape[] }],
  fileSize = [960, 540] as [number, number],
  fileLayouts = NORDWIND,
}: {
  slides?: { id: string; layout: string; shapes: FakeShape[] }[];
  fileSize?: [number, number];
  fileLayouts?: TemplateDeckLayout[];
} = {}) {
  const upload = await masterFile(fileLayouts, fileSize, 300_000);
  const nordwind: FakeMaster = {
    id: NW_ID,
    name: "Fictive Nordwind",
    layouts: liveLayouts(fileLayouts),
  };
  const deck: FakeDeck = {
    masters: [
      {
        id: OFFICE_ID,
        name: "Office Theme",
        layouts: liveLayouts(DEFAULT_LAYOUTS),
      },
    ],
    slides: slides.map(
      (slide): FakeSlide => ({
        id: slide.id,
        layout: slide.layout,
        layoutId: live(
          DEFAULT_LAYOUTS.find((layout) => layout.name === slide.layout)!
            .sldLayoutId,
        ),
        masterId: OFFICE_ID,
        shapes: slide.shapes,
      }),
    ),
    file: { bytes: await masterFile(DEFAULT_LAYOUTS) },
    insertAddsMaster: nordwind,
    dropsUnusedMasters: true,
    insertedSlides: (_base64, options) =>
      options?.formatting === "KeepSourceFormatting"
        ? [
            {
              id: "carrier",
              master: "Fictive Nordwind",
              layout: fileLayouts[0].name,
              layoutId: live(fileLayouts[0].sldLayoutId),
              masterId: NW_ID,
              shapes: [],
              tags: { [CARRIER_TAG]: "1" },
            },
          ]
        : [],
  };
  const download: FileDownloader = async (fileId) =>
    fileId === "nordwind"
      ? { ok: true, file: { name: "nordwind.pptx", bytes: upload } }
      : { ok: false, notFound: true, reason: "HTTP 404, not accepted" };
  return { deck, download, upload };
}

async function submit(
  download: FileDownloader,
  change: Record<string, unknown>,
  {
    support = PC,
    call = "call-1",
    language,
  }: { support?: typeof PC; call?: string; language?: string } = {},
): Promise<ClientToolExecutionResult> {
  return createPowerPointSubmissionExecutor({
    support,
    readEnabled: () => true,
    download,
    presentationName: () => "Fictive board",
    identity: () => "https://files.example/fictive.pptx",
    mac: () => false,
  })(
    {
      intent: "Use the Nordwind master",
      changes: [change],
      ...(language ? { language } : {}),
    },
    { toolCallId: call, messageId: "m1", chatId: "c1" },
  );
}

async function apply(): Promise<PowerPointApplyResult> {
  const answer = await createPowerPointApplyExecutor({
    readEnabled: () => true,
    identity: () => "https://files.example/fictive.pptx",
  })(
    { proposal_call_id: "call-1", draft_id: "call-1", confirmation: null },
    { toolCallId: "call-1.apply", messageId: "m1", chatId: "c1" },
  );
  expect(answer).toMatchObject({ ok: true });
  return (answer as { result: PowerPointApplyResult }).result;
}

const change = (slides: unknown = null) => ({
  op: "apply_master",
  fileId: "erato-file://nordwind",
  slides,
});

describe("apply_master parsing", () => {
  it("takes the file and an optional slide mapping, and asks for its own action", () => {
    const parsed = parsePowerPointChanges({
      intent: "Use the master",
      changes: [change([{ slideId: "256", layout: "NW Titel" }])],
    });
    expect(parsed.ok).toBe(true);
    if (parsed.ok)
      expect(powerpointChangeActions(parsed.changes)).toEqual([
        "powerpoint.apply_master",
      ]);
  });

  it("goes alone in its call", () => {
    const parsed = parsePowerPointChanges({
      intent: "Use the master and delete a slide",
      changes: [change(), { op: "delete_slide", slideId: "256#1" }],
    });
    expect(parsed.ok).toBe(false);
    if (!parsed.ok)
      expect(parsed.issues.map((issue) => issue.code)).toContain(
        "master_alone",
      );
  });
});

describe("apply_master carrier", () => {
  it("keeps the master's pictures whole and carries one tagged slide", async () => {
    const zip = await openOfficeZip(
      bytesSource(await masterFile(NORDWIND, [720, 405], 300_000)),
    );
    const built = await buildTemplateFile(
      zip,
      "2147483648",
      { maxPictureBytes: 30 * 1024 * 1024, maxPicturesBytes: 30 * 1024 * 1024 },
      { carrier: true },
    );
    const carrier = await openOfficeZip(bytesSource(built.bytes));
    const names = carrier.entries().map((entry) => entry.name);
    const photo = names.find(
      (name) => name.startsWith("ppt/media/") && /\.jpe?g$/.test(name),
    );
    expect(
      photo && carrier.entries().find((entry) => entry.name === photo)!.size,
    ).toBe(300_000);
    expect(
      names.filter((name) => /^ppt\/slides\/[^/]+\.xml$/.test(name)),
    ).toHaveLength(1);
    const presentation = new TextDecoder().decode(
      await carrier.read("ppt/presentation.xml", 1 << 20),
    );
    expect(presentation).toContain("<p:sldIdLst>");
    expect(presentation).toContain(`cx="${720 * 12700}"`);
    // The master's own tag part comes along; the carrier slide has its own.
    expect(names).toContain("ppt/tags/tag1.xml");
    expect(
      new TextDecoder().decode(
        await carrier.read("ppt/tags/eratoCarrier1.xml", 1 << 20),
      ),
    ).toContain(CARRIER_TAG);
    expect(built.layouts.map((layout) => layout.name)).toEqual(
      NORDWIND.map((layout) => layout.name),
    );
  });
});

describe("apply_master carrier with the master's own custom XML", () => {
  it("keeps the master's tags when it drops the master's custom XML link", async () => {
    const parts = templateDeckParts({
      layouts: NORDWIND,
      photoBytes: 1000,
      slideLayouts: [NORDWIND[0].sldLayoutId],
    });
    const masterPart = "ppt/slideMasters/slideMaster1.xml";
    const relsPart = "ppt/slideMasters/_rels/slideMaster1.xml.rels";
    const text = (name: string) => new TextDecoder().decode(parts.get(name));
    parts.set(
      masterPart,
      new TextEncoder().encode(
        text(masterPart).replace(
          '<p:custDataLst><p:tags r:id="rIdTags"/></p:custDataLst>',
          '<p:custDataLst><p:tags r:id="rIdTags"/><p:custData r:id="rIdMasterXml"/></p:custDataLst>',
        ),
      ),
    );
    parts.set(
      relsPart,
      new TextEncoder().encode(
        text(relsPart).replace(
          "</Relationships>",
          '<Relationship Id="rIdMasterXml" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/customXml" Target="../../customXml/item1.xml"/></Relationships>',
        ),
      ),
    );
    expect(text(masterPart)).toContain("rIdMasterXml");
    const zip = await openOfficeZip(
      bytesSource(
        await writeOfficeZip(
          [...parts].map(([name, data]) => ({ name, data })),
        ),
      ),
    );
    const built = await buildTemplateFile(
      zip,
      "2147483648",
      { maxPictureBytes: 1 << 25, maxPicturesBytes: 1 << 25 },
      { carrier: true },
    );
    const carrier = await openOfficeZip(bytesSource(built.bytes));
    const master = new TextDecoder().decode(
      await carrier.read(masterPart, 1 << 20),
    );
    expect(master).toContain("<p:tags ");
    expect(master).not.toContain("rIdMasterXml");
    const rels = new TextDecoder().decode(
      await carrier.read(relsPart, 1 << 20),
    );
    expect(rels).toContain("tags/tag1.xml");
  });
});

describe("apply_master on a blank deck", () => {
  it("maps the title slide by role and states it on the card", async () => {
    const { deck, download } = await openDeck();
    installFakePowerPoint(deck);
    const receipt = await submit(download, change());
    expect(receipt.ok).toBe(true);
    const result = (receipt as { result: Record<string, unknown> }).result;
    const preview = result.approval_preview as {
      summary: string;
      actions: string[];
    };
    expect(preview.actions).toEqual(["powerpoint.apply_master"]);
    // The card lists it as items: the master, each slide's layout, the old master.
    const card = cardText(result);
    expect(card).toContain("Fictive");
    expect(card).toContain("Slide 1\nNew layout: NW Titel");
    expect(card).toContain(
      "Remove the master “Office Theme” once no slide uses it",
    );
    expect(result.warnings).toEqual([
      expect.stringContaining('1 → "NW Titel"'),
    ]);
  });

  it("moves the slide onto the new master, drops the carrier and the old master", async () => {
    const { deck, download } = await openDeck();
    const host = installFakePowerPoint(deck);
    expect((await submit(download, change())).ok).toBe(true);
    const result = await apply();
    expect(result.status).toBe("applied");
    expect(host.inserts[0].options).toEqual({
      formatting: "KeepSourceFormatting",
    });
    expect(
      deck.slides.map((slide) => [slide.id, slide.masterId, slide.layout]),
    ).toEqual([["256#1", NW_ID, "NW Titel"]]);
    expect(deck.masters!.map((master) => master.name)).toEqual([
      "Fictive Nordwind",
    ]);
    expect(result.master?.name).toBe("Fictive Nordwind");
    expect(result.master?.layouts.map((layout) => layout.name)).toEqual(
      NORDWIND.map((layout) => layout.name),
    );
    expect(result.mastersRemoved).toEqual(["Office Theme"]);
    expect(result.undo_steps).toBeGreaterThanOrEqual(4);
  });

  it("lists each new layout's fill keys, which an add_slide on that layout may use", async () => {
    const { deck, download } = await openDeck();
    installFakePowerPoint(deck);
    expect((await submit(download, change())).ok).toBe(true);
    const layouts = (await apply()).master!.layouts;
    expect(layouts.map((layout) => [layout.name, layout.fillKeys])).toEqual([
      ["NW Titel", ["title", "sub:1"]],
      ["NW Inhalt", ["title", "body:1"]],
      ["NW Kapitel", ["title"]],
      ["NW Zwei Spalten", ["title"]],
      ["NW Abschluss", ["title"]],
    ]);
    forgetPowerPointChangesForTests();
    const content = layouts.find((layout) => layout.name === "NW Inhalt")!;
    const receipt = await submit(
      download,
      {
        op: "add_slide",
        layoutId: content.id,
        afterSlideId: "end",
        fill: content.fillKeys!.map((key) => ({
          key,
          paragraphs: ["Fictive"],
        })),
      },
      { call: "call-2" },
    );
    expect(receipt.ok).toBe(true);
  });

  it("refuses a master of another aspect ratio and names the way out", async () => {
    const { deck, download } = await openDeck({ fileSize: [720, 540] });
    installFakePowerPoint(deck);
    const receipt = await submit(download, change());
    expect(receipt.ok).toBe(false);
    const issues = (
      receipt as { validationErrors: { code: string; message: string }[] }
    ).validationErrors;
    expect(issues[0].code).toBe("aspect_differs");
    expect(issues[0].message).toContain(
      "open the master file as the presentation",
    );
  });

  const contentSlide = {
    id: "257#2",
    layout: "Title and Content",
    shapes: [titleShape("Ergebnisse")],
  };
  const accepted = (receipt: Awaited<ReturnType<typeof submit>>) => {
    expect(receipt.ok).toBe(true);
    const result = (receipt as { result: Record<string, unknown> }).result;
    // The card's items: each slide's new layout under its slide.
    return { card: cardText(result), warnings: result.warnings as string[] };
  };

  it("puts a slide that fits several layouts on the master's first of them, and names the others", async () => {
    // The wide one comes first in the master although its id is higher: the master's order decides.
    const { deck, download } = await openDeck({
      slides: [contentSlide],
      fileLayouts: [
        NORDWIND[0],
        { ...NORDWIND[1], sldLayoutId: 2147483799, name: "NW Inhalt breit" },
        NORDWIND[1],
      ],
    });
    installFakePowerPoint(deck);
    const { card, warnings } = accepted(await submit(download, change()));
    expect(card).toContain("Slide 1\nNew layout: NW Inhalt breit");
    expect(warnings).toContainEqual(
      expect.stringContaining(
        `Slide 1 goes on "NW Inhalt breit", the master's first of the layouts that fit; "NW Inhalt" fits as well.`,
      ),
    );
    const result = await apply();
    expect(result.status).toBe("applied");
    expect(deck.slides[0].layout).toBe("NW Inhalt breit");
  });

  it("takes the layout the call names over the master's first", async () => {
    const { deck, download } = await openDeck({
      slides: [contentSlide],
      fileLayouts: [
        ...NORDWIND.slice(0, 2),
        { ...NORDWIND[1], sldLayoutId: 2147483799, name: "NW Inhalt breit" },
      ],
    });
    installFakePowerPoint(deck);
    const { card, warnings } = accepted(
      await submit(
        download,
        change([{ slideId: "257", layout: "NW Inhalt breit" }]),
      ),
    );
    expect(card).toContain("Slide 1\nNew layout: NW Inhalt breit");
    expect(warnings.join(" ")).not.toContain("fits as well");
  });

  it("takes the master's first of two layouts with the name the call gives", async () => {
    const { deck, download } = await openDeck({
      slides: [contentSlide],
      fileLayouts: [
        ...NORDWIND.slice(0, 2),
        { ...NORDWIND[1], sldLayoutId: 2147483799 },
      ],
    });
    installFakePowerPoint(deck);
    const { warnings } = accepted(
      await submit(download, change([{ slideId: "257", layout: "NW Inhalt" }])),
    );
    expect(warnings).toContainEqual(expect.stringContaining('1 → "NW Inhalt"'));
    expect(warnings).toContainEqual(
      expect.stringContaining('"NW Inhalt" fits as well'),
    );
  });

  it("refuses a slide no layout of the master plays, and lists the master's layouts", async () => {
    const { deck, download } = await openDeck({
      slides: [contentSlide],
      fileLayouts: [
        { sldLayoutId: 2147483760, name: "NW Leer", type: "blank", shapes: [] },
      ],
    });
    installFakePowerPoint(deck);
    const refused = await submit(download, change());
    expect(refused.ok).toBe(false);
    const issue = (
      refused as { validationErrors: { code: string; message: string }[] }
    ).validationErrors[0];
    expect(issue.code).toBe("layout_unclear");
    expect(issue.message).toContain("no layout of the master");
    expect(issue.message).toContain('"NW Leer"');
  });
});

describe("apply_master onto a layout with fewer text placeholders", () => {
  it("says on the card and in the receipt that the text stays where it is", async () => {
    const { deck, download } = await openDeck({
      slides: [
        {
          id: "257#2",
          layout: "Title and Content",
          shapes: [titleShape("Ergebnisse")],
        },
      ],
    });
    installFakePowerPoint(deck);
    const receipt = await submit(
      download,
      change([{ slideId: "257", layout: "NW Abschluss" }]),
    );
    expect(receipt.ok).toBe(true);
    const result = (
      receipt as {
        result: { warnings: string[]; approval_preview: { summary: string } };
      }
    ).result;
    expect(result.warnings).toContainEqual(
      expect.stringContaining("fewer text placeholders"),
    );
    expect(cardText(result)).toContain(
      "Slide 1\nNew layout: NW Abschluss\nText in placeholders the new layout lacks stays where it is.",
    );
  });

  it("stays quiet where the new layout has room for the slide's text", async () => {
    const { deck, download } = await openDeck({
      slides: [
        {
          id: "257#2",
          layout: "Title and Content",
          shapes: [titleShape("Ergebnisse")],
        },
      ],
    });
    installFakePowerPoint(deck);
    const receipt = await submit(
      download,
      change([{ slideId: "257", layout: "NW Inhalt" }]),
    );
    expect(receipt.ok).toBe(true);
    expect(
      (receipt as { result: { warnings: string[] } }).result.warnings.join(" "),
    ).not.toContain("fewer text placeholders");
  });
});

describe("apply_master with another slide size", () => {
  it("scales the slides' own shapes back to one scale and their explicit font sizes", async () => {
    const picture: FakeShape = {
      id: "4",
      type: "Image",
      left: 60,
      top: 120,
      width: 400,
      height: 231,
    };
    const textBox: FakeShape = {
      id: "5",
      type: "TextBox",
      left: 500,
      top: 140,
      width: 380,
      height: 36,
      text: "Freies Textfeld",
      fontSize: 24,
    };
    const group: FakeShape = {
      id: "6",
      type: "Group",
      left: 60,
      top: 300,
      width: 300,
      height: 100,
      children: [
        {
          id: "7",
          type: "TextBox",
          left: 60,
          top: 300,
          width: 300,
          height: 100,
          text: "Gruppe",
          fontSize: 20,
        },
      ],
    };
    const { deck, download } = await openDeck({
      slides: [
        {
          id: "258#3",
          layout: "Title Slide",
          shapes: [titleShape("Bild"), picture, textBox, group],
        },
      ],
      fileSize: [720, 405],
    });
    const slideXml = `<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree><p:sp><p:nvSpPr><p:cNvPr id="5" name="TextBox 4"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:p><a:r><a:rPr lang="de-DE" sz="2400"/><a:t>Freies Textfeld</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>`;
    deck.slideExports = {
      "258#3": await writeOfficeZip([
        {
          name: "ppt/slides/slide1.xml",
          data: new TextEncoder().encode(slideXml),
        },
      ]),
    };
    const host = installFakePowerPoint(deck);
    const receipt = await submit(download, change());
    expect(receipt.ok).toBe(true);
    expect(
      (receipt as { result: { warnings: string[] } }).result.warnings[0],
    ).toContain("960 × 540 pt to 720 × 405 pt");
    const result = await apply();
    expect(result.status).toBe("applied");
    expect([deck.slideWidth, deck.slideHeight]).toEqual([720, 405]);
    const [l, t, w, h] = [
      picture.left!,
      picture.top!,
      picture.width!,
      picture.height!,
    ];
    expect([l, t, w, h].map((v) => Math.round(v * 10) / 10)).toEqual([
      45, 90, 300, 173.3,
    ]);
    expect(Math.round(textBox.width! * 10) / 10).toBe(285);
    expect(host.fontSizeWrites).toContainEqual({ shapeId: "5", size: 18 });
    expect(host.fontSizeWrites).toContainEqual({ shapeId: "7", size: 15 });
    expect(
      [group.left!, group.top!, group.width!, group.height!].map(
        (v) => Math.round(v * 10) / 10,
      ),
    ).toEqual([45, 225, 225, 75]);
    // Every writing sync is one PowerPoint undo step: the card's count, the result's and the host's agree.
    const writing = host.writeSyncs.filter((kinds) => kinds.length > 0).length;
    expect(result.undo_steps).toBe(writing);
    expect(writing).toBe(
      (receipt as { result: { undo_steps: number } }).result.undo_steps,
    );
    expect(result.slideSize).toEqual({
      before: { width: 960, height: 540 },
      after: { width: 720, height: 405 },
    });
  });
});

describe("explicit run sizes from a slide's export", () => {
  it("counts paragraph and line breaks as one character each, as Office.js reads the text", () => {
    const runs = explicitRuns(
      `<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree><p:sp><p:nvSpPr><p:cNvPr id="7" name="Box"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:p><a:r><a:rPr/><a:t>Ab</a:t></a:r><a:br/><a:r><a:rPr sz="1200"/><a:t>cd</a:t></a:r></a:p><a:p><a:r><a:rPr sz="3200"/><a:t>Big</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>`,
    );
    expect(runs.get("7")).toEqual([
      { start: 3, length: 2, size: 12 },
      { start: 6, length: 3, size: 32 },
    ]);
  });
});

// Keeps the helper used in fixtures referenced for lint.
void placeholder;

describe("after apply_master in a chat", () => {
  /** Slides a design tool built on the uploaded master, as their own file. */
  async function builtOnUpload() {
    return masterFile(NORDWIND, [720, 405], 1000).then(async () => {
      const parts = templateDeckParts({
        layouts: NORDWIND,
        photoBytes: 1000,
        slideLayouts: [NORDWIND[1].sldLayoutId, NORDWIND[2].sldLayoutId],
      });
      const main = "ppt/presentation.xml";
      const xml = new TextDecoder().decode(parts.get(main));
      parts.set(
        main,
        new TextEncoder().encode(
          xml.replace(
            '<p:sldSz cx="12192000" cy="6858000"/>',
            `<p:sldSz cx="${720 * 12700}" cy="${405 * 12700}"/>`,
          ),
        ),
      );
      return writeOfficeZip([...parts].map(([name, data]) => ({ name, data })));
    });
  }

  it("tells a Mac's model of the other design in the receipt, a long line cut, the others kept", async () => {
    const { deck } = await openDeck({
      slides: [1, 2, 3].map((n) => ({
        id: `${255 + n}#${n}`,
        layout: "Title Slide",
        shapes: [] as FakeShape[],
      })),
    });
    installFakePowerPoint(deck);
    const parts = templateDeckParts({
      layouts: DEFAULT_LAYOUTS,
      photoBytes: 1000,
      slideLayouts: [DEFAULT_LAYOUTS[0].sldLayoutId],
    });
    // A design name as long as a document system writes it.
    const long = `Nordwind ${"Corporate Design Quarterly Board Edition ".repeat(4).trim()}`;
    const theme = new TextDecoder().decode(parts.get("ppt/theme/theme1.xml"));
    parts.set(
      "ppt/theme/theme1.xml",
      new TextEncoder().encode(theme.split("Fictive Nordwind").join(long)),
    );
    const bytes = await writeOfficeZip(
      [...parts].map(([name, data]) => ({ name, data })),
    );
    // Several warnings: the other design, and each duplicate's copy warning after it.
    const answer = await createPowerPointSubmissionExecutor({
      support: MAC,
      readEnabled: () => true,
      download: async () => ({ ok: true, file: { name: "deck.pptx", bytes } }),
      presentationName: () => "Fictive board",
      identity: () => "https://files.example/fictive.pptx",
      mac: () => true,
    })(
      {
        intent: "Add the Nordwind slides and copy the first three",
        changes: [
          {
            op: "insert_slides",
            fileId: "erato-file://same",
            afterSlideId: "256#1",
            applyLayoutId: null,
          },
          ...["256#1", "257#2", "258#3"].map((slideId) => ({
            op: "duplicate_slide",
            slideId,
            afterSlideId: null,
          })),
        ],
      },
      { toolCallId: "call-1", messageId: "m1", chatId: "c1" },
    );
    expect(answer).toMatchObject({ ok: true });
    const warnings =
      (answer as { result: { warnings?: string[] } }).result.warnings ?? [];
    expect(
      new TextEncoder().encode(JSON.stringify(warnings)).length,
    ).toBeLessThanOrEqual(300);
    // The long line is there, its long name cut where it shows, its action whole; it names no
    // apply_master on a Mac.
    const design = warnings.find((line) =>
      line.includes("these slides take the deck's master"),
    );
    expect(design).toContain("…");
    expect(design).toMatch(
      /it cannot be changed from here \(Design > Themes, or a separate file\)\.$/,
    );
    expect(design).not.toContain("apply_master");
    // A later warning is kept, and what does not fit is counted.
    expect(warnings.some((line) => line.includes("the copy may lack"))).toBe(
      true,
    );
    expect(warnings.at(-1)).toMatch(/^\d+ more warnings? left out\.$/);
  });

  it("is refused on a Mac until apply_master is measured there, and nothing is written", async () => {
    const { deck, download } = await openDeck({ fileSize: [720, 405] });
    const host = installFakePowerPoint(deck);
    const answer = await submit(download, change(), { support: MAC });
    expect(answer).toMatchObject({ ok: false });
    expect(JSON.stringify(answer)).toContain("only PowerPoint for Windows can");
    expect(host.inserts).toEqual([]);
    // On Windows the same change is staged.
    forgetPowerPointChangesForTests();
    expect((await submit(download, change())).ok).toBe(true);
  });

  it("maps slides built on the upload through the applied master, on a Mac whose file is as last saved", async () => {
    const { deck, download } = await openDeck({ fileSize: [720, 405] });
    installFakePowerPoint(deck);
    expect((await submit(download, change())).ok).toBe(true);
    expect((await apply()).status).toBe("applied");
    const built = await builtOnUpload();
    const withBuilt: FileDownloader = async (fileId, ...rest) =>
      fileId === "built"
        ? { ok: true, file: { name: "deck.pptx", bytes: built } }
        : download(fileId, ...rest);
    forgetPowerPointChangesForTests();
    const receipt = await submit(
      withBuilt,
      {
        op: "insert_slides",
        fileId: "erato-file://built",
        afterSlideId: "256#1",
        applyLayoutId: null,
      },
      { support: MAC, call: "call-2" },
    );
    expect(receipt.ok).toBe(true);
    const card = cardText((receipt as { result: unknown }).result);
    expect(card).toContain("NW Inhalt");
  });

  it("inserts slides built on the raw upload without the master's link to its custom XML", async () => {
    const { deck, download } = await openDeck({ fileSize: [720, 405] });
    const host = installFakePowerPoint(deck);
    expect((await submit(download, change())).ok).toBe(true);
    expect((await apply()).status).toBe("applied");
    const parts = withMasterCustomXml(
      templateDeckParts({
        layouts: NORDWIND,
        photoBytes: 1000,
        slideLayouts: [NORDWIND[1].sldLayoutId],
      }),
    );
    const main = "ppt/presentation.xml";
    parts.set(
      main,
      new TextEncoder().encode(
        new TextDecoder()
          .decode(parts.get(main))
          .replace(
            '<p:sldSz cx="12192000" cy="6858000"/>',
            `<p:sldSz cx="${720 * 12700}" cy="${405 * 12700}"/>`,
          ),
      ),
    );
    const built = await writeOfficeZip(
      [...parts].map(([name, data]) => ({ name, data })),
    );
    deck.insertedSlides = [
      {
        id: "new",
        layout: NORDWIND[1].name,
        layoutId: live(NORDWIND[1].sldLayoutId),
        masterId: NW_ID,
        shapes: [],
      },
    ];
    const withBuilt: FileDownloader = async (fileId, ...rest) =>
      fileId === "built"
        ? { ok: true, file: { name: "deck.pptx", bytes: built } }
        : download(fileId, ...rest);
    forgetPowerPointChangesForTests();
    const receipt = await submit(
      withBuilt,
      {
        op: "insert_slides",
        fileId: "erato-file://built",
        afterSlideId: "256#1",
        applyLayoutId: null,
      },
      { call: "call-2" },
    );
    expect(receipt.ok).toBe(true);
    const answer = await createPowerPointApplyExecutor({
      readEnabled: () => true,
      identity: () => "https://files.example/fictive.pptx",
    })(
      { proposal_call_id: "call-2", draft_id: "call-2", confirmation: null },
      { toolCallId: "call-2.apply", messageId: "m1", chatId: "c1" },
    );
    // The fake's slides are bare, so the checks after the insert do not matter here: what the
    // pane sends PowerPoint does.
    expect(answer).toMatchObject({ ok: true });
    expect(
      (answer as { result: PowerPointApplyResult }).result.changed?.join(" "),
    ).toContain("inserted");
    const sent = host.inserts.at(-1)!;
    expect(sent.options?.formatting).toBe("UseDestinationTheme");
    const zip = await openOfficeZip(
      bytesSource(Uint8Array.from(atob(sent.base64), (c) => c.charCodeAt(0))),
    );
    const master = new TextDecoder().decode(
      await zip.read("ppt/slideMasters/slideMaster1.xml", 1 << 20),
    );
    expect(master).not.toContain("custData ");
    expect(master).toContain("<p:tags ");
  });

  it("refuses slides on another master once one was applied, and says to ask", async () => {
    const { deck, download } = await openDeck();
    deck.dropsUnusedMasters = false;
    installFakePowerPoint(deck);
    expect((await submit(download, change())).ok).toBe(true);
    // The old master stays, which the card said goes: partly applied, that item not made.
    expect(await apply()).toMatchObject({
      status: "partial",
      not_made_items: [2],
      changes_left_out: 1,
      left_out: ['master "Office Theme": still in the presentation'],
    });
    expect(deck.masters!.map((master) => master.name)).toContain(
      "Office Theme",
    );
    forgetPowerPointChangesForTests();
    const receipt = await submit(
      download,
      {
        op: "add_slide",
        layoutId: live(DEFAULT_LAYOUTS[0].sldLayoutId),
        afterSlideId: "256#1",
        fill: [],
      },
      { call: "call-3" },
    );
    expect(receipt.ok).toBe(false);
    const issue = (
      receipt as { validationErrors: { code: string; message: string }[] }
    ).validationErrors[0];
    expect(issue.code).toBe("other_master");
    expect(issue.message).toContain("ask the user");
  });

  it("warns when inserted slides take the deck's design instead of their own", async () => {
    const { deck } = await openDeck();
    installFakePowerPoint(deck);
    const sameNames = await masterFile(DEFAULT_LAYOUTS, [960, 540], 1000);
    const receipt = await submit(
      async () => ({ ok: true, file: { name: "deck.pptx", bytes: sameNames } }),
      {
        op: "insert_slides",
        fileId: "erato-file://same",
        afterSlideId: "256#1",
        applyLayoutId: null,
      },
    );
    expect(receipt.ok).toBe(true);
    expect(
      (receipt as { result: { warnings: string[] } }).result.warnings,
    ).toContainEqual(
      expect.stringContaining(
        'these slides take the deck\'s master "Office Theme"',
      ),
    );
  });
});

/** What a card shows, line by line. */
function lines(root: Element): string[] {
  const out: string[] = [];
  const walk = (element: Element) => {
    if (element.tagName === "LI") {
      out.push(
        [...element.childNodes]
          .filter((node) => !(node instanceof Element && node.tagName === "UL"))
          .map((node) => node.textContent)
          .join(""),
      );
      [...element.children]
        .filter((child) => child.tagName === "UL")
        .forEach(walk);
      return;
    }
    if (element.tagName === "P") {
      out.push(element.textContent ?? "");
      return;
    }
    [...element.children].forEach(walk);
  };
  walk(root);
  return out;
}

function stored(receipt: unknown, result?: unknown) {
  const toolUse = (callId: string, tool: string, value: unknown) => ({
    content_type: "tool_use",
    tool_call_id: callId,
    tool_name: tool,
    status: "success",
    input: {},
    output: { status: "success", result: value },
  });
  mockUseChatContext.mockReturnValue({
    messages: {
      m1: {
        id: "m1",
        role: "assistant",
        content: [
          toolUse("call-1", "powerpoint_submit_changes", receipt),
          ...(result
            ? [toolUse("call-1.apply", "powerpoint_apply_changes", result)]
            : []),
        ],
      },
    },
  });
}

async function approvalCard(receipt: unknown) {
  stored(receipt);
  const { container } = render(
    createElement(PowerPointApprovalItemCard, {
      item: {
        approval_id: "call-1.apply",
        tool_call_id: "call-1.apply",
        tool_name: "powerpoint_apply_changes",
        input: { proposal_call_id: "call-1" },
        display: { title: "Change" },
        child: null,
        follows: { proposal_call_id: "call-1", decide_on_screen: false },
      },
      serverId: "powerpoint",
      messageId: "m1",
      chatId: "c1",
      allowAlways: true,
      status: "pending",
      resolvedLabel: undefined,
      isBusy: false,
      onDecide: vi.fn(),
      renderDefault: (options?: { note?: unknown }) =>
        createElement("div", null, options?.note as never),
    } as unknown as ApprovalItemCardProps),
  );
  await screen.findByTestId("powerpoint-change-list");
  const shown = lines(container);
  cleanup();
  return shown;
}

async function resultCard(receipt: unknown, result: PowerPointApplyResult) {
  stored(receipt, result);
  const state =
    result.status === "unconfirmed"
      ? { kind: "unconfirmed", undoSteps: result.undo_steps ?? 0 }
      : {
          kind: result.status,
          changed: result.changes_made,
          leftOut: result.changes_left_out,
          undoSteps: result.undo_steps ?? 0,
        };
  const { container } = render(
    createElement(PowerPointApplyOutcomeNote, {
      messageId: "m1",
      outcome: {
        callId: "call-1.apply",
        toolName: "powerpoint_apply_changes",
        submissionCallId: "call-1",
        title: "Change",
        state,
      } as unknown as ChainedApplyOutcomeNoteProps["outcome"],
    }),
  );
  await screen.findByTestId("powerpoint-change-list");
  const shown = lines(container);
  cleanup();
  return shown;
}

describe("the cards of a master change", () => {
  it("lists the master, each slide's layout and the old master as items, in the chat's language", async () => {
    const { deck, download } = await openDeck();
    installFakePowerPoint(deck);
    const receipt = (await submit(download, change(), {
      language: "de",
    })) as { ok: true; result: Record<string, unknown> };
    expect(receipt.ok).toBe(true);
    const preview = receipt.result.approval_preview as {
      summary: string;
      items: { kind: string }[];
    };
    // The summary is the model's sentence; the pane's count and items come apart.
    expect(preview.summary).toBe("Use the Nordwind master.");
    expect(preview.items.map((item) => item.kind)).toEqual([
      "master",
      "layout",
      "remove_masters",
    ]);
    expect(await approvalCard(receipt.result)).toEqual([
      "3 Änderungen auf 1 Folie.",
      "Folienmaster „Fictive Nordwind“ aus nordwind.pptx verwenden",
      "Master „Office Theme“ entfernen, sobald keine Folie ihn nutzt",
      "Folie 1",
      "Neues Layout: NW Titel",
      expect.stringMatching(
        /^Zum Rückgängigmachen: auf die Folie klicken, dann \d+-mal Ctrl\+Z drücken\.$/,
      ),
    ]);
    const result = await apply();
    expect(result).toMatchObject({
      status: "applied",
      changes_made: 3,
      changes_left_out: 0,
      positions: {},
    });
    const shown = await resultCard(receipt.result, result);
    expect(shown.slice(0, 4)).toEqual([
      "Folienmaster „Fictive Nordwind“ aus nordwind.pptx verwenden",
      "Master „Office Theme“ entfernen, sobald keine Folie ihn nutzt",
      "Folie 1",
      "Neues Layout: NW Titel",
    ]);
  });

  it("lists a slide the new master has no layout for under Not made, with the old master it keeps", async () => {
    const { deck, download } = await openDeck({
      slides: [
        { id: "256#1", layout: "Title Slide", shapes: [] },
        { id: "257#2", layout: "Title and Content", shapes: [] },
      ],
    });
    // The imported master names the layout planned for the slide otherwise: it cannot be found.
    deck.insertAddsMaster = {
      ...deck.insertAddsMaster!,
      layouts: deck.insertAddsMaster!.layouts.map((layout) =>
        layout.name === "NW Titel"
          ? { ...layout, name: "NW Titel (renamed)" }
          : layout,
      ),
    };
    installFakePowerPoint(deck);
    const receipt = (await submit(download, change())) as {
      ok: true;
      result: Record<string, unknown>;
    };
    const result = await apply();
    expect(result).toMatchObject({
      status: "partial",
      changes_made: 2,
      changes_left_out: 2,
      not_made_items: [1, 3],
      positions: {},
    });
    const shown = await resultCard(receipt.result, result);
    const notMade = shown.indexOf("Not made");
    expect(shown.slice(0, notMade)).toEqual([
      "Use the slide master “Fictive Nordwind” from nordwind.pptx",
      "Slide 2",
      "New layout: NW Inhalt",
    ]);
    expect(shown.slice(notMade)).toEqual(
      expect.arrayContaining([
        "Remove the master “Office Theme” once no slide uses it",
        "Slide 1",
        "New layout: NW Titel",
      ]),
    );
  });

  it("is not confirmed, with no undo count, where a stage fails after others wrote", async () => {
    const { deck, download } = await openDeck();
    installFakePowerPoint({ ...deck, failWrite: "applyLayout" });
    const receipt = (await submit(download, change())) as {
      ok: true;
      result: Record<string, unknown>;
    };
    const result = await apply();
    expect(result.status).toBe("unconfirmed");
    expect(result).not.toHaveProperty("undo_steps");
    const shown = await resultCard(receipt.result, result);
    expect(shown[0]).toBe("Not confirmed – please check");
    expect(shown.join("\n")).not.toMatch(/undo/i);
  });
});

describe("the card of slides that take the deck's design", () => {
  it("shows the warning under the slide they follow, in English and German", async () => {
    for (const [language, pattern] of [
      [
        "en",
        /^The new slides after this one were made with the design “.+” and take this presentation's design “Office Theme”\.$/,
      ],
      [
        "de",
        /^Die neuen Folien nach dieser Folie wurden mit dem Design „.+“ erstellt und übernehmen das Design „Office Theme“ dieser Präsentation\.$/,
      ],
    ] as const) {
      const { deck } = await openDeck();
      installFakePowerPoint(deck);
      const sameNames = await masterFile(DEFAULT_LAYOUTS, [960, 540], 1000);
      const receipt = (await submit(
        async () => ({
          ok: true,
          file: { name: "deck.pptx", bytes: sameNames },
        }),
        {
          op: "insert_slides",
          fileId: "erato-file://same",
          afterSlideId: "256#1",
          applyLayoutId: null,
        },
        { language },
      )) as { ok: true; result: Record<string, unknown> };
      const shown = await approvalCard(receipt.result);
      const at = shown.indexOf(language === "de" ? "Folie 1" : "Slide 1");
      expect(at, shown.join("\n")).toBeGreaterThanOrEqual(0);
      expect(shown.slice(at).some((line) => pattern.test(line))).toBe(true);
      removeFakePowerPoint();
      forgetPowerPointChangesForTests();
    }
  });
});

describe("a master change the deck partly holds already", () => {
  it("does not list the new master among those that go, and lists an empty slide a stopped change left", async () => {
    const { deck, download } = await openDeck();
    // A stopped apply left the new master and its empty carrier slide behind.
    deck.masters!.push(deck.insertAddsMaster!);
    deck.slides.push({
      id: "300#9",
      layout: NORDWIND[0].name,
      layoutId: live(NORDWIND[0].sldLayoutId),
      masterId: NW_ID,
      shapes: [],
      tags: { [CARRIER_TAG]: "1" },
    });
    installFakePowerPoint(deck);
    const receipt = (await submit(download, change())) as {
      ok: true;
      result: Record<string, unknown>;
    };
    expect(receipt.ok).toBe(true);
    const card = cardText(receipt.result);
    expect(card).toContain(
      "Delete the empty slide an earlier slide master change left behind",
    );
    expect(card).toContain(
      "Remove the master “Office Theme” once no slide uses it",
    );
    expect(card).not.toContain("Fictive Nordwind”, ");
    expect(card).not.toMatch(/Remove the masters/);
    // The new master staying is no old master staying.
    const result = await apply();
    expect(result).toMatchObject({ status: "applied", changes_left_out: 0 });
    expect(result).not.toHaveProperty("not_made_items");
  });

  it("follows a slide a round trip replaced, as every change does", async () => {
    const { deck, download } = await openDeck();
    installFakePowerPoint(deck);
    // The model names the slide by the id it had before a round trip replaced it.
    rememberReplacedSlide("300#9", "256#1");
    const receipt = await submit(
      download,
      change([{ slideId: "300#9", layout: "NW Abschluss" }]),
    );
    expect(receipt.ok).toBe(true);
    expect(cardText((receipt as { result: unknown }).result)).toContain(
      "Slide 1\nNew layout: NW Abschluss",
    );
  });
});

/** The Nordwind master file with another theme name, which PowerPoint gives the master. */
async function themedMasterFile(theme: string) {
  const parts = templateDeckParts({
    layouts: NORDWIND,
    photoBytes: 1000,
    slideLayouts: [NORDWIND[0].sldLayoutId],
  });
  const xml = new TextDecoder().decode(parts.get("ppt/theme/theme1.xml"));
  parts.set(
    "ppt/theme/theme1.xml",
    new TextEncoder().encode(xml.split("Fictive Nordwind").join(theme)),
  );
  return writeOfficeZip([...parts].map(([name, data]) => ({ name, data })));
}

const TWO_SLIDES = [
  { id: "256#1", layout: "Title Slide", shapes: [] },
  { id: "257#2", layout: "Title and Content", shapes: [] },
];

describe("which masters go, by id", () => {
  for (const [label, newName, drops] of [
    [
      "PowerPoint names the new one 1_Office Theme and drops the old",
      "1_Office Theme",
      true,
    ],
    ["both keep the name and the old one stays", "Office Theme", false],
  ] as const)
    it(`lists a blank deck's master that shares the template's theme name: ${label}`, async () => {
      const { deck } = await openDeck({ slides: TWO_SLIDES });
      const upload = await themedMasterFile("Office Theme");
      const download: FileDownloader = async () => ({
        ok: true,
        file: { name: "corporate.potx", bytes: upload },
      });
      deck.insertAddsMaster = { ...deck.insertAddsMaster!, name: newName };
      deck.dropsUnusedMasters = drops;
      installFakePowerPoint(deck);
      const receipt = (await submit(download, change())) as {
        ok: true;
        result: Record<string, unknown>;
      };
      expect(receipt.ok).toBe(true);
      expect(cardText(receipt.result)).toContain(
        "Remove the master “Office Theme” once no slide uses it",
      );
      const result = await apply();
      expect(deck.masters!.map((master) => master.id)).toEqual(
        drops ? [NW_ID] : [OFFICE_ID, NW_ID],
      );
      expect(result).toMatchObject(
        drops
          ? { status: "applied", changes_left_out: 0 }
          : {
              status: "partial",
              not_made_items: [3],
              left_out: ['master "Office Theme": still in the presentation'],
            },
      );
    });

  it("on a retry, does not list the new master the deck holds under another name", async () => {
    const { deck } = await openDeck({ slides: TWO_SLIDES });
    const upload = await themedMasterFile("Office Theme");
    const download: FileDownloader = async () => ({
      ok: true,
      file: { name: "corporate.potx", bytes: upload },
    });
    // A stopped apply left the new master, which PowerPoint named "1_Office Theme", and its carrier.
    const held = { ...deck.insertAddsMaster!, name: "1_Office Theme" };
    deck.insertAddsMaster = held;
    deck.masters!.push(held);
    deck.slides.push({
      id: "300#9",
      layout: NORDWIND[0].name,
      layoutId: live(NORDWIND[0].sldLayoutId),
      masterId: NW_ID,
      shapes: [],
      tags: { [CARRIER_TAG]: "1" },
    });
    installFakePowerPoint(deck);
    const receipt = (await submit(download, change())) as {
      ok: true;
      result: Record<string, unknown>;
    };
    const card = cardText(receipt.result);
    expect(card).toContain(
      "Remove the master “Office Theme” once no slide uses it",
    );
    expect(card).not.toContain("1_Office Theme");
    expect(await apply()).toMatchObject({
      status: "applied",
      changes_left_out: 0,
    });
  });

  it("does not list a master this chat's earlier change brought in, renamed since", async () => {
    const { deck, download } = await openDeck({ slides: TWO_SLIDES });
    const held = { ...deck.insertAddsMaster!, name: "Nordwind (alt)" };
    deck.insertAddsMaster = held;
    deck.masters!.push(held);
    const inhalt = held.layouts.find((layout) => layout.name === "NW Inhalt")!;
    deck.slides[1] = {
      ...deck.slides[1],
      layout: "NW Inhalt",
      layoutId: inhalt.id,
      masterId: NW_ID,
    };
    installFakePowerPoint(deck);
    rememberAppliedMaster({
      chatId: "c1",
      hash: "applied:nordwind",
      fileId: plainFileId("erato-file://nordwind"),
      master: { id: NW_ID, name: "Fictive Nordwind" },
      layouts: new Map(),
      result: {},
    });
    const receipt = (await submit(
      download,
      change([{ slideId: "257", layout: "NW Inhalt" }]),
    )) as { ok: true; result: Record<string, unknown> };
    const card = cardText(receipt.result);
    expect(card).toContain(
      "Remove the master “Office Theme” once no slide uses it",
    );
    expect(card).not.toContain("Nordwind (alt)");
  });

  it("keeps a leftover slide the user filled, and says so", async () => {
    const { deck, download } = await openDeck({ slides: TWO_SLIDES });
    deck.masters!.push(deck.insertAddsMaster!);
    deck.slides.push({
      id: "300#9",
      layout: NORDWIND[0].name,
      layoutId: live(NORDWIND[0].sldLayoutId),
      masterId: NW_ID,
      shapes: [
        {
          id: "2",
          type: "Placeholder",
          role: "CenterTitle",
          text: "Q3 review: final",
          left: 80,
          top: 120,
          width: 800,
          height: 160,
        },
      ],
      tags: { [CARRIER_TAG]: "1" },
    });
    installFakePowerPoint(deck);
    const receipt = (await submit(download, change())) as {
      ok: true;
      result: Record<string, unknown>;
    };
    expect(receipt.ok).toBe(true);
    const card = cardText(receipt.result);
    expect(card).toContain(
      "Slide 3\nThis slide, which an earlier slide master change left behind, holds content: it stays",
    );
    expect(card).not.toContain("Delete the empty slide");
    await apply();
    expect(deck.slides.map((slide) => slide.id)).toContain("300#9");
  });
});

describe("the master keeps every layout when slides go", () => {
  /** A deck already on the Nordwind master, as an apply_master leaves it: no layout preserved. */
  async function onNordwind(slides: [string, string][]) {
    const deck: FakeDeck = {
      masters: [
        {
          id: NW_ID,
          name: "Fictive Nordwind",
          layouts: liveLayouts(NORDWIND).map((layout) => ({
            ...layout,
            preserve: false,
          })),
        },
      ],
      slides: slides.map(
        ([id, layout]): FakeSlide => ({
          id,
          layout,
          layoutId: live(
            NORDWIND.find((item) => item.name === layout)!.sldLayoutId,
          ),
          masterId: NW_ID,
          shapes: [titleShape(`Slide ${id}`)],
        }),
      ),
      file: { bytes: await masterFile(NORDWIND) },
      dropsUnusedMasters: true,
    };
    return deck;
  }
  const layoutNames = (deck: FakeDeck, masterId = NW_ID) =>
    deck
      .masters!.find((master) => master.id === masterId)!
      .layouts.map((layout) => layout.name);
  async function stageAndApply(changes: Record<string, unknown>[]) {
    const receipt = await createPowerPointSubmissionExecutor({
      support: PC,
      readEnabled: () => true,
      download: async () => ({ ok: false, notFound: true, reason: "none" }),
      presentationName: () => "Fictive board",
      identity: () => "https://files.example/fictive.pptx",
      mac: () => false,
    })(
      { intent: "Tidy the deck", changes },
      { toolCallId: "call-2", messageId: "m2", chatId: "c1" },
    );
    expect(receipt).toMatchObject({ ok: true });
    const answer = await createPowerPointApplyExecutor({
      readEnabled: () => true,
      identity: () => "https://files.example/fictive.pptx",
    })(
      { proposal_call_id: "call-2", draft_id: "call-2", confirmation: null },
      { toolCallId: "call-2.apply", messageId: "m2", chatId: "c1" },
    );
    expect(answer).toMatchObject({ ok: true });
    return (answer as { result: PowerPointApplyResult }).result;
  }

  it("keeps the master's first layout where no slide goes on it: the carrier moves off it first", async () => {
    const { deck, download } = await openDeck({
      slides: [{ id: "256#1", layout: "Title and Content", shapes: [] }],
    });
    const host = installFakePowerPoint(deck);
    const receipt = (await submit(download, change())) as {
      ok: true;
      result: { undo_steps: number };
    };
    expect(receipt.ok).toBe(true);
    const result = await apply();
    expect(result).toMatchObject({ status: "applied", changes_left_out: 0 });
    expect(layoutNames(deck)).toEqual(NORDWIND.map((layout) => layout.name));
    expect(deck.slides.map((slide) => slide.layout)).toEqual(["NW Inhalt"]);
    // The carrier went onto the slide's layout in the sync that deleted it: no Undo step more.
    const carrier = host.deletes.find((id) => id !== "256#1");
    expect(host.layoutApplies).toContainEqual({
      slideId: carrier,
      layoutId: live(NORDWIND[1].sldLayoutId),
    });
    expect(result.undo_steps).toBe(receipt.result.undo_steps);
  });

  it("deletes the last slide on a layout without PowerPoint taking the layout along, in one Undo step", async () => {
    const deck = await onNordwind([
      ["256#1", "NW Titel"],
      ["257#2", "NW Inhalt"],
      ["258#3", "NW Abschluss"],
    ]);
    const host = installFakePowerPoint(deck);
    const result = await stageAndApply([
      { op: "delete_slide", slideId: "256#1" },
      { op: "delete_slide", slideId: "258#3" },
    ]);
    expect(result).toMatchObject({ status: "applied", undo_steps: 1 });
    expect(result.warnings ?? []).toEqual([]);
    expect(deck.slides.map((slide) => slide.id)).toEqual(["257#2"]);
    expect(layoutNames(deck)).toEqual(NORDWIND.map((layout) => layout.name));
    expect(host.layoutApplies).toEqual([
      { slideId: "256#1", layoutId: live(NORDWIND[1].sldLayoutId) },
      { slideId: "258#3", layoutId: live(NORDWIND[1].sldLayoutId) },
    ]);
  });

  it("moves a deleted slide onto the layout a slide takes in the same call", async () => {
    const deck = await onNordwind([
      ["256#1", "NW Titel"],
      ["257#2", "NW Inhalt"],
    ]);
    const host = installFakePowerPoint(deck);
    const result = await stageAndApply([
      {
        op: "change_layout",
        slideId: "257#2",
        layoutId: live(NORDWIND[2].sldLayoutId),
      },
      { op: "delete_slide", slideId: "256#1" },
    ]);
    expect(result).toMatchObject({ status: "applied", undo_steps: 1 });
    // Onto "NW Inhalt", which slide 2 leaves in the same sync, it would take that layout along.
    expect(host.layoutApplies).toContainEqual({
      slideId: "256#1",
      layoutId: live(NORDWIND[2].sldLayoutId),
    });
    expect(layoutNames(deck)).toEqual(NORDWIND.map((layout) => layout.name));
    expect(deck.slides.map((slide) => slide.layout)).toEqual(["NW Kapitel"]);
  });

  it("names the master PowerPoint removes with its last slide, which no move keeps", async () => {
    const deck = await onNordwind([["300#9", "NW Titel"]]);
    deck.masters!.unshift({
      id: OFFICE_ID,
      name: "Office Theme",
      layouts: liveLayouts(DEFAULT_LAYOUTS),
    });
    deck.slides.unshift({
      id: "256#1",
      layout: "Title Slide",
      layoutId: live(DEFAULT_LAYOUTS[0].sldLayoutId),
      masterId: OFFICE_ID,
      shapes: [titleShape("Fictive board")],
    });
    deck.file = { bytes: await masterFile(DEFAULT_LAYOUTS) };
    installFakePowerPoint(deck);
    const result = await stageAndApply([
      { op: "delete_slide", slideId: "300#9" },
    ]);
    expect(deck.masters!.map((master) => master.id)).toEqual([OFFICE_ID]);
    expect(result.warnings).toContain(
      'PowerPoint removed the master "Fictive Nordwind" with its last slide; new slides cannot use its layouts any more. Tell the user.',
    );
  });

  it("deletes a slide plainly where PowerPoint refuses its move, and names the layout it took along", async () => {
    const deck = await onNordwind([
      ["256#1", "NW Titel"],
      ["257#2", "NW Inhalt"],
    ]);
    deck.failWrite = "applyLayout";
    const host = installFakePowerPoint(deck);
    const result = await stageAndApply([
      { op: "delete_slide", slideId: "256#1" },
    ]);
    // The final batch stopped at the move; one more write deleted the slide, as before the moves.
    expect(host.writeSyncs).toEqual([["delete"]]);
    expect(deck.slides.map((slide) => slide.id)).toEqual(["257#2"]);
    expect(layoutNames(deck)).not.toContain("NW Titel");
    expect(result).toMatchObject({
      status: "partial",
      undo_steps: 1,
      changed: ["slide 1: deleted"],
      left_out: [],
      warnings: [
        "The write stopped before it deleted slide 1; it was deleted in one more write, with an Undo step of its own.",
        "Slide 1 went without first moving off its layout, after PowerPoint refused such a move.",
        'PowerPoint removed the layout "NW Titel" from the master "Fictive Nordwind" with the last slide on it; new slides cannot use it any more. Tell the user.',
      ],
    });
  });

  it("names the move of a slide whose delete PowerPoint refused, with its Undo step", async () => {
    const deck = await onNordwind([
      ["256#1", "NW Titel"],
      ["257#2", "NW Inhalt"],
    ]);
    deck.failWrite = "delete";
    const host = installFakePowerPoint(deck);
    const result = await stageAndApply([
      { op: "delete_slide", slideId: "256#1" },
    ]);
    // No second write: the slide moved, so PowerPoint refused the delete itself.
    expect(host.writeSyncs).toEqual([["applyLayout"]]);
    expect(deck.slides.map((slide) => slide.layout)).toEqual([
      "NW Inhalt",
      "NW Inhalt",
    ]);
    expect(layoutNames(deck)).toEqual(NORDWIND.map((layout) => layout.name));
    expect(result).toMatchObject({
      status: "partial",
      undo_steps: 1,
      left_out: ["slide 1: not deleted"],
      warnings: [
        'Slide 1 was not deleted, but it went from the layout "NW Titel" onto "NW Inhalt" first, so that PowerPoint would keep "NW Titel"; undo_steps counts that move. Tell the user.',
      ],
    });
  });

  it("tries no delete again where every move landed: PowerPoint refused a delete itself", async () => {
    const deck = await onNordwind([
      ["256#1", "NW Titel"],
      ["257#2", "NW Inhalt"],
      ["258#3", "NW Inhalt"],
    ]);
    deck.failWrite = "delete";
    const host = installFakePowerPoint(deck);
    const result = await stageAndApply([
      { op: "delete_slide", slideId: "256#1" },
      { op: "delete_slide", slideId: "257#2" },
    ]);
    expect(host.failedSyncs).toBe(1);
    expect(deck.slides.map((slide) => slide.id)).toEqual([
      "256#1",
      "257#2",
      "258#3",
    ]);
    expect(result).toMatchObject({
      status: "partial",
      undo_steps: 1,
      left_out: ["slide 1: not deleted", "slide 2: not deleted"],
    });
  });

  it("names a slide whose delete PowerPoint refused when it was tried again after its move", async () => {
    const deck = await onNordwind([
      ["256#1", "NW Titel"],
      ["257#2", "NW Inhalt"],
    ]);
    deck.failWrite = ["text", "delete"];
    const host = installFakePowerPoint(deck);
    const result = await stageAndApply([
      {
        op: "replace_text",
        slideId: "257#2",
        shapeId: "2",
        find: "Slide",
        replace: "Page",
        occurrence: null,
      },
      { op: "delete_slide", slideId: "256#1" },
    ]);
    // The second try moved the slide and stopped at its delete: no plain delete after it.
    expect(host.writeSyncs).toEqual([["applyLayout"]]);
    expect(host.failedSyncs).toBe(2);
    expect(layoutNames(deck)).toEqual(NORDWIND.map((layout) => layout.name));
    expect(result).toMatchObject({ status: "partial", undo_steps: 1 });
    expect(result.left_out).toContain("slide 1: not deleted");
    expect(result.warnings).toEqual([
      'Slide 1 was not deleted, but it went from the layout "NW Titel" onto "NW Inhalt" first, so that PowerPoint would keep "NW Titel"; undo_steps counts that move. Tell the user.',
    ]);
  });

  it("counts each later write, and names a slide that went without its move", async () => {
    const deck = await onNordwind([
      ["256#1", "NW Inhalt"],
      ["257#2", "NW Inhalt"],
      ["258#3", "NW Abschluss"],
    ]);
    deck.failWrite = ["text", "applyLayout"];
    const host = installFakePowerPoint(deck);
    const result = await stageAndApply([
      {
        op: "replace_text",
        slideId: "257#2",
        shapeId: "2",
        find: "Slide",
        replace: "Page",
        occurrence: null,
      },
      { op: "delete_slide", slideId: "256#1" },
      { op: "delete_slide", slideId: "258#3" },
    ]);
    // The second try deleted slide 1 and stopped at slide 3's move; a third deleted slide 3.
    expect(host.writeSyncs).toEqual([["delete"], ["delete"]]);
    expect(deck.slides.map((slide) => slide.id)).toEqual(["257#2"]);
    expect(result).toMatchObject({ status: "partial", undo_steps: 2 });
    expect(result.warnings).toEqual([
      "The write stopped before it deleted slides 1, 3; they were deleted in two more writes, each with an Undo step of its own.",
      "Slide 3 went without first moving off its layout, after PowerPoint refused such a move.",
      'PowerPoint removed the layout "NW Abschluss" from the master "Fictive Nordwind" with the last slide on it; new slides cannot use it any more. Tell the user.',
    ]);
  });

  it("deletes the slides a batch stopped short of with their moves, so the layout stays", async () => {
    const deck = await onNordwind([
      ["256#1", "NW Titel"],
      ["257#2", "NW Inhalt"],
    ]);
    // A text write PowerPoint refuses stops the final batch before the move and the delete.
    deck.failWrite = "text";
    const host = installFakePowerPoint(deck);
    const result = await stageAndApply([
      {
        op: "replace_text",
        slideId: "257#2",
        shapeId: "2",
        find: "Slide",
        replace: "Page",
        occurrence: null,
      },
      { op: "delete_slide", slideId: "256#1" },
    ]);
    expect(host.writeSyncs).toEqual([["applyLayout", "delete"]]);
    expect(deck.slides.map((slide) => slide.id)).toEqual(["257#2"]);
    expect(layoutNames(deck)).toEqual(NORDWIND.map((layout) => layout.name));
    expect(result).toMatchObject({ status: "partial", undo_steps: 1 });
    expect(result.changed).toContain("slide 1: deleted");
    expect(result.warnings).toEqual([
      "The write stopped before it deleted slide 1; it was deleted in one more write, with an Undo step of its own.",
    ]);
  });

  it("moves an empty slide a stopped change left off the master's first layout before it goes", async () => {
    const { deck, download } = await openDeck();
    // A stopped apply brought the master in, moved a slide onto it and left its carrier behind.
    const nordwind = deck.insertAddsMaster!;
    deck.masters!.push({
      ...nordwind,
      layouts: nordwind.layouts.map((layout) => ({
        ...layout,
        preserve: false,
      })),
    });
    deck.slides.push(
      {
        id: "257#2",
        layout: NORDWIND[1].name,
        layoutId: live(NORDWIND[1].sldLayoutId),
        masterId: NW_ID,
        shapes: [titleShape("Fictive figures")],
      },
      {
        id: "300#9",
        layout: NORDWIND[0].name,
        layoutId: live(NORDWIND[0].sldLayoutId),
        masterId: NW_ID,
        shapes: [],
        tags: { [CARRIER_TAG]: "1" },
      },
    );
    const host = installFakePowerPoint(deck);
    const receipt = await submit(download, change());
    expect(receipt.ok).toBe(true);
    const result = await apply();
    expect(host.layoutApplies).toContainEqual({
      slideId: "300#9",
      layoutId: live(NORDWIND[1].sldLayoutId),
    });
    expect(host.deletes).toContain("300#9");
    expect(layoutNames(deck)).toEqual(NORDWIND.map((layout) => layout.name));
    expect((result.warnings ?? []).join(" ")).not.toContain("lacks");
  });

  it("brings back a layout an earlier delete took out of the master, when the master is applied again", async () => {
    const { deck, download } = await openDeck();
    // The deck is on the applied master already, and lost its cover layout with its last slide.
    const nordwind = deck.insertAddsMaster!;
    deck.masters!.push({
      ...nordwind,
      layouts: nordwind.layouts
        .filter((layout) => layout.name !== "NW Titel")
        .map((layout) => ({ ...layout, preserve: false })),
    });
    deck.slides.push({
      id: "257#2",
      layout: NORDWIND[1].name,
      layoutId: live(NORDWIND[1].sldLayoutId),
      masterId: NW_ID,
      shapes: [titleShape("Fictive figures")],
    });
    installFakePowerPoint(deck);
    const receipt = await submit(download, change());
    expect(receipt.ok).toBe(true);
    const result = await apply();
    // As measured (RA): the carrier's insert puts the layout back in its place.
    expect(layoutNames(deck)).toEqual(NORDWIND.map((layout) => layout.name));
    expect((result.warnings ?? []).join(" ")).not.toContain("lacks");
  });

  it("names a layout of the file the master in the presentation lacks", async () => {
    const { deck, download } = await openDeck();
    // An insert that brought the master without one of its layouts.
    deck.insertAddsMaster = {
      ...deck.insertAddsMaster!,
      layouts: deck.insertAddsMaster!.layouts.filter(
        (layout) => layout.name !== "NW Zwei Spalten",
      ),
    };
    installFakePowerPoint(deck);
    const receipt = await submit(download, change());
    expect(receipt.ok).toBe(true);
    const result = await apply();
    expect(result.warnings).toContain(
      'The master "Fictive Nordwind" in the presentation lacks the layout "NW Zwei Spalten" of its file; new slides cannot use it. Tell the user.',
    );
  });
});
