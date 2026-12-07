import { plural, t } from "@lingui/core/macro";

import {
  onceByCallId,
  WORD_APPLY_BUSY_WAIT_MS,
  wordApplyAnswer,
  wordReplayedApply,
} from "./wordApplyCall";
import {
  markWordApplyDone,
  markWordApplyWriting,
} from "./wordApplyCallMarkers";
import { wordApplyPolicy } from "./wordApplyPolicy";
import { wordChangeTitle } from "./wordApprovalPreview";
import { wordDocumentReadSession } from "./wordDocumentReadTool";
import { wordHostPlatform } from "./wordHostPlatform";
import { wordParagraphId } from "./wordParagraphIds";
import { beginWithin } from "./wordPlanApply";
import { wordRevisionAuthor } from "./wordRevisionViews";
import { wordWriteBridge } from "./wordWriteBridge";
import { wordWriteHost } from "./wordWriteHost";

import type { WordApplyCallResult } from "./wordApplyCall";
import type { WordApprovalPreview } from "./wordApprovalPreview";
import type { WordDocumentReadSession } from "./wordDocumentReadTool";
import type { WordWriteBridge } from "./wordWriteBridge";
import type {
  ClientToolCallContext,
  ClientToolExecutionResult,
  ClientToolExecutor,
} from "@erato/frontend/library";

export const WORD_READ_REVISIONS_TOOL = "read_revisions";
export const WORD_SUBMIT_REVISION_CHANGES_TOOL = "submit_revision_changes";
export const WORD_APPLY_REVISION_CHANGES_TOOL = "apply_revision_changes";
/** The approval the server asks for before it accepts or rejects tracked changes. */
export const WORD_REVIEW_REVISIONS_ACTION = "word.review_revisions";

/** A read lists at most this many; a proposal names at most this many by id or range. */
export const MAX_LISTED_REVISIONS = 200;
export const MAX_PROPOSED_REVISIONS = 100;
const MAX_TEXT = 200;

/** A pending tracked change as the body lists it; identity is what a later read matches it by. */
export interface WordRevision {
  id: string;
  type: string;
  author: string;
  date: string;
  text: string;
  /** Body paragraph number, from 1, where the change starts; 0 when Word did not say. */
  para: number;
  /** Its place, from 0, among the listed changes with the same author, date and text. */
  ordinal: number;
  /** How many listed changes share its author, date and text. */
  peers: number;
}

export interface WordRevisionDraft {
  draftId: string;
  identity: string;
  action: "accept" | "reject";
  /** Every pending change, as `total` counted at the read; otherwise the listed ones. */
  all: boolean;
  total: number;
  revisions: WordRevision[];
  /** Pending changes in notes, headers and footers, which neither a read nor "all" covers. */
  outsideBody?: number;
}

interface RevisionRead {
  token: string;
  messageId: string;
  identity: string;
  total: number;
  revisions: WordRevision[];
  /** Every body paragraph had an ID, so the changes carry paragraph numbers. */
  numbered: boolean;
  outsideBody?: number;
  /** A decision of the same answer changed the list since. */
  spent?: boolean;
}

/** Pane memory only: a reload loses reads and drafts, and their proposals answer unavailable. */
const reads = new Map<string, RevisionRead>();
const drafts = new Map<string, WordRevisionDraft>();

export function forgetWordRevisionState(): void {
  reads.clear();
  drafts.clear();
}

/** Accepting or rejecting writes no content and checks itself by listing again, so paragraph IDs,
 * the in-place latch and Compatibility mode do not gate it; only naming by paragraph needs IDs. Word
 * for the web and on iPad stays off until its Undo is probed. */
export const wordRevisionsSupported = (): boolean => {
  const platform = wordHostPlatform();
  return (
    (platform === "PC" || platform === "Mac") &&
    !!globalThis.Office?.context?.requirements?.isSetSupported?.(
      "WordApi",
      "1.6",
    ) &&
    wordApplyPolicy().inPlace
  );
};

const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const TRACKED_CONTAINERS = new Set(["ins", "del", "moveFrom", "moveTo"]);

/**
 * office-js #7085: Word for Mac stops responding for good in getTrackedChanges when a field's end
 * sits inside a tracked change that its begin is outside of; a JS timeout cannot help, as Word's own
 * thread hangs. Whether `ooxml` holds such a field, or cannot be read to tell.
 */
