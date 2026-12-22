import { readFileSync } from "node:fs";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import {
  installFakePowerPoint,
  removeFakePowerPoint,
  requirementsUpTo,
} from "../../../test/mocks/powerpoint/fakePowerPoint";
import {
  POWERPOINT_APPLY_CHANGES_TOOL,
  POWERPOINT_READ_DECK_TOOL,
  POWERPOINT_READ_LAYOUTS_TOOL,
  POWERPOINT_READ_PRESENTATION_TOOL,
  POWERPOINT_READ_SELECTION_TOOL,
  POWERPOINT_READ_SLIDE_TOOL,
  POWERPOINT_SUBMIT_CHANGES_TOOL,
  POWERPOINT_VIEW_SLIDE_TOOL,
  registerPowerPointClientTools,
} from "../powerpointClientTools";
import {
  powerpointPresentationName,
  readPowerPointSelectionSummary,
  resolvePowerPointFacet,
  POWERPOINT_PRESENTATION_FACET_ID,
  powerpointPaneFeatures,
} from "../powerpointFacet";
import { powerpointReadSupport } from "../powerpointReadSupport";

import type { PowerPointReadSupport } from "../powerpointReadSupport";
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
  mocks.registered.length = 0;
  removeFakePowerPoint();
});

const FULL = powerpointReadSupport(requirementsUpTo("1.10"));
const LIMITS = { maxFiles: 10, maxBytes: 20 * 1024 * 1024 };
const DECK = {
  slides: [
    {
      id: "256#",
      shapes: [{ id: "2", name: "Title 1", type: "TextBox", text: "Hello" }],
    },
  ],
  selectedSlideIds: ["256#"],
  selectedShapeIds: ["2"],
};
const tool = (name: string) =>
  mocks.registered.find((entry) => entry.name === name)!;

describe("PowerPoint client tool registration", () => {
  it("registers only the reads the host can do", () => {
    registerPowerPointClientTools({
      support: powerpointReadSupport(requirementsUpTo("1.4")),
      readEnabled: () => true,
      listed: () => true,
    });
    expect(mocks.registered.map((entry) => entry.name)).toEqual([
      POWERPOINT_READ_DECK_TOOL,
      POWERPOINT_READ_PRESENTATION_TOOL,
      POWERPOINT_READ_SLIDE_TOOL,
      POWERPOINT_READ_LAYOUTS_TOOL,
    ]);
  });

  it("registers nothing below PowerPointApi 1.4", () => {
    registerPowerPointClientTools({
      support: powerpointReadSupport(requirementsUpTo("1.3")),
      readEnabled: () => true,
      listed: () => true,
    });
    expect(mocks.registered).toEqual([]);
  });

  it("lists the tools only while the presentation goes with the turn", () => {
    let listed = false;
    registerPowerPointClientTools({
      support: FULL,
      readEnabled: () => listed,
      listed: () => listed,
    });
    expect(mocks.registered.map((entry) => entry.isAvailable())).toEqual([
      false,
      false,
      false,
      false,
      false,
    ]);
    listed = true;
    expect(mocks.registered.every((entry) => entry.isAvailable())).toBe(true);
  });

  it("answers that inclusion is off, without reading, once the user turned it off", async () => {
    const host = installFakePowerPoint(DECK);
    registerPowerPointClientTools({
      support: FULL,
      readEnabled: () => false,
      listed: () => true,
    });
    for (const name of [
      POWERPOINT_READ_DECK_TOOL,
      POWERPOINT_READ_PRESENTATION_TOOL,
      POWERPOINT_READ_SLIDE_TOOL,
      POWERPOINT_READ_SELECTION_TOOL,
      POWERPOINT_READ_LAYOUTS_TOOL,
    ]) {
      await expect(tool(name).executor({ slideId: "256#" })).resolves.toEqual({
        ok: false,
        error: "Presentation inclusion is off.",
      });
    }
    expect(host.runs).toBe(0);
  });

  it("words the overview by the capability matrix, with the package's offer read at call time", async () => {
    installFakePowerPoint(DECK);
    let offered = false;
    registerPowerPointClientTools({
      support: powerpointReadSupport(requirementsUpTo("1.10"), {
        platform: "Mac",
      }),
      readEnabled: () => true,
      listed: () => true,
      roundTripOffered: () => offered,
    });
    const overview = async () =>
      (
        (await tool(POWERPOINT_READ_PRESENTATION_TOOL).executor(
          { startSlide: null },
          { messageId: "m1" } as never,
        )) as { result: Record<string, unknown> }
      ).result;
    const before = await overview();
    expect(before.notWritable).toContain("speaker notes");
    expect(before).not.toHaveProperty("writtenByReplacingTheSlide");
    offered = true;
    const after = await overview();
    expect(after.notWritable).not.toContain("speaker notes");
    expect(after.writtenByReplacingTheSlide).toContain(
      "speaker notes (set_notes)",
    );
  });

  it("reads when included", async () => {
    installFakePowerPoint(DECK);
    registerPowerPointClientTools({
      support: FULL,
      readEnabled: () => true,
      listed: () => true,
    });
    const read = await tool(POWERPOINT_READ_SLIDE_TOOL).executor({
      slideId: "256#",
    });
    expect(read).toMatchObject({ ok: true, result: { tier: "full" } });
  });

  it("registers the slide picture only at the full tier and only when the pane gates it", () => {
    for (const [set, gated, expected] of [
      ["1.10", true, true],
      ["1.10", false, false],
      ["1.9", true, false],
    ] as const) {
      mocks.registered.length = 0;
      registerPowerPointClientTools({
        support: powerpointReadSupport(requirementsUpTo(set)),
        readEnabled: () => true,
        listed: () => true,
        ...(gated
          ? { view: { listed: () => true, limits: () => LIMITS } }
          : {}),
      });
      expect(
        mocks.registered.some(
          (entry) => entry.name === POWERPOINT_VIEW_SLIDE_TOOL,
        ),
      ).toBe(expected);
    }
  });

  it("lists the slide picture by its own gate, and answers that inclusion is off without rendering", async () => {
    const host = installFakePowerPoint(DECK);
    let viewListed = false;
    registerPowerPointClientTools({
      support: FULL,
      readEnabled: () => false,
      listed: () => true,
      view: { listed: () => viewListed, limits: () => LIMITS },
    });
    expect(tool(POWERPOINT_VIEW_SLIDE_TOOL).isAvailable()).toBe(false);
    viewListed = true;
    expect(tool(POWERPOINT_VIEW_SLIDE_TOOL).isAvailable()).toBe(true);
    await expect(
      tool(POWERPOINT_VIEW_SLIDE_TOOL).executor(
        { slideId: "256#" },
        { toolCallId: "c", messageId: "m", chatId: "chat" },
      ),
    ).resolves.toEqual({ ok: false, error: "Presentation inclusion is off." });
    expect(host.runs).toBe(0);
  });
});

