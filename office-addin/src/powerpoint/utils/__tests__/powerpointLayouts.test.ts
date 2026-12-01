import { afterEach, describe, expect, it, vi } from "vitest";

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
  placeholder("Footer", "Footer Placeholder 4"),
  placeholder("SlideNumber", "Slide Number Placeholder 5"),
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
    placeholder("Picture", "Picture Placeholder 6"),
    { id: String(++shapeCount), name: "Logo", type: "Image" },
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
  included = true,
  listed = () => true,
  layouts = true,
  fileApi = false,
}: {
  version?: string;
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
    ...(layouts ? { layouts: layoutSupport(check) } : {}),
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

  it("gives each placeholder's name, type and box for the asked layouts", async () => {
    installFakePowerPoint(deck());
    const result = await register().read!.executor({
      layoutIds: ["2147483650#3166823547", "nope#1"],
    });
    expect(result).toEqual({
      ok: true,
      result: {
        slideSizePt: { width: 960, height: 540 },
        layouts: [
          {
            id: "2147483650#3166823547",
            name: "Title and two texts",
            master: { id: "2147483648#2908289500", name: "Corporate" },
            placeholders: [
              expect.objectContaining({
                name: "Picture Placeholder 6",
                type: "Picture",
              }),
              expect.objectContaining({
                name: "Footer Placeholder 4",
                type: "Footer",
              }),
              expect.objectContaining({
                name: "Slide Number Placeholder 5",
                type: "SlideNumber",
              }),
              {
                name: "Title 1",
                type: "Title",
                id: expect.any(String),
                boxPt: { left: 40, top: 30, width: 880, height: 60 },
              },
              expect.objectContaining({
                name: "Text Placeholder 2",
                boxPt: { left: 40, top: 120, width: 420, height: 360 },
              }),
              expect.objectContaining({
                name: "Text Placeholder 3",
                type: "Body",
              }),
            ],
          },
        ],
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
    expect(host.fileOpens).toBe(1);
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
          { placeholder: "Title 1", type: "Title", paragraphs: 1 },
          { placeholder: "Text Placeholder 2", type: "Body", paragraphs: 2 },
        ],
        notFound: ["Subtitle 9"],
        notFilled: [
          {
            placeholder: "Picture Placeholder 6",
            reason: "a Picture placeholder takes no text",
          },
        ],
        emptyPlaceholders: [
          { name: "Text Placeholder 3", type: "Body" },
          { name: "Picture Placeholder 6", type: "Picture" },
        ],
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

  it("matches by type and order where the new slide's placeholders are named differently", async () => {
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
            type: "Body",
            matchedBy: "type and order",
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
