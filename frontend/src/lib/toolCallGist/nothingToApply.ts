import { isRecord } from "./serverText";

import type { ContentPart } from "@/lib/generated/v1betaApi/v1betaApiSchemas";

/** A submission its client accepted with nothing to apply, as the message stores it. */
export interface NothingToApplyCall {
  callId: string;
  toolName: string;
  /** The stored call's output; `result` is the receipt. */
  output: Record<string, unknown>;
}

/**
 * The submissions of a message that the client accepted with nothing to apply (its receipt says
 * `nothing_to_apply: true`, as when every change is one the user makes by hand): the server runs
 * no apply for them, so no outcome row shows them.
 */
export function nothingToApplyCallsOf(
  content: readonly ContentPart[],
): NothingToApplyCall[] {
  return content.flatMap((part) => {
    if (
      part.content_type !== "tool_use" ||
      !part.tool_call_id ||
      !part.tool_name ||
      part.status !== "success"
    )
      return [];
    const output: unknown = part.output;
    return isRecord(output) &&
      isRecord(output.submission) &&
      output.submission.status === "accepted" &&
      isRecord(output.result) &&
      output.result.nothing_to_apply === true
      ? [{ callId: part.tool_call_id, toolName: part.tool_name, output }]
      : [];
  });
}
