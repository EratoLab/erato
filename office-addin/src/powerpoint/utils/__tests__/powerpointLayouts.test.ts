import { afterEach, describe, expect, it, vi } from "vitest";

import {
  AGENDA_LAYOUT_ID,
  CONTENT_LAYOUT_ID,
  corporateDeck,
  WIDE_LAYOUT_ID,
} from "../../../test/mocks/powerpoint/corporateMaster";
import {
  installFakePowerPoint,
  removeFakePowerPoint,
  requirementsUpTo,
} from "../../../test/mocks/powerpoint/fakePowerPoint";
import {
  buildPptx,
  themeXml,
} from "../../../test/mocks/powerpoint/pptxFixture";
import {
  POWERPOINT_ADD_SLIDE_TOOL,
  POWERPOINT_READ_LAYOUTS_TOOL,
  registerPowerPointClientTools,
} from "../powerpointClientTools";
import { layoutSupport } from "../powerpointLayouts";
import { powerpointReadSupport } from "../powerpointReadSupport";

import type {
  FakeDeck,
  FakeLayout,
  FakeShape,
} from "../../../test/mocks/powerpoint/fakePowerPoint";
import type {
  ClientToolCallContext,
  ClientToolExecutor,
} from "@erato/frontend/library";

const mocks = vi.hoisted(() => ({
  registered: [] as {
    name: string;
    executor: ClientToolExecutor;
    isAvailable: () => boolean;
  }[],
}));
vi.mock("@erato/frontend/library", async () => {
  const mock = await import("../../../test/helpers/eratoLibraryMock");
  return mock.createEratoLibraryMock({
    registerClientToolExecutor: (
      name: string,
      executor: ClientToolExecutor,
      isAvailable: () => boolean = () => true,
    ) => {
      mocks.registered.push({ name, executor, isAvailable });
      return () => {};
    },
  });
});

afterEach(() => {
  mocks.registered.length = 0;
  removeFakePowerPoint();
});

let shapeCount = 0;
const placeholder = (
  role: string,
  name: string,
  box: Partial<FakeShape> = {},
): FakeShape => ({
  id: String(++shapeCount),
  name,
  type: "Placeholder",
  role,
  ...box,
});
const footers = () => [
  placeholder("Footer", "Footer Placeholder 4", {
    left: 92,
    top: 492,
    width: 388,
    height: 22,
  }),
  placeholder("SlideNumber", "Slide Number Placeholder 5", {
    left: 54,
    top: 492,
    width: 12,
    height: 22,
  }),
];

const TITLE_AND_TEXT: FakeLayout = {
  id: "2147483650#3166823547",
  name: "Title and two texts",
  shapes: [
    placeholder("Body", "Text Placeholder 3", {
      left: 480,
      top: 120,
      width: 440,
      height: 360,
    }),
    placeholder("Title", "Title 1", {
      left: 40,
      top: 30,
      width: 880,
      height: 60,
    }),
    placeholder("Body", "Text Placeholder 2", {
      left: 40,
      top: 120,
      width: 420,
      height: 360,
    }),
    placeholder("Picture", "Picture Placeholder 6", {
      left: 700,
      top: 20,
      width: 200,
      height: 80,
    }),
    {
      id: String(++shapeCount),
      name: "Logo",
      type: "Image",
      left: 790,
      top: 482,
      width: 124,
      height: 42,
    },
    ...footers(),
  ],
};
const CHAPTER: FakeLayout = {
  id: "2147483651#1802775101",
  name: "Chapter",
  shapes: [placeholder("CenterTitle", "Title 1"), ...footers()],
};

const deck = (overrides: Partial<FakeDeck> = {}): FakeDeck => ({
  slides: ["256#", "257#", "258#"].map((id) => ({ id, shapes: [] })),
  masters: [
    {
      id: "2147483648#2908289500",
      name: "Corporate",
      layouts: [TITLE_AND_TEXT, CHAPTER],
    },
  ],
  ...overrides,
});

