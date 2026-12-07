import { wordApplyHost } from "./wordApplyPolicy";
import { wordHostPlatform } from "./wordHostPlatform";
import { isWordTrackingMode } from "./wordInPlaceSwitch";
import { wordFieldType, wordSourceHazards } from "./wordWriteGuard";
import { wordWriteHost } from "./wordWriteHost";

import type {
  WordAuthoringSnapshot,
  WordDocumentPlan,
  WordPlanBlock,
  WordPlanFlag,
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

export interface WordFieldUpdateOutcome {
  /** Fields Word recalculated. */
  updated: number;
  /** Field types the user should update in Word: not updatable on this host, failed, or a table of
   * contents whose result still misses a heading after the update. */
  stale: string[];
  /** A table of contents was updated and every heading in its level range is in it. */
  tableOfContents?: "rebuilt" | "not-rebuilt";
}

const fieldTypesIn = (xml: string, text = "") =>
  wordSourceHazards(xml, text).flatMap((hazard) =>
    hazard.kind === "field-result" &&
    WORD_STRUCTURE_FIELDS.has(hazard.field ?? "")
      ? [hazard.field!]
      : [],
  );

function newFieldTypes(blocks: readonly WordPlanBlock[]): string[] {
  return blocks.flatMap((block) => {
    switch (block.type) {
      case "field":
        return [wordFieldType(block.field.instruction)];
      case "bookmark":
        return newFieldTypes(block.bookmark.children);
      case "content-control":
        return newFieldTypes(block.control.children);
      case "native-edit":
        return block.edits.flatMap((edit) =>
          edit.kind === "field" && edit.instruction
            ? [wordFieldType(edit.instruction)]
            : [],
        );
      case "table":
        return block.rows.flatMap((row) =>
          row.cells.flatMap((cell) => newFieldTypes(cell.blocks ?? [])),
        );
      default:
        return [];
    }
  });
}

/**
 * The structure-dependent field types an applied plan leaves stale, empty when it changes none:
 * the document has such fields and the plan moves, deletes, inserts, renumbers, retitles or
 * rewrites native content, or the plan itself adds such fields or changes their instructions.
 */
export function wordPlanStaleFieldTypes(
  plan: WordDocumentPlan,
  snapshot: WordAuthoringSnapshot,
): string[] {
  const blocks = plan.entries.flatMap((entry) =>
    entry.kind === "keep" ? [] : entry.blocks,
  );
  const added = newFieldTypes([
    ...blocks,
    ...(plan.stories ?? []).flatMap((story) => story.blocks ?? []),
  ]).filter((type) => WORD_STRUCTURE_FIELDS.has(type));
  const sources = new Map(snapshot.blocks.map((b) => [b.ref, b]));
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
            entry.source.some(
              (ref) => sources.get(ref)?.type !== "paragraph",
            ) ||
            entry.blocks.some((block) => block.type !== "paragraph"))),
    );
  const existing = structural
    ? [
        ...snapshot.blocks.flatMap((b) => fieldTypesIn(b.xml, b.text)),
        ...(snapshot.stories ?? []).flatMap((s) => fieldTypesIn(s.xml, s.text)),
      ]
    : [];
  return [...new Set([...existing, ...added])].sort();
}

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
  return wordPlanStaleFieldTypes(plan, snapshot).map((field) => {
    const holder = sources.find((s) =>
      fieldTypesIn(s.xml, s.text).includes(field),
    );
    return {
      kind: "field-update",
      ref: holder?.ref ?? "",
      field,
      ...(holder?.text ? { excerpt: holder.text } : {}),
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

/** A field's type from Office.js, or from its code where Office.js says only "Others". */
function officeFieldType(field: { type: string; code: string }): string {
  const known = OFFICE_FIELD_TYPES[field.type.toLowerCase()];
  const type = known ?? wordFieldType(field.code);
  return type === "TOC" ? wordFieldType(field.code) : type;
}

/** The heading levels a TOC field lists (\o "1-3"); all nine without the switch. */
function tocLevels(code: string): [number, number] {
  const match = /\\o\s+"?(\d)\s*-\s*(\d)"?/i.exec(code);
  return match ? [Number(match[1]), Number(match[2])] : [1, 9];
}

const normalized = (text: string) => text.replace(/\s+/g, " ").trim();

/** Whether every heading in `levels` appears in `result`, in order. */
export function wordTocListsHeadings(
  result: string,
  headings: readonly { text: string; level: number }[],
  [from, to]: [number, number],
): boolean {
  const listed = normalized(result);
  let at = 0;
  for (const heading of headings) {
    if (heading.level < from || heading.level > to) continue;
    const text = normalized(heading.text);
    if (!text) continue;
    const found = listed.indexOf(text, at);
    if (found < 0) return false;
    at = found + text.length;
  }
  return true;
}

const supports = (set: string, version: string) =>
  !!globalThis.Office?.context?.requirements?.isSetSupported?.(set, version);

/**
 * Lets Word recalculate the body's structure-dependent fields (Field.updateResult, WordApi 1.5) and
 * the page numbers of its tables of contents (WordApiDesktop 1.4), then checks that each table of
 * contents lists the document's headings. Word for the web keeps fields read-only, so there every
 * type is left to the user. Never throws: a failed update leaves its types stale.
 */
export async function updateWordStructureFields(
  types: readonly string[],
): Promise<WordFieldUpdateOutcome> {
  const wanted = new Set(types);
  const stale = (): WordFieldUpdateOutcome => ({
    updated: 0,
    stale: [...wanted].sort(),
  });
  if (!wanted.size) return { updated: 0, stale: [] };
  const host = wordWriteHost();
  if (
    !host ||
    wordApplyHost(wordHostPlatform()) === "web" ||
    !supports("WordApi", "1.5")
  )
    return stale();
  try {
    return await host.run(async (context) => {
      const fields = context.document.body.fields;
      fields.load("items/type,items/code");
      await context.sync();
      const targets = fields.items
        .map((field) => ({ field, type: officeFieldType(field) }))
        .filter(({ type }) => WORD_STRUCTURE_FIELDS.has(type));
      targets.forEach(({ field }) => field.updateResult());
      await context.sync();
      const tocs = targets.filter(({ type }) => type === "TOC");
      if (tocs.length && supports("WordApiDesktop", "1.4")) {
        const tables = context.document.tablesOfContents;
        tables.load("items");
        await context.sync();
        tables.items.forEach((table) => table.updatePageNumbers());
        await context.sync();
      }
      const left = new Set<string>();
      let tableOfContents: WordFieldUpdateOutcome["tableOfContents"];
      if (tocs.length) {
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
        const rebuilt = tocs.every(({ field }, i) =>
          wordTocListsHeadings(
            results[i].text,
            headings,
            tocLevels(field.code),
          ),
        );
        tableOfContents = rebuilt ? "rebuilt" : "not-rebuilt";
        if (!rebuilt) left.add("TOC");
      }
      return {
        updated: targets.length,
        stale: [...left].sort(),
        ...(tableOfContents ? { tableOfContents } : {}),
      };
    });
  } catch {
    return stale();
  }
}
