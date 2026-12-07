import {
  MAX_WORD_PLAN_FLAG_EXCERPT,
  wordFlagText,
} from "@erato/frontend/word-review";

import { wordApplyHost } from "./wordApplyPolicy";
import { wordHostPlatform } from "./wordHostPlatform";
import { isWordTrackingMode } from "./wordInPlaceSwitch";
import {
  wordFieldType,
  wordPlanFieldInstructions,
  wordSnapshotBookmarks,
  wordSourceHazards,
} from "./wordWriteGuard";
import { wordWriteHost } from "./wordWriteHost";

import type {
  WordAuthoringSnapshot,
  WordDocumentPlan,
  WordPlanBlock,
  WordPlanFlag,
  WordSourceBlock,
} from "@erato/frontend/word-review";

/** Fields whose result follows the document's structure: what a move, delete or renumbering
 * leaves stale. PAGE, NUMPAGES and SECTIONPAGES Word refreshes on layout; DATE and TIME and
 * DOCPROPERTY are not the plan's to change. */
export const WORD_STRUCTURE_FIELDS: ReadonlySet<string> = new Set([
  "TOC",
  "TOF",
  "TOA",
  "REF",
  "PAGEREF",
  "NOTEREF",
  "SEQ",
  "STYLEREF",
]);
const REFERENCE_FIELDS = new Set(["REF", "PAGEREF", "NOTEREF"]);
const TABLE_FIELDS = new Set(["TOC", "TOF", "TOA"]);

export interface WordFieldUpdateOutcome {
  /** Fields Word was asked to recalculate. */
  updated: number;
  /** Field types the user should update in Word: not updatable on this host or outside the body,
   * failed, a cross-reference to a missing bookmark, or a table of contents not shown current. */
  stale: string[];
  /** Whether each table of contents lists exactly the headings in its level range afterwards;
   * unverified for several tables, \b, \t or \f tables, or when the check failed. */
  tableOfContents?: "rebuilt" | "not-rebuilt" | "unverified";
  /** Write syncs the update took, each one Undo step in Word. */
  writes?: number;
}

const normalized = (text: string) => text.replace(/\s+/g, " ").trim();

const structureFieldsIn = (
  { xml, text }: { xml: string; text: string },
  bookmarks: ReadonlySet<string>,
): string[] =>
  wordSourceHazards(xml, text, bookmarks).flatMap((hazard) =>
    hazard.kind === "field-result" &&
    WORD_STRUCTURE_FIELDS.has(hazard.field ?? "")
      ? [hazard.field!]
      : [],
  );

/** Structure field types `blocks` write, each with a placeholder result, and those a native edit
 * gives a new instruction. */
function newFieldTypes(blocks: readonly WordPlanBlock[]): string[] {
  const edited = blocks.flatMap((block) =>
    block.type === "native-edit"
      ? block.edits.flatMap((edit) =>
          edit.kind === "field" && edit.instruction ? [edit.instruction] : [],
        )
      : [],
  );
  return [...wordPlanFieldInstructions(blocks), ...edited]
    .map((instruction) => wordFieldType(instruction))
    .filter((type) => WORD_STRUCTURE_FIELDS.has(type));
}

/** A 1:1 rewrite that leaves numbering, headings and the block's kind as they were. */
function sameShape(
  source: WordSourceBlock | undefined,
  block: WordPlanBlock,
): boolean {
  if (!source) return false;
  switch (source.type) {
    case "native":
      return "sourceRef" in block && block.sourceRef === source.ref;
    case "heading":
      return (
        block.type === "heading" &&
        block.level === source.level &&
        normalized(block.text) === normalized(source.text)
      );
    case "list-item":
      return (
        block.type === "list-item" &&
        block.list === source.list &&
        (block.level ?? 0) === (source.level ?? 0) &&
        !!block.ordered === !!source.ordered
      );
    default:
      return block.type === "paragraph";
  }
}