/** Placeholder mixes in the spread of a real corporate master: 7 to 8 per layout on average. */
const MIXES: string[][] = [
  ["Title", "Body"],
  ["Title", "Body", "Body", "Body", "Picture"],
  ["Title", "Body", "Body", "Body", "Body", "Picture", "Picture"],
  ["Title", "Content", "Content"],
  ["Title", "Body", "Chart", "Chart"],
  ["CenterTitle", "Subtitle", "Picture"],
  [
    "Title",
    ...Array<string>(8).fill("Body"),
    ...Array<string>(4).fill("Picture"),
  ],
];

function bigMaster(count: number): FakeDeck {
  const layouts: FakeLayout[] = Array.from({ length: count }, (_, i) => ({
    id: `${2147483649 + i}#${3166823547 - i * 7919}`,
    name: `Content layout variant ${String(i + 1).padStart(2, "0")}`,
    shapes: [
      ...MIXES[i % MIXES.length].map((role, k) =>
        placeholder(role, `${role} Placeholder ${k + 1}`),
      ),
      ...footers(),
    ],
  }));
  return deck({
    masters: [{ id: "2147483648#2908289500", name: "Corporate", layouts }],
  });
}

let callCount = 0;
const context = (): ClientToolCallContext => ({
  toolCallId: `call-${++callCount}`,
  messageId: "turn-1",
  chatId: "chat-1",
});

function register({
  version = "1.10",
  layoutVersion = version,
  included = true,
  listed = () => true,
  layouts = true,
  fileApi = false,
}: {
  version?: string;
  layoutVersion?: string;
  included?: boolean;
  listed?: () => boolean;
  layouts?: boolean;
  fileApi?: boolean;
} = {}) {
  const check = requirementsUpTo(version);
  registerPowerPointClientTools({
    support: powerpointReadSupport(check, { fileApi }),
    readEnabled: () => included,
    listed,
    ...(layouts
      ? { layouts: layoutSupport(requirementsUpTo(layoutVersion)) }
      : {}),
  });
  const find = (name: string) =>
    mocks.registered.find((entry) => entry.name === name);
  return {
    read: find(POWERPOINT_READ_LAYOUTS_TOOL),
    add: find(POWERPOINT_ADD_SLIDE_TOOL),
  };
}

