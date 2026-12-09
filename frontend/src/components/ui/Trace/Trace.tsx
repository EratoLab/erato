import { plural, t } from "@lingui/core/macro";
import { memo, useMemo, useState } from "react";

import { useActivityDisplay } from "@/hooks/useActivityDisplay";
import {
  isDelegationToolName,
  parseDelegationEnvelope,
} from "@/lib/delegation/delegationEnvelope";
import { waitingForHostLabel } from "@/lib/delegation/delegationLabels";
import { isSidecarTraceResultTool } from "@/lib/desktopSidecar/localTraceStore";
import { resultLinkOf } from "@/lib/toolCallGist/resultLink";
import { progressText } from "@/lib/toolCallGist/serverText";
import { stepLine } from "@/lib/toolCallGist/stepLine";
import { counterSourceOf, rowSourceName } from "@/lib/toolCallGist/toolName";
import { groupRepeatedReads } from "@/lib/trace/repeatedReads";
import {
  groupSubmissionSteps,
  submissionSpan,
} from "@/lib/trace/submissionSteps";
import { toolDecisionLabel } from "@/lib/trace/toolDecisionLabel";
import { useTraceFeature } from "@/providers/FeatureConfigProvider";
import { shallowEqual } from "@/utils/chat/stableValues";

import { TraceClusterHeader } from "./TraceClusterHeader";
import { TraceCollapse } from "./TraceCollapse";
import { TraceConnector } from "./TraceConnector";
import { TraceDoneMarker } from "./TraceDoneMarker";
import { TraceStep, TraceStepAside } from "./TraceStep";
import { TraceThinkingPlaceholder } from "./TraceThinkingPlaceholder";
import { parseReasoningSegments } from "./hooks/useReasoningSegments";
import { useThinkingGap } from "./hooks/useThinkingGap";
import { stepStatus, useIsCurrentChatBusy } from "./hooks/useTraceState";
import { railIconFor } from "./icons";
import { ReasoningStep } from "./steps/ReasoningStep";
import { notRunOf, refusedWithoutDecision } from "./steps/ToolDecisionRow";
import { ToolStatusPill } from "./steps/ToolStatusPill";
import { ToolUseStep } from "./steps/ToolUseStep";
import {
  isTraceablePart,
  type BaseStepProps,
  type LogicalStep,
  type TraceablePart,
} from "./types";
import { approvalStopState } from "../Message/approvalItems";

import type { TraceSummary } from "./TraceClusterHeader";
import type { SidecarReviewLink } from "@/lib/desktopSidecar/sidecarReviewLinks";
import type {
  ApprovalScopeCovers,
  ContentPart,
  ToolUse,
} from "@/lib/generated/v1betaApi/v1betaApiSchemas";
import type { RepeatedReads } from "@/lib/trace/repeatedReads";
import type { ReactNode } from "react";

interface TraceProps {
  /** A contiguous run of reasoning, tool calls, and settled budget approvals. */
  parts: TraceablePart[];
  /**
   * Whether the parent message is still streaming. Only the last step in a
   * streaming trace is treated as the "running" writer.
   */
  isStreaming: boolean;
  /**
   * True once non-trace content (text, images) has begun after this cluster.
   * The trace stops being the active writer at that moment.
   */
  hasLaterContent: boolean;
  /** Markdown renderer reused from the parent (handles erato-file: links etc). */
  renderMarkdown: (text: string) => ReactNode;
  /**
   * Total assistant-turn duration in ms (parent message `updated_at -
   * created_at`). Used to label the cold-load summary pill. `null` when
   * unknown (e.g. mid-stream or missing `updated_at`).
   */
  durationMs?: number | null;
  /** When true, the cold-load pill flips to a "Stopped after Xs" label. */
  hasError?: boolean;
  /** Durable user decisions keyed by MCP tool-call id. */
  toolDecisions?: Record<string, ToolDecision>;
  /**
   * The call this message's turn is parked on, as its own last
   * `client_tool_pending` part names it (`waitingCallOf`), and where its
   * review in the Erato desktop app stands, if it has one.
   */
  waitingCall?: WaitingCall;
}

