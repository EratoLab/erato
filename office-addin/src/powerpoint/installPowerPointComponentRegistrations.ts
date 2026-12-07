import { componentRegistry } from "@erato/frontend/library";

import { PowerPointApprovalItemCard } from "./components/PowerPointApprovalItemCard";
import { PowerPointChatAddMenuExtraContent } from "./components/PowerPointChatAddMenuExtraContent";

/** Install PowerPoint-only registry contributions before the first chat render. */
export function installPowerPointComponentRegistrations() {
  componentRegistry.ChatAddMenuExtraContent = PowerPointChatAddMenuExtraContent;
  componentRegistry.ApprovalItemCard = PowerPointApprovalItemCard;
}
