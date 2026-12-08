import { chatFileDownloader, plainChatFileId } from "../../utils/chatFile";

import type {
  ChatFileDownload,
  ChatFileDownloader,
  DownloadedChatFile,
} from "../../utils/chatFile";

export type DownloadedFile = DownloadedChatFile;
export type FileDownload = ChatFileDownload;
export type FileDownloader = ChatFileDownloader;

/** A file of this chat, read through the backend's same-origin proxy where it has one. */
export const downloadChatFile: FileDownloader = chatFileDownloader(
  "powerpoint-insert-slides",
);

/** The model may pass a file id as the chat shows it. */
export const plainFileId = plainChatFileId;

export { bytesToBase64 } from "../../utils/chatFile";
