import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from "vitest";

import {
  installFakePowerPoint,
  removeFakePowerPoint,
  requirementsUpTo,
} from "../../../test/mocks/powerpoint/fakePowerPoint";
import { setPowerPointLimits } from "../../../test/mocks/powerpoint/limits";
import {
  DEFAULT_LAYOUTS,
  MASTER_1,
  MASTER_2,
  templateDeck,
} from "../../../test/mocks/powerpoint/templateDeck";
import { bytesSource, openOfficeZip } from "../../../utils/officeZipReader";
import {
  POWERPOINT_TEMPLATE_FILE_TOOL,
  registerPowerPointClientTools,
} from "../powerpointClientTools";
import { powerpointReadSupport } from "../powerpointReadSupport";
import {
  forgetTemplateCopiesForTests,
  TEMPLATE_FILE_NAME,
  templateCopiesOf,
  templateFileTool,
} from "../powerpointTemplateTool";

import type { FakeDeck } from "../../../test/mocks/powerpoint/fakePowerPoint";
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

const MASTER_1_ID = `${MASTER_1}#3301`;
const MASTER_2_ID = `${MASTER_2}#3302`;
const layoutId = (sldLayoutId: number) => `${sldLayoutId}#${sldLayoutId % 97}`;

async function fictiveDeck(
  overrides: Partial<FakeDeck> = {},
): Promise<FakeDeck> {
  return {
    masters: [
      {
        id: MASTER_1_ID,
        name: "Fictive Nordwind",
        layouts: DEFAULT_LAYOUTS.map((layout) => ({
          id: layoutId(layout.sldLayoutId),
          name: layout.name,
          shapes: [],
        })),
      },
      {
        id: MASTER_2_ID,
        name: "Fictive Aurora",
        layouts: [
          { id: layoutId(2147483661), name: "Aurora Title", shapes: [] },
          { id: layoutId(2147483662), name: "Aurora Content", shapes: [] },
        ],
      },
    ],
    slides: [1, 2, 3, 4].map((n) => ({
      id: `${255 + n}#${n}`,
      layout: "Title and Content",
      layoutId: layoutId(2147483650),
      masterId: MASTER_1_ID,
      shapes: [],
    })),
    file: { bytes: await templateDeck() },
    ...overrides,
  };
}

const support = (platform: "Mac" | "PC" = "Mac") =>
  powerpointReadSupport(requirementsUpTo("1.10"), {
    fileApi: true,
    platform,
  });

let call = 0;
const context = (chatId: string | null = "chat-1") => ({
  chatId,
  messageId: "message-1",
  toolCallId: `call-${++call}`,
});

const LIMITS = { maxBytes: 20 * 1024 * 1024 };

beforeEach(() => forgetTemplateCopiesForTests());
afterEach(() => {
  mocks.registered.length = 0;
  removeFakePowerPoint();
  vi.restoreAllMocks();
});

