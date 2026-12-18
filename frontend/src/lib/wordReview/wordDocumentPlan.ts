import { isDefaultTableStyle, wordHeadingStyle } from "./wordBuiltInStyles";
import { WORD_MORE_CHANGES_ARGUMENT } from "./wordHistoryNames";
import { wordPlanError } from "./wordPlanDiagnostics";
import { wordPlanMatchesObjectScope } from "./wordReadScope";
import { resolveWordSource, wordSourceDetails } from "./wordRichContent";
import { parseWordBlock, wordBlockChildEntries } from "./wordRichPlan";
import { parseWordSections, parseWordStoryChanges } from "./wordStories";
import { withoutStyleRedundantFormat } from "./wordStyleLook";
import { wordPlanMatchesCellScope } from "./wordTableCellScope";
import { WORD_FINGERPRINT_PREFIX } from "./wordXmlComparison";

import type {
  WordParagraphFormatting,
  WordRunFormatting,
} from "./wordBlockFormatting";
import type { WordListStyleRole } from "./wordBuiltInStyles";
import type { WordBodyReadHousekeeping } from "./wordHousekeeping";
import type { WordImageAsset, WordImageAssetIssue } from "./wordImageAssetData";
import type {
  WordCrossReference,
  WordFieldSpec,
  WordBookmarkSpec,
  WordContentControlSpec,
  WordNativeStructureEdit,
} from "./wordInlineStructures";
import type { WordImageSpec, WordDrawingSpec } from "./wordMediaContent";
import type { WordPlanDiagnostics } from "./wordPlanDiagnostics";
import type { WordReadScope } from "./wordReadScope";
import type {
  WordStoryChange,
  WordSectionPlan,
  WordStorySource,
  WordSectionSource,
} from "./wordStories";
import type { WordStyleLook } from "./wordStyleLook";
import type { WordTableBlock, WordTableContent } from "./wordTableContent";

export interface WordPlanRun extends WordRunFormatting {
  text: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  /** The run is a cross-reference field; its text stands in until Word works out the result. */
  field?: WordCrossReference;
}
interface WordBlockBase {
  id: string;
  text: string;
  runs?: WordPlanRun[];
  level?: number;
  styleRef?: string;
  list?: string;
  ordered?: boolean;
}
export type WordPlanBlock = WordBlockBase &
  (
    | {
        type: "paragraph" | "heading" | "list-item";
        format?: WordParagraphFormatting;
      }
    | WordTableBlock<WordPlanBlock>
    | { type: "image"; image: WordImageSpec }
    | { type: "drawing"; drawing: WordDrawingSpec }
    | { type: "field"; field: WordFieldSpec }
    | { type: "bookmark"; bookmark: WordBookmarkSpec<WordPlanBlock> }
    | {
        type: "content-control";
        control: WordContentControlSpec<WordPlanBlock>;
      }
    | {
        type: "native-edit";
        sourceRef: string;
        edits: WordNativeStructureEdit<WordPlanBlock>[];
      }
  );
export type WordPlanEntry =
  | { kind: "keep"; source: string[] }
  | { kind: "replace"; source: string[]; blocks: WordPlanBlock[] }
  | { kind: "insert"; contextRefs?: string[]; blocks: WordPlanBlock[] };
