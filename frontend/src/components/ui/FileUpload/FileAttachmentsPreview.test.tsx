import { I18nProvider } from "@lingui/react";
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ThemeProvider } from "@/components/providers/ThemeProvider";
import { messages as enMessages } from "@/locales/en/messages.json";

import { FileAttachmentsPreview } from "./FileAttachmentsPreview";
import { StagedAttachmentRowContext } from "./stagedAttachmentRow";
import { ComposerContextArea } from "../Chat/ComposerContext/ComposerContextArea";

import type { FileUploadItem } from "@/lib/generated/v1betaApi/v1betaApiSchemas";
import type { Messages } from "@lingui/core";

async function renderWithProviders(ui: React.ReactElement) {
  const { i18n } = await import("@lingui/core");
  i18n.load("en", enMessages as unknown as Messages);
  i18n.activate("en");

  return render(
    <I18nProvider i18n={i18n}>
      <ThemeProvider
        enableCustomTheme={false}
        initialThemeMode="light"
        persistThemeMode={false}
      >
        {ui}
      </ThemeProvider>
    </I18nProvider>,
  );
}

const file = (
  id: string,
  filename: string,
  previewUrl?: string,
): FileUploadItem =>
  ({
    id,
    filename,
    download_url: `https://example.invalid/${id}`,
    preview_url: previewUrl,
  }) as FileUploadItem;

