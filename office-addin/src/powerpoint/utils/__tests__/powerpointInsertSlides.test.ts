import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  CONTENT_LAYOUT_ID,
  corporateDeck,
} from "../../../test/mocks/powerpoint/corporateMaster";
import {
  installFakePowerPoint,
  removeFakePowerPoint,
  requirementsUpTo,
} from "../../../test/mocks/powerpoint/fakePowerPoint";
import {
  POWERPOINT_INSERT_SLIDES_TOOL,
  registerPowerPointClientTools,
} from "../powerpointClientTools";
import { layoutSupport } from "../powerpointLayouts";
import { powerpointReadSupport } from "../powerpointReadSupport";

import type {
  FakeDeck,
  FakeSlide,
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
  fetchGetFile: vi.fn(),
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
    fetchGetFile: mocks.fetchGetFile,
    fetchWithAuthRecovery: (send: () => Promise<Response>) => send(),
  });
});

const FULL = powerpointReadSupport(requirementsUpTo("1.10"));
const PPTX = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2, 3]);
const PPTX_BASE64 = btoa(String.fromCharCode(...PPTX));
const fetchMock = vi.fn();

beforeEach(() => {
  mocks.fetchGetFile.mockResolvedValue({
    id: "file-1",
    filename: "concept.pptx",
    download_url: "https://storage.example/presigned",
    preview_url: "/api/v1beta/files/file-1/preview",
  });
  fetchMock.mockResolvedValue(new Response(PPTX, { status: 200 }));
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  mocks.registered.length = 0;
  mocks.fetchGetFile.mockReset();
  fetchMock.mockReset();
  vi.unstubAllGlobals();
  removeFakePowerPoint();
});

const deck = (overrides: Partial<FakeDeck> = {}): FakeDeck => ({
  slides: ["256#", "257#", "258#"].map((id) => ({ id, shapes: [] })),
  selectedSlideIds: ["257#"],
  insertedSlides: [
    { id: "300#", layout: "Concept", master: "Erato", shapes: [] },
  ],
  ...overrides,
});

let callCount = 0;
const context = (): ClientToolCallContext => ({
  toolCallId: `call-${++callCount}`,
  messageId: "turn-1",
  chatId: "chat-1",
});

function register({
  insertSlides = true,
  included = true,
  listed = () => true,
  layoutVersion,
}: {
  insertSlides?: boolean;
  included?: boolean;
  listed?: () => boolean;
  /** Registers the layout tools for a host at this PowerPointApi version. */
  layoutVersion?: string;
} = {}) {
  registerPowerPointClientTools({
    support: layoutVersion
      ? powerpointReadSupport(requirementsUpTo("1.10"), { fileApi: true })
      : FULL,
    readEnabled: () => included,
    listed,
    insertSlides,
    ...(layoutVersion
      ? { layouts: layoutSupport(requirementsUpTo(layoutVersion)) }
      : {}),
  });
  return mocks.registered.find(
    (entry) => entry.name === POWERPOINT_INSERT_SLIDES_TOOL,
  );
}

