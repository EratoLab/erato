import { useConversationMessage } from "@erato/frontend/library";

import {
  PowerPointCheckThis,
  receiptFlags,
  resultDependents,
} from "./PowerPointApprovalItemCard";
import { toolUseOf } from "../../core/clientActions/chainedCall";
import { POWERPOINT_APPLY_CHANGES_TOOL } from "../utils/powerpointClientTools";

import type { ChainedApplyOutcomeNoteProps } from "@erato/frontend/library";

/** Outcomes after which the change was, or may have been, written. */
const WRITTEN = new Set(["applied", "partial", "unconfirmed"]);

/**
 * What a PowerPoint change left for the user to check by hand, under its outcome: its flags, and
 * the agenda lines and slide references it left out of date. Read from the stored answer, so it
 * stays after the decision, under Always allow and after a reload: the apply's result, which
 * numbers the slides as they are now, else the change's receipt.
 */
export function PowerPointApplyOutcomeNote({
  messageId,
  outcome,
}: ChainedApplyOutcomeNoteProps) {
  const message = useConversationMessage(messageId);
  if (
    outcome.toolName !== POWERPOINT_APPLY_CHANGES_TOOL ||
    !WRITTEN.has(outcome.state.kind)
  )
    return null;
  const applied = toolUseOf(message?.content, outcome.callId)?.output;
  const written = receiptFlags(applied);
  const flags =
    written.length > 0 || !outcome.submissionCallId
      ? written
      : receiptFlags(
          toolUseOf(message?.content, outcome.submissionCallId)?.output,
        );
  const dependents = resultDependents(applied);
  if (flags.length === 0 && dependents.length === 0) return null;
  return <PowerPointCheckThis flags={flags} dependents={dependents} />;
}
