import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PptxPreview } from "./PptxPreview";

import type { ReactPptxViewerProps } from "@extend-ai/react-pptx";

vi.mock("@extend-ai/react-pptx", () => ({
  setWasmSource: vi.fn(),
  ReactPptxViewer: (props: ReactPptxViewerProps) => (
    <div
      data-testid="mock-react-pptx-viewer"
      data-mode={props.mode}
      data-show-toolbar={String(props.showToolbar)}
      data-show-thumbnails={String(props.showThumbnails)}
      data-width={props.width === undefined ? undefined : String(props.width)}
    />
  ),
}));
vi.mock("@extend-ai/react-pptx/pptx_wasm_bg.wasm?url", () => ({
  default: "/pptx_wasm_bg.wasm",
}));
vi.mock("@extend-ai/react-pptx/styles.css", () => ({}));

const PREVIEW_URL = "https://files.example.com/download/hiring-process.pptx";

let containerWidth = 0;
const resizeCallbacks: Array<() => void> = [];

function resizeContainer(width: number) {
  containerWidth = width;
  act(() => {
    resizeCallbacks.forEach((callback) => callback());
  });
}

describe("PptxPreview", () => {
  beforeEach(() => {
    Object.defineProperty(HTMLElement.prototype, "clientWidth", {
      configurable: true,
      get(this: HTMLElement) {
        return this.dataset.testid === "file-preview-pptx" ? containerWidth : 0;
      },
    });
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: () => void) {
          resizeCallbacks.push(callback);
        }
        observe() {}
        disconnect() {}
      },
    );
  });

  afterEach(() => {
    Reflect.deleteProperty(HTMLElement.prototype, "clientWidth");
    vi.unstubAllGlobals();
    resizeCallbacks.length = 0;
    containerWidth = 0;
  });

  it("keeps the thumbnail strip beside the slide in a wide layout", () => {
    containerWidth = 860;
    render(<PptxPreview url={PREVIEW_URL} />);

    expect(screen.getByTestId("file-preview-pptx")).toHaveAttribute(
      "data-pptx-layout",
      "wide",
    );
    const viewer = screen.getByTestId("mock-react-pptx-viewer");
    expect(viewer).toHaveAttribute("data-show-thumbnails", "true");
    expect(viewer).not.toHaveAttribute("data-width");
  });

  it("shows the slide alone at task-pane width, with the page arrows", () => {
    containerWidth = 340;
    render(<PptxPreview url={PREVIEW_URL} />);

    expect(screen.getByTestId("file-preview-pptx")).toHaveAttribute(
      "data-pptx-layout",
      "narrow",
    );
    const viewer = screen.getByTestId("mock-react-pptx-viewer");
    expect(viewer).toHaveAttribute("data-show-thumbnails", "false");
    expect(viewer).toHaveAttribute("data-show-toolbar", "true");
    expect(viewer).toHaveAttribute("data-mode", "slide");
    expect(viewer).toHaveAttribute("data-width", "340");
  });

  it("follows the container when it is resized across the breakpoint", () => {
    containerWidth = 860;
    render(<PptxPreview url={PREVIEW_URL} />);
    const viewer = screen.getByTestId("mock-react-pptx-viewer");

    resizeContainer(400);
    expect(viewer).toHaveAttribute("data-show-thumbnails", "false");
    expect(viewer).toHaveAttribute("data-width", "400");

    resizeContainer(360);
    expect(viewer).toHaveAttribute("data-width", "360");

    resizeContainer(900);
    expect(viewer).toHaveAttribute("data-show-thumbnails", "true");
    expect(viewer).not.toHaveAttribute("data-width");
  });

  it("keeps the narrower width when the scrollbar it brought in goes away", () => {
    containerWidth = 384;
    render(<PptxPreview url={PREVIEW_URL} />);
    const viewer = screen.getByTestId("mock-react-pptx-viewer");

    resizeContainer(373);
    resizeContainer(384);
    expect(viewer).toHaveAttribute("data-width", "373");

    resizeContainer(373);
    resizeContainer(384);
    expect(viewer).toHaveAttribute("data-width", "373");

    resizeContainer(390);
    expect(viewer).toHaveAttribute("data-width", "390");
  });

  it("does not flip between the layouts when a scrollbar toggles at the breakpoint", () => {
    containerWidth = 646;
    render(<PptxPreview url={PREVIEW_URL} />);
    const preview = screen.getByTestId("file-preview-pptx");
    const viewer = screen.getByTestId("mock-react-pptx-viewer");
    expect(preview).toHaveAttribute("data-pptx-layout", "wide");

    resizeContainer(635);
    resizeContainer(646);
    expect(preview).toHaveAttribute("data-pptx-layout", "narrow");
    expect(viewer).toHaveAttribute("data-width", "635");
  });

  it("follows a resize back to the earlier width when it is more than a scrollbar", () => {
    containerWidth = 400;
    render(<PptxPreview url={PREVIEW_URL} />);
    const viewer = screen.getByTestId("mock-react-pptx-viewer");

    resizeContainer(360);
    resizeContainer(400);
    expect(viewer).toHaveAttribute("data-width", "400");
  });
});