describe("PowerPoint change tools", () => {
  const writeNames = [
    POWERPOINT_SUBMIT_CHANGES_TOOL,
    POWERPOINT_APPLY_CHANGES_TOOL,
  ];
  const registeredWrites = () =>
    mocks.registered.filter((entry) => writeNames.includes(entry.name));

  it("pins the names the configuration package declares", () => {
    expect(writeNames).toEqual([
      "powerpoint_submit_changes",
      "powerpoint_apply_changes",
    ]);
  });

  it("registers both only at the full tier on Windows and Mac", () => {
    for (const [set, platform, expected] of [
      ["1.10", "Mac", true],
      ["1.10", "PC", true],
      ["1.10", "OfficeOnline", false],
      ["1.5", "PC", false],
    ] as const) {
      mocks.registered.length = 0;
      registerPowerPointClientTools({
        support: powerpointReadSupport(requirementsUpTo(set), { platform }),
        readEnabled: () => true,
        listed: () => true,
      });
      expect(registeredWrites().map((entry) => entry.name)).toEqual(
        expected ? writeNames : [],
      );
    }
  });

  it("lists the submission and its apply together, while the presentation goes with the turn", () => {
    let listed = false;
    registerPowerPointClientTools({
      support: powerpointReadSupport(requirementsUpTo("1.10"), {
        platform: "Mac",
      }),
      readEnabled: () => listed,
      listed: () => listed,
    });
    expect(registeredWrites().map((entry) => entry.isAvailable())).toEqual([
      false,
      false,
    ]);
    listed = true;
    expect(registeredWrites().map((entry) => entry.isAvailable())).toEqual([
      true,
      true,
    ]);
  });
});

