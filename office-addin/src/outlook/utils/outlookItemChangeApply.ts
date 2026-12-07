import {
  appointmentStepName,
  writeAppointmentStep,
} from "./outlookAppointmentChanges";
import { withPausedSelectionPolling } from "./outlookComposeWrite";
import {
  ITEM_CALL_TIMEOUT_MS,
  addRecipients,
  changeItemCategories,
  readRecipients,
  recipientsOf,
  sameAddress,
  sameOutlookItem,
  setRecipients,
} from "./outlookItemAccess";
import {
  forgetStagedItemChange,
  stagedItemChange,
} from "./outlookItemChangeCheck";
import { createApplyCallMarkers } from "../../core/clientActions/applyCallMarkers";
import { bytesToBase64 } from "../../utils/chatFile";
import {
  OfficeAsyncTimeoutError,
  callOfficeAsync,
} from "../../utils/officeAsync";

import type { LiveOutlookItem } from "./outlookItemAccess";
import type {
  ItemChangeStep,
  StagedItemChange,
} from "./outlookItemChangeCheck";
import type {
  ClientToolCallContext,
  ClientToolExecutionResult,
  ClientToolExecutor,
} from "@erato/frontend/library";

export const OUTLOOK_APPLY_CALLS_KEY = "erato.addin.outlook.applyCalls";
const markers = createApplyCallMarkers(OUTLOOK_APPLY_CALLS_KEY);

export type ItemChangeApplyStatus =
  | "applied"
  | "partial"
  | "unconfirmed"
  | "failed"
  | "stale"
  | "unavailable";

export interface ItemChangeStepOutcome {
  step: string;
  /** unconfirmed: Outlook did not answer in time, and the write may still land. */
  status: "applied" | "failed" | "unconfirmed";
  error?: string;
}

export interface ItemChangeApplyResult {
  status: ItemChangeApplyStatus;
  reason?: string;
  steps?: ItemChangeStepOutcome[];
}

const answer = (result: ItemChangeApplyResult): ClientToolExecutionResult => ({
  ok: true,
  result,
});

function stepName(step: ItemChangeStep): string {
  switch (step.kind) {
    case "recipients":
      return `${step.field} recipients`;
    case "attachment":
      return `attachment ${step.name}`;
    case "categories":
      return "categories";
    default:
      return appointmentStepName(step);
  }
}

async function writeStep(
  live: LiveOutlookItem,
  step: ItemChangeStep,
): Promise<void> {
  switch (step.kind) {
    case "categories":
      if (step.add.length > 0)
        await changeItemCategories(live, "add", step.add);
      if (step.remove.length > 0)
        await changeItemCategories(live, "remove", step.remove);
      return;
    case "attachment": {
      const item = live.item as
        | Office.MessageCompose
        | Office.AppointmentCompose;
      await callOfficeAsync<string>(
        (callback) =>
          item.addFileAttachmentFromBase64Async(
            bytesToBase64(step.bytes),
            step.name,
            { isInline: false },
            callback,
          ),
        // Large files upload before Outlook answers.
        { timeoutMs: ITEM_CALL_TIMEOUT_MS * 8 },
      );
      return;
    }
    case "recipients": {
      const recipients = recipientsOf(live, step.field);
      if (!recipients) throw new Error("This item has no such field.");
      const before = await readRecipients(recipients);
      const add = step.add.filter(
        (entry) => !before.some((held) => sameAddress(held.email, entry.email)),
      );
      if (step.remove.length === 0) {
        if (add.length > 0) await addRecipients(recipients, add);
        return;
      }
      const kept = before.filter(
        (held) =>
          !step.remove.some((gone) => sameAddress(gone.email, held.email)),
      );
      await setRecipients(recipients, [...kept, ...add]);
      return;
    }
    default:
      return writeAppointmentStep(live, step);
  }
}

function errorText(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.slice(0, 200);
}

