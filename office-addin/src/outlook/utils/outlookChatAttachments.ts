import { formatFileSize } from "@erato/frontend/library";

import { chatFileDownloader, plainChatFileId } from "../../utils/chatFile";

import type { ChatFileRef, ItemChangeIssue } from "./outlookItemChanges";
import type { ChatFileDownloader } from "../../utils/chatFile";

/**
 * Office.js on Mac takes at most 27,892,122 base64 characters for one file, the smallest limit of
 * its builds (web and Windows: 34,865,152).
 */
export const MAX_ATTACHMENT_BYTES = 20_000_000;
export const MAX_ATTACHMENTS_TOTAL_BYTES = 25_000_000;
const MAX_ATTACHMENT_NAME_CHARS = 255;

export const downloadAttachmentFile: ChatFileDownloader = chatFileDownloader(
  "outlook-attach-file",
);

export interface ChatAttachment {
  fileId: string;
  name: string;
  bytes: Uint8Array;
}

export type FetchedAttachments =
  | { ok: true; files: ChatAttachment[] }
  | { ok: false; issues: ItemChangeIssue[]; terminal: boolean };

const extensionOf = (name: string) => /\.[A-Za-z0-9]{1,10}$/.exec(name)?.[0];

/**
 * The name Outlook shows: the model's, ending in the file's own extension, without path characters.
 * A name with a dot of its own ("Report v1.2") or another extension still gets the file's, so the
 * name never hides what the file is.
 */
export function attachmentName(
  requested: string | null,
  original: string,
): string {
  const extension = extensionOf(original);
  let name = (requested ?? original).trim() || original;
  if (extension && !name.toLowerCase().endsWith(extension.toLowerCase()))
    name += extension;
  name = name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_");
  return name.length > MAX_ATTACHMENT_NAME_CHARS
    ? name.slice(name.length - MAX_ATTACHMENT_NAME_CHARS)
    : name;
}

/** Sizes in the model's messages read the same whatever the user's language. */
const modelSize = (bytes: number) => formatFileSize(bytes, "en");

/** Downloads the chat files a change attaches, each once, within Outlook's limits. */
export async function fetchChatAttachments(
  wanted: readonly { file: ChatFileRef; path: string }[],
  download: ChatFileDownloader,
  signal?: AbortSignal,
): Promise<FetchedAttachments> {
  const files: ChatAttachment[] = [];
  const issues: ItemChangeIssue[] = [];
  let terminal = false;
  let total = 0;
  const fetched = new Map<string, Awaited<ReturnType<ChatFileDownloader>>>();
  for (const { file, path } of wanted) {
    const fileId = plainChatFileId(file.fileId);
    if (!fetched.has(fileId))
      fetched.set(fileId, await download(fileId, MAX_ATTACHMENT_BYTES, signal));
    const result = fetched.get(fileId)!;
    if (!result.ok) {
      if (result.tooLarge)
        issues.push({
          path: `${path}/fileId`,
          code: "file_too_large",
          message: `The file is larger than ${modelSize(MAX_ATTACHMENT_BYTES)}, which Outlook cannot attach from the pane. Tell the user to attach it in Outlook.`,
        });
      else if (result.notFound)
        issues.push({
          path: `${path}/fileId`,
          code: "file_not_found",
          message:
            "No file of this chat has this id. Use a file id exactly as the chat shows it.",
        });
      else {
        terminal = true;
        issues.push({
          path: `${path}/fileId`,
          code: "file_unreadable",
          message: `The file could not be read (${result.reason}). Nothing was changed; tell the user.`,
        });
      }
      continue;
    }
    total += result.file.bytes.length;
    files.push({
      fileId,
      name: attachmentName(file.name, result.file.name),
      bytes: result.file.bytes,
    });
    // The rest need not be downloaded: the change is refused anyway.
    if (total > MAX_ATTACHMENTS_TOTAL_BYTES) break;
  }
  if (issues.length === 0 && total > MAX_ATTACHMENTS_TOTAL_BYTES)
    issues.push({
      path: wanted[0]?.path ?? "",
      code: "files_too_large",
      message: `The files add up to at least ${modelSize(total)}; at most ${modelSize(MAX_ATTACHMENTS_TOTAL_BYTES)} can be attached at once.`,
    });
  return issues.length > 0
    ? { ok: false, issues, terminal }
    : { ok: true, files };
}
