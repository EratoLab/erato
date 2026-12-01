import type {
  ClientToolCallContext,
  ClientToolExecutionResult,
} from "@erato/frontend/library";

const REMEMBERED_CALLS = 20;
const MAX_DEBUG_CHARACTERS = 1500;

/** Office errors verbatim: code, message and debugInfo, which carries the failing statement. */
export function officeErrorDetail(error: unknown): string {
  if (!error || typeof error !== "object") return String(error);
  const { code, message, debugInfo } = error as Record<string, unknown>;
  const parts = [
    `code: ${String(code ?? "none")}`,
    `message: ${String(message ?? "none")}`,
  ];
  if (debugInfo !== undefined) {
    let debug: string;
    try {
      debug = JSON.stringify(debugInfo);
    } catch {
      debug = String(debugInfo);
    }
    parts.push(`debugInfo: ${debug.slice(0, MAX_DEBUG_CHARACTERS)}`);
  }
  return parts.join("; ");
}

export const elapsedSince = (start: number) => Math.round(Date.now() - start);

/** A replayed call gets its first answer, so a write runs once per call id. */
export function oncePerCall(
  write: (
    rawInput: unknown,
    signal?: AbortSignal,
  ) => Promise<ClientToolExecutionResult>,
) {
  const calls = new Map<string, Promise<ClientToolExecutionResult>>();
  return (
    rawInput: unknown,
    context?: ClientToolCallContext,
  ): Promise<ClientToolExecutionResult> => {
    if (!context) return write(rawInput);
    const key = `${context.messageId}:${context.toolCallId}`;
    const earlier = calls.get(key);
    if (earlier) return earlier;
    const call = write(rawInput, context.signal);
    calls.set(key, call);
    while (calls.size > REMEMBERED_CALLS)
      calls.delete(calls.keys().next().value!);
    return call;
  };
}
