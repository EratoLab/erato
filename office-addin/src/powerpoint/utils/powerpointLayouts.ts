import {
  POWERPOINT_FILE_LIMITS,
  powerpointFileFailure,
  withPresentationFile,
} from "./powerpointFile";
import { layoutFrame, slideChecks } from "./powerpointLayoutFrame";
import {
  readPptxLayouts,
  readPptxMasterThemes,
  TITLE_PLACEHOLDER_TYPES,
} from "./powerpointPackage";
import { invalid, positions } from "./powerpointReads";
import { runPowerPoint } from "./powerpointRun";
import { failed, readEach, readingOrder } from "./powerpointShapeRead";
import {
  elapsedSince,
  officeErrorDetail,
  oncePerCall,
} from "./powerpointWriteCall";

import type { Box, LayoutFrame, Size, Zone } from "./powerpointLayoutFrame";
import type {
  PptxLayout,
  PptxLayouts,
  PptxLayoutShape,
  PptxMasterTheme,
  PptxTheme,
} from "./powerpointPackage";
import type {
  PowerPointReadSupport,
  PowerPointRequirementCheck,
} from "./powerpointReadSupport";
import type { ClientToolExecutionResult } from "@erato/frontend/library";

/** ERMAIN-1372 spike: what this host can do with slide masters and layouts. */
export interface LayoutSupport {
  /** slideMasters, layouts and slides.add (1.3). */
  layouts: boolean;
  /** A layout's, a master's and a slide's shapes with name, type, box and text (1.4). */
  shapes: boolean;
  /** placeholderFormat.type (1.8). */
  placeholderTypes: boolean;
  /** slide.moveTo (1.8). */
  moveSlides: boolean;
  /** slide.applyLayout (1.8). */
  applyLayout: boolean;
}

export function layoutSupport(
  isSetSupported: PowerPointRequirementCheck,
): LayoutSupport {
  const has = (version: string) => {
    try {
      return isSetSupported("PowerPointApi", version) === true;
    } catch {
      return false;
    }
  };
  const layouts = has("1.3");
  return {
    layouts,
    shapes: layouts && has("1.4"),
    placeholderTypes: has("1.8"),
    moveSlides: has("1.8"),
    applyLayout: layouts && has("1.8"),
  };
}

export function currentLayoutSupport(): LayoutSupport {
  return layoutSupport(
    (name, version) =>
      globalThis.Office?.context?.requirements?.isSetSupported(name, version) ??
      false,
  );
}

export const MAX_DETAIL_LAYOUTS = 8;
const MAX_FILLS = 30;
const MAX_NAME_CHARACTERS = 60;
/** The compact list's cap; a master of about 100 layouts takes about 8k. */
const MAX_LIST_CHARACTERS = 20_000;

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
/** These hold a picture, chart, table, SmartArt or media, never text. */
const NO_TEXT_TYPES = new Set([
  "Picture",
  "OnlinePicture",
  "Chart",
  "Table",
  "SmartArt",
  "Media",
  "Cameo",
]);
const FRAME_NOTE =
  "Inches. Pass a layout's frame unchanged to the design tools as frame, with its master's theme from the compact list; then insert the slide with powerpoint_insert_slides and applyLayoutId set to that layout.";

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
const placeholdersOf = <T extends { shapeType: string }>(shapes: T[]) =>
  shapes.filter((shape) => shape.shapeType === "Placeholder");

