import {
  inventoryWordNativeStructures,
  isWordMediaElementActive,
  MAX_WORD_PLAN_FLAGS,
  MAX_WORD_PLAN_FLAG_EXCERPT,
  MAX_WORD_PLAN_FLAG_PROPOSED,
  validateWordDocumentPlan,
  wordCrossReferenceTarget,
  wordFlagText,
  wordSourceDetails,
} from "@erato/frontend/word-review";

import { wordApplyPolicy } from "./wordApplyPolicy";
import { isWordComputedField, wordFieldType } from "./wordFieldTypes";
import { wordInPlaceCapabilities } from "./wordInPlaceCapabilities";
import { wordInPlaceFallbacks } from "./wordInPlacePlan";
import {
  isWordTrackingMode,
  wordInPlaceAvailability,
  wordInPlaceCapabilitiesUnder,
} from "./wordInPlaceSwitch";
import { WORD_REVISION_ELEMENTS } from "./wordRevisionViews";

import type { WordInPlaceCapabilities } from "./wordInPlaceCapabilities";
import type { ClientToolExecutionResult } from "@erato/frontend/library";
import type {
  WordAuthoringSnapshot,
  WordDocumentPlan,
  WordNativeStructureEdit,
  WordPlanBlock,
  WordPlanDiagnostics,
  WordPlanEntry,
  WordPlanFlag,
  WordPlanFlagKind,
  WordStoryChange,
} from "@erato/frontend/word-review";

const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const A = "http://schemas.openxmlformats.org/drawingml/2006/main";
const VML = "urn:schemas-microsoft-com:vml";
const OFFICE = "urn:schemas-microsoft-com:office:office";
/** The graphicData URIs of a native chart; reads name the same objects charts as this guard flags. */
export const CHART_URIS: ReadonlySet<string> = new Set([
  "http://schemas.openxmlformats.org/drawingml/2006/chart",
  "http://schemas.microsoft.com/office/drawing/2014/chartex",
]);
export const DIAGRAM_URI =
  "http://schemas.openxmlformats.org/drawingml/2006/diagram";

export { WORD_COMPUTED_FIELDS, wordFieldType } from "./wordFieldTypes";

const REVISIONS = new Set<string>(WORD_REVISION_ELEMENTS);

interface Hazard {
  kind: Exclude<
    WordPlanFlagKind,
    "tracked-change" | "host-unsupported" | "field-update"
  >;
  target?: string;
  field?: string;
  excerpt: string;
  /** Word refuses or loses something when the passage is deleted. */
  keepOnDelete: boolean;
  /** For a locked control: what the lock forbids. */
  lock?: "content" | "control" | "both";
}

const parse = (xml: string) =>
  new DOMParser().parseFromString(xml, "application/xml").documentElement;
const BOOKMARK_START =
  /<(?:\w+:)?bookmarkStart\b[^>]*?\s(?:\w+:)?name="([^"]+)"/g;
const bookmarkNames = (xml: string): string[] =>
  [...xml.matchAll(BOOKMARK_START)].map((match) => match[1]);

const snapshotBookmarks = new WeakMap<
  WordAuthoringSnapshot,
  ReadonlySet<string>
>();

/** Every bookmark name the read returned, in lower case as Word compares them. */
export function wordSnapshotBookmarks(
  snapshot: WordAuthoringSnapshot,
): ReadonlySet<string> {
  let names = snapshotBookmarks.get(snapshot);
  if (!names) {
    names = new Set(
      [...snapshot.blocks, ...(snapshot.stories ?? [])].flatMap((source) =>
        bookmarkNames(source.xml).map((name) => name.toLowerCase()),
      ),
    );
    snapshotBookmarks.set(snapshot, names);
  }
  return names;
}
const all = (root: Element, ns: string, name: string) =>
  Array.from(root.getElementsByTagNameNS(ns, name)).filter(
    isWordMediaElementActive,
  );
const textOf = (root: Element) =>
  all(root, W, "t")
    .map((t) => t.textContent ?? "")
    .join("");
const excerpt = (text: string) =>
  wordFlagText(text, MAX_WORD_PLAN_FLAG_EXCERPT);

