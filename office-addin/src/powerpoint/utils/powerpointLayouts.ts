import {
  POWERPOINT_FILE_LIMITS,
  powerpointFileFailure,
  withPresentationFile,
} from "./powerpointFile";
import { packageFooter } from "./powerpointFooterRule";
import {
  FOOTER_KINDS,
  fitsDesignTools,
  layoutFrame,
  MAX_ZONE_TEXT,
  MAX_ZONES,
} from "./powerpointLayoutFrame";
import { layoutRoles } from "./powerpointLayoutRoles";
import { powerpointFitSetting, powerpointLimit } from "./powerpointLimits";
import {
  layoutTwin,
  officeFileId,
  readPptxLayouts,
  readPptxMasterThemes,
  TITLE_PLACEHOLDER_TYPES,
} from "./powerpointPackage";
import {
  fitItems,
  invalid,
  POWERPOINT_READ_MAX_BYTES,
} from "./powerpointReads";
import { powerpointErrorText, runPowerPoint } from "./powerpointRun";
import {
  capText,
  failed,
  jsonBytes,
  readEach,
  readingOrder,
} from "./powerpointShapeRead";
import { readDeclaredFooters } from "./powerpointTemplateFile";
import { placeholderCapacity } from "./powerpointTextFit";
import { unknownFace } from "./powerpointTextMetrics";

import type { Box, LayoutFrame, Size, Zone } from "./powerpointLayoutFrame";
import type {
  PptxLayout,
  PptxLayouts,
  PptxLayoutShape,
  PptxLayoutTwin,
  PptxMasterTheme,
  PptxTextStyle,
  PptxTheme,
} from "./powerpointPackage";
import type { PowerPointReadSupport } from "./powerpointReadSupport";
import type { MasterFooter } from "./powerpointTemplateFile";
import type {
  ClientToolCallContext,
  ClientToolExecutionResult,
} from "@erato/frontend/library";

const MAX_NAME_CHARACTERS = 60;
const MAX_REASON_CHARACTERS = 200;
/** Room the continuation fields take beside a full page. */
const CONTINUATION_BYTES = 400;
/** One layout's share of a detail page. */
const MAX_LAYOUT_BYTES = POWERPOINT_READ_MAX_BYTES - 4 * 1024;

/** In this order in a summary; the last four are on almost every layout and left out there. */
const TYPE_ABBREVIATIONS: Record<string, string> = {
  Title: "title",
  CenterTitle: "ctrTitle",
  VerticalTitle: "vTitle",
  Subtitle: "sub",
  Body: "body",
  VerticalBody: "vBody",
  Content: "content",
  VerticalContent: "vContent",
  Picture: "pic",
  OnlinePicture: "onlinePic",
  Chart: "chart",
  Table: "table",
  SmartArt: "smartArt",
  Media: "media",
  Cameo: "cameo",
  Unsupported: "other",
  Header: "hdr",
  Date: "dt",
  Footer: "ftr",
  SlideNumber: "num",
};
const NOT_SUMMARISED = new Set(["Header", "Date", "Footer", "SlideNumber"]);
const TYPE_KEY =
  "ctrTitle centred title, sub subtitle, content text or any object, pic picture, v… vertical, other a type PowerPoint does not name. Footer, date and slide-number placeholders are left out here.";
const ROLE_KEY =
  "role: what a layout is for, from its type and placeholders in the presentation file: title, agenda, section, content (title only), bullets (title and text), two_column, picture, closing, blank; null where the file does not tell.";
const FRAME_NOTE =
  "Inches. Pass a layout's frame unchanged to the design tools as frame, and its master's theme from the compact list as theme with source \"deck\". subtitle is the small text placeholder right under the title (null: the layout has none). background and colorMap, where present, are the layout's.";
const CAPACITY_NOTE =
  "textPt: the size a text placeholder's text takes; capacity: about the lines and characters it holds at that size, a cautious estimate where it names an unknownFace the pane has no measures for. Write text that fits: longer text is made smaller or refused.";

export interface ShapeRead {
  proxy: PowerPoint.Shape;
  id: string;
  name: string;
  shapeType: string;
  /** placeholderFormat.type; null for other shapes, or where the host cannot tell or refused. */
  type: string | null;
  box: Box;
}

