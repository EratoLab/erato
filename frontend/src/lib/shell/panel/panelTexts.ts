import { plural, t } from "@lingui/core/macro";

import type { ChatGenerationStatus } from "@/hooks/chat/store/generationStatusStore";

/** The chat list's texts, for the web sidebar and the app's panel alike. */
export const panelTexts = {
  newChat: () => t`New Chat`,
  search: () => t`Search`,
  assistants: () => t`Assistants`,
  scheduled: () =>
    t({ id: "scheduled.navigation.label", message: "Scheduled" }),
  scheduledFailed: () =>
    t({
      id: "scheduled.navigation.failed",
      message: "something could not be carried out",
    }),
  pinned: () => t({ id: "chat.history.pinned", message: "Pinned" }),
  recent: () => t({ id: "chat.history.recent", message: "Recent" }),
  filter: () =>
    t({
      id: "chat.history.filterMenu.trigger",
      message: "Filter and sort chats",
    }),
  noFilterMatches: () =>
    t({
      id: "chat.history.filterMenu.noMatches",
      message: "No chats match the current filters",
    }),
  failed: () => t`Something went wrong`,
  /** The account button's name where the page knows none of the person's. */
  account: () => t({ id: "chat.history.account", message: "Account" }),
};

/**
 * What a screen reader hears about the chats besides the one shown: how many
 * are generating, finished or failed. Empty when there is nothing to say.
 */
export function generationSummary(
  statusByChatId: Readonly<Record<string, ChatGenerationStatus | undefined>>,
  currentChatId: string | null,
): string {
  let running = 0;
  let finished = 0;
  let errored = 0;
  for (const [chatId, status] of Object.entries(statusByChatId)) {
    if (!status || chatId === currentChatId) continue;
    if (status.kind === "running") running += 1;
    else if (status.kind === "finished") finished += 1;
    else if (status.kind === "error") errored += 1;
  }
  const parts: string[] = [];
  if (running > 0) {
    parts.push(
      t({
        id: "chat.history.generation.liveRunning",
        message: plural(running, {
          one: "# chat generating",
          other: "# chats generating",
        }),
      }),
    );
  }
  if (finished > 0) {
    parts.push(
      t({
        id: "chat.history.generation.liveFinished",
        message: plural(finished, {
          one: "# chat finished",
          other: "# chats finished",
        }),
      }),
    );
  }
  if (errored > 0) {
    parts.push(
      t({
        id: "chat.history.generation.liveError",
        message: plural(errored, {
          one: "# chat failed",
          other: "# chats failed",
        }),
      }),
    );
  }
  return parts.join(", ");
}
