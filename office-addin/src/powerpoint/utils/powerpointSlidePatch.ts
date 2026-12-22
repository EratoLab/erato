import {
  chartConsistency,
  chartSnapshot,
  chartTitlesOf,
  ChartRefused,
  frameName,
  patchChart,
} from "./powerpointChartPatch";
import { withoutCustomXmlLinks } from "./powerpointInsertFile";
import {
  cleanText,
  inventoryLosses,
  readHidden,
  readNotes,
  readSlideTags,
  slideInventory,
  writeHidden,
  writeNotes,
  writeSlideTags,
} from "./powerpointSlideParts";
import {
  children,
  descendants,
  EditablePackage,
  OOXML,
  OOXML_REL,
  path,
} from "../../utils/officePackage";

import type {
  ChartEdit,
  ChartRefusal,
  ChartSnapshot,
} from "./powerpointChartPatch";
import type { SlideInventory, SlideTag } from "./powerpointSlideParts";

const { p: P, a: A, r: R } = OOXML;

/** What one slide's round trip writes; the rest of the slide goes back as PowerPoint exported it. */
export interface SlideEdits {
  /** `expect`: the notes as checked; other notes now mean the slide changed since. */
  notes?: { paragraphs: string[]; expect?: string };
  hidden?: boolean;
  charts?: ChartEdit[];
  /** Carried on the copy in the package; exports drop the slide's own (#6104). */
  tags?: SlideTag[];
}

export type PatchRefusal = ChartRefusal | "export_unreadable";

export class PatchRefused extends Error {
  constructor(
    readonly code: PatchRefusal,
    /** "slide", "notes" or the chart's shape id. */
    readonly target: string,
    message: string,
  ) {
    super(message);
    this.name = "PatchRefused";
  }
}

/** What a slide export shows of the parts a round trip writes. */
export interface SlideState {
  notes: string;
  hasNotesPage: boolean;
  notesMixed: boolean;
  hidden: boolean;
  charts: Map<string, ChartSnapshot>;
  inventory: SlideInventory;
}

export interface PatchOutcome {
  bytes: Uint8Array;
  /** p:sldId/@id of the exported slide. */
  sldId: string;
  before: SlideState;
  /** What the copy must show once PowerPoint inserted it. */
  after: SlideState;
  warnings: string[];
}

export const sameNotes = (a: string, b: string) =>
  a.replace(/\s+/g, " ").trim() === b.replace(/\s+/g, " ").trim();

/** The main part and the one slide of a one-slide export. */
async function exportedSlide(pkg: EditablePackage) {
  const main = (await pkg.relationshipOfType("", OOXML_REL.officeDocument))
    ?.target;
  if (!main || !pkg.has(main)) throw new Error("it has no presentation part");
  const presentation = await pkg.xml(main);
  const ids = children(
    path(presentation.documentElement, [P, "sldIdLst"]),
    P,
    "sldId",
  );
  if (ids.length !== 1)
    throw new Error(`it holds ${ids.length} slides, not one`);
  const rel = await pkg.relationship(
    main,
    ids[0].getAttributeNS(R, "id") ?? "",
  );
  if (!rel || rel.external || !pkg.has(rel.target))
    throw new Error("it names no slide part");
  return {
    presentationPart: main,
    slidePart: rel.target,
    sldId: ids[0].getAttribute("id") ?? "",
  };
}

async function stateOf(
  pkg: EditablePackage,
  slidePart: string,
  chartIds: readonly string[],
): Promise<SlideState> {
  const notes = await readNotes(pkg, slidePart);
  const charts = new Map<string, ChartSnapshot>();
  for (const id of chartIds)
    charts.set(id, await chartSnapshot(pkg, slidePart, id));
  return {
    notes: notes.text,
    hasNotesPage: notes.part !== null,
    notesMixed: notes.mixed,
    hidden: await readHidden(pkg, slidePart),
    charts,
    inventory: await slideInventory(pkg, slidePart),
  };
}

async function openExport(bytes: Uint8Array) {
  try {
    const pkg = await EditablePackage.open(bytes);
    return { pkg, ...(await exportedSlide(pkg)) };
  } catch (error) {
    throw new PatchRefused(
      "export_unreadable",
      "slide",
      `PowerPoint's slide export cannot be read: ${(error as Error).message}`,
    );
  }
}

