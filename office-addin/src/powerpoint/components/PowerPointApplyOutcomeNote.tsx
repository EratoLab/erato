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
  readPositions,
  receiptLanguage,
} from "../utils/powerpointCardReceipt";
import { POWERPOINT_APPLY_CHANGES_TOOL } from "../utils/powerpointClientTools";

import type { ChainedApplyOutcomeNoteProps } from "@erato/frontend/library";

/** Outcomes after which the change was, or may have been, written. */
const WRITTEN = new Set(["applied", "partial", "unconfirmed"]);

const object = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** The receipt items an apply's result says the checks did not confirm, by index. */
function unconfirmedItems(result: Record<string, unknown> | null): Set<number> {
  const listed = result?.unconfirmed_items;
  return new Set(
    Array.isArray(listed)
      ? listed.filter((index): index is number => Number.isInteger(index))
      : [],
  );
}

/**
 * What a PowerPoint change made, by slide, and what it left for the user to check by hand, under
 * its outcome. Read from the stored answer, so it stays after the decision, under Always allow and
 * after a reload.
 *
 * The items come from the change's receipt, numbered as the slides are after the change: from
 * the apply's result, else as the change meant them. Only what the checks after the write
 * confirmed is listed as made; the rest goes under "Not confirmed – please check". An outcome that
 * is not certain (the pane closed, or the write could not be checked) lists everything there and
 * names no undo count; a made change names the undo steps the apply took, not the predicted ones.
 * Then its flags, the agenda lines and slide references it left out of date, and what the slides
 * it created or laid out anew leave open.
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
  const result =
    object(applied) && object(applied.result) ? applied.result : null;
  const receipt = readCardReceipt(submitted);
  const positions =
    result && object(result.positions)
      ? readPositions(result.positions)
      : (receipt?.positionsAfter ?? new Map<number, number | null>());
  const renumber = (slide: number) =>
    positions.has(slide) ? (positions.get(slide) ?? null) : slide;
  const { state } = outcome;
  // A partial result from before the checks named the items leaves every item unconfirmed.
  const certain =
    state.kind === "applied" ||
    (state.kind === "partial" &&
      result !== null &&
      typeof result.changes_made === "number");
  const notConfirmed = unconfirmedItems(result);
  const written = receiptFlags(applied);
  // The receipt's flags name the slides as they were; the result's as they are.
  const flags =
    written.length > 0 || !outcome.submissionCallId
      ? written
      : receiptFlags(submitted).map((flag) =>
          flag.slide === undefined
            ? flag
            : { ...flag, slide: renumber(flag.slide) ?? flag.slide },
        );
  const dependents = resultDependents(applied);
  const openChecks = resultOpenChecks(applied);
  const checks = flags.length > 0 || dependents.length > 0 || !!openChecks;
  if (!checks && !receipt) return null;
  return (
    <div className="space-y-2">
      {receipt ? (
        <PowerPointChangeList
          receipt={receipt}
          flagCount={flags.length}
          outcome={{
            status: (index) =>
              certain && !notConfirmed.has(index) ? "made" : "unconfirmed",
            renumber,
            undoSteps:
              state.kind === "applied" || state.kind === "partial"
                ? state.undoSteps
                : null,
          }}
        />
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
