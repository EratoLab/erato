/**
 * Types for chat functionality.
 */

import type {
  ContentPart,
  GenerationInitiator,
  MentionedAssistant,
  TaskResultInput,
  SubmissionOutcome,
} from "@/lib/generated/v1betaApi/v1betaApiSchemas";

export type ContentFilterCategory =
  | "hate"
  | "self_harm"
  | "sexual"
  | "violence";
export type ContentFilterSeverity = "safe" | "low" | "medium" | "high" | string;

export interface MessageErrorFilterDetail {
  filtered: boolean;
  severity: ContentFilterSeverity;
}

export type ProviderContentFilterDetails = Partial<
  Record<ContentFilterCategory, MessageErrorFilterDetail>
>;

/** Where a prompt-injection pattern matched, as the backend reports it. */
export interface PromptInjectionSource {
  kind: "user_text" | "tool_result" | "file" | "task_result";
  role?: string;
  part_index?: number;
  tool_name?: string;
  tool_call_id?: string;
  file_name?: string;
}

export interface PromptInjectionFilterDetails {
  pattern_id: string;
  matched_text: string;
  /** Absent on rows written before the backend reported it. */
  source?: PromptInjectionSource;
}

export type MessageErrorFilterDetails =
  | ProviderContentFilterDetails
  | PromptInjectionFilterDetails;

export const isPromptInjectionFilterDetails = (
  filterDetails?: MessageErrorFilterDetails | null,
): filterDetails is PromptInjectionFilterDetails =>
  !!filterDetails &&
  "pattern_id" in filterDetails &&
  typeof filterDetails.pattern_id === "string" &&
  "matched_text" in filterDetails &&
  typeof filterDetails.matched_text === "string";

/**
 * An assistant answer the prompt-injection guardrail stopped because of the
 * user's own text, which only an edit clears. A row from before the source was
 * recorded does not hold the chat: the next send is scanned again and blocked
 * if the user's text still matches, while a tool result is now withheld.
 */
export const isMessageBlockedByPromptInjection = (message?: Message) =>
  message?.role === "assistant" &&
  message.error?.error_type === "content_filter" &&
  isPromptInjectionFilterDetails(message.error.filter_details) &&
  message.error.filter_details.source?.kind === "user_text";

export interface MessageError {
  error_description: string;
  error_type: string;
  filter_details?: MessageErrorFilterDetails | null;
}

/** The card a host shows for one accepted (or still pending) submission. */
export interface HostSubmittedCard {
  toolCallId: string;
  language: string;
  content: string;
  pending?: boolean;
}

const NO_SUBMITTED_CARDS: readonly HostSubmittedCard[] = [];

/** A message's submitted cards: `submittedCards`, else `submittedCard` as one. */
export const submittedCardsOf = (
  artifact:
    | Pick<HostArtifact, "submittedCard" | "submittedCards">
    | null
    | undefined,
): readonly HostSubmittedCard[] =>
  artifact?.submittedCards ??
  (artifact?.submittedCard ? [artifact.submittedCard] : NO_SUBMITTED_CARDS);

/**
 * Host-neutral artifact envelope: a render hint set on an ASSISTANT message
 * whose triggering user message carried a host action facet (an Outlook
 * compose/reply facet today; other hosts stamp their own). Lets the renderer
 * treat the response as an insert/replace artifact independent of whether the
 * model emitted the exact `erato-email` fence tag (newer models often drift
 * the tag or omit it).
 *
 * Resolved by the host (e.g. the Outlook add-in) from the assistant message's
 * `previous_message_id` → the user message's `action_facet_id`/`action_facet_args`.
 * The web app never sets this, so its rendering is unchanged.
 *
 * `facetId` is intentionally a free `string`: the renderer is driven by the
 * fields below, NOT by an id allowlist, so action facets added only in
 * `erato.toml` (no code change) render correctly.
 */
