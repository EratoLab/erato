import { fetchWithAuthRecovery } from "@/auth/authRecovery";
import { requestClientOperationSweep } from "@/lib/clientOperations/handlers";
import { withClientCallLock } from "@/lib/clientOperations/operationLock";
import { operationExecutorBinding } from "@/lib/clientOperations/registration";

import {
  abortClientToolCall,
  answersNeedsDecision,
  answersScopeChanged,
  clientToolAcceptsGrantCalls,
  clientToolPageDataOf,
  clientToolViewOf,
  getClientToolExecutor,
  hasClientToolCallBeenAnswered,
  markClientToolCallAnswered,
  releaseClientToolCallAbort,
  runClientToolCall,
  trackClientToolCallAbort,
  unmarkClientToolCallAnswered,
} from "../clientToolExecutors";

import type {
  CallLineage,
  ClientToolParkRequest,
  ClientToolParkResponse,
  ClientToolResultRequest,
  ClientToolResultResponse,
  ExecutorBinding,
  MessageSubmitStreamingResponseClientToolCall,
  Value,
} from "@/lib/generated/v1betaApi/v1betaApiSchemas";

interface HandleClientToolCallDeps {
  chatId: string | null;
  getAuthHeaders: () => Record<string, string>;
  extraHeaders?: Record<string, string>;
  /** The executor stream's binding; its result must carry it. */
  executor?: ExecutorBinding;
  /** Set on a delegated task's call, under the grant the server asserted. */
  lineage?: CallLineage;
  /**
   * How long the server still waits for this call, from its arrival. Timed on
   * this device, never against the server's clock, so a prompt the call raised
   * closes when the server stops waiting.
   */
  timeoutMs?: number;
}

/** A chat stream's event, or a call pushed over the executor stream. */
export type ClientToolCallEvent = Pick<
  MessageSubmitStreamingResponseClientToolCall,
  "message_id" | "tool_call_id" | "tool_name"
> & { input?: unknown; page_data?: unknown; message_type: "client_tool_call" };

/**
 * Runs the registered executor for a `client_tool_call` and POSTs the outcome to
 * resume the suspended turn. Execute-once by `tool_call_id` (a resumestream
 * replay re-emits the event); a missing/throwing executor still POSTs an error
 * so the backend recovers instead of parking to timeout.
 */
export async function handleClientToolCall(
  responseData: ClientToolCallEvent,
  deps: HandleClientToolCallDeps,
): Promise<void> {
  const { message_id, tool_call_id, tool_name } = responseData;
  const { chatId } = deps;

  if (!chatId || !message_id || !tool_call_id || !tool_name) {
    console.warn("[client_tool_call] missing required fields", responseData);
    return;
  }

  // Guard before any await so a live event and its replay can't both run it.
  if (hasClientToolCallBeenAnswered(tool_call_id)) {
    return;
  }
  markClientToolCallAnswered(tool_call_id);

  const base = { chat_id: chatId, message_id, tool_call_id };
  let expired = false;
  const deadline =
    deps.timeoutMs === undefined
      ? undefined
      : setTimeout(() => {
          expired = true;
          abortClientToolCall(tool_call_id);
        }, deps.timeoutMs);
  try {
    await runAndPost(responseData, deps, base, () => expired);
  } finally {
    clearTimeout(deadline);
  }
}

function unavailableForTask(
  toolName: string,
): Pick<
  ClientToolResultRequest,
  "error" | "validation_errors" | "submission_feedback"
> {
  const message = `The client tool "${toolName}" is not available on this device right now, so nothing was read.`;
  return {
    error: message,
    validation_errors: [{ path: "", code: "context_unavailable", message }],
    submission_feedback: { terminal: true, recovery: "cannot_continue" },
  };
}