export interface ExportFacts {
  sldId: string;
  state: SlideState;
  /** Per chart asked for: its frame's name and data, or why it is no chart the pane writes. */
  charts: Map<
    string,
    | { ok: true; name: string; snapshot: ChartSnapshot }
    | { ok: false; code: PatchRefusal; message: string }
  >;
  /** The title of every chart on the slide, by shape id: the card numbers alike charts by place. */
  chartTitles: Map<string, string | null>;
}

/** What a change's check needs to know of a slide export. */
export async function readExportFacts(
  bytes: Uint8Array,
  chartIds: readonly string[],
): Promise<ExportFacts> {
  const { pkg, slidePart, sldId } = await openExport(bytes);
  const charts: ExportFacts["charts"] = new Map();
  for (const id of new Set(chartIds))
    try {
      charts.set(id, {
        ok: true,
        name: await frameName(pkg, slidePart, id),
        snapshot: await chartSnapshot(pkg, slidePart, id),
      });
    } catch (error) {
      if (!(error instanceof ChartRefused)) throw error;
      charts.set(id, { ok: false, code: error.code, message: error.message });
    }
  return {
    sldId,
    state: await stateOf(pkg, slidePart, []),
    charts,
    chartTitles: await chartTitlesOf(pkg, slidePart),
  };
}

/**
 * What an edit of the slide meanwhile changes, as a slide export shows it: the text of its runs,
 * its shapes and their boxes, the hidden state and the notes. Field text (slide numbers, dates) is
 * left out, as PowerPoint updates it by itself.
 */
export async function slideFingerprint(bytes: Uint8Array): Promise<string> {
  const { pkg, slidePart } = await openExport(bytes);
  const root = (await pkg.xml(slidePart)).documentElement;
  return JSON.stringify([
    descendants(root, A, "t")
      .filter((t) => (t.parentNode as Element | null)?.localName !== "fld")
      .map((t) => t.textContent ?? ""),
    descendants(root, P, "cNvPr").map((el) => el.getAttribute("id")),
    descendants(root, A, "off").map(
      (el) => `${el.getAttribute("x")},${el.getAttribute("y")}`,
    ),
    descendants(root, A, "ext")
      .filter((el) => el.hasAttribute("cx"))
      .map((el) => `${el.getAttribute("cx")},${el.getAttribute("cy")}`),
    await readHidden(pkg, slidePart),
    (await readNotes(pkg, slidePart)).text,
  ]);
}

const same = (a: unknown, b: unknown) =>
  JSON.stringify(a) === JSON.stringify(b);

/**
 * Patches a one-slide export (slide.exportAsBase64, PowerPointApi 1.8) and checks its own result
 * as PowerPoint will read it. All or nothing: a refusal anywhere throws PatchRefused.
 */
