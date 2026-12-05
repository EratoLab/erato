import {
  DOCUMENT_CHATS_MAX_AGE_MS,
  DOCUMENT_CHATS_MAX_ENTRIES,
  documentChatKey,
  documentChatMap,
  normalizeDocumentUrl,
} from "../core/documentChats/documentChatMap";

/** Each Word document's last chat, keyed by a hash of its URL so no document path is stored. */
export const WORD_DOCUMENT_CHATS_KEY = "erato.addin.word.documentChats.v1";

export const WORD_DOCUMENT_CHATS_MAX_ENTRIES = DOCUMENT_CHATS_MAX_ENTRIES;
export const WORD_DOCUMENT_CHATS_MAX_AGE_MS = DOCUMENT_CHATS_MAX_AGE_MS;

export const wordDocumentChats = documentChatMap(WORD_DOCUMENT_CHATS_KEY);

export const normalizeWordDocumentUrl = normalizeDocumentUrl;

export const wordDocumentChatKey = (identity: string) =>
  documentChatKey(identity);

export const readWordDocumentChat = wordDocumentChats.read;
export const recordWordDocumentChat = wordDocumentChats.record;
export const forgetWordDocumentChat = wordDocumentChats.forget;
