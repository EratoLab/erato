import { ReactPptxViewer, setWasmSource } from "@extend-ai/react-pptx";
import pptxWasmUrl from "@extend-ai/react-pptx/pptx_wasm_bg.wasm?url";
import "@extend-ai/react-pptx/styles.css";
import { t } from "@lingui/core/macro";
import { useLayoutEffect, useRef, useState } from "react";

import { Alert } from "@/components/ui/Feedback/Alert";
import { FilePreviewLoading } from "@/components/ui/FileUpload/FilePreviewLoading";
import { useResponsive } from "@/hooks/useResponsive";

import type { ParsedPresentation } from "@extend-ai/react-pptx";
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

// The viewer's frame, from @extend-ai/react-pptx's styles.css (recheck on an
// upgrade). globals.css pins the strip and the gutter to these values.
const VIEWER_BORDERS = 2;
const TOOLBAR_HEIGHT = 48;
const THUMBNAIL_STRIP_WIDTH = 184;
const SLIDE_GUTTER = 24;
// As tall as the other previews.
const MAX_WINDOW_HEIGHT_SHARE = 0.75;
const MIN_SLIDE_WIDTH = 160;
const EMU_PER_CSS_PIXEL = 9525;

interface SlideSize {
  width: number;
  height: number;
}

// A 16:9 slide, until the presentation reports its own size.
const DEFAULT_SLIDE_SIZE: SlideSize = { width: 1280, height: 720 };

function naturalSlideSize(presentation: ParsedPresentation): SlideSize | null {
  const { widthEmu, heightEmu } = presentation.document.size;
  const width = widthEmu / EMU_PER_CSS_PIXEL;
  const height = heightEmu / EMU_PER_CSS_PIXEL;
  return width > 0 && height > 0 && Number.isFinite(width / height)
    ? { width, height }
    : null;
}

// The viewer fits a slide to its width only and never enlarges it, so the
// width is capped where the slide would outgrow the window.
function wideViewerSize(
  containerWidth: number,
  windowHeight: number,
  slide: SlideSize,
): { width: number; slideAreaHeight: number } {
  const aspectRatio = slide.width / slide.height;
  const frameWidth = VIEWER_BORDERS + THUMBNAIL_STRIP_WIDTH + 2 * SLIDE_GUTTER;
  const frameHeight = VIEWER_BORDERS + TOOLBAR_HEIGHT + 2 * SLIDE_GUTTER;
  const roomWidth = Math.min(
    containerWidth - frameWidth,
    (windowHeight * MAX_WINDOW_HEIGHT_SHARE - frameHeight) * aspectRatio,
  );
  const slideWidth = Math.floor(
    Math.min(Math.max(MIN_SLIDE_WIDTH, roomWidth), slide.width),
  );
  return {
    width: slideWidth + frameWidth,
    slideAreaHeight: Math.ceil(slideWidth / aspectRatio) + 2 * SLIDE_GUTTER,
  };
}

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
  const { height: windowHeight } = useResponsive();
  const [slideSize, setSlideSize] = useState(DEFAULT_SLIDE_SIZE);
  const isNarrow = containerWidth > 0 && containerWidth < NARROW_PREVIEW_WIDTH;
  const wideSize =
    containerWidth > 0 && !isNarrow
      ? wideViewerSize(containerWidth, windowHeight, slideSize)
      : undefined;

  return (
    <div
      ref={containerRef}
      className="pptx-preview-theme"
      style={
        {
          "--pptx-strip-width": `${THUMBNAIL_STRIP_WIDTH}px`,
          "--pptx-slide-gutter": `${SLIDE_GUTTER}px`,
        } as React.CSSProperties
      }
      data-testid="file-preview-pptx"
      data-pptx-layout={isNarrow ? "narrow" : "wide"}
    >
      <ReactPptxViewer
        className="mx-auto overflow-hidden rounded-md"
        source={url}
        mode="slide"
        height={wideSize?.slideAreaHeight ?? "100%"}
        showToolbar
        showThumbnails={!isNarrow}
        // The viewer fits the slide only when it rebuilds its renderer, which
        // a changed `width` triggers; without it a resized pane keeps the old fit.
        width={wideSize?.width ?? (isNarrow ? containerWidth : undefined)}
        onLoad={(presentation) => {
          const size = naturalSlideSize(presentation);
          if (size) setSlideSize(size);
        }}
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
