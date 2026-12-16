import { t } from "@lingui/core/macro";

import { Button } from "@/components/ui/Controls/Button";
import { Alert } from "@/components/ui/Feedback/Alert";
import {
  FilePreviewContent,
  previewWidthClass,
  resolvePreviewKind,
  type PreviewKind,
} from "@/components/ui/FilePreview/FilePreviewContent";
import { OutlookSourceAction } from "@/components/ui/FilePreview/OutlookSourceAction";
import { AudioTranscriptExcerpt } from "@/components/ui/FileUpload/AudioTranscriptExcerpt";
import {
  getFileName,
  getFilePreviewUrl,
} from "@/components/ui/FileUpload/FilePreviewBase";
import {
  audioTranscriptionPendingText,
  audioTranscriptionTileStatus,
  getDisplayTranscript,
} from "@/components/ui/FileUpload/audioTranscriptionStatus";
import { downloadFile } from "@/lib/fileDownload";

import { ModalBase } from "./ModalBase";

import type { FileUploadItem } from "@/lib/generated/v1betaApi/v1betaApiSchemas";
import type React from "react";

const getPreviewUrl = (
  file: Pick<FileUploadItem, "preview_url">,
): string | undefined =>
  typeof file.preview_url === "string" ? file.preview_url : undefined;

/**
 * Asks the renderer itself what it can draw, rather than keeping a second list
 * beside it. The two used to be maintained separately and drifted: a type the
 * renderer handled was refused here, and the user saw "not available" for a
 * file that was perfectly previewable.
 */
const resolvePreviewSource = (
  file: FileUploadItem,
): { url: string; canPreview: boolean; kind: PreviewKind | null } => {
  const previewUrl = getPreviewUrl(file);
  const kind = resolvePreviewKind(
    file.filename,
    file.file_capability.mime_types[0],
  );
  if (kind === null) {
    return { url: "", canPreview: false, kind };
  }
  return { url: previewUrl ?? "", canPreview: Boolean(previewUrl), kind };
};

interface FilePreviewModalProps {
  isOpen: boolean;
  onClose: () => void;
  file: FileUploadItem | null;
  /**
   * Replaces the "not previewable" body when the caller knows why no preview
   * source exists. Callers that withhold a preview URL for reasons other than
   * the file type — a size refusal, a failed fetch — would otherwise show a
   * wrong explanation.
   */
  notPreviewableReason?: string;
  /**
   * Files the previewed one can be resolved against. Forwarded to viewers that
   * reference other uploads by name rather than carrying their bytes.
   */
  relatedFiles?: readonly FileUploadItem[];
}

/**
 * A staged recording's status and transcript as of opening; the tile only
 * carries the status.
 */
const AudioTranscriptionSection = ({ file }: { file: FileUploadItem }) => {
  const status = audioTranscriptionTileStatus(file);
  if (!status) {
    return null;
  }
  const transcript = getDisplayTranscript(
    file.audio_transcription?.transcript,
    file.audio_transcription?.chunks,
  );
  return (
    <section
      className="mb-4 flex flex-col gap-2 text-left"
      data-ui="file-preview-audio-transcription"
      data-status={status.phase}
    >
      <p
        className={
          status.tone === "error"
            ? "text-sm font-medium text-theme-error-fg"
            : "text-sm font-medium text-theme-fg-secondary"
        }
      >
        {status.metaLabel}
      </p>
      {status.tone === "error" && status.title ? (
        <Alert type="error" role="none">
          {status.title}
        </Alert>
      ) : null}
      {transcript ? (
        <AudioTranscriptExcerpt transcript={transcript} />
      ) : status.busy ? (
        <p className="text-sm text-theme-fg-secondary">
          {audioTranscriptionPendingText()}
        </p>
      ) : null}
    </section>
  );
};

/**
 * Modal specifically for displaying file previews.
 */
export const FilePreviewModal: React.FC<FilePreviewModalProps> = ({
  isOpen,
  onClose,
  file,
  notPreviewableReason,
  relatedFiles,
}) => {
  if (!file) {
    return null;
  }

  const isUnavailableMissingPermissions =
    file.file_contents_unavailable_missing_permissions;
  const { url, canPreview, kind } = resolvePreviewSource(file);

  const actionButtons = !isUnavailableMissingPermissions &&
    (file.download_url || file.outlook_provenance) && (
      <div className="flex flex-wrap justify-center gap-3">
        <OutlookSourceAction
          key={file.id}
          provenance={file.outlook_provenance}
        />
        {file.download_url && (
          <Button
            onClick={(event) => {
              const { download_url: downloadUrl } = file;
              downloadFile(
                {
                  name: getFileName(file),
                  content: getFilePreviewUrl(file) ?? downloadUrl,
                },
                // eslint-disable-next-line lingui/no-unlocalized-strings
                () => window.open(downloadUrl, "_blank"),
                event.currentTarget,
              );
            }}
            variant="primary"
          >
            {t`Download File`}
          </Button>
        )}
      </div>
    );

  const renderPreview = () => {
    if (isUnavailableMissingPermissions) {
      return (
        <div className="text-center">
          <Alert type="warning" className="mb-4">
            {t({
              id: "filePreviewModal.unavailableMissingPermissions",
              message:
                "This file is unavailable because you do not have permission to access it.",
            })}
          </Alert>
        </div>
      );
    }

    if (canPreview) {
      return (
        <>
          <AudioTranscriptionSection file={file} />
          <FilePreviewContent
            filename={file.filename}
            url={url}
            mimeType={file.file_capability.mime_types[0]}
            relatedFiles={relatedFiles}
          />
        </>
      );
    }

    return (
      <div className="text-center">
        <AudioTranscriptionSection file={file} />
        <Alert type="info" className="mb-4">
          {notPreviewableReason ??
            t`Preview is not available for this file type.`}
        </Alert>
      </div>
    );
  };

  return (
    <ModalBase
      isOpen={isOpen}
      onClose={onClose}
      title={`${t`Preview:`} ${getFileName(file)}`}
      footer={actionButtons}
      bodyClassName={
        canPreview && (kind === "text" || kind === "html" || kind === "csv")
          ? "flex flex-col"
          : undefined
      }
      contentClassName={canPreview ? previewWidthClass(kind) : "max-w-md"}
    >
      {renderPreview()}
    </ModalBase>
  );
};

// eslint-disable-next-line lingui/no-unlocalized-strings
FilePreviewModal.displayName = "FilePreviewModal";
