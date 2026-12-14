import { create } from "zustand";

import type {
  CompletionOutcome,
  ElicitationStatus,
  MessageSubmitStreamingResponseMcpElicitation,
} from "@/lib/generated/v1betaApi/v1betaApiSchemas";

/** Where the person took the page, after their click. */
export type ElicitationOpened = "inline" | "tab";

/** A request's state as the card shows it; `unavailable` once Erato no longer knows it. */
export type ElicitationCardStatus = ElicitationStatus | "unavailable";

/**
 * A page an MCP server asked the person to open (URL elicitation), as the
 * chat received it: where the page is, never its URL. Kept in memory only.
 */
export interface McpElicitationEntry {
  request: MessageSubmitStreamingResponseMcpElicitation;
  /** The chat the request was shown in; the answer names it. */
  chatId: string | null;
  status: ElicitationCardStatus;
  /** An answer is on its way: no second one may start. */
  answering?: boolean;
  /** The last answer did not reach the request; the person may try again. */
  retry?: boolean;
  /** Set only by the person's click, never otherwise. */
  opened?: ElicitationOpened;
  /**
   * The page's URL, handed over by the answer to the person's "Open here",
   * for the panel's frame. In memory only, never stored or logged: it may
   * hold a one-time token.
   */
  pageUrl?: string;
  /** Whether the page shows inside the chat. */
  panelOpen: boolean;
  /** How the page ended, as the server reported it with its completion. */
  outcome?: CompletionOutcome;
  /** The person put the ended request away; the chat keeps its notice. */
  dismissed?: boolean;
  /** When the request reached this tab, to time it out here too. */
  receivedAt: number;
}

interface McpElicitationState {
  entries: Partial<Record<string, McpElicitationEntry>>;
}

/** Every request this tab holds. */
export function elicitationEntries(
  state: McpElicitationState,
): McpElicitationEntry[] {
  return Object.values(state.entries).filter(
    (entry): entry is McpElicitationEntry => entry !== undefined,
  );
}

export const useMcpElicitationStore = create<McpElicitationState>(() => ({
  entries: {},
}));

/**
 * Adds a request from the chat stream. A replayed event (a reconnecting
 * stream) leaves the request as it stands: nothing reopens.
 */
export function addMcpElicitation(
  request: MessageSubmitStreamingResponseMcpElicitation,
  chatId: string | null,
): void {
  useMcpElicitationStore.setState((state) => {
    const existing = state.entries[request.elicitation_id];
    if (existing) {
      return existing.chatId || !chatId
        ? state
        : {
            entries: {
              ...state.entries,
              [request.elicitation_id]: { ...existing, chatId },
            },
          };
    }
    return {
      entries: {
        ...state.entries,
        [request.elicitation_id]: {
          request,
          chatId,
          status: "pending",
          panelOpen: false,
          receivedAt: Date.now(),
        },
      },
    };
  });
}

export function updateMcpElicitation(
  elicitationId: string,
  update: Partial<Omit<McpElicitationEntry, "request">>,
): void {
  useMcpElicitationStore.setState((state) => {
    const existing = state.entries[elicitationId];
    if (!existing) return state;
    return {
      entries: {
        ...state.entries,
        [elicitationId]: { ...existing, ...update },
      },
    };
  });
}

/**
 * Starts the person's one answer to a request, or refuses a second: only a
 * pending request with no answer on its way and nothing opened may be
 * answered. Synchronous, so two clicks in a row cannot both pass.
 */
export function startMcpElicitationAnswer(elicitationId: string): boolean {
  const entry = useMcpElicitationStore.getState().entries[elicitationId];
  if (entry?.status !== "pending" || entry.answering || entry.opened) {
    return false;
  }
  updateMcpElicitation(elicitationId, { answering: true, retry: false });
  return true;
}

/** The requests of one tool call, oldest first, as a stable key. */
export function elicitationIdsOfCall(
  state: McpElicitationState,
  toolCallId: string,
): string {
  return elicitationEntries(state)
    .filter((entry) => entry.request.tool_call_id === toolCallId)
    .sort((a, b) => a.receivedAt - b.receivedAt)
    .map((entry) => entry.request.elicitation_id)
    .join(" ");
}

/** The tool calls that showed requests, as a stable key. */
export function toolCallsWithElicitations(state: McpElicitationState): string {
  return [
    ...new Set(
      elicitationEntries(state).map((entry) => entry.request.tool_call_id),
    ),
  ]
    .sort()
    .join("\n");
}
