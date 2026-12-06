import {
  isDelegationToolName,
  parseDelegationEnvelope,
} from "@/lib/delegation/delegationEnvelope";
import { delegationTitle } from "@/lib/trace/delegationTitle";

import { gistOf } from "./gist";
import { gistPlainLine } from "./gistLabels";
import { ownProposalOf } from "./ownProposal";
import { ownProposalLine } from "./ownProposalLabels";
import { friendlyToolName, ownToolTitle } from "./toolName";

import type { ToolUse } from "@/lib/generated/v1betaApi/v1betaApiSchemas";

/**
 * A read-only, closed-world tool's own title says what the call does better
 * than a gist would, so its row shows the title instead.
 */
export const titleBeatsGist = (part: Pick<ToolUse, "tool_name" | "display">) =>
  part.display?.read_only === true &&
  part.display.closed_world === true &&
  ownToolTitle(part) !== undefined;

/**
 * The one plain line a running step shows, in its row's own order: Erato's
 * proposal, the gist, a delegation's title, then the tool's friendly name.
 * A gist waits until the input is complete, so partial input does not change
 * the line with every chunk.
 */
export const liveStepLine = (part: ToolUse): string => {
  const label = part.display?.label;
  const proposal = ownProposalOf(label, part.input);
  if (proposal) return ownProposalLine(proposal, "ask");
  if (part.status !== "preparing" && !titleBeatsGist(part)) {
    const gist = gistOf(label, part.input);
    const lead = gist?.items[0];
    if (gist && lead) return gistPlainLine(gist, lead, "ask");
  }
  if (isDelegationToolName(part.tool_name)) {
    const envelope = parseDelegationEnvelope(part.output);
    return delegationTitle(
      part.tool_name,
      envelope?.assistantName,
      envelope?.status !== "queued",
      envelope?.status === "queued",
    );
  }
  return friendlyToolName(part);
};