type WaitingCall = {
  toolCallId: string;
  /**
   * The state of the link the call's review left: `open` and `asking` wait
   * on the review, `ended` on the user asking again. None for a call that
   * waits on any other connected app.
   */
  review?: SidecarReviewLink["state"];
};

export type ToolApprovalStatus = "approved" | "denied";

/** A user's decision on one call, as its decision part records it. */
export type ToolDecision =
  | {
      status: "approved";
      alwaysAllow: boolean;
      /** Set when the call was allowed for its document or response. */
      covers?: ApprovalScopeCovers;
      /** Allowed by saying the confirmation phrase. */
      byVoice?: boolean;
    }
  | {
      status: "denied";
      neverAllow: boolean;
      /** Ended because the user no longer allows the tool, not on a card. */
      withdrawn: boolean;
      /** Not run because the user asked for the call to be different. */
      changeRequested?: boolean;
      /** Refused by voice. */
      byVoice?: boolean;
    };

/** Each chunk builds a new decision object per step; comparing its fields lets every finished step skip. */
const TraceToolUseStep = memo(
  ToolUseStep,
  (previous, next) =>
    shallowEqual(previous.decision, next.decision) &&
    shallowEqual({ ...previous, decision: null }, { ...next, decision: null }),
);

/** A row of the timeline: a step, or reads of one tool merged into one row. */
type TraceRow = LogicalStep | RepeatedReads;

const NO_DECISIONS: Record<string, ToolDecision> = Object.freeze({});

const latestRunningStep = (steps: LogicalStep[]) =>
  steps.findLast(
    (step, index) =>
      stepStatus(step, index === steps.length - 1, true) === "running",
  );

function liveActivityLabel(
  steps: LogicalStep[],
  hasLaterContent: boolean,
  waitingCall: WaitingCall | undefined,
  latest: LogicalStep | undefined,
  latestLine: string | undefined,
  maskReasoningText: boolean,
): { label: string; detail?: string; waiting?: boolean } | undefined {
  if (
    waitingCall &&
    steps.some(
      (step) =>
        stepStatus(step, false, false, false, waitingCall.toolCallId) ===
        "waiting",
    )
  ) {
    return { label: waitingForHostLabel(undefined), waiting: true };
  }
  if (hasLaterContent) return undefined;

  if (latest?.kind === "tool_use") {
    return {
      label: latestLine
        ? t({ id: "trace.header.current_step", message: `${latestLine}…` })
        : t({
            id: "trace.header.using_unnamed_tool",
            message: "Using a tool…",
          }),
      detail: progressText(latest.part.progress_message),
    };
  }
  if (latest?.kind === "submission") {
    return {
      label: t({
        id: "trace.submission.writing",
        message: "Writing the changes",
      }),
    };
  }
  // A reasoning section names itself; "Thinking…" only covers the waits.
  if (latest?.kind === "reasoning" && !maskReasoningText) {
    const latestLine = latest.segment.title;
    return {
      label: t({ id: "trace.header.current_step", message: `${latestLine}…` }),
    };
  }
  return {
    label: t({ id: "trace.thinking.placeholder", message: "Thinking…" }),
  };
}

/**
 * What merges a finished read with the reads of the same tool next to it:
 * the tool and the line its row shows. `undefined` for a call that keeps its
 * own row, because it writes, carries a decision, links a result or shows
 * steps it ran on the device. Files do not stop a merge: each read keeps its
 * own files inside the merged row.
 */
const readMergeKey = (
  part: ToolUse & { content_type: "tool_use" },
  decisions: Record<string, ToolDecision>,
): string | undefined => {
  if (
    part.display?.read_only !== true ||
    isSidecarTraceResultTool(part.tool_name)
  ) {
    return undefined;
  }
  const decision = decisionForStep(part, decisions);
  if (
    toolDecisionLabel(
      part,
      decision,
      refusedWithoutDecision(part, decision),
    ) !== undefined ||
    resultLinkOf(part.result_details) !== undefined
  ) {
    return undefined;
  }
  return JSON.stringify([part.tool_name ?? "", stepLine(part, "done")]);
};

