import {
  buildPptx,
  chartFrame,
  chartXml,
  group,
  line,
  pic,
  smartArtDataXml,
  smartArtFrame,
  sp,
  table,
} from "./pptxFixture";

import type { FakeDeck, FakeShape, FakeSlide } from "./fakePowerPoint";
import type { Box, ChartSpec, FixtureSlide, SmartArtNode } from "./pptxFixture";

/**
 * A fictive deck from one spec, as the live fake and as the .pptx file, so the deck read's file
 * stage finds the slides on screen in the file. Paragraphs are a list; "\v" inside one is a line
 * break.
 */
export type DeckShapeSpec =
  | {
      kind: "text";
      id: string;
      /** Office.js placeholder role; absent for a text box or a plain shape. */
      role?: string;
      shape?: "TextBox" | "GeometricShape";
      paragraphs: string[];
      levels?: number[];
      bullets?: (string | undefined)[];
      box?: Box;
      name?: string;
      visible?: boolean;
    }
  | {
      kind: "table";
      id: string;
      rows: string[][];
      box?: Box;
      placeholder?: boolean;
    }
  | {
      kind: "chart";
      id: string;
      chart: ChartSpec;
      box?: Box;
      link?: "external" | "embedded";
    }
  | { kind: "smartArt"; id: string; nodes: SmartArtNode[]; box?: Box }
  | {
      kind: "picture";
      id: string;
      box?: Box;
      alt?: string;
      name?: string;
      decorative?: boolean;
      /** A picture inside a chart placeholder. */
      inChartPlaceholder?: boolean;
      media?: "video" | "audio";
    }
  | { kind: "group"; id: string; children: DeckShapeSpec[]; box?: Box }
  | { kind: "line"; id: string; box?: Box }
  | {
      kind: "footer" | "date" | "slideNumber";
      id: string;
      text: string;
      box?: Box;
    };

export interface DeckSlideSpec {
  sldId: number;
  layout?: string;
  master?: string;
  hidden?: boolean;
  notes?: string;
  shapes: DeckShapeSpec[];
}

const XML_TYPES: Record<string, string> = {
  Title: "title",
  CenterTitle: "ctrTitle",
  Subtitle: "subTitle",
  Body: "body",
  Content: "obj",
  Picture: "pic",
};

export const deckSlideId = (sldId: number) => `${sldId}#${7000 + sldId}`;

const DEFAULT_BOX: Box = { left: 40, top: 40, width: 200, height: 60 };

function liveShape(spec: DeckShapeSpec, slideNumber: number): FakeShape {
  const box = spec.box ?? DEFAULT_BOX;
  const base = {
    id: spec.id,
    left: box.left,
    top: box.top,
    width: box.width ?? 100,
    height: box.height ?? 50,
  };
  switch (spec.kind) {
    case "text":
      return {
        ...base,
        name: spec.name,
        type: spec.role ? "Placeholder" : (spec.shape ?? "TextBox"),
        ...(spec.role ? { role: spec.role } : {}),
        text: spec.paragraphs.join("\r"),
        ...(spec.levels || spec.bullets
          ? {
              paragraphs: spec.paragraphs.map((_, i) => ({
                level: spec.levels?.[i] ?? 1,
                ...(spec.bullets?.[i] ? { bullet: spec.bullets[i] } : {}),
              })),
            }
          : {}),
        ...(spec.visible === false ? { visible: false } : {}),
      };
    case "table":
      return spec.placeholder
        ? {
            ...base,
            type: "Placeholder",
            role: "Table",
            holds: "Table",
            table: spec.rows.map((row) => [...row]),
          }
        : { ...base, type: "Table", table: spec.rows.map((row) => [...row]) };
    case "chart":
      return { ...base, type: "Chart", name: `Chart ${spec.id}` };
    case "smartArt":
      return { ...base, type: "SmartArt" };
    case "picture":
      return spec.inChartPlaceholder
        ? {
            ...base,
            type: "Placeholder",
            role: "Chart",
            holds: "Image",
            name: spec.name,
            altTextDescription: spec.alt,
          }
        : {
            ...base,
            type: spec.media ? "Media" : "Image",
            name: spec.name,
            altTextDescription: spec.alt,
            isDecorative: spec.decorative,
          };
    case "group":
      return {
        ...base,
        type: "Group",
        children: spec.children.map((child) => liveShape(child, slideNumber)),
      };
    case "line":
      return { ...base, type: "Line" };
    case "footer":
      return { ...base, type: "Placeholder", role: "Footer", text: spec.text };
    case "date":
      return { ...base, type: "Placeholder", role: "Date", text: spec.text };
    case "slideNumber":
      return {
        ...base,
        type: "Placeholder",
        role: "SlideNumber",
        text: String(slideNumber),
      };
  }
}

