import {
  ERATO_FILE_URL_REGEX,
  eratoFileIdOf,
  fileIdsNamedIn,
} from "@/utils/file/eratoFileLinks";
import { isImageFile } from "@/utils/file/fileTypeUtils";

import type { FileUploadItem } from "@/lib/generated/v1betaApi/v1betaApiSchemas";
import type { UiChatMessage } from "@/utils/adapters/messageAdapter";

type ContentPart = UiChatMessage["content"][number];

const pointerIds = (content: readonly ContentPart[]): string[] => [
  ...new Set(
    content.flatMap((part) =>
      part.content_type === "text_file_pointer" ? [part.file_upload_id] : [],
    ),
  ),
];

/**
 * An assistant message carries the documents its generation produced as
 * `text_file_pointer` parts rather than in `input_files_ids`. The pointer half
 * is assistant-only: on a user message a pointer echoes an upload that
 * `input_files_ids` already names.
 */
const generatedDocumentIds = (message: UiChatMessage): string[] =>
  message.role === "user" ? [] : pointerIds(message.content);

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

/** The documents each call returned, by its tool call id. */
export const toolCallFileIds = (
  content: readonly ContentPart[],
): Map<string, string[]> => {
  const byCall = new Map<string, string[]>();
  const documents = new Set(pointerIds(content));
  if (documents.size === 0) {
    return byCall;
  }
  const mentioned = new Set<string>();
  for (const part of content) {
    if (part.content_type !== "tool_use") continue;
    const returned: string[] = [];
    for (const fileId of fileIdsNamedIn(part.output, documents)) {
      if (mentioned.has(fileId)) continue;
      mentioned.add(fileId);
      returned.push(fileId);
    }
    if (part.tool_call_id && returned.length > 0) {
      byCall.set(part.tool_call_id, [
        ...(byCall.get(part.tool_call_id) ?? []),
        ...returned,
      ]);
    }
  }
  return byCall;
};

const FOOTNOTE_DEFINITION = /^ {0,3}\[\^[^\]\n]+\]:/;
const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const IMAGE_EMBED = /!\[[^\]]*\]\([^)]*\)/g;
const INLINE_CODE = /`[^`\n]*`/g;

/**
 * A link offers a file when it hands over the whole file. A footnote or a
 * link to a place in a file (`#page=`, `#msg=`) cites it as a source, an
 * image embed shows it in place, and code only quotes a reference.
 */
const offeredInText = (text: string): string[] => {
  let inFootnote = false;
  let fence: string | null = null;
  const body = text
    .split("\n")
    .filter((line) => {
      const opened = FENCE.exec(line)?.[1];
      if (fence !== null) {
        if (opened?.startsWith(fence)) fence = null;
        return false;
      }
      if (opened !== undefined) {
        fence = opened;
        return false;
      }
      if (FOOTNOTE_DEFINITION.test(line)) inFootnote = true;
      else if (line.trim() !== "" && !/^\s/.test(line)) inFootnote = false;
      return !inFootnote;
    })
    .join("\n")
    .replace(IMAGE_EMBED, "")
    .replace(INLINE_CODE, "");
  return [...body.matchAll(ERATO_FILE_URL_REGEX)].flatMap(([match]) => {
    const url = match.replace(/>$/, "");
    if (url.includes("#")) return [];
    const fileId = eratoFileIdOf(url);
    return fileId ? [fileId] : [];
  });
};

/**
 * The files a message offers as attachments.
 *
 * Every file a tool made or fetched is a work file, kept in the details of the
 * call that returned it. The answer offers one by linking it, so the message
 * shows exactly those, in the order the answer links them, including files an
 * earlier message carries. Images show in place, never as attachments. A
 * document no call names has no details to live in, so it is offered as well.
 */
export const messageAttachmentFileIds = (
  message: UiChatMessage,
  filesById: Partial<Record<string, FileUploadItem>> = {},
): string[] => {
  const uploads = message.input_files_ids ?? [];
  const generated = generatedDocumentIds(message);
  if (message.role === "user") {
    return [...new Set(uploads)];
  }
  const own = new Set(generated);
  const linked = message.content
    .flatMap((part) =>
      part.content_type === "text" ? offeredInText(part.text) : [],
    )
    .filter((fileId) => {
      const file = filesById[fileId];
      if (file) return !isImageFile(file.filename);
      return own.has(fileId);
    });
  const named = new Set([...toolCallFileIds(message.content).values()].flat());
  const homeless = generated.filter((fileId) => !named.has(fileId));
  return [...new Set([...uploads, ...linked, ...homeless])];
};
