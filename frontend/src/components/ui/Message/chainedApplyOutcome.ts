/* eslint-disable lingui/no-unlocalized-strings -- the contract's status and reason values */
import { cleanServerText, isRecord } from "@/lib/toolCallGist/serverText";
import { submittedCardsOf } from "@/types/chat";

import type { ToolDecision } from "../Trace/Trace";
import type {
  ContentPart,
  ToolUse,
} from "@/lib/generated/v1betaApi/v1betaApiSchemas";
import type { HostArtifact } from "@/types/chat";

/** Why a chained change was not made, as the row says it. */
export type ChainedApplyNotApplied =
  | "denied"
  | "never_allowed"
  | "turned_off"
  | "change_requested"
  | "withdrawn"
  | "stopped"
  | "pane_gone"
  | "busy"
  | "stale"
  | "other_item"
  | "unavailable"
  | "failed";

export type ChainedApplyState =
  | { kind: "applying" }
  | { kind: "applied"; changed: number; undoSteps: number }
  | { kind: "partial"; changed: number; leftOut: number; undoSteps: number }
  | { kind: "unconfirmed"; undoSteps: number }
  | { kind: "not_applied"; why: ChainedApplyNotApplied };

/** What became of a change the server applied after a submission the client accepted. */
export interface ChainedApplyOutcome {
  callId: string;
  title: string;
  summary?: string;
  state: ChainedApplyState;
}

// A proposed action is the answer's own drafted block, which its host shows with its state.
const PROPOSAL_TOOL = "propose_client_action";
const MAX_TITLE_CHARS = 200;
const MAX_SUMMARY_CHARS = 500;

const countOf = (value: unknown): number =>
  Array.isArray(value) ? value.length : 0;

const stepsOf = (value: unknown): number =>
  typeof value === "number" && Number.isInteger(value) && value > 0 ? value : 0;

const textOf = (value: unknown, max: number): string | undefined =>
  cleanServerText(value, max).text || undefined;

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
  const undoSteps = stepsOf(result.undo_steps);
  switch (result.status) {
    case "applied":
      return { kind: "applied", changed: countOf(result.changed), undoSteps };
    case "partial":
      return {
        kind: "partial",
        changed: countOf(result.changed),
        leftOut: countOf(result.left_out),
        undoSteps,
      };
    case "unconfirmed":
      return { kind: "unconfirmed", undoSteps };
    // The same call asks again on screen; its card is the outcome so far.
    case "needs_decision":
      return undefined;
    case "stale":
      return notApplied("stale");
    case "unavailable":
      return notApplied(
        reason === "pane_gone"
          ? "pane_gone"
          : reason.startsWith("other_")
            ? "other_item"
            : "unavailable",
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
  if (reason === "pane_gone") return notApplied("pane_gone");
  if (reason === "aborted") return notApplied("stopped");
  if (reason === "withdrawn") return notApplied("withdrawn");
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

/** The title and summary the approval request showed for a call, as the server cleaned them. */
const askedDisplay = (
  content: readonly ContentPart[],
  callId: string,
): { title?: unknown; description?: unknown } | undefined => {
  for (let index = content.length - 1; index >= 0; index--) {
    const part = content[index];
    if (part.content_type !== "tool_approval_request") continue;
    const item = (part.approvals ?? []).find(
      (approval) => approval.tool_call_id === callId,
    );
    const display: unknown =
      item?.display ?? (part.tool_call_id === callId ? part.display : null);
    if (isRecord(display)) return display;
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
 * submission, by the call id of that apply, where the host draws no card of its own for it: the
 * receipt's title and summary and how the call ended. Read from the stored parts alone, so a
 * reloaded message shows the same. A call still waiting for its card has no outcome yet.
 */
export function chainedApplyOutcomesOf(
  content: readonly ContentPart[],
  decisions: Readonly<Record<string, ToolDecision | undefined>>,
  hostArtifact?: Pick<HostArtifact, "submittedCard" | "submittedCards"> | null,
): Map<string, ChainedApplyOutcome> {
  const outcomes = new Map<string, ChainedApplyOutcome>();
  const hostCards = new Set(
    submittedCardsOf(hostArtifact).map((card) => card.toolCallId),
  );
  const submissions = new Map<string, ToolUse>();
  const calls = new Map<string, ToolUse>();
  const asked = new Set<string>();
  for (const part of content) {
    askedIds(part).forEach((id) => asked.add(id));
    if (part.content_type !== "tool_use" || !part.tool_call_id) continue;
    calls.set(part.tool_call_id, part);
    const applyId = appliedBy(part);
    if (
      applyId &&
      part.tool_name !== PROPOSAL_TOOL &&
      !hostCards.has(part.tool_call_id)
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
      textOf(shown?.title, MAX_TITLE_CHARS) ??
      textOf(preview?.title, MAX_TITLE_CHARS) ??
      textOf(call.display?.title, MAX_TITLE_CHARS) ??
      call.tool_name ??
      callId;
    const summary =
      textOf(shown?.description, MAX_SUMMARY_CHARS) ??
      textOf(preview?.summary, MAX_SUMMARY_CHARS);
    outcomes.set(callId, {
      callId,
      title,
      ...(summary ? { summary } : {}),
      state,
    });
  }
  return outcomes;
}