describe("PowerPoint facet", () => {
  const available = new Set([POWERPOINT_PRESENTATION_FACET_ID]);
  const args = new Map([
    [
      POWERPOINT_PRESENTATION_FACET_ID,
      new Set(["presentation_name", "read_tier", "selection_summary"]),
    ],
  ]);

  it("goes only when the server advertises it, with the advertised args", () => {
    const facet = resolvePowerPointFacet({
      support: powerpointReadSupport(requirementsUpTo("1.5")),
      presentationName: "Q3",
      selectionSummary: "Nothing is selected.",
      availableFacetIds: available,
      availableFacetArgs: new Map([
        [
          POWERPOINT_PRESENTATION_FACET_ID,
          new Set(["presentation_name", "read_tier"]),
        ],
      ]),
    });
    expect(facet).toEqual({
      id: POWERPOINT_PRESENTATION_FACET_ID,
      args: {
        presentation_name: "Q3",
        read_tier: expect.stringMatching(
          /^basic \(PowerPointApi 1\.5\); this host cannot read placeholder roles/,
        ),
      },
    });
    expect(
      resolvePowerPointFacet({
        support: FULL,
        presentationName: "Q3",
        selectionSummary: "",
        availableFacetIds: new Set(),
        availableFacetArgs: args,
      }),
    ).toBeUndefined();
  });

  it("says what this pane can do where the package asks, so a template shows newer parts only to it", () => {
    const facet = (allowed: string[]) =>
      resolvePowerPointFacet({
        support: FULL,
        presentationName: "Q3",
        selectionSummary: "",
        availableFacetIds: available,
        availableFacetArgs: new Map([
          [POWERPOINT_PRESENTATION_FACET_ID, new Set(allowed)],
        ]),
      });
    expect(facet(["presentation_name", "pane_features"])?.args).toEqual({
      presentation_name: "Q3",
      pane_features: powerpointPaneFeatures(FULL).join(" "),
    });
    // A package that does not list it gets none: an unlisted argument fails the whole request.
    expect(facet(["presentation_name"])?.args).not.toHaveProperty(
      "pane_features",
    );
  });

  it("declares notes_chart_write in pane_features only where this pane writes notes, chart data and the hidden state", () => {
    const facet = (support: PowerPointReadSupport) =>
      resolvePowerPointFacet({
        support,
        presentationName: "Q3",
        selectionSummary: "",
        availableFacetIds: available,
        availableFacetArgs: new Map([
          [
            POWERPOINT_PRESENTATION_FACET_ID,
            new Set(["pane_features", "write_support"]),
          ],
        ]),
      })?.args;
    const on = (platform: string) =>
      powerpointReadSupport(requirementsUpTo("1.10"), {
        platform,
        fileApi: true,
      });
    // Mac and Windows: the slide round trip is there; apply_master only on Windows, where it was
    // measured.
    expect(facet(on("PC"))?.pane_features).toBe(
      "language notes_chart_write apply_master",
    );
    expect(facet(on("Mac"))?.pane_features).toBe("language notes_chart_write");
    // The web: no token, so the package keeps notes and charts as flags.
    expect(facet(on("OfficeOnline"))?.pane_features).toBe("language");
    // No round trip or no writes at all: no token either.
    expect(
      facet({ ...on("Mac"), writes: true, roundTrip: false })?.pane_features,
    ).toBe("language");
    expect(
      facet({ ...on("Mac"), writes: false, roundTrip: true })?.pane_features,
    ).toBe("language");
    // The write line stays informational on every host, the web included.
    for (const platform of ["Mac", "OfficeOnline"])
      expect(facet(on(platform))?.write_support).toEqual(expect.any(String));
  });

  it("summarises the selection by position, id and shape name", async () => {
    installFakePowerPoint(DECK);
    await expect(readPowerPointSelectionSummary(FULL)).resolves.toBe(
      'Selected slides: 1 (id 256#); selected shapes: "Title 1" (id 2).',
    );
  });

  it("names an unsaved presentation for the model without a file name", () => {
    expect(
      resolvePowerPointFacet({
        support: FULL,
        presentationName: "",
        selectionSummary: "",
        availableFacetIds: available,
        availableFacetArgs: args,
      })?.args?.presentation_name,
    ).toBe("Untitled presentation");
  });

  it("names 500 selected slides by count past the first 12", async () => {
    installFakePowerPoint({
      slides: Array.from({ length: 500 }, (_, i) => ({
        id: `${256 + i}#`,
        shapes: [],
      })),
      selectedSlideIds: Array.from({ length: 500 }, (_, i) => `${256 + i}#`),
    });
    const summary = await readPowerPointSelectionSummary(FULL);
    expect(summary).toMatch(/and 488 more\.$/);
    expect(summary.length).toBeLessThan(300);
  });

  it("names the presentation after its file", () => {
    expect(
      powerpointPresentationName(
        "https://contoso.sharepoint.com/sites/x/Shared%20Documents/Q3%20Review.pptx?web=1",
      ),
    ).toBe("Q3 Review");
    expect(powerpointPresentationName("C:\\Decks\\Plan.pptm")).toBe("Plan");
    expect(powerpointPresentationName(undefined)).toBe("");
  });
});

describe("PowerPoint manifest", () => {
  it("declares no minimum PowerPoint API set, so LTSC keeps the add-in", () => {
    const manifest = readFileSync(
      path.resolve(
        __dirname,
        "../../../../manifests/manifest-local-powerpoint.xml",
      ),
      "utf8",
    );
    expect(manifest).not.toMatch(/PowerPointApi/);
    expect(manifest).not.toMatch(/<Requirements>/);
  });
});
