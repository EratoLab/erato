import { documentChatMap } from "../core/documentChats/documentChatMap";

/** Each Word document's last chat, keyed by a hash of its URL so no document path is stored. */
export const WORD_DOCUMENT_CHATS_KEY = "erato.addin.word.documentChats.v1";

export const wordDocumentChats = documentChatMap(WORD_DOCUMENT_CHATS_KEY);