export interface WordDocumentPlan {
  version: 1;
  snapshot: string;
  readToken: string;
  scope: "body" | "document";
  entries: WordPlanEntry[];
  deleted: { source: string[]; reason: string }[];
  stories?: WordStoryChange[];
  sections?: WordSectionPlan[];
}
export interface WordSourceBlock {
  ref: string;
  text: string;
  type: "paragraph" | "heading" | "list-item" | "native";
  nativeKind?:
    | "table"
    | "image"
    | "field"
    | "content-control"
    | "anchored-content"
    | "section-break"
    | "rich-content";
  description?: string;
  sectionBoundary?: boolean;
  /** Host-only navigation mapping; block references are not paragraph ordinals. */
  paragraphOrdinal?: number;
  /** Host-only: the heading level a list item's paragraph or style gives it (w:outlineLvl + 1), which
   * its list-item type hides. */
  outlineLevel?: number;
  level?: number;
  styleRef?: string;
  protected: boolean;
  ordered?: boolean;
  list?: string;
  runs?: WordPlanRun[];
  format?: WordParagraphFormatting;
  content?: WordTableContent<WordPlanBlock>;
  objects?: Record<string, unknown>[];
  xml: string;
}
export interface WordAuthoringSnapshot {
  token: string;
  identity: string;
  ooxml: string;
  fingerprint: string;
  blocks: WordSourceBlock[];
  styles: {
    id: string;
    name: string;
    type?: string;
    /** The paragraph style a block without styleRef has. */
    default?: boolean;
    /** Body blocks use it, so reads show its look. */
    inUse?: boolean;
    look?: WordStyleLook;
    /** Host-only: a table style that formats its first row (w:tblStylePr firstRow). */
    firstRowLook?: true;
    /** Host-only: a role style (the default paragraph style, Title, Heading 1–3, List Bullet,
     * List Number, the default table style), whose look reads give before the body uses it. */
    role?: true;
    /** Host-only: the table style new tables take (w:defaultTableStyle in the settings, else the
     * table style marked default), never Normal Table. */
    defaultTable?: true;
    /** Host-only: new list items of this kind and level take this style (wordListRoleStyle). */
    listRole?: WordListStyleRole;
  }[];
  /** Blocks every read and plan; "too-large" here means the file itself exceeds the capture limit. */
  issue?:
    | "unsupported"
    | "too-large"
    | "tracking"
    | "unavailable"
    | "budget-unavailable"
    | "model-budget";
  /** Fixed diagnostic codes, never document text or XML. */
  issueDetails?: string[];
  /** Captured, but too large for a complete read: only scoped reads and scoped plans remain. */
  completeReadIssue?: "too-large";
  /** Word's Track Changes mode at capture; edits then go in as revisions or not at all. */
  trackingMode?: string;
  preservedStories?: string[];
  /** True only when all DOCX parts were read, including out-of-body stories. */
  fullDocument?: boolean;
  /** What WORD_HOUSEKEEPING normalized in a body read, for content-free diagnostics. */
  housekeeping?: WordBodyReadHousekeeping;
  documentUrl?: string;
  /** Word was still tagging languages when this was captured, so its own tags may follow. */
  proofingPending?: boolean;
  stories?: WordStorySource[];
  sections?: WordSectionSource[];
  assets?: WordImageAsset[];
  imageAssetIssues?: WordImageAssetIssue[];
  /** Fully delivered source references, owned by the read executor. */
  read: Set<string>;
  revoked: boolean;
  used: boolean;
  readToken?: string;
  /** Targeted reads never populate full-document coverage or its token. */
  readScopes?: Map<string, WordReadScope>;
  ownerMessageId?: string;
  /** Rebuilt from stored chat history: reviewable, never writable. */
  source?: "history";
}
export const MAX_PLAN_BYTES = 256 * 1024;
export const MAX_DOCUMENT_BLOCKS = 2000;
export const MAX_SOURCE_BYTES = 192 * 1024;

const object = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const keys = (v: Record<string, unknown>, allowed: string[]) =>
  Object.keys(v).every((key) => allowed.includes(key));
const id = (v: unknown): v is string =>
  typeof v === "string" && /^[a-zA-Z0-9_-]{1,100}$/.test(v);
const refs = (v: unknown): v is string[] =>
  Array.isArray(v) &&
  v.length > 0 &&
  v.length <= MAX_DOCUMENT_BLOCKS &&
  v.every(id);

/**
 * Gives each new block without an id one (ERMAIN-1194). Ids only let other
 * parts of a plan refer to a block, so an omitted id is a slip, not a question.
 * Positional and skipping every string the plan already holds, so each parse of
 * the same arguments assigns the same ids: review restore and apply re-parse
 * the stored arguments.
 */
