import * as CFB from "cfb";

import { base64 } from "./pptxFixture";

/**
 * Whether an inserted file's master or a layout links custom XML (p:custData). PowerPoint for
 * Windows refuses such an insert with InvalidArgument (16.0.20625, measured 2026-12-18); a file
 * that does not open as a package is left to the insert as before.
 */
function designLinksCustomXml(base64File: string): boolean {
  let archive: CFB.CFB$Container;
  try {
    archive = CFB.read(
      Uint8Array.from(atob(base64File), (char) => char.charCodeAt(0)),
      { type: "array" },
    );
  } catch {
    return false;
  }
  return archive.FullPaths.some((name, i) => {
    if (!/ppt\/(slideMasters|slideLayouts)\/[^/]+\.xml$/.test(name))
      return false;
    const content = archive.FileIndex[i].content;
    return (
      !!content &&
      new TextDecoder().decode(content as Uint8Array).includes("<p:custData ")
    );
  });
}

/**
 * A PowerPoint host for the reads' tests, strict where Office.js is:
 * - a property can be read only after a `load` naming it and a `sync` that succeeded;
 * - a proxy the host cannot serve does not throw where it is touched: it fails the next
 *   `context.sync()`, and with it every load queued in that batch.
 */
export interface FakeShape {
  id: string;
  name?: string;
  type: string;
  left?: number;
  top?: number;
  width?: number;
  height?: number;
  /** Raw text as the host returns it: \r between paragraphs, \v for a soft break. */
  text?: string;
  /** Placeholder role and what it holds. */
  role?: string;
  holds?: string;
  table?: string[][];
  children?: FakeShape[];
  /** One entry per paragraph of `text`. */
  paragraphs?: { level: number; bullet?: string; align?: string }[];
  /**
   * The paragraph whose format a text write across a paragraph break keeps for the merged one: the
   * one the write starts in (assumed, the default) or the one it ends in. Not measured yet.
   */
  mergeKeeps?: "first" | "last";
  /** A text write leaves the paragraph breaks of the range it replaces: a paragraph empties, stays. */
  breaksStay?: boolean;
  /** Writes of indentLevel and horizontalAlignment change nothing. */
  paragraphFormatsStay?: boolean;
  /** getSubstring of no characters fails its batch, as some hosts refuse an empty range. */
  emptyRangesFail?: boolean;
  /** Reading a paragraph's bulletFormat fails its batch. */
  bulletsUnread?: boolean;
  z?: number;
  rotation?: number;
  visible?: boolean;
  altTextTitle?: string;
  altTextDescription?: string;
  isDecorative?: boolean;
  /** Setting its text fails the batch. */
  writeFails?: boolean;
  /** The text frame's autoSizeSetting; AutoSizeNone by default. */
  autoSize?: string;
  /** The height a grow-to-fit box takes for its text once the setting is assigned again. */
  fitHeight?: (text: string) => number;
  /** Raw offsets where the formatting changes: a range across one reads null font values. */
  formatBreaks?: number[];
  /** Hyperlinks on ranges of the raw text. */
  links?: {
    start: number;
    length: number;
    address?: string;
    screenTip?: string;
  }[];
  /** A hyperlink on the whole shape. */
  shapeLink?: { address: string; screenTip?: string };
  /** Table cells covered by a merged cell, as "row:column". */
  merged?: string[];
  /** The merged areas getMergedAreas lists, by their top-left cell. */
  areas?: { row: number; column: number; rows: number; columns: number }[];
  /** getSubstring counts positions this many characters off, as an emoji before it might. */
  rangeDrift?: number;
  /** The text's font size; 18 where not given. */
  fontSize?: number;
  /** Per character of `text`, the font properties a write set; made on the first such write. */
  chars?: Partial<Record<FontKey, unknown>>[];
  /** Its tags, names in upper case as PowerPoint keeps them. */
  tags?: Record<string, string>;
}

type FontKey = "bold" | "italic" | "underline" | "name" | "size" | "color";

export interface FakeLayout {
  id: string;
  name: string;
  shapes: FakeShape[];
  /**
   * `false`: goes with the last slide deleted from it, as a layout without `preserve="1"` does; a
   * slide moving off it (applyLayout) leaves it (measured on Windows 2026-12-24). Absent: kept, as
   * the layouts of a deck's own masters are. An insert with source formatting brings its master's
   * layouts in with `false`.
   */
  preserve?: boolean;
  /** Loading the layout's shapes fails its batch. */
  shapesRefused?: boolean;
}

export interface FakeMaster {
  id: string;
  name: string;
  layouts: FakeLayout[];
  /** Graphics and placeholders on the master itself. */
  shapes?: FakeShape[];
}

export interface FakeSlide {
  id: string;
  layout?: string;
  master?: string;
  /** Default: the id of the layout named `layout` in `masters`. */
  layoutId?: string;
  masterId?: string;
  shapes: FakeShape[];
  /** Base64 that getImageAsBase64 returns; a small PNG naming the slide by default. */
  picture?: string;
  /** Its tags, names in upper case as PowerPoint keeps them. */
  tags?: Record<string, string>;
  /** What exportAsBase64 returns where `slideExports` has no entry for it. */
  exported?: Uint8Array;
}

export interface FakeDeck {
  slides: FakeSlide[];
  /**
   * getSelectedSlides lists the active slide first (Microsoft's reference), then the others in
   * this order. Measured on Windows: a script that went to slide 4 and selected 4, 6, 2 got back
   * 4, 6, 2, so the others are not in deck order. A selection made by clicking is not measured.
   */
  selectedSlideIds?: string[];
  /** The slide on screen; defaults to the first of `selectedSlideIds`. */
  activeSlideId?: string;
  selectedShapeIds?: string[];
  selectedText?: string;
  /** getSelectedSlides fails its batch, as in a view that has no slide selection. */
  selectionFails?: boolean;
  slideWidth?: number;
  slideHeight?: number;
  /**
   * slide.exportAsBase64() by slide id: a one-slide .pptx, "fail" (its batch fails) or "hang" (its
   * sync answers only on `host.releaseHang()`). A slide without an entry fails its batch.
   */
  slideExports?: Record<string, Uint8Array | "fail" | "hang">;
  /** What Office.context.document.getFileAsync(Compressed) hands over; absent: the call fails. */
  file?: FakeFile;
  /** getImageAsBase64 fails its batch. */
  pictureFails?: boolean;
  /** A batch that asks for a slide picture settles only on `host.releaseHang()`. */
  pictureHangs?: boolean;
  masters?: FakeMaster[];
  /**
   * What insertSlidesFromBase64 adds, each time with new slide ids; absent: the insert fails its
   * batch.
   */
  insertedSlides?:
    | FakeSlide[]
    | ((
        base64: string,
        options?: PowerPoint.InsertSlideOptions,
      ) => FakeSlide[]);
  /**
   * An insert that keeps source formatting also brings a copy of this master in, with no layout
   * `preserve`d, unless the deck has one of its id: PowerPoint then reuses that master and puts a
   * layout it lost back at its place (measured 2026-12-18 and 2026-12-24; the id it gets back is
   * not measured).
   */
  insertAddsMaster?: FakeMaster;
  /** A master no slide sits on goes with the last slide deleted from it (measured 2026-12-18). */
  dropsUnusedMasters?: boolean;
  /** An insert also adds this layout to the master of the slide it follows, as a file's own layout. */
  insertAddsLayout?: FakeLayout;
  /** applyLayout moves the title but adds none of the layout's placeholders. */
  applyLayoutAddsNothing?: boolean;
  /** Several slides.add in one sync put the new slides at the end in reverse order. */
  addsReversed?: boolean;
  /**
   * slides.add also brings the layout's footer, date and slide-number placeholders with their
   * layout text, as PowerPoint for Mac did in the run of 2026-12-04.
   */
  addKeepsFooters?: boolean;
  /**
   * A sync that carries a write of this kind fails there: as in Office.js, which does not roll a
   * batch back, the writes queued before it stay applied.
   */
  failWrite?: FakeWriteKind | FakeWriteKind[];
  /** A slide's shapes.getItemOrNullObject also finds shapes inside groups (unmeasured either way). */
  nestedLookup?: boolean;
  /** Cells and new text boxes take a \n as a line break (\v), not as a new paragraph. */
  softBreaks?: boolean;
}

