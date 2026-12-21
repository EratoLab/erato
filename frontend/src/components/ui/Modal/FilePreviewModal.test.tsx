import { readFileSync } from "node:fs";

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ThemeProvider } from "@/components/providers/ThemeProvider";
import { OutlookSourceNavigationProvider } from "@/providers/OutlookSourceNavigationProvider";
import {
  fileFetch,
  installHostShell,
  removeHostShell,
} from "@/test/hostShellStub";
import { FileTypeUtil } from "@/utils/fileTypes";

import { FilePreviewModal } from "./FilePreviewModal";

import type { FileUploadItem } from "@/lib/generated/v1betaApi/v1betaApiSchemas";
import type React from "react";

// PDFium needs a worker and WebAssembly, neither of which jsdom provides.
vi.mock("@/components/ui/FilePreview/PdfPreview", () => ({
  PdfPreview: ({ url }: { url: string }) => (
    <div data-testid="file-preview-pdf" data-url={url} />
  ),
}));

vi.mock("@/components/ui/FilePreview/DocxPreview", async () => {
  const { useEffect, useState } = await import("react");
  return {
    DocxPreview: ({ url }: { url: string }) => {
      const [loaded, setLoaded] = useState(false);
      useEffect(() => {
        const controller = new AbortController();
        void fetch(url, { signal: controller.signal }).then(() =>
          setLoaded(true),
        );
        return () => controller.abort();
      }, [url]);
      return loaded ? <div data-testid="mock-react-docx-viewer" /> : null;
    },
  };
});

vi.mock("@/components/ui/FilePreview/PptxPreview", () => ({
  PptxPreview: ({ url }: { url: string }) => (
    <div data-source={url} data-testid="mock-react-pptx-viewer" />
  ),
}));

vi.mock("@/components/ui/FilePreview/XlsxPreview", () => ({
  XlsxPreview: ({ url }: { url: string }) => (
    <div data-src={url} data-testid="mock-react-xlsx-viewer" />
  ),
}));

const makeFile = (overrides: Partial<FileUploadItem> = {}): FileUploadItem => ({
  id: "file_123",
  filename: "shared-report.pdf",
  download_url: "https://files.example.com/shared-report.pdf",
  preview_url: "https://files.example.com/preview/shared-report.pdf",
  file_contents_unavailable_missing_permissions: false,
  is_sharepoint_file: false,
  file_capability: FileTypeUtil.createMockFileCapability("shared-report.pdf"),
  ...overrides,
});

const renderWithTheme = (ui: React.ReactElement) =>
  render(<ThemeProvider enableCustomTheme={false}>{ui}</ThemeProvider>);

