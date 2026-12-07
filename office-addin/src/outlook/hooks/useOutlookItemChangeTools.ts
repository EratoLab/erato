import { registerClientToolExecutor } from "@erato/frontend/library";
import { useEffect } from "react";

import { liveOutlookItem, mailboxSupports } from "../utils/outlookItemAccess";
import { createOutlookItemChangeApply } from "../utils/outlookItemChangeApply";
import { createOutlookItemChangeSubmission } from "../utils/outlookItemChangeCheck";
import {
  OUTLOOK_APPLY_ITEM_CHANGES_TOOL,
  OUTLOOK_SUBMIT_ITEM_CHANGES_TOOL,
} from "../utils/outlookItemChanges";
import {
  OUTLOOK_ATTACH_TO_REPLY_TOOL,
  createAttachToReplyExecutor,
  replyAttachmentsAvailable,
} from "../utils/outlookReplyAttachments";

/** Whether the open item can take any change the check knows, on this host. */
export function itemChangesAvailable(): boolean {
  const live = liveOutlookItem();
  if (!live) return false;
  // A received email takes categories only.
  return mailboxSupports(live.kind === "message_read" ? "1.8" : "1.1");
}

/**
 * Registers the change to the open email or appointment: the model's check and the server's
 * apply after the user's decision. The check is listed only where the open item can take a
 * change; the apply stays registered so a call for an item the user left answers that it is gone.
 * Also the files for a reply, listed while a received email is open where reply forms take them.
 */
export function useOutlookItemChangeTools(): void {
  useEffect(() => {
    const unregister = [
      registerClientToolExecutor(
        OUTLOOK_SUBMIT_ITEM_CHANGES_TOOL,
        createOutlookItemChangeSubmission(),
        itemChangesAvailable,
      ),
      registerClientToolExecutor(
        OUTLOOK_APPLY_ITEM_CHANGES_TOOL,
        createOutlookItemChangeApply(),
        () => mailboxSupports("1.1"),
      ),
      registerClientToolExecutor(
        OUTLOOK_ATTACH_TO_REPLY_TOOL,
        createAttachToReplyExecutor(),
        replyAttachmentsAvailable,
      ),
    ];
    return () => unregister.forEach((dispose) => dispose());
  }, []);
}