export interface WordStaleFields {
  /** Every structure field type the plan leaves stale. */
  types: string[];
  /** Those of them held in headers, footers or notes, which the update does not reach. */
  inStories: string[];
}

/**
 * The structure-dependent field types an applied plan leaves stale, empty when it changes none:
 * the document has such fields and the plan moves, deletes or inserts blocks, changes a block's kind,
 * level or list, retitles a heading or changes sections, or the plan itself adds such fields or
 * changes their instructions.
 */
export function wordPlanStaleFields(
  plan: WordDocumentPlan,
  snapshot: WordAuthoringSnapshot,
): WordStaleFields {
  const sources = new Map(snapshot.blocks.map((b) => [b.ref, b]));
  const bookmarks = wordSnapshotBookmarks(snapshot);
  const addedInBody = newFieldTypes(
    plan.entries.flatMap((entry) =>
      entry.kind === "keep" ? [] : entry.blocks,
    ),
  );
  const addedInStories = newFieldTypes(
    (plan.stories ?? []).flatMap((story) => story.blocks ?? []),
  );
  const order = new Map(snapshot.blocks.map((b, i) => [b.ref, i]));
  let last = -1;
  let moved = false;
  for (const entry of plan.entries)
    for (const ref of entry.kind === "insert" ? [] : entry.source) {
      const position = order.get(ref) ?? -1;
      if (position <= last) moved = true;
      last = Math.max(last, position);
    }
  const structural =
    moved ||
    plan.deleted.length > 0 ||
    !!plan.sections?.length ||
    plan.entries.some(
      (entry) =>
        entry.kind === "insert" ||
        (entry.kind === "replace" &&
          (entry.source.length !== entry.blocks.length ||
            entry.blocks.some(
              (block, i) =>
                !sameShape(sources.get(entry.source[i]), block) ||
                // A REF or TOC shows a bookmark's text, so a bookmark edited in place counts too.
                (block.type === "native-edit" &&
                  block.edits.some((edit) => edit.kind === "bookmark")),
            ))),
    );
  const inStoryXml = structural
    ? (snapshot.stories ?? []).flatMap((s) => structureFieldsIn(s, bookmarks))
    : [];
  const existing = structural
    ? [
        ...snapshot.blocks.flatMap((b) => structureFieldsIn(b, bookmarks)),
        ...inStoryXml,
      ]
    : [];
  const types = [...new Set([...existing, ...addedInBody, ...addedInStories])];
  return {
    types: types.sort(),
    inStories: [...new Set([...inStoryXml, ...addedInStories])].sort(),
  };
}

export const wordPlanStaleFieldTypes = (
  plan: WordDocumentPlan,
  snapshot: WordAuthoringSnapshot,
): string[] => wordPlanStaleFields(plan, snapshot).types;

/** Where Word will not update fields after Apply (the web, Track Changes), the fields a plan leaves
 * stale are flagged at submission, one per type, at the first block that holds one. */
export function wordStaleFieldFlags(
  plan: WordDocumentPlan,
  snapshot: WordAuthoringSnapshot,
): WordPlanFlag[] {
  if (
    wordApplyHost(wordHostPlatform()) !== "web" &&
    !isWordTrackingMode(snapshot.trackingMode)
  )
    return [];
  const sources = [
    ...snapshot.blocks,
    ...(snapshot.stories ?? []).map((s) => ({ ...s, ref: `story_${s.id}` })),
  ];
  const bookmarks = wordSnapshotBookmarks(snapshot);
  return wordPlanStaleFieldTypes(plan, snapshot).map((field) => {
    const holder = sources.find((s) =>
      structureFieldsIn(s, bookmarks).includes(field),
    );
    const text =
      holder?.text && wordFlagText(holder.text, MAX_WORD_PLAN_FLAG_EXCERPT);
    return {
      kind: "field-update",
      ref: holder?.ref ?? "",
      field,
      ...(text ? { excerpt: text } : {}),
    };
  });
}