describe("FilePreviewModal", () => {
  it("offers a saved source on a reloaded file and withholds it without file permission", () => {
    const file = makeFile({
      outlook_provenance: {
        version: 1,
        origins: [
          {
            topLevelParent: {
              external_ids: [{ key: "ews_id", value: "saved-parent" }],
            },
          },
        ],
      },
    });
    const renderFile = (missingPermissions: boolean) => (
      <ThemeProvider enableCustomTheme={false}>
        <OutlookSourceNavigationProvider
          navigator={{ canOpen: () => true, open: vi.fn() }}
        >
          <FilePreviewModal
            isOpen
            onClose={vi.fn()}
            file={{
              ...file,
              file_contents_unavailable_missing_permissions: missingPermissions,
            }}
          />
        </OutlookSourceNavigationProvider>
      </ThemeProvider>
    );
    const { rerender } = render(renderFile(false));
    expect(
      screen.getByRole("button", { name: "Open in Outlook" }),
    ).toBeInTheDocument();
    rerender(renderFile(true));
    expect(
      screen.queryByRole("button", { name: "Open in Outlook" }),
    ).not.toBeInTheDocument();
  });
  it("previews PDF files from the preview URL", async () => {
    renderWithTheme(
      <FilePreviewModal isOpen={true} onClose={vi.fn()} file={makeFile()} />,
    );

    expect(await screen.findByTestId("file-preview-pdf")).toHaveAttribute(
      "data-url",
      "https://files.example.com/preview/shared-report.pdf",
    );
    expect(document.querySelector('[data-ui="modal-shell"]')).toHaveClass(
      "max-w-4xl",
    );
  });

  it("states the caller's reason instead of blaming the file type", () => {
    renderWithTheme(
      <FilePreviewModal
        isOpen={true}
        onClose={vi.fn()}
        file={makeFile({ preview_url: null })}
        notPreviewableReason="This file is too large to preview here."
      />,
    );

    expect(
      screen.getByText("This file is too large to preview here."),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("Preview is not available for this file type."),
    ).not.toBeInTheDocument();
  });

  it("falls back to the file-type message with no reason given", () => {
    renderWithTheme(
      <FilePreviewModal
        isOpen={true}
        onClose={vi.fn()}
        file={makeFile({ preview_url: null })}
      />,
    );

    expect(
      screen.getByText("Preview is not available for this file type."),
    ).toBeInTheDocument();
  });

  it("previews DOCX files from the preview URL", async () => {
    global.fetch = vi.fn(async () => {
      return {
        ok: true,
        arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer,
      } as Response;
    });

    renderWithTheme(
      <FilePreviewModal
        isOpen={true}
        onClose={vi.fn()}
        file={makeFile({
          filename: "meeting-notes.docx",
          download_url: "https://files.example.com/download/meeting-notes.docx",
          preview_url: "https://files.example.com/preview/meeting-notes.docx",
          file_capability:
            FileTypeUtil.createMockFileCapability("meeting-notes.docx"),
        })}
      />,
    );

    await screen.findByTestId("mock-react-docx-viewer");

    expect(global.fetch).toHaveBeenCalledWith(
      "https://files.example.com/preview/meeting-notes.docx",
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
  });

  it("reaches the transcript renderer for a stored .md", () => {
    const fetchMock = vi.fn(() =>
      Promise.resolve({
        ok: true,
        status: 200,
        text: () => Promise.resolve("# not a transcript\n"),
      } as unknown as Response),
    );
    vi.stubGlobal("fetch", fetchMock);

    // Regression: this modal keeps its own allow-list, separate from
    // FilePreviewContent's routing. A type the renderer can draw but this gate
    // omits never reaches it — the user gets "not available" instead.
    renderWithTheme(
      <FilePreviewModal
        isOpen={true}
        onClose={vi.fn()}
        file={makeFile({
          filename: "teams-chats-2.md",
          download_url: "https://files.example.com/download/teams-chats-2.md",
          preview_url: "https://files.example.com/preview/teams-chats-2.md",
          file_capability:
            FileTypeUtil.createMockFileCapability("teams-chats-2.md"),
        })}
      />,
    );

    // The transcript renderer fetches the file; that request is the proof it
    // was reached. (The Download button renders in both branches, so its
    // presence says nothing either way.)
    expect(
      screen.queryByText(/Preview is not available for this file type/i),
    ).toBeNull();
    expect(fetchMock).toHaveBeenCalledWith(
      "https://files.example.com/preview/teams-chats-2.md",
    );
  });

  it("keeps the original XLS available when the preview URL is missing", () => {
    renderWithTheme(
      <FilePreviewModal
        isOpen
        onClose={vi.fn()}
        file={makeFile({
          filename: "sales.xls",
          preview_url: null,
          download_url: "/download/sales.xls",
          file_capability: FileTypeUtil.createMockFileCapability("sales.xls"),
        })}
      />,
    );

    expect(screen.queryByTestId("mock-react-xlsx-viewer")).toBeNull();
    expect(screen.getByRole("button", { name: "Download File" })).toBeEnabled();
  });

  it.each(["xls", "xlsx"])(
    "previews %s files from the preview URL",
    async (extension) => {
      const filename = `budget.${extension}`;
      renderWithTheme(
        <FilePreviewModal
          isOpen={true}
          onClose={vi.fn()}
          file={makeFile({
            filename,
            download_url: `https://files.example.com/download/${filename}`,
            preview_url: `https://files.example.com/preview/${filename}`,
            file_capability: FileTypeUtil.createMockFileCapability(filename),
          })}
        />,
      );

      expect(
        await screen.findByTestId("mock-react-xlsx-viewer"),
      ).toHaveAttribute(
        "data-src",
        `https://files.example.com/preview/${filename}`,
      );
    },
  );

  it("previews PPTX files from the preview URL", async () => {
    renderWithTheme(
      <FilePreviewModal
        isOpen={true}
        onClose={vi.fn()}
        file={makeFile({
          filename: "roadmap.pptx",
          download_url: "https://files.example.com/download/roadmap.pptx",
          preview_url: "https://files.example.com/preview/roadmap.pptx",
          file_capability:
            FileTypeUtil.createMockFileCapability("roadmap.pptx"),
        })}
      />,
    );

    expect(await screen.findByTestId("mock-react-pptx-viewer")).toHaveAttribute(
      "data-source",
      "https://files.example.com/preview/roadmap.pptx",
    );
    expect(document.querySelector('[data-ui="modal-shell"]')).toHaveClass(
      "max-w-7xl",
    );
  });

  it("previews presentation files when the MIME type identifies them", async () => {
    renderWithTheme(
      <FilePreviewModal
        isOpen={true}
        onClose={vi.fn()}
        file={makeFile({
          filename: "download",
          preview_url: "https://files.example.com/preview/roadmap",
          file_capability: {
            ...FileTypeUtil.createMockFileCapability("roadmap.pptx"),
            mime_types: [
              "application/vnd.openxmlformats-officedocument.presentationml.presentation",
            ],
          },
        })}
      />,
    );

    expect(await screen.findByTestId("mock-react-pptx-viewer")).toHaveAttribute(
      "data-source",
      "https://files.example.com/preview/roadmap",
    );
  });

  it("previews XLSX files when the MIME type identifies a spreadsheet", async () => {
    renderWithTheme(
      <FilePreviewModal
        isOpen={true}
        onClose={vi.fn()}
        file={makeFile({
          filename: "download",
          preview_url: "https://files.example.com/preview/budget",
          file_capability: {
            ...FileTypeUtil.createMockFileCapability("budget.xlsx"),
            mime_types: [
              "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            ],
          },
        })}
      />,
    );

    expect(await screen.findByTestId("mock-react-xlsx-viewer")).toHaveAttribute(
      "data-src",
      "https://files.example.com/preview/budget",
    );
  });

  describe("Download File", () => {
    const csv = () =>
      makeFile({
        filename: "cities.csv",
        download_url: "https://storage.example.com/cities.csv?sig=1",
        preview_url: "/api/v1beta/files/file_123/preview",
        file_capability: FileTypeUtil.createMockFileCapability("cities.csv"),
      });

    afterEach(() => {
      removeHostShell();
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    });

    it.each([
      ["project", /Files in archive: 6/],
      ["empty", /This ZIP archive is empty/],
      ["partial", /Showing 1000 of 1001 files/],
      ["corrupt", /Unable to read the archive/],
      ["oversized", /25 MiB/],
    ] as const)(
      "keeps the original ZIP downloadable for %s",
      async (name, notice) => {
        const file = makeFile({
          filename: "bundle.zip",
          preview_url: "/preview",
          download_url: "/bundle.zip",
          file_capability: FileTypeUtil.createMockFileCapability("bundle.zip"),
        });
        vi.stubGlobal(
          "fetch",
          vi.fn(async () =>
            name === "oversized"
              ? new Response("", { headers: { "Content-Length": "30000000" } })
              : new Response(
                  new Uint8Array(
                    readFileSync(
                      `../e2e-tests/test-files/zip-preview/${name}.zip`,
                    ),
                  ),
                ),
          ),
        );
        const open = vi.spyOn(window, "open").mockReturnValue(null);
        renderWithTheme(
          <FilePreviewModal isOpen onClose={vi.fn()} file={file} />,
        );
        expect(await screen.findByText(notice)).toBeInTheDocument();
        fireEvent.click(screen.getByRole("button", { name: "Download File" }));
        expect(open).toHaveBeenCalledExactlyOnceWith("/bundle.zip", "_blank");
      },
    );

    it.each([
      [500, "", /Unable to preview/],
      [200, 'a,"unfinished', /Unable to parse CSV/],
      [200, "a".repeat(262145), /Showing only/],
    ] as const)(
      "keeps the full download after preview (HTTP %i)",
      async (status, body, notice) => {
        vi.stubGlobal(
          "fetch",
          vi.fn(async () => new Response(body, { status })),
        );
        const open = vi.spyOn(window, "open").mockReturnValue(null);
        renderWithTheme(
          <FilePreviewModal isOpen onClose={vi.fn()} file={csv()} />,
        );

        expect(await screen.findByText(notice)).toBeInTheDocument();
        expect(fetch).toHaveBeenCalledWith(
          csv().preview_url,
          expect.anything(),
        );
        const download = screen.getByRole("button", { name: "Download File" });
        const footer = document.querySelector('[data-ui="modal-footer"]');
        expect(footer).toContainElement(download);
        expect(footer).not.toContainElement(screen.getByText(notice));
        fireEvent.click(download);

        expect(open).toHaveBeenCalledExactlyOnceWith(
          "https://storage.example.com/cities.csv?sig=1",
          "_blank",
        );
      },
    );

    it("hands the file, read from the server's preview, to a host app", async () => {
      const open = vi.spyOn(window, "open").mockReturnValue(null);
      const fetchSpy = fileFetch("city\nBern\n", "text/csv");
      fetchSpy.mockResolvedValueOnce(new Response("city\nBern\n"));
      vi.stubGlobal("fetch", fetchSpy);
      const request = installHostShell({ files: 1 });
      renderWithTheme(
        <FilePreviewModal isOpen onClose={vi.fn()} file={csv()} />,
      );

      fireEvent.click(screen.getByRole("button", { name: "Download File" }));

      await waitFor(() => {
        expect(request).toHaveBeenCalledExactlyOnceWith(
          "files.save",
          expect.objectContaining({
            fileName: "cities.csv",
            contentType: "text/csv",
            data: globalThis.btoa("city\nBern\n"),
          }),
        );
      });
      expect(fetchSpy).toHaveBeenCalledWith(
        "/api/v1beta/files/file_123/preview",
        expect.anything(),
      );
      expect(open).not.toHaveBeenCalled();
    });
  });

  it("shows a permission warning instead of preview actions for inaccessible files", () => {
    renderWithTheme(
      <FilePreviewModal
        isOpen={true}
        onClose={vi.fn()}
        file={makeFile({
          download_url: "",
          preview_url: undefined,
          file_contents_unavailable_missing_permissions: true,
        })}
      />,
    );

    expect(
      screen.getByText(
        "This file is unavailable because you do not have permission to access it.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Download File" }),
    ).not.toBeInTheDocument();
    expect(document.querySelector('[data-ui="modal-footer"]')).toBeNull();
    expect(screen.queryByTestId("file-preview-pdf")).not.toBeInTheDocument();
  });

  it("titles a file by the name its caller supplies, else its filename", () => {
    const { rerender } = renderWithTheme(
      <FilePreviewModal isOpen onClose={vi.fn()} file={makeFile()} />,
    );
    expect(
      screen.getByRole("dialog", { name: "Preview: shared-report.pdf" }),
    ).toBeInTheDocument();

    rerender(
      <ThemeProvider enableCustomTheme={false}>
        <FilePreviewModal
          isOpen
          onClose={vi.fn()}
          file={
            {
              ...makeFile({ filename: "teams-file-1a2b3c4d-roadmap-q1.pdf" }),
              displayName: "roadmap-q1.pdf",
            } as FileUploadItem
          }
        />
      </ThemeProvider>,
    );
    expect(
      screen.getByRole("dialog", { name: "Preview: roadmap-q1.pdf" }),
    ).toBeInTheDocument();
  });

  describe("a staged recording", () => {
    const recording = (audio_transcription: Record<string, unknown>) =>
      makeFile({
        filename: "audio-recording-20261020-1200.wav",
        preview_url: undefined,
        file_capability: FileTypeUtil.createMockFileCapability(
          "audio-recording-20261020-1200.wav",
        ),
        audio_transcription,
      });

    const section = () =>
      document.querySelector<HTMLElement>(
        '[data-ui="file-preview-audio-transcription"]',
      );

    it("shows its status and the transcript so far", () => {
      renderWithTheme(
        <FilePreviewModal
          isOpen
          onClose={vi.fn()}
          file={recording({
            status: "processing",
            chunks: [
              { status: "completed", end_ms: 20_000, transcript: "Hello" },
              { status: "pending", end_ms: 42_000 },
            ],
          })}
        />,
      );
      expect(section()).toHaveAttribute("data-status", "transcribing");
      expect(section()).toHaveTextContent("Transcribing · 0:42");
      expect(screen.getByTestId("message-audio-transcript")).toHaveTextContent(
        "Hello",
      );
    });

    it("says where the transcript will appear while there is none", () => {
      renderWithTheme(
        <FilePreviewModal
          isOpen
          onClose={vi.fn()}
          file={recording({ status: "uploading" })}
        />,
      );
      expect(section()).toHaveTextContent(
        "The transcript appears here once it is ready.",
      );
      expect(screen.queryByTestId("message-audio-transcript")).toBeNull();
    });

    it("shows the error of a failed one", () => {
      renderWithTheme(
        <FilePreviewModal
          isOpen
          onClose={vi.fn()}
          file={recording({ status: "failed", error: "Provider timed out." })}
        />,
      );
      expect(section()).toHaveTextContent("Couldn't transcribe");
      expect(section()).toHaveTextContent("Provider timed out.");
      expect(section()).not.toHaveTextContent(
        "The transcript appears here once it is ready.",
      );
    });

    it("adds nothing for any other file", () => {
      renderWithTheme(
        <FilePreviewModal isOpen onClose={vi.fn()} file={makeFile()} />,
      );
      expect(section()).toBeNull();
    });
  });
});
