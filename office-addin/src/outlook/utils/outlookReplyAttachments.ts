import {
  downloadAttachmentFile,
  fetchChatAttachments,
} from "./outlookChatAttachments";
import {
  liveOutlookItem,
  mailboxSupports,
  sameOutlookItem,
} from "./outlookItemAccess";
import { parseReplyAttachments } from "./outlookItemChanges";
import { ReplyBodyTooLargeError, openReplyForm } from "./outlookReadReply";
import { stageWithinBudget } from "../../core/clientActions/stagingBudget";
import { bytesToBase64 } from "../../utils/chatFile";

import type { OutlookEmailClientAction } from "./outlookClientActions";
import type { LiveOutlookItem } from "./outlookItemAccess";
import type { ChatFileDownloader } from "../../utils/chatFile";
import type { ClientToolExecutor } from "@erato/frontend/library";

/** Model-facing name: frozen once a configuration package references it. */
export const OUTLOOK_ATTACH_TO_REPLY_TOOL = "outlook_attach_to_reply";

interface StagedReplyFile {
  name: string;
  bytes: Uint8Array;
}

interface StagedReply {
  item: object;
  files: StagedReplyFile[];
}

const MAX_STAGED = 16;
const staged = new Map<string, StagedReply>();

export const resetReplyAttachmentsForTests = () => staged.clear();

/** A reply form takes files as base64 from Mailbox 1.15; only a received email has a reply. */
export function replyAttachmentsAvailable(): boolean {
  return liveOutlookItem()?.kind === "message_read" && mailboxSupports("1.15");
}

function stagedFiles(
  messageId: string | undefined,
  openItem: unknown = globalThis.Office?.context?.mailbox?.item,
): StagedReplyFile[] {
  const entry = messageId ? staged.get(messageId) : undefined;
  return entry && sameOutlookItem(entry.item, openItem) ? entry.files : [];
}

/** The files staged for the reply an answer opens, while the email they were staged on is open. */
export function stagedReplyAttachments(
  messageId: string | undefined,
  openItem?: unknown,
): { name: string; size: number }[] {
  return stagedFiles(messageId, openItem).map(({ name, bytes }) => ({
    name,
    size: bytes.length,
  }));
}

/**
 * The model's call that names chat files for the reply its answer proposes. It changes nothing in
 * Outlook: the reply form opens with them once the user approves the reply, and the user sends.
 */
export function createAttachToReplyExecutor({
  live = liveOutlookItem,
  download = downloadAttachmentFile,
}: {
  live?: () => LiveOutlookItem | null;
  download?: ChatFileDownloader;
} = {}): ClientToolExecutor {
  return async (input, context) => {
    if (!context) return { ok: false, error: "No request to attach files to." };
    const parsed = parseReplyAttachments(input);
    if (!parsed.ok)
      return {
        ok: false,
        error: "Nothing was attached: fix what the errors name and call again.",
        validationErrors: parsed.issues,
      };
    const open = live();
    if (open?.kind !== "message_read" || !mailboxSupports("1.15"))
      return {
        ok: false,
        error:
          "Files go into a reply only while a received email is open in an Outlook that supports it (Mailbox 1.15). Nothing was attached.",
      };
    const fetched = await fetchChatAttachments(
      parsed.files.map((file, index) => ({ file, path: `/files/${index}` })),
      download,
      context.signal,
    );
    if (!fetched.ok)
      return {
        ok: false,
        error: "Nothing was attached.",
        validationErrors: fetched.issues,
      };
    const files = fetched.files.map(({ name, bytes }) => ({ name, bytes }));
    stageWithinBudget(
      staged,
      context.messageId,
      { item: open.item, files },
      MAX_STAGED,
      (entry) => entry.files.reduce((sum, file) => sum + file.bytes.length, 0),
    );
    return {
      ok: true,
      result: {
        status: "staged",
        files: files.map(({ name, bytes }) => ({ name, size: bytes.length })),
        note: "Outlook attaches them when the reply this answer proposes opens. They replace any files named earlier for this reply. Nothing is sent.",
      },
    };
  };
}

/**
 * `opened_with_files`: Outlook took the files, but it reports a file it then fails to attach only
 * in the form, if at all, so whether they are attached is not known here.
 */
export type ReplyOpenOutcome =
  | "opened"
  | "opened_with_files"
  | "opened_without_files";

/**
 * Opens the reply with the files staged for this answer. A host that refuses base64 files in a
 * reply form (classic Outlook on Windows behind a flight) still gets the reply, without them.
 */
export async function openReplyWithStagedFiles(
  action: OutlookEmailClientAction,
  content: string,
  isHtml: boolean,
  messageId: string | undefined,
): Promise<ReplyOpenOutcome> {
  const files = stagedFiles(messageId);
  if (files.length === 0) {
    await openReplyForm(action, content, isHtml);
    return "opened";
  }
  try {
    await openReplyForm(
      action,
      content,
      isHtml,
      files.map(({ name, bytes }) => ({ name, base64: bytesToBase64(bytes) })),
    );
    staged.delete(messageId!);
    return "opened_with_files";
  } catch (error) {
    if (error instanceof ReplyBodyTooLargeError) throw error;
    await openReplyForm(action, content, isHtml);
    return "opened_without_files";
  }
}
