import { plural, t } from "@lingui/core/macro";
import clsx from "clsx";

import { SpinnerIcon } from "@/components/ui/Feedback/SpinnerIcon";
import {
  BrainIcon,
  ChevronRightIcon,
  HourglassIcon,
} from "@/components/ui/icons";
import { stepCountLabel } from "@/lib/trace/stepCount";

import { ToolSourceIcon } from "./ToolSourceIcon";
import { formatThinkingDuration } from "./hooks/useThinkingDuration";

import type { ToolSourceKind } from "@/lib/toolCallGist/toolName";
import type { ReactNode } from "react";

/** What a finished stretch did, counted per source. */
export type TraceSummary = {
  sources: {
    key: string;
    kind: ToolSourceKind;
    name?: string;
    count: number;
  }[];
  thinking: number;
  steps: number;
  failed: number;
};

interface TraceClusterHeaderProps {
  /** Total trace duration in ms (or null if unknown). */
  durationMs: number | null;
  /** When true, label shifts to "Stopped after Xs" / "Stopped". */
  hasError?: boolean;
  /** Whether the timeline below is currently expanded. */
  isOpen: boolean;
  liveLabel?: string;
  /** Shown after the live label, never announced: it changes too often. */
  liveDetail?: string;
  /** The live step waits on a device rather than running. */
  liveWaiting?: boolean;
  /**
   * Replaces "Thought for …" once the stretch has tool calls; while it runs,
   * its counts follow the live label.
   */
  summary?: TraceSummary;
  /** Toggle handler. */
  onToggle: () => void;
}

const buildLabel = (durationMs: number | null, hasError: boolean): string => {
  const formatted = formatThinkingDuration(durationMs);

  if (hasError) {
    return formatted
      ? t({
          id: "trace.header.stopped_after",
          message: `Stopped after ${formatted}`,
        })
      : t({ id: "trace.header.stopped", message: "Stopped" });
  }
  return formatted
    ? t({
        id: "trace.header.thought_for",
        message: `Thought for ${formatted}`,
      })
    : t({ id: "trace.header.thought", message: "Thought" });
};

const sourceAria = ({
  name,
  count,
}: TraceSummary["sources"][number]): string => {
  return name === undefined
    ? t({
        id: "trace.summary.tool.aria",
        message: plural(count, {
          one: "# tool step",
          other: "# tool steps",
        }),
      })
    : t({
        id: "trace.summary.source.aria",
        message: plural(count, {
          one: `${name}: # step`,
          other: `${name}: # steps`,
        }),
      });
};

const thinkingAria = (count: number) =>
  t({
    id: "trace.summary.thinking.aria",
    message: plural(count, {
      one: "# thinking step",
      other: "# thinking steps",
    }),
  });

const failedLabel = (failed: number) =>
  t({
    id: "trace.summary.failed",
    message: plural(failed, { one: "# failed", other: "# failed" }),
  });

const Dot = () => (
  <span aria-hidden="true" className="px-1.5 text-theme-fg-muted">
    ·
  </span>
);

/**
 * One line that never wraps: the sources and thinking clip at the pane's
 * edge, while the totals after them always stay in view.
 */