function mediaHazards(root: Element, fallback: string): Hazard[] {
  const counts = { image: 0, drawing: 0 };
  const nodes = [...all(root, W, "drawing"), ...all(root, W, "pict")];
  return nodes.flatMap((node): Hazard[] => {
    const image =
      node.getElementsByTagNameNS(A, "blip").length > 0 ||
      node.getElementsByTagNameNS(VML, "imagedata").length > 0;
    const kind = image ? "image" : "drawing";
    const target = `${kind}-${++counts[kind]}`;
    const uris = Array.from(node.getElementsByTagNameNS(A, "graphicData")).map(
      (data) => data.getAttribute("uri") ?? "",
    );
    const name = node.getElementsByTagNameNS(
      "http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing",
      "docPr",
    )[0];
    const label = excerpt(
      name?.getAttribute("descr") || name?.getAttribute("title") || fallback,
    );
    if (uris.some((uri) => CHART_URIS.has(uri)))
      return [{ kind: "chart", target, excerpt: label, keepOnDelete: false }];
    if (uris.some((uri) => uri === DIAGRAM_URI))
      return [
        {
          kind: "embedded-object",
          target,
          excerpt: label,
          keepOnDelete: false,
        },
      ];
    return [];
  });
}

/** What a source fragment holds that a plan must not retype, delete silently or edit blindly. */
export function wordSourceHazards(
  xml: string,
  text: string,
  bookmarks?: ReadonlySet<string>,
): Hazard[] {
  let root: Element;
  try {
    root = parse(xml);
  } catch {
    return [];
  }
  const fallback = text || "";
  const hazards: Hazard[] = [];
  for (const object of inventoryWordNativeStructures(root)) {
    if (object.kind === "field") {
      const field = wordFieldType(object.instruction ?? "", bookmarks);
      if (isWordComputedField(field))
        hazards.push({
          kind: "field-result",
          target: object.target,
          field,
          excerpt: excerpt(object.text || fallback),
          keepOnDelete: false,
        });
    } else if (
      object.kind === "content-control" &&
      object.lock &&
      object.lock !== "none"
    )
      hazards.push({
        kind: "locked-control",
        target: object.target,
        excerpt: excerpt(object.title || object.text || fallback),
        keepOnDelete: object.lock !== "content",
        lock: object.lock,
      });
  }
  // A table's entries carry their own PAGEREF fields; the table is the one thing to flag.
  if (hazards.some((h) => ["TOC", "TOF", "TOA"].includes(h.field ?? "")))
    hazards.splice(
      0,
      hazards.length,
      ...hazards.filter((h) => h.field !== "PAGEREF"),
    );
  hazards.push(...mediaHazards(root, fallback));
  if (
    all(root, W, "object").length > 0 ||
    root.getElementsByTagNameNS(OFFICE, "OLEObject").length > 0
  )
    hazards.push({
      kind: "embedded-object",
      excerpt: excerpt(fallback),
      keepOnDelete: false,
    });
  const revised = [root, ...Array.from(root.getElementsByTagName("*"))].some(
    (e) => e.namespaceURI === W && REVISIONS.has(e.localName),
  );
  if (revised)
    hazards.push({
      kind: "revision",
      excerpt: excerpt(textOf(root) || fallback),
      keepOnDelete: true,
    });
  return hazards;
}

export interface WordGuardedPlan {
  plan: WordDocumentPlan;
  flags: WordPlanFlag[];
}

const proposedText = (text: string) =>
  wordFlagText(text, MAX_WORD_PLAN_FLAG_PROPOSED);

function blocksText(blocks: readonly WordPlanBlock[]): string {
  return blocks
    .map((block) =>
      block.type === "table"
        ? block.rows
            .flatMap((row) =>
              row.cells.flatMap((cell) =>
                cell.blocks ? [blocksText(cell.blocks)] : [],
              ),
            )
            .join(" ")
        : block.type === "native-edit"
          ? block.edits
              .map((edit) => ("text" in edit && edit.text) || "")
              .join(" ")
          : block.text,
    )
    .filter(Boolean)
    .join("\n");
}

const DIGITS = /\d+(?:[.,]\d+)*/g;
const figures = (text: string | undefined) =>
  [...((text ?? "").match(DIGITS) ?? [])].sort().join("|");

/**
 * Turns writes the add-in must not make into flags with the proposed value, and keeps the sources
 * they touched as they are: typed results of computed fields (also a replacement that retypes a
 * field's paragraph), charts and chart pictures, passages with pending revisions, locked content
 * controls, SmartArt and embedded objects. Under Track Changes a change the tracked writer cannot
 * record is flagged as well. The plan that remains is what the card stages.
 */
