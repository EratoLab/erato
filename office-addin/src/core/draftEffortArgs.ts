import type { ReasoningEfforts } from "@erato/frontend/library";

/** Leave the host preparation slot empty when only a first-send effort seed is supplied. */
export function draftEffortArgs(
  efforts?: ReasoningEfforts,
): [undefined?, ReasoningEfforts?] {
  return efforts ? [undefined, efforts] : [];
}
