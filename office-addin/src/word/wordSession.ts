import { noteWordActiveChat } from "./utils/wordChangeJournal";
import { getWordDocumentIdentity } from "./utils/wordDocumentIdentity";
import { wordDocumentChats } from "./wordDocumentChatMap";
import { createDocumentSessionController } from "../core/documentChats/documentSession";
import { readLiveOfficeDocumentUrl } from "../utils/officeDocumentUrl";

/** Written by builds that shared one open chat across every Word document. */
export const LEGACY_WORD_CURRENT_CHAT_KEY = "erato.addin.word.currentChat.v1";

// Writes from the pane count as a chat's own only while it is the one shown, so another chat's
// Apply ends this chat's document approval.
export const WordAddinSessionController = createDocumentSessionController({
  chats: wordDocumentChats,
  identity: getWordDocumentIdentity,
  readLiveUrl: readLiveOfficeDocumentUrl,
  legacyCurrentChatKey: LEGACY_WORD_CURRENT_CHAT_KEY,
  onShownChat: noteWordActiveChat,
});
