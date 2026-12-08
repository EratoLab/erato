import { expect } from "vitest";

import { installFakePowerPoint, requirementsUpTo } from "./fakePowerPoint";
import { createPowerPointApplyExecutor } from "../../../powerpoint/utils/powerpointApplyCall";
import { createPowerPointSubmissionExecutor } from "../../../powerpoint/utils/powerpointChangeSubmission";
import { powerpointReadSupport } from "../../../powerpoint/utils/powerpointReadSupport";

import type { FakeDeck } from "./fakePowerPoint";
import type { PowerPointApplyResult } from "../../../powerpoint/utils/powerpointChangeWrite";
import type { PowerPointChangeIssue } from "../../../powerpoint/utils/powerpointChanges";
import type { FileDownloader } from "../../../powerpoint/utils/powerpointGeneratedFile";
import type { ClientToolExecutionResult } from "@erato/frontend/library";

/** A Mac pane at the full tier without the file route, as the change tests use it. */
export const CHANGE_SUPPORT = powerpointReadSupport(requirementsUpTo("1.10"), {
  platform: "Mac",
  fileApi: false,
});
const URL_NOW = "https://files.example/board.pptx";

export interface ChangeReceipt {
  changes: number;
  undo_steps: number;
  warnings: string[];
  flags?: Record<string, unknown>[];
  approval_preview: { summary: string; actions: string[] };
}

let calls = 0;

/** Checks a change on `deck` in a fresh fake host; the call id is returned for the apply. */
export async function submitChange(
  deck: FakeDeck,
  changes: unknown[],
  extra: Record<string, unknown> = {},
  download?: FileDownloader,
) {
  const host = installFakePowerPoint(deck);
  const executor = createPowerPointSubmissionExecutor({
    support: CHANGE_SUPPORT,
    readEnabled: () => true,
    ...(download ? { download } : {}),
    presentationName: () => "Board review",
    identity: () => URL_NOW,
    mac: () => false,
  });
  calls += 1;
  const callId = `call-${calls}`;
  const answer = await executor(
    { intent: "Tidy the board deck", changes, more_changes: null, ...extra },
    { toolCallId: callId, messageId: "m1", chatId: "c1" },
  );
  return { host, answer, callId };
}

export const receiptOf = (answer: ClientToolExecutionResult) => {
  expect(answer).toMatchObject({ ok: true });
  return (answer as { result: ChangeReceipt }).result;
};

export const issueCodes = (answer: ClientToolExecutionResult) => {
  expect(answer.ok).toBe(false);
  return (
    answer as { validationErrors: PowerPointChangeIssue[] }
  ).validationErrors.map(({ path, code }) => [path, code]);
};

/** The server's apply call for a staged change, on the host the check ran on. */
export async function applyChange(
  callId: string,
): Promise<PowerPointApplyResult> {
  const executor = createPowerPointApplyExecutor({
    readEnabled: () => true,
    identity: () => URL_NOW,
  });
  const answer = await executor(
    { proposal_call_id: callId, draft_id: callId, confirmation: null },
    { toolCallId: `${callId}.apply`, messageId: "m1", chatId: "c1" },
  );
  expect(answer.ok).toBe(true);
  return (answer as { result: PowerPointApplyResult }).result;
}

/** Checks and applies a change that must pass the check. */
export async function stageAndApply(
  deck: FakeDeck,
  changes: unknown[],
  download?: FileDownloader,
) {
  const { host, answer, callId } = await submitChange(
    deck,
    changes,
    {},
    download,
  );
  const receipt = receiptOf(answer);
  const result = await applyChange(callId);
  return { host, receipt, result };
}
