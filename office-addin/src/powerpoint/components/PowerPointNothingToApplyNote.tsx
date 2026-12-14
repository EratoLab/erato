import {
  PowerPointCheckThis,
  receiptFlags,
} from "./PowerPointApprovalItemCard";
import { receiptLanguage } from "../utils/powerpointCardReceipt";
import { POWERPOINT_SUBMIT_CHANGES_TOOL } from "../utils/powerpointClientTools";

import type { NothingToApplyNoteProps } from "@erato/frontend/library";

/**
 * A PowerPoint change the pane cannot write any part of: it has no card and no apply, so the
 * answer lists its flags under "Check this" from the stored receipt, also after a reload.
 */
export function PowerPointNothingToApplyNote({
  toolName,
  output,
}: NothingToApplyNoteProps) {
  if (toolName !== POWERPOINT_SUBMIT_CHANGES_TOOL) return null;
  const flags = receiptFlags(output);
  if (flags.length === 0) return null;
  return (
    <div className="my-3" data-testid="powerpoint-nothing-to-apply">
      <PowerPointCheckThis flags={flags} language={receiptLanguage(output)} />
    </div>
  );
}
