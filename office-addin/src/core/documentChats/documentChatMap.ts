/** Each document's last chat, keyed by a hash of its URL so no document path is stored. */

export const DOCUMENT_CHATS_MAX_ENTRIES = 200;
export const DOCUMENT_CHATS_MAX_AGE_MS = 60 * 24 * 60 * 60 * 1000;

export const PANE_SESSION_PREFIX = "pane-session:";
const DOCUMENT_KEY_PATTERN = /^[0-9a-f]{64}$/;
const URL_SCHEME_PATTERN = /^[a-z][a-z0-9+.-]*:\/\//i;

interface DocumentChatEntry {
  chatId: string;
  usedAt: number;
}

function isEntry(value: unknown): value is DocumentChatEntry {
  if (value === null || typeof value !== "object") return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.chatId === "string" &&
    candidate.chatId.length > 0 &&
    typeof candidate.usedAt === "number" &&
    Number.isFinite(candidate.usedAt)
  );
}

function decodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

/** One spelling per document: Office reports the same file with differing case, separators and escaping. */
export function normalizeDocumentUrl(url: string): string {
  // "#" is legal in a local file name, so only a scheme URL has a query or fragment to drop.
  const withoutQuery = URL_SCHEME_PATTERN.test(url)
    ? (url.split(/[?#]/, 1)[0] ?? url)
    : url;
  return withoutQuery
    .replace(/\\/g, "/")
    .split("/")
    .map(decodeSegment)
    .join("/")
    .toLowerCase();
}

/** Null for an unsaved document, or when hashing is unavailable: such a pane always starts a new chat. */
export async function documentChatKey(
  identity: string | null,
): Promise<string | null> {
  // A host may report an unsaved document's title ("Presentation1") where a saved one has a path.
  if (
    identity === null ||
    identity.startsWith(PANE_SESSION_PREFIX) ||
    !/[/\\]/.test(identity)
  ) {
    return null;
  }
  try {
    const digest = await globalThis.crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(normalizeDocumentUrl(identity)),
    );
    return Array.from(new Uint8Array(digest), (byte) =>
      byte.toString(16).padStart(2, "0"),
    ).join("");
  } catch {
    return null;
  }
}

export interface DocumentChatMap {
  read: (documentKey: string, now?: number) => string | null;
  record: (documentKey: string, chatId: string, now?: number) => void;
  /** Only drops the entry while it still names `chatId`; another pane may have moved it on. */
  forget: (documentKey: string, chatId: string, now?: number) => void;
}

export function documentChatMap(storageKey: string): DocumentChatMap {
  const readEntries = (now: number): Map<string, DocumentChatEntry> => {
    const entries = new Map<string, DocumentChatEntry>();
    let parsed: unknown;
    try {
      const raw = localStorage.getItem(storageKey);
      if (raw === null) return entries;
      parsed = JSON.parse(raw);
    } catch {
      return entries;
    }
    if (
      parsed === null ||
      typeof parsed !== "object" ||
      Array.isArray(parsed)
    ) {
      return entries;
    }
    for (const [key, value] of Object.entries(parsed)) {
      if (
        DOCUMENT_KEY_PATTERN.test(key) &&
        isEntry(value) &&
        now - value.usedAt <= DOCUMENT_CHATS_MAX_AGE_MS
      ) {
        entries.set(key, { chatId: value.chatId, usedAt: value.usedAt });
      }
    }
    return entries;
  };

  const writeEntries = (entries: Map<string, DocumentChatEntry>): void => {
    const kept = [...entries]
      .sort(([, left], [, right]) => right.usedAt - left.usedAt)
      .slice(0, DOCUMENT_CHATS_MAX_ENTRIES);
    try {
      localStorage.setItem(
        storageKey,
        JSON.stringify(Object.fromEntries(kept)),
      );
    } catch {
      // Quota or blocked storage: the pane keeps working, the document just won't resume.
    }
  };

  return {
    read: (documentKey, now = Date.now()) =>
      readEntries(now).get(documentKey)?.chatId ?? null,
    record: (documentKey, chatId, now = Date.now()) => {
      const entries = readEntries(now);
      entries.set(documentKey, { chatId, usedAt: now });
      writeEntries(entries);
    },
    forget: (documentKey, chatId, now = Date.now()) => {
      const entries = readEntries(now);
      if (entries.get(documentKey)?.chatId !== chatId) return;
      entries.delete(documentKey);
      writeEntries(entries);
    },
  };
}
