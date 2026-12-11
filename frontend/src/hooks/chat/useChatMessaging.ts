/**
 * Custom hook for chat messaging
 *
 * Provides a unified interface for sending messages, handling streaming responses,
 * and managing the current chat's messages.
 *
 * This implementation uses a "temporary message + refetch" pattern:
 * 1. When a message is sent, it's immediately added to local state for display
 * 2. As streaming responses arrive, they're shown to the user
 * 3. Once streaming completes, we refetch the messages from the server
 * 4. After refetching, temporary messages are cleared to avoid duplication
 *
 * This approach eliminates the need for complex ID mapping and localStorage persistence,
 * resulting in less flickering during navigation and a more reliable message history.
 */
/* eslint-disable @typescript-eslint/no-unnecessary-condition */
/* eslint-disable react-hooks/exhaustive-deps */
/* eslint-disable lingui/no-unlocalized-strings */
import { useQueryClient, skipToken } from "@tanstack/react-query";
import {
  useState,
  useCallback,
  useRef,
  useEffect,
  useInsertionEffect,
  useLayoutEffect,
  useMemo,
} from "react";
import { useLocation } from "react-router-dom";

import { SignedOutError } from "@/auth/authRecovery";
import { getIdToken } from "@/auth/tokenStore";
import { parkedWaitsOnly } from "@/components/ui/Message/approvalItems";
import { getErrorDescription } from "@/components/ui/Message/messageErrorCopy";
import {
  CANCEL_REMINDER_TOOL_NAME,
  CREATE_REMINDER_TOOL_NAME,
} from "@/components/ui/Scheduled/reminderConfirmation";
import { SCHEDULED_ITEMS_QUERY_KEY } from "@/components/ui/Scheduled/scheduledApi";
import { useChatHistory } from "@/hooks";
import { stopReadAloud } from "@/hooks/audio/readAloud";
import {
  beginSpeechResponse,
  endSpeechResponse,
  moveSpeechStream,
  noteApprovedAction,
  noteToolCall,
  playSpeechChunk,
  readsBackContinuation,
  replyCallsTool,
  speechFailed,
  spokenPartBegins,
  spokenPartEnds,
  forgetInterruptedReply,
  putBackInterruptedReply,
  stopSpeechPlayback,
  stopSpeechPlaybackByUser,
  takeInterruptedReply,
  useSpeechPlayback,
  writtenPartArrives,
} from "@/hooks/audio/speechPlayback";
import {
  takeSpokenTurnLanguage,
  voiceTurnLanguage,
} from "@/hooks/audio/spokenLanguage";
import {
  beginWaitTurn,
  endWaitTurn,
  moveWaitTurn,
  waitTurnAnswered,
  waitTurnAudio,
  waitTurnSpeaks,
  waitTurnSpokenEnd,
  waitTurnTool,
} from "@/hooks/audio/waitLines";
import { BUDGET_QUERY_KEY } from "@/hooks/budget/useBudgetStatus";
import { refreshChatQueries } from "@/hooks/chat/refreshChatQueries";
import { useFileUploadStore } from "@/hooks/files/useFileUploadStore";
import { requestClientOperationSweep } from "@/lib/clientOperations/handlers";
import {
  connectivity,
  isNetworkFailure,
  isStalledStream,
  markClosedStream,
  reconnectBackoffMs,
} from "@/lib/connectivity/connectivity";
import {
  chatMessagesQuery as buildChatMessagesQuery,
  fetchAbortMessageStream,
  fetchChatMessages,
  getAssistantQuery,
  listMcpServerToolsQuery,
  listUserToolApprovalSettingsQuery,
  profileQuery,
  useChatMessages,
  useUpdateChat,
} from "@/lib/generated/v1betaApi/v1betaApiComponents";
import {
  buildContinueStreamBody,
  isApprovalDecision,
} from "@/lib/toolApprovalDecisions";
import { abortableDelay } from "@/utils/abortableDelay";
import { mapApiMessageToUiMessage } from "@/utils/adapters/messageAdapter";
import { seedDispatchedDelegatedRun } from "@/utils/chat/delegatedRunDispatch";
import {
  createOptimisticUserMessage,
  collectSupersededMessageIds,
  constructSubmitStreamRequestBody,
} from "@/utils/chat/messageUtils";
import { useStableValue } from "@/utils/chat/stableValues";
import { useValueStore } from "@/utils/chat/valueStore";
import { createLogger } from "@/utils/debugLogger";
import { FrontendRequestError } from "@/utils/errorReport";
import { isGatewayAnswer, RESEND_HEADER } from "@/utils/sse/resendMarks";
import { createSSEConnection, type SSEEvent } from "@/utils/sse/sseClient";

import { seedDecisionParts, standingAnswerTargets } from "./approvalSeeding";
import {
  abortClientToolCalls,
  getClientToolHeaders,
} from "./clientToolExecutors";
import { isBudgetLimitRefusal, readConflictRefusal } from "./conflictRefusal";
import { handleAssistantMessageStarted } from "./handlers/handleAssistantMessageStarted";
import { handleChatCreated } from "./handlers/handleChatCreated";
import { handleClientToolCall } from "./handlers/handleClientToolCall";
import { handleMessageComplete as externalHandleMessageComplete } from "./handlers/handleMessageComplete";
import { handleReasoningDelta } from "./handlers/handleReasoningDelta";
import { handleSpokenDelta } from "./handlers/handleSpokenDelta";
import { handleTextDelta } from "./handlers/handleTextDelta";
import { handleToolCallProposed } from "./handlers/handleToolCallProposed";
import { handleToolCallUpdate } from "./handlers/handleToolCallUpdate";
import { handleUserMessageSaved } from "./handlers/handleUserMessageSaved";
import { serverAttachKey } from "./serverAttachKey";
import { createStopDelivery } from "./stopDelivery";
import { useCompactionStore } from "./store/compactionStore";
import { useComposeSessionStore } from "./store/composeSessionStore";
import { useGenerationStatusStore } from "./store/generationStatusStore";
import {
  useMessageQueueStore,
  type QueuedMessageState,
} from "./store/messageQueueStore";
import {
  getStreamKey,
  NEW_CHAT_STREAM_KEY,
  useMessagingStore,
} from "./store/messagingStore";
import { useReasoningEffortDraftStore } from "./store/reasoningEffortDraftStore";
import {
  clearPendingChat,
  deriveTitleHint,
  isPendingChat,
  useChatHistoryStore,
} from "./useChatHistory";
import { composeSessionKey } from "./useComposeSession";
import { useExplicitNavigation } from "./useExplicitNavigation";
import { useReactToTaskResult } from "./useReactToTaskResult";
import { useResumeSettledWaitingStop } from "./useResumeSettledWaitingStop";

import type { SeedableApprovalItem, SettledApproval } from "./approvalSeeding";
import type {
  SendHostMadeParts,
  SendMessagePreparation,
} from "./sendMessagePreparation";
import type {
  ActionFacetRequest,
  ContentPart,
  DelegationRunMode,
  MessageSubmitStreamingResponseMessage,
  ToolApprovalDecision,
  ToolApprovalKind,
} from "@/lib/generated/v1betaApi/v1betaApiSchemas";
import type { DecidedApproval } from "@/lib/toolApprovalDecisions";
import type { Message } from "@/types/chat";
import type { AssistantMention } from "@/utils/chat/assistantMentions";

const logger = createLogger("HOOK", "useChatMessaging");
const COMPLETION_CLOSE_DEDUP_MS = 5000;
const MAX_RESUME_ATTEMPTS_PER_KEY = 3;
/** Stop ends the turn locally when the server has not answered by then. */
const STOP_LOCAL_FALLBACK_MS = 3_000;
const ABORT_REQUEST_TIMEOUT_MS = 10_000;
// Chat streams carry a server keep-alive every second. Generous, because a
// proxy that holds small chunks back makes a healthy stream look silent.
const CHAT_STREAM_IDLE_TIMEOUT_MS = 30_000;
// resumestream answers at once; this only catches a request lost on a dead
// connection.
const RESUME_CONNECT_TIMEOUT_MS = 20_000;
// After this many reattaches for silence within one answer, the stream is
// probably fine and only held back on the way, so stop watching for silence.
const MAX_STALL_REATTACHES = 3;
// Reattaches after network failures, counted until one opens; waiting
// offline is free.
const MAX_NETWORK_RESUME_ATTEMPTS = 6;

const X_ERATO_PLATFORM_HEADER = "X-Erato-Platform";
const RESUME_STREAM_URL = "/api/v1beta/me/messages/resumestream";

/**
 * A new id for a message the composer sends. The server saves a message once
 * per id, so the same request sent again after a network failure replays the
 * first instead of saving a second. randomUUID exists only in secure
 * contexts; a development origin may be plain http.
 */
const newClientMessageId = (): string => {
  const { crypto } = globalThis;
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
};

/**
 * `content` without `returned`, when it holds that text as a block of its own
 * beside other text, as the composer joins a returned send to what was
 * already there; else null.
 */
const textBesideReturned = (
  content: string,
  returned: string,
): string | null => {
  const rest = content.startsWith(`${returned}\n`)
    ? content.slice(returned.length + 1)
    : content.endsWith(`\n${returned}`)
      ? content.slice(0, -returned.length - 1)
      : "";
  return returned && rest.trim() ? rest.trim() : null;
};

/** A send that gave up and put its text back, kept to send it again as itself. */
interface UnsentSend {
  /** What the person chose for the send; the same again keeps its id. */
  fingerprint: string;
  text: string;
  fileIds: string[];
  mentions: AssistantMention[] | undefined;
  /** Model, assistant, tools and action it was sent with. */
  settings: string;
  clientMessageId: string;
}

/** What a submit stream sends before its answer: a repeat replays just these. */
const OPENING_EVENTS = new Set(["chat_created", "user_message_saved"]);

const isOpeningEvent = (event: SSEEvent): boolean => {
  try {
    const type = (JSON.parse(event.data) as { message_type?: unknown })
      .message_type;
    return typeof type === "string" && OPENING_EVENTS.has(type);
  } catch {
    return false;
  }
};

/**
 * A user's decision on a parked MCP tool approval. `toolCallId` / `toolName` /
 * `toolInput` come from the `tool_approval_request` part being answered: they
 * seed the parts the server is about to append, so the continuation's deltas
 * land at the indices it numbered them with.
 */
export interface ContinueToolApprovalInput {
  messageId: string;
  decision: ToolApprovalDecision;
  toolCallId: string;
  toolName: string;
  toolInput?: unknown;
  /**
   * Names the roster to drop after a standing decision is written, for items
   * that name no child of their own. A parked child's grant is keyed on the
   * CHILD's server, which the item carries.
   */
  mcpServerId: string;
  /**
   * Every approval the parked turn has open. The server requires the decision
   * to cover all of them, so a stop with more than one is answered by naming
   * each; omitted or single, the legacy body is sent.
   */
  approvalIds?: string[];
  /**
   * Per-item answers, when the card asked per item — a task plan is decided row
   * by row. They replace `decision` in the request body; `decision` stays the
   * answer a uniform card gave the whole stop.
   */
  itemDecisions?: DecidedApproval[];
  /**
   * The stop's open items, so the seeded parts can be numbered the way the
   * server numbers them. Without them only the flat fields are seeded, which is
   * exactly one item's worth.
   */
  items?: SeedableApprovalItem[];
  /**
   * Which parts the server appends per item: an `mcp_tool` item is a call this
   * continuation makes, a `task_plan` or `client_tool` item one it dispatches
   * after the decision, and an item naming a child — every item of a
   * `delegated_task` stop — a slot that already exists and is overwritten in
   * place.
   */
  kind?: ToolApprovalKind;
}

export type { SeedableApprovalItem };

const getSSEConnectionError = (
  value: Error | Event | undefined,
  fallbackMessage: string,
): Error => {
  if (value instanceof Error) {
    return value;
  }

  if (value && "error" in value && value.error instanceof Error) {
    return value.error;
  }

  return new Error(fallbackMessage);
};

// A refusal arrives before the server owns a lease. Revert only the local
// seed for that POST, leaving a newer status from the server intact.
const seedGenerationStatus = (streamKey: string) => {
  if (streamKey === NEW_CHAT_STREAM_KEY) return undefined;
  const store = useGenerationStatusStore.getState();
  const previous = store.statusByChatId[streamKey];
  store.seedRunningLocal(streamKey, new Date().toISOString());
  const seeded = useGenerationStatusStore.getState().statusByChatId[streamKey];
  return () => store.restoreStatus(streamKey, seeded, previous);
};

const getAuthHeaders = (): Record<string, string> => {
  const idToken = getIdToken();

  return idToken ? { Authorization: `Bearer ${idToken}` } : {};
};

// Remove onChatCreated from parameters
interface UseChatMessagingParams {
  chatId: string | null;
  silentChatId?: string | null;
  /** Platform identifier sent via X-Erato-Platform header. Defaults to "web". */
  platform?: string;
  /**
   * What the person is looking at. A new chat that a late resend creates
   * leads there only while this is unchanged. Defaults to the route's path;
   * a host whose path never changes (the Office add-in) names its own.
   */
  viewKey?: string;
}

function resolveStreamAlias(
  aliases: Record<string, string>,
  key: string,
): string {
  let resolved = key;
  const visited = new Set<string>();
  while (aliases[resolved] && !visited.has(resolved)) {
    visited.add(resolved);
    resolved = aliases[resolved];
  }
  return resolved;
}

/**
 * Helper function to determine the null chatId scenario and handle accordingly
 * Returns an object indicating the scenario and whether to clear/preserve messages
 */
function handleNullChatIdScenario(
  userMessages: Record<string, Message>,
  logContext: string,
): {
  scenario: "new_chat" | "post_archive" | "navigating_back";
  shouldClearMessages: boolean;
  hasLocalMessages: boolean;
} {
  const hasLocalMessages = Object.keys(userMessages).length > 0;

  if (!hasLocalMessages) {
    // After archiving scenario: no local messages, clear everything for clean state
    if (process.env.NODE_ENV === "development") {
      logger.log(
        `[DEBUG_STORE] ${logContext}: Null chatId with no local messages - post-archive scenario, clearing for clean state.`,
      );
    }
    return {
      scenario: "post_archive",
      shouldClearMessages: true,
      hasLocalMessages,
    };
  }

  // Check if any message is still "sending" - indicates actual new chat in progress
  const hasSendingMessages = Object.values(userMessages).some(
    (msg) => msg.status === "sending",
  );

  if (hasSendingMessages) {
    // New chat scenario: user waiting for response, preserve optimistic messages
    if (process.env.NODE_ENV === "development") {
      logger.log(
        `[DEBUG_STORE] ${logContext}: Null chatId with sending messages - new chat scenario, preserving optimistic messages. Count: ${Object.keys(userMessages).length}`,
      );
    }
    return {
      scenario: "new_chat",
      shouldClearMessages: false,
      hasLocalMessages,
    };
  } else {
    // Navigating back scenario: all messages complete, user returned to landing page
    // Clear messages for clean state (they'll be fetched when user opens that chat)
    if (process.env.NODE_ENV === "development") {
      logger.log(
        `[DEBUG_STORE] ${logContext}: Null chatId with completed messages - navigating back scenario, clearing stale state. Count: ${Object.keys(userMessages).length}`,
      );
    }
    return {
      scenario: "navigating_back",
      shouldClearMessages: true,
      hasLocalMessages,
    };
  }
}