export async function patchSlideExport(
  bytes: Uint8Array,
  edits: SlideEdits,
): Promise<PatchOutcome> {
  const { pkg, presentationPart, slidePart, sldId } = await openExport(bytes);
  const chartIds = (edits.charts ?? []).map((chart) => chart.shapeId);
  const warnings: string[] = [];
  let before: SlideState;
  try {
    before = await stateOf(pkg, slidePart, chartIds);
  } catch (error) {
    if (error instanceof ChartRefused)
      throw new PatchRefused(error.code, "chart", error.message);
    throw error;
  }
  const problemsBefore = new Set(await pkg.structuralProblems());

  if (edits.notes) {
    if (
      edits.notes.expect !== undefined &&
      !sameNotes(edits.notes.expect, before.notes)
    )
      throw new PatchRefused(
        "stale",
        "notes",
        "the speaker notes changed since the check",
      );
    try {
      const written = await writeNotes(
        pkg,
        presentationPart,
        slidePart,
        edits.notes.paragraphs,
      );
      if (written.createdNotesMaster)
        warnings.push(
          "The slide's export had no notes master, so the copy brings a plain one.",
        );
    } catch (error) {
      throw new PatchRefused(
        "export_unreadable",
        "notes",
        `the notes page cannot be written: ${(error as Error).message}`,
      );
    }
  }
  if (edits.hidden !== undefined)
    await writeHidden(pkg, slidePart, edits.hidden);
  const chartParts: string[] = [];
  for (const chart of edits.charts ?? []) {
    try {
      const report = await patchChart(pkg, slidePart, chart);
      chartParts.push(report.chartPart);
      warnings.push(...report.warnings);
    } catch (error) {
      if (error instanceof ChartRefused)
        throw new PatchRefused(error.code, chart.shapeId, error.message);
      throw error;
    }
  }
  if (edits.tags && edits.tags.length > 0)
    await writeSlideTags(pkg, slidePart, edits.tags);

  // PowerPoint for Windows refuses to insert a file whose master or layout links custom XML, as
  // masters from template systems do: the copy goes in without those links, the slide keeps its own.
  const saved = await pkg.save();
  const out =
    (await withoutCustomXmlLinks(saved, { scope: "design" })) ?? saved;
  const check = await EditablePackage.open(out);
  const problems = (await check.structuralProblems()).filter(
    (problem) => !problemsBefore.has(problem),
  );
  const after = await stateOf(check, slidePart, chartIds);
  if (
    edits.notes &&
    after.notes !== edits.notes.paragraphs.map(cleanText).join("\n")
  )
    problems.push(`the notes read back as ${JSON.stringify(after.notes)}`);
  if (edits.hidden !== undefined && after.hidden !== edits.hidden)
    problems.push("the hidden state did not take");
  const original = await EditablePackage.open(bytes);
  for (const part of chartParts) {
    // A cache already out of step with its sheet (a formula PowerPoint never refreshed) is not ours.
    const earlier = new Set(await chartConsistency(original, part));
    const now = await chartConsistency(check, part);
    problems.push(...now.filter((problem) => !earlier.has(problem)));
    warnings.push(
      ...now
        .filter((problem) => earlier.has(problem))
        .map((problem) => `Out of step before the change already: ${problem}.`),
    );
  }
  for (const chart of edits.charts ?? []) {
    const got = after.charts.get(chart.shapeId);
    for (const change of chart.series ?? [])
      if (
        change.values &&
        !same(got?.series[change.index]?.values, change.values)
      )
        problems.push(
          `chart ${chart.shapeId} series ${change.index} reads back as ${JSON.stringify(got?.series[change.index]?.values)}`,
        );
  }
  if (edits.tags?.length) {
    const tags = await readSlideTags(check, slidePart);
    for (const tag of edits.tags)
      if (
        !tags.some(
          (own) =>
            own.name === tag.name.toUpperCase() && own.value === tag.value,
        )
      )
        problems.push(`the tag ${tag.name} is missing`);
  }
  if (problems.length > 0)
    throw new Error(
      `the patched slide failed its own check: ${problems.join("; ")}`,
    );
  return { bytes: out, sldId, before, after, warnings };
}

/**
 * What the copy PowerPoint inserted lacks of what the patch wrote and of what the slide held:
 * empty when the copy can take the original's place.
 */
export async function copyLosses(
  outcome: PatchOutcome,
  copyExport: Uint8Array,
): Promise<string[]> {
  let copy: SlideState;
  const charts = new Map<string, ChartSnapshot | null>();
  try {
    const { pkg, slidePart } = await openExport(copyExport);
    copy = await stateOf(pkg, slidePart, []);
    for (const id of outcome.after.charts.keys())
      charts.set(id, await chartSnapshot(pkg, slidePart, id).catch(() => null));
  } catch {
    return ["the copy's export cannot be read"];
  }
  const { after } = outcome;
  const lost: string[] = [];
  if (after.hasNotesPage && !sameNotes(copy.notes, after.notes))
    lost.push("speaker notes");
  if (copy.hidden !== after.hidden) lost.push("hidden state");
  for (const [id, chart] of after.charts)
    if (!same(charts.get(id), chart)) lost.push(`chart ${id}`);
  lost.push(...inventoryLosses(after.inventory, copy.inventory));
  return [...new Set(lost)];
}
