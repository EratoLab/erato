import { fetchGetFile, fetchWithAuthRecovery } from "@erato/frontend/library";

import { uploadErrorText } from "./powerpointViewSlide";

export interface DownloadedFile {
  name: string;
  bytes: Uint8Array;
}

export type FileDownload =
  | { ok: true; file: DownloadedFile }
  | { ok: false; notFound: boolean; reason: string; tooLarge?: boolean };

export type FileDownloader = (
  fileId: string,
  maxBytes: number,
  signal?: AbortSignal,
) => Promise<FileDownload>;

/** The model may pass a file id as the chat shows it. */
export const plainFileId = (fileId: string) =>
  fileId.replace(/^erato-file:\/\//, "");

const statusOf = (error: unknown) =>
  error && typeof error === "object" && "status" in error
    ? error.status
    : undefined;

/** A file of this chat, read through the backend's same-origin proxy where it has one. */
export const downloadChatFile: FileDownloader = async (
  fileId,
  maxBytes,
  signal,
) => {
  try {
    const file = await fetchGetFile({ pathParams: { fileId } }, signal);
    const href = file.preview_url ?? file.download_url;
    if (!href)
      return { ok: false, notFound: false, reason: "the file has no link" };
    const url = new URL(href, window.location.href);
    const sameOrigin = url.origin === window.location.origin;
    const download = () =>
      fetch(url.href, {
        signal,
        credentials: sameOrigin ? "same-origin" : "omit",
      });
    const response = sameOrigin
      ? await fetchWithAuthRecovery(download, "powerpoint-insert-slides")
      : await download();
    if (!response.ok) throw { status: response.status };
    const length = Number(response.headers.get("content-length") ?? "");
    if (length > maxBytes)
      return { ok: false, notFound: false, reason: "", tooLarge: true };
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.length > maxBytes)
      return { ok: false, notFound: false, reason: "", tooLarge: true };
    return { ok: true, file: { name: file.filename, bytes } };
  } catch (error) {
    const status = statusOf(error);
    return {
      ok: false,
      notFound: status === 404 || status === 403,
      reason: uploadErrorText(error),
    };
  }
};

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 8192)
    binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(binary);
}