function fileShape(
  spec: DeckShapeSpec,
  parts: Pick<FixtureSlide, "charts" | "smartArt" | "chartLinks">,
): string {
  const box = spec.box ?? DEFAULT_BOX;
  switch (spec.kind) {
    case "text":
      return sp(spec.id, spec.paragraphs.join("\n"), box, {
        ...(spec.name ? { name: spec.name } : {}),
        ...(spec.role ? { placeholder: XML_TYPES[spec.role] ?? "body" } : {}),
        textBox: !spec.role && spec.shape !== "GeometricShape",
      });
    case "table":
      return table(
        spec.id,
        spec.rows,
        box,
        spec.placeholder ? "tbl" : undefined,
      );
    case "chart": {
      const relId = `rIdChart${spec.id}`;
      parts.charts![relId] = chartXml({
        ...spec.chart,
        workbook: spec.link !== undefined,
      });
      if (spec.link) parts.chartLinks![relId] = spec.link;
      return chartFrame(spec.id, relId, box);
    }
    case "smartArt": {
      const relId = `rIdData${spec.id}`;
      parts.smartArt![relId] = smartArtDataXml(spec.nodes);
      return smartArtFrame(spec.id, relId, box);
    }
    case "picture":
      return pic(spec.id, box, spec.name ?? `Picture ${spec.id}`, {
        ...(spec.inChartPlaceholder ? { placeholder: "chart" } : {}),
        ...(spec.media ? { media: spec.media } : {}),
      });
    case "group":
      return group(
        spec.id,
        box,
        spec.children.map((child) => fileShape(child, parts)),
      );
    case "line":
      return line(spec.id, box);
    case "footer":
      return sp(spec.id, spec.text, box, { placeholder: "ftr" });
    case "date":
      return sp(spec.id, spec.text, box, { placeholder: "dt" });
    case "slideNumber":
      return sp(spec.id, "{slide}", box, { placeholder: "sldNum" });
  }
}

export function fileSlide(spec: DeckSlideSpec): FixtureSlide {
  const parts: Pick<FixtureSlide, "charts" | "smartArt" | "chartLinks"> = {
    charts: {},
    smartArt: {},
    chartLinks: {},
  };
  const shapes = spec.shapes.map((shape) => fileShape(shape, parts));
  return {
    sldId: spec.sldId,
    hidden: spec.hidden,
    ...(spec.notes !== undefined ? { notes: spec.notes } : {}),
    shapes,
    ...parts,
  };
}

export function liveSlide(spec: DeckSlideSpec, position: number): FakeSlide {
  return {
    id: deckSlideId(spec.sldId),
    layout: spec.layout ?? "Title and Content",
    master: spec.master ?? "Office Theme",
    shapes: spec.shapes.map((shape) => liveShape(shape, position)),
  };
}

/**
 * The live deck and its saved file, with each slide's one-slide export. `sections` are written to
 * the file by sldId.
 */
export function buildDeck(
  slides: DeckSlideSpec[],
  {
    sections,
    overrides = {},
  }: {
    sections?: { name: string; sldIds: number[] }[];
    overrides?: Partial<FakeDeck>;
  } = {},
): FakeDeck {
  const files = slides.map(fileSlide);
  return {
    slides: slides.map((spec, i) => liveSlide(spec, i + 1)),
    file: { bytes: buildPptx(files, { sections }) },
    slideExports: Object.fromEntries(
      slides.map((spec, i) => [deckSlideId(spec.sldId), buildPptx([files[i]])]),
    ),
    slideWidth: 960,
    slideHeight: 540,
    ...overrides,
  };
}
