import { t } from "@lingui/core/macro";

import { DELEGATE_TASK_TOOL_NAME } from "@/lib/delegation/delegationEnvelope";

/**
 * What a delegation step says it is doing. The route is read off the tool
 * name, never off the envelope's identity: under the default persona a task
 * child speaks as the origin chat's assistant, so it carries an assistant name
 * exactly like an @-mention run and the two are indistinguishable by identity
 * alone.
 */
export const delegationTitle = (
  toolName: string | null | undefined,
  name: string | undefined,
  isRunning: boolean,
  isQueued: boolean,
): string => {
  if (toolName === DELEGATE_TASK_TOOL_NAME) {
    // A queued slot has no child yet, so neither the running nor the past
    // tense is true of it. Only the task route can queue.
    if (isQueued) {
      return t({ id: "trace.delegation.task.queued", message: "Task queued" });
    }
    return isRunning
      ? t({ id: "trace.delegation.task.running", message: "Running a task" })
      : t({ id: "trace.delegation.task.done", message: "Ran a task" });
  }
  if (name === undefined) {
    return isRunning
      ? t({
          id: "trace.delegation.running.unnamed",
          message: "Delegating to an assistant",
        })
      : t({
          id: "trace.delegation.done.unnamed",
          message: "Delegated to an assistant",
        });
  }
  return isRunning
    ? t({ id: "trace.delegation.running", message: `Delegating to ${name}` })
    : t({ id: "trace.delegation.done", message: `Delegated to ${name}` });
};