async function runAndPost(
  {
    tool_call_id,
    tool_name,
    message_id,
    input,
    page_data,
  }: ClientToolCallEvent,
  deps: HandleClientToolCallDeps,
  base: { chat_id: string; message_id: string; tool_call_id: string },
  expired: () => boolean,
): Promise<void> {
  const chatId = base.chat_id;
  // Taken as the call starts: the server accepts the result only with the
  // binding it tracks the call under, and the app may quit or restart while a
  // prompt is open or the files upload.
  const submitBinding = operationExecutorBinding(tool_name);
  const binding = deps.executor ?? submitBinding;
  const executor = getClientToolExecutor(tool_name);
  if (!executor) {
    // A task's call can arrive after its host went away but before the
    // executor stream closed: that is a loss the task reports, not an error
    // its model may retry.
    await postClientToolResult(
      deps.lineage && clientToolAcceptsGrantCalls(tool_name)
        ? { ...base, ...unavailableForTask(tool_name) }
        : {
            ...base,
            error: `No client-tool executor registered for "${tool_name}"`,
          },
      tool_call_id,
      deps,
      binding,
    );
    return;
  }
  const run = async () => {
    // Tracked so the user stop pathway can abort the execution mid-flight;
    // an aborted executor settles like any failure and POSTs its error. Held
    // until the POST settles, so a parked operation's handler defers its claim.
    const signal = trackClientToolCallAbort(tool_call_id, chatId);
    if (expired()) abortClientToolCall(tool_call_id);
    // Only a call of the user's own turn from the chat stream, sent with its
    // binding, can have a durable operation to park.
    let parked: Promise<boolean> | undefined;
    const park =
      !deps.executor && !deps.lineage && binding
        ? () => {
            parked ??= requestPark(base, deps, binding);
          }
        : undefined;
    try {
      let body: ClientToolResultRequest;
      const pageData = clientToolPageDataOf(page_data);
      try {
        const outcome = await runClientToolCall(
          tool_name,
          executor,
          input ?? null,
          {
            toolCallId: tool_call_id,
            messageId: message_id,
            chatId,
            signal,
            ...(park ? { park } : {}),
            ...(pageData ? { pageData } : {}),
          },
          deps.lineage,
        );
        // The turn stays parked for the user; there is nothing to send.
        if (!outcome.ok && outcome.stillWaiting && (await parked)) return;
        const view = outcome.ok
          ? clientToolViewOf(tool_name, outcome.view)
          : undefined;
        body = outcome.ok
          ? // Coalesce to explicit null so an empty success is delivered as a
            // result, not treated by the backend as "no result → tool error".
            {
              ...base,
              result: (outcome.result ?? null) as unknown as Value,
              file_upload_ids: outcome.fileUploadIds,
              ...(view ? { view: view as unknown as Value } : {}),
            }
          : {
              ...base,
              error: outcome.error,
              validation_errors: outcome.validationErrors,
              submission_feedback: outcome.submissionFeedback,
            };
      } catch (error) {
        body = {
          ...base,
          error: error instanceof Error ? error.message : String(error),
        };
      }
      await postClientToolResult(body, tool_call_id, deps, binding);
      // The server asks the user again and sends the same call once they
      // allow it, which must not be skipped as already answered.
      if (
        answersScopeChanged(body.validation_errors) ||
        answersNeedsDecision(body.result)
      )
        unmarkClientToolCallAnswered(tool_call_id);
    } finally {
      releaseClientToolCallAbort(tool_call_id);
    }
  };
  // A call that can park may already run in another pane of this browser.
  if (submitBinding) await withClientCallLock(message_id, tool_call_id, run);
  else await run();
}

/**
 * Asks the server to park a call that now waits on the user on this device.
 * The call stays live where the server cannot park it (a tool without a
 * durable operation, or a server without the endpoint); its result is posted
 * as usual either way. Resolves to whether the server took the request.
 */
async function requestPark(
  base: ClientToolParkRequest,
  deps: HandleClientToolCallDeps,
  binding: ExecutorBinding,
): Promise<boolean> {
  try {
    const response = await fetchWithAuthRecovery(
      () =>
        fetch("/api/v1beta/me/messages/clienttoolpark", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...deps.getAuthHeaders(),
            ...(deps.extraHeaders ?? {}),
            "X-Erato-Executor": JSON.stringify(binding),
          },
          body: JSON.stringify(base),
        }),
      "client-tool-park",
    );
    if (!response.ok) {
      console.warn(
        `[client_tool_call] park request returned ${response.status}`,
      );
      return false;
    }
    const answer = (await response
      .json()
      .catch(() => ({}))) as Partial<ClientToolParkResponse>;
    return answer.requested === true;
  } catch (error) {
    console.warn("[client_tool_call] park request failed", error);
    return false;
  }
}

// The executor stream sends a call again only when another stream takes the
// binding, so a pushed call's result is retried here instead of by a replay.
const EXECUTOR_RESULT_RETRY_MS = [1_000, 2_000, 4_000, 8_000];

const wait = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Sends again after a network error or a 5xx, once per delay. */
async function sendWithRetries(
  send: () => Promise<Response>,
  delays: readonly number[],
): Promise<Response> {
  for (const delay of delays) {
    const response = await send().catch(() => undefined);
    if (response && response.status < 500) return response;
    await wait(delay);
  }
  return send();
}

async function postClientToolResult(
  body: ClientToolResultRequest,
  toolCallId: string,
  deps: HandleClientToolCallDeps,
  /** A call with a durable operation identity only accepts its submit binding;
   * a call from the executor stream only accepts the stream's binding. */
  binding: ExecutorBinding | undefined,
): Promise<void> {
  try {
    // The call times out on the server within its budget, so a lapsed session is renewed and the
    // result sent again at once rather than lost.
    const response = await sendWithRetries(
      () =>
        fetchWithAuthRecovery(
          () =>
            fetch("/api/v1beta/me/messages/clienttoolresult", {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                ...deps.getAuthHeaders(),
                ...(deps.extraHeaders ?? {}),
                ...(binding
                  ? { "X-Erato-Executor": JSON.stringify(binding) }
                  : {}),
              },
              body: JSON.stringify(body),
            }),
          "client-tool-result",
        ),
      deps.executor ? EXECUTOR_RESULT_RETRY_MS : [],
    );
    if (response.ok) {
      if (binding) {
        const settled = (await response
          .json()
          .catch(() => ({}))) as Partial<ClientToolResultResponse>;
        // A result that settled a parked operation is continued from here.
        if (settled.stored) requestClientOperationSweep();
      }
      return;
    }
    // Un-mark so a resumestream replay can retry (executors are idempotent),
    // unless a durable operation already owns the bound call: a replay would
    // only conflict again.
    if (!binding || response.status !== 409)
      unmarkClientToolCallAnswered(toolCallId);
    console.warn(`[client_tool_call] result POST returned ${response.status}`);
  } catch (error) {
    unmarkClientToolCallAnswered(toolCallId);
    console.warn("[client_tool_call] result POST failed", error);
  }
}
