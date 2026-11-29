import { t } from "@lingui/core/macro";
import { useCallback, useEffect, useRef, useState } from "react";

import {
  copyErrorReportLabel,
  useFrontendErrorReport,
} from "@/hooks/ui/useFrontendErrorReport";

import { Button } from "../Controls/Button";
import { CheckIcon, CopyIcon } from "../icons";

import type { ErrorReportOptions } from "@/hooks/ui/useFrontendErrorReport";

export interface CopyErrorButtonProps {
  error?: unknown;
  report?: string | null;
  reportOptions?: ErrorReportOptions;
  className?: string;
  iconOnly?: boolean;
}

export function CopyErrorButton({
  error,
  report,
  reportOptions,
  className,
  iconOnly = false,
}: CopyErrorButtonProps) {
  const [isCopied, setIsCopied] = useState(false);
  const resetTimerRef = useRef<number | null>(null);
  const errorReport = useFrontendErrorReport(error, reportOptions, report);

  useEffect(
    () => () => {
      if (resetTimerRef.current !== null) {
        window.clearTimeout(resetTimerRef.current);
      }
    },
    [],
  );

  const handleCopy = useCallback(async () => {
    if (!errorReport) {
      return;
    }

    await navigator.clipboard.writeText(errorReport);
    setIsCopied(true);
    if (resetTimerRef.current !== null) {
      window.clearTimeout(resetTimerRef.current);
    }
    resetTimerRef.current = window.setTimeout(() => setIsCopied(false), 2000);
  }, [errorReport]);

  if (!errorReport) {
    return null;
  }

  return (
    <Button
      variant={iconOnly ? "icon-only" : "secondary"}
      size="sm"
      className={className}
      icon={
        isCopied ? (
          <CheckIcon className="size-4" />
        ) : (
          <CopyIcon className="size-4" />
        )
      }
      onClick={() => void handleCopy()}
      aria-label={t({
        id: "chat.message.error.copy_report.aria",
        message: "Copy error report",
      })}
      title={iconOnly ? copyErrorReportLabel() : undefined}
    >
      {!iconOnly &&
        (isCopied
          ? t({
              id: "chat.message.error.copy_report.copied",
              message: "Copied",
            })
          : copyErrorReportLabel())}
    </Button>
  );
}