async function writeChange(
  change: StagedItemChange,
  live: LiveOutlookItem,
  beforeWrite: () => void,
): Promise<ItemChangeApplyResult> {
  beforeWrite();
  const outcomes: ItemChangeStepOutcome[] = [];
  await withPausedSelectionPolling(async () => {
    for (const step of change.steps)
      try {
        await writeStep(live, step);
        outcomes.push({ step: stepName(step), status: "applied" });
      } catch (error) {
        outcomes.push({
          step: stepName(step),
          status:
            error instanceof OfficeAsyncTimeoutError ? "unconfirmed" : "failed",
          error: errorText(error),
        });
      }
  });
  const applied = outcomes.filter((outcome) => outcome.status === "applied");
  if (applied.length === outcomes.length)
    return { status: "applied", steps: outcomes };
  // A file Outlook is still uploading may land: the change must be looked at, not made again.
  if (outcomes.some((outcome) => outcome.status === "unconfirmed"))
    return { status: "unconfirmed", reason: "host_timeout", steps: outcomes };
  if (applied.length === 0)
    return { status: "failed", reason: "host_error", steps: outcomes };
  return { status: "partial", reason: "some_failed", steps: outcomes };
}

function proposalCallId(input: unknown): string | null {
  if (typeof input !== "object" || input === null || Array.isArray(input))
    return null;
  const callId = (input as Record<string, unknown>).proposal_call_id;
  return typeof callId === "string" && callId ? callId : null;
}

export interface ItemChangeApplyDeps {
  /** The host's item object open now. */
  openItem?: () => unknown;
}

/**
 * The server's call that makes a change the user approved: only what the check staged, only on
 * the item it was checked on, once per call id, also across a pane reload. Nothing is sent or
 * saved; the user does that in Outlook.
 */
export function createOutlookItemChangeApply({
  openItem = () => globalThis.Office?.context?.mailbox?.item,
}: ItemChangeApplyDeps = {}): ClientToolExecutor {
  const calls = new Map<string, Promise<ClientToolExecutionResult>>();
  let queue: Promise<unknown> = Promise.resolve();
  const apply = async (
    callId: string,
    context: ClientToolCallContext,
  ): Promise<ClientToolExecutionResult> => {
    const marker = markers.marker(context.toolCallId);
    if (marker?.state === "done")
      return answer(marker.result as ItemChangeApplyResult);
    const change = stagedItemChange(callId);
    if (marker?.state === "writing" || (!change && marker === null))
      return answer({ status: "unconfirmed", reason: "reloaded_during_write" });
    if (!change || change.messageId !== context.messageId)
      return answer({ status: "stale", reason: "draft_lost" });
    const open = openItem();
    if (!sameOutlookItem(open, change.item))
      return answer({ status: "unavailable", reason: "other_item" });
    if (context.signal?.aborted)
      return answer({ status: "failed", reason: "stopped" });
    const result = await writeChange(
      change,
      { item: open as LiveOutlookItem["item"], kind: change.kind },
      () => markers.markWriting(context.toolCallId, change.callId),
    );
    markers.markDone(context.toolCallId, change.callId, result);
    forgetStagedItemChange(callId);
    return answer(result);
  };
  return (input, context) => {
    if (!context)
      return Promise.resolve(
        answer({ status: "unavailable", reason: "no_request" }),
      );
    const callId = proposalCallId(input);
    if (!callId)
      return Promise.resolve(
        answer({ status: "failed", reason: "invalid_input" }),
      );
    const running = calls.get(context.toolCallId);
    if (running) return running;
    // One change at a time: the host serializes item calls anyway.
    const call = queue.then(() => apply(callId, context));
    queue = call.catch(() => undefined);
    const settled = call.catch(() =>
      answer({ status: "unconfirmed", reason: "host_error" }),
    );
    calls.set(context.toolCallId, settled);
    return settled;
  };
}
