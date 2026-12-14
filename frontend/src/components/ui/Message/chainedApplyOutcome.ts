/* eslint-disable lingui/no-unlocalized-strings -- the contract's status and reason values */
import {
  CLIENT_ACTION_TOOL_NAME,
  CLIENT_TOOL_SCOPE_CHANGED,
} from "@/hooks/chat/clientToolExecutors";
import { approvalDisplayOf } from "@/lib/toolCallGist/approvalCard";
import {
  cleanServerText,
  countOf,
  isRecord,
  MAX_SERVER_DESCRIPTION_CHARS,
  MAX_SERVER_TEXT_CHARS,
} from "@/lib/toolCallGist/serverText";
import { displayTitleOf } from "@/lib/toolCallGist/toolName";

import { approvalItemsOf } from "./approvalItems";

import type { ToolDecision } from "../Trace/Trace";
import type {
  ContentPart,
  ToolDisplayMetadata,
  ToolUse,
} from "@/lib/generated/v1betaApi/v1betaApiSchemas";

/** Why a chained change was not made, as the row says it. */
export type ChainedApplyNotApplied =
  | "denied"
  | "never_allowed"
  | "turned_off"
  | "change_requested"
  | "withdrawn"
  | "stopped"
  | "busy"
  | "stale"
  | "draft_lost"
  | "other_item"
  | "unavailable"
  | "failed";

export type ChainedApplyState =
  | { kind: "applying" }
  | { kind: "applied"; changed: number; undoSteps: number }
  | { kind: "partial"; changed: number; leftOut: number; undoSteps: number }
  | { kind: "unconfirmed"; undoSteps: number; paneGone?: true }
  | { kind: "not_applied"; why: ChainedApplyNotApplied };

/** What became of a change the server applied after a submission the client accepted. */
export interface ChainedApplyOutcome {
  callId: string;
  /** The applying tool, as the stored call names it. */
  toolName?: string;
  /** The call of the submission the change came from. */
  submissionCallId?: string;
  title: string;
  summary?: string;
  state: ChainedApplyState;
}

const lengthOf = (value: unknown): number =>
  Array.isArray(value) ? value.length : 0;

/**
 * How many changes a result says were made, or left out: the count the host states where it
 * states one (`changes_made`, `changes_left_out`), so the outcome counts as its card does, else
 * the length of its list.
 */
const changesOf = (stated: unknown, listed: unknown): number =>
  typeof stated === "number" && Number.isInteger(stated) && stated >= 0
    ? stated
    : lengthOf(listed);

const textOf = (value: unknown, max: number): string | undefined => {
  const { text, truncated } = cleanServerText(value, max);
  return text ? (truncated ? `${text}…` : text) : undefined;
};

/** The server's call id for the change a submission or proposal handed in. */
const appliedBy = (part: ToolUse): string | undefined => {
  const output: unknown = part.output;
  if (!isRecord(output) || !isRecord(output.apply)) return undefined;
  const callId = output.apply.call_id;
  return typeof callId === "string" && callId ? callId : undefined;
};

const USER_CHOICES = new Set<ChainedApplyNotApplied>([
  "denied",
  "never_allowed",
  "turned_off",
  "change_requested",
  "withdrawn",
  "stopped",
]);

/** Not applied because the user chose so, which is no failure. */
export const usersChoice = (why: ChainedApplyNotApplied): boolean =>
  USER_CHOICES.has(why);

const notApplied = (why: ChainedApplyNotApplied): ChainedApplyState => ({
  kind: "not_applied",
  why,
});

// The server records a lost pane the same way before and after it handed the call over.
const PANE_GONE: ChainedApplyState = {
  kind: "unconfirmed",
  undoSteps: 0,
  paneGone: true,
};

const fromDecision = (
  decision: Extract<ToolDecision, { status: "denied" }>,
): ChainedApplyState =>
  notApplied(
    decision.changeRequested === true
      ? "change_requested"
      : decision.withdrawn
        ? "withdrawn"
        : decision.neverAllow
          ? "never_allowed"
          : "denied",
  );

const fromHostResult = (
  result: Record<string, unknown>,
): ChainedApplyState | undefined => {
  const reason = typeof result.reason === "string" ? result.reason : "";
  const undoSteps = countOf(result.undo_steps);
  switch (result.status) {
    case "applied":
      return {
        kind: "applied",
        changed: changesOf(result.changes_made, result.changed),
        undoSteps,
      };
    case "partial":
      return {
        kind: "partial",
        changed: changesOf(result.changes_made, result.changed),
        leftOut: changesOf(result.changes_left_out, result.left_out),
        undoSteps,
      };
    case "unconfirmed":
      return { kind: "unconfirmed", undoSteps };
    // The same call asks again on screen; its card is the outcome so far.
    case "needs_decision":
      return undefined;
    case "stale":
      return notApplied(reason === "draft_lost" ? "draft_lost" : "stale");
    case "unavailable":
      if (reason === "pane_gone") return PANE_GONE;
      return notApplied(
        reason.startsWith("other_") ? "other_item" : "unavailable",
      );
    default:
      return notApplied(
        reason === "stopped"
          ? "stopped"
          : reason === "busy"
            ? "busy"
            : "failed",
      );
  }
};

