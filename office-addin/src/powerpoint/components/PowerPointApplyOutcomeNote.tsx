import { useConversationMessage } from "@erato/frontend/library";

import {
  PowerPointCheckThis,
  receiptFlags,
  resultDependents,
  resultOpenChecks,
} from "./PowerPointApprovalItemCard";
import { PowerPointChangeList } from "./PowerPointChangeList";
import { toolUseOf } from "../../core/clientActions/chainedCall";
import {
  readCardReceipt,
  receiptLanguage,
} from "../utils/powerpointCardReceipt";
import { POWERPOINT_APPLY_CHANGES_TOOL } from "../utils/powerpointClientTools";

import type { ChainedApplyOutcomeNoteProps } from "@erato/frontend/library";

/** Outcomes after which the change was, or may have been, written. */
const WRITTEN = new Set(["applied", "partial", "unconfirmed"]);

/**
 * What a PowerPoint change made, by slide, and what it left for the user to check by hand, under
 * its outcome: every change of its receipt, then its flags, the
 * agenda lines and slide references it left out of date, and what the slides it created or laid
 * out anew leave open (empty text placeholders, a missing footer line), which a clean apply asks
 * no model round about. Read from the stored answer, so it stays after the decision, under Always
 * allow and after a reload: the apply's result, which numbers the slides as they are now, else
 * the change's receipt.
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
  const submitted = outcome.submissionCallId
    ? toolUseOf(message?.content, outcome.submissionCallId)?.output
    : undefined;
  const written = receiptFlags(applied);
  const flags =
    written.length > 0 || !outcome.submissionCallId
      ? written
      : receiptFlags(submitted);
  const dependents = resultDependents(applied);
  const openChecks = resultOpenChecks(applied);
  const receipt = readCardReceipt(submitted);
  const checks = flags.length > 0 || dependents.length > 0 || !!openChecks;
  if (!checks && !receipt) return null;
  return (
    <div className="space-y-2">
      {receipt ? (
        <PowerPointChangeList receipt={receipt} flagCount={flags.length} />
      ) : null}
      {checks ? (
        <PowerPointCheckThis
          flags={flags}
          dependents={dependents}
          openChecks={openChecks}
          language={receiptLanguage(submitted)}
        />
      ) : null}
    </div>
  );
}