describe("powerpoint_template_file", () => {
  it("uploads the master the slides use under a neutral name and returns only its reference", async () => {
    installFakePowerPoint(await fictiveDeck());
    const upload = vi.fn().mockResolvedValue("file-7");
    const tool = templateFileTool({ support: support(), upload });

    const result = await tool({ masterId: null }, context(), LIMITS);

    expect(result).toEqual({
      ok: true,
      result: {
        fileReference: "erato-file://file-7",
        fileName: TEMPLATE_FILE_NAME,
        bytes: expect.any(Number),
        master: { id: MASTER_1_ID, name: "Fictive Nordwind" },
        layouts: 5,
        footer: {
          text: "Fictive board · Q3",
          from: "the footer most of the visible slides carry",
        },
      },
    });
    expect(result).not.toHaveProperty("fileUploadIds");
    const [file, chatId] = upload.mock.calls[0];
    expect(chatId).toBe("chat-1");
    expect((file as File).name).toBe("presentation-template.pptx");
    expect((file as File).type).toBe(
      "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    );
    const zip = await openOfficeZip(
      bytesSource(new Uint8Array(await (file as File).arrayBuffer())),
    );
    expect(zip.has("ppt/slideMasters/slideMaster1.xml")).toBe(true);
    expect(zip.has("ppt/slides/slide1.xml")).toBe(false);
    // The large picture is a plain fill in the copy only, and the result does not list it.
    const picture = zip
      .entries()
      .find((entry) => entry.name === "ppt/media/image2.jpeg");
    expect(picture?.size).toBeLessThan(600 * 1024);
  });

  it("reports a title slide's line as the deck's footer without declaring it", async () => {
    installFakePowerPoint(
      await fictiveDeck({
        file: {
          bytes: await templateDeck({
            footers: ["", ""],
            slideLayouts: [2147483649, 2147483650],
            subtitles: ["Fictive fleet review", null],
          }),
        },
      }),
    );
    const result = await templateFileTool({
      support: support(),
      upload: vi.fn().mockResolvedValue("file-7"),
    })({ masterId: null }, context(), LIMITS);
    expect(result).toMatchObject({
      ok: true,
      result: {
        footer: {
          text: "Fictive fleet review",
          from: expect.stringContaining(
            "render_deck takes the line of the call's own title slide",
          ),
          declared: false,
        },
      },
    });
  });

  it("maps each layout part of the copy to the open deck's layout", async () => {
    installFakePowerPoint(await fictiveDeck());
    const tool = templateFileTool({
      support: support(),
      upload: vi.fn().mockResolvedValue("file-7"),
    });
    await tool({ masterId: null }, context(), LIMITS);
    const [copy] = templateCopiesOf("chat-1");
    expect(copy.fileId).toBe("file-7");
    expect(
      [...copy.layouts].map(([part, layout]) => [part, layout.liveId]),
    ).toEqual(
      DEFAULT_LAYOUTS.map((layout, i) => [
        `ppt/slideLayouts/slideLayout${i + 1}.xml`,
        layoutId(layout.sldLayoutId),
      ]),
    );
    expect(templateCopiesOf("chat-2")).toEqual([]);
  });

  it("returns the same reference for an unchanged master without a second upload", async () => {
    installFakePowerPoint(await fictiveDeck());
    const upload = vi.fn().mockResolvedValue("file-7");
    const tool = templateFileTool({ support: support(), upload });
    const first = await tool({ masterId: null }, context(), LIMITS);
    const second = await tool({ masterId: null }, context(), LIMITS);
    expect(second).toEqual(first);
    expect(upload).toHaveBeenCalledTimes(1);
    // Another chat gets its own upload.
    await tool({ masterId: null }, context("chat-2"), LIMITS);
    expect(upload).toHaveBeenCalledTimes(2);
  });

  it("answers a replayed call with its first answer", async () => {
    installFakePowerPoint(await fictiveDeck());
    const upload = vi.fn().mockResolvedValue("file-7");
    const tool = templateFileTool({ support: support(), upload });
    const same = context();
    const first = await tool({ masterId: null }, same, LIMITS);
    expect(await tool({ masterId: null }, same, LIMITS)).toBe(first);
  });

  it("takes the master of the selected slide, or the one asked for", async () => {
    const deck = await fictiveDeck();
    deck.slides.push({
      id: "300#9",
      layout: "Aurora Content",
      layoutId: layoutId(2147483662),
      masterId: MASTER_2_ID,
      shapes: [],
    });
    deck.selectedSlideIds = ["300#9"];
    installFakePowerPoint(deck);
    const tool = templateFileTool({
      support: support(),
      upload: vi.fn().mockResolvedValue("file-8"),
    });
    const selected = await tool({ masterId: null }, context(), LIMITS);
    expect(selected).toMatchObject({
      ok: true,
      result: { master: { id: MASTER_2_ID }, layouts: 2 },
    });
    const asked = await tool({ masterId: MASTER_1_ID }, context(), LIMITS);
    expect(asked).toMatchObject({
      ok: true,
      result: { master: { id: MASTER_1_ID }, layouts: 5 },
    });
  });

  it("refuses a master id the deck does not have and fields it does not know", async () => {
    installFakePowerPoint(await fictiveDeck());
    const tool = templateFileTool({ support: support(), upload: vi.fn() });
    expect(await tool({ masterId: "9#9" }, context(), LIMITS)).toMatchObject({
      ok: false,
      validationErrors: [{ path: "/masterId" }],
    });
    expect(
      await tool({ masterId: null, name: "x" }, context(), LIMITS),
    ).toMatchObject({ ok: false, validationErrors: [{ path: "/name" }] });
  });

  it("refuses a saved file older than the open deck where the file may lag, and names the layouts", async () => {
    const deck = await fictiveDeck();
    deck.masters![0].layouts[4].name = "Closing dark";
    deck.masters![0].layouts.push({
      id: "2147483670#5",
      name: "Agenda new",
      shapes: [],
    });
    installFakePowerPoint(deck);
    const upload = vi.fn();
    const stale = await templateFileTool({ support: support("Mac"), upload })(
      { masterId: null },
      context(),
      LIMITS,
    );
    expect(stale).toEqual({
      ok: false,
      error:
        'No template file was made: the presentation file PowerPoint handed over is older than the open deck (layouts "Closing dark", "Agenda new" differ); save the presentation, then call again.',
    });
    expect(upload).not.toHaveBeenCalled();
    // On Windows the file includes unsaved edits, so there is nothing to compare.
    const current = await templateFileTool({
      support: support("PC"),
      upload: vi.fn().mockResolvedValue("file-9"),
    })({ masterId: null }, context(), LIMITS);
    expect(current).toMatchObject({ ok: true });
  });

  it("refuses where a layout's placeholders moved or the slides' footer changed since the save", async () => {
    const ph = (
      id: string,
      role: string,
      [left, top, width, height]: number[],
    ) => ({
      id,
      name: role,
      type: "Placeholder",
      role,
      left,
      top,
      width,
      height,
    });
    const moved = await fictiveDeck();
    moved.masters![0].layouts[2].shapes = [
      ph("2", "Title", [80, 150, 800, 120]),
      ph("3", "Body", [80, 330, 800, 60]),
    ];
    installFakePowerPoint(moved);
    const upload = vi.fn();
    expect(
      await templateFileTool({ support: support("Mac"), upload })(
        { masterId: null },
        context(),
        LIMITS,
      ),
    ).toEqual({
      ok: false,
      error:
        'No template file was made: the presentation file PowerPoint handed over is older than the open deck (layout "Section Header" differs); save the presentation, then call again.',
    });
    removeFakePowerPoint();

    const footer = await fictiveDeck();
    footer.masters![0].layouts[1].shapes = [
      ph("2", "Title", [40, 30, 820, 80]),
      ph("3", "Content", [40, 140, 880, 340]),
      ph("4", "Footer", [300, 500, 360, 30]),
      ph("5", "SlideNumber", [880, 500, 60, 30]),
    ];
    for (const slide of footer.slides)
      slide.shapes = [
        {
          ...ph("4", "Footer", [300, 500, 360, 30]),
          text: "Fictive board · Q4",
        },
      ];
    installFakePowerPoint(footer);
    expect(
      await templateFileTool({ support: support("Mac"), upload })(
        { masterId: null },
        context(),
        LIMITS,
      ),
    ).toMatchObject({
      ok: false,
      error: expect.stringContaining("(the slides' footer differs)"),
    });
    expect(upload).not.toHaveBeenCalled();
  });

  it("gives up an upload that outlasts template_file_timeout_ms", async () => {
    onTestFinished(setPowerPointLimits({ template_file_timeout_ms: 1500 }));
    installFakePowerPoint(await fictiveDeck());
    const upload = vi.fn(
      (_file: File, _chat: string, signal?: AbortSignal) =>
        new Promise<string>((_, reject) =>
          signal?.addEventListener("abort", () => reject(new Error("aborted"))),
        ),
    );
    expect(
      await templateFileTool({ support: support(), upload })(
        { masterId: null },
        context(),
        LIMITS,
      ),
    ).toEqual({
      ok: false,
      error:
        "No template file was made: the template file was not ready within powerpoint_limits.template_file_timeout_ms.",
    });
  });

  it("remembers as many copies as template_copies_per_pane", async () => {
    onTestFinished(setPowerPointLimits({ template_copies_per_pane: 1 }));
    installFakePowerPoint(await fictiveDeck());
    const tool = templateFileTool({
      support: support(),
      upload: vi.fn().mockResolvedValue("file-7"),
    });
    await tool({ masterId: null }, context("chat-1"), LIMITS);
    await tool({ masterId: null }, context("chat-2"), LIMITS);
    expect(templateCopiesOf("chat-1")).toEqual([]);
    expect(templateCopiesOf("chat-2")).toHaveLength(1);
  });

  it("refuses where the master was added since the file was saved", async () => {
    const deck = await fictiveDeck();
    deck.masters!.push({
      id: "2147483700#3303",
      name: "New master",
      layouts: [],
    });
    installFakePowerPoint(deck);
    const result = await templateFileTool({
      support: support(),
      upload: vi.fn(),
    })({ masterId: "2147483700#3303" }, context(), LIMITS);
    expect(result).toMatchObject({ ok: false });
    expect((result as { error: string }).error).toContain(
      'master "New master" is not in it',
    );
  });

  it("says a protected deck gives no package, instead of a ZIP error", async () => {
    const cfb = new Uint8Array(4096);
    cfb.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
    installFakePowerPoint(await fictiveDeck({ file: { bytes: cfb } }));
    const result = await templateFileTool({
      support: support(),
      upload: vi.fn(),
    })({ masterId: null }, context(), LIMITS);
    expect(result).toEqual({
      ok: false,
      error:
        "No template file was made: the presentation is encrypted or protected, so PowerPoint hands over no package to copy its design from.",
    });
  });

  it("refuses a file above the chat's upload limit with both sizes", async () => {
    installFakePowerPoint(await fictiveDeck());
    const upload = vi.fn();
    const result = await templateFileTool({ support: support(), upload })(
      { masterId: null },
      context(),
      { maxBytes: 10 * 1024 },
    );
    expect((result as { error: string }).error).toMatch(
      /^No template file was made: the template file is \d+ KB, above the chat's upload limit of 10 KB\.$/,
    );
    expect(upload).not.toHaveBeenCalled();
  });

  it("follows the configured picture limits", async () => {
    const restore = setPowerPointLimits({ kb_per_template_picture: 1024 });
    try {
      installFakePowerPoint(await fictiveDeck());
      const upload = vi.fn().mockResolvedValue("file-1");
      const result = await templateFileTool({
        support: support(),
        upload,
      })({ masterId: null }, context(), LIMITS);
      expect(result).toMatchObject({ ok: true });
      const zip = await openOfficeZip(
        bytesSource(
          new Uint8Array(await (upload.mock.calls[0][0] as File).arrayBuffer()),
        ),
      );
      const picture = zip
        .entries()
        .find((entry) => entry.name === "ppt/media/image2.jpeg");
      expect(picture?.size).toBe(600 * 1024);
    } finally {
      restore();
    }
  });

  it("reports an upload the server refused, and a turn without a chat", async () => {
    installFakePowerPoint(await fictiveDeck());
    const tool = templateFileTool({
      support: support(),
      upload: vi.fn().mockRejectedValue({ status: 413 }),
    });
    expect(await tool({ masterId: null }, context(), LIMITS)).toEqual({
      ok: false,
      error:
        "No template file was made: the template file could not be uploaded to the chat (HTTP 413, too large).",
    });
    expect(await tool({ masterId: null }, context(null), LIMITS)).toEqual({
      ok: false,
      error: "No template file was made: this turn has no chat to add it to.",
    });
  });
});

describe("registration", () => {
  const register = (
    platform: "Mac" | "PC" | "OfficeOnline",
    listed = () => true,
    readEnabled = () => true,
  ) =>
    registerPowerPointClientTools({
      support: powerpointReadSupport(requirementsUpTo("1.10"), {
        fileApi: true,
        platform,
      }),
      readEnabled,
      listed: () => true,
      template: { listed, limits: () => LIMITS },
    });

  it("registers the tool where the pane writes and reads the file, listed as the caller says", () => {
    let uploads = true;
    register("Mac", () => uploads);
    const tool = mocks.registered.find(
      (item) => item.name === POWERPOINT_TEMPLATE_FILE_TOOL,
    );
    expect(tool?.isAvailable()).toBe(true);
    uploads = false;
    expect(tool?.isAvailable()).toBe(false);
  });

  it("registers it on PowerPoint for Windows and Mac only, with the whole file to read", () => {
    for (const [set, platform, fileApi, expected] of [
      ["1.10", "PC", true, true],
      ["1.10", "Mac", true, true],
      ["1.10", "OfficeOnline", true, false],
      ["1.10", "iOS", true, false],
      ["1.10", "PC", false, false],
      ["1.5", "PC", true, false],
    ] as const) {
      mocks.registered.length = 0;
      registerPowerPointClientTools({
        support: powerpointReadSupport(requirementsUpTo(set), {
          fileApi,
          platform,
        }),
        readEnabled: () => true,
        listed: () => true,
        template: { listed: () => true, limits: () => LIMITS },
      });
      expect(
        mocks.registered.some(
          (item) => item.name === POWERPOINT_TEMPLATE_FILE_TOOL,
        ),
      ).toBe(expected);
    }
  });

  it("answers that inclusion is off once the user turned it off", async () => {
    register("PC", undefined, () => false);
    const tool = mocks.registered.find(
      (item) => item.name === POWERPOINT_TEMPLATE_FILE_TOOL,
    );
    expect(await tool?.executor({ masterId: null }, context())).toEqual({
      ok: false,
      error: "Presentation inclusion is off.",
    });
  });
});