const points = (value: number) => Math.round(value * 10) / 10;
const capName = (name: string) =>
  name.length > MAX_NAME_CHARACTERS
    ? `${name.slice(0, MAX_NAME_CHARACTERS)}…`
    : name;
export const placeholdersOf = <T extends { shapeType: string }>(shapes: T[]) =>
  shapes.filter((shape) => shape.shapeType === "Placeholder");

/** Each shape collection's shapes in collection order; null where PowerPoint refused. */
export async function readShapes(
  context: PowerPoint.RequestContext,
  collections: readonly PowerPoint.ShapeCollection[],
  typed: boolean,
  withBox: boolean,
): Promise<(ShapeRead[] | null)[]> {
  const paths = [
    "id",
    "name",
    "type",
    ...(withBox ? ["left", "top", "width", "height"] : []),
  ]
    .map((field) => `items/${field}`)
    .join(",");
  const lists = await readEach(context, collections, (shapes) => {
    shapes.load(paths);
    return () =>
      shapes.items.map(
        (shape): ShapeRead => ({
          proxy: shape,
          id: shape.id,
          name: shape.name,
          shapeType: shape.type,
          type: null,
          box: withBox
            ? {
                left: points(shape.left),
                top: points(shape.top),
                width: points(shape.width),
                height: points(shape.height),
              }
            : { left: 0, top: 0, width: 0, height: 0 },
        }),
      );
  });
  if (typed) {
    const placeholders = lists.flatMap((list) =>
      failed(list) ? [] : placeholdersOf(list),
    );
    const types = await readEach(context, placeholders, ({ proxy }) => {
      const format = proxy.placeholderFormat.load("type");
      return () => format.type;
    });
    placeholders.forEach((placeholder, i) => {
      const type = types[i];
      if (!failed(type)) placeholder.type = type;
    });
  }
  return lists.map((list) => (failed(list) ? null : list));
}