describe("FileAttachmentsPreview", () => {
  it("renders one tile per attached file", async () => {
    await renderWithProviders(
      <FileAttachmentsPreview
        attachedFiles={[file("1", "spec.pdf"), file("2", "notes.txt")]}
        maxFiles={5}
        onRemoveFile={vi.fn()}
        onRemoveAllFiles={vi.fn()}
      />,
    );

    expect(screen.getByText("spec.pdf")).toBeInTheDocument();
    expect(screen.getByText("notes.txt")).toBeInTheDocument();
  });

  it("labels each tile with its extension rather than its type family", async () => {
    // .csv and .xlsx are both "Spreadsheet"; the extension is what tells them
    // apart at tile size.
    await renderWithProviders(
      <FileAttachmentsPreview
        attachedFiles={[file("1", "revenue.csv"), file("2", "revenue.xlsx")]}
        maxFiles={5}
        onRemoveFile={vi.fn()}
        onRemoveAllFiles={vi.fn()}
      />,
    );

    expect(screen.getByText("CSV")).toBeInTheDocument();
    expect(screen.getByText("XLSX")).toBeInTheDocument();
  });

  it("renders a thumbnail for an image that has a preview URL", async () => {
    await renderWithProviders(
      <FileAttachmentsPreview
        attachedFiles={[
          file("1", "shot.png", "https://example.invalid/preview/1"),
        ]}
        maxFiles={5}
        onRemoveFile={vi.fn()}
        onRemoveAllFiles={vi.fn()}
      />,
    );

    expect(screen.getByRole("img", { name: "shot.png" })).toHaveAttribute(
      "src",
      "https://example.invalid/preview/1",
    );
  });

  it("does not point an <img> at a non-image that has a preview URL", async () => {
    // Every upload carries a preview_url, including PDFs — it proxies raw
    // bytes rather than a rendered thumbnail.
    await renderWithProviders(
      <FileAttachmentsPreview
        attachedFiles={[
          file("1", "report.pdf", "https://example.invalid/preview/1"),
        ]}
        maxFiles={5}
        onRemoveFile={vi.fn()}
        onRemoveAllFiles={vi.fn()}
      />,
    );

    expect(screen.queryByRole("img")).not.toBeInTheDocument();
    expect(screen.getByText("report.pdf")).toBeInTheDocument();
  });

  it("removes the file the remove button belongs to", async () => {
    const onRemoveFile = vi.fn();
    await renderWithProviders(
      <FileAttachmentsPreview
        attachedFiles={[file("1", "spec.pdf"), file("2", "notes.txt")]}
        maxFiles={5}
        onRemoveFile={onRemoveFile}
        onRemoveAllFiles={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /Remove notes\.txt/ }));

    expect(onRemoveFile).toHaveBeenCalledExactlyOnceWith("2");
  });

  it("keeps the bulk remove out of the way while the list is short", async () => {
    await renderWithProviders(
      <FileAttachmentsPreview
        attachedFiles={[file("1", "spec.pdf"), file("2", "notes.txt")]}
        maxFiles={5}
        onRemoveFile={vi.fn()}
        onRemoveAllFiles={vi.fn()}
      />,
    );

    expect(
      screen.queryByRole("button", { name: /Remove all/ }),
    ).not.toBeInTheDocument();
  });

  it("offers a bulk remove once the list is long enough to need one", async () => {
    const onRemoveAllFiles = vi.fn();
    await renderWithProviders(
      <FileAttachmentsPreview
        attachedFiles={[
          file("1", "spec.pdf"),
          file("2", "notes.txt"),
          file("3", "data.csv"),
        ]}
        maxFiles={5}
        onRemoveFile={vi.fn()}
        onRemoveAllFiles={onRemoveAllFiles}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /Remove all/ }));

    expect(onRemoveAllFiles).toHaveBeenCalledOnce();
  });

  it("shows the staged count against the host's limit", async () => {
    // The staged area caps and scrolls, so the count is what tells the user
    // there is more attached than is visible.
    await renderWithProviders(
      <FileAttachmentsPreview
        attachedFiles={[
          file("1", "spec.pdf"),
          file("2", "notes.txt"),
          file("3", "data.csv"),
        ]}
        maxFiles={50}
        onRemoveFile={vi.fn()}
        onRemoveAllFiles={vi.fn()}
      />,
    );

    expect(screen.getByText("3/50")).toBeInTheDocument();
  });

  it("counts files staged elsewhere against the limit", async () => {
    await renderWithProviders(
      <FileAttachmentsPreview
        attachedFiles={[
          file("1", "spec.pdf"),
          file("2", "notes.txt"),
          file("3", "data.csv"),
        ]}
        stagedCount={5}
        maxFiles={5}
        onRemoveFile={vi.fn()}
        onRemoveAllFiles={vi.fn()}
      />,
    );

    expect(screen.getByText("3 files · 5/5")).toBeInTheDocument();
    // "Remove all" takes only the files shown here and says so.
    expect(
      screen.getByRole("button", { name: "Remove all: 3 files" }),
    ).toHaveTextContent("Remove all");
  });

  it("renders nothing when there is nothing attached", async () => {
    const { container } = await renderWithProviders(
      <FileAttachmentsPreview
        attachedFiles={[]}
        maxFiles={5}
        onRemoveFile={vi.fn()}
        onRemoveAllFiles={vi.fn()}
      />,
    );

    expect(container).toBeEmptyDOMElement();
  });
});

it("wires custom tiles in attachment order and retains the bulk controls", async () => {
  const files = [
    file("doc", "spec.pdf"),
    file("photo", "shot.png", "blob:shot"),
    file("notes", "notes.txt"),
  ];
  const onFilePreview = vi.fn();
  const onRemoveFile = vi.fn();
  const onRemoveAllFiles = vi.fn();
  await renderWithProviders(
    <FileAttachmentsPreview
      attachedFiles={files}
      maxFiles={50}
      onFilePreview={onFilePreview}
      onRemoveFile={onRemoveFile}
      onRemoveAllFiles={onRemoveAllFiles}
      renderItems={(items) => (
        <section aria-label="Custom tray">{items}</section>
      )}
      renderAttachment={({ file: item, onActivate, onRemove }) => (
        <div data-testid="custom-tile">
          <button onClick={onActivate}>
            {(item as FileUploadItem).filename}
          </button>
          <button onClick={onRemove}>
            Remove {(item as FileUploadItem).filename}
          </button>
        </div>
      )}
    />,
  );
  expect(
    screen
      .getAllByTestId("custom-tile")
      .map((tile) => tile.firstChild?.textContent),
  ).toEqual(files.map((item) => item.filename));
  fireEvent.click(screen.getByRole("button", { name: "shot.png" }));
  expect(onFilePreview).toHaveBeenCalledWith(files[1]);
  fireEvent.click(screen.getByRole("button", { name: "Remove spec.pdf" }));
  expect(onRemoveFile).toHaveBeenCalledWith("doc");
  expect(screen.getByText("3/50")).toBeVisible();
  fireEvent.click(
    screen.getByRole("button", { name: "Remove all attachments" }),
  );
  expect(onRemoveAllFiles).toHaveBeenCalledOnce();
});