export type FakeWriteKind =
  | "pageSetup"
  | "insert"
  | "applyLayout"
  | "add"
  | "text"
  | "moveTo"
  | "delete"
  | "shapeDelete"
  | "box"
  | "cell"
  | "autosize"
  | "font"
  | "paragraph"
  | "link"
  | "alt"
  | "table"
  | "addShape"
  | "zorder"
  | "rotation"
  | "tag";

export interface FakeFile {
  bytes: Uint8Array;
  /** getFileAsync fails with this Office error code. */
  refuseCode?: number;
  hangOpen?: boolean;
  failSlice?: number;
  hangSlice?: number;
  /** Slices of this size whatever the caller asked for. */
  sliceSize?: number;
}

const TEXT_TYPES = new Set([
  "GeometricShape",
  "TextBox",
  "Placeholder",
  "Callout",
  "Freeform",
]);

export interface FakePowerPointHost {
  /** Every `.textFrame` access, by shape id. */
  textFrameAccesses: string[];
  syncs: number;
  failedSyncs: number;
  runs: number;
  exports: number;
  fileOpens: number;
  /** Handles getFileAsync handed out and closeAsync has not closed. */
  openFiles: number;
  slicesRead: number[];
  pictureRequests: { slideId: string; width?: number; height?: number }[];
  inserts: { base64: string; options?: PowerPoint.InsertSlideOptions }[];
  adds: PowerPoint.AddSlideOptions[];
  moves: { slideId: string; index: number }[];
  deletes: string[];
  textWrites: { shapeId: string; text: string }[];
  layoutApplies: { slideId: string; layoutId: string }[];
  /** Shapes deleted, by id. */
  shapeDeletes: string[];
  /** Shapes added, by slide and kind. */
  shapeAdds: { slideId: string; kind: string }[];
  autoSizeSets: { shapeId: string; value: string }[];
  boxWrites: { shapeId: string; side: string; value: number }[];
  cellWrites: { shapeId: string; row: number; column: number; text: string }[];
  fontSizeWrites: { shapeId: string; size: number }[];
  /** Font properties set on a range, size included. */
  fontWrites: {
    shapeId: string;
    start: number;
    length: number;
    key: string;
    value: unknown;
  }[];
  paragraphWrites: { shapeId: string; key: string; value: unknown }[];
  tagWrites: { owner: string; key: string; value: string }[];
  /** The kinds of write each sync applied, a failed one's included: one entry per undo step. */
  writeSyncs: FakeWriteKind[][];
  /** Lets a hung sync go on as if PowerPoint had answered late. */
  releaseHang: () => void;
}

interface State {
  pending: (() => void)[];
  writes: { kind: FakeWriteKind; apply: () => void }[];
  poison: Error | null;
  /** How many writes were queued when the batch was poisoned. */
  poisonAt: number;
  hang: boolean;
}

const PNG_SIGNATURE = "\x89PNG\r\n\x1a\n";

/** Base64 of the PNG signature followed by `label`: enough for a check of the format. */
export function fakePngBase64(label: string): string {
  return btoa(PNG_SIGNATURE + label);
}

type Fake = Record<string, unknown> & {
  load: (spec?: string) => Fake;
  queue: (path: string[]) => void;
};

const hostError = (message: string) =>
  Object.assign(new Error(message), { code: "GeneralException" });

/**
 * An object whose scalars throw until loaded. `navigation` holds getters and methods; a getter
 * named in a load path is followed, so "layout/name" loads `layout.name`.
 */
function fake(
  state: State,
  scalars: Record<string, () => unknown>,
  navigation: object = {},
  /** Called on assignment; a setter queues its write for the next sync. */
  setters: Record<string, (value: unknown) => void> = {},
): Fake {
  const loaded = new Set<string>();
  const obj = {} as Fake;
  Object.defineProperties(obj, Object.getOwnPropertyDescriptors(navigation));
  for (const key of new Set([...Object.keys(scalars), "isNullObject"]))
    Object.defineProperty(obj, key, {
      enumerable: true,
      get() {
        if (!loaded.has(key))
          throw new Error(
            `PropertyNotLoaded: ${key} was read before load and sync`,
          );
        return key === "isNullObject"
          ? (scalars.isNullObject?.() ?? false)
          : scalars[key]();
      },
      ...(setters[key] ? { set: setters[key] } : {}),
    });
  obj.queue = (path) => {
    state.pending.push(() => loaded.add("isNullObject"));
    const [head, ...rest] = path;
    if (!head) return;
    if (rest.length === 0 && head in scalars) {
      state.pending.push(() => loaded.add(head));
      return;
    }
    const next = (obj as Record<string, unknown>)[head] as Fake | undefined;
    if (!next || typeof next.queue !== "function")
      throw new Error(`fake: cannot load ${path.join("/")}`);
    next.queue(rest);
  };
  obj.load = (spec = "") => {
    for (const path of spec
      .split(",")
      .map((p) => p.trim())
      .filter(Boolean))
      obj.queue(path.split("/"));
    if (!spec) obj.queue([]);
    return obj;
  };
  return obj;
}

function collection(state: State, items: Fake[]): Fake {
  let loaded = false;
  const obj = {} as Fake;
  Object.defineProperty(obj, "items", {
    get() {
      if (!loaded) throw new Error("PropertyNotLoaded: items");
      return items;
    },
  });
  obj.queue = ([head, ...rest]) => {
    if (head !== "items") throw new Error(`fake: cannot load ${head}`);
    state.pending.push(() => {
      loaded = true;
    });
    for (const item of items) item.queue(rest);
  };
  obj.load = (spec = "") => {
    for (const path of spec
      .split(",")
      .map((p) => p.trim())
      .filter(Boolean))
      obj.queue(path.split("/"));
    return obj;
  };
  return obj;
}