function assignMissingBlockIds(plan: Record<string, unknown>) {
  const taken = new Set<string>();
  const collect = (v: unknown): void => {
    if (typeof v === "string") taken.add(v);
    else if (Array.isArray(v)) v.forEach(collect);
    else if (object(v)) Object.values(v).forEach(collect);
  };
  collect(plan);
  let sequence = 0;
  const nextId = () => {
    let candidate: string;
    do candidate = `new_block_${++sequence}`;
    while (taken.has(candidate));
    return candidate;
  };
  const visit = (blocks: unknown, depth: number): void => {
    if (!Array.isArray(blocks) || depth > 12) return;
    for (const block of blocks) {
      if (!object(block)) continue;
      if (block.id === undefined) block.id = nextId();
      if (Array.isArray(block.rows))
        for (const row of block.rows)
          if (object(row) && Array.isArray(row.cells))
            for (const cell of row.cells)
              if (object(cell)) visit(cell.blocks, depth + 1);
      if (object(block.bookmark)) visit(block.bookmark.children, depth + 1);
      if (object(block.control)) visit(block.control.children, depth + 1);
      if (Array.isArray(block.edits))
        for (const edit of block.edits)
          if (object(edit)) visit(edit.children, depth + 1);
    }
  };
  for (const entry of plan.entries as unknown[])
    if (object(entry)) visit(entry.blocks, 0);
  if (Array.isArray(plan.stories))
    for (const story of plan.stories) if (object(story)) visit(story.blocks, 0);
}
export function parseWordDocumentPlan(
  content: string,
  issues?: WordPlanDiagnostics,
): WordDocumentPlan | null {
  const fail = (path: string, code: string, message: string) =>
    wordPlanError(issues, path, code, message);
  if (new TextEncoder().encode(content).length > MAX_PLAN_BYTES)
    return fail("", "too-large", "Plan exceeds the host's maxPlanBytes limit.");
  try {
    const v: unknown = JSON.parse(content);
    // An omitted deleted array means no explicit deletions, never permission to drop uncovered blocks.
    if (object(v) && v.deleted === undefined) v.deleted = [];
    if (object(v)) delete v[WORD_MORE_CHANGES_ARGUMENT];
    if (
      !object(v) ||
      !keys(v, [
        "version",
        "snapshot",
        "readToken",
        "scope",
        "entries",
        "deleted",
        "stories",
        "sections",
      ]) ||
      v.version !== 1 ||
      !id(v.snapshot) ||
      !id(v.readToken) ||
      !["body", "document"].includes(String(v.scope)) ||
      !Array.isArray(v.entries) ||
      (v.entries.length === 0 &&
        (!Array.isArray(v.deleted) || v.deleted.length === 0)) ||
      v.entries.length > MAX_DOCUMENT_BLOCKS ||
      !Array.isArray(v.deleted) ||
      v.deleted.length > MAX_DOCUMENT_BLOCKS
    )
      return fail(
        "",
        "plan-envelope",
        "Expected version 1, snapshot, readToken, scope, entries and optional deleted/stories/sections. Unknown properties are not supported.",
      );
    assignMissingBlockIds(v);
    const comment = Array.isArray(v.stories)
      ? v.stories.findIndex(
          (story) => object(story) && story.type === "comment",
        )
      : -1;
    if (comment >= 0)
      return fail(
        `/stories/${comment}/type`,
        "comment-story-route",
        "Comments are changed with the comment actions, not in document plans. Remove this story. Deleting all the text a comment is attached to deletes its thread, which the user must confirm; keep that text to keep the thread.",
      );
    if (
      v.scope === "body" &&
      (v.stories !== undefined || v.sections !== undefined)
    )
      return fail(
        "/scope",
        "document-scope",
        "Stories and sections require scope=document and a full-document capture.",
      );
    if (v.stories !== undefined) {
      const stories = parseWordStoryChanges(
        v.stories,
        (block, path) => parseWordBlock(block, 0, issues, path),
        fail,
      );
      if (!stories) return null;
      v.stories = stories;
    }
    if (v.sections !== undefined) {
      const sections = parseWordSections(v.sections, fail);
      if (!sections) return null;
      v.sections = sections;
    }
    for (const [index, e] of v.entries.entries()) {
      const path = `/entries/${index}`;
      if (!object(e))
        return fail(
          path,
          "entry-shape",
          "Expected a keep, replace or insert object.",
        );
      if (e.kind === "keep") {
        if (!keys(e, ["kind", "source"]) || !refs(e.source))
          return fail(
            path,
            "keep-shape",
            "Keep requires a nonempty source array and no other properties.",
          );
      } else if (e.kind === "replace" || e.kind === "insert") {
        if (
          !keys(
            e,
            e.kind === "replace"
              ? ["kind", "source", "blocks"]
              : ["kind", "contextRefs", "blocks"],
          ) ||
          !Array.isArray(e.blocks) ||
          e.blocks.length === 0 ||
          e.blocks.length > MAX_DOCUMENT_BLOCKS
        )
          return fail(
            path,
            "entry-shape",
            "Replace requires source and blocks; insert requires blocks and optional contextRefs. Blocks must be nonempty.",
          );
        if (
          e.kind === "replace"
            ? !refs(e.source)
            : e.contextRefs !== undefined && !refs(e.contextRefs)
        )
          return fail(
            `${path}/${e.kind === "replace" ? "source" : "contextRefs"}`,
            "source-shape",
            "Expected a nonempty array of captured source references.",
          );
        const blocks = e.blocks.map((b, i) =>
          parseWordBlock(b, 0, issues, `${path}/blocks/${i}`),
        );
        if (blocks.some((b) => b === null)) return null;
        e.blocks = blocks;
      } else
        return fail(
          `${path}/kind`,
          "entry-kind",
          "Supported entry kinds: keep, replace, insert.",
        );
    }
    if (
      !v.deleted.every(
        (d) =>
          object(d) &&
          keys(d, ["source", "reason"]) &&
          refs(d.source) &&
          typeof d.reason === "string" &&
          d.reason.trim().length > 0 &&
          d.reason.length < 2000,
      )
    )
      return fail(
        "/deleted",
        "deletion-shape",
        "Each deletion requires nonempty source references and a nonempty reason shorter than 2000 characters.",
      );
    return v as unknown as WordDocumentPlan;
  } catch {
    return fail("", "invalid-json", "Expected one complete JSON plan object.");
  }
}

export type WordPlanIssue =
  | "no-capture"
  | "expired"
  | "unsupported"
  | "too-large"
  | "tracking"
  | "unavailable"
  | "model-budget"
  | "budget-unavailable"
  | "incomplete"
  | "protected-content"
  | "section-order"
  | "invalid";