export interface HostArtifact {
  /** The action facet id that produced this assistant message (free-form). */
  facetId: string;
  /**
   * The facet's `body_format` argument. Its value decides nothing. Present
   * exactly when the facet's output IS an email body (it carried a
   * `body_format` arg) — everything email-shaped keys off it: the drifted
   * fence-tag rescue and the unfenced whole-body email card. Absent for
   * facets whose output is prose that may carry action fences (e.g. a
   * scheduling facet's `erato-appointment` block), which must never be
   * treated as an insertable email.
   */
  bodyFormat?: "text" | "html";
  /**
   * Fence tags that render as a host card (never as a code block) IN
   * ADDITION to the shared `erato-appointment` fence, e.g. a document host's
   * `erato-docx-edits`. A tag listed here is dispatched to the
   * `HostCardCodeBlock` registry slot; while no renderer is registered there
   * the fence stays an ordinary code block, so a stamp without a renderer
   * never degrades to bare code in a card wrapper. Case-sensitive, matched
   * against the fence tag as written.
   */
  cardFenceLanguages?: readonly string[];
  /**
   * Review hint only; the host still owns consent and live-state validation.
   * `pending` shows the card while its call is still being written or
   * checked, as for a draft the host fills in; otherwise only for an accepted
   * call. Read as a one-item `submittedCards` when that is absent.
   */
  submittedCard?: HostSubmittedCard;
  /**
   * Every submission of the message that has a card, each shown after the
   * step that made its call: an answer that makes several changes shows one
   * card per change. Takes the place of `submittedCard` when set.
   */
  submittedCards?: readonly HostSubmittedCard[];
  /**
   * Replaces the default set of drifted fence tags rescued as the email
   * artifact when `bodyFormat` is present (the default covers the tags
   * newer models normalize `erato-email` to: `""`, `email`, `erato`,
   * `erato-email-text`, `text`, `plaintext`, `plain`, `html`). Matched
   * case-insensitively; list `""` to keep rescuing untagged fences. Absent
   * means the default set — the Outlook add-in never stamps this.
   */
  driftedEmailFenceTags?: readonly string[];
  /**
   * How to treat the assistant's output:
   * - `"body"`: the whole response is a single insertable email body, so an
   *   unfenced response falls back to rendering the entire text as the artifact
   *   (compose / rewrite-style facets). This is the default for any new facet.
   * - `"suggestions"`: the response is feedback that may *contain* fenced email
   *   blocks (review/critique). Fenced blocks still render as artifacts, but
   *   unfenced prose is left as normal markdown — never treated as a drop-in body.
   */
  renderMode: "body" | "suggestions";
  /**
   * Client actions the backend allows for the producing facet (the facet's
   * `client_actions` from `GET /me/facets`). The renderer must only offer
   * actions from this list, further intersected with the actions the client
   * actually implements.
   */
  allowedClientActions?: string[];
  /** Host-validated proposal; a rendering hint, never authorization to write. */
  proposedClientAction?: string;
  /**
   * Producer-computed verdict (host only) for whether an UNFENCED whole
   * `"body"`-mode response should render as the insertable email card. Stamped
   * only when it SUPPRESSES (`false`); absent is treated as `true`. Undefined on
   * the web app.
   */
  shouldRenderEmailCard?: boolean;
  /**
   * Id of the assistant message this artifact was stamped from, so a fence
   * renderer finds its message and keeps its state stably across remounts.
   */
  messageId?: string;
  /**
   * True only when this assistant message finished streaming during the
   * current session (a status transition to complete was observed). False
   * for messages loaded from history, whose send-time item is unknown.
   */
  isFreshCompletion?: boolean;
  /**
   * The host item identity (e.g. the open Outlook mail item) captured when
   * the user SENT the message that triggered this completion (fresh
   * completions only). Send time is the guard's baseline — the user can
   * switch items while the response streams, so the item open at completion
   * time proves nothing. Executors compare it against the CURRENT item before
   * opening anything, so a draft never opens a reply on a different email
   * than it was requested for.
   *
   * A fresh completion ({@link HostArtifact.isFreshCompletion}) WITHOUT
   * this field means no send-time identity was recorded (no open item at
   * send, or the completion could not be matched to a send): executors must
   * fail closed and treat the draft as stale rather than as unguarded. Absent together with `isFreshCompletion` for history
   * messages, where the generation-time item is unknown.
   */
  itemIdentity?: string;
}

