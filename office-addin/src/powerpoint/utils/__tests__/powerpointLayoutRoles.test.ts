import { readFileSync } from "node:fs";
import path from "node:path";

import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";

import {
  installFakePowerPoint,
  removeFakePowerPoint,
  requirementsUpTo,
} from "../../../test/mocks/powerpoint/fakePowerPoint";
import {
  DEFAULT_LAYOUTS,
  MASTER_1,
  templateDeck,
} from "../../../test/mocks/powerpoint/templateDeck";
import {
  POWERPOINT_READ_LAYOUTS_TOOL,
  registerPowerPointClientTools,
} from "../powerpointClientTools";
import { layoutRoles, roleWeights } from "../powerpointLayoutRoles";
import { powerpointReadSupport } from "../powerpointReadSupport";

import type { RoleLayout, RolePlaceholder } from "../powerpointLayoutRoles";
import type { ClientToolExecutor } from "@erato/frontend/library";

const mocks = vi.hoisted(() => ({
  registered: [] as { name: string; executor: ClientToolExecutor }[],
}));
vi.mock("@erato/frontend/library", async () => {
  const mock = await import("../../../test/helpers/eratoLibraryMock");
  return mock.createEratoLibraryMock({
    registerClientToolExecutor: (
      name: string,
      executor: ClientToolExecutor,
    ) => {
      mocks.registered.push({ name, executor });
      return () => {};
    },
  });
});

afterEach(() => {
  mocks.registered.length = 0;
  removeFakePowerPoint();
});

const SLIDE = { width: 960, height: 540 };
const ph = (
  type: string,
  left: number,
  top: number,
  width: number,
  height: number,
): RolePlaceholder => ({ type, box: { left, top, width, height } });
const TOP_TITLE = ph("Title", 40, 30, 880, 70);
const FOOTERS = [
  ph("Footer", 300, 500, 360, 30),
  ph("SlideNumber", 880, 500, 60, 30),
];
/** Every layout custom-typed, as a master whose names no list knows: structure alone decides. */
const neutral = (...placeholders: RolePlaceholder[]): RoleLayout => ({
  type: "cust",
  placeholders: [...placeholders, ...FOOTERS],
});

const fixture = JSON.parse(
  readFileSync(
    path.join(__dirname, "../../../test/fixtures/powerpoint/layout-roles.json"),
    "utf8",
  ),
) as {
  slide: { width: number; height: number };
  layouts: (RoleLayout & { name: string; roleWithoutName: string })[];
};

describe("layoutRoles", () => {
  it("gives the roles shared with the design tools, from type and structure alone", () => {
    expect(
      fixture.layouts.map((layout, i) => [
        layout.name,
        layoutRoles(fixture.layouts, fixture.slide)[i],
      ]),
    ).toEqual(
      fixture.layouts.map((layout) => [layout.name, layout.roleWithoutName]),
    );
  });

  it("takes the deployment's weights for the structure features", () => {
    const twoContent = fixture.layouts.find(
      (layout) => layout.name === "Two Content",
    )!;
    expect(layoutRoles([twoContent], fixture.slide)).toEqual(["two_column"]);
    onTestFinished(() => {
      delete window.MS_OFFICE_ADDIN_DEFAULT_SETTINGS;
    });
    window.MS_OFFICE_ADDIN_DEFAULT_SETTINGS = {
      powerpoint_layout_roles: { weights: { two_bodies: 0, body: 7 } },
    };
    expect(roleWeights()).toMatchObject({ two_bodies: 0, body: 7, type: 1 });
    expect(layoutRoles([twoContent], fixture.slide)).toEqual(["bullets"]);
  });

  it("tells roles from structure alone where every layout is custom", () => {
    expect(
      layoutRoles(
        [
          neutral(
            ph("CenterTitle", 80, 150, 800, 120),
            ph("Subtitle", 80, 290, 800, 50),
          ),
          neutral(
            TOP_TITLE,
            ph("Body", 120, 130, 600, 40),
            ph("Body", 120, 190, 600, 40),
            ph("Body", 120, 250, 600, 40),
            ph("Body", 120, 310, 600, 40),
          ),
          neutral(TOP_TITLE, ph("Body", 40, 130, 880, 340)),
          neutral(ph("Title", 80, 150, 800, 140), ph("Body", 80, 300, 800, 60)),
          neutral(
            TOP_TITLE,
            ph("Content", 40, 130, 430, 340),
            ph("Content", 490, 130, 430, 340),
          ),
          neutral(
            TOP_TITLE,
            ph("Picture", 500, 130, 420, 340),
            ph("Body", 40, 130, 420, 50),
          ),
          neutral(TOP_TITLE, ph("Chart", 40, 130, 880, 340)),
          neutral(TOP_TITLE),
          neutral(),
          neutral(ph("CenterTitle", 80, 200, 800, 140)),
        ],
        SLIDE,
      ),
    ).toEqual([
      "title",
      "agenda",
      "bullets",
      "section",
      "two_column",
      "picture",
      "content",
      "content",
      "blank",
      "title",
    ]);
  });

  it("takes the layout type where structure agrees or says nothing", () => {
    expect(
      layoutRoles(
        [
          {
            type: "title",
            placeholders: [ph("CenterTitle", 80, 150, 800, 120)],
          },
          { type: "secHead", placeholders: [TOP_TITLE] },
          { type: "titleOnly", placeholders: [TOP_TITLE] },
          { type: "blank", placeholders: FOOTERS },
        ],
        SLIDE,
      ),
    ).toEqual(["title", "section", "content", "blank"]);
  });

  it("gives no role without the slide size", () => {
    expect(layoutRoles([neutral(TOP_TITLE)], null)).toEqual([null]);
  });
});

describe("roles in the layout list", () => {
  it("gives each layout its role from the presentation file", async () => {
    const masterId = `${MASTER_1}#7101`;
    installFakePowerPoint({
      masters: [
        {
          id: masterId,
          name: "Fictive Nordwind",
          layouts: DEFAULT_LAYOUTS.map((layout) => ({
            id: `${layout.sldLayoutId}#1`,
            name: layout.name,
            shapes: [],
          })),
        },
      ],
      slides: [{ id: "256#1", masterId, shapes: [] }],
      file: { bytes: await templateDeck({ photoBytes: 1000 }) },
    });
    registerPowerPointClientTools({
      support: powerpointReadSupport(requirementsUpTo("1.10"), {
        fileApi: true,
      }),
      readEnabled: () => true,
      listed: () => true,
    });
    const read = mocks.registered.find(
      (entry) => entry.name === POWERPOINT_READ_LAYOUTS_TOOL,
    )!;
    const result = (await read.executor({ layoutIds: null })) as {
      result: { masters: { layouts: (string | null)[][] }[] };
    };
    expect(
      result.result.masters[0].layouts.map(([, name, , role]) => [name, role]),
    ).toEqual([
      ["Title Slide", "title"],
      ["Title and Content", "bullets"],
      ["Section Header", "section"],
      ["Two Content", "two_column"],
      ["Closing", "title"],
    ]);
  });
});
