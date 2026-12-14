import { renderHook, act } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

import {
  NEW_CHAT_STREAM_KEY,
  useMessagingStore,
} from "@/hooks/chat/store/messagingStore";
import { markNetworkFailure } from "@/lib/connectivity/connectivity";
import {
  useUploadFile,
  useCreateChat,
  fetchUploadFile,
} from "@/lib/generated/v1betaApi/v1betaApiComponents";
import { useUploadFeature } from "@/providers/FeatureConfigProvider";
import { useFileCapabilitiesContext } from "@/providers/FileCapabilitiesProvider";
import { makeFileWithSize } from "@/test/fileFixtures";
import { FileTypeUtil } from "@/utils/fileTypes";

import {
  CombinedUploadError,
  TooManyFilesError,
  UnsupportedFileTypeError,
  UploadTooLargeError,
} from "../errors";
import {
  CAPABILITIES_WAIT_LIMIT_MS,
  useFileDropzone,
} from "../useFileDropzone";
import { useFileUploadStore } from "../useFileUploadStore";

const MiB = 1024 * 1024;
const DEFAULT_MAX_SIZE = 20 * MiB;

// Mock the API hook
vi.mock("@/lib/generated/v1betaApi/v1betaApiComponents", () => ({
  useUploadFile: vi.fn(),
  useCreateChat: vi.fn(),
  fetchUploadFile: vi.fn(),
}));

// Mock FeatureConfigProvider
vi.mock("@/providers/FeatureConfigProvider", () => ({
  useUploadFeature: vi.fn(() => ({
    enabled: true,
    maxSizeBytes: DEFAULT_MAX_SIZE,
    maxSizeFormatted: "20 MB",
  })),
}));

// Mock FileCapabilitiesProvider
vi.mock("@/providers/FileCapabilitiesProvider", () => ({
  useFileCapabilitiesContext: vi.fn(() => ({
    capabilities: [
      {
        id: "pdf",
        extensions: ["pdf"],
        mime_types: ["application/pdf"],
        operations: ["extract_text"],
      },
      {
        id: "image",
        extensions: ["jpg", "jpeg", "png"],
        mime_types: ["image/*"],
        operations: ["analyze_image"],
      },
      {
        id: "text",
        extensions: ["txt"],
        mime_types: ["text/plain"],
        operations: ["extract_text"],
      },
    ],
    isLoading: false,
    isLoaded: true,
    error: null,
  })),
}));

// Capture the onDrop callback react-dropzone receives so tests can invoke it
// directly without triggering DOM drag events.
let capturedOnDrop: (
  accepted: File[],
  rejected: { file: File; errors: { code: string; message: string }[] }[],
) => void = () => {};

vi.mock("react-dropzone", () => {
  return {
    useDropzone: vi.fn((opts) => {
      capturedOnDrop = opts.onDrop ?? (() => {});
      return {
        getRootProps: vi.fn(),
        getInputProps: vi.fn(),
        isDragActive: false,
        isDragAccept: false,
        isDragReject: false,
        open: vi.fn(),
      };
    }),
  };
});

