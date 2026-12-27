import { t } from "@lingui/core/macro";
import clsx from "clsx";
import React, { memo } from "react";
import Markdown, { defaultUrlTransform } from "react-markdown";
import rehypeKatex from "rehype-katex";
import rehypeRaw from "rehype-raw";
import rehypeSanitize, { defaultSchema } from "rehype-sanitize";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import "katex/dist/katex.min.css";

import { toolCallFileIds } from "@/components/ui/Chat/messageAttachmentFileIds";
import { Alert } from "@/components/ui/Feedback/Alert";
import { MapCallCard } from "@/components/ui/Message/MapCallCard";
import { ReminderConfirmationCard } from "@/components/ui/Scheduled/ReminderConfirmationCard";
import { reminderConfirmationOf } from "@/components/ui/Scheduled/reminderConfirmation";
import { McpAppView } from "@/components/ui/ToolCall/McpAppView";
import { McpAppViewFiles } from "@/components/ui/ToolCall/McpAppViewFiles";
import { ToolCallFilesContext } from "@/components/ui/ToolCall/ToolCallFiles";
import {
  Trace,
  durationFromTraceParts,
  durationFromTracePartsOrLegacyMessageTimestamps,
  groupIntoTraceClusters,
} from "@/components/ui/Trace";
import { TaskResultStep } from "@/components/ui/Trace/steps/TaskResultStep";
import { WordCommentReadNotice } from "@/components/ui/WordReview/WordCommentReadNotice";
import {
  isWordPlanToolPart,
  isWordSubmitPlanPart,
  useWordHistoryMessage,
} from "@/components/ui/WordReview/useWordHistoryMessage";
import { CheckIcon, CopyIcon } from "@/components/ui/icons";
import {
  componentRegistry,
  resolveComponentOverride,
} from "@/config/componentRegistry";
import { useSpeechPlayback } from "@/hooks/audio/speechPlayback";
import { useMessageExplainStore } from "@/hooks/chat/store/messageExplainStore";
import { useChatCanEdit } from "@/hooks/chat/useChatCanEdit";
import { useOptionalTranslation } from "@/hooks/i18n";
import {
  DELEGATE_TASK_TOOL_NAME,
  parseDelegationEnvelope,
} from "@/lib/delegation/delegationEnvelope";
import {
  TASK_BRIEF_PREVIEW_CHARS,
  taskBriefFromInput,
} from "@/lib/delegation/taskBrief";
import { WaitingHostsContext } from "@/lib/delegation/waitingHosts";
import {
  reviewLinkKey,
  useSidecarReviewLinks,
} from "@/lib/desktopSidecar/sidecarReviewLinks";
import { useSidecarReviewStore } from "@/lib/desktopSidecar/sidecarReviewStore";
import { useChatDetail } from "@/lib/generated/v1betaApi/v1betaApiComponents";
import {
  MAPS_NAMESPACE,
  isMapsToolPart,
  mapCallOf,
  onlyDrawnMaps,
} from "@/lib/shell/maps/mapCalls";
import { nothingToApplyCallsOf } from "@/lib/toolCallGist/nothingToApply";
import { ownProposalOf } from "@/lib/toolCallGist/ownProposal";
import {
  WORD_EDITS_FENCE,
  WORD_INSERT_FENCE,
  WORD_PLAN_FENCE,
  WORD_REPLACE_FENCE,
} from "@/lib/wordReview/wordHistoryNames";
import {
  isAcceptedWordSubmission,
  wordNothingToApplyReceipt,
} from "@/lib/wordReview/wordHistoryParts";
import { useOptionalChatSession } from "@/providers/ChatProvider";
import {
  useCitationsFeature,
  useClientToolNamespace,
  useMessageTextActionsFeature,
  useTraceFeature,
} from "@/providers/FeatureConfigProvider";
import { submittedCardsOf } from "@/types/chat";
import { findMentionRanges } from "@/utils/chat/assistantMentions";
import {
  rehypeWrittenStart,
  writtenAnswerStart,
} from "@/utils/chat/conversationFollow";
import { isDelegatedRun } from "@/utils/chat/recentChatSession";
import { shallowEqual, useStableEntries } from "@/utils/chat/stableValues";
import { isEmailDraftHtml } from "@/utils/emailClipboard";
import {
  ERATO_FILE_URL_REGEX,
  eratoFileIdOf,
  eratoFileIdsIn,
  eratoFileIdsInText,
} from "@/utils/file/eratoFileLinks";
import { FileTypeUtil } from "@/utils/fileTypes";

import { APPROVAL_CARD_SHELL_CLASS } from "./ApprovalDecisionActions";
import { ChainedApplyOutcomeRow } from "./ChainedApplyOutcomeRow";
import { ClientToolFileApprovals } from "./ClientToolFileApproval";
import { CollapsibleCodeBlock } from "./CollapsibleCodeBlock";
import { EratoAppointmentBlock } from "./EratoAppointmentBlock";
import { EratoEmailSuggestion } from "./EratoEmailSuggestion";
import { ImageContentDisplay } from "./ImageContentDisplay";
import { LocalSearchCoverageNotice } from "./LocalSearchCoverageNotice";
import { McpToolApprovalCard } from "./McpToolApprovalCard";
import { MermaidBlock } from "./MermaidBlock";
import { MessageExplainCard } from "./MessageExplainCard";
import { ParkedTaskNotice } from "./ParkedTaskNotice";
import { SidecarReviewItem } from "./SidecarReviewItem";
import { SpokenReply } from "./SpokenReply";
import { StopWaitingAction } from "./StopWaitingAction";
import {
  SyntaxHighlightedCode,
  useCodeBlockSurfaceStyle,
} from "./SyntaxHighlightedCode";
import { approvalItemsOf, approvalStopState } from "./approvalItems";
import { chainedApplyOutcomesOf } from "./chainedApplyOutcome";
import { CitationChip, toCitationItems } from "./citations/CitationChip";
import {
  citationSourcesOf,
  rehypeCitationChips,
} from "./citations/rehypeCitationChips";
import {
  EXPLAIN_SLOT_TAG,
  MESSAGE_CONTENT_DATA_UI,
  rehypeMessageTextBlocks,
} from "./messageTextBlocks";
import { useExplainPassageHighlight } from "./useExplainPassageHighlight";
import { toolNameOfCall, waitingCallOf } from "./waitingCall";

import type { RenderExplainAnswer } from "./MessageExplainCard";
import type { ApprovalStopState } from "./approvalItems";
import type { ChainedApplyOutcome } from "./chainedApplyOutcome";
import type { CitationSource } from "./citations/rehypeCitationChips";
import type { ToolDecision } from "../Trace/Trace";
import type { ToolCallFilesValue } from "@/components/ui/ToolCall/ToolCallFiles";
import type { WordHistoryMessage } from "@/components/ui/WordReview/useWordHistoryMessage";
import type { HostCardCodeBlockProps } from "@/config/componentRegistry";
import type { SidecarReviewLink } from "@/lib/desktopSidecar/sidecarReviewLinks";
import type {
  ContentPart,
  ContentPartTaskResult,
  FileUploadItem,
} from "@/lib/generated/v1betaApi/v1betaApiSchemas";
import type { MapCall } from "@/lib/shell/maps/mapCalls";
import type { HostArtifact } from "@/types/chat";
import type { UiImagePart } from "@/utils/adapters/contentPartAdapter";
import type { AssistantMention } from "@/utils/chat/assistantMentions";
import type { Components, Options as MarkdownOptions } from "react-markdown";

// Sanitize author HTML before KaTeX generates its trusted markup. Keep only
// the math classes and internal link protocols needed by our renderers.
const markdownSanitizeSchema = {
  ...defaultSchema,
  attributes: {
    ...defaultSchema.attributes,
    // eslint-disable-next-line lingui/no-unlocalized-strings
    code: [["className", /^language-./, "math-inline", "math-display"]],
  },
  protocols: {
    ...defaultSchema.protocols,
    src: [...(defaultSchema.protocols?.src ?? []), "erato-file"],
    href: [
      ...(defaultSchema.protocols?.href ?? []),
      "erato-file",
      "erato-mention",
    ],
  },
};

interface MessageContentProps {
  content: ContentPart[];
  messageId?: string;
  isStreaming?: boolean;
  showRaw?: boolean;
  onImageClick?: (image: UiImagePart) => void;
  previewInlineImages?: boolean;
  /** Map of file IDs to their metadata for erato-file:// link resolution */
  filesById?: Record<string, FileUploadItem>;
  onFileLinkPreview?: (file: FileUploadItem) => void;
  /** Preserve soft markdown line breaks as visual line breaks. */
  preserveSoftLineBreaks?: boolean;
  /**
   * Message-level timestamps used to compute the trace cluster's "Thought
   * for X" cold-load summary. Both should be ISO-8601; either may be missing.
   */
  createdAt?: string;
  updatedAt?: string;
  /** When true, the cold-load trace pill flips to "Stopped after X". */
  hasError?: boolean;
  /**
   * Present when this assistant message was generated under a host action
   * facet. When set, a fenced block is treated as the insert/replace artifact
   * regardless of the exact language tag (newer models drift it), and a
   * `"body"`-mode response with no fence at all falls back to rendering the
   * whole body as the artifact. Absent on the web app, so behavior there is
   * unchanged. See {@link HostArtifact}.
   */
  hostArtifact?: HostArtifact;
  /**
   * @deprecated Use {@link MessageContentProps.hostArtifact}. Honored as a
   * fallback (`hostArtifact ?? outlookArtifact`) for one release.
   */
  outlookArtifact?: HostArtifact;
  /**
   * Resolved `{id, name}` mentions of this (user) message. When present,
   * `@Name` tokens matching them render as highlighted pills; names that do
   * not resolve are never passed in, so their tokens stay plain text.
   */
  mentionedAssistants?: AssistantMention[];
  /** The delegated task result this reply answers, drawn above the reply. */
  taskResult?: ContentPartTaskResult;
  /**
   * A shared, read-only view: cards show what was stored, without the live
   * state and actions that belong to the chat's owner.
   */
  readOnly?: boolean;
}

/**
 * Tags newer models drift to when they drop the `erato-email` convention.
 * Only consulted when a host facet produced the message (see
 * {@link HostArtifactContext}), so generic chat code blocks are never
 * hijacked. HTML-vs-text is then read from the draft itself, not the tag (the
 * `-html` suffix is exactly what the model keeps normalizing away).
 */
const DRIFTED_EMAIL_TAGS: ReadonlySet<string> = new Set([
  "",
  "email",
  "erato",
  "erato-email-text",
  "text",
  "plaintext",
  "plain",
  "html",
]);

/**
 * The `erato-appointment` fence (the JSON payload a scheduling facet's
 * confirm step emits) always renders as a card: a host-registered renderer
 * when present (the Outlook add-in), otherwise the read-only default summary.
 */
function isEratoAppointmentLanguage(language: string): boolean {
  return language === "erato-appointment";
}

/**
 * What the fence classifier treats as "this block is a card, not code". The
 * decision has to be made at the markdown seam — `MarkdownPre` picks the
 * `<pre>`-vs-`<div>` wrapper BEFORE any registry slot renders — so a host
 * that needs different rules supplies them through the message's
 * {@link HostArtifact} (`driftedEmailFenceTags`, `cardFenceLanguages`) and the
 * `HostCardCodeBlock` registry slot rather than relocating the call site. Both
 * markdown components derive ONE rules object per message through
 * {@link fenceRulesFor}, so the wrapper decision and the renderer dispatch can
 * never disagree. The default is the current behaviour, byte for byte.
 */
