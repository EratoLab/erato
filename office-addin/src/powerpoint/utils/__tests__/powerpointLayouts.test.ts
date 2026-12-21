import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";

import {
  AGENDA_LAYOUT_ID,
  aurelisDeck,
  aurelisFile,
  CONTENT_LAYOUT_ID,
  MASTER_ID,
  WIDE_LAYOUT_ID,
} from "../../../test/mocks/powerpoint/aurelisMaster";
import {
  installFakePowerPoint,
  removeFakePowerPoint,
  requirementsUpTo,
} from "../../../test/mocks/powerpoint/fakePowerPoint";
import { setPowerPointLimits } from "../../../test/mocks/powerpoint/limits";
import {
  buildPptx,
  sp,
  themeXml,
} from "../../../test/mocks/powerpoint/pptxFixture";
import { bytesSource, openOfficeZip } from "../../../utils/officeZipReader";
import { writeOfficeZip } from "../../../utils/officeZipWriter";
import {
  POWERPOINT_READ_LAYOUTS_TOOL,
  registerPowerPointClientTools,
} from "../powerpointClientTools";
import { POWERPOINT_FILE_LIMITS } from "../powerpointFile";
import {
  fillKeys,
  forgetLayoutAnalysesForTests,
  layoutAnalysesForRequest,
} from "../powerpointLayouts";
import { powerpointReadSupport } from "../powerpointReadSupport";
import { POWERPOINT_READ_MAX_BYTES } from "../powerpointReads";
import { jsonBytes } from "../powerpointShapeRead";

import type {
  FakeDeck,
  FakeLayout,
  FakeShape,
} from "../../../test/mocks/powerpoint/fakePowerPoint";
import type { ClientToolExecutor } from "@erato/frontend/library";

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
  forgetLayoutAnalysesForTests();
  mocks.registered.length = 0;
  removeFakePowerPoint();
  vi.restoreAllMocks();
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
    left: 130,
    top: 506,
    width: 300,
    height: 18,
  }),
  placeholder("SlideNumber", "Slide Number Placeholder 5", {
    left: 60,
    top: 506,
    width: 40,
    height: 18,
  }),
];

const TWO_TEXTS_ID = "2147483650#1100220033";
const CHAPTER_ID = "2147483651#2200330044";
const TWO_TEXTS: FakeLayout = {
  id: TWO_TEXTS_ID,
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
      left: 836,
      top: 498,
      width: 92,
      height: 30,
    },
    ...footers(),
  ],
};
const CHAPTER: FakeLayout = {
  id: CHAPTER_ID,
  name: "Chapter",
  shapes: [placeholder("CenterTitle", "Title 1"), ...footers()],
};

const deck = (overrides: Partial<FakeDeck> = {}): FakeDeck => ({
  slides: ["256#", "257#", "258#"].map((id) => ({ id, shapes: [] })),
  masters: [{ id: MASTER_ID, name: "Aurelis", layouts: [TWO_TEXTS, CHAPTER] }],
  ...overrides,
});

/** Placeholder mixes in the spread of a large corporate master: 7 to 8 per layout on average. */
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
    id: `${2147483649 + i}#${1500000000 - i * 7919}`,
    name: `Content layout variant ${String(i + 1).padStart(2, "0")}`,
    shapes: [
      ...MIXES[i % MIXES.length].map((role, k) =>
        placeholder(role, `${role} Placeholder ${k + 1}`),
      ),
      ...footers(),
    ],
  }));
  return deck({ masters: [{ id: MASTER_ID, name: "Aurelis", layouts }] });
}

function register({
  version = "1.10",
  included = true,
  listed = () => true,
  fileApi = false,
}: {
  version?: string;
  included?: boolean;
  listed?: () => boolean;
  fileApi?: boolean;
} = {}) {
  registerPowerPointClientTools({
    support: powerpointReadSupport(requirementsUpTo(version), { fileApi }),
    readEnabled: () => included,
    listed,
  });
  return mocks.registered.find(
    (entry) => entry.name === POWERPOINT_READ_LAYOUTS_TOOL,
  );
}