describe("useFileDropzone", () => {
  const mockMutateAsync = vi.fn();
  const mockCreateChatMutateAsync = vi.fn();
  const mockOnFilesUploaded = vi.fn();

  const createMockUploadedFile = (id: string, filename: string) => ({
    id,
    filename,
    download_url: `http://example.com/${filename}`,
    file_contents_unavailable_missing_permissions: false,
    is_sharepoint_file: false,
    file_capability: FileTypeUtil.createMockFileCapability(filename),
  });

  // Setup mocks for each test
  beforeEach(() => {
    vi.clearAllMocks();

    // Reset the Zustand stores
    act(() => {
      useFileUploadStore.getState().reset();
      useMessagingStore.setState({
        isAwaitingFirstStreamChunkForNewChat: false,
        newlyCreatedChatId: null,
        streamingByKey: {},
        streamKeyAliases: {},
        activeStreamKey: NEW_CHAT_STREAM_KEY,
      });
    });

    // Setup fetchUploadFile mock using vi.mocked
    const mockFetchUploadFile = vi.mocked(fetchUploadFile);
    mockFetchUploadFile.mockResolvedValue({
      files: [
        createMockUploadedFile("file1", "test1.pdf"),
        createMockUploadedFile("file2", "test2.jpg"),
      ],
    });

    // Default API mock implementation
    (useUploadFile as unknown as ReturnType<typeof vi.fn>).mockReturnValue({
      mutateAsync: mockMutateAsync,
      isPending: false,
      isError: false,
      error: null,
    });

    // Default create chat mock implementation
    (useCreateChat as unknown as ReturnType<typeof vi.fn>).mockReturnValue({
      mutateAsync: mockCreateChatMutateAsync,
      isPending: false,
      isError: false,
      error: null,
    });

    // Default successful upload response
    mockMutateAsync.mockResolvedValue({
      files: [
        createMockUploadedFile("file1", "test1.pdf"),
        createMockUploadedFile("file2", "test2.jpg"),
      ],
    });

    // Default successful chat creation response
    mockCreateChatMutateAsync.mockResolvedValue({
      id: "new-chat-id",
      title: "New Chat",
    });
  });

  afterEach(() => {
    vi.resetAllMocks();
  });

  it("should initialize with default values", () => {
    const { result } = renderHook(() => useFileDropzone({}));

    expect(result.current.uploadedFiles).toEqual([]);
    expect(result.current.isUploading).toBe(false);
    expect(result.current.error).toBeNull();
  });

  it("should handle file uploads successfully", async () => {
    // Mock fetchUploadFile to return successful response
    const mockFetchUploadFile = vi.mocked(fetchUploadFile);
    mockFetchUploadFile.mockResolvedValue({
      files: [
        createMockUploadedFile("file1", "test1.pdf"),
        createMockUploadedFile("file2", "test2.jpg"),
      ],
    });

    const { result } = renderHook(() =>
      useFileDropzone({
        onFilesUploaded: mockOnFilesUploaded,
        multiple: true,
        chatId: "existing-chat-id", // Provide existing chat ID to avoid chat creation
      }),
    );

    // Create test files
    const testFiles = [
      new File(["test content"], "test1.pdf", { type: "application/pdf" }),
      new File(["test image"], "test2.jpg", { type: "image/jpeg" }),
    ];

    // Upload files
    await act(async () => {
      await result.current.uploadFiles(testFiles);
    });

    // Check if fetchUploadFile was called correctly
    expect(mockFetchUploadFile).toHaveBeenCalledWith(
      expect.objectContaining({
        queryParams: {
          chat_id: "existing-chat-id",
        },
        body: expect.any(FormData),
        headers: {
          "Content-Type": "multipart/form-data",
        },
      }),
    );

    // Check state updates. The server record carries no size, so each item is
    // annotated with the byte size of the file the user actually picked.
    expect(result.current.isUploading).toBe(false);
    expect(result.current.uploadedFiles).toEqual([
      { ...createMockUploadedFile("file1", "test1.pdf"), size: 12 },
      { ...createMockUploadedFile("file2", "test2.jpg"), size: 10 },
    ]);
    expect(result.current.error).toBeNull();

    // Check callback
    expect(mockOnFilesUploaded).toHaveBeenCalledWith([
      { ...createMockUploadedFile("file1", "test1.pdf"), size: 12 },
      { ...createMockUploadedFile("file2", "test2.jpg"), size: 10 },
    ]);
  });

  it("should respect the multiple and maxFiles settings", async () => {
    // Mock fetchUploadFile to return successful response for single file
    const mockFetchUploadFile = vi.mocked(fetchUploadFile);
    mockFetchUploadFile.mockResolvedValue({
      files: [createMockUploadedFile("file1", "test1.pdf")],
    });

    const { result } = renderHook(() =>
      useFileDropzone({
        multiple: false,
        maxFiles: 1,
        chatId: "existing-chat-id", // Provide existing chat ID to avoid chat creation
      }),
    );

    const testFiles = [
      new File(["test content"], "test1.pdf", { type: "application/pdf" }),
      new File(["test image"], "test2.jpg", { type: "image/jpeg" }),
      new File(["another file"], "test3.txt", { type: "text/plain" }),
    ];

    await act(async () => {
      await result.current.uploadFiles(testFiles);
    });

    // Should only upload the first file (maxFiles: 1, multiple: false)
    expect(mockFetchUploadFile).toHaveBeenCalledWith(
      expect.objectContaining({
        queryParams: {
          chat_id: "existing-chat-id",
        },
        body: expect.any(FormData),
        headers: {
          "Content-Type": "multipart/form-data",
        },
      }),
    );

    // Check that only one file was uploaded
    expect(result.current.uploadedFiles).toHaveLength(1);
    expect(result.current.uploadedFiles[0].filename).toBe("test1.pdf");
  });

  it("should handle upload errors", async () => {
    // Mock fetchUploadFile to throw an error
    const mockFetchUploadFile = vi.mocked(fetchUploadFile);
    const mockError = new Error("Upload failed");
    mockFetchUploadFile.mockRejectedValue(mockError);

    const { result } = renderHook(() =>
      useFileDropzone({
        chatId: "existing-chat-id", // Provide existing chat ID to avoid chat creation
      }),
    );

    const testFile = new File(["test content"], "error.pdf", {
      type: "application/pdf",
    });

    await act(async () => {
      await result.current.uploadFiles([testFile]);
    });

    // Check error handling
    expect(result.current.isUploading).toBe(false);
    expect(result.current.error).toBeInstanceOf(Error);
    if (result.current.error instanceof Error) {
      expect(result.current.error.message).toContain("Upload failed");
    }
  });

  it("should clear uploaded files", async () => {
    const { result } = renderHook(() => useFileDropzone({}));

    // Upload files first
    const testFile = new File(["test content"], "test.pdf", {
      type: "application/pdf",
    });

    await act(async () => {
      await result.current.uploadFiles([testFile]);
    });

    // Verify files are uploaded
    expect(result.current.uploadedFiles.length).toBeGreaterThan(0);

    // Clear files
    act(() => {
      result.current.clearFiles();
    });

    // Check that files are cleared
    expect(result.current.uploadedFiles).toEqual([]);
  });

  it("should not upload when disabled", async () => {
    const { result } = renderHook(() =>
      useFileDropzone({
        disabled: true,
      }),
    );

    const testFile = new File(["test content"], "test.pdf", {
      type: "application/pdf",
    });

    await act(async () => {
      await result.current.uploadFiles([testFile]);
    });

    // API should not be called
    expect(mockMutateAsync).not.toHaveBeenCalled();
  });

  it("should not upload when already uploading", async () => {
    // Set initial state to uploading
    act(() => {
      useFileUploadStore.getState().setUploading(true);
    });

    const { result } = renderHook(() => useFileDropzone({}));

    const testFile = new File(["test content"], "test.pdf", {
      type: "application/pdf",
    });

    await act(async () => {
      await result.current.uploadFiles([testFile]);
    });

    // API should not be called
    expect(mockMutateAsync).not.toHaveBeenCalled();
  });

  it("uploads again when the file capabilities arrived during an upload", async () => {
    const capabilitiesMock = vi.mocked(useFileCapabilitiesContext);
    const defaultCapabilities = capabilitiesMock.getMockImplementation();
    const loaded = useFileCapabilitiesContext();
    let current: typeof loaded = {
      ...loaded,
      capabilities: [],
      isLoading: true,
      isLoaded: false,
    };
    capabilitiesMock.mockImplementation(() => current);
    const mockFetchUploadFile = vi.mocked(fetchUploadFile);
    let finishFirst: (
      value: Awaited<ReturnType<typeof fetchUploadFile>>,
    ) => void = () => {};
    mockFetchUploadFile.mockImplementationOnce(
      () => new Promise((resolve) => (finishFirst = resolve)),
    );

    try {
      const { result, rerender } = renderHook(() =>
        useFileDropzone({ chatId: "existing-chat-id" }),
      );
      const file = new File(["text"], "notes.txt", { type: "text/plain" });

      let first: Promise<unknown> = Promise.resolve();
      act(() => {
        first = result.current.uploadFiles([file]);
      });
      await act(async () => {
        await Promise.resolve();
      });
      // A file picked before the types are known waits for them.
      expect(mockFetchUploadFile).not.toHaveBeenCalled();
      expect(result.current.isUploading).toBe(true);
      current = loaded;
      rerender();
      await vi.waitFor(() =>
        expect(mockFetchUploadFile).toHaveBeenCalledTimes(1),
      );
      await act(async () => {
        finishFirst({ files: [createMockUploadedFile("file1", "notes.txt")] });
        await first;
      });
      expect(result.current.isUploading).toBe(false);

      await act(async () => {
        await result.current.uploadFiles([file]);
      });

      expect(mockFetchUploadFile).toHaveBeenCalledTimes(2);
    } finally {
      capabilitiesMock.mockImplementation(defaultCapabilities!);
    }
  });

  describe("before the file types are known", () => {
    const capabilitiesMock = vi.mocked(useFileCapabilitiesContext);
    let restore: (() => void) | undefined;
    const typesUnknown = () => {
      const defaultCapabilities = capabilitiesMock.getMockImplementation()!;
      const loaded = defaultCapabilities();
      const state = {
        current: {
          ...loaded,
          capabilities: [] as typeof loaded.capabilities,
          isLoading: false,
          // Waiting for the network: not loading, and no answer yet.
          isLoaded: false,
        },
      };
      capabilitiesMock.mockImplementation(() => state.current);
      restore = () => capabilitiesMock.mockImplementation(defaultCapabilities);
      return {
        arrive: () => {
          state.current = { ...loaded, isLoaded: true };
        },
        fail: () => {
          state.current = {
            ...state.current,
            error: new Error("capabilities unavailable"),
          };
        },
      };
    };
    afterEach(() => {
      restore?.();
      restore = undefined;
      vi.useRealTimers();
    });

    it("turns away a file of a type the server does not take once they come", async () => {
      const types = typesUnknown();
      const mockFetchUploadFile = vi.mocked(fetchUploadFile);
      const { result, rerender } = renderHook(() =>
        useFileDropzone({ chatId: "existing-chat-id" }),
      );
      const archive = new File(["zip"], "archive.zip", {
        type: "application/zip",
      });

      let upload: Promise<unknown> = Promise.resolve();
      act(() => {
        upload = result.current.uploadFiles([archive]);
      });
      await act(async () => {
        await Promise.resolve();
      });
      expect(mockFetchUploadFile).not.toHaveBeenCalled();

      types.arrive();
      rerender();
      await act(async () => {
        await upload;
      });

      expect(mockFetchUploadFile).not.toHaveBeenCalled();
      expect(result.current.error).toBeInstanceOf(UnsupportedFileTypeError);
      expect(result.current.isUploading).toBe(false);
    });

    it("lets the server check the file when the types fail to load", async () => {
      const types = typesUnknown();
      const mockFetchUploadFile = vi.mocked(fetchUploadFile);
      const { result, rerender } = renderHook(() =>
        useFileDropzone({ chatId: "existing-chat-id" }),
      );
      const file = new File(["text"], "notes.txt", { type: "text/plain" });

      let upload: Promise<unknown> = Promise.resolve();
      act(() => {
        upload = result.current.uploadFiles([file]);
      });
      types.fail();
      rerender();
      await act(async () => {
        await upload;
      });

      expect(mockFetchUploadFile).toHaveBeenCalledTimes(1);
    });

    it("goes unchecked after a while, as before, when the types never come", async () => {
      vi.useFakeTimers();
      typesUnknown();
      const mockFetchUploadFile = vi.mocked(fetchUploadFile);
      const { result } = renderHook(() =>
        useFileDropzone({ chatId: "existing-chat-id" }),
      );
      const file = new File(["text"], "notes.txt", { type: "text/plain" });

      let upload: Promise<unknown> = Promise.resolve();
      act(() => {
        upload = result.current.uploadFiles([file]);
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(CAPABILITIES_WAIT_LIMIT_MS - 1);
      });
      expect(mockFetchUploadFile).not.toHaveBeenCalled();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1);
        await upload;
      });

      expect(mockFetchUploadFile).toHaveBeenCalledTimes(1);
    });
  });

  it("routes a first-turn upload to the streaming chat instead of orphaning it", async () => {
    act(() => {
      useMessagingStore.setState({
        isAwaitingFirstStreamChunkForNewChat: true,
        newlyCreatedChatId: "streaming-chat-id",
      });
    });

    const mockFetchUploadFile = vi.mocked(fetchUploadFile);
    mockFetchUploadFile.mockResolvedValue({
      files: [createMockUploadedFile("file1", "test1.pdf")],
    });

    const { result } = renderHook(() =>
      useFileDropzone({ chatId: null, multiple: true }),
    );

    const testFile = new File(["test content"], "test1.pdf", {
      type: "application/pdf",
    });

    await act(async () => {
      await result.current.uploadFiles([testFile]);
    });

    expect(mockCreateChatMutateAsync).not.toHaveBeenCalled();
    expect(mockFetchUploadFile).toHaveBeenCalledWith(
      expect.objectContaining({
        queryParams: { chat_id: "streaming-chat-id" },
      }),
    );
    expect(useFileUploadStore.getState().silentChatId).toBeNull();
  });

  it("waits for chat_created before uploading a first-turn file", async () => {
    act(() => {
      useMessagingStore.setState({
        isAwaitingFirstStreamChunkForNewChat: true,
        newlyCreatedChatId: null,
      });
    });

    const mockFetchUploadFile = vi.mocked(fetchUploadFile);
    mockFetchUploadFile.mockResolvedValue({
      files: [createMockUploadedFile("file1", "test1.pdf")],
    });

    const { result } = renderHook(() =>
      useFileDropzone({ chatId: null, multiple: true }),
    );

    const testFile = new File(["test content"], "test1.pdf", {
      type: "application/pdf",
    });

    await act(async () => {
      const uploadPromise = result.current.uploadFiles([testFile]);
      // chat_created lands just after the file is attached.
      useMessagingStore.getState().setNewlyCreatedChatIdInStore("late-chat-id");
      await uploadPromise;
    });

    expect(mockCreateChatMutateAsync).not.toHaveBeenCalled();
    expect(mockFetchUploadFile).toHaveBeenCalledWith(
      expect.objectContaining({
        queryParams: { chat_id: "late-chat-id" },
      }),
    );
  });

  it("creates a silent chat for a fresh compose with no streaming first turn", async () => {
    mockCreateChatMutateAsync.mockResolvedValue({ chat_id: "silent-chat-id" });

    const mockFetchUploadFile = vi.mocked(fetchUploadFile);
    mockFetchUploadFile.mockResolvedValue({
      files: [createMockUploadedFile("file1", "test1.pdf")],
    });

    const { result } = renderHook(() =>
      useFileDropzone({ chatId: null, multiple: true }),
    );

    const testFile = new File(["test content"], "test1.pdf", {
      type: "application/pdf",
    });

    await act(async () => {
      await result.current.uploadFiles([testFile]);
    });

    expect(mockCreateChatMutateAsync).toHaveBeenCalledTimes(1);
    expect(mockFetchUploadFile).toHaveBeenCalledWith(
      expect.objectContaining({
        queryParams: { chat_id: "silent-chat-id" },
      }),
    );
    expect(useFileUploadStore.getState().silentChatId).toBe("silent-chat-id");
  });

  it("creates the chat again only when the browser knew it was offline, then uploads", async () => {
    const onLine = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    mockCreateChatMutateAsync
      .mockRejectedValueOnce(
        markNetworkFailure({
          name: "unknown",
          message: "Network error (Load failed)",
        }),
      )
      .mockResolvedValueOnce({ chat_id: "silent-chat-id" });
    vi.mocked(fetchUploadFile).mockResolvedValue({
      files: [createMockUploadedFile("file1", "test1.pdf")],
    });

    const { result } = renderHook(() => useFileDropzone({ chatId: null }));

    await act(async () => {
      await result.current.uploadFiles([
        new File(["test content"], "test1.pdf", { type: "application/pdf" }),
      ]);
    });

    expect(mockCreateChatMutateAsync).toHaveBeenCalledTimes(2);
    expect(result.current.error).toBeNull();
    expect(useFileUploadStore.getState().silentChatId).toBe("silent-chat-id");
    onLine.mockRestore();
  });

  it("does not create the chat twice when only its answer may have been lost", async () => {
    mockCreateChatMutateAsync.mockRejectedValue(
      markNetworkFailure({
        name: "unknown",
        message: "Network error (Load failed)",
      }),
    );

    const { result } = renderHook(() => useFileDropzone({ chatId: null }));

    await act(async () => {
      await result.current.uploadFiles([
        new File(["test content"], "test1.pdf", { type: "application/pdf" }),
      ]);
    });

    expect(mockCreateChatMutateAsync).toHaveBeenCalledTimes(1);
    expect(result.current.error?.message).toBe(
      "No connection to the server. Check your network and try again.",
    );
  });

  describe("file size preflight", () => {
    const CUSTOM_LIMIT = 15 * MiB;

    beforeEach(() => {
      vi.mocked(useUploadFeature).mockReturnValue({
        enabled: true,
        maxSizeBytes: CUSTOM_LIMIT,
        maxSizeFormatted: "15 MiB",
      });
    });

    it("does not call fetchUploadFile or useCreateChat when a file is oversized", async () => {
      const mockFetchUploadFile = vi.mocked(fetchUploadFile);

      const { result } = renderHook(() =>
        useFileDropzone({ chatId: null, multiple: true }),
      );

      const oversizedFile = makeFileWithSize("big.bin", CUSTOM_LIMIT + 1);

      await act(async () => {
        await result.current.uploadFiles([oversizedFile]);
      });

      expect(mockFetchUploadFile).not.toHaveBeenCalled();
      expect(mockCreateChatMutateAsync).not.toHaveBeenCalled();
    });

    it("sets an UploadTooLargeError with the formatted limit on size rejection", async () => {
      const { result } = renderHook(() =>
        useFileDropzone({ chatId: "existing-chat-id" }),
      );

      // A supported type, so the size rule is what this asserts on. An
      // unsupported oversized file reports the type instead — shrinking it
      // would not have helped.
      const oversizedFile = makeFileWithSize(
        "big.pdf",
        CUSTOM_LIMIT + 1,
        "application/pdf",
      );

      await act(async () => {
        await result.current.uploadFiles([oversizedFile]);
      });

      expect(result.current.error).toBeInstanceOf(UploadTooLargeError);
      expect(result.current.error?.message).toContain("15 MiB");
      expect(result.current.error?.message).toContain("big.pdf");
    });

    it("accepts a file exactly at the limit", async () => {
      const mockFetchUploadFile = vi.mocked(fetchUploadFile);
      mockFetchUploadFile.mockResolvedValue({
        files: [createMockUploadedFile("file1", "exact.pdf")],
      });

      const { result } = renderHook(() =>
        useFileDropzone({ chatId: "existing-chat-id" }),
      );

      // Use a PDF so it passes the capability check in the mock
      const exactFile = makeFileWithSize(
        "exact.pdf",
        CUSTOM_LIMIT,
        "application/pdf",
      );

      await act(async () => {
        await result.current.uploadFiles([exactFile]);
      });

      expect(mockFetchUploadFile).toHaveBeenCalledTimes(1);
      expect(result.current.error).toBeNull();
    });

    it("rejects the entire batch when one file is oversized, uploading nothing", async () => {
      const mockFetchUploadFile = vi.mocked(fetchUploadFile);

      const { result } = renderHook(() =>
        useFileDropzone({ chatId: "existing-chat-id", multiple: true }),
      );

      const files = [
        makeFileWithSize("ok.pdf", CUSTOM_LIMIT, "application/pdf"),
        makeFileWithSize("toobig.pdf", CUSTOM_LIMIT + 1, "application/pdf"),
      ];

      await act(async () => {
        await result.current.uploadFiles(files);
      });

      expect(mockFetchUploadFile).not.toHaveBeenCalled();
      expect(result.current.error).toBeInstanceOf(UploadTooLargeError);
    });

    it("reports the trim, not the size, of an oversized file the maxFiles trim discarded", async () => {
      const mockFetchUploadFile = vi.mocked(fetchUploadFile);
      mockFetchUploadFile.mockResolvedValue({
        files: [createMockUploadedFile("file1", "ok.pdf")],
      });

      const { result } = renderHook(() =>
        useFileDropzone({
          chatId: "existing-chat-id",
          multiple: true,
          maxFiles: 1,
        }),
      );

      await act(async () => {
        await result.current.uploadFiles([
          makeFileWithSize("ok.pdf", CUSTOM_LIMIT, "application/pdf"),
          makeFileWithSize("toobig.pdf", CUSTOM_LIMIT + 1, "application/pdf"),
        ]);
      });

      expect(result.current.error).toBeInstanceOf(TooManyFilesError);
      expect(mockFetchUploadFile).toHaveBeenCalledTimes(1);
    });

    it("keeps the unsupported type beside the trim when a batch has both", async () => {
      vi.mocked(fetchUploadFile).mockResolvedValue({
        files: [createMockUploadedFile("file1", "a.pdf")],
      });
      const { result } = renderHook(() =>
        useFileDropzone({
          chatId: "existing-chat-id",
          multiple: true,
          maxFiles: 1,
        }),
      );

      await act(async () => {
        await result.current.uploadFiles([
          makeFileWithSize("odd.bin", 10),
          makeFileWithSize("a.pdf", 10, "application/pdf"),
          makeFileWithSize("b.pdf", 10, "application/pdf"),
        ]);
      });

      expect(result.current.error).toBeInstanceOf(CombinedUploadError);
      expect(result.current.error?.message).toContain(
        new UnsupportedFileTypeError("odd.bin").message,
      );
      expect(result.current.error?.message).toContain(
        new TooManyFilesError(1).message,
      );
    });

    it("reports the unsupported type, not the size, when a file fails both", async () => {
      const { result } = renderHook(() =>
        useFileDropzone({ chatId: "existing-chat-id" }),
      );

      await act(async () => {
        await result.current.uploadFiles([
          makeFileWithSize("big.bin", CUSTOM_LIMIT + 1),
        ]);
      });

      expect(result.current.error).toBeInstanceOf(UnsupportedFileTypeError);
    });

    it("creates no silent chat when every file is unsupported", async () => {
      const mockFetchUploadFile = vi.mocked(fetchUploadFile);

      const { result } = renderHook(() =>
        useFileDropzone({ chatId: null, multiple: true }),
      );

      await act(async () => {
        await result.current.uploadFiles([makeFileWithSize("bad.zip", 100)]);
      });

      expect(result.current.error).toBeInstanceOf(UnsupportedFileTypeError);
      expect(mockFetchUploadFile).not.toHaveBeenCalled();
      expect(mockCreateChatMutateAsync).not.toHaveBeenCalled();
    });

    it("uploads the supported files and names only the unsupported one", async () => {
      const mockFetchUploadFile = vi.mocked(fetchUploadFile);
      mockFetchUploadFile.mockResolvedValue({
        files: [createMockUploadedFile("file1", "ok.pdf")],
      });

      const { result } = renderHook(() =>
        useFileDropzone({ chatId: "existing-chat-id", multiple: true }),
      );

      await act(async () => {
        await result.current.uploadFiles([
          makeFileWithSize("bad.zip", 100),
          makeFileWithSize("ok.pdf", 100, "application/pdf"),
        ]);
      });

      expect(result.current.error).toBeInstanceOf(UnsupportedFileTypeError);
      expect(result.current.error?.message).toContain("bad.zip");
      expect(result.current.error?.message).not.toContain("ok.pdf");
      expect(mockFetchUploadFile).toHaveBeenCalledTimes(1);
      const sent = (
        mockFetchUploadFile.mock.calls[0][0].body as unknown as FormData
      ).getAll("file") as File[];
      expect(sent.map((file) => file.name)).toEqual(["ok.pdf"]);
    });

    it("reports a wrong-type dropzone rejection as an unsupported file type", () => {
      const { result } = renderHook(() =>
        useFileDropzone({ chatId: "existing-chat-id" }),
      );

      act(() => {
        capturedOnDrop(
          [],
          [
            {
              file: makeFileWithSize("wrong.exe", 100),
              errors: [{ code: "file-invalid-type", message: "type" }],
            },
          ],
        );
      });

      expect(result.current.error).toBeInstanceOf(UnsupportedFileTypeError);
      expect(result.current.error?.message).toContain("wrong.exe");
    });

    it("keeps naming the wrong-type file after the sibling upload went through", async () => {
      const mockFetchUploadFile = vi.mocked(fetchUploadFile);
      mockFetchUploadFile.mockResolvedValue({
        files: [createMockUploadedFile("file1", "ok.pdf")],
      });
      const { result } = renderHook(() =>
        useFileDropzone({ chatId: "existing-chat-id" }),
      );

      await act(async () => {
        capturedOnDrop(
          [makeFileWithSize("ok.pdf", 100, "application/pdf")],
          [
            {
              file: makeFileWithSize("wrong.exe", 100),
              errors: [{ code: "file-invalid-type", message: "type" }],
            },
          ],
        );
      });

      expect(mockFetchUploadFile).toHaveBeenCalledTimes(1);
      expect(result.current.error).toBeInstanceOf(UnsupportedFileTypeError);
      expect(result.current.error?.message).toContain("wrong.exe");
    });

    it("does not set isUploading to true when files are rejected by preflight", async () => {
      const { result } = renderHook(() =>
        useFileDropzone({ chatId: "existing-chat-id" }),
      );

      const oversizedFile = makeFileWithSize("big.bin", CUSTOM_LIMIT + 1);

      await act(async () => {
        await result.current.uploadFiles([oversizedFile]);
      });

      expect(result.current.isUploading).toBe(false);
    });

    it("still uploads valid files when they are within the limit", async () => {
      const mockFetchUploadFile = vi.mocked(fetchUploadFile);
      mockFetchUploadFile.mockResolvedValue({
        files: [createMockUploadedFile("file1", "valid.pdf")],
      });

      const { result } = renderHook(() =>
        useFileDropzone({ chatId: "existing-chat-id" }),
      );

      // Use a PDF so it passes the capability check in the mock
      const validFile = makeFileWithSize(
        "valid.pdf",
        CUSTOM_LIMIT - 1,
        "application/pdf",
      );

      await act(async () => {
        await result.current.uploadFiles([validFile]);
      });

      expect(mockFetchUploadFile).toHaveBeenCalledTimes(1);
      expect(result.current.error).toBeNull();
    });
  });
});