describe("powerpoint_insert_slides (spike)", () => {
  it("inserts the file after the given slide and reports the new slides", async () => {
    const host = installFakePowerPoint(deck());
    const result = await register()!.executor(
      {
        fileId: "erato-file://file-1",
        formatting: "UseDestinationTheme",
        afterSlideId: "257#",
      },
      context(),
    );

    expect(mocks.fetchGetFile).toHaveBeenCalledWith(
      { pathParams: { fileId: "file-1" } },
      undefined,
    );
    expect(fetchMock.mock.calls[0][0]).toMatch(
      /\/api\/v1beta\/files\/file-1\/preview$/,
    );
    expect(host.inserts).toEqual([
      {
        base64: PPTX_BASE64,
        options: { formatting: "UseDestinationTheme", targetSlideId: "257#" },
      },
    ]);
    expect(result).toMatchObject({
      ok: true,
      result: {
        file: { id: "file-1", name: "concept.pptx", bytes: PPTX.length },
        formatting: "UseDestinationTheme",
        afterSlideId: "257#",
        selectedSlideIdsBefore: ["257#"],
        slideCountBefore: 3,
        slideCountAfter: 4,
        inserted: [
          { id: "300#", position: 3, layout: "Concept", master: "Erato" },
        ],
        elapsedMs: {
          download: expect.any(Number),
          insert: expect.any(Number),
          total: expect.any(Number),
        },
      },
    });
  });

  it("leaves the target to PowerPoint without afterSlideId", async () => {
    const host = installFakePowerPoint(deck());
    const result = await register()!.executor(
      {
        fileId: "file-1",
        formatting: "KeepSourceFormatting",
        afterSlideId: null,
      },
      context(),
    );
    expect(host.inserts[0].options).toEqual({
      formatting: "KeepSourceFormatting",
    });
    expect(result).toMatchObject({
      ok: true,
      result: { inserted: [{ id: "300#", position: 1 }] },
    });
  });

  it("returns PowerPoint's error verbatim and inserts nothing", async () => {
    installFakePowerPoint(deck({ insertedSlides: undefined }));
    const result = await register()!.executor(
      { fileId: "file-1", formatting: "KeepSourceFormatting" },
      context(),
    );
    expect(result).toEqual({
      ok: false,
      error: expect.stringMatching(
        /^PowerPoint failed while insertSlidesFromBase64 \(file "concept\.pptx", 7 bytes, formatting KeepSourceFormatting, afterSlideId null, applyLayoutId null, \d+ ms in total\): code: GeneralException; message: insert failed$/,
      ),
    });
  });

  it("reports an unknown target slide", async () => {
    installFakePowerPoint(deck());
    const result = await register()!.executor(
      {
        fileId: "file-1",
        formatting: "UseDestinationTheme",
        afterSlideId: "999#",
      },
      context(),
    );
    expect(result).toMatchObject({
      ok: false,
      error: expect.stringContaining("message: SlideNotFound"),
    });
  });

  it("refuses an unknown formatting without downloading", async () => {
    const host = installFakePowerPoint(deck());
    const result = await register()!.executor(
      { fileId: "file-1", formatting: "Theme" },
      context(),
    );
    expect(result).toMatchObject({
      ok: false,
      validationErrors: [{ path: "/formatting" }],
    });
    expect(mocks.fetchGetFile).not.toHaveBeenCalled();
    expect(host.runs).toBe(0);
  });

  it("says when the file cannot be downloaded, without touching PowerPoint", async () => {
    const host = installFakePowerPoint(deck());
    fetchMock.mockResolvedValue(new Response("", { status: 404 }));
    const result = await register()!.executor(
      { fileId: "file-1", formatting: "UseDestinationTheme" },
      context(),
    );
    expect(result).toEqual({
      ok: false,
      error:
        "The file file-1 could not be downloaded (HTTP 404, not accepted).",
    });
    expect(host.runs).toBe(0);
  });

  it("answers a replayed call with its first result and inserts once", async () => {
    const host = installFakePowerPoint(deck());
    const executor = register()!.executor;
    const call = context();
    const input = { fileId: "file-1", formatting: "UseDestinationTheme" };
    const first = await executor(input, call);
    await expect(executor(input, call)).resolves.toBe(first);
    expect(host.inserts).toHaveLength(1);
  });

  it("is registered only on a host that can insert, and listed with the reads", () => {
    expect(register({ insertSlides: false })).toBeUndefined();
    let listed = false;
    const entry = register({ listed: () => listed })!;
    expect(entry.isAvailable()).toBe(false);
    listed = true;
    expect(entry.isAvailable()).toBe(true);
  });

  it("answers that inclusion is off without downloading", async () => {
    const host = installFakePowerPoint(deck());
    await expect(
      register({ included: false })!.executor(
        { fileId: "file-1", formatting: "UseDestinationTheme" },
        context(),
      ),
    ).resolves.toEqual({ ok: false, error: "Presentation inclusion is off." });
    expect(mocks.fetchGetFile).not.toHaveBeenCalled();
    expect(host.runs).toBe(0);
  });

  describe("with applyLayoutId", () => {
    const generated = (): FakeSlide[] => [
      {
        id: "300#",
        layout: "DEFAULT",
        master: "Corporate",
        shapes: [
          {
            id: "2",
            name: "Title 1",
            type: "Placeholder",
            role: "Title",
            left: 30,
            top: 20,
            width: 600,
            height: 40,
          },
          {
            id: "3",
            name: "Takeaways",
            type: "GeometricShape",
            left: 54,
            top: 470,
            width: 860,
            height: 40,
          },
          {
            id: "4",
            name: "Source",
            type: "TextBox",
            left: 54,
            top: 530,
            width: 300,
            height: 20,
          },
        ],
      },
      { id: "301#", layout: "DEFAULT", master: "Corporate", shapes: [] },
    ];
    const input = {
      fileId: "file-1",
      formatting: "UseDestinationTheme",
      afterSlideId: "257#",
      applyLayoutId: CONTENT_LAYOUT_ID,
    };

    it("applies the layout to every inserted slide and reports the title placeholder, keep-out collisions and shapes off the slide", async () => {
      const host = installFakePowerPoint(
        corporateDeck({ insertedSlides: generated() }),
      );
      const result = await register({ layoutVersion: "1.10" })!.executor(
        input,
        context(),
      );
      expect(host.layoutApplies).toEqual([
        { slideId: "300#", layoutId: CONTENT_LAYOUT_ID },
        { slideId: "301#", layoutId: CONTENT_LAYOUT_ID },
      ]);
      expect(result).toMatchObject({
        ok: true,
        result: {
          applyLayoutId: CONTENT_LAYOUT_ID,
          inserted: [
            {
              id: "300#",
              position: 3,
              layout: "1x Content | white",
              master: "Corporate",
            },
            { id: "301#", position: 4, layout: "1x Content | white" },
          ],
          checks: [
            {
              slideId: "300#",
              titlePlaceholder: true,
              collisions: [
                { shape: "Takeaways", kind: "slideNumber", areaPt2: 216 },
                { shape: "Takeaways", kind: "footer", areaPt2: 6984 },
                { shape: "Takeaways", kind: "picture", areaPt2: 3472 },
                { shape: "Takeaways", kind: "line", areaPt2: 14 },
              ],
              offSlide: [{ shape: "Source", byPt: { bottom: 10 } }],
            },
            {
              slideId: "301#",
              titlePlaceholder: false,
              collisions: [],
              offSlide: [],
            },
          ],
          elapsedMs: { applyLayout: expect.any(Number) },
        },
      });
    });

    it("refuses an unknown layout, or a host without applyLayout, before downloading", async () => {
      const host = installFakePowerPoint(
        corporateDeck({ insertedSlides: generated() }),
      );
      await expect(
        register({ layoutVersion: "1.10" })!.executor(
          { ...input, applyLayoutId: "999#1" },
          context(),
        ),
      ).resolves.toMatchObject({
        ok: false,
        validationErrors: [{ path: "/applyLayoutId" }],
      });
      mocks.registered.length = 0;
      await expect(
        register({ layoutVersion: "1.5" })!.executor(input, context()),
      ).resolves.toMatchObject({
        ok: false,
        error: expect.stringContaining("PowerPointApi 1.8"),
      });
      expect(mocks.fetchGetFile).not.toHaveBeenCalled();
      expect(host.inserts).toEqual([]);
    });

    it("keeps the inserted slides and says so where PowerPoint refuses the layout", async () => {
      installFakePowerPoint(
        corporateDeck({ insertedSlides: generated(), applyLayoutFails: true }),
      );
      const result = await register({ layoutVersion: "1.10" })!.executor(
        input,
        context(),
      );
      expect(result).toMatchObject({
        ok: true,
        result: {
          inserted: [
            { id: "300#", layout: "DEFAULT" },
            { id: "301#", layout: "DEFAULT" },
          ],
          layoutNotApplied: expect.stringContaining("applyLayout refused"),
        },
      });
      const checks = (result as { result: { checks: object[] } }).result.checks;
      expect(checks[0]).not.toHaveProperty("collisions");
    });
  });
});