describe("powerpoint_read_layouts (spike)", () => {
  it("lists masters and layouts compactly, footers left out of the summary", async () => {
    installFakePowerPoint(deck());
    const result = await register().read!.executor({ layoutIds: null });
    expect(result).toEqual({
      ok: true,
      result: expect.objectContaining({
        layoutCount: 2,
        layoutFields: ["id", "name", "placeholders"],
        masters: [
          {
            id: "2147483648#2908289500",
            name: "Corporate",
            theme: null,
            themeUnread: expect.any(String),
            layouts: [
              [
                "2147483650#3166823547",
                "Title and two texts",
                "title, body×2, pic",
              ],
              ["2147483651#1802775101", "Chapter", "ctrTitle"],
            ],
          },
        ],
      }),
    });
  });

  it("keeps a master of 97 layouts under 8000 characters", async () => {
    installFakePowerPoint(bigMaster(97));
    const result = await register().read!.executor({ layoutIds: null });
    const masters = (
      result as { result: { masters: { layouts: unknown[] }[] } }
    ).result.masters;
    expect(masters[0].layouts).toHaveLength(97);
    expect(JSON.stringify(result).length).toBeLessThan(8000);
    expect(masters[0].layouts[6]).toEqual([
      "2147483655#3166776033",
      "Content layout variant 07",
      "title, body×8, pic×4",
    ]);
  });

  it("gives each placeholder's key, name, type and box and the layout's frame", async () => {
    installFakePowerPoint(deck());
    const result = await register().read!.executor({
      layoutIds: ["2147483650#3166823547", "nope#1"],
    });
    expect(result).toEqual({
      ok: true,
      result: {
        slideSizePt: { width: 960, height: 540 },
        frames: expect.stringContaining("Inches."),
        layouts: [
          {
            id: "2147483650#3166823547",
            name: "Title and two texts",
            master: { id: "2147483648#2908289500", name: "Corporate" },
            placeholders: [
              expect.objectContaining({
                key: "pic:1",
                name: "Picture Placeholder 6",
                type: "Picture",
              }),
              {
                key: "title",
                name: "Title 1",
                type: "Title",
                boxPt: { left: 40, top: 30, width: 880, height: 60 },
              },
              expect.objectContaining({
                key: "body:2",
                name: "Text Placeholder 2",
                boxPt: { left: 40, top: 120, width: 420, height: 360 },
              }),
              expect.objectContaining({
                key: "body:1",
                name: "Text Placeholder 3",
                type: "Body",
              }),
              expect.objectContaining({ key: "num:1", type: "SlideNumber" }),
              expect.objectContaining({ key: "ftr:1", type: "Footer" }),
            ],
            frame: {
              slide: { w: 13.333, h: 7.5 },
              title: { x: 0.556, y: 0.417, w: 12.222, h: 0.833 },
              content: { x: 0.556, y: 1.667, w: 12.222, h: 5 },
              keepOut: [
                { x: 1.278, y: 6.833, w: 5.389, h: 0.306, kind: "footer" },
                { x: 0.75, y: 6.833, w: 0.167, h: 0.306, kind: "slideNumber" },
                { x: 10.972, y: 6.694, w: 1.722, h: 0.583, kind: "picture" },
              ],
            },
          },
        ],
        notes: [expect.stringContaining("The presentation file was not read")],
        notFound: ["nope#1"],
        hint: expect.any(String),
      },
    });
  });

  it("refuses more than 8 layouts per call", async () => {
    const host = installFakePowerPoint(deck());
    const result = await register().read!.executor({
      layoutIds: Array.from({ length: 9 }, (_, i) => `${i}#`),
    });
    expect(result).toMatchObject({
      ok: false,
      validationErrors: [{ path: "/layoutIds" }],
    });
    expect(host.runs).toBe(0);
  });

  it("counts placeholders without types below PowerPointApi 1.8", async () => {
    installFakePowerPoint(deck());
    const result = await register({ version: "1.5" }).read!.executor({});
    expect(result).toMatchObject({
      ok: true,
      result: {
        placeholderTypes: expect.stringContaining("counts only"),
        masters: [
          {
            layouts: [
              ["2147483650#3166823547", "Title and two texts", "placeholder×6"],
              ["2147483651#1802775101", "Chapter", "placeholder×3"],
            ],
          },
        ],
      },
    });
  });

  const CORPORATE_THEME = themeXml({
    name: "Corporate 2026",
    colors: [
      "1F2A44",
      "E7E6E6",
      "4097db",
      "072D78",
      "494A48",
      "919390",
      "C80A46",
      "F6F6F6",
      "0563C1",
      "954F72",
    ],
    major: "Georgia",
    minor: "Segoe UI",
    custom: { Pink: "C80A46" },
  });

  it("gives each master's theme colours and fonts from the presentation file", async () => {
    const host = installFakePowerPoint(
      deck({
        file: {
          bytes: buildPptx([], {
            masters: [{ sldMasterId: 2147483648, theme: CORPORATE_THEME }],
          }),
        },
      }),
    );
    const { read } = register({ fileApi: true });
    const result = await read!.executor({ layoutIds: null });
    const [master] = (
      result as { result: { masters: Record<string, unknown>[] } }
    ).result.masters;
    expect(master.theme).toEqual({
      name: "Corporate 2026",
      colors: {
        dk1: "#000000",
        lt1: "#FFFFFF",
        dk2: "#1F2A44",
        lt2: "#E7E6E6",
        accent1: "#4097DB",
        accent2: "#072D78",
        accent3: "#494A48",
        accent4: "#919390",
        accent5: "#C80A46",
        accent6: "#F6F6F6",
        hlink: "#0563C1",
        folHlink: "#954F72",
      },
      fonts: { major: "Georgia", minor: "Segoe UI" },
      customColors: { Pink: "#C80A46" },
    });
    expect(JSON.stringify(master.theme).length).toBeLessThan(400);
    expect(host.openFiles).toBe(0);

    await read!.executor({ layoutIds: ["2147483651#1802775101"] });
    expect(host.fileOpens).toBe(2);
    expect(host.openFiles).toBe(0);
  });

  it("lists the layouts with theme null and the reason where the file cannot be read", async () => {
    installFakePowerPoint(deck());
    const noFileApi = await register().read!.executor({ layoutIds: null });
    expect(noFileApi).toMatchObject({
      ok: true,
      result: {
        layoutCount: 2,
        masters: [
          {
            theme: null,
            themeUnread:
              "this PowerPoint does not hand over the presentation file",
          },
        ],
      },
    });

    mocks.registered.length = 0;
    const refused = await register({ fileApi: true }).read!.executor({
      layoutIds: null,
    });
    expect(refused).toMatchObject({
      ok: true,
      result: {
        layoutCount: 2,
        masters: [
          {
            theme: null,
            themeUnread: expect.stringContaining(
              "refused to hand over the presentation file",
            ),
          },
        ],
      },
    });
  });

  it("says per master why its theme is missing from the file", async () => {
    installFakePowerPoint(
      deck({
        masters: [
          { id: "2147483648#2908289500", name: "Corporate", layouts: [] },
          { id: "2147483700#11", name: "Added later", layouts: [] },
        ],
        file: {
          bytes: buildPptx([], { masters: [{ sldMasterId: 2147483648 }] }),
        },
      }),
    );
    const result = await register({ fileApi: true }).read!.executor({
      layoutIds: null,
    });
    expect(result).toMatchObject({
      ok: true,
      result: {
        masters: [
          {
            theme: null,
            themeUnread: "the master names no theme in the file",
          },
          {
            theme: null,
            themeUnread: expect.stringContaining(
              "not in the presentation file",
            ),
          },
        ],
      },
    });
  });
});