export interface HostFenceRules {
  /**
   * Fence tags rescued as the email artifact when an email-bodied facet
   * (`bodyFormat` present) produced the message. Lower-case.
   */
  driftedEmailTags: ReadonlySet<string>;
  /**
   * Fence tags the host's registered `HostCardCodeBlock` renders. Empty while
   * no renderer is registered, whatever the artifact lists.
   */
  isHostCardLanguage: (language: string) => boolean;
  /**
   * Every non-email fence tag that renders as a card (never as code): the
   * shared `erato-appointment` fence plus the host card languages.
   */
  isCardLanguage: (language: string) => boolean;
}

const DEFAULT_HOST_FENCE_RULES: HostFenceRules = {
  driftedEmailTags: DRIFTED_EMAIL_TAGS,
  isHostCardLanguage: () => false,
  isCardLanguage: isEratoAppointmentLanguage,
};

const EMPTY_LANGUAGES: readonly string[] = [];

/** Word card fences a stored Word answer shows read-only outside the Word host. */
const WORD_HISTORY_FENCES: ReadonlySet<string> = new Set([
  WORD_EDITS_FENCE,
  WORD_INSERT_FENCE,
  WORD_PLAN_FENCE,
  WORD_REPLACE_FENCE,
]);

const WORD_HISTORY_FENCE_RULES: HostFenceRules = {
  ...DEFAULT_HOST_FENCE_RULES,
  isCardLanguage: (language) =>
    isEratoAppointmentLanguage(language) || WORD_HISTORY_FENCES.has(language),
};

/**
 * The fence rules for the message being rendered: the defaults unless the
 * host artifact overrides a part. Host card languages only count while a
 * `HostCardCodeBlock` renderer is registered — a stamped tag with nothing to
 * render it stays an ordinary code block rather than bare code in a card
 * wrapper.
 */
function fenceRulesFor(
  artifact: HostArtifact | null,
  wordHistory: WordHistoryMessage | null = null,
): HostFenceRules {
  if (!artifact) {
    return wordHistory ? WORD_HISTORY_FENCE_RULES : DEFAULT_HOST_FENCE_RULES;
  }
  const hostCardLanguages = new Set(
    componentRegistry.HostCardCodeBlock
      ? (artifact.cardFenceLanguages ?? EMPTY_LANGUAGES)
      : EMPTY_LANGUAGES,
  );
  const driftedEmailTags = artifact.driftedEmailFenceTags
    ? new Set(artifact.driftedEmailFenceTags.map((tag) => tag.toLowerCase()))
    : DRIFTED_EMAIL_TAGS;
  if (hostCardLanguages.size === 0 && driftedEmailTags === DRIFTED_EMAIL_TAGS) {
    return DEFAULT_HOST_FENCE_RULES;
  }
  const isHostCardLanguage = (language: string) =>
    hostCardLanguages.has(language);
  return {
    driftedEmailTags,
    isHostCardLanguage,
    isCardLanguage: (language) =>
      isEratoAppointmentLanguage(language) || isHostCardLanguage(language),
  };
}

/**
 * Host card fence renderer. `fenceRulesFor` only classifies a host card
 * language while the slot is registered, so the fallback covers the slot
 * being cleared between the classification and this render rather than a
 * normal path.
 */
function HostCardBlock(props: HostCardCodeBlockProps) {
  const Renderer = resolveComponentOverride(
    componentRegistry.HostCardCodeBlock,
    DefaultHostCardCodeBlock,
  );
  return <Renderer {...props} />;
}

function DefaultHostCardCodeBlock({
  language,
  content,
}: HostCardCodeBlockProps) {
  return (
    <SyntaxHighlightedCode
      code={content}
      language={language}
      surface="hoisted"
    />
  );
}

function classifyEratoEmailBlock(
  language: string,
  artifact: HostArtifact | null,
  content: string,
  rules: HostFenceRules,
): { isEmail: boolean; isHtml: boolean } {
  // isHtml drives data-lossy paths (innerHTML render, text/html clipboard,
  // Html coercion, reply prefill), where plain text loses its newlines and
  // DOMPurify deletes <angle-bracket> content, so it needs markup evidence in
  // the content; body_format alone never promotes.
  if (language === "erato-email" || language === "erato-email-html") {
    return {
      isEmail: true,
      isHtml: isEmailDraftHtml(content, {
        language,
        bodyFormat: artifact?.bodyFormat,
      }),
    };
  }
  // Only when we KNOW an email-bodied facet produced this message do we accept
  // drifted tags. `bodyFormat` presence is what marks the facet email-bodied —
  // an action-fence facet (e.g. scheduling) also stamps an artifact, but its
  // prose may legitimately contain generic code blocks that must not be
  // hijacked into email cards.
  if (
    artifact?.bodyFormat &&
    rules.driftedEmailTags.has(language.toLowerCase())
  ) {
    return {
      isEmail: true,
      isHtml: isEmailDraftHtml(content, {
        language: language.toLowerCase(),
        bodyFormat: artifact.bodyFormat,
      }),
    };
  }
  return { isEmail: false, isHtml: false };
}