/** Each shape collection's shapes in collection order; null where PowerPoint refused. */
export async function readShapes(
  context: PowerPoint.RequestContext,
  collections: readonly PowerPoint.ShapeCollection[],
  support: Pick<LayoutSupport, "placeholderTypes">,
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
  if (support.placeholderTypes) {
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

interface LayoutEntry {
  master: PowerPoint.SlideMaster;
  layout: PowerPoint.SlideLayout;
}

async function readAllLayouts(context: PowerPoint.RequestContext) {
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

type MasterThemes = { themes: PptxMasterTheme[] } | { reason: string };

const NO_FILE = "this PowerPoint does not hand over the presentation file";

async function readMasterThemes(
  readSupport: PowerPointReadSupport,
): Promise<MasterThemes> {
  if (!readSupport.presentationFile) return { reason: NO_FILE };
  try {
    return {
      themes: await withPresentationFile(
        Date.now() + POWERPOINT_FILE_LIMITS.fileDeadlineMs,
        readPptxMasterThemes,
      ),
    };
  } catch (error) {
    return { reason: powerpointFileFailure(error) };
  }
}

/** The number before "#" in an Office.js master or layout id is the file's sldMasterId or sldLayoutId. */
const fileId = (id: string) => /^(\d+)(?:#|$)/.exec(id)?.[1];

/** By position only where the id does not have the file's form. */
function themeFields(
  masterId: string,
  index: number,
  masterCount: number,
  read: MasterThemes,
): { theme: PptxTheme | null; themeUnread?: string } {
  if ("reason" in read) return { theme: null, themeUnread: read.reason };
  const sldMasterId = fileId(masterId);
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
    : { theme: null, themeUnread: found.reason };
}

async function compactList(
  context: PowerPoint.RequestContext,
  support: LayoutSupport,
): Promise<
  Record<string, unknown> & {
    masters: { id: string; name: string; layouts: string[][] }[];
  }
> {
  const { masters, layouts } = await readAllLayouts(context);
  const placeholders = support.shapes
    ? (
        await readShapes(
          context,
          layouts.map(({ layout }) => layout.shapes),
          support,
          false,
        )
      ).map((list) => list && placeholdersOf(list))
    : null;
  const rows = layouts.map(({ layout }, i) =>
    placeholders
      ? [
          layout.id,
          capName(layout.name),
          summary(placeholders[i], support.placeholderTypes),
        ]
      : [layout.id, capName(layout.name)],
  );
  let characters = 0;
  let listed = 0;
  for (const row of rows) {
    characters += JSON.stringify(row).length + 1;
    if (characters > MAX_LIST_CHARACTERS) break;
    listed += 1;
  }
  return {
    layoutCount: layouts.length,
    layoutFields: placeholders
      ? ["id", "name", "placeholders"]
      : ["id", "name"],
    ...(!placeholders
      ? { placeholders: "This PowerPoint version cannot read layout shapes." }
      : support.placeholderTypes
        ? { placeholderTypes: TYPE_KEY }
        : {
            placeholderTypes:
              "This PowerPoint version does not tell placeholder types: counts only.",
          }),
    masters: masters.map((master) => ({
      id: master.id,
      name: master.name,
      layouts: rows.filter(
        (_, i) => i < listed && layouts[i].master === master,
      ),
    })),
    ...(listed < rows.length
      ? {
          truncated: `${rows.length - listed} layouts were left out to keep this result small.`,
        }
      : {}),
    next: `For each placeholder's key, name, type and box, and each layout's frame for the design tools, call again with up to ${MAX_DETAIL_LAYOUTS} layoutIds. powerpoint_add_slide fills placeholders by key.`,
  };
}

type LiveShape = Omit<ShapeRead, "proxy">;

interface LiveLayout {
  id: string;
  name: string;
  master: { id: string; name: string };
  /** Null where this host cannot read them or PowerPoint refused. */
  shapes: LiveShape[] | null;
  masterShapes: LiveShape[] | null;
}

export interface LayoutPlaceholder {
  /** "title", "idx:N" from the file, or type and rank ("body:2") where the file was not read. */
  key: string;
  name: string;
  type: string | null;
  box: Box;
}

export interface LayoutAnalysis {
  id: string;
  name: string;
  master: { id: string; name: string };
  /** In collection order; null where PowerPoint refused the layout's shapes. */
  placeholders: LayoutPlaceholder[] | null;
  slideSize: Size | null;
  frame: LayoutFrame | null;
  /** The frame's keep-out boxes in points, for the checks after a write. */
  zones: Zone[];
  notes: string[];
}

/** The last analysis of each layout this pane read, so a write finds the keys the model was given. */
export type LayoutAnalyses = Map<string, LayoutAnalysis>;

const withoutProxy = (list: ShapeRead[] | null): LiveShape[] | null =>
  list && list.map(({ proxy: _proxy, ...shape }) => shape);

async function readLiveLayouts(
  context: PowerPoint.RequestContext,
  support: LayoutSupport,
  readSupport: PowerPointReadSupport,
  layoutIds: readonly string[],
) {
  const { layouts } = await readAllLayouts(context);
  const found = layoutIds.flatMap((id) => {
    const entry = layouts.find(({ layout }) => layout.id === id);
    return entry ? [entry] : [];
  });
  const masters = [...new Set(found.map(({ master }) => master))];
  const lists = support.shapes
    ? await readShapes(
        context,
        [
          ...found.map(({ layout }) => layout.shapes),
          ...masters.map((master) => master.shapes),
        ],
        support,
        true,
      )
    : [];
  const [size] = readSupport.slideSize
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
        shapes: withoutProxy(lists[i] ?? null),
        masterShapes: withoutProxy(
          lists[found.length + masters.indexOf(master)] ?? null,
        ),
      }),
    ),
    notFound: layoutIds.filter(
      (id) => !layouts.some(({ layout }) => layout.id === id),
    ),
  };
}

