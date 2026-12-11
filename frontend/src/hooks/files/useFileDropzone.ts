import { useCallback, useEffect, useRef } from "react";
import { useDropzone } from "react-dropzone";

import {
  NEW_CHAT_STREAM_KEY,
  useMessagingStore,
} from "@/hooks/chat/store/messagingStore";
import { clientPlatformHeaders } from "@/lib/clientPlatform";
import { sendWhenOnline } from "@/lib/connectivity/sendWhenOnline";
import {
  useCreateChat,
  fetchUploadFile,
  type UploadFileVariables,
} from "@/lib/generated/v1betaApi/v1betaApiComponents";
import { useUploadFeature } from "@/providers/FeatureConfigProvider";
import { useFileCapabilitiesContext } from "@/providers/FileCapabilitiesProvider";
import { createLogger } from "@/utils/debugLogger";
import { validateFiles } from "@/utils/fileCapabilities";
import { FileTypeUtil } from "@/utils/fileTypes";
import { DEFAULT_MAX_FILES_PER_MESSAGE } from "@/utils/fileUploadLimits";
import {
  oversizedRejectionNames,
  rejectionNames,
  validateFileSizes,
} from "@/utils/validateFileSizes";

import {
  CombinedUploadError,
  TooManyFilesError,
  UploadNetworkError,
  UploadTooLargeError,
  UploadUnknownError,
  UnsupportedFileTypeError,
  type UploadError,
  isUploadTooLarge,
  toUploadError,
} from "./errors";
import { uploadTimeLimitMs } from "./uploadTimeLimit";
import { useFileUploadStore } from "./useFileUploadStore";

import type { FileUploadItemWithSize } from "@/components/ui/FileUpload/FilePreviewBase";
import type {
  FileUploadItem,
  FileUploadResponse,
} from "@/lib/generated/v1betaApi/v1betaApiSchemas";
import type { FileType } from "@/utils/fileTypes";
import type { FileRejection } from "react-dropzone";

const logger = createLogger("HOOK", "useFileDropzone");

const FIRST_TURN_CHAT_ID_TIMEOUT_MS = 4000;

/**
 * The chat id of a brand-new chat's in-flight first turn, or null for a genuine
 * fresh compose. Attaching a file mid-first-turn has a null committed `chatId`,
 * so without this the upload would spawn a second, orphaned chat (ERMAIN-466).
 * `newlyCreatedChatId` is reset on new-chat/navigation, so it never leaks a
 * stale id into a fresh compose.
 */
async function resolveInFlightNewChatId(): Promise<string | null> {
  const store = useMessagingStore.getState();

  // Set for attach-then-send (its silent-chat id) and send-first once
  // `chat_created` lands.
  if (store.newlyCreatedChatId) {
    return store.newlyCreatedChatId;
  }

  // Send-first before `chat_created`: real id not reported yet. A fresh compose
  // has neither signal, so bail and let the caller create a silent chat.
  const firstTurnInFlight =
    store.getStreaming(NEW_CHAT_STREAM_KEY).currentMessageId !== null ||
    store.isAwaitingFirstStreamChunkForNewChat;
  if (!firstTurnInFlight) {
    return null;
  }

  return new Promise<string | null>((resolve) => {
    let settled = false;
    const finish = (value: string | null) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timeoutId);
      unsubscribe();
      resolve(value);
    };
    const timeoutId = setTimeout(
      () => finish(null),
      FIRST_TURN_CHAT_ID_TIMEOUT_MS,
    );
    const unsubscribe = useMessagingStore.subscribe((state) => {
      if (state.newlyCreatedChatId) {
        finish(state.newlyCreatedChatId);
      }
    });
  });
}

interface UseFileDropzoneProps {
  /** Array of accepted file types */
  acceptedFileTypes?: FileType[];
  /** Whether multiple files can be selected */
  multiple?: boolean;
  /** Maximum number of files allowed */
  maxFiles?: number;
  /** Whether the dropzone is disabled */
  disabled?: boolean;
  /** Callback when files are successfully uploaded */
  onFilesUploaded?: (files: FileUploadItem[]) => void;
  /** Existing chat ID to use for uploads, if any */
  chatId?: string | null;
  /** Optional assistant ID to associate with a silently created chat */
  assistantId?: string;
  /** Selected chat provider ID for silently created chats */
  chatProviderId?: string;
  /** Called when a chat is silently created for file uploads */
  onSilentChatCreated?: (newChatId: string) => void;
}

