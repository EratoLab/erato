import { readFileSync } from "node:fs";

import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { ThemeProvider } from "@/components/providers/ThemeProvider";

import { FilePreviewContent } from "./FilePreviewContent";

afterEach(() => vi.unstubAllGlobals());

it("browses only folders locally, then resets on URL change", async () => {
  const fetchZip = vi.fn(
    async (url: string) =>
      new Response(
        new Uint8Array(
          readFileSync(`../e2e-tests/test-files/zip-preview/${url}.zip`),
        ),
      ),
  );
  vi.stubGlobal("fetch", fetchZip);
  const preview = (url: string) => (
    <ThemeProvider enableCustomTheme={false}>
      <FilePreviewContent filename="example.zip" url={url} />
    </ThemeProvider>
  );
  const { rerender } = render(preview("project"));
  expect(await screen.findByText("sources.zip")).toBeInTheDocument();
  expect(screen.getByText("sources.zip").closest("a,button")).toBeNull();
  const enter = (name: string) =>
    fireEvent.click(screen.getByRole("button", { name }));
  enter("Reports");
  enter("2026");
  expect(screen.getByText("東京.csv")).toBeInTheDocument();
  expect(screen.getByText("München.csv")).toBeInTheDocument();
  expect(screen.getByText("28 B")).toBeInTheDocument();
  enter("Reports");
  expect(screen.getByText("overview.md")).toBeInTheDocument();
  enter("Root");
  enter("Drafts");
  expect(screen.getByText("This folder is empty.")).toBeInTheDocument();
  expect(fetchZip).toHaveBeenCalledOnce();
  rerender(preview("partial"));
  expect(await screen.findByText("Batch 01")).toBeInTheDocument();
  expect(screen.queryByText("Drafts")).toBeNull();
  expect(screen.getByText(/Partial listing/)).toBeInTheDocument();
});

it("marks encrypted files when the directory remains readable", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async () =>
        new Response(
          new Uint8Array(
            readFileSync("../e2e-tests/test-files/zip-preview/encrypted.zip"),
          ),
        ),
    ),
  );
  render(
    <ThemeProvider enableCustomTheme={false}>
      <FilePreviewContent filename="protected.zip" url="/protected" />
    </ThemeProvider>,
  );
  expect(await screen.findByText("zip-example.txt")).toBeInTheDocument();
  expect(
    screen.getByRole("img", { name: "Encrypted file" }),
  ).toBeInTheDocument();
});
