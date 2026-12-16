import { t } from "@lingui/core/macro";
import { useEffect, useMemo, useState } from "react";

import { fetchWithAuthRecovery } from "@/auth/authRecovery";
import { Button } from "@/components/ui/Controls/Button";
import { Alert } from "@/components/ui/Feedback/Alert";
import { FilePreviewLoading } from "@/components/ui/FileUpload/FilePreviewLoading";

import { copyTextToClipboard } from "./copySelectionText";
import { readTextPreview, type TextSource } from "./readTextPreview";

// FilePreviewContent keys this component by URL to reset source and copy state.
export function TextPreview({ url }: { url: string }) {
  const [source, setSource] = useState<TextSource | "error" | "loading">(
    "loading",
  );
  const [copied, setCopied] = useState<boolean>();

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    void fetchWithAuthRecovery(() => fetch(url, { signal }), "file-preview")
      .then(readTextPreview)
      .then((result) => {
        if (!signal.aborted) setSource(result);
      })
      .catch(() => {
        if (!signal.aborted) setSource("error");
      });
    return () => controller.abort();
  }, [url]);

  // Keep the gutter a single text node even for logs with thousands of lines.
  const lineNumbers = useMemo(() => {
    if (typeof source === "string" || !source.text) return "";
    const count = source.text.split(/\r\n?|\n/).length;
    return Array.from({ length: count }, (_, i) => i + 1).join("\n");
  }, [source]);

  if (source === "loading") return <FilePreviewLoading />;
  if (source === "error") {
    return (
      <Alert type="warning">{t`Unable to preview this file as text.`}</Alert>
    );
  }
  if (!source.text) return <Alert type="info">{t`This file is empty.`}</Alert>;

  return (
    <div className="flex min-h-0 min-w-0 flex-col gap-3">
      <div className="flex items-center justify-end gap-2">
        <span role="status" className="text-sm text-theme-fg-secondary">
          {copied === undefined
            ? null
            : copied
              ? t`Copied`
              : t`Could not copy text. Select it and copy manually.`}
        </span>
        <Button
          variant="secondary"
          onClick={() => {
            void copyTextToClipboard(source.text).then(setCopied);
          }}
        >
          {source.truncated ? t`Copy visible text` : t`Copy text`}
        </Button>
      </div>
      <div
        // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- allow keyboard scrolling of long lines
        tabIndex={0}
        data-ui="text-preview-scroll"
        className="max-h-[60vh] overflow-auto"
      >
        {source.truncated && (
          <Alert
            type="info"
            className="sticky left-0 mb-3"
          >{t`Showing only the first 256 KiB. Download the file for the full text.`}</Alert>
        )}
        <div className="flex w-max min-w-full font-mono text-sm">
          <span
            aria-hidden="true"
            className="sticky left-0 shrink-0 select-none whitespace-pre border-r border-theme-border bg-theme-bg-primary px-3 text-right text-theme-fg-secondary"
          >
            {lineNumbers}
          </span>
          <pre className="select-text whitespace-pre pl-3 font-mono text-sm text-theme-fg-primary">
            {source.text}
          </pre>
        </div>
      </div>
    </div>
  );
}
