import { currentPowerPointIdentity } from "./powerpointChangeSubmission";
import {
  DECK_PAGE_BYTES,
  NOT_IN_SAVED_FILE,
  paginate,
  renderHeader,
  renderSlideBlock,
} from "./powerpointDeckMarkdown";
import { deckVersion } from "./powerpointDeckVersion";
import { currentPowerPointPresentationName } from "./powerpointFacet";
import {
  POWERPOINT_FILE_LIMITS,
  PowerPointFileError,
  powerpointFileFailure,
  withExportedSlide,
  withPresentationFile,
} from "./powerpointFile";
import { FILE_UNMODELED, fileMismatch } from "./powerpointFileContent";
import {
  missingSlideParts,
  pptxShapesById,
  readPptxSections,
  readPptxSlide,
  readPptxSlideList,
} from "./powerpointPackage";
import { runPowerPoint } from "./powerpointRun";
import {
  failed,
  normalizePowerPointText,
  readEach,
  readShapeContent,
  readingOrder,
  shapeLoadPaths,
} from "./powerpointShapeRead";
import {
  styleInputs,
  styleProfile,
  styleProfileText,
} from "./powerpointStyleProfile";
import { hash53 } from "../../utils/hash53";

import type {
  DeckHeaderInfo,
  DeckRenderContext,
} from "./powerpointDeckMarkdown";
import type { PptxShape, PptxSlide, PptxSlideEntry } from "./powerpointPackage";
import type { PowerPointReadSupport } from "./powerpointReadSupport";
import type { PowerPointShapeOut } from "./powerpointShapeRead";
import type { OfficeZip } from "../../utils/officeZipReader";

/** Slides per PowerPoint.run: other reads get their turn between chunks. */
const CHUNK_SLIDES = 12;

/** A call may take 45 s here (the package allows 60 s); tests shorten these. */
export const DECK_READ_LIMITS = {
  /** The live read stops after the chunk that passes this; the rest follows on later pages. */
  liveBudgetMs: 25_000,
  /** The file stage ends by this after the call arrived. */
  fileEndMs: 43_000,
  pageBytes: DECK_PAGE_BYTES,
};
/** An export is not started with less time than this left. */
const MIN_EXPORT_MS = 1_000;
/** Slides taken from their own export in one call, past which they wait for a save. */
const MAX_EXPORT_FALLBACKS = 12;
const MAX_NAMED_CHANGES = 8;

/** What a slide's file gave: from the whole file or the slide's own export, or why nothing. */
export type DeckSlideFile =
  | {
      state: "read";
      route: "file" | "export";
      /** The file shows the slide as it is now, not as last saved. */
      current: boolean;
      hidden: boolean;
      /** null: unknown, an export without a notes page where that is not measured. */
      notes: string | null;
      saved: Map<string, PptxShape>;
    }
  | { state: "unread"; reason: string }
  | { state: "none" };

export interface DeckSlide {
  /** Office.js slide id, e.g. "256#3077428485". */
  id: string;
  /** The number before "#": p:sldId/@id, unique in the deck and kept for the slide's life. */
  key: string;
  /** 1-based. */
  position: number;
  layout: string;
  master: string;
  /** Top-level shapes in reading order. */
  shapes: PowerPointShapeOut[];
  /** Each text shape's raw text, paragraph breaks included. */
  raws: ReadonlyMap<PowerPointShapeOut, string>;
  hash: string;
  file: DeckSlideFile;
  block: string;
  /** Why the slide's shapes were not read; null when they were. */
  unread: string | null;
}

interface SlideRef {
  id: string;
  layout: string;
  master: string;
}

/**
 * Reads something more from the presentation file while the deck read has it open, e.g. the
 * footers a deck declares; `header` adds a line to page 1 from what it read.
 */
export interface DeckFileReader {
  key: string;
  read(zip: OfficeZip, list: PptxSlideEntry[]): Promise<unknown>;
  header?(value: unknown): string | null;
}

