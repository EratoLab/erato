import { t } from "@lingui/core/macro";
import { useMemo } from "react";

import { useErrorReportFeature } from "@/providers/FeatureConfigProvider";
import { renderFrontendErrorReport } from "@/utils/errorReport";

import type { FrontendErrorReportOptions } from "@/utils/errorReport";

export type ErrorReportOptions = Omit<
  FrontendErrorReportOptions,
  "template" | "environment" | "platform"
>;

/**
 * The report a person can copy for an error, as the server's settings
 * write it; null where they turn copying off or there is nothing to report.
 */
export function useFrontendErrorReport(
  error: unknown,
  reportOptions?: ErrorReportOptions,
  report?: string | null,
): string | null {
  const config = useErrorReportFeature();
  const text = useMemo(
    () =>
      report ??
      (error === undefined
        ? null
        : renderFrontendErrorReport(error, {
            ...reportOptions,
            template: config.errorReportTemplate,
            environment: config.environment,
            platform: config.platform,
          })),
    [config, error, report, reportOptions],
  );
  return config.showCopyErrorReport ? text : null;
}

export const copyErrorReportLabel = (): string =>
  t({ id: "chat.message.error.copy_report", message: "Copy error report" });
