import {
  forgetPowerPointChange,
  powerpointAcceptedChange,
} from "./powerpointAcceptedChanges";
import { powerpointApplyCallMarkers } from "./powerpointApplyCallMarkers";
import { currentPowerPointIdentity } from "./powerpointChangeSubmission";
import { writePowerPointChange } from "./powerpointChangeWrite";
import {
  noteDeckWriteEnded,
  noteDeckWriteStarted,
} from "./powerpointDeckVersion";

import type { PowerPointApplyResult } from "./powerpointChangeWrite";
import type {
  ClientToolCallContext,
  ClientToolExecutionResult,
  ClientToolExecutor,
} from "@erato/frontend/library";

/** Waiting longer than this for another apply of this pane answers busy. */
export const POWERPOINT_APPLY_BUSY_WAIT_MS = 10_000;
const BUSY_POLL_MS = 100;

const answer = (result: PowerPointApplyResult): ClientToolExecutionResult => ({
  ok: true,
  result,
});

function submissionCallId(input: unknown): string | null {
  if (typeof input !== "object" || input === null || Array.isArray(input))
    return null;
  const callId = (input as Record<string, unknown>).proposal_call_id;
  return typeof callId === "string" && callId ? callId : null;
}

let applying = false;

async function takeTurn(signal?: AbortSignal): Promise<boolean> {
  const until = Date.now() + POWERPOINT_APPLY_BUSY_WAIT_MS;
  while (applying) {
    if (Date.now() >= until || signal?.aborted) return false;
    await new Promise((resolve) => setTimeout(resolve, BUSY_POLL_MS));
  }
  applying = true;
  return true;
}

export function resetPowerPointApplyForTests(): void {
  applying = false;
}

/**
 * The server's call that writes an accepted change: only what this pane checked, once per call
 * id, one apply at a time. Stop counts until the first write; after that the apply finishes.
 */
export function createPowerPointApplyExecutor({
  readEnabled,
  identity = currentPowerPointIdentity,
}: {
  readEnabled: () => boolean;
  identity?: () => string | null;
}): ClientToolExecutor {
  const calls = new Map<string, Promise<ClientToolExecutionResult>>();
  const apply = async (
    proposalCallId: string,
    context: ClientToolCallContext,
  ): Promise<ClientToolExecutionResult> => {
    const markers = powerpointApplyCallMarkers;
    const marker = markers.marker(context.toolCallId);
    if (marker?.state === "done")
      return answer(marker.result as PowerPointApplyResult);
    const draft = powerpointAcceptedChange(proposalCallId);
    // Unreadable storage cannot rule out a write this call began before a reload.
    if (marker?.state === "writing" || (!draft && marker === null))
      return answer({ status: "unconfirmed", reason: "reloaded_during_write" });
    if (!draft || draft.messageId !== context.messageId)
      return answer({ status: "stale", reason: "draft_lost" });
    if (!readEnabled())
      return answer({ status: "unavailable", reason: "inclusion_off" });
    const now = identity();
    if (now && draft.identity && now !== draft.identity)
      return answer({ status: "unavailable", reason: "other_presentation" });
    if (context.signal?.aborted)
      return answer({ status: "failed", reason: "stopped" });
    if (!(await takeTurn(context.signal)))
      return answer(
        context.signal?.aborted
          ? { status: "failed", reason: "stopped" }
          : { status: "failed", reason: "busy" },
      );
    try {
      noteDeckWriteStarted();
      const result = await writePowerPointChange(draft, {
        signal: context.signal,
        beforeWrite: () =>
          markers.markWriting(context.toolCallId, draft.identity ?? ""),
      });
      markers.markDone(context.toolCallId, draft.identity ?? "", result);
      forgetPowerPointChange(proposalCallId);
      return answer(result);
    } finally {
      noteDeckWriteEnded();
      applying = false;
    }
  };
  return (input, context) => {
    if (!context)
      return Promise.resolve(
        answer({ status: "unavailable", reason: "no_request" }),
      );
    const proposalCallId = submissionCallId(input);
    if (!proposalCallId)
      return Promise.resolve(
        answer({ status: "failed", reason: "invalid_input" }),
      );
    const running = calls.get(context.toolCallId);
    if (running) return running;
    const call = apply(proposalCallId, context);
    calls.set(context.toolCallId, call);
    return call;
  };
}