export function wordTrackedFieldHangs(ooxml: string): boolean {
  const doc = new DOMParser().parseFromString(ooxml, "application/xml");
  if (doc.getElementsByTagName("parsererror").length) return true;
  const containers = (mark: Element) => {
    const found: Element[] = [];
    for (let e = mark.parentElement; e; e = e.parentElement)
      if (e.namespaceURI === W && TRACKED_CONTAINERS.has(e.localName))
        found.push(e);
    return found;
  };
  const open: Element[][] = [];
  for (const mark of Array.from(doc.getElementsByTagNameNS(W, "fldChar"))) {
    const type = mark.getAttributeNS(W, "fldCharType");
    if (type === "begin") open.push(containers(mark));
    else if (type === "end") {
      const begin = open.pop() ?? [];
      if (containers(mark).some((c) => !begin.includes(c))) return true;
    }
  }
  return false;
}

/** On Word for Mac, whether listing the tracked changes of any of `stories` would hang Word. */
async function macListingHangs(
  context: Word.RequestContext,
  stories: readonly Word.Body[],
): Promise<boolean> {
  if (wordHostPlatform() !== "Mac" || !stories.length) return false;
  const xml = stories.map((story) => story.getOoxml());
  await context.sync();
  return xml.some((result) => wordTrackedFieldHangs(result.value));
}

class WordRevisionListingHangs extends Error {}

const object = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const revisionKey = (r: Pick<WordRevision, "author" | "date" | "text">) =>
  JSON.stringify([r.author, r.date, r.text]);

/** While a move is listed Word reads every type as Unknown, and real types once it is decided. */
const sameType = (a: string, b: string) =>
  a === b || a === "Unknown" || b === "Unknown";

const sameChange = (a: WordRevision, b: WordRevision) =>
  revisionKey(a) === revisionKey(b) && sameType(a.type, b.type);

interface RevisionListing {
  changes: Word.TrackedChange[];
  revisions: WordRevision[];
  numbered: boolean;
}

/** The body's pending tracked changes in document order. `type` throws on a move in Word, so it is
 * loaded on its own and reads "Unknown" when Word refuses it. A first listing checks the Mac hang
 * first; a decision cannot bring that field shape about, so listings after one do not. */
async function listWordRevisions(
  context: Word.RequestContext,
  numbering = true,
  first = true,
): Promise<RevisionListing> {
  if (first && (await macListingHangs(context, [context.document.body])))
    throw new WordRevisionListingHangs();
  const changes = context.document.body.getTrackedChanges();
  changes.load("items/author,items/date,items/text");
  await context.sync();
  let types: string[];
  try {
    changes.load("items/type");
    await context.sync();
    types = changes.items.map((change) => String(change.type));
  } catch {
    types = changes.items.map(() => "Unknown");
  }
  let numbers: number[] = changes.items.map(() => 0);
  let numbered = numbering && !changes.items.length;
  if (numbering && changes.items.length) {
    const paragraphs = context.document.body.paragraphs;
    paragraphs.load("items/uniqueLocalId");
    const starts = changes.items.map((change) => {
      const first = change.getRange("Start").paragraphs.getFirstOrNullObject();
      first.load("uniqueLocalId");
      return first;
    });
    try {
      await context.sync();
      const ids = paragraphs.items.map((p) => wordParagraphId(p.uniqueLocalId));
      if (ids.every(Boolean)) {
        const index = new Map(ids.map((id, i) => [id, i + 1]));
        numbers = starts.map((p) =>
          p.isNullObject
            ? 0
            : (index.get(wordParagraphId(p.uniqueLocalId)) ?? 0),
        );
        numbered = true;
      }
    } catch {
      // Paragraph numbers only help the model name a range; the list stands without them.
    }
  }
  const listed = changes.items.map((change, i) => ({
    id: `rev-${i + 1}`,
    type: types[i],
    author: wordRevisionAuthor(change.author ?? ""),
    date: String(change.date ?? ""),
    text: change.text ?? "",
    para: numbers[i],
  }));
  const keys = listed.map(revisionKey);
  return {
    changes: changes.items,
    numbered,
    revisions: listed.map((revision, i) => ({
      ...revision,
      ordinal: keys.slice(0, i).filter((key) => key === keys[i]).length,
      peers: keys.filter((key) => key === keys[i]).length,
    })),
  };
}

const HEADER_FOOTER_TYPES = ["Primary", "FirstPage", "EvenPages"] as const;

/**
 * Pending changes in footnotes, endnotes, headers and footers, which Body.getTrackedChanges leaves
 * out. A header linked to the previous section lists its changes again, so header and footer changes
 * count once per author, date and text. Undefined when Word did not say.
 */