const SummaryLine = ({
  summary,
  durationMs,
  live = false,
}: {
  summary: TraceSummary;
  durationMs: number | null;
  /** Counts that grow with every step: shown, never announced. */
  live?: boolean;
}) => {
  const duration = formatThinkingDuration(durationMs);
  const lead: { key: string; node: ReactNode }[] = summary.sources.map(
    (source) => ({
      key: source.key,
      node: (
        <>
          <span aria-hidden="true">
            <ToolSourceIcon
              kind={source.kind}
              className="mr-1 inline-block size-3.5 align-[-0.15em]"
            />
            {source.name !== undefined && (
              <span dir="auto" className="[unicode-bidi:isolate]">
                {source.name}{" "}
              </span>
            )}
            {source.count}
          </span>
          <span className="sr-only">{sourceAria(source)}</span>
        </>
      ),
    }),
  );
  if (summary.thinking > 0) {
    lead.push({
      key: "thinking",
      node: (
        <>
          <span aria-hidden="true">
            <BrainIcon className="mr-1 inline-block size-3.5 align-[-0.15em]" />
            {summary.thinking}
          </span>
          <span className="sr-only">{thinkingAria(summary.thinking)}</span>
        </>
      ),
    });
  }
  const tail: { key: string; node: ReactNode }[] = [];
  // With one counter the total only repeats it.
  if (live || summary.sources.length > 1 || summary.thinking > 0) {
    tail.push({ key: "steps", node: stepCountLabel(summary.steps) });
  }
  if (duration) tail.push({ key: "duration", node: duration });
  if (summary.failed > 0) {
    tail.push({
      key: "failed",
      node: (
        <span className="text-theme-error-fg">
          {failedLabel(summary.failed)}
        </span>
      ),
    });
  }
  return (
    <span
      className="flex min-w-0 items-center whitespace-nowrap font-medium"
      aria-hidden={live || undefined}
      data-testid={live ? "trace-live-counts" : "trace-summary"}
    >
      {lead.length > 0 && (
        <span className="min-w-0 truncate">
          {lead.map(({ key, node }, index) => (
            <span key={key}>
              {index > 0 && <Dot />}
              {node}
            </span>
          ))}
        </span>
      )}
      {tail.length > 0 && (
        <span className="shrink-0">
          {tail.map(({ key, node }, index) => (
            <span key={key}>
              {(index > 0 || lead.length > 0) && <Dot />}
              {node}
            </span>
          ))}
        </span>
      )}
    </span>
  );
};

export const TraceClusterHeader = ({
  durationMs,
  hasError = false,
  isOpen,
  liveLabel,
  liveDetail,
  liveWaiting = false,
  summary,
  onToggle,
}: TraceClusterHeaderProps) => {
  const showsSummary =
    liveLabel === undefined &&
    !hasError &&
    summary !== undefined &&
    summary.sources.length > 0;

  const chevron = (
    <ChevronRightIcon
      aria-hidden="true"
      className={clsx(
        "size-3 shrink-0 text-theme-fg-muted transition-transform",
        isOpen ? "rotate-90" : "rotate-0",
      )}
    />
  );
  const buttonClass = clsx(
    "pill-geometry flex max-w-full gap-2 px-3 py-1 text-sm",
    "text-theme-fg-secondary transition-colors hover:text-theme-fg-primary",
    "cursor-pointer",
  );

  if (liveLabel !== undefined) {
    // The stretch so far on top, what runs now underneath.
    return (
      <button
        type="button"
        aria-expanded={isOpen}
        onClick={onToggle}
        className={clsx(buttonClass, "flex-col items-start gap-0.5")}
      >
        {summary !== undefined && summary.steps > 0 && (
          <span className="flex w-full min-w-0 items-center gap-2">
            <SummaryLine summary={summary} durationMs={null} live />
            {chevron}
          </span>
        )}
        <span
          className="flex min-w-0 max-w-full items-center gap-1.5"
          data-testid="trace-live-step"
        >
          {liveWaiting ? (
            <HourglassIcon
              aria-hidden="true"
              className="size-3.5 shrink-0 text-theme-fg-muted"
            />
          ) : (
            <SpinnerIcon size="sm" aria-hidden="true" className="shrink-0" />
          )}
          <span className="min-w-0 truncate">{liveLabel}</span>
          {liveDetail && (
            <span
              aria-hidden="true"
              dir="auto"
              className="min-w-0 shrink-[999] truncate text-theme-fg-muted [unicode-bidi:isolate]"
              data-testid="trace-live-detail"
              title={liveDetail}
            >
              {liveDetail}
            </span>
          )}
          {(summary === undefined || summary.steps === 0) && chevron}
        </span>
      </button>
    );
  }

  return (
    <button
      type="button"
      aria-expanded={isOpen}
      onClick={onToggle}
      className={clsx(buttonClass, "items-center")}
    >
      {showsSummary ? (
        <SummaryLine summary={summary} durationMs={durationMs} />
      ) : (
        <span className="min-w-0 truncate font-medium">
          {buildLabel(durationMs, hasError)}
        </span>
      )}
      {chevron}
    </button>
  );
};