/** The counters a finished stretch's header shows. */
const summarizeSteps = (
  rows: TraceRow[],
  decisions: Record<string, ToolDecision>,
): TraceSummary => {
  const sources = new Map<string, TraceSummary["sources"][number]>();
  let thinking = 0;
  let steps = 0;
  let failed = 0;
  const count = (part: ToolUse) => {
    const source = counterSourceOf(part);
    const key = JSON.stringify([source.kind, source.name ?? ""]);
    const entry = sources.get(key);
    if (entry) {
      entry.count += 1;
    } else {
      sources.set(key, { key, kind: source.kind, name: source.name, count: 1 });
    }
    steps += 1;
  };
  const add = (row: TraceRow) => {
    switch (row.kind) {
      case "reasoning":
        thinking += 1;
        steps += 1;
        break;
      case "tool_use":
        count(row.part);
        if (
          row.part.status === "error" &&
          !notRunOf(row.part, decisionForStep(row.part, decisions))
        ) {
          failed += 1;
        }
        break;
      case "repeated":
        row.steps.forEach((step) => count(step.part));
        break;
      case "submission": {
        // The line says what the writing step holds: its thinking, reads and
        // part calls. A part sent again is already left out of its steps.
        const failedBefore = failed;
        row.steps.forEach(add);
        if (
          failed === failedBefore &&
          stepStatus(row, false, false) === "error"
        ) {
          failed += 1;
        }
        break;
      }
      case "tool_budget_approval":
        break;
    }
  };
  rows.forEach(add);
  return { sources: [...sources.values()], thinking, steps, failed };
};

export const Trace = ({
  parts,
  isStreaming,
  hasLaterContent,
  renderMarkdown,
  durationMs = null,
  hasError = false,
  toolDecisions = NO_DECISIONS,
  waitingCall,
}: TraceProps) => {
  const [display] = useActivityDisplay();
  const logicalSteps = useMemo(() => flattenToLogicalSteps(parts), [parts]);
  // Merged only once the message is finished, where the timeline remounts
  // anyway: a live row never turns into a growing "×N" row.
  const rows = useMemo<TraceRow[]>(
    () =>
      isStreaming
        ? logicalSteps
        : groupRepeatedReads(logicalSteps, (part) =>
            readMergeKey(part, toolDecisions),
          ),
    [logicalSteps, isStreaming, toolDecisions],
  );
  const { maskReasoningText } = useTraceFeature();
  // Hooks must run on every render path. The gap detector is internally
  // gated on streaming/hasLaterContent, so it returns false when irrelevant.
  const showThinkingPlaceholder = useThinkingGap(
    parts,
    isStreaming,
    hasLaterContent,
  );

  const isTraceActive = isStreaming && !hasLaterContent;
  const collapsible = !(isStreaming && display === "detailed");
  const summary = useMemo(
    () => (collapsible ? summarizeSteps(rows, toolDecisions) : undefined),
    [collapsible, rows, toolDecisions],
  );
  const latest =
    collapsible && isTraceActive ? latestRunningStep(logicalSteps) : undefined;
  const latestTool = latest?.kind === "tool_use" ? latest.part : undefined;
  const latestLine = useMemo(
    () => (latestTool ? stepLine(latestTool, "ask") : undefined),
    [latestTool],
  );

  if (logicalSteps.length === 0) return null;

  const timeline = (
    <TraceTimeline
      logicalSteps={rows}
      isTraceActive={isTraceActive}
      hasLaterContent={hasLaterContent}
      renderMarkdown={renderMarkdown}
      showDoneMarker={!isTraceActive}
      showThinkingPlaceholder={isTraceActive && showThinkingPlaceholder}
      maskReasoningText={maskReasoningText}
      toolDecisions={toolDecisions}
      waitingCall={waitingCall}
    />
  );
  // A single live step stays open; the stretch folds once a second joins it.
  if (!collapsible || (isTraceActive && rows.length < 2)) return timeline;

  const live = isStreaming
    ? liveActivityLabel(
        logicalSteps,
        hasLaterContent,
        waitingCall,
        latest,
        latestLine,
        maskReasoningText,
      )
    : undefined;
  return (
    <CollapsibleTrace
      key={isStreaming ? "streaming" : "finished"}
      durationMs={isStreaming ? null : durationMs}
      hasError={!isStreaming && hasError}
      liveLabel={live?.label}
      liveDetail={live?.detail}
      liveWaiting={live?.waiting}
      summary={summary}
    >
      {timeline}
    </CollapsibleTrace>
  );
};