function containsMarkdownFence(text: string): boolean {
  return /^[^\S\n]*```/m.test(text);
}

const HostArtifactContext = React.createContext<HostArtifact | null>(null);

interface WordHistoryRendering extends WordHistoryMessage {
  /** The message's accepted submission already shows the plan as a card. */
  planAccepted: boolean;
}

const WordHistoryContext = React.createContext<WordHistoryRendering | null>(
  null,
);

// Loaded on first use: only chats written from Word need the review modules.
const loadWordHistoryCards = () =>
  // eslint-disable-next-line lingui/no-unlocalized-strings -- module path
  import("@/components/ui/WordReview/WordHistoryCards");
const WordHistoryPlanCard = React.lazy(() =>
  loadWordHistoryCards().then((module) => ({
    default: module.WordHistoryPlanCard,
  })),
);
const WordNothingToApplyNotice = React.lazy(() =>
  loadWordHistoryCards().then((module) => ({
    default: module.WordNothingToApplyNotice,
  })),
);
const WordHistoryFenceCard = React.lazy(() =>
  loadWordHistoryCards().then((module) => ({
    default: module.WordHistoryFenceCard,
  })),
);

/**
 * The host artifact hint for the message currently being rendered, or null
 * outside a host-facet message. Exposed so registry overrides (e.g. the
 * Outlook add-in's erato-email renderer) can read facet metadata such as the
 * allowed and proposed client actions without new props on every code block.
 */
export function useHostArtifact(): HostArtifact | null {
  return React.useContext(HostArtifactContext);
}

/**
 * Provides a message's host artifact to host code drawn outside the message
 * body, such as a host's card in the decision place, so it reads the same
 * artifact through {@link useHostArtifact}.
 */
export const HostArtifactProvider = HostArtifactContext.Provider;

/**
 * @deprecated Use {@link useHostArtifact}; same context, same value. Kept for
 * one release so existing host renderers keep working.
 */
export function useOutlookArtifact(): HostArtifact | null {
  return useHostArtifact();
}

const INLINE_CODE_CLASS_NAME =
  "rounded-md border border-theme-code-inline-border bg-theme-code-inline-bg px-1.5 py-0.5 font-mono text-sm text-theme-code-inline-fg";
interface BlockCodeContextValue {
  isBlockCode: boolean;
  isStreaming: boolean;
}

const BlockCodeContext = React.createContext<BlockCodeContextValue>({
  isBlockCode: false,
  isStreaming: false,
});

type MarkdownCodeProps = React.ComponentPropsWithoutRef<"code"> & {
  node?: unknown;
};

type MarkdownPreProps = React.ComponentPropsWithoutRef<"pre"> & {
  node?: unknown;
};

function getCodeChildLanguage(children: React.ReactNode): string {
  const child = React.Children.only(children) as React.ReactElement<{
    className?: string;
  }>;
  const cls = child.props.className ?? "";
  const match = /language-([\w-]+)/.exec(cls);
  return match ? match[1] : "";
}

function isMermaidLanguage(language: string): boolean {
  return language.toLowerCase() === "mermaid";
}

function isCardCodeChild(
  children: React.ReactNode,
  artifact: HostArtifact | null,
  rules: HostFenceRules,
): boolean {
  const language = getCodeChildLanguage(children);
  // Only isEmail is consumed here; it doesn't depend on content.
  return (
    classifyEratoEmailBlock(language, artifact, "", rules).isEmail ||
    rules.isCardLanguage(language)
  );
}

function isMermaidCodeChild(children: React.ReactNode): boolean {
  return isMermaidLanguage(getCodeChildLanguage(children));
}

function MarkdownPre({
  node: _node,
  className,
  children,
  ...props
}: MarkdownPreProps) {
  const artifact = React.useContext(HostArtifactContext);
  const wordHistory = React.useContext(WordHistoryContext);
  const rules = fenceRulesFor(artifact, wordHistory);
  const { isStreaming } = React.useContext(BlockCodeContext);
  const [copied, setCopied] = React.useState(false);
  const surfaceStyle = useCodeBlockSurfaceStyle();

  // Extract the raw code text from the child <code> element so the copy button
  // can access it without needing a separate context or ref strategy.
  let codeContent = "";
  try {
    const child = React.Children.only(children) as React.ReactElement<{
      children?: React.ReactNode;
    }>;
    codeContent = String(child.props.children ?? "").replace(/\n$/, "");
  } catch {
    // Non-standard children structure — leave codeContent empty.
  }

  const handleCopy = React.useCallback(() => {
    void navigator.clipboard
      .writeText(codeContent)
      .then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
      })
      .catch(() => {});
  }, [codeContent]);

  // erato-email / erato-appointment blocks render a custom component, not a
  // code block — use a plain <div> to avoid inheriting <pre> monospace font
  // and horizontal scroll from message-content-code-block styling.
  try {
    if (
      isCardCodeChild(children, artifact, rules) ||
      isMermaidCodeChild(children)
    ) {
      return (
        <div>
          <BlockCodeContext.Provider value={{ isBlockCode: true, isStreaming }}>
            {children}
          </BlockCodeContext.Provider>
        </div>
      );
    }
  } catch {
    // Children structure didn't match — fall through to default <pre>.
  }

  return (
    <div className="group relative my-4">
      <CollapsibleCodeBlock
        lineCount={codeContent === "" ? 0 : codeContent.split("\n").length}
        disabled={isStreaming}
        surfaceStyle={surfaceStyle}
      >
        <pre
          className={["message-content-code-block", className]
            .filter(Boolean)
            .join(" ")}
          {...props}
        >
          <BlockCodeContext.Provider value={{ isBlockCode: true, isStreaming }}>
            {children}
          </BlockCodeContext.Provider>
        </pre>
      </CollapsibleCodeBlock>
      <button
        type="button"
        onClick={handleCopy}
        aria-label={
          copied
            ? t({ id: "chat.message.code.copied", message: "Copied" })
            : t({ id: "chat.message.code.copy", message: "Copy code" })
        }
        title={
          copied
            ? t({ id: "chat.message.code.copied", message: "Copied" })
            : t({ id: "chat.message.code.copy", message: "Copy code" })
        }
        className="absolute right-2 top-2 z-10 flex items-center justify-center rounded border border-theme-border bg-theme-bg-secondary p-1 text-theme-fg-muted opacity-0 transition-opacity hover:bg-theme-bg-tertiary hover:text-theme-fg-primary focus:opacity-100 group-hover:opacity-100 no-hover:opacity-100"
      >
        {copied ? (
          <CheckIcon className="size-3.5 text-theme-success-fg" />
        ) : (
          <CopyIcon className="size-3.5" />
        )}
      </button>
    </div>
  );
}

function MarkdownCode({
  node: _node,
  className,
  children,
  ...props
}: MarkdownCodeProps) {
  const { isBlockCode, isStreaming } = React.useContext(BlockCodeContext);
  const artifact = React.useContext(HostArtifactContext);
  const wordHistory = React.useContext(WordHistoryContext);
  const rules = fenceRulesFor(artifact, wordHistory);
  const codeContent = String(children).replace(/\n$/, "");
  const match = /language-([\w-]+)/.exec(className ?? "");
  const language = match ? match[1] : "";
  const emailBlock = classifyEratoEmailBlock(
    language,
    artifact,
    codeContent,
    rules,
  );

  if (isBlockCode && emailBlock.isEmail) {
    return (
      <EratoEmailSuggestion
        content={codeContent}
        isHtml={emailBlock.isHtml}
        isStreaming={isStreaming}
      />
    );
  }

  if (isBlockCode && isEratoAppointmentLanguage(language)) {
    return <EratoAppointmentBlock content={codeContent} />;
  }

  if (isBlockCode && wordHistory && WORD_HISTORY_FENCES.has(language)) {
    // An echoed plan beside the accepted submission's card would show it twice.
    if (language === WORD_PLAN_FENCE && wordHistory.planAccepted) return null;
    return (
      <React.Suspense fallback={null}>
        <WordHistoryFenceCard
          language={language}
          content={codeContent}
          previousUserMessage={wordHistory.previousUserMessage}
        />
      </React.Suspense>
    );
  }

  if (isBlockCode && rules.isHostCardLanguage(language)) {
    // An accepted submission replaces the echoed fence to avoid a second actionable card.
    if (submittedCardsOf(artifact).some((card) => card.language === language))
      return null;
    return <HostCardBlock language={language} content={codeContent} />;
  }

  if (isBlockCode && isMermaidLanguage(language)) {
    return <MermaidBlock content={codeContent} isStreaming={isStreaming} />;
  }

  if (isBlockCode) {
    return (
      <SyntaxHighlightedCode
        code={codeContent}
        language={language}
        surface="hoisted"
      />
    );
  }

  return (
    <code
      className={[INLINE_CODE_CLASS_NAME, className].filter(Boolean).join(" ")}
      {...props}
    >
      {children}
    </code>
  );
}

const getPreviewUrl = (
  file: Pick<FileUploadItem, "preview_url">,
): string | undefined =>
  typeof file.preview_url === "string" ? file.preview_url : undefined;

const isImageFile = (file: FileUploadItem): boolean =>
  // eslint-disable-next-line lingui/no-unlocalized-strings
  file.file_capability.operations.includes("analyze_image") ||
  FileTypeUtil.getFileTypeFromMetadata(
    file.filename,
    file.file_capability.mime_types[0] ?? "",
  ) === "image";

// eslint-disable-next-line lingui/no-unlocalized-strings -- URL scheme
const ERATO_MENTION_SCHEME = "erato-mention://";

/**
 * Rewrites each resolved `@Name` token into a markdown link on an
 * `erato-mention://<id>` URL, following the `autolinkEratoFiles` pattern of
 * preprocessing the source text and letting the `a` component override give
 * the token its real rendering (a highlight pill, not a link). Ranges come
 * from `findMentionRanges` over the raw text — the same reading the composer
 * highlight and the submitted ids use — never a bare `@word` regex.
 */
const linkAssistantMentions = (
  text: string,
  mentions: AssistantMention[],
): string => {
  const ranges = findMentionRanges(text, mentions);
  if (ranges.length === 0) {
    return text;
  }

  let result = "";
  let cursor = 0;
  for (const range of ranges) {
    // Escape link-text delimiters so a bracketed assistant name cannot break
    // out of the link syntax.
    const token = text
      .slice(range.start, range.end)
      .replace(/([\\[\]])/g, "\\$1");
    result += text.slice(cursor, range.start);
    result += `[${token}](${ERATO_MENTION_SCHEME}${range.id})`;
    cursor = range.end;
  }
  result += text.slice(cursor);
  return result;
};

const autolinkEratoFiles = (text: string): string => {
  // eslint-disable-next-line lingui/no-unlocalized-strings
  if (!text.includes("erato-file://")) {
    return text;
  }

  return text.replace(ERATO_FILE_URL_REGEX, (match, offset) => {
    const prevChar = text.charAt(offset - 1);
    if (prevChar === "(") {
      return match;
    }
    return `[${t({ id: "chat.message.link.fallback", message: "Link" })}](${match})`;
  });
};

// Both remark and the HTML sanitizer can add the clobber-protection prefix.
const FOOTNOTE_DEFINITION_ID_REGEX = /^(?:user-content-)*fn-(.+)$/;
const FOOTNOTE_REFERENCE_ID_REGEX = /^(?:user-content-)*fnref-(.+)$/;

const rewriteFootnoteValue = (
  value: string | undefined,
  messageId: string | undefined,
): string | undefined => {
  if (!value || !messageId) {
    return value;
  }

  const isHashLink = value.startsWith("#");
  const rawValue = isHashLink ? value.slice(1) : value;

  const definitionMatch = rawValue.match(FOOTNOTE_DEFINITION_ID_REGEX);
  if (definitionMatch) {
    const scopedId = `message-${messageId}-fn-${definitionMatch[1]}`;
    return isHashLink ? `#${scopedId}` : scopedId;
  }

  const referenceMatch = rawValue.match(FOOTNOTE_REFERENCE_ID_REGEX);
  if (referenceMatch) {
    const scopedId = `message-${messageId}-fnref-${referenceMatch[1]}`;
    return isHashLink ? `#${scopedId}` : scopedId;
  }

  return value;
};

/**
 * The wait of a task's own call, in the task's chat, can be ended there as it
 * can from the parent's slot (ERMAIN-1165). A chat the user took over makes
 * its own calls, which this leaves alone, and a chat the viewer cannot edit
 * (archived, or not theirs) offers no stop.
 */
function TaskCallStopWaiting({
  chatId,
  attemptId,
  focusNotice,
}: {
  chatId: string;
  attemptId: string;
  focusNotice: () => void;
}) {
  const { data: chat } = useChatDetail({ pathParams: { chatId } });
  const canEdit = useChatCanEdit(chatId);
  const isTaskCall =
    chat !== undefined && isDelegatedRun(chat) && !chat.adopted_at && canEdit;
  return isTaskCall ? (
    <StopWaitingAction attemptId={attemptId} focusItem={focusNotice} />
  ) : null;
}

/**
 * A turn parked on a client tool call. A call whose review the Erato desktop
 * app shows gets its item in the approval slot, inside a card shell this
 * notice owns, as `McpToolApprovalCard` does for its items; any other call
 * says what the turn waits for. While a row names a call that has ended, one of the chat's
 * calls can already be in review: the row is refetched when the turn parks
 * again, and nothing here may act on the ended call meanwhile.
 */
function ClientToolPendingNotice({
  messageId,
  toolCallId,
  toolName,
  attemptId,
  readOnly,
}: {
  messageId: string | undefined;
  toolCallId: string;
  toolName: string | undefined;
  attemptId: string;
  readOnly: boolean;
}) {
  const key = messageId ? reviewLinkKey(messageId, toolCallId) : undefined;
  const link = useSidecarReviewLinks((state) =>
    key ? state.links[key] : undefined,
  );
  const chatId = useOptionalChatSession()?.currentChatId ?? undefined;
  const chatInReview = useSidecarReviewStore(
    (state) => chatId !== undefined && state.waitingByChatId.has(chatId),
  );
  // Takes the focus of the stop button once a stopped wait takes it away.
  const noticeRef = React.useRef<HTMLDivElement | null>(null);
  const focusNotice = React.useCallback(() => {
    noticeRef.current?.focus({ preventScroll: true });
  }, []);
  const notice =
    key && link ? (
      <div
        className={APPROVAL_CARD_SHELL_CLASS}
        data-testid="sidecar-review-card"
      >
        <SidecarReviewItem linkKey={key} link={link} toolName={toolName} />
      </div>
    ) : (
      <Alert type="info" role="status" geometryVariant="message">
        {chatInReview
          ? t`Ready for review in the Erato desktop app`
          : t`This response is waiting for a connected app. You can leave this chat and return later.`}
      </Alert>
    );
  if (!chatId || readOnly) {
    return notice;
  }
  return (
    <div ref={noticeRef} tabIndex={-1} className="focus-ring space-y-2">
      {notice}
      <TaskCallStopWaiting
        chatId={chatId}
        attemptId={attemptId}
        focusNotice={focusNotice}
      />
    </div>
  );
}

const isRenderableContentPart = (part: ContentPart): boolean =>
  part.content_type === "text" ||
  part.content_type === "spoken" ||
  part.content_type === "reasoning" ||
  part.content_type === "tool_use" ||
  part.content_type === "tool_approval_request" ||
  part.content_type === "client_tool_pending" ||
  part.content_type === "image" ||
  part.content_type === "image_file_pointer" ||
  part.content_type === "audio_file_pointer";

// Outside Word, the accepted submission stays as the one trace step that says
// what was proposed; a row saved before proposal labels folds as before.
const isWordProposalStep = (part: ContentPart): boolean =>
  part.content_type === "tool_use" &&
  isAcceptedWordSubmission(part) &&
  ownProposalOf(part.display?.label, part.input) !== undefined;

const contentPartToImage = (
  part: ContentPart,
  index: number,
): UiImagePart | null => {
  if (part.content_type === "image") {
    return {
      type: "image",
      src: `data:image/png;base64,${part.base64_data}`,
      id: `image-base64-${index}`,
    };
  }

  if (part.content_type === "image_file_pointer") {
    return {
      type: "image",
      src: part.preview_url ?? part.download_url ?? "",
      id: part.file_upload_id,
      fileUploadId: part.file_upload_id,
    };
  }

  return null;
};

const MARKDOWN_IMAGE_STYLE = {
  maxWidth: "var(--theme-layout-chat-image-preview-max-width)",
  maxHeight: "var(--theme-layout-chat-image-preview-max-height)",
} as const;
const UNRESOLVED_IMAGE_ANCHOR = "#unresolved-link";

/** A deep-link anchor, accepted as either "?page=4" or the "#page=4" form. */
const getAnchorParam = (urlObj: URL, name: string): string | null => {
  const query = urlObj.searchParams.get(name);
  if (query) {
    return query;
  }
  // eslint-disable-next-line lingui/no-unlocalized-strings
  const hashMatch = urlObj.hash.match(new RegExp(`^#${name}=(\\d+)$`));
  return hashMatch ? hashMatch[1] : null;
};

/**
 * Every id a decision part can be found by. The generated schema loses the type
 * of the optional ones, so they are read through a narrowing accessor.
 */
const decisionKeys = (part: ContentPart): string[] => {
  const decided = part as unknown as {
    tool_call_id?: string;
    approval_id?: string | null;
    child_chat_id?: string | null;
  };
  return [
    decided.tool_call_id,
    decided.approval_id,
    decided.child_chat_id,
  ].filter((key): key is string => typeof key === "string" && key.length > 0);
};

/** A map in which an id like `__proto__` or `constructor` is just a key. */
const noPrototype = <T,>(): Record<string, T> =>
  Object.create(null) as Record<string, T>;

/** The decision a decision part records, or nothing for any other part. */
const toolDecisionOf = (part: ContentPart): ToolDecision | undefined => {
  if (part.content_type === "tool_approval") {
    return {
      status: "approved",
      alwaysAllow: part.always_allow === true,
      ...(part.covers ? { covers: part.covers } : {}),
      ...(part.voice ? { byVoice: true } : {}),
    };
  }
  if (part.content_type === "tool_rejection") {
    const { reason } = part as unknown as { reason?: string | null };
    return {
      status: "denied",
      neverAllow: part.never_allow === true,
      withdrawn: reason === "withdrawn",
      changeRequested: reason === "change_requested",
      ...(part.voice ? { byVoice: true } : {}),
    };
  }
  return undefined;
};

type ResolvedEratoFileLink = {
  previewFile: FileUploadItem;
  resolvedHref: string;
};

interface MarkdownMessageContextValue {
  messageId?: string;
  isStreaming: boolean;
  mentionedAssistants?: AssistantMention[];
  resolveEratoFileLink: (url: string) => ResolvedEratoFileLink | null;
  onFileLinkPreview?: (file: FileUploadItem) => void;
  onImageClick?: (image: UiImagePart) => void;
  previewInlineImages: boolean;
  imageAdvisory: string | null;
  generatedImageFileIds: ReadonlySet<string>;
  filesById: Record<string, FileUploadItem>;
  /** The images of calls whose view shows, which show as file chips. */
  chippedFileIds: ReadonlySet<string>;
}

// The markdown overrides live at module level so React keeps their elements
// across re-renders (a new function per render is a new element type, which
// remounts it); the per-message values they read come through this context.
const MarkdownMessageContext = React.createContext<MarkdownMessageContextValue>(
  {
    isStreaming: false,
    resolveEratoFileLink: () => null,
    previewInlineImages: false,
    imageAdvisory: null,
    generatedImageFileIds: new Set(),
    filesById: {},
    chippedFileIds: new Set(),
  },
);

const MarkdownLinkContext = React.createContext(false);

/**
 * Whether a Markdown element holds an image that shows as a file chip, as an
 * answer's image of a file the call's view already shows does.
 */
const holdsChippedImage = (
  node: unknown,
  chippedFileIds: ReadonlySet<string>,
): boolean =>
  chippedFileIds.size > 0 &&
  ((node as { children?: unknown[] } | undefined)?.children ?? []).some(
    (child) => {
      const { tagName, properties } = child as {
        tagName?: string;
        properties?: { src?: unknown };
      };
      const fileId =
        typeof properties?.src === "string"
          ? eratoFileIdOf(properties.src)
          : null;
      return tagName === "img" && !!fileId && chippedFileIds.has(fileId);
    },
  );

type MarkdownElementProps<Tag extends React.ElementType> =
  React.ComponentPropsWithoutRef<Tag> & { node?: unknown };

function MarkdownLink({
  href,
  id,
  children,
  node: _node,
  ...props
}: MarkdownElementProps<"a">) {
  const {
    mentionedAssistants,
    messageId,
    resolveEratoFileLink,
    onFileLinkPreview,
  } = React.useContext(MarkdownMessageContext);
  if (href?.startsWith(ERATO_MENTION_SCHEME)) {
    const mentionId = href.slice(ERATO_MENTION_SCHEME.length);
    const mention = mentionedAssistants?.find(
      (candidate) => candidate.id === mentionId,
    );
    // Only ids this message actually mentions get the pill; a hand-typed
    // erato-mention link degrades to its plain text.
    if (!mention) {
      return <>{children}</>;
    }
    // Not a link: the token's meaning is "this run of text addressed that
    // assistant", so it renders as the same pill the composer backdrop
    // paints — same tone tokens, same inset outline.
    return (
      <span
        className="rounded-[var(--theme-radius-control)] bg-theme-info-bg box-decoration-clone shadow-[inset_0_0_0_1px_var(--theme-info-border)]"
        data-mention-id={mentionId}
        data-testid="message-assistant-mention"
      >
        {children}
      </span>
    );
  }
  const rewrittenHref = rewriteFootnoteValue(href, messageId);
  const rewrittenId = rewriteFootnoteValue(id, messageId);
  const isHashLink = rewrittenHref?.startsWith("#") ?? false;
  const resolvedEratoFile = rewrittenHref
    ? resolveEratoFileLink(rewrittenHref)
    : null;
  const finalHref =
    resolvedEratoFile?.resolvedHref ?? rewrittenHref ?? "#missing-link-target";

  return (
    <a
      href={finalHref}
      id={rewrittenId}
      target={isHashLink || resolvedEratoFile ? undefined : "_blank"}
      rel={isHashLink || resolvedEratoFile ? undefined : "noopener noreferrer"}
      className="text-theme-fg-accent underline hover:opacity-80"
      onClick={(event) => {
        if (!resolvedEratoFile) {
          return;
        }

        event.preventDefault();
        onFileLinkPreview?.(resolvedEratoFile.previewFile);
      }}
      {...props}
      data-footnote-ref={
        // rehype-raw converts the generated boolean attribute to "".
        "data-footnote-ref" in props ? true : undefined
      }
    >
      <MarkdownLinkContext.Provider value={true}>
        {children}
      </MarkdownLinkContext.Provider>
    </a>
  );
}

function MarkdownImage({
  src,
  alt,
  node: _node,
  ...props
}: MarkdownElementProps<"img">) {
  const {
    resolveEratoFileLink,
    onFileLinkPreview,
    onImageClick,
    previewInlineImages,
    imageAdvisory,
    generatedImageFileIds,
    filesById,
    chippedFileIds,
  } = React.useContext(MarkdownMessageContext);
  const isInsideLink = React.useContext(MarkdownLinkContext);
  const imageId = React.useId();
  const fileId = src ? eratoFileIdOf(src) : null;
  if (fileId && chippedFileIds.has(fileId)) {
    // The call's view already shows what the image holds: the same chip as
    // under the view instead of a second full image.
    return (
      <McpAppViewFiles
        fileIds={[fileId]}
        filesById={filesById}
        onFilePreview={onFileLinkPreview}
      />
    );
  }
  const resolvedEratoFile = src ? resolveEratoFileLink(src) : null;
  const isEratoFileImageUrl =
    // eslint-disable-next-line lingui/no-unlocalized-strings
    typeof src === "string" ? src.startsWith("erato-file://") : false;
  const isEratoFileImage =
    resolvedEratoFile && isImageFile(resolvedEratoFile.previewFile);
  const unresolvedSrc =
    isEratoFileImageUrl && !resolvedEratoFile
      ? `${src}${UNRESOLVED_IMAGE_ANCHOR}`
      : src;
  const resolvedSrc = resolvedEratoFile?.resolvedHref ?? unresolvedSrc ?? "";

  if (!isEratoFileImage) {
    if (resolvedEratoFile) {
      // Preserve link resolution for known non-image attachments.
      return (
        <a
          href={resolvedSrc}
          target="_blank"
          rel="noopener noreferrer"
          className="text-theme-fg-accent underline hover:opacity-80"
          onClick={(event) => {
            if (!onFileLinkPreview) {
              return;
            }

            event.preventDefault();
            onFileLinkPreview(resolvedEratoFile.previewFile);
          }}
        >
          {typeof alt === "string"
            ? alt
            : t({
                id: "chat.message.image.fallback_alt",
                message: "Image",
              })}
        </a>
      );
    }

    if (isEratoFileImageUrl) {
      return (
        <a
          href={unresolvedSrc ?? UNRESOLVED_IMAGE_ANCHOR}
          target="_blank"
          rel="noopener noreferrer"
          className="text-theme-fg-accent underline hover:opacity-80"
        >
          {typeof alt === "string"
            ? alt
            : t({
                id: "chat.message.image.fallback_alt",
                message: "Image",
              })}
        </a>
      );
    }

    const imageElement = (
      <img src={resolvedSrc} alt={alt ?? ""} loading="lazy" {...props} />
    );

    if (
      !previewInlineImages ||
      !onImageClick ||
      isInsideLink ||
      !resolvedSrc.trim()
    ) {
      return imageElement;
    }

    const imageLabel = alt?.trim();
    return (
      <button
        type="button"
        className="focus-ring-tight inline-block max-w-full cursor-zoom-in border-0 bg-transparent p-0 align-middle"
        aria-label={
          imageLabel
            ? t({
                id: "ui.imagePreview.openWithAlt",
                message: `Open image preview: ${imageLabel}`,
              })
            : t({
                id: "ui.imagePreview.open",
                message: "Open image preview",
              })
        }
        onClick={(event) => {
          // ModalBase restores focus to the opener, even in browsers that
          // leave buttons unfocused on mouse clicks.
          event.currentTarget.focus({ preventScroll: true });
          onImageClick({ type: "image", src: resolvedSrc, id: imageId });
        }}
      >
        {imageElement}
      </button>
    );
  }

  const imagePart: UiImagePart = {
    type: "image" as const,
    src: resolvedSrc,
    id: resolvedEratoFile.previewFile.id,
    fileUploadId: resolvedEratoFile.previewFile.id,
  };
  const shouldShowInlineImageAdvisory =
    !!imageAdvisory &&
    !!imagePart.fileUploadId &&
    generatedImageFileIds.has(imagePart.fileUploadId);

  const imageElement = (
    <img
      src={resolvedSrc}
      alt={typeof alt === "string" ? alt : ""}
      loading="lazy"
      className="w-full rounded-lg border object-contain [border-color:var(--theme-border-media)]"
      style={MARKDOWN_IMAGE_STYLE}
      {...props}
    />
  );

  const advisoryElement = shouldShowInlineImageAdvisory ? (
    <span className="mt-2 block text-xs text-theme-fg-muted">
      {imageAdvisory}
    </span>
  ) : null;

  if (onImageClick && !isInsideLink) {
    return (
      <>
        <button
          type="button"
          className={clsx(
            "block w-full cursor-pointer border-0 bg-transparent p-0",
            shouldShowInlineImageAdvisory ? "mt-4" : "my-4",
          )}
          onClick={() =>
            onImageClick({
              ...imagePart,
              src: imagePart.src,
            })
          }
        >
          {imageElement}
        </button>
        {advisoryElement}
      </>
    );
  }

  return (
    <>
      {imageElement}
      {advisoryElement}
    </>
  );
}

function MarkdownListItem({
  children,
  id,
  node: _node,
  ...props
}: MarkdownElementProps<"li">) {
  const { messageId } = React.useContext(MarkdownMessageContext);
  return (
    <li
      className="my-1 text-theme-fg-primary"
      id={rewriteFootnoteValue(id, messageId)}
      {...props}
    >
      {children}
    </li>
  );
}

function MarkdownParagraph({
  children,
  node,
  ...props
}: MarkdownElementProps<"p">) {
  const { isStreaming, chippedFileIds } = React.useContext(
    MarkdownMessageContext,
  );
  // A file chip is a block, which a paragraph cannot hold.
  if (holdsChippedImage(node, chippedFileIds)) {
    return (
      <div className="mb-4 text-theme-fg-primary last:mb-0" {...props}>
        {children}
      </div>
    );
  }
  // A streamed paragraph holding only an unfinished emphasis or code marker.
  if (
    isStreaming &&
    typeof children === "string" &&
    children.match(/^(\*{1,2}|_{1,2}|~{1,2}|`{1,3})[^*_~`]*$/)
  ) {
    return (
      <span className="whitespace-pre-wrap text-theme-fg-primary" {...props}>
        {children}
      </span>
    );
  }
  return (
    <p className="mb-4 text-theme-fg-primary last:mb-0" {...props}>
      {children}
    </p>
  );
}

function ExplainAnswer({
  text,
  isStreaming,
}: {
  text: string;
  isStreaming: boolean;
}) {
  const content = React.useMemo<ContentPart[]>(
    () => [{ content_type: "text", text }],
    [text],
  );
  return <MessageContent content={content} isStreaming={isStreaming} />;
}

const renderExplainAnswer: RenderExplainAnswer = (text, isStreaming) => (
  <ExplainAnswer text={text} isStreaming={isStreaming} />
);

/** Where `rehypeMessageTextBlocks` put the Explain card of this message. */
function MarkdownExplainSlot() {
  const { messageId } = React.useContext(MarkdownMessageContext);
  return messageId ? (
    <MessageExplainCard
      messageId={messageId}
      renderAnswer={renderExplainAnswer}
    />
  ) : null;
}

function MarkdownCitation({ sources }: { sources: CitationSource[] }) {
  const { resolveEratoFileLink, onFileLinkPreview } = React.useContext(
    MarkdownMessageContext,
  );
  const items = toCitationItems(sources, {
    resolve: (href) => {
      const resolved = resolveEratoFileLink(href);
      if (!resolved) return null;
      const { previewFile } = resolved;
      return {
        title: previewFile.filename,
        open: onFileLinkPreview
          ? () => onFileLinkPreview(previewFile)
          : undefined,
      };
    },
  });
  return <CitationChip items={items} />;
}

const MARKDOWN_COMPONENTS: Partial<Components> = {
  ...({ [EXPLAIN_SLOT_TAG]: MarkdownExplainSlot } as Partial<Components>),
  pre: MarkdownPre,
  code: MarkdownCode,
  a: MarkdownLink,
  img: MarkdownImage,
  // Custom table styling
  table({ children, node: _node, ...props }) {
    return (
      <div className="my-4 overflow-x-auto">
        <table className="min-w-full divide-y divide-theme-border" {...props}>
          {children}
        </table>
      </div>
    );
  },
  // Table header
  th({ children, node: _node, ...props }) {
    return (
      <th
        className="bg-theme-bg-secondary px-4 py-2 text-left text-sm font-medium text-theme-fg-primary"
        {...props}
      >
        {children}
      </th>
    );
  },
  // Table cell
  td({ children, node: _node, ...props }) {
    return (
      <td
        className="border-t border-theme-border px-4 py-2 text-sm text-theme-fg-secondary"
        {...props}
      >
        {children}
      </td>
    );
  },
  // Headers
  h1({ children, node: _node, ...props }) {
    return (
      <h1
        className="mb-4 mt-6 font-heading-bold text-2xl font-bold text-theme-fg-primary"
        {...props}
      >
        {children}
      </h1>
    );
  },
  h2({ children, node: _node, ...props }) {
    return (
      <h2
        className="mb-3 mt-5 font-heading text-xl font-semibold text-theme-fg-primary"
        {...props}
      >
        {children}
      </h2>
    );
  },
  h3({ children, node: _node, ...props }) {
    return (
      <h3
        className="mb-2 mt-4 font-heading text-lg font-semibold text-theme-fg-primary"
        {...props}
      >
        {children}
      </h3>
    );
  },
  // Blockquote
  blockquote({ children, node: _node, ...props }) {
    return (
      <blockquote
        className="my-4 border-l-4 border-theme-border pl-4 italic text-theme-fg-secondary"
        {...props}
      >
        {children}
      </blockquote>
    );
  },
  // Lists
  ul({ children, node: _node, ...props }) {
    return (
      <ul className="my-3 list-disc pl-6 text-theme-fg-primary" {...props}>
        {children}
      </ul>
    );
  },
  ol({ children, node: _node, ...props }) {
    return (
      <ol className="my-3 list-decimal pl-6 text-theme-fg-primary" {...props}>
        {children}
      </ol>
    );
  },
  li: MarkdownListItem,
  // Horizontal rule
  hr({ node: _node, ...props }) {
    return <hr className="my-6 border-theme-border" {...props} />;
  },
  // Strong/Bold
  strong({ children, node: _node, ...props }) {
    return (
      <strong
        className="font-body-semibold font-semibold text-theme-fg-primary"
        {...props}
      >
        {children}
      </strong>
    );
  },
  // Emphasis/Italic
  em({ children, node: _node, ...props }) {
    return (
      <em className="italic" {...props}>
        {children}
      </em>
    );
  },
  p: MarkdownParagraph,
  // Footnote references - render as inline instead of superscript
  span({ children, node, ...props }) {
    const sources = citationSourcesOf(node?.properties);
    if (sources) return <MarkdownCitation sources={sources} />;
    return <span {...props}>{children}</span>;
  },
  sup({ children, node: _node, ...props }) {
    return (
      <span className="inline" {...props}>
        {children}
      </span>
    );
  },
  // Custom footnotes section with translated heading
  section({ children, node, ...props }) {
    // Check if this is the footnotes section
    // react-markdown may pass data-footnotes in different ways
    const sectionProps = props as Record<string, unknown>;
    const isFootnotes =
      sectionProps["data-footnotes"] === "" ||
      sectionProps["data-footnotes"] === "true" ||
      sectionProps["data-footnotes"] === true ||
      sectionProps["dataFootnotes"] === "true" ||
      sectionProps["dataFootnotes"] === true ||
      // Also check the node properties from the AST
      (node?.properties as Record<string, unknown> | undefined)?.[
        "dataFootnotes"
      ] === true;

    if (isFootnotes) {
      return (
        <section
          className="mt-6 border-t border-theme-border pt-4"
          data-footnotes="true"
        >
          <h2
            id="user-content-footnote-label"
            className="mb-3 font-heading text-lg font-semibold text-theme-fg-primary"
          >
            {t({ id: "chat.message.footnotes", message: "Footnotes" })}
          </h2>
          {/* Filter out the auto-generated h2 from children */}
          {React.Children.toArray(children).filter(
            (child) =>
              !React.isValidElement(child) ||
              (child.type !== "h2" &&
                (child.props as { id?: string }).id !==
                  "user-content-footnote-label"),
          )}
        </section>
      );
    }

    return <section {...props}>{children}</section>;
  },
};

/** One shared default, so a message without files keeps a stable markdown context. */
const NO_FILES: Record<string, FileUploadItem> = {};

export const MessageContent = memo(function MessageContent({
  content: messageContent,
  messageId,
  isStreaming = false,
  showRaw = false,
  onImageClick,
  previewInlineImages = false,
  filesById = NO_FILES,
  onFileLinkPreview,
  preserveSoftLineBreaks = false,
  createdAt,
  updatedAt,
  hasError = false,
  hostArtifact: hostArtifactProp,
  outlookArtifact,
  mentionedAssistants,
  taskResult,
  readOnly = false,
}: MessageContentProps) {
  // The deprecated prop is honored as a fallback for one release; every
  // artifact-driven path below reads this single resolved value.
  const hostArtifact = hostArtifactProp ?? outlookArtifact;
  const wordHistory = useWordHistoryMessage(messageId, hostArtifact);
  // Outside Word the reads and submissions of an accepted plan fold into one
  // read-only card; rejected attempts stay in the trace.
  const showsWordPlan =
    !!wordHistory && messageContent.some(isWordSubmitPlanPart);
  const foldsWordPlan =
    showsWordPlan && messageContent.some(isAcceptedWordSubmission);
  // A Word change whose every part the user makes by hand lists them, in the pane and outside it.
  const nothingToApply = React.useMemo(
    () => !!wordNothingToApplyReceipt(messageContent),
    [messageContent],
  );
  // Other hosts' changes with nothing to apply have no outcome row: the host's note lists them.
  const NothingToApplyNote = componentRegistry.NothingToApplyNote;
  const nothingToApplyCalls = React.useMemo(
    () => (NothingToApplyNote ? nothingToApplyCallsOf(messageContent) : []),
    [NothingToApplyNote, messageContent],
  );
  const wordHistoryRendering = React.useMemo(
    () => wordHistory && { ...wordHistory, planAccepted: foldsWordPlan },
    [wordHistory, foldsWordPlan],
  );
  const content = React.useMemo(
    () =>
      foldsWordPlan
        ? messageContent.filter(
            (part) => !isWordPlanToolPart(part) || isWordProposalStep(part),
          )
        : messageContent,
    [foldsWordPlan, messageContent],
  );
  const imageAdvisory = useOptionalTranslation("chat.message.image_advisory");
  const followsConversation = useSpeechPlayback(
    (state) => state.conversational,
  );
  const writtenStart = React.useMemo(
    () => (followsConversation ? writtenAnswerStart(content) : -1),
    [followsConversation, content],
  );
  const { maskReasoningText } = useTraceFeature();
  const { style: citationStyle } = useCitationsFeature();
  const textActions = useMessageTextActionsFeature();
  // The markers are what the toolbar on marked text recognises as the text of
  // a finished message, so a streaming answer and a shared view carry none.
  const marksTextBlocks =
    !!messageId &&
    !isStreaming &&
    !readOnly &&
    (textActions.quoteEnabled || textActions.explainEnabled);
  const explainAnchor = useMessageExplainStore((state) =>
    messageId !== undefined && state.card?.messageId === messageId
      ? state.card.anchor
      : null,
  );
  const closeExplain = useMessageExplainStore((state) => state.close);
  const rootRef = React.useRef<HTMLElement>(null);
  useExplainPassageHighlight(rootRef, showRaw ? null : explainAnchor);
  React.useEffect(() => {
    if (showRaw && explainAnchor) {
      closeExplain();
    }
  }, [showRaw, explainAnchor, closeExplain]);
  const freshToolDecisions = React.useMemo<Record<string, ToolDecision>>(
    () =>
      content.reduce<Record<string, ToolDecision>>((decisions, part) => {
        const decision = toolDecisionOf(part);
        if (decision === undefined) {
          return decisions;
        }
        // Under every id the step that should show the decision may carry: the
        // gated call, the approval the decision answered, or the child chat it
        // was taken on. A parked child's slot and its approval share an id; a
        // plan item's do not.
        decisionKeys(part).forEach((key) => {
          decisions[key] = decision;
        });
        return decisions;
      }, noPrototype<ToolDecision>()),
    [content],
  );
  // Keeps identity until a decision changes, so finished traces skip.
  const toolDecisions = useStableEntries(freshToolDecisions, shallowEqual);

  // Each submitted card with the index of the call it shows, in call order:
  // it is drawn after the step that made the call.
  const submittedCards = React.useMemo(() => {
    const cards = submittedCardsOf(hostArtifact);
    if (cards.length === 0) return [];
    const rules = fenceRulesFor(hostArtifact ?? null);
    return cards
      .filter((card) => rules.isHostCardLanguage(card.language))
      .flatMap((card) => {
        const index = content.findIndex(
          (part) =>
            part.content_type === "tool_use" &&
            part.tool_call_id === card.toolCallId &&
            (card.pending === true || part.status === "success"),
        );
        return index === -1 ? [] : [{ card, index }];
      })
      .sort((left, right) => left.index - right.index);
  }, [content, hostArtifact]);

  const chainedOutcomes = React.useMemo(
    () =>
      chainedApplyOutcomesOf(
        messageContent,
        toolDecisions,
        new Set(submittedCards.map(({ card }) => card.toolCallId)),
      ),
    [messageContent, toolDecisions, submittedCards],
  );

  // A waiting task's item settles with its slot: the last `tool_use` of the
  // parent's call, as the server reads it.
  const slotStatuses = React.useMemo(() => {
    const statuses: Record<string, string | undefined> = {};
    content.forEach((part) => {
      if (part.content_type === "tool_use" && part.tool_call_id) {
        statuses[part.tool_call_id] = part.status;
      }
    });
    return statuses;
  }, [content]);

  const waitingCall = React.useMemo(() => waitingCallOf(content), [content]);
  // The trace step of the waiting call says it waits, and on what: a review
  // in the Erato desktop app is known by the link the review left, which a
  // reload keeps, under the key the notice reads. The link's state says
  // whether the review is open or asked for again, or ended and waits for
  // Ask again, as the slot item says it.
  const waitingCallId = waitingCall?.tool_call_id;
  const waitingCallReview = useSidecarReviewLinks(
    (state): SidecarReviewLink["state"] | undefined => {
      if (messageId === undefined || waitingCallId === undefined) {
        return undefined;
      }
      // A call that has no review has no link under its key.
      const key = reviewLinkKey(messageId, waitingCallId);
      return Object.hasOwn(state.links, key)
        ? state.links[key].state
        : undefined;
    },
  );
  const traceWaitingCall = React.useMemo(
    () =>
      waitingCallId === undefined
        ? undefined
        : { toolCallId: waitingCallId, review: waitingCallReview },
    [waitingCallId, waitingCallReview],
  );

  // Each stop by the index of its request. Only the last stop can still wait
  // on tasks: an earlier one was carried onto a later one or settled.
  const approvalStops = React.useMemo(() => {
    const stops = new Map<number, ApprovalStopState>();
    const lastIndex = content.findLastIndex(
      (part) => part.content_type === "tool_approval_request",
    );
    content.forEach((part, index) => {
      if (part.content_type === "tool_approval_request") {
        stops.set(
          index,
          approvalStopState(part, content.slice(index + 1), {
            slots: slotStatuses,
            isLastStop: index === lastIndex,
          }),
        );
      }
    });
    return stops;
  }, [content, slotStatuses]);
  const lastStop = React.useMemo(():
    | { index: number; state: ApprovalStopState }
    | undefined => {
    const last = [...approvalStops].at(-1);
    return last && { index: last[0], state: last[1] };
  }, [approvalStops]);

  const waitingHosts = React.useMemo(
    () =>
      Object.fromEntries(
        (lastStop?.state.waiting ?? []).map((item) => [
          item.tool_call_id,
          item.child?.waiting_for?.host_context,
        ]),
      ),
    [lastStop],
  );

  // Tasks of this turn that stopped while nothing here shows them: the turn
  // was stopped, also with Stop at the tool-call limit, or it ended on an
  // error. Only the last stop counts, as on the server: an earlier one is
  // settled.
  const tasksWaitingElsewhere = React.useMemo(() => {
    if (isStreaming) {
      return [];
    }
    const covered = new Set<string>();
    [
      ...(lastStop?.state.open ?? []),
      ...(lastStop?.state.waiting ?? []),
    ].forEach((item) => {
      if (item.child) {
        covered.add(item.child.child_chat_id);
      }
    });
    return content.flatMap((part) => {
      if (
        part.content_type !== "tool_use" ||
        part.tool_name !== DELEGATE_TASK_TOOL_NAME
      ) {
        return [];
      }
      const envelope = parseDelegationEnvelope(part.output);
      const childChatId = envelope?.delegateChatId;
      if (
        envelope?.status !== "input_required" ||
        childChatId === undefined ||
        covered.has(childChatId)
      ) {
        return [];
      }
      return [
        {
          toolCallId: part.tool_call_id,
          childChatId,
          brief: taskBriefFromInput(part.input, TASK_BRIEF_PREVIEW_CHARS),
          reason: envelope.reason,
        },
      ];
    });
  }, [content, isStreaming, lastStop]);

  // Every task this message started, also while it streams and whatever the
  // task's status: a task's file approval names the task it came from.
  const taskBriefsByChatId = React.useMemo(() => {
    const briefs = new Map<string, string | undefined>();
    for (const part of content) {
      if (
        part.content_type !== "tool_use" ||
        part.tool_name !== DELEGATE_TASK_TOOL_NAME
      )
        continue;
      const childChatId = parseDelegationEnvelope(part.output)?.delegateChatId;
      if (childChatId !== undefined)
        briefs.set(
          childChatId,
          taskBriefFromInput(part.input, TASK_BRIEF_PREVIEW_CHARS),
        );
    }
    return briefs;
  }, [content]);

  // Keyed by value: a new set on every streamed chunk would re-render every
  // finished markdown block through the markdown context.
  const generatedImageFileIdsKey = React.useMemo(
    () =>
      content
        .flatMap((part) =>
          part.content_type === "image_file_pointer"
            ? [part.file_upload_id]
            : [],
        )
        .join("\n"),
    [content],
  );
  const generatedImageFileIds = React.useMemo(
    () =>
      new Set<string>(
        generatedImageFileIdsKey === ""
          ? []
          : generatedImageFileIdsKey.split("\n"),
      ),
    [generatedImageFileIdsKey],
  );

  // The documents each call returned; its images show in the message. Keyed
  // by value, as above: the trace reads it through a context.
  const toolCallFileIdsKey = React.useMemo(
    () => JSON.stringify([...toolCallFileIds(content)]),
    [content],
  );
  const toolCallFiles = React.useMemo<ToolCallFilesValue>(
    () => ({
      byCall: new Map(JSON.parse(toolCallFileIdsKey) as [string, string[]][]),
      filesById,
      onFilePreview: onFileLinkPreview,
    }),
    [toolCallFileIdsKey, filesById, onFileLinkPreview],
  );

  // Calls whose view shows: their images, which the stored output names as
  // links, show as chips under the view instead of as full images. Their
  // other files are in the call's details, and the message offers those of
  // its answer.
  const [shownViews, setShownViews] = React.useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const markViewShown = React.useCallback((toolCallId: string) => {
    setShownViews((shown) =>
      shown.has(toolCallId) ? shown : new Set(shown).add(toolCallId),
    );
  }, []);
  // Keyed by value: the chipped set below feeds the markdown context, so a new
  // map on every streamed chunk would re-render every finished markdown block.
  const viewFileIdsKey = React.useMemo(() => {
    const byCall: [string, string[]][] = [];
    content.forEach((part) => {
      if (
        part.content_type === "tool_use" &&
        part.tool_call_id &&
        part.result_details?.view
      ) {
        byCall.push([
          part.tool_call_id,
          [
            ...new Set(
              eratoFileIdsIn(part.output).filter((fileId) =>
                generatedImageFileIds.has(fileId),
              ),
            ),
          ],
        ]);
      }
    });
    return JSON.stringify(byCall);
  }, [content, generatedImageFileIds]);
  const viewFileIds = React.useMemo(
    () => new Map(JSON.parse(viewFileIdsKey) as [string, string[]][]),
    [viewFileIdsKey],
  );
  const chippedFileIds = React.useMemo(
    () =>
      new Set(
        [...shownViews].flatMap(
          (toolCallId) => viewFileIds.get(toolCallId) ?? [],
        ),
      ),
    [shownViews, viewFileIds],
  );

  const textReferencedEratoFileIds = React.useMemo(() => {
    const fileIds = new Set<string>();

    content.forEach((part) => {
      if (part.content_type !== "text") {
        return;
      }

      eratoFileIdsInText(part.text).forEach((fileId) => {
        fileIds.add(fileId);
      });
    });

    return fileIds;
  }, [content]);

  const resolveEratoFileLink = React.useCallback(
    (url: string): ResolvedEratoFileLink | null => {
      const fileId = eratoFileIdOf(url);
      if (!fileId) {
        return null;
      }

      try {
        const urlObj = new URL(url);
        if (!(fileId in filesById)) {
          return null;
        }
        const file = filesById[fileId];
        const isUnavailableMissingPermissions =
          file.file_contents_unavailable_missing_permissions;
        const previewUrl = getPreviewUrl(file);

        if (!previewUrl && !isUnavailableMissingPermissions) {
          return null;
        }

        // Which anchor the file's viewer honours: PDFs jump to a page, Teams
        // transcripts to the message ordinal a citation names.
        const filename = file.filename.toLowerCase();
        const anchorName = filename.endsWith(".pdf")
          ? "page"
          : filename.endsWith(".md")
            ? "msg"
            : null;
        const anchorValue = anchorName
          ? getAnchorParam(urlObj, anchorName)
          : null;

        const resolvedHref =
          anchorValue && previewUrl
            ? `${previewUrl}#${anchorName}=${anchorValue}`
            : (previewUrl ?? "#");

        return {
          resolvedHref,
          previewFile:
            anchorValue && previewUrl
              ? {
                  ...file,
                  preview_url: resolvedHref,
                }
              : file,
        };
      } catch (error) {
        console.warn("Failed to parse erato-file:// URL:", url, error);
        return null;
      }
    },
    [filesById],
  );

  const markdownMessage = React.useMemo<MarkdownMessageContextValue>(
    () => ({
      messageId,
      isStreaming,
      mentionedAssistants,
      resolveEratoFileLink,
      onFileLinkPreview,
      onImageClick,
      previewInlineImages,
      imageAdvisory,
      generatedImageFileIds,
      filesById,
      chippedFileIds,
    }),
    [
      messageId,
      isStreaming,
      mentionedAssistants,
      resolveEratoFileLink,
      onFileLinkPreview,
      onImageClick,
      previewInlineImages,
      imageAdvisory,
      generatedImageFileIds,
      filesById,
      chippedFileIds,
    ],
  );

  const renderMarkdown = React.useCallback(
    (text: string, textBlockPrefix?: string, writtenStart = false) => {
      const mentionLinkedText =
        mentionedAssistants && mentionedAssistants.length > 0
          ? linkAssistantMentions(text, mentionedAssistants)
          : text;
      const linkedTextContent = autolinkEratoFiles(mentionLinkedText);

      return (
        <BlockCodeContext.Provider value={{ isBlockCode: false, isStreaming }}>
          <HostArtifactContext.Provider value={hostArtifact ?? null}>
            <WordHistoryContext.Provider value={wordHistoryRendering}>
              <MarkdownMessageContext.Provider value={markdownMessage}>
                <Markdown
                  remarkPlugins={[remarkGfm, remarkMath]}
                  rehypePlugins={[
                    rehypeRaw,
                    [rehypeSanitize, markdownSanitizeSchema],
                    ...(citationStyle === "inline_chips"
                      ? [rehypeCitationChips]
                      : []),
                    rehypeKatex,
                    ...(writtenStart ? [rehypeWrittenStart] : []),
                    ...(textBlockPrefix === undefined
                      ? []
                      : [
                          [
                            rehypeMessageTextBlocks,
                            {
                              prefix: textBlockPrefix,
                              slotAfter: explainAnchor?.endBlock,
                            },
                          ] as NonNullable<
                            MarkdownOptions["rehypePlugins"]
                          >[number],
                        ]),
                  ]}
                  components={MARKDOWN_COMPONENTS}
                  urlTransform={(url, key, node) => {
                    // Sanitization prefixes IDs to prevent DOM clobbering; keep
                    // generated footnote links pointed at those prefixed IDs.
                    if (
                      key === "href" &&
                      url.startsWith("#") &&
                      (node.properties.dataFootnoteRef !== undefined ||
                        node.properties.dataFootnoteBackref !== undefined)
                    ) {
                      return `#user-content-${url.slice(1)}`;
                    }
                    // eslint-disable-next-line lingui/no-unlocalized-strings
                    return url.startsWith("erato-file://") ||
                      url.startsWith(ERATO_MENTION_SCHEME)
                      ? url
                      : defaultUrlTransform(url);
                  }}
                  // Handle incomplete markdown patterns gracefully
                  skipHtml={false}
                  unwrapDisallowed={false}
                >
                  {linkedTextContent}
                </Markdown>
              </MarkdownMessageContext.Provider>
            </WordHistoryContext.Provider>
          </HostArtifactContext.Provider>
        </BlockCodeContext.Provider>
      );
    },
    [
      mentionedAssistants,
      isStreaming,
      hostArtifact,
      wordHistoryRendering,
      markdownMessage,
      explainAnchor?.endBlock,
      citationStyle,
    ],
  );

  // Whole-body fallback: a `"body"`-mode facet response whose email the model
  // emitted with NO fence at all (common with newer models) — there's no code
  // block for the tolerant tag-matching to catch, so treat the message text
  // itself as the insert/replace artifact. Gated to completed messages and to
  // `renderMode === "body"`: `"suggestions"` facets (review/critique) are
  // feedback, not a single drop-in body, so they keep normal markdown. The
  // producer (the host, e.g. the Outlook add-in's chat) decides whether an
  // ambient-reply facet's plain answer should card and stamps the verdict as
  // `shouldRenderEmailCard`; absent (web app, or a facet that always cards) is
  // treated as `true`. This single field is the source of truth shared with
  // the host renderer — see {@link HostArtifact.shouldRenderEmailCard}.
  const textForArtifact = React.useMemo(
    () =>
      content
        .filter((part) => part.content_type === "text")
        .map((part) => part.text)
        .join("\n\n"),
    [content],
  );
  const wholeBodyArtifact =
    hostArtifact?.renderMode === "body" &&
    // Only an email-bodied facet (body_format present) has a "whole response
    // is one insertable email" fallback; an action-fence facet's unfenced
    // prose is just prose.
    hostArtifact.bodyFormat !== undefined &&
    !isStreaming &&
    !showRaw &&
    textForArtifact.trim().length > 0 &&
    !containsMarkdownFence(textForArtifact) &&
    (hostArtifact.shouldRenderEmailCard ?? true)
      ? hostArtifact
      : null;

  // Index of the first text part — the single anchor at which the whole-body
  // artifact is rendered, so a multi-part body becomes one artifact rather than
  // one per text part (each with its own insert/copy UI).
  const firstTextPartIndex = React.useMemo(
    () => content.findIndex((part) => part.content_type === "text"),
    [content],
  );

  // The spoken parts and the reply's recording show as one row, at the first
  // spoken part: one recording covers every spoken part of a reply.
  const spoken = React.useMemo(() => {
    const firstIndex = content.findIndex(
      (part) => part.content_type === "spoken",
    );
    if (firstIndex < 0) return null;
    const audio = content.find(
      (part) => part.content_type === "audio_file_pointer",
    );
    return {
      firstIndex,
      texts: content.flatMap((part) =>
        part.content_type === "spoken" ? [part.text] : [],
      ),
      audioUrl:
        audio?.content_type === "audio_file_pointer"
          ? (audio.download_url ?? undefined)
          : undefined,
      hasAudio: audio !== undefined,
    };
  }, [content]);

  const lastRenderableIndex = React.useMemo(() => {
    for (let index = content.length - 1; index >= 0; index--) {
      if (isRenderableContentPart(content[index])) {
        return index;
      }
    }

    return -1;
  }, [content]);

  // Parts that render nothing, so they never split a trace.
  const hiddenIndices = React.useMemo(() => {
    const hidden = new Set<number>();
    // A decision is seeded before the server takes it and taken back when it
    // refuses, along with the calls it approves, so a settled stop keeps its
    // card mounted (and its refusal state) until the run has gone on past
    // those.
    const isWorkPast = (
      request: Extract<ContentPart, { content_type: "tool_approval_request" }>,
      index: number,
    ) => {
      const ownCalls = new Set(
        approvalItemsOf(request).map((item) => item.tool_call_id),
      );
      return content
        .slice(index + 1)
        .some(
          (part) =>
            part.content_type !== "tool_approval" &&
            part.content_type !== "tool_rejection" &&
            !(
              part.content_type === "tool_use" &&
              ownCalls.has(part.tool_call_id ?? "")
            ),
        );
    };
    content.forEach((part, index) => {
      switch (part.content_type) {
        case "tool_approval_request":
          if (
            part.kind !== "tool_call_limit" &&
            (!messageId ||
              (approvalStops.get(index)?.resolution != null &&
                isWorkPast(part, index)))
          ) {
            hidden.add(index);
          }
          return;
        case "client_tool_pending":
          if (part !== waitingCall) hidden.add(index);
          return;
        case "spoken":
          if (spoken?.firstIndex !== index) hidden.add(index);
          return;
        case "audio_file_pointer":
          if (spoken) hidden.add(index);
          return;
        case "image_file_pointer":
          // The answer text that shows an image can arrive after later work,
          // so joining around it waits until the answer is done.
          if (
            (!isStreaming &&
              textReferencedEratoFileIds.has(part.file_upload_id)) ||
            chippedFileIds.has(part.file_upload_id)
          ) {
            hidden.add(index);
          }
          return;
        case "tool_approval":
        case "tool_rejection":
        case "text_file_pointer":
        case "compaction_marker":
        case "action_facet_marker":
        case "delegation_preamble_marker":
        case "turn_instruction_marker":
          hidden.add(index);
          return;
        default:
          return;
      }
    });
    return hidden;
  }, [
    content,
    messageId,
    approvalStops,
    waitingCall,
    spoken,
    isStreaming,
    textReferencedEratoFileIds,
    chippedFileIds,
  ]);

  // Each maps call's card by its tool call id, kept while its call reads the
  // same, so a streamed chunk does not draw its map again.
  const freshMapCalls = React.useMemo(() => {
    const calls: Record<string, { call: MapCall; key: string }> = {};
    content.forEach((part) => {
      if (
        part.content_type !== "tool_use" ||
        !part.tool_call_id ||
        !isMapsToolPart(part)
      )
        return;
      const call = mapCallOf(part);
      if (call)
        calls[part.tool_call_id] = {
          call,
          key: JSON.stringify([
            part.tool_name,
            part.input,
            part.output,
            part.result_details?.view_output,
          ]),
        };
    });
    // One plan on the map per answer: a later tour or drawn route replaces
    // the earlier ones, so the card shows what the answer settled on.
    const plans = Object.entries(calls).filter(([, { call }]) =>
      isDrawnPlan(call),
    );
    for (const [id] of plans.slice(0, -1)) delete calls[id];
    return calls;
  }, [content]);
  const mapCalls = useStableEntries(
    freshMapCalls,
    (previous, next) => previous.key === next.key,
  );
  const mapsConfigured = useClientToolNamespace(MAPS_NAMESPACE);
  const [drawnMaps, setDrawnMaps] = React.useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const markMapDrawn = React.useCallback((toolCallId: string) => {
    setDrawnMaps((drawn) =>
      drawn.has(toolCallId) ? drawn : new Set(drawn).add(toolCallId),
    );
  }, []);

  // What a call draws after its trace, by the call's content index. The
  // trace keeps it in place by ending where such a call's stretch ends.
  const afterCluster = React.useMemo(() => {
    const blocks = new Map<
      number,
      {
        reminder: ReturnType<typeof reminderConfirmationOf>;
        outcome: ChainedApplyOutcome | undefined;
        view: Extract<ContentPart, { content_type: "tool_use" }> | undefined;
        map: string | undefined;
      }
    >();
    content.forEach((part, index) => {
      if (part.content_type !== "tool_use") return;
      const reminder = reminderConfirmationOf(part);
      const outcome = part.tool_call_id
        ? chainedOutcomes.get(part.tool_call_id)
        : undefined;
      const view =
        part.result_details?.view || part.result_details?.view_unavailable
          ? part
          : undefined;
      const map =
        part.tool_call_id && part.tool_call_id in mapCalls
          ? part.tool_call_id
          : undefined;
      if (reminder || outcome || view || map) {
        blocks.set(index, { reminder, outcome, view, map });
      }
    });
    return blocks;
  }, [content, chainedOutcomes, mapCalls]);
  const pinnedTraceIndices = React.useMemo(
    () =>
      new Set([
        ...afterCluster.keys(),
        ...submittedCards.map(({ index }) => index),
      ]),
    [afterCluster, submittedCards],
  );

  const freshClusters = React.useMemo(
    () =>
      groupIntoTraceClusters(content, {
        hidden: hiddenIndices,
        pinned: pinnedTraceIndices,
      }),
    [content, hiddenIndices, pinnedTraceIndices],
  );
  const freshClusterParts = React.useMemo(
    () =>
      Object.fromEntries(
        freshClusters.flatMap((cluster) =>
          cluster.kind === "trace"
            ? [[String(cluster.startIndex), cluster.parts]]
            : [],
        ),
      ),
    [freshClusters],
  );
  // A finished stretch keeps its `parts` array across chunks, so its trace's
  // memos hold while a later stretch streams.
  const clusterParts = useStableEntries(freshClusterParts, shallowEqual);
  const clusters = React.useMemo(
    () =>
      freshClusters.map((cluster) =>
        cluster.kind === "trace"
          ? { ...cluster, parts: clusterParts[String(cluster.startIndex)] }
          : cluster,
      ),
    [freshClusters, clusterParts],
  );

  const unplacedCards = submittedCards.filter(
    ({ index }) =>
      !clusters.some(
        (cluster) =>
          cluster.kind === "trace" &&
          index >= cluster.startIndex &&
          index <= cluster.endIndex,
      ),
  );

  const traceDurationMs = React.useMemo(
    () =>
      durationFromTracePartsOrLegacyMessageTimestamps(
        content,
        createdAt,
        updatedAt,
      ),
    [content, createdAt, updatedAt],
  );
  const traceClusterCount = React.useMemo(
    () => clusters.filter((cluster) => cluster.kind === "trace").length,
    [clusters],
  );

  // If showing raw, just show text-like content without rendering markdown.
  // When reasoning text is masked, omit reasoning parts from raw display too.
  if (showRaw) {
    const rawText = content
      .flatMap((part): string[] => {
        if (part.content_type === "text") return [part.text];
        if (!maskReasoningText && part.content_type === "reasoning")
          return [part.text ?? ""];
        return [];
      })
      .join("\n\n");

    return (
      <article
        className="max-w-none font-sans text-base"
        data-ui={MESSAGE_CONTENT_DATA_UI}
      >
        {taskResult && <TaskResultStep part={taskResult} hasReply />}
        <pre className="message-content-raw-block whitespace-pre-wrap">
          <code>{rawText}</code>
        </pre>
        {messageId && (
          <ClientToolFileApprovals
            messageId={messageId}
            taskBriefsByChatId={taskBriefsByChatId}
          />
        )}
        <LocalSearchCoverageNotice content={content} />
        <WordCommentReadNotice content={content} />
      </article>
    );
  }

  return (
    <article
      ref={rootRef}
      className={clsx(
        "max-w-none font-sans text-base focus:outline-none",
        preserveSoftLineBreaks && "whitespace-pre-wrap",
      )}
      data-ui={MESSAGE_CONTENT_DATA_UI}
    >
      {taskResult && <TaskResultStep part={taskResult} hasReply />}
      {clusters.map((cluster) => {
        if (cluster.kind === "trace") {
          // The trace block is the "current writer" while no later renderable
          // (text/image) content exists below it.
          const lastTracePartIndex = cluster.endIndex;
          // A card shown while the message streams follows the work the trace still does.
          const clusterCards = submittedCards.filter(
            ({ index }) =>
              index >= cluster.startIndex && index <= cluster.endIndex,
          );
          const hasLaterContent =
            (!isStreaming &&
              submittedCards.some(
                ({ index }) => index >= cluster.startIndex,
              )) ||
            foldsWordPlan ||
            content
              .slice(lastTracePartIndex + 1)
              .some(
                (part, offset) =>
                  isRenderableContentPart(part) &&
                  !hiddenIndices.has(lastTracePartIndex + 1 + offset),
              );
          const blocks = [];
          for (
            let index = cluster.startIndex;
            index <= cluster.endIndex;
            index++
          ) {
            const block = afterCluster.get(index);
            if (block) blocks.push(block);
          }

          // A stretch of maps calls whose cards drew their maps says no more.
          const onlyMaps = onlyDrawnMaps(
            cluster.parts,
            drawnMaps,
            (toolCallId) => toolCallId in toolDecisions,
          );

          return (
            <React.Fragment key={`trace-${cluster.startIndex}`}>
              {!onlyMaps && (
                <WaitingHostsContext.Provider value={waitingHosts}>
                  <ToolCallFilesContext.Provider value={toolCallFiles}>
                    <Trace
                      parts={cluster.parts}
                      isStreaming={!!isStreaming}
                      hasLaterContent={hasLaterContent}
                      renderMarkdown={renderMarkdown}
                      durationMs={
                        durationFromTraceParts(cluster.parts) ??
                        (traceClusterCount === 1 ? traceDurationMs : null)
                      }
                      hasError={hasError}
                      toolDecisions={toolDecisions}
                      waitingCall={traceWaitingCall}
                    />
                  </ToolCallFilesContext.Provider>
                </WaitingHostsContext.Provider>
              )}
              {/* Outside the trace, which folds away once the turn ends. */}
              {blocks.map(({ reminder }) =>
                reminder ? (
                  <ReminderConfirmationCard
                    key={`reminder-${reminder.itemId}`}
                    confirmation={reminder}
                    readOnly={readOnly}
                  />
                ) : null,
              )}
              {blocks.map(({ outcome }) =>
                outcome ? (
                  <ChainedApplyOutcomeRow
                    key={`chained-outcome-${outcome.callId}`}
                    outcome={outcome}
                    messageId={messageId}
                  />
                ) : null,
              )}
              {blocks.map(({ map }) =>
                map && map in mapCalls ? (
                  <MapCallCard
                    key={`map-${map}`}
                    toolCallId={map}
                    call={mapCalls[map].call}
                    configured={mapsConfigured}
                    readOnly={readOnly}
                    onDrawn={markMapDrawn}
                  />
                ) : null,
              )}
              {blocks.map(({ view }, blockIndex) => {
                if (!view) return null;
                const toolCallId = view.tool_call_id;
                return (
                  <React.Fragment key={`mcp-app-${toolCallId ?? blockIndex}`}>
                    <McpAppView
                      part={view}
                      withFiles={eratoFileIdsIn(view.output).length > 0}
                      onShown={
                        toolCallId
                          ? () => {
                              markViewShown(toolCallId);
                            }
                          : undefined
                      }
                    />
                    {toolCallId && shownViews.has(toolCallId) && (
                      <McpAppViewFiles
                        fileIds={viewFileIds.get(toolCallId) ?? []}
                        filesById={filesById}
                        onFilePreview={onFileLinkPreview}
                      />
                    )}
                  </React.Fragment>
                );
              })}
              {clusterCards.map(({ card }) => (
                <HostArtifactContext.Provider
                  key={`submitted-card-${card.toolCallId}`}
                  value={hostArtifact ?? null}
                >
                  <HostCardBlock
                    language={card.language}
                    content={card.content}
                  />
                </HostArtifactContext.Provider>
              ))}
            </React.Fragment>
          );
        }

        const { part, index } = cluster;
        if (hiddenIndices.has(index)) return null;
        const isLastRenderablePart = index === lastRenderableIndex;

        if (part.content_type === "task_result") {
          return <TaskResultStep key={`task-result-${index}`} part={part} />;
        }

        if (part.content_type === "client_tool_pending") {
          return (
            <ClientToolPendingNotice
              key={`client-operation-${part.attempt_id}`}
              messageId={messageId}
              toolCallId={part.tool_call_id}
              toolName={toolNameOfCall(content, part.tool_call_id)}
              attemptId={part.attempt_id}
              readOnly={readOnly}
            />
          );
        }

        if (part.content_type === "tool_approval_request" && messageId) {
          // Only the parts BELOW this one answer it: a chained re-park re-asks
          // under the ids its own predecessor already settled, so the request's
          // position is what tells the two stops apart. Which is also why the
          // key is positional — the two parts share a tool call id.
          const stop = approvalStops.get(index);
          if (!stop) return null;
          // A stop right behind the response's own waiting call: deciding lets
          // the tasks go on, while the response still waits for that call.
          const awaitsOwnCall =
            waitingCall !== undefined && content[index - 1] === waitingCall;
          return (
            <McpToolApprovalCard
              key={`tool-approval-${index}`}
              messageId={messageId}
              request={part}
              openItems={stop.open}
              waitingItems={stop.waiting}
              awaitsOwnCall={awaitsOwnCall}
              resolution={stop.resolution}
            />
          );
        }

        if (part.content_type === "text") {
          if (wholeBodyArtifact) {
            // One artifact for the whole message: render it at the first text
            // part from the joined body, and drop the remaining text parts so a
            // multi-part response doesn't fragment into duplicate insert/copy
            // cards. (For a single text part `textForArtifact` is that part.)
            if (index !== firstTextPartIndex) {
              return null;
            }
            // Rendered outside renderMarkdown, so the host renderer needs the
            // artifact provided here to see what the fenced path sees.
            return (
              <HostArtifactContext.Provider
                key={`email-body-${index}`}
                value={wholeBodyArtifact}
              >
                <EratoEmailSuggestion
                  content={textForArtifact}
                  isHtml={isEmailDraftHtml(textForArtifact, {
                    bodyFormat: wholeBodyArtifact.bodyFormat,
                  })}
                  isStreaming={!!isStreaming}
                />
              </HostArtifactContext.Provider>
            );
          }

          const displayText =
            isStreaming && isLastRenderablePart && !part.text.endsWith("\n")
              ? part.text + "▊"
              : part.text;

          return (
            <React.Fragment key={`text-${index}`}>
              {renderMarkdown(
                displayText,
                marksTextBlocks ? String(index) : undefined,
                index === writtenStart,
              )}
            </React.Fragment>
          );
        }

        if (part.content_type === "spoken" && spoken) {
          return (
            <SpokenReply
              key={`spoken-${index}`}
              texts={spoken.texts}
              audioUrl={spoken.audioUrl}
              hasAudio={spoken.hasAudio}
              isStreaming={isStreaming}
            />
          );
        }

        if (part.content_type === "audio_file_pointer") {
          // A reply read word for word: the written answer is what was said.
          return (
            <SpokenReply
              key={`audio-${part.file_upload_id}`}
              texts={[]}
              audioUrl={part.download_url ?? undefined}
              hasAudio
              isStreaming={false}
            />
          );
        }
        const image = contentPartToImage(part, index);
        if (image) {
          if (
            part.content_type === "image_file_pointer" &&
            (textReferencedEratoFileIds.has(part.file_upload_id) ||
              chippedFileIds.has(part.file_upload_id))
          ) {
            return null;
          }

          return (
            <React.Fragment key={`image-${index}`}>
              <ImageContentDisplay
                images={[image]}
                onImageClick={onImageClick}
              />
              {imageAdvisory && (
                <p className="mt-2 text-xs text-theme-fg-muted">
                  {imageAdvisory}
                </p>
              )}
            </React.Fragment>
          );
        }

        return null;
      })}
      {unplacedCards.map(({ card }) => (
        <HostArtifactContext.Provider
          key={`submitted-card-${card.toolCallId}`}
          value={hostArtifact ?? null}
        >
          <HostCardBlock language={card.language} content={card.content} />
        </HostArtifactContext.Provider>
      ))}
      {showsWordPlan && messageId && (
        <React.Suspense fallback={null}>
          <WordHistoryPlanCard
            messageId={messageId}
            content={messageContent}
            documentName={wordHistory.documentName}
            isStreaming={isStreaming}
          />
        </React.Suspense>
      )}
      {nothingToApply && (
        <React.Suspense fallback={null}>
          <WordNothingToApplyNotice content={messageContent} />
        </React.Suspense>
      )}
      {NothingToApplyNote &&
        nothingToApplyCalls.map((call) => (
          <NothingToApplyNote
            key={`nothing-to-apply-${call.callId}`}
            {...call}
          />
        ))}
      {tasksWaitingElsewhere.map((task) => (
        <ParkedTaskNotice
          key={`parked-task-${task.toolCallId}`}
          childChatId={task.childChatId}
          brief={task.brief}
          reason={task.reason}
        />
      ))}
      {messageId && (
        <ClientToolFileApprovals
          messageId={messageId}
          taskBriefsByChatId={taskBriefsByChatId}
        />
      )}
      <LocalSearchCoverageNotice content={content} />
      <WordCommentReadNotice content={content} />
    </article>
  );
});

/** A tour, or a route that was found: what the map of an answer settles on. */
function isDrawnPlan(call: MapCall): boolean {
  return call.kind === "trip" || (call.kind === "route" && !call.shown.reason);
}
