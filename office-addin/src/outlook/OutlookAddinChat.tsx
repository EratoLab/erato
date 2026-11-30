import {
  UploadUnknownError,
  addUnsetClientToolDecisions,
  holdComposeReload,
  useConversationDropzone,
  useFileUploadStore,
  usePersistedState,
  useApprovalTools,
  useUploadFeature,
  type FileUploadItem,
  type HostArtifact,
  type Message,
  type PersistedStateOptions,
} from "@erato/frontend/library";
import { t } from "@lingui/core/macro";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useTransition,
} from "react";

import { AddinChatInput } from "./components/AddinChatInput";
import { AddinPinHintBanner } from "./components/AddinPinHintBanner";
import { AddinSettingsDialog } from "./components/AddinSettingsDialog";
import { dismissSessionToasts } from "./components/sessionAskToast";
import { useDropPipeline } from "./hooks/useDropPipeline";
import { useEmailDedupSet } from "./hooks/useEmailDedupSet";
import { useOutlookMailListDrag } from "./hooks/useOutlookMailListDrag";
import { useOutlookMessageFetcher } from "./hooks/useOutlookMessageFetcher";
import { holdSessionPolicy, releaseSessionPolicy } from "./sessionPolicy";
import {
  AddinChatCore,
  AddinChatCoreView,
  type AddinChatController,
  type AddinChatHostProps,
} from "../core/AddinChatCore";
import { useOfficeDragAndDrop } from "../hooks/useOfficeDragAndDrop";
import { useOutlookClientTools } from "./hooks/useOutlookClientTools";
import { useOutlookProposalTools } from "./hooks/useOutlookProposalTools";
import { OutlookDraftUpdateProvider } from "./providers/OutlookDraftUpdateProvider";
import { useOutlookEmailSource } from "./providers/OutlookEmailSourceProvider";
import { useOutlookMailItem } from "./providers/OutlookMailItemProvider";
import { resolveEditExchangeItemIdentity } from "./utils/exchangeItemIdentity";
import {
  OUTLOOK_GRAPH_MESSAGE_TIMEOUT_MS,
  runWithGraphTimeout,
} from "./utils/graphRequestTimeout";
import { buildOutlookArtifact } from "./utils/outlookClientActions";
import { newestSchedulingSignalAt } from "./utils/outlookScheduleTool";
import {
  isExpandableEmailFile,
  parseDroppedFiles,
} from "./utils/parseDroppedFiles";
import { parseEmlBytes } from "./utils/parsedEmail";
import {
  carryOverMappingsFor,
  isLatestAssistantMessage,
} from "../core/clientActions/proposalApply";
import { useOffice } from "../providers/OfficeProvider";
import { resolveMailListRowFetcher } from "./utils/resolveMailListRowFetcher";
import { carryOverClientDecisions } from "../core/clientActions/carryOverDecisions";
import { FreshCompletionTracker } from "../core/clientActions/freshCompletionTracker";
import { useActionFacetClientActions } from "../core/clientActions/useAvailableActionFacets";
import { stampHostArtifact } from "../core/hostArtifactStamp";
import { yieldToRenderer } from "../utils/yieldToRenderer";

import type { DropPipelineState } from "./hooks/useDropPipeline";
import type { HostArtifactStamp } from "../core/hostArtifactStamp";
import type {
  FetchOutlookMessageBytesResult,
  OutlookMessageFetcher,
} from "./utils/fetchOutlookMessage";
import type { OutlookMailListDragItem } from "./utils/outlookMailListDragParse";
import type {
  DroppedFileSkipReason,
  SkippedDroppedFile,
} from "./utils/parseDroppedFiles";
import type { ParsedEmail } from "./utils/parsedEmail";

const EML_MIME_TYPES: Record<string, string[]> = {
  "message/rfc822": [".eml"],
};
const EMAIL_MIME_TYPES: Record<string, string[]> = {
  ...EML_MIME_TYPES,
  "application/vnd.ms-outlook": [".msg"],
};
const SKIP_REASONS: DroppedFileSkipReason[] = ["no-fetcher", "unparseable"];
type PaneMessage = AddinChatController["messages"][string];