async function countOutsideBody(
  context: Word.RequestContext,
): Promise<number | undefined> {
  try {
    const body = context.document.body;
    const notes = [body.footnotes, body.endnotes];
    notes.forEach((list) => list.load("items"));
    const sections = context.document.sections;
    sections.load("items");
    await context.sync();
    const noteBodies = notes.flatMap((list) =>
      list.items.map((note) => note.body),
    );
    const pageBodies = sections.items.flatMap((section) =>
      HEADER_FOOTER_TYPES.flatMap((type) => [
        section.getHeader(type),
        section.getFooter(type),
      ]),
    );
    if (await macListingHangs(context, [...noteBodies, ...pageBodies]))
      return undefined;
    const noteChanges = noteBodies.map((body) => body.getTrackedChanges());
    const pageChanges = pageBodies.map((body) => body.getTrackedChanges());
    [...noteChanges, ...pageChanges].forEach((list) =>
      list.load("items/author,items/date,items/text"),
    );
    await context.sync();
    const pages = new Set(
      pageChanges.flatMap((list) =>
        list.items.map((change) =>
          revisionKey({
            author: change.author ?? "",
            date: String(change.date ?? ""),
            text: change.text ?? "",
          }),
        ),
      ),
    );
    return (
      noteChanges.reduce((sum, list) => sum + list.items.length, 0) + pages.size
    );
  } catch {
    return undefined;
  }
}

const outsideBodyField = (count: number | undefined) =>
  count ? { outside_body: count } : {};