describe("inside the composer's shared staged area", () => {
  const three = [
    file("1", "spec.pdf"),
    file("2", "notes.txt"),
    file("3", "plan.docx"),
  ];
  const capped = (container: HTMLElement) =>
    container.querySelector('[style*="attachment-tile-staged-max-height"]');
  const bulkRow = () =>
    screen.getByRole("button", { name: "Remove all attachments" })
      .parentElement!;

  it("caps itself and keeps a static bulk row by default", async () => {
    const { container } = await renderWithProviders(
      <FileAttachmentsPreview
        attachedFiles={three}
        maxFiles={5}
        onRemoveFile={vi.fn()}
        onRemoveAllFiles={vi.fn()}
      />,
    );
    expect(capped(container)).not.toBeNull();
    expect(bulkRow()).not.toHaveClass("sticky");
    expect(bulkRow()).not.toHaveAttribute("data-ui");
  });

  it("leaves the cap to the composer and pins the bulk row", async () => {
    const { container } = await renderWithProviders(
      <FileAttachmentsPreview
        attachedFiles={three}
        maxFiles={5}
        onRemoveFile={vi.fn()}
        onRemoveAllFiles={vi.fn()}
        sharedHeightCap
      />,
    );
    expect(capped(container)).toBeNull();
    expect(container.querySelector(".overflow-y-auto")).toBeNull();
    expect(bulkRow()).toHaveClass("sticky", "bottom-0");
    expect(bulkRow()).toHaveAttribute("data-ui", "attachment-bulk-controls");
  });

  describe("staged recordings", () => {
    const recording = (
      id: string,
      audio_transcription: Record<string, unknown>,
    ): FileUploadItem => ({
      ...file(id, `audio-recording-${id}.wav`),
      audio_transcription,
    });

    const noRetry = {
      canRetry: () => false,
      retryingFileId: null,
      onRetry: vi.fn(),
      disabled: false,
    };

    it("draws each recording's status on its tile and leaves other files alone", async () => {
      await renderWithProviders(
        <FileAttachmentsPreview
          attachedFiles={[
            recording("a", { status: "processing" }),
            recording("b", { status: "failed", error: "Timed out." }),
            file("c", "spec.pdf"),
          ]}
          maxFiles={5}
          onRemoveFile={vi.fn()}
          onRemoveAllFiles={vi.fn()}
          audioTranscription={noRetry}
        />,
      );
      const tiles = [
        ...document.querySelectorAll<HTMLElement>(
          '[data-ui="attachment-tile"]',
        ),
      ];
      const tileOf = (name: string) =>
        tiles.find((tile) => tile.textContent.includes(name))!;
      expect(tileOf("recording-a")).toHaveAttribute("data-status", "busy");
      expect(tileOf("recording-a")).toHaveTextContent("Transcribing…");
      expect(tileOf("recording-b")).toHaveAttribute("data-status", "error");
      expect(tileOf("recording-b")).toHaveTextContent("Couldn't transcribe");
      expect(tileOf("spec.pdf")).not.toHaveAttribute("data-status");
      expect(tileOf("spec.pdf")).toHaveTextContent("PDF");
      expect(
        screen.queryByRole("button", { name: /Retry transcription/ }),
      ).toBeNull();
    });

    it("draws no status where the composer passes no controls, as an edited message's files", async () => {
      await renderWithProviders(
        <FileAttachmentsPreview
          attachedFiles={[recording("a", { status: "completed" })]}
          maxFiles={5}
          onRemoveFile={vi.fn()}
          onRemoveAllFiles={vi.fn()}
        />,
      );
      const tile = document.querySelector<HTMLElement>(
        '[data-ui="attachment-tile"]',
      )!;
      expect(tile).not.toHaveAttribute("data-status");
      expect(tile).not.toHaveTextContent("Transcript ready");
    });

    it("offers the retry only for the recordings the composer can retry", async () => {
      const onRetry = vi.fn();
      await renderWithProviders(
        <FileAttachmentsPreview
          attachedFiles={[
            recording("a", { status: "failed" }),
            recording("b", { status: "failed" }),
          ]}
          maxFiles={5}
          onRemoveFile={vi.fn()}
          onRemoveAllFiles={vi.fn()}
          audioTranscription={{
            canRetry: (id) => id === "b",
            retryingFileId: null,
            onRetry,
            disabled: false,
          }}
        />,
      );
      const retries = screen.getAllByRole("button", {
        name: /^Retry transcription:/,
      });
      expect(retries).toHaveLength(1);
      expect(retries[0]).toHaveAccessibleName(
        "Retry transcription: audio-recording-b.wav",
      );
      fireEvent.click(retries[0]);
      expect(onRetry).toHaveBeenCalledWith("b");
    });

    it("disables the retry while it runs or the composer is locked", async () => {
      await renderWithProviders(
        <FileAttachmentsPreview
          attachedFiles={[
            recording("a", { status: "failed" }),
            recording("b", { status: "failed" }),
          ]}
          maxFiles={5}
          onRemoveFile={vi.fn()}
          onRemoveAllFiles={vi.fn()}
          audioTranscription={{
            canRetry: () => true,
            retryingFileId: "a",
            onRetry: vi.fn(),
            disabled: false,
          }}
        />,
      );
      const retrying = screen.getByRole("button", {
        name: "Retrying… audio-recording-a.wav",
      });
      expect(retrying).toHaveTextContent("Retrying…");
      expect(retrying).toBeDisabled();
      expect(
        screen.getByRole("button", {
          name: "Retry transcription: audio-recording-b.wav",
        }),
      ).toBeEnabled();
    });

    it("makes a busy recording's remove control its cancel, usable while the composer is locked", async () => {
      const onRemoveFile = vi.fn();
      await renderWithProviders(
        <FileAttachmentsPreview
          attachedFiles={[
            recording("a", { status: "recording" }),
            recording("b", { status: "failed" }),
            file("c", "spec.pdf"),
          ]}
          maxFiles={5}
          onRemoveFile={onRemoveFile}
          onRemoveAllFiles={vi.fn()}
          disabled
          audioTranscription={{ ...noRetry, disabled: true, cancelable: true }}
        />,
      );
      const cancel = screen.getByRole("button", {
        name: "Cancel transcription: audio-recording-a.wav",
      });
      expect(cancel).toBeEnabled();
      expect(cancel).toHaveAttribute("title", "Cancel transcription");
      fireEvent.click(cancel);
      expect(onRemoveFile).toHaveBeenCalledWith("a");
      expect(
        screen.getByRole("button", { name: "Remove audio-recording-b.wav" }),
      ).toBeDisabled();
      expect(
        screen.getByRole("button", { name: "Remove spec.pdf" }),
      ).toBeDisabled();
    });

    it("keeps the remove control where the composer cannot cancel", async () => {
      await renderWithProviders(
        <FileAttachmentsPreview
          attachedFiles={[recording("a", { status: "transcribing" })]}
          maxFiles={5}
          onRemoveFile={vi.fn()}
          onRemoveAllFiles={vi.fn()}
          audioTranscription={noRetry}
        />,
      );
      expect(
        screen.getByRole("button", { name: "Remove audio-recording-a.wav" }),
      ).toBeEnabled();
    });

    it("reads a stopped recording's length from the recorder, not from the chunks the server took up", async () => {
      await renderWithProviders(
        <FileAttachmentsPreview
          attachedFiles={[
            recording("a", {
              status: "recording",
              chunks: [{ status: "completed", end_ms: 30_000 }],
              recorded_duration_ms: 38_290,
            }),
          ]}
          maxFiles={5}
          onRemoveFile={vi.fn()}
          onRemoveAllFiles={vi.fn()}
          audioTranscription={noRetry}
        />,
      );
      expect(
        document.querySelector('[data-ui="attachment-tile-meta"]'),
      ).toHaveTextContent("Transcribing · 0:38");
    });

    it("shows the composer's recording by its first words with a More that opens the preview, a wordless one by a placeholder, and an uploaded audio file by its name", async () => {
      const onFilePreview = vi.fn();
      await renderWithProviders(
        <FileAttachmentsPreview
          attachedFiles={[
            recording("a", {
              status: "recording",
              chunks: [
                {
                  status: "completed",
                  end_ms: 30_000,
                  transcript: "This is what I said first.",
                },
              ],
              recording_elapsed_ms: 41_400,
            }),
            {
              ...recording("b", { status: "completed", transcript: "Hi." }),
              filename: "interview.wav",
            },
            recording("c", {
              status: "recording",
              chunks: [],
              recording_elapsed_ms: 3_000,
            }),
          ]}
          maxFiles={5}
          onRemoveFile={vi.fn()}
          onRemoveAllFiles={vi.fn()}
          onFilePreview={onFilePreview}
          audioTranscription={noRetry}
        />,
      );
      expect(screen.queryByText("audio-recording-a.wav")).toBeNull();
      const [words, placeholder] = document.querySelectorAll(
        '[data-ui="attachment-tile-excerpt"]',
      );
      expect(words).toHaveTextContent("This is what I said first.");
      expect(placeholder).toHaveTextContent("The transcript appears here…");
      expect(placeholder).toHaveAttribute("data-placeholder", "true");
      const more = screen.getByRole("button", {
        name: "More: audio-recording-a.wav, Recording · 0:41",
      });
      expect(more).toHaveAttribute("title", "audio-recording-a.wav");
      fireEvent.click(more);
      expect(onFilePreview).toHaveBeenCalledWith(
        expect.objectContaining({ id: "a" }),
      );
      expect(screen.getByText("interview.wav")).toBeInTheDocument();
      expect(
        document.querySelectorAll('[data-ui="attachment-tile-excerpt"]'),
      ).toHaveLength(2);
      expect(
        document.querySelectorAll('[data-ui="attachment-tile-more"]'),
      ).toHaveLength(1);
    });
  });
});