// Reasons the server ends a call with before the client could have acted.
const NEVER_ACTED = new Set(["context_unavailable", "expired"]);

const fromCancelled = (reason: unknown): ChainedApplyState => {
  if (reason === "pane_gone") return PANE_GONE;
  if (reason === "aborted") return notApplied("stopped");
  if (reason === "withdrawn") return notApplied("withdrawn");
  if (reason === CLIENT_TOOL_SCOPE_CHANGED) return notApplied("stale");
  if (typeof reason === "string" && NEVER_ACTED.has(reason))
    return notApplied("unavailable");
  // A client that did not answer in time may still have acted.
  return { kind: "unconfirmed", undoSteps: 0 };
};

const stateOf = (
  part: ToolUse,
  decision: ToolDecision | undefined,
  awaitsDecision: boolean,
): ChainedApplyState | undefined => {
  if (decision?.status === "denied") return fromDecision(decision);
  const output: unknown = part.output;
  const record = isRecord(output) ? output : undefined;
  if (record?.status === "change_requested")
    return notApplied("change_requested");
  if (record?.status === "rejected") return notApplied("turned_off");
  if (record?.status === "cancelled") return fromCancelled(record.reason);
  if (isRecord(record?.result)) return fromHostResult(record.result);
  if (part.status === "in_progress" || part.status === "preparing")
    return awaitsDecision ? undefined : { kind: "applying" };
  return notApplied(record?.status === "error" ? "unavailable" : "failed");
};

/** The call ids an approval request asks about. */
const askedIds = (part: ContentPart): string[] =>
  part.content_type === "tool_approval_request"
    ? [
        part.tool_call_id,
        ...(part.approvals ?? []).map((item) => item.tool_call_id),
      ]
    : [];

/** The title and summary the approval request showed for a call. */
const askedDisplay = (
  content: readonly ContentPart[],
  callId: string,
): ToolDisplayMetadata | undefined => {
  for (let index = content.length - 1; index >= 0; index--) {
    const part = content[index];
    if (part.content_type !== "tool_approval_request") continue;
    const item = approvalItemsOf(part).find(
      (candidate) => candidate.tool_call_id === callId,
    );
    const display = item && approvalDisplayOf(item.display, item.tool_name);
    if (display) return display;
  }
  return undefined;
};

const receiptPreview = (
  submission: ToolUse,
): { title?: unknown; summary?: unknown } | undefined => {
  const output: unknown = submission.output;
  if (!isRecord(output) || !isRecord(output.result)) return undefined;
  const preview = output.result.approval_preview;
  return isRecord(preview) ? preview : undefined;
};

/**
 * The outcome of every change in a message that the server applied after a client accepted a
 * submission, by the call id of that apply: the receipt's title and summary and how the call
 * ended. Read from the stored parts alone, so a reloaded message shows the same. A call still
 * waiting for its card has no outcome yet, and a submission whose card the host draws
 * (`hostCardCallIds`) is left to that card.
 */
export function chainedApplyOutcomesOf(
  content: readonly ContentPart[],
  decisions: Readonly<Record<string, ToolDecision | undefined>>,
  hostCardCallIds: ReadonlySet<string> = new Set(),
): Map<string, ChainedApplyOutcome> {
  const outcomes = new Map<string, ChainedApplyOutcome>();
  const submissions = new Map<string, ToolUse>();
  const calls = new Map<string, ToolUse>();
  const asked = new Set<string>();
  for (const part of content) {
    askedIds(part).forEach((id) => asked.add(id));
    if (part.content_type !== "tool_use" || !part.tool_call_id) continue;
    calls.set(part.tool_call_id, part);
    const applyId = appliedBy(part);
    // A proposed action is the answer's own drafted block, which its host shows with its state.
    if (
      applyId &&
      part.tool_name !== CLIENT_ACTION_TOOL_NAME &&
      !hostCardCallIds.has(part.tool_call_id)
    )
      submissions.set(applyId, part);
  }
  for (const [callId, submission] of submissions) {
    const call = calls.get(callId);
    if (!call) continue;
    const decision = Object.hasOwn(decisions, callId)
      ? decisions[callId]
      : undefined;
    const state = stateOf(
      call,
      decision,
      asked.has(callId) && decision === undefined,
    );
    if (!state) continue;
    const shown = askedDisplay(content, callId);
    const preview = receiptPreview(submission);
    const title =
      textOf(shown?.title, MAX_SERVER_TEXT_CHARS) ??
      textOf(preview?.title, MAX_SERVER_TEXT_CHARS) ??
      textOf(displayTitleOf(call.display), MAX_SERVER_TEXT_CHARS) ??
      call.tool_name ??
      callId;
    const summary =
      textOf(shown?.description, MAX_SERVER_DESCRIPTION_CHARS) ??
      textOf(preview?.summary, MAX_SERVER_DESCRIPTION_CHARS);
    outcomes.set(callId, {
      callId,
      ...(call.tool_name ? { toolName: call.tool_name } : {}),
      ...(submission.tool_call_id
        ? { submissionCallId: submission.tool_call_id }
        : {}),
      title,
      ...(summary ? { summary } : {}),
      state,
    });
  }
  return outcomes;
}