/**
 * Drops heading and table styleRefs that only restate the style the host applies
 * anyway, and moves a real table style from a table's styleRef into
 * format.styleRef, where Word applies it. Pure and deterministic: review restore
 * and apply re-derive the same plan from the stored, unnormalized tool arguments.
 */
export function normalizeWordDocumentPlan(
  plan: WordDocumentPlan,
  snapshot?: WordAuthoringSnapshot,
): WordDocumentPlan {
  if (!snapshot) return plan;
  const paragraphStyles = snapshot.styles.filter(
    (style) => style.type === "paragraph",
  );
  const redundant = (block: WordPlanBlock): boolean => {
    const styleRef = block.styleRef;
    if (!styleRef) return false;
    if (block.type === "heading" && block.level !== undefined) {
      const level = block.level;
      // Mirrors ensureHeading: the heading style, or Heading{level} when none exists.
      const builtIn = wordHeadingStyle(paragraphStyles, level);
      return builtIn
        ? builtIn.id === styleRef
        : styleRef.toLowerCase() === `heading${level}`;
    }
    if (block.type === "table") {
      const style = snapshot.styles.find((s) => s.id === styleRef);
      return style
        ? style.type === "table" && isDefaultTableStyle(style.id, style.name)
        : styleRef.toLowerCase() === "tablenormal";
    }
    return false;
  };
  const misplacedTableStyle = (block: WordPlanBlock): string | undefined => {
    if (block.type !== "table" || !block.styleRef || block.format?.styleRef)
      return undefined;
    const style = snapshot.styles.find((s) => s.id === block.styleRef);
    return style?.type === "table" ? style.id : undefined;
  };
  const normalized = JSON.parse(JSON.stringify(plan)) as WordDocumentPlan;
  // A new table that names no style takes the document's default table style, as one inserted in
  // Word does; without one it stays Word's plain table.
  const defaultTable = snapshot.styles.find(
    (s) => s.type === "table" && s.defaultTable,
  )?.id;
  const visit = (blocks: WordPlanBlock[]) => {
    for (const block of blocks) {
      const tableStyle = misplacedTableStyle(block);
      if (redundant(block)) delete block.styleRef;
      else if (tableStyle && block.type === "table") {
        delete block.styleRef;
        block.format = { ...block.format, styleRef: tableStyle };
      }
      if (
        defaultTable &&
        block.type === "table" &&
        !block.sourceRef &&
        !block.styleRef &&
        !block.format?.styleRef
      )
        block.format = { ...block.format, styleRef: defaultTable };
      visit(wordBlockChildEntries(block, "").map((child) => child.block));
    }
  };
  const looks = new Map(
    snapshot.styles.flatMap((s) => (s.look ? [[s.id, s.look] as const] : [])),
  );
  const defaultStyle = snapshot.styles.find((s) => s.default)?.id;
  /** The look of the style a typed block compiles to; table cells also take table-style formatting. */
  const lookOf = (block: WordPlanBlock) => {
    if (block.type === "heading") {
      const level = block.level;
      if (block.styleRef || level === undefined) return undefined;
      const style = wordHeadingStyle(paragraphStyles, level);
      return style && looks.get(style.id);
    }
    if (block.type === "paragraph") {
      const id = block.styleRef ?? defaultStyle;
      return id ? looks.get(id) : undefined;
    }
    if (block.type === "list-item")
      return block.styleRef ? looks.get(block.styleRef) : undefined;
    return undefined;
  };
  const stripRedundantFormat = (blocks: WordPlanBlock[]) => {
    for (const block of blocks) {
      if (
        !["paragraph", "heading", "list-item"].includes(block.type) ||
        !("format" in block) ||
        !block.format
      )
        continue;
      const look = lookOf(block);
      if (!look) continue;
      const format = withoutStyleRedundantFormat(block.format, look);
      if (format) block.format = format;
      else delete block.format;
    }
  };
  for (const entry of normalized.entries)
    if (entry.kind !== "keep") {
      visit(entry.blocks);
      stripRedundantFormat(entry.blocks);
    }
  for (const story of normalized.stories ?? []) visit(story.blocks ?? []);
  return normalized;
}