interface UseFileDropzoneResult {
  /** react-dropzone getRootProps */
  getRootProps: ReturnType<typeof useDropzone>["getRootProps"];
  /** react-dropzone getInputProps */
  getInputProps: ReturnType<typeof useDropzone>["getInputProps"];
  /** Whether files are being dragged over the dropzone */
  isDragActive: boolean;
  /** Whether dragged files are valid */
  isDragAccept: boolean;
  /** Whether dragged files are invalid */
  isDragReject: boolean;
  /** Open the file dialog programmatically */
  open: () => void;
  /** Error message from dropzone validation or upload */
  error: UploadError | null;
  /** Set an error without triggering an upload (e.g. from a sibling dropzone rejection). */
  setError: (error: UploadError | null) => void;
  /** Uploaded files */
  uploadedFiles: FileUploadItem[];
  /** Whether an upload is in progress */
  isUploading: boolean;
  /** Clear uploaded files */
  clearFiles: () => void;
  /** Upload files manually */
  uploadFiles: (files: File[]) => Promise<FileUploadItem[] | undefined>;
}

/**
 * Modern hook for handling file dropzone and upload functionality
 */

/**
 * Carries each upload's byte size over from the browser `File` the user picked.
 *
 * The API type has no size field, so the value is otherwise lost the moment the
 * local `File` is swapped for the server's record — even though the composer
 * held it a line earlier. Matching is by filename rather than position, because
 * response ordering is not part of the upload contract; a name duplicated
 * within one batch is ambiguous, so it is dropped and that file simply shows no
 * size.
 */
export function withLocalSizes(
  uploaded: FileUploadItem[],
  localFiles: File[],
): FileUploadItemWithSize[] {
  const sizeByName = new Map<string, number | null>();
  for (const file of localFiles) {
    sizeByName.set(file.name, sizeByName.has(file.name) ? null : file.size);
  }

  return uploaded.map((item) => {
    const size = sizeByName.get(item.filename);
    return typeof size === "number" ? { ...item, size } : item;
  });
}

/**
 * Longest an upload waits for the file types before it goes unchecked, as it
 * did before they were waited for; the server checks them again.
 */
export const CAPABILITIES_WAIT_LIMIT_MS = 10_000;

/** Settles when the file types are known, the wait runs out, or `signal` ends. */
function waitForCapabilities(
  waiters: Set<() => void>,
  signal: AbortSignal | undefined,
): Promise<void> {
  return new Promise((resolve) => {
    const settle = () => {
      clearTimeout(timer);
      waiters.delete(settle);
      signal?.removeEventListener("abort", settle);
      resolve();
    };
    const timer = setTimeout(settle, CAPABILITIES_WAIT_LIMIT_MS);
    waiters.add(settle);
    signal?.addEventListener("abort", settle);
  });
}

