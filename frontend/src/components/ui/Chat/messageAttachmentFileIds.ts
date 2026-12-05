import {
  eratoFileIdsInText,
  fileIdsNamedIn,
} from "@/utils/file/eratoFileLinks";

import type { FileUploadItem } from "@/lib/generated/v1betaApi/v1betaApiSchemas";
import type { UiChatMessage } from "@/utils/adapters/messageAdapter";

/**
 * An assistant message carries the documents its generation produced as
 * `text_file_pointer` parts rather than in `input_files_ids`. The pointer half
 * is assistant-only: on a user message a pointer echoes an upload that
 * `input_files_ids` already names.
 */
const generatedDocumentIds = (message: UiChatMessage): string[] =>
  message.role === "user"
    ? []
    : [
        ...new Set(
          message.content.flatMap((part) =>
            part.content_type === "text_file_pointer"
              ? [part.file_upload_id]
              : [],
          ),
        ),
      ];

/**
 * Every file a message carries, offered or not, so that a link to any of them
 * resolves.
 */
export const messageFileIds = (message: UiChatMessage): string[] => [
  ...new Set([
    ...(message.input_files_ids ?? []),
    ...generatedDocumentIds(message),
  ]),
];

const fileKind = (
  fileId: string,
  filesById: Partial<Record<string, FileUploadItem>>,
): string => {
  const name = filesById[fileId]?.filename;
  if (name === undefined) {
    // Unknown until it resolves, so it competes with no other file.
    return `\0${fileId}`;
  }
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
};

/**
 * The files a message offers as attachments, in the order it attached them.
 *
 * Tool calls can hand back several versions of a document on the way to the
 * answer. The message offers the documents its text links to; when it links
 * none, the last one of each kind. The others stay in the details of the call
 * that returned them, and a document no call names stays offered, since it
 * has no other place.
 */
export const messageAttachmentFileIds = (
  message: UiChatMessage,
  filesById: Record<string, FileUploadItem> = {},
): string[] => {
  const generated = generatedDocumentIds(message);
  const uploads = message.input_files_ids ?? [];
  if (generated.length <= 1) {
    return [...new Set([...uploads, ...generated])];
  }

  const linked = new Set(
    message.content.flatMap((part) =>
      part.content_type === "text" ? [...eratoFileIdsInText(part.text)] : [],
    ),
  );
  const linkedGenerated = generated.filter((fileId) => linked.has(fileId));
  const offered = new Set(
    linkedGenerated.length > 0
      ? linkedGenerated
      : [
          ...new Map(
            generated.map((fileId) => [fileKind(fileId, filesById), fileId]),
          ).values(),
        ],
  );

  const generatedSet = new Set(generated);
  const namedByCall = new Set(
    message.content.flatMap((part) =>
      part.content_type === "tool_use"
        ? fileIdsNamedIn(part.output, generatedSet)
        : [],
    ),
  );

  return [
    ...new Set([
      ...uploads,
      ...generated.filter(
        (fileId) => offered.has(fileId) || !namedByCall.has(fileId),
      ),
    ]),
  ];
};
