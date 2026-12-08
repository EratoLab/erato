import { formatFileSize } from "@erato/frontend/library";
import { t } from "@lingui/core/macro";

import { stagedReplyAttachments } from "../utils/outlookReplyAttachments";

/** The files a reply opened from this answer takes, wherever that reply can open. */
export function OutlookReplyFiles({
  messageId,
  className,
}: {
  messageId: string | undefined;
  className: string;
}) {
  const files = stagedReplyAttachments(messageId)
    .map(({ name, size }) => `${name} (${formatFileSize(size)})`)
    .join(", ");
  if (!files) return null;
  return (
    <p className={className} data-testid="outlook-reply-files">
      {t({
        id: "officeAddin.proposal.replyFiles",
        message: `Attaches: ${files}`,
      })}
    </p>
  );
}