const OFFICE_FIELD_TYPES: Readonly<Record<string, string>> = {
  toc: "TOC",
  toa: "TOA",
  ref: "REF",
  pageref: "PAGEREF",
  noteref: "NOTEREF",
  seq: "SEQ",
  styleref: "STYLEREF",
};

const UNNAMED_OFFICE_TYPES = new Set(["others", "undefined", "empty", ""]);

/** A field's type from Office.js, or from its code where Office.js names none. */
function officeFieldType(
  field: { type: string; code: string },
  bookmarks: ReadonlySet<string> | null,
): string {
  const name = String(field.type ?? "").toLowerCase();
  if (name === "toc") return wordFieldType(field.code);
  if (!UNNAMED_OFFICE_TYPES.has(name))
    return OFFICE_FIELD_TYPES[name] ?? name.toUpperCase();
  return wordFieldType(field.code, bookmarks ?? undefined);
}

/** The bookmark a REF, PAGEREF or NOTEREF field names; a bare bookmark field names itself. */
function referenceTarget(code: string): string {
  const [token = "", next = ""] = code.trim().split(/\s+/);
  return REFERENCE_FIELDS.has(token.toUpperCase()) ? next : token;
}

/** The heading levels a TOC field lists (\o "1-3"); all nine without the switch. */
function tocLevels(code: string): [number, number] {
  const match = /\\o\s+"?(\d)\s*-\s*(\d)"?/i.exec(code);
  return match ? [Number(match[1]), Number(match[2])] : [1, 9];
}

/** A TOC that lists by bookmark range, style or TC entry cannot be checked against the headings. */
const UNCHECKABLE_TOC = /\\[btf]\b/i;

/** An entry line without its page number: the last tab-separated part when it is one. */
const tocEntry = (line: string) =>
  normalized(line.replace(/\t\s*[0-9ivxlcdm]+\s*$/i, ""));

/** Whether `result` lists exactly the headings in `levels`: each in order, and no other entry, as one
 * a deleted heading leaves behind. A numbered heading's entry starts with its number. */
export function wordTocListsHeadings(
  result: string,
  headings: readonly { text: string; level: number }[],
  [from, to]: [number, number],
): boolean {
  const wanted = headings
    .filter((h) => h.level >= from && h.level <= to)
    .map((h) => normalized(h.text))
    .filter(Boolean);
  const listed = normalized(result);
  let at = 0;
  for (const text of wanted) {
    const found = listed.indexOf(text, at);
    if (found < 0) return false;
    at = found + text.length;
  }
  return result
    .split(/[\r\n]+/)
    .map(tocEntry)
    .filter(Boolean)
    .every((entry) =>
      wanted.some((text) => entry === text || entry.endsWith(` ${text}`)),
    );
}

const supports = (set: string, version: string) =>
  !!globalThis.Office?.context?.requirements?.isSetSupported?.(set, version);

interface Target {
  field: Word.Field;
  type: string;
}

/** Hidden bookmarks included, in lower case; null when Word did not say. */
async function bodyBookmarks(
  context: Word.RequestContext,
): Promise<ReadonlySet<string> | null> {
  try {
    const names = context.document.body
      .getRange("Whole")
      .getBookmarks(true, true);
    await context.sync();
    return new Set(names.value.map((name) => name.toLowerCase()));
  } catch {
    return null;
  }
}

