import { mailboxSupports } from "./outlookItemAccess";
import { bytesToBase64 } from "../../utils/chatFile";
import { callOfficeAsync } from "../../utils/officeAsync";

import type { GraphAttachment } from "./fetchOutlookMessageGraph";

const ATTACHMENT_READ_TIMEOUT_MS = 60_000;

function contentAsBase64(content: Office.AttachmentContent): string | null {
  switch (content.format) {
    case "base64":
      return content.content;
    case "eml":
    case "iCalendar":
      return bytesToBase64(new TextEncoder().encode(content.content));
    default:
      // A cloud attachment is a link, not bytes.
      return null;
  }
}

/**
 * Fills byte-less attachments of the open read message from Office.js (getAttachmentContentAsync,
 * Mailbox 1.8), so their bytes need no EWS request. Matched by attachment id, else by a name only
 * one attachment has. Whatever stays byte-less is left to the caller's fallback.
 */
export async function fillOpenItemAttachments(
  itemId: string | undefined,
  attachments: GraphAttachment[] | undefined,
): Promise<void> {
  const item = globalThis.Office?.context?.mailbox?.item as
    | Office.MessageRead
    | undefined;
  if (
    !itemId ||
    !attachments?.length ||
    !mailboxSupports("1.8") ||
    item?.itemId !== itemId ||
    typeof item.getAttachmentContentAsync !== "function"
  )
    return;
  const available = item.attachments ?? [];
  const byName = (name: string | undefined) => {
    const named = available.filter(
      (candidate) =>
        !!name && candidate.name.toLowerCase() === name.toLowerCase(),
    );
    return named.length === 1 ? named[0] : undefined;
  };
  for (const target of attachments) {
    if (target.contentBytes) continue;
    const match =
      available.find((candidate) => candidate.id === target.id) ??
      byName(target.name);
    if (!match) continue;
    try {
      const content = await callOfficeAsync<Office.AttachmentContent>(
        (callback) => item.getAttachmentContentAsync(match.id, callback),
        { timeoutMs: ATTACHMENT_READ_TIMEOUT_MS },
      );
      target.contentBytes = contentAsBase64(content) ?? undefined;
    } catch {
      // The caller's fallback reads it.
    }
  }
}