function CollapsibleTrace({
  children,
  durationMs,
  hasError,
  liveLabel,
  liveDetail,
  liveWaiting,
  summary,
}: {
  children: ReactNode;
  durationMs: number | null;
  hasError: boolean;
  liveLabel?: string;
  liveDetail?: string;
  liveWaiting?: boolean;
  summary?: TraceSummary;
}) {
  const [isOpen, setIsOpen] = useState(false);

  return (
    <div className="my-2 min-w-0">
      <TraceClusterHeader
        durationMs={durationMs}
        hasError={hasError}
        liveLabel={liveLabel}
        liveDetail={liveDetail}
        liveWaiting={liveWaiting}
        summary={summary}
        isOpen={isOpen}
        onToggle={() => setIsOpen((prev) => !prev)}
      />
      <div inert={!isOpen}>
        <TraceCollapse isOpen={isOpen} instantWhenTall>
          {children}
        </TraceCollapse>
      </div>
    </div>
  );
}

interface TraceTimelineProps {
  logicalSteps: TraceRow[];
  isTraceActive: boolean;
  hasLaterContent: boolean;
  renderMarkdown: (text: string) => ReactNode;
  /** Whether to render the Done marker at the bottom. */
  showDoneMarker: boolean;
  /**
   * Whether to render the transient "Thinking…" placeholder between the last
   * step and the Done marker. Driven by `useThinkingGap` upstream.
   */
  showThinkingPlaceholder: boolean;
  /** When true, reasoning step titles and bodies are replaced with the mask label. */
  maskReasoningText: boolean;
  toolDecisions: Record<string, ToolDecision>;
  waitingCall: WaitingCall | undefined;
}

const TraceTimeline = ({
  logicalSteps,
  isTraceActive,
  hasLaterContent,
  renderMarkdown,
  showDoneMarker: wantsDoneMarker,
  showThinkingPlaceholder,
  maskReasoningText,
  toolDecisions,
  waitingCall,
}: TraceTimelineProps) => {
  // Read here rather than threaded from the parent: both the streaming and
  // the cold-load branch render this timeline, and only the cold-load one
  // could ever show an orphan — a prop would have to cross both for one.
  const isChatBusy = useIsCurrentChatBusy();
  // Merged reads are all finished successes.
  const statuses = logicalSteps.map((step, index) =>
    step.kind === "repeated"
      ? "done"
      : stepStatus(
          step,
          index === logicalSteps.length - 1,
          isTraceActive,
          isChatBusy,
          waitingCall?.toolCallId,
        ),
  );
  // A trace whose call the turn waits on has not ended, so it is not Done.
  const showDoneMarker = wantsDoneMarker && !statuses.includes("waiting");
  const placeholderIsLastNode = !showDoneMarker;

  return (
    <div className="min-w-0 py-1.5">
      <TraceConnector hasLine={false} />
      {logicalSteps.map((step, index) => {
        const isLastStep = index === logicalSteps.length - 1;
        // The rail line continues through whatever follows: the placeholder,
        // the Done marker, or both.
        const isLastNodeInTimeline =
          isLastStep && !showDoneMarker && !showThinkingPlaceholder;
        const status = statuses[index];
        const isCollapsed = !isLastStep || hasLaterContent;

        const stepNode = renderStep({
          step,
          status,
          isStreaming: isTraceActive,
          isCollapsed,
          isLastStep: isLastNodeInTimeline,
          renderMarkdown,
          maskReasoningText,
          toolDecisions,
          review: status === "waiting" ? waitingCall?.review : undefined,
          hasLaterContent,
          waitingCall,
        });

        return (
          <div key={step.key}>
            {stepNode}
            <TraceConnector hasLine={!isLastNodeInTimeline} />
          </div>
        );
      })}
      {showThinkingPlaceholder && (
        <>
          <TraceThinkingPlaceholder isLastNode={placeholderIsLastNode} />
          <TraceConnector hasLine={!placeholderIsLastNode} />
        </>
      )}
      {showDoneMarker && (
        <>
          <TraceDoneMarker />
          <TraceConnector hasLine={false} />
        </>
      )}
    </div>
  );
};