export function useFileDropzone({
  acceptedFileTypes = [],
  multiple = false,
  maxFiles = DEFAULT_MAX_FILES_PER_MESSAGE,
  disabled = false,
  onFilesUploaded,
  chatId = null,
  assistantId,
  chatProviderId,
  // onSilentChatCreated,
}: UseFileDropzoneProps): UseFileDropzoneResult {
  // Check if upload feature is enabled
  const {
    enabled: uploadEnabled,
    maxSizeBytes,
    maxSizeFormatted,
  } = useUploadFeature();

  // Get file capabilities for pre-upload validation
  const {
    capabilities,
    isLoading: isLoadingCapabilities,
    isLoaded: capabilitiesLoaded,
    error: capabilitiesError,
  } = useFileCapabilitiesContext();
  // Until the types are known nothing tells a file the server takes from one
  // it turns away, so an upload picked before then waits for them.
  const capabilitiesPending =
    isLoadingCapabilities ||
    (capabilitiesLoaded === false && capabilitiesError == null);
  const capabilitiesRef = useRef({
    capabilities,
    pending: capabilitiesPending,
  });
  const capabilityWaitersRef = useRef(new Set<() => void>());
  useEffect(() => {
    capabilitiesRef.current = { capabilities, pending: capabilitiesPending };
    if (capabilitiesPending) return;
    const waiters = [...capabilityWaitersRef.current];
    capabilityWaitersRef.current.clear();
    for (const settle of waiters) settle();
  }, [capabilities, capabilitiesPending]);

  // Use the Zustand store for state management
  const {
    uploadedFiles,
    isUploading,
    error: uploadError,
    setUploading,
    setWaitingForNetwork,
    addFiles,
    setError,
    clearFiles,
    setSilentChatId,
  } = useFileUploadStore();
  const previousChatIdRef = useRef<string | null>(chatId);

  // File upload errors are chat-scoped in the UI. Clear stale errors when chat changes.
  useEffect(() => {
    if (previousChatIdRef.current !== chatId) {
      setError(null);
      previousChatIdRef.current = chatId;
    }
  }, [chatId, setError]);

  // Keep latest selected model for silent-chat creation even if dropzone callbacks are stale.
  const latestChatProviderIdRef = useRef<string | undefined>(chatProviderId);
  useEffect(() => {
    latestChatProviderIdRef.current = chatProviderId;
  }, [chatProviderId]);

  // Silent chat creation; its errors reach the upload's own catch.
  const createChatMutation = useCreateChat();

  // Leaving the chat ends an upload still waiting for the network.
  const unmountSignalRef = useRef<AbortSignal | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    unmountSignalRef.current = controller.signal;
    return () => controller.abort();
  }, []);

  // Function to upload files
  const uploadFiles = useCallback(
    async (files: File[]) => {
      // Read at call time: this callback can be recreated mid-upload (chat or
      // capabilities arriving) and outlive it, and a remembered `true` would
      // turn away every later upload without a word.
      if (
        disabled ||
        useFileUploadStore.getState().isUploading ||
        files.length === 0
      )
        return;

      let uploadedItems: FileUploadItem[] | undefined;
      const signal = unmountSignalRef.current ?? undefined;

      try {
        setUploading(true);
        setError(null);

        if (capabilitiesRef.current.pending) {
          await waitForCapabilities(capabilityWaitersRef.current, signal);
          if (signal?.aborted) return uploadedItems;
        }
        const knownCapabilities = capabilitiesRef.current.pending
          ? []
          : capabilitiesRef.current.capabilities;

        let unsupported: UnsupportedFileTypeError | null = null;
        // Pre-validate files against capabilities (if loaded)
        if (knownCapabilities.length > 0) {
          const { valid, invalid } = validateFiles(files, knownCapabilities);

          // Name the unsupported files and carry on with the rest of the batch.
          if (invalid.length > 0) {
            unsupported = new UnsupportedFileTypeError(
              invalid.map((f) => f.name),
            );
            setError(unsupported);
          }
          if (valid.length === 0) {
            return;
          }

          files = valid;
        } else {
          // Capabilities not loaded - log warning and allow upload (backend will validate)
          logger.warn("File capabilities not loaded, skipping pre-validation");
        }

        const filesToUpload = files.slice(0, multiple ? maxFiles : 1);
        if (multiple && files.length > maxFiles) {
          const tooMany = new TooManyFilesError(maxFiles);
          setError(
            unsupported
              ? new CombinedUploadError([unsupported, tooMany])
              : tooMany,
          );
        }

        // After the type check and the maxFiles trim, before any network call.
        // Nothing awaits before this throw, so `isUploading` never renders true.
        const sizeValidation = validateFileSizes(filesToUpload, maxSizeBytes);
        if (!sizeValidation.valid) {
          throw new UploadTooLargeError(
            maxSizeFormatted,
            sizeValidation.oversizedFiles.map((file) => file.name),
          );
        }

        let uploadChatId = chatId;
        uploadChatId ??= await resolveInFlightNewChatId();

        // No chat yet — create one silently.
        if (!uploadChatId) {
          logger.log("Creating silent chat for file uploads");
          const createChatResult = await sendWhenOnline(
            () =>
              createChatMutation.mutateAsync({
                body: {
                  ...(assistantId ? { assistant_id: assistantId } : {}),
                  ...(latestChatProviderIdRef.current
                    ? { chat_provider_id: latestChatProviderIdRef.current }
                    : {}),
                },
                headers: clientPlatformHeaders(),
              }),
            {
              signal,
              onWaitingForNetwork: setWaitingForNetwork,
              // A lost answer would leave an extra empty chat; resend only
              // when the browser knew it was offline, so nothing went out.
              mayResend: () => navigator.onLine === false,
            },
          );
          logger.log("Silent chat creation result:", createChatResult);
          uploadChatId = createChatResult.chat_id;
          // Set the silentChatId in the store
          logger.log(`Setting silentChatId in store: ${uploadChatId}`);
          setSilentChatId(uploadChatId);
        }

        // --- WORKAROUND START: Create FormData ---
        const formData = new FormData();
        filesToUpload.forEach((file) => {
          // Use the standard 'file' key expected by the backend/msw handler
          formData.append("file", file, file.name);
        });
        // --- WORKAROUND END ---

        // Prepare variables for the fetch function
        const variables = {
          queryParams: {
            chat_id: uploadChatId,
          },
          body: formData as unknown,
          headers: {
            "Content-Type": "multipart/form-data",
          },
        };

        // Call fetchUploadFile directly, bypassing the problematic hook
        let result: FileUploadResponse;
        try {
          result = await sendWhenOnline(
            () =>
              fetchUploadFile({
                ...(variables as UploadFileVariables),
                requestTimeoutMs: uploadTimeLimitMs(
                  filesToUpload.reduce((sum, file) => sum + file.size, 0),
                ),
              }),
            {
              signal,
              onWaitingForNetwork: setWaitingForNetwork,
              // A proxy that cuts off a too-large upload looks like a drop.
              mayResend: (error) => !isUploadTooLarge(error),
            },
          );
          logger.log("File upload API call successful, result:", result);
        } catch (uploadError) {
          logger.error("Error calling fetchUploadFile:", uploadError);
          throw toUploadError(
            uploadError,
            filesToUpload.map((file) => file.name),
            maxSizeFormatted,
          );
        }

        if (result.rejected_files && result.rejected_files.length > 0) {
          setError(new UnsupportedFileTypeError(result.rejected_files));
        }

        if (result.files.length > 0) {
          const sized = withLocalSizes(result.files, filesToUpload);
          addFiles(sized);
          onFilesUploaded?.(sized);
          uploadedItems = sized; // Store the result
        } else if (result.rejected_files && result.rejected_files.length > 0) {
          uploadedItems = [];
        }
      } catch (err) {
        if (signal?.aborted) return uploadedItems;
        logger.error("Error uploading files (outer catch):", err);
        const isKnownError =
          err instanceof UploadTooLargeError ||
          err instanceof UploadUnknownError ||
          err instanceof UploadNetworkError;

        setError(isKnownError ? err : new UploadUnknownError(err));
      } finally {
        setWaitingForNetwork(false);
        setUploading(false);
      }

      return uploadedItems; // Return the uploaded items
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- createChatMutation changes identity every render
    [
      disabled,
      multiple,
      maxFiles,
      maxSizeBytes,
      maxSizeFormatted,
      chatId,
      assistantId,
      chatProviderId,
      // onSilentChatCreated,
      addFiles,
      onFilesUploaded,
      setUploading,
      setWaitingForNetwork,
      setError,
      setSilentChatId,
    ],
  );

  // Handle file drop from react-dropzone
  const onDrop = useCallback(
    (acceptedFiles: File[], rejectedFiles: FileRejection[]) => {
      if (disabled || isUploading) return;

      // Rejected files never reach the upload preflight; report them here.
      let unsupported: string[] = [];
      if (rejectedFiles.length > 0) {
        unsupported = rejectionNames(rejectedFiles, "file-invalid-type");
        if (unsupported.length > 0) {
          setError(new UnsupportedFileTypeError(unsupported));
        }
        const oversized = oversizedRejectionNames(rejectedFiles);
        if (oversized.length > 0) {
          setError(new UploadTooLargeError(maxSizeFormatted, oversized));
          return;
        }
      }

      // If we have accepted files, upload them
      if (acceptedFiles.length > 0) {
        void uploadFiles(acceptedFiles).then((uploaded) => {
          // uploadFiles clears the error slot on its way in; only a batch
          // that went through has wiped the report, so restore it then.
          if (uploaded !== undefined && unsupported.length > 0) {
            setError(new UnsupportedFileTypeError(unsupported));
          }
        });
      }
    },
    [disabled, isUploading, uploadFiles, setError, maxSizeFormatted],
  );

  // Create the dropzone hook instance
  const {
    getRootProps,
    getInputProps,
    isDragActive,
    isDragAccept,
    isDragReject,
    open,
  } = useDropzone({
    onDrop,
    accept:
      acceptedFileTypes.length > 0
        ? FileTypeUtil.getAcceptObject(acceptedFileTypes)
        : undefined,
    multiple,
    disabled: disabled || isUploading || !uploadEnabled,
    maxSize: maxSizeBytes,
  });

  // Format any dropzone validation errors or manually set errors
  const error = uploadError ?? null;

  return {
    getRootProps,
    getInputProps,
    isDragActive,
    isDragAccept,
    isDragReject,
    open,
    error,
    setError,
    uploadedFiles,
    isUploading,
    clearFiles,
    uploadFiles,
  };
}
