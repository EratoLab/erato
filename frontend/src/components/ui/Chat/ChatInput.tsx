import { plural, t } from "@lingui/core/macro";
import clsx from "clsx";
import {
  useState,
  useRef,
  useEffect,
  useLayoutEffect,
  useCallback,
  useMemo,
  useImperativeHandle,
} from "react";

import { useOptionalTheme } from "@/components/providers/ThemeProvider";
import { FileAttachmentsPreview } from "@/components/ui/FileUpload";
import { FileUploadWithTokenCheck } from "@/components/ui/FileUpload/FileUploadWithTokenCheck";
import {
  audioTranscriptionTileStatus,
  isAudioTranscriptionComplete,
} from "@/components/ui/FileUpload/audioTranscriptionStatus";
import { ConfirmationDialog } from "@/components/ui/Modal/ConfirmationDialog";
import { componentRegistry } from "@/config/componentRegistry";
import { noteApprovalWordsEnded } from "@/hooks/audio/approvalListening";
import {
  stopApprovalSpeech,
  useApprovalSpeech,
} from "@/hooks/audio/approvalSpeech";
import {
  DEFAULT_CARD_MIN_SPEECH_MS,
  resolveMinSpeechMs,
} from "@/hooks/audio/audioTuning";
import {
  noteDictatedTranscript,
  settleDictation,
} from "@/hooks/audio/dictatedTurns";
import {
  hesitationMatcher,
  hesitationWordsFor,
} from "@/hooks/audio/hesitations";
import { listeningMatcher } from "@/hooks/audio/listeningWords";
import {
  classifyOverVoiceTurn,
  repeatsWaitLine,
} from "@/hooks/audio/overVoiceTurn";
import {
  configureVoiceOutput,
  configureVoiceStart,
  holdConversationAudio,
  openConversationAudio,
} from "@/hooks/audio/pcmPlayback";
import { setReadAloudAudioModeActive } from "@/hooks/audio/readAloud";
import { takeSpeechEnd } from "@/hooks/audio/speechEnd";
import {
  unlockSpeechPlayback,
  hushVoice,
  pauseSpeechPlayback,
  replySoundedAtPause,
  resumeSpeechPlayback,
  stopSpeechPlayback,
  stopSpeechPlaybackByUser,
  useSpeechPlayback,
  voiceTextAtPause,
} from "@/hooks/audio/speechPlayback";
import {
  dropUnsentSpokenLanguage,
  mainLanguage,
  noteSpokenTurnLanguage,
  useSpokenLanguage,
} from "@/hooks/audio/spokenLanguage";
import { deploymentNumberWords } from "@/hooks/audio/spokenStyle";
import { stopMatcher } from "@/hooks/audio/stopWords";
import { useApprovalCardListening } from "@/hooks/audio/useApprovalCardListening";
import { useApprovalChangeOutcome } from "@/hooks/audio/useApprovalChangeOutcome";
import {
  DEFAULT_CARD_END_OF_TURN_SILENCE_MS,
  resolveEndOfTurnSilenceMs,
  useAudioDictationRecorder,
} from "@/hooks/audio/useAudioDictationRecorder";
import { useAudioTranscriptionRecorder } from "@/hooks/audio/useAudioTranscriptionRecorder";
import { refreshVoiceTraces } from "@/hooks/audio/voiceTraces";
import {
  prepareWaitLines,
  waitLinePlaying,
  waitLinesSounding,
} from "@/hooks/audio/waitLines";
import { useTokenManagement, useActiveModelSelection } from "@/hooks/chat";
import {
  holdComposeReload,
  registerComposeReloadOptions,
  takeComposeReloadOptions,
} from "@/hooks/chat/composeReloadState";
import { useComposeSessionStore } from "@/hooks/chat/store/composeSessionStore";
import {
  useConfirmationRegistryStore,
  useHasPendingConfirmation,
  useOnlyWaitingConfirmations,
} from "@/hooks/chat/store/confirmationRegistryStore";
import {
  useMessageQueueStore,
  useQueuedMessage,
} from "@/hooks/chat/store/messageQueueStore";
import { useMessagingStore } from "@/hooks/chat/store/messagingStore";
import { useBrowsableMcpServers } from "@/hooks/chat/useBrowsableMcpServers";
import { useChatCompaction } from "@/hooks/chat/useChatCompaction";
import { useChatDisabledMcpServers } from "@/hooks/chat/useChatDisabledMcpServers";
import { useChatDisabledMcpTools } from "@/hooks/chat/useChatDisabledMcpTools";
import { useChatMcpWriteTools } from "@/hooks/chat/useChatMcpWriteTools";
import { useChatReasoningEffort } from "@/hooks/chat/useChatReasoningEffort";
import {
  useComposeSession,
  type ComposeDraftState,
} from "@/hooks/chat/useComposeSession";
import {
  useMentionableAssistants,
  MENTION_SUGGESTION_LIMIT,
} from "@/hooks/chat/useMentionableAssistants";
import { useSendEssentials } from "@/hooks/chat/useSendEssentials";
import {
  TooManyFilesError,
  UnsupportedFileTypeError,
} from "@/hooks/files/errors";
import { useFileUploadStore } from "@/hooks/files/useFileUploadStore";
import { useChatInputHandlers } from "@/hooks/ui";
import { useFrontendErrorReport } from "@/hooks/ui/useFrontendErrorReport";
import { usePendingCaret } from "@/hooks/ui/usePendingCaret";
import { useKeyboardCoversPage } from "@/hooks/ui/useVirtualKeyboardViewport";
import { useDocumentHidden } from "@/hooks/useDocumentHidden";
import {
  useIsBelow,
  useIsMobile,
  useIsNarrowTouchScreen,
  useIsTouchPointer,
} from "@/hooks/useResponsive";
import { fetchGetFile } from "@/lib/generated/v1betaApi/v1betaApiComponents";
import { useV1betaApiContext } from "@/lib/generated/v1betaApi/v1betaApiContext";
import {
  composerControls,
  composerPhases,
  selectedToolCount,
} from "@/lib/shell/composer/composerControls";
import { ComposerNoticesContext } from "@/lib/shell/composer/composerNotices";
import {
  audioModeChoiceLabel,
  audioModeChoiceTitle,
  audioModeStatusText,
  audioMuteButtonLabel,
  cancelQueuedLabel,
  dictationButtonLabel,
  editQueuedLabel,
  heldHesitationText,
  queueButtonLabel,
  queuedMessagePreview,
  queuedMessageStatus,
  recordingButtonLabel,
  sendButtonLabel,
  stopButtonLabel,
} from "@/lib/shell/composer/composerTexts";
import {
  chipChoice,
  COMPOSER_NOTICE_ACTION,
  COMPOSER_NOTICE_ID,
  describeComposerBar,
} from "@/lib/shell/composer/describeComposerBar";
import {
  drawsComposerBarAudioMenu,
  drawsComposerBarHighlights,
  drawsComposerBarMute,
  offersComposerBar,
  tellsComposerBarKeyboard,
  useComposerBar,
  useComposerBarColors,
} from "@/lib/shell/composer/useComposerBar";
import { useComposerKeyboardLift } from "@/lib/shell/composer/useComposerKeyboardLift";
import { useComposerSlot } from "@/lib/shell/composer/useComposerSlot";
import { COMPOSER_ICONS } from "@/lib/shell/icons/composerIcons";
import { compactChatLabel } from "@/lib/shell/menus/addMenuTexts";
import { usePageCovered } from "@/lib/shell/piece/usePageCovered";
import { useComposerStart } from "@/lib/shell/spotlightActions/composerStart";
import { useVoiceActivity } from "@/lib/shell/voiceActivity/useVoiceActivity";
import { playHaptic } from "@/lib/shellHaptics";
import { useStartHold } from "@/lib/startHolds";
import {
  byLanguageTag,
  primaryLanguage,
} from "@/lib/toolCallGist/spokenLanguageData";
import { useChatSession } from "@/providers/ChatProvider";
import {
  useUploadFeature,
  useChatInputFeature,
  useAudioTranscriptionFeature,
  useAudioDictationFeature,
  useAudioConversationalFeature,
  useAssistantsFeature,
} from "@/providers/FeatureConfigProvider";
import { useUIStore } from "@/state/uiStore";
import {
  applyMentionSelection,
  selectedMention,
  moveSelectedMentions,
  detectMentionTrigger,
  mentionToken,
  findMentionRanges,
  pruneTrackedMentions,
  resolveMentionedAssistants,
} from "@/utils/chat/assistantMentions";
import { appendBlockToDraft } from "@/utils/chat/markdownQuote";
import { resolveChatSendErrorMessage } from "@/utils/chatSendErrorMessage";
import { readClipboardSelection } from "@/utils/clipboardSelection";
import { createLogger } from "@/utils/debugLogger";
import { disambiguatePastedImageFileNames } from "@/utils/file/disambiguatePastedImageFileNames";
import { mergeUniqueFilesById } from "@/utils/file/mergeUniqueFilesById";
import { getFileTypeIcon } from "@/utils/fileTypes";
import { DEFAULT_MAX_FILES_PER_MESSAGE } from "@/utils/fileUploadLimits";
import { isImeComposing } from "@/utils/isImeComposing";

import { AtSignIcon, CloseIcon, EditIcon, MicrophoneMuteIcon } from "../icons";
import { ApprovalHeardStatus } from "./ApprovalHeardStatus";
import { AssistantBrowserModal } from "./AssistantBrowserModal";
import { AssistantMentionBackdrop } from "./AssistantMentionBackdrop";
import { AssistantMentionPopover } from "./AssistantMentionPopover";
import { ChatInputAddControls } from "./ChatInputAddControls";
import { ChatInputAudioModeButton } from "./ChatInputAudioModeButton";
import { ChatInputTokenUsage } from "./ChatInputTokenUsage";
import { ChatUsageAdvisory, useUsageAdvisory } from "./ChatUsageAdvisory";
import { ComposerContextArea } from "./ComposerContext/ComposerContextArea";
import { ComposerModeChips } from "./ComposerContext/ComposerModeChips";
import {
  ComposerNoticeView,
  noticeIcon,
} from "./ComposerContext/ComposerNoticeView";
import {
  claimedFileIdsOf,
  includedEstimatesOf,
  includedUploadItemsOf,
  unclaimedFiles,
} from "./ComposerContext/composerLaneFiles";
import { findComposerSendLimit } from "./ComposerContext/composerSendLimit";
import { useStableFileList } from "./ComposerContext/useStableFileList";
import { ComposerToolChips } from "./ComposerToolChips";
import { DelegationRunModePopover } from "./DelegationRunModePopover";
import { FacetSelector } from "./FacetSelector";
import { McpToolsBrowserModal } from "./McpToolsBrowserModal";
import { ModelSelector } from "./ModelSelector";
import { VoiceActivityHint } from "./VoiceActivityHint";
import { WaveformButton } from "./WaveformButton";
import { buildAssistantMentionSection } from "./assistantMentionSection";
import { buildMcpToolsSection, describeAllowChanges } from "./mcpToolsSection";
import { useAudioTranscriptionAnnouncements } from "./useAudioTranscriptionAnnouncements";
import { Button } from "../Controls/Button";
import { Alert } from "../Feedback/Alert";
import { BudgetWarning } from "../Feedback/ChatWarnings/BudgetWarning";
import { ConnectionWarning } from "../Feedback/ChatWarnings/ConnectionWarning";
import { CopyErrorButton } from "../Feedback/CopyErrorButton";
import { getFileType } from "../FileUpload/FilePreviewBase";
import { StagedAttachmentRowContext } from "../FileUpload/stagedAttachmentRow";
import { toast } from "../Toast/toast";
import { useToastStore } from "../Toast/toastStore";

import type { AssistantMentionPopoverHandle } from "./AssistantMentionPopover";
import type { ChatInputAddMenuForBar } from "./ChatInputAddControls";
import type {
  AppendToDraftOptions,
  ChatInputControlsHandle,
  DraftMessageOptions,
} from "./ChatInputControlsContext";
import type { ChatInputAudioTranscriptionControls } from "../FileUpload/FileAttachmentsPreview";
import type { AudioTranscriptionState } from "../FileUpload/audioTranscriptionStatus";
import type {
  ComposerContextItem,
  ComposerMode,
  ComposerNotice,
} from "./ComposerContext/types";
import type { ToastAction } from "../Toast/types";
import type { AudioDictationTranscriptChunk } from "@/hooks/audio/useAudioDictationRecorder";
import type { MentionableAssistant } from "@/hooks/chat/useMentionableAssistants";
import type {
  FileUploadItem,
  ChatModel,
  DelegationRunMode,
} from "@/lib/generated/v1betaApi/v1betaApiSchemas";
import type {
  ComposerAudioStatus,
  ComposerQueueWait,
  ComposerSendLimit,
} from "@/lib/shell/composer/composerTexts";
import type { ComposerBarState } from "@/lib/shell/composer/describeComposerBar";
import type {
  ComposerBar,
  ComposerBarHandlers,
} from "@/lib/shell/composer/useComposerBar";
import type {
  AssistantMention,
  MentionTrigger,
} from "@/utils/chat/assistantMentions";
import type { FileType } from "@/utils/fileTypes";
import type {
  ClipboardEvent as ReactClipboardEvent,
  FocusEvent as ReactFocusEvent,
  FormEvent,
  Ref,
} from "react";

const logger = createLogger("UI", "ChatInput");
const AUDIO_TRANSCRIPTION_STATUS_POLL_INTERVAL_MS = 1000;
const AUDIO_MODE_SELECTOR_TOAST_ID = "chat-input-audio-mode-selector-toast";
/* eslint-disable lingui/no-unlocalized-strings -- the warnings' names */
/** The warnings that tell the composer bar their notices, in the page's order. */
const PLACED_NOTICES = new Set([
  "connection",
  "compactionSuggestion",
  "tokens",
  "budget",
]);
/* eslint-enable lingui/no-unlocalized-strings */
const AUDIO_MODE_SELECTOR_DEDUPE_KEY = "chat-input-audio-mode-selector";
const CONVERSATIONAL_AUTO_SEND_EMPTY_TRANSCRIPT_TIMEOUT_MS = 8000;

function isAudioTranscriptionAttachment(file: FileUploadItem): boolean {
  return Boolean(file.audio_transcription);
}

function areFacetIdListsEqual(a: string[], b: string[]) {
  if (a.length !== b.length) {
    return false;
  }

  return a.every((facetId, index) => facetId === b[index]);
}

/**
 * Why the composer refuses to send: a staged part (or several) over the
 * upload size limit, or more files than a message may carry. `formatted`
 * is the limit as shown to the user.
 */
export interface ComposerSizeLimit {
  names: string[];
  formatted: string;
  kind: "size" | "count";
}

/**
 * The languages the user is likely to speak: the last one spoken, their own
 * and those of the browser. At most three.
 */
const likelySpokenLanguages = (): string[] => {
  const browser = typeof navigator === "undefined" ? [] : navigator.languages;
  const languages = [
    useSpokenLanguage.getState().turn,
    mainLanguage(),
    ...browser,
  ]
    .filter((language): language is string => Boolean(language))
    .map(primaryLanguage);
  return [...new Set(languages)].slice(0, 3);
};

interface ChatInputProps {
  onSendMessage: (
    message: string,
    inputFileIds?: string[],
    modelId?: string,
    selectedFacetIds?: string[],
    /**
     * Resolved `{id, name}` pairs rather than bare ids: the optimistic
     * message needs the names to highlight before the server echoes them.
     */
    mentionedAssistants?: AssistantMention[],
    delegationRunMode?: DelegationRunMode,
    /**
     * Present only on the first send of a new chat whose writes the user
     * turned off beforehand: the request seeds the chat row with it. An
     * existing chat is updated in place instead, so nothing rides along.
     */
    mcpWriteToolsEnabled?: boolean,
    /**
     * Likewise for the servers the user switched off before the chat
     * existed; absent when none were.
     */
    disabledMcpServerIds?: string[],
    /**
     * Likewise for the single tools (`server/tool`) the user switched off
     * before the chat existed; absent when none were.
     */
    disabledMcpTools?: string[],
  ) => void;
  onRegenerate?: () => void;
  handleFileAttachments?: (files: FileUploadItem[]) => void;
  /**
   * Called with the files the next send would carry after every change, a
   * draft switch or a queue restore included, before the browser paints.
   * Pass a stable callback.
   */
  onStagedFilesChange?: (files: FileUploadItem[]) => void;
  isLoading?: boolean;
  disabled?: boolean;
  className?: string;
  placeholder?: string;
  showControls?: boolean;
  /** Limit the total number of files that can be attached */
  maxFiles?: number;
  /** Array of accepted file types, or empty for all enabled types */
  acceptedFileTypes?: FileType[];
  /** Initial files to display (optional) */
  initialFiles?: FileUploadItem[];
  /**
   * Inline `File`s that should count toward the token estimate without
   * being persisted as uploads. Pass a memoized array — the underlying React
   * Query cache derives a digest from each file's metadata, so an unstable
   * reference will thrash the cache.
   *
   * @deprecated Give the context item an `estimate`.
   */
  virtualFiles?: File[];
  /**
   * Host context shown as chips inside the composer, before staged files.
   * Rendered as given: hosts derive each state from the resolver that builds
   * the send. Ambient items come in the design's fixed order (selection,
   * draft, document or thread, comment, open comments), user items in the
   * order added. Pass a memoized array. Omitted, the composer renders exactly
   * as before.
   */
  contextItems?: ComposerContextItem[];
  /**
   * A one-off send prompt above the chips. Pass `null` while there is none,
   * so its live region is already in place when one arrives; omitted, nothing
   * renders.
   */
  composerNotice?: ComposerNotice | null;
  /**
   * Modes the next send runs in (the host's resolver decides), drawn after
   * the add controls. Omitted, nothing renders.
   */
  composerModes?: ComposerMode[];
  /**
   * A sent message is being edited: a host app's composer bar steps aside
   * and the web composer shows.
   */
  editingMessage?: boolean;
  /** Show file type in previews */
  showFileTypes?: boolean;
  // Add prop for preview callback
  onFilePreview?: (file: FileUploadItem) => void;
  // Add prop for current chat ID
  chatId?: string | null;
  // Optional assistant ID for silent chat creation during uploads
  assistantId?: string;
  // Add prop for previous message ID
  previousMessageId?: string | null;
  // Initial model to use for selection (typically from chat history)
  initialModel?: ChatModel | null;
  // Initial facets to use for selection (typically from chat history)
  initialSelectedFacetIds?: string[] | undefined;
  // Prevent changes to selected facets from the chat UI
  enforceSelectedFacetIds?: boolean;
  // Optional callback whenever facet selection changes
  onFacetSelectionChange?: (selectedFacetIds: string[]) => void;
  uploadFiles?: (files: File[]) => Promise<FileUploadItem[] | undefined>;
  uploadError?: Error | string | null;
  /**
   * Blocks sending (and queuing/draining) the way a token overrun does,
   * for owners that stage files the composer cannot see. Wins over the
   * check the composer runs itself while a host passes `contextItems`: its
   * staged files plus the included items whose estimate is an upload,
   * against the upload size and the per-message file count.
   */
  sizeLimitExceeded?: ComposerSizeLimit | null;
  onSelectedChatProviderIdChange?: (chatProviderId: string | null) => void;
  controlledAvailableModels?: ChatModel[];
  controlledSelectedModel?: ChatModel | null;
  onControlledSelectedModelChange?: (model: ChatModel) => void;
  controlledIsModelSelectionReady?: boolean;
  /**
   * Controlled `isAudioMode`. When the parent owns the state (e.g. to
   * survive `Chat`'s empty-state ↔ messages layout flip that otherwise
   * unmounts `ChatInput`), pass both this and
   * `onControlledIsAudioModeChange`. Omit both to use internal state.
   */
  controlledIsAudioMode?: boolean;
  onControlledIsAudioModeChange?: (isAudioMode: boolean) => void;
  /**
   * Pass `false` when the parent renders `ChatUsageAdvisory` itself; the
   * form then keeps its full bottom padding instead of ceding it to the
   * inline advisory.
   */
  renderUsageAdvisory?: boolean;
  /**
   * The composer sits in the middle of an empty chat. The host app's bar
   * stays there while its keyboard is up, which then covers the page's
   * lower part instead of moving the page.
   */
  centered?: boolean;
  /**
   * The composer stands at the foot of a conversation: in the app, what
   * stands with it rides up with the app's keyboard (useComposerKeyboardLift).
   */
  liftsWithKeyboard?: boolean;
  /**
   * Whether this host proposes actions of its own that the per-chat write
   * switch pauses too (the Outlook add-in's Reply and Send). Only the
   * toggle's description changes; the switch stays one control.
   */
  pausesHostActionsWhenWritesOff?: boolean;
  /**
   * On a phone held in the hand the staged files stand in one sideways row.
   * Hosts that leave it off keep the bands.
   */
  stagedFilesInRow?: boolean;
}

interface DictationTarget {
  sessionId: string;
  nextChunkIndex: number;
  chunkTranscripts: Map<number, string>;
  hasAppendedVisibleText: boolean;
  /**
   * Listening for a waiting approval card: what is heard goes to the card,
   * never into the composer, and the end of the turn sends nothing.
   */
  card?: { key: string; words: string; ended: boolean };
}

function isScrolledToEnd(element: HTMLElement): boolean {
  return element.scrollHeight - element.scrollTop - element.clientHeight <= 4;
}

function fitTextareaHeight(textarea: HTMLTextAreaElement) {
  textarea.style.height = "auto";
  textarea.style.height = `${Math.min(textarea.scrollHeight, 200)}px`;
}

function appendDictationText(current: string, transcript: string): string {
  const text = transcript.trim();
  if (!text) {
    return current;
  }
  if (!current.trim()) {
    return text;
  }
  return /\s$/.test(current) ? `${current}${text}` : `${current} ${text}`;
}

// Fold two compose drafts into one, preserving both texts and de-duplicating
// files. Used to return a queued message to the composer (abort/error, or the
// "drop to draft" that happens when the user leaves a chat mid-generation)
// without clobbering anything the user has since typed. (ERMAIN-470)
function mergeComposeDrafts(
  primary: ComposeDraftState,
  secondary: ComposeDraftState,
): ComposeDraftState {
  const primaryHasText = primary.message.trim().length > 0;
  const secondaryHasText = secondary.message.trim().length > 0;
  const message =
    primaryHasText && secondaryHasText
      ? `${primary.message}\n${secondary.message}`
      : primaryHasText
        ? primary.message
        : secondary.message;
  const mentionedIds = new Set(
    primary.mentionedAssistants.map((mention) => mention.id),
  );
  return {
    message,
    attachedFiles: mergeUniqueFilesById(
      primary.attachedFiles,
      secondary.attachedFiles,
    ),
    mentionedAssistants: [
      ...primary.mentionedAssistants,
      ...moveSelectedMentions(
        secondary.message,
        message,
        Math.max(0, message.length - secondary.message.length),
        secondary.mentionedAssistants,
      ).filter((mention) => !mentionedIds.has(mention.id)),
    ],
  };
}

/**
 * ChatInput component with file attachment capabilities
 */
type ChatInputPropsWithRef = ChatInputProps & {
  ref?: Ref<ChatInputControlsHandle>;
};