export function validateWordDocumentPlan(
  plan: WordDocumentPlan,
  snapshot?: WordAuthoringSnapshot,
  issues?: WordPlanDiagnostics,
): WordPlanIssue | null {
  const fail = (
    issue: WordPlanIssue,
    path: string,
    code: string,
    message: string,
  ) => {
    wordPlanError(issues, path, code, message);
    return issue;
  };
  const reject = (path: string, code: string, message: string) => {
    wordPlanError(issues, path, code, message);
    return false;
  };
  if (!snapshot)
    return fail(
      "no-capture",
      "/snapshot",
      "no-capture",
      "No active capture; a new request with the document included is required.",
    );
  if (
    snapshot.fingerprint &&
    !snapshot.fingerprint.startsWith(WORD_FINGERPRINT_PREFIX)
  )
    return fail(
      "expired",
      "/snapshot",
      "expired",
      "The capture format has expired; a new document request is required.",
    );
  if (snapshot.revoked || snapshot.used || plan.snapshot !== snapshot.token)
    return fail(
      "expired",
      "/snapshot",
      "expired",
      "The snapshot token is mismatched, revoked or already used. Use the current request's active snapshot.",
    );
  if (snapshot.issue)
    return fail(
      snapshot.issue,
      "/snapshot",
      snapshot.issue,
      "The capture is unavailable; consult the read-tool result for its availability reason.",
    );
  if (plan.scope === "document" && !snapshot.fullDocument)
    return fail(
      "unavailable",
      "/scope",
      "document-scope",
      "scope=document requires a full-document capture.",
    );
  if (
    plan.scope === "body" &&
    (plan.stories !== undefined || plan.sections !== undefined)
  )
    return fail(
      "invalid",
      "/scope",
      "document-scope",
      "Stories and sections require scope=document.",
    );
  const completeRead =
    !snapshot.completeReadIssue &&
    !!snapshot.readToken &&
    plan.readToken === snapshot.readToken &&
    wordSourceReadRefs(snapshot).every((ref) => snapshot.read.has(ref));
  if (
    !completeRead &&
    !wordPlanMatchesCellScope(plan, snapshot) &&
    !wordPlanMatchesObjectScope(plan, snapshot)
  )
    return snapshot.completeReadIssue
      ? fail(
          snapshot.completeReadIssue,
          "/readToken",
          snapshot.completeReadIssue,
          "This document is too large for a complete read, so whole-document plans are unavailable. Submit scoped_edit or table_cell changes with a scoped readToken.",
        )
      : fail(
          "incomplete",
          "/readToken",
          "incomplete-read",
          "A complete read is required unless the entire plan matches an explicitly authorized scoped edit.",
        );

  const sources = new Map(snapshot.blocks.map((b) => [b.ref, b]));
  const consumed = new Map<string, string>();
  const keptRefs = new Set(
    plan.entries.flatMap((entry) =>
      entry.kind === "keep" ? entry.source : [],
    ),
  );
  // Story content shares the ID namespace, but annotation targets must resolve to a body block.
  const outputIds = new Set(keptRefs);
  /** A note offset counts in this text; undefined where a new block's text is not what Word shows. */
  const bodyAnchors = new Map<string, { view?: string }>();
  const bodyOrder = new Map<string, number>();
  const lists = new Map<string, boolean>();
  let outputCount = 0;
  let bodyPosition = 0;
  const detailsCache = new Map<string, ReturnType<typeof wordSourceDetails>>();
  const sourceDetails = (ref: string) => {
    const source = resolveWordSource(snapshot, ref);
    if (
      !source ||
      (!snapshot.fullDocument && source.part !== "/word/document.xml")
    )
      return undefined;
    if (!detailsCache.has(ref))
      detailsCache.set(ref, wordSourceDetails(source.xml, ref));
    return { ...source, ...detailsCache.get(ref)! };
  };
  const consume = (refs: string[], path: string) =>
    refs.every((ref, index) => {
      if (!sources.has(ref))
        return reject(
          `${path}/${index}`,
          "source-ownership",
          "Unknown body source reference. Use a ref returned by the completed read.",
        );
      const previous = consumed.get(ref);
      if (previous)
        return reject(
          `${path}/${index}`,
          "source-ownership",
          `Body source ${ref} is already consumed at ${previous}; each source can be consumed only once.`,
        );
      consumed.set(ref, `${path}/${index}`);
      return true;
    });
  const mediaSource = (
    spec: WordImageSpec | WordDrawingSpec,
    kind: "image" | "drawing",
  ) => {
    if (spec.sourceRef) {
      const source = sourceDetails(spec.sourceRef);
      if (!source || (source.kind !== undefined && source.kind !== kind))
        return false;
      const objects =
        source.objects?.filter((object) => object.kind === kind) ?? [];
      if (!objects[source.index ?? spec.sourceIndex ?? 0]) return false;
    }
    if (
      "assetRef" in spec &&
      spec.assetRef &&
      !snapshot.assets?.some((asset) => asset.ref === spec.assetRef)
    )
      return false;
    return true;
  };
  const validBlocks = (
    blocks: WordPlanBlock[],
    body: boolean,
    path: string,
  ): boolean => {
    const pending = blocks.map((block, i) => ({ block, path: `${path}/${i}` }));
    while (pending.length) {
      const { block, path: blockPath } = pending.shift()!;
      outputCount++;
      if (outputIds.has(block.id))
        return reject(
          `${blockPath}/id`,
          "duplicate-id",
          "Output IDs must be globally unique, including nested blocks, story blocks and kept source references.",
        );
      outputIds.add(block.id);
      if (body)
        bodyAnchors.set(block.id, {
          view: ["paragraph", "heading", "list-item"].includes(block.type)
            ? block.text
            : undefined,
        });
      if (block.type === "heading" && block.styleRef)
        return reject(
          `${blockPath}/styleRef`,
          "heading-style",
          "Headings take no styleRef; the host applies the built-in heading style for the level. Remove styleRef.",
        );
      if (block.type === "table" && block.styleRef)
        return reject(
          `${blockPath}/styleRef`,
          "table-style-placement",
          "Tables take no styleRef; put a table style ID from the read tool in format.styleRef, or omit it for the default table style.",
        );
      if (
        block.styleRef &&
        !snapshot.styles.some(
          (style) =>
            style.id === block.styleRef &&
            (!style.type || style.type === "paragraph"),
        )
      )
        return reject(
          `${blockPath}/styleRef`,
          "paragraph-style",
          "styleRef must be a paragraph style ID returned by the read tool.",
        );
      if (
        block.type === "table" &&
        block.format?.styleRef &&
        !snapshot.styles.some(
          (style) =>
            style.id === block.format?.styleRef && style.type === "table",
        )
      )
        return reject(
          `${blockPath}/format/styleRef`,
          "table-style",
          "Table styleRef must be a table style ID returned by the read tool.",
        );
      if ("sourceRef" in block && block.sourceRef) {
        const source = sourceDetails(block.sourceRef);
        if (
          !source ||
          (block.type === "table" &&
            source.kind !== undefined &&
            source.kind !== "table")
        )
          return reject(
            `${blockPath}/sourceRef`,
            "source-reference",
            "sourceRef must resolve to a captured source of the correct object type.",
          );
        if (
          block.type === "table" &&
          !source.objects?.filter((object) => object.kind === "table")[
            source.index ?? 0
          ]
        )
          return reject(
            `${blockPath}/sourceRef`,
            "table-source",
            "sourceRef must identify a captured table.",
          );
        if (block.type === "table") {
          // A kept source cell with a span above 1 must restate it: the compile reads a missing span as
          // 1, which splits the cell, and on a jagged grid that re-grids the table without any error.
          const object = source.objects?.filter((o) => o.kind === "table")[
            source.index ?? 0
          ] as { table?: WordTableContent<unknown> } | undefined;
          const original = object?.table ?? source.content;
          for (const [r, row] of block.rows.entries()) {
            const sourceRow =
              row.sourceIndex === undefined
                ? undefined
                : original?.rows.find((o) => o.sourceIndex === row.sourceIndex);
            for (const [c, cell] of row.cells.entries()) {
              const kept =
                sourceRow && cell.sourceIndex !== undefined
                  ? sourceRow.cells.find(
                      (o) => o.sourceIndex === cell.sourceIndex,
                    )
                  : undefined;
              if (
                kept &&
                ((cell.colSpan === undefined && (kept.colSpan ?? 1) !== 1) ||
                  (cell.rowSpan === undefined && (kept.rowSpan ?? 1) !== 1))
              )
                return reject(
                  `${blockPath}/rows/${r}/cells/${c}`,
                  "table-span-omitted",
                  `This source cell has colSpan ${kept.colSpan ?? 1} and rowSpan ${kept.rowSpan ?? 1}. Restate them to keep it as it is, or set 1 to split it.`,
                );
            }
          }
        }
      }
      if (block.type === "image" && !mediaSource(block.image, "image"))
        return reject(
          `${blockPath}/image`,
          "image-reference",
          "Image sourceRef and assetRef must resolve to captured image objects and attachments.",
        );
      if (block.type === "drawing" && !mediaSource(block.drawing, "drawing"))
        return reject(
          `${blockPath}/drawing`,
          "drawing-reference",
          "Drawing sourceRef must resolve to a captured drawing.",
        );
      if (block.type === "native-edit") {
        const source = sourceDetails(block.sourceRef);
        // Native selectors are relative to the whole source block or story, not an individual object reference.
        if (!source || source.kind !== undefined)
          return reject(
            `${blockPath}/sourceRef`,
            "native-source",
            "Native edits require a complete source block or story reference, not an object reference.",
          );
        const objects = source.objects ?? [];
        const targets = new Set<string>();
        for (const [editIndex, edit] of block.edits.entries()) {
          const key = edit.kind + ":" + edit.target;
          if (
            targets.has(key) ||
            !objects.some(
              (object) =>
                object.kind === edit.kind && object.target === edit.target,
            )
          )
            return reject(
              `${blockPath}/edits/${editIndex}/target`,
              "native-target",
              "Each native target must exist with the given kind in this source and may be edited only once.",
            );
          targets.add(key);
          if (
            edit.kind === "image" &&
            edit.image &&
            !mediaSource(edit.image, "image")
          )
            return reject(
              `${blockPath}/edits/${editIndex}/image`,
              "image-reference",
              "Replacement images must use captured object or attachment references.",
            );
          if (
            edit.kind === "drawing" &&
            edit.drawing &&
            !mediaSource(edit.drawing, "drawing")
          )
            return reject(
              `${blockPath}/edits/${editIndex}/drawing`,
              "drawing-reference",
              "Replacement drawings must use captured drawing references.",
            );
        }
      }
      if (block.type === "list-item" && block.list) {
        // One Word list gives each of its levels its own marker type.
        const levelKey = `${block.list}:${block.level ?? 0}`;
        if (block.list.startsWith("existing-")) {
          const source = snapshot.blocks.find(
            (source) =>
              source.type === "list-item" &&
              source.list === block.list &&
              (source.level ?? 0) === (block.level ?? 0),
          );
          if (!source || source.ordered !== block.ordered)
            return reject(
              `${blockPath}/list`,
              "list-reference",
              "Continue a captured list using its returned list name, level and ordered value; use a new group name to create a separate list.",
            );
        } else if (
          lists.has(levelKey) &&
          // A missing ordered value is a bulleted item, as the compiler reads it.
          lists.get(levelKey) !== !!block.ordered
        )
          return reject(
            `${blockPath}/ordered`,
            "list-consistency",
            "All items on one level of a list group must use the same ordered value.",
          );
        lists.set(levelKey, !!block.ordered);
      }
      pending.push(...wordBlockChildEntries(block, blockPath));
    }
    return true;
  };

  for (const [index, entry] of plan.entries.entries()) {
    const path = `/entries/${index}`;
    if (entry.kind !== "insert" && !consume(entry.source, `${path}/source`))
      return "invalid";
    if (
      entry.kind === "insert" &&
      entry.contextRefs?.some((ref) => !sources.has(ref))
    )
      return fail(
        "invalid",
        `${path}/contextRefs`,
        "context-reference",
        "contextRefs must identify captured body sources.",
      );
    if (entry.kind === "keep") {
      outputCount += entry.source.length;
      for (const ref of entry.source) {
        bodyAnchors.set(ref, { view: sources.get(ref)!.text });
        bodyOrder.set(ref, bodyPosition++);
      }
    } else {
      if (!validBlocks(entry.blocks, true, `${path}/blocks`)) return "invalid";
      for (const block of entry.blocks) bodyOrder.set(block.id, bodyPosition++);
    }
  }
  const storyIds = new Set<string>();
  const availableStories = new Map(
    (snapshot.stories ?? []).map((story) => [story.id, story.type]),
  );
  for (const [index, story] of (plan.stories ?? []).entries()) {
    const path = `/stories/${index}`;
    if (storyIds.has(story.id))
      return fail(
        "invalid",
        `${path}/id`,
        "duplicate-story",
        "A story may be changed only once per plan.",
      );
    storyIds.add(story.id);
    const existing = snapshot.stories?.find((source) => source.id === story.id);
    if (
      (existing && existing.type !== story.type) ||
      (!existing && story.kind === "delete")
    )
      return fail(
        "invalid",
        path,
        "story-source",
        "An existing story must keep its type; delete requires an existing story ID.",
      );
    if (
      !existing &&
      story.kind === "upsert" &&
      !["header", "footer"].includes(story.type) &&
      !story.anchor
    )
      return fail(
        "invalid",
        `${path}/anchor`,
        "story-anchor",
        "New notes require an anchor in the output body.",
      );
    if (story.anchor) {
      const target = bodyAnchors.get(story.anchor.block);
      if (!target)
        return fail(
          "invalid",
          `${path}/anchor/block`,
          "anchor-reference",
          `Anchor block ${JSON.stringify(story.anchor.block.slice(0, 100))} is neither the id of a body block in this plan nor a kept body source. Give the anchored block an id and use that id here.`,
        );
      const { start, end } = story.anchor;
      const offset = start ?? end;
      if (
        offset !== undefined &&
        (target.view === undefined ||
          !Number.isInteger(offset) ||
          offset < 0 ||
          offset > target.view.length ||
          (start !== undefined && end !== undefined && end !== start))
      )
        return fail(
          "invalid",
          `${path}/anchor`,
          "anchor-range",
          target.view === undefined
            ? "A note offset needs a paragraph, heading or list item, or a kept block; omit start to place the note at the end of this block."
            : "start is a UTF-16 position in the anchor block's text as the read returned it: paragraphs joined by a newline, table cells by a tab, hidden text left out. A note is a point: end, if given, equals start.",
        );
    }
    if (!validBlocks(story.blocks ?? [], false, `${path}/blocks`))
      return "invalid";
    if (story.kind === "delete") availableStories.delete(story.id);
    else availableStories.set(story.id, story.type);
  }
  if (outputCount > MAX_DOCUMENT_BLOCKS)
    return fail(
      "too-large",
      "/entries",
      "block-limit",
      "Output including nested and story blocks exceeds maxOutputBlocks.",
    );
  for (const [index, deletion] of plan.deleted.entries())
    if (!consume(deletion.source, `/deleted/${index}/source`)) return "invalid";
  if (consumed.size !== sources.size) {
    const missing = [...sources.keys()].filter((ref) => !consumed.has(ref));
    return fail(
      "invalid",
      "/entries",
      "source-coverage",
      `Unaccounted body sources: ${missing.slice(0, 32).join(", ")}${missing.length > 32 ? ` (${missing.length} total; first 32 shown)` : ""}. Each requires keep, replace or deleted; omission never deletes content.`,
    );
  }

  if (plan.sections) {
    if (
      !parseWordSections(plan.sections, (path, code, message) => {
        reject(path, code, message);
        return null;
      })
    )
      return "invalid";
    let previous = -1;
    const oddEven = new Set<boolean>();
    for (const [index, section] of plan.sections.entries()) {
      const path = `/sections/${index}`;
      if (
        section.source &&
        !snapshot.sections?.some((source) => source.id === section.source)
      )
        return fail(
          "invalid",
          `${path}/source`,
          "section-source",
          "Section source must match a captured section ID.",
        );
      if (section.after) {
        const position = bodyOrder.get(section.after);
        if (position === undefined)
          return fail(
            "section-order",
            `${path}/after`,
            "section-order",
            `Section boundary ${JSON.stringify(section.after.slice(0, 100))} is neither the id of a top-level body block in this plan nor a kept body source. Give that block an id and use that id here.`,
          );
        if (position <= previous)
          return fail(
            "section-order",
            `${path}/after`,
            "section-order",
            "Section boundaries must reference top-level output blocks in strictly increasing output order.",
          );
        previous = position;
      }
      if (section.layout?.differentOddEvenPages !== undefined)
        oddEven.add(section.layout.differentOddEvenPages);
      for (const [kind, mapping] of [
        ["header", section.headers],
        ["footer", section.footers],
      ] as const)
        for (const ref of Object.values(mapping ?? {}))
          if (ref !== null && availableStories.get(ref) !== kind)
            return fail(
              "invalid",
              path,
              "section-story",
              "Header/footer references must resolve to existing or upserted stories of the matching type.",
            );
    }
    if (oddEven.size > 1)
      return fail(
        "invalid",
        "/sections",
        "section-layout",
        "differentOddEvenPages is document-wide and must agree across sections.",
      );
  } else {
    const sections = snapshot.blocks
      .filter((block) => block.sectionBoundary)
      .map((block) => block.ref);
    const outputSections = plan.entries.flatMap((entry) =>
      entry.kind === "keep"
        ? entry.source.filter((ref) => sources.get(ref)?.sectionBoundary)
        : [],
    );
    const missing = sections.find((ref, i) => outputSections[i] !== ref);
    if (missing) {
      const section = snapshot.sections?.find((s) => s.afterBlock === missing);
      return fail(
        "section-order",
        consumed.get(missing) ?? "/entries",
        "section-order",
        `Block ${missing} ends ${section ? `section ${section.id}` : "a section"}. Without an explicit sections list, all existing section boundaries must be kept in their original order.`,
      );
    }
  }
  return null;
}

