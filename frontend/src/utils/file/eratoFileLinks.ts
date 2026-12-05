export const ERATO_FILE_URL_REGEX = /erato-file:\/\/[^\s)]+/g;

export const eratoFileIdOf = (url: string): string | null => {
  if (!url.startsWith("erato-file://")) {
    return null;
  }

  try {
    const urlObj = new URL(url);
    return urlObj.hostname || urlObj.pathname.replace(/^\/\//, "");
  } catch {
    return null;
  }
};

export const eratoFileIdsInText = (text: string): Set<string> => {
  const fileIds = new Set<string>();

  for (const match of text.matchAll(ERATO_FILE_URL_REGEX)) {
    const fileId = eratoFileIdOf(match[0]);
    if (fileId) {
      fileIds.add(fileId);
    }
  }

  return fileIds;
};

/**
 * The files a tool call returned: its stored output names each one with an
 * `erato-file://` link where the server's result carried the bytes.
 */
export const eratoFileIdsIn = (value: unknown): string[] => {
  if (typeof value === "string") {
    const fileId = eratoFileIdOf(value);
    return fileId ? [fileId] : [];
  }
  if (Array.isArray(value)) {
    return value.flatMap(eratoFileIdsIn);
  }
  if (typeof value === "object" && value !== null) {
    return Object.values(value).flatMap(eratoFileIdsIn);
  }
  return [];
};

export interface NamedFile {
  fileId: string;
  /** Named by the bare id, as a client tool lists the files it uploaded. */
  bare: boolean;
}

/**
 * Which of `fileIds` a tool call's output names, in order: as an
 * `erato-file://` link or, as a client tool's file list does, by the bare id.
 */
export const fileIdsNamedIn = (
  value: unknown,
  fileIds: ReadonlySet<string>,
): NamedFile[] => {
  if (typeof value === "string") {
    const linked = eratoFileIdOf(value);
    if (linked !== null) {
      return fileIds.has(linked) ? [{ fileId: linked, bare: false }] : [];
    }
    return fileIds.has(value) ? [{ fileId: value, bare: true }] : [];
  }
  if (Array.isArray(value)) {
    return value.flatMap((item) => fileIdsNamedIn(item, fileIds));
  }
  if (typeof value === "object" && value !== null) {
    return Object.values(value).flatMap((item) =>
      fileIdsNamedIn(item, fileIds),
    );
  }
  return [];
};