describe("powerpoint_add_slide (spike)", () => {
  it("adds a slide from the layout after the given slide and fills placeholders by name", async () => {
    const host = installFakePowerPoint(deck());
    const result = await register().add!.executor(
      {
        layoutId: "2147483650#3166823547",
        afterSlideId: "256#",
        fill: [
          { placeholder: "Title 1", text: ["Agenda"] },
          { placeholder: "Text Placeholder 2", text: ["Markets", "Products"] },
          { placeholder: "Subtitle 9", text: ["nowhere"] },
          { placeholder: "Picture Placeholder 6", text: ["no text here"] },
        ],
      },
      context(),
    );

    expect(host.adds).toEqual([
      {
        layoutId: "2147483650#3166823547",
        slideMasterId: "2147483648#2908289500",
      },
    ]);
    expect(host.moves).toEqual([{ slideId: "400#", index: 1 }]);
    expect(host.textWrites.map(({ text }) => text)).toEqual([
      "Agenda",
      "Markets\nProducts",
    ]);
    expect(result).toEqual({
      ok: true,
      result: {
        slide: {
          id: "400#",
          position: 2,
          layout: "Title and two texts",
          master: "Corporate",
        },
        slideCount: 4,
        moved: true,
        filled: [
          {
            placeholder: "Title 1",
            key: "title",
            type: "Title",
            paragraphs: 1,
          },
          {
            placeholder: "Text Placeholder 2",
            key: "body:2",
            type: "Body",
            paragraphs: 2,
          },
        ],
        notFound: ["Subtitle 9"],
        notFilled: [
          {
            placeholder: "Picture Placeholder 6",
            reason: "a Picture placeholder takes no text",
          },
        ],
        emptyPlaceholders: [
          { key: "body:1", name: "Text Placeholder 3", type: "Body" },
          { key: "pic:1", name: "Picture Placeholder 6", type: "Picture" },
        ],
        collisions: [],
        hint: expect.any(String),
        elapsedMs: {
          add: expect.any(Number),
          fill: expect.any(Number),
          total: expect.any(Number),
        },
      },
    });
  });

  it("appends at the end without afterSlideId and moves nothing", async () => {
    const host = installFakePowerPoint(deck());
    const result = await register().add!.executor(
      { layoutId: "2147483651#1802775101", afterSlideId: null, fill: [] },
      context(),
    );
    expect(host.moves).toEqual([]);
    expect(result).toMatchObject({
      ok: true,
      result: {
        slide: { id: "400#", position: 4, layout: "Chapter" },
        moved: false,
        emptyPlaceholders: [{ name: "Title 1", type: "CenterTitle" }],
      },
    });
  });

  it("finds a layout name on a slide whose placeholders are named differently", async () => {
    const host = installFakePowerPoint(deck({ renamesPlaceholders: true }));
    const result = await register().add!.executor(
      {
        layoutId: "2147483650#3166823547",
        afterSlideId: "258#",
        fill: [{ placeholder: "Text Placeholder 2", text: ["Right column"] }],
      },
      context(),
    );
    const [write] = host.textWrites;
    expect(result).toMatchObject({
      ok: true,
      result: {
        filled: [
          {
            placeholder: "Text Placeholder 2",
            key: "body:2",
            type: "Body",
            shapeName: "Placeholder 3",
          },
        ],
        notFound: [],
      },
    });
    expect(write.text).toBe("Right column");
  });

  it("names a refused write and fills the rest", async () => {
    const layout: FakeLayout = {
      id: "2147483652#1",
      name: "Quote",
      shapes: [
        placeholder("Title", "Title 1", { writeFails: true }),
        placeholder("Body", "Quote"),
      ],
    };
    installFakePowerPoint(
      deck({
        masters: [
          { id: "2147483648#2908289500", name: "Corporate", layouts: [layout] },
        ],
      }),
    );
    const result = await register().add!.executor(
      {
        layoutId: "2147483652#1",
        afterSlideId: null,
        fill: [
          { placeholder: "Title 1", text: ["Said"] },
          { placeholder: "Quote", text: ["Less is more."] },
        ],
      },
      context(),
    );
    expect(result).toMatchObject({
      ok: true,
      result: {
        filled: [{ placeholder: "Quote" }],
        notFilled: [
          {
            placeholder: "Title 1",
            reason: "code: GeneralException; message: text write refused",
          },
        ],
        emptyPlaceholders: [{ name: "Title 1", type: "Title" }],
      },
    });
  });

  it("refuses an unknown layout or slide without adding", async () => {
    const host = installFakePowerPoint(deck());
    const { add } = register();
    await expect(
      add!.executor(
        { layoutId: "nope#1", afterSlideId: null, fill: [] },
        context(),
      ),
    ).resolves.toMatchObject({
      ok: false,
      validationErrors: [{ path: "/layoutId" }],
    });
    await expect(
      add!.executor(
        { layoutId: "2147483651#1802775101", afterSlideId: "999#", fill: [] },
        context(),
      ),
    ).resolves.toMatchObject({
      ok: false,
      validationErrors: [{ path: "/afterSlideId" }],
    });
    expect(host.adds).toEqual([]);
  });

  it("answers a replayed call with its first result and adds once", async () => {
    const host = installFakePowerPoint(deck());
    const { executor } = register().add!;
    const call = context();
    const input = {
      layoutId: "2147483651#1802775101",
      afterSlideId: null,
      fill: [],
    };
    const first = await executor(input, call);
    await expect(executor(input, call)).resolves.toBe(first);
    expect(host.adds).toHaveLength(1);
  });

  it("is registered only with layout support, listed with the reads, and answers inclusion off", async () => {
    expect(register({ layouts: false })).toEqual({
      read: undefined,
      add: undefined,
    });
    let listed = false;
    const { read, add } = register({ listed: () => listed });
    expect([read!.isAvailable(), add!.isAvailable()]).toEqual([false, false]);
    listed = true;
    expect([read!.isAvailable(), add!.isAvailable()]).toEqual([true, true]);

    mocks.registered.length = 0;
    const host = installFakePowerPoint(deck());
    await expect(
      register({ included: false }).add!.executor(
        { layoutId: "2147483651#1802775101", afterSlideId: null, fill: [] },
        context(),
      ),
    ).resolves.toEqual({ ok: false, error: "Presentation inclusion is off." });
    expect(host.runs).toBe(0);
  });
});