export function useChatMessaging(
  chatIdOrParams: string | null | UseChatMessagingParams,
) {
  // Support both old and new function signatures for backward compatibility
  const chatId =
    typeof chatIdOrParams === "string" || chatIdOrParams === null
      ? chatIdOrParams
      : chatIdOrParams.chatId;

  const silentChatId =
    typeof chatIdOrParams === "string" || chatIdOrParams === null
      ? null
      : chatIdOrParams.silentChatId;
  const platform =
    typeof chatIdOrParams === "object" && chatIdOrParams !== null
      ? (chatIdOrParams.platform ?? "web")
      : "web";
  const hostViewKey =
    typeof chatIdOrParams === "object" && chatIdOrParams !== null
      ? chatIdOrParams.viewKey
      : undefined;
  const streamKey = useMemo(
    () => getStreamKey(chatId ?? silentChatId),
    [chatId, silentChatId],
  );

  const queryClient = useQueryClient();
  const newlyCreatedChatIdInStore = useMessagingStore(
    (state) => state.newlyCreatedChatId,
  );
  const renderStreamKey = useMemo(
    () => (chatId ? streamKey : getStreamKey(newlyCreatedChatIdInStore)),
    [chatId, newlyCreatedChatIdInStore, streamKey],
  );
  const streaming = useMessagingStore((state) =>
    state.getStreaming(renderStreamKey),
  );
  const resetStreaming = useMessagingStore((state) => state.resetStreaming);
  const userMessages = useMessagingStore((state) =>
    state.getUserMessages(renderStreamKey),
  );
  const addUserMessage = useMessagingStore((state) => state.addUserMessage);
  const clearCompletedUserMessages = useMessagingStore(
    (state) => state.clearCompletedUserMessages,
  );
  const apiMessagesForRenderStream = useMessagingStore((state) =>
    state.getApiMessages(renderStreamKey),
  );
  const hiddenMessageIdsSignatureForRenderStream = useMessagingStore(
    (state) => state.hiddenMessageIdsByKey[renderStreamKey]?.join(",") ?? "",
  );
  const getRenderableMessages = useMessagingStore(
    (state) => state.getRenderableMessages,
  );
  const setApiMessages = useMessagingStore((state) => state.setApiMessages);
  const hideMessageIds = useMessagingStore((state) => state.hideMessageIds);
  const removeUserMessages = useMessagingStore(
    (state) => state.removeUserMessages,
  );
  const clearHiddenMessageIds = useMessagingStore(
    (state) => state.clearHiddenMessageIds,
  );
  const error = useMessagingStore((state) => state.error);
  const setError = useMessagingStore((state) => state.setError);
  const setNewlyCreatedChatIdInStore = useMessagingStore(
    (state) => state.setNewlyCreatedChatIdInStore,
  );
  const setAwaitingFirstStreamChunkForNewChat = useMessagingStore(
    (state) => state.setAwaitingFirstStreamChunkForNewChat,
  );
  const isAwaitingFirstStreamChunkForNewChat = useMessagingStore(
    (state) => state.isAwaitingFirstStreamChunkForNewChat,
  );
  const setSSEAbortCallback = useMessagingStore(
    (state) => state.setSSEAbortCallback,
  );
  const setActiveStreamKey = useMessagingStore(
    (state) => state.setActiveStreamKey,
  );
  const sseCleanupRefsRef = useRef<Record<string, () => void>>({});
  const isSubmittingByKeyRef = useRef<Record<string, boolean>>({});
  const recentlyCompletedByKeyRef = useRef<Record<string, number>>({});
  const resumeAttemptsByKeyRef = useRef<Record<string, number>>({});
  const stallReattachesByKeyRef = useRef<Record<string, number>>({});
  const reconnectWaitByKeyRef = useRef(new Map<string, () => void>());
  const pendingRereadByKeyRef = useRef(new Map<string, () => void>());
  useEffect(() => {
    const pendingRereads = pendingRereadByKeyRef.current;
    return () => {
      pendingRereads.forEach((stop) => stop());
    };
  }, []);
  const [stops] = useState(createStopDelivery);
  useEffect(() => () => stops.dropAll(), [stops]);
  const preparationAbortByKeyRef = useRef<Record<string, AbortController>>({});
  const lastResumeAttemptedChatIdRef = useRef<string | null>(null);
  /**
   * Stream key whose refused submit is now watching a server-started turn.
   *
   * The submit lock itself is a ref (`isSubmittingByKeyRef`), so clearing it
   * renders nothing — and `isPendingResponse` falling is precisely the edge
   * the composer's queue drain arms on. This is the render-visible half of
   * that lock for the handoff path: set when a 409 hands the turn over,
   * cleared when the socket it handed to closes.
   */
  const [handoffSubmitKey, setHandoffSubmitKey] = useState<string | null>(null);
  /**
   * The server-started generation this client has already opened (or tried to
   * open) a socket for. `force: true` switches off BOTH of
   * `attemptResumeStream`'s own guards, and after this file's changes four
   * things can force one for the same generation: entering the chat, the chat
   * flipping to running underneath us, the `/react` trigger, and a 409
   * `generation_running` on a submit. They all go through
   * `attachToServerGeneration`, which is the only writer of this ref.
   */
  const serverAttachKeyRef = useRef<string | null>(null);
  const isUnmountingRef = useRef(false); // Track if we're unmounting to skip unnecessary refetch
  const [newlyCreatedChatId, setNewlyCreatedChatId] = useState<string | null>(
    null,
  );
  const previousChatIdRef = useRef(chatId);
  // Returning to a landing page starts a fresh composer. Detach before paint
  // so the old stream cannot render or disable it, even if it is still running.
  // Also cover a provider remount after navigation consumed the created id.
  useLayoutEffect(() => {
    const store = useMessagingStore.getState();
    if (
      !chatId &&
      (previousChatIdRef.current !== null ||
        (store.streamKeyAliases[NEW_CHAT_STREAM_KEY] &&
          !store.newlyCreatedChatId))
    ) {
      store.releaseNewChatStream();
      setNewlyCreatedChatId(null);
    }
    previousChatIdRef.current = chatId;
  }, [chatId]);
  const isSubmittingForKey = useCallback(
    (key: string) => isSubmittingByKeyRef.current[key] === true,
    [],
  );
  const setSubmittingForKey = useCallback((key: string, value: boolean) => {
    if (value) {
      isSubmittingByKeyRef.current[key] = true;
    } else {
      delete isSubmittingByKeyRef.current[key];
    }
  }, []);
  const getSSECleanupForKey = useCallback(
    (key: string) => sseCleanupRefsRef.current[key] ?? null,
    [],
  );
  const setSSECleanupForKey = useCallback(
    (key: string, cleanup: (() => void) | null) => {
      if (cleanup) {
        sseCleanupRefsRef.current[key] = cleanup;
      } else {
        delete sseCleanupRefsRef.current[key];
      }
    },
    [],
  );

  // Add explicit navigation hook
  const explicitNav = useExplicitNavigation();
  // Where the person is now, for a send that arrives long after it was made.
  const { pathname } = useLocation();
  const liveView = hostViewKey ?? pathname;
  const liveViewRef = useRef(liveView);
  useLayoutEffect(() => {
    liveViewRef.current = liveView;
  }, [liveView]);

  useEffect(() => {
    const currentChatId = chatId; // Capture chatId for cleanup
    const isInTransition =
      useMessagingStore.getState().isInNavigationTransition;
    setActiveStreamKey(streamKey);

    // Reset unmounting flag on mount
    isUnmountingRef.current = false;

    // Only log in development
    if (process.env.NODE_ENV === "development") {
      logger.log(
        `[DEBUG_STREAMING] useChatMessaging mounted. chatId: ${currentChatId ?? "null"}, silentChatId: ${silentChatId ?? "null"}, isInTransition: ${isInTransition}`,
      );
    }

    // Skip state reset during navigation transition to preserve optimistic state
    if (isInTransition) {
      logger.log(
        "[DEBUG_STREAMING] Skipping state reset during navigation transition to preserve optimistic state.",
      );
      return () => {
        // Mark unmounting even during transition
        isUnmountingRef.current = true;
        if (process.env.NODE_ENV === "development") {
          logger.log(
            `[DEBUG_STREAMING] useChatMessaging unmounting (transition). chatId: ${currentChatId ?? "null"}`,
          );
        }
      };
    }

    // CRITICAL FIX: When chatId is null, distinguish between new chat and after archiving
    // to ensure clean state. For existing chats, only clear completed messages.
    if (!currentChatId) {
      const currentUserMessages = useMessagingStore
        .getState()
        .getUserMessages(renderStreamKey);
      const { shouldClearMessages } = handleNullChatIdScenario(
        currentUserMessages,

        "useChatMessaging mount effect",
      );
      const isNewChatTransitionInProgress =
        !!useMessagingStore.getState().newlyCreatedChatId ||
        useMessagingStore.getState().isAwaitingFirstStreamChunkForNewChat ||
        useMessagingStore.getState().getStreaming(renderStreamKey)
          .currentMessageId !== null;

      if (shouldClearMessages && !isNewChatTransitionInProgress) {
        useMessagingStore.getState().clearUserMessages(renderStreamKey);
      }
      // Don't clear user messages for new chat scenario - let them show as optimistic UI
    } else {
      const hasActiveStreamForKey =
        useMessagingStore.getState().getStreaming(streamKey)
          .currentMessageId !== null;
      // Only clear completed messages to preserve user messages during navigation for existing chats
      if (process.env.NODE_ENV === "development") {
        logger.log(
          `[DEBUG_STORE] useChatMessaging (${currentChatId}) effect: About to call clearCompletedUserMessages. Current userMessages count: ${Object.keys(useMessagingStore.getState().getUserMessages(streamKey)).length}`,
        );
      }
      if (!hasActiveStreamForKey) {
        clearCompletedUserMessages(streamKey);
      } else {
        logger.log(
          `[DEBUG_STORE] useChatMessaging (${currentChatId}) effect: Skipping clearCompletedUserMessages because stream is active for key ${streamKey}.`,
        );
      }
      if (process.env.NODE_ENV === "development") {
        logger.log(
          `[DEBUG_STORE] useChatMessaging (${currentChatId}) effect: Called clearCompletedUserMessages. New userMessages count: ${Object.keys(useMessagingStore.getState().getUserMessages(streamKey)).length}`,
        );
      }
    }

    const existingStreaming = useMessagingStore
      .getState()
      .getStreaming(streamKey);
    if (existingStreaming.currentMessageId === null) {
      // Reset streaming state only when there is no active keyed stream to preserve.
      logger.log(
        "[DEBUG_STREAMING] Resetting streaming state on mount/chatId change.",
      );
      endWaitTurn(streamKey);
      resetStreaming(streamKey);
    } else {
      logger.log(
        `[DEBUG_STREAMING] Preserving existing streaming state for streamKey: ${streamKey}`,
      );
    }

    // Reset newly created chat ID state when hook mounts/chatId changes
    logger.log(
      "[DEBUG_REDIRECT] Resetting newlyCreatedChatId on mount/chatId change.",
    );
    setNewlyCreatedChatId(null);

    return () => {
      // Only log in development
      if (process.env.NODE_ENV === "development") {
        logger.log(
          `[DEBUG_STREAMING] useChatMessaging unmounting. chatId: ${currentChatId ?? "null"}`,
        );
      }
    };
  }, [
    chatId,
    clearCompletedUserMessages,
    resetStreaming,
    silentChatId,
    setActiveStreamKey,
    streamKey,
  ]); // Added silentChatId to dep array for mount log

  // Skip the query if no chatId is provided using skipToken
  // This prevents the query from being executed even if refetch() is called
  const chatMessagesQuery = useChatMessages(
    chatId ? { pathParams: { chatId } } : skipToken,
    {
      refetchOnWindowFocus: true,
    },
  );
  const { refetch: refetchChatHistory } = useChatHistory();
  const { mutateAsync: updateChatForSeed } = useUpdateChat();

  useEffect(() => {
    if (!chatId || !chatMessagesQuery.data) {
      return;
    }
    const apiMessages =
      chatMessagesQuery.data.messages
        .map(mapApiMessageToUiMessage)
        .filter((message) => message.is_message_in_active_thread !== false) ??
      [];
    setApiMessages(apiMessages, streamKey);
  }, [chatId, chatMessagesQuery.data, setApiMessages, streamKey]);

  // --- Define handleRefetchAndClear callback ---
  const handleRefetchAndClear = useCallback(
    async (options: {
      invalidate?: boolean;
      logContext: string;
      /** The chat a stream belongs to, which can differ from the one shown. */
      forChatId?: string;
    }) => {
      const { invalidate = false, logContext, forChatId } = options;
      let refetchedApiMessages: Message[] | null = null;
      const storeSnapshot = useMessagingStore.getState();
      const aliasResolvedNewChatKey = resolveStreamAlias(
        storeSnapshot.streamKeyAliases,
        NEW_CHAT_STREAM_KEY,
      );
      const aliasDerivedChatId =
        aliasResolvedNewChatKey !== NEW_CHAT_STREAM_KEY
          ? aliasResolvedNewChatKey
          : null;
      const activeResolvedKey = resolveStreamAlias(
        storeSnapshot.streamKeyAliases,
        storeSnapshot.activeStreamKey,
      );
      const activeDerivedChatId =
        activeResolvedKey !== NEW_CHAT_STREAM_KEY ? activeResolvedKey : null;
      const effectiveChatId =
        forChatId ??
        chatId ??
        newlyCreatedChatId ??
        storeSnapshot.newlyCreatedChatId ??
        aliasDerivedChatId ??
        activeDerivedChatId;
      const effectiveStreamKey = getStreamKey(effectiveChatId);
      if (process.env.NODE_ENV === "development") {
        console.log(
          `[DEBUG_STREAMING] handleRefetchAndClear: context="${logContext}" invalidate=${String(invalidate)} chatId=${chatId ?? "null"} newlyCreatedChatId(state)=${newlyCreatedChatId ?? "null"} newlyCreatedChatId(store)=${storeSnapshot.newlyCreatedChatId ?? "null"} aliasDerivedChatId=${aliasDerivedChatId ?? "null"} activeDerivedChatId=${activeDerivedChatId ?? "null"} effectiveChatId=${effectiveChatId ?? "null"} streamKey=${effectiveStreamKey}`,
        );
      }

      // Don't clear optimistic state during navigation transition
      const isInTransition =
        useMessagingStore.getState().isInNavigationTransition;
      // Refresh the chat lists with one awaited prefix invalidation. Every
      // recent-chats variant — the sidebar's infinite list and the plain
      // single-page caches, most visibly the origin-filtered listing of
      // delegated runs, which must show a run launched this turn without
      // waiting for staleness — sits under this key prefix, and active
      // observers refetch before the await resolves. A separate sidebar
      // refetch on top would fetch the same list a second time per turn.
      // Refresh active-chat metadata alongside these lists so model/facet
      // settings cannot lag behind the completed turn.
      await refreshChatQueries(queryClient);

      if (effectiveChatId) {
        if (process.env.NODE_ENV === "development") {
          logger.log(
            `[DEBUG_STREAMING] ${logContext}, refetching for chatId: ${effectiveChatId}`,
          );
        }
        const chatMessagesQueryKey = buildChatMessagesQuery({
          pathParams: { chatId: effectiveChatId },
        }).queryKey;
        const queryStateBefore =
          queryClient.getQueryState(chatMessagesQueryKey);
        if (process.env.NODE_ENV === "development") {
          console.log(
            `[DEBUG_RQ] ${logContext}: before invalidate key=${JSON.stringify(chatMessagesQueryKey)} state=${JSON.stringify(
              {
                status: queryStateBefore?.status ?? null,
                fetchStatus: queryStateBefore?.fetchStatus ?? null,
                isInvalidated: queryStateBefore?.isInvalidated ?? null,
                dataUpdatedAt: queryStateBefore?.dataUpdatedAt ?? null,
              },
            )}`,
          );
        }

        // Always mark message query stale before refetch to avoid cache short-circuiting
        // when close/completion events race with React Query dedupe logic.
        await queryClient.invalidateQueries({
          queryKey: chatMessagesQueryKey,
          exact: true,
          refetchType: "none",
        });
        const queryStateAfterInvalidate =
          queryClient.getQueryState(chatMessagesQueryKey);
        if (process.env.NODE_ENV === "development") {
          console.log(
            `[DEBUG_RQ] ${logContext}: after invalidate key=${JSON.stringify(chatMessagesQueryKey)} state=${JSON.stringify(
              {
                status: queryStateAfterInvalidate?.status ?? null,
                fetchStatus: queryStateAfterInvalidate?.fetchStatus ?? null,
                isInvalidated: queryStateAfterInvalidate?.isInvalidated ?? null,
                dataUpdatedAt: queryStateAfterInvalidate?.dataUpdatedAt ?? null,
              },
            )}`,
          );
        }

        if (
          invalidate ||
          logContext.includes("closed") ||
          logContext.includes("completed")
        ) {
          await queryClient.cancelQueries({
            queryKey: chatMessagesQueryKey,
            exact: true,
          });
          const queryStateAfterCancel =
            queryClient.getQueryState(chatMessagesQueryKey);
          if (process.env.NODE_ENV === "development") {
            console.log(
              `[DEBUG_RQ] ${logContext}: after cancel key=${JSON.stringify(chatMessagesQueryKey)} state=${JSON.stringify(
                {
                  status: queryStateAfterCancel?.status ?? null,
                  fetchStatus: queryStateAfterCancel?.fetchStatus ?? null,
                  isInvalidated: queryStateAfterCancel?.isInvalidated ?? null,
                  dataUpdatedAt: queryStateAfterCancel?.dataUpdatedAt ?? null,
                },
              )}`,
            );
          }
        }

        // Force a network fetch for completion/close paths, even when current hook chatId is null.
        const requestedAt = Date.now();
        const refetchResult = await fetchChatMessages({
          pathParams: { chatId: effectiveChatId },
        });

        // Push fetched result into React Query cache to keep observers in sync
        // without issuing another network request.
        queryClient.setQueryData(chatMessagesQueryKey, refetchResult);
        const queryStateAfterSetData =
          queryClient.getQueryState(chatMessagesQueryKey);
        if (process.env.NODE_ENV === "development") {
          console.log(
            `[DEBUG_RQ] ${logContext}: after setQueryData key=${JSON.stringify(chatMessagesQueryKey)} state=${JSON.stringify(
              {
                status: queryStateAfterSetData?.status ?? null,
                fetchStatus: queryStateAfterSetData?.fetchStatus ?? null,
                isInvalidated: queryStateAfterSetData?.isInvalidated ?? null,
                dataUpdatedAt: queryStateAfterSetData?.dataUpdatedAt ?? null,
              },
            )}`,
          );
        }

        refetchedApiMessages =
          refetchResult.messages
            .map(mapApiMessageToUiMessage)
            .filter(
              (message) => message.is_message_in_active_thread !== false,
            ) ?? null;
        if (refetchedApiMessages) {
          setApiMessages(refetchedApiMessages, effectiveStreamKey, requestedAt);
        }
        clearHiddenMessageIds(effectiveStreamKey);

        // Only clear user messages during navigation transitions or new chat creation
        // For existing chats, let the merge handle deduplication naturally
        if (isInTransition) {
          logger.log(
            `[DEBUG_STREAMING] ${logContext}: Skipping clearCompletedUserMessages during navigation transition`,
          );
        } else if (logContext.includes("completed") && effectiveChatId) {
          logger.log(
            `[DEBUG_STREAMING] ${logContext}: Skipping clearCompletedUserMessages for existing chat to prevent message drop`,
          );
        } else {
          clearCompletedUserMessages(effectiveStreamKey);
        }

        if (newlyCreatedChatId && process.env.NODE_ENV === "development") {
          logger.log(
            `[DEBUG_REDIRECT] ${logContext} & refetched, relevant for pending chat: ${newlyCreatedChatId}`,
          );
        }
      } else {
        if (process.env.NODE_ENV === "development") {
          logger.log(
            `[DEBUG_STREAMING] ${logContext}, no active chatId available for refetch. effectiveChatId=${effectiveChatId ?? "null"} streamKey=${effectiveStreamKey}`,
          );
        }

        // Only clear user messages during navigation transitions or new chat creation
        if (isInTransition) {
          logger.log(
            `[DEBUG_STREAMING] ${logContext}: Skipping clearCompletedUserMessages during navigation transition`,
          );
        } else if (logContext.includes("completed")) {
          logger.log(
            `[DEBUG_STREAMING] ${logContext}: Skipping clearCompletedUserMessages for new chat completion to prevent message drop`,
          );
        } else {
          clearCompletedUserMessages(effectiveStreamKey);
        }

        if (newlyCreatedChatId && process.env.NODE_ENV === "development") {
          logger.log(
            `[DEBUG_REDIRECT] ${logContext} (new chat without active chatId for refetch), relevant for pending chat: ${newlyCreatedChatId}`,
          );
        }
        clearHiddenMessageIds(effectiveStreamKey);
      }

      // Signal that finalization is complete - frontend is now fully ready
      // Only set isFinalizing to false if this was called from message completion
      if (logContext.includes("completed")) {
        const store = useMessagingStore.getState();
        const completionStreaming = store.getStreaming(effectiveStreamKey);
        const completionMessageId = completionStreaming.currentMessageId;
        const persistedMessagesById = store.getApiMessages(effectiveStreamKey);
        const hasPersistedCompletionMessage =
          !!completionMessageId &&
          (persistedMessagesById[completionMessageId] !== undefined ||
            refetchedApiMessages?.some(
              (message) => message.id === completionMessageId,
            ) === true);

        if (completionStreaming.isStreaming) {
          // A reattach to a still-running answer took over this chat while
          // the read was out; it ends the turn itself.
          logger.log(
            `[DEBUG_STREAMING] ${logContext}: A stream owns this chat again, leaving it alone.`,
          );
        } else if (hasPersistedCompletionMessage || !completionMessageId) {
          logger.log(
            `[DEBUG_STREAMING] ${logContext}: Persisted assistant detected, resetting streaming state.`,
          );
          endWaitTurn(effectiveStreamKey);
          store.resetStreaming(effectiveStreamKey);
        } else {
          logger.log(
            `[DEBUG_STREAMING] ${logContext}: Persisted assistant not yet available, keeping completed streaming message visible.`,
          );
          store.setStreaming(
            {
              isStreaming: false,
              isFinalizing: false,
            },
            effectiveStreamKey,
          );
        }

        // Invalidate budget query to refresh usage/consumption data
        // TanStack Query will handle deduplication and caching automatically
        logger.log(
          `[DEBUG_STREAMING] ${logContext}: Invalidating budget query for fresh usage data`,
        );
        void queryClient.invalidateQueries({ queryKey: BUDGET_QUERY_KEY });
      }
    },

    [
      chatId,
      newlyCreatedChatId,
      queryClient,
      clearCompletedUserMessages,
      setApiMessages,
      streamKey,
    ],
  );
  // --- End of handleRefetchAndClear callback ---

  /**
   * Ends a turn the server is done with by reading the chat's stored copy.
   * The streamed answer stays on screen until that copy is in hand; when the
   * read fails, the turn ends with the streamed answer kept and the chat is
   * read again once the connection is back. The caller has already put the
   * turn in its finalizing state.
   */
  const finishTurnFromServer = useCallback(
    (finishedKey: string, logContext: string, saved = true) => {
      const resolvedKey = resolveStreamAlias(
        useMessagingStore.getState().streamKeyAliases,
        finishedKey,
      );
      // The user may have moved to another chat meanwhile.
      const forChatId =
        resolvedKey !== NEW_CHAT_STREAM_KEY ? resolvedKey : undefined;
      // The logContext must say "completed": that is what makes
      // handleRefetchAndClear end the finalizing state.
      void handleRefetchAndClear({ invalidate: true, logContext, forChatId })
        .catch((error: unknown) => {
          logger.warn("Completion refetch failed", error);
          // Before the store write below, which is what re-renders.
          setSubmittingForKey(finishedKey, false);
          const messaging = useMessagingStore.getState();
          if (!messaging.getStreaming(finishedKey).isStreaming) {
            messaging.keepStreamedAnswer(finishedKey, { saved });
            messaging.setStreaming(
              { isStreaming: false, isFinalizing: false },
              finishedKey,
            );
          }
          // Any HTTP answer counts as online, so the reconnect read can fail
          // again at once; the person coming back to the page tries again.
          let settled = false;
          const pendingRereads = pendingRereadByKeyRef.current;
          pendingRereads.get(finishedKey)?.();
          const stop = () => {
            settled = true;
            window.removeEventListener("focus", onReturn);
            document.removeEventListener("visibilitychange", onReturn);
            if (pendingRereads.get(finishedKey) === stop) {
              pendingRereads.delete(finishedKey);
            }
          };
          pendingRereads.set(finishedKey, stop);
          const reread = (rereadContext: string) => {
            if (settled) return;
            const newerTurn =
              isSubmittingForKey(finishedKey) ||
              useMessagingStore.getState().getStreaming(finishedKey)
                .isStreaming;
            if (newerTurn) {
              stop();
              return;
            }
            handleRefetchAndClear({ logContext: rereadContext, forChatId })
              .then(stop)
              .catch((retryError: unknown) => {
                logger.warn(`${rereadContext} failed`, retryError);
              });
          };
          function onReturn() {
            if (document.visibilityState === "visible") {
              reread("Refetch on return after a failed completion refetch");
            }
          }
          window.addEventListener("focus", onReturn);
          document.addEventListener("visibilitychange", onReturn);
          void connectivity.waitUntilOnline().then(() => {
            reread("Refetch after a failed completion refetch");
          });
        })
        .then(() => {
          // Deliberately no clearPendingChat here: a chat the refetched
          // list still does not return (filtered out, on a later page)
          // has the placeholder as its only sidebar row, which must
          // survive the finished turn. The listed-row swap clears it when
          // the chat shows up; leaving for a new chat clears it otherwise.
          setSubmittingForKey(finishedKey, false);
        });
    },
    [handleRefetchAndClear, isSubmittingForKey, setSubmittingForKey],
  );

  /**
   * Ends an answer whose stream stopped short of a completion the way a
   * completion does, so its text stays until the stored copy replaces it.
   * `saved` says whether the server reported the answer finished. A caller
   * that also releases a handed-off submit reads the streaming state first,
   * since that release resets an answer still streaming.
   */
  const finishStreamFromServer = useCallback(
    (key: string, saved: boolean, logContext: string) => {
      const messaging = useMessagingStore.getState();
      messaging.keepStreamedAnswer(key, { saved });
      endWaitTurn(key);
      messaging.setStreaming({ isStreaming: false, isFinalizing: true }, key);
      finishTurnFromServer(key, logContext, saved);
    },
    [finishTurnFromServer],
  );

  // For backward compatibility with tests
  /** Per stream key: ends a send that waits to go again, when Stop is pressed. */
  const stopResendByKeyRef = useRef(new Map<string, () => void>());

  /** Per compose session: the last send that gave up, by its text and files. */
  const unsentSendsRef = useRef<Record<string, UnsentSend>>({});

  const cancelMessage = useCallback(() => {
    stopSpeechPlaybackByUser();
    const preparation = preparationAbortByKeyRef.current[streamKey];
    if (preparation) {
      // Nothing has reached the server yet; sendMessage rolls the send back.
      preparation.abort();
      return;
    }
    const currentStreaming = useMessagingStore
      .getState()
      .getStreaming(streamKey);
    if (!isSubmittingForKey(streamKey) && !currentStreaming.isStreaming) {
      return;
    }
    // Matched by comparing keys, never called by a key the URL gave.
    const aliasKey = resolveStreamAlias(
      useMessagingStore.getState().streamKeyAliases,
      streamKey,
    );
    for (const [key, stopResend] of stopResendByKeyRef.current) {
      if (key === streamKey || key === aliasKey) {
        stopResend();
        break;
      }
    }

    const storeSnapshot = useMessagingStore.getState();
    const aliasResolvedNewChatKey = resolveStreamAlias(
      storeSnapshot.streamKeyAliases,
      NEW_CHAT_STREAM_KEY,
    );
    const aliasDerivedChatId =
      aliasResolvedNewChatKey !== NEW_CHAT_STREAM_KEY
        ? aliasResolvedNewChatKey
        : null;
    const activeResolvedKey = resolveStreamAlias(
      storeSnapshot.streamKeyAliases,
      storeSnapshot.activeStreamKey,
    );
    const activeDerivedChatId =
      activeResolvedKey !== NEW_CHAT_STREAM_KEY ? activeResolvedKey : null;
    const effectiveChatId =
      chatId ??
      newlyCreatedChatId ??
      storeSnapshot.newlyCreatedChatId ??
      aliasDerivedChatId ??
      activeDerivedChatId;

    if (!effectiveChatId) {
      const cleanupForStreamKey = getSSECleanupForKey(streamKey);
      cleanupForStreamKey?.();
      setSSECleanupForKey(streamKey, null);
      endWaitTurn(streamKey);
      resetStreaming(streamKey);
      setSubmittingForKey(streamKey, false);
      return;
    }

    // Normally the server hears the stop and ends the stream itself. When it
    // cannot (offline, or the connection hangs without failing), end the turn
    // here and deliver the stop once the server is reachable again.
    const stoppedKey = getStreamKey(effectiveChatId);
    let endedLocally = false;
    const endTurnLocally = () => {
      if (endedLocally) {
        return;
      }
      endedLocally = true;
      const cancelReconnectWait = reconnectWaitByKeyRef.current.get(stoppedKey);
      if (typeof cancelReconnectWait === "function") cancelReconnectWait();
      endWaitTurn(stoppedKey);
      const closeConnection = getSSECleanupForKey(stoppedKey);
      setSSECleanupForKey(stoppedKey, null);
      setSSEAbortCallback(null, stoppedKey);
      const messaging = useMessagingStore.getState();
      if (messaging.getStreaming(stoppedKey).currentMessageId) {
        // The server's copy can lag behind what was read: it hears the stop
        // only later, and a refetch can read the row before it saves it.
        messaging.keepStreamedAnswer(stoppedKey, { saved: false });
        messaging.setStreaming(
          { isStreaming: false, isFinalizing: false },
          stoppedKey,
        );
      } else {
        resetStreaming(stoppedKey);
      }
      setSubmittingForKey(stoppedKey, false);
      setHandoffSubmitKey((current) =>
        current === stoppedKey ? null : current,
      );
      clearPendingChat(stoppedKey);
      // Its status still says running until the server hears the stop, which
      // would reattach the turn the user just stopped.
      useGenerationStatusStore
        .getState()
        .markTerminalLocal(effectiveChatId, "finished");
      // Closing fires the stream's onClose, which resumes a turn it still
      // sees streaming; so close only after the turn has ended.
      closeConnection?.();
      // Offline this fails; the chat refetches once the connection is back.
      handleRefetchAndClear({ logContext: "Stopped without connection" }).catch(
        (error: unknown) => {
          logger.warn("Refetch after an offline stop failed", error);
        },
      );
    };
    if (
      reconnectWaitByKeyRef.current.has(stoppedKey) ||
      connectivity.getStatus() === "offline"
    ) {
      endTurnLocally();
    }

    // The POST below stops the backend turn; this stops any client-tool
    // execution still running on this device for it (e.g. a sidecar search).
    // Only this user-initiated pathway aborts executions — SSE cleanup never
    // does, because a dropped connection resumes and the result still lands.
    abortClientToolCalls(effectiveChatId);

    const requestAbort = async (): Promise<boolean> => {
      const controller = new AbortController();
      const timeout = setTimeout(
        () => controller.abort(),
        ABORT_REQUEST_TIMEOUT_MS,
      );
      try {
        await fetchAbortMessageStream(
          { body: { chat_id: effectiveChatId } },
          controller.signal,
        );
        return true;
      } catch (error: unknown) {
        // An HTTP error is still an answer: the server heard the stop.
        if (!controller.signal.aborted && !isNetworkFailure(error)) {
          return true;
        }
        logger.error("Failed to request message cancellation", error);
        if (controller.signal.aborted) connectivity.reportNetworkFailure();
        return false;
      } finally {
        clearTimeout(timeout);
      }
    };
    stops.deliver(stoppedKey, {
      send: requestAbort,
      onUndelivered: endTurnLocally,
      undeliveredAfterMs: STOP_LOCAL_FALLBACK_MS,
      onDeliveredLate: () => {
        handleRefetchAndClear({ logContext: "Stop delivered late" }).catch(
          (error: unknown) => {
            logger.warn("Refetch after a late stop failed", error);
          },
        );
      },
    });
  }, [
    chatId,
    newlyCreatedChatId,
    streamKey,
    getSSECleanupForKey,
    handleRefetchAndClear,
    isSubmittingForKey,
    setSSEAbortCallback,
    setSSECleanupForKey,
    resetStreaming,
    setSubmittingForKey,
  ]);

  // Clean up any existing SSE connection on unmount or chatId change
  useEffect(() => {
    const capturedChatIdForCleanup = chatId; // Capture chatId for the cleanup function

    return () => {
      const isInTransition =
        useMessagingStore.getState().isInNavigationTransition;
      const store = useMessagingStore.getState();

      // Skip SSE cleanup ONLY when transitioning FROM new chat (null) TO existing chat
      // This preserves the connection when the backend returns a real chat ID
      // DO NOT skip if transitioning FROM existing chat (real ID) to anywhere else
      const isTransitioningFromNewToExisting =
        isInTransition && capturedChatIdForCleanup === null;

      if (isTransitioningFromNewToExisting) {
        logger.log(
          `[DEBUG_STREAMING] SSE Cleanup skipped during navigation transition for chatId: ${String(capturedChatIdForCleanup)}`,
        );
        return;
      }

      const hasActiveStreamForKey =
        !!store.sseAbortCallbacksByKey[streamKey] ||
        store.getStreaming(streamKey).currentMessageId !== null;
      if (hasActiveStreamForKey) {
        logger.log(
          `[DEBUG_STREAMING] SSE Cleanup skipped to preserve active stream for streamKey: ${streamKey}`,
        );
        return;
      }

      const cleanupForStreamKey = getSSECleanupForKey(streamKey);
      if (cleanupForStreamKey) {
        logger.log(
          `[DEBUG_STREAMING] SSE Cleanup: Closing SSE connection for chatId: ${String(capturedChatIdForCleanup)}`,
        );
        cleanupForStreamKey(); // This calls abort on the SSE connection
        setSSECleanupForKey(streamKey, null);

        // Clear the callback from the store as well
        setSSEAbortCallback(null, streamKey);
      }

      // Reset submission flag on unmount to prevent stale state
      logger.log(
        "[DEBUG_STREAMING] SSE Cleanup: Resetting isSubmittingRef.current to false.",
      );
      setSubmittingForKey(streamKey, false);

      // Reset streaming state
      logger.log("SSE Cleanup: Calling resetStreaming.");
      endWaitTurn(streamKey);
      resetStreaming(streamKey);

      // Clear error on unmount
      logger.log("SSE Cleanup: Clearing error state.");
      setError(null);
    };
  }, [
    chatId,
    resetStreaming,
    setError,
    setSSEAbortCallback,
    streamKey,
    getSSECleanupForKey,
    setSSECleanupForKey,
  ]);

  const messages = useMemo(() => {
    if (!chatId) {
      const isNewChatTransitionInProgress =
        !!newlyCreatedChatIdInStore ||
        streaming.currentMessageId !== null ||
        isAwaitingFirstStreamChunkForNewChat;
      if (isNewChatTransitionInProgress) {
        return getRenderableMessages(renderStreamKey, {
          includeApiMessages: false,
        });
      }
      const { scenario } = handleNullChatIdScenario(
        userMessages,
        "store-rendered-messages",
      );
      if (scenario === "post_archive" || scenario === "navigating_back") {
        return {};
      }
      return getRenderableMessages(renderStreamKey, {
        includeApiMessages: false,
      });
    }
    return getRenderableMessages(renderStreamKey, { includeApiMessages: true });
  }, [
    apiMessagesForRenderStream,
    chatId,
    getRenderableMessages,
    isAwaitingFirstStreamChunkForNewChat,
    newlyCreatedChatIdInStore,
    renderStreamKey,
    streaming,
    userMessages,
    hiddenMessageIdsSignatureForRenderStream,
  ]);

  // --- Hoist messageOrder definition here ---
  const messageOrder = useStableValue(
    useMemo(
      () =>
        Object.values(messages)
          .sort(
            (a, b) =>
              new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime(),
          )
          .map((m) => m.id),
      [messages],
    ),
  );
  // --- End of hoisted messageOrder ---
  // Read when sending, so `sendMessage` keeps one identity across stream chunks.
  const latestTranscriptRef = useRef({ messages, messageOrder });
  useInsertionEffect(() => {
    latestTranscriptRef.current = { messages, messageOrder };
  });

  const isStreamCurrentlyActive = useCallback((targetStreamKey: string) => {
    return useMessagingStore.getState().getStreaming(targetStreamKey)
      .isStreaming;
  }, []);

  const speechChatIdRef = useRef(chatId);
  useEffect(() => {
    // The null -> saved-chat transition belongs to the same conversational turn.
    if (speechChatIdRef.current && speechChatIdRef.current !== chatId) {
      stopSpeechPlayback();
      forgetInterruptedReply();
      stopReadAloud();
    }
    speechChatIdRef.current = chatId;
  }, [chatId]);

  // Handle incoming SSE events
  const processStreamEvent = useCallback(
    (
      event: SSEEvent,
      streamKeyRef?: {
        current: string;
        replays?: boolean;
        stillOnSendView?: () => boolean;
      },
    ) => {
      try {
        const activeStreamKey = streamKeyRef?.current ?? streamKey;
        // Handle empty or invalid data
        if (!event.data || event.data.trim() === "") {
          logger.log(
            "[DEBUG_STREAMING] processStreamEvent: Received empty event data. Skipping.",
          );
          return;
        }

        const responseData = JSON.parse(
          event.data,
        ) as MessageSubmitStreamingResponseMessage;

        logger.log(
          "[DEBUG_STREAMING] processStreamEvent: Received SSE event type:",
          responseData.message_type,
        );

        // Handle different message types from SSE
        switch (responseData.message_type) {
          case "audio_delta":
            waitTurnAudio(activeStreamKey);
            playSpeechChunk(
              responseData.message_id,
              responseData.sequence,
              responseData.audio,
              responseData.sample_rate,
              activeStreamKey,
              responseData.text ?? undefined,
            );
            break;
          case "audio_error":
            speechFailed(activeStreamKey);
            break;
          case "chat_created":
            logger.log(
              "[DEBUG_REDIRECT] processStreamEvent: chat_created event received. Full payload:",
              responseData,
            );
            {
              const previousStreamKey = activeStreamKey;
              moveSpeechStream(previousStreamKey, responseData.chat_id);
              moveWaitTurn(previousStreamKey, responseData.chat_id);
              // A resume stream replays the chat's full event history, so
              // this frame can announce a chat this client never submitted
              // (most visibly a delegated run entered mid-generation). Such
              // a replay arrives on a stream already keyed by the chat id;
              // only a submit stream still keyed differently (the new-chat
              // sentinel) carries a chat this client just created. Skip the
              // new-chat bookkeeping for replays: seeding the pending
              // sidebar row would leak a ghost "New Chat" entry that no
              // listing refetch ever replaces, because the chat may never
              // become listable for this user.
              if (previousStreamKey === responseData.chat_id) {
                logger.log(
                  "[DEBUG_REDIRECT] processStreamEvent: chat_created frame is a replay (stream key already carries the chat id). Skipping new-chat bookkeeping.",
                );
                break;
              }

              handleChatCreated(
                responseData,
                setNewlyCreatedChatId,
                previousStreamKey,
              );

              if (responseData.chat_id) {
                // Give the sidebar something to render right away; the chat is
                // not listable until its first message is saved.
                useChatHistoryStore.getState().setPendingChat({
                  id: responseData.chat_id,
                  createdAt: new Date().toISOString(),
                  ...(explicitNav.currentAssistantId
                    ? { assistantId: explicitNav.currentAssistantId }
                    : {}),
                });
                useGenerationStatusStore
                  .getState()
                  .seedRunningLocal(
                    responseData.chat_id,
                    new Date().toISOString(),
                  );

                // Record a title hint for the untitled row. handleChatCreated
                // may already have rebound the stream key, so the optimistic
                // message can live under either key.
                const messagingState = useMessagingStore.getState();
                const optimisticUserMessage = Object.values(
                  messagingState.userMessagesByKey[responseData.chat_id] ??
                    messagingState.userMessagesByKey[previousStreamKey] ??
                    {},
                )
                  .filter((message) => message.role === "user")
                  .at(-1);
                const textPart = optimisticUserMessage?.content.find(
                  (
                    part,
                  ): part is Extract<ContentPart, { content_type: "text" }> =>
                    part.content_type === "text",
                );
                const titleHint = textPart
                  ? deriveTitleHint(textPart.text)
                  : null;
                if (titleHint) {
                  useChatHistoryStore
                    .getState()
                    .setTitleHint(responseData.chat_id, titleHint);
                }

                const existingCleanup = getSSECleanupForKey(previousStreamKey);
                if (existingCleanup) {
                  setSSECleanupForKey(previousStreamKey, null);
                  setSSECleanupForKey(responseData.chat_id, existingCleanup);
                  setSSEAbortCallback(existingCleanup, responseData.chat_id);
                }
                if (streamKeyRef) {
                  streamKeyRef.current = responseData.chat_id;
                }
                if (isSubmittingForKey(previousStreamKey)) {
                  setSubmittingForKey(previousStreamKey, false);
                  setSubmittingForKey(responseData.chat_id, true);
                }

                // Navigate as soon as chat is created, not after stream completion.
                if (streamKeyRef?.stillOnSendView?.() === false) {
                  logger.log(
                    "[DEBUG_REDIRECT] processStreamEvent: the person left the view this resent send was made from; not navigating.",
                  );
                  // What the navigation would clear, without moving them:
                  // a new-chat page they open later is not this chat's, and
                  // a host adopting new chats (the add-in) gets none.
                  setNewlyCreatedChatId(null);
                  useFileUploadStore.getState().setSilentChatId(null);
                  useMessagingStore
                    .getState()
                    .setNewlyCreatedChatIdInStore(null);
                } else if (
                  explicitNav.currentAssistantId &&
                  explicitNav.shouldNavigateFromAssistant(responseData.chat_id)
                ) {
                  explicitNav.navigateToAssistantChat(
                    explicitNav.currentAssistantId,
                    responseData.chat_id,
                    "chat_created",
                  );
                } else if (
                  explicitNav.shouldNavigateFromNewChat(responseData.chat_id)
                ) {
                  explicitNav.performNavigation(
                    responseData.chat_id,
                    "chat_created",
                  );
                }
              }
            }
            break;

          case "user_message_saved":
            logger.log(
              "[DEBUG_STREAMING] processStreamEvent: user_message_saved event. Full payload:",
              responseData,
            );
            handleUserMessageSaved(responseData, activeStreamKey);
            // The chat now has a message, so the list query can see it, which
            // replaces the placeholder row with the real one. Only the chat
            // still rendered from a placeholder needs this: for every other
            // turn the list already has its row, and a refetch here would cost
            // one request per loaded page mid-stream.
            if (isPendingChat(activeStreamKey)) {
              void refetchChatHistory();
            }
            break;

          case "assistant_message_started":
            logger.log(
              "[DEBUG_STREAMING] processStreamEvent: assistant_message_started event. Full payload:",
              responseData,
            );
            // A reattached stream replays the answer from its start.
            if (
              streamKeyRef?.replays &&
              useMessagingStore.getState().getStreaming(activeStreamKey)
                .currentMessageId === responseData.message_id
            ) {
              useMessagingStore
                .getState()
                .keepStreamedAnswer(activeStreamKey, { saved: false });
            } else if (!streamKeyRef?.replays) {
              // A new turn runs, so the chat's earlier answers are saved.
              useMessagingStore.getState().markAnswersSaved(activeStreamKey);
            }
            handleAssistantMessageStarted(responseData, activeStreamKey);
            break;

          case "text_delta":
            if (responseData.new_text.trim().length > 0) {
              waitTurnAnswered(activeStreamKey);
              writtenPartArrives(activeStreamKey);
            }
            handleTextDelta(responseData, activeStreamKey);
            break;

          case "spoken_delta":
            if (responseData.new_text.trim().length > 0)
              waitTurnSpeaks(activeStreamKey);
            spokenPartBegins(activeStreamKey);
            handleSpokenDelta(responseData, activeStreamKey);
            break;

          case "spoken_end":
            waitTurnSpokenEnd(activeStreamKey);
            spokenPartEnds(activeStreamKey, responseData.message_id);
            break;

          case "reasoning_delta":
            handleReasoningDelta(responseData, activeStreamKey);
            break;

          case "assistant_message_completed":
            useMessagingStore
              .getState()
              .markAnswersSaved(activeStreamKey, [responseData.message_id]);
            endWaitTurn(activeStreamKey);
            endSpeechResponse(activeStreamKey, responseData.message_id);
            logger.log(
              "[DEBUG_STREAMING] processStreamEvent: assistant_message_completed event. Full payload:",
              responseData,
            );
            // Call the new external handler to update store and trigger explicit navigation.
            // Its navigation reads the route this send was made from, so a
            // late resend's answer leads to its new chat only while the
            // person is still there, as at chat_created.
            externalHandleMessageComplete(
              responseData,
              activeStreamKey,
              streamKeyRef?.stillOnSendView?.() === false
                ? undefined
                : explicitNav,
            );

            // Use the new utility for refetch and clear
            logger.log(
              "[DEBUG_STREAMING] processStreamEvent: assistant_message_completed - calling handleRefetchAndClear.",
            );
            if (activeStreamKey !== NEW_CHAT_STREAM_KEY) {
              // A turn that stopped on a tool approval is parked, not
              // finished. The server persists awaiting_approval only after
              // emitting this event, so a completion-triggered refetch can
              // read the pre-park row — derive the parked state locally from
              // the final parts (the same last-part invariant the backend
              // uses) instead of flashing "finished" and idling the poller.
              const finalParts =
                responseData.message?.content ?? responseData.content;
              const lastPart = finalParts?.at(-1);
              if (
                lastPart?.content_type === "tool_approval_request" ||
                lastPart?.content_type === "client_tool_pending"
              ) {
                // A parked call may be this pane's to finish, also when its
                // tasks' questions follow it; skip the poll wait.
                if (
                  finalParts?.some(
                    (part) => part.content_type === "client_tool_pending",
                  )
                )
                  requestClientOperationSweep();
                useGenerationStatusStore
                  .getState()
                  .seedActionRequired(
                    activeStreamKey,
                    lastPart.content_type === "tool_approval_request"
                      ? lastPart.requested_at
                      : new Date().toISOString(),
                    parkedWaitsOnly(finalParts ?? []),
                  );
              } else {
                useGenerationStatusStore
                  .getState()
                  .markTerminalLocal(activeStreamKey, "finished");
              }
            }
            recentlyCompletedByKeyRef.current[activeStreamKey] = Date.now();
            finishTurnFromServer(
              activeStreamKey,
              "Assistant message completed",
            );
            break;

          case "tool_call_proposed":
            logger.log(
              "[DEBUG_STREAMING] processStreamEvent: tool_call_proposed event received. Full payload:",
              responseData,
            );
            replyCallsTool(activeStreamKey);
            noteToolCall(
              activeStreamKey,
              responseData.tool_call_id,
              "preparing",
            );
            handleToolCallProposed(responseData, activeStreamKey);
            break;

          case "tool_call_update": {
            logger.log(
              "[DEBUG_STREAMING] processStreamEvent: tool_call_update event received. Full payload:",
              responseData,
            );
            handleToolCallUpdate(responseData, activeStreamKey);
            noteToolCall(
              activeStreamKey,
              responseData.tool_call_id,
              responseData.status,
            );
            waitTurnTool(
              activeStreamKey,
              responseData.message_id,
              responseData.tool_call_id,
              responseData.status,
              responseData.display?.label,
              responseData.display?.plain_read === true
                ? responseData.display.server_name
                : undefined,
            );
            // The sidebar keeps the Scheduled lists cached, so without this
            // the Scheduled page and earlier cards would not show the change.
            if (
              responseData.status === "success" &&
              (responseData.tool_name === CREATE_REMINDER_TOOL_NAME ||
                responseData.tool_name === CANCEL_REMINDER_TOOL_NAME)
            ) {
              void queryClient.invalidateQueries({
                queryKey: SCHEDULED_ITEMS_QUERY_KEY,
              });
            }
            // A background dispatch surfaces in this chat's delegated-runs
            // listing right away, without waiting for the turn to end; the
            // terminal invalidation later replaces the seed with server truth.
            const dispatchOriginChatId =
              activeStreamKey !== NEW_CHAT_STREAM_KEY
                ? activeStreamKey
                : (chatId ??
                  useMessagingStore.getState().newlyCreatedChatId ??
                  null);
            if (dispatchOriginChatId) {
              seedDispatchedDelegatedRun(
                queryClient,
                dispatchOriginChatId,
                responseData,
              );
            }
            break;
          }

          case "client_tool_call":
            // Run the registered executor and POST the result to resume the
            // backend's parked turn. Route by this stream's own key (rebound to
            // the real chat id on chat_created) like every sibling handler — NOT
            // the global newlyCreatedChatId slot, which a concurrent new chat
            // would clobber and mis-route the result.
            void handleClientToolCall(responseData, {
              chatId:
                activeStreamKey !== NEW_CHAT_STREAM_KEY
                  ? activeStreamKey
                  : (chatId ??
                    useMessagingStore.getState().newlyCreatedChatId ??
                    null),
              getAuthHeaders,
              extraHeaders: { [X_ERATO_PLATFORM_HEADER]: platform },
            });
            break;

          case "error": {
            stopSpeechPlayback(activeStreamKey);
            const streamError = responseData;
            const description =
              streamError.error_type === "budget_limit_reached"
                ? getErrorDescription(streamError.error_type)
                : streamError.error_description || "Streaming error";
            logger.error(
              "[DEBUG_STREAMING] processStreamEvent: stream error received.",
              JSON.stringify(streamError),
            );

            setError(new Error(description));
            if (activeStreamKey !== NEW_CHAT_STREAM_KEY) {
              useGenerationStatusStore
                .getState()
                .markTerminalLocal(activeStreamKey, "error");
            }
            endWaitTurn(activeStreamKey);
            resetStreaming(activeStreamKey);
            clearPendingChat(activeStreamKey);
            setSubmittingForKey(activeStreamKey, false);
            void handleRefetchAndClear({
              logContext: `Stream error event (${streamError.error_type})`,
            });
            break;
          }

          default:
            logger.log(
              "[DEBUG_STREAMING] processStreamEvent: Received unhandled SSE message. Full payload:",
              responseData,
            );
            // No special handling needed for now
            break;
        }
      } catch (err) {
        // Keep error logging for important error cases
        logger.error("[DEBUG_STREAMING] Error parsing SSE data:", {
          err,
          rawData: event.data,
        });
      }
    },
    [
      // Dependencies for the refetch/cleanup logic and other cases
      setNewlyCreatedChatId, // for handleChatCreated
      // External handlers (handleChatCreated, handleUserMessageSaved, etc.) are stable imports
      handleRefetchAndClear, // Added dependency
      finishTurnFromServer,
      refetchChatHistory,
      explicitNav, // Added explicit navigation dependency
      setError,
      resetStreaming,
      streamKey,
      getSSECleanupForKey,
      setSSECleanupForKey,
      setSSEAbortCallback,
      setSubmittingForKey,
      isSubmittingForKey,
    ],
  );

  /**
   * A submit that handed its turn to a resume socket keeps the submit lock,
   * so the composer stays disabled for the turn it is now watching: after a
   * 409, and after a dropped connection. The socket closing (or failing to
   * open) is what ends that wait — and the store write is also what produces
   * the falling edge of `isPendingResponse` that arms the composer's queue
   * drain.
   *
   * It resets an answer that is still streaming, so a caller that wants to
   * finish that answer reads its state first.
   */
  const releaseHandedOffSubmit = useCallback(
    (resumeStreamKey: string) => {
      if (!isSubmittingForKey(resumeStreamKey)) {
        return;
      }
      setSubmittingForKey(resumeStreamKey, false);
      setHandoffSubmitKey((current) =>
        current === resumeStreamKey ? null : current,
      );
      // A finished answer stays until the completion refetch has the saved
      // copy, as after an uninterrupted turn; resetting here drops it from
      // the list until then.
      const messaging = useMessagingStore.getState();
      const streamingNow = messaging.getStreaming(resumeStreamKey);
      if (!streamingNow.isFinalizing) {
        messaging.keepStreamedAnswer(resumeStreamKey, {
          saved: !streamingNow.isStreaming,
        });
        endWaitTurn(resumeStreamKey);
        resetStreaming(resumeStreamKey);
      }
    },
    [isSubmittingForKey, resetStreaming, setSubmittingForKey],
  );

  const attemptResumeStreamRef = useRef<
    | ((options: {
        reason: string;
        chatIdHint?: string | null;
        streamKeyHint?: string;
        force?: boolean;
        newOutage?: boolean;
      }) => boolean)
    | null
  >(null);

  /**
   * The answer keeps generating on the server while the connection is down, so
   * a dropped stream waits for the network and reattaches instead of failing.
   * Registered as the stream's abort callback so Stop and chat teardown cancel
   * the wait.
   */
  const resumeAfterReconnect = useCallback(
    (resumeStreamKey: string, resumeChatId: string, reason: string) => {
      const attempts = resumeAttemptsByKeyRef.current[resumeStreamKey] ?? 0;
      if (attempts >= MAX_NETWORK_RESUME_ATTEMPTS) {
        delete resumeAttemptsByKeyRef.current[resumeStreamKey];
        return false;
      }

      const controller = new AbortController();
      const cancel = () => {
        controller.abort();
        delete resumeAttemptsByKeyRef.current[resumeStreamKey];
        delete stallReattachesByKeyRef.current[resumeStreamKey];
        reconnectWaitByKeyRef.current.delete(resumeStreamKey);
      };
      reconnectWaitByKeyRef.current.set(resumeStreamKey, cancel);
      setSSECleanupForKey(resumeStreamKey, cancel);
      setSSEAbortCallback(cancel, resumeStreamKey);
      logger.warn(
        `[DEBUG_STREAMING] stream connection lost (${reason}); reattaching after reconnect, attempts=${attempts}`,
      );

      void (async () => {
        try {
          await connectivity.waitUntilOnline(controller.signal);
          await abortableDelay(
            reconnectBackoffMs(Math.max(0, attempts - 1)),
            controller.signal,
          );
        } catch {
          return;
        }
        if (controller.signal.aborted) {
          return;
        }
        reconnectWaitByKeyRef.current.delete(resumeStreamKey);
        setSSECleanupForKey(resumeStreamKey, null);
        setSSEAbortCallback(null, resumeStreamKey);
        if (
          !useMessagingStore.getState().getStreaming(resumeStreamKey)
            .isStreaming
        ) {
          delete resumeAttemptsByKeyRef.current[resumeStreamKey];
          delete stallReattachesByKeyRef.current[resumeStreamKey];
          return;
        }
        attemptResumeStreamRef.current?.({
          reason: reason.endsWith("-reconnect")
            ? reason
            : `${reason}-reconnect`,
          chatIdHint: resumeChatId,
          streamKeyHint: resumeStreamKey,
          force: true,
        });
      })();
      return true;
    },
    [setSSEAbortCallback, setSSECleanupForKey],
  );

  const attemptResumeStream = useCallback(
    (options: {
      reason: string;
      chatIdHint?: string | null;
      streamKeyHint?: string;
      force?: boolean;
      /** Forced, and the attempts so far no longer count. */
      newOutage?: boolean;
    }) => {
      const {
        reason,
        chatIdHint = null,
        streamKeyHint,
        newOutage = false,
        force = newOutage,
      } = options;
      const store = useMessagingStore.getState();
      const candidateKey = streamKeyHint ?? streamKey;
      const resolvedCandidateKey = resolveStreamAlias(
        store.streamKeyAliases,
        candidateKey,
      );
      const resolvedNewChatKey = resolveStreamAlias(
        store.streamKeyAliases,
        NEW_CHAT_STREAM_KEY,
      );
      const resolvedCandidateChatId =
        resolvedCandidateKey !== NEW_CHAT_STREAM_KEY
          ? resolvedCandidateKey
          : null;
      const resolvedNewChatId =
        resolvedNewChatKey !== NEW_CHAT_STREAM_KEY ? resolvedNewChatKey : null;
      const effectiveChatId =
        chatIdHint ??
        resolvedCandidateChatId ??
        resolvedNewChatId ??
        chatId ??
        newlyCreatedChatId ??
        store.newlyCreatedChatId;

      if (!effectiveChatId) {
        logger.log(
          `[DEBUG_STREAMING] Skipping resumestream (${reason}): no effective chat id. candidateKey=${candidateKey}`,
        );
        return false;
      }

      const resumeStreamKey = getStreamKey(effectiveChatId);
      if (newOutage) delete resumeAttemptsByKeyRef.current[resumeStreamKey];
      const attemptCount = resumeAttemptsByKeyRef.current[resumeStreamKey] ?? 0;
      const hasExistingConnection =
        useMessagingStore.getState().sseAbortCallbacksByKey[resumeStreamKey] !==
        undefined;
      if (
        !force &&
        (hasExistingConnection || attemptCount >= MAX_RESUME_ATTEMPTS_PER_KEY)
      ) {
        logger.warn(
          `[DEBUG_STREAMING] Skipping resumestream (${reason}) for ${effectiveChatId}. alreadyResuming=${String(
            hasExistingConnection,
          )} attempts=${attemptCount}`,
        );
        return false;
      }

      resumeAttemptsByKeyRef.current[resumeStreamKey] = attemptCount + 1;
      logger.log(
        `[DEBUG_STREAMING] Attempting resumestream for chat ${effectiveChatId} (${reason}), attempt=${resumeAttemptsByKeyRef.current[resumeStreamKey]}`,
      );

      const resumeStreamKeyRef = { current: resumeStreamKey, replays: true };
      const cleanup = createSSEConnection(RESUME_STREAM_URL, {
        method: "POST",
        headers: {
          ...getClientToolHeaders(),
          [X_ERATO_PLATFORM_HEADER]: platform,
        },
        body: JSON.stringify({ chat_id: effectiveChatId }),
        connectTimeoutMs: RESUME_CONNECT_TIMEOUT_MS,
        idleTimeoutMs:
          (stallReattachesByKeyRef.current[resumeStreamKey] ?? 0) <
          MAX_STALL_REATTACHES
            ? CHAT_STREAM_IDLE_TIMEOUT_MS
            : undefined,
        onMessage: (sseEvent) =>
          processStreamEvent(sseEvent, resumeStreamKeyRef),
        onOpen: () => {
          resumeAttemptsByKeyRef.current[resumeStreamKey] = 0;
          // An earlier reattach's failure no longer holds once one is
          // connected again.
          const shownError = useMessagingStore.getState().error;
          if (
            shownError instanceof FrontendRequestError &&
            shownError.request.url === RESUME_STREAM_URL
          ) {
            setError(null);
          }
          logger.log(
            `[DEBUG_STREAMING] resumestream opened for chat ${effectiveChatId}`,
          );
        },
        onError: (errorEvent) => {
          const connectionError = getSSEConnectionError(
            errorEvent,
            "SSE resume connection error",
          );
          if (
            isNetworkFailure(connectionError) &&
            useMessagingStore.getState().getStreaming(resumeStreamKey)
              .isStreaming
          ) {
            if (isStalledStream(connectionError)) {
              stallReattachesByKeyRef.current[resumeStreamKey] =
                (stallReattachesByKeyRef.current[resumeStreamKey] ?? 0) + 1;
            }
            if (
              resumeAfterReconnect(resumeStreamKey, effectiveChatId, reason)
            ) {
              return;
            }
          }
          delete stallReattachesByKeyRef.current[resumeStreamKey];
          // Nothing is running any more, typically because the answer
          // finished while the connection was down: show what was stored.
          const generationGone =
            connectionError instanceof FrontendRequestError &&
            connectionError.response?.status === 404;
          if (generationGone) {
            resumeAttemptsByKeyRef.current[resumeStreamKey] = 0;
            useMessagingStore.getState().markAnswersSaved(resumeStreamKey);
            // Its status still says running until the next poll, which
            // would open a reattach that only 404s again. Any other status
            // (an approval waiting, an error) is still true.
            const generationStatus = useGenerationStatusStore.getState();
            if (
              generationStatus.statusByChatId[effectiveChatId]?.kind ===
              "running"
            ) {
              generationStatus.markTerminalLocal(effectiveChatId, "finished");
            }
          }
          const errorMessage = connectionError.message;
          if (!errorMessage.includes("404")) {
            logger.error(
              `[DEBUG_STREAMING] resumestream error (${reason}):`,
              errorMessage,
            );
          } else {
            logger.log(
              `[DEBUG_STREAMING] resumestream unavailable for ${effectiveChatId} (no active task)`,
            );
          }

          setSSECleanupForKey(resumeStreamKey, null);
          setSSEAbortCallback(null, resumeStreamKey);
          if (
            useMessagingStore.getState().getStreaming(resumeStreamKey)
              .isStreaming
          ) {
            if (!generationGone) {
              setError(connectionError);
            }
            finishStreamFromServer(
              resumeStreamKey,
              generationGone,
              generationGone
                ? `Resume found the answer completed (${reason})`
                : `Resume stream error, completed from the server (${reason})`,
            );
          }
          releaseHandedOffSubmit(resumeStreamKey);
          // Not gated on stillStreaming: the placeholder can leak past the
          // point where streaming state was already reset, and clearing is
          // idempotent and scoped to this stream's chat.
          clearPendingChat(resumeStreamKey);
        },
        onClose: () => {
          logger.log(
            `[DEBUG_STREAMING] resumestream closed for chat ${effectiveChatId}`,
          );
          delete stallReattachesByKeyRef.current[resumeStreamKey];
          setSSECleanupForKey(resumeStreamKey, null);
          setSSEAbortCallback(null, resumeStreamKey);
          // A resume that closes while we still think we're streaming ended
          // without a completion event (e.g. the task died sending only
          // StreamEnd). Trust the server: reconcile the persisted state
          // instead of spinning forever.
          if (
            useMessagingStore.getState().getStreaming(resumeStreamKey)
              .isStreaming
          ) {
            logger.warn(
              "[DEBUG_STREAMING] resumestream closed while still streaming — reconciling from server.",
            );
            finishStreamFromServer(
              resumeStreamKey,
              false,
              `Resume stream closed, completed from the server (${reason})`,
            );
          }
          releaseHandedOffSubmit(resumeStreamKey);
          // Not gated on stillStreaming: by the time a resume socket
          // closes normally, streaming state is usually already reset, and
          // a placeholder leaked earlier in the stream would otherwise
          // survive forever. Clearing is idempotent and scoped.
          clearPendingChat(resumeStreamKey);
        },
      });

      setSSECleanupForKey(resumeStreamKey, cleanup);
      setSSEAbortCallback(cleanup, resumeStreamKey);
      return true;
    },
    [
      chatId,
      finishStreamFromServer,
      newlyCreatedChatId,
      platform,
      processStreamEvent,
      releaseHandedOffSubmit,
      resumeAfterReconnect,
      setError,
      setSSEAbortCallback,
      setSSECleanupForKey,
      streamKey,
    ],
  );

  useEffect(() => {
    attemptResumeStreamRef.current = attemptResumeStream;
  }, [attemptResumeStream]);

  /**
   * The one door every forced attach to a generation this client did not
   * start goes through.
   *
   * `force: true` disables both of `attemptResumeStream`'s own guards, so each
   * forced caller would otherwise need its own — and three of them firing for
   * the same generation would open three sockets. The live-connection check is
   * the primary guard; the key ref only stops a repeating trigger from
   * re-entering during the window before a socket has registered its cleanup.
   *
   * `dedupe: false` is for one-shot, user-initiated callers (a refused submit):
   * a second refusal is a second intent, not a repeat of the first.
   */
  const attachToServerGeneration = useCallback(
    (options: {
      reason: string;
      chatId: string;
      startedAt?: string | null;
      dedupe?: boolean;
      /**
       * Opens the socket and reports whether it did. Defaults to a forced
       * resumestream; the `/react` trigger passes its own so that it takes
       * this same guard rather than inventing a second one.
       */
      open?: (chatId: string) => boolean;
    }) => {
      const { dedupe = true, open } = options;
      const key = serverAttachKey(options.chatId, options.startedAt);
      if (dedupe && serverAttachKeyRef.current === key) {
        return false;
      }
      // `getStreamKey(chatId)` is the same lookup `attemptResumeStream` does
      // for its own non-forced guard, and the same one the enter-chat effect
      // used to do inline.
      if (
        useMessagingStore.getState().sseAbortCallbacksByKey[
          getStreamKey(options.chatId)
        ] !== undefined
      ) {
        return false;
      }
      serverAttachKeyRef.current = key;
      return open
        ? open(options.chatId)
        : attemptResumeStream({
            reason: options.reason,
            chatIdHint: options.chatId,
            force: true,
          });
    },
    [attemptResumeStream],
  );

  /**
   * A `409 generation_running`: someone else's turn — usually a delivered task
   * result's reaction — holds this chat's lease. Attach to it instead of
   * erroring, and hand the refused draft to the composer's queue so it sends
   * when that turn ends.
   *
   * No `startedAt`. The 409 body's own is unreadable (`started_at?: null |
   * undefined` in the generated type), and the status store's is worse than
   * useless here: `sendMessage` seeds `running` with the CLIENT clock just
   * before the POST that was refused, so at this point the store holds this
   * tab's submit instant, not the holding generation's start. `dedupe: false`
   * because a second refusal is a second intent, and because the `:enter` key
   * this produces is the one the enter-chat attach already claimed.
   *
   * The bridge to the composer is `resolveSessionId`, not the chat id: the
   * queue is keyed by `composeSessionId` (so it survives the new-chat
   * null->real-id rename), and that lookup is idempotent per chat key, so the
   * hook can resolve the very session `ChatInput` is using. The existing
   * arm/drain effects then do the rest — there is no second drain here.
   */
  const handleGenerationRunningRefusal = useCallback(
    (
      refusedChatId: string,
      handoff?: {
        streamKeyForDraft: string;
        draft: QueuedMessageState;
        optimisticMessageId: string;
      },
    ): boolean => {
      if (handoff) {
        // The refused socket registered its cleanup synchronously when
        // `createSSEConnection` returned; this 409 came back later, on the
        // detached fetch. Clear the slots first or the attach guard reads the
        // dead submit's callback and opens nothing.
        setSSECleanupForKey(handoff.streamKeyForDraft, null);
        setSSEAbortCallback(null, handoff.streamKeyForDraft);
      }
      const attached = attachToServerGeneration({
        reason: "409-generation-running",
        chatId: refusedChatId,
        dedupe: false,
      });
      if (!attached) {
        return false;
      }
      if (handoff) {
        setHandoffSubmitKey(handoff.streamKeyForDraft);
        useMessageQueueStore
          .getState()
          .setQueued(
            useComposeSessionStore.getState().resolveSessionId(refusedChatId),
            handoff.draft,
          );
        // The optimistic row was never saved: the send was refused before it
        // reached the database. Leaving it would show the draft twice — once
        // as a ghost, once when the queue drains it.
        removeUserMessages(
          [handoff.optimisticMessageId],
          handoff.streamKeyForDraft,
        );
        endWaitTurn(handoff.streamKeyForDraft);
        resetStreaming(handoff.streamKeyForDraft);
      }
      return true;
    },
    [
      attachToServerGeneration,
      removeUserMessages,
      resetStreaming,
      setSSEAbortCallback,
      setSSECleanupForKey,
    ],
  );

  useEffect(() => {
    if (!chatId) {
      lastResumeAttemptedChatIdRef.current = null;
      return;
    }

    // Kept as the "have we tried this chat at all" latch: it is what makes
    // entering a chat a one-shot, independent of which generation (if any) is
    // running. The attach key cannot do that job — on enter we do not know
    // the generation, so its key is `${chatId}:enter` for every visit.
    if (lastResumeAttemptedChatIdRef.current === chatId) {
      return;
    }
    lastResumeAttemptedChatIdRef.current = chatId;

    attachToServerGeneration({ reason: "enter-chat", chatId });
  }, [attachToServerGeneration, chatId]);

  /**
   * A generation this client did not start — a delivered task result's
   * reaction turn, or the same chat running in another tab — becomes visible
   * here only through the generation-status store, which the poller feeds.
   * Attach so its tokens stream into the open conversation too.
   */
  const openChatGenerationStatus = useGenerationStatusStore((state) =>
    chatId ? state.statusByChatId[chatId] : undefined,
  );

  useEffect(() => {
    if (!chatId) {
      return;
    }
    // Only "running". A parked chat reports `generation_ended_at` as its
    // `started_at` (the parked-at moment, not the generation's start), and
    // there is nothing streaming to attach to anyway.
    if (openChatGenerationStatus?.kind !== "running") {
      return;
    }
    // This tab's own send seeds `running` BEFORE its POST goes out, and
    // registers the socket's cleanup only after `createSSEConnection` returns
    // — with an awaited teardown delay in between. In that window the store
    // says running and no cleanup is registered yet, so the connection
    // pre-check would wave us through and we would open a second socket for
    // our own turn. `isSubmittingForKey` is set before the seed and cleared
    // only when the turn ends, so it covers exactly that window.
    if (isSubmittingForKey(getStreamKey(chatId))) {
      return;
    }
    attachToServerGeneration({
      reason: "server-attach",
      chatId,
      startedAt: openChatGenerationStatus.startedAt,
    });
  }, [
    attachToServerGeneration,
    chatId,
    isSubmittingForKey,
    openChatGenerationStatus,
  ]);

  useReactToTaskResult({
    chatId,
    platform,
    messages,
    messageOrder,
    processStreamEvent,
    attachToServerGeneration,
    setSSECleanupForKey,
    setSSEAbortCallback,
    // The reaction socket streams into this chat like any other turn, so it
    // owes the same tail: nothing else in this file resets streaming state for
    // a socket it did not open itself.
    clearPendingChat,
    finishStreamFromServer,
    onGenerationRunningRefusal: handleGenerationRunningRefusal,
  });

  // Find the most recent assistant message ID, including temporary ones
  const findMostRecentAssistantMessageId = useCallback(() => {
    const { messages, messageOrder } = latestTranscriptRef.current;
    let previousMessageId: string | undefined = undefined;

    // Iterate backward through the pre-sorted messageOrder
    for (let i = messageOrder.length - 1; i >= 0; i--) {
      const messageId = messageOrder[i];
      const message = messages[messageId]; // Get message from the 'messages' record
      if (message.role === "assistant") {
        previousMessageId = messageId;
        break;
      }
    }

    // Log which message we're using as previous_message_id
    if (process.env.NODE_ENV === "development") {
      logger.log("[DEBUG_STREAMING] Using previous_message_id:", {
        previousMessageId,
        from: messageOrder.length,
        totalMessages: Object.keys(messages).length,
      });
    }

    return previousMessageId;
  }, []);

  // Send a message
  const sendMessage = useCallback(
    async (
      content: string,
      inputFileIds?: string[],
      modelId?: string,
      assistantId?: string,
      selectedFacetIds?: string[],
      actionFacet?: ActionFacetRequest,
      mentionedAssistants?: AssistantMention[],
      delegationRunMode?: DelegationRunMode,
      mcpWriteToolsEnabled?: boolean,
      disabledMcpServerIds?: string[],
      disabledMcpTools?: string[],
      prepare?: SendMessagePreparation,
      hostMade?: SendHostMadeParts,
    ): Promise<string | undefined> => {
      stopReadAloud();
      if (chatId && useCompactionStore.getState().pending[chatId]) {
        prepare?.onAbandoned?.();
        return undefined;
      }
      // Prevent duplicate submissions; and a Stop the server has not heard
      // yet would end this turn too.
      if (isSubmittingForKey(streamKey) || stops.pending.get().has(streamKey)) {
        logger.warn(
          `[DEBUG_STREAMING] Preventing duplicate message submission for streamKey: ${streamKey}`,
        );
        prepare?.onAbandoned?.();
        return undefined;
      }
      logger.log(
        `[DEBUG_STREAMING] sendMessage called. Content: "${content}", Files: ${inputFileIds?.length ?? 0}, Model: ${modelId ?? "default"}, Assistant: ${assistantId ?? "none"}`,
      );
      // Read before the optimistic messages below: once they have rendered,
      // the new reply's placeholder is the most recent assistant message.
      const previousMessageId = findMostRecentAssistantMessageId();
      const composeStore = useComposeSessionStore.getState();
      const composeSessionId = composeStore.resolveSessionId(
        composeSessionKey(chatId),
      );
      const draftFiles = composeStore.getDraft(composeSessionId).attachedFiles;
      const uploadFiles = useFileUploadStore.getState().uploadedFiles;
      const fileById = (id: string) =>
        uploadFiles.find((file) => file.id === id) ??
        draftFiles.find((file) => file.id === id);
      // A send that gave up put its text back in this composer. Sent again
      // unchanged, it keeps its id: had the server saved it after all, the
      // repeat replays that message instead of saving a second.
      const sendSettings = JSON.stringify([
        modelId,
        assistantId,
        selectedFacetIds,
        actionFacet,
      ]);
      const unsent = unsentSendsRef.current[composeSessionId];
      delete unsentSendsRef.current[composeSessionId];
      // Joined to other text in the composer (typed while it waited, or a
      // queued follow-up put back with it), it still goes as itself, with its
      // id, and the rest stays in the composer to be sent next. Sent as one
      // new message, it would be saved a second time.
      const besideReturned =
        unsent?.settings === sendSettings &&
        unsent.fileIds.every((id) => inputFileIds?.includes(id))
          ? textBesideReturned(content, unsent.text)
          : null;
      if (unsent && besideReturned !== null) {
        composeStore.saveRefusedDraft(composeSessionId, {
          message: besideReturned,
          attachedFiles: (inputFileIds ?? [])
            .filter((id) => !unsent.fileIds.includes(id))
            .map(fileById)
            .filter((file) => file !== undefined),
          mentionedAssistants: mentionedAssistants ?? [],
        });
        content = unsent.text;
        inputFileIds = unsent.fileIds.length > 0 ? unsent.fileIds : undefined;
        mentionedAssistants = unsent.mentions;
      }
      const submittedFiles = (inputFileIds ?? []).map(fileById);
      // Only what the person chose: what a host made itself (an email thread
      // uploaded again, a fresh time stamp) differs on every send.
      const sendFingerprint = JSON.stringify([
        content,
        (inputFileIds ?? []).filter((id) => !hostMade?.fileIds?.includes(id)),
        mentionedAssistants,
        modelId,
        assistantId,
        selectedFacetIds,
        hostMade?.actionFacet ? null : actionFacet,
        hostMade?.choiceKey ?? null,
      ]);
      const reusesClientMessageId = unsent?.fingerprint === sendFingerprint;
      const clientMessageId = reusesClientMessageId
        ? unsent.clientMessageId
        : newClientMessageId();
      const unsentAgain: UnsentSend = {
        fingerprint: sendFingerprint,
        text: content,
        fileIds: inputFileIds ?? [],
        mentions: mentionedAssistants,
        settings: sendSettings,
        clientMessageId,
      };
      // The view the send was made from: a late resend leads nowhere else.
      const sentFromView = liveViewRef.current;

      // Create optimistic user message immediately on submit so UI updates
      // first. The tracked mentions ride along so the highlight shows before
      // the server echoes the resolved pairs in user_message_saved.
      const userMessage = createOptimisticUserMessage(
        content,
        inputFileIds,
        mentionedAssistants,
      );
      logger.log(
        "[DEBUG_STREAMING] sendMessage: Adding optimistic user message to store:",
        userMessage,
      );
      addUserMessage(userMessage, streamKey);

      // ---> If using silentChatId, set the target navigation ID immediately <---
      if (silentChatId) {
        logger.log(
          `[DEBUG_REDIRECT] sendMessage: Pre-setting newlyCreatedChatId to silentChatId: ${silentChatId}`,
        );
        setNewlyCreatedChatId(silentChatId);
        // CRITICAL: Also set the store value for navigation logic in ChatProvider
        logger.log(
          `[DEBUG_REDIRECT] sendMessage: Also setting store newlyCreatedChatIdInStore to: ${silentChatId}`,
        );
        setNewlyCreatedChatIdInStore(silentChatId);
        // CRITICAL: Set awaiting flag to prevent premature navigation before streaming starts
        logger.log(
          `[DEBUG_REDIRECT] sendMessage: Setting isAwaitingFirstStreamChunkForNewChat to true to delay navigation`,
        );
        setAwaitingFirstStreamChunkForNewChat(true);
      }
      // Ensure it's null otherwise before starting
      else {
        logger.log(
          `[DEBUG_REDIRECT] sendMessage: Setting newlyCreatedChatId to null (no silentChatId). Current newlyCreatedChatId: ${newlyCreatedChatId}`,
        );
        setNewlyCreatedChatId(null);
        // Also clear the store value
        setNewlyCreatedChatIdInStore(null);
      }

      setSubmittingForKey(streamKey, true);
      logger.log(
        "[DEBUG_STREAMING] sendMessage: isSubmittingRef.current set to true.",
      );

      let effectiveActionFacet = actionFacet;
      if (prepare) {
        const controller = new AbortController();
        preparationAbortByKeyRef.current[streamKey] = controller;
        resetStreaming(streamKey);
        useMessagingStore.getState().setStreaming(
          {
            isStreaming: false,
            currentMessageId: `temp-assistant-${Date.now()}`,
            content: [],
            createdAt: new Date().toISOString(),
            isFinalizing: false,
            pendingLabel: prepare.label ?? null,
          },
          streamKey,
        );
        let prepared: Awaited<ReturnType<SendMessagePreparation["run"]>> = null;
        try {
          prepared = await prepare.run(controller.signal);
        } catch (error) {
          logger.warn(
            "[DEBUG_STREAMING] sendMessage: preparation failed; dropping the send.",
            error,
          );
        } finally {
          if (preparationAbortByKeyRef.current[streamKey] === controller) {
            delete preparationAbortByKeyRef.current[streamKey];
          }
        }
        if (!prepared || controller.signal.aborted) {
          // Nothing reached the server, so no refetch can restore these rows.
          removeUserMessages([userMessage.id], streamKey);
          endWaitTurn(streamKey);
          resetStreaming(streamKey);
          if (silentChatId) {
            setAwaitingFirstStreamChunkForNewChat(false);
            setNewlyCreatedChatId(null);
            setNewlyCreatedChatIdInStore(null);
          }
          setSubmittingForKey(streamKey, false);
          prepare.onAbandoned?.();
          return undefined;
        }
        effectiveActionFacet = prepared.actionFacet;
      }

      // A brand-new chat gets its seed on chat_created, once it has an id.
      const restoreGenerationStatus = seedGenerationStatus(streamKey);

      try {
        // Reset any previous streaming state FIRST
        logger.log(
          "[DEBUG_STREAMING] sendMessage: Resetting streaming state before SSE connection.",
        );
        resetStreaming(streamKey);

        // Create optimistic assistant placeholder immediately
        // This provides instant UI feedback while the POST request is being processed
        const optimisticAssistantId = `temp-assistant-${Date.now()}`;
        const now = new Date().toISOString();
        logger.log(
          `[DEBUG_STREAMING] sendMessage: Creating optimistic assistant placeholder immediately with ID: ${optimisticAssistantId}`,
        );
        const { setStreaming } = useMessagingStore.getState();
        setStreaming(
          {
            isStreaming: false, // Not streaming yet - just a "thinking" placeholder
            currentMessageId: optimisticAssistantId,
            content: [],
            createdAt: now,
            isFinalizing: false,
          },
          streamKey,
        );

        // Clean up any existing SSE connection
        const existingCleanup = getSSECleanupForKey(streamKey);
        if (existingCleanup) {
          logger.log(
            "[DEBUG_STREAMING] sendMessage: Closing previous SSE connection before creating a new one.",
          );
          existingCleanup();
          setSSECleanupForKey(streamKey, null);

          // Add a small delay to ensure proper cleanup
          await new Promise((resolve) => setTimeout(resolve, 50));
        }

        logger.log(
          `[DEBUG_STREAMING] sendMessage: Determined previousMessageId: ${previousMessageId}`,
        );

        // Use the new utility to construct the request body
        const effectiveChatIdForRequest = chatId ?? silentChatId ?? undefined;
        // A silent chat (created for an upload before the first send) already
        // has a row, and the seed is ignored once existing_chat_id is set —
        // so the settings are written onto that row instead, in one call.
        const seedsDisabledServers =
          disabledMcpServerIds !== undefined && disabledMcpServerIds.length > 0;
        const seedsDisabledTools =
          disabledMcpTools !== undefined && disabledMcpTools.length > 0;
        if (
          !chatId &&
          silentChatId &&
          (mcpWriteToolsEnabled !== undefined ||
            seedsDisabledServers ||
            seedsDisabledTools)
        ) {
          await updateChatForSeed({
            pathParams: { chatId: silentChatId },
            body: {
              ...(mcpWriteToolsEnabled !== undefined
                ? { mcp_write_tools_enabled: mcpWriteToolsEnabled }
                : {}),
              ...(seedsDisabledServers
                ? { disabled_mcp_server_ids: disabledMcpServerIds }
                : {}),
              ...(seedsDisabledTools
                ? { disabled_mcp_tools: disabledMcpTools }
                : {}),
            },
          });
        }
        const requestBody = constructSubmitStreamRequestBody(
          content,
          inputFileIds,
          previousMessageId,
          effectiveChatIdForRequest,
          modelId,
          assistantId,
          selectedFacetIds,
          effectiveActionFacet,
          mentionedAssistants
            ?.filter((mention) => !mention.kind)
            .map((mention) => mention.id),
          delegationRunMode,
          effectiveChatIdForRequest ? undefined : mcpWriteToolsEnabled,
          effectiveChatIdForRequest ? undefined : disabledMcpServerIds,
          effectiveChatIdForRequest ? undefined : disabledMcpTools,
        );

        if (
          mentionedAssistants?.some((mention) => mention.kind === "discovery")
        )
          requestBody.allow_assistant_discovery = true;
        // A new chat takes the efforts picked before it existed (a silent
        // chat's row gets them from the same field); an existing chat's are
        // already in its row.
        if (!chatId) {
          const { efforts } = useReasoningEffortDraftStore.getState();
          if (Object.keys(efforts).length > 0) {
            requestBody.reasoning_efforts = efforts;
          }
        }
        const speech = useSpeechPlayback.getState();
        requestBody.conversational_audio_back =
          speech.conversational && speech.enabled;
        // Only a turn spoken in audio mode has a language of its own.
        const spokenLanguage = speech.conversational
          ? takeSpokenTurnLanguage()
          : undefined;
        if (spokenLanguage) requestBody.spoken_language = spokenLanguage;
        requestBody.client_message_id = clientMessageId;
        const interruptedReplyHeard = takeInterruptedReply(previousMessageId);
        if (interruptedReplyHeard)
          requestBody.interrupted_reply_heard = interruptedReplyHeard;
        beginSpeechResponse(streamKey);
        if (useSpeechPlayback.getState().spokenTurn === streamKey)
          beginWaitTurn(streamKey, { language: voiceTurnLanguage() });
        logger.log("[DEBUG_STREAMING] sendMessage: Sending requestBody:", {
          requestBody,
          effectiveChatIdForRequest,
        });

        // Only log in development
        if (process.env.NODE_ENV === "development") {
          logger.log(
            `[DEBUG_STREAMING] Creating SSE connection${
              chatId
                ? " (existing chat)"
                : silentChatId
                  ? " (using silent chat)"
                  : " (new chat)"
            }${silentChatId ? ` with silentChatId: ${silentChatId}` : ""}`,
          );
        }

        // Create a direct SSE connection for streaming

        const sseUrl = `/api/v1beta/me/messages/submitstream`;

        // The SSE client will handle the POST request format
        logger.log(
          `[DEBUG_STREAMING] sendMessage: Calling createSSEConnection. Current stream-keyed cleanup is ${getSSECleanupForKey(streamKey) ? "set" : "null"}.`,
        );

        const connectionStreamKeyRef: {
          current: string;
          stillOnSendView?: () => boolean;
        } = { current: streamKey };
        // Anything past the opening events means the answer started on this
        // connection; from then on resuming it, not sending again, recovers.
        let answerStartedHere = false;
        let stopPressed = false;
        let resending = false;
        let heardAnything = false;
        const putTextBack = (key: string) => {
          unsentSendsRef.current[composeSessionId] = unsentAgain;
          useComposeSessionStore.getState().saveRefusedDraft(composeSessionId, {
            message: content,
            attachedFiles: submittedFiles.filter((file) => file !== undefined),
            mentionedAssistants: mentionedAssistants ?? [],
          });
          removeUserMessages([userMessage.id], key);
        };
        // A Stop once something was heard, or while it waits to go again,
        // means nothing more goes out: the server takes a resend of a stopped
        // send for a new try and would start the stopped answer again. Once
        // something arrived, the Stop otherwise takes the usual way.
        const stopThisSend = () => {
          if (!heardAnything && !resending) return;
          stopPressed = true;
          if (heardAnything) return;
          // Stop while it waits to go again: the text goes back to its
          // composer with its id. The server still hears the stop, in case
          // an earlier try reached it.
          const activeKey = connectionStreamKeyRef.current;
          if (
            userMessage.id in
            useMessagingStore.getState().getUserMessages(activeKey)
          ) {
            putTextBack(activeKey);
            restoreGenerationStatus?.();
            if (silentChatId) {
              setAwaitingFirstStreamChunkForNewChat(false);
              setNewlyCreatedChatId(null);
              setNewlyCreatedChatIdInStore(null);
            }
          }
          getSSECleanupForKey(activeKey)?.();
          setSSECleanupForKey(activeKey, null);
          setSSEAbortCallback(null, activeKey);
          endWaitTurn(activeKey);
          resetStreaming(activeKey);
          setSubmittingForKey(activeKey, false);
        };
        // Kept under the key the send streams under, which a new chat's
        // first event changes; never removes a later send's stop.
        let stopUnderKey: string | null = null;
        const keepStopUnder = (key: string | null) => {
          const stopsByKey = stopResendByKeyRef.current;
          if (
            stopUnderKey !== null &&
            stopsByKey.get(stopUnderKey) === stopThisSend
          )
            stopsByKey.delete(stopUnderKey);
          stopUnderKey = key;
          if (key !== null) stopsByKey.set(key, stopThisSend);
        };
        keepStopUnder(streamKey);

        // Store the abort function in both the ref AND the global store
        // This allows external code (like createNewChat) to abort the connection
        const cleanup = createSSEConnection(sseUrl, {
          idleTimeoutMs: CHAT_STREAM_IDLE_TIMEOUT_MS,
          // Until the answer starts, a send that got no answer goes again as
          // it was: the server saves a message once per client id and replays
          // the first stream. Once the answer streams, resuming it takes over.
          resend: {
            mayResend: () => !answerStartedHere && !stopPressed,
            onResending: (active) => {
              resending = active;
              if (!active) {
                keepStopUnder(null);
                return;
              }
              // Arriving later than the send, a new chat leads to itself only
              // while its person is still where they sent it from.
              connectionStreamKeyRef.stillOnSendView = () =>
                liveViewRef.current === sentFromView;
            },
            onWaitingForNetwork: (waiting) =>
              useMessagingStore
                .getState()
                .setStreaming(
                  { waitingForNetwork: waiting },
                  connectionStreamKeyRef.current,
                ),
          },
          onMessage: (sseEvent) => {
            heardAnything = true;
            if (!answerStartedHere)
              answerStartedHere = !isOpeningEvent(sseEvent);
            processStreamEvent(sseEvent, connectionStreamKeyRef);
            if (
              stopUnderKey !== null &&
              stopUnderKey !== connectionStreamKeyRef.current
            )
              keepStopUnder(connectionStreamKeyRef.current);
          },
          onError: (errorEvent) => {
            keepStopUnder(null);
            const connectionError = getSSEConnectionError(
              errorEvent,
              "SSE connection error",
            );
            if (
              assistantId &&
              !previousMessageId &&
              !effectiveChatIdForRequest &&
              connectionError instanceof FrontendRequestError &&
              connectionError.response?.status === 404
            ) {
              void queryClient.invalidateQueries({
                queryKey: getAssistantQuery({ pathParams: { assistantId } })
                  .queryKey,
                exact: true,
              });
            }
            logger.error(
              "[DEBUG_STREAMING] SSE connection error in useChatMessaging:",
              connectionError,
            );
            const activeStreamKey = connectionStreamKeyRef.current;
            const currentlyStreaming = useMessagingStore
              .getState()
              .getStreaming(activeStreamKey).isStreaming;

            if (currentlyStreaming) {
              setSSECleanupForKey(activeStreamKey, null);
              setSSEAbortCallback(null, activeStreamKey);
              const resumed = attemptResumeStream({
                reason: "submitstream-onError",
                streamKeyHint: activeStreamKey,
                // A dropped connection is a new outage, not another failed resume.
                newOutage: isNetworkFailure(connectionError),
              });
              if (resumed) {
                logger.warn(
                  "[DEBUG_STREAMING] SSE onError: attempted resumestream instead of resetting active stream.",
                );
                return;
              }
            } else if (interruptedReplyHeard && previousMessageId) {
              // Refused or lost before the server kept the message: a draft
              // sent again still answers that reply.
              putBackInterruptedReply(previousMessageId, interruptedReplyHeard);
            }

            // A 409 `generation_running` arrives BEFORE any streaming starts,
            // so the resume branch above is skipped and the refusal would fall
            // straight through to a red error. It is not an error: another
            // turn — usually a delivery's reaction — holds this chat's lease.
            // Attach to it and queue the draft instead.
            //
            // Only the composer path is wired. The edit, regenerate and
            // facet streams have structurally identical `onError`s, but they
            // carry no composer draft to hand off, so attaching there would
            // swallow the error and leave the user's edit silently undone.
            const refusal = readConflictRefusal(connectionError);
            // The resends ran out, or found the session over, and the server
            // never confirmed the save: the text goes back to its composer,
            // keeping its id, so signing in again does not cost it.
            const neverConfirmed =
              (isNetworkFailure(connectionError) ||
                isGatewayAnswer(connectionError) ||
                connectionError instanceof SignedOutError) &&
              userMessage.id in
                useMessagingStore.getState().getUserMessages(activeStreamKey);
            if (neverConfirmed) {
              unsentSendsRef.current[composeSessionId] = unsentAgain;
            }
            if (isBudgetLimitRefusal(refusal) || neverConfirmed) {
              restoreGenerationStatus?.();
              setSSECleanupForKey(activeStreamKey, null);
              setSSEAbortCallback(null, activeStreamKey);
              useComposeSessionStore
                .getState()
                .saveRefusedDraft(composeSessionId, {
                  message: content,
                  attachedFiles: submittedFiles.filter(
                    (file) => file !== undefined,
                  ),
                  mentionedAssistants: mentionedAssistants ?? [],
                });
              removeUserMessages([userMessage.id], activeStreamKey);
              if (silentChatId) {
                setAwaitingFirstStreamChunkForNewChat(false);
                setNewlyCreatedChatId(null);
                setNewlyCreatedChatIdInStore(null);
              }
            }
            if (
              refusal?.status === 409 &&
              refusal.code === "generation_running" &&
              effectiveChatIdForRequest !== undefined &&
              // An attachment we can no longer name would be dropped from the
              // queued draft. Better a visible error the user can retry than
              // a silently shortened message.
              submittedFiles.every((file) => file !== undefined)
            ) {
              const handed = handleGenerationRunningRefusal(
                effectiveChatIdForRequest,
                {
                  streamKeyForDraft: activeStreamKey,
                  optimisticMessageId: userMessage.id,
                  draft: {
                    message: content,
                    attachedFiles: submittedFiles.filter(
                      (file) => file !== undefined,
                    ),
                    mentionedAssistants: mentionedAssistants ?? [],
                    ...(delegationRunMode ? { delegationRunMode } : {}),
                  },
                },
              );
              if (handed) {
                logger.warn(
                  "[DEBUG_STREAMING] SSE onError: the chat's lease is held elsewhere; attached to that turn and queued the draft.",
                );
                return;
              }
            }

            // Use setError from store
            setError(connectionError);

            // Reset streaming state
            logger.log(
              "[DEBUG_STREAMING] SSE onError: Resetting streaming state.",
            );
            endWaitTurn(activeStreamKey);
            resetStreaming(activeStreamKey);
            clearPendingChat(activeStreamKey);

            // Use the new utility for refetch and clear
            logger.log(
              "[DEBUG_STREAMING] SSE onError: Calling handleRefetchAndClear.",
            );
            void handleRefetchAndClear({ logContext: "SSE error" });

            setSubmittingForKey(activeStreamKey, false); // Reset submission flag on error
            logger.log(
              "[DEBUG_STREAMING] SSE onError: isSubmittingRef.current set to false.",
            );
          },
          onOpen: () => {
            // No action needed
            logger.log(
              "[DEBUG_STREAMING] SSE connection opened via onOpen callback in useChatMessaging.",
            );
          },
          onClose: () => {
            keepStopUnder(null);
            const activeStreamKey = connectionStreamKeyRef.current;
            const currentlyStreaming = isStreamCurrentlyActive(activeStreamKey);
            const recentlyCompletedAt =
              recentlyCompletedByKeyRef.current[activeStreamKey] ?? 0;
            const isCloseLikelyPostCompletion =
              Date.now() - recentlyCompletedAt < COMPLETION_CLOSE_DEDUP_MS;
            logger.log(
              "[DEBUG_STREAMING] SSE connection closed via onClose callback in useChatMessaging.",
              {
                isSubmitting: isSubmittingForKey(activeStreamKey),
                isStreaming: currentlyStreaming,
                isCloseLikelyPostCompletion,
              },
            );
            setSubmittingForKey(activeStreamKey, false);
            logger.log(
              "[DEBUG_STREAMING] SSE onClose: isSubmittingRef.current set to false.",
            );

            if (!currentlyStreaming) {
              if (isCloseLikelyPostCompletion) {
                logger.log(
                  "[DEBUG_STREAMING] SSE onClose: Skipping duplicate refetch because completion was handled recently.",
                );
                return;
              }
              logger.log(
                "[DEBUG_STREAMING] SSE onClose: Not streaming, calling handleRefetchAndClear.",
              );
              clearPendingChat(activeStreamKey);
              // Ended before an answer started, as a repeat of a message the
              // server already answered does: the stand-in no answer will
              // replace goes once the chat, with that answer, is read again.
              const standIn = useMessagingStore
                .getState()
                .getStreaming(activeStreamKey).currentMessageId;
              const dropStandIn = () => {
                const now = useMessagingStore
                  .getState()
                  .getStreaming(activeStreamKey);
                if (
                  standIn?.startsWith("temp-assistant-") &&
                  now.currentMessageId === standIn &&
                  !now.isStreaming
                ) {
                  resetStreaming(activeStreamKey);
                }
              };
              handleRefetchAndClear({ logContext: "SSE closed normally" }).then(
                dropStandIn,
                (error: unknown) => {
                  logger.warn("Refetch after a normal close failed", error);
                  dropStandIn();
                },
              );
            } else if (currentlyStreaming) {
              setSSECleanupForKey(activeStreamKey, null);
              setSSEAbortCallback(null, activeStreamKey);
              const resumed = attemptResumeStream({
                reason: "submitstream-onClose-unexpected",
                streamKeyHint: activeStreamKey,
              });
              if (resumed) {
                logger.warn(
                  "[DEBUG_STREAMING] SSE onClose: attempted resumestream for unexpected close.",
                );
                return;
              }
              logger.warn(
                "[DEBUG_STREAMING] SSE connection closed unexpectedly while streaming was still active.",
              );
              // Use setError from store
              setError(
                markClosedStream(
                  new Error("SSE connection closed unexpectedly"),
                ),
              );

              // Reset streaming state
              logger.log(
                "[DEBUG_STREAMING] SSE onClose (unexpected): Resetting streaming state.",
              );
              endWaitTurn(activeStreamKey);
              resetStreaming(activeStreamKey);
              clearPendingChat(activeStreamKey);

              // Use the new utility for refetch and clear
              logger.log(
                "[DEBUG_STREAMING] SSE onClose (unexpected): Calling handleRefetchAndClear.",
              );
              void handleRefetchAndClear({
                logContext: "SSE closed unexpectedly",
              });
            }
          },
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            [X_ERATO_PLATFORM_HEADER]: platform,
            ...getClientToolHeaders(),
            ...getAuthHeaders(),
            // The same message again, after a send that gave up or was
            // stopped while it waited: the server treats it as a resend.
            ...(reusesClientMessageId ? { [RESEND_HEADER]: "1" } : {}),
          },
          body: JSON.stringify(requestBody),
        });

        // Store the abort callback in the global store so it can be called from anywhere
        // This allows createNewChat to abort streaming without needing direct access to the ref
        setSSECleanupForKey(streamKey, cleanup);
        setSSEAbortCallback(cleanup, streamKey);

        logger.log(
          `[DEBUG_STREAMING] sendMessage: Assigned new cleanup to sseCleanupRef.current.`,
        );

        // Return original value (streaming content or undefined)
        return Promise.resolve(undefined);
      } catch (error) {
        logger.error(
          "[DEBUG_STREAMING] Error in sendMessage try-catch block:",
          error,
        );
        setError(
          error instanceof Error ? error : new Error("Failed to send message"),
        );

        // Reset streaming state
        logger.log(
          "[DEBUG_STREAMING] sendMessage catch: Resetting streaming state.",
        );
        endWaitTurn(streamKey);
        resetStreaming(streamKey);

        // Use the new utility for refetch and clear
        logger.log(
          "[DEBUG_STREAMING] sendMessage catch: Calling handleRefetchAndClear.",
        );
        void handleRefetchAndClear({ logContext: "Send message error" });

        setSubmittingForKey(streamKey, false); // Reset submission flag on error
        logger.log(
          "[DEBUG_STREAMING] sendMessage catch: isSubmittingRef.current set to false.",
        );
        // Return undefined for non-successful paths
        return undefined;
      }
    },

    [
      silentChatId,
      addUserMessage,
      removeUserMessages,
      resetStreaming,
      findMostRecentAssistantMessageId,
      chatId,
      platform,
      processStreamEvent,
      setError,
      handleRefetchAndClear,
      setNewlyCreatedChatIdInStore,
      setAwaitingFirstStreamChunkForNewChat,
      setSSEAbortCallback,
      isStreamCurrentlyActive,
      streamKey,
      getSSECleanupForKey,
      setSSECleanupForKey,
      isSubmittingForKey,
      setSubmittingForKey,
      updateChatForSeed,
      queryClient,
    ],
  );

  // Hiding keeps the API snapshot intact so a failed request is restored by the
  // refetch, but `buildRenderableMessages` applies hidden ids to API messages
  // only, so locally-held user messages have to be removed outright.
  const dropSupersededMessages = useCallback(
    (supersededMessageIds: string[], targetStreamKey: string) => {
      hideMessageIds(supersededMessageIds, targetStreamKey);
      removeUserMessages(supersededMessageIds, targetStreamKey);
    },
    [hideMessageIds, removeUserMessages],
  );

  // Edit an existing message (rerun with modified user content and optional files)
  const editMessage = useCallback(
    async (
      messageId: string,
      newContent: string,
      replaceInputFileIds?: string[],
      selectedFacetIds?: string[],
      actionFacet?: ActionFacetRequest,
      onAdmitted?: () => void,
    ): Promise<void> => {
      stopReadAloud();
      if (isSubmittingForKey(streamKey) || stops.pending.get().has(streamKey)) {
        logger.warn("[DEBUG_STREAMING] Preventing duplicate edit submission");
        return;
      }

      // Clear any previous streaming state and close existing SSE connection
      resetStreaming(streamKey);
      const existingCleanup = getSSECleanupForKey(streamKey);
      if (existingCleanup) {
        existingCleanup();
        setSSECleanupForKey(streamKey, null);
      }

      setSubmittingForKey(streamKey, true);
      const restoreGenerationStatus = seedGenerationStatus(streamKey);

      try {
        const requestBody = {
          message_id: messageId,
          replace_user_message: newContent,
          allow_assistant_discovery: false,
          ...(replaceInputFileIds && replaceInputFileIds.length > 0
            ? { replace_input_files_ids: replaceInputFileIds }
            : {}),
          ...(selectedFacetIds ? { selected_facet_ids: selectedFacetIds } : {}),
          ...(actionFacet ? { action_facet: actionFacet } : {}),
        } as const;

        const sseUrl = `/api/v1beta/me/messages/editstream`;
        const connectionStreamKeyRef = { current: streamKey };
        const cleanup = createSSEConnection(sseUrl, {
          idleTimeoutMs: CHAT_STREAM_IDLE_TIMEOUT_MS,
          onMessage: (sseEvent) =>
            processStreamEvent(sseEvent, connectionStreamKeyRef),
          onError: (errorEvent) => {
            const connectionError = getSSEConnectionError(
              errorEvent,
              "SSE connection error (edit)",
            );
            logger.error(
              "[DEBUG_STREAMING] SSE error in editMessage:",
              connectionError,
            );
            const activeStreamKey = connectionStreamKeyRef.current;
            // Mid-stream drop/expiry: reconnect via resumestream (replays from
            // the backend's event history and re-runs connect-time auth
            // recovery), matching submitstream.
            if (
              useMessagingStore.getState().getStreaming(activeStreamKey)
                .isStreaming
            ) {
              setSSECleanupForKey(activeStreamKey, null);
              setSSEAbortCallback(null, activeStreamKey);
              const resumed = attemptResumeStream({
                reason: "editstream-onError",
                streamKeyHint: activeStreamKey,
                newOutage: isNetworkFailure(connectionError),
              });
              if (resumed) {
                return;
              }
            }
            if (isBudgetLimitRefusal(readConflictRefusal(connectionError))) {
              restoreGenerationStatus?.();
              setSSECleanupForKey(activeStreamKey, null);
              setSSEAbortCallback(null, activeStreamKey);
            }
            setError(connectionError);
            endWaitTurn(activeStreamKey);
            resetStreaming(activeStreamKey);
            void handleRefetchAndClear({ logContext: "SSE error (edit)" });
            setSubmittingForKey(activeStreamKey, false);
          },
          onOpen: () => {
            const supersededMessageIds = collectSupersededMessageIds(
              useMessagingStore.getState().getRenderableMessages(streamKey),
              messageId,
            );
            onAdmitted?.();
            dropSupersededMessages(supersededMessageIds, streamKey);
            addUserMessage(
              createOptimisticUserMessage(newContent, replaceInputFileIds),
              streamKey,
            );
          },
          onClose: () => {
            const activeStreamKey = connectionStreamKeyRef.current;
            const currentlyStreaming = isStreamCurrentlyActive(activeStreamKey);
            setSubmittingForKey(activeStreamKey, false);
            if (!currentlyStreaming) {
              void handleRefetchAndClear({
                logContext: "Edit SSE closed normally",
              });
            } else {
              setSSECleanupForKey(activeStreamKey, null);
              setSSEAbortCallback(null, activeStreamKey);
              const resumed = attemptResumeStream({
                reason: "editstream-onClose-unexpected",
                streamKeyHint: activeStreamKey,
              });
              if (resumed) {
                return;
              }
              logger.warn(
                "[DEBUG_STREAMING] Edit SSE connection closed unexpectedly while streaming was still active.",
              );
              setError(
                markClosedStream(
                  new Error("SSE connection closed unexpectedly (edit)"),
                ),
              );
              endWaitTurn(activeStreamKey);
              resetStreaming(activeStreamKey);
              void handleRefetchAndClear({
                logContext: "Edit SSE closed unexpectedly",
              });
            }
          },
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            [X_ERATO_PLATFORM_HEADER]: platform,
            ...getClientToolHeaders(),
            ...getAuthHeaders(),
          },
          body: JSON.stringify(requestBody),
        });

        // Store the abort callback in the global store
        setSSECleanupForKey(streamKey, cleanup);
        setSSEAbortCallback(cleanup, streamKey);
      } catch (err) {
        logger.error("[DEBUG_STREAMING] editMessage error:", err);
        setError(
          err instanceof Error ? err : new Error("Failed to edit message"),
        );
        endWaitTurn(streamKey);
        resetStreaming(streamKey);

        void handleRefetchAndClear({ logContext: "Edit message error" });
        setSubmittingForKey(streamKey, false);
      }
    },
    [
      handleRefetchAndClear,
      platform,
      processStreamEvent,
      resetStreaming,
      setError,
      setSSEAbortCallback,
      isStreamCurrentlyActive,
      streamKey,
      getSSECleanupForKey,
      setSSECleanupForKey,
      addUserMessage,
      dropSupersededMessages,
    ],
  );

  // Regenerate an assistant response for an existing message
  const regenerateMessage = useCallback(
    async (
      currentMessageId: string,
      selectedFacetIds?: string[],
      actionFacet?: ActionFacetRequest,
    ): Promise<void> => {
      stopReadAloud();
      if (isSubmittingForKey(streamKey) || stops.pending.get().has(streamKey)) {
        logger.warn(
          "[DEBUG_STREAMING] Preventing duplicate regenerate submission",
        );
        return;
      }

      // Clear any previous streaming state and close existing SSE connection
      resetStreaming(streamKey);
      const existingCleanup = getSSECleanupForKey(streamKey);
      if (existingCleanup) {
        existingCleanup();
        setSSECleanupForKey(streamKey, null);
      }

      dropSupersededMessages(
        collectSupersededMessageIds(
          useMessagingStore.getState().getRenderableMessages(streamKey),
          currentMessageId,
        ),
        streamKey,
      );

      setSubmittingForKey(streamKey, true);
      const restoreGenerationStatus = seedGenerationStatus(streamKey);

      try {
        const requestBody = {
          current_message_id: currentMessageId,
          ...(selectedFacetIds ? { selected_facet_ids: selectedFacetIds } : {}),
          ...(actionFacet ? { action_facet: actionFacet } : {}),
        };

        const sseUrl = `/api/v1beta/me/messages/regeneratestream`;
        const connectionStreamKeyRef = { current: streamKey };
        const cleanup = createSSEConnection(sseUrl, {
          idleTimeoutMs: CHAT_STREAM_IDLE_TIMEOUT_MS,
          onMessage: (sseEvent) =>
            processStreamEvent(sseEvent, connectionStreamKeyRef),
          onError: (errorEvent) => {
            const connectionError = getSSEConnectionError(
              errorEvent,
              "SSE connection error (regenerate)",
            );
            logger.error(
              "[DEBUG_STREAMING] SSE error in regenerateMessage:",
              connectionError,
            );
            const activeStreamKey = connectionStreamKeyRef.current;
            // Mid-stream drop/expiry: reconnect via resumestream (replays from
            // the backend's event history and re-runs connect-time auth
            // recovery), matching submitstream.
            if (
              useMessagingStore.getState().getStreaming(activeStreamKey)
                .isStreaming
            ) {
              setSSECleanupForKey(activeStreamKey, null);
              setSSEAbortCallback(null, activeStreamKey);
              const resumed = attemptResumeStream({
                reason: "regeneratestream-onError",
                streamKeyHint: activeStreamKey,
                newOutage: isNetworkFailure(connectionError),
              });
              if (resumed) {
                return;
              }
            }
            if (isBudgetLimitRefusal(readConflictRefusal(connectionError))) {
              restoreGenerationStatus?.();
              setSSECleanupForKey(activeStreamKey, null);
              setSSEAbortCallback(null, activeStreamKey);
            }
            setError(connectionError);
            endWaitTurn(activeStreamKey);
            resetStreaming(activeStreamKey);
            void handleRefetchAndClear({
              logContext: "SSE error (regenerate)",
            });
            setSubmittingForKey(activeStreamKey, false);
          },
          onOpen: () => {
            // no-op
          },
          onClose: () => {
            const activeStreamKey = connectionStreamKeyRef.current;
            const currentlyStreaming = isStreamCurrentlyActive(activeStreamKey);
            setSubmittingForKey(activeStreamKey, false);
            if (!currentlyStreaming) {
              void handleRefetchAndClear({
                logContext: "Regenerate SSE closed normally",
              });
            } else {
              setSSECleanupForKey(activeStreamKey, null);
              setSSEAbortCallback(null, activeStreamKey);
              const resumed = attemptResumeStream({
                reason: "regeneratestream-onClose-unexpected",
                streamKeyHint: activeStreamKey,
              });
              if (resumed) {
                return;
              }
              logger.warn(
                "[DEBUG_STREAMING] Regenerate SSE connection closed unexpectedly while streaming was still active.",
              );
              setError(
                markClosedStream(
                  new Error("SSE connection closed unexpectedly (regenerate)"),
                ),
              );
              endWaitTurn(activeStreamKey);
              resetStreaming(activeStreamKey);
              void handleRefetchAndClear({
                logContext: "Regenerate SSE closed unexpectedly",
              });
            }
          },
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            [X_ERATO_PLATFORM_HEADER]: platform,
            ...getClientToolHeaders(),
            ...getAuthHeaders(),
          },
          body: JSON.stringify(requestBody),
        });

        // Store the abort callback in the global store
        setSSECleanupForKey(streamKey, cleanup);
        setSSEAbortCallback(cleanup, streamKey);
      } catch (err) {
        logger.error("[DEBUG_STREAMING] regenerateMessage error:", err);
        setError(
          err instanceof Error
            ? err
            : new Error("Failed to regenerate message"),
        );
        endWaitTurn(streamKey);
        resetStreaming(streamKey);

        void handleRefetchAndClear({ logContext: "Regenerate message error" });
        setSubmittingForKey(streamKey, false);
      }
    },
    [
      handleRefetchAndClear,
      platform,
      processStreamEvent,
      resetStreaming,
      setError,
      setSSEAbortCallback,
      isStreamCurrentlyActive,
      streamKey,
      getSSECleanupForKey,
      setSSECleanupForKey,
      dropSupersededMessages,
      clearHiddenMessageIds,
    ],
  );

  /**
   * Resume a turn that parked on an MCP tool approval.
   *
   * Unlike a fresh turn, the continuation streams into the assistant message
   * that ALREADY exists, and the server numbers its `content_index` values as
   * offsets into that message's full persisted content. So the streaming
   * buffer starts from the parked parts instead of empty, plus the two parts
   * the server appends before it contacts the model — the decision, then the
   * tool call it gates. That keeps the first delta's index aligned, shows the
   * gated call running while it runs, and makes the decision visible at once:
   * a consent card reads its own resolution off the `tool_approval` /
   * `tool_rejection` part, so it hides here and comes back by itself should
   * the server later refuse the decision and the refetch find the row parked.
   *
   * Resolves once the server ACCEPTED the decision (the stream opened), not
   * when the continuation ends — the caller releases its consent UI on that,
   * and the answer then streams in like any other turn, stop button included.
   */
  const continueToolApproval = useCallback(
    ({
      messageId,
      decision,
      toolCallId,
      toolName,
      toolInput,
      mcpServerId,
      approvalIds,
      itemDecisions,
      items,
      kind,
      nothingToDecide = false,
    }: ContinueToolApprovalInput & {
      /**
       * Resumes a stop whose waiting tasks all finished and that has nothing
       * left to decide: no decision is seeded or sent.
       */
      nothingToDecide?: boolean;
    }): Promise<void> => {
      // A park settles through the same completion refetch as any turn, and
      // that refetch resets the streaming buffer when it lands. A decision
      // taken inside that window would seed a buffer the refetch then wipes,
      // leaving the continuation to stream invisibly with the composer open.
      if (isSubmittingForKey(streamKey) || stops.pending.get().has(streamKey)) {
        return Promise.reject(
          new Error(
            "The previous turn is still settling. Try again in a moment.",
          ),
        );
      }
      const parkedMessage = useMessagingStore
        .getState()
        .getRenderableMessages(streamKey)[messageId];
      // Without the parked parts the buffer cannot be numbered like the
      // server's stream: the earlier content would vanish and the answer
      // fragment. Refusing keeps the consent card up with the reason.
      if (!parkedMessage) {
        return Promise.reject(
          new Error("The parked message is not loaded in this chat."),
        );
      }

      const existingCleanup = getSSECleanupForKey(streamKey);
      if (existingCleanup) {
        existingCleanup();
        setSSECleanupForKey(streamKey, null);
      }

      const now = new Date().toISOString();
      // In the row's order, which is the order the server settles them in.
      // Without the items only the flat fields are known, which describes
      // exactly one.
      const settled: SettledApproval[] = nothingToDecide
        ? []
        : items && items.length > 0
          ? items.map((item) => {
              const answer = itemDecisions?.find(
                (entry) => entry.approvalId === item.approval_id,
              );
              return {
                item,
                decision: answer?.decision ?? decision,
                ...(answer?.changeRequest
                  ? { changeRequest: answer.changeRequest }
                  : {}),
                ...(answer?.voiceReceipt !== undefined
                  ? { byVoice: true }
                  : {}),
              };
            })
          : [
              {
                item: {
                  approval_id: toolCallId,
                  tool_call_id: toolCallId,
                  tool_name: toolName,
                  input: toolInput ?? null,
                },
                decision,
              },
            ];
      const seededParts = seedDecisionParts(settled, kind, now);
      const seededContent: ContentPart[] = [
        ...parkedMessage.content,
        ...seededParts,
      ];
      const requestedAt = parkedMessage.content.find(
        (part): part is ContentPart & { requested_at: string } =>
          part.content_type === "tool_approval_request" &&
          part.tool_call_id === toolCallId,
      )?.requested_at;

      useMessagingStore.getState().setStreaming(
        {
          isStreaming: true,
          isFinalizing: false,
          currentMessageId: messageId,
          content: seededContent,
          createdAt: parkedMessage.createdAt,
        },
        streamKey,
      );
      setSubmittingForKey(streamKey, true);
      if (streamKey !== NEW_CHAT_STREAM_KEY) {
        // The park is over and this client is the one that ended it, so the
        // chat goes straight to "running" — a stale action_required row or an
        // in-flight poll carrying the park marker cannot win against it.
        useGenerationStatusStore.getState().seedRunningLocal(streamKey, now);
      }

      // An account-wide decision is written by the continuation's worker,
      // after it has rebuilt the tool set — so the rosters are dropped again
      // once the stream is over, not only when the decision was accepted.
      const dropDecidedRosters = () => {
        const targets = standingAnswerTargets(settled, kind, mcpServerId);
        // A client tool's standing answer is saved in the user's preferences,
        // which the settings list reads from the profile.
        if (targets.clientPreference) {
          void queryClient.invalidateQueries({
            queryKey: profileQuery({}).queryKey,
          });
        }
        if (!targets.mcpStanding) {
          return;
        }
        // One stop can grant on several servers at once — two children of the
        // same turn on different MCP servers — so every one of them is dropped,
        // not just the request's own.
        targets.rosters.forEach((serverId) => {
          void queryClient.invalidateQueries({
            queryKey: listMcpServerToolsQuery({
              pathParams: { serverId },
            }).queryKey,
          });
        });
        void queryClient.invalidateQueries({
          queryKey: listUserToolApprovalSettingsQuery({}).queryKey,
        });
      };
      dropDecidedRosters();

      // The decision never took: put the transcript back the way it was and
      // let the park be the truth again. A seed never outranks an entry
      // stamped later than the park, so the running entry is dropped rather
      // than left for the card's effect and the poll to lose against.
      const rollBackUnaccepted = (activeStreamKey: string) => {
        setSSECleanupForKey(activeStreamKey, null);
        setSSEAbortCallback(null, activeStreamKey);
        endWaitTurn(activeStreamKey);
        resetStreaming(activeStreamKey);
        setSubmittingForKey(activeStreamKey, false);
        if (activeStreamKey !== NEW_CHAT_STREAM_KEY) {
          const status = useGenerationStatusStore.getState();
          status.clearStatus(activeStreamKey);
          if (requestedAt) {
            status.seedActionRequired(activeStreamKey, requestedAt);
          }
        }
      };
      // A resume replays the continuation's history from its first event, and
      // a continuation never announces a fresh message — nothing else would
      // clear the deltas already appended, so they would be appended twice.
      const rewindToSeed = (activeStreamKey: string) => {
        useMessagingStore
          .getState()
          .setStreaming({ content: seededContent }, activeStreamKey);
      };

      // The answer after a decision is read back when the turn that stopped
      // was, and the voice can still play it.
      const readBack = !nothingToDecide && readsBackContinuation(streamKey);
      if (readBack) {
        beginSpeechResponse(streamKey);
        if (
          settled.some(({ decision: given }) => isApprovalDecision(given)) ||
          (itemDecisions ?? []).some((answer) =>
            isApprovalDecision(answer.decision),
          )
        )
          noteApprovedAction(streamKey);
        // A refusal said to the voice and a change request were answered
        // aloud before they went out. A tap was answered only on screen, and
        // an approval by voice is answered as the wait's first line, which
        // keeps the opener out; without it, the opener covers the wait.
        const answeredAloud =
          settled.some(({ decision: given }) => given === "request_change") ||
          (itemDecisions ?? []).some(
            (answer) =>
              answer.voiceReceipt !== undefined &&
              !isApprovalDecision(answer.decision),
          );
        beginWaitTurn(streamKey, {
          continuation: true,
          opener: !answeredAloud,
          language: voiceTurnLanguage(),
        });
      }

      return new Promise<void>((resolve, reject) => {
        const connectionStreamKeyRef = { current: streamKey };
        let settled = false;

        const cleanup = createSSEConnection(
          "/api/v1beta/me/messages/continuestream",
          {
            idleTimeoutMs: CHAT_STREAM_IDLE_TIMEOUT_MS,
            onMessage: (sseEvent) =>
              processStreamEvent(sseEvent, connectionStreamKeyRef),
            onOpen: () => {
              if (!settled) {
                settled = true;
                resolve();
              }
            },
            onError: (errorEvent) => {
              const connectionError = getSSEConnectionError(
                errorEvent,
                "SSE connection error (continue)",
              );
              const activeStreamKey = connectionStreamKeyRef.current;
              if (!settled) {
                // Refused before any of it took effect (a stale park, an
                // archived chat): the caller still has its consent UI on
                // screen to show the reason.
                settled = true;
                rollBackUnaccepted(activeStreamKey);
                reject(connectionError);
                return;
              }
              logger.error(
                "[DEBUG_STREAMING] SSE error in continueToolApproval:",
                connectionError,
              );
              dropDecidedRosters();
              if (
                useMessagingStore.getState().getStreaming(activeStreamKey)
                  .isStreaming
              ) {
                setSSECleanupForKey(activeStreamKey, null);
                setSSEAbortCallback(null, activeStreamKey);
                rewindToSeed(activeStreamKey);
                const resumed = attemptResumeStream({
                  reason: "continuestream-onError",
                  streamKeyHint: activeStreamKey,
                  newOutage: isNetworkFailure(connectionError),
                });
                if (resumed) {
                  return;
                }
              }
              setError(connectionError);
              endWaitTurn(activeStreamKey);
              resetStreaming(activeStreamKey);
              void handleRefetchAndClear({
                logContext: "SSE error (continue)",
              });
              setSubmittingForKey(activeStreamKey, false);
            },
            onClose: () => {
              const activeStreamKey = connectionStreamKeyRef.current;
              if (!settled) {
                // Aborted before the server answered (a new chat, the host
                // navigating away): an abort closes without erroring.
                settled = true;
                rollBackUnaccepted(activeStreamKey);
                reject(
                  new Error("The decision was cancelled before it was sent."),
                );
                return;
              }
              dropDecidedRosters();
              const currentlyStreaming =
                isStreamCurrentlyActive(activeStreamKey);
              setSubmittingForKey(activeStreamKey, false);
              if (!currentlyStreaming) {
                void handleRefetchAndClear({
                  logContext: "Continue SSE closed normally",
                });
                return;
              }
              setSSECleanupForKey(activeStreamKey, null);
              setSSEAbortCallback(null, activeStreamKey);
              rewindToSeed(activeStreamKey);
              const resumed = attemptResumeStream({
                reason: "continuestream-onClose-unexpected",
                streamKeyHint: activeStreamKey,
              });
              if (resumed) {
                return;
              }
              logger.warn(
                "[DEBUG_STREAMING] Continue SSE connection closed unexpectedly while streaming was still active.",
              );
              setError(
                markClosedStream(
                  new Error("SSE connection closed unexpectedly (continue)"),
                ),
              );
              endWaitTurn(activeStreamKey);
              resetStreaming(activeStreamKey);
              void handleRefetchAndClear({
                logContext: "Continue SSE closed unexpectedly",
              });
            },
            method: "POST",
            headers: {
              [X_ERATO_PLATFORM_HEADER]: platform,
              ...getAuthHeaders(),
              // An approved client tool runs on the answering device, so the
              // server must know which tools this device can execute.
              ...getClientToolHeaders(),
            },
            body: JSON.stringify(
              nothingToDecide
                ? {
                    message_id: messageId,
                    decisions: [],
                    shows_child_items: true,
                    shows_limit_and_builtin_child_items: true,
                  }
                : buildContinueStreamBody({
                    messageId,
                    decision,
                    approvalIds,
                    itemDecisions,
                    items,
                    readBack,
                  }),
            ),
          },
        );

        setSSECleanupForKey(streamKey, cleanup);
        setSSEAbortCallback(cleanup, streamKey);
      });
    },
    [
      attemptResumeStream,
      getSSECleanupForKey,
      handleRefetchAndClear,
      isStreamCurrentlyActive,
      isSubmittingForKey,
      platform,
      processStreamEvent,
      queryClient,
      resetStreaming,
      setError,
      setSSEAbortCallback,
      setSSECleanupForKey,
      streamKey,
    ],
  );

  // Consumers that navigate by state instead of by route (the Office add-in)
  // never remount this hook, so `newlyCreatedChatId` survives past the
  // navigation that consumed it. A stale id re-triggers navigation effects the
  // next time chatId goes null (new chat, archive, session-policy "new"),
  // bouncing the user back into the previous chat. Such consumers must clear
  // the id once they have acted on it — both the local copy and the store
  // copy, which otherwise keeps `renderStreamKey` pointed at the old chat's
  // stream while chatId is null.
  const clearNewlyCreatedChatId = useCallback(() => {
    logger.log(
      "[DEBUG_REDIRECT] clearNewlyCreatedChatId: Clearing local and store newlyCreatedChatId.",
    );
    setNewlyCreatedChatId(null);
    setNewlyCreatedChatIdInStore(null);
  }, [setNewlyCreatedChatIdInStore]);

  // isPendingResponse is true from the moment send is clicked until streaming completes
  // This is different from isStreaming which only becomes true after the first chunk arrives
  const stopsPending = useValueStore(stops.pending);
  const isPendingResponse =
    isSubmittingForKey(streamKey) ||
    handoffSubmitKey === streamKey ||
    streaming.isStreaming ||
    streaming.isFinalizing ||
    stopsPending.has(streamKey);

  const resumeSettledStop = useCallback(
    (messageId: string, toolCallId: string) =>
      continueToolApproval({
        messageId,
        decision: "approve",
        toolCallId,
        toolName: "",
        mcpServerId: "",
        nothingToDecide: true,
      }),
    [continueToolApproval],
  );
  const attachToResumedTurn = useCallback(
    (targetChatId: string) => {
      attachToServerGeneration({
        reason: "settled-waiting-stop",
        chatId: targetChatId,
        dedupe: false,
      });
    },
    [attachToServerGeneration],
  );
  const refetchSettledStop = useCallback(
    () =>
      handleRefetchAndClear({ logContext: "Settled waiting stop moved on" }),
    [handleRefetchAndClear],
  );
  useResumeSettledWaitingStop({
    chatId,
    messages,
    messageOrder,
    isBusy: isPendingResponse,
    resume: resumeSettledStop,
    attach: attachToResumedTurn,
    refetch: refetchSettledStop,
  });

  return {
    messages,
    isLoading: chatMessagesQuery.isLoading,
    isStreaming: streaming.isStreaming,
    pendingLabel: streaming.pendingLabel ?? null,
    waitingForNetwork: streaming.waitingForNetwork ?? false,
    isPendingResponse, // True immediately when send is clicked (for input disabling)
    isFinalizing: streaming.isFinalizing,
    streamingContent: streaming.content,
    error: chatMessagesQuery.error ?? error,
    sendMessage,
    editMessage,
    regenerateMessage,
    cancelMessage,
    continueToolApproval,
    refetch: chatMessagesQuery.refetch,
    newlyCreatedChatId,
    clearNewlyCreatedChatId,
    messageOrder, // Keep messageOrder in the return object
  };
}