function summary(placeholders: ShapeRead[] | null, typed: boolean) {
  if (!placeholders) return "unread";
  if (!typed)
    return placeholders.length ? `placeholder×${placeholders.length}` : "";
  const counts = new Map<string, number>();
  for (const { type } of placeholders) {
    const key = type ?? "Unsupported";
    if (!NOT_SUMMARISED.has(key)) counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const known = Object.keys(TYPE_ABBREVIATIONS);
  return [...counts.entries()]
    .sort(([a], [b]) => {
      const rank = (type: string) =>
        known.includes(type) ? known.indexOf(type) : known.length;
      return rank(a) - rank(b);
    })
    .map(([type, count]) => {
      const short = TYPE_ABBREVIATIONS[type] ?? type;
      return count === 1 ? short : `${short}×${count}`;
    })
    .join(", ");
}

export interface LayoutEntry {
  master: PowerPoint.SlideMaster;
  layout: PowerPoint.SlideLayout;
}

export async function readAllLayouts(context: PowerPoint.RequestContext) {
  const masters = context.presentation.slideMasters.load("items/id,items/name");
  await context.sync();
  const lists = masters.items.map((master) =>
    master.layouts.load("items/id,items/name"),
  );
  await context.sync();
  const layouts: LayoutEntry[] = masters.items.flatMap((master, i) =>
    lists[i].items.map((layout) => ({ master, layout })),
  );
  return { masters: masters.items, layouts };
}

type MasterThemes =
  | { themes: PptxMasterTheme[]; layouts: PptxLayouts }
  | { reason: string };

const NO_FILE = "this PowerPoint does not hand over the presentation file";

/** The masters' themes and the listed layouts' structure, from the presentation file. */
async function readMasterThemes(
  support: PowerPointReadSupport,
  layoutIds: readonly string[],
  deadline: number,
): Promise<MasterThemes> {
  if (!support.presentationFile) return { reason: NO_FILE };
  const ids = layoutIds.flatMap((id) => officeFileId(id) ?? []);
  try {
    return await withPresentationFile(deadline, async (zip) => ({
      themes: await readPptxMasterThemes(zip),
      layouts: await readPptxLayouts(zip, ids),
    }));
  } catch (error) {
    return { reason: powerpointFileFailure(error) };
  }
}

/** By position only where the id does not have the file's form. */
function themeFields(
  masterId: string,
  index: number,
  masterCount: number,
  read: MasterThemes,
): { theme: PptxTheme | null; themeUnread?: string } {
  if ("reason" in read)
    return {
      theme: null,
      themeUnread: capText(read.reason, MAX_REASON_CHARACTERS),
    };
  const sldMasterId = officeFileId(masterId);
  const found = sldMasterId
    ? read.themes.find((entry) => entry.sldMasterId === sldMasterId)
    : read.themes.length === masterCount
      ? read.themes[index]
      : undefined;
  if (!found)
    return {
      theme: null,
      themeUnread:
        "this master is not in the presentation file as PowerPoint handed it over (added since the last save?)",
    };
  return found.theme
    ? { theme: found.theme }
    : {
        theme: null,
        themeUnread: capText(found.reason ?? "", MAX_REASON_CHARACTERS),
      };
}

interface ListedMaster {
  id: string;
  name: string;
  /** [id, name, placeholder summary, role] per layout. */
  rows: (string | null)[][];
}

async function readLayoutList(
  context: PowerPoint.RequestContext,
  support: PowerPointReadSupport,
): Promise<ListedMaster[]> {
  const { masters, layouts } = await readAllLayouts(context);
  const typed = support.placeholderRole;
  const placeholders = (
    await readShapes(
      context,
      layouts.map(({ layout }) => layout.shapes),
      typed,
      false,
    )
  ).map((list) => list && placeholdersOf(list));
  return masters.map((master) => {
    const own = layouts.flatMap((entry, i) =>
      entry.master === master ? [{ ...entry, i }] : [],
    );
    return {
      id: master.id,
      name: capName(master.name),
      rows: own.map(({ layout, i }) => [
        layout.id,
        capName(layout.name),
        summary(placeholders[i], typed),
        null,
      ]),
    };
  });
}

/**
 * Each listed layout's role from the file's type and placeholder boxes; null where the file was
 * not read or lacks the layout, as live types alone cannot tell a chapter from a closing slide.
 */
function withRoles(masters: ListedMaster[], read: MasterThemes) {
  if (!("layouts" in read)) return;
  const { layouts, slideSize } = read.layouts;
  for (const master of masters) {
    const saved = master.rows.map((row) =>
      layouts.get(officeFileId(row[0] ?? "") ?? ""),
    );
    const roles = layoutRoles(
      saved.map((layout) => ({
        type: layout?.type ?? null,
        placeholders:
          layout?.shapes.flatMap(({ placeholder, box }) =>
            placeholder
              ? [{ type: placeholder.type, ...(box ? { box } : {}) }]
              : [],
          ) ?? [],
      })),
      slideSize,
    );
    master.rows.forEach((row, i) => (row[3] = saved[i] ? roles[i] : null));
  }
}

/**
 * The layouts from `start` on, in master order, while the page stays under the read cap; a master
 * is listed with its theme on every page that has its layouts. A master without layouts sits at
 * the position of the next master's first layout.
 */
function listPage(
  masters: readonly ListedMaster[],
  themes: MasterThemes,
  typed: boolean,
  start: number,
): Record<string, unknown> {
  const layoutCount = masters.reduce((n, { rows }) => n + rows.length, 0);
  const listed: Record<string, unknown>[] = [];
  const result: Record<string, unknown> = {
    layoutCount,
    ...(start > 0 ? { startLayout: start } : {}),
    layoutFields: ["id", "name", "placeholders", "role"],
    roles: ROLE_KEY,
    placeholderTypes: typed
      ? TYPE_KEY
      : "This PowerPoint version does not tell placeholder types: counts only.",
    masters: listed,
    next: `For each placeholder's key, name, type and box, and each layout's frame for the design tools, call again with up to ${powerpointLimit("layouts_per_read")} layoutIds.`,
  };
  let index = 0;
  const items = masters.flatMap(
    (
      master,
      m,
    ): { m: number; index: number; row: (string | null)[] | null }[] => {
      const first = index;
      index += master.rows.length;
      return master.rows.length === 0
        ? [{ m, index: first, row: null }]
        : master.rows.map((row, i) => ({ m, index: first + i, row }));
    },
  );
  let bytes = jsonBytes(result) + CONTINUATION_BYTES;
  let taken = 0;
  let openMaster = -1;
  let openLayouts: (string | null)[][] = [];
  for (const { m, index: at, row } of items) {
    if (at < start) continue;
    const entry =
      openMaster !== m
        ? {
            id: masters[m].id,
            name: masters[m].name,
            ...themeFields(masters[m].id, m, masters.length, themes),
            layouts: [] as (string | null)[][],
          }
        : null;
    const cost =
      (entry ? jsonBytes(entry) + 1 : 0) + (row ? jsonBytes(row) + 1 : 0);
    if (taken > 0 && bytes + cost > POWERPOINT_READ_MAX_BYTES) {
      result.nextStartLayout = at;
      result.truncated = `Layouts ${at + 1}-${layoutCount} of ${layoutCount} were left out to keep this result small. Call again with startLayout=${at} to list them.`;
      break;
    }
    if (entry) {
      listed.push(entry);
      openMaster = m;
      openLayouts = entry.layouts;
    }
    if (row) {
      openLayouts.push(row);
      taken += 1;
    }
    bytes += cost;
  }
  return result;
}

type LiveShape = Omit<ShapeRead, "proxy">;

interface LiveLayout {
  id: string;
  name: string;
  master: { id: string; name: string };
  /** Null where PowerPoint refused them. */
  shapes: LiveShape[] | null;
  masterShapes: LiveShape[] | null;
}

export interface LayoutPlaceholder {
  /** "title", "idx:N" from the file, or type and rank ("body:2") where the file was not read. */
  key: string;
  name: string;
  type: string | null;
  box: Box;
  /** <p:ph idx>, known only from the file. */
  idx?: number;
  /** The placeholder's own text in the layout (a footer's, a prompt), known only from the file. */
  text?: string;
  /** The text style a slide's placeholder inherits, known only from the file. */
  style?: PptxTextStyle;
}

export interface LayoutAnalysis {
  id: string;
  name: string;
  master: { id: string; name: string };
  /** In collection order; null where PowerPoint refused the layout's shapes. */
  placeholders: LayoutPlaceholder[] | null;
  slideSize: Size | null;
  frame: LayoutFrame | null;
  /** The layout in OOXML values; null where the file was not read. */
  twin: PptxLayoutTwin | null;
  /** The keep-out zones behind the frame, in points. */
  zones: Zone[];
  /** The footer, date and slide-number types a slide added from it shows; [] where the file was not read. */
  shownFooters: string[];
  /** What its master's slides and layouts in the file say about the footer; null where not read. */
  masterFooter: MasterFooter | null;
  notes: string[];
}

/** Analyses by layout id. */
export type LayoutAnalyses = Map<string, LayoutAnalysis>;

const withoutProxy = (list: ShapeRead[] | null): LiveShape[] | null =>
  list && list.map(({ proxy: _proxy, ...shape }) => shape);

async function readLiveLayouts(
  context: PowerPoint.RequestContext,
  support: PowerPointReadSupport,
  layoutIds: readonly string[],
) {
  const { layouts } = await readAllLayouts(context);
  const found = layoutIds.flatMap((id) => {
    const entry = layouts.find(({ layout }) => layout.id === id);
    return entry ? [entry] : [];
  });
  const masters = [...new Set(found.map(({ master }) => master))];
  const lists = await readShapes(
    context,
    [
      ...found.map(({ layout }) => layout.shapes),
      ...masters.map((master) => master.shapes),
    ],
    support.placeholderRole,
    true,
  );
  const [size] = support.slideSize
    ? await readEach(context, [context.presentation], (presentation) => {
        const setup = presentation.pageSetup.load("slideWidth,slideHeight");
        return () => ({
          width: points(setup.slideWidth),
          height: points(setup.slideHeight),
        });
      })
    : [];
  return {
    slideSize: size && !failed(size) ? size : null,
    layouts: found.map(
      ({ master, layout }, i): LiveLayout => ({
        id: layout.id,
        name: layout.name,
        master: { id: master.id, name: master.name },
        shapes: withoutProxy(lists[i]),
        masterShapes: withoutProxy(
          lists[found.length + masters.indexOf(master)],
        ),
      }),
    ),
    notFound: layoutIds.filter(
      (id) => !layouts.some(({ layout }) => layout.id === id),
    ),
  };
}

type FileLayouts =
  | {
      read: PptxLayouts;
      /** By sldMasterId: what the master's slides and layouts in the file say about the footer. */
      footers: Map<string, MasterFooter>;
    }
  | { reason: string };

async function readFileLayouts(
  support: PowerPointReadSupport,
  layoutIds: readonly string[],
  masterIds: readonly string[],
  deadline: number,
): Promise<FileLayouts> {
  if (!support.presentationFile) return { reason: NO_FILE };
  const ids = layoutIds.flatMap((id) => officeFileId(id) ?? []);
  const masters = masterIds.flatMap((id) => officeFileId(id) ?? []);
  try {
    return await withPresentationFile(deadline, async (zip) => ({
      read: await readPptxLayouts(zip, ids),
      footers:
        masters.length > 0
          ? await readDeclaredFooters(zip, masters)
          : new Map<string, MasterFooter>(),
    }));
  } catch (error) {
    return { reason: powerpointFileFailure(error) };
  }
}

/** By id and name; else the next shape of that name in the file, since live and file ids may differ. */
function savedShapes<T extends { id: string; name: string }>(
  live: readonly T[],
  saved: readonly PptxLayoutShape[],
): Map<T, PptxLayoutShape> {
  const map = new Map<T, PptxLayoutShape>();
  const used = new Set<PptxLayoutShape>();
  for (const shape of live) {
    const same = saved.find((s) => s.id === shape.id && s.name === shape.name);
    if (same && !used.has(same)) {
      map.set(shape, same);
      used.add(same);
    }
  }
  for (const shape of live) {
    if (map.has(shape)) continue;
    const named = saved.find((s) => !used.has(s) && s.name === shape.name);
    if (named) {
      map.set(shape, named);
      used.add(named);
    }
  }
  return map;
}

export function rankKey(type: string | null, rank: number) {
  if (type && TITLE_PLACEHOLDER_TYPES.has(type)) return "title";
  return `${type ? (TYPE_ABBREVIATIONS[type] ?? type) : "placeholder"}:${rank}`;
}

/**
 * The keys add_slide fills a layout's placeholders by, given in collection order: type and rank,
 * as the validation ranks them, so each is accepted whether or not the file was read. Footer,
 * date and slide-number placeholders are left out, as in the layout list.
 */
export function fillKeys(placeholders: readonly { type: string | null }[]) {
  const ranks = new Map<string | null, number>();
  return placeholders.flatMap(({ type }) => {
    const rank = (ranks.get(type) ?? 0) + 1;
    ranks.set(type, rank);
    return type && NOT_SUMMARISED.has(type) ? [] : [rankKey(type, rank)];
  });
}

const zoneKind = (type: string, picture = false) =>
  picture || type === "Image" || type === "Graphic"
    ? "picture"
    : type === "Line"
      ? "line"
      : type === "Group"
        ? "group"
        : "shape";

function graphics(
  live: LiveShape[] | null,
  saved: readonly PptxLayoutShape[],
): Zone[] {
  if (!live)
    return saved.flatMap((shape) =>
      !shape.placeholder && !shape.hidden && shape.box
        ? [
            {
              box: shape.box,
              kind: zoneKind(shape.type, shape.picture),
              name: shape.name,
            },
          ]
        : [],
    );
  const map = savedShapes(live, saved);
  return live.flatMap((shape) => {
    const file = map.get(shape);
    return shape.shapeType === "Placeholder" || file?.hidden
      ? []
      : [
          {
            box: shape.box,
            kind: zoneKind(shape.shapeType, file?.picture),
            name: shape.name,
          },
        ];
  });
}

function placeholdersWithKeys(
  live: LiveShape[] | null,
  saved: PptxLayout | undefined,
): LayoutPlaceholder[] | null {
  if (!live)
    return saved
      ? saved.shapes.flatMap((shape) =>
          shape.placeholder && shape.box
            ? [
                {
                  key: shape.placeholder.key,
                  name: shape.name,
                  type: shape.placeholder.type,
                  box: shape.box,
                  idx: shape.placeholder.idx,
                  ...(shape.placeholder.text
                    ? { text: shape.placeholder.text }
                    : {}),
                  ...(shape.placeholder.style
                    ? { style: shape.placeholder.style }
                    : {}),
                },
              ]
            : [],
        )
      : null;
  const placeholders = placeholdersOf(live);
  const map = savedShapes(placeholders, saved?.shapes ?? []);
  const ranks = new Map<string | null, number>();
  return placeholders.map((shape) => {
    const saved = map.get(shape);
    const file = saved?.placeholder;
    const type = shape.type ?? file?.type ?? null;
    const rank = (ranks.get(type) ?? 0) + 1;
    ranks.set(type, rank);
    // Unmeasured whether every host gives a placeholder that takes the master's position a real box.
    const box =
      shape.box.width > 0 && shape.box.height > 0
        ? shape.box
        : (saved?.box ?? shape.box);
    return {
      key: file?.key ?? rankKey(type, rank),
      name: shape.name,
      type,
      box,
      ...(file ? { idx: file.idx } : {}),
      ...(file?.text ? { text: file.text } : {}),
      ...(file?.style ? { style: file.style } : {}),
    };
  });
}

/**
 * Live boxes where the host reads them; the file says which placeholder is which (idx), which
 * shapes are hidden, and whether the layout shows the master's graphics.
 */
function analyse(
  live: LiveLayout,
  liveSlideSize: Size | null,
  file: FileLayouts,
): LayoutAnalysis {
  const notes: string[] = [];
  const sldLayoutId = officeFileId(live.id);
  const saved =
    "read" in file && sldLayoutId
      ? file.read.layouts.get(sldLayoutId)
      : undefined;
  if (!saved)
    notes.push(
      `${"reason" in file ? `The presentation file was not read (${file.reason})` : "This layout is not in the presentation file as PowerPoint handed it over (added since the last save?)"}: placeholder keys go by type and rank, the frame names no subtitle, and the master's graphics count even on layouts that hide them.`,
    );
  const slideSize =
    liveSlideSize ?? ("read" in file ? file.read.slideSize : null);
  const placeholders = placeholdersWithKeys(live.shapes, saved);
  const zones = [
    ...graphics(live.shapes, saved?.shapes ?? []),
    ...(saved?.showMasterShapes === false
      ? []
      : graphics(live.masterShapes, saved?.masterShapes ?? [])),
  ];
  const twin = saved ? layoutTwin(saved) : null;
  const masterFooter =
    "footers" in file
      ? (file.footers.get(officeFileId(live.master.id) ?? "") ?? null)
      : null;
  const base = {
    id: live.id,
    name: live.name,
    master: live.master,
    placeholders,
    slideSize,
    twin,
    shownFooters: saved?.shownFooters ?? [],
    masterFooter,
  };
  if (!slideSize || !placeholders) {
    notes.push(
      slideSize
        ? "No frame: PowerPoint refused to read this layout's shapes."
        : "No frame: this PowerPoint does not tell the slide size.",
    );
    return { ...base, frame: null, zones: [], notes };
  }
  // A frame's footer carries the deck's declared footer, never the layout's sample text, and its
  // date no literal text.
  const declared = packageFooter(masterFooter?.footer);
  const framed = placeholders.map(({ text, style: _style, ...placeholder }) =>
    placeholder.type === "Footer"
      ? { ...placeholder, ...(declared ? { text: declared } : {}) }
      : placeholder.type === "Date"
        ? placeholder
        : { ...placeholder, ...(text ? { text } : {}) },
  );
  const computed = layoutFrame(
    slideSize,
    framed,
    zones,
    new Set(saved?.shownFooters),
  );
  if (!computed.frame)
    notes.push(
      "No frame: PowerPoint gave a title or text placeholder no position, and the presentation file did not supply it.",
    );
  if (computed.zonesLeftOut > 0)
    notes.push(
      `${computed.zonesLeftOut} smaller keep-out areas were left out; the design tools take ${MAX_ZONES}.`,
    );
  if (computed.footerTextsTooLong > 0)
    notes.push(
      `A footer or date text over ${MAX_ZONE_TEXT} characters gets no idx in keepOut: slides made in that frame leave the footer out.`,
    );
  const layout = twin && fitsDesignTools(twin) ? twin : null;
  if (computed.frame && twin && !layout)
    notes.push(
      "A frame without layout: the design tools do not take that layout's name, type or placeholders, so a slide made in it brings a layout of its own.",
    );
  return {
    ...base,
    frame: computed.frame
      ? {
          ...computed.frame,
          ...(layout ? { layout } : {}),
          ...(saved?.background ? { background: saved.background } : {}),
          ...(saved?.colorMap ? { colorMap: saved.colorMap } : {}),
        }
      : null,
    zones: computed.zones,
    notes,
  };
}

/** Lower placeholders are left out where one layout would take more than its share of the page. */
function layoutOut(analysis: LayoutAnalysis): Record<string, unknown> {
  const placeholders = analysis.placeholders
    ? readingOrder(analysis.placeholders).map(
        ({ key, name, type, box, style }) => ({
          key,
          name: capName(name),
          type: type ?? "unknown",
          boxPt: box,
          ...(style && !(type && FOOTER_KINDS[type])
            ? {
                textPt: style.size,
                capacity: {
                  ...placeholderCapacity(
                    style,
                    box,
                    powerpointFitSetting("slack_lines"),
                  ),
                  ...(unknownFace(style.face)
                    ? { unknownFace: style.face }
                    : {}),
                },
              }
            : {}),
        }),
      )
    : null;
  const out = {
    id: analysis.id,
    name: capName(analysis.name),
    master: { id: analysis.master.id, name: capName(analysis.master.name) },
    ...(placeholders
      ? { placeholders }
      : { unread: "PowerPoint refused to read this layout's shapes." }),
    frame: analysis.frame,
  };
  if (!placeholders || jsonBytes(out) <= MAX_LAYOUT_BYTES) return out;
  const kept: typeof placeholders = [];
  let bytes = jsonBytes({ ...out, placeholders: [] }) + CONTINUATION_BYTES;
  for (const placeholder of placeholders) {
    bytes += jsonBytes(placeholder) + 1;
    if (bytes > MAX_LAYOUT_BYTES) break;
    kept.push(placeholder);
  }
  return {
    ...out,
    placeholders: kept,
    placeholdersLeftOut: `${placeholders.length - kept.length} lower placeholders were left out to keep this result small; the frame counts them.`,
  };
}

/** Each found layout's analysis, in the order asked; `cache` keeps them for later calls. */
export async function analyseLayouts(
  support: PowerPointReadSupport,
  layoutIds: readonly string[],
  deadline: number,
  cache?: LayoutAnalyses,
): Promise<{ analyses: LayoutAnalysis[]; notFound: string[] }> {
  const live = await runPowerPoint((context) =>
    readLiveLayouts(context, support, layoutIds),
  );
  const file: FileLayouts =
    live.layouts.length > 0
      ? await readFileLayouts(
          support,
          live.layouts.map(({ id }) => id),
          [...new Set(live.layouts.map(({ master }) => master.id))],
          deadline,
        )
      : { reason: "no layout asked for" };
  const analyses = live.layouts.map((layout) =>
    analyse(layout, live.slideSize, file),
  );
  for (const analysis of analyses) cache?.set(analysis.id, analysis);
  return { analyses, notFound: live.notFound };
}

/** The cached analyses, and fresh ones for the rest; a layout the deck does not have is left out. */
export async function layoutAnalyses(
  support: PowerPointReadSupport,
  layoutIds: readonly string[],
  deadline: number,
  cache: LayoutAnalyses,
): Promise<LayoutAnalyses> {
  const missing = [...new Set(layoutIds)].filter((id) => !cache.has(id));
  if (missing.length > 0)
    await analyseLayouts(support, missing, deadline, cache);
  return new Map(
    layoutIds.flatMap((id) => {
      const analysis = cache.get(id);
      return analysis ? [[id, analysis] as const] : [];
    }),
  );
}

const MAX_CACHED_REQUESTS = 4;
const requestCaches = new Map<string, LayoutAnalyses>();

/**
 * The layout analyses of one request, so its corrected submissions do not read the file again.
 * Kept for the last few requests only: a master edited between requests is read afresh.
 */
export function layoutAnalysesForRequest(messageId: string): LayoutAnalyses {
  let cache = requestCaches.get(messageId);
  if (!cache) {
    cache = new Map();
    requestCaches.set(messageId, cache);
    while (requestCaches.size > MAX_CACHED_REQUESTS)
      requestCaches.delete(requestCaches.keys().next().value!);
  }
  return cache;
}

export function forgetLayoutAnalysesForTests(): void {
  requestCaches.clear();
}

/** The frames handed out here are what a later change in the request is checked against. */
async function layoutDetail(
  support: PowerPointReadSupport,
  layoutIds: string[],
  deadline: number,
  cache: LayoutAnalyses | undefined,
): Promise<Record<string, unknown>> {
  const { analyses, notFound } = await analyseLayouts(
    support,
    layoutIds,
    deadline,
    cache,
  );
  const notes = [...new Set(analyses.flatMap((analysis) => analysis.notes))];
  const size = analyses.find((analysis) => analysis.slideSize)?.slideSize;
  const result: Record<string, unknown> = {
    ...(size ? { slideSizePt: size } : {}),
    ...(!support.placeholderRole
      ? {
          placeholderTypes:
            "This PowerPoint version does not tell placeholder types.",
        }
      : {}),
    frames: FRAME_NOTE,
    ...(analyses.some((analysis) =>
      analysis.placeholders?.some((placeholder) => placeholder.style),
    )
      ? { capacity: CAPACITY_NOTE }
      : {}),
    layouts: [],
    ...(notes.length > 0 ? { notes } : {}),
    ...(notFound.length > 0
      ? {
          notFound,
          hint: "Call without layoutIds for the current layout ids.",
        }
      : {}),
  };
  const { taken } = fitItems(
    result,
    "layouts",
    analyses.map(layoutOut),
    POWERPOINT_READ_MAX_BYTES - CONTINUATION_BYTES,
  );
  if (taken < analyses.length) {
    result.nextLayoutIds = analyses.slice(taken).map(({ id }) => id);
    result.truncated = `${analyses.length - taken} layouts were left out to keep this result small. Call again with layoutIds set to nextLayoutIds.`;
  }
  return result;
}

interface LayoutsInput {
  layoutIds: string[] | null;
  startLayout: number;
}

function parseInput(
  rawInput: unknown,
): LayoutsInput | { error: ClientToolExecutionResult } {
  const input =
    rawInput && typeof rawInput === "object"
      ? (rawInput as Record<string, unknown>)
      : {};
  const start = input.startLayout ?? 0;
  if (typeof start !== "number" || !Number.isInteger(start) || start < 0)
    return {
      error: invalid(
        "/startLayout",
        "startLayout must be an integer from 0: nextStartLayout from the previous list, or null.",
      ),
    };
  const value = input.layoutIds;
  if (value === undefined || value === null)
    return { layoutIds: null, startLayout: start };
  if (
    !Array.isArray(value) ||
    value.some((id) => typeof id !== "string" || id.length === 0)
  )
    return {
      error: invalid(
        "/layoutIds",
        "layoutIds must be layout ids from powerpoint_read_layouts, or null.",
      ),
    };
  const ids = [...new Set(value as string[])];
  const max = powerpointLimit("layouts_per_read");
  if (ids.length > max)
    return {
      error: invalid(
        "/layoutIds",
        `At most ${max} layoutIds per call; ask for the rest in another call.`,
      ),
    };
  return { layoutIds: ids.length > 0 ? ids : null, startLayout: start };
}

/**
 * The executor of `powerpoint_read_layouts`. Without layoutIds: the masters' layouts as compact
 * rows from startLayout on, plus each listed master's theme from the presentation file. With
 * layoutIds: each layout's placeholders with keys and its frame for the design tools.
 */
export async function readPowerPointLayouts(
  support: PowerPointReadSupport,
  rawInput: unknown,
  context?: ClientToolCallContext,
): Promise<ClientToolExecutionResult> {
  const input = parseInput(rawInput);
  if ("error" in input) return input.error;
  const deadline = Date.now() + POWERPOINT_FILE_LIMITS.fileDeadlineMs;
  try {
    if (input.layoutIds)
      return {
        ok: true,
        result: await layoutDetail(
          support,
          input.layoutIds,
          deadline,
          context ? layoutAnalysesForRequest(context.messageId) : undefined,
        ),
      };
    const masters = await runPowerPoint((context) =>
      readLayoutList(context, support),
    );
    const themes = await readMasterThemes(
      support,
      masters.flatMap((master) => master.rows.map((row) => row[0] ?? "")),
      deadline,
    );
    withRoles(masters, themes);
    return {
      ok: true,
      result: listPage(
        masters,
        themes,
        support.placeholderRole,
        input.startLayout,
      ),
    };
  } catch (error) {
    return {
      ok: false,
      error: `PowerPoint could not read the layouts: ${powerpointErrorText(error)}`,
    };
  }
}