/**
 * Expand a contiguous run of trace-eligible parts into a flat list of logical
 * steps. Reasoning parts split on `**Header**\n\n` boundaries via
 * `parseReasoningSegments`; tool_use parts pass through 1:1, except the calls
 * of a submission written in parts, which become one step.
 */
export const flattenToLogicalSteps = (parts: TraceablePart[]): LogicalStep[] =>
  groupSubmissionSteps(stepsOf(parts));

const stepsOf = (parts: TraceablePart[]): LogicalStep[] => {
  const out: LogicalStep[] = [];
  parts.forEach((part, partIndex) => {
    switch (part.content_type) {
      case "reasoning": {
        const segments = parseReasoningSegments(part.text ?? "");
        segments.forEach((segment, segmentIndex) => {
          out.push({
            kind: "reasoning",
            key: `r-${partIndex}-${segmentIndex}`,
            segment,
          });
        });
        return;
      }
      case "tool_approval_request": {
        const { resolution } = approvalStopState(
          part,
          parts.slice(partIndex + 1),
        );
        if (resolution !== null) {
          out.push({
            // eslint-disable-next-line lingui/no-unlocalized-strings -- internal step kind
            kind: "tool_budget_approval",
            key: `b-${part.tool_call_id}-${partIndex}`,
            approvalStatus: resolution,
          });
        }
        return;
      }
      case "tool_approval":
      case "tool_rejection":
        return;
      case "tool_use":
        if (!part.tool_call_id) {
          return;
        }

        out.push({
          // eslint-disable-next-line lingui/no-unlocalized-strings
          kind: "tool_use",
          key: `t-${part.tool_call_id}`,
          part: part,
        });
        return;
      default: {
        const exhaustive: never = part;
        void exhaustive;
      }
    }
  });
  return out;
};

/**
 * A row that opens to the rows it groups: a submission written in parts, or
 * reads of one tool merged into one.
 */
const GroupStep = ({
  title,
  titleAfter,
  testId,
  status,
  isStreaming,
  isCollapsed,
  isLastStep,
  children,
}: BaseStepProps & {
  title: ReactNode;
  titleAfter?: ReactNode;
  testId: string;
  children?: ReactNode;
}) => (
  <div data-testid={testId} data-step-status={status}>
    <TraceStep
      // eslint-disable-next-line lingui/no-unlocalized-strings -- content discriminator
      railIcon={railIconFor("tool_use", status)}
      hasTrailingRailLine={!isLastStep}
      title={title}
      titleAfter={titleAfter}
      titleSlot={<ToolStatusPill status={status} />}
      autoCollapse={isCollapsed}
      isActive={status === "running" && isStreaming}
    >
      {children}
    </TraceStep>
  </div>
);

const nestedTimeline = (args: RenderStepArgs, steps: LogicalStep[]) => (
  <TraceTimeline
    logicalSteps={steps}
    isTraceActive={args.isStreaming}
    hasLaterContent={args.hasLaterContent}
    renderMarkdown={args.renderMarkdown}
    showDoneMarker={false}
    showThinkingPlaceholder={false}
    maskReasoningText={args.maskReasoningText}
    toolDecisions={args.toolDecisions}
    waitingCall={args.waitingCall}
  />
);

/** How many times a merged row's tool ran, and where. */
const RepeatCount = ({ step }: { step: RepeatedReads }) => {
  const count = step.steps.length;
  const source = rowSourceName(step.steps[0].part);
  return (
    <span className="font-normal text-theme-fg-muted">
      <span aria-hidden="true">
        {t({ id: "trace.step.repeat_count", message: `×${count}` })}
      </span>
      <span className="sr-only">
        {t({
          id: "trace.step.repeat_count.aria",
          message: plural(count, { one: "# call", other: "# calls" }),
        })}
      </span>
      {source && <TraceStepAside>{source}</TraceStepAside>}
    </span>
  );
};

