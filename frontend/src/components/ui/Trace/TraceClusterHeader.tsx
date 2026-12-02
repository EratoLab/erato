import { t } from "@lingui/core/macro";
import clsx from "clsx";

import { ChevronRightIcon } from "@/components/ui/icons";

import { formatThinkingDuration } from "./hooks/useThinkingDuration";

interface TraceClusterHeaderProps {
  /** Total trace duration in ms (or null if unknown). */
  durationMs: number | null;
  /** When true, label shifts to "Stopped after Xs" / "Stopped". */
  hasError?: boolean;
  /** Whether the timeline below is currently expanded. */
  isOpen: boolean;
  liveLabel?: string;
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

export const TraceClusterHeader = ({
  durationMs,
  hasError = false,
  isOpen,
  liveLabel,
  onToggle,
}: TraceClusterHeaderProps) => {
  const label = liveLabel ?? buildLabel(durationMs, hasError);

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
      <span className="truncate font-medium">{label}</span>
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
