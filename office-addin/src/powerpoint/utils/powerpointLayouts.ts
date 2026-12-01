import {
  POWERPOINT_FILE_LIMITS,
  powerpointFileFailure,
  withPresentationFile,
} from "./powerpointFile";
import {
  elapsedSince,
  officeErrorDetail,
  oncePerCall,
} from "./powerpointInsertSlides";
import { readPptxMasterThemes } from "./powerpointPackage";
import { invalid, positions } from "./powerpointReads";
import { runPowerPoint } from "./powerpointRun";
import { failed, readEach, readingOrder } from "./powerpointShapeRead";

import type { PptxMasterTheme, PptxTheme } from "./powerpointPackage";
import type {
  PowerPointReadSupport,
  PowerPointRequirementCheck,
} from "./powerpointReadSupport";
import type { ClientToolExecutionResult } from "@erato/frontend/library";

/** ERMAIN-1372 spike: what this host can do with slide masters and layouts. */
export interface LayoutSupport {
  /** slideMasters, layouts and slides.add (1.3). */
  layouts: boolean;
  /** A layout's and a slide's shapes with name, type, box and text (1.4). */
  shapes: boolean;
  /** placeholderFormat.type (1.8). */
  placeholderTypes: boolean;
  /** slide.moveTo (1.8). */
  moveSlides: boolean;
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

interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

interface PlaceholderRead {
  proxy: PowerPoint.Shape;
  id: string;
  name: string;
  /** Null where the host cannot tell or refused. */
  type: string | null;
  box: Box;
}

const points = (value: number) => Math.round(value * 10) / 10;
const capName = (name: string) =>
  name.length > MAX_NAME_CHARACTERS
    ? `${name.slice(0, MAX_NAME_CHARACTERS)}…`
    : name;

/** The placeholders of each shape collection in collection order; null where PowerPoint refused. */
async function readPlaceholders(
  context: PowerPoint.RequestContext,
  collections: readonly PowerPoint.ShapeCollection[],
  support: LayoutSupport,
  withBox: boolean,
): Promise<(PlaceholderRead[] | null)[]> {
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
      shapes.items
        .filter((shape) => shape.type === "Placeholder")
        .map(
          (shape): PlaceholderRead => ({
            proxy: shape,
            id: shape.id,
            name: shape.name,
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
  const placeholders = lists.flatMap((list) => (failed(list) ? [] : list));
  if (support.placeholderTypes) {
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

function summary(placeholders: PlaceholderRead[] | null, typed: boolean) {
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

async function readMasterThemes(
  readSupport: PowerPointReadSupport,
): Promise<MasterThemes> {
  if (!readSupport.presentationFile)
    return {
      reason: "this PowerPoint does not hand over the presentation file",
    };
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

/**
 * By the number before "#", which is the file's sldMasterId; by position only where the id does
 * not have that form.
 */
function themeFields(
  masterId: string,
  index: number,
  masterCount: number,
  read: MasterThemes,
): { theme: PptxTheme | null; themeUnread?: string } {
  if ("reason" in read) return { theme: null, themeUnread: read.reason };
  const sldMasterId = /^(\d+)(?:#|$)/.exec(masterId)?.[1];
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
    ? await readPlaceholders(
        context,
        layouts.map(({ layout }) => layout.shapes),
        support,
        false,
      )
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
    next: `For each placeholder's name, type and box, call again with up to ${MAX_DETAIL_LAYOUTS} layoutIds. powerpoint_add_slide fills placeholders by those names.`,
  };
}

async function layoutDetail(
  context: PowerPoint.RequestContext,
  support: LayoutSupport,
  readSupport: PowerPointReadSupport,
  layoutIds: string[],
): Promise<Record<string, unknown>> {
  const { layouts } = await readAllLayouts(context);
  const found = layoutIds.flatMap((id) => {
    const entry = layouts.find(({ layout }) => layout.id === id);
    return entry ? [entry] : [];
  });
  const notFound = layoutIds.filter(
    (id) => !layouts.some(({ layout }) => layout.id === id),
  );
  const placeholders = support.shapes
    ? await readPlaceholders(
        context,
        found.map(({ layout }) => layout.shapes),
        support,
        true,
      )
    : null;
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
    ...(size && !failed(size) ? { slideSizePt: size } : {}),
    ...(!support.shapes
      ? { placeholders: "This PowerPoint version cannot read layout shapes." }
      : !support.placeholderTypes
        ? {
            placeholderTypes:
              "This PowerPoint version does not tell placeholder types.",
          }
        : {}),
    layouts: found.map(({ master, layout }, i) => {
      const list = placeholders?.[i];
      return {
        id: layout.id,
        name: layout.name,
        master: { id: master.id, name: master.name },
        ...(list
          ? {
              placeholders: readingOrder(list).map(
                ({ name, type, id, box }) => ({
                  name,
                  type: type ?? "unknown",
                  id,
                  boxPt: box,
                }),
              ),
            }
          : support.shapes
            ? { unread: "PowerPoint refused to read this layout's shapes." }
            : {}),
      };
    }),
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
): Promise<ClientToolExecutionResult> {
  const layoutIds = parseLayoutIds(rawInput);
  if (layoutIds && !Array.isArray(layoutIds)) return layoutIds;
  try {
    if (layoutIds)
      return {
        ok: true,
        result: await runPowerPoint((context) =>
          layoutDetail(context, support, readSupport, layoutIds),
        ),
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
        "Each fill entry needs placeholder (a name from powerpoint_read_layouts) and text (one string per paragraph).",
      );
    fill.push({ placeholder, text: paragraphs as string[] });
  }
  return {
    layoutId,
    afterSlideId: afterSlideId ?? null,
    fill,
  };
}

interface Target {
  entry: Fill;
  shape: PlaceholderRead;
  matchedBy: "name" | "type and order";
}

/**
 * By the shape's name on the new slide; where the slide's placeholders do not carry the layout's
 * names, the k-th layout placeholder of a type is the k-th slide placeholder of that type.
 */
function matchFills(
  fill: Fill[],
  slidePlaceholders: PlaceholderRead[],
  layoutPlaceholders: PlaceholderRead[] | null,
) {
  const used = new Set<string>();
  const targets: Target[] = [];
  const notFound: string[] = [];
  const notFilled: { placeholder: string; reason: string }[] = [];
  for (const entry of fill) {
    let shape = slidePlaceholders.find(
      (p) => p.name === entry.placeholder && !used.has(p.id),
    );
    let matchedBy: Target["matchedBy"] = "name";
    if (!shape && layoutPlaceholders) {
      const source = layoutPlaceholders.find(
        (p) => p.name === entry.placeholder,
      );
      if (source?.type) {
        const k = layoutPlaceholders
          .filter((p) => p.type === source.type)
          .indexOf(source);
        shape = slidePlaceholders.filter((p) => p.type === source.type)[k];
        matchedBy = "type and order";
      }
    }
    if (!shape) notFound.push(entry.placeholder);
    else if (used.has(shape.id))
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
      used.add(shape.id);
      targets.push({ entry, shape, matchedBy });
    }
  }
  return { targets, notFound, notFilled };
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
  rawInput: unknown,
): Promise<ClientToolExecutionResult> {
  const input = parseAddSlide(rawInput);
  if ("ok" in input) return input;
  const { layoutId, afterSlideId, fill } = input;
  const started = Date.now();
  let phase = "finding the layout";
  let addedSlideId: string | null = null;
  try {
    const outcome = await runPowerPoint(
      async (context): Promise<Refusal | Record<string, unknown>> => {
        const { presentation } = context;
        const before = presentation.slides.load("items/id");
        const masters = presentation.slideMasters.load("items/id,items/name");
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
        const candidates = masters.items.map((master) =>
          master.layouts.getItemOrNullObject(layoutId).load("id,name"),
        );
        await context.sync();
        const m = candidates.findIndex((layout) => !layout.isNullObject);
        if (m < 0)
          return {
            refused: invalid(
              "/layoutId",
              `No layout has the id ${layoutId}. Call powerpoint_read_layouts for the current ids. Nothing was added.`,
            ),
          };
        const master = masters.items[m];
        const layout = candidates[m];
        phase = "reading the layout's placeholders";
        const [layoutPlaceholders] = await readPlaceholders(
          context,
          [layout.shapes],
          support,
          false,
        );

        phase = "slides.add";
        const addStarted = Date.now();
        presentation.slides.add({
          layoutId: layout.id,
          slideMasterId: master.id,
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

        phase = "reading the new slide's placeholders";
        const [slidePlaceholders] = await readPlaceholders(
          context,
          [slide.shapes],
          support,
          false,
        );
        if (!slidePlaceholders)
          throw new Error("PowerPoint refused to read the new slide's shapes");
        const { targets, notFound, notFilled } = matchFills(
          fill,
          slidePlaceholders,
          layoutPlaceholders,
        );
        phase = "filling placeholders";
        const fillStarted = Date.now();
        const errors = await writeTexts(context, targets);
        const fillMs = elapsedSince(fillStarted);
        const written = new Set<string>();
        const filled = targets.flatMap(({ entry, shape, matchedBy }, i) => {
          const error = errors[i];
          if (error) {
            notFilled.push({ placeholder: entry.placeholder, reason: error });
            return [];
          }
          written.add(shape.id);
          return [
            {
              placeholder: entry.placeholder,
              type: shape.type ?? "unknown",
              paragraphs: entry.text.length,
              ...(matchedBy === "name"
                ? {}
                : { matchedBy, shapeName: shape.name }),
            },
          ];
        });

        phase = "reading the slides after the add";
        const after = presentation.slides.load(
          "items/id,items/layout/name,items/slideMaster/name",
        );
        await context.sync();
        const final = after.items.find((item) => item.id === addedSlideId)!;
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
            .filter(({ id }) => !written.has(id))
            .map(({ name, type }) => ({ name, type: type ?? "unknown" })),
          ...(notFound.length > 0
            ? {
                hint: "Placeholder names are as powerpoint_read_layouts lists them for this layout.",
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
export function addSlideTool(support: LayoutSupport) {
  return oncePerCall((rawInput) => addSlide(support, rawInput));
}