export function installFakePowerPoint(deck: FakeDeck): FakePowerPointHost {
  const host: FakePowerPointHost = {
    textFrameAccesses: [],
    syncs: 0,
    failedSyncs: 0,
    runs: 0,
    exports: 0,
    fileOpens: 0,
    openFiles: 0,
    slicesRead: [],
    pictureRequests: [],
    inserts: [],
    adds: [],
    moves: [],
    deletes: [],
    textWrites: [],
    layoutApplies: [],
    shapeDeletes: [],
    shapeAdds: [],
    autoSizeSets: [],
    boxWrites: [],
    cellWrites: [],
    fontSizeWrites: [],
    fontWrites: [],
    paragraphWrites: [],
    tagWrites: [],
    writeSyncs: [],
    releaseHang: () => {},
  };
  const state: State = {
    pending: [],
    writes: [],
    poison: null,
    poisonAt: 0,
    hang: false,
  };
  const fail = (message: string) => {
    if (state.poison) return;
    state.poison = hostError(message);
    state.poisonAt = state.writes.length;
  };
  const queueWrite = (kind: FakeWriteKind, apply: () => void) => {
    state.writes.push({ kind, apply });
  };

  const paragraphs = (text: string) =>
    deck.softBreaks ? text.replace(/\n/g, "\v") : text;
  const allShapes = (shapes: FakeShape[]): FakeShape[] =>
    shapes.flatMap((shape) => [shape, ...allShapes(shape.children ?? [])]);
  /** slide.tags and shape.tags (PowerPointApi 1.3): keys are upper-cased as PowerPoint does. */
  const tagCollection = (owner: {
    id: string;
    tags?: Record<string, string>;
  }) =>
    Object.assign(
      collection(
        state,
        Object.entries(owner.tags ?? {}).map(([key, value]) =>
          fake(state, { key: () => key, value: () => value }),
        ),
      ),
      {
        getItemOrNullObject: (key: string) =>
          fake(state, {
            key: () => key.toUpperCase(),
            value: () => owner.tags?.[key.toUpperCase()] ?? "",
            isNullObject: () => owner.tags?.[key.toUpperCase()] === undefined,
          }),
        add: (key: string, value: string) => {
          host.tagWrites.push({ owner: owner.id, key, value });
          queueWrite("tag", () => {
            owner.tags = { ...owner.tags, [key.toUpperCase()]: value };
          });
        },
      },
    );
  const clientResult = <T>(value: () => T) => {
    let ready = false;
    state.pending.push(() => {
      ready = true;
    });
    return {
      get value() {
        if (!ready)
          throw new Error("PropertyNotLoaded: value was read before sync");
        return value();
      },
    };
  };
  const GROW = "AutoSizeShapeToFitText";
  const nullShape = () =>
    fake(state, {
      id: () => "",
      name: () => "",
      type: () => "",
      left: () => 0,
      top: () => 0,
      width: () => 0,
      height: () => 0,
      isNullObject: () => true,
    });

  const shapeProxy = (
    spec: FakeShape,
    owner?: { shapes: FakeShape[]; proxies: Fake[] },
  ): Fake => {
    const hasTextFrame =
      TEXT_TYPES.has(spec.type) && !(spec.holds && !TEXT_TYPES.has(spec.holds));
    const current = () => spec.text ?? "";
    const paragraphAt = (start: number) =>
      current()
        .slice(0, start)
        .split(/\r\n|\r|\n/).length - 1;
    /** Office.js applies queued writes in order, each on the text the earlier ones left. */
    const write = (start: number, length: number) => (value: unknown) => {
      if (spec.writeFails) fail("text write refused");
      queueWrite("text", () => {
        const text = current();
        const written = spec.breaksStay
          ? `${String(value)}${(text.slice(start, start + length).match(/\r\n|\r|\n/g) ?? []).join("")}`
          : String(value);
        // The range's paragraphs become the written ones, in the look of the one the merge keeps.
        if (spec.paragraphs) {
          const first = paragraphAt(start);
          const last = paragraphAt(start + length);
          while (spec.paragraphs.length <= paragraphAt(text.length))
            spec.paragraphs.push({ level: 1 });
          const look = spec.paragraphs[
            spec.mergeKeeps === "last" ? last : first
          ] ?? { level: 1 };
          spec.paragraphs.splice(
            first,
            last - first + 1,
            ...Array.from(
              { length: written.split(/\r\n|\r|\n/).length },
              () => ({ ...look }),
            ),
          );
        }
        spec.text = `${text.slice(0, start)}${written}${text.slice(start + length)}`;
        // Measured on Windows: written text takes the look of its range's start.
        if (spec.chars) {
          const look = spec.chars[start] ?? {};
          spec.chars.splice(
            start,
            length,
            ...Array.from(written, () => ({ ...look })),
          );
        }
        host.textWrites.push({ shapeId: spec.id, text: written });
      });
    };
    const FONT_DEFAULTS: Record<FontKey, () => unknown> = {
      bold: () => false,
      italic: () => false,
      underline: () => "None",
      name: () => "Aptos",
      size: () => spec.fontSize ?? 18,
      color: () => "#1F2A44",
    };
    const paragraphsIn = (start: number, length: number) => {
      const first = paragraphAt(start);
      const last = paragraphAt(start + Math.max(0, length - 1));
      return Array.from({ length: last - first + 1 }, (_, k) => first + k);
    };
    const range = (start: number, length: number): Fake => {
      const whole = start === 0 && length === current().length;
      const mixed = (spec.formatBreaks ?? []).some(
        (at) => at > start && at < start + length,
      );
      const linksIn = () =>
        (spec.links ?? [])
          .filter(
            (link) =>
              link.start < start + length && start < link.start + link.length,
          )
          .sort((a, b) => a.start - b.start);
      const fontValue = (key: FontKey) => () => {
        if (mixed) return null;
        const values = new Set(
          Array.from(
            { length: Math.max(1, length) },
            (_, k) => spec.chars?.[start + k]?.[key] ?? FONT_DEFAULTS[key](),
          ),
        );
        return values.size === 1 ? [...values][0] : null;
      };
      const setFont = (key: FontKey) => (value: unknown) => {
        host.fontWrites.push({ shapeId: spec.id, start, length, key, value });
        if (key === "size")
          host.fontSizeWrites.push({ shapeId: spec.id, size: Number(value) });
        queueWrite("font", () => {
          if (key === "size" && whole && !spec.chars) {
            spec.fontSize = Number(value);
            return;
          }
          spec.chars ??= Array.from(current(), () => ({}));
          for (let k = start; k < start + length; k++)
            spec.chars[k] = { ...spec.chars[k], [key]: value };
        });
      };
      const paragraphFormat = (index: number) =>
        spec.paragraphs?.[index] ?? { level: 1 };
      const setParagraph =
        (key: "level" | "align", name: string) => (value: unknown) => {
          host.paragraphWrites.push({ shapeId: spec.id, key: name, value });
          queueWrite("paragraph", () => {
            if (spec.paragraphFormatsStay) return;
            spec.paragraphs ??= [];
            for (const index of paragraphsIn(start, length))
              spec.paragraphs[index] = {
                ...paragraphFormat(index),
                [key]: value,
              };
          });
        };
      return fake(
        state,
        {
          text: () => {
            const from = start + (spec.rangeDrift ?? 0);
            return whole ? current() : current().slice(from, from + length);
          },
        },
        {
          font: fake(
            state,
            {
              bold: fontValue("bold"),
              italic: fontValue("italic"),
              underline: fontValue("underline"),
              name: fontValue("name"),
              size: fontValue("size"),
              color: fontValue("color"),
            },
            {},
            {
              bold: setFont("bold"),
              italic: setFont("italic"),
              underline: setFont("underline"),
              name: setFont("name"),
              size: setFont("size"),
              color: setFont("color"),
            },
          ),
          hyperlinks: {
            getCount: () => clientResult(() => linksIn().length),
            getItemAt: (index: number) => {
              const link = () => linksIn()[index];
              return fake(
                state,
                {
                  address: () => link()?.address ?? "",
                  screenTip: () => link()?.screenTip ?? "",
                },
                {
                  delete: () =>
                    queueWrite("link", () => {
                      const gone = link();
                      spec.links = (spec.links ?? []).filter(
                        (item) => item !== gone,
                      );
                    }),
                },
              );
            },
          },
          setHyperlink: (options: { address?: string; screenTip?: string }) =>
            queueWrite("link", () => {
              const kept = (spec.links ?? []).filter(
                (link) => !linksIn().includes(link),
              );
              spec.links = [...kept, { start, length, ...options }];
            }),
          getSubstring: (offset: number, count: number) => {
            if (offset < 0 || offset + count > length)
              fail("getSubstring out of range");
            if (count === 0 && spec.emptyRangesFail)
              fail("getSubstring of no characters");
            return range(start + offset, count);
          },
          paragraphFormat: fake(
            state,
            {
              indentLevel: () => paragraphFormat(paragraphAt(start)).level,
              horizontalAlignment: () =>
                paragraphFormat(paragraphAt(start)).align ?? "Left",
            },
            {
              get bulletFormat() {
                if (spec.bulletsUnread) fail("bulletFormat not supported");
                return fake(
                  state,
                  {
                    visible: () => !!paragraphFormat(paragraphAt(start)).bullet,
                    type: () =>
                      paragraphFormat(paragraphAt(start)).bullet
                        ? "Unnumbered"
                        : "None",
                    style: () =>
                      paragraphFormat(paragraphAt(start)).bullet ??
                      "Unsupported",
                  },
                  {},
                  {
                    visible: () => {
                      throw new Error(
                        "fake: bulletFormat.visible is never set",
                      );
                    },
                  },
                );
              },
            },
            {
              indentLevel: setParagraph("level", "indentLevel"),
              horizontalAlignment: setParagraph("align", "horizontalAlignment"),
            },
          ),
        },
        { text: write(start, length) },
      );
    };
    const frame = () =>
      fake(
        state,
        {
          hasText: () => current().length > 0,
          autoSizeSetting: () => spec.autoSize ?? "AutoSizeNone",
        },
        { textRange: range(0, current().length) },
        {
          autoSizeSetting: (value) => {
            host.autoSizeSets.push({ shapeId: spec.id, value: String(value) });
            if (value === "AutoSizeMixed") fail("InvalidArgument");
            queueWrite("autosize", () => {
              spec.autoSize = String(value);
              if (value === GROW && spec.fitHeight)
                spec.height = spec.fitHeight(current());
            });
          },
        },
      );
    const nullFrame = () =>
      fake(
        state,
        {
          hasText: () => false,
          autoSizeSetting: () => null,
          isNullObject: () => true,
        },
        {
          get textRange() {
            fail("null object");
            return range(0, 0);
          },
        },
      );
    const tableValues = spec.table ?? [];
    const box =
      (side: "left" | "top" | "width" | "height") => (value: unknown) => {
        host.boxWrites.push({ shapeId: spec.id, side, value: Number(value) });
        queueWrite("box", () => {
          spec[side] = Number(value);
        });
      };
    const alt =
      (key: "altTextTitle" | "altTextDescription" | "isDecorative") =>
      (value: unknown) =>
        queueWrite("alt", () => {
          Object.assign(spec, { [key]: value });
        });
    const outside = (row: number, column: number) =>
      row >= tableValues.length || column >= (tableValues[0]?.length ?? 0);
    const coveredCell = (row: number, column: number) =>
      (spec.merged ?? []).includes(`${row}:${column}`);
    const cell = (row: number, column: number) =>
      fake(
        state,
        {
          text: () => tableValues[row][column],
          isNullObject: () => outside(row, column) || coveredCell(row, column),
        },
        {
          split: (rows: number, columns: number) =>
            queueWrite("table", () => {
              const area = (spec.areas ?? []).find(
                (item) => item.row === row && item.column === column,
              );
              if (area) {
                spec.areas = spec.areas!.filter((item) => item !== area);
                spec.merged = (spec.merged ?? []).filter((key) => {
                  const [r, c] = key.split(":").map(Number);
                  return !(
                    r >= area.row &&
                    r < area.row + area.rows &&
                    c >= area.column &&
                    c < area.column + area.columns
                  );
                });
                return;
              }
              // Assumed: an unmerged cell gets new columns and rows after it.
              for (const values of tableValues)
                values.splice(column + 1, 0, ...Array(columns - 1).fill(""));
              tableValues.splice(
                row + 1,
                0,
                ...Array.from({ length: rows - 1 }, () =>
                  Array(tableValues[0]?.length ?? 0).fill(""),
                ),
              );
            }),
        },
        {
          text: (value) => {
            host.cellWrites.push({
              shapeId: spec.id,
              row,
              column,
              text: String(value),
            });
            if (coveredCell(row, column)) fail("null object");
            queueWrite("cell", () => {
              if (!outside(row, column))
                tableValues[row][column] = paragraphs(String(value));
            });
          },
        },
      );
    const lines = (rows: boolean) => ({
      add: (index?: number | null, count?: number) =>
        queueWrite("table", () => {
          const n = count || 1;
          const along = rows
            ? tableValues.length
            : (tableValues[0]?.length ?? 0);
          const at =
            index === null || index === undefined || index < 0 || index > along
              ? along
              : index;
          if (rows)
            tableValues.splice(
              at,
              0,
              ...Array.from({ length: n }, () =>
                Array(tableValues[0]?.length ?? 0).fill(""),
              ),
            );
          else
            for (const values of tableValues)
              values.splice(at, 0, ...Array(n).fill(""));
        }),
      getItemAt: (index: number) => ({
        delete: () =>
          queueWrite("table", () => {
            if (rows) tableValues.splice(index, 1);
            else for (const values of tableValues) values.splice(index, 1);
          }),
      }),
    });
    return fake(
      state,
      {
        id: () => spec.id,
        name: () => spec.name ?? `Shape ${spec.id}`,
        type: () => spec.type,
        left: () => spec.left ?? 0,
        top: () => spec.top ?? 0,
        width: () => spec.width ?? 100,
        height: () => spec.height ?? 50,
        zOrderPosition: () => spec.z ?? 0,
        rotation: () => spec.rotation ?? 0,
        visible: () => spec.visible ?? true,
        altTextTitle: () => spec.altTextTitle ?? "",
        altTextDescription: () => spec.altTextDescription ?? "",
        isDecorative: () => spec.isDecorative ?? false,
      },
      {
        get textFrame() {
          host.textFrameAccesses.push(spec.id);
          if (!hasTextFrame) fail(`${spec.type} has no text frame`);
          return frame();
        },
        getTextFrameOrNullObject: () => (hasTextFrame ? frame() : nullFrame()),
        get placeholderFormat() {
          if (spec.type !== "Placeholder") fail("not a placeholder");
          // Documented: null only for an empty placeholder.
          return fake(state, {
            type: () => spec.role ?? "Body",
            containedType: () => spec.holds ?? (current() ? "TextBox" : null),
          });
        },
        getTable: () => {
          if (!spec.table) fail("not a table");
          return fake(
            state,
            {
              rowCount: () => tableValues.length,
              columnCount: () => tableValues[0]?.length ?? 0,
              values: () => tableValues.map((row) => [...row]),
            },
            {
              getCellOrNullObject: cell,
              rows: lines(true),
              columns: lines(false),
              mergeCells: (
                row: number,
                column: number,
                rows: number,
                columns: number,
              ) =>
                queueWrite("table", () => {
                  spec.areas = [
                    ...(spec.areas ?? []),
                    { row, column, rows, columns },
                  ];
                  for (let r = row; r < row + rows; r++)
                    for (let c = column; c < column + columns; c++)
                      if (r !== row || c !== column)
                        spec.merged = [...(spec.merged ?? []), `${r}:${c}`];
                }),
              getMergedAreas: () =>
                collection(
                  state,
                  (spec.areas ?? []).map((area) =>
                    fake(state, {
                      rowIndex: () => area.row,
                      columnIndex: () => area.column,
                      rowCount: () => area.rows,
                      columnCount: () => area.columns,
                    }),
                  ),
                ),
            },
          );
        },
        get tags() {
          return tagCollection(spec);
        },
        get group() {
          if (spec.type !== "Group") fail("not a group");
          const children = spec.children ?? [];
          const proxies = children.map((child) => shapeProxy(child));
          return {
            shapes: Object.assign(collection(state, proxies), {
              getItem: (id: string) =>
                byIdOrFail(
                  proxies,
                  children.map((child) => child.id),
                  id,
                ),
              getItemOrNullObject: (id: string) => {
                const at = children.findIndex((child) => child.id === id);
                return at >= 0 ? proxies[at] : nullShape();
              },
            }),
          };
        },
        setHyperlink: (options: { address: string; screenTip?: string }) =>
          queueWrite("link", () => {
            spec.shapeLink = options;
          }),
        setZOrder: (position: string) =>
          queueWrite("zorder", () => {
            const siblings = owner?.shapes ?? [spec];
            const zOf = (shape: FakeShape) => shape.z ?? 0;
            const others = siblings
              .filter((shape) => shape !== spec)
              .map(zOf)
              .sort((a, b) => a - b);
            const z = zOf(spec);
            const above = others.filter((value) => value > z);
            const below = others.filter((value) => value < z);
            if (position === "BringToFront")
              spec.z = Math.max(z, ...others) + 1;
            else if (position === "SendToBack")
              spec.z = Math.min(z, ...others) - 1;
            else if (position === "BringForward" && above.length > 0)
              spec.z = (above[0] + (above[1] ?? above[0] + 2)) / 2;
            else if (position === "SendBackward" && below.length > 0)
              spec.z =
                (below[below.length - 1] +
                  (below[below.length - 2] ?? below[below.length - 1] - 2)) /
                2;
          }),
        delete: () => {
          host.shapeDeletes.push(spec.id);
          if (!owner) fail("fake: shape delete outside a slide");
          queueWrite("shapeDelete", () => {
            const at = owner!.shapes.indexOf(spec);
            if (at < 0) return;
            owner!.shapes.splice(at, 1);
            owner!.proxies.splice(at, 1);
          });
        },
      },
      {
        left: box("left"),
        top: box("top"),
        width: box("width"),
        height: box("height"),
        rotation: (value: unknown) =>
          queueWrite("rotation", () => {
            spec.rotation = Number(value);
          }),
        altTextTitle: alt("altTextTitle"),
        altTextDescription: alt("altTextDescription"),
        isDecorative: alt("isDecorative"),
      },
    );
  };

  const layoutOfSlide = (slide: FakeSlide) => {
    const name = slide.layout ?? "Title and Content";
    for (const master of deck.masters ?? []) {
      const layout = master.layouts.find((item) =>
        slide.layoutId ? item.id === slide.layoutId : item.name === name,
      );
      if (layout) return { layout, master };
    }
    return undefined;
  };
  let slides: Fake[] = [];
  const placeSlide = (at: number, added: FakeSlide) => {
    deck.slides.splice(at, 0, added);
    slides.splice(at, 0, slideProxy(added));
  };
  const moveSlide = (slideId: string, index: number) => {
    const from = deck.slides.findIndex((slide) => slide.id === slideId);
    const [moved] = deck.slides.splice(from, 1);
    deck.slides.splice(index, 0, moved);
    const [proxy] = slides.splice(from, 1);
    slides.splice(index, 0, proxy);
  };
  const removeSlide = (slideId: string) => {
    const at = deck.slides.findIndex((slide) => slide.id === slideId);
    if (at < 0) return;
    const on = layoutOfSlide(deck.slides[at]);
    const [removed] = deck.slides.splice(at, 1);
    slides.splice(at, 1);
    const masterId = removed.masterId ?? on?.master.id;
    if (
      on &&
      on.layout.preserve === false &&
      !deck.slides.some((slide) => layoutOfSlide(slide)?.layout === on.layout)
    ) {
      const index = on.master.layouts.indexOf(on.layout);
      on.master.layouts.splice(index, 1);
      layoutProxies.get(on.master)?.splice(index, 1);
    }
    if (
      deck.dropsUnusedMasters &&
      masterId &&
      (deck.masters?.length ?? 0) > 1 &&
      !deck.slides.some(
        (slide) =>
          (slide.masterId ?? layoutOfSlide(slide)?.master.id) === masterId,
      )
    ) {
      const index = deck.masters!.findIndex((master) => master.id === masterId);
      if (index >= 0) {
        deck.masters!.splice(index, 1);
        masterProxies.splice(index, 1);
      }
    }
  };
  /**
   * As PowerPoint applies pageSetup (measured 2026-12-18): each dimension alone, as an "ensure
   * fit" step that scales the slides' own boxes and font sizes by the smaller ratio, centred.
   * Placeholders that take their layout's box are left to the layout.
   */
  const resizeDeck = (width: number, height: number) => {
    const oldWidth = deck.slideWidth ?? 960;
    const oldHeight = deck.slideHeight ?? 540;
    const f = Math.min(width / oldWidth, height / oldHeight);
    for (const slide of deck.slides)
      for (const shape of slide.shapes) {
        if (shape.type === "Placeholder") continue;
        if (
          shape.left === undefined ||
          shape.top === undefined ||
          shape.width === undefined ||
          shape.height === undefined
        )
          continue;
        const cx =
          width / 2 + (shape.left + shape.width / 2 - oldWidth / 2) * f;
        const cy =
          height / 2 + (shape.top + shape.height / 2 - oldHeight / 2) * f;
        shape.width *= f;
        shape.height *= f;
        shape.left = cx - shape.width / 2;
        shape.top = cy - shape.height / 2;
        if (shape.fontSize !== undefined) shape.fontSize *= f;
      }
    deck.slideWidth = width;
    deck.slideHeight = height;
  };
  let masterProxies: Fake[] = [];
  const FOOTER_ROLES = new Set(["Footer", "Date", "SlideNumber"]);
  // A host installed again on the same deck must not hand out an id a slide already has.
  let nextSlideId = Math.max(
    400,
    ...deck.slides
      .map((slide) => Number(slide.id.split("#")[0]) + 1)
      .filter(Number.isFinite),
  );
  let nextShapeId = 9000;
  const emptyCopy = (shape: FakeShape): FakeShape => ({
    ...shape,
    id: String(nextShapeId++),
    text: "",
  });

  const slideProxy = (slide: FakeSlide): Fake => {
    const shapeProxies: Fake[] = [];
    const owner = { shapes: slide.shapes, proxies: shapeProxies };
    shapeProxies.push(...slide.shapes.map((shape) => shapeProxy(shape, owner)));
    const shapes = Object.assign(collection(state, shapeProxies), {
      addTextBox: (text: string, options: PowerPoint.ShapeAddOptions = {}) => {
        host.shapeAdds.push({ slideId: slide.id, kind: "textBox" });
        queueWrite("addShape", () => {
          const added: FakeShape = {
            id: String(nextShapeId++),
            name: `TextBox ${slide.shapes.length + 1}`,
            type: "TextBox",
            text: deck.softBreaks
              ? paragraphs(text)
              : text.replace(/\n/g, "\r"),
            left: options.left ?? 100,
            top: options.top ?? 100,
            width: options.width ?? 200,
            height: options.height ?? 40,
          };
          slide.shapes.push(added);
          shapeProxies.push(shapeProxy(added, owner));
        });
      },
      addTable: (
        rows: number,
        columns: number,
        options: PowerPoint.TableAddOptions = {},
      ) => {
        host.shapeAdds.push({ slideId: slide.id, kind: "table" });
        queueWrite("addShape", () => {
          const added: FakeShape = {
            id: String(nextShapeId++),
            name: `Table ${slide.shapes.length + 1}`,
            type: "Table",
            table:
              options.values?.map((row) => row.map(paragraphs)) ??
              Array.from({ length: rows }, () => Array(columns).fill("")),
            left: options.left ?? 100,
            top: options.top ?? 100,
            width: options.width ?? columns * 100,
            height: options.height ?? rows * 30,
          };
          slide.shapes.push(added);
          shapeProxies.push(shapeProxy(added, owner));
        });
      },
      getItem: (id: string) =>
        byIdOrFail(
          shapeProxies,
          slide.shapes.map((shape) => shape.id),
          id,
        ),
      getItemOrNullObject: (id: string) => {
        const at = slide.shapes.findIndex((shape) => shape.id === id);
        if (at >= 0) return shapeProxies[at];
        const nested = deck.nestedLookup
          ? allShapes(slide.shapes).find((shape) => shape.id === id)
          : undefined;
        return nested ? shapeProxy(nested) : nullShape();
      },
    });
    return fake(
      state,
      { id: () => slide.id },
      {
        layout: fake(
          state,
          {
            name: () => slide.layout ?? "Title and Content",
            id: () => slide.layoutId ?? layoutOfSlide(slide)?.layout.id ?? "",
          },
          {
            get shapes() {
              return collection(
                state,
                (layoutOfSlide(slide)?.layout.shapes ?? []).map((shape) =>
                  shapeProxy(shape),
                ),
              );
            },
          },
        ),
        slideMaster: fake(
          state,
          {
            name: () => slide.master ?? "Office Theme",
            id: () => slide.masterId ?? layoutOfSlide(slide)?.master.id ?? "",
          },
          {
            get shapes() {
              return collection(
                state,
                (layoutOfSlide(slide)?.master.shapes ?? []).map((shape) =>
                  shapeProxy(shape),
                ),
              );
            },
          },
        ),
        shapes,
        get tags() {
          return tagCollection(slide);
        },
        get hyperlinks() {
          return collection(
            state,
            allShapes(slide.shapes).flatMap((shape) => [
              ...(shape.shapeLink
                ? [
                    fake(
                      state,
                      {
                        address: () => shape.shapeLink!.address,
                        type: () => "Shape",
                      },
                      {
                        getLinkedShapeOrNullObject: () =>
                          fake(state, { id: () => shape.id }),
                        delete: () =>
                          queueWrite("link", () => {
                            delete shape.shapeLink;
                          }),
                      },
                    ),
                  ]
                : []),
              ...(shape.links ?? []).map((link) =>
                fake(
                  state,
                  {
                    address: () => link.address ?? "",
                    type: () => "TextRange",
                  },
                  { getLinkedShapeOrNullObject: nullShape },
                ),
              ),
            ]),
          );
        },
        // Assumed, not measured: the title moves to the layout's title box, and the layout's
        // placeholders the slide lacks come in empty (the Mac run of 2026-12-01 saw the subline).
        applyLayout: (layoutProxy: Fake) => {
          const target = layoutOf.get(layoutProxy);
          host.layoutApplies.push({
            slideId: slide.id,
            layoutId: target?.layout.id ?? "",
          });
          if (!target) {
            fail("applyLayout refused");
            return;
          }
          queueWrite("applyLayout", () => {
            slide.layout = target.layout.name;
            slide.layoutId = target.layout.id;
            slide.master = target.master.name;
            slide.masterId = target.master.id;
            const placeholders = target.layout.shapes.filter(
              (shape) =>
                shape.type === "Placeholder" &&
                !FOOTER_ROLES.has(shape.role ?? ""),
            );
            for (const shape of slide.shapes) {
              const own = placeholders.find(
                (item) => item.role === shape.role && shape.role === "Title",
              );
              if (shape.type === "Placeholder" && own)
                Object.assign(shape, {
                  left: own.left,
                  top: own.top,
                  width: own.width,
                  height: own.height,
                });
            }
            const counted = new Map<string, number>();
            if (!deck.applyLayoutAddsNothing)
              for (const shape of placeholders) {
                const role = shape.role ?? "Body";
                const seen = (counted.get(role) ?? 0) + 1;
                counted.set(role, seen);
                const onSlide = slide.shapes.filter(
                  (item) =>
                    item.type === "Placeholder" &&
                    (item.role ?? "Body") === role,
                ).length;
                if (onSlide < seen) {
                  const added = emptyCopy(shape);
                  slide.shapes.push(added);
                  shapeProxies.push(shapeProxy(added, owner));
                }
              }
          });
        },
        moveTo: (index: number) => {
          host.moves.push({ slideId: slide.id, index });
          if (index < 0 || index >= deck.slides.length) fail("InvalidArgument");
          else queueWrite("moveTo", () => moveSlide(slide.id, index));
        },
        delete: () => {
          host.deletes.push(slide.id);
          queueWrite("delete", () => removeSlide(slide.id));
        },
        exportAsBase64: () => {
          host.exports += 1;
          const exported = deck.slideExports?.[slide.id] ?? slide.exported;
          if (exported === "hang") state.hang = true;
          else if (!exported || exported === "fail") fail("export failed");
          const result = fake(state, {
            value: () =>
              exported instanceof Uint8Array ? base64(exported) : "",
          });
          result.queue(["value"]);
          return result;
        },
        getImageAsBase64: (options?: { width?: number; height?: number }) => {
          host.pictureRequests.push({ slideId: slide.id, ...options });
          if (deck.pictureFails) fail("slide picture failed");
          if (deck.pictureHangs) state.hang = true;
          let ready = false;
          state.pending.push(() => {
            ready = true;
          });
          return {
            get value() {
              if (!ready)
                throw new Error(
                  "PropertyNotLoaded: value was read before sync",
                );
              return slide.picture ?? fakePngBase64(slide.id);
            },
          };
        },
      },
    );
  };
  const nullSlide = (): Fake =>
    fake(
      state,
      { id: () => "", isNullObject: () => true },
      {
        layout: fake(state, { name: () => "" }),
        get shapes() {
          fail("null slide");
          return collection(state, []);
        },
      },
    );

  const shapesById = () =>
    new Map(
      deck.slides
        .flatMap((slide) => allShapes(slide.shapes))
        .map((shape) => [shape.id, shape]),
    );

  const layoutOf = new WeakMap<
    object,
    { layout: FakeLayout; master: FakeMaster }
  >();
  const byIdOrFail = (items: Fake[], ids: string[], id: string): Fake => {
    const index = ids.indexOf(id);
    if (index < 0) fail("ItemNotFound");
    return items[index] ?? fake(state, { id: () => "" });
  };

  /** As documented: at the end, on the given layout of the given master. */
  const newSlide = (options: PowerPoint.AddSlideOptions = {}) => {
    const master = (deck.masters ?? []).find(
      (item) => item.id === options.slideMasterId,
    );
    const layout = master?.layouts.find((item) => item.id === options.layoutId);
    if (!master || !layout) return null;
    const slide: FakeSlide = {
      id: `${nextSlideId++}#${nextSlideId * 7919}`,
      layout: layout.name,
      layoutId: layout.id,
      master: master.name,
      masterId: master.id,
      shapes: layout.shapes
        .filter(
          (shape) =>
            shape.type === "Placeholder" &&
            (deck.addKeepsFooters || !FOOTER_ROLES.has(shape.role ?? "")),
        )
        .map((shape) =>
          FOOTER_ROLES.has(shape.role ?? "")
            ? { ...shape, id: String(nextShapeId++) }
            : emptyCopy(shape),
        ),
    };
    return slide;
  };
  let addsThisSync: FakeSlide[] = [];

  const presentation = () => {
    slides = deck.slides.map(slideProxy);
    const slideCollection = collection(state, slides);
    return Object.assign(slideCollection, {
      add: (options?: PowerPoint.AddSlideOptions) => {
        host.adds.push(options ?? {});
        const slide = newSlide(options);
        if (!slide) {
          fail("InvalidArgument");
          return;
        }
        queueWrite("add", () => {
          addsThisSync.push(slide);
          if (deck.addsReversed)
            placeSlide(deck.slides.length - addsThisSync.length + 1, slide);
          else placeSlide(deck.slides.length, slide);
        });
      },
      getItemOrNullObject: (id: string) => {
        const index = deck.slides.findIndex((slide) => slide.id === id);
        return index >= 0 ? slides[index] : nullSlide();
      },
      getItem: (id: string) => {
        const index = deck.slides.findIndex((slide) => slide.id === id);
        if (index < 0) fail("ItemNotFound");
        return index >= 0 ? slides[index] : nullSlide();
      },
    });
  };

  const layoutShapes = (layout: FakeLayout): Fake => {
    const shapes = collection(
      state,
      layout.shapes.map((shape) => shapeProxy(shape)),
    );
    if (layout.shapesRefused)
      shapes.load = () => {
        fail("layout shapes refused");
        return shapes;
      };
    return shapes;
  };
  const layoutProxy = (layout: FakeLayout, master: FakeMaster): Fake => {
    const proxy = fake(
      state,
      { id: () => layout.id, name: () => layout.name },
      { shapes: layoutShapes(layout) },
    );
    layoutOf.set(proxy, { layout, master });
    return proxy;
  };
  const layoutProxies = new Map<FakeMaster, Fake[]>();
  const masterProxy = (master: FakeMaster): Fake => {
    const layouts = master.layouts.map((layout) => layoutProxy(layout, master));
    layoutProxies.set(master, layouts);
    return fake(
      state,
      { id: () => master.id, name: () => master.name },
      {
        shapes: collection(
          state,
          (master.shapes ?? []).map((shape) => shapeProxy(shape)),
        ),
        layouts: Object.assign(collection(state, layouts), {
          getItem: (id: string) =>
            byIdOrFail(
              layouts,
              master.layouts.map((layout) => layout.id),
              id,
            ),
        }),
      },
    );
  };

  const context = {
    presentation: {} as Record<string, unknown>,
    sync: (): Promise<void> => {
      host.syncs += 1;
      if (state.hang) {
        state.hang = false;
        return new Promise<void>((resolve, reject) => {
          host.releaseHang = () => {
            host.syncs -= 1;
            context.sync().then(resolve, reject);
          };
        });
      }
      const writes = state.writes;
      const failing = [deck.failWrite ?? []].flat();
      const refused = writes.findIndex(({ kind }) => failing.includes(kind));
      const [poison, stop] =
        state.poison && (refused < 0 || state.poisonAt <= refused)
          ? [state.poison, state.poisonAt]
          : refused >= 0
            ? [hostError(`${writes[refused].kind} refused`), refused]
            : [null, writes.length];
      const pending = state.pending;
      state.poison = null;
      state.pending = [];
      state.writes = [];
      addsThisSync = [];
      const applied = writes.slice(0, stop);
      for (const { apply } of applied) apply();
      if (applied.length > 0)
        host.writeSyncs.push(applied.map(({ kind }) => kind));
      if (poison) {
        host.failedSyncs += 1;
        return Promise.reject(poison);
      }
      for (const apply of pending) apply();
      return Promise.resolve();
    },
  };

  (globalThis as { PowerPoint?: unknown }).PowerPoint = {
    run: <T>(batch: (ctx: typeof context) => Promise<T>) => {
      host.runs += 1;
      state.poison = null;
      state.pending = [];
      state.writes = [];
      state.hang = false;
      const slideCollection = presentation();
      const masters = (deck.masters ?? []).map(masterProxy);
      masterProxies = masters;
      context.presentation = {
        slides: slideCollection,
        slideMasters: Object.assign(collection(state, masters), {
          getItem: (id: string) =>
            byIdOrFail(
              masters,
              (deck.masters ?? []).map((master) => master.id),
              id,
            ),
        }),
        // As documented: after targetSlideId, at the start without one, SlideNotFound for an unknown id.
        insertSlidesFromBase64: (
          base64File: string,
          options?: PowerPoint.InsertSlideOptions,
        ) => {
          host.inserts.push({ base64: base64File, options });
          if (designLinksCustomXml(base64File)) fail("InvalidArgument");
          const target = options?.targetSlideId;
          if (target && !deck.slides.some((slide) => slide.id === target))
            fail("SlideNotFound");
          const source =
            typeof deck.insertedSlides === "function"
              ? deck.insertedSlides(base64File, options)
              : deck.insertedSlides;
          if (!source) fail("insert failed");
          queueWrite("insert", () => {
            const at = target
              ? deck.slides.findIndex((slide) => slide.id === target) + 1
              : 0;
            const neighbour = deck.slides[Math.max(0, at - 1)];
            const owner =
              (neighbour && layoutOfSlide(neighbour)?.master) ??
              deck.masters?.[0];
            const added = (source ?? []).map(
              (slide): FakeSlide => ({
                ...slide,
                id: `${nextSlideId++}#${nextSlideId * 7907}`,
                shapes: slide.shapes.map((shape) => ({ ...shape })),
              }),
            );
            const brought = deck.insertAddsMaster;
            const held = (deck.masters ?? []).find(
              (master) => master.id === brought?.id,
            );
            if (brought && options?.formatting === "KeepSourceFormatting") {
              const unpreserved = (layout: FakeLayout): FakeLayout => ({
                ...layout,
                preserve: false,
              });
              if (!held) {
                const copy = {
                  ...brought,
                  layouts: brought.layouts.map(unpreserved),
                };
                (deck.masters ??= []).push(copy);
                masters.push(masterProxy(copy));
              } else
                brought.layouts.forEach((layout, i) => {
                  if (held.layouts.some((item) => item.id === layout.id))
                    return;
                  const back = unpreserved(layout);
                  const at = Math.min(i, held.layouts.length);
                  held.layouts.splice(at, 0, back);
                  layoutProxies
                    .get(held)
                    ?.splice(at, 0, layoutProxy(back, held));
                });
            }
            added.forEach((slide, i) => placeSlide(at + i, slide));
            const extra = deck.insertAddsLayout;
            if (extra && owner && !owner.layouts.includes(extra)) {
              owner.layouts.push(extra);
              layoutProxies.get(owner)?.push(layoutProxy(extra, owner));
            }
          });
        },
        getSelectedSlides: () => {
          if (deck.selectionFails) fail("no selection in this view");
          const ids = deck.selectedSlideIds ?? [];
          const active = deck.activeSlideId ?? ids[0];
          const ordered = [
            ...ids.filter((id) => id === active),
            ...ids.filter((id) => id !== active),
          ];
          const selected = ordered.flatMap((id) =>
            deck.slides.filter((slide) => slide.id === id),
          );
          return collection(state, selected.map(slideProxy));
        },
        getSelectedShapes: () => {
          const byId = shapesById();
          return collection(
            state,
            (deck.selectedShapeIds ?? []).map((id) =>
              shapeProxy(byId.get(id)!),
            ),
          );
        },
        getSelectedTextRange: () => {
          if (deck.selectedText === undefined) fail("no text selected");
          return fake(state, { text: () => deck.selectedText ?? "" });
        },
        pageSetup: fake(
          state,
          {
            slideWidth: () => deck.slideWidth ?? 960,
            slideHeight: () => deck.slideHeight ?? 540,
          },
          {},
          {
            slideWidth: (value) =>
              queueWrite("pageSetup", () =>
                resizeDeck(Number(value), deck.slideHeight ?? 540),
              ),
            slideHeight: (value) =>
              queueWrite("pageSetup", () =>
                resizeDeck(deck.slideWidth ?? 960, Number(value)),
              ),
          },
        ),
      };
      return batch(context);
    },
  };
  installFakeFile(deck, host);
  return host;
}