describe("powerpoint_read_layouts", () => {
  it("lists masters and layouts compactly, footers left out of the summary", async () => {
    installFakePowerPoint(deck());
    const result = await register()!.executor({ layoutIds: null });
    expect(result).toEqual({
      ok: true,
      result: expect.objectContaining({
        layoutCount: 2,
        layoutFields: ["id", "name", "placeholders", "role"],
        masters: [
          {
            id: MASTER_ID,
            name: "Aurelis",
            theme: null,
            themeUnread: expect.any(String),
            layouts: [
              [TWO_TEXTS_ID, "Title and two texts", "title, body×2, pic", null],
              [CHAPTER_ID, "Chapter", "ctrTitle", null],
            ],
          },
        ],
      }),
    });
  });

  it("keeps a master of 100 layouts under 8800 characters", async () => {
    installFakePowerPoint(bigMaster(100));
    const result = await register()!.executor({ layoutIds: null });
    const masters = (
      result as { result: { masters: { layouts: unknown[] }[] } }
    ).result.masters;
    expect(masters[0].layouts).toHaveLength(100);
    expect(JSON.stringify(result).length).toBeLessThan(8800);
    expect(masters[0].layouts[6]).toEqual([
      "2147483655#1499952486",
      "Content layout variant 07",
      "title, body×8, pic×4",
      null,
    ]);
  });

  it("gives each placeholder's key, name, type and box and the layout's frame", async () => {
    installFakePowerPoint(deck());
    const result = await register()!.executor({
      layoutIds: [TWO_TEXTS_ID, "nope#1"],
    });
    expect(result).toEqual({
      ok: true,
      result: {
        slideSizePt: { width: 960, height: 540 },
        frames: expect.stringContaining("Inches."),
        layouts: [
          {
            id: TWO_TEXTS_ID,
            name: "Title and two texts",
            master: { id: MASTER_ID, name: "Aurelis" },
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
              subtitle: null,
              content: { x: 0.556, y: 1.667, w: 12.222, h: 5 },
              keepOut: [
                { x: 1.806, y: 7.028, w: 4.167, h: 0.25, kind: "footer" },
                { x: 0.833, y: 7.028, w: 0.556, h: 0.25, kind: "slideNumber" },
                { x: 11.611, y: 6.917, w: 1.278, h: 0.417, kind: "picture" },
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
    const result = await register()!.executor({
      layoutIds: Array.from({ length: 9 }, (_, i) => `${i}#`),
    });
    expect(result).toMatchObject({
      ok: false,
      error: "At most 8 layoutIds per call; ask for the rest in another call.",
      validationErrors: [{ path: "/layoutIds" }],
    });
    expect(host.runs).toBe(0);
  });

  it("takes as many layouts per call as the deployment sets, and the list says how many", async () => {
    onTestFinished(setPowerPointLimits({ layouts_per_read: 12 }));
    installFakePowerPoint(deck());
    const read = register()!;
    const list = (await read.executor({ layoutIds: null })) as {
      result: { next: string };
    };
    expect(list.result.next).toContain("call again with up to 12 layoutIds");
    expect(
      await read.executor({
        layoutIds: Array.from({ length: 13 }, (_, i) => `${i}#`),
      }),
    ).toMatchObject({
      ok: false,
      error: "At most 12 layoutIds per call; ask for the rest in another call.",
    });
    expect(
      await read.executor({
        layoutIds: [
          TWO_TEXTS_ID,
          ...Array.from({ length: 11 }, (_, i) => `${i}#`),
        ],
      }),
    ).toMatchObject({ ok: true });
  });

  it("counts placeholders without types on the basic tier", async () => {
    installFakePowerPoint(deck());
    const result = await register({ version: "1.5" })!.executor({});
    expect(result).toMatchObject({
      ok: true,
      result: {
        placeholderTypes: expect.stringContaining("counts only"),
        masters: [
          {
            layouts: [
              [TWO_TEXTS_ID, "Title and two texts", "placeholder×6", null],
              [CHAPTER_ID, "Chapter", "placeholder×3", null],
            ],
          },
        ],
      },
    });
  });

  const AURELIS_SPEC = {
    name: "Aurelis 2026",
    colors: [
      "1B3A4B",
      "EEF1F3",
      "2e7d6b",
      "D98E04",
      "5B6C8F",
      "A3B18A",
      "B5446E",
      "F2F2F2",
      "1F6FB2",
      "7A4E9C",
    ],
    major: "Georgia",
    minor: "Segoe UI",
    custom: {
      "Signal coral": "E4572E",
      "A custom colour name longer than forty characters": "0A0A0A",
    },
  };
  const AURELIS_THEME = themeXml(AURELIS_SPEC);

  it("gives each master's theme colours and fonts from the presentation file", async () => {
    const host = installFakePowerPoint(
      deck({
        file: {
          bytes: buildPptx([], {
            masters: [
              {
                sldMasterId: Number(MASTER_ID.split("#")[0]),
                theme: AURELIS_THEME,
              },
            ],
          }),
        },
      }),
    );
    const read = register({ fileApi: true })!;
    const result = await read.executor({ layoutIds: null });
    const [master] = (
      result as { result: { masters: Record<string, unknown>[] } }
    ).result.masters;
    expect(master.theme).toEqual({
      name: "Aurelis 2026",
      colors: {
        dk1: "#000000",
        lt1: "#FFFFFF",
        dk2: "#1B3A4B",
        lt2: "#EEF1F3",
        accent1: "#2E7D6B",
        accent2: "#D98E04",
        accent3: "#5B6C8F",
        accent4: "#A3B18A",
        accent5: "#B5446E",
        accent6: "#F2F2F2",
        hlink: "#1F6FB2",
        folHlink: "#7A4E9C",
      },
      fonts: { major: "Georgia", minor: "Segoe UI" },
      custom: {
        "Signal coral": "#E4572E",
        "A custom colour name longer than forty c": "#0A0A0A",
      },
    });
    expect(JSON.stringify(master.theme).length).toBeLessThan(450);
    expect(host.openFiles).toBe(0);

    await read.executor({ layoutIds: [CHAPTER_ID] });
    expect(host.fileOpens).toBe(2);
    expect(host.openFiles).toBe(0);
  });

  it("lists the layouts with theme null and the reason where the file cannot be read", async () => {
    installFakePowerPoint(deck());
    const noFileApi = await register()!.executor({ layoutIds: null });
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
    const refused = await register({ fileApi: true })!.executor({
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
          { id: MASTER_ID, name: "Aurelis", layouts: [] },
          { id: "2147483700#11", name: "Added later", layouts: [] },
        ],
        file: {
          bytes: buildPptx([], {
            masters: [{ sldMasterId: Number(MASTER_ID.split("#")[0]) }],
          }),
        },
      }),
    );
    const result = await register({ fileApi: true })!.executor({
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

  it("pages a deck of many masters with full themes under the read cap, every layout once", async () => {
    const fullTheme = themeXml({
      name: "Imported theme",
      colors: Array<string>(10).fill("2E7D6B"),
      major: "Georgia",
      minor: "Segoe UI",
      custom: Object.fromEntries(
        Array.from({ length: 12 }, (_, i) => [
          `Imported custom colour ${i + 1}`.padEnd(40, "."),
          "E4572E",
        ]),
      ),
    });
    const masters = Array.from({ length: 30 }, (_, m) => ({
      id: `${2147483648 + m * 20}#${900000 + m}`,
      name: `Imported master ${m + 1}`,
      layouts: Array.from({ length: 11 }, (_, l) => ({
        id: `${2147483649 + m * 20 + l}#${700000 + m * 100 + l}`,
        name: `Layout ${l + 1} of imported master ${m + 1}`,
        shapes: [
          placeholder("Title", "Title 1"),
          placeholder("Body", "Text Placeholder 2"),
          ...footers(),
        ],
      })),
    }));
    installFakePowerPoint(
      deck({
        masters,
        file: {
          bytes: buildPptx([], {
            masters: masters.map(({ id }) => ({
              sldMasterId: Number(id.split("#")[0]),
              theme: fullTheme,
            })),
          }),
        },
      }),
    );
    const read = register({ fileApi: true })!;
    const seen: string[] = [];
    let pages = 0;
    for (let start: number | undefined = 0; start !== undefined; pages++) {
      const { result } = (await read.executor({
        layoutIds: null,
        startLayout: start,
      })) as {
        result: {
          layoutCount: number;
          masters: { theme: unknown; layouts: string[][] }[];
          nextStartLayout?: number;
        };
      };
      expect(jsonBytes(result)).toBeLessThanOrEqual(POWERPOINT_READ_MAX_BYTES);
      expect(result.layoutCount).toBe(330);
      for (const master of result.masters) {
        expect(master.layouts.length).toBeGreaterThan(0);
        expect(master.theme).toMatchObject({ name: "Imported theme" });
        seen.push(...master.layouts.map(([id]) => id));
      }
      start = result.nextStartLayout;
    }
    expect(pages).toBeGreaterThan(1);
    expect(seen).toEqual(
      masters.flatMap(({ layouts }) => layouts.map(({ id }) => id)),
    );
  });

  it("refuses a startLayout that is not an integer from 0", async () => {
    const host = installFakePowerPoint(deck());
    const result = await register()!.executor({ startLayout: -1 });
    expect(result).toMatchObject({
      ok: false,
      validationErrors: [{ path: "/startLayout" }],
    });
    expect(host.runs).toBe(0);
  });

  it("caps master, layout, placeholder and typeface names", async () => {
    const long = "N".repeat(30_000);
    const named = aurelisDeck({
      file: {
        bytes: buildPptx([], {
          masters: [
            {
              sldMasterId: Number(MASTER_ID.split("#")[0]),
              theme: themeXml({ ...AURELIS_SPEC, major: long, minor: long }),
            },
          ],
        }),
      },
    });
    const [master] = named.masters!;
    master.name = long;
    master.layouts[0].name = long;
    master.layouts[0].shapes[0].name = long;
    installFakePowerPoint(named);
    const read = register({ fileApi: true })!;
    const list = (await read.executor({ layoutIds: null })) as {
      result: {
        masters: {
          name: string;
          theme: { fonts: { major: string } };
          layouts: string[][];
        }[];
      };
    };
    expect(jsonBytes(list)).toBeLessThan(2000);
    const [listed] = list.result.masters;
    expect(listed.name).toHaveLength(61);
    expect(listed.layouts[0][1]).toHaveLength(61);
    expect(listed.theme.fonts.major).toHaveLength(60);

    const detailRead = (await read.executor({
      layoutIds: [CONTENT_LAYOUT_ID],
    })) as {
      result: {
        layouts: {
          name: string;
          master: { name: string };
          placeholders: { name: string }[];
        }[];
      };
    };
    expect(jsonBytes(detailRead)).toBeLessThan(4000);
    const [layout] = detailRead.result.layouts;
    expect(layout.name).toHaveLength(61);
    expect(layout.master.name).toHaveLength(61);
    expect(layout.placeholders.map(({ name }) => name.length)).toContain(61);
  });

  it("spends one file deadline from the call's arrival, the live read included", async () => {
    installFakePowerPoint(aurelisDeck());
    let now = Date.now();
    vi.spyOn(Date, "now").mockImplementation(() => now);
    const host = globalThis as unknown as {
      PowerPoint: { run: (batch: unknown) => Promise<unknown> };
    };
    const run = host.PowerPoint.run;
    host.PowerPoint.run = (batch) => {
      now += POWERPOINT_FILE_LIMITS.fileDeadlineMs;
      return run(batch);
    };
    const read = register({ fileApi: true })!;
    expect(await read.executor({ layoutIds: null })).toMatchObject({
      ok: true,
      result: {
        masters: [
          {
            theme: null,
            themeUnread:
              "PowerPoint did not hand over the presentation file in time",
          },
        ],
      },
    });
    const detailRead = (await read.executor({
      layoutIds: [CONTENT_LAYOUT_ID],
    })) as Detail;
    expect(detailRead.result.notes).toEqual([
      expect.stringContaining(
        "PowerPoint did not hand over the presentation file in time",
      ),
    ]);
  });

  it("is registered with the slide reads, listed with them, and answers inclusion off", async () => {
    expect(register({ version: "1.3" })).toBeUndefined();

    mocks.registered.length = 0;
    let listed = false;
    const read = register({ listed: () => listed })!;
    expect(read.isAvailable()).toBe(false);
    listed = true;
    expect(read.isAvailable()).toBe(true);

    mocks.registered.length = 0;
    const host = installFakePowerPoint(deck());
    await expect(
      register({ included: false })!.executor({ layoutIds: null }),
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

const detail = async (
  deckToRead: FakeDeck,
  layoutIds: string[],
  version = "1.10",
) => {
  installFakePowerPoint(deckToRead);
  const result = await register({ version, fileApi: true })!.executor({
    layoutIds,
  });
  return (result as Detail).result;
};

const CONTENT_FRAME = {
  slide: { w: 13.333, h: 7.5 },
  title: { x: 0.833, y: 0.417, w: 10.833, h: 0.611 },
  subtitle: { x: 0.833, y: 1.111, w: 8.333, h: 0.333, idx: 12 },
  content: { x: 0.833, y: 1.806, w: 11.667, h: 4.444 },
  keepOut: [
    { x: 0.833, y: 7.028, w: 0.556, h: 0.25, kind: "slideNumber", idx: 14 },
    { x: 1.806, y: 7.028, w: 4.167, h: 0.25, kind: "footer", idx: 15 },
    { x: 11.611, y: 6.917, w: 1.278, h: 0.417, kind: "picture" },
    { x: 0.833, y: 6.917, w: 0.667, h: 0.014, kind: "line" },
  ],
  layout: {
    name: "Title, subline and content",
    type: "cust",
    placeholders: [
      { type: "title", idx: 0 },
      { type: "body", idx: 12 },
      { type: "obj", idx: 1 },
      { type: "sldNum", idx: 14 },
      { type: "ftr", idx: 15 },
    ],
  },
};

/** The Aurelis file with its master's XML changed by `patch`. */
async function patchedMaster(patch: (xml: string) => string) {
  const source = await openOfficeZip(bytesSource(aurelisFile()));
  const part = "ppt/slideMasters/slideMaster1.xml";
  const files = [];
  for (const { name } of source.entries()) {
    const data = await source.read(name, 1e8);
    files.push({
      name,
      data:
        name === part
          ? new TextEncoder().encode(patch(new TextDecoder().decode(data)))
          : data,
    });
  }
  return writeOfficeZip(files);
}

describe("layout frames and placeholder keys", () => {
  it("names the fill keys by type and rank, without footers, and no title where the layout has none", () => {
    const of = (...types: (string | null)[]) =>
      fillKeys(types.map((type) => ({ type })));
    expect(of("Body", "Footer", "SlideNumber")).toEqual(["body:1"]);
    expect(of("Title", "Body", "Date", "Body", "Picture")).toEqual([
      "title",
      "body:1",
      "body:2",
      "pic:1",
    ]);
    expect(of("CenterTitle", "Subtitle")).toEqual(["title", "sub:1"]);
    expect(of(null, null)).toEqual(["placeholder:1", "placeholder:2"]);
  });

  it("gives the frame the layout's background and colour map, so the design tools pick inks that read on it", async () => {
    const bytes = await patchedMaster((xml) =>
      xml
        .replace(
          "<p:cSld>",
          '<p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="0E2841"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>',
        )
        .replace(
          "</p:cSld>",
          '</p:cSld><p:clrMap bg1="dk1" tx1="lt1" bg2="dk2" tx2="lt2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>',
        ),
    );
    const { layouts } = await detail(aurelisDeck({ file: { bytes } }), [
      CONTENT_LAYOUT_ID,
    ]);
    expect(layouts[0].frame).toEqual({
      ...CONTENT_FRAME,
      background: { fill: "#0E2841", dark: true },
      colorMap: expect.objectContaining({ bg1: "dk1", tx1: "lt1" }),
    });
  });

  it("gives each text placeholder its size and about what it holds there", async () => {
    const { layouts } = await detail(aurelisDeck(), [CONTENT_LAYOUT_ID]);
    const title = (
      layouts[0] as unknown as {
        placeholders: {
          key: string;
          textPt?: number;
          capacity?: { lines: number; chars: number };
        }[];
      }
    ).placeholders.find((placeholder) => placeholder.key === "title");
    expect(title?.textPt).toBe(18);
    expect(title?.capacity?.lines).toBeGreaterThanOrEqual(1);
    expect(title?.capacity?.chars).toBeGreaterThan(40);
    expect(title?.capacity).not.toHaveProperty("unknownFace");
  });

  it("names a face it has no measures for in the capacity, as a cautious estimate", async () => {
    const bytes = aurelisFile({
      txStyles:
        '<p:titleStyle><a:lvl1pPr><a:defRPr sz="3200"><a:latin typeface="Fictive Grotesk"/></a:defRPr></a:lvl1pPr></p:titleStyle>',
    });
    const { layouts } = await detail(aurelisDeck({ file: { bytes } }), [
      CONTENT_LAYOUT_ID,
    ]);
    const title = (
      layouts[0] as unknown as {
        placeholders: { key: string; capacity?: { unknownFace?: string } }[];
      }
    ).placeholders.find((placeholder) => placeholder.key === "title");
    expect(title?.capacity?.unknownFace).toBe("Fictive Grotesk");
  });

  it("puts the footer the deck's slides carry into the frame's footer zone, never the layout's own text", async () => {
    const footer = (sldId: number, text: string) => ({
      sldId,
      layout: Number(CONTENT_LAYOUT_ID.split("#")[0]),
      shapes: [
        sp(
          "2",
          text,
          { left: 130, top: 506, width: 300, height: 18 },
          {
            placeholder: "ftr",
          },
        ),
      ],
    });
    const deck = aurelisDeck({
      file: {
        bytes: aurelisFile({
          slides: [
            footer(256, "Fictive board · Q3"),
            footer(257, "Fictive board · Q3"),
            footer(258, "Draft"),
          ],
        }),
      },
    });
    const { layouts } = await detail(deck, [CONTENT_LAYOUT_ID]);
    expect(
      layouts[0].frame.keepOut.find((zone) => zone.kind === "footer"),
    ).toEqual({
      x: 1.806,
      y: 7.028,
      w: 4.167,
      h: 0.25,
      kind: "footer",
      idx: 15,
      text: "Fictive board · Q3",
    });
  });

  it("checks a change against the zones of the frame the same request handed out", async () => {
    installFakePowerPoint(aurelisDeck());
    const read = register({ fileApi: true })!;
    await read.executor(
      { layoutIds: [CONTENT_LAYOUT_ID] },
      { toolCallId: "t1", messageId: "m-zones", chatId: "c1" },
    );
    const cached = layoutAnalysesForRequest("m-zones").get(CONTENT_LAYOUT_ID);
    expect(cached?.frame?.keepOut.map((zone) => zone.kind)).toEqual(
      cached?.zones.map((zone) => zone.kind),
    );
    expect(cached?.zones.map((zone) => zone.kind)).toContain("picture");
  });

  it("frames a layout in inches: title, subtitle, content, footer placeholders and the master's logo and rule", async () => {
    const { layouts, notes } = await detail(aurelisDeck(), [CONTENT_LAYOUT_ID]);
    expect(layouts[0].frame).toEqual(CONTENT_FRAME);
    expect(layouts[0].placeholders.map(({ key }) => key)).toEqual([
      "title",
      "idx:12",
      "idx:1",
      "idx:14",
      "idx:15",
    ]);
    expect(notes).toBeUndefined();
  });

  it("gives idx and text only to the footers a new slide shows: the layout's <p:hf> decides, else the master's", async () => {
    const file = aurelisFile({
      master: 'sldNum="0" dt="0"',
      layouts: { [CONTENT_LAYOUT_ID]: { hf: 'ftr="0"' } },
    });
    const { layouts } = await detail(aurelisDeck({ file: { bytes: file } }), [
      CONTENT_LAYOUT_ID,
      AGENDA_LAYOUT_ID,
    ]);
    expect(layouts[0].frame.keepOut.slice(0, 2)).toEqual([
      { x: 0.833, y: 7.028, w: 0.556, h: 0.25, kind: "slideNumber", idx: 14 },
      { x: 1.806, y: 7.028, w: 4.167, h: 0.25, kind: "footer" },
    ]);
    expect(layouts[1].frame.keepOut[0]).toEqual({
      x: 1.806,
      y: 7.028,
      w: 3.611,
      h: 0.25,
      kind: "footer",
      idx: 10,
    });
  });

  it("gives no footer an idx where neither the layout nor the master has <p:hf>", async () => {
    const file = aurelisFile({ master: null });
    const { layouts } = await detail(aurelisDeck({ file: { bytes: file } }), [
      CONTENT_LAYOUT_ID,
    ]);
    expect(layouts[0].frame.keepOut.slice(0, 2)).toEqual([
      { x: 0.833, y: 7.028, w: 0.556, h: 0.25, kind: "slideNumber" },
      { x: 1.806, y: 7.028, w: 4.167, h: 0.25, kind: "footer" },
    ]);
  });

  it("leaves out a layout the design tools do not take, and says so", async () => {
    const file = aurelisFile({
      layouts: { [CONTENT_LAYOUT_ID]: { name: "x".repeat(256) } },
    });
    const { layouts, notes } = await detail(
      aurelisDeck({ file: { bytes: file } }),
      [CONTENT_LAYOUT_ID],
    );
    expect(layouts[0].frame).not.toHaveProperty("layout");
    expect(layouts[0].frame).toEqual({ ...CONTENT_FRAME, layout: undefined });
    expect(notes).toEqual([expect.stringContaining("A frame without layout")]);
  });

  it("gives a layout without a subline no subtitle", async () => {
    const { layouts } = await detail(aurelisDeck(), [WIDE_LAYOUT_ID]);
    expect(layouts[0].frame).toMatchObject({
      title: { x: 0.833, y: 0.417, w: 10.833, h: 0.611 },
      subtitle: null,
      content: { x: 0.833, y: 1.806, w: 12.083, h: 5.278 },
    });
  });

  it("leaves out the master's graphics where the layout hides them, and frames the area under the title where every field is small", async () => {
    const { layouts } = await detail(aurelisDeck(), [AGENDA_LAYOUT_ID]);
    expect(layouts[0].frame).toEqual({
      slide: { w: 13.333, h: 7.5 },
      title: { x: 0.833, y: 0.417, w: 5.556, h: 0.694 },
      subtitle: null,
      content: { x: 0.833, y: 1.111, w: 11.667, h: 5.806 },
      keepOut: [
        { x: 1.806, y: 7.028, w: 3.611, h: 0.25, kind: "footer", idx: 10 },
        { x: 11.611, y: 6.917, w: 1.278, h: 0.417, kind: "picture" },
      ],
      layout: {
        name: "Agenda",
        type: "cust",
        placeholders: [
          { type: "title", idx: 0 },
          { type: "body", idx: 20 },
          { type: "body", idx: 21 },
          { type: "body", idx: 22 },
          { type: "body", idx: 23 },
          { type: "ftr", idx: 10 },
        ],
      },
    });
    expect(layouts[0].placeholders.map(({ key }) => key)).toEqual([
      "title",
      "idx:21",
      "idx:20",
      "idx:23",
      "idx:22",
      "idx:10",
    ]);
  });

  it("frames a layout from the file alone where PowerPoint refuses its shapes", async () => {
    const refusing = aurelisDeck();
    refusing.masters![0].layouts[0].shapesRefused = true;
    const { layouts } = await detail(refusing, [CONTENT_LAYOUT_ID]);
    expect(layouts[0].frame).toEqual(CONTENT_FRAME);
  });

  it("takes the master's position from the file where the host gives an inherited placeholder no box", async () => {
    const unplaced = aurelisDeck();
    Object.assign(unplaced.masters![0].layouts[0].shapes[0], {
      left: 0,
      top: 0,
      width: 0,
      height: 0,
    });
    const { layouts } = await detail(unplaced, [CONTENT_LAYOUT_ID]);
    expect(layouts[0].frame).toEqual(CONTENT_FRAME);
  });

  it("keys placeholders by type and rank without the file, names no subtitle, and says the master's graphics count everywhere", async () => {
    const { layouts, notes } = await detail(aurelisDeck({}, { file: false }), [
      AGENDA_LAYOUT_ID,
      CONTENT_LAYOUT_ID,
    ]);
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
    expect(layouts[1].frame).toMatchObject({
      subtitle: null,
      content: CONTENT_FRAME.content,
    });
    expect(notes).toEqual([
      expect.stringMatching(
        /^The presentation file was not read \(.*\): placeholder keys go by type and rank, the frame names no subtitle, and the master's graphics count even on layouts that hide them\.$/,
      ),
    ]);
  });

  it("reads the file's placeholders and slide size on the basic tier", async () => {
    const { layouts } = await detail(aurelisDeck(), [CONTENT_LAYOUT_ID], "1.5");
    expect(layouts[0].frame).toEqual(CONTENT_FRAME);
  });

  type Page = {
    result: {
      layouts: {
        id: string;
        placeholders: { key: string }[];
        placeholdersLeftOut?: string;
      }[];
      nextLayoutIds?: string[];
    };
  };
  const withLayouts = (layouts: FakeLayout[]) =>
    deck({ masters: [{ id: MASTER_ID, name: "Aurelis", layouts }] });
  const fields = (count: number, perRow: number) =>
    Array.from({ length: count }, (_, i) =>
      placeholder("Body", `Agenda item ${i + 1}`, {
        left: 60 + (i % perRow) * 80,
        top: 90 + Math.floor(i / perRow) * 13,
        width: 70,
        height: 12,
      }),
    );
  const title = () =>
    placeholder("Title", "Title 1", {
      left: 60,
      top: 30,
      width: 780,
      height: 44,
    });

  it("fits the layouts asked for under the read cap and names the rest for the next call", async () => {
    const layouts = Array.from(
      { length: 8 },
      (_, n): FakeLayout => ({
        id: `${2147483700 + n}#${600000 + n}`,
        name: `Agenda ${n + 1}`,
        shapes: [title(), ...fields(30, 1), ...footers()],
      }),
    );
    const ids = layouts.map(({ id }) => id);
    installFakePowerPoint(withLayouts(layouts));
    const read = register()!;
    const first = (await read.executor({ layoutIds: ids })) as Page;
    expect(jsonBytes(first.result)).toBeLessThanOrEqual(
      POWERPOINT_READ_MAX_BYTES,
    );
    const taken = first.result.layouts.length;
    expect(taken).toBeGreaterThan(0);
    expect(first.result.nextLayoutIds).toEqual(ids.slice(taken));

    const rest = (await read.executor({
      layoutIds: first.result.nextLayoutIds,
    })) as Page;
    expect(rest.result.layouts.map(({ id }) => id)).toEqual(ids.slice(taken));
    expect(rest.result.nextLayoutIds).toBeUndefined();
  });

  it("leaves out a crowded layout's lower placeholders past its share of the page", async () => {
    const crowded: FakeLayout = {
      id: "2147483800#1",
      name: "Crowded",
      shapes: [title(), ...fields(250, 10)],
    };
    installFakePowerPoint(withLayouts([crowded]));
    const page = (await register()!.executor({
      layoutIds: [crowded.id],
    })) as Page;
    expect(jsonBytes(page.result)).toBeLessThanOrEqual(
      POWERPOINT_READ_MAX_BYTES,
    );
    const [layout] = page.result.layouts;
    expect(layout.placeholders[0].key).toBe("title");
    expect(layout.placeholdersLeftOut).toMatch(
      /^\d+ lower placeholders were left out/,
    );
  });

  it("gives no frame where a title or text placeholder has no box and the file was not read", async () => {
    const none = { left: 0, top: 0, width: 0, height: 0 };
    const unplaced: FakeLayout = {
      id: "2147483801#2",
      name: "Unplaced",
      shapes: [
        placeholder("Title", "Title 1", none),
        placeholder("Content", "Content Placeholder 2", none),
        ...footers(),
      ],
    };
    installFakePowerPoint(withLayouts([unplaced]));
    expect(
      await register()!.executor({ layoutIds: [unplaced.id] }),
    ).toMatchObject({
      ok: true,
      result: {
        layouts: [{ frame: null }],
        notes: expect.arrayContaining([
          expect.stringContaining(
            "No frame: PowerPoint gave a title or text placeholder no position",
          ),
        ]),
      },
    });
  });
});