// `outlookArtifact` is the deprecated alias of `hostArtifact` — stamped with
// the same object for one release so kits reading the old field keep working;
// drop it together with the alias.
const withHostArtifact = <M extends Message>(
  message: M,
  hostArtifact: HostArtifact,
): M => ({
  ...message,
  hostArtifact,
  outlookArtifact: hostArtifact,
});
const PIN_HINT_DISMISSED_KEY = "erato.outlookAddin.pinHintDismissed";
const pinHintDismissedPersistedOptions: PersistedStateOptions<boolean> = {
  parse: (value) => (typeof value === "boolean" ? value : null),
};

/** Where the pane kept its own Ask, Always and Never; read once to carry them over to the server. */
const OUTLOOK_PANE_DECISIONS_KEY = "erato.outlookAddin.clientActionDecisions";

export function OutlookAddinChat({
  assistantId,
}: { assistantId?: string } = {}) {
  return (
    <AddinChatCore
      assistantId={assistantId}
      maxFiles={50}
      Host={OutlookAddinChatHost}
    />
  );
}

function OutlookAddinChatHost({ controller }: AddinChatHostProps) {
  useOutlookClientTools();
  const { chatInputControls, uploadFiles } = controller;

  // While the history drawer is open, mail-item switches must not interleave
  // a session toast underneath it; the gate defers the anchor policy until
  // the drawer closes (or this host unmounts).
  const isHistoryMenuOpen = controller.isHistoryMenuOpen;
  useEffect(() => {
    if (!isHistoryMenuOpen) return;
    holdSessionPolicy();
    // A pending ask toast would float interactive above the modal drawer yet
    // sit outside its focus trap, and the drawer subsumes its choices anyway.
    // Dismissing is safe: closing without picking releases the gate, which
    // re-evaluates the anchor policy and re-shows a still-unanswered ask.
    dismissSessionToasts();
    return () => releaseSessionPolicy();
  }, [isHistoryMenuOpen]);
  const lastSchedulingSignalAt = useMemo(
    () =>
      newestSchedulingSignalAt(
        controller.messageOrder
          .map((id) => controller.messages[id])
          .filter((message) => message !== undefined),
      ),
    [controller.messageOrder, controller.messages],
  );

  const { fetcher: messageFetcher, ownMailboxFetcher } =
    useOutlookMessageFetcher();
  const { mailItem, hasItemChangedFired, sharedContext, itemIdentity } =
    useOutlookMailItem();
  // Addresses the selected item's store is known under; empty for the user's
  // own mailbox. Dragged rows are matched against these, never the profile
  // address, which flips to the shared mailbox in some OWA modes.
  const boundMailboxAddresses = useMemo(
    () =>
      sharedContext
        ? [sharedContext.owner, sharedContext.targetMailbox].filter(
            (address): address is string => address !== null,
          )
        : [],
    [sharedContext],
  );
  const { itemTrackingRequiresPin } = useOffice();
  const [pinHintDismissed, setPinHintDismissed] = usePersistedState<boolean>(
    PIN_HINT_DISMISSED_KEY,
    false,
    pinHintDismissedPersistedOptions,
  );
  const showPinHint =
    itemTrackingRequiresPin &&
    !mailItem?.isComposeMode &&
    !hasItemChangedFired &&
    !pinHintDismissed;

  const { stagedEmails, addDroppedEmail, removeDroppedEmail } =
    useOutlookEmailSource();
  // The open email while its thread goes with the next send; the composer
  // sets it from the same plan its chips come from.
  const previewEmailMessageIdRef = useRef<string | null>(null);
  const dedup = useEmailDedupSet();
  const tryClaimEmailAttachment = useCallback(
    (messageId: string): boolean => {
      if (previewEmailMessageIdRef.current === messageId) return false;
      return dedup.tryAdd(messageId);
    },
    [dedup],
  );
  const handleEmailSourceDropsSent = useCallback(
    (drops: { key: string; messageId: string | null }[]) => {
      for (const { key, messageId } of drops) {
        removeDroppedEmail(key);
        if (messageId) dedup.remove(messageId);
      }
    },
    [dedup, removeDroppedEmail],
  );

  const pendingOutlookFetchesRef = useRef<
    Map<string, Promise<FetchOutlookMessageBytesResult>>
  >(new Map());
  const fetchOutlookMessageBytesCoalesced = useCallback(
    (
      itemId: string,
      fetcher: OutlookMessageFetcher | null,
    ): Promise<FetchOutlookMessageBytesResult> => {
      if (!fetcher) {
        return Promise.reject(
          new Error("Outlook message fetch is not available on this host"),
        );
      }
      const existing = pendingOutlookFetchesRef.current.get(itemId);
      if (existing) return existing;
      const fetchPromise = (async () => {
        try {
          return await runWithGraphTimeout(
            OUTLOOK_GRAPH_MESSAGE_TIMEOUT_MS,
            `Outlook fetch timed out after ${OUTLOOK_GRAPH_MESSAGE_TIMEOUT_MS}ms`,
            undefined,
            (signal) => fetcher.fetchMessageBytes(itemId, { signal }),
          );
        } finally {
          pendingOutlookFetchesRef.current.delete(itemId);
        }
      })();
      pendingOutlookFetchesRef.current.set(itemId, fetchPromise);
      return fetchPromise;
    },
    [],
  );

  const pipeline = useDropPipeline();
  const {
    begin: beginDrop,
    progress: reportDropProgress,
    stage: setDropStage,
    phase: dropPhase,
    done: dropDone,
    total: dropTotal,
    name: dropName,
  } = pipeline;
  // The pipeline closes before the staged emails commit; keep the composer
  // held until they are in state, or a send in between would miss them.
  const [isStagingDrop, startStaging] = useTransition();
  const isExpandingDroppedEmails = dropPhase !== "idle" || isStagingDrop;
  const dropPipeline = useMemo<DropPipelineState>(
    () => ({
      phase: dropPhase,
      done: dropDone,
      total: dropTotal,
      name: dropName,
    }),
    [dropPhase, dropDone, dropTotal, dropName],
  );
  const trackExpansion = useCallback(
    async <T,>(work: () => Promise<T>, total: number): Promise<T> => {
      const release = beginDrop(total);
      try {
        return await work();
      } finally {
        release();
      }
    },
    [beginDrop],
  );
  const setUploadError = useFileUploadStore((state) => state.setError);
  const reportSkippedDrops = useCallback(
    (skipped: SkippedDroppedFile[]) => {
      for (const reason of SKIP_REASONS) {
        const names = skipped
          .filter((entry) => entry.reason === reason)
          .map((entry) => entry.file.name);
        if (names.length > 0) {
          setUploadError(skippedDropError(reason, names.join(", ")));
        }
      }
    },
    [setUploadError],
  );
  const stageDroppedEmails = useCallback(
    async (emails: ParsedEmail[], claimedIds: string[]) => {
      if (emails.length === 0) return;
      setDropStage("staging");
      await yieldToRenderer();
      startStaging(() => {
        for (const parsed of emails) {
          if (addDroppedEmail(parsed) === null && parsed.messageId) {
            dedup.remove(parsed.messageId);
            claimedIds.splice(claimedIds.indexOf(parsed.messageId), 1);
          }
        }
      });
    },
    [addDroppedEmail, dedup, setDropStage, startStaging],
  );
  const uploadFilesWithEmailExpansion = useCallback(
    async (files: File[]) =>
      trackExpansion(async () => {
        const claimedIds: string[] = [];
        const { emails, nonEmail, skipped } = await parseDroppedFiles(files, {
          fetcher: messageFetcher ?? ownMailboxFetcher ?? undefined,
          tryAttachEmail: (messageId) => {
            if (!tryClaimEmailAttachment(messageId)) return false;
            claimedIds.push(messageId);
            return true;
          },
          onProgress: reportDropProgress,
        });
        await stageDroppedEmails(emails, claimedIds);
        if (nonEmail.length === 0) {
          reportSkippedDrops(skipped);
          return undefined;
        }
        const uploaded = await uploadFiles(nonEmail);
        if (uploaded === undefined) {
          claimedIds.forEach((id) => dedup.remove(id));
          // An upload that failed owns the error slot; one that merely
          // declined to run has left nothing to show for the skipped files.
          if (useFileUploadStore.getState().error) return undefined;
        }
        reportSkippedDrops(skipped);
        return uploaded;
      }, files.length),
    [
      dedup,
      messageFetcher,
      ownMailboxFetcher,
      reportDropProgress,
      reportSkippedDrops,
      stageDroppedEmails,
      trackExpansion,
      tryClaimEmailAttachment,
      uploadFiles,
    ],
  );
  const emailDropMimeTypes =
    messageFetcher || ownMailboxFetcher ? EMAIL_MIME_TYPES : EML_MIME_TYPES;
  const { maxSizeBytes, maxSizeFormatted } = useUploadFeature();
  // Dropped emails are staged and trimmable; their size is checked on the trimmed bytes at send.
  // A `.msg` expands through whichever backend can read it, so the own-store
  // one counts too — mirrors the accepted MIME types above.
  const hasEmailFetcher = messageFetcher != null || ownMailboxFetcher != null;
  const isSizeExempt = useCallback(
    (file: File) =>
      isExpandableEmailFile(file, { hasFetcher: hasEmailFetcher }),
    [hasEmailFetcher],
  );
  const dropzone = useConversationDropzone({
    uploadFiles: uploadFilesWithEmailExpansion,
    onUploaded: (uploaded: FileUploadItem[]) =>
      chatInputControls.addUploadedFiles(uploaded),
    acceptedFileTypes: controller.acceptedFileTypes,
    extraAcceptMimeTypes: emailDropMimeTypes,
    isUploading: controller.isUploading,
    disabled: controller.composerLocked,
    maxSize: maxSizeBytes,
    maxSizeFormatted,
    isSizeExempt,
    onReceive: beginDrop,
  });

  const handleOutlookMailListDrop = useCallback(
    async (items: OutlookMailListDragItem[]) =>
      trackExpansion(async () => {
        for (const [index, item] of items.entries()) {
          reportDropProgress({
            stage: "resolving",
            index: index + 1,
            total: items.length,
            name: item.subject || undefined,
          });
          const fetcher = resolveMailListRowFetcher(item, {
            bound: messageFetcher,
            own: ownMailboxFetcher,
            boundMailboxAddresses,
          });
          if (!fetcher) {
            console.warn(
              "No mail backend can read the dropped Outlook email, skipping:",
              item.subject || item.itemId,
            );
            continue;
          }
          try {
            const { bytes, internetMessageId } =
              await fetchOutlookMessageBytesCoalesced(item.itemId, fetcher);
            if (
              internetMessageId &&
              !tryClaimEmailAttachment(internetMessageId)
            ) {
              console.log(
                "[AddinChat] skipping dropped Outlook email already claimed:",
                item.subject || item.itemId,
                internetMessageId,
              );
              continue;
            }
            const parsed = await parseEmlBytes(bytes);
            if (!parsed) {
              if (internetMessageId) dedup.remove(internetMessageId);
              continue;
            }
            if (addDroppedEmail(parsed) === null && internetMessageId) {
              dedup.remove(internetMessageId);
            }
          } catch (error) {
            console.warn(
              "Failed to fetch dropped Outlook email, skipping:",
              item.subject || item.itemId,
              error,
            );
          }
        }
      }, items.length),
    [
      addDroppedEmail,
      boundMailboxAddresses,
      dedup,
      fetchOutlookMessageBytesCoalesced,
      messageFetcher,
      ownMailboxFetcher,
      reportDropProgress,
      trackExpansion,
      tryClaimEmailAttachment,
    ],
  );
  const { isDragActive: isOutlookMailDragActive } = useOutlookMailListDrag({
    onDrop: handleOutlookMailListDrop,
    onDropStart: beginDrop,
    disabled:
      controller.composerLocked || (!messageFetcher && !ownMailboxFetcher),
  });

  const handleOfficeDragAndDrop = useCallback(
    async (files: File[]) => {
      if (files.length === 0) return;
      return trackExpansion(async () => {
        const claimedIds: string[] = [];
        const { emails, nonEmail, skipped } = await parseDroppedFiles(files, {
          fetcher: messageFetcher ?? ownMailboxFetcher ?? undefined,
          tryAttachEmail: (messageId) => {
            if (!tryClaimEmailAttachment(messageId)) return false;
            claimedIds.push(messageId);
            return true;
          },
          onProgress: reportDropProgress,
        });
        await stageDroppedEmails(emails, claimedIds);
        if (nonEmail.length === 0) {
          reportSkippedDrops(skipped);
          return;
        }
        const uploaded = await uploadFiles(nonEmail);
        if (uploaded === undefined) {
          claimedIds.forEach((id) => dedup.remove(id));
          if (useFileUploadStore.getState().error) return;
        } else if (uploaded.length > 0) {
          chatInputControls.addUploadedFiles(uploaded);
        }
        reportSkippedDrops(skipped);
      }, files.length);
    },
    [
      chatInputControls,
      dedup,
      messageFetcher,
      ownMailboxFetcher,
      reportDropProgress,
      reportSkippedDrops,
      stageDroppedEmails,
      trackExpansion,
      tryClaimEmailAttachment,
      uploadFiles,
    ],
  );
  const { isDragActive: isOfficeDragActive } = useOfficeDragAndDrop({
    onDrop: handleOfficeDragAndDrop,
    onDropStart: beginDrop,
    disabled: controller.composerLocked,
  });
  const showDropOverlay =
    (dropzone.isDragActive && dropzone.isDragAccept) ||
    isOutlookMailDragActive ||
    isOfficeDragActive;

  const currentEmailMessageId = mailItem?.internetMessageId ?? null;
  // The open email staged as a drop, or being read as one: its drop chip
  // stands for it, and its thread stays out of the send.
  const currentEmailAlreadyAttached =
    currentEmailMessageId !== null && dedup.ids.has(currentEmailMessageId);
  const freshChat =
    controller.currentChatId === null &&
    controller.messageOrder.length === 0 &&
    !controller.isPendingResponse &&
    controller.editingMessageId === null;
  const hasDroppedStagedEmails = stagedEmails.some(
    (staged) => staged.source === "drop",
  );
  useEffect(() => {
    if (hasDroppedStagedEmails || isExpandingDroppedEmails)
      return holdComposeReload();
  }, [hasDroppedStagedEmails, isExpandingDroppedEmails]);

  const pendingSendItemIdentityRef = useRef<string | null>(null);
  const freshTrackerRef = useRef(new FreshCompletionTracker());
  const freshItemIdentityRef = useRef(new Map<string, string>());
  const freshTrackerChatIdRef = useRef(controller.currentChatId);
  const [freshMessageIds, setFreshMessageIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  useEffect(() => {
    if (freshTrackerChatIdRef.current !== controller.currentChatId) {
      const isNewChatGettingItsId =
        freshTrackerChatIdRef.current == null &&
        controller.currentChatId != null;
      freshTrackerChatIdRef.current = controller.currentChatId;
      if (!isNewChatGettingItsId) {
        freshTrackerRef.current = new FreshCompletionTracker();
        pendingSendItemIdentityRef.current = null;
      }
    }
    const newlyFresh = freshTrackerRef.current.observe(
      controller.messages,
      controller.messageOrder,
    );
    if (newlyFresh.length > 0) {
      const sendItemIdentity =
        newlyFresh.length === 1 ? pendingSendItemIdentityRef.current : null;
      pendingSendItemIdentityRef.current = null;
      if (sendItemIdentity) {
        const completedId = newlyFresh[0];
        freshItemIdentityRef.current.set(completedId, sendItemIdentity);
        setFreshMessageIds((previous) => new Set([...previous, completedId]));
      }
    }
  }, [controller.currentChatId, controller.messageOrder, controller.messages]);
  controller.hostCallbacksRef.current = {
    beforeSend: (identity) => {
      pendingSendItemIdentityRef.current = identity ?? null;
    },
    beforeEdit: (messageId) => {
      pendingSendItemIdentityRef.current = resolveEditExchangeItemIdentity(
        controller.messages,
        controller.messageOrder,
        messageId,
        freshItemIdentityRef.current,
      );
    },
    beforeRegenerate: (assistantMessageId) => {
      pendingSendItemIdentityRef.current =
        freshItemIdentityRef.current.get(assistantMessageId) ?? null;
    },
  };

  const clientActionsByFacetId = useActionFacetClientActions();
  const approvalTools = useApprovalTools();
  const outlookMappings = useMemo(
    () => carryOverMappingsFor(approvalTools, "outlook"),
    [approvalTools],
  );
  // Once the server decides an action, the pane's own Ask, Always and Never for it move there once.
  useEffect(() => {
    if (outlookMappings.length === 0) return;
    void carryOverClientDecisions({
      host: "outlook",
      storageKey: OUTLOOK_PANE_DECISIONS_KEY,
      mappings: outlookMappings,
      offered: new Set(outlookMappings.map((mapping) => mapping.serverKey)),
      sessionOnly: (facetId, action) =>
        clientActionsByFacetId.get(facetId)?.grantScope[action] ===
        "session_document",
      save: addUnsetClientToolDecisions,
    });
  }, [outlookMappings, clientActionsByFacetId]);
  const stampsRef = useRef(new Map<string, HostArtifactStamp<PaneMessage>>());
  const messagesWithArtifact = useMemo(() => {
    const stamps = new Map<string, HostArtifactStamp<PaneMessage>>();
    let next = controller.messages;
    for (const id of controller.messageOrder) {
      const message = controller.messages[id];
      if (
        !message ||
        message.role !== "assistant" ||
        !message.previous_message_id
      ) {
        continue;
      }
      const previous = controller.messages[message.previous_message_id];
      const facetId = previous?.action_facet_id;
      const facetArgs = previous?.action_facet_args;
      const clientActionInfo = facetId
        ? clientActionsByFacetId.get(facetId)
        : undefined;
      const freshItemIdentity = freshMessageIds.has(id)
        ? freshItemIdentityRef.current.get(id)!
        : undefined;
      const stamp = stampHostArtifact(
        stampsRef.current.get(id),
        message,
        [facetId, facetArgs, clientActionInfo, freshItemIdentity],
        () =>
          buildOutlookArtifact({
            facetId,
            facetArgs,
            clientActionInfo,
            content: message.content,
            messageId: id,
            freshItemIdentity,
          }),
        withHostArtifact,
      );
      stamps.set(id, stamp);
      if (stamp.message === message) continue;
      if (next === controller.messages) next = { ...controller.messages };
      next[id] = stamp.message;
    }
    stampsRef.current = stamps;
    return next;
  }, [
    clientActionsByFacetId,
    controller.messageOrder,
    controller.messages,
    freshMessageIds,
  ]);

  // The server's calls for proposed actions read the answer and the open item from here.
  const proposalStateRef = useRef({
    messages: messagesWithArtifact,
    messageOrder: controller.messageOrder,
    itemIdentity,
  });
  proposalStateRef.current = {
    messages: messagesWithArtifact,
    messageOrder: controller.messageOrder,
    itemIdentity,
  };
  useOutlookProposalTools(() => {
    const state = proposalStateRef.current;
    return {
      itemIdentity: () => proposalStateRef.current.itemIdentity,
      message: (messageId) => {
        const message = state.messages[messageId];
        if (!message || message.role !== "assistant") return undefined;
        const latest = isLatestAssistantMessage(
          state.messages,
          state.messageOrder,
          messageId,
        );
        return {
          content: message.content,
          artifact: message.hostArtifact,
          // The answer is still running: the request's send-time item is the one still pending.
          sendItemIdentity:
            freshItemIdentityRef.current.get(messageId) ??
            (latest
              ? (pendingSendItemIdentityRef.current ?? undefined)
              : undefined),
          latest,
        };
      },
    };
  });

  return (
    <OutlookDraftUpdateProvider
      controller={controller}
      messages={messagesWithArtifact}
    >
      <AddinChatCoreView
        controller={controller}
        dropzone={dropzone}
        showDropOverlay={showDropOverlay}
        messages={messagesWithArtifact}
        beforeMessages={
          showPinHint ? (
            <AddinPinHintBanner onDismiss={() => setPinHintDismissed(true)} />
          ) : undefined
        }
        renderInput={(props) => (
          <AddinChatInput
            {...props}
            freshChat={freshChat}
            openEmailStagedAsDrop={currentEmailAlreadyAttached}
            includedEmailMessageIdRef={previewEmailMessageIdRef}
            onEmailSourceDropsSent={handleEmailSourceDropsSent}
            isExpandingDroppedEmails={isExpandingDroppedEmails}
            dropPipeline={dropPipeline}
            lastSchedulingSignalAt={lastSchedulingSignalAt}
          />
        )}
        renderSettings={(props) => <AddinSettingsDialog {...props} />}
      />
    </OutlookDraftUpdateProvider>
  );
}

/**
 * The upload alert shows `message`; the class's own copy suggests a reload,
 * which is the wrong advice for a file that was merely skipped.
 */
function skippedDropError(
  reason: DroppedFileSkipReason,
  names: string,
): UploadUnknownError {
  const message =
    reason === "no-fetcher"
      ? t({
          id: "officeAddin.chatInput.dropSkipped.noFetcher",
          message: `Couldn't add ${names}: a connected mailbox is needed for .msg files.`,
        })
      : t({
          id: "officeAddin.chatInput.dropSkipped.unparseable",
          message: `Couldn't add ${names}: not a readable email.`,
        });
  return Object.assign(new UploadUnknownError(), { message });
}
