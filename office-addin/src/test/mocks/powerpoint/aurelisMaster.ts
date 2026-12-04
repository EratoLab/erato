import { buildPptx, group, line, ph, pic, sp } from "./pptxFixture";

import type { FakeDeck, FakeLayout, FakeShape } from "./fakePowerPoint";
import type { FixtureLayout, FixtureSlide } from "./pptxFixture";

/**
 * A fictive corporate master, "Aurelis": a logo and a short rule at the bottom, a bleed frame
 * larger than the slide, a crop mark off the slide, a hidden note, and layouts whose placeholders
 * take the master's position. One spec gives the live shapes and the file.
 */
interface ShapeSpec {
  id: string;
  name: string;
  /** Office.js placeholder type for a placeholder. */
  role?: "Title" | "Body" | "Content" | "Footer" | "SlideNumber";
  type?: "Image" | "Line" | "Group" | "GeometricShape";
  idx?: number;
  box: [number, number, number, number];
  /** The file gives no position: the master placeholder's applies. */
  inherits?: boolean;
  hidden?: boolean;
  text?: string;
}

const OOXML: Record<string, string | null> = {
  Title: "title",
  Body: "body",
  Content: null,
  Footer: "ftr",
  SlideNumber: "sldNum",
};

export const MASTER_ID = "2147483648#3051122334";
export const CONTENT_LAYOUT_ID = "2147483649#1203344556";
export const WIDE_LAYOUT_ID = "2147483650#3607788990";
export const AGENDA_LAYOUT_ID = "2147483655#2405566778";

const MASTER: ShapeSpec[] = [
  {
    id: "2",
    name: "Title Placeholder 1",
    role: "Title",
    box: [60, 30, 780, 44],
  },
  {
    id: "3",
    name: "Text Placeholder 2",
    role: "Body",
    idx: 1,
    box: [60, 130, 840, 320],
  },
  {
    id: "4",
    name: "Footer Placeholder 3",
    role: "Footer",
    idx: 3,
    box: [130, 506, 300, 18],
  },
  {
    id: "5",
    name: "Slide Number Placeholder 4",
    role: "SlideNumber",
    idx: 4,
    box: [60, 506, 40, 18],
  },
  {
    id: "20",
    name: "Bleed frame",
    type: "GeometricShape",
    box: [-200, -40, 1360, 620],
  },
  { id: "21", name: "Crop mark", type: "Group", box: [-30, 30, 20, 12] },
  { id: "22", name: "Logo", type: "Image", box: [836, 498, 92, 30] },
  { id: "23", name: "Accent rule", type: "Line", box: [60, 498, 48, 0] },
  {
    id: "24",
    name: "Hidden note",
    type: "GeometricShape",
    box: [300, 300, 100, 40],
    hidden: true,
  },
];

const LAYOUTS: {
  id: string;
  name: string;
  showMasterShapes?: boolean;
  shapes: ShapeSpec[];
}[] = [
  {
    id: CONTENT_LAYOUT_ID,
    name: "Title, subline and content",
    shapes: [
      {
        id: "2",
        name: "Title 1",
        role: "Title",
        box: [60, 30, 780, 44],
        inherits: true,
      },
      {
        id: "3",
        name: "Subline 2",
        role: "Body",
        idx: 12,
        box: [60, 80, 600, 24],
      },
      {
        id: "4",
        name: "Content Placeholder 3",
        role: "Content",
        idx: 1,
        box: [60, 130, 840, 320],
        inherits: true,
      },
      {
        id: "5",
        name: "Slide Number Placeholder 4",
        role: "SlideNumber",
        idx: 14,
        box: [60, 506, 40, 18],
      },
      {
        id: "6",
        name: "Footer Placeholder 5",
        role: "Footer",
        idx: 15,
        box: [130, 506, 300, 18],
        inherits: true,
        text: "Aurelis · fictive figures",
      },
    ],
  },
  {
    id: WIDE_LAYOUT_ID,
    name: "Title and wide text",
    shapes: [
      { id: "2", name: "Title 1", role: "Title", box: [60, 30, 780, 44] },
      {
        id: "3",
        name: "Text Placeholder 2",
        role: "Body",
        idx: 1,
        box: [60, 130, 870, 380],
      },
    ],
  },
  {
    id: AGENDA_LAYOUT_ID,
    name: "Agenda",
    showMasterShapes: false,
    shapes: [
      { id: "2", name: "Title 1", role: "Title", box: [60, 30, 400, 50] },
      ...[
        [20, 96, 120],
        [21, 60, 120],
        [22, 96, 168],
        [23, 60, 168],
      ].map(
        ([idx, left, top], i): ShapeSpec => ({
          id: String(8 + i),
          name: "Agenda item",
          role: "Body",
          idx,
          box: [left, top, left === 60 ? 24 : 360, 36],
        }),
      ),
      {
        id: "3",
        name: "Footer Placeholder 2",
        role: "Footer",
        idx: 10,
        box: [130, 506, 260, 18],
      },
      {
        id: "30",
        name: "Logo group",
        type: "Group",
        box: [836, 498, 92, 30],
      },
    ],
  },
];

