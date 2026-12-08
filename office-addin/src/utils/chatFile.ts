import { fetchGetFile, fetchWithAuthRecovery } from "@erato/frontend/library";

export interface DownloadedChatFile {
  name: string;
  bytes: Uint8Array;
}

export type ChatFileDownload =
  | { ok: true; file: DownloadedChatFile }
  | { ok: false; notFound: boolean; reason: string; tooLarge?: boolean };

export type ChatFileDownloader = (
  fileId: string,
  maxBytes: number,
  signal?: AbortSignal,
) => Promise<ChatFileDownload>;

/** The model may pass a file id as the chat shows it. */
export const plainChatFileId = (fileId: string) =>
  fileId.trim().replace(/^erato-file:\/\//, "");

const STATUS_REASONS: [number, number, string][] = [
  [401, 403, "not allowed"],
  [413, 413, "too large"],
  [400, 499, "not accepted"],
  [500, 599, "server error"],
];

/** A reason that reads the same in every browser: the files API throws `{status}` or a network error. */
export function chatFileErrorText(error: unknown): string {
  if (error instanceof DOMException && error.name === "AbortError")
    return "cancelled";
  if (error && typeof error === "object" && "status" in error) {
    const status = error.status;
    if (typeof status === "number")
      return `HTTP ${status}, ${STATUS_REASONS.find(([from, to]) => status >= from && status <= to)?.[2] ?? "refused"}`;
  }
  const message =
    error && typeof error === "object" && "message" in error
      ? error.message
      : undefined;
  if (typeof message === "string")
    return message.startsWith("Network error") ? "network error" : message;
  return "unknown error";
}

const statusOf = (error: unknown) =>
  error && typeof error === "object" && "status" in error
    ? error.status
    : undefined;

/** A file the user can read, through the backend's same-origin proxy where it has one. */
export function chatFileDownloader(authReason: string): ChatFileDownloader {
  return async (fileId, maxBytes, signal) => {
    try {
      const file = await fetchGetFile({ pathParams: { fileId } }, signal);
      if (file.file_contents_unavailable_missing_permissions)
        return { ok: false, notFound: false, reason: "not allowed" };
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
        ? await fetchWithAuthRecovery(download, authReason)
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
        reason: chatFileErrorText(error),
      };
    }
  };
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 8192)
    binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(binary);
}
