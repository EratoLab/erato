import { documentChatMap } from "../core/documentChats/documentChatMap";
import { createDocumentSessionController } from "../core/documentChats/documentSession";
import {
  officeDocumentUrl,
  readLiveOfficeDocumentUrl,
} from "../utils/officeDocumentUrl";

/** Written by builds that shared one open chat across every presentation. */
export const POWERPOINT_CURRENT_CHAT_KEY =
  "erato.addin.powerpoint.currentChat.v1";

export const POWERPOINT_DOCUMENT_CHATS_KEY =
  "erato.addin.powerpoint.documentChats.v1";

export const powerpointDocumentChats = documentChatMap(
  POWERPOINT_DOCUMENT_CHATS_KEY,
);

export const PowerPointAddinSessionController = createDocumentSessionController(
  {
    chats: powerpointDocumentChats,
    identity: officeDocumentUrl,
    readLiveUrl: readLiveOfficeDocumentUrl,
    legacyCurrentChatKey: POWERPOINT_CURRENT_CHAT_KEY,
  },
);