describe("in the phone composer's staged row", () => {
  const mixed = [
    file("1", "spec.pdf"),
    file("2", "beach.png", "https://example.invalid/beach"),
    file("3", "notes.txt"),
    file("4", "board.png", "https://example.invalid/board"),
  ];
  const tileOrder = (container: HTMLElement) =>
    Array.from(
      container.querySelectorAll<HTMLElement>(
        '[data-ui="attachment-tile-row"] > [data-tile]',
      ),
    ).map((tile) => tile.dataset.tile);

  it("puts every file in one scrolling row in the order added, without the bulk row", async () => {
    const { container } = await renderWithProviders(
      <StagedAttachmentRowContext.Provider value>
        <FileAttachmentsPreview
          attachedFiles={mixed}
          maxFiles={10}
          onRemoveFile={vi.fn()}
          onRemoveAllFiles={vi.fn()}
        />
      </StagedAttachmentRowContext.Provider>,
    );

    const row = container.querySelector('[data-ui="attachment-tile-row"]');
    expect(row).toHaveAttribute("data-scroll", "true");
    expect(tileOrder(container)).toEqual([
      "document",
      "image",
      "document",
      "image",
    ]);
    expect(capturedCap(container)).toBeNull();
    expect(screen.queryByText("4/10")).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Remove all attachments" }),
    ).toBeNull();
    expect(screen.getAllByRole("button", { name: /^Remove / })).toHaveLength(4);
  });

  it("names a document by its type alone, without a size", async () => {
    await renderWithProviders(
      <StagedAttachmentRowContext.Provider value>
        <FileAttachmentsPreview
          attachedFiles={[
            { ...file("1", "spec.pdf"), size: 2048 } as FileUploadItem,
          ]}
          maxFiles={10}
          onRemoveFile={vi.fn()}
          onRemoveAllFiles={vi.fn()}
        />
      </StagedAttachmentRowContext.Provider>,
    );
    const meta = document.querySelector('[data-ui="attachment-tile-meta"]');
    expect(meta).toHaveTextContent(/^PDF$/);
  });

  it("lets the shared area scroll the row and drops its height cap", async () => {
    const { container } = await renderWithProviders(
      <StagedAttachmentRowContext.Provider value>
        <ComposerContextArea
          items={[]}
          hasFiles
          files={
            <FileAttachmentsPreview
              attachedFiles={mixed}
              maxFiles={10}
              onRemoveFile={vi.fn()}
              onRemoveAllFiles={vi.fn()}
              sharedHeightCap
            />
          }
        />
      </StagedAttachmentRowContext.Provider>,
    );
    const area = container.querySelector('[data-ui="composer-staged-area"]');
    expect(area).toHaveAttribute("data-layout", "row");
    expect(area).not.toHaveAttribute("style");
    expect(
      container.querySelector('[data-ui="attachment-tile-row"]'),
    ).not.toHaveAttribute("data-scroll");
    expect(
      screen.queryByRole("button", { name: "Remove all attachments" }),
    ).toBeNull();
  });
});

