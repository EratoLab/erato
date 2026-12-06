import type { LogicalStep } from "@/components/ui/Trace/types";

type ToolStep = Extract<LogicalStep, { kind: "tool_use" }>;

/** Consecutive reads of one tool, shown as one row "×N". */
export type RepeatedReads = {
  kind: "repeated";
  /** Derived from the first read, so it stays while the run grows. */
  key: string;
  steps: ToolStep[];
};

/**
 * Folds runs of two or more consecutive successful calls with the same merge
 * key into one row. `mergeKey` returns `undefined` for a call that never
 * merges; anything else ends a run.
 */
export function groupRepeatedReads(
  steps: LogicalStep[],
  mergeKey: (part: ToolStep["part"]) => string | undefined,
): (LogicalStep | RepeatedReads)[] {
  const out: (LogicalStep | RepeatedReads)[] = [];
  let run: ToolStep[] = [];
  let runKey: string | undefined;
  const flush = () => {
    if (run.length > 1) {
      out.push({ kind: "repeated", key: `x-${run[0].key}`, steps: run });
    } else {
      out.push(...run);
    }
    run = [];
    runKey = undefined;
  };
  for (const step of steps) {
    const key =
      step.kind === "tool_use" && step.part.status === "success"
        ? mergeKey(step.part)
        : undefined;
    if (key === undefined || step.kind !== "tool_use") {
      flush();
      out.push(step);
      continue;
    }
    if (key !== runKey) flush();
    run.push(step);
    runKey = key;
  }
  flush();
  return out;
}
