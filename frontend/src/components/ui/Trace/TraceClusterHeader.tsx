import { plural, t } from "@lingui/core/macro";
import clsx from "clsx";

import { BrainIcon, ChevronRightIcon } from "@/components/ui/icons";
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
  const items: { key: string; node: ReactNode }[] = summary.sources.map(
    (source) => ({
      key: source.key,
      node: (
        <span className="inline-flex min-w-0 items-center gap-1">
          <span aria-hidden="true" className="contents">
            <ToolSourceIcon kind={source.kind} className="size-3.5" />
            {source.name !== undefined && (
              <span
                dir="auto"
                className="min-w-0 max-w-48 truncate [unicode-bidi:isolate]"
                title={source.name}
              >
                {source.name}
              </span>
            )}
            <span>{source.count}</span>
          </span>
          <span className="sr-only">{sourceAria(source)}</span>
        </span>
      ),
    }),
  );
  if (summary.thinking > 0) {
    items.push({
      key: "thinking",
      node: (
        <span className="inline-flex items-center gap-1">
          <span aria-hidden="true" className="contents">
            <BrainIcon className="size-3.5 shrink-0" />
            <span>{summary.thinking}</span>
          </span>
          <span className="sr-only">{thinkingAria(summary.thinking)}</span>
        </span>
      ),
    });
  }
  // With one counter the total only repeats it.
  if (live || summary.sources.length > 1 || summary.thinking > 0) {
    items.push({ key: "steps", node: stepCountLabel(summary.steps) });
  }
  if (duration) items.push({ key: "duration", node: duration });
  if (summary.failed > 0) {
    items.push({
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
      className={clsx(
        "flex min-w-0 flex-wrap items-center gap-x-2",
        live ? "text-theme-fg-muted" : "font-medium",
      )}
      aria-hidden={live || undefined}
      data-testid={live ? "trace-live-counts" : "trace-summary"}
    >
      {items.map(({ key, node }, index) => (
        // The separator stays with its item, so a wrapped row never starts
        // or ends with a lone dot.
        <span
          key={key}
          className="inline-flex min-w-0 items-center gap-x-2 whitespace-nowrap"
        >
          {index > 0 && (
            <span aria-hidden="true" className="text-theme-fg-muted">
              ·
            </span>
          )}
          {node}
        </span>
      ))}
    </span>
  );
};

export const TraceClusterHeader = ({
  durationMs,
  hasError = false,
  isOpen,
  liveLabel,
  liveDetail,
  summary,
  onToggle,
}: TraceClusterHeaderProps) => {
  const showsSummary =
    liveLabel === undefined &&
    !hasError &&
    summary !== undefined &&
    summary.sources.length > 0;

  return (
    <button
      type="button"
      aria-expanded={isOpen}
      onClick={onToggle}
      className={clsx(
        "pill-geometry flex max-w-full items-center gap-2 px-3 py-1 text-sm",
        "text-theme-fg-secondary transition-colors hover:text-theme-fg-primary",
        "cursor-pointer",
      )}
    >
      {showsSummary ? (
        <SummaryLine summary={summary} durationMs={durationMs} />
      ) : liveLabel === undefined ? (
        <span className="min-w-0 truncate font-medium">
          {buildLabel(durationMs, hasError)}
        </span>
      ) : (
        // The counts wrap below the live line when the pane is narrow.
        <span className="flex min-w-0 flex-wrap items-center gap-x-2">
          <span className="flex min-w-0 max-w-full items-center gap-2">
            <span className="min-w-0 truncate font-medium">{liveLabel}</span>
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
          </span>
          {summary !== undefined && summary.steps > 0 && (
            <SummaryLine summary={summary} durationMs={null} live />
          )}
        </span>
      )}
      <ChevronRightIcon
        aria-hidden="true"
        className={clsx(
          "size-3 shrink-0 text-theme-fg-muted transition-transform",
          isOpen ? "rotate-90" : "rotate-0",
        )}
      />
    </button>
  );
};