function liveShape(spec: ShapeSpec): FakeShape {
  const [left, top, width, height] = spec.box;
  return {
    id: spec.id,
    name: spec.name,
    type: spec.role ? "Placeholder" : (spec.type ?? "GeometricShape"),
    ...(spec.role ? { role: spec.role } : {}),
    left,
    top,
    width,
    height,
  };
}

function fileShape(spec: ShapeSpec): string {
  const [left, top, width, height] = spec.box;
  const box = { left, top, width, height };
  if (spec.role)
    return ph(
      spec.id,
      spec.name,
      OOXML[spec.role],
      spec.idx,
      spec.inherits ? undefined : box,
      spec.hidden,
      spec.text,
    );
  switch (spec.type) {
    case "Image":
      return pic(spec.id, box, spec.name);
    case "Line":
      return line(spec.id, box, spec.name);
    case "Group":
      return group(
        spec.id,
        box,
        spec.id === "30"
          ? [pic(`${spec.id}1`, { left: 0, top: 0, width, height })]
          : [],
        1,
        spec.name,
      );
    default:
      return sp(spec.id, "", box, { name: spec.name, hidden: spec.hidden });
  }
}

/** `master`: the master's <p:hf> attributes, null for no <p:hf>; `layouts`: changes by layout id. */
export function aurelisFile({
  master = 'hdr="0" dt="0"',
  layouts = {},
  slides = [],
  txStyles,
}: {
  master?: string | null;
  layouts?: Record<string, Partial<Pick<FixtureLayout, "name" | "hf">>>;
  slides?: FixtureSlide[];
  /** The master's text styles; absent, every placeholder takes 18 pt. */
  txStyles?: string;
} = {}): Uint8Array {
  return buildPptx(slides, {
    slideSize: { width: 960, height: 540 },
    masters: [
      {
        sldMasterId: Number(MASTER_ID.split("#")[0]),
        shapes: MASTER.map(fileShape),
        hf: master ?? undefined,
        txStyles,
        layouts: LAYOUTS.map((layout) => ({
          sldLayoutId: Number(layout.id.split("#")[0]),
          name: layout.name,
          shapes: layout.shapes.map(fileShape),
          showMasterShapes: layout.showMasterShapes,
          ...layouts[layout.id],
        })),
      },
    ],
  });
}

/** An Aurelis layout as a generated file's own layout copies it: same name and placeholders. */
export function aurelisLayoutTwin(layoutId: string): FixtureLayout {
  const layout = LAYOUTS.find(({ id }) => id === layoutId)!;
  return {
    sldLayoutId: 2147483649,
    name: layout.name,
    shapes: layout.shapes.filter(({ role }) => role).map(fileShape),
  };
}

/** With the file unless `file` is false; Office.js lists hidden shapes like the others. */
export function aurelisDeck(
  overrides: Partial<FakeDeck> = {},
  { file = true }: { file?: boolean } = {},
): FakeDeck {
  return {
    slides: ["256#", "257#"].map((id) => ({ id, shapes: [] })),
    masters: [
      {
        id: MASTER_ID,
        name: "Aurelis",
        shapes: MASTER.map(liveShape),
        layouts: LAYOUTS.map(
          (layout): FakeLayout => ({
            id: layout.id,
            name: layout.name,
            shapes: layout.shapes.map(liveShape),
          }),
        ),
      },
    ],
    ...(file ? { file: { bytes: aurelisFile() } } : {}),
    ...overrides,
  };
}
