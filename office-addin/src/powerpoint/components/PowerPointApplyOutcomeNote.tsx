import { useConversationMessage } from "@erato/frontend/library";

import {
  PowerPointCheckThis,
  receiptFlags,
  resultDependents,
  resultDependentsUnchecked,
  sameLabels,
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

/** The receipt items an apply's result lists under `key`, by index. */
function listedItems(
  result: Record<string, unknown> | null,
  key: "not_made_items" | "unconfirmed_items",
): Set<number> {
  const listed = result?.[key];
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
 * The items come from the change's receipt, numbered as the slides are after the change, as the
 * apply's checks read them; never as the change meant them. Where the apply did not say (the pane
 * closed before it heard back), slides keep the numbers the approval card showed. Only what the
 * checks after the write confirmed is listed as made; what they found not as intended goes under
 * "Not made", and an outcome that is not certain (the pane closed, or the write could not be
 * checked) lists everything under "Not confirmed – please check" and names no undo count. A made
 * change names the undo steps the apply took, not the predicted ones.
 * Then its flags, the agenda lines and slide references it left out of date (or that they went
 * unchecked), and what the slides it created or laid out anew leave open.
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
      : new Map<number, number | null>();
  const renumber = (slide: number) =>
    positions.has(slide) ? (positions.get(slide) ?? null) : slide;
  const { state } = outcome;
  // A partial result from before the checks named the items leaves every item unconfirmed.
  const certain =
    state.kind === "applied" ||
    (state.kind === "partial" &&
      result !== null &&
      typeof result.changes_made === "number");
  const notMade = listedItems(result, "not_made_items");
  const notConfirmed = listedItems(result, "unconfirmed_items");
  const written = receiptFlags(applied);
  // The receipt's flags name the slides as they were; the result's as they are.
  const shownFlags =
    written.length > 0 || !outcome.submissionCallId
      ? written
      : receiptFlags(submitted).map((flag) =>
          flag.slide === undefined
            ? flag
            : { ...flag, slide: renumber(flag.slide) ?? flag.slide },
        );
  // One label per shape: a flag or dependent on a shape the card lists changes of is named alike.
  const labelOf = new Map(
    (receipt?.items ?? []).flatMap((item) => {
      const slide = item.slide === null ? null : renumber(item.slide);
      return "shape" in item && item.ref !== undefined && slide !== null
        ? [[`${slide}|${item.ref}`, item.shape] as const]
        : [];
    }),
  );
  const dependents = sameLabels(resultDependents(applied), labelOf);
  const flags = sameLabels(shownFlags, labelOf);
  const unchecked = resultDependentsUnchecked(applied);
  const openChecks = resultOpenChecks(applied);
  const checks =
    flags.length > 0 || dependents.length > 0 || unchecked || !!openChecks;
  if (!checks && !receipt) return null;
  return (
    <div className="space-y-2">
      {receipt ? (
        <PowerPointChangeList
          receipt={receipt}
          flagCount={flags.length}
          outcome={{
            status: (index) =>
              !certain || notConfirmed.has(index)
                ? "unconfirmed"
                : notMade.has(index)
                  ? "not_made"
                  : "made",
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
          unchecked={unchecked}
          openChecks={openChecks}
          language={receiptLanguage(submitted)}
        />
      ) : null}
    </div>
  );
}
