import { useXlsxViewerController, XlsxViewer } from "@extend-ai/react-xlsx";
import { t } from "@lingui/core/macro";
import { useState } from "react";

import { useTheme } from "@/components/providers/ThemeProvider";
import { Button } from "@/components/ui/Controls/Button";
import { Alert } from "@/components/ui/Feedback/Alert";
import { FilePreviewLoading } from "@/components/ui/FileUpload/FilePreviewLoading";
import { MoonIcon, SunIcon } from "@/components/ui/icons";

import type React from "react";

type XlsxTheme = "light" | "dark";

interface XlsxPreviewProps {
  filename: string;
  legacy: boolean;
  url: string;
}

export const XlsxPreview: React.FC<XlsxPreviewProps> = ({
  filename,
  legacy,
  url,
}) => {
  // Opens in whichever mode the app is resolved to; the toggle below then owns
  // it, so a light sheet inside a dark app stays reachable.
  const { effectiveTheme } = useTheme();
  const [xlsxTheme, setXlsxTheme] = useState<XlsxTheme>(effectiveTheme);
  const isDarkXlsxTheme = xlsxTheme === "dark";
  const controller = useXlsxViewerController({
    src: url,
    fileName: filename,
    readOnly: true,
    useWorker: false,
    skipXmlParsing: legacy,
  });
  const toggleXlsxThemeLabel = isDarkXlsxTheme
    ? t({
        id: "filePreview.xlsxTheme.useLight",
        message: "Use light spreadsheet theme",
      })
    : t({
        id: "filePreview.xlsxTheme.useDark",
        message: "Use dark spreadsheet theme",
      });

  return (
    <div
      className="xlsx-preview-theme flex h-[75vh] flex-col overflow-hidden rounded-md border border-[var(--theme-border-subtle)]"
      data-testid="file-preview-xlsx"
      data-xlsx-theme={xlsxTheme}
    >
      <div className="flex h-12 shrink-0 items-center justify-end border-b border-[var(--xlsx-preview-control-border)] bg-[var(--xlsx-preview-control-bg)] px-3">
        {legacy && (
          <div className="mr-auto flex min-w-0 gap-1 overflow-x-auto">
            {controller.tabs.map((tab, index) => (
              <Button
                key={tab.id}
                variant={
                  index === controller.activeTabIndex ? "secondary" : "ghost"
                }
                aria-pressed={index === controller.activeTabIndex}
                className="shrink-0"
                onClick={() => controller.setActiveTabIndex(index)}
              >
                {tab.name}
              </Button>
            ))}
          </div>
        )}
        <Button
          variant="icon-only"
          size="sm"
          aria-label={toggleXlsxThemeLabel}
          aria-pressed={isDarkXlsxTheme}
          className="border border-[var(--xlsx-preview-control-border)] bg-[var(--xlsx-preview-button-bg)] text-[var(--xlsx-preview-control-fg)] shadow-sm hover:bg-[var(--xlsx-preview-control-hover-bg)] hover:text-[var(--xlsx-preview-control-hover-fg)]"
          icon={
            isDarkXlsxTheme ? (
              <SunIcon className="size-4" />
            ) : (
              <MoonIcon className="size-4" />
            )
          }
          onClick={() =>
            setXlsxTheme((current) => (current === "dark" ? "light" : "dark"))
          }
        />
      </div>
      <div
        className="min-h-0 flex-1"
        // Read-only mode still follows links. Keep selection (pointer down)
        // but block click actions in the legacy grid. Sheet controls live above.
        onClickCapture={
          legacy
            ? (event) => {
                event.preventDefault();
                event.stopPropagation();
              }
            : undefined
        }
      >
        <XlsxViewer
          controller={controller}
          showImages={!legacy}
          enableContextMenu={legacy ? false : undefined}
          experimentalCanvas={!legacy}
          height="100%"
          readOnly
          isDark={isDarkXlsxTheme}
          showDefaultToolbar={false}
          fileTooLargeState={
            <Alert type="warning" className="m-4">
              {t({
                id: "filePreview.spreadsheetTooLarge",
                message:
                  "This spreadsheet exceeds the 25 MiB preview limit. Download it to view it.",
              })}
            </Alert>
          }
          loadingState={
            <div className="flex h-full min-h-[50vh] items-center justify-center">
              <FilePreviewLoading
                label={t({
                  id: "filePreview.xlsxLoading",
                  message: "Loading spreadsheet preview...",
                })}
                description=""
              />
            </div>
          }
          errorState={
            <div
              className="p-4 text-center"
              data-testid="file-preview-xlsx-error"
            >
              <Alert type="warning" className="mb-4">
                {t({
                  id: "filePreview.xlsxPreviewUnavailable",
                  message:
                    "Preview unavailable: this spreadsheet could not be loaded.",
                })}
              </Alert>
            </div>
          }
          emptyState={t({
            id: "filePreview.xlsxEmpty",
            message: "Spreadsheet preview is empty.",
          })}
        />
      </div>
    </div>
  );
};

// eslint-disable-next-line lingui/no-unlocalized-strings
XlsxPreview.displayName = "XlsxPreview";
