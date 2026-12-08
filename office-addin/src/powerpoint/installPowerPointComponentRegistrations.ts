import { componentRegistry } from "@erato/frontend/library";

import { PowerPointApplyOutcomeNote } from "./components/PowerPointApplyOutcomeNote";
import { PowerPointApprovalItemCard } from "./components/PowerPointApprovalItemCard";
import { PowerPointChatAddMenuExtraContent } from "./components/PowerPointChatAddMenuExtraContent";
import { PowerPointNothingToApplyNote } from "./components/PowerPointNothingToApplyNote";

/** Install PowerPoint-only registry contributions before the first chat render. */
export function installPowerPointComponentRegistrations() {
  componentRegistry.ChatAddMenuExtraContent = PowerPointChatAddMenuExtraContent;
  componentRegistry.ApprovalItemCard = PowerPointApprovalItemCard;
  componentRegistry.ChainedApplyOutcomeNote = PowerPointApplyOutcomeNote;
  componentRegistry.NothingToApplyNote = PowerPointNothingToApplyNote;
}
