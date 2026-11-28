import { archivedChatLabel } from "@/components/ui/Chat/chatArchiveActions";
import { delegatedRunOrigin } from "@/utils/chat/delegatedRunOrigin";
import {
  DELEGATION_PROVENANCE_KIND,
  resolveRecentChatTitle,
} from "@/utils/chat/recentChatSession";
import { chatAttentionStatusLabel } from "@/utils/chatHistoryGrouping";

import { panelTexts } from "./panelTexts";

import type { RowMenuState } from "@/lib/shell/menus/describeRowMenu";
import type { ChatSession } from "@/types/chat";
import type { DelegatedRunOrigin } from "@/utils/chat/delegatedRunOrigin";
import type { ChatAttentionStatus } from "@/utils/chatHistoryGrouping";

/** What a chat row says, for the web row and the app's native panel alike. */
export interface ChatRowFacts {
  title: string;
  status: ChatAttentionStatus | null;
  statusLabel: string | null;
  archived: boolean;
  archivedLabel: string | null;
  runOrigin: DelegatedRunOrigin | null;
  ariaLabel: string;
}

/**
 * Row title: a real backend title, else the recorded user-message hint, else
 * a localized placeholder. Reads `titleResolved` (the raw backend value)
 * rather than `title`, which the session mappers fill with their own
 * localized fallback.
 */
export const chatRowTitle = (session: ChatSession, titleHint?: string) =>
  resolveRecentChatTitle(session.titleResolved ?? session.title) ??
  titleHint ??
  panelTexts.newChat();

/** What a row's menu is gated on. */
export const rowMenuState = (
  session: ChatSession,
  status: ChatAttentionStatus | null,
  waitingOnly: boolean,
): RowMenuState => ({
  archived: session.archivedAt != null,
  isPinned: session.isPinned ?? false,
  canEdit: session.canEdit ?? true,
  // Keyed on provenance, not on the origin label: `delegatedRunOrigin` is
  // null for a run that records no origin at all, and that is still a run.
  isRun: session.provenanceKind === DELEGATION_PROVENANCE_KIND,
  status,
  waitingOnly,
});

export function chatRowFacts(
  session: ChatSession,
  title: string,
  status: ChatAttentionStatus | null,
): ChatRowFacts {
  const statusLabel = status ? chatAttentionStatusLabel(status) : null;
  const archived = session.archivedAt != null;
  const archivedLabel = archived ? archivedChatLabel() : null;
  const runOrigin = delegatedRunOrigin(session);
  return {
    title,
    status,
    statusLabel,
    archived,
    archivedLabel,
    runOrigin,
    ariaLabel: [title, archivedLabel, runOrigin?.label, statusLabel]
      .filter(Boolean)
      .join(", "),
  };
}