export function guardWordDocumentPlan(
  plan: WordDocumentPlan,
  snapshot: WordAuthoringSnapshot,
): WordGuardedPlan {
  const flags: WordPlanFlag[] = [];
  const sources = new Map(snapshot.blocks.map((b) => [b.ref, b]));
  const bookmarks = wordSnapshotBookmarks(snapshot);
  const cache = new Map<string, Hazard[]>();
  const hazardsOf = (ref: string): Hazard[] => {
    let found = cache.get(ref);
    if (!found) {
      const source =
        sources.get(ref) ??
        snapshot.stories?.find((story) => `story_${story.id}` === ref);
      found = source
        ? wordSourceHazards(source.xml, source.text, bookmarks)
        : [];
      cache.set(ref, found);
    }
    return found;
  };
  /** Field results the replacement writes as fields again, counted per type: Word works them out
   * after the write. Each one covers one source field of its type, no more. */
  const keptAsFields = (blocks: readonly WordPlanBlock[]) => {
    const left = new Map<string, number>();
    for (const type of wordPlanFieldTypes(blocks))
      left.set(type, (left.get(type) ?? 0) + 1);
    return (hazard: Hazard) => {
      if (hazard.kind !== "field-result") return false;
      const count = left.get(hazard.field ?? "") ?? 0;
      if (count) left.set(hazard.field!, count - 1);
      return count > 0;
    };
  };
  const flag = (
    ref: string,
    hazard: Pick<Hazard, "kind" | "target" | "field" | "excerpt">,
    extra: Pick<WordPlanFlag, "change" | "proposed"> = {},
  ) =>
    flags.push({
      kind: hazard.kind,
      ref,
      ...(hazard.target ? { target: hazard.target } : {}),
      ...(hazard.field ? { field: hazard.field } : {}),
      ...(hazard.excerpt ? { excerpt: hazard.excerpt } : {}),
      ...extra,
    });

  const guardEdits = (
    ref: string,
    edits: WordNativeStructureEdit<WordPlanBlock>[],
  ): WordNativeStructureEdit<WordPlanBlock>[] => {
    const hazards = hazardsOf(ref);
    const at = (target: string) => hazards.find((h) => h.target === target);
    const media = source(ref);
    return edits.flatMap((edit) => {
      const hazard = at(edit.target);
      if (hazards.some((h) => h.kind === "revision")) {
        flag(ref, hazards.find((h) => h.kind === "revision")!, {
          proposed: proposedText(blocksText([wrap(ref, [edit])])),
        });
        return [];
      }
      if (edit.kind === "field" && hazard?.kind === "field-result") {
        if (edit.operation !== "update" || edit.text === undefined)
          return [edit];
        flag(ref, hazard, { proposed: proposedText(edit.text) });
        const { text: _typed, ...rest } = edit;
        return rest.instruction !== undefined || rest.locked !== undefined
          ? [rest]
          : [];
      }
      if (
        edit.kind === "content-control" &&
        hazard?.kind === "locked-control"
      ) {
        const blocked =
          edit.operation === "delete"
            ? hazard.lock !== "content"
            : edit.operation === "update" &&
              edit.children !== undefined &&
              hazard.lock !== "control";
        if (!blocked) return [edit];
        flag(ref, hazard, {
          ...(edit.operation === "delete" ? { change: "delete" } : {}),
          ...(edit.children
            ? { proposed: proposedText(blocksText(edit.children)) }
            : {}),
        });
        return [];
      }
      if (
        (edit.kind === "image" || edit.kind === "drawing") &&
        hazard &&
        (hazard.kind === "chart" || hazard.kind === "embedded-object") &&
        edit.operation === "update"
      ) {
        flag(ref, hazard);
        return [];
      }
      if (edit.kind === "image" && edit.operation === "update" && edit.image) {
        const current = media(edit.target);
        const alt = edit.image.alt ?? edit.image.title;
        if (
          current &&
          alt !== undefined &&
          figures(alt) !== figures(current.alt ?? current.title)
        ) {
          flag(
            ref,
            {
              kind: "chart",
              target: edit.target,
              excerpt: excerpt(current.alt || current.title || ""),
            },
            { proposed: proposedText(alt) },
          );
          return [];
        }
      }
      return [edit];
    });
  };
  const source = (ref: string) => {
    const block = sources.get(ref);
    let objects: Record<string, unknown>[] | undefined;
    return (target: string) => {
      objects ??= block
        ? (wordSourceDetails(block.xml, block.ref).objects ?? [])
        : [];
      return objects.find((o) => o.target === target) as
        | { alt?: string; title?: string; text?: string }
        | undefined;
    };
  };

  const guardBlock = (
    block: WordPlanBlock,
    retained: Set<string>,
  ): WordPlanBlock | undefined => {
    if (block.type !== "native-edit") return block;
    retained.add(block.sourceRef);
    const edits = guardEdits(block.sourceRef, block.edits);
    return edits.length ? { ...block, edits } : undefined;
  };

  const entries: WordPlanEntry[] = [];
  for (const entry of plan.entries) {
    if (entry.kind !== "replace") {
      entries.push(entry);
      continue;
    }
    const retained = new Set<string>();
    const blocks = entry.blocks.flatMap((block) => {
      const guarded = guardBlock(block, retained);
      return guarded ? [guarded] : [];
    });
    const kept = keptAsFields(entry.blocks);
    const lost = entry.source.flatMap((ref) => {
      if (retained.has(ref)) return [];
      const table = entry.blocks.find(
        (b): b is Extract<WordPlanBlock, { type: "table" }> =>
          b.type === "table" && b.sourceRef === ref,
      );
      const hazards = table
        ? rewrittenCellHazards(sources.get(ref)?.xml ?? "", table, bookmarks)
        : hazardsOf(ref);
      return hazards.filter((h) => !kept(h)).map((hazard) => ({ ref, hazard }));
    });
    if (lost.length) {
      const proposed = proposedText(blocksText(entry.blocks));
      for (const { ref, hazard } of lost) flag(ref, hazard, { proposed });
      entries.push({ kind: "keep", source: entry.source });
      continue;
    }
    entries.push(
      blocks.length
        ? { ...entry, blocks }
        : { kind: "keep", source: entry.source },
    );
  }
  // A deleted paragraph whose computed field comes back as typed text in new content was retyped:
  // the paragraph stays, and the new text that types its result is left out.
  const retypes = retypedFields(
    entries,
    plan.deleted.flatMap((deletion) => deletion.source),
    (ref) =>
      hazardsOf(ref).flatMap((hazard) => {
        const result =
          hazard.kind === "field-result" && hazard.target
            ? source(ref)(hazard.target)?.text
            : undefined;
        return typeof result === "string" && result.trim()
          ? [{ hazard, result }]
          : [];
      }),
    (ref) => sources.get(ref)?.text ?? "",
  );
  for (const { ref, hazard, block } of retypes)
    flag(ref, hazard, { proposed: proposedText(blocksText([block])) });
  const dropped = new Set(retypes.map(({ block }) => block));
  const kept: string[] = [...new Set(retypes.map(({ ref }) => ref))];
  let guarded: WordDocumentPlan = {
    ...plan,
    entries: dropped.size
      ? entries.flatMap((entry): WordPlanEntry[] => {
          if (entry.kind === "keep") return [entry];
          const blocks = entry.blocks.filter((b) => !dropped.has(b));
          if (blocks.length) return [{ ...entry, blocks }];
          return entry.kind === "insert"
            ? []
            : [{ kind: "keep", source: entry.source }];
        })
      : entries,
  };
  const deleted = plan.deleted.flatMap((deletion) => {
    const blocked = deletion.source.filter(
      (ref) => kept.includes(ref) || hazardsOf(ref).some((h) => h.keepOnDelete),
    );
    for (const ref of blocked)
      for (const hazard of hazardsOf(ref).filter((h) => h.keepOnDelete))
        flag(ref, hazard, { change: "delete" });
    kept.push(...blocked.filter((ref) => !kept.includes(ref)));
    const rest = deletion.source.filter((ref) => !blocked.includes(ref));
    return rest.length ? [{ ...deletion, source: rest }] : [];
  });
  guarded = withKept({ ...guarded, deleted }, kept, snapshot);
  if (plan.stories?.length)
    guarded = {
      ...guarded,
      stories: plan.stories.flatMap((story): WordStoryChange[] => {
        if (story.kind !== "upsert" || !story.blocks) return [story];
        const ref = `story_${story.id}`;
        const retained = new Set<string>();
        const blocks = story.blocks.flatMap((block) => {
          const kept = guardBlock(block, retained);
          return kept ? [kept] : [];
        });
        const keptField = keptAsFields(story.blocks);
        const lost = retained.has(ref)
          ? []
          : hazardsOf(ref).filter((h) => !keptField(h));
        for (const hazard of lost)
          flag(ref, hazard, {
            proposed: proposedText(blocksText(story.blocks)),
          });
        return lost.length || !blocks.length ? [] : [{ ...story, blocks }];
      }),
    };
  if (isWordTrackingMode(snapshot.trackingMode))
    guarded = guardInPlaceOnly(
      guarded,
      snapshot,
      flags,
      wordInPlaceCapabilitiesUnder(snapshot.trackingMode),
      "tracked-change",
    );
  else if (wordApplyPolicy().wholeDocumentImport === "off") {
    const before = flags.length;
    const inPlace = guardInPlaceOnly(
      guarded,
      snapshot,
      flags,
      wordInPlaceCapabilities(),
      "host-unsupported",
    );
    // With nothing left to write in place, the existing refusal says why and names the host.
    if (wordPlanChangesDocument(inPlace, snapshot)) guarded = inPlace;
    else flags.splice(before);
  }
  const seen = new Set<string>();
  const unique = flags.filter((f) => {
    const key = [f.kind, f.ref, f.target, f.field, f.change].join("\u0000");
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return { plan: guarded, flags: unique };

  function wrap(
    ref: string,
    edits: WordNativeStructureEdit<WordPlanBlock>[],
  ): WordPlanBlock {
    return { id: ref, type: "native-edit", sourceRef: ref, text: "", edits };
  }
}

const flat = (text: string) => text.replace(/\s+/g, " ").trim().toLowerCase();
const LAST_WORD = /[\p{L}\p{N}]+(?=[^\p{L}\p{N}]*$)/u;
const FIRST_WORD = /^[^\p{L}\p{N}]*[\p{L}\p{N}]+/u;
const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Computed fields of deleted paragraphs that new blocks type out: a block holding a field's result
 * together with the word next to it in the deleted paragraph, as in "section 4.2" or "page 7", and
 * not writing a field of that type itself.
 */
function retypedFields(
  entries: readonly WordPlanEntry[],
  deletedRefs: readonly string[],
  fieldsOf: (ref: string) => { hazard: Hazard; result: string }[],
  textOf: (ref: string) => string,
): { ref: string; hazard: Hazard; block: WordPlanBlock }[] {
  const phrases = deletedRefs.flatMap((ref) => {
    const text = flat(textOf(ref));
    let at = 0;
    return fieldsOf(ref).flatMap(({ hazard, result }) => {
      const value = flat(result);
      const found = value ? text.indexOf(value, at) : -1;
      if (found < 0) return [];
      at = found + value.length;
      const before = LAST_WORD.exec(text.slice(0, found));
      const after = FIRST_WORD.exec(text.slice(at));
      const words = [
        ...(before ? [text.slice(before.index, at)] : []),
        ...(after ? [text.slice(found, at + after[0].length)] : []),
      ];
      return words.map((phrase) => ({
        ref,
        hazard,
        pattern: new RegExp(
          `(?:^|[^\\p{L}\\p{N}])${escaped(phrase)}(?:$|[^\\p{L}\\p{N}])`,
          "u",
        ),
      }));
    });
  });
  if (!phrases.length) return [];
  const found: { ref: string; hazard: Hazard; block: WordPlanBlock }[] = [];
  for (const entry of entries) {
    if (entry.kind === "keep") continue;
    for (const block of entry.blocks) {
      if (block.type === "native-edit") continue;
      const text = flat(blocksText([block]));
      const fields = new Set(wordPlanFieldTypes([block]));
      for (const { ref, hazard, pattern } of phrases)
        if (
          !fields.has(hazard.field ?? "") &&
          pattern.test(text) &&
          !found.some((f) => f.hazard === hazard && f.block === block)
        )
          found.push({ ref, hazard, block });
    }
  }
  return found;
}

const directChildren = (e: Element, name: string) =>
  Array.from(e.children).filter(
    (c) => c.namespaceURI === W && c.localName === name,
  );
const serialize = (e: Element) => new XMLSerializer().serializeToString(e);

/** What a table that keeps its source loses in the cells it rewrites or leaves out. */
function rewrittenCellHazards(
  xml: string,
  table: Extract<WordPlanBlock, { type: "table" }>,
  bookmarks: ReadonlySet<string>,
): Hazard[] {
  let root: Element;
  try {
    root = parse(xml);
  } catch {
    return [];
  }
  const tbl =
    root.namespaceURI === W && root.localName === "tbl"
      ? root
      : root.getElementsByTagNameNS(W, "tbl")[0];
  if (!tbl) return [];
  const of = (e: Element, dropped: boolean) =>
    wordSourceHazards(serialize(e), "", bookmarks)
      .filter((h) => !dropped || h.keepOnDelete)
      .map(({ target: _target, ...hazard }) => hazard);
  const rows = directChildren(tbl, "tr");
  const keptRows = new Set<number>();
  const hazards: Hazard[] = [];
  for (const row of table.rows) {
    const tr =
      row.sourceIndex === undefined ? undefined : rows[row.sourceIndex];
    if (!tr) continue;
    keptRows.add(row.sourceIndex!);
    const cells = directChildren(tr, "tc");
    const keptCells = new Set<number>();
    for (const cell of row.cells) {
      const tc =
        cell.sourceIndex === undefined ? undefined : cells[cell.sourceIndex];
      if (!tc) continue;
      keptCells.add(cell.sourceIndex!);
      if (cell.blocks !== undefined || cell.textEdit)
        hazards.push(...of(tc, false));
    }
    cells.forEach((tc, i) => {
      if (!keptCells.has(i)) hazards.push(...of(tc, true));
    });
  }
  rows.forEach((tr, i) => {
    if (!keptRows.has(i)) hazards.push(...of(tr, true));
  });
  return hazards;
}

/** The instructions of the fields new content writes: field blocks and cross-reference runs. */
export function wordPlanFieldInstructions(
  blocks: readonly WordPlanBlock[],
): string[] {
  return blocks.flatMap((block): string[] => {
    switch (block.type) {
      case "field":
        return [block.field.instruction];
      case "bookmark":
        return wordPlanFieldInstructions(block.bookmark.children);
      case "content-control":
        return wordPlanFieldInstructions(block.control.children);
      case "table":
        return block.rows.flatMap((row) =>
          row.cells.flatMap((cell) =>
            wordPlanFieldInstructions(cell.blocks ?? []),
          ),
        );
      case "native-edit":
        return [];
      default:
        return (block.runs ?? []).flatMap((run) =>
          run.field ? [run.field.instruction] : [],
        );
    }
  });
}

export const wordPlanFieldTypes = (blocks: readonly WordPlanBlock[]) =>
  wordPlanFieldInstructions(blocks).map((instruction) =>
    wordFieldType(instruction),
  );

/** `refs` back in the output as kept blocks, each after the last entry that precedes it. */
function withKept(
  plan: WordDocumentPlan,
  refs: readonly string[],
  snapshot: WordAuthoringSnapshot,
): WordDocumentPlan {
  if (!refs.length) return plan;
  const order = new Map(snapshot.blocks.map((b, i) => [b.ref, i]));
  const entries = [...plan.entries];
  for (const ref of [...refs].sort(
    (a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0),
  )) {
    const position = order.get(ref) ?? 0;
    let at = 0;
    entries.forEach((entry, i) => {
      if (
        entry.kind !== "insert" &&
        entry.source.some((s) => (order.get(s) ?? 0) < position)
      )
        at = i + 1;
    });
    entries.splice(at, 0, { kind: "keep", source: [ref] });
  }
  return { ...plan, entries };
}

const entryRefs = (entry: WordPlanEntry) =>
  entry.kind === "insert" ? [] : entry.source;

/**
 * Where a plan must be written in place, under Track Changes or with the whole-document import off
 * (Word for the web), what the in-place writer cannot do (inserts, deletes, splits, restyles, lists,
 * moves, sections, stories, objects, formatting, as `caps` allow) is flagged as `kind` with the
 * proposed change instead of refusing the whole plan. A plan that still fails is refused as before.
 */
function guardInPlaceOnly(
  plan: WordDocumentPlan,
  snapshot: WordAuthoringSnapshot,
  flags: WordPlanFlag[],
  caps: WordInPlaceCapabilities,
  kind: "tracked-change" | "host-unsupported",
): WordDocumentPlan {
  if (!wordInPlaceAvailability().enabled) return plan;
  const fails = (candidate: WordDocumentPlan) => {
    try {
      return wordInPlaceFallbacks(candidate, snapshot, caps).length > 0;
    } catch {
      return true;
    }
  };
  if (!fails(plan)) return plan;
  const sources = new Map(snapshot.blocks.map((b) => [b.ref, b]));
  const text = (ref: string) => excerpt(sources.get(ref)?.text ?? "");
  const tracked = (
    ref: string,
    change: WordPlanFlag["change"],
    proposed?: string,
  ) =>
    flags.push({
      kind,
      ref,
      ...(text(ref) ? { excerpt: text(ref) } : {}),
      ...(change ? { change } : {}),
      ...(proposed ? { proposed: proposedText(proposed) } : {}),
    });
  let current = plan;
  if (current.sections?.length) {
    for (const section of current.sections)
      flags.push({ kind, ref: section.id, change: "layout" });
    current = { ...current, sections: undefined };
  }
  if (current.stories?.length) {
    for (const story of current.stories)
      flags.push({
        kind,
        ref: `story_${story.id}`,
        change: "story",
        ...(story.blocks
          ? { proposed: proposedText(blocksText(story.blocks)) }
          : {}),
      });
    current = { ...current, stories: undefined };
  }
  if (!current.sections && !current.stories && current.scope === "document")
    current = { ...current, scope: "body" };
  current = unmoved(current, snapshot, (ref) => tracked(ref, "move"));
  const keepAllBut = (keep: (index: number) => boolean, deletion?: number) => {
    const entries = current.entries.flatMap((entry, i): WordPlanEntry[] =>
      keep(i) || entry.kind === "keep"
        ? [entry]
        : entry.kind === "insert"
          ? []
          : [{ kind: "keep", source: entry.source }],
    );
    const restored = current.deleted.flatMap((d, j) =>
      j === deletion ? [] : d.source,
    );
    return withKept(
      {
        ...current,
        entries,
        deleted: deletion === undefined ? [] : [current.deleted[deletion]],
      },
      restored,
      snapshot,
    );
  };
  const failing = new Set<number>();
  current.entries.forEach((entry, i) => {
    if (entry.kind !== "keep" && fails(keepAllBut((k) => k === i)))
      failing.add(i);
  });
  const failingDeletions = new Set<number>();
  current.deleted.forEach((_, j) => {
    if (fails(keepAllBut(() => false, j))) failingDeletions.add(j);
  });
  for (const i of failing) {
    const entry = current.entries[i];
    if (entry.kind === "insert")
      tracked(entry.contextRefs?.[0] ?? "", "insert", blocksText(entry.blocks));
    else if (entry.kind === "replace") {
      // A restyle keeps the words: "Proposed:" with the same text would say nothing.
      const proposed = blocksText(entry.blocks);
      tracked(
        entry.source[0],
        "replace",
        proposed !== (sources.get(entry.source[0])?.text ?? "")
          ? proposed
          : undefined,
      );
    }
  }
  for (const j of failingDeletions)
    for (const ref of current.deleted[j].source) tracked(ref, "delete");
  const restored = current.deleted.flatMap((d, j) =>
    failingDeletions.has(j) ? d.source : [],
  );
  return withKept(
    {
      ...current,
      entries: current.entries.flatMap((entry, i): WordPlanEntry[] =>
        !failing.has(i)
          ? [entry]
          : entry.kind === "insert"
            ? []
            : [{ kind: "keep", source: entryRefs(entry) }],
      ),
      deleted: current.deleted.filter((_, j) => !failingDeletions.has(j)),
    },
    restored,
    snapshot,
  );
}

/**
 * The plan with its sources back in document order. An insert travels with the entry before it;
 * `moved` names the first source of every entry that changed place.
 */
function unmoved(
  plan: WordDocumentPlan,
  snapshot: WordAuthoringSnapshot,
  moved: (ref: string) => void,
): WordDocumentPlan {
  const order = new Map(snapshot.blocks.map((b, i) => [b.ref, i]));
  const segments: { position: number; entries: WordPlanEntry[] }[] = [];
  for (const entry of plan.entries) {
    const refs = entryRefs(entry);
    if (!refs.length && segments.length) segments.at(-1)!.entries.push(entry);
    else
      segments.push({
        position: refs.length
          ? Math.min(...refs.map((r) => order.get(r) ?? 0))
          : -1,
        entries: [entry],
      });
  }
  const sorted = [...segments].sort((a, b) => a.position - b.position);
  if (sorted.every((segment, i) => segment === segments[i])) return plan;
  const longest = increasingRun(segments.map((s) => s.position));
  segments.forEach((segment, i) => {
    const first = entryRefs(
      segment.entries.find((e) => entryRefs(e).length)!,
    )[0];
    if (!longest.has(i) && first) moved(first);
  });
  return { ...plan, entries: sorted.flatMap((s) => s.entries) };
}

/** Indexes of one longest increasing run: the segments that stayed while the others moved. */
function increasingRun(values: readonly number[]): Set<number> {
  const length = values.map(() => 1);
  const previous = values.map(() => -1);
  values.forEach((value, i) => {
    for (let j = 0; j < i; j++)
      if (values[j] < value && length[j] + 1 > length[i]) {
        length[i] = length[j] + 1;
        previous[i] = j;
      }
  });
  let end = length.indexOf(Math.max(...length, 0));
  const run = new Set<number>();
  while (end >= 0) {
    run.add(end);
    end = previous[end];
  }
  return run;
}

/** Whether `plan` still changes the document once its flagged changes are kept as they were. */
export function wordPlanChangesDocument(
  plan: WordDocumentPlan,
  snapshot: WordAuthoringSnapshot,
): boolean {
  if (plan.deleted.length || plan.stories?.length || plan.sections?.length)
    return true;
  const order = new Map(snapshot.blocks.map((b, i) => [b.ref, i]));
  let last = -1;
  for (const entry of plan.entries) {
    if (entry.kind !== "keep") return true;
    for (const ref of entry.source) {
      const position = order.get(ref) ?? -1;
      if (position <= last) return true;
      last = position;
    }
  }
  return false;
}

/**
 * What ends a guarded submission early: a refusal when the guard broke the plan, or, when every
 * change became a flag, an accepted receipt with nothing to apply. That is no failed attempt: the
 * server applies nothing and the model tells the user what to change in Word. Null stages the plan.
 */
export function wordGuardOutcome(
  plan: WordDocumentPlan,
  snapshot: WordAuthoringSnapshot,
  flags: readonly WordPlanFlag[],
): ClientToolExecutionResult | null {
  if (wordPlanChangesDocument(plan, snapshot)) {
    const issues: WordPlanDiagnostics = [];
    return validateWordDocumentPlan(plan, snapshot, issues)
      ? {
          ok: false,
          error: "Document plan validation failed.",
          validationErrors: issues,
        }
      : null;
  }
  return {
    ok: true,
    result: {
      snapshot: plan.snapshot,
      nothing_to_apply: true,
      flags: flags.slice(0, MAX_WORD_PLAN_FLAGS),
      note: WORD_NOTHING_TO_APPLY_NOTE,
    },
  };
}

const WORD_NOTHING_TO_APPLY_NOTE =
  "Nothing was staged and nothing will change: every change touches content Word works out or owns, or that this Word cannot write here. Do not submit it again. Tell the user each change under flags, with its proposed value, so they can make it in Word; the answer lists them under Check this.";

/** Cross-reference runs must point at a bookmark the document or the plan has. */
export function wordCrossReferenceIssues(
  plan: WordDocumentPlan,
  snapshot: WordAuthoringSnapshot,
): WordPlanDiagnostics {
  const kept = (ref: string, blocks: readonly WordPlanBlock[]) =>
    blocks.some((b) => "sourceRef" in b && b.sourceRef === ref);
  const gone = new Set([
    ...plan.deleted.flatMap((d) => d.source),
    ...plan.entries.flatMap((entry) =>
      entry.kind === "replace"
        ? entry.source.filter((ref) => !kept(ref, entry.blocks))
        : [],
    ),
    ...(plan.stories ?? []).flatMap((story) => {
      const ref = `story_${story.id}`;
      return story.kind === "delete" || !kept(ref, story.blocks ?? [])
        ? [ref]
        : [];
    }),
  ]);
  const known = new Set([
    ...snapshot.blocks
      .filter((b) => !gone.has(b.ref))
      .flatMap((b) => bookmarkNames(b.xml)),
    ...(snapshot.stories ?? [])
      .filter((s) => !gone.has(`story_${s.id}`))
      .flatMap((s) => bookmarkNames(s.xml)),
  ]);
  const visit = (
    blocks: readonly WordPlanBlock[],
    path: string,
    found: { path: string; target: string }[],
  ) =>
    blocks.forEach((block, i) => {
      const at = `${path}/${i}`;
      if (block.type === "bookmark") {
        known.add(block.bookmark.name);
        visit(block.bookmark.children, `${at}/bookmark/children`, found);
      } else if (block.type === "content-control")
        visit(block.control.children, `${at}/control/children`, found);
      else if (block.type === "table")
        block.rows.forEach((row, r) =>
          row.cells.forEach((cell, c) =>
            visit(
              cell.blocks ?? [],
              `${at}/rows/${r}/cells/${c}/blocks`,
              found,
            ),
          ),
        );
      else if (block.type !== "native-edit")
        block.runs?.forEach((run, k) => {
          if (run.field)
            found.push({
              path: `${at}/runs/${k}/field`,
              target: wordCrossReferenceTarget(run.field),
            });
        });
    });
  const references: { path: string; target: string }[] = [];
  plan.entries.forEach((entry, i) => {
    if (entry.kind !== "keep")
      visit(entry.blocks, `/entries/${i}/blocks`, references);
  });
  plan.stories?.forEach((story, i) =>
    visit(story.blocks ?? [], `/stories/${i}/blocks`, references),
  );
  return references
    .filter(({ target }) => !known.has(target))
    .slice(0, 16)
    .map(({ path }) => ({
      path,
      code: "cross-reference-target",
      message:
        "A cross-reference must name a bookmark the read returned (objects of kind bookmark, such as a heading's _Toc or _Ref bookmark) or one this plan creates.",
    }));
}