interface RenderStepArgs {
  step: TraceRow;
  status: ReturnType<typeof stepStatus>;
  isStreaming: boolean;
  isCollapsed: boolean;
  isLastStep: boolean;
  renderMarkdown: (text: string) => ReactNode;
  maskReasoningText: boolean;
  toolDecisions: Record<string, ToolDecision>;
  /** Where the waiting step's review in the Erato desktop app stands. */
  review: SidecarReviewLink["state"] | undefined;
  hasLaterContent: boolean;
  waitingCall: WaitingCall | undefined;
}

/**
 * The decision that belongs beside this step.
 *
 * Usually the call's own id, which is what the decision part records. A
 * delegated task is the exception: the decision may have been taken on the
 * child's chat rather than on the parent's call, so the child this slot
 * dispatched is the second way in.
 */
const decisionForStep = (
  part: ToolUse & { content_type: "tool_use" },
  decisions: Record<string, ToolDecision | undefined>,
): ToolDecision | undefined => {
  // Own keys only: a call id like `constructor` must not find Object's.
  const decided = (key: string | null | undefined) =>
    typeof key === "string" && Object.hasOwn(decisions, key)
      ? decisions[key]
      : undefined;
  const byCall = decided(part.tool_call_id);
  if (byCall !== undefined || !isDelegationToolName(part.tool_name)) {
    return byCall;
  }
  return decided(parseDelegationEnvelope(part.output)?.delegateChatId);
};

const renderStep = (args: RenderStepArgs): ReactNode => {
  switch (args.step.kind) {
    case "tool_budget_approval": {
      const { approvalStatus } = args.step;
      const status = approvalStatus === "denied" ? "error" : "done";
      // eslint-disable-next-line lingui/no-unlocalized-strings -- content discriminator
      const railIcon = railIconFor("tool_approval_request", status);
      return (
        <TraceStep
          railIcon={railIcon}
          hasTrailingRailLine={!args.isLastStep}
          title={t({
            id: "trace.tool.budget_approval",
            message: "Tool-call budget",
          })}
          titleSlot={
            <ToolStatusPill status={status} approvalStatus={approvalStatus} />
          }
        />
      );
    }
    case "reasoning":
      return (
        <ReasoningStep
          segment={args.step.segment}
          status={args.status}
          isStreaming={args.isStreaming}
          isCollapsed={args.isCollapsed}
          isLastStep={args.isLastStep}
          renderMarkdown={args.renderMarkdown}
          maskReasoningText={args.maskReasoningText}
        />
      );
    case "submission":
      // While Erato writes, the step is only its line: the card shows the progress.
      return (
        <GroupStep
          title={t({
            id: "trace.submission.writing",
            message: "Writing the changes",
          })}
          testId="trace-submission-step"
          status={args.status}
          isStreaming={args.isStreaming}
          isCollapsed={args.isCollapsed}
          isLastStep={args.isLastStep}
        >
          {args.status === "running" || args.status === "waiting"
            ? undefined
            : nestedTimeline(args, args.step.steps)}
        </GroupStep>
      );
    case "repeated":
      return (
        <GroupStep
          title={stepLine(args.step.steps[0].part, "done")}
          titleAfter={<RepeatCount step={args.step} />}
          testId="trace-repeated-step"
          status={args.status}
          isStreaming={args.isStreaming}
          isCollapsed={args.isCollapsed}
          isLastStep={args.isLastStep}
        >
          {nestedTimeline(args, args.step.steps)}
        </GroupStep>
      );
    case "tool_use":
      return (
        <TraceToolUseStep
          part={args.step.part}
          status={args.status}
          isStreaming={args.isStreaming}
          isCollapsed={args.isCollapsed}
          isLastStep={args.isLastStep}
          decision={decisionForStep(args.step.part, args.toolDecisions)}
          review={args.review}
        />
      );
    default: {
      const exhaustive: never = args.step;
      void exhaustive;
      return null;
    }
  }
};

