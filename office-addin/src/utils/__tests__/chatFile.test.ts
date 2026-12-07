import { beforeEach, describe, expect, it, vi } from "vitest";

import { chatFileDownloader, plainChatFileId } from "../chatFile";

const library = vi.hoisted(() => ({
  fetchGetFile: vi.fn(),
}));
vi.mock("@erato/frontend/library", () => ({
  fetchGetFile: library.fetchGetFile,
  fetchWithAuthRecovery: (send: () => Promise<Response>) => send(),
}));

const download = chatFileDownloader("test");
const info = (overrides: Record<string, unknown> = {}) => ({
  id: "file-1",
  filename: "notes.txt",
  download_url: "/files/file-1/download",
  file_contents_unavailable_missing_permissions: false,
  ...overrides,
});

beforeEach(() => {
  library.fetchGetFile.mockReset();
  vi.unstubAllGlobals();
});

describe("chatFileDownloader", () => {
  it("reads a file of the chat through its same-origin link", async () => {
    library.fetchGetFile.mockResolvedValue(info());
    const fetchMock = vi.fn(async () => new Response("hello"));
    vi.stubGlobal("fetch", fetchMock);

    const result = await download(plainChatFileId("erato-file://file-1"), 100);

    expect(library.fetchGetFile).toHaveBeenCalledWith(
      { pathParams: { fileId: "file-1" } },
      undefined,
    );
    expect(result.ok && new TextDecoder().decode(result.file.bytes)).toBe(
      "hello",
    );
    expect(fetchMock.mock.calls[0]).toEqual([
      expect.stringContaining("/files/file-1/download"),
      expect.objectContaining({ credentials: "same-origin" }),
    ]);
  });

  it("refuses a file over the limit and one the user may not read", async () => {
    library.fetchGetFile.mockResolvedValue(info());
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("0123456789")),
    );
    expect(await download("file-1", 5)).toMatchObject({
      ok: false,
      tooLarge: true,
    });

    library.fetchGetFile.mockResolvedValue(
      info({ file_contents_unavailable_missing_permissions: true }),
    );
    expect(await download("file-1", 5)).toEqual({
      ok: false,
      notFound: false,
      reason: "not allowed",
    });
  });

  it("says when no such file exists", async () => {
    library.fetchGetFile.mockRejectedValue({ status: 404 });
    expect(await download("file-9", 5)).toEqual({
      ok: false,
      notFound: true,
      reason: "HTTP 404, not accepted",
    });
  });
});
