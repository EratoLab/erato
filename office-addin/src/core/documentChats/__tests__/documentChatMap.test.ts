import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  DOCUMENT_CHATS_MAX_AGE_MS,
  DOCUMENT_CHATS_MAX_ENTRIES,
  documentChatKey,
  documentChatMap,
  normalizeDocumentUrl,
} from "../documentChatMap";

const STORAGE_KEY = "erato.test.documentChats";
const chats = documentChatMap(STORAGE_KEY);

const REPORT_URL =
  "https://contoso.sharepoint.com/Shared%20Documents/report.docx";
const NOW = Date.UTC(2026, 9, 11);

const keyFor = (index: number) => index.toString(16).padStart(64, "0");

const storedKeys = () =>
  Object.keys(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}") as object);

describe("document chat map", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });

  describe("normalization", () => {
    it("drops query and fragment, lowercases and decodes a URL", () => {
      expect(
        normalizeDocumentUrl(
          "https://Contoso.SharePoint.com/Shared%20Documents/Report.docx?web=1#top",
        ),
      ).toBe("https://contoso.sharepoint.com/shared documents/report.docx");
    });

    it("unifies Windows separators and keeps a '#' that is part of a local file name", () => {
      expect(normalizeDocumentUrl("C:\\Users\\Erato\\Issue #5.docx")).toBe(
        "c:/users/erato/issue #5.docx",
      );
    });

    it("keeps a segment that does not decode", () => {
      expect(normalizeDocumentUrl("C:\\temp\\100% Final.docx")).toBe(
        "c:/temp/100% final.docx",
      );
    });
  });

  describe("document key", () => {
    it("hashes every spelling of one document to the same SHA-256 hex key", async () => {
      const key = await documentChatKey(REPORT_URL);

      expect(key).toMatch(/^[0-9a-f]{64}$/);
      await expect(
        documentChatKey(
          "https://contoso.sharepoint.com/shared documents/REPORT.docx?web=1",
        ),
      ).resolves.toBe(key);
      await expect(
        documentChatKey(
          "https://contoso.sharepoint.com/Shared%20Documents/other.docx",
        ),
      ).resolves.not.toBe(key);
    });

    it("gives an unsaved document no key", async () => {
      await expect(
        documentChatKey(`pane-session:${globalThis.crypto.randomUUID()}`),
      ).resolves.toBeNull();
      await expect(documentChatKey(null)).resolves.toBeNull();
      await expect(documentChatKey("")).resolves.toBeNull();
    });

    it("gives a title without a path no key", async () => {
      await expect(documentChatKey("Document1")).resolves.toBeNull();
      await expect(documentChatKey("Presentation1")).resolves.toBeNull();
    });

    it("keys a local file by its path, on either separator", async () => {
      await expect(
        documentChatKey("C:\\Users\\someone\\report.docx"),
      ).resolves.toBe(await documentChatKey("c:/users/someone/report.docx"));
      await expect(
        documentChatKey("/Users/someone/report.docx"),
      ).resolves.toMatch(/^[0-9a-f]{64}$/);
    });

    it("gives no key when hashing is unavailable", async () => {
      vi.spyOn(globalThis.crypto.subtle, "digest").mockRejectedValue(
        new Error("insecure context"),
      );

      await expect(documentChatKey(REPORT_URL)).resolves.toBeNull();
    });
  });

  it("stores the chat under the hash, never the document URL", async () => {
    const key = (await documentChatKey(REPORT_URL))!;

    chats.record(key, "chat-1", NOW);

    expect(chats.read(key, NOW)).toBe("chat-1");
    const raw = localStorage.getItem(STORAGE_KEY) ?? "";
    expect(raw).not.toMatch(/contoso|report|sharepoint/i);
    expect(JSON.parse(raw)).toEqual({
      [key]: { chatId: "chat-1", usedAt: NOW },
    });
  });

  it("evicts the least recently used document beyond the cap", () => {
    for (let index = 0; index <= DOCUMENT_CHATS_MAX_ENTRIES; index += 1) {
      chats.record(keyFor(index), `chat-${index}`, NOW + index);
    }

    expect(storedKeys()).toHaveLength(DOCUMENT_CHATS_MAX_ENTRIES);
    expect(chats.read(keyFor(0), NOW + 1000)).toBeNull();
    expect(chats.read(keyFor(1), NOW + 1000)).toBe("chat-1");
  });

  it("refreshes recency when a document records again", () => {
    for (let index = 0; index < DOCUMENT_CHATS_MAX_ENTRIES; index += 1) {
      chats.record(keyFor(index), `chat-${index}`, NOW + index);
    }
    chats.record(keyFor(0), "chat-0", NOW + 1000);
    chats.record(keyFor(9999), "chat-new", NOW + 1001);

    expect(chats.read(keyFor(0), NOW + 1002)).toBe("chat-0");
    expect(chats.read(keyFor(1), NOW + 1002)).toBeNull();
  });

  it("forgets documents unused for 60 days, on read and on write", () => {
    chats.record(keyFor(1), "chat-old", NOW);

    expect(chats.read(keyFor(1), NOW + DOCUMENT_CHATS_MAX_AGE_MS)).toBe(
      "chat-old",
    );
    expect(
      chats.read(keyFor(1), NOW + DOCUMENT_CHATS_MAX_AGE_MS + 1),
    ).toBeNull();

    chats.record(keyFor(2), "chat-new", NOW + DOCUMENT_CHATS_MAX_AGE_MS + 1);
    expect(storedKeys()).toEqual([keyFor(2)]);
  });

  it.each([
    ["not JSON", "{oops"],
    ["an array", "[]"],
    ["null", "null"],
    ["a string", '"chat-1"'],
  ])("treats %s in storage as empty", (_label, raw) => {
    localStorage.setItem(STORAGE_KEY, raw);

    expect(chats.read(keyFor(1), NOW)).toBeNull();
    chats.record(keyFor(1), "chat-1", NOW);
    expect(chats.read(keyFor(1), NOW)).toBe("chat-1");
  });

  it("drops malformed entries and keeps the valid ones", () => {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        [keyFor(1)]: { chatId: "chat-1", usedAt: NOW },
        [keyFor(2)]: { chatId: 7, usedAt: NOW },
        [keyFor(3)]: { chatId: "chat-3", usedAt: "yesterday" },
        [keyFor(4)]: { chatId: "", usedAt: NOW },
        "https://contoso.sharepoint.com/report.docx": {
          chatId: "chat-raw",
          usedAt: NOW,
        },
      }),
    );

    chats.record(keyFor(5), "chat-5", NOW);

    expect(storedKeys().sort()).toEqual([keyFor(1), keyFor(5)]);
  });

  it("keeps working when storage throws", () => {
    vi.spyOn(localStorage, "getItem").mockImplementation(() => {
      throw new Error("SecurityError");
    });
    vi.spyOn(localStorage, "setItem").mockImplementation(() => {
      throw new Error("QuotaExceededError");
    });

    expect(() => chats.record(keyFor(1), "chat-1", NOW)).not.toThrow();
    expect(chats.read(keyFor(1), NOW)).toBeNull();
    expect(() => chats.forget(keyFor(1), "chat-1", NOW)).not.toThrow();
  });

  it("forgets an entry only while it still names that chat", () => {
    chats.record(keyFor(1), "chat-2", NOW);

    chats.forget(keyFor(1), "chat-1", NOW);
    expect(chats.read(keyFor(1), NOW)).toBe("chat-2");

    chats.forget(keyFor(1), "chat-2", NOW);
    expect(chats.read(keyFor(1), NOW)).toBeNull();
  });
});