describe("the staged row's scroll", () => {
  // jsdom lays nothing out: the row is 300 wide and its content 1000.
  const scrolled = new WeakMap<Element, number>();
  const stubbed = ["scrollWidth", "clientWidth", "scrollLeft"] as const;
  const originals = stubbed.map(
    (key) =>
      [key, Object.getOwnPropertyDescriptor(Element.prototype, key)] as const,
  );
  beforeEach(() => {
    Object.defineProperty(Element.prototype, "scrollWidth", {
      configurable: true,
      get: () => 1000,
    });
    Object.defineProperty(Element.prototype, "clientWidth", {
      configurable: true,
      get: () => 300,
    });
    Object.defineProperty(Element.prototype, "scrollLeft", {
      configurable: true,
      get(this: Element) {
        return scrolled.get(this) ?? 0;
      },
      set(this: Element, value: number) {
        scrolled.set(this, Math.min(value, 700));
      },
    });
  });
  afterEach(() => {
    for (const [key, descriptor] of originals) {
      if (descriptor) {
        Object.defineProperty(Element.prototype, key, descriptor);
      } else {
        delete (Element.prototype as unknown as Record<string, unknown>)[key];
      }
    }
  });

  const area = (files: FileUploadItem[]) => (
    <StagedAttachmentRowContext.Provider value>
      <ComposerContextArea
        items={[]}
        hasFiles={files.length > 0}
        fileCount={files.length}
        files={
          <FileAttachmentsPreview
            attachedFiles={files}
            maxFiles={10}
            onRemoveFile={vi.fn()}
            onRemoveAllFiles={vi.fn()}
            sharedHeightCap
          />
        }
      />
    </StagedAttachmentRowContext.Provider>
  );

  it("scrolls the shared area to every file that arrives, not only the first", async () => {
    const first = [file("1", "spec.pdf")];
    const { container, rerender } = await renderWithProviders(area(first));
    const row = container.querySelector<HTMLElement>(
      '[data-ui="composer-staged-area"]',
    )!;
    expect(row).toHaveAttribute("data-fade-end", "true");
    expect(row).not.toHaveAttribute("data-fade-start");

    row.scrollLeft = 0;
    rerender(
      <I18nProvider i18n={(await import("@lingui/core")).i18n}>
        <ThemeProvider
          enableCustomTheme={false}
          initialThemeMode="light"
          persistThemeMode={false}
        >
          {area([...first, file("2", "notes.txt")])}
        </ThemeProvider>
      </I18nProvider>,
    );

    expect(row.scrollLeft).toBe(700);
    expect(row).toHaveAttribute("data-fade-start", "true");
    expect(row).not.toHaveAttribute("data-fade-end");
  });
});

const capturedCap = (container: HTMLElement) =>
  container.querySelector('[style*="attachment-tile-staged-max-height"]');
