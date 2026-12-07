import { mailboxSupports } from "./outlookItemAccess";
import { bytesToBase64 } from "../../utils/chatFile";
import { callOfficeAsync } from "../../utils/officeAsync";

import type { GraphAttachment } from "./fetchOutlookMessageGraph";

/** One deadline for the whole pass: classic Outlook can drop callbacks (ERMAIN-431). */
export const OPEN_ITEM_READ_BUDGET_MS = 15_000;

/** What Graph and the MIME path name an attached item, which EWS leaves out. */
const FORMAT_TYPES: Partial<Record<string, string>> = {
  eml: "message/rfc822",
  iCalendar: "text/calendar",
};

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

function readContent(
  item: Office.MessageRead,
  id: string,
  timeoutMs: number,
  signal: AbortSignal | undefined,
): Promise<Office.AttachmentContent> {
  const read = callOfficeAsync<Office.AttachmentContent>(
    (callback) => item.getAttachmentContentAsync(id, callback),
    { timeoutMs },
  );
  if (!signal) return read;
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(signal.reason);
    signal.addEventListener("abort", onAbort, { once: true });
    read
      .then(resolve, reject)
      .finally(() => signal.removeEventListener("abort", onAbort));
  });
}

/**
 * Fills byte-less attachments of the open read message from Office.js (getAttachmentContentAsync,
 * Mailbox 1.8), so their bytes need no EWS request. Matched by attachment id, else by a name only
 * one attachment has. Whatever stays byte-less (also after a stop or the deadline) is left to the
 * caller's fallback.
 */
export async function fillOpenItemAttachments(
  itemId: string | undefined,
  attachments: GraphAttachment[] | undefined,
  signal?: AbortSignal,
  budgetMs = OPEN_ITEM_READ_BUDGET_MS,
): Promise<void> {
  const item = globalThis.Office?.context?.mailbox?.item as
    | Office.MessageRead
    | undefined;
  if (
    signal?.aborted ||
    !itemId ||
    !attachments?.length ||
    !mailboxSupports("1.8") ||
    item?.itemId !== itemId ||
    typeof item.getAttachmentContentAsync !== "function"
  )
    return;
  const deadline = Date.now() + budgetMs;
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
    const remaining = deadline - Date.now();
    if (signal?.aborted || remaining <= 0) return;
    const match =
      available.find((candidate) => candidate.id === target.id) ??
      byName(target.name);
    if (!match) continue;
    try {
      const content = await readContent(item, match.id, remaining, signal);
      const bytes = contentAsBase64(content);
      if (!bytes) continue;
      target.contentBytes = bytes;
      // EWS can leave a file's type out; the MIME path took it from the part, here Outlook's
      // listing names it (by extension).
      target.contentType ||=
        FORMAT_TYPES[content.format] ?? (match.contentType || undefined);
    } catch {
      // The caller's fallback reads it.
    }
  }
}
