import { t } from "@lingui/core/macro";
import { createContext, useContext } from "react";

import { McpAppViewFiles } from "./McpAppViewFiles";

import type { FileUploadItem } from "@/lib/generated/v1betaApi/v1betaApiSchemas";

export interface ToolCallFilesValue {
  /** The files each call returned, by its tool call id. */
  byCall: ReadonlyMap<string, readonly string[]>;
  filesById: Record<string, FileUploadItem>;
  onFilePreview?: (file: FileUploadItem) => void;
}

export const ToolCallFilesContext = createContext<ToolCallFilesValue | null>(
  null,
);

/**
 * The files a call returned, in its details. A message offers only the
 * documents of its answer, so an earlier version is reached here.
 */
export const ToolCallFiles = ({ toolCallId }: { toolCallId?: string }) => {
  const value = useContext(ToolCallFilesContext);
  const fileIds = toolCallId ? value?.byCall.get(toolCallId) : undefined;
  if (!value || !fileIds || fileIds.length === 0) {
    return null;
  }

  return (
    <div data-testid="tool-call-files">
      <div className="mb-2 text-xs font-medium text-theme-fg-secondary">
        {t({ id: "toolcall.files.title", message: "Files" })}
      </div>
      <McpAppViewFiles
        fileIds={fileIds}
        filesById={value.filesById}
        onFilePreview={value.onFilePreview}
      />
    </div>
  );
};
