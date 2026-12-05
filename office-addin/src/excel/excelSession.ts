import { documentChatMap } from "../core/documentChats/documentChatMap";
import { createDocumentSessionController } from "../core/documentChats/documentSession";
import {
  officeDocumentUrl,
  readLiveOfficeDocumentUrl,
} from "../utils/officeDocumentUrl";

/** Written by builds that shared one open chat across every workbook. */
export const EXCEL_CURRENT_CHAT_KEY = "erato.addin.excel.currentChat.v1";

export const EXCEL_DOCUMENT_CHATS_KEY = "erato.addin.excel.documentChats.v1";

export const excelDocumentChats = documentChatMap(EXCEL_DOCUMENT_CHATS_KEY);

export const ExcelAddinSessionController = createDocumentSessionController({
  chats: excelDocumentChats,
  identity: officeDocumentUrl,
  readLiveUrl: readLiveOfficeDocumentUrl,
  legacyCurrentChatKey: EXCEL_CURRENT_CHAT_KEY,
});