type FileLayouts = { read: PptxLayouts } | { reason: string };

async function readFileLayouts(
  readSupport: PowerPointReadSupport,
  layoutIds: readonly string[],
): Promise<FileLayouts> {
  if (!readSupport.presentationFile) return { reason: NO_FILE };
  const ids = layoutIds.flatMap((id) => fileId(id) ?? []);
  try {
    return {
      read: await withPresentationFile(
        Date.now() + POWERPOINT_FILE_LIMITS.fileDeadlineMs,
        (zip) => readPptxLayouts(zip, ids),
      ),
    };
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

function rankKey(type: string | null, rank: number) {
  if (type && TITLE_PLACEHOLDER_TYPES.has(type)) return "title";
  return `${type ? (TYPE_ABBREVIATIONS[type] ?? type) : "placeholder"}:${rank}`;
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
  const sldLayoutId = fileId(live.id);
  const saved =
    "read" in file && sldLayoutId
      ? file.read.layouts.get(sldLayoutId)
      : undefined;
  if (!saved)
    notes.push(
      `${"reason" in file ? `The presentation file was not read (${file.reason})` : "This layout is not in the presentation file as PowerPoint handed it over (added since the last save?)"}: placeholder keys go by type and rank, and the master's graphics count even on layouts that hide them.`,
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
  const base = {
    id: live.id,
    name: live.name,
    master: live.master,
    placeholders,
    slideSize,
  };
  if (!slideSize || !placeholders) {
    notes.push(
      slideSize
        ? "No frame: PowerPoint refused to read this layout's shapes."
        : "No frame: this PowerPoint does not tell the slide size.",
    );
    return { ...base, frame: null, zones: [], notes };
  }
  const computed = layoutFrame(slideSize, placeholders, zones);
  if (computed.zonesLeftOut > 0)
    notes.push(
      `${computed.zonesLeftOut} smaller keep-out areas were left out; the design tools take 16.`,
    );
  return { ...base, frame: computed.frame, zones: computed.zones, notes };
}

export async function analyseLayouts(
  support: LayoutSupport,
  readSupport: PowerPointReadSupport,
  layoutIds: readonly string[],
  cache?: LayoutAnalyses,
): Promise<{ analyses: LayoutAnalysis[]; notFound: string[] }> {
  const live = await runPowerPoint((context) =>
    readLiveLayouts(context, support, readSupport, layoutIds),
  );
  const file: FileLayouts =
    live.layouts.length > 0
      ? await readFileLayouts(
          readSupport,
          live.layouts.map(({ id }) => id),
        )
      : { reason: "no layout asked for" };
  const analyses = live.layouts.map((layout) =>
    analyse(layout, live.slideSize, file),
  );
  for (const analysis of analyses) cache?.set(analysis.id, analysis);
  return { analyses, notFound: live.notFound };
}

/** The cached analysis, else a fresh one; null for a layout id the deck does not have. */
export async function layoutAnalysis(
  support: LayoutSupport,
  readSupport: PowerPointReadSupport,
  layoutId: string,
  cache: LayoutAnalyses,
): Promise<LayoutAnalysis | null> {
  const cached = cache.get(layoutId);
  if (cached) return cached;
  const { analyses } = await analyseLayouts(
    support,
    readSupport,
    [layoutId],
    cache,
  );
  return analyses[0] ?? null;
}

async function layoutDetail(
  support: LayoutSupport,
  readSupport: PowerPointReadSupport,
  layoutIds: string[],
  cache: LayoutAnalyses,
): Promise<Record<string, unknown>> {
  const { analyses, notFound } = await analyseLayouts(
    support,
    readSupport,
    layoutIds,
    cache,
  );
  const notes = [...new Set(analyses.flatMap((analysis) => analysis.notes))];
  const size = analyses.find((analysis) => analysis.slideSize)?.slideSize;
  return {
    ...(size ? { slideSizePt: size } : {}),
    ...(!support.shapes
      ? { placeholders: "This PowerPoint version cannot read layout shapes." }
      : !support.placeholderTypes
        ? {
            placeholderTypes:
              "This PowerPoint version does not tell placeholder types.",
          }
        : {}),
    frames: FRAME_NOTE,
    layouts: analyses.map((analysis) => ({
      id: analysis.id,
      name: analysis.name,
      master: analysis.master,
      ...(analysis.placeholders
        ? {
            placeholders: readingOrder(analysis.placeholders).map(
              ({ key, name, type, box }) => ({
                key,
                name,
                type: type ?? "unknown",
                boxPt: box,
              }),
            ),
          }
        : { unread: "PowerPoint refused to read this layout's shapes." }),
      frame: analysis.frame,
    })),
    ...(notes.length > 0 ? { notes } : {}),
    ...(notFound.length > 0
      ? {
          notFound,
          hint: "Call without layoutIds for the current layout ids.",
        }
      : {}),
  };
}

const asInput = (input: unknown): Record<string, unknown> =>
  input && typeof input === "object" ? (input as Record<string, unknown>) : {};

function parseLayoutIds(
  rawInput: unknown,
): string[] | null | ClientToolExecutionResult {
  const value = asInput(rawInput).layoutIds;
  if (value === undefined || value === null) return null;
  if (
    !Array.isArray(value) ||
    value.some((id) => typeof id !== "string" || id.length === 0)
  )
    return invalid(
      "/layoutIds",
      "layoutIds must be layout ids from powerpoint_read_layouts, or null.",
    );
  const ids = [...new Set(value as string[])];
  if (ids.length === 0) return null;
  if (ids.length > MAX_DETAIL_LAYOUTS)
    return invalid(
      "/layoutIds",
      `At most ${MAX_DETAIL_LAYOUTS} layoutIds per call; ask for the rest in another call.`,
    );
  return ids;
}

export async function readPowerPointLayouts(
  support: LayoutSupport,
  readSupport: PowerPointReadSupport,
  rawInput: unknown,
  cache: LayoutAnalyses = new Map(),
): Promise<ClientToolExecutionResult> {
  const layoutIds = parseLayoutIds(rawInput);
  if (layoutIds && !Array.isArray(layoutIds)) return layoutIds;
  try {
    if (layoutIds)
      return {
        ok: true,
        result: await layoutDetail(support, readSupport, layoutIds, cache),
      };
    const list = await runPowerPoint((context) =>
      compactList(context, support),
    );
    const themes = await readMasterThemes(readSupport);
    return {
      ok: true,
      result: {
        ...list,
        masters: list.masters.map(({ id, name, layouts }, i) => ({
          id,
          name,
          ...themeFields(id, i, list.masters.length, themes),
          layouts,
        })),
      },
    };
  } catch (error) {
    return {
      ok: false,
      error: `PowerPoint could not read the layouts: ${officeErrorDetail(error)}`,
    };
  }
}

interface Fill {
  placeholder: string;
  text: string[];
}

function parseAddSlide(rawInput: unknown) {
  const input = asInput(rawInput);
  const { layoutId, afterSlideId } = input;
  if (typeof layoutId !== "string" || layoutId.length === 0)
    return invalid(
      "/layoutId",
      "layoutId must be a layout id from powerpoint_read_layouts.",
    );
  if (
    afterSlideId !== undefined &&
    afterSlideId !== null &&
    (typeof afterSlideId !== "string" || afterSlideId.length === 0)
  )
    return invalid(
      "/afterSlideId",
      "afterSlideId must be a slide id from the overview, or null.",
    );
  const rawFill = input.fill ?? [];
  if (!Array.isArray(rawFill) || rawFill.length > MAX_FILLS)
    return invalid(
      "/fill",
      `fill must be a list of at most ${MAX_FILLS} {placeholder, text} entries.`,
    );
  const fill: Fill[] = [];
  for (const [i, entry] of rawFill.entries()) {
    const { placeholder, text } = asInput(entry);
    const paragraphs = typeof text === "string" ? [text] : text;
    if (
      typeof placeholder !== "string" ||
      placeholder.length === 0 ||
      !Array.isArray(paragraphs) ||
      paragraphs.some((paragraph) => typeof paragraph !== "string")
    )
      return invalid(
        `/fill/${i}`,
        "Each fill entry needs placeholder (a key or name from powerpoint_read_layouts) and text (one string per paragraph).",
      );
    fill.push({ placeholder, text: paragraphs as string[] });
  }
  return {
    layoutId,
    afterSlideId: afterSlideId ?? null,
    fill,
  };
}

const SAME_BOX_PT = 1;
const sameBox = (a: Box, b: Box) =>
  (["left", "top", "width", "height"] as const).every(
    (side) => Math.abs(a[side] - b[side]) <= SAME_BOX_PT,
  );

/** A new slide's placeholder sits where its layout placeholder does; else the same rank among its type. */
function onSlide(
  layout: readonly LayoutPlaceholder[],
  slide: readonly ShapeRead[],
): Map<LayoutPlaceholder, ShapeRead> {
  const map = new Map<LayoutPlaceholder, ShapeRead>();
  const taken = new Set<ShapeRead>();
  const take = (from: LayoutPlaceholder, to: ShapeRead | undefined) => {
    if (!to) return;
    map.set(from, to);
    taken.add(to);
  };
  for (const placeholder of layout)
    take(
      placeholder,
      slide.find(
        (shape) =>
          !taken.has(shape) &&
          shape.type === placeholder.type &&
          sameBox(shape.box, placeholder.box),
      ),
    );
  for (const type of new Set(layout.map((placeholder) => placeholder.type))) {
    const free = slide.filter(
      (shape) => shape.type === type && !taken.has(shape),
    );
    layout
      .filter(
        (placeholder) => placeholder.type === type && !map.has(placeholder),
      )
      .forEach((placeholder, i) => take(placeholder, free[i]));
  }
  return map;
}

interface Target {
  entry: Fill;
  shape: ShapeRead;
  key: string | null;
  renamed: boolean;
}

/** By key; else by the new slide's placeholder name; else by the layout's name, which slides may not keep. */
function matchFills(
  fill: Fill[],
  slidePlaceholders: ShapeRead[],
  layout: LayoutPlaceholder[] | null,
) {
  const toSlide = layout ? onSlide(layout, slidePlaceholders) : new Map();
  const keyOf = new Map(
    [...toSlide].map(([placeholder, shape]) => [shape, placeholder.key]),
  );
  const used = new Set<ShapeRead>();
  const targets: Target[] = [];
  const notFound: string[] = [];
  const notFilled: { placeholder: string; reason: string }[] = [];
  for (const entry of fill) {
    const byKey = layout?.find((p) => p.key === entry.placeholder);
    let shape: ShapeRead | undefined;
    let renamed = false;
    if (byKey) shape = toSlide.get(byKey);
    else {
      shape = slidePlaceholders.find(
        (p) => p.name === entry.placeholder && !used.has(p),
      );
      if (!shape && layout) {
        const free = (p: LayoutPlaceholder) => {
          const target = toSlide.get(p);
          return target && !used.has(target);
        };
        const source =
          layout.find((p) => p.name === entry.placeholder && free(p)) ??
          layout.find((p) => p.name === entry.placeholder);
        shape = source && toSlide.get(source);
        renamed = !!shape;
      }
    }
    if (!shape) {
      if (byKey)
        notFilled.push({
          placeholder: entry.placeholder,
          reason: "the new slide has no placeholder for this key",
        });
      else notFound.push(entry.placeholder);
    } else if (used.has(shape))
      notFilled.push({
        placeholder: entry.placeholder,
        reason: "an earlier entry of this call filled it",
      });
    else if (shape.type && NO_TEXT_TYPES.has(shape.type))
      notFilled.push({
        placeholder: entry.placeholder,
        reason: `a ${shape.type} placeholder takes no text`,
      });
    else {
      used.add(shape);
      targets.push({ entry, shape, key: keyOf.get(shape) ?? null, renamed });
    }
  }
  return { targets, notFound, notFilled, keyOf };
}

/** All writes in one batch; if that fails, one by one, so each failure is named. Setting text again is harmless. */
async function writeTexts(
  context: PowerPoint.RequestContext,
  targets: Target[],
): Promise<(string | null)[]> {
  const write = ({ shape, entry }: Target) => {
    shape.proxy.textFrame.textRange.text = entry.text.join("\n");
  };
  targets.forEach(write);
  try {
    await context.sync();
    return targets.map(() => null);
  } catch {
    // Named below.
  }
  const errors: (string | null)[] = [];
  for (const target of targets) {
    write(target);
    try {
      await context.sync();
      errors.push(null);
    } catch (error) {
      errors.push(officeErrorDetail(error));
    }
  }
  return errors;
}

type Refusal = { refused: ClientToolExecutionResult };

async function addSlide(
  support: LayoutSupport,
  readSupport: PowerPointReadSupport,
  cache: LayoutAnalyses,
  rawInput: unknown,
): Promise<ClientToolExecutionResult> {
  const input = parseAddSlide(rawInput);
  if ("ok" in input) return input;
  const { layoutId, afterSlideId, fill } = input;
  const started = Date.now();
  let phase = "reading the layout";
  let addedSlideId: string | null = null;
  try {
    const analysis = await layoutAnalysis(
      support,
      readSupport,
      layoutId,
      cache,
    );
    if (!analysis)
      return invalid(
        "/layoutId",
        `No layout has the id ${layoutId}. Call powerpoint_read_layouts for the current ids. Nothing was added.`,
      );
    const outcome = await runPowerPoint(
      async (context): Promise<Refusal | Record<string, unknown>> => {
        const { presentation } = context;
        phase = "reading the slides";
        const before = presentation.slides.load("items/id");
        await context.sync();
        const beforeIds = before.items.map((slide) => slide.id);
        if (afterSlideId && !beforeIds.includes(afterSlideId))
          return {
            refused: invalid(
              "/afterSlideId",
              `No slide has the id ${afterSlideId}. Read the presentation overview for the current ids. Nothing was added.`,
            ),
          };
        const target = afterSlideId
          ? beforeIds.indexOf(afterSlideId) + 1
          : beforeIds.length;
        if (target < beforeIds.length && !support.moveSlides)
          return {
            refused: invalid(
              "/afterSlideId",
              "This PowerPoint version cannot move slides (PowerPointApi 1.8): pass null to add the slide at the end. Nothing was added.",
            ),
          };

        phase = "slides.add";
        const addStarted = Date.now();
        presentation.slides.add({
          layoutId: analysis.id,
          slideMasterId: analysis.master.id,
        });
        await context.sync();
        const addMs = elapsedSince(addStarted);
        phase = "finding the new slide";
        const added = presentation.slides.load("items/id");
        await context.sync();
        const known = new Set(beforeIds);
        const index = added.items.findIndex((slide) => !known.has(slide.id));
        if (index < 0) throw new Error("slides.add added no slide we can find");
        const slide = added.items[index];
        addedSlideId = slide.id;
        let moved = false;
        if (index !== target && support.moveSlides) {
          phase = "moveTo";
          slide.moveTo(target);
          await context.sync();
          moved = true;
        }

        phase = "reading the new slide's shapes";
        const [slideShapes] = await readShapes(
          context,
          [slide.shapes],
          support,
          true,
        );
        if (!slideShapes)
          throw new Error("PowerPoint refused to read the new slide's shapes");
        const slidePlaceholders = placeholdersOf(slideShapes);
        const { targets, notFound, notFilled, keyOf } = matchFills(
          fill,
          slidePlaceholders,
          analysis.placeholders,
        );
        phase = "filling placeholders";
        const fillStarted = Date.now();
        const errors = await writeTexts(context, targets);
        const fillMs = elapsedSince(fillStarted);
        const written = new Set<ShapeRead>();
        const filled = targets.flatMap(({ entry, shape, key, renamed }, i) => {
          const error = errors[i];
          if (error) {
            notFilled.push({ placeholder: entry.placeholder, reason: error });
            return [];
          }
          written.add(shape);
          return [
            {
              placeholder: entry.placeholder,
              ...(key && key !== entry.placeholder ? { key } : {}),
              type: shape.type ?? "unknown",
              paragraphs: entry.text.length,
              ...(renamed ? { shapeName: shape.name } : {}),
            },
          ];
        });

        phase = "reading the slides after the add";
        const after = presentation.slides.load(
          "items/id,items/layout/name,items/slideMaster/name",
        );
        await context.sync();
        const final = after.items.find((item) => item.id === addedSlideId)!;
        const { collisions, offSlide } = slideChecks(
          slideShapes,
          analysis.zones,
          analysis.slideSize,
        );
        return {
          slide: {
            id: final.id,
            position: positions(after).get(final.id),
            layout: final.layout.name,
            master: final.slideMaster.name,
          },
          slideCount: after.items.length,
          moved,
          filled,
          notFound,
          ...(notFilled.length > 0 ? { notFilled } : {}),
          emptyPlaceholders: slidePlaceholders
            .filter((shape) => !written.has(shape))
            .map((shape) => ({
              ...(keyOf.has(shape) ? { key: keyOf.get(shape) } : {}),
              name: shape.name,
              type: shape.type ?? "unknown",
            })),
          ...(analysis.frame ? { collisions } : {}),
          ...(offSlide.length > 0 ? { offSlide } : {}),
          ...(notFound.length > 0
            ? {
                hint: "Placeholder keys and names are as powerpoint_read_layouts lists them for this layout.",
              }
            : {}),
          elapsedMs: { add: addMs, fill: fillMs, total: elapsedSince(started) },
        };
      },
    );
    if ("refused" in outcome) return (outcome as Refusal).refused;
    return { ok: true, result: outcome };
  } catch (error) {
    const added = addedSlideId
      ? ` The slide ${addedSlideId} was already added and stays in the presentation.`
      : " Nothing was added.";
    return {
      ok: false,
      error: `PowerPoint failed while ${phase} (layoutId ${layoutId}, afterSlideId ${afterSlideId ?? "null"}, ${elapsedSince(started)} ms in total): ${officeErrorDetail(error)}.${added}`,
    };
  }
}

/** The executor of `powerpoint_add_slide`. */
export function addSlideTool(
  support: LayoutSupport,
  readSupport: PowerPointReadSupport,
  cache: LayoutAnalyses,
) {
  return oncePerCall((rawInput) =>
    addSlide(support, readSupport, cache, rawInput),
  );
}
