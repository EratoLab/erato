/**
 * Hook for handling chat input functionality
 *
 * This hook encapsulates the logic for the chat input component,
 * including file attachment management and form submission.
 */
import { useState, useCallback, useLayoutEffect, useRef } from "react";

import { TooManyFilesError } from "@/hooks/files/errors";
import { createLogger } from "@/utils/debugLogger";
import { mergeUniqueFilesById } from "@/utils/file/mergeUniqueFilesById";

import type { FileUploadItem } from "@/lib/generated/v1betaApi/v1betaApiSchemas";
import type { FormEvent } from "react";

const logger = createLogger("HOOK", "useChatInputHandlers");

function isAudioTranscriptionAttachment(file: FileUploadItem): boolean {
  return Boolean(file.audio_transcription);
}

/** Staged files with `files` added, before the limit. */
function mergeStagedFiles(
  prevFiles: FileUploadItem[],
  files: FileUploadItem[],
): FileUploadItem[] {
  const incomingAudioFiles = files.filter(isAudioTranscriptionAttachment);
  if (incomingAudioFiles.length === 0) {
    return mergeUniqueFilesById(prevFiles, files);
  }
  // Keep at most one audio file and always prefer the most recently uploaded audio attachment.
  return [
    ...mergeUniqueFilesById(
      prevFiles.filter((file) => !isAudioTranscriptionAttachment(file)),
      files.filter((file) => !isAudioTranscriptionAttachment(file)),
    ),
    incomingAudioFiles[incomingAudioFiles.length - 1],
  ];
}

interface UseChatInputHandlersResult {
  /** Currently attached files */
  attachedFiles: FileUploadItem[];
  /** Any error related to file handling */
  fileError: string | null;
  /** Set file error message */
  setFileError: (error: string | null) => void;
  /** Handle files that have been uploaded */
  handleFilesUploaded: (files: FileUploadItem[]) => void;
  /** Handle removing a specific file */
  handleRemoveFile: (fileIdOrFile: string | FileUploadItem) => void;
  /** Handle removing all files */
  handleRemoveAllFiles: () => void;
  /** Set attached files explicitly (e.g., when entering edit mode) */
  setAttachedFiles: (files: FileUploadItem[]) => void;
  /** Factory function to create a submit handler with the current state */
  createSubmitHandler: (
    message: string,
    attachedFiles: FileUploadItem[],
    onSendMessage: (message: string, inputFileIds?: string[]) => void,
    isLoading: boolean,
    disabled: boolean,
    resetMessage: () => void,
  ) => (e: FormEvent) => void;
}

/**
 * Hook for managing chat input state and handlers
 */
export function useChatInputHandlers(
  maxFiles: number = 5,
  handleFileAttachments?: (files: FileUploadItem[]) => void,
  initialFiles: FileUploadItem[] = [],
): UseChatInputHandlersResult {
  const [attachedFiles, setAttachedFilesState] =
    useState<FileUploadItem[]>(initialFiles);
  const [fileError, setFileError] = useState<string | null>(null);

  // Read when files arrive, so the callback keeps its identity.
  const attachedFilesRef = useRef(attachedFiles);
  useLayoutEffect(() => {
    attachedFilesRef.current = attachedFiles;
  });

  // Handle uploaded files
  const handleFilesUploaded = useCallback(
    (files: FileUploadItem[]) => {
      logger.log("handleFilesUploaded called with:", files);
      if (mergeStagedFiles(attachedFilesRef.current, files).length > maxFiles) {
        setFileError(new TooManyFilesError(maxFiles).message);
      }
      setAttachedFilesState((prevFiles) => {
        const limitedFiles = mergeStagedFiles(prevFiles, files).slice(
          0,
          maxFiles,
        );

        // Notify parent component if handler provided
        if (handleFileAttachments) {
          handleFileAttachments(limitedFiles);
        }

        logger.log("Updated attachedFiles state:", limitedFiles);
        return limitedFiles;
      });
    },
    [maxFiles, handleFileAttachments],
  );

  // Handle removing a file
  const handleRemoveFile = useCallback(
    (fileIdOrFile: string | FileUploadItem) => {
      const fileId =
        typeof fileIdOrFile === "string" ? fileIdOrFile : fileIdOrFile.id;

      logger.log(`handleRemoveFile called for ID: ${fileId}`);
      setAttachedFilesState((prevFiles) => {
        const updatedFiles = prevFiles.filter((file) => file.id !== fileId);

        // Notify parent component if handler provided
        if (handleFileAttachments) {
          handleFileAttachments(updatedFiles);
        }

        logger.log("Updated attachedFiles state after removal:", updatedFiles);
        return updatedFiles;
      });
    },
    [handleFileAttachments],
  );

  // Handle removing all files
  const handleRemoveAllFiles = useCallback(() => {
    logger.log("handleRemoveAllFiles called");
    setAttachedFilesState([]);

    // Notify parent component if handler provided
    if (handleFileAttachments) {
      handleFileAttachments([]);
    }
  }, [handleFileAttachments]);

  const setAttachedFiles = useCallback(
    (files: FileUploadItem[]) => {
      setAttachedFilesState(files);
      if (handleFileAttachments) {
        handleFileAttachments(files);
      }
    },
    [handleFileAttachments],
  );

  // Create a submit handler with current state
  const createSubmitHandler = useCallback(
    (
      message: string,
      attachedFiles: FileUploadItem[],
      onSendMessage: (message: string, inputFileIds?: string[]) => void,
      isLoading: boolean,
      disabled: boolean,
      resetMessage: () => void,
    ) => {
      return (e: FormEvent) => {
        e.preventDefault();

        // Don't submit if loading or disabled
        if (isLoading || disabled) {
          return;
        }

        // Check if there's a message or files to send
        const trimmedMessage = message.trim();
        const fileIds = attachedFiles.map((file) => file.id);

        if (trimmedMessage || fileIds.length > 0) {
          onSendMessage(
            trimmedMessage,
            fileIds.length > 0 ? fileIds : undefined,
          );
          resetMessage();
          // Clear attached files after sending
          handleRemoveAllFiles();
        }
      };
    },
    [handleRemoveAllFiles], // handleRemoveAllFiles dependency for clearing files after send
  );

  return {
    attachedFiles,
    fileError,
    setFileError,
    handleFilesUploaded,
    handleRemoveFile,
    handleRemoveAllFiles,
    setAttachedFiles,
    createSubmitHandler,
  };
}