const publicView = ({ id, type, author, date, text, para }: WordRevision) => ({
  id,
  type,
  author,
  date,
  text: text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT - 1)}…` : text,
  ...(para ? { para } : {}),
});

const failure = (
  code: string,
  message: string,
  path = "",
): ClientToolExecutionResult => ({
  ok: false,
  error: message,
  validationErrors: [{ path, code, message }],
});

function parseRange(
  value: unknown,
): { from: number; through: number } | null | undefined {
  if (value === undefined) return undefined;
  if (!object(value)) return null;
  const from = value.from;
  const through = value.through ?? value.from;
  return Number.isInteger(from) &&
    Number.isInteger(through) &&
    (from as number) >= 1 &&
    (through as number) >= (from as number)
    ? { from: from as number, through: through as number }
    : null;
}

/** read_revisions {paragraphs?:{from,through?}}: the pending tracked changes of the open document. */
export function createWordReadRevisionsExecutor(
  bridge: () => WordWriteBridge | null = wordWriteBridge,
): ClientToolExecutor {
  return async (input, context) => {
    if (!context || context.signal?.aborted)
      return { ok: false, error: "Revision read unavailable or stopped." };
    const range = parseRange(object(input) ? input.paragraphs : undefined);
    if (
      !object(input) ||
      range === null ||
      Object.keys(input).some((key) => key !== "paragraphs")
    )
      return failure(
        "revision-read-shape",
        "Use {} or {paragraphs:{from,through?}} with paragraph numbers from 1.",
      );
    const host = wordWriteHost();
    const identity = bridge()?.documentIdentity();
    if (!host || !identity || !wordRevisionsSupported())
      return failure(
        "revisions-unavailable",
        "Tracked changes cannot be read or changed in this Word.",
      );
    let listing: RevisionListing;
    let outsideBody: number | undefined;
    try {
      ({ listing, outsideBody } = await host.run(async (word) => ({
        listing: await listWordRevisions(word),
        outsideBody: await countOutsideBody(word),
      })));
    } catch (error) {
      return error instanceof WordRevisionListingHangs
        ? MAC_LISTING_HANGS
        : failure(
            "revisions-unavailable",
            "Word did not list the tracked changes. Tell the user to try again.",
          );
    }
    if (range && !listing.numbered) return NO_PARAGRAPH_NUMBERS;
    const listed = listing.revisions;
    const token = globalThis.crypto.randomUUID();
    reads.set(token, {
      token,
      messageId: context.messageId,
      identity,
      total: listed.length,
      revisions: listed,
      numbered: listing.numbered,
      outsideBody,
    });
    const shown = listed.filter(
      (r) => !range || (r.para >= range.from && r.para <= range.through),
    );
    return {
      ok: true,
      result: {
        token,
        total: listed.length,
        revisions: shown.slice(0, MAX_LISTED_REVISIONS).map(publicView),
        ...(shown.length > MAX_LISTED_REVISIONS
          ? { more: shown.length - MAX_LISTED_REVISIONS }
          : {}),
        ...outsideBodyField(outsideBody),
      },
    };
  };
}

const MAC_LISTING_HANGS = failure(
  "revisions-unavailable",
  "Word for Mac stops responding when it lists the tracked changes of this document: a field such as a cross-reference starts outside a tracked change and ends inside it. Nothing was read. Tell the user to accept or reject these changes in Word's Review tab, or in Word on Windows.",
);

const NO_PARAGRAPH_NUMBERS = failure(
  "revision-paragraphs-unavailable",
  "This Word gives its paragraphs no IDs, so changes cannot be named by paragraph. Read without paragraphs and name them with revisions:[ids] or all:true.",
  "/paragraphs",
);

const NOTHING_DONE =
  "Nothing is accepted or rejected yet: the user decides on a card. Do not say it is done.";

const kindLabel = (type: string) =>
  type === "Added"
    ? t({ id: "officeAddin.word.revisions.inserted", message: "inserted" })
    : type === "Deleted"
      ? t({ id: "officeAddin.word.revisions.deleted", message: "deleted" })
      : type === "Formatted"
        ? t({
            id: "officeAddin.word.revisions.formatted",
            message: "formatted",
          })
        : t({ id: "officeAddin.word.revisions.changed", message: "changed" });

/** One line naming how many changes the card accepts or rejects and the first of them. */
export function wordRevisionSummary(draft: WordRevisionDraft): string {
  const n = draft.all ? draft.total : draft.revisions.length;
  const head =
    draft.action === "accept"
      ? t({
          id: "officeAddin.word.revisions.accept",
          message: plural(n, {
            one: "Accept # tracked change",
            other: "Accept # tracked changes",
          }),
        })
      : t({
          id: "officeAddin.word.revisions.reject",
          message: plural(n, {
            one: "Reject # tracked change",
            other: "Reject # tracked changes",
          }),
        });
  const items = draft.revisions.slice(0, 5).map((r) => {
    const text = r.text.replace(/\s+/g, " ").trim().slice(0, 40);
    return `${kindLabel(r.type)} “${text}” (${r.author})`;
  });
  const rest = draft.revisions.length - items.length;
  const outside = draft.outsideBody ?? 0;
  const note =
    outside > 0
      ? t({
          id: "officeAddin.word.revisions.outsideBody",
          message: plural(outside, {
            one: "(# change in notes, headers or footers is not included.)",
            other: "(# changes in notes, headers or footers are not included.)",
          }),
        })
      : "";
  const listed = [
    `${head}: ${items.join("; ")}`,
    rest > 0
      ? t({
          id: "officeAddin.word.revisions.more",
          message: plural(rest, { one: "and # more", other: "and # more" }),
        })
      : "",
  ]
    .filter(Boolean)
    .join(" ");
  return [listed.slice(0, 500 - note.length - 1), note]
    .filter(Boolean)
    .join(" ");
}

/**
 * submit_revision_changes {token, action:"accept"|"reject", revisions?:[ids] | all?:true |
 * paragraphs?:{from,through?}}: one proposal per call, checked against the read it names.
 */
export function createWordSubmitRevisionChangesExecutor(): ClientToolExecutor {
  return (input, context?: ClientToolCallContext) => {
    if (!context || context.signal?.aborted)
      return Promise.resolve({
        ok: false,
        error: "Revision change unavailable or stopped.",
      });
    if (!object(input))
      return Promise.resolve(
        failure("revision-shape", "Expected an object of arguments."),
      );
    const read = typeof input.token === "string" && reads.get(input.token);
    if (!read || read.messageId !== context.messageId || read.spent)
      return Promise.resolve({
        ...failure(
          "revision-token",
          read && read.messageId === context.messageId
            ? "The tracked changes changed since this read. Call read_revisions again and use its token."
            : "Use the token of a read_revisions call of this request.",
          "/token",
        ),
        submissionFeedback: {
          terminal: false,
          recovery: "read_current_context",
        },
      });
    if (input.action !== "accept" && input.action !== "reject")
      return Promise.resolve(
        failure(
          "revision-action",
          'action is "accept" or "reject".',
          "/action",
        ),
      );
    const selectors = ["revisions", "all", "paragraphs"].filter(
      (key) => input[key] !== undefined,
    );
    const extra = Object.keys(input).filter(
      (key) =>
        !["token", "action", "revisions", "all", "paragraphs"].includes(key),
    );
    if (selectors.length !== 1 || extra.length)
      return Promise.resolve(
        failure(
          "revision-shape",
          "Name the changes with exactly one of revisions:[ids], all:true or paragraphs:{from,through?}.",
        ),
      );
    let chosen: WordRevision[];
    if (input.all !== undefined) {
      if (input.all !== true)
        return Promise.resolve(
          failure("revision-shape", "all is true when given.", "/all"),
        );
      chosen = read.revisions;
    } else if (input.paragraphs !== undefined) {
      if (!read.numbered) return Promise.resolve(NO_PARAGRAPH_NUMBERS);
      const range = parseRange(input.paragraphs);
      if (!range)
        return Promise.resolve(
          failure(
            "revision-range",
            "paragraphs is {from,through?} with paragraph numbers from 1.",
            "/paragraphs",
          ),
        );
      chosen = read.revisions.filter(
        (r) => r.para >= range.from && r.para <= range.through,
      );
    } else {
      const ids = input.revisions;
      if (
        !Array.isArray(ids) ||
        !ids.length ||
        !ids.every((id) => typeof id === "string") ||
        new Set(ids).size !== ids.length
      )
        return Promise.resolve(
          failure(
            "revision-shape",
            "revisions lists distinct ids from the read.",
            "/revisions",
          ),
        );
      const byId = new Map(read.revisions.map((r) => [r.id, r]));
      const unknown = ids.findIndex((id) => !byId.has(id));
      if (unknown >= 0)
        return Promise.resolve(
          failure(
            "revision-unknown",
            "Use ids the read returned.",
            `/revisions/${unknown}`,
          ),
        );
      chosen = ids.map((id) => byId.get(id)!);
    }
    const all = input.all === true;
    if (!chosen.length)
      return Promise.resolve(
        failure(
          "revision-none",
          "No tracked change matches; nothing to propose.",
        ),
      );
    if (!all && chosen.length > MAX_PROPOSED_REVISIONS)
      return Promise.resolve(
        failure(
          "revision-too-many",
          `Name at most ${MAX_PROPOSED_REVISIONS} changes, or all:true for every one.`,
        ),
      );
    const draft: WordRevisionDraft = {
      draftId: context.toolCallId,
      identity: read.identity,
      action: input.action,
      all,
      total: read.total,
      revisions: chosen,
      ...(read.outsideBody ? { outsideBody: read.outsideBody } : {}),
    };
    drafts.set(draft.draftId, draft);
    const preview: WordApprovalPreview = {
      title: wordChangeTitle(),
      summary: wordRevisionSummary(draft),
      actions: [WORD_REVIEW_REVISIONS_ACTION],
      decide_on_screen: false,
    };
    return Promise.resolve({
      ok: true,
      result: {
        draft_id: context.toolCallId,
        action: input.action,
        count: all ? read.total : chosen.length,
        ...outsideBodyField(read.outsideBody),
        status: "awaiting_user",
        note: NOTHING_DONE,
        approval_preview: preview,
      },
    });
  };
}

const countByKey = (list: readonly WordRevision[]) => {
  const counts = new Map<string, number>();
  for (const r of list)
    counts.set(revisionKey(r), (counts.get(revisionKey(r)) ?? 0) + 1);
  return counts;
};

/**
 * Accepts or rejects what the draft names, one per sync as Word corrupts batched revision calls.
 * Each change is found again by author, date and text and, among identical ones, by its place at the
 * read; when identical changes came or went since, which one is meant is unclear and it is left out.
 * "All" runs only while the document holds exactly the changes the user saw. Afterwards the list is
 * read again: where fewer identical changes went than were decided, those are left out, never
 * reported done.
 */
export async function runWordRevisionDraft(
  draft: WordRevisionDraft,
): Promise<WordApplyCallResult> {
  const host = wordWriteHost();
  if (!host) return { status: "unavailable", reason: "no_pane" };
  return host.run(async (context) => {
    let current: RevisionListing;
    try {
      current = await listWordRevisions(context, false);
    } catch (error) {
      if (error instanceof WordRevisionListingHangs)
        return { status: "failed", reason: "mac_listing_hangs" };
      throw error;
    }
    const before = current.revisions;
    if (
      draft.all &&
      (before.length !== draft.total ||
        !draft.revisions.every((r, i) => sameChange(r, before[i])))
    )
      return { status: "stale", reason: "document_changed" };
    const beforeCounts = countByKey(before);
    const decided: WordRevision[] = [];
    if (draft.all) {
      const changes = context.document.body.getTrackedChanges();
      if (draft.action === "accept") changes.acceptAll();
      else changes.rejectAll();
      await context.sync();
      decided.push(...draft.revisions);
    } else {
      for (const wanted of draft.revisions) {
        const key = revisionKey(wanted);
        if (beforeCounts.get(key) !== wanted.peers) continue;
        const earlier = decided.filter(
          (d) => revisionKey(d) === key && d.ordinal < wanted.ordinal,
        ).length;
        const at = current.revisions.flatMap((r, i) =>
          revisionKey(r) === key ? [i] : [],
        )[wanted.ordinal - earlier];
        if (
          at === undefined ||
          !sameType(current.revisions[at].type, wanted.type)
        )
          continue;
        if (draft.action === "accept") current.changes[at].accept();
        else current.changes[at].reject();
        await context.sync();
        decided.push(wanted);
        current = await listWordRevisions(context, false, false);
      }
    }
    const after = draft.all
      ? (await listWordRevisions(context, false, false)).revisions
      : current.revisions;
    const afterCounts = countByKey(after);
    const decidedCounts = countByKey(decided);
    const done = decided.filter((r) => {
      const key = revisionKey(r);
      return (
        (afterCounts.get(key) ?? 0) <=
        (beforeCounts.get(key) ?? 0) - (decidedCounts.get(key) ?? 0)
      );
    });
    const outsideBody = await countOutsideBody(context);
    if (!done.length) return { status: "failed", reason: "not_applied" };
    const confirmed = new Set(done);
    const leftOut = draft.revisions.filter((r) => !confirmed.has(r));
    return {
      status: leftOut.length ? "partial" : "applied",
      verified: true,
      changed: done.map((r) => r.id),
      left_out: leftOut.map((r) => r.id),
      undo_steps: draft.all ? 1 : decided.length,
      ...outsideBodyField(outsideBody),
    };
  });
}

/** The server's call after the user allowed the proposal: once per call id, on the same document.
 * A decision changes the body, so this answer's document copy is void afterwards. */
export function createWordApplyRevisionChangesExecutor({
  session = wordDocumentReadSession,
  readEnabled,
  bridge = wordWriteBridge,
}: {
  session?: WordDocumentReadSession;
  readEnabled: () => boolean;
  bridge?: () => WordWriteBridge | null;
}): ClientToolExecutor {
  return onceByCallId(async ({ submissionCallId }, context) => {
    const replay = wordReplayedApply(context.toolCallId);
    if ("done" in replay) return replay.done;
    const host = bridge();
    if (!host)
      return wordApplyAnswer({ status: "unavailable", reason: "no_pane" });
    const draft = drafts.get(submissionCallId);
    const identity = host.documentIdentity();
    if (!draft)
      return wordApplyAnswer({
        status: replay.writing ? "unconfirmed" : "unavailable",
        reason: replay.writing ? "reloaded_during_write" : "capture_lost",
      });
    if (!identity || draft.identity !== identity)
      return wordApplyAnswer({
        status: "unavailable",
        reason: "other_document",
      });
    if (context.signal?.aborted)
      return wordApplyAnswer({ status: "failed", reason: "stopped" });
    if (!(await beginWithin(host, WORD_APPLY_BUSY_WAIT_MS)))
      return wordApplyAnswer({ status: "failed", reason: "busy" });
    let result: WordApplyCallResult;
    try {
      if (context.signal?.aborted)
        return wordApplyAnswer({ status: "failed", reason: "stopped" });
      markWordApplyWriting(context.toolCallId, identity);
      result = await runWordRevisionDraft(draft).catch(
        (): WordApplyCallResult => ({
          status: "unconfirmed",
          reason: "host_error",
        }),
      );
    } finally {
      host.endOperation();
    }
    if (result.status === "applied" || result.status === "partial")
      drafts.delete(submissionCallId);
    // Its reads no longer list the document as it is; a later proposal reads again.
    if (["applied", "partial", "unconfirmed"].includes(result.status))
      for (const read of reads.values())
        if (read.messageId === context.messageId) read.spent = true;
    const owner = context.chatId && {
      chatId: context.chatId,
      messageId: context.messageId,
    };
    if (
      result.status !== "stale" &&
      readEnabled() &&
      owner &&
      session.holdsCopyFor(owner)
    )
      result.snapshot = session.reserveSuccessor({ ...owner, identity });
    markWordApplyDone(context.toolCallId, identity, result);
    return wordApplyAnswer(result);
  });
}