/** Body and story/layout source data share the same complete-read requirement. */
export function wordSourceReadRefs(snapshot: WordAuthoringSnapshot): string[] {
  return [
    ...snapshot.blocks.map((b) => b.ref),
    ...(snapshot.fullDocument
      ? (snapshot.stories ?? []).map((s) => `story_${s.id}`)
      : []),
    ...(snapshot.fullDocument && snapshot.sections?.length
      ? ["document_sections"]
      : []),
  ];
}

export interface WordPlanOutputItem {
  key: string;
  block: WordPlanBlock | WordSourceBlock;
  source: string[];
  kind: WordPlanEntry["kind"];
}

export function wordPlanOutput(
  plan: WordDocumentPlan,
  snapshot: WordAuthoringSnapshot,
): WordPlanOutputItem[] {
  const sources = new Map(snapshot.blocks.map((b) => [b.ref, b]));
  const output = plan.entries.flatMap<WordPlanOutputItem>((e) =>
    e.kind === "keep"
      ? e.source.flatMap((ref) => {
          const b = sources.get(ref);
          return b
            ? [{ key: `source:${ref}`, block: b, source: [ref], kind: e.kind }]
            : [];
        })
      : e.blocks.map((b) => ({
          key: `output:${b.id}`,
          block: b,
          source: e.kind === "replace" ? e.source : (e.contextRefs ?? []),
          kind: e.kind,
        })),
  );
  // Word requires a final paragraph even when the requested document is empty.
  return output.length
    ? output
    : [
        {
          key: "empty-document",
          block: { id: "empty-document", type: "paragraph", text: "" },
          source: [],
          kind: "insert",
        },
      ];
}