/** Updates page numbers where Word can, then checks the tables of contents against the headings. */
async function checkTables(
  context: Word.RequestContext,
  tocs: readonly Target[],
  writes: { count: number },
): Promise<NonNullable<WordFieldUpdateOutcome["tableOfContents"]>> {
  try {
    if (supports("WordApiDesktop", "1.4")) {
      const tables = context.document.tablesOfContents;
      tables.load("items");
      await context.sync();
      if (tables.items.length) {
        tables.items.forEach((table) => table.updatePageNumbers());
        writes.count++;
        await context.sync();
      }
    }
    if (
      tocs.length > 1 ||
      tocs.some(({ field }) => UNCHECKABLE_TOC.test(field.code))
    )
      return "unverified";
    const results = tocs.map(({ field }) => {
      const range = field.result;
      range.load("text");
      return range;
    });
    const paragraphs = context.document.body.paragraphs;
    paragraphs.load("items/text,items/outlineLevel");
    await context.sync();
    const headings = paragraphs.items
      .filter((p) => p.outlineLevel >= 1 && p.outlineLevel <= 9)
      .map((p) => ({ text: p.text, level: p.outlineLevel }));
    return tocs.every(({ field }, i) =>
      wordTocListsHeadings(results[i].text, headings, tocLevels(field.code)),
    )
      ? "rebuilt"
      : "not-rebuilt";
  } catch {
    return "unverified";
  }
}

/**
 * Lets Word recalculate the body's fields of `types` (Field.updateResult, WordApi 1.5). Tables of
 * contents go first and the fields are read again, as a \h table regenerates its PAGEREF fields. A
 * cross-reference to a missing bookmark is skipped: updating it writes "Error! Reference source not
 * found.". Never throws; once an update went out `updated` counts it, so the caller re-fingerprints.
 */
export async function updateWordStructureFields(
  types: readonly string[],
): Promise<WordFieldUpdateOutcome> {
  const wanted = new Set(types);
  if (!wanted.size) return { updated: 0, stale: [] };
  const host = wordWriteHost();
  if (
    !host ||
    wordApplyHost(wordHostPlatform()) === "web" ||
    !supports("WordApi", "1.5")
  )
    return { updated: 0, stale: [...wanted].sort() };
  let updated = 0;
  const writes = { count: 0 };
  const stale = new Set<string>();
  let tableOfContents: WordFieldUpdateOutcome["tableOfContents"];
  try {
    await host.run(async (context) => {
      const bookmarks = [...wanted].some((type) => REFERENCE_FIELDS.has(type))
        ? await bodyBookmarks(context)
        : null;
      const load = async (): Promise<Target[]> => {
        const fields = context.document.body.fields;
        fields.load("items/type,items/code");
        await context.sync();
        return fields.items
          .map((field) => ({ field, type: officeFieldType(field, bookmarks) }))
          .filter(({ type }) => wanted.has(type));
      };
      let found = await load();
      const reachable = ({ field, type }: Target) =>
        !REFERENCE_FIELDS.has(type) ||
        !!bookmarks?.has(referenceTarget(field.code).toLowerCase());
      const covered = new Set<string>();
      const update = async (targets: readonly Target[]) => {
        if (!targets.length) return;
        targets.forEach(({ field }) => field.updateResult());
        updated += targets.length;
        writes.count++;
        await context.sync();
        targets.forEach(({ type }) => covered.add(type));
      };
      const tables = found.filter(({ type }) => TABLE_FIELDS.has(type));
      await update(tables);
      if (tables.length) found = await load();
      const rest = found.filter(({ type }) => !TABLE_FIELDS.has(type));
      rest
        .filter((target) => !reachable(target))
        .forEach(({ type }) => stale.add(type));
      await update(rest.filter(reachable));
      for (const type of wanted) if (!covered.has(type)) stale.add(type);
      const tocs = found.filter(({ type }) => type === "TOC");
      if (tocs.length) {
        tableOfContents = await checkTables(context, tocs, writes);
        if (tableOfContents !== "rebuilt") stale.add("TOC");
      }
    });
  } catch {
    // Unknown how far Word got: every type is the user's to check.
    for (const type of wanted) stale.add(type);
  }
  return {
    updated,
    stale: [...stale].sort(),
    ...(tableOfContents ? { tableOfContents } : {}),
    ...(writes.count ? { writes: writes.count } : {}),
  };
}