/**
 * @deprecated Use {@link HostArtifact}. Kept as an alias for one release so
 * component kits and hosts can migrate; removed afterwards.
 */
export type OutlookArtifact = HostArtifact;

export interface Message {
  id: string;
  content: ContentPart[];
  role: "user" | "assistant" | "system";
  /** Chat provider used for the generation associated with this message. */
  chatProviderId?: string;
  chatProviderDisplayName?: string;
  createdAt: string;
  /**
   * Last-modified timestamp from the backend (ISO-8601). Set on persisted
   * messages; missing on optimistic placeholders pre-stream.
   */
  updatedAt?: string;
  input_files_ids?: string[];
  status?: "sending" | "complete" | "error";
  error?: MessageError;
  error_report?: string;
  submission_outcome?: SubmissionOutcome;
  mcp_servers_unavailable?: string[];
  /**
   * MCP servers skipped for this generation only because the user has not
   * completed their OAuth connection — unlike `mcp_servers_unavailable`
   * (broken/unreachable), these work the moment the user connects them in
   * settings, so the UI offers a connect affordance instead of an error.
   */
  mcp_servers_needing_auth?: string[];
  /**
   * MCP servers whose tools were withheld because the user switched the
   * server off for this chat. Wins over the other two lists for the same
   * server: the generation still probed it, so it may be reported there too.
   */
  mcp_servers_disabled_by_user?: string[];
  /**
   * `server/tool` names of single MCP tools withheld because the user
   * switched the tool off for this chat. A tool whose whole server is off
   * is reported under the server only.
   */
  mcp_tools_disabled_by_user?: string[];
  previous_message_id?: string;
  // Whether this message is in the active thread per backend lineage logic
  is_message_in_active_thread?: boolean;
  /** The action facet ID supplied with this user message, if any. */
  action_facet_id?: string;
  /** The action facet arguments supplied with this user message, if any. */
  action_facet_args?: Record<string, string>;
  /**
   * Assistants this user message @-mentioned, as resolved `{id, name}` pairs.
   * Server-provided on persisted messages; on optimistic messages, seeded
   * from the composer's tracked mentions so the highlight needs no
   * round-trip.
   */
  allow_assistant_discovery?: boolean;
  mentioned_assistants?: MentionedAssistant[];
  /** Who started the generation this message belongs to. Server-derived, so
   *  absent on optimistic rows and on anything written before delegated task
   *  results existed. */
  initiator?: GenerationInitiator;
  /** Set on a user row the server appended to deliver a delegated task's
   *  result. The row's own `task_result` content part is what renders; this is
   *  the marker the `/react` trigger keys on. */
  task_result?: TaskResultInput;
  /**
   * Set on assistant messages produced under a host action facet — drives
   * insert/replace artifact rendering in {@link Message} content regardless
   * of the model's fence tag. See {@link HostArtifact}.
   */
  hostArtifact?: HostArtifact;
  /**
   * @deprecated Use {@link Message.hostArtifact}. Read as a fallback for one
   * release (`hostArtifact ?? outlookArtifact`); removed afterwards.
   */
  outlookArtifact?: HostArtifact;
}

// Metadata for a chat session
export interface ChatSessionMetadata {
  ownerId?: string;
  lastMessage?: {
    content: string;
    timestamp: string;
    sender?: "user" | "assistant" | "system";
  };
  fileCount?: number;
}

export interface ChatSession {
  id: string;
  title: string;
  titleResolved?: string;
  titleBySummary?: string | null;
  titleByUserProvided?: string | null;
  canEdit?: boolean;
  isPinned?: boolean;
  updatedAt: string;
  archivedAt?: string;
  messages: Message[];
  metadata?: ChatSessionMetadata;
  assistantId?: string | null;
  /** How this chat was spawned from another one, when it was. */
  provenanceKind?: string;
  /**
   * Terminal outcome of a delegated run — absent while it is still live, and
   * for chats that are not runs. Derived from the chat's own content, so a
   * client that never observed the run still sees how it ended.
   */
  delegatedRunOutcome?: string;
  /** May reference a chat that no longer exists. */
  originChatId?: string;
  /** Absent once the origin chat is gone, even while `originChatId` is set. */
  originChatTitle?: string;
}
