import { fetchTokenUsageEstimate } from "@erato/frontend/library";
import {
  wordImageAssetMetadata,
  MAX_WORD_SCOPE_BYTES,
} from "@erato/frontend/word-review";

import { wordAuthoringContract } from "./wordAuthoringContract";
import { wordReadableSourceBlock } from "./wordAuthoringReadData";
import { wordReadableStoryDetails } from "./wordFieldTypes";
import { wordReadPartsOn, wordSnapshotParts } from "./wordReadParts";
import { wordStyleProfile } from "./wordStyleProfile";

import type { TokenUsageRequest } from "@erato/frontend/library";
import type { WordAuthoringSnapshot } from "@erato/frontend/word-review";

type WordAuthoringBudgetResult =
  | { ok: true }
  | {
      ok: false;
      issue: "model-budget" | "budget-unavailable";
      details?: string[];
    };

/** A conservative preflight estimate; it cannot guarantee the model’s eventual output size. */
export async function checkWordAuthoringBudget(
  /** Only the complete mode estimates the document itself. */
  snapshot: WordAuthoringSnapshot | null,
  args: {
    message: string;
    chatId: string | null;
    assistantId?: string;
    modelId?: string;
    fileIds?: string[];
    signal?: AbortSignal;
    mode?: "scoped" | "complete";
  },
): Promise<WordAuthoringBudgetResult> {
  const complete = args.mode === "complete";
  if (complete && !snapshot)
    return {
      ok: false,
      issue: "budget-unavailable",
      details: ["estimate-invalid"],
    };
  // The read lists parts where the package asks for them; the estimate counts what it sends.
  const parts =
    complete && snapshot && wordReadPartsOn(snapshot)
      ? wordSnapshotParts(snapshot)
      : undefined;
  const source =
    complete && snapshot
      ? JSON.stringify({
          contract: wordAuthoringContract(),
          styles: snapshot.styles,
          ...(parts ? { styleProfile: wordStyleProfile(snapshot) } : {}),
          blocks: snapshot.blocks.map((block) => {
            const readable = wordReadableSourceBlock(block);
            const holds = parts?.holds.get(block.ref);
            return holds ? { ...readable, holds } : readable;
          }),
          stories: snapshot.fullDocument
            ? snapshot.stories?.map(
                ({ xml, part: _part, nativeId: _nativeId, ...s }) => ({
                  ...s,
                  ...parts?.stories.get(s.id),
                  ...wordReadableStoryDetails(xml, `story_${s.id}`),
                }),
              )
            : undefined,
          sections: snapshot.fullDocument
            ? snapshot.sections?.map(({ xml: _xml, ...s }) => s)
            : undefined,
          assets: snapshot.assets?.map(wordImageAssetMetadata),
          imageAssetIssues: snapshot.imageAssetIssues?.map(
            ({ fileId: _fileId, ...issue }) => issue,
          ),
        })
      : JSON.stringify({ contract: wordAuthoringContract() });
  const controller = new AbortController();
  const abort = () => controller.abort();
  args.signal?.addEventListener("abort", abort, { once: true });
  if (args.signal?.aborted) abort();
  const timeout = setTimeout(abort, 15000);
  try {
    const body: TokenUsageRequest = {
      user_message: [args.message, source, source, source].join("\n\n"),
    };
    // The generated schema does not express the backend's flattened chat selector.
    const request: Record<string, unknown> = body;
    if (args.chatId) request.existing_chat_id = args.chatId;
    else if (args.assistantId)
      request.new_chat = { assistant_id: args.assistantId };
    if (args.modelId) body.chat_provider_id = args.modelId;
    if (args.fileIds?.length) body.input_files_ids = args.fileIds;
    const response = await fetchTokenUsageEstimate({ body }, controller.signal);
    const { total_tokens, max_tokens } = response?.stats ?? {};
    if (
      !Number.isFinite(total_tokens) ||
      !Number.isFinite(max_tokens) ||
      total_tokens < 0 ||
      max_tokens <= 0
    )
      return {
        ok: false,
        issue: "budget-unavailable",
        details: ["estimate-invalid"],
      };
    // One bounded read and a bounded proposal, conservatively at one token per byte.
    const reserve = complete ? 8192 : 8192 + 2 * MAX_WORD_SCOPE_BYTES;
    return total_tokens + reserve <= max_tokens * 0.9
      ? { ok: true }
      : { ok: false, issue: "model-budget" };
  } catch (error) {
    let detail = "estimate-failed";
    if (controller.signal.aborted)
      detail = args.signal?.aborted ? "estimate-cancelled" : "estimate-timeout";
    else if (
      typeof error === "object" &&
      error !== null &&
      "status" in error &&
      typeof error.status === "number" &&
      Number.isInteger(error.status) &&
      error.status >= 400 &&
      error.status <= 599
    )
      detail = `estimate-http-${error.status}`;
    // Only diagnostic codes reach the model; never include backend payloads.
    return { ok: false, issue: "budget-unavailable", details: [detail] };
  } finally {
    clearTimeout(timeout);
    args.signal?.removeEventListener("abort", abort);
  }
}

/** The complete-read check of a request, for its Send capture and the copies its changes leave. */
export const wordCompleteReadBudgetFor =
  (args: {
    message: string;
    chatId: string | null;
    assistantId?: string;
    modelId?: string;
    fileIds?: string[];
  }) =>
  (snapshot: WordAuthoringSnapshot) =>
  async (): Promise<string | undefined> => {
    const budget = await checkWordAuthoringBudget(snapshot, {
      ...args,
      mode: "complete",
    });
    return budget.ok ? undefined : budget.issue;
  };
