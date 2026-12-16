import { t } from "@lingui/core/macro";
import { useEffect, useId, useMemo, useState } from "react";

import { fetchWithAuthRecovery } from "@/auth/authRecovery";
import { Button } from "@/components/ui/Controls/Button";
import { TabRail } from "@/components/ui/Controls/TabRail";
import { Alert } from "@/components/ui/Feedback/Alert";
import { FilePreviewLoading } from "@/components/ui/FileUpload/FilePreviewLoading";

import { copyTextToClipboard } from "./copySelectionText";
import { readTextPreview, type TextSource } from "./readTextPreview";

import type { HtmlPreviewResult } from "@/utils/file/buildHtmlPreview";

type PreviewSource = TextSource & { document?: HtmlPreviewResult };

const HTML_PREVIEW_BYTES = 5 * 1024 * 1024;

// FilePreviewContent keys this component by URL to reset source and copy state.
export function TextPreview({
  url,
  html = false,
}: {
  url: string;
  html?: boolean;
}) {
  const [source, setSource] = useState<PreviewSource | "error" | "loading">(
    "loading",
  );

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    void fetchWithAuthRecovery(() => fetch(url, { signal }), "file-preview")
      .then((response) =>
        readTextPreview(response, html ? HTML_PREVIEW_BYTES : undefined),
      )
      .then(async (result) => {
        if (!html || result.truncated || !result.text) return result;
        try {
          const { buildHtmlPreview } = await import(
            // eslint-disable-next-line lingui/no-unlocalized-strings
            "@/utils/file/buildHtmlPreview"
          );
          if (signal.aborted) return result;
          return { ...result, document: buildHtmlPreview(result.text) };
        } catch {
          // A failed parser or chunk load still leaves the original source.
          return result;
        }
      })
      .then((result) => {
        if (!signal.aborted) setSource(result);
      })
      .catch(() => {
        if (!signal.aborted) setSource("error");
      });
    return () => controller.abort();
  }, [url, html]);

  if (source === "loading") return <FilePreviewLoading />;
  if (source === "error") {
    return (
      <Alert type="warning">{t`Unable to preview this file as text.`}</Alert>
    );
  }
  if (!source.text) return <Alert type="info">{t`This file is empty.`}</Alert>;

  return html ? (
    <HtmlPreview source={source} />
  ) : (
    <SourcePanel source={source} />
  );
}

function HtmlPreview({ source }: { source: PreviewSource }) {
  const panelId = useId();
  const previewId = useId();
  const sourceId = useId();
  const [tab, setTab] = useState<"preview" | "source">(
    source.document ? "preview" : "source",
  );
  return (
    <div className="flex min-h-0 flex-col gap-3">
      <TabRail<"preview" | "source">
        aria-label={t`HTML attachment`}
        value={tab}
        onChange={setTab}
        options={[
          {
            value: "preview",
            id: previewId,
            panelId,
            label: t`Preview`,
            disabled: !source.document,
          },
          {
            value: "source",
            id: sourceId,
            panelId,
            label: t`Source`,
          },
        ]}
      />
      <div
        role="tabpanel"
        id={panelId}
        aria-labelledby={tab === "preview" ? previewId : sourceId}
        className="flex min-h-0 flex-col"
      >
        {tab === "preview" && source.document ? (
          <>
            {source.document.blockedContent && (
              <Alert type="info" role="status" className="mb-3 shrink-0">
                {t`Some content was blocked for safety. This preview may look different or lack interactive features.`}
              </Alert>
            )}
            <iframe
              title={t`HTML preview`}
              sandbox=""
              referrerPolicy="no-referrer"
              srcDoc={source.document.srcDoc}
              className="h-[60vh] min-h-0 w-full bg-white"
            />
          </>
        ) : (
          <SourcePanel source={source} html />
        )}
      </div>
    </div>
  );
}

function SourcePanel({
  source,
  html = false,
}: {
  source: PreviewSource;
  html?: boolean;
}) {
  const [copied, setCopied] = useState<boolean>();
  // Keep the gutter a single text node even for logs with thousands of lines.
  const lineNumbers = useMemo(() => {
    // A multi-MiB HTML file can contain millions of blank lines. Skip the
    // optional gutter before allocating a number for every one of them.
    let count = 1;
    const newline = /\r\n?|\n/g;
    while (newline.test(source.text)) {
      count++;
      if (html && count > 50_000) return "";
    }
    return Array.from({ length: count }, (_, i) => i + 1).join("\n");
  }, [source, html]);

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
        {html && !source.truncated && !source.document && (
          <Alert
            type="warning"
            className="mb-3"
          >{t`No safe static preview is available. Showing the original source.`}</Alert>
        )}
        {source.truncated && (
          <Alert type="info" className="sticky left-0 mb-3">
            {html
              ? t`Showing only the first 5 MiB. Download the file for the full HTML.`
              : t`Showing only the first 256 KiB. Download the file for the full text.`}
          </Alert>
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
