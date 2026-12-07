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
import { wordRevisionAuthor } from "./wordRevisionViews";
import { wordWriteBridge } from "./wordWriteBridge";
import { wordWriteHost } from "./wordWriteHost";

import type { WordApplyCallResult } from "./wordApplyCall";
import type { WordApprovalPreview } from "./wordApprovalPreview";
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
}

export interface WordRevisionDraft {
  draftId: string;
  identity: string;
  action: "accept" | "reject";
  /** Every pending change, as `total` counted at the read; otherwise the listed ones. */
  all: boolean;
  total: number;
  revisions: WordRevision[];
}

interface RevisionRead {
  token: string;
  messageId: string;
  identity: string;
  total: number;
  revisions: WordRevision[];
}

/** Pane memory only: a reload loses reads and drafts, and their proposals answer unavailable. */
const reads = new Map<string, RevisionRead>();
const drafts = new Map<string, WordRevisionDraft>();

export function forgetWordRevisionState(): void {
  reads.clear();
  drafts.clear();
}

const supported = () =>
  !!globalThis.Office?.context?.requirements?.isSetSupported?.(
    "WordApi",
    "1.6",
  ) && wordApplyPolicy().inPlace;

const object = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const sameChange = (a: WordRevision, b: WordRevision) =>
  a.type === b.type &&
  a.author === b.author &&
  a.date === b.date &&
  a.text === b.text;

/** The body's pending tracked changes in document order. `type` throws on a move in Word, so it is
 * loaded on its own and reads "Unknown" when Word refuses it. */
async function listWordRevisions(
  context: Word.RequestContext,
): Promise<{ changes: Word.TrackedChange[]; revisions: WordRevision[] }> {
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
  const paragraphs = context.document.body.paragraphs;
  paragraphs.load("items/uniqueLocalId");
  const starts = changes.items.map((change) => {
    const first = change.getRange("Start").paragraphs.getFirstOrNullObject();
    first.load("uniqueLocalId");
    return first;
  });
  let numbers: number[] = changes.items.map(() => 0);
  try {
    await context.sync();
    const index = new Map(
      paragraphs.items.map((p, i) => [p.uniqueLocalId, i + 1]),
    );
    numbers = starts.map((p) =>
      p.isNullObject ? 0 : (index.get(p.uniqueLocalId) ?? 0),
    );
  } catch {
    // Paragraph numbers only help the model name a range; the list stands without them.
  }
  return {
    changes: changes.items,
    revisions: changes.items.map((change, i) => ({
      id: `rev-${i + 1}`,
      type: types[i],
      author: wordRevisionAuthor(change.author ?? ""),
      date: String(change.date ?? ""),
      text: change.text ?? "",
      para: numbers[i],
    })),
  };
}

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
    if (!host || !identity || !supported())
      return failure(
        "revisions-unavailable",
        "Tracked changes cannot be read or changed in this Word.",
      );
    let listed: WordRevision[];
    try {
      listed = (await host.run(listWordRevisions)).revisions;
    } catch {
      return failure(
        "revisions-unavailable",
        "Word did not list the tracked changes. Tell the user to try again.",
      );
    }
    const token = globalThis.crypto.randomUUID();
    reads.set(token, {
      token,
      messageId: context.messageId,
      identity,
      total: listed.length,
      revisions: listed,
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
      },
    };
  };
}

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
  return [
    `${head}: ${items.join("; ")}`,
    rest > 0
      ? t({
          id: "officeAddin.word.revisions.more",
          message: plural(rest, { one: "and # more", other: "and # more" }),
        })
      : "",
  ]
    .filter(Boolean)
    .join(" ")
    .slice(0, 500);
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
    if (!read || read.messageId !== context.messageId)
      return Promise.resolve(
        failure(
          "revision-token",
          "Use the token of a read_revisions call of this request.",
          "/token",
        ),
      );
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
        status: "awaiting_user",
        note: NOTHING_DONE,
        approval_preview: preview,
      },
    });
  };
}

const changeKey = (r: WordRevision) =>
  JSON.stringify([r.type, r.author, r.date, r.text]);

/** The wanted changes still listed afterwards: of identical changes, as many as the count did not
 * drop by, counted from the last. */
function stillPending(
  wanted: readonly WordRevision[],
  before: readonly WordRevision[],
  after: readonly WordRevision[],
): WordRevision[] {
  const groups = new Map<string, WordRevision[]>();
  for (const r of wanted)
    groups.set(changeKey(r), [...(groups.get(changeKey(r)) ?? []), r]);
  const count = (list: readonly WordRevision[], key: string) =>
    list.filter((r) => changeKey(r) === key).length;
  return [...groups].flatMap(([key, group]) => {
    const missing = count(after, key) - (count(before, key) - group.length);
    return missing > 0 ? group.slice(group.length - missing) : [];
  });
}

/**
 * Accepts or rejects what the draft names, matching each change again by type, author, date and
 * text, one per sync as Word corrupts batched revision calls. "All" runs only while the document
 * holds exactly the changes the user saw. Afterwards the list is read again: a change still there
 * is left out, never reported done.
 */
export async function runWordRevisionDraft(
  draft: WordRevisionDraft,
): Promise<WordApplyCallResult> {
  const host = wordWriteHost();
  if (!host) return { status: "unavailable", reason: "no_pane" };
  return host.run(async (context) => {
    const before = await listWordRevisions(context);
    if (
      draft.all &&
      (before.revisions.length !== draft.total ||
        !draft.revisions.every((r, i) => sameChange(r, before.revisions[i])))
    )
      return { status: "stale", reason: "document_changed" };
    let done = 0;
    if (draft.all) {
      const changes = context.document.body.getTrackedChanges();
      if (draft.action === "accept") changes.acceptAll();
      else changes.rejectAll();
      await context.sync();
      done = draft.total;
    } else {
      for (const wanted of draft.revisions) {
        const { changes, revisions } = await listWordRevisions(context);
        const at = revisions.findIndex((r) => sameChange(r, wanted));
        if (at < 0) continue;
        if (draft.action === "accept") changes[at].accept();
        else changes[at].reject();
        await context.sync();
        done++;
      }
    }
    const after = (await listWordRevisions(context)).revisions;
    const leftOut = stillPending(draft.revisions, before.revisions, after);
    if (!done || leftOut.length === draft.revisions.length)
      return { status: "failed", reason: "not_applied" };
    const left = new Set(leftOut);
    return {
      status: leftOut.length ? "partial" : "applied",
      verified: true,
      changed: draft.revisions.filter((r) => !left.has(r)).map((r) => r.id),
      left_out: leftOut.map((r) => r.id),
      undo_steps: draft.all ? 1 : done,
    };
  });
}

/** The server's call after the user allowed the proposal: once per call id, on the same document. */
export function createWordApplyRevisionChangesExecutor(
  bridge: () => WordWriteBridge | null = wordWriteBridge,
): ClientToolExecutor {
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
    const until = Date.now() + WORD_APPLY_BUSY_WAIT_MS;
    while (!host.beginOperation()) {
      if (Date.now() >= until)
        return wordApplyAnswer({ status: "failed", reason: "busy" });
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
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
    markWordApplyDone(context.toolCallId, identity, result);
    return wordApplyAnswer(result);
  });
}
