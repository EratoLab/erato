import { ReactPptxViewer, setWasmSource } from "@extend-ai/react-pptx";
import pptxWasmUrl from "@extend-ai/react-pptx/pptx_wasm_bg.wasm?url";
import "@extend-ai/react-pptx/styles.css";
import { t } from "@lingui/core/macro";
import clsx from "clsx";
import { useLayoutEffect, useRef, useState } from "react";

import { Alert } from "@/components/ui/Feedback/Alert";
import { FilePreviewLoading } from "@/components/ui/FileUpload/FilePreviewLoading";

import type React from "react";

interface PptxPreviewProps {
  url: string;
}

setWasmSource(pptxWasmUrl);

// Below this the thumbnail strip leaves the slide too little room, as in an
// Office task pane.
const NARROW_PREVIEW_WIDTH = 640;
// Wider than any classic scrollbar.
const SCROLLBAR_ALLOWANCE = 24;

// The preview's height follows its width, so a scrollbar it adds to a
// scrolling ancestor narrows it, and the shorter preview then drops that
// scrollbar. Widening back to where that shrink started would loop forever.
function useContainerWidth(ref: React.RefObject<HTMLElement | null>): number {
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    let current = 0;
    let widthBeforeShrink = 0;
    const measure = () => {
      const next = element.clientWidth;
      if (next === current) return;
      if (next === widthBeforeShrink && next - current <= SCROLLBAR_ALLOWANCE) {
        return;
      }
      widthBeforeShrink = next < current ? current : 0;
      current = next;
      setWidth(next);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref]);
  return width;
}

export const PptxPreview: React.FC<PptxPreviewProps> = ({ url }) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const containerWidth = useContainerWidth(containerRef);
  const isNarrow = containerWidth > 0 && containerWidth < NARROW_PREVIEW_WIDTH;

  return (
    <div
      ref={containerRef}
      className={clsx(
        "pptx-preview-theme overflow-hidden rounded-md",
        !isNarrow && "h-[75vh]",
      )}
      data-testid="file-preview-pptx"
      data-pptx-layout={isNarrow ? "narrow" : "wide"}
    >
      <ReactPptxViewer
        source={url}
        mode="slide"
        height="100%"
        showToolbar
        showThumbnails={!isNarrow}
        // The viewer fits the slide only when it rebuilds its renderer, which
        // a changed `width` triggers; without it a resized pane keeps the old fit.
        width={isNarrow ? containerWidth : undefined}
        renderLoading={() => (
          <FilePreviewLoading
            label={t({
              id: "filePreview.pptxLoading",
              message: "Loading presentation preview...",
            })}
            description=""
          />
        )}
        renderError={() => (
          <div
            className="p-4 text-center"
            data-testid="file-preview-pptx-error"
          >
            <Alert type="warning" className="mb-4">
              {t({
                id: "filePreview.pptxPreviewUnavailable",
                message:
                  "Preview unavailable: this presentation could not be loaded.",
              })}
            </Alert>
          </div>
        )}
        emptyState={t({
          id: "filePreview.pptxEmpty",
          message: "Presentation preview is empty.",
        })}
      />
    </div>
  );
};

// eslint-disable-next-line lingui/no-unlocalized-strings
PptxPreview.displayName = "PptxPreview";