export interface DeckSnapshot {
  /** Six base-36 characters; a cursor names it. */
  key: string;
  messageId: string | null;
  identity: string | null;
  version: number;
  builtAt: number;
  /** Counts the pane's builds, so a call can tell a snapshot built while it waited. */
  seq: number;
  support: PowerPointReadSupport;
  slideSize: { width: number; height: number } | null;
  /** Every slide in deck order, read or not. */
  order: SlideRef[];
  /** The slides read, a prefix of `order`. */
  slides: DeckSlide[];
  /** The index in `order` of the first slide not read yet; null when all are. */
  unreadFrom: number | null;
  sections: { name: string; keys: string[] }[] | null;
  /** Why the whole file could not be read; null when it was or the host has no file route. */
  fileNote: string | null;
  /** The file stage ran and read the file. */
  fileRead: boolean;
  extras: Map<string, unknown>;
  profile: string | null;
  pages: string[];
  header: DeckHeaderInfo;
  render: DeckRenderContext;
}

export const shortSlideId = (id: string): string =>
  /^(\d+)(?:#|$)/.exec(id)?.[1] ?? id;

export const deckFileRoute = (support: PowerPointReadSupport): boolean =>
  support.templateFile;

export class DeckReadStopped extends Error {
  constructor() {
    super("Stopped.");
    this.name = "DeckReadStopped";
  }
}

class DeckChangedDuringRead extends Error {
  constructor() {
    super("the presentation changed while it was read; read it again");
    this.name = "DeckChangedDuringRead";
  }
}

export class DeckCursorInvalid extends Error {}

/** Unread notes the paragraph pass adds, which a read without it cannot have. */
const FORMAT_NOTES = /^(bullet levels of )?paragraphs \d+-\d+/;

function hashInput(
  shape: PowerPointShapeOut,
  raws: ReadonlyMap<PowerPointShapeOut, string>,
): unknown[] {
  const { box } = shape;
  return [
    shape.id,
    shape.type,
    shape.holds ?? null,
    shape.role ?? null,
    [box.left, box.top, box.width, box.height].map(Math.round),
    shape.visible ?? true,
    shape.altText ?? null,
    shape.decorative ?? false,
    raws.get(shape) ?? shape.text ?? "",
    shape.table ? [shape.table.values, shape.table.merged ?? null] : null,
    (shape.unread ?? []).filter((note) => !FORMAT_NOTES.test(note)),
    (shape.children ?? []).map((child) => hashInput(child, raws)),
  ];
}

/**
 * cyrb53 over what the deck read shows of a slide, paragraph levels and bullets left out, so the
 * light pass that skips them gives the same hash.
 */
export function slideHash(slide: {
  id: string;
  layout: string;
  master: string;
  shapes: readonly PowerPointShapeOut[];
  raws: ReadonlyMap<PowerPointShapeOut, string>;
}): string {
  return hash53(
    JSON.stringify([
      slide.id,
      slide.layout,
      slide.master,
      slide.shapes.map((shape) => hashInput(shape, slide.raws)),
    ]),
  ).toString(36);
}

interface LiveRead {
  shapes: PowerPointShapeOut[];
  raws: Map<PowerPointShapeOut, string>;
  unread: string | null;
}

/** The shapes of loaded slides, all in one set of batches. */
export async function liveSlides(
  context: PowerPoint.RequestContext,
  slides: readonly PowerPoint.Slide[],
  support: PowerPointReadSupport,
  { formats }: { formats: boolean },
): Promise<LiveRead[]> {
  const lists = await readEach(context, slides, (slide) => {
    const shapes = slide.shapes.load(shapeLoadPaths(support));
    return () => shapes.items;
  });
  const owners: number[] = [];
  const all: PowerPoint.Shape[] = [];
  lists.forEach((list, i) => {
    if (failed(list)) return;
    for (const shape of list) {
      owners.push(i);
      all.push(shape);
    }
  });
  const raws = new Map<PowerPointShapeOut, string>();
  const read = await readShapeContent(context, all, support, 0, {
    raws,
    formats,
  });
  const perSlide = slides.map((): PowerPointShapeOut[] => []);
  read.forEach((shape, i) => perSlide[owners[i]].push(shape));
  return slides.map((_, i) => ({
    shapes: readingOrder(perSlide[i]),
    raws,
    unread: failed(lists[i]) ? "PowerPoint refused to read them" : null,
  }));
}

interface Read extends LiveRead {
  ref: SlideRef;
  hash: string;
}

/** Reads `refs` in chunks, each in its own run; past `until` it stops after a chunk. */
async function readLive(
  support: PowerPointReadSupport,
  refs: readonly SlideRef[],
  formats: boolean,
  until: number,
  signal: AbortSignal | undefined,
): Promise<Read[]> {
  const out: Read[] = [];
  for (let i = 0; i < refs.length; i += CHUNK_SLIDES) {
    if (signal?.aborted) throw new DeckReadStopped();
    if (i > 0 && Date.now() > until) break;
    const chunk = refs.slice(i, i + CHUNK_SLIDES);
    const read = await runPowerPoint(async (context) => {
      const slides = chunk.map((ref) =>
        context.presentation.slides.getItemOrNullObject(ref.id).load("id"),
      );
      await context.sync();
      if (slides.some((slide) => slide.isNullObject))
        throw new DeckChangedDuringRead();
      return liveSlides(context, slides, support, { formats });
    });
    chunk.forEach((ref, j) =>
      out.push({
        ref,
        ...read[j],
        hash: slideHash({ ...ref, ...read[j] }),
      }),
    );
  }
  return out;
}

async function readOrder(support: PowerPointReadSupport) {
  return runPowerPoint(async (context) => {
    const { presentation } = context;
    const slides = presentation.slides.load(
      "items/id,items/layout/name,items/slideMaster/name",
    );
    await context.sync();
    const [size] = support.slideSize
      ? await readEach(context, [presentation], (p) => {
          const setup = p.pageSetup.load("slideWidth,slideHeight");
          return () => ({
            width: Math.round(setup.slideWidth * 10) / 10,
            height: Math.round(setup.slideHeight * 10) / 10,
          });
        })
      : [];
    return {
      order: slides.items.map((slide) => ({
        id: slide.id,
        layout: slide.layout.name,
        master: slide.slideMaster.name,
      })),
      slideSize: size && !failed(size) ? size : null,
    };
  });
}

interface FileStage {
  files: Map<string, DeckSlideFile>;
  sections: { name: string; keys: string[] }[] | null;
  fileNote: string | null;
  read: boolean;
  extras: Map<string, unknown>;
  exportFallbacks: number;
}

const fileOf = (
  slide: PptxSlide,
  route: "file" | "export",
  current: boolean,
  notesKnown: boolean,
): DeckSlideFile => ({
  state: "read",
  route,
  current,
  hidden: slide.hidden,
  notes: notesKnown ? slide.notes : null,
  saved: pptxShapesById(slide.shapes).byId,
});

/**
 * Notes, chart data, SmartArt text, hidden flags and sections from the whole file, read once. A
 * slide the file does not show as it is on screen (not saved yet, or new) is taken from its own
 * export, which is current, while time is left.
 */
async function readFileStage(
  support: PowerPointReadSupport,
  live: readonly Read[],
  deadline: number,
  readers: readonly DeckFileReader[],
): Promise<FileStage> {
  const files = new Map<string, DeckSlideFile>();
  const extras = new Map<string, unknown>();
  if (!deckFileRoute(support)) {
    for (const read of live) files.set(read.ref.id, { state: "none" });
    return {
      files,
      sections: null,
      fileNote: null,
      read: false,
      extras,
      exportFallbacks: 0,
    };
  }
  const current = support.fileIsCurrent;
  const retry: { read: Read; reason: string }[] = [];
  let sections: FileStage["sections"] = null;
  try {
    await withPresentationFile(deadline, async (zip) => {
      const list = await readPptxSlideList(zip);
      try {
        sections =
          (await readPptxSections(zip))?.map((section) => ({
            name: section.name,
            keys: section.sldIds,
          })) ?? null;
      } catch {
        sections = null;
      }
      for (const reader of readers)
        try {
          extras.set(reader.key, await reader.read(zip, list));
        } catch {
          // A reader that fails adds nothing; the read goes on.
        }
      const parts = new Map(list.map((entry) => [entry.sldId, entry.part]));
      for (const read of live) {
        const { id } = read.ref;
        if (read.unread) {
          files.set(id, {
            state: "unread",
            reason:
              "its shapes were not read, so the file could not be matched",
          });
          continue;
        }
        if (Date.now() > deadline) {
          files.set(id, {
            state: "unread",
            reason: "no time was left to read it from the file",
          });
          continue;
        }
        const part = parts.get(shortSlideId(id));
        if (!part) {
          retry.push({ read, reason: NOT_IN_SAVED_FILE });
          continue;
        }
        try {
          const slide = await readPptxSlide(zip, part);
          const mismatch = fileMismatch(read.shapes, slide, "file", current);
          if (mismatch) retry.push({ read, reason: mismatch });
          else files.set(id, fileOf(slide, "file", current, true));
        } catch (error) {
          files.set(id, {
            state: "unread",
            reason: powerpointFileFailure(error),
          });
        }
      }
    });
  } catch (error) {
    const reason = powerpointFileFailure(error);
    for (const read of live)
      files.set(read.ref.id, { state: "unread", reason });
    return {
      files,
      sections: null,
      fileNote: reason,
      read: false,
      extras,
      exportFallbacks: 0,
    };
  }
  let exportFallbacks = 0;
  for (const { read, reason } of retry) {
    const { id } = read.ref;
    if (
      reason === FILE_UNMODELED ||
      !support.slideExport ||
      exportFallbacks >= MAX_EXPORT_FALLBACKS ||
      Date.now() + MIN_EXPORT_MS > deadline
    ) {
      files.set(id, { state: "unread", reason });
      continue;
    }
    exportFallbacks += 1;
    try {
      const slide = await withExportedSlide(id, deadline, async (zip) => {
        const list = await readPptxSlideList(zip);
        if (list.length !== 1)
          throw new PowerPointFileError(
            `the slide export holds ${list.length} slides`,
          );
        const missing = await missingSlideParts(zip, list[0].part);
        if (missing.length > 0)
          throw new PowerPointFileError(
            `the slide export left out ${missing.join(", ")}`,
          );
        return readPptxSlide(zip, list[0].part);
      });
      const mismatch = fileMismatch(read.shapes, slide, "export", true);
      files.set(
        id,
        mismatch
          ? { state: "unread", reason: mismatch }
          : fileOf(
              slide,
              "export",
              true,
              slide.hasNotesPage || support.exportKeepsNotes,
            ),
      );
    } catch {
      files.set(id, { state: "unread", reason });
    }
  }
  return {
    files,
    sections,
    fileNote: null,
    read: true,
    extras,
    exportFallbacks,
  };
}

/** The text of a footer or date most slides share, where at least 3 and half of them do. */
function commonText(slides: readonly DeckSlide[], role: string): string | null {
  const texts: string[] = [];
  for (const slide of slides) {
    const shape = slide.shapes.find((s) => s.role === role);
    if (!shape) continue;
    texts.push(
      normalizePowerPointText(slide.raws.get(shape) ?? "")
        .replace(/\n+/g, " ")
        .trim(),
    );
  }
  const counts = new Map<string, number>();
  for (const text of texts)
    if (text) counts.set(text, (counts.get(text) ?? 0) + 1);
  const [best] = [...counts.entries()].sort((a, b) => b[1] - a[1]);
  return best && best[1] >= 3 && best[1] * 2 >= texts.length ? best[0] : null;
}

const newKey = (other?: string) => {
  for (;;) {
    const key = Math.floor(Math.random() * 36 ** 6)
      .toString(36)
      .padStart(6, "0");
    if (key !== other) return key;
  }
};

export interface DeckReadStats {
  slides: number;
  reused: number;
  liveMs: number;
  fileMs: number;
  exportFallbacks: number;
}

interface BuildInput {
  support: PowerPointReadSupport;
  messageId: string | null;
  signal?: AbortSignal;
  start: number;
  readers: readonly DeckFileReader[];
  /** The earlier snapshot of this request and version, whose unchanged slides are kept. */
  reuse: DeckSnapshot | null;
  /** The light pass's hashes of `reuse`'s slides, where the caller already made it. */
  light?: ReadonlyMap<string, string>;
  stats: DeckReadStats;
}

/** The scope a build reads in, taken before its first read: a write during it starts the next anew. */
interface BuildScope {
  identity: string | null;
  version: number;
}

function toSlide(read: Read, position: number, file: DeckSlideFile): DeckSlide {
  return {
    id: read.ref.id,
    key: shortSlideId(read.ref.id),
    position,
    layout: read.ref.layout,
    master: read.ref.master,
    shapes: read.shapes,
    raws: read.raws,
    hash: read.hash,
    file,
    block: "",
    unread: read.unread,
  };
}

/** Light pass: the read slides again without paragraph formats, as hashes by id. */
async function lightHashes(
  support: PowerPointReadSupport,
  refs: readonly SlideRef[],
  until: number,
  signal: AbortSignal | undefined,
): Promise<Map<string, string>> {
  const read = await readLive(support, refs, false, until, signal);
  return new Map(read.map((slide) => [slide.ref.id, slide.hash]));
}

function finish(
  input: BuildInput,
  parts: {
    order: SlideRef[];
    slideSize: DeckSnapshot["slideSize"];
    slides: DeckSlide[];
    unreadFrom: number | null;
    sections: DeckSnapshot["sections"];
    fileNote: string | null;
    fileRead: boolean;
    extras: Map<string, unknown>;
    key: string;
    scope: BuildScope;
  },
): DeckSnapshot {
  const { support } = input;
  const render: DeckRenderContext = {
    support,
    masters: new Set(parts.order.map((ref) => ref.master)).size > 1,
    common: {
      footer: commonText(parts.slides, "Footer"),
      date: commonText(parts.slides, "Date"),
    },
    wholeFileFailed: parts.fileNote !== null,
  };
  const profile = styleProfileText(
    styleProfile(styleInputs(parts.slides, support)),
  );
  const positions = new Map(
    parts.order.map((ref, i) => [shortSlideId(ref.id), i + 1]),
  );
  const header: DeckHeaderInfo = {
    name: currentPowerPointPresentationName(),
    slideCount: parts.order.length,
    key: parts.key,
    support,
    slideSize: parts.slideSize,
    file: !deckFileRoute(support)
      ? { kind: "none" }
      : parts.fileNote !== null
        ? { kind: "failed", reason: parts.fileNote }
        : { kind: "read", current: support.fileIsCurrent },
    sections:
      parts.sections?.map((section) => ({
        name: section.name,
        positions: section.keys.flatMap((key) => positions.get(key) ?? []),
      })) ?? null,
    common: render.common,
    extraLines: (input.readers ?? []).flatMap((reader) => {
      if (!reader.header || !parts.extras.has(reader.key)) return [];
      const line = reader.header(parts.extras.get(reader.key));
      return line ? [line] : [];
    }),
    profile,
  };
  for (const slide of parts.slides)
    slide.block = renderSlideBlock(slide, render);
  const pages = paginate(
    (page, total) => renderHeader(header, page, total),
    parts.slides.map((slide) => slide.block),
    {
      complete: parts.unreadFrom === null,
      maxBytes: DECK_READ_LIMITS.pageBytes,
    },
  );
  return {
    key: parts.key,
    messageId: input.messageId,
    identity: parts.scope.identity,
    version: parts.scope.version,
    builtAt: Date.now(),
    seq: (builds += 1),
    support,
    slideSize: parts.slideSize,
    order: parts.order,
    slides: parts.slides,
    unreadFrom: parts.unreadFrom,
    sections: parts.sections,
    fileNote: parts.fileNote,
    fileRead: parts.fileRead,
    extras: parts.extras,
    profile,
    pages,
    header,
    render,
  };
}

/**
 * A new snapshot. With `reuse`, a slide whose id and hash are unchanged keeps its content and file
 * state; the others are read in full and from the file. The live read stops after the chunk that
 * passes its budget, and the slides after it follow on later pages.
 */
async function buildSnapshot(input: BuildInput): Promise<DeckSnapshot> {
  const { support, signal, start, reuse, stats } = input;
  const scope: BuildScope = {
    identity: currentPowerPointIdentity(),
    version: deckVersion(),
  };
  const liveStart = Date.now();
  const until = start + DECK_READ_LIMITS.liveBudgetMs;
  const { order, slideSize } = await readOrder(support);
  const cached = new Map(
    (reuse?.slides ?? []).map((slide) => [slide.id, slide]),
  );
  const light =
    input.light ??
    (reuse
      ? await lightHashes(
          support,
          order.filter((ref) => cached.has(ref.id)),
          until,
          signal,
        )
      : new Map<string, string>());
  const kept = (ref: SlideRef) => {
    const slide = cached.get(ref.id);
    return slide && light.get(ref.id) === slide.hash ? slide : null;
  };
  const fresh = await readLive(
    support,
    order.filter((ref) => !kept(ref)),
    true,
    until,
    signal,
  );
  stats.liveMs += Date.now() - liveStart;
  if (signal?.aborted) throw new DeckReadStopped();
  const freshById = new Map(fresh.map((read) => [read.ref.id, read]));
  const fileStart = Date.now();
  const file =
    fresh.length > 0 || !reuse
      ? await readFileStage(
          support,
          fresh,
          Math.min(
            Date.now() + POWERPOINT_FILE_LIMITS.fileDeadlineMs,
            start + DECK_READ_LIMITS.fileEndMs,
          ),
          input.readers,
        )
      : null;
  stats.fileMs += Date.now() - fileStart;
  stats.exportFallbacks += file?.exportFallbacks ?? 0;
  const slides: DeckSlide[] = [];
  let unreadFrom: number | null = null;
  for (const [i, ref] of order.entries()) {
    const old = kept(ref);
    if (old) {
      stats.reused += 1;
      slides.push({ ...old, position: i + 1 });
      continue;
    }
    const read = freshById.get(ref.id);
    if (!read) {
      unreadFrom = i;
      break;
    }
    slides.push(
      toSlide(read, i + 1, file?.files.get(ref.id) ?? { state: "none" }),
    );
  }
  stats.slides = slides.length;
  return finish(input, {
    order,
    slideSize,
    slides,
    unreadFrom,
    sections: file ? file.sections : (reuse?.sections ?? null),
    fileNote: file ? file.fileNote : (reuse?.fileNote ?? null),
    fileRead: file ? file.read : (reuse?.fileRead ?? false),
    extras: file ? file.extras : (reuse?.extras ?? new Map()),
    key: newKey(reuse?.key),
    scope,
  });
}

/** Reads the slides past `unreadFrom` and adds their pages; earlier pages stay as they are. */
async function continueSnapshot(
  snapshot: DeckSnapshot,
  input: BuildInput,
): Promise<void> {
  const from = snapshot.unreadFrom;
  if (from === null) return;
  const { support, signal, start, stats } = input;
  const liveStart = Date.now();
  const fresh = await readLive(
    support,
    snapshot.order.slice(from),
    true,
    start + DECK_READ_LIMITS.liveBudgetMs,
    signal,
  );
  stats.liveMs += Date.now() - liveStart;
  const fileStart = Date.now();
  const file = await readFileStage(
    support,
    fresh,
    Math.min(
      Date.now() + POWERPOINT_FILE_LIMITS.fileDeadlineMs,
      start + DECK_READ_LIMITS.fileEndMs,
    ),
    [],
  );
  stats.fileMs += Date.now() - fileStart;
  stats.exportFallbacks += file.exportFallbacks;
  const added = fresh.map((read, i) =>
    toSlide(
      read,
      from + i + 1,
      file.files.get(read.ref.id) ?? { state: "none" },
    ),
  );
  for (const slide of added)
    slide.block = renderSlideBlock(slide, snapshot.render);
  snapshot.slides.push(...added);
  const next = from + added.length;
  snapshot.unreadFrom = next < snapshot.order.length ? next : null;
  snapshot.pages.push(
    ...paginate(
      (page, total) => renderHeader(snapshot.header, page, total),
      added.map((slide) => slide.block),
      {
        first: snapshot.pages.length + 1,
        complete: snapshot.unreadFrom === null,
        maxBytes: DECK_READ_LIMITS.pageBytes,
      },
    ),
  );
  stats.slides = added.length;
}

/** What changed between two reads, named by position for the model. */
function changeSummary(
  before: DeckSnapshot,
  order: readonly SlideRef[],
  hashes: ReadonlyMap<string, string>,
): string | null {
  const was = new Map(before.slides.map((slide) => [slide.id, slide]));
  const ids = order.map((ref) => ref.id);
  const beforeIds = before.order.map((ref) => ref.id);
  const edited: number[] = [];
  const added: number[] = [];
  order.forEach((ref, i) => {
    if (!beforeIds.includes(ref.id)) added.push(i + 1);
    else {
      const slide = was.get(ref.id);
      if (slide && hashes.get(ref.id) !== slide.hash) edited.push(i + 1);
    }
  });
  const removed = beforeIds.filter((id) => !ids.includes(id)).length;
  const reordered =
    removed === 0 &&
    added.length === 0 &&
    ids.some((id, i) => beforeIds[i] !== id);
  if (edited.length + added.length + removed === 0 && !reordered) return null;
  let named = 0;
  const list = (what: string, positions: number[]) => {
    const shown = positions.slice(0, Math.max(0, MAX_NAMED_CHANGES - named));
    named += shown.length;
    if (shown.length === 0) return `${positions.length} slides ${what}`;
    const more = positions.length - shown.length;
    return `slide${positions.length === 1 ? "" : "s"} ${shown.join(", ")}${more > 0 ? ` and ${more} more` : ""} ${what}`;
  };
  const parts = [
    ...(edited.length > 0 ? [list("edited", edited)] : []),
    ...(added.length > 0 ? [list("added", added)] : []),
    ...(removed > 0
      ? [`${removed} slide${removed === 1 ? "" : "s"} removed`]
      : []),
    ...(reordered ? ["slides moved"] : []),
  ];
  return `the presentation changed since the earlier page (${parts.join("; ")})`;
}

const AGAIN = "; this read starts again at slide 1";
const MAX_RESTARTED_CHARACTERS = 200;

const restartText = (reason: string) => {
  const text = `${reason}${AGAIN}`;
  return text.length <= MAX_RESTARTED_CHARACTERS
    ? text
    : `${reason.slice(0, MAX_RESTARTED_CHARACTERS - AGAIN.length - 1)}…${AGAIN}`;
};

let cached: DeckSnapshot | null = null;
let queue: Promise<unknown> = Promise.resolve();
let builds = 0;

export function forgetDeckSnapshotForTests(): void {
  cached = null;
  queue = Promise.resolve();
}

export interface DeckSnapshotResult {
  snapshot: DeckSnapshot;
  /** Why a cursor's read starts again at page 1; null when it did not have to. */
  restarted: string | null;
  page: number;
  stats: DeckReadStats;
}

/**
 * The snapshot a call reads from, one per pane. It holds for one request (message), one document
 * and no apply in between; a cursor's page comes from it only while the deck still reads the same.
 * Calls run one at a time, so calls made together build once.
 */
export function getDeckSnapshot(
  support: PowerPointReadSupport,
  ctx: { messageId: string | null; signal?: AbortSignal },
  opts: {
    cursor?: { key: string; page: number } | null;
    readers?: DeckFileReader[];
    start?: number;
  } = {},
): Promise<DeckSnapshotResult> {
  const start = opts.start ?? Date.now();
  const arrived = builds;
  const run = queue.then(() => snapshotFor(support, ctx, opts, start, arrived));
  queue = run.catch(() => undefined);
  return run;
}

async function snapshotFor(
  support: PowerPointReadSupport,
  ctx: { messageId: string | null; signal?: AbortSignal },
  opts: {
    cursor?: { key: string; page: number } | null;
    readers?: DeckFileReader[];
  },
  start: number,
  arrived: number,
): Promise<DeckSnapshotResult> {
  const stats: DeckReadStats = {
    slides: 0,
    reused: 0,
    liveMs: 0,
    fileMs: 0,
    exportFallbacks: 0,
  };
  const cursor = opts.cursor ?? null;
  const input = (
    reuse: DeckSnapshot | null,
    light?: ReadonlyMap<string, string>,
  ): BuildInput => ({
    support,
    messageId: ctx.messageId,
    signal: ctx.signal,
    start,
    readers: opts.readers ?? [],
    reuse,
    light,
    stats,
  });
  const identity = currentPowerPointIdentity();
  const prior = cached;
  const scopeProblem = !prior
    ? "the earlier snapshot is no longer held"
    : ctx.messageId === null || prior.messageId !== ctx.messageId
      ? "the earlier page belongs to another request"
      : prior.identity !== identity
        ? "another presentation is open now"
        : prior.version !== deckVersion()
          ? "a change was applied since the earlier page"
          : prior.support !== support
            ? "the earlier page belongs to another request"
            : null;
  if (!prior || scopeProblem) {
    const snapshot = await buildWithRetry(input(null));
    cached = snapshot;
    return {
      snapshot,
      restarted: cursor ? restartText(scopeProblem ?? "") : null,
      page: 1,
      stats,
    };
  }
  // Built while this call waited its turn: nothing can have changed since.
  let same = prior.seq > arrived;
  let summary: string | null = null;
  let hashes: Map<string, string> | undefined;
  if (!same) {
    // Every slide served so far is checked, past the live budget too: a check cut short would
    // take the slides it missed as edited and start again, never getting further.
    const { order } = await readOrder(support);
    const read = new Set(prior.slides.map((slide) => slide.id));
    hashes = await lightHashes(
      support,
      order.filter((ref) => read.has(ref.id)),
      Number.POSITIVE_INFINITY,
      ctx.signal,
    );
    summary = changeSummary(prior, order, hashes);
    same = summary === null;
  }
  if (!same) {
    const snapshot = await buildWithRetry(input(prior, hashes));
    cached = snapshot;
    return {
      snapshot,
      restarted: cursor && summary ? restartText(summary) : null,
      page: 1,
      stats,
    };
  }
  if (!cursor) return { snapshot: prior, restarted: null, page: 1, stats };
  if (cursor.key !== prior.key)
    return {
      snapshot: prior,
      restarted: restartText("the earlier page belongs to an earlier read"),
      page: 1,
      stats,
    };
  if (cursor.page === prior.pages.length + 1 && prior.unreadFrom !== null)
    await continueSnapshot(prior, input(null));
  if (cursor.page > prior.pages.length) throw new DeckCursorInvalid();
  return { snapshot: prior, restarted: null, page: cursor.page, stats };
}

async function buildWithRetry(input: BuildInput): Promise<DeckSnapshot> {
  try {
    return await buildSnapshot(input);
  } catch (error) {
    if (!(error instanceof DeckChangedDuringRead)) throw error;
  }
  try {
    return await buildSnapshot({ ...input, reuse: null, light: undefined });
  } catch (error) {
    if (error instanceof DeckChangedDuringRead)
      throw new Error(
        "the presentation changed while it was read; read it again",
      );
    throw error;
  }
}