export const ChatInput = ({
  onSendMessage,
  onRegenerate: _onRegenerate,
  handleFileAttachments,
  onStagedFilesChange,
  isLoading: propIsLoading,
  disabled = false,
  className = "",
  placeholder = t`Type a message...`,
  showControls = true,
  maxFiles = DEFAULT_MAX_FILES_PER_MESSAGE,
  acceptedFileTypes = [],
  initialFiles = [],
  virtualFiles,
  contextItems,
  composerNotice,
  composerModes,
  editingMessage = false,
  showFileTypes = false,
  // Destructure the new props
  onFilePreview,
  chatId,
  assistantId,
  previousMessageId,
  initialModel,
  initialSelectedFacetIds,
  enforceSelectedFacetIds = false,
  onFacetSelectionChange,
  uploadFiles: externalUploadFiles,
  uploadError: externalUploadError = null,
  sizeLimitExceeded = null,
  onSelectedChatProviderIdChange,
  controlledAvailableModels,
  controlledSelectedModel,
  onControlledSelectedModelChange,
  controlledIsModelSelectionReady,
  controlledIsAudioMode,
  onControlledIsAudioModeChange,
  renderUsageAdvisory = true,
  centered = false,
  liftsWithKeyboard = false,
  stagedFilesInRow = false,
  pausesHostActionsWhenWritesOff = false,
  ref,
}: ChatInputPropsWithRef) => {
  const {
    sessionId: composeSessionId,
    getActiveSessionId,
    getDraft: getComposeDraftBySessionId,
    saveDraft: saveComposeDraftBySessionId,
  } = useComposeSession({ chatId });
  const refusedDraft = useComposeSessionStore(
    (state) => state.refusedDraftsBySessionId[composeSessionId],
  );
  const [message, setMessage] = useState("");
  const [internalIsAudioMode, setInternalIsAudioMode] = useState(false);
  const [conversationStartSignal, setConversationStartSignal] = useState(0);
  const [conversationAutoSendSignal, setConversationAutoSendSignal] =
    useState(0);
  const isAudioMode = controlledIsAudioMode ?? internalIsAudioMode;
  // Audio mode is the only piece of ChatInput state that needs to survive
  // the layout flip in `Chat` (empty-state shell → messages shell), which
  // tears down ChatInput because of position-based reconciliation. When
  // the parent passes the controlled props, writes go up to the parent
  // and the internal state stays dormant — same pattern used for the
  // controlled model selection above.
  const setIsAudioMode = useCallback(
    (next: boolean) => {
      if (onControlledIsAudioModeChange) {
        onControlledIsAudioModeChange(next);
        return;
      }
      setInternalIsAudioMode(next);
    },
    [onControlledIsAudioModeChange],
  );
  // The conversation's microphone is off while the conversation goes on:
  // nothing is heard, and listening waits until it is on again. The recorder
  // keeps its stream with the tracks off, so a conversation muted with the
  // phone locked can listen again there.
  const [audioMuted, setAudioMuted] = useState(false);
  useEffect(() => {
    if (!isAudioMode) setAudioMuted(false);
  }, [isAudioMode]);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const composerShellRef = useRef<HTMLDivElement>(null);
  // Latched intent for conversational audio mode: VAD decided the user's
  // turn ended, and the dictated text should be submitted after the final
  // dictation chunk lands.
  const pendingAutoSendRef = useRef(false);
  const pendingAutoSendTimeoutRef = useRef<ReturnType<
    typeof setTimeout
  > | null>(null);
  const pendingConversationalStartRef = useRef(false);
  const shouldRestartAudioModeAfterResponseRef = useRef(false);
  const audioModeRestartSawPendingResponseRef = useRef(false);
  const dictationTargetRef = useRef<DictationTarget | null>(null);
  const scrollTextareaToEndRef = useRef(false);
  // Add state for file button processing
  const [isPastingFiles, setIsPastingFiles] = useState(false);
  const [isFileButtonProcessing, setIsFileButtonProcessing] = useState(false);
  const pendingSelectedFacetIdsRef = useRef<string[] | null>(null);
  // Compose session for which the user interactively chose facets. Once set,
  // the init effect treats that selection as authoritative so a chatId /
  // initialSelectedFacetIds change can't wipe it — notably the new-chat
  // null->real-id rename, which keeps the same composeSessionId. (ERMAIN-466)
  const userSelectedFacetsSessionRef = useRef<string | null>(null);
  const pendingSelectedChatProviderIdRef = useRef<string | null>(null);
  const audioTranscriptionStatusLastPollAtRef = useRef(0);
  const audioTranscriptionStatusPollIndexRef = useRef(0);
  const audioTranscriptionStatusPollInFlightRef = useRef(false);

  // Get necessary state from context instead of useChat()
  // isPendingResponse is true immediately when send is clicked (before streaming starts)
  const {
    isPendingResponse,
    isMessagingLoading,
    isUploading,
    cancelMessage,
    messagingError,
  } = useChatSession();
  const setMessagingError = useMessagingStore((state) => state.setError);
  const silentChatId = useFileUploadStore((state) => state.silentChatId);
  const uploadedFiles = useFileUploadStore((state) => state.uploadedFiles);
  const setSilentChatId = useFileUploadStore((state) => state.setSilentChatId);
  const setUploadStoreError = useFileUploadStore((state) => state.setError);
  const sendErrorText = useMemo(
    () => resolveChatSendErrorMessage(messagingError),
    [messagingError],
  );
  const wasPendingResponseRef = useRef(isPendingResponse);

  const clearPendingAutoSendTimeout = useCallback(() => {
    if (pendingAutoSendTimeoutRef.current === null) {
      return;
    }

    clearTimeout(pendingAutoSendTimeoutRef.current);
    pendingAutoSendTimeoutRef.current = null;
  }, []);

  const handleConversationVadAutoStop = useCallback(() => {
    const card = dictationTargetRef.current?.card;
    if (card) {
      card.ended = true;
      noteApprovalWordsEnded(card.key);
      return;
    }
    clearPendingAutoSendTimeout();
    pendingAutoSendRef.current = true;
    setConversationAutoSendSignal((signal) => signal + 1);
  }, [clearPendingAutoSendTimeout]);

  // The turn's words are dropped and the conversation listens again once
  // what holds it back is over, as after an answer.
  const dropTurnAndListenAgain = useCallback(() => {
    shouldRestartAudioModeAfterResponseRef.current = true;
    audioModeRestartSawPendingResponseRef.current = true;
    clearPendingAutoSendTimeout();
    pendingAutoSendRef.current = false;
    dictationTargetRef.current = null;
    setMessage("");
  }, [clearPendingAutoSendTimeout]);
  // Hiding the page, as a phone lock does, ended the turn without an error.
  // Listening again waits until the page is shown: a hidden page cannot open
  // the microphone.
  const pageHidden = useDocumentHidden();
  const listensWhenShownRef = useRef(false);
  const handleStoppedByHiddenPage = useCallback(() => {
    if (!isAudioMode || dictationTargetRef.current?.card) return;
    listensWhenShownRef.current = true;
    dropTurnAndListenAgain();
  }, [dropTurnAndListenAgain, isAudioMode]);
  /** Read live: the hook's state may lag behind the event that hid the page. */
  const restartWaitsForPage = useCallback(() => {
    if (!listensWhenShownRef.current) return false;
    if (document.visibilityState === "hidden") return true;
    listensWhenShownRef.current = false;
    return false;
  }, []);

  // Combine loading states
  const isLoading = propIsLoading ?? isMessagingLoading;

  // Get feature configurations
  const {
    enabled: uploadEnabled,
    maxSizeBytes: maxUploadBytes,
    maxSizeFormatted: maxUploadFormatted,
  } = useUploadFeature();
  const {
    enabled: audioTranscriptionEnabled,
    maxRecordingDurationSeconds,
    showModelSelectorInAudioMode,
  } = useAudioTranscriptionFeature();
  const {
    enabled: audioDictationEnabled,
    maxRecordingDurationSeconds: maxDictationDurationSeconds,
  } = useAudioDictationFeature();
  const {
    enabled: audioConversationalEnabled,
    speechEnabled,
    voiceCommandsEnabled,
    maxRecordingDurationSeconds: maxConversationalDurationSeconds,
    endOfTurnSilenceMs,
    cardEndOfTurnSilenceMs,
    minSpeechMs,
    cardMinSpeechMs,
    voiceStartBufferMs,
    voiceStartMaxWaitMs,
    hesitationWords,
    hesitationsByLanguage,
    listeningWordsByLanguage,
    stopWordsByLanguage,
    talkOverVoice,
    talkOverVoiceMinSpeechMs,
    voiceMediaStreamOutput,
    shellVoice,
  } = useAudioConversationalFeature();
  const speech = useSpeechPlayback();
  // Hesitations sound like the language the user spoke last.
  const hesitationLanguage =
    useSpokenLanguage((state) => state.turn) ?? mainLanguage();
  const isHesitationOnly = useMemo(
    () =>
      hesitationMatcher(
        hesitationWordsFor(
          hesitationLanguage,
          hesitationWords,
          hesitationsByLanguage,
        ),
      ),
    [hesitationLanguage, hesitationWords, hesitationsByLanguage],
  );
  const isListeningOnly = useMemo(
    () =>
      listeningMatcher(
        byLanguageTag(listeningWordsByLanguage, hesitationLanguage),
        isHesitationOnly,
      ),
    [hesitationLanguage, isHesitationOnly, listeningWordsByLanguage],
  );
  // A word too short to be a turn over the voice stops it when it says only
  // this: the voice commands' stop words, with fillers and listening words.
  // A language without its own takes the German and English ones, as the
  // voice commands do.
  const isStopOnly = useMemo(
    () =>
      stopMatcher(
        byLanguageTag(stopWordsByLanguage, hesitationLanguage) ??
          stopWordsByLanguage?.en,
        byLanguageTag(listeningWordsByLanguage, hesitationLanguage),
        isHesitationOnly,
      ),
    [
      hesitationLanguage,
      isHesitationOnly,
      listeningWordsByLanguage,
      stopWordsByLanguage,
    ],
  );
  useEffect(() => {
    configureVoiceStart({
      bufferMs: voiceStartBufferMs,
      maxWaitMs: voiceStartMaxWaitMs,
    });
  }, [voiceStartBufferMs, voiceStartMaxWaitMs]);
  useEffect(() => {
    configureVoiceOutput({ mediaStream: voiceMediaStreamOutput, shellVoice });
  }, [voiceMediaStreamOutput, shellVoice]);
  useEffect(() => {
    if (!isAudioMode) return;
    return holdConversationAudio();
  }, [isAudioMode]);
  useEffect(() => {
    useSpeechPlayback.setState({
      conversational: isAudioMode && Boolean(speechEnabled),
    });
    if (!isAudioMode) {
      stopSpeechPlayback();
      dropUnsentSpokenLanguage();
    }
    // Asked again each time audio mode starts, so a changed voice brings
    // lines in that voice; in each language the user may speak, so the
    // first turn in one already has its lines.
    if (isAudioMode && speechEnabled)
      for (const language of likelySpokenLanguages())
        prepareWaitLines(language).catch(() => {});
  }, [isAudioMode, speechEnabled]);
  useEffect(
    () => () => {
      useSpeechPlayback.setState({ conversational: false });
      stopSpeechPlayback();
    },
    [],
  );
  const {
    autofocus: shouldAutofocus,
    maxFiles: maxFilesPerMessage,
    keepToolsDropdownOpen,
  } = useChatInputFeature();
  const usageAdvisory = useUsageAdvisory();

  // Use local model selection hook
  const {
    availableModels: internalAvailableModels,
    selectedModel: internalSelectedModel,
    setSelectedModel: setInternalSelectedModel,
    isSelectionReady: internalIsSelectionReady,
    isModelsLoading,
    isModelsLoaded,
    modelsError,
    refetchModels,
  } = useActiveModelSelection({
    initialModel,
  });
  // A send needs the models.
  useStartHold("models", isModelsLoading);

  const availableModels = controlledAvailableModels ?? internalAvailableModels;
  const selectedModel = controlledSelectedModel ?? internalSelectedModel;
  const isSelectionReady =
    controlledIsModelSelectionReady ?? internalIsSelectionReady;
  const setSelectedModel = useCallback(
    (model: ChatModel) => {
      if (onControlledSelectedModelChange) {
        onControlledSelectedModelChange(model);
        return;
      }
      setInternalSelectedModel(model);
    },
    [onControlledSelectedModelChange, setInternalSelectedModel],
  );

  // Use our token management hook
  const {
    // Individual token limit states are not used directly but through isAnyTokenLimitExceeded
    isAnyTokenLimitExceeded,
    handleMessageTokenLimitExceeded,
    handleFileTokenLimitExceeded,
    resetTokenLimits,
    resetTokenLimitsOnFileRemoval,
  } = useTokenManagement();
  // Use the custom hook for chat input handling

  const {
    attachedFiles,
    fileError,
    setFileError,
    handleFilesUploaded,
    handleRemoveFile,
    handleRemoveAllFiles,
    setAttachedFiles,
    createSubmitHandler,
  } = useChatInputHandlers(maxFiles, handleFileAttachments, initialFiles);

  // A host that passes context items may stage uploads the file row does not
  // show (an email thread, a dropped email); the server checks those with the
  // staged files, per file against the upload size and together against its
  // per-message count, so the composer refuses what the server would.
  const includedUploads = useMemo(
    () => includedUploadItemsOf(contextItems),
    [contextItems],
  );
  // The verdict names a chip as the lane does, not by its upload's filename.
  const laneSendLimit = useMemo(
    () =>
      contextItems === undefined
        ? null
        : findComposerSendLimit(
            includedUploads.map((item) => ({
              name: item.label,
              size: item.estimate.size,
            })),
            attachedFiles,
            {
              maxBytes: maxUploadBytes,
              maxFormatted: maxUploadFormatted,
              maxFiles: Math.min(maxFiles, maxFilesPerMessage),
            },
          ),
    [
      attachedFiles,
      contextItems,
      includedUploads,
      maxFiles,
      maxFilesPerMessage,
      maxUploadBytes,
      maxUploadFormatted,
    ],
  );
  const effectiveSizeLimit = sizeLimitExceeded ?? laneSendLimit;
  const isComposerBlocked =
    isPastingFiles || isAnyTokenLimitExceeded || effectiveSizeLimit !== null;
  const sendLimit: ComposerSendLimit | undefined = isAnyTokenLimitExceeded
    ? "tokens"
    : effectiveSizeLimit?.kind;
  const sizeLimitPlaceholder = (() => {
    if (!effectiveSizeLimit) {
      return null;
    }
    const limit = effectiveSizeLimit.formatted;
    if (effectiveSizeLimit.kind === "count") {
      return t({
        id: "chat.input.sendLimit.count",
        message: `Cannot send: a message can carry at most ${limit} files. Remove some to send.`,
      });
    }
    const names = effectiveSizeLimit.names.join(", ");
    const count = effectiveSizeLimit.names.length;
    return t({
      id: "chat.input.sendLimit.size",
      message: plural(count, {
        one: `Cannot send: ${names} exceeds the ${limit} limit. Remove it to send.`,
        other: `Cannot send: ${names} exceed the ${limit} limit. Remove them to send.`,
      }),
    });
  })();

  // Layout, so a host chip built from this list never paints a frame that
  // disagrees with the file row.
  useLayoutEffect(() => {
    onStagedFilesChange?.(attachedFiles);
  }, [attachedFiles, onStagedFilesChange]);
  const attachedFilesRef = useRef(attachedFiles);
  useLayoutEffect(() => {
    attachedFilesRef.current = attachedFiles;
  }, [attachedFiles]);

  const hasComposeContent =
    message.trim().length > 0 || attachedFiles.length > 0;

  const {
    isRecording,
    isCapturingAudio: isRecordingCapturingAudio,
    isRecordingUpload,
    recordingError,
    setRecordingError,
    recordingBars,
    retryingAudioFileId,
    recordedDurationsMs,
    liveRecordingDuration,
    retryAudioTranscription,
    removeRecordedAudioFile,
    clearRecordedAudioFiles,
    hasRecordedAudioFile,
    toggleAudioRecording,
  } = useAudioTranscriptionRecorder({
    audioTranscriptionEnabled,
    uploadEnabled,
    maxRecordingDurationSeconds,
    vadAutoStopEnabled: false,
    chatId,
    silentChatId,
    setSilentChatId,
    assistantId,
    selectedModel,
    attachedFiles,
    setAttachedFiles,
  });

  const hasPendingConfirmation = useHasPendingConfirmation(chatId);
  const onlyWaitingConfirmations = useOnlyWaitingConfirmations(chatId);
  // A card asks the user something. Conversational mode then keeps the
  // microphone closed: words spoken now would be sent as a new message and
  // take the turn away from the card.
  const decisionWaiting = hasPendingConfirmation && !onlyWaitingConfirmations;
  const queueWait: ComposerQueueWait = onlyWaitingConfirmations
    ? "tasks"
    : hasPendingConfirmation
      ? "decision"
      : "reply";
  const cardSpeaking = useApprovalSpeech((state) => state.speaking);
  // Talking over the voice: the microphone may open while a reply's voice
  // speaks (or a spoken reply is still coming) and waits there for confirmed
  // speech. A card's voice is not talked over: the microphone stays closed
  // while a card waits, and its own listening opens once the card is quiet.
  const overVoiceAllowed =
    isAudioMode &&
    !audioMuted &&
    Boolean(talkOverVoice) &&
    Boolean(speechEnabled) &&
    speech.enabled;
  const overVoiceSpeaking =
    overVoiceAllowed &&
    (speech.playing ||
      cardSpeaking ||
      (isPendingResponse && !decisionWaiting && !speech.spokenPartDone));
  // A reply the user talked over: whether that was a turn or only a sound
  // is known once the recording has ended.
  const interruptedReplyRef = useRef(false);
  // That turn held the user's words: they are the next message now, and the
  // reply still coming stops where it is.
  const sendsNowRef = useRef(false);
  const stoppingReplyRef = useRef(false);
  /** The voice talked over was a wait line, not the reply's own. */
  const overWaitLineRef = useRef(false);
  const handleSpeechOverVoice = useCallback(() => {
    // A card listens only while its voice is quiet; another voice sounding
    // then falls silent, and the card's own reading is left as it is.
    if (dictationTargetRef.current?.card) {
      stopSpeechPlayback();
      return;
    }
    sendsNowRef.current = false;
    stoppingReplyRef.current = false;
    // Before the pause stops it: whether a wait line was what sounded.
    overWaitLineRef.current = waitLinePlaying();
    // The reply's voice pauses; a card the reply stops on is still said.
    pauseSpeechPlayback();
    stopApprovalSpeech();
    interruptedReplyRef.current = true;
    // Whatever the recording turns out to hold, the conversation listens
    // again afterwards: an empty turn must not leave it silent.
    shouldRestartAudioModeAfterResponseRef.current = true;
    audioModeRestartSawPendingResponseRef.current = true;
  }, []);

  const handleTurnLanguage = useCallback((language: string) => {
    // Words to a card are no turn of their own.
    if (dictationTargetRef.current?.card) return;
    noteSpokenTurnLanguage(language);
    prepareWaitLines(language).catch(() => {});
  }, []);

  const appendDictationTranscript = useCallback(
    ({ chunkIndex, transcript }: AudioDictationTranscriptChunk) => {
      const target = dictationTargetRef.current;
      if (!target) {
        return;
      }

      target.chunkTranscripts.set(chunkIndex, transcript);

      while (target.chunkTranscripts.has(target.nextChunkIndex)) {
        const nextTranscript =
          target.chunkTranscripts.get(target.nextChunkIndex) ?? "";
        target.chunkTranscripts.delete(target.nextChunkIndex);
        target.nextChunkIndex += 1;

        if (target.card) {
          // Words to a card are no turn: the wait of a later turn must not
          // count from them.
          takeSpeechEnd();
          target.card.words = appendDictationText(
            target.card.words,
            nextTranscript,
          );
          continue;
        }
        noteDictatedTranscript(target.sessionId, nextTranscript);

        if (target.sessionId === getActiveSessionId()) {
          if (nextTranscript.trim()) {
            // The first chunk always reveals where dictated text lands; later
            // ones follow only if the user has not scrolled up to reread.
            const textarea = textareaRef.current;
            if (
              !target.hasAppendedVisibleText ||
              (textarea && isScrolledToEnd(textarea))
            ) {
              scrollTextareaToEndRef.current = true;
            }
            target.hasAppendedVisibleText = true;
          }
          setMessage((current) => appendDictationText(current, nextTranscript));
          continue;
        }

        const draft = getComposeDraftBySessionId(target.sessionId);
        saveComposeDraftBySessionId(target.sessionId, {
          ...draft,
          message: appendDictationText(draft.message, nextTranscript),
        });
      }
    },
    [
      getActiveSessionId,
      getComposeDraftBySessionId,
      saveComposeDraftBySessionId,
    ],
  );

  const {
    isDictating,
    isDictationStarting,
    isDictationCompleting,
    isCapturingAudio,
    dictationError,
    setDictationError,
    dictationBars,
    isListeningOverVoice,
    heldHesitation,
    toggleDictation,
    cancelDictation,
    readRecordingSignals,
    spokeOnAfterVoice,
    speechOverVoiceMs,
    burstOverVoice,
  } = useAudioDictationRecorder({
    enabled: audioDictationEnabled || audioConversationalEnabled,
    mode: isAudioMode ? "conversational" : "dictation",
    maxRecordingDurationSeconds: isAudioMode
      ? maxConversationalDurationSeconds
      : maxDictationDurationSeconds,
    onTranscriptChunk: appendDictationTranscript,
    vadAutoStopEnabled: audioConversationalEnabled && isAudioMode,
    onVadAutoStop: handleConversationVadAutoStop,
    endOfTurnSilenceMs,
    minSpeechMs,
    isHesitationOnly,
    voiceSpeaking: overVoiceSpeaking,
    overVoiceMinSpeechMs: talkOverVoiceMinSpeechMs,
    onSpeechOverVoice: handleSpeechOverVoice,
    onVoicePaused: hushVoice,
    chatId,
    onTurnLanguage: handleTurnLanguage,
    onStoppedByHiddenPage: handleStoppedByHiddenPage,
    microphoneMuted: audioMuted,
  });

  const ownsAudio =
    isAudioMode || isDictating || isDictationStarting || isRecording;
  const showsListening =
    (isCapturingAudio && isDictating) || isListeningOverVoice;
  useEffect(() => {
    if (!ownsAudio) return;
    setReadAloudAudioModeActive(true);
    return () => setReadAloudAudioModeActive(false);
  }, [ownsAudio]);

  const toggleDictationForCurrentTarget = useCallback(() => {
    if (!isDictating) {
      dictationTargetRef.current = {
        sessionId: getActiveSessionId(),
        nextChunkIndex: 0,
        chunkTranscripts: new Map(),
        hasAppendedVisibleText: false,
      };
    }

    toggleDictation();
  }, [getActiveSessionId, isDictating, toggleDictation]);

  // Only the person's own taps: the conversation also starts and stops
  // dictation by itself on every turn.
  const toggleDictationByHand = useCallback(() => {
    playHaptic("light");
    toggleDictationForCurrentTarget();
  }, [toggleDictationForCurrentTarget]);

  // A send waits for the models and the tools; typing goes on meanwhile.
  const {
    ready: sendEssentialsReady,
    modelsReady,
    facetsReady,
    facets: {
      data: facetsData,
      error: facetsError,
      isLoading: isFacetsLoading,
      refetch: refetchFacets,
    },
  } = useSendEssentials({ isSelectionReady, isModelsLoaded, availableModels });
  useStartHold("facets", isFacetsLoading);
  const { fetcherOptions: fileFetchOptions } = useV1betaApiContext();
  const fileFetchOptionsRef = useRef(fileFetchOptions);
  const availableFacets = useMemo(() => facetsData?.facets ?? [], [facetsData]);
  const globalFacetSettings = facetsData?.global_facet_settings;

  const modelsFailed = !modelsReady && Boolean(modelsError);
  // Held per compose session: a switch to another chat ends it.
  const [sendHeldInSession, setSendHeldInSession] = useState<string | null>(
    null,
  );
  const isSendHeld = sendHeldInSession === composeSessionId;
  // The essentials as the last commit saw them: a held send goes one render
  // after they come in, so the tools they bring (the defaults, an
  // assistant's, those kept from before) are chosen by then.
  const [sendEssentialsSettled, setSendEssentialsSettled] =
    useState(sendEssentialsReady);
  useEffect(() => {
    setSendEssentialsSettled(sendEssentialsReady);
  }, [sendEssentialsReady]);
  // Counts the submits that sent, or handed the send to the run-mode choice.
  const sendsGoneRef = useRef(0);

  const [selectedFacetIds, setSelectedFacetIds] = useState<string[]>([]);

  // --- Assistant @-mentions ------------------------------------------------
  // The message text is the source of truth: this list only remembers which id
  // each `@Name` token stands for, and a token the user deletes stops counting.
  const [mentionedAssistants, setMentionedAssistants] = useState<
    AssistantMention[]
  >([]);
  const [trackedMentionTrigger, setMentionTrigger] =
    useState<MentionTrigger | null>(null);
  // The text can change with no caret event to re-detect it (a send from the
  // app's bar), so a trigger counts only while the text still holds it.
  const mentionTrigger =
    trackedMentionTrigger &&
    message.startsWith(
      mentionToken(trackedMentionTrigger.query),
      trackedMentionTrigger.startIndex,
    )
      ? trackedMentionTrigger
      : null;
  const dismissedMentionRef = useRef<{
    startIndex: number;
    text: string;
  } | null>(null);
  const assistantBrowserOpener = useRef<HTMLButtonElement | null>(null);
  const [isAssistantBrowserOpen, setIsAssistantBrowserOpen] = useState(false);
  const [isMcpToolsBrowserOpen, setIsMcpToolsBrowserOpen] = useState(false);
  const mentionPopoverRef = useRef<AssistantMentionPopoverHandle>(null);
  const {
    isAvailable: canMentionAssistants,
    suggested: suggestedAssistants,
    suggestedFromUsage,
    all: mentionableAssistants,
  } = useMentionableAssistants(assistantId);

  // --- Connectors: per-chat write switch and the tool browser ---------------
  // Gated like the mentions: on a host-injected feature flag plus a live
  // listing, never on env — the add-in gets the group through the same hook.
  const {
    isAvailable: canBrowseMcpTools,
    servers: mcpServers,
    isListingPending: isMcpListingPending,
  } = useBrowsableMcpServers({ assistantId, chatId });
  // The chat's own row says whether changes are off, so its "Read only" mode
  // shows with the first screen; the listing of servers comes after the start.
  const mayBrowseMcpTools = canBrowseMcpTools || isMcpListingPending;
  const mcpWriteTools = useChatMcpWriteTools({
    chatId,
    isAvailable: mayBrowseMcpTools,
  });
  const disabledMcpServers = useChatDisabledMcpServers({
    chatId,
    isAvailable: canBrowseMcpTools,
  });
  const disabledMcpTools = useChatDisabledMcpTools({
    chatId,
    isAvailable: canBrowseMcpTools,
  });

  // --- Wait-or-background for mentioned sends ------------------------------
  // Gated on the feature flags rather than `canMentionAssistants`: a restored
  // draft's tracked mentions outlive the assistant query, and whatever the
  // draft holds is what submit delegates to. Without the server-side
  // `allow_background` gate there is no popover at all — offering a choice the
  // server would downgrade to "wait" is worse than not asking.
  const {
    delegationDedicatedPicker,
    toolsMenuDescriptionDisplay,
    enabled: assistantsFeatureEnabled,
    delegationEnabled,
    discoveryEnabled,
    delegationAllowBackground,
  } = useAssistantsFeature();
  const resolveTurnMentions = useCallback(
    (text: string, tracked: AssistantMention[]) =>
      resolveMentionedAssistants(text, tracked).filter(
        (mention) =>
          !mention.kind ||
          (assistantsFeatureEnabled && delegationEnabled && discoveryEnabled),
      ),
    [assistantsFeatureEnabled, delegationEnabled, discoveryEnabled],
  );
  const canChooseDelegationRunMode = Boolean(
    assistantsFeatureEnabled && delegationEnabled && delegationAllowBackground,
  );
  // Which pending action the open popover decides for: a direct send or a
  // queue snapshot. Null = closed.
  const [delegationRunModeIntent, setDelegationRunModeIntent] = useState<
    "send" | "queue" | null
  >(null);
  // A made choice for the submit that follows it: null = nothing decided,
  // `{ runMode: undefined }` = the user chose "wait".
  const pendingRunModeChoiceRef = useRef<{
    runMode?: DelegationRunMode;
  } | null>(null);

  const shouldAskDelegationRunMode = useCallback(
    (candidateMessage: string, tracked: AssistantMention[]) =>
      canChooseDelegationRunMode &&
      resolveTurnMentions(candidateMessage, tracked).length > 0,
    [canChooseDelegationRunMode, resolveTurnMentions],
  );

  // --- Queue-the-next-message (ERMAIN-470) ---------------------------------
  // The queued payload lives in the messageQueueStore keyed by the stable
  // compose session (so it survives the new-chat null->real-id rename and stays
  // isolated per chat). Reading it through a store selector keeps the chip and
  // drain reactive without a manual invalidation token.
  const queuedMessage = useQueuedMessage(composeSessionId);
  const setQueuedBySessionId = useMessageQueueStore((state) => state.setQueued);
  const clearQueuedBySessionId = useMessageQueueStore(
    (state) => state.clearQueued,
  );
  const getQueuedBySessionId = useMessageQueueStore((state) => state.getQueued);
  // A queued message is "armed" the moment its turn ends; the actual send is
  // deferred one frame so a just-completed add-in turn's confirmation card can
  // register and hold the drain.
  const [isDrainArmed, setIsDrainArmed] = useState(false);
  // Depth-1 overwrite guard: a message is already queued and the user is trying
  // to queue another. We ask for confirmation (data-loss safety) before
  // replacing, rather than silently clobbering the earlier draft. The pending
  // record carries the delegation run mode already chosen for the replacing
  // draft, so confirming snapshots it with the queued message.
  const [queueReplacePending, setQueueReplacePending] = useState<
    false | { runMode?: DelegationRunMode }
  >(false);

  const openCardListening = useCallback(
    (key: string) => {
      dictationTargetRef.current = {
        sessionId: getActiveSessionId(),
        nextChunkIndex: 0,
        chunkTranscripts: new Map(),
        hasAppendedVisibleText: false,
        card: { key, words: "", ended: false },
      };
      toggleDictation({
        endOfTurnSilenceMs: resolveEndOfTurnSilenceMs(
          cardEndOfTurnSilenceMs,
          DEFAULT_CARD_END_OF_TURN_SILENCE_MS,
        ),
        minSpeechMs: resolveMinSpeechMs(
          cardMinSpeechMs,
          DEFAULT_CARD_MIN_SPEECH_MS,
        ),
        // The card's own rules answer a lone "äh" as listening.
        keepHesitations: true,
        // Its answer is never a word too short to confirm over a voice:
        // that may be the voice's own echo.
        burstsOverVoice: false,
      });
    },
    [
      cardEndOfTurnSilenceMs,
      cardMinSpeechMs,
      getActiveSessionId,
      toggleDictation,
    ],
  );
  // The card's target stays after a close: a late error is still known to be
  // the card's. Its words are not wanted any more and are not transcribed.
  const closeCardListening = useCallback(() => {
    if (isDictating || isDictationStarting) cancelDictation();
  }, [cancelDictation, isDictating, isDictationStarting]);
  const readCardTurn = useCallback(() => {
    const card = dictationTargetRef.current?.card;
    if (!card) return { words: "", ended: false };
    const recording = readRecordingSignals();
    return recording ? { ...card, recording } : card;
  }, [readRecordingSignals]);
  // A card listens only once its voice is quiet, as without talking over:
  // nothing said over a card's voice can reach it.
  useApprovalCardListening({
    enabled:
      isAudioMode &&
      !audioMuted &&
      decisionWaiting &&
      audioConversationalEnabled &&
      Boolean(voiceCommandsEnabled) &&
      Boolean(speechEnabled) &&
      speech.enabled &&
      speech.cards,
    recorderOpen: isDictating || isDictationStarting,
    recorderIdle:
      !isDictating && !isDictationStarting && !isDictationCompleting,
    open: openCardListening,
    close: closeCardListening,
    readTurn: readCardTurn,
  });
  // A change asked for by voice is answered before the microphone opens for
  // a new message: by its corrected card, or by a sentence about what came.
  const { holding: changeAwaited } = useApprovalChangeOutcome({
    enabled: isAudioMode && Boolean(speechEnabled) && speech.enabled,
    responding: isPendingResponse,
    decisionWaiting,
    voicePlaying: speech.playing,
  });

  // Enter-while-a-turn-is-generating queues the draft instead of sending.
  // Gated on isPendingResponse specifically (a turn is in flight) — not the
  // broader send lock, which also covers the initial history load that produces
  // no completion edge to drain on. Returns true when it consumed the event.
  //
  // A mentioned draft first asks wait-or-background; the resolved choice
  // re-enters through `decidedDelegation` and is snapshotted with the queued
  // message — the mode belongs to that draft, not to whatever is selected when
  // the drain later fires.
  const enqueueCurrentMessage = useCallback(
    (decidedDelegation?: { runMode?: DelegationRunMode }): boolean => {
      if (!isPendingResponse || isComposerBlocked) {
        return false;
      }
      // Leave the audio/dictation auto-send flows untouched.
      if (
        isDictating ||
        isDictationStarting ||
        isDictationCompleting ||
        isCapturingAudio
      ) {
        return false;
      }
      const trimmedMessage = message.trim();
      if (!trimmedMessage && attachedFiles.length === 0) {
        return false;
      }
      if (
        !decidedDelegation &&
        shouldAskDelegationRunMode(trimmedMessage, mentionedAssistants)
      ) {
        setDelegationRunModeIntent("queue");
        return true;
      }
      // Depth-1: a message is already queued — confirm before overwriting it
      // (data-loss safety) rather than silently replacing. Both Enter and the
      // Send/Queue button reach this choke point, so the guard covers both.
      if (getQueuedBySessionId(composeSessionId)) {
        setQueueReplacePending({ runMode: decidedDelegation?.runMode });
        return true;
      }
      playHaptic("light");
      settleDictation(composeSessionId, trimmedMessage);
      setQueuedBySessionId(composeSessionId, {
        message: trimmedMessage,
        attachedFiles,
        mentionedAssistants: pruneTrackedMentions(
          trimmedMessage,
          mentionedAssistants,
        ),
        ...(decidedDelegation?.runMode
          ? { delegationRunMode: decidedDelegation.runMode }
          : {}),
      });
      setMessage("");
      handleRemoveAllFiles();
      return true;
    },
    [
      isPendingResponse,
      isComposerBlocked,
      isDictating,
      isDictationStarting,
      isDictationCompleting,
      isCapturingAudio,
      message,
      attachedFiles,
      mentionedAssistants,
      shouldAskDelegationRunMode,
      getQueuedBySessionId,
      setQueuedBySessionId,
      composeSessionId,
      handleRemoveAllFiles,
    ],
  );

  // Confirmed overwrite: replace the queued message with the current composer
  // draft and clear the composer.
  const commitQueueReplace = useCallback(() => {
    const trimmedMessage = message.trim();
    if (trimmedMessage || attachedFiles.length > 0) {
      playHaptic("light");
      const runMode = queueReplacePending
        ? queueReplacePending.runMode
        : undefined;
      settleDictation(composeSessionId, trimmedMessage);
      setQueuedBySessionId(composeSessionId, {
        message: trimmedMessage,
        attachedFiles,
        mentionedAssistants: pruneTrackedMentions(
          trimmedMessage,
          mentionedAssistants,
        ),
        ...(runMode ? { delegationRunMode: runMode } : {}),
      });
      setMessage("");
      handleRemoveAllFiles();
    }
    setQueueReplacePending(false);
  }, [
    message,
    attachedFiles,
    mentionedAssistants,
    queueReplacePending,
    setQueuedBySessionId,
    composeSessionId,
    handleRemoveAllFiles,
  ]);

  // Return a queued payload to the composer (chip click-to-edit, abort, error),
  // merging with whatever the user has typed since so no text or file is lost.
  // An answered wait-or-background choice is deliberately NOT restored: back
  // in the composer the draft is editable again, so the next send asks afresh.
  const restoreQueuedToComposer = useCallback(
    (queued: ComposeDraftState) => {
      const merged = mergeComposeDrafts(queued, {
        message,
        attachedFiles,
        mentionedAssistants,
      });
      setMessage(merged.message);
      setAttachedFiles(merged.attachedFiles.slice(0, maxFiles));
      setMentionedAssistants(merged.mentionedAssistants);
      clearQueuedBySessionId(composeSessionId);
      setIsDrainArmed(false);
      setQueueReplacePending(false);
    },
    [
      message,
      attachedFiles,
      mentionedAssistants,
      maxFiles,
      setAttachedFiles,
      clearQueuedBySessionId,
      composeSessionId,
    ],
  );

  const cancelQueuedMessage = useCallback(() => {
    clearQueuedBySessionId(composeSessionId);
    setIsDrainArmed(false);
    setQueueReplacePending(false);
  }, [clearQueuedBySessionId, composeSessionId]);

  const facetIdsByDefault = useMemo(() => {
    return availableFacets
      .filter((facet) => facet.default_enabled)
      .map((facet) => facet.id);
  }, [availableFacets]);

  const sanitizeFacetSelection = useCallback(
    (facetIds: string[]) => {
      const availableFacetIdSet = new Set(
        availableFacets.map((facet) => facet.id),
      );
      let nextSelectedFacetIds = facetIds.filter((facetId) =>
        availableFacetIdSet.has(facetId),
      );
      if (
        globalFacetSettings?.only_single_facet &&
        nextSelectedFacetIds.length
      ) {
        nextSelectedFacetIds = nextSelectedFacetIds.slice(0, 1);
      }
      return nextSelectedFacetIds;
    },
    [availableFacets, globalFacetSettings?.only_single_facet],
  );

  const applySelectedFacetIds = useCallback(
    (nextSelectedFacetIds: string[]) => {
      if (enforceSelectedFacetIds) {
        const lockedSelectedFacetIds = sanitizeFacetSelection(
          initialSelectedFacetIds ?? [],
        );
        pendingSelectedFacetIdsRef.current = null;
        setSelectedFacetIds(lockedSelectedFacetIds);
        onFacetSelectionChange?.(lockedSelectedFacetIds);
        return;
      }

      pendingSelectedFacetIdsRef.current = nextSelectedFacetIds;
      if (availableFacets.length === 0) {
        setSelectedFacetIds([]);
        onFacetSelectionChange?.([]);
        return;
      }
      const sanitizedSelectedFacetIds =
        sanitizeFacetSelection(nextSelectedFacetIds);
      pendingSelectedFacetIdsRef.current = null;
      setSelectedFacetIds(sanitizedSelectedFacetIds);
      onFacetSelectionChange?.(sanitizedSelectedFacetIds);
    },
    [
      availableFacets.length,
      enforceSelectedFacetIds,
      initialSelectedFacetIds,
      onFacetSelectionChange,
      sanitizeFacetSelection,
    ],
  );

  const toggleFacetId = useCallback(
    (facetId: string) => {
      if (enforceSelectedFacetIds) {
        return;
      }

      userSelectedFacetsSessionRef.current = composeSessionId;
      const isSelected = selectedFacetIds.includes(facetId);
      const nextSelectedFacetIds = isSelected
        ? selectedFacetIds.filter((id) => id !== facetId)
        : globalFacetSettings?.only_single_facet
          ? [facetId]
          : [...selectedFacetIds, facetId];
      applySelectedFacetIds(nextSelectedFacetIds);
    },
    [
      applySelectedFacetIds,
      composeSessionId,
      enforceSelectedFacetIds,
      globalFacetSettings?.only_single_facet,
      selectedFacetIds,
    ],
  );

  const selectedFacets = useMemo(() => {
    const selected = new Set(selectedFacetIds);
    return availableFacets.filter((facet) => selected.has(facet.id));
  }, [availableFacets, selectedFacetIds]);

  const reasoningEffort = useChatReasoningEffort({
    chatId,
    models: availableModels,
    selectedFacets,
  });

  const focusAddMenuTrigger = useCallback(() => {
    formRef.current
      ?.querySelector<HTMLElement>(
        '[data-testid="chat-input-add-menu-trigger"]',
      )
      ?.focus();
  }, []);

  const setDraftMessage = useCallback(
    (nextMessage: string, options?: DraftMessageOptions) => {
      setMessage((current) =>
        options?.onlyIfEmpty && current.trim() !== "" ? current : nextMessage,
      );
      if (options?.focus ?? true) {
        textareaRef.current?.focus();
      }
    },
    [],
  );

  /** The composer bar hook's latest; `active` while the app draws the bar. */
  const barRef = useRef<ComposerBar | null>(null);
  const focusInput = useCallback(() => {
    if (barRef.current?.active) {
      void barRef.current.focus();
      return;
    }
    textareaRef.current?.focus();
  }, []);

  const restoreFocusAfterBudgetDismiss = useCallback(() => {
    const shell = composerShellRef.current;
    if (!shell) return;
    const ownerDocument = shell.ownerDocument;
    focusInput();
    if (textareaRef.current === ownerDocument.activeElement) return;

    const controls = shell.querySelectorAll<HTMLElement>(
      // eslint-disable-next-line lingui/no-unlocalized-strings -- CSS selector
      "button, a[href], input, select, textarea, [tabindex]",
    );
    for (const control of controls) {
      if (
        control.tabIndex < 0 ||
        // eslint-disable-next-line lingui/no-unlocalized-strings -- CSS selector
        control.matches(":disabled, [aria-disabled='true']")
      ) {
        continue;
      }
      control.focus();
      if (control === ownerDocument.activeElement) return;
    }
    shell.focus();
  }, [focusInput]);

  // The handle is built above the pending-caret hook, whose layout effect has
  // to stay behind the auto-resize one, so the method reaches it through a ref.
  const appendToDraftRef = useRef<
    (block: string, options?: AppendToDraftOptions) => void
  >(() => {});
  const appendToDraft = useCallback(
    (block: string, options?: AppendToDraftOptions) => {
      appendToDraftRef.current(block, options);
    },
    [],
  );

  const applySelectedChatProviderId = useCallback(
    (chatProviderId: string) => {
      pendingSelectedChatProviderIdRef.current = chatProviderId;
      if (availableModels.length === 0) {
        return;
      }

      const matchedModel = availableModels.find(
        (model) => model.chat_provider_id === chatProviderId,
      );
      if (!matchedModel) {
        return;
      }

      pendingSelectedChatProviderIdRef.current = null;
      setSelectedModel(matchedModel);
    },
    [availableModels, setSelectedModel],
  );

  // A host call, so not gated by the compose lock: a host replacing files
  // calls it in the same tick its upload resolves, while this closure can
  // still read `isUploading`. The user's own paths keep their lock.
  const removeUploadedFiles = useCallback(
    (fileIds: string[]) => {
      const ids = new Set(fileIds);
      if (ids.size === 0) {
        return;
      }
      for (const fileId of ids) {
        removeRecordedAudioFile(fileId);
        handleRemoveFile(fileId);
      }
      resetTokenLimitsOnFileRemoval(
        attachedFilesRef.current.filter((file) => !ids.has(file.id)).length,
        message.trim().length,
      );
    },
    [
      handleRemoveFile,
      message,
      removeRecordedAudioFile,
      resetTokenLimitsOnFileRemoval,
    ],
  );

  useImperativeHandle(
    ref,
    () => ({
      setDraftMessage,
      appendToDraft,
      focusInput,
      // Like a pick in the menu, so the selection outlives the new chat
      // getting its id.
      setSelectedFacetIds: (facetIds: string[]) => {
        userSelectedFacetsSessionRef.current = composeSessionId;
        applySelectedFacetIds(facetIds);
      },
      setSelectedChatProviderId: applySelectedChatProviderId,
      toggleFacetId,
      addUploadedFiles: handleFilesUploaded,
      removeUploadedFiles,
      clearQueuedMessage: () => clearQueuedBySessionId(composeSessionId),
    }),
    [
      clearQueuedBySessionId,
      composeSessionId,
      handleFilesUploaded,
      removeUploadedFiles,
      applySelectedChatProviderId,
      applySelectedFacetIds,
      appendToDraft,
      focusInput,
      setDraftMessage,
      toggleFacetId,
    ],
  );

  useEffect(() => {
    const pendingSelectedChatProviderId =
      pendingSelectedChatProviderIdRef.current;
    if (!pendingSelectedChatProviderId || availableModels.length === 0) {
      return;
    }

    const matchedModel = availableModels.find(
      (model) => model.chat_provider_id === pendingSelectedChatProviderId,
    );
    if (!matchedModel) {
      return;
    }

    pendingSelectedChatProviderIdRef.current = null;
    setSelectedModel(matchedModel);
  }, [availableModels, setSelectedModel]);

  useEffect(() => {
    if (externalUploadError instanceof Error) {
      setFileError(externalUploadError.message);
    } else if (typeof externalUploadError === "string") {
      setFileError(externalUploadError);
    } else {
      setFileError(null);
    }
  }, [externalUploadError, setFileError]);

  useEffect(() => {
    onSelectedChatProviderIdChange?.(selectedModel?.chat_provider_id ?? null);
  }, [onSelectedChatProviderIdChange, selectedModel?.chat_provider_id]);

  // Tracks the session whose draft is currently mirrored into local
  // `message` / `attachedFiles`. The chat-switch effect below advances this
  // ref atomically with the swap, which means the per-change persist effect
  // always writes under the OLD session id during a switch render —
  // preventing it from polluting the incoming session's draft before the
  // swap reads it.
  const activeComposeSessionIdRef = useRef(composeSessionId);

  const hasPersistedInitialDraftRef = useRef(false);

  useLayoutEffect(() => {
    if (isUploading) return holdComposeReload();
  }, [isUploading]);

  useLayoutEffect(
    () =>
      registerComposeReloadOptions(composeSessionId, () => ({
        selectedFacetIds,
        selectedChatProviderId: selectedModel?.chat_provider_id,
      })),
    [composeSessionId, selectedFacetIds, selectedModel],
  );

  useLayoutEffect(() => {
    const options = takeComposeReloadOptions(composeSessionId);
    if (!options) return;
    userSelectedFacetsSessionRef.current = composeSessionId;
    applySelectedFacetIds(options.selectedFacetIds);
    if (options.selectedChatProviderId)
      applySelectedChatProviderId(options.selectedChatProviderId);
  }, [composeSessionId, applySelectedFacetIds, applySelectedChatProviderId]);

  // Persist draft state for the currently active session.
  useEffect(() => {
    // The mount write only echoes the draft we seeded from, and on a remount
    // it would land after the outgoing instance folded its queued message into
    // that same draft — clobbering it with the empty composer. Skip it.
    if (!hasPersistedInitialDraftRef.current) {
      hasPersistedInitialDraftRef.current = true;
      return;
    }
    saveComposeDraftBySessionId(activeComposeSessionIdRef.current, {
      message,
      attachedFiles,
      mentionedAssistants,
    });
  }, [
    message,
    attachedFiles,
    mentionedAssistants,
    saveComposeDraftBySessionId,
  ]);

  // Seed the composer from this session's stored draft, so a remount (New Chat
  // bumping ChatProvider's mountKey, or the empty-state → messages layout flip)
  // doesn't present an empty composer for a chat that has one. This has to be a
  // layout effect: the outgoing instance's teardown below runs in the same
  // phase, and seeding any earlier would read the draft before it folds its
  // queued message in.
  useLayoutEffect(() => {
    const sessionId = activeComposeSessionIdRef.current;
    const stored = getComposeDraftBySessionId(sessionId);
    const refused = useComposeSessionStore
      .getState()
      .takeRefusedDraft(sessionId);
    const draft = refused ? mergeComposeDrafts(refused, stored) : stored;
    if (draft.message) {
      setMessage(draft.message);
    }
    if (draft.attachedFiles.length) {
      setAttachedFiles(draft.attachedFiles);
    }
    if (draft.mentionedAssistants.length) {
      setMentionedAssistants(draft.mentionedAssistants);
    }
    // Mount-only: later session switches are handled by the switch effect.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // A remount tears this component down without a session switch, so the
  // switch effect below never runs. Fold any queued message back into the
  // chat's draft here, or it stays in the queue store waiting for a turn that
  // this chat is no longer showing — and would auto-send on return. (ERMAIN-470)
  useLayoutEffect(() => {
    return () => {
      const sessionId = activeComposeSessionIdRef.current;
      const queued = getQueuedBySessionId(sessionId);
      if (!queued) {
        return;
      }
      saveComposeDraftBySessionId(
        sessionId,
        mergeComposeDrafts(queued, getComposeDraftBySessionId(sessionId)),
      );
      clearQueuedBySessionId(sessionId);
    };
  }, [
    getQueuedBySessionId,
    getComposeDraftBySessionId,
    saveComposeDraftBySessionId,
    clearQueuedBySessionId,
  ]);

  // On chat switch, persist outgoing draft against the previous session and
  // restore the incoming draft for the new session. Because the session id
  // *follows* the chat across a sentinel → real-chatId rename, that
  // transition does NOT trigger a switch here — the session stays the same.
  useEffect(() => {
    const previousSessionId = activeComposeSessionIdRef.current;
    if (previousSessionId === composeSessionId) {
      return;
    }

    setSendHeldInSession(null);
    pendingRunModeChoiceRef.current = null;

    // Leaving a chat with a queued message drops it back to a draft on that
    // chat (ERMAIN-470): it never auto-sends in the background and reappears in
    // the composer when the user returns.
    const outgoingQueued = getQueuedBySessionId(previousSessionId);
    const outgoingComposer = {
      message,
      attachedFiles,
      mentionedAssistants,
    };
    const outgoingDraft = outgoingQueued
      ? mergeComposeDrafts(outgoingQueued, outgoingComposer)
      : outgoingComposer;
    saveComposeDraftBySessionId(previousSessionId, outgoingDraft);
    if (outgoingQueued) {
      clearQueuedBySessionId(previousSessionId);
      setIsDrainArmed(false);
      setQueueReplacePending(false);
    }
    const stored = getComposeDraftBySessionId(composeSessionId);
    const refused = useComposeSessionStore
      .getState()
      .takeRefusedDraft(composeSessionId);
    const incoming = refused ? mergeComposeDrafts(refused, stored) : stored;
    activeComposeSessionIdRef.current = composeSessionId;
    setMessage(incoming.message);
    setAttachedFiles(incoming.attachedFiles);
    setMentionedAssistants(incoming.mentionedAssistants);
  }, [
    composeSessionId,
    message,
    attachedFiles,
    mentionedAssistants,
    getComposeDraftBySessionId,
    saveComposeDraftBySessionId,
    getQueuedBySessionId,
    clearQueuedBySessionId,
    setAttachedFiles,
  ]);

  useEffect(() => {
    if (!refusedDraft) return;
    const draft = useComposeSessionStore
      .getState()
      .takeRefusedDraft(composeSessionId);
    if (!draft) return;
    const merged = mergeComposeDrafts(draft, {
      message,
      attachedFiles,
      mentionedAssistants,
    });
    setMessage(merged.message);
    setAttachedFiles(merged.attachedFiles);
    setMentionedAssistants(merged.mentionedAssistants);
  }, [
    attachedFiles,
    composeSessionId,
    mentionedAssistants,
    message,
    refusedDraft,
    setAttachedFiles,
  ]);

  const hasReconciledMentionsRef = useRef(false);

  // Deleting a token drops the mention: reconcile against the text on every
  // change. `pruneTrackedMentions` returns the same array when nothing was
  // dropped, so this settles in one pass.
  useEffect(() => {
    // The mount run still closes over the pre-seed empty text while the seed
    // above has already restored the draft's mentions, so it would prune every
    // one of them. The seed changes `message`, which re-runs this in the same
    // flush against the text they belong to.
    if (!hasReconciledMentionsRef.current) {
      hasReconciledMentionsRef.current = true;
      return;
    }
    setMentionedAssistants((tracked) =>
      tracked.length === 0 ? tracked : pruneTrackedMentions(message, tracked),
    );
  }, [message]);

  useEffect(() => {
    if (availableFacets.length === 0) {
      setSelectedFacetIds((previousSelectedFacetIds) =>
        previousSelectedFacetIds.length === 0 ? previousSelectedFacetIds : [],
      );
      onFacetSelectionChange?.([]);
      return;
    }

    const hasPendingSelection = pendingSelectedFacetIdsRef.current !== null;

    // A facet the user picked for this compose session outranks re-init: don't
    // let a chatId / initialSelectedFacetIds change wipe it (the new-chat
    // null->real-id rename keeps the session, so a tool chosen mid-generation
    // survives). Genuine chat switches change the session and still re-init; an
    // explicit imperative push always applies. (ERMAIN-466)
    if (
      !hasPendingSelection &&
      !enforceSelectedFacetIds &&
      userSelectedFacetsSessionRef.current === composeSessionId
    ) {
      setSelectedFacetIds((previousSelectedFacetIds) => {
        const sanitized = sanitizeFacetSelection(previousSelectedFacetIds);
        return areFacetIdListsEqual(previousSelectedFacetIds, sanitized)
          ? previousSelectedFacetIds
          : sanitized;
      });
      return;
    }

    const hasExplicitInitialSelection = initialSelectedFacetIds !== undefined;
    const initialSelection = hasPendingSelection
      ? pendingSelectedFacetIdsRef.current
      : hasExplicitInitialSelection
        ? initialSelectedFacetIds
        : facetIdsByDefault;
    const nextSelectedFacetIds = sanitizeFacetSelection(initialSelection ?? []);

    setSelectedFacetIds((previousSelectedFacetIds) =>
      areFacetIdListsEqual(previousSelectedFacetIds, nextSelectedFacetIds)
        ? previousSelectedFacetIds
        : nextSelectedFacetIds,
    );
    if (hasPendingSelection) {
      pendingSelectedFacetIdsRef.current = null;
      onFacetSelectionChange?.(nextSelectedFacetIds);
      return;
    }
    if (
      !hasExplicitInitialSelection ||
      !areFacetIdListsEqual(initialSelectedFacetIds, nextSelectedFacetIds)
    ) {
      onFacetSelectionChange?.(nextSelectedFacetIds);
    }
  }, [
    availableFacets,
    chatId,
    composeSessionId,
    enforceSelectedFacetIds,
    facetIdsByDefault,
    initialSelectedFacetIds,
    onFacetSelectionChange,
    sanitizeFacetSelection,
  ]);

  // Log attachedFiles received from the hook
  logger.log("Received attachedFiles from hook:", attachedFiles);

  const hasIncompleteAudioTranscription = attachedFiles.some(
    (file) =>
      file.audio_transcription &&
      !isAudioTranscriptionComplete(
        file.audio_transcription.status,
        file.audio_transcription.chunks,
      ),
  );

  useEffect(() => {
    fileFetchOptionsRef.current = fileFetchOptions;
  }, [fileFetchOptions]);

  const incompleteAudioTranscriptionFileIds = useMemo(
    () =>
      attachedFiles
        .filter(
          (file) =>
            file.audio_transcription &&
            !isAudioTranscriptionComplete(
              file.audio_transcription.status,
              file.audio_transcription.chunks,
            ),
        )
        .map((file) => file.id),
    [attachedFiles],
  );

  useEffect(() => {
    if (incompleteAudioTranscriptionFileIds.length === 0) {
      return;
    }

    let isCancelled = false;

    const refreshNextIncompleteAudioTranscription = async () => {
      if (audioTranscriptionStatusPollInFlightRef.current) {
        return;
      }

      const now = Date.now();
      if (
        now - audioTranscriptionStatusLastPollAtRef.current <
        AUDIO_TRANSCRIPTION_STATUS_POLL_INTERVAL_MS
      ) {
        return;
      }

      audioTranscriptionStatusLastPollAtRef.current = now;
      audioTranscriptionStatusPollInFlightRef.current = true;

      const fileId =
        incompleteAudioTranscriptionFileIds[
          audioTranscriptionStatusPollIndexRef.current %
            incompleteAudioTranscriptionFileIds.length
        ];
      audioTranscriptionStatusPollIndexRef.current += 1;

      try {
        const refreshedFile = await fetchGetFile({
          ...fileFetchOptionsRef.current,
          pathParams: { fileId },
        });

        if (isCancelled) {
          return;
        }

        setAttachedFiles(
          attachedFiles.map((file) =>
            file.id === refreshedFile.id ? refreshedFile : file,
          ),
        );
      } catch {
        // Status polling is best-effort; keep the existing attachment state
        // when a transient refresh request fails.
      } finally {
        audioTranscriptionStatusPollInFlightRef.current = false;
      }
    };

    void refreshNextIncompleteAudioTranscription();
    const intervalId = window.setInterval(
      () => void refreshNextIncompleteAudioTranscription(),
      AUDIO_TRANSCRIPTION_STATUS_POLL_INTERVAL_MS,
    );

    return () => {
      isCancelled = true;
      window.clearInterval(intervalId);
    };
  }, [attachedFiles, incompleteAudioTranscriptionFileIds, setAttachedFiles]);

  // Create the submit handler
  // Use isPendingResponse instead of isStreaming to block submission immediately when send is clicked
  //
  // Important: do NOT wrap this in useCallback/useMemo with narrow deps.
  // `createSubmitHandler` captures `message`, `attachedFiles`, the
  // disabled flag, and the inner submit callback at call time. The
  // audio-mode auto-send relies on `handleSubmit` being rebuilt with
  // fresh values every render so that `formRef.current?.requestSubmit()`
  // (fired from a post-commit effect) sees the just-committed state.
  // Memoizing this silently breaks auto-send.
  const compaction = useChatCompaction({
    chatId,
    previousMessageId,
    chatProviderId: selectedModel?.chat_provider_id,
    selectedFacetIds,
    disabled: disabled || isLoading || isPendingResponse,
  });
  const compactionDescription = t({
    id: "chat.compaction.description",
    message:
      "Future replies will use a summary of this chat. Some details may be lost.",
  });
  const handleSubmit = createSubmitHandler(
    message,
    attachedFiles,
    (messageContent, inputFileIds) => {
      if (isComposerBlocked) {
        return;
      }
      // Don't allow sending until transcription completes for attached audio files
      if (hasIncompleteAudioTranscription) {
        return;
      }
      if (isDictationCompleting) {
        return;
      }
      sendsGoneRef.current += 1;
      // A conversation's turns go by themselves, often with the phone put away.
      if (!isAudioMode) playHaptic("light");

      settleDictation(composeSessionId, messageContent);
      const resolvedMentions = resolveTurnMentions(
        messageContent,
        mentionedAssistants,
      );
      // Set for the duration of this synchronous submit by the wrapper below;
      // "wait" stays undefined so the request omits the field.
      const delegationRunMode = pendingRunModeChoiceRef.current?.runMode;

      const mcpWriteToolsSeed = mcpWriteTools.newChatSeed;
      const disabledMcpServersSeed = disabledMcpServers.newChatSeed;
      const disabledMcpToolsSeed = disabledMcpTools.newChatSeed;

      logger.log("Submit:", {
        messagePreview:
          messageContent.substring(0, 20) +
          (messageContent.length > 20 ? "..." : ""),
        files: inputFileIds,
        model: selectedModel?.chat_provider_id,
        selectedFacetIds,
        mentionedAssistantIds: resolvedMentions
          .filter((mention) => !mention.kind)
          .map((mention) => mention.id),
        delegationRunMode,
        mcpWriteToolsSeed,
        disabledMcpServersSeed,
        disabledMcpToolsSeed,
      });
      // The trailing arguments are only passed when set: hosts compare the
      // call shape, and a chat that takes the defaults must look unchanged.
      if (disabledMcpToolsSeed !== undefined) {
        onSendMessage(
          messageContent,
          inputFileIds,
          selectedModel?.chat_provider_id,
          selectedFacetIds,
          resolvedMentions,
          delegationRunMode,
          mcpWriteToolsSeed,
          disabledMcpServersSeed,
          disabledMcpToolsSeed,
        );
      } else if (disabledMcpServersSeed !== undefined) {
        onSendMessage(
          messageContent,
          inputFileIds,
          selectedModel?.chat_provider_id,
          selectedFacetIds,
          resolvedMentions,
          delegationRunMode,
          mcpWriteToolsSeed,
          disabledMcpServersSeed,
        );
      } else if (mcpWriteToolsSeed !== undefined) {
        onSendMessage(
          messageContent,
          inputFileIds,
          selectedModel?.chat_provider_id,
          selectedFacetIds,
          resolvedMentions,
          delegationRunMode,
          mcpWriteToolsSeed,
        );
      } else if (delegationRunMode) {
        onSendMessage(
          messageContent,
          inputFileIds,
          selectedModel?.chat_provider_id,
          selectedFacetIds,
          resolvedMentions,
          delegationRunMode,
        );
      } else {
        onSendMessage(
          messageContent,
          inputFileIds,
          selectedModel?.chat_provider_id,
          selectedFacetIds,
          resolvedMentions,
        );
      }
    },
    isLoading ||
      isPendingResponse ||
      compaction.isPending ||
      // Refused before the handler clears the draft, so it survives.
      !sendEssentialsReady ||
      isComposerBlocked ||
      hasIncompleteAudioTranscription ||
      isDictating ||
      isDictationStarting ||
      isDictationCompleting,
    disabled,
    () => setMessage(""),
  );

  // Auto-resize textarea. A layout effect, and ahead of the pending caret, so
  // the caret is placed in a box that already has its final height.
  useLayoutEffect(() => {
    const textarea = textareaRef.current;
    if (textarea) {
      fitTextareaHeight(textarea);
      if (scrollTextareaToEndRef.current) {
        textarea.scrollTop = textarea.scrollHeight;
      }
    }
    scrollTextareaToEndRef.current = false;
  }, [message]);

  const placeTextareaCaret = usePendingCaret(textareaRef);
  // In the app's bar the caret and the keyboard stay in its field.
  const placeCaret = useCallback(
    (text: string, caret: number) => {
      const bar = barRef.current;
      if (!bar?.active) {
        placeTextareaCaret(text, caret);
        bar?.placeCaret(text, caret);
        return;
      }
      bar.placeCaret(text, caret);
      void bar.focus();
    },
    [placeTextareaCaret],
  );

  useEffect(() => {
    appendToDraftRef.current = (block, options) => {
      const next = appendBlockToDraft(
        textareaRef.current?.value ?? "",
        block,
        options,
      );
      scrollTextareaToEndRef.current = true;
      setMessage(next);
      placeCaret(next, next.length);
    };
  }, [placeCaret]);

  useEffect(() => {
    const wasPendingResponse = wasPendingResponseRef.current;
    wasPendingResponseRef.current = isPendingResponse;

    if (wasPendingResponse && !isPendingResponse) {
      // The turn just ended (completed, closed, aborted, or errored — the
      // falling edge covers them all). Arm the drain if a message is queued for
      // this session; the drain effect decides send-vs-restore and holds while
      // a confirmation card is pending. Abort clears the queue before this fires
      // (Stop restores it), so an aborted turn never arms. (ERMAIN-470)
      if (getQueuedBySessionId(composeSessionId)) {
        setIsDrainArmed(true);
      }
      // Refocus only when focus is nowhere or already in the composer. The
      // textarea stays live during a turn, so a dialog or menu opened
      // meanwhile keeps focus.
      requestAnimationFrame(() => {
        const active = document.activeElement;
        // A keyboard user walking the context chips keeps their place.
        if (active?.closest('[data-ui="composer-context-lane"]')) {
          return;
        }
        // Text selected in the page (focus stays on the body) would be lost
        // to the focus. A textarea's own selection reports as collapsed.
        if (document.getSelection()?.isCollapsed === false) {
          return;
        }
        if (
          active === null ||
          active === document.body ||
          formRef.current?.contains(active)
        ) {
          textareaRef.current?.focus();
        }
      });
    }
  }, [isPendingResponse, getQueuedBySessionId, composeSessionId]);

  // Drain the queued message once its turn has fully finished (ERMAIN-470).
  // Runs on the armed edge and whenever the hold inputs change (a confirmation
  // card resolving, an error arriving). The send is deferred one frame so a
  // just-completed add-in turn's confirmation card — which registers in a
  // post-commit effect — can hold the drain before we commit to sending.
  useEffect(() => {
    if (!isDrainArmed) {
      return;
    }
    const queued = getQueuedBySessionId(composeSessionId);
    if (!queued) {
      setIsDrainArmed(false);
      return;
    }
    // A fresh turn started before we could drain — wait for its edge.
    if (isPendingResponse) {
      return;
    }
    // The turn failed — return the queued content to the composer, never send.
    if (messagingError) {
      restoreQueuedToComposer(queued);
      return;
    }
    // Hold on a new chat's first turn until its real id has propagated. The
    // confirmation registry is keyed by chatId (the add-in card only knows the
    // real id), while the queue is keyed by composeSessionId which exists
    // before chatId does — so draining while chatId is still null could send
    // past a consent card about to register under the real id. chatId always
    // becomes non-null after chat_created, so this only defers, never wedges.
    if (!chatId) {
      return;
    }
    // Hold while a tool-consent card is unresolved (add-in). This effect
    // re-runs when the card resolves and hasPendingConfirmation flips false.
    if (hasPendingConfirmation) {
      return;
    }
    // Hold while the composer surface is busy (the add-in raises `disabled`
    // during email drop/expansion and upload). Draining now would send ahead of
    // attachments still being staged; the effect re-runs when `disabled` clears.
    if (disabled) {
      return;
    }
    // Same hold for a size or count overrun: the effect re-runs when it
    // clears.
    if (effectiveSizeLimit) {
      return;
    }
    // A draft queued while a reopened chat's running answer streams can be
    // due before the models or the tools are in: it stays queued until they
    // are, never goes out without them.
    if (!sendEssentialsReady) {
      return;
    }
    // Defer past this commit's post-render effects (a just-completed add-in
    // turn registers its confirmation card in one of them) before deciding.
    const timer = setTimeout(() => {
      // Re-check imperatively: a confirmation card may have registered in the
      // tick we just waited out.
      if (useConfirmationRegistryStore.getState().hasPending(chatId)) {
        return;
      }
      const stillQueued = getQueuedBySessionId(composeSessionId);
      if (!stillQueued) {
        setIsDrainArmed(false);
        return;
      }
      // Clear before sending so a re-render during the (async, in the add-in)
      // onSendMessage can't re-drain the same payload.
      clearQueuedBySessionId(composeSessionId);
      setIsDrainArmed(false);
      setQueueReplacePending(false);
      // Model/facets are read live (not snapshotted at enqueue) so a selection
      // the user changes while the message waits applies to the sent message.
      // Mentions are the exception: they are part of the queued text — and the
      // delegation run mode travels with them, answered for this draft when it
      // was queued.
      const queuedInputFileIds =
        stillQueued.attachedFiles.length > 0
          ? stillQueued.attachedFiles.map((file) => file.id)
          : undefined;
      const queuedMentionedAssistants = resolveTurnMentions(
        stillQueued.message,
        stillQueued.mentionedAssistants,
      );
      if (stillQueued.delegationRunMode) {
        onSendMessage(
          stillQueued.message,
          queuedInputFileIds,
          selectedModel?.chat_provider_id,
          selectedFacetIds,
          queuedMentionedAssistants,
          stillQueued.delegationRunMode,
        );
      } else {
        onSendMessage(
          stillQueued.message,
          queuedInputFileIds,
          selectedModel?.chat_provider_id,
          selectedFacetIds,
          queuedMentionedAssistants,
        );
      }
    }, 0);
    return () => clearTimeout(timer);
  }, [
    isDrainArmed,
    resolveTurnMentions,
    isPendingResponse,
    messagingError,
    hasPendingConfirmation,
    disabled,
    effectiveSizeLimit,
    sendEssentialsReady,
    getQueuedBySessionId,
    composeSessionId,
    chatId,
    clearQueuedBySessionId,
    restoreQueuedToComposer,
    onSendMessage,
    selectedModel,
    selectedFacetIds,
  ]);

  const uploadFiles = useCallback(
    async (files: File[]) => {
      if (!externalUploadFiles) {
        return undefined;
      }

      const uploadedFiles = await externalUploadFiles(files);
      if (uploadedFiles && uploadedFiles.length > 0) {
        handleFilesUploaded(uploadedFiles);
      }

      return uploadedFiles;
    },
    [externalUploadFiles, handleFilesUploaded],
  );

  // Split so the composer stays live during generation (ERMAIN-466): only
  // sendLocked gates Send/Enter; composeLocked gates the draft surfaces.
  const sendLocked = isLoading || isPendingResponse || compaction.isPending;
  const composeLocked =
    compaction.isPending ||
    disabled ||
    isUploading ||
    isFileButtonProcessing ||
    isPastingFiles ||
    isRecording ||
    isRecordingUpload;
  const isDisabled = composeLocked || sendLocked;
  const audioTranscriptionControls = useMemo(
    (): ChatInputAudioTranscriptionControls => ({
      canRetry: hasRecordedAudioFile,
      retryingFileId: retryingAudioFileId,
      onRetry: (fileId) => void retryAudioTranscription(fileId),
      disabled: isDisabled || isRecordingUpload,
      cancelable: true,
    }),
    [
      hasRecordedAudioFile,
      retryingAudioFileId,
      retryAudioTranscription,
      isDisabled,
      isRecordingUpload,
    ],
  );
  const audioStatusAnnouncement = useAudioTranscriptionAnnouncements(
    attachedFiles,
    chatId,
  );
  const showAudioStatusLive =
    audioTranscriptionEnabled ||
    attachedFiles.some(isAudioTranscriptionAttachment);

  const handleTextareaPaste = useCallback(
    async (event: ReactClipboardEvent<HTMLTextAreaElement>) => {
      if (composeLocked) return;
      const selection = readClipboardSelection(event.clipboardData);
      if (!selection) return;
      event.preventDefault();

      const field = event.currentTarget;
      const { selectionStart, selectionEnd, value } = field;
      const resources = selection.resources.flatMap(({ file }) =>
        file ? [file] : [],
      );
      const availableSlots = Math.max(0, maxFiles - attachedFiles.length);
      const files = disambiguatePastedImageFileNames(
        resources.slice(0, availableSlots),
        [
          ...uploadedFiles.map((file) => file.filename),
          ...attachedFiles.map((file) => file.filename),
        ],
      );
      const references = new Map<File, FileUploadItem>();
      let uploaded: FileUploadItem[] | undefined;
      if (externalUploadFiles && files.length) {
        setIsPastingFiles(true);
        try {
          uploaded = await externalUploadFiles(files);
        } catch (error) {
          logger.error("Clipboard upload failed", error);
        } finally {
          setIsPastingFiles(false);
        }
      }
      if (
        field !== textareaRef.current ||
        activeComposeSessionIdRef.current !== composeSessionId
      )
        return;
      if (uploaded?.length) {
        handleFilesUploaded(uploaded);
        const remaining = [...uploaded];
        files.forEach((file, index) => {
          const match = remaining.findIndex(
            (item) => item.filename === file.name,
          );
          if (match >= 0)
            references.set(resources[index], remaining.splice(match, 1)[0]);
        });
      }
      const failed =
        selection.resources.some(({ file }) => !file) ||
        resources
          .slice(0, availableSlots)
          .some((file) => !references.has(file));
      const problems = [
        resources.length > availableSlots &&
          new TooManyFilesError(maxFiles).message,
        failed &&
          t({
            id: "chat.input.pasteAttachmentFailed",
            message: "Some pasted attachments could not be added.",
          }),
      ].filter(Boolean);
      if (problems.length > 0) {
        setFileError(problems.join(" "));
      }
      const text = selection.markdown(references);
      if (!text) return;
      const start =
        field.value === value ? selectionStart : field.selectionStart;
      const end = field.value === value ? selectionEnd : field.selectionEnd;
      const next = field.value.slice(0, start) + text + field.value.slice(end);
      const caret = start + text.length;
      const previous = field.value;
      setMentionedAssistants((tracked) =>
        moveSelectedMentions(previous, next, caret, tracked),
      );
      setMessage(next);
      placeCaret(next, caret);
    },
    [
      attachedFiles,
      composeLocked,
      composeSessionId,
      externalUploadFiles,
      handleFilesUploaded,
      maxFiles,
      placeCaret,
      setFileError,
      uploadedFiles,
    ],
  );

  // Keep the caret-derived trigger current: typing moves it, and so does a
  // plain caret move, which can leave or re-enter a half-typed mention.
  const syncMentionTriggerAt = useCallback(
    (value: string, caret: number) => {
      if (!canMentionAssistants) {
        return;
      }
      const trigger = detectMentionTrigger(value.slice(0, caret));
      const dismissed = dismissedMentionRef.current;
      const isDismissed =
        trigger !== null &&
        dismissed !== null &&
        dismissed.startIndex === trigger.startIndex &&
        dismissed.text === value;
      setMentionTrigger(isDismissed ? null : trigger);
    },
    [canMentionAssistants],
  );
  const syncMentionTrigger = useCallback(
    (element: HTMLTextAreaElement) =>
      syncMentionTriggerAt(element.value, element.selectionStart),
    [syncMentionTriggerAt],
  );

  // Escape and click-outside dismiss the picker for one fragment. Without
  // remembering which, the keyup of that very Escape — or any later caret move
  // over the same untouched text — re-detects it and pops the picker back.
  const dismissMentionTrigger = useCallback(() => {
    dismissedMentionRef.current = mentionTrigger
      ? { startIndex: mentionTrigger.startIndex, text: message }
      : null;
    setMentionTrigger(null);
  }, [mentionTrigger, message]);

  const insertAssistantMention = useCallback(
    (assistant: MentionableAssistant) => {
      // Without a live trigger the mention was picked from a menu rather than
      // typed, so it lands at the end of the draft instead of at the caret.
      const hasTrigger = mentionTrigger !== null;
      const text =
        hasTrigger || message.length === 0 || /\s$/.test(message)
          ? message
          : `${message} `;
      // A trigger ends at the caret it was found at, in the page's field or
      // the app's bar, which may have stepped aside since (the browse dialog).
      const caret = mentionTrigger
        ? mentionTrigger.startIndex + mentionToken(mentionTrigger.query).length
        : text.length;
      const trigger = mentionTrigger ?? { query: "", startIndex: text.length };
      // Quote a real assistant named Any to distinguish it from discovery in saved text.
      const name =
        assistant.name === "Any" &&
        !assistant.kind &&
        mentionableAssistants.some((row) => row.kind === "discovery")
          ? JSON.stringify(assistant.name)
          : assistant.name;
      const next = applyMentionSelection(text, caret, trigger, name);
      const selection = selectedMention(
        name === assistant.name
          ? assistant
          : { ...assistant, token: `@${name}` },
        next.text,
        trigger.startIndex,
      );

      setMessage(next.text);
      setMentionedAssistants((previous) => {
        const tracked = moveSelectedMentions(
          text,
          next.text,
          next.caret,
          previous,
        );
        if (selection.kind === "discovery")
          return [...tracked.filter((m) => !m.kind), selection];
        return tracked.some(
          (mention) =>
            mention.id === selection.id && mention.name === selection.name,
        )
          ? tracked
          : [...tracked, selection];
      });
      setMentionTrigger(null);
      placeCaret(next.text, next.caret);
    },
    [message, mentionTrigger, placeCaret, mentionableAssistants],
  );

  // A typed query searches everything accessible; an empty one shows the
  // suggestions, which is what the menus offer too.
  const mentionMatches = useMemo(() => {
    if (!mentionTrigger) {
      return [];
    }
    const query = mentionTrigger.query.toLowerCase();
    if (!query) {
      return suggestedAssistants;
    }
    return mentionableAssistants
      .filter((assistant) => assistant.name.toLowerCase().includes(query))
      .slice(0, MENTION_SUGGESTION_LIMIT);
  }, [mentionTrigger, mentionableAssistants, suggestedAssistants]);

  // What the draft hands to now, which the lists on a phone tick.
  const turnMentions = useMemo(
    () => resolveTurnMentions(message, mentionedAssistants),
    [resolveTurnMentions, message, mentionedAssistants],
  );
  const chosenMentionIds = useMemo(
    () => new Set(turnMentions.map((mention) => mention.id)),
    [turnMentions],
  );

  // The browse dialog is opened from the picker and keeps the in-progress
  // trigger alive, so that a pick there still replaces the typed fragment.
  const isMentionPickerOpen =
    canMentionAssistants &&
    !composeLocked &&
    !isAssistantBrowserOpen &&
    mentionMatches.length > 0;

  const assistantPickerLabel = t({
    id: "chatInput.mentions.sectionHeader",
    message: "Assistants",
  });
  const showDedicatedPicker = canMentionAssistants && delegationDedicatedPicker;
  const showAssistantMenuRow =
    canMentionAssistants && !delegationDedicatedPicker;
  const assistantMentionSection = useMemo(
    () =>
      showAssistantMenuRow
        ? buildAssistantMentionSection({
            suggested: suggestedAssistants,
            suggestedFromUsage,
            onOpen: () => setIsAssistantBrowserOpen(true),
            disabled: composeLocked,
          })
        : undefined,
    [
      showAssistantMenuRow,
      composeLocked,
      suggestedAssistants,
      suggestedFromUsage,
    ],
  );

  const mcpToolsSection = useMemo(
    () =>
      canBrowseMcpTools
        ? buildMcpToolsSection({
            servers: mcpServers,
            disabledServerIds: disabledMcpServers.disabledServerIds,
            writeToolsEnabled: mcpWriteTools.enabled,
            onOpen: () => setIsMcpToolsBrowserOpen(true),
            disabled: composeLocked,
          })
        : undefined,
    [
      canBrowseMcpTools,
      composeLocked,
      disabledMcpServers.disabledServerIds,
      mcpServers,
      mcpWriteTools.enabled,
    ],
  );

  // With changes off, the composer says so where the next send's modes are
  // drawn, so a paused document edit is never a mystery; ending the mode
  // turns changes back on.
  const readOnlyMode = useMemo<ComposerMode | null>(
    () =>
      mayBrowseMcpTools && !mcpWriteTools.enabled
        ? {
            id: "connectors.read-only",
            label: t({
              id: "chatInput.connectors.readOnlyMode.label",
              message: "Read only",
            }),
            icon: "lock",
            description: describeAllowChanges({
              enabled: false,
              pausesHostActions: pausesHostActionsWhenWritesOff,
            }),
            endLabel: t({
              id: "chatInput.connectors.readOnlyMode.end",
              message: "Allow changes again",
            }),
            onEnd: mcpWriteTools.toggle,
            endedAnnouncement: t({
              id: "chatInput.connectors.readOnlyMode.ended",
              message: "Changes allowed again.",
            }),
            locked: composeLocked || mcpWriteTools.isSaving,
          }
        : null,
    [
      mayBrowseMcpTools,
      composeLocked,
      mcpWriteTools.enabled,
      mcpWriteTools.isSaving,
      mcpWriteTools.toggle,
      pausesHostActionsWhenWritesOff,
    ],
  );
  const visibleComposerModes = useMemo(
    () =>
      readOnlyMode ? [...(composerModes ?? []), readOnlyMode] : composerModes,
    [composerModes, readOnlyMode],
  );

  // Collapse the file-upload button and the Tools dropdown into a single "+"
  // menu (ChatInputAddControls): on mobile, or whenever a host registers extra
  // add-menu content (e.g. the Outlook add-in's email-content sources, which
  // ride in via componentRegistry.ChatAddMenuExtraContent regardless of width).
  // Still skipped when a host overrides the whole selector (ChatFileSourceSelector).
  const isMobile = useIsMobile();
  // An app that draws the composer as its bar draws it at any width; the
  // web composer then keeps the phone's one line and "+" it mirrors.
  const [appDrawsBar] = useState(offersComposerBar);
  const canUploadFiles = Boolean(handleFileAttachments) && uploadEnabled;
  const hasFacets = availableFacets.length > 0;
  const hasAddMenuExtraContent =
    componentRegistry.ChatAddMenuExtraContent != null;
  const useUnifiedMobileMenu =
    (isMobile || hasAddMenuExtraContent || appDrawsBar) &&
    componentRegistry.ChatFileSourceSelector == null &&
    (canUploadFiles ||
      hasFacets ||
      hasAddMenuExtraContent ||
      showAssistantMenuRow ||
      (showDedicatedPicker && compaction.available) ||
      // The listing comes after the start: counted while it may still find
      // servers, so a covering app's first screen draws the composer it
      // keeps (its bar). Only a listing that finds none changes it back.
      mayBrowseMcpTools);

  const isNarrowTouchScreen = useIsNarrowTouchScreen();
  const isTouchPointer = useIsTouchPointer();
  const oneLineComposer =
    showControls &&
    useUnifiedMobileMenu &&
    (isNarrowTouchScreen || appDrawsBar);
  // The layout changes the field's width and padding under a kept draft.
  useLayoutEffect(() => {
    if (textareaRef.current) {
      fitTextareaHeight(textareaRef.current);
    }
  }, [oneLineComposer]);
  // Add token limit exceeded to disabled state for the send button
  const isSendDisabled =
    isDisabled ||
    isComposerBlocked ||
    hasIncompleteAudioTranscription ||
    isDictating ||
    isDictationStarting ||
    isDictationCompleting;

  // Enhanced file removal handler using token management hook
  const handleRemoveFileById = useCallback(
    (fileId: string) => {
      const fileToRemove = attachedFiles.find((file) => file.id === fileId);
      // A recording still being worked on has no transcript to lose: its
      // remove control is "Cancel transcription".
      const cancelsTranscription = Boolean(
        fileToRemove && audioTranscriptionTileStatus(fileToRemove)?.busy,
      );
      if (
        fileToRemove &&
        isAudioTranscriptionAttachment(fileToRemove) &&
        !cancelsTranscription &&
        !window.confirm(
          t`Removing this audio attachment will also clear its transcription. Continue?`,
        )
      ) {
        return;
      }

      removeRecordedAudioFile(fileId);
      handleRemoveFile(fileId);

      // Reset token limits if this was the last file
      resetTokenLimitsOnFileRemoval(
        attachedFiles.length - 1,
        message.trim().length,
      );
    },
    [
      handleRemoveFile,
      removeRecordedAudioFile,
      attachedFiles,
      message,
      resetTokenLimitsOnFileRemoval,
    ],
  );

  // Enhanced version of handleRemoveAllFiles that also resets token limits
  const handleRemoveAllFilesWithTokenReset = useCallback(() => {
    clearRecordedAudioFiles();
    handleRemoveAllFiles();

    // Reset token limits when all files are removed
    resetTokenLimits(message.trim().length);
  }, [
    clearRecordedAudioFiles,
    handleRemoveAllFiles,
    resetTokenLimits,
    message,
  ]);

  // Files a context chip stands for are drawn by that chip, not the file row,
  // but stay staged: they still count against `maxFiles` and still send. So
  // only a chip that says it sends them (included, or loading) may hide them;
  // under any other state they show in the row, which is what goes out.
  const claimedFileIds = useMemo(
    () => claimedFileIdsOf(contextItems),
    [contextItems],
  );

  const warnedClaimsRef = useRef(new Set<string>());
  useEffect(() => {
    if (!import.meta.env.DEV || !contextItems) {
      return;
    }
    const staged = new Set(attachedFiles.map((file) => file.id));
    for (const item of contextItems) {
      if (
        item.state !== "included" &&
        item.state !== "loading" &&
        item.claimsFileIds?.some((fileId) => staged.has(fileId)) &&
        !warnedClaimsRef.current.has(item.id)
      ) {
        warnedClaimsRef.current.add(item.id);
        console.warn(
          `[ChatInput] "${item.id}" is ${item.state} but its claimed files are still staged, so they send and show in the file row. Unstage them when the item stops being sent.`,
        );
      }
    }
  }, [contextItems, attachedFiles]);

  const overLimitItemIds = useMemo(
    () =>
      new Set(
        includedUploads
          .filter((item) => item.estimate.size > maxUploadBytes)
          .map((item) => item.id),
      ),
    [includedUploads, maxUploadBytes],
  );

  // While the composer is locked (an upload, a compaction, a recording) the
  // file row cannot change, so neither can a chip standing for some of it.
  // A chip whose upload is over the size limit shows that it blocks Send.
  const laneItems = useMemo(() => {
    if (
      contextItems === undefined ||
      (!composeLocked && overLimitItemIds.size === 0)
    ) {
      return contextItems;
    }
    return contextItems.map((item) => {
      let next = item;
      if (overLimitItemIds.has(item.id)) {
        const limit = maxUploadFormatted;
        const reason = t({
          id: "chat.input.sendLimit.chipMeta",
          message: `Over the ${limit} limit`,
        });
        next = {
          ...next,
          tone: "error",
          toneIcon: "tone",
          meta: next.meta ? `${reason} · ${next.meta}` : reason,
        };
      }
      if (composeLocked && next.claimsFileIds?.length && !next.locked) {
        next = { ...next, locked: true };
      }
      return next;
    });
  }, [contextItems, composeLocked, overLimitItemIds, maxUploadFormatted]);
  const stagedFiles = useMemo(
    () =>
      attachedFiles.map((file) => {
        if (!file.audio_transcription) {
          return file;
        }
        const length: Pick<
          AudioTranscriptionState,
          "recorded_duration_ms" | "recording_elapsed_ms"
        > | null =
          file.id in recordedDurationsMs
            ? { recorded_duration_ms: recordedDurationsMs[file.id] }
            : liveRecordingDuration?.fileUploadId === file.id
              ? { recording_elapsed_ms: liveRecordingDuration.durationMs }
              : null;
        if (!length) {
          return file;
        }
        const audioTranscription: NonNullable<
          FileUploadItem["audio_transcription"]
        > &
          AudioTranscriptionState = {
          ...file.audio_transcription,
          ...length,
        };
        return { ...file, audio_transcription: audioTranscription };
      }),
    [attachedFiles, recordedDurationsMs, liveRecordingDuration],
  );
  const slotFiles = useMemo(
    () => unclaimedFiles(stagedFiles, claimedFileIds),
    [stagedFiles, claimedFileIds],
  );

  // One token reset for the batch: per-file removal would read a stale count
  // on every call and ask the audio confirmation once per file.
  const handleRemoveFilesByIds = useCallback(
    (fileIds: string[]) => {
      if (composeLocked) {
        return;
      }
      const ids = new Set(fileIds);
      const removing = attachedFiles.filter((file) => ids.has(file.id));
      if (removing.length === 0) {
        return;
      }
      for (const file of removing) {
        removeRecordedAudioFile(file.id);
        handleRemoveFile(file.id);
      }
      resetTokenLimitsOnFileRemoval(
        attachedFiles.length - removing.length,
        message.trim().length,
      );
    },
    [
      attachedFiles,
      composeLocked,
      handleRemoveFile,
      message,
      removeRecordedAudioFile,
      resetTokenLimitsOnFileRemoval,
    ],
  );

  // The lane is memoized; a handler that changed with every keystroke would
  // re-render every chip on every keystroke.
  const removeClaimedFilesRef = useRef(handleRemoveFilesByIds);
  useLayoutEffect(() => {
    removeClaimedFilesRef.current = handleRemoveFilesByIds;
  }, [handleRemoveFilesByIds]);
  const removeClaimedFiles = useCallback(
    (fileIds: string[]) => removeClaimedFilesRef.current(fileIds),
    [],
  );

  // "Remove all" only touches the files the row shows.
  const handleRemoveUnclaimedFiles = useCallback(
    () => handleRemoveFilesByIds(slotFiles.map((file) => file.id)),
    [handleRemoveFilesByIds, slotFiles],
  );

  const includedEstimates = useStableFileList(
    useMemo(() => includedEstimatesOf(contextItems), [contextItems]),
  );
  const effectiveVirtualFiles = useMemo(
    () =>
      includedEstimates.length === 0
        ? virtualFiles
        : [...(virtualFiles ?? []), ...includedEstimates],
    [virtualFiles, includedEstimates],
  );

  // Callback for file button processing state change
  const handleFileButtonProcessingChange = useCallback(
    (isProcessing: boolean) => {
      setIsFileButtonProcessing(isProcessing);
    },
    [],
  );

  // Determine if send button should be enabled
  // Use isPendingResponse instead of isStreaming to disable immediately when send is clicked
  const canSendMessage =
    (message.trim() || attachedFiles.length > 0) &&
    !isLoading &&
    !isPendingResponse &&
    !disabled &&
    !isUploading &&
    !isComposerBlocked &&
    !isRecording &&
    !hasIncompleteAudioTranscription &&
    !isDictationCompleting;

  const isConversationalAudioActive =
    isAudioMode &&
    (isCapturingAudio ||
      isDictating ||
      isDictationStarting ||
      isDictationCompleting);

  // Like canSendMessage but for queuing the next message DURING a streaming
  // turn (ERMAIN-470): valid only while a turn is in flight, gated on real
  // content, and suppressed during any audio/dictation capture (which own their
  // own send path) so the trailing controls never exceed Stop + one action.
  const canQueueMessage =
    isPendingResponse &&
    hasComposeContent &&
    !isComposerBlocked &&
    !disabled &&
    !isUploading &&
    !isRecording &&
    !hasIncompleteAudioTranscription &&
    !isDictationCompleting &&
    !isConversationalAudioActive &&
    !isDictating &&
    !isDictationStarting &&
    !isCapturingAudio;
  const canSendNow = Boolean(canSendMessage) && !isSendDisabled;

  // Chokepoint in front of handleSubmit (form submit, Enter, and the
  // post-choice resubmit all pass through): a mentioned send that has not
  // answered wait-or-background yet opens the popover INSTEAD of submitting,
  // leaving the draft untouched so a cancel costs nothing. Only a send that
  // would actually fire is intercepted — the popover must never outlive a
  // submit that handleSubmit would have dropped. Not memoized for the same
  // reason as handleSubmit above.
  const handleComposerSubmit = (e: FormEvent) => {
    const decided = pendingRunModeChoiceRef.current;
    if (
      !decided &&
      Boolean(canSendMessage) &&
      !isSendDisabled &&
      shouldAskDelegationRunMode(message.trim(), mentionedAssistants)
    ) {
      e.preventDefault();
      sendsGoneRef.current += 1;
      setDelegationRunModeIntent("send");
      return;
    }
    // Held until the essentials are in (the effect below); a delegation
    // choice already made is kept.
    if (!sendEssentialsReady && Boolean(canSendMessage) && !isSendDisabled) {
      e.preventDefault();
      setSendHeldInSession(composeSessionId);
      return;
    }
    try {
      // The submit callback inside handleSubmit reads the choice from the ref
      // synchronously; clearing in `finally` keeps a submit that never reaches
      // the callback (guards, empty draft) from leaking the choice into a
      // later, unrelated send.
      handleSubmit(e);
    } finally {
      pendingRunModeChoiceRef.current = null;
    }
  };

  // A popover choice resumes the intercepted action with the chosen mode.
  const resolveDelegationRunModeChoice = useCallback(
    (runMode?: DelegationRunMode) => {
      const intent = delegationRunModeIntent;
      setDelegationRunModeIntent(null);
      if (!intent) {
        return;
      }
      focusInput();
      if (intent === "queue" && enqueueCurrentMessage({ runMode })) {
        return;
      }
      // Direct send — or the turn ended while the queue choice was open, in
      // which case the draft can simply be sent now.
      pendingRunModeChoiceRef.current = { runMode };
      formRef.current?.requestSubmit();
    },
    [delegationRunModeIntent, enqueueCurrentMessage, focusInput],
  );

  // A held send goes once the models and the tools are in, through the same
  // submit as a press then, so it carries the model and tools chosen by
  // then. Emptying the composer or switching chats ends the hold. A failed
  // list keeps it: its notice offers a retry, and the send goes once that
  // loads. While the composer could not send (disabled, a file uploading, a
  // recording or transcript unfinished) it stays held; a reply that began
  // meanwhile gets the message queued after it, as a press then would.
  useEffect(() => {
    if (!isSendHeld) {
      return;
    }
    const endHold = () => {
      // A run-mode choice made for this send must not reach a later one.
      pendingRunModeChoiceRef.current = null;
      setSendHeldInSession(null);
    };
    if (!hasComposeContent) {
      endHold();
      return;
    }
    if (!sendEssentialsReady || !sendEssentialsSettled) {
      return;
    }
    // The composer shows another chat's draft: never send it into this one.
    if (activeComposeSessionIdRef.current !== composeSessionId) {
      endHold();
      return;
    }
    if (isPendingResponse) {
      if (
        canQueueMessage &&
        enqueueCurrentMessage(pendingRunModeChoiceRef.current ?? undefined)
      ) {
        endHold();
      }
      return;
    }
    if (!canSendNow) {
      return;
    }
    const sendsGone = sendsGoneRef.current;
    formRef.current?.requestSubmit();
    if (sendsGoneRef.current !== sendsGone) {
      setSendHeldInSession(null);
    }
  }, [
    isSendHeld,
    hasComposeContent,
    sendEssentialsReady,
    sendEssentialsSettled,
    composeSessionId,
    isPendingResponse,
    canQueueMessage,
    enqueueCurrentMessage,
    canSendNow,
  ]);

  // Escape/click-away: the send is abandoned entirely and the draft stays.
  const cancelDelegationRunModeChoice = useCallback(() => {
    setDelegationRunModeIntent(null);
    focusInput();
  }, [focusInput]);

  const shouldShowAudioModeSelector =
    audioConversationalEnabled && audioTranscriptionEnabled;

  const { microphone: microphonePhase, recording: recordingPhase } =
    composerPhases({
      isDictating,
      isDictationStarting,
      isDictationCompleting,
      isCapturingAudio,
      isRecording,
      isRecordingCapturingAudio,
      isRecordingUpload,
    });
  // The send button slot becomes the audio entry point when the compose
  // input is clean. If both audio paths are enabled, it asks the user which
  // mode to start; otherwise it starts the one available audio flow. A host
  // app's composer bar draws the same buttons.
  const controls = composerControls({
    replyPending: isPendingResponse,
    hasContent: hasComposeContent,
    canQueue: canQueueMessage,
    audioMode:
      audioConversationalEnabled || audioTranscriptionEnabled
        ? { on: isAudioMode }
        : undefined,
    recording: audioTranscriptionEnabled
      ? { phase: recordingPhase }
      : undefined,
    microphone: microphonePhase,
    dictation: Boolean(audioDictationEnabled),
  });
  // eslint-disable-next-line lingui/no-unlocalized-strings -- a button's name
  const audioBesideStop = controls.includes("audioWhileReply");
  // Beside the button that ends a conversation: its microphone off and on
  // again while it goes on, filled while off.
  const muteButton = controls.includes("mute") && (
    <Button
      type="button"
      variant={audioMuted ? "primary" : "secondary"}
      size="sm"
      geometry="icon"
      icon={<MicrophoneMuteIcon className="size-5" />}
      onClick={() => setConversationMuted(!audioMuted)}
      aria-pressed={audioMuted}
      aria-label={audioMuteButtonLabel(false)}
      data-testid="chat-input-audio-mute"
    />
  );
  const isAudioModeButtonDisabled =
    disabled ||
    isLoading ||
    isUploading ||
    isFileButtonProcessing ||
    isAnyTokenLimitExceeded ||
    hasIncompleteAudioTranscription ||
    isRecording ||
    isRecordingUpload ||
    isDictationCompleting;

  const startConversationalAudioMode = useCallback(() => {
    if (!audioConversationalEnabled) {
      return;
    }
    playHaptic("light");
    // Before the unlock: where the app shell takes the conversation's audio,
    // the page creates none of its own.
    void openConversationAudio();

    if (speechEnabled) {
      // Resume playback from the user gesture, before microphone startup,
      // also with replies off: the user may turn them on during the mode.
      void unlockSpeechPlayback();
      // The settings as they are now, also after an earlier failed answer.
      void refreshVoiceTraces();
    }

    toast.dismiss(AUDIO_MODE_SELECTOR_TOAST_ID);
    clearPendingAutoSendTimeout();
    pendingAutoSendRef.current = false;
    pendingConversationalStartRef.current = true;
    setConversationStartSignal((signal) => signal + 1);
    if (!isAudioMode) {
      setIsAudioMode(true);
    }
  }, [
    audioConversationalEnabled,
    clearPendingAutoSendTimeout,
    isAudioMode,
    setIsAudioMode,
    speechEnabled,
  ]);

  useEffect(() => {
    if (!pendingConversationalStartRef.current) {
      return;
    }
    if (!audioConversationalEnabled) {
      pendingConversationalStartRef.current = false;
      return;
    }
    if (!isAudioMode || audioMuted) {
      return;
    }
    // A card waits: the conversation listens once it is decided and what
    // follows has been said, as after any reply. Kept here, the start would
    // fire the moment the card goes, also while the answer to a change
    // request is still on its way and read aloud.
    if (decisionWaiting) {
      pendingConversationalStartRef.current = false;
      shouldRestartAudioModeAfterResponseRef.current = true;
      audioModeRestartSawPendingResponseRef.current = true;
      return;
    }
    if (
      disabled ||
      isLoading ||
      isUploading ||
      isFileButtonProcessing ||
      isAnyTokenLimitExceeded ||
      isRecording ||
      isRecordingUpload ||
      hasIncompleteAudioTranscription ||
      attachedFiles.length > 0 ||
      message.trim().length > 0 ||
      isCapturingAudio ||
      isDictating ||
      isDictationStarting ||
      isDictationCompleting
    ) {
      pendingConversationalStartRef.current = false;
      return;
    }

    pendingConversationalStartRef.current = false;
    toggleDictationForCurrentTarget();
  }, [
    attachedFiles.length,
    audioConversationalEnabled,
    audioMuted,
    conversationStartSignal,
    decisionWaiting,
    disabled,
    hasIncompleteAudioTranscription,
    isAnyTokenLimitExceeded,
    isAudioMode,
    isCapturingAudio,
    isDictating,
    isDictationCompleting,
    isDictationStarting,
    isFileButtonProcessing,
    isLoading,
    isRecording,
    isRecordingUpload,
    isUploading,
    message,
    toggleDictationForCurrentTarget,
  ]);

  const startTranscriptAudioMode = useCallback(() => {
    if (!audioTranscriptionEnabled || isRecording || isRecordingUpload) {
      return;
    }
    playHaptic("light");

    toast.dismiss(AUDIO_MODE_SELECTOR_TOAST_ID);
    clearPendingAutoSendTimeout();
    pendingAutoSendRef.current = false;
    pendingConversationalStartRef.current = false;
    setIsAudioMode(false);
    toggleAudioRecording();
  }, [
    audioTranscriptionEnabled,
    clearPendingAutoSendTimeout,
    isRecording,
    isRecordingUpload,
    setIsAudioMode,
    toggleAudioRecording,
  ]);

  const showAudioModeChoiceToast = useCallback(() => {
    const actions: ToastAction[] = [];

    if (audioConversationalEnabled) {
      actions.push({
        id: "conversation",
        label: audioModeChoiceLabel("conversation"),
        variant: "primary",
        onClick: startConversationalAudioMode,
      });
    }

    if (audioTranscriptionEnabled) {
      actions.push({
        id: "transcript",
        label: audioModeChoiceLabel("transcript"),
        variant: audioConversationalEnabled ? "secondary" : "primary",
        onClick: startTranscriptAudioMode,
      });
    }

    if (actions.length === 0) {
      return;
    }

    toast.custom({
      id: AUDIO_MODE_SELECTOR_TOAST_ID,
      variant: "info",
      hideIcon: true,
      dedupeKey: AUDIO_MODE_SELECTOR_DEDUPE_KEY,
      title: audioModeChoiceTitle(),
      description: t`Use conversational mode for auto-send after a pause, or transcript mode for a manual audio attachment.`,
      actions,
    });
  }, [
    audioConversationalEnabled,
    audioTranscriptionEnabled,
    startConversationalAudioMode,
    startTranscriptAudioMode,
  ]);

  // Conversational audio mode swaps the typing surface for dictation +
  // VAD. VAD owns auto-send; a manual stop cancels the conversational
  // session and returns to the normal composer so the dictated text can be
  // reviewed or sent explicitly.
  const handleAudioModeButtonToggle = useCallback(() => {
    if (shouldShowAudioModeSelector) {
      showAudioModeChoiceToast();
      return;
    }

    if (audioConversationalEnabled) {
      startConversationalAudioMode();
      return;
    }

    startTranscriptAudioMode();
  }, [
    audioConversationalEnabled,
    showAudioModeChoiceToast,
    shouldShowAudioModeSelector,
    startConversationalAudioMode,
    startTranscriptAudioMode,
  ]);

  // A start chosen in the phone's search opened a new chat: its composer
  // starts it once it could start it by hand.
  useComposerStart({
    chatId,
    ready: isSelectionReady && !isAudioModeButtonDisabled,
    microphoneOff: microphonePhase === "off",
    startConversation: startConversationalAudioMode,
    startDictation: toggleDictationByHand,
    startTranscript: startTranscriptAudioMode,
  });

  const stopAudioRecordingByHand = useCallback(() => {
    playHaptic("light");
    toggleAudioRecording();
  }, [toggleAudioRecording]);

  // Ends conversational audio mode from any state: the microphone closes,
  // the voice and a card being read fall silent, and nothing listens again
  // after the answer. Words dictated for a message stay in the composer to
  // review; words said to a card are dropped.
  const exitAudioMode = useCallback(() => {
    playHaptic("light");
    clearPendingAutoSendTimeout();
    pendingAutoSendRef.current = false;
    pendingConversationalStartRef.current = false;
    toast.dismiss(AUDIO_MODE_SELECTOR_TOAST_ID);
    shouldRestartAudioModeAfterResponseRef.current = false;
    audioModeRestartSawPendingResponseRef.current = false;
    interruptedReplyRef.current = false;
    sendsNowRef.current = false;
    stoppingReplyRef.current = false;
    if (isDictating || isDictationStarting) {
      if (dictationTargetRef.current?.card) cancelDictation();
      else toggleDictationForCurrentTarget();
    }
    if (isRecording) {
      toggleAudioRecording();
    }
    stopSpeechPlaybackByUser();
    stopApprovalSpeech();
    setIsAudioMode(false);
  }, [
    cancelDictation,
    clearPendingAutoSendTimeout,
    isDictating,
    isDictationStarting,
    isRecording,
    setIsAudioMode,
    toggleAudioRecording,
    toggleDictationForCurrentTarget,
  ]);

  // Mutes or unmutes the conversation. Muted while it listens, what it heard
  // of the turn is dropped; unmuted, it listens again once the voice and the
  // answer let it, as after a reply.
  const setConversationMuted = useCallback(
    (muted: boolean) => {
      if (!isAudioMode) return;
      playHaptic("light");
      setAudioMuted(muted);
      const listening =
        (isDictating || isDictationStarting) &&
        !dictationTargetRef.current?.card;
      if (muted && listening) {
        cancelDictation();
        dropTurnAndListenAgain();
      } else if (
        !muted &&
        !isDictating &&
        !isDictationStarting &&
        !isDictationCompleting &&
        !pendingConversationalStartRef.current
      ) {
        shouldRestartAudioModeAfterResponseRef.current = true;
        audioModeRestartSawPendingResponseRef.current = true;
      }
    },
    [
      cancelDictation,
      dropTurnAndListenAgain,
      isAudioMode,
      isDictating,
      isDictationCompleting,
      isDictationStarting,
    ],
  );

  // Surface any audio error as a "drop the pending auto-send"
  // signal so the user has to consciously retry — otherwise a silent
  // failure would still trigger a stale submit when the next transcript
  // chunk resolves.
  useEffect(() => {
    if (recordingError || dictationError) {
      clearPendingAutoSendTimeout();
      pendingAutoSendRef.current = false;
      pendingConversationalStartRef.current = false;
      // A card's own recording failing ends listening for that card only;
      // the conversation still listens again after the card's answer.
      if (!recordingError && dictationTargetRef.current?.card) return;
      shouldRestartAudioModeAfterResponseRef.current = false;
      audioModeRestartSawPendingResponseRef.current = false;
    }
  }, [clearPendingAutoSendTimeout, dictationError, recordingError]);

  useEffect(() => {
    return () => {
      clearPendingAutoSendTimeout();
    };
  }, [clearPendingAutoSendTimeout]);

  // When a turn ends: the wait lines sounding as its speech began, or just
  // before, taken now while its recording is still the last one. The turn is
  // judged against these, whatever the voice says while it waits to be sent.
  const turnWaitLinesRef = useRef<readonly string[]>([]);
  useEffect(() => {
    if (!pendingAutoSendRef.current) return;
    const onset = readRecordingSignals()?.firstSpeechAt ?? null;
    turnWaitLinesRef.current = onset === null ? [] : waitLinesSounding(onset);
  }, [conversationAutoSendSignal, readRecordingSignals]);

  // The recording over a reply has ended. Before the auto-send looks at it:
  // - words are the user's next message, sent at once, whatever they are;
  // - words that only repeat the voice are its echo: dropped, and the voice
  //   goes on from the start of the phrase it was cut in;
  // - a word or two said briefly, all listening words ("ja", "genau"):
  //   dropped, the voice goes on; "Stopp" or "Nein" is a message;
  // - a word too short to confirm ("Stopp" on the phone's loudspeaker, or
  //   an echo burst) is a message only when it says only stop, and the
  //   voice was not saying it: otherwise dropped, the voice goes on;
  // - no words (a cough, a noise): the voice goes on.
  // A hesitation alone ("äh") ends no turn: the voice waits for what follows.
  // Words over a reply that has since stopped on a card are left to the
  // auto-send, which shows them as not sent.
  useEffect(() => {
    if (
      !interruptedReplyRef.current ||
      isDictating ||
      isDictationStarting ||
      isDictationCompleting ||
      hasIncompleteAudioTranscription
    ) {
      return;
    }
    interruptedReplyRef.current = false;
    if (decisionWaiting || cardSpeaking) {
      stopSpeechPlayback();
      return;
    }
    const turn = classifyOverVoiceTurn(message, {
      voiceText: voiceTextAtPause(),
      spokeOn: spokeOnAfterVoice(),
      speechMs: speechOverVoiceMs(),
      minSpeechMs: talkOverVoiceMinSpeechMs,
      language: hesitationLanguage,
      numberWords: deploymentNumberWords(hesitationLanguage),
      isListening: isListeningOnly,
      burst: burstOverVoice(),
      isStop: isStopOnly,
      waitLines: turnWaitLinesRef.current,
      overWaitLine: overWaitLineRef.current,
    });
    overWaitLineRef.current = false;
    if (turn === "message") {
      stopSpeechPlaybackByUser();
      // Only words said over the reply's own voice stop the reply, and only
      // a turn the auto-send will send: words over a wait line wait for the
      // answer, and one cut off by the time limit stays in the composer.
      sendsNowRef.current = pendingAutoSendRef.current && replySoundedAtPause();
      return;
    }
    if (turn !== "empty") dropTurnAndListenAgain();
    resumeSpeechPlayback();
  }, [
    burstOverVoice,
    cardSpeaking,
    decisionWaiting,
    dropTurnAndListenAgain,
    hasIncompleteAudioTranscription,
    hesitationLanguage,
    isDictating,
    isDictationCompleting,
    isDictationStarting,
    isListeningOnly,
    isStopOnly,
    message,
    speechOverVoiceMs,
    spokeOnAfterVoice,
    talkOverVoiceMinSpeechMs,
  ]);

  // Auto-send latch: VAD marks the spoken turn complete, then dictation
  // finishes its final chunk. Only then do we submit the text draft.
  useEffect(() => {
    if (!pendingAutoSendRef.current) {
      return;
    }
    if (!isAudioMode) {
      clearPendingAutoSendTimeout();
      pendingAutoSendRef.current = false;
      sendsNowRef.current = false;
      return;
    }
    if (
      isDictating ||
      isDictationStarting ||
      isDictationCompleting ||
      hasIncompleteAudioTranscription
    ) {
      return;
    }
    // The voice's own wait line heard back ("Einen Moment"): a turn that
    // began over the line or just after it, made only of its words, is no
    // turn of the person's. Sent, it would be answered, and
    // that answer's wait line heard back in turn.
    if (
      message.trim() &&
      repeatsWaitLine(
        message,
        turnWaitLinesRef.current,
        deploymentNumberWords(hesitationLanguage),
      )
    ) {
      turnWaitLinesRef.current = [];
      sendsNowRef.current = false;
      stoppingReplyRef.current = false;
      dropTurnAndListenAgain();
      return;
    }
    if (isPendingResponse) {
      // Said over the reply, or after the voice was stopped by voice: the
      // reply stops where it is, and the words go out once it has.
      // Never while an action runs: it would be shown as stopped though it
      // may have run. The words go out once it has reported back.
      if (
        overVoiceAllowed &&
        sendsNowRef.current &&
        !speech.actionRunning &&
        !decisionWaiting &&
        message.trim() &&
        !stoppingReplyRef.current
      ) {
        stoppingReplyRef.current = true;
        cancelMessage();
      }
      return;
    }
    // Nothing is sent over a card that waits for a decision; the words stay
    // in the composer.
    if (decisionWaiting) {
      clearPendingAutoSendTimeout();
      pendingAutoSendRef.current = false;
      sendsNowRef.current = false;
      stoppingReplyRef.current = false;
      // Said over the reply before its card came: not sent and not the
      // card's, but shown; the conversation listens again after the decision.
      const words = message.trim();
      if (overVoiceAllowed && words) {
        toast.info({
          title: t({
            id: "chat.input.audio.notSentCardWaiting",
            message: "Not sent: a confirmation is waiting",
          }),
          description: `“${words}”`,
          duration: Number.POSITIVE_INFINITY,
          dedupeKey: "chat-input-audio-not-sent",
        });
        setMessage("");
        shouldRestartAudioModeAfterResponseRef.current = true;
        audioModeRestartSawPendingResponseRef.current = true;
      }
      return;
    }
    if (
      disabled ||
      isLoading ||
      isUploading ||
      isFileButtonProcessing ||
      isAnyTokenLimitExceeded
    ) {
      return;
    }
    if (attachedFiles.length > 0) {
      clearPendingAutoSendTimeout();
      pendingAutoSendRef.current = false;
      sendsNowRef.current = false;
      return;
    }
    if (!message.trim()) {
      // Dictation final text can arrive just after VAD stops. Keep the latch
      // briefly, but do not let a stale speech_end auto-submit future typing.
      pendingAutoSendTimeoutRef.current ??= setTimeout(() => {
        pendingAutoSendTimeoutRef.current = null;
        pendingAutoSendRef.current = false;
      }, CONVERSATIONAL_AUTO_SEND_EMPTY_TRANSCRIPT_TIMEOUT_MS);
      return;
    }
    clearPendingAutoSendTimeout();
    pendingAutoSendRef.current = false;
    sendsNowRef.current = false;
    stoppingReplyRef.current = false;
    shouldRestartAudioModeAfterResponseRef.current = true;
    audioModeRestartSawPendingResponseRef.current = false;
    formRef.current?.requestSubmit();
  }, [
    message,
    isAudioMode,
    isDictating,
    isDictationStarting,
    isDictationCompleting,
    isPendingResponse,
    decisionWaiting,
    disabled,
    isLoading,
    isUploading,
    isFileButtonProcessing,
    isAnyTokenLimitExceeded,
    hasIncompleteAudioTranscription,
    attachedFiles.length,
    conversationAutoSendSignal,
    clearPendingAutoSendTimeout,
    overVoiceAllowed,
    cancelMessage,
    speech.actionRunning,
    dropTurnAndListenAgain,
    hesitationLanguage,
  ]);

  useEffect(() => {
    if (shouldRestartAudioModeAfterResponseRef.current && isPendingResponse) {
      audioModeRestartSawPendingResponseRef.current = true;
    }
  }, [isPendingResponse]);

  // A card that appears while the microphone listens closes it; it opens
  // again once the card is decided and the answer has played. What it heard
  // is dropped: in audio mode nobody sees the composer, and words left there
  // would keep the microphone from opening again.
  useEffect(() => {
    if (!isAudioMode || !decisionWaiting) {
      return;
    }
    if (!isDictating && !isDictationStarting) {
      return;
    }
    // The microphone listens for the card itself.
    if (dictationTargetRef.current?.card) {
      return;
    }
    cancelDictation();
    dropTurnAndListenAgain();
  }, [
    cancelDictation,
    decisionWaiting,
    dropTurnAndListenAgain,
    isAudioMode,
    isDictating,
    isDictationStarting,
  ]);

  useEffect(() => {
    if (
      !shouldRestartAudioModeAfterResponseRef.current ||
      restartWaitsForPage()
    ) {
      return;
    }
    if (
      !isPendingResponse ||
      (speechEnabled && speech.enabled) ||
      decisionWaiting
    ) {
      return;
    }
    if (
      !isAudioMode ||
      audioMuted ||
      disabled ||
      isLoading ||
      isUploading ||
      isFileButtonProcessing ||
      isAnyTokenLimitExceeded ||
      isRecording ||
      isRecordingUpload ||
      hasIncompleteAudioTranscription ||
      message.trim().length > 0 ||
      attachedFiles.length > 0 ||
      isCapturingAudio ||
      isDictating ||
      isDictationStarting ||
      isDictationCompleting
    ) {
      return;
    }

    shouldRestartAudioModeAfterResponseRef.current = false;
    toggleDictationForCurrentTarget();
  }, [
    attachedFiles.length,
    audioMuted,
    decisionWaiting,
    disabled,
    hasIncompleteAudioTranscription,
    isAnyTokenLimitExceeded,
    isAudioMode,
    isCapturingAudio,
    isDictating,
    isDictationCompleting,
    isDictationStarting,
    isFileButtonProcessing,
    isLoading,
    isPendingResponse,
    pageHidden,
    restartWaitsForPage,
    speech.enabled,
    speech.playing,
    speechEnabled,
    isRecording,
    isRecordingUpload,
    isUploading,
    message,
    toggleDictationForCurrentTarget,
  ]);

  useEffect(() => {
    if (
      !shouldRestartAudioModeAfterResponseRef.current ||
      restartWaitsForPage()
    ) {
      return;
    }
    if (!audioModeRestartSawPendingResponseRef.current) {
      return;
    }
    // Over the voice the microphone opens right away and waits there; a
    // paused voice may go on, and must be heard as the voice when it does.
    if (
      !isAudioMode ||
      audioMuted ||
      speech.paused ||
      // Once the spoken part is said, the microphone listens while the
      // written answer still streams; the words are sent after it.
      (!overVoiceAllowed &&
        ((isPendingResponse && !speech.spokenPartDone) || speech.playing)) ||
      cardSpeaking ||
      changeAwaited ||
      decisionWaiting
    ) {
      return;
    }
    if (
      disabled ||
      isLoading ||
      isUploading ||
      isFileButtonProcessing ||
      isAnyTokenLimitExceeded ||
      isRecording ||
      isRecordingUpload ||
      hasIncompleteAudioTranscription ||
      message.trim().length > 0 ||
      attachedFiles.length > 0 ||
      isCapturingAudio ||
      isDictating ||
      isDictationStarting ||
      isDictationCompleting
    ) {
      return;
    }

    shouldRestartAudioModeAfterResponseRef.current = false;
    audioModeRestartSawPendingResponseRef.current = false;
    toggleDictationForCurrentTarget();
  }, [
    attachedFiles.length,
    audioMuted,
    cardSpeaking,
    changeAwaited,
    overVoiceAllowed,
    speech.paused,
    decisionWaiting,
    disabled,
    hasIncompleteAudioTranscription,
    isAnyTokenLimitExceeded,
    isAudioMode,
    isCapturingAudio,
    isDictating,
    isDictationCompleting,
    isDictationStarting,
    isFileButtonProcessing,
    isLoading,
    isPendingResponse,
    pageHidden,
    restartWaitsForPage,
    speech.enabled,
    speech.playing,
    speech.spokenPartDone,
    speechEnabled,
    isRecording,
    isRecordingUpload,
    isUploading,
    message,
    toggleDictationForCurrentTarget,
  ]);

  // Log just before rendering the component and its preview section
  logger.log(
    "Rendering component. Preview should render if attachedFiles > 0. attachedFiles:",
    attachedFiles,
  );

  // Helper function to get the appropriate file error message
  const getFileErrorMessage = useCallback(() => {
    if (externalUploadError instanceof UnsupportedFileTypeError) {
      const filename = externalUploadError.filenames[0];
      const filenames = externalUploadError.filenames.join(", ");
      return externalUploadError.filenames.length === 1
        ? t`The file "${filename}" cannot be processed by the AI and was not uploaded.`
        : t`The following files cannot be processed and were not uploaded: ${filenames}`;
    }
    return fileError;
  }, [externalUploadError, fileError]);

  // The banner mirrors the upload store, so dismissing has to clear both — the
  // local copy alone leaves the store error to outlive its own message.
  const handleDismissFileError = useCallback(() => {
    setFileError(null);
    setUploadStoreError(null);
  }, [setFileError, setUploadStoreError]);

  const ChatInputAttachmentPreview =
    componentRegistry.ChatInputAttachmentPreview;
  const hasTopLeftAccessoryOverride =
    componentRegistry.ChatTopLeftAccessory !== null;

  // Whether the model selector should render at all. When the controls are
  // collapsed into the unified "+" menu (mobile / add-in), the selector is
  // rendered in the left control group so it left-aligns next to the "+";
  // otherwise it stays in the right group, right-aligned next to Send.
  const showModelSelector =
    !hasTopLeftAccessoryOverride &&
    !(isAudioMode && !showModelSelectorInAudioMode);

  const shellWrapperStyle = {
    maxWidth: "var(--theme-layout-chat-input-max-width)",
  } as const;

  const toolsLockReason = t({
    id: "chat.toolChips.lockReason",
    message: "This assistant sets the tools for its chats.",
  });

  const shownHesitation = isDictating ? heldHesitation : null;
  // Audio mode's microphone is not delivering audio yet.
  const audioModeStarting = isConversationalAudioActive && !showsListening;
  const audioStatus: ComposerAudioStatus =
    speech.playing || cardSpeaking
      ? "speaking"
      : showsListening
        ? "listening"
        : isPendingResponse || isDictationCompleting
          ? "thinking"
          : audioMuted
            ? "muted"
            : "on";
  // The running conversation where a host app shows it outside the page
  // (the Lock Screen): its buttons mute, unmute and end it as the page's do.
  const voiceActivityShown = useVoiceActivity({
    active: isAudioMode && audioConversationalEnabled,
    name: t({ id: "branding.assistant_name", message: "Assistant" }),
    // Only a microphone starting up listens already; otherwise "on" says
    // nothing listens (a card waits for a tap, words wait in the composer).
    status:
      audioStatus === "on" && audioModeStarting ? "listening" : audioStatus,
    muted: audioMuted,
    onMute: () => setConversationMuted(true),
    onUnmute: () => setConversationMuted(false),
    onEnd: exitAudioMode,
  });
  // On one line the audio-mode button alone does not say what is happening,
  // so the state is written where the text field was. Hidden from screen
  // readers: the button announces whether it listens, and the voice itself
  // is heard. A held hesitation already says it is still listening.
  const audioModeStatusField = isAudioMode &&
    oneLineComposer &&
    !shownHesitation && (
      <span
        aria-hidden="true"
        className="chat-input-textarea-geometry min-w-0 flex-1 truncate text-base text-theme-fg-secondary"
        data-ui="chat-input-audio-mode-status"
        data-testid="chat-input-audio-mode-status"
      >
        {audioModeStatusText(audioStatus)}
      </span>
    );

  const fieldPlaceholder = isAnyTokenLimitExceeded
    ? t`Message exceeds token limit. Please reduce length or remove files.`
    : (sizeLimitPlaceholder ?? placeholder);

  const textareaField = !isAudioMode && (
    // isolate keeps the backdrop's negative layer above the shell's own
    // background instead of behind it; flex keeps the textarea from
    // gaining an inline-block descender now that it is wrapped.
    <div
      className={clsx(
        "relative isolate flex",
        /^\|(?: *:?-{3,}:? *\|)+$/m.test(message) && "font-mono",
        oneLineComposer ? "min-w-[50%] flex-1" : "w-full",
      )}
    >
      {/* Gated on the tracked list, not on the mention affordances: the
                  list is restored from the draft and outlives the assistant
                  query, and whatever it holds is what submit delegates to. */}
      {mentionedAssistants.length > 0 && (
        <AssistantMentionBackdrop
          text={message}
          tracked={mentionedAssistants}
          textareaRef={textareaRef}
          dimmed={composeLocked}
        />
      )}
      <textarea
        ref={textareaRef}
        value={message}
        onChange={(e) => {
          const { value, selectionStart } = e.target;
          setMentionedAssistants((tracked) =>
            moveSelectedMentions(message, value, selectionStart, tracked),
          );
          setMessage(value);
          syncMentionTrigger(e.target);
        }}
        onSelect={(e) => syncMentionTrigger(e.currentTarget)}
        onClick={(e) => syncMentionTrigger(e.currentTarget)}
        onKeyUp={(e) => syncMentionTrigger(e.currentTarget)}
        onPaste={(event) => void handleTextareaPaste(event)}
        onKeyDown={(e) => {
          if (isImeComposing(e)) {
            return;
          }
          // The open picker owns Enter, Tab and the arrows — it has to
          // run before Enter reaches send/queue.
          if (mentionPopoverRef.current?.handleComposerKeyDown(e)) {
            return;
          }
          if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            // While a turn is generating, Enter queues the draft to
            // auto-send when the turn finishes (ERMAIN-470); otherwise it
            // submits normally.
            if (enqueueCurrentMessage()) {
              return;
            }
            handleComposerSubmit(e);
          }
        }}
        placeholder={fieldPlaceholder}
        rows={1}
        disabled={composeLocked}
        tabIndex={0}
        // Under a finger focus opens the on-screen keyboard, and the field
        // mounts again when audio mode ends, inside the tap that ended it.
        autoFocus={shouldAutofocus && !isTouchPointer} // eslint-disable-line jsx-a11y/no-autofocus -- Controlled by feature config to prevent unwanted scrolling
        className={clsx(
          "w-full resize-none overflow-y-auto",
          "chat-input-textarea-geometry",
          "bg-transparent",
          "text-[var(--theme-fg-primary)]",
          "focus:outline-none",
          "disabled:cursor-not-allowed disabled:opacity-50",
          "max-h-[200px]",
          "text-base",
          "scrollbar-auto-hide",
          // One placeholder colour at a time: with both classes the
          // stylesheet order, not the condition, picks the winner.
          isComposerBlocked
            ? "border-[var(--theme-error-border)] placeholder:text-[var(--theme-error-fg)]"
            : "placeholder:text-[var(--theme-fg-muted)]",
        )}
      />
    </div>
  );

  const compactionErrorText = t({
    id: "chat.compaction.error",
    message:
      "Could not compact chat history. Please retry; if the chat changed, refresh it first.",
  });
  const compactionPendingText = t({
    id: "chat.compaction.pending",
    message: "Compacting chat history…",
  });

  // Stopping never auto-sends: return any queued draft to the composer, then
  // abort. Clearing the queue here also means the completion edge won't arm
  // a drain. (ERMAIN-470)
  const stopReply = () => {
    const queued = getQueuedBySessionId(composeSessionId);
    if (queued) {
      restoreQueuedToComposer(queued);
    }
    cancelMessage();
  };

  // A host app's own bar for the composer, on a phone where it offers one.
  // It draws what the web composer would, from the same values; any state it
  // does not cover keeps the web composer, whole.
  // The native bar has no dedicated assistant button. Use the web controls
  // while that button is offered so it stays reachable.
  const barOffered =
    oneLineComposer && !showDedicatedPicker && offersComposerBar();
  const barDrawsMute = barOffered && drawsComposerBarMute();
  const barDrawsAudioMenu = barOffered && drawsComposerBarAudioMenu();
  const barDrawsHighlights = barOffered && drawsComposerBarHighlights();
  const barColors = useComposerBarColors(barOffered, barDrawsHighlights);
  // The picked `@Name`s, marked in the bar's field as the backdrop marks them
  // behind the textarea.
  const barHighlights = useMemo(
    () =>
      barDrawsHighlights
        ? findMentionRanges(message, mentionedAssistants).map(
            ({ start, end }) => ({ start, end }),
          )
        : undefined,
    [barDrawsHighlights, message, mentionedAssistants],
  );
  const [barAddMenu, setBarAddMenu] = useState<ChatInputAddMenuForBar | null>(
    null,
  );
  const [reportedNotices, setReportedNotices] = useState<
    Partial<Record<string, ComposerNotice>>
  >({});
  const reportNotice = useCallback(
    (source: string, notice: ComposerNotice | null) =>
      setReportedNotices((before) => {
        if (notice) return { ...before, [source]: notice };
        if (!(source in before)) return before;
        const rest = { ...before };
        delete rest[source];
        return rest;
      }),
    [],
  );
  // The store's flag, as `useSidebar().isOpen` reads it.
  const sidebarCollapsed = useUIStore((state) => state.isSidebarOpen);
  // On a narrow page the web drawer, open, pushes the page aside with its
  // composer; on a wide one the sidebar or the app's column stands beside it.
  const narrowPage = useIsBelow("sm");
  const webDrawerOpen = narrowPage && !sidebarCollapsed;
  // Not while the drawer has the page pushed aside: the box would be there.
  const barSlot = useComposerSlot(
    barOffered && !webDrawerOpen,
    composerShellRef,
  );
  // A dialog or settings page over the chat: the bar would float on top.
  const pageCovered = usePageCovered(barOffered, composerShellRef);
  const audioModeChoiceOpen = useToastStore((state) =>
    state.toasts.some((entry) => entry.id === AUDIO_MODE_SELECTOR_TOAST_ID),
  );
  const iconMappings = useOptionalTheme()?.iconMappings;
  const sendErrorReportOptions = useMemo(() => ({ chatId }), [chatId]);
  const sendErrorReport = useFrontendErrorReport(
    sendErrorText ? (messagingError ?? undefined) : undefined,
    sendErrorReportOptions,
  );
  const fileErrorText = fileError ? getFileErrorMessage() : null;
  const speechBlockedText = t({
    id: "chat.audio_blocked",
    message: "Autoplay blocked. Replay the completed response below.",
  });
  const speechFailedText = t({
    id: "chat.audio_failed",
    message: "Audio unavailable. Your text response is still available.",
  });
  // Tools that came once and failed to refresh hold no send.
  const facetsErrorText = !facetsReady
    ? isSendHeld
      ? t({
          id: "chat.facets.loadErrorSendHeld",
          message:
            "Failed to load tools for this workspace. Your message goes once they load.",
        })
      : t({
          id: "chat.facets.loadErrorSendWaits",
          message:
            "Failed to load tools for this workspace. You can send once they load.",
        })
    : t({
        id: "chat.facets.loadError",
        message: "Failed to load tools for this workspace.",
      });
  const modelsErrorText = isSendHeld
    ? t({
        id: "chat.models.loadErrorSendHeld",
        message: "Failed to load the models. Your message goes once they load.",
      })
    : t({
        id: "chat.models.loadErrorSendWaits",
        message: "Failed to load the models. You can send once they load.",
      });
  const sendHeldText = t({
    id: "chat.sendEssentials.held",
    message: "Your message goes as soon as the models and tools are in.",
  });
  const retryLoadLabel = t({
    id: "chat.sendEssentials.retry",
    message: "Retry",
  });
  const retryFacets = () => void refetchFacets();
  /* eslint-disable lingui/no-unlocalized-strings -- the notices' ids */
  const essentialsNotices: ComposerNotice[] = [
    ...(isSendHeld && !modelsFailed && !(facetsError && !facetsReady)
      ? [
          {
            id: "sendHeld",
            tone: "info" as const,
            text: sendHeldText,
            busy: true,
          },
        ]
      : []),
    ...(modelsFailed
      ? [
          {
            id: "modelsError",
            tone: "error" as const,
            text: modelsErrorText,
            actions: [
              { id: "retry", label: retryLoadLabel, onSelect: refetchModels },
            ],
          },
        ]
      : []),
    ...(facetsError
      ? [
          {
            id: "facetsError",
            tone: "error" as const,
            text: facetsErrorText,
            actions: [
              { id: "retry", label: retryLoadLabel, onSelect: retryFacets },
            ],
          },
        ]
      : []),
  ];
  /* eslint-enable lingui/no-unlocalized-strings */
  const speechShown = isAudioMode && speechEnabled;
  const dictationDisabled =
    disabled ||
    isLoading ||
    isUploading ||
    isFileButtonProcessing ||
    isAnyTokenLimitExceeded;
  const recordingStopDisabled = disabled || isLoading;
  /* eslint-disable lingui/no-unlocalized-strings -- the notices' ids */
  const barNotices: ComposerNotice[] = [
    ...(composerNotice ? [composerNotice] : []),
    ...["connection", "compactionSuggestion", "tokens"].flatMap((source) => {
      const notice = reportedNotices[source];
      return notice ? [notice] : [];
    }),
    ...(compaction.error
      ? [
          {
            id: "compactionError",
            tone: "error" as const,
            text: compactionErrorText,
          },
        ]
      : []),
    ...(compaction.isPending
      ? [
          {
            id: "compactionPending",
            tone: "info" as const,
            text: compactionPendingText,
            busy: true,
          },
        ]
      : []),
    ...(reportedNotices.budget ? [reportedNotices.budget] : []),
    ...(speechShown && speech.blocked
      ? [
          {
            id: "speechBlocked",
            tone: "warning" as const,
            text: speechBlockedText,
          },
        ]
      : []),
    ...(speechShown && speech.failed
      ? [
          {
            id: "speechFailed",
            tone: "warning" as const,
            text: speechFailedText,
          },
        ]
      : []),
    ...essentialsNotices,
    // A warning that tells one and has no place above goes last, not lost.
    ...Object.entries(reportedNotices).flatMap(([source, notice]) =>
      notice && !PLACED_NOTICES.has(source) ? [notice] : [],
    ),
    ...(fileErrorText
      ? [
          {
            id: "fileError",
            tone: "error" as const,
            text: fileErrorText,
            onDismiss: handleDismissFileError,
          },
        ]
      : []),
    ...(sendErrorText
      ? [
          {
            id: "sendError",
            tone: "error" as const,
            text: sendErrorText,
            onDismiss: () => setMessagingError(null),
          },
        ]
      : []),
    ...((dictationError ?? recordingError)
      ? [
          {
            id: "audioError",
            tone: "error" as const,
            text: dictationError ?? recordingError ?? "",
            onDismiss: () => {
              setDictationError(null);
              setRecordingError(null);
            },
          },
        ]
      : []),
  ];
  const barWebOnly: ComposerBarState["webOnly"] = audioModeChoiceOpen
    ? "audioModeChoice"
    : delegationRunModeIntent !== null
      ? "runModeChoice"
      : editingMessage
        ? "editingMessage"
        : ChatInputAttachmentPreview
          ? "kitChips"
          : contextItems !== undefined
            ? "hostContext"
            : isAssistantBrowserOpen ||
                isMcpToolsBrowserOpen ||
                queueReplacePending ||
                barAddMenu?.dialogOpen
              ? "dialog"
              : sendErrorReport
                ? "errorReport"
                : undefined;
  /* eslint-enable lingui/no-unlocalized-strings */
  const barDescription =
    barOffered &&
    barColors &&
    barAddMenu &&
    !webDrawerOpen &&
    !pageCovered &&
    barSlot
      ? describeComposerBar({
          webOnly: barWebOnly,
          muteDrawn: barDrawsMute,
          placeholder: fieldPlaceholder,
          sendLimit,
          locked: composeLocked ? {} : undefined,
          canSend: canSendNow,
          replyPending: isPendingResponse,
          hasContent: hasComposeContent,
          canQueue: canQueueMessage,
          audioMode:
            audioConversationalEnabled || audioTranscriptionEnabled
              ? isAudioMode
                ? {
                    on: true,
                    muted: audioMuted,
                    starting: audioModeStarting,
                    status: shownHesitation
                      ? { heldHesitation: shownHesitation }
                      : audioStatus,
                  }
                : {
                    on: false,
                    disabled: isAudioModeButtonDisabled,
                    choice: barDrawsAudioMenu && shouldShowAudioModeSelector,
                  }
              : undefined,
          recording: audioTranscriptionEnabled
            ? { phase: recordingPhase, disabled: recordingStopDisabled }
            : undefined,
          microphone: microphonePhase,
          dictation: Boolean(audioDictationEnabled),
          dictationDisabled,
          add: {
            menu: barAddMenu.menu,
            busy: barAddMenu.busy,
            disabled: barAddMenu.disabled,
          },
          files: stagedFiles.map((file) => ({
            id: file.id,
            filename: file.filename,
            iconId: getFileTypeIcon(
              getFileType(file.filename),
              iconMappings?.fileTypes,
            ),
            audio_transcription: file.audio_transcription ?? undefined,
            retryable: audioTranscriptionControls.canRetry(file.id),
            retrying: audioTranscriptionControls.retryingFileId === file.id,
            locked: audioTranscriptionControls.disabled,
          })),
          modes: visibleComposerModes ?? [],
          notices: barNotices,
          queued: queuedMessage
            ? {
                message: queuedMessage.message,
                attachedFiles: queuedMessage.attachedFiles,
                waitsFor: queueWait,
              }
            : undefined,
          colors: barColors,
          slot: barSlot,
        })
      : null;

  // A send the bar asked for before the page heard its last text waits for it.
  const barSendPending = useRef(false);
  const sendFromBar = () => {
    // As Enter does: while a turn generates the draft is queued.
    if (enqueueCurrentMessage()) return;
    formRef.current?.requestSubmit();
  };
  const sendFromBarRef = useRef(sendFromBar);
  useLayoutEffect(() => {
    sendFromBarRef.current = sendFromBar;
  });
  useEffect(() => {
    if (!barSendPending.current) return;
    barSendPending.current = false;
    sendFromBarRef.current();
  }, [message]);
  const barHandlers: ComposerBarHandlers = {
    text: (typed, selection) => {
      setMentionedAssistants((tracked) =>
        moveSelectedMentions(message, typed, selection.start, tracked),
      );
      setMessage(typed);
      syncMentionTriggerAt(typed, selection.start);
    },
    send: (typed) => {
      if (typed !== message) {
        barSendPending.current = true;
        setMessage(typed);
        return;
      }
      sendFromBar();
    },
    stop: stopReply,
    mute: setConversationMuted,
    audio: (on) => {
      if (controls.includes("recording")) {
        if (!on) stopAudioRecordingByHand();
      } else if (isAudioMode) {
        if (!on) exitAudioMode();
      } else if (on) {
        handleAudioModeButtonToggle();
      }
    },
    dictation: (on) => {
      if (on !== (microphonePhase !== "off")) toggleDictationByHand();
    },
    chosen: (itemId) => barAddMenu?.choose(itemId),
    audioModeChosen: (mode) => {
      if (mode === "conversation") startConversationalAudioMode();
      else startTranscriptAudioMode();
    },
    toggled: (itemId, on) => barAddMenu?.toggle(itemId, on),
    chipRemoved: (chipId) => {
      const choice = chipChoice(chipId);
      if (choice && "file" in choice) {
        handleRemoveFileById(choice.file);
        return;
      }
      const mode =
        choice && "mode" in choice
          ? visibleComposerModes?.find((entry) => entry.id === choice.mode)
          : undefined;
      if (mode && !mode.locked) mode.onEnd();
    },
    chipAction: (chipId) => {
      const choice = chipChoice(chipId);
      if (choice && "file" in choice) void retryAudioTranscription(choice.file);
    },
    noticeAction: (noticeId, actionId) => {
      if (noticeId === COMPOSER_NOTICE_ID.queued) {
        if (actionId === COMPOSER_NOTICE_ACTION.editQueued && queuedMessage) {
          restoreQueuedToComposer(queuedMessage);
        }
        return;
      }
      barNotices
        .find((notice) => notice.id === noticeId)
        ?.actions?.find((action) => action.id === actionId)
        ?.onSelect();
    },
    noticeDismissed: (noticeId) => {
      if (noticeId === COMPOSER_NOTICE_ID.queued) {
        cancelQueuedMessage();
        return;
      }
      barNotices.find((notice) => notice.id === noticeId)?.onDismiss?.();
    },
  };
  const composerBar = useComposerBar({
    bar: barDescription,
    addEntries: barAddMenu?.entries ?? [],
    text: message,
    draftId: composeSessionId,
    highlights: barHighlights,
    handlers: barHandlers,
  });
  useLayoutEffect(() => {
    barRef.current = composerBar;
  });
  // A covering app's start shows one composer: its own bar where it draws
  // it, never the page's first. Until its first answer, unless the bar has
  // nothing to draw (a state only the page's composer covers, a drawer or a
  // dialog over it).
  useStartHold(
    // eslint-disable-next-line lingui/no-unlocalized-strings -- a name, never shown
    "composerBar",
    barOffered &&
      !composerBar.answered &&
      !webDrawerOpen &&
      !pageCovered &&
      (!barColors || !barAddMenu || !barSlot || barDescription !== null),
  );
  useKeyboardCoversPage(composerBar.active && centered);
  useComposerKeyboardLift(
    composerShellRef,
    composerBar.active && liftsWithKeyboard && tellsComposerBarKeyboard(),
    barSlot && barSlot.y + barSlot.height,
  );
  const focusBarInstead = (event: ReactFocusEvent) => {
    if (event.target instanceof HTMLElement) event.target.blur();
    void composerBar.focus();
  };
  // Back, the bar takes the focus the web composer had.
  const barWasActive = useRef(false);
  useEffect(() => {
    const cameBack = !barWasActive.current && composerBar.active;
    barWasActive.current = composerBar.active;
    const focused = document.activeElement;
    if (
      cameBack &&
      focused instanceof HTMLElement &&
      formRef.current?.contains(focused)
    ) {
      focused.blur();
      void barRef.current?.focus();
    }
  }, [composerBar.active]);

  const composerView = (
    <div className="mx-auto w-full" style={shellWrapperStyle}>
      <form
        ref={formRef}
        className={clsx("w-full ", className, {
          "pb-0 sm:pb-0": renderUsageAdvisory && usageAdvisory,
          // The app's bar draws the composer; the page's keeps its place.
          invisible: composerBar.active,
        })}
        aria-hidden={composerBar.active || undefined}
        onFocusCapture={composerBar.active ? focusBarInstead : undefined}
        onSubmit={handleComposerSubmit}
      >
        <ConnectionWarning />
        <VoiceActivityHint
          conversation={voiceActivityShown}
          speaking={audioStatus === "speaking"}
        />

        {/* Token usage warnings */}
        <ChatInputTokenUsage
          message={message}
          attachedFiles={attachedFiles}
          virtualFiles={effectiveVirtualFiles}
          chatId={chatId}
          assistantId={assistantId}
          previousMessageId={previousMessageId}
          chatProviderId={selectedModel?.chat_provider_id}
          disabled={composeLocked}
          onCompact={compaction.available ? compaction.compact : undefined}
          compactionPending={compaction.isPending}
          onLimitExceeded={handleMessageTokenLimitExceeded}
        />

        {compaction.error && (
          <Alert type="error" geometryVariant="message">
            {compactionErrorText}
          </Alert>
        )}
        {compaction.isPending && (
          <Alert type="info" geometryVariant="message">
            {compactionPendingText}
          </Alert>
        )}

        <BudgetWarning onDismiss={restoreFocusAfterBudgetDismiss} />

        {/* File error message */}
        {fileError && (
          <Alert
            type="error"
            geometryVariant="message"
            dismissible
            onDismiss={handleDismissFileError}
            className="mb-2"
            data-testid="file-upload-error"
          >
            {getFileErrorMessage()}
          </Alert>
        )}

        {/* Send / streaming error (e.g. action-facet payload too large). */}
        {sendErrorText && (
          <Alert
            type="error"
            geometryVariant="message"
            dismissible
            onDismiss={() => setMessagingError(null)}
            className="mb-2"
            data-testid="chat-send-error"
          >
            <p>{sendErrorText}</p>
            <CopyErrorButton report={sendErrorReport} className="mt-3" />
          </Alert>
        )}
        {(dictationError ?? recordingError) && (
          <Alert
            type="error"
            geometryVariant="message"
            dismissible
            onDismiss={() => {
              setDictationError(null);
              setRecordingError(null);
            }}
            className="mb-2"
            data-testid="chat-audio-recording-error"
          >
            {dictationError ?? recordingError}
          </Alert>
        )}

        {/* Queued next message: auto-sends when the current turn finishes.
            Geometry and surface tokens match the sibling attachment preview;
            `data-ui` lets kits restyle it. `gap-2` deliberately outranks the
            gap `.message-frame-geometry` carries, keeping the row on the
            attachment preview's gap rather than the framed-message one. */}
        {queuedMessage && (
          <div
            className="message-frame-geometry theme-transition mb-2 flex items-center gap-2 border bg-theme-bg-primary text-sm [border-color:var(--theme-border-attachment)]"
            data-ui="chat-input-queued-message"
            data-testid="chat-input-queued-message"
            role="status"
            aria-live="polite"
          >
            {/* flex-auto, not flex-1: a zero basis would collapse the message
                to nothing in the add-in's ~320px pane. */}
            <span className="min-w-0 truncate text-theme-fg-muted">
              {queuedMessageStatus(queueWait)}
            </span>
            <button
              type="button"
              onClick={() => restoreQueuedToComposer(queuedMessage)}
              className="theme-transition focus-ring-tight flex min-w-0 flex-auto items-center gap-1 text-left text-theme-fg-primary hover:underline"
              aria-label={editQueuedLabel()}
              title={editQueuedLabel()}
              data-testid="chat-input-queued-message-edit"
            >
              <EditIcon className="size-3.5 shrink-0" />
              <span className="truncate">
                {queuedMessagePreview(queuedMessage)}
              </span>
            </button>
            <Button
              variant="icon-only"
              size="sm"
              icon={<CloseIcon className="size-4" />}
              onClick={cancelQueuedMessage}
              aria-label={cancelQueuedLabel()}
              className="shrink-0"
              data-testid="chat-input-queued-message-cancel"
            />
          </div>
        )}

        {/* Depth-1 overwrite guard: replacing a queued message is a data-loss
            action, so confirm it (danger) rather than silently clobbering.
            Shared across web + add-in via ModalBase. (ERMAIN-470) */}
        <ConfirmationDialog
          isOpen={queueReplacePending && queuedMessage !== null}
          onClose={() => setQueueReplacePending(false)}
          onConfirm={commitQueueReplace}
          title={t`Replace the queued message?`}
          message={t`Only one message can be queued. Replacing discards the message you queued earlier.`}
          confirmButtonText={t`Replace`}
          cancelButtonText={t`Keep queued`}
          confirmButtonVariant="danger"
        />

        {canMentionAssistants && (
          <AssistantBrowserModal
            isOpen={isAssistantBrowserOpen}
            onClose={(reason) => {
              setIsAssistantBrowserOpen(false);
              const opener = assistantBrowserOpener.current;
              assistantBrowserOpener.current = null;
              if (reason === "dismiss") {
                if (opener?.isConnected) opener.focus();
                else focusInput();
              }
            }}
            assistants={mentionableAssistants}
            suggested={suggestedAssistants}
            descriptionDisplay={toolsMenuDescriptionDisplay}
            chosenIds={chosenMentionIds}
            onSelect={insertAssistantMention}
          />
        )}

        {canBrowseMcpTools && (
          <McpToolsBrowserModal
            isOpen={isMcpToolsBrowserOpen}
            onClose={() => {
              setIsMcpToolsBrowserOpen(false);
              focusInput();
            }}
            servers={mcpServers}
            disabledToolPatterns={disabledMcpTools.disabledToolPatterns}
            onToggleTool={disabledMcpTools.toggleTool}
            toolSwitchesLocked={
              composeLocked ||
              !disabledMcpTools.isReady ||
              disabledMcpTools.isSaving
            }
            disabledServerIds={disabledMcpServers.disabledServerIds}
            onToggleServer={disabledMcpServers.toggleServer}
            serverSwitchesLocked={
              composeLocked ||
              !disabledMcpServers.isReady ||
              disabledMcpServers.isSaving
            }
            writeToolsEnabled={mcpWriteTools.enabled}
            onToggleWriteTools={mcpWriteTools.toggle}
            writeSwitchLocked={composeLocked || mcpWriteTools.isSaving}
            pausesHostActions={pausesHostActionsWhenWritesOff}
          />
        )}

        <div
          className={clsx(
            "relative w-full",
            "border border-[var(--theme-border-chat-input)]",
            "theme-transition focus-within:border-[var(--theme-border-chat-input-focus)]",
            "flex flex-col",
            "chat-input-shell-geometry",
            "chat-input-shell-skin",
          )}
          data-ui="chat-input-shell"
          data-layout={oneLineComposer ? "one-line" : undefined}
          ref={composerShellRef}
          tabIndex={-1}
          // The bar's place: as tall as the bar, whatever the hidden field
          // holds, so its wrapping moves nothing.
          style={
            composerBar.active && composerBar.height > 0
              ? { height: composerBar.height, overflow: "hidden" }
              : undefined
          }
        >
          {/* Out of flow on purpose: the shell is a gapped flex column, so an
              in-flow anchor would add a row of spacing to every composer.
              Flex, so the anchor sits on the shell's top edge, not a baseline. */}
          {canMentionAssistants && (
            <div
              className="pointer-events-none absolute inset-x-0 top-0 flex h-0"
              data-keyboard-lifted=""
            >
              <AssistantMentionPopover
                ref={mentionPopoverRef}
                isOpen={isMentionPickerOpen}
                onOpenChange={(open) => {
                  if (!open) {
                    dismissMentionTrigger();
                  }
                }}
                assistants={mentionMatches}
                chosenIds={chosenMentionIds}
                onSelect={insertAssistantMention}
                onBrowse={() => setIsAssistantBrowserOpen(true)}
                onRestoreFocus={focusInput}
                caretOutsidePage={composerBar.active}
              />
            </div>
          )}

          {composerNotice !== undefined && (
            <ComposerNoticeView
              notice={composerNotice}
              onFocusLost={focusInput}
            />
          )}

          {/* Staged attachments belong inside the shell, above the textarea:
              they are part of what is about to be sent, not a separate card
              floating over the composer. The shell's own gap spaces them.
              Context chips are drawn here rather than through the slot, so a
              kit replacing the slot cannot hide what is being sent. */}
          {(() => {
            const StagedAttachments =
              ChatInputAttachmentPreview ?? FileAttachmentsPreview;
            const Row = StagedAttachmentRowContext.Provider;
            const inRow =
              stagedFilesInRow &&
              (isNarrowTouchScreen || appDrawsBar) &&
              !ChatInputAttachmentPreview;
            if (contextItems === undefined) {
              return (
                <Row value={inRow}>
                  <StagedAttachments
                    attachedFiles={stagedFiles}
                    maxFiles={maxFiles}
                    onRemoveFile={handleRemoveFileById}
                    onRemoveAllFiles={handleRemoveAllFilesWithTokenReset}
                    onFilePreview={onFilePreview}
                    disabled={composeLocked}
                    showFileTypes={showFileTypes}
                    audioTranscription={audioTranscriptionControls}
                  />
                </Row>
              );
            }
            const someClaimed = claimedFileIds.size > 0;
            const slotProps = {
              attachedFiles: slotFiles,
              maxFiles,
              onRemoveFile: handleRemoveFileById,
              onRemoveAllFiles: someClaimed
                ? handleRemoveUnclaimedFiles
                : handleRemoveAllFilesWithTokenReset,
              onFilePreview,
              disabled: composeLocked,
              showFileTypes,
              sharedHeightCap: true,
              audioTranscription: audioTranscriptionControls,
            };
            return (
              <Row value={inRow}>
                <ComposerContextArea
                  items={laneItems ?? contextItems}
                  hasFiles={slotFiles.length > 0}
                  fileCount={slotFiles.length}
                  onFocusComposer={focusInput}
                  onRemoveClaimedFiles={removeClaimedFiles}
                  files={
                    ChatInputAttachmentPreview ? (
                      <ChatInputAttachmentPreview {...slotProps} />
                    ) : (
                      <FileAttachmentsPreview
                        {...slotProps}
                        stagedCount={
                          someClaimed ? attachedFiles.length : undefined
                        }
                      />
                    )
                  }
                />
              </Row>
            );
          })()}

          {!oneLineComposer && textareaField}

          <div
            className={clsx(
              oneLineComposer
                ? "flex gap-[var(--theme-spacing-control-gap)]"
                : "flex flex-wrap justify-between gap-[calc(var(--theme-spacing-control-gap)/2)]",
              useUnifiedMobileMenu ? "items-end" : "items-center",
            )}
            data-ui="chat-input-controls"
          >
            <div
              className={clsx(
                "chat-input-controls-geometry flex",
                // Never narrower than its widest control: a wide right side
                // (Exit audio mode) wraps to a line of its own rather than
                // cutting the tool names. Top-aligned so + stays on the first
                // chip row. On one line a mode chip shortens its label
                // instead, so the field beside it keeps its share.
                oneLineComposer
                  ? "min-w-0 items-end"
                  : useUnifiedMobileMenu
                    ? "flex-1 flex-wrap items-start"
                    : "min-w-0 flex-wrap items-center",
              )}
            >
              {showControls &&
                (useUnifiedMobileMenu ? (
                  <ChatInputAddControls
                    canUpload={canUploadFiles}
                    upload={{
                      message,
                      chatId,
                      assistantId,
                      previousMessageId,
                      chatProviderId: selectedModel?.chat_provider_id,
                      onFilesUploaded: handleFilesUploaded,
                      onTokenLimitExceeded: handleFileTokenLimitExceeded,
                      performFileUpload: uploadFiles,
                      onProcessingChange: handleFileButtonProcessingChange,
                      acceptedFileTypes,
                      multiple: maxFiles > 1,
                      maxFiles,
                    }}
                    facets={availableFacets}
                    selectedFacetIds={selectedFacetIds}
                    onToggleFacet={toggleFacetId}
                    menu={{
                      onlySingleFacet:
                        globalFacetSettings?.only_single_facet ?? false,
                      // On one line no tool chip says why the tools are set.
                      toolsLocked: enforceSelectedFacetIds
                        ? {
                            reason: oneLineComposer
                              ? toolsLockReason
                              : undefined,
                          }
                        : undefined,
                      connectors: canBrowseMcpTools
                        ? {
                            servers: mcpServers,
                            disabledServerIds:
                              disabledMcpServers.disabledServerIds,
                            writeToolsEnabled: mcpWriteTools.enabled,
                          }
                        : undefined,
                      assistants: showAssistantMenuRow
                        ? {
                            suggested: suggestedAssistants,
                            suggestedFromUsage,
                          }
                        : undefined,
                      compaction: compaction.available
                        ? {
                            description: compactionDescription,
                            pending: compaction.isPending,
                          }
                        : undefined,
                      // The composer's own model picker shows unless on one line.
                      model:
                        oneLineComposer &&
                        showModelSelector &&
                        availableModels.length > 0
                          ? {
                              models: availableModels,
                              selectedId:
                                selectedModel?.chat_provider_id ?? null,
                              ready: isSelectionReady,
                              // A model with levels opens them in its page.
                              ...(reasoningEffort.levels
                                ? { effort: reasoningEffort.levels }
                                : {}),
                            }
                          : undefined,
                    }}
                    actions={{
                      openConnectors: () => setIsMcpToolsBrowserOpen(true),
                      openAssistants: () => setIsAssistantBrowserOpen(true),
                      compact: compaction.compact,
                      // A level picks its model too.
                      chooseEffort: (chatProviderId, effort) => {
                        const model = availableModels.find(
                          (candidate) =>
                            candidate.chat_provider_id === chatProviderId,
                        );
                        if (!model) return;
                        reasoningEffort.choose(model, effort);
                        setSelectedModel(model);
                      },
                      selectModel: (chatProviderId) => {
                        const model = availableModels.find(
                          (candidate) =>
                            candidate.chat_provider_id === chatProviderId,
                        );
                        if (model) setSelectedModel(model);
                      },
                    }}
                    disabled={composeLocked}
                    uploadDisabled={attachedFiles.length >= maxFiles}
                    composerBar={
                      barOffered
                        ? {
                            active: composerBar.active,
                            onAddMenu: setBarAddMenu,
                          }
                        : undefined
                    }
                    selectedToolCount={
                      oneLineComposer
                        ? selectedToolCount({
                            facets: availableFacets,
                            selectedFacetIds,
                          })
                        : undefined
                    }
                  />
                ) : (
                  <>
                    {compaction.available && (
                      <Button
                        type="button"
                        variant="secondary"
                        disabled={compaction.isPending}
                        onClick={compaction.compact}
                        title={compactionDescription}
                      >
                        {compactChatLabel()}
                      </Button>
                    )}
                    {/* File Upload Button with Token Check */}
                    {handleFileAttachments && uploadEnabled && (
                      <FileUploadWithTokenCheck
                        message={message}
                        chatId={chatId}
                        assistantId={assistantId}
                        previousMessageId={previousMessageId}
                        chatProviderId={selectedModel?.chat_provider_id}
                        onFilesUploaded={handleFilesUploaded}
                        onTokenLimitExceeded={handleFileTokenLimitExceeded}
                        performFileUpload={uploadFiles}
                        onProcessingChange={handleFileButtonProcessingChange}
                        acceptedFileTypes={acceptedFileTypes}
                        multiple={maxFiles > 1}
                        iconOnly
                        className="p-1"
                        disabled={
                          attachedFiles.length >= maxFiles || composeLocked
                        }
                      />
                    )}
                    {(availableFacets.length > 0 ||
                      assistantMentionSection !== undefined ||
                      mcpToolsSection !== undefined) && (
                      <FacetSelector
                        keepOpenOnSelect={keepToolsDropdownOpen}
                        facets={availableFacets}
                        selectedFacetIds={selectedFacetIds}
                        assistantSection={assistantMentionSection}
                        mcpToolsSection={mcpToolsSection}
                        onSelectionChange={(nextSelectedFacetIds) => {
                          userSelectedFacetsSessionRef.current =
                            composeSessionId;
                          setSelectedFacetIds(nextSelectedFacetIds);
                          onFacetSelectionChange?.(nextSelectedFacetIds);
                        }}
                        onlySingleFacet={
                          globalFacetSettings?.only_single_facet ?? false
                        }
                        showFacetIndicatorWithDisplayName={
                          globalFacetSettings?.show_facet_indicator_with_display_name ??
                          false
                        }
                        disabled={composeLocked}
                        toolsDisabled={enforceSelectedFacetIds}
                      />
                    )}
                  </>
                ))}
              {showControls && showDedicatedPicker && (
                <Button
                  type="button"
                  variant="secondary"
                  disabled={composeLocked}
                  aria-label={assistantPickerLabel}
                  title={assistantPickerLabel}
                  aria-haspopup="dialog"
                  aria-expanded={isAssistantBrowserOpen}
                  onClick={(event) => {
                    assistantBrowserOpener.current = event.currentTarget;
                    setIsAssistantBrowserOpen(true);
                  }}
                >
                  <AtSignIcon className="size-4 shrink-0" aria-hidden="true" />
                  <span className="assistant-picker-label">
                    {assistantPickerLabel}
                  </span>
                </Button>
              )}
              {/* Mounted whenever a mode can appear, so the announcement
                  after the last one ends is still read. */}
              {(visibleComposerModes !== undefined || canBrowseMcpTools) && (
                <ComposerModeChips
                  modes={visibleComposerModes ?? []}
                  onFocusComposer={focusInput}
                />
              )}
              {/* The unified "+" hides the Tools dropdown and its selected
                  buttons, so the selection is drawn here instead. Mounted
                  while tools exist, so the last chip's announcement is read. */}
              {showControls &&
                useUnifiedMobileMenu &&
                !oneLineComposer &&
                hasFacets && (
                  <ComposerToolChips
                    facets={selectedFacets}
                    showFacetIndicatorWithDisplayName={
                      globalFacetSettings?.show_facet_indicator_with_display_name ??
                      false
                    }
                    onDeselect={toggleFacetId}
                    locked={enforceSelectedFacetIds || composeLocked}
                    lockReason={
                      enforceSelectedFacetIds ? toolsLockReason : undefined
                    }
                    onFocusAfterLast={focusAddMenuTrigger}
                  />
                )}
              {useUnifiedMobileMenu &&
                !oneLineComposer &&
                showModelSelector && (
                  <ModelSelector
                    availableModels={availableModels}
                    selectedModel={selectedModel}
                    onModelChange={setSelectedModel}
                    disabled={!isSelectionReady}
                    reasoningEffort={reasoningEffort}
                    align="left"
                    // Beside wrapped tool rows it lines up with Send, not +.
                    className="ms-[var(--theme-spacing-control-gap)] min-h-9 self-end"
                  />
                )}
            </div>

            {oneLineComposer && (textareaField || audioModeStatusField)}
            <div
              className={clsx(
                "relative flex min-w-0 flex-wrap items-center gap-[var(--theme-spacing-control-gap)]",
                // On a line of its own it still ends at the right edge.
                useUnifiedMobileMenu && "ms-auto",
              )}
            >
              {/* Out of flow like the mention popover's anchor: the popover
                  positions off a measurable element, and the right edge of
                  this cluster is where the Send/Queue button that triggered
                  the choice sits. */}
              {canChooseDelegationRunMode && (
                <div className="pointer-events-none absolute right-0 top-0 size-0">
                  <DelegationRunModePopover
                    isOpen={delegationRunModeIntent !== null}
                    onChoose={resolveDelegationRunModeChoice}
                    onCancel={cancelDelegationRunModeChoice}
                  />
                </div>
              )}
              {isAudioMode && speechEnabled && (
                <>
                  {speech.blocked && (
                    <span role="status">{speechBlockedText}</span>
                  )}
                  {speech.failed && (
                    <span role="status">{speechFailedText}</span>
                  )}
                  {/* After the buttons, so they do not move as it grows. */}
                  {decisionWaiting && <ApprovalHeardStatus />}
                </>
              )}
              {isAudioMode && shownHesitation && (
                // Only a hesitation was heard: nothing was sent, and the
                // microphone still listens for what follows.
                <span
                  role="status"
                  className="max-w-64 truncate text-sm text-theme-fg-secondary"
                  data-testid="chat-input-audio-hesitation"
                  title={shownHesitation}
                >
                  {heldHesitationText(shownHesitation)}
                </span>
              )}
              {!useUnifiedMobileMenu && showModelSelector && (
                <ModelSelector
                  availableModels={availableModels}
                  selectedModel={selectedModel}
                  onModelChange={setSelectedModel}
                  disabled={!isSelectionReady}
                  reasoningEffort={reasoningEffort}
                />
              )}
              {audioBesideStop && muteButton}
              {audioBesideStop && (
                // Beside Stop while the answer comes: it ends audio mode,
                // whether the microphone listens, starts up or is closed.
                <ChatInputAudioModeButton
                  isRecording
                  recordingBars={dictationBars}
                  isStarting={audioModeStarting}
                  isQuiet={!isConversationalAudioActive && !showsListening}
                  onToggle={exitAudioMode}
                  listeningLabel={t`Listening for your next message`}
                  testIds={{
                    root: "chat-input-audio-mode-pending-recording",
                    waveform:
                      "chat-input-audio-mode-pending-recording-waveform",
                    stopIcon:
                      "chat-input-audio-mode-pending-recording-stop-icon",
                  }}
                />
              )}
              {controls.includes("recording") &&
                recordingPhase === "capturing" && (
                  <WaveformButton
                    onClick={stopAudioRecordingByHand}
                    bars={recordingBars}
                    disabled={recordingStopDisabled}
                    ariaLabel={recordingButtonLabel(recordingPhase)}
                    statusLabel={t`Recording audio transcript`}
                    testIds={{
                      root: "chat-input-record-audio-transcript",
                      waveform: "chat-input-record-audio-transcript-waveform",
                      stopIcon: "chat-input-record-audio-transcript-stop-icon",
                    }}
                  />
                )}
              {controls.includes("recording") &&
                recordingPhase !== "capturing" && (
                  // The spinner covers the session handshake AND the mic
                  // warm-up: the waveform appears only once real audio is
                  // flowing, so its appearance is the "speak now" cue.
                  // During warm-up the button stays clickable to stop.
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    busy
                    iconClassName="text-[var(--theme-fg-primary)]"
                    onClick={isRecording ? stopAudioRecordingByHand : undefined}
                    disabled={!isRecording}
                    data-testid="chat-input-record-audio-transcript"
                    aria-label={recordingButtonLabel(recordingPhase)}
                    title={recordingButtonLabel(recordingPhase)}
                  />
                )}
              {controls.includes("dictation") &&
                // Spinner until capture is live; the waveform appears only
                // once real audio is flowing.
                (microphonePhase === "capturing" ? (
                  <WaveformButton
                    onClick={toggleDictationByHand}
                    bars={dictationBars}
                    disabled={dictationDisabled}
                    ariaLabel={dictationButtonLabel(microphonePhase)}
                    statusLabel={t`Dictating audio`}
                    testIds={{
                      root: "chat-input-record-audio",
                      waveform: "chat-input-dictation-waveform",
                      stopIcon: "chat-input-dictation-stop-icon",
                    }}
                  />
                ) : (
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    geometry="icon"
                    busy={microphonePhase !== "off"}
                    // Colours the slot, so the mic and the busy ring that
                    // replaces it read the same.
                    iconClassName="text-[var(--theme-fg-primary)]"
                    icon={<COMPOSER_ICONS.dictation className="size-4" />}
                    onClick={toggleDictationByHand}
                    disabled={dictationDisabled || isDictationCompleting}
                    data-testid="chat-input-record-audio"
                    aria-label={dictationButtonLabel(microphonePhase)}
                    title={dictationButtonLabel(microphonePhase)}
                  />
                ))}
              {controls.includes("stop") ? (
                <>
                  {/* Queue the next message while the response streams — same
                      arrow as Send; the tooltip and the "Queued…" chip explain
                      the deferred behavior. Routes through enqueueCurrentMessage
                      (like Enter), NOT a submit, which handleSubmit would no-op
                      during streaming. (ERMAIN-470) */}
                  {controls.includes("queue") && (
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      geometry="icon"
                      icon={<COMPOSER_ICONS.send className="size-5" />}
                      onClick={() => enqueueCurrentMessage()}
                      data-testid="chat-input-queue-message"
                      aria-label={queueButtonLabel()}
                      title={t`Queue — sends when the response finishes`}
                    />
                  )}
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    geometry="icon"
                    icon={<COMPOSER_ICONS.stop />}
                    onClick={stopReply}
                    data-testid="chat-input-stop-generation"
                    aria-label={stopButtonLabel()}
                  />
                </>
              ) : controls.includes("audio") ? (
                isAudioMode ? (
                  <>
                    {muteButton}
                    {/* In audio mode this button ends the mode in every
                        state: listening, starting up, the voice speaking, a
                        card waiting. Never disabled, so the way out is always
                        there. */}
                    <ChatInputAudioModeButton
                      isRecording
                      recordingBars={dictationBars}
                      // Spinner until capture is live; waveform once real audio flows.
                      isStarting={audioModeStarting}
                      isQuiet={!isConversationalAudioActive && !showsListening}
                      onToggle={exitAudioMode}
                    />
                  </>
                ) : (
                  <ChatInputAudioModeButton
                    isRecording={false}
                    variant={oneLineComposer ? "primary" : "secondary"}
                    onToggle={handleAudioModeButtonToggle}
                    disabled={isAudioModeButtonDisabled}
                  />
                )
              ) : (
                <Button
                  type="submit"
                  // On a phone send is the one filled control in the bar, as
                  // iOS tints only a view's primary action.
                  variant={oneLineComposer ? "primary" : "secondary"}
                  size="sm"
                  geometry="icon"
                  icon={<COMPOSER_ICONS.send className="size-5" />}
                  disabled={!canSendNow}
                  data-testid="chat-input-send-message"
                  aria-label={sendButtonLabel(sendLimit)}
                />
              )}
            </div>
          </div>
          {essentialsNotices.map((notice) => (
            <Alert
              key={notice.id}
              type={notice.tone}
              role={notice.tone === "error" ? "alert" : "status"}
              geometryVariant="message"
              icon={notice.busy ? noticeIcon(notice) : undefined}
              className="mb-1"
              action={notice.actions?.map((action) => (
                <Button
                  key={action.id}
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={action.onSelect}
                >
                  {action.label}
                </Button>
              ))}
            >
              {notice.text}
            </Alert>
          ))}
        </div>
      </form>
      {/* The picker leaves the caret in the field, so nothing else tells a
          screen reader it opened. Outside the form, which is hidden while the
          app's bar draws the composer. Mounted unconditionally because a live
          region only announces content that changes after it exists, and
          deliberately countless so filtering does not re-announce on every
          keystroke. */}
      {canMentionAssistants && (
        <div className="sr-only" role="status" aria-live="polite">
          {!isMentionPickerOpen
            ? ""
            : composerBar.active
              ? t({
                  id: "chatInput.mentions.pickerAnnouncementAbove",
                  message:
                    "Assistant suggestions available above the message field.",
                })
              : t({
                  id: "chatInput.mentions.pickerAnnouncement",
                  message:
                    "Assistant suggestions available. Press the down arrow to browse them, or Enter to mention the first.",
                })}
        </div>
      )}
      {showAudioStatusLive && (
        <div
          className="sr-only"
          aria-live="polite"
          aria-atomic="true"
          data-ui="chat-audio-status-live"
        >
          {audioStatusAnnouncement}
        </div>
      )}
      {renderUsageAdvisory ? <ChatUsageAdvisory /> : null}
    </div>
  );
  return (
    <ComposerNoticesContext.Provider value={barOffered ? reportNotice : null}>
      {composerView}
    </ComposerNoticesContext.Provider>
  );
};