/**
 * Group consecutive trace-eligible content parts into runs, interleaved with
 * the non-trace parts (text, images, etc.). Used by `MessageContent` to render
 * a single `<Trace>` for each cluster, with text/images flowing inline between
 * clusters as the model's narrative.
 *
 * Returns objects in source order; each is either a single `ContentPart`
 * (non-trace) or a `Trace` cluster.
 */
export type TraceCluster =
  | {
      kind: "trace";
      parts: TraceablePart[];
      startIndex: number;
      /** The last content index the cluster covers, parts moved after it included. */
      endIndex: number;
    }
  | { kind: "passthrough"; part: ContentPart; index: number };

export type TraceClusterOptions = {
  /** Content indices of parts that render nothing. */
  hidden?: ReadonlySet<number>;
  /** Content indices of tool_use parts that draw something after their stretch. */
  pinned?: ReadonlySet<number>;
};

const isSettledCall = (part: TraceablePart) =>
  part.content_type !== "tool_use" ||
  part.status === "success" ||
  part.status === "error";

/**
 * Without options every part outside a trace ends its stretch. With them, a
 * hidden part joins the stretch before it, so only something drawn splits
 * the trace, except where the stretch draws something after itself or still
 * has a call running.
 */
export const groupIntoTraceClusters = (
  content: ContentPart[],
  { hidden, pinned }: TraceClusterOptions = {},
): TraceCluster[] => {
  const out: TraceCluster[] = [];
  const budgetRequestIds = new Set(
    content.flatMap((part) =>
      part.content_type === "tool_approval_request" &&
      part.kind === "tool_call_limit"
        ? [part.tool_call_id]
        : [],
    ),
  );
  // Text or a card between the calls of a submission in parts follows its one step.
  const span = submissionSpan(content);
  let deferred: TraceCluster[] = [];
  let buffer: TraceablePart[] = [];
  let bufferStart = 0;
  let bufferEnd = 0;
  // A pin arrives with a call's result, so a hidden part joins only a settled
  // stretch: a stretch already drawn never splits when a pin lands. The price
  // is that an unsettled stretch splits at hidden parts and may merge back
  // once its calls settle without a pin.
  let bufferPinned = false;
  let bufferSettled = true;

  const flush = () => {
    if (buffer.length > 0) {
      out.push({
        kind: "trace",
        parts: buffer,
        startIndex: bufferStart,
        endIndex:
          span && bufferStart <= span.from && bufferEnd >= span.from
            ? Math.max(bufferEnd, span.to)
            : bufferEnd,
      });
      buffer = [];
      bufferPinned = false;
      bufferSettled = true;
    }
    out.push(...deferred);
    deferred = [];
  };

  content.forEach((part, index) => {
    const isDecision =
      part.content_type === "tool_approval" ||
      part.content_type === "tool_rejection";
    const isBudgetDecision =
      isDecision && budgetRequestIds.has(part.tool_call_id);
    // Keep unresolved requests in the approval-card flow so their controls
    // remain visible. Once settled, the request and decision join the trace.
    const isPendingBudgetRequest =
      part.content_type === "tool_approval_request" &&
      part.kind === "tool_call_limit" &&
      approvalStopState(part, content.slice(index + 1)).resolution === null;
    if (
      (isTraceablePart(part) && !isDecision && !isPendingBudgetRequest) ||
      isBudgetDecision
    ) {
      if (buffer.length === 0) bufferStart = index;
      bufferEnd = index;
      buffer.push(part);
      bufferPinned ||= pinned?.has(index) === true;
      bufferSettled &&= isSettledCall(part);
      return;
    }
    if (
      hidden?.has(index) &&
      buffer.length > 0 &&
      !bufferPinned &&
      bufferSettled
    ) {
      bufferEnd = index;
      return;
    }
    if (span && index > span.from && index <= span.to) {
      deferred.push({ kind: "passthrough", part, index });
      return;
    }
    flush();
    out.push({ kind: "passthrough", part, index });
  });
  flush();

  return out;
};
