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
  placeholder,
  templateDeckParts,
  withMasterCustomXml,
} from "../../../test/mocks/powerpoint/templateDeck";
import { bytesSource, openOfficeZip } from "../../../utils/officeZipReader";
import { writeOfficeZip } from "../../../utils/officeZipWriter";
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
import { forgetLayoutAnalysesForTests } from "../powerpointLayouts";
import { powerpointReadSupport } from "../powerpointReadSupport";
import { CARRIER_TAG, buildTemplateFile } from "../powerpointTemplateFile";

import type {
  FakeDeck,
  FakeMaster,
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
const PC = powerpointReadSupport(requirementsUpTo("1.10"), {
  platform: "PC",
  fileApi: true,
});

beforeAll(() => i18n.loadAndActivate({ locale: "en", messages: {} }));
beforeEach(() => {
  forgetPowerPointChangesForTests();
  forgetLayoutAnalysesForTests();
  resetPowerPointApplyForTests();
  globalThis.localStorage.clear();
});
afterEach(() => removeFakePowerPoint());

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
  { support = PC, call = "call-1" } = {},
): Promise<ClientToolExecutionResult> {
  return createPowerPointSubmissionExecutor({
    support,
    readEnabled: () => true,
    download,
    presentationName: () => "Fictive board",
    identity: () => "https://files.example/fictive.pptx",
    mac: () => false,
  })(
    { intent: "Use the Nordwind master", changes: [change] },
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
    expect(preview.summary).toContain("Fictive");
    expect(preview.summary).toContain("slide 1 to NW Titel");
    expect(preview.summary).toContain("“Office Theme”");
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
    return {
      summary: (result.approval_preview as { summary: string }).summary,
      warnings: result.warnings as string[],
    };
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
    const { summary, warnings } = accepted(await submit(download, change()));
    expect(summary).toContain("slide 1 to NW Inhalt breit");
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
    const { summary, warnings } = accepted(
      await submit(
        download,
        change([{ slideId: "257", layout: "NW Inhalt breit" }]),
      ),
    );
    expect(summary).toContain("slide 1 to NW Inhalt breit");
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
    expect(result.approval_preview.summary).toContain(
      "on slide 1 text in placeholders the new layout lacks stays where it is",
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
    const summary = (
      receipt as { result: { approval_preview: { summary: string } } }
    ).result.approval_preview.summary;
    expect(summary).toContain("NW Inhalt");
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
    expect((await apply()).status).toBe("applied");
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
      expect.stringContaining('take the presentation\'s master "Office Theme"'),
    );
  });
});
