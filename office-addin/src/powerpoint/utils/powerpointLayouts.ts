import {
  POWERPOINT_FILE_LIMITS,
  powerpointFileFailure,
  withPresentationFile,
} from "./powerpointFile";
import { layoutFrame } from "./powerpointLayoutFrame";
import {
  readPptxLayouts,
  readPptxMasterThemes,
  TITLE_PLACEHOLDER_TYPES,
} from "./powerpointPackage";
import { invalid } from "./powerpointReads";
import { powerpointErrorText, runPowerPoint } from "./powerpointRun";
import { failed, readEach, readingOrder } from "./powerpointShapeRead";

import type { Box, LayoutFrame, Size, Zone } from "./powerpointLayoutFrame";
import type {
  PptxLayout,
  PptxLayouts,
  PptxLayoutShape,
  PptxMasterTheme,
  PptxTheme,
} from "./powerpointPackage";
import type { PowerPointReadSupport } from "./powerpointReadSupport";
import type { ClientToolExecutionResult } from "@erato/frontend/library";

const MAX_DETAIL_LAYOUTS = 8;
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
const FRAME_NOTE =
  "Inches. Pass a layout's frame unchanged to the design tools as frame, and its master's theme from the compact list as theme with source \"deck\". subtitle is the small text placeholder right under the title (null: the layout has none).";

interface ShapeRead {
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
async function readShapes(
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
  support: PowerPointReadSupport,
): Promise<MasterThemes> {
  if (!support.presentationFile) return { reason: NO_FILE };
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
  support: PowerPointReadSupport,
) {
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
  const rows = layouts.map(({ layout }, i) => [
    layout.id,
    capName(layout.name),
    summary(placeholders[i], typed),
  ]);
  let characters = 0;
  let listed = 0;
  for (const row of rows) {
    characters += JSON.stringify(row).length + 1;
    if (characters > MAX_LIST_CHARACTERS) break;
    listed += 1;
  }
  return {
    layoutCount: layouts.length,
    layoutFields: ["id", "name", "placeholders"],
    placeholderTypes: typed
      ? TYPE_KEY
      : "This PowerPoint version does not tell placeholder types: counts only.",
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
    next: `For each placeholder's key, name, type and box, and each layout's frame for the design tools, call again with up to ${MAX_DETAIL_LAYOUTS} layoutIds.`,
  };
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

interface LayoutPlaceholder {
  /** "title", "idx:N" from the file, or type and rank ("body:2") where the file was not read. */
  key: string;
  name: string;
  type: string | null;
  box: Box;
  /** <p:ph idx>, known only from the file. */
  idx?: number;
}

interface LayoutAnalysis {
  id: string;
  name: string;
  master: { id: string; name: string };
  /** In collection order; null where PowerPoint refused the layout's shapes. */
  placeholders: LayoutPlaceholder[] | null;
  slideSize: Size | null;
  frame: LayoutFrame | null;
  notes: string[];
}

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

type FileLayouts = { read: PptxLayouts } | { reason: string };

async function readFileLayouts(
  support: PowerPointReadSupport,
  layoutIds: readonly string[],
): Promise<FileLayouts> {
  if (!support.presentationFile) return { reason: NO_FILE };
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
                  idx: shape.placeholder.idx,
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
    return { ...base, frame: null, notes };
  }
  const computed = layoutFrame(slideSize, placeholders, zones);
  if (computed.zonesLeftOut > 0)
    notes.push(
      `${computed.zonesLeftOut} smaller keep-out areas were left out; the design tools take 16.`,
    );
  return { ...base, frame: computed.frame, notes };
}

async function layoutDetail(
  support: PowerPointReadSupport,
  layoutIds: string[],
): Promise<Record<string, unknown>> {
  const live = await runPowerPoint((context) =>
    readLiveLayouts(context, support, layoutIds),
  );
  const file: FileLayouts =
    live.layouts.length > 0
      ? await readFileLayouts(
          support,
          live.layouts.map(({ id }) => id),
        )
      : { reason: "no layout asked for" };
  const analyses = live.layouts.map((layout) =>
    analyse(layout, live.slideSize, file),
  );
  const notes = [...new Set(analyses.flatMap((analysis) => analysis.notes))];
  const size = analyses.find((analysis) => analysis.slideSize)?.slideSize;
  return {
    ...(size ? { slideSizePt: size } : {}),
    ...(!support.placeholderRole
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
    ...(live.notFound.length > 0
      ? {
          notFound: live.notFound,
          hint: "Call without layoutIds for the current layout ids.",
        }
      : {}),
  };
}

function parseLayoutIds(
  rawInput: unknown,
): string[] | null | ClientToolExecutionResult {
  const value =
    rawInput && typeof rawInput === "object"
      ? (rawInput as Record<string, unknown>).layoutIds
      : undefined;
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

/**
 * The executor of `powerpoint_read_layouts`. Without layoutIds: every master's layouts as compact
 * rows, plus each master's theme from the presentation file. With layoutIds: each layout's
 * placeholders with keys and its frame for the design tools.
 */
export async function readPowerPointLayouts(
  support: PowerPointReadSupport,
  rawInput: unknown,
): Promise<ClientToolExecutionResult> {
  const layoutIds = parseLayoutIds(rawInput);
  if (layoutIds && !Array.isArray(layoutIds)) return layoutIds;
  try {
    if (layoutIds)
      return { ok: true, result: await layoutDetail(support, layoutIds) };
    const list = await runPowerPoint((context) =>
      compactList(context, support),
    );
    const themes = await readMasterThemes(support);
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
      error: `PowerPoint could not read the layouts: ${powerpointErrorText(error)}`,
    };
  }
}
