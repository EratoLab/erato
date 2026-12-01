import { buildPptx, group, line, ph, pic, sp } from "./pptxFixture";

import type { FakeDeck, FakeShape } from "./fakePowerPoint";

/**
 * A corporate master shaped like the customer's 97-layout one: a logo and a short rule at the
 * bottom right, an invisible frame larger than the slide, guide marks off the slide, and layouts
 * whose placeholders take the master's position. One spec gives the live shapes and the file.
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
}

const OOXML: Record<string, string | null> = {
  Title: "title",
  Body: "body",
  Content: null,
  Footer: "ftr",
  SlideNumber: "sldNum",
};

export const MASTER_ID = "2147483648#2908289500";
export const CONTENT_LAYOUT_ID = "2147483650#3166823547";
export const AGENDA_LAYOUT_ID = "2147483697#1802775101";
export const WIDE_LAYOUT_ID = "2147483651#4022109";

const MASTER: ShapeSpec[] = [
  {
    id: "2",
    name: "Title Placeholder 1",
    role: "Title",
    box: [54, 48, 850, 26],
  },
  {
    id: "3",
    name: "Text Placeholder 2",
    role: "Body",
    idx: 1,
    box: [54, 140, 850, 326],
  },
  {
    id: "5",
    name: "Footer Placeholder 4",
    role: "Footer",
    idx: 3,
    box: [92, 492, 388, 22],
  },
  {
    id: "6",
    name: "Slide Number Placeholder 5",
    role: "SlideNumber",
    idx: 4,
    box: [54, 492, 12, 22],
  },
  {
    id: "20",
    name: "transp. Rahmen",
    type: "GeometricShape",
    box: [-430, -53, 1820, 647],
  },
  { id: "9", name: "Marker", type: "Group", box: [-21, 48, 19, 13] },
  { id: "30", name: "Logo", type: "Image", box: [790, 482, 124, 42] },
  { id: "44", name: "Rule", type: "Line", box: [72, 502, 14, 0] },
  {
    id: "45",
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
    name: "1x Content | white",
    shapes: [
      {
        id: "2",
        name: "Titel 1",
        role: "Title",
        box: [54, 48, 850, 26],
        inherits: true,
      },
      {
        id: "8",
        name: "Textplatzhalter 7",
        role: "Body",
        idx: 13,
        box: [54, 88, 850, 20],
      },
      {
        id: "3",
        name: "Inhaltsplatzhalter 2",
        role: "Content",
        idx: 1,
        box: [54, 140, 850, 326],
        inherits: true,
      },
      {
        id: "5",
        name: "Foliennummernplatzhalter 4",
        role: "SlideNumber",
        idx: 15,
        box: [54, 492, 12, 22],
      },
      {
        id: "6",
        name: "Fußzeilenplatzhalter 5",
        role: "Footer",
        idx: 16,
        box: [92, 492, 388, 22],
        inherits: true,
      },
    ],
  },
  {
    id: AGENDA_LAYOUT_ID,
    name: "Agenda max. 12 | white",
    showMasterShapes: false,
    shapes: [
      { id: "2", name: "Titel 1", role: "Title", box: [54, 48, 417, 40] },
      ...[
        [24, 83, 140],
        [25, 54, 140],
        [26, 83, 191],
        [27, 54, 191],
      ].map(
        ([idx, left, top], i): ShapeSpec => ({
          id: String(8 + i),
          name: "Textplatzhalter 7",
          role: "Body",
          idx,
          box: [left, top, left === 54 ? 20 : 340, 37],
        }),
      ),
      {
        id: "3",
        name: "Fußzeilenplatzhalter 2",
        role: "Footer",
        idx: 10,
        box: [92, 492, 326, 22],
      },
      {
        id: "22",
        name: "Gruppieren 21",
        type: "Group",
        box: [790, 482, 124, 42],
      },
    ],
  },
  {
    id: WIDE_LAYOUT_ID,
    name: "Wide text",
    shapes: [
      { id: "2", name: "Title 1", role: "Title", box: [54, 48, 850, 26] },
      { id: "3", name: "Body", role: "Body", idx: 1, box: [54, 140, 860, 370] },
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
        spec.id === "22"
          ? [pic(`${spec.id}1`, { left: 0, top: 0, width, height })]
          : [],
        1,
        spec.name,
      );
    default:
      return sp(spec.id, "", box, { name: spec.name, hidden: spec.hidden });
  }
}

export function corporateFile(): Uint8Array {
  return buildPptx([], {
    slideSize: { width: 960, height: 540 },
    masters: [
      {
        sldMasterId: 2147483648,
        shapes: MASTER.map(fileShape),
        layouts: LAYOUTS.map((layout) => ({
          sldLayoutId: Number(layout.id.split("#")[0]),
          name: layout.name,
          shapes: layout.shapes.map(fileShape),
          showMasterShapes: layout.showMasterShapes,
        })),
      },
    ],
  });
}

/** With the file unless `file` is false; Office.js lists hidden shapes like the others. */
export function corporateDeck(
  overrides: Partial<FakeDeck> = {},
  { file = true }: { file?: boolean } = {},
): FakeDeck {
  return {
    slides: ["256#", "257#"].map((id) => ({ id, shapes: [] })),
    masters: [
      {
        id: MASTER_ID,
        name: "Corporate",
        shapes: MASTER.map(liveShape),
        layouts: LAYOUTS.map((layout) => ({
          id: layout.id,
          name: layout.name,
          shapes: layout.shapes.map(liveShape),
        })),
      },
    ],
    ...(file ? { file: { bytes: corporateFile() } } : {}),
    ...overrides,
  };
}