type Detail = {
  result: {
    layouts: {
      placeholders: { key: string; name: string }[];
      frame: { keepOut: { kind: string }[] } & Record<string, unknown>;
    }[];
    notes?: string[];
  };
};

const CONTENT_FRAME = {
  slide: { w: 13.333, h: 7.5 },
  title: { x: 0.75, y: 0.667, w: 11.806, h: 0.361 },
  content: { x: 0.75, y: 1.944, w: 11.806, h: 4.528 },
  keepOut: [
    { x: 0.75, y: 6.833, w: 0.167, h: 0.306, kind: "slideNumber" },
    { x: 1.278, y: 6.833, w: 5.389, h: 0.306, kind: "footer" },
    { x: 10.972, y: 6.694, w: 1.722, h: 0.583, kind: "picture" },
    { x: 1, y: 6.972, w: 0.194, h: 0.014, kind: "line" },
  ],
};

describe("layout frames and placeholder keys (spike)", () => {
  it("frames a layout in inches: title, content, footer placeholders and the master's logo and rule", async () => {
    installFakePowerPoint(corporateDeck());
    const result = await register({ fileApi: true }).read!.executor({
      layoutIds: [CONTENT_LAYOUT_ID],
    });
    const [layout] = (result as Detail).result.layouts;
    expect(layout.frame).toEqual(CONTENT_FRAME);
    expect(layout.placeholders.map(({ key }) => key)).toEqual([
      "title",
      "idx:13",
      "idx:1",
      "idx:15",
      "idx:16",
    ]);
    expect((result as Detail).result.notes).toBeUndefined();
  });

  it("leaves out the master's graphics where the layout hides them, and frames the area under the title where every field is small", async () => {
    installFakePowerPoint(corporateDeck());
    const result = await register({ fileApi: true }).read!.executor({
      layoutIds: [AGENDA_LAYOUT_ID],
    });
    const [layout] = (result as Detail).result.layouts;
    expect(layout.frame).toEqual({
      slide: { w: 13.333, h: 7.5 },
      title: { x: 0.75, y: 0.667, w: 5.792, h: 0.556 },
      content: { x: 0.75, y: 1.222, w: 11.833, h: 5.472 },
      keepOut: [
        { x: 1.278, y: 6.833, w: 4.528, h: 0.306, kind: "footer" },
        { x: 10.972, y: 6.694, w: 1.722, h: 0.583, kind: "picture" },
      ],
    });
    expect(layout.placeholders.map(({ key }) => key)).toEqual([
      "title",
      "idx:25",
      "idx:24",
      "idx:27",
      "idx:26",
      "idx:10",
    ]);
  });

  it("frames a layout from the file alone where the host cannot read shapes", async () => {
    installFakePowerPoint(corporateDeck());
    const result = await register({
      fileApi: true,
      layoutVersion: "1.3",
    }).read!.executor({ layoutIds: [CONTENT_LAYOUT_ID] });
    expect((result as Detail).result.layouts[0].frame).toEqual(CONTENT_FRAME);
  });

  it("takes the master's position from the file where the host gives an inherited placeholder no box", async () => {
    const deck = corporateDeck();
    Object.assign(deck.masters![0].layouts[0].shapes[0], {
      left: 0,
      top: 0,
      width: 0,
      height: 0,
    });
    installFakePowerPoint(deck);
    const result = await register({ fileApi: true }).read!.executor({
      layoutIds: [CONTENT_LAYOUT_ID],
    });
    expect((result as Detail).result.layouts[0].frame).toEqual(CONTENT_FRAME);
  });

  it("keys placeholders by type and rank without the file, and says the master's graphics count everywhere", async () => {
    installFakePowerPoint(corporateDeck({}, { file: false }));
    const result = await register({ fileApi: true }).read!.executor({
      layoutIds: [AGENDA_LAYOUT_ID],
    });
    const { layouts, notes } = (result as Detail).result;
    expect(layouts[0].placeholders.map(({ key }) => key)).toEqual([
      "title",
      "body:2",
      "body:1",
      "body:4",
      "body:3",
      "ftr:1",
    ]);
    expect(layouts[0].frame.keepOut.map(({ kind }) => kind)).toEqual([
      "footer",
      "group",
      "line",
      "shape",
    ]);
    expect(notes).toEqual([
      expect.stringMatching(
        /^The presentation file was not read \(.*\): placeholder keys go by type and rank, and the master's graphics count even on layouts that hide them\.$/,
      ),
    ]);
  });

  it("fills by key, also placeholders that share one name, from the analysis read_layouts left", async () => {
    const host = installFakePowerPoint(
      corporateDeck({ renamesPlaceholders: true }),
    );
    const { read, add } = register({ fileApi: true });
    await read!.executor({ layoutIds: [AGENDA_LAYOUT_ID] });
    const result = await add!.executor(
      {
        layoutId: AGENDA_LAYOUT_ID,
        afterSlideId: null,
        fill: [
          { placeholder: "title", text: ["Agenda"] },
          { placeholder: "idx:26", text: ["Markets"] },
          { placeholder: "idx:25", text: ["01"] },
          { placeholder: "idx:10", text: ["Board, 2026"] },
        ],
      },
      context(),
    );
    expect(host.fileOpens).toBe(1);
    expect(host.textWrites).toEqual([
      { shapeId: "9000", text: "Agenda" },
      { shapeId: "9003", text: "Markets" },
      { shapeId: "9002", text: "01" },
    ]);
    expect(result).toMatchObject({
      ok: true,
      result: {
        filled: [
          { placeholder: "title", type: "Title", paragraphs: 1 },
          { placeholder: "idx:26", type: "Body", paragraphs: 1 },
          { placeholder: "idx:25", type: "Body", paragraphs: 1 },
        ],
        notFound: [],
        notFilled: [
          {
            placeholder: "idx:10",
            reason: "the new slide has no placeholder for this key",
          },
        ],
        emptyPlaceholders: [
          { key: "idx:24", name: "Placeholder 2", type: "Body" },
          { key: "idx:27", name: "Placeholder 5", type: "Body" },
        ],
        collisions: [],
      },
    });
  });

  it("fills placeholders that share one name in turn", async () => {
    const host = installFakePowerPoint(corporateDeck());
    await register({ fileApi: true }).add!.executor(
      {
        layoutId: AGENDA_LAYOUT_ID,
        afterSlideId: null,
        fill: [
          { placeholder: "Textplatzhalter 7", text: ["Markets"] },
          { placeholder: "Textplatzhalter 7", text: ["01"] },
        ],
      },
      context(),
    );
    expect(host.textWrites).toEqual([
      { shapeId: "9001", text: "Markets" },
      { shapeId: "9002", text: "01" },
    ]);
  });

  it("reports the new slide's shapes in the layout's keep-out zones", async () => {
    installFakePowerPoint(corporateDeck());
    const result = await register({ fileApi: true }).add!.executor(
      { layoutId: WIDE_LAYOUT_ID, afterSlideId: "256#", fill: [] },
      context(),
    );
    expect(result).toMatchObject({
      ok: true,
      result: {
        slide: { position: 2, layout: "Wide text" },
        collisions: [
          { shape: "Body", kind: "picture", areaPt2: 3472 },
          { shape: "Body", kind: "line", areaPt2: 14 },
        ],
      },
    });
  });
});
