import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ThemeProvider } from "@/components/providers/ThemeProvider";

import { FilePreviewContent } from "./FilePreviewContent";
import { copyTextToClipboard } from "./copySelectionText";
import { readTextPreview, TEXT_PREVIEW_BYTES } from "./readTextPreview";

vi.mock("./copySelectionText", () => ({ copyTextToClipboard: vi.fn() }));

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("readTextPreview", () => {
  it("handles a BOM, a split emoji and an exact fit", async () => {
    const input = "\uFEFF🙂" + "x".repeat(TEXT_PREVIEW_BYTES - 7);
    const bytes = new TextEncoder().encode(input);
    const response = new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(bytes.slice(0, 5));
          controller.enqueue(bytes.slice(5));
          controller.close();
        },
      }),
    );
    expect(await readTextPreview(response)).toEqual({
      text: input.slice(1),
      truncated: false,
    });
  });

  it("cancels the stream and omits a partial final character", async () => {
    const cancel = vi.fn();
    const prefix = "x".repeat(TEXT_PREVIEW_BYTES - 2);
    const response = new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode(prefix + "🙂"));
        },
        cancel,
      }),
    );
    expect(await readTextPreview(response)).toEqual({
      text: prefix,
      truncated: true,
    });
    expect(cancel).toHaveBeenCalledOnce();
  });

  it.each(["zip\0data", new Uint8Array([0xff])])(
    "rejects non-text content",
    async (input) => {
      await expect(readTextPreview(new Response(input))).rejects.toThrow();
    },
  );
});

const preview = (filename: string) => (
  <ThemeProvider enableCustomTheme={false}>
    <FilePreviewContent filename={filename} url={filename} />
  </ThemeProvider>
);

describe("text preview", () => {
  it.each([
    ["broken.xml", "\t<script>alert(1)</script>\r\n  <img src='no'>🙂"],
    ["broken.json", '{\n  "test": [1,'],
  ])("preserves %s as inert source", async (name, input) => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(input)),
    );
    vi.mocked(copyTextToClipboard).mockResolvedValueOnce(false);
    const { container } = render(preview(name));
    fireEvent.click(await screen.findByRole("button", { name: "Copy text" }));
    expect(container.querySelector("pre")?.textContent).toBe(input);
    expect(container.querySelector("pre *")).toBeNull();
    expect(copyTextToClipboard).toHaveBeenCalledWith(input);
    expect(await screen.findByText(/Could not copy/)).toBeInTheDocument();
  });

  it("numbers blank lines and CRLF lines without copying the gutter", async () => {
    const input = "alpha\r\n\r\nbeta\ngamma";
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(input)),
    );
    vi.mocked(copyTextToClipboard).mockResolvedValueOnce(true);
    const { container } = render(preview("notes.txt"));
    const button = await screen.findByRole("button", { name: "Copy text" });
    expect(button.querySelector('[data-slot="icon"] svg')).toBeInTheDocument();
    fireEvent.click(button);
    const gutter = container.querySelector("pre")?.previousElementSibling;
    expect(gutter?.textContent).toBe("1\n2\n3\n4");
    expect(gutter).toHaveAttribute("aria-hidden", "true");
    expect(gutter).toHaveClass("select-none");
    expect(copyTextToClipboard).toHaveBeenLastCalledWith(input);
    expect(screen.queryByText("Copied")).toBeNull();
  });

  it("copies only the displayed prefix of a long line", async () => {
    const prefix = "x".repeat(TEXT_PREVIEW_BYTES);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(prefix + "!")),
    );
    vi.mocked(copyTextToClipboard).mockResolvedValueOnce(true);
    const { container } = render(preview("long.txt"));
    fireEvent.click(
      await screen.findByRole("button", { name: "Copy visible text" }),
    );
    expect(container.querySelector("pre")?.textContent).toBe(prefix);
    expect(copyTextToClipboard).toHaveBeenCalledWith(prefix);
    expect(screen.queryByText("Copied")).toBeNull();
  });

  it("aborts pending requests when switching files and shows an empty state", async () => {
    const fetchFile = vi
      .fn<typeof fetch>()
      .mockImplementationOnce(() => new Promise(() => {}))
      .mockResolvedValueOnce(new Response(""));
    vi.stubGlobal("fetch", fetchFile);
    const { rerender } = render(preview("first.py"));
    rerender(preview("empty.txt"));
    expect(await screen.findByText("This file is empty.")).toBeInTheDocument();
    expect(fetchFile.mock.calls[0][1]?.signal?.aborted).toBe(true);
  });
});

describe("HTML preview", () => {
  it("uses the same bytes for preview and literal source and resets on file change", async () => {
    const input = "<h1>Title</h1><script>alert(1)</script>";
    const fetchFile = vi.fn(async () => new Response(input));
    vi.stubGlobal("fetch", fetchFile);
    const { container, rerender } = render(preview("one.html"));
    const frame = await screen.findByTitle("HTML preview");
    expect(frame).toHaveAttribute("sandbox", "");
    expect(frame.getAttribute("srcdoc")).not.toContain("<script>");
    fireEvent.click(screen.getByRole("tab", { name: "Source" }));
    expect(container.querySelector("pre")?.textContent).toBe(input);
    expect(container.querySelector("pre *")).toBeNull();
    expect(fetchFile).toHaveBeenCalledOnce();
    rerender(preview("two.htm"));
    expect(await screen.findByTitle("HTML preview")).toBeInTheDocument();
  });

  it("never renders a truncated HTML prefix", async () => {
    const cap = 5 * 1024 * 1024;
    const prefix = "<h1>Report</h1>".padEnd(cap);
    expect((await readTextPreview(new Response(prefix), cap)).truncated).toBe(
      false,
    );
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(prefix + "!")),
    );
    const { container } = render(preview("large.html"));
    expect(await screen.findByRole("tab", { name: "Preview" })).toBeDisabled();
    expect(screen.getByText(/first 5 MiB/)).toBeInTheDocument();
    expect(container.querySelector("iframe")).toBeNull();
    expect(container.querySelector("pre")?.textContent.length).toBe(cap);
  });

  it("falls back to source on excessive nesting", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("<div>".repeat(110) + "Bottom")),
    );
    render(preview("deep.html"));
    expect(
      await screen.findByText(/No safe static preview/),
    ).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Preview" })).toBeDisabled();
  });

  it("handles a failed response without mounting a frame", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("error", { status: 403 })),
    );
    const { container } = render(preview("failed.html"));
    expect(await screen.findByText(/Unable to preview/)).toBeInTheDocument();
    expect(container.querySelector("iframe")).toBeNull();
  });
});