const officeGlobal = () =>
  (
    globalThis as unknown as {
      Office: { context: Record<string, unknown>; FileType?: unknown };
    }
  ).Office;

/** getFileAsync as Office.js documents it: a handle, sliced reads, closeAsync, two handles at most. */
function installFakeFile(deck: FakeDeck, host: FakePowerPointHost) {
  const office = officeGlobal();
  office.FileType = { Compressed: "compressed" };
  const later = (fn: () => void) => setTimeout(fn, 0);
  office.context.document = {
    getFileAsync: (
      _type: string,
      options: { sliceSize?: number },
      callback: (result: unknown) => void,
    ) => {
      const file = deck.file;
      if (file?.hangOpen) return;
      if (!file || file.refuseCode !== undefined || host.openFiles >= 2) {
        later(() =>
          callback({
            status: "failed",
            error: {
              code: host.openFiles >= 2 ? 11000 : (file?.refuseCode ?? 5001),
              message: "fake refusal",
            },
          }),
        );
        return;
      }
      host.fileOpens += 1;
      host.openFiles += 1;
      const bytes = new Uint8Array(file.bytes);
      const sliceSize = file.sliceSize ?? options.sliceSize ?? 4194304;
      let closed = false;
      later(() =>
        callback({
          status: "succeeded",
          value: {
            size: bytes.length,
            sliceCount: Math.ceil(bytes.length / sliceSize),
            getSliceAsync: (index: number, done: (result: unknown) => void) => {
              if (closed) throw new Error("fake: slice read after closeAsync");
              host.slicesRead.push(index);
              if (index === file.hangSlice) return;
              const data = bytes.slice(
                index * sliceSize,
                (index + 1) * sliceSize,
              );
              later(() =>
                done(
                  index === file.failSlice
                    ? {
                        status: "failed",
                        error: { code: 5001, message: "fake" },
                      }
                    : {
                        status: "succeeded",
                        value: {
                          index,
                          size: data.length,
                          data: Array.from(data),
                        },
                      },
                ),
              );
            },
            closeAsync: (done: () => void) => {
              if (!closed) host.openFiles -= 1;
              closed = true;
              later(done);
            },
          },
        }),
      );
    },
  };
}

export function removeFakePowerPoint() {
  delete (globalThis as { PowerPoint?: unknown }).PowerPoint;
  const office = officeGlobal();
  delete office.context.document;
  delete office.FileType;
}

/** isSetSupported for a host whose highest PowerPointApi is `highest`. */
export function requirementsUpTo(highest: string) {
  const [major, minor] = highest.split(".").map(Number);
  return (name: string, version?: string) => {
    if (name !== "PowerPointApi" || !version) return false;
    const [vMajor, vMinor] = version.split(".").map(Number);
    return vMajor < major || (vMajor === major && vMinor <= minor);
  };
}
