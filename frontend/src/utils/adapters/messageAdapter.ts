import type {
  ChatMessage as ApiChatMessage,
  FileUploadItem,
  MessageFeedback,
} from "@/lib/generated/v1betaApi/v1betaApiSchemas";
import type { Message, MessageError } from "@/types/chat";

export type { HostArtifact, OutlookArtifact } from "@/types/chat";

/**
 * Interface for UI-specific message properties
 * This acts as a bridge between the API message format and UI component requirements
 */
export interface UiChatMessage extends Message {
  sender: string;
  // authorId retained for storybook/tests; not used for permission checks
  authorId: string;
  previous_message_id?: string;
  input_files_ids?: string[];
  files?: FileUploadItem[];
  loading?: {
    state: "typing" | "thinking" | "done" | "error";
    context?: string;
  };
  /** Existing feedback for this message, if any */
  feedback?: MessageFeedback;
  /** The action facet ID supplied with this user message, if any */
  action_facet_id?: string;
  /** The action facet arguments supplied with this user message, if any */
  action_facet_args?: Record<string, string>;
  /** MCP server IDs that were unavailable while preparing this generation */
  mcp_servers_unavailable?: string[];
  /** MCP server IDs skipped because this user has not connected them yet */
  mcp_servers_needing_auth?: string[];
  /** MCP server IDs withheld because the user switched them off for the chat */
  mcp_servers_disabled_by_user?: string[];
  /** `server/tool` names withheld because the user switched them off for the chat */
  mcp_tools_disabled_by_user?: string[];
  /** Backend-rendered assistant error report for support/debugging */
  error_report?: string;
}

/**
 * Transforms API message format to UI message format
 * @param apiMessage The message from the API
 * @returns A message formatted for UI consumption
 */
export function mapApiMessageToUiMessage(
  apiMessage: ApiChatMessage,
): UiChatMessage {
  const error = (apiMessage as ApiChatMessage & { error?: unknown }).error;

  return {
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
    id: apiMessage.id ?? `temp-api-${Date.now()}`,
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
    content: apiMessage.content ?? [],
    role: apiMessage.role as "user" | "assistant" | "system",
    chatProviderId: apiMessage.chat_provider_id,
    chatProviderDisplayName: apiMessage.chat_provider_display_name,
    sender: apiMessage.role,
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
    createdAt: apiMessage.created_at ?? new Date().toISOString(),
    updatedAt: apiMessage.updated_at,
    authorId: apiMessage.role === "user" ? "user_id" : "assistant_id",
    // map active thread flag
    is_message_in_active_thread: apiMessage.is_message_in_active_thread,
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
    input_files_ids: apiMessage.input_files_ids || undefined,
    files: apiMessage.files,
    previous_message_id:
      apiMessage.previous_message_id &&
      typeof apiMessage.previous_message_id === "string"
        ? apiMessage.previous_message_id
        : undefined,
    status: "complete",
    feedback: apiMessage.feedback ?? undefined,
    error: isMessageError(error) ? error : undefined,
    error_report: apiMessage.error_report ?? undefined,
    submission_outcome: apiMessage.submission_outcome,
    mcp_servers_unavailable: apiMessage.mcp_servers_unavailable ?? undefined,
    mcp_servers_needing_auth: apiMessage.mcp_servers_needing_auth ?? undefined,
    mcp_servers_disabled_by_user:
      apiMessage.mcp_servers_disabled_by_user ?? undefined,
    mcp_tools_disabled_by_user:
      apiMessage.mcp_tools_disabled_by_user ?? undefined,
    action_facet_id: apiMessage.action_facet_id ?? undefined,
    action_facet_args: apiMessage.action_facet_args ?? undefined,
    allow_assistant_discovery: apiMessage.allow_assistant_discovery,
    mentioned_assistants: apiMessage.mentioned_assistants ?? undefined,
    // The adapter is an explicit whitelist: a field the server derives is
    // dropped unless it is named here. The `/react` trigger reads both.
    initiator: apiMessage.initiator ?? undefined,
    task_result: apiMessage.task_result ?? undefined,
  };
}

/**
 * Transforms a basic Message to a UiChatMessage
 * @param message The base message from internal state
 * @returns A message formatted for UI consumption
 */
export function mapMessageToUiMessage(message: Message): UiChatMessage {
  // Fast path for streaming messages to improve performance
  // Avoid unnecessary object spreading and property copying during streaming
  if (message.status === "sending" && message.role === "assistant") {
    return {
      ...message,
      sender: message.role,
      authorId: "assistant_id",
      loading: {
        state: "typing",
      },
    };
  }

  // Normal path for completed messages
  return {
    ...message,
    sender: message.role,
    authorId: message.role === "user" ? "user_id" : "assistant_id",
    input_files_ids: message.input_files_ids ?? undefined,
  };
}

const isMessageError = (error: unknown): error is MessageError => {
  if (!error || typeof error !== "object") {
    return false;
  }

  const candidate = error as {
    error_description?: unknown;
    error_type?: unknown;
  };

  return (
    typeof candidate.error_description === "string" &&
    typeof candidate.error_type === "string"
  );
};

/**
 * Transforms a batch of API messages to UI messages
 * @param apiMessages Array of messages from the API
 * @returns Array of messages formatted for UI consumption
 */
export function mapApiMessagesToUiMessages(
  apiMessages: ApiChatMessage[],
): UiChatMessage[] {
  return apiMessages.map(mapApiMessageToUiMessage);
}
