import {
  Button,
  copyEmailToClipboard,
  sanitizeHtmlPreview,
  useOutlookArtifact,
} from "@erato/frontend/library";
import { t } from "@lingui/core/macro";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  OutlookProposalStatus,
  useOutlookProposalState,
} from "./OutlookProposalStatus";
import { OutlookReplyFiles } from "./OutlookReplyFiles";
import { useNeverAllowedActions } from "../../core/clientActions/useNeverAllowedActions";
import { useComposeSelectionSnapshot } from "../hooks/composeSelectionStore";
import { useOutlookMailItem } from "../providers/OutlookMailItemProvider";
import {
  EMAIL_CLIENT_ACTIONS,
  offerableEmailClientActions,
  type OutlookEmailClientAction,
  type OutlookHostArtifact,
} from "../utils/outlookClientActions";
import {
  normalizeSelectionText,
  replaceComposeSelection,
  replaceComposeSubjectText,
} from "../utils/outlookComposeWrite";
import {
  DraftChangedError,
  DraftPreservationError,
  isCompleteDraft,
  replaceComposeDraft,
  withoutDraftMarker,
} from "../utils/outlookDraftReplacement";
import {
  markOutlookFormOpened,
  outlookEmailDraft,
  outlookFormOpened,
} from "../utils/outlookProposalApply";
import {
  ReplyBodyTooLargeError,
  isReplyFormHostSupported,
} from "../utils/outlookReadReply";
import { openReplyWithStagedFiles } from "../utils/outlookReplyAttachments";

import type { EratoEmailCodeBlockProps } from "@erato/frontend/library";

/**
 * Office-aware renderer for erato-email code blocks.
 * Registered by the Outlook composition before the shared MessageContent
 * delegates to this component when running inside the Outlook addin.
 *
 * Compose mode: action buttons that write back into the Outlook compose body
 * via Office.js setAsync ("Replace draft") or setSelectedDataAsync
 * ("Replace Selection" / "Insert at Cursor").
 * A selection rewrite replaces only the passage it was requested for, and a
 * subject passage is rewritten in the subject, never in the body.
 *
 * Read mode: when the producing facet allows client actions (reply /
 * reply-all from `GET /me/facets`, intersected with the add-in's fixed
 * registry), buttons that open Outlook's native reply form prefilled with the
 * draft. A click is the user's consent and opens the form; an action the user
 * set to Never in the tool decisions is not offered. When Erato proposes the
 * action itself, the user decides in the chat and the server's call opens the
 * form (`outlookProposalApply.ts`). Sending always stays a manual user step in
 * Outlook's own compose window.
 */
export function OutlookEratoEmailRenderer({
  content: rawContent,
  isHtml,
  isStreaming,
}: EratoEmailCodeBlockProps) {
  const content = withoutDraftMarker(rawContent);
  // Subscribe to the shared snapshot instead of running an own poll loop —
  // a second poller would fight the input's over the host's serialized
  // item-API slot and re-learn the ERMAIN-431 coercion switch separately.
  const composeSelection = useComposeSelectionSnapshot();
  const hasSelection = composeSelection.data.length > 0;
  const { mailItem, itemIdentity } = useOutlookMailItem();
  const artifact: OutlookHostArtifact | null = useOutlookArtifact();
  const draftTarget = isCompleteDraft(rawContent)
    ? artifact?.draftTarget
    : undefined;
  // A selection rewrite may only replace the passage it was written for, so
  // a different live selection must not receive it. Results without a
  // captured passage keep following the live selection.
  const rewriteTarget = artifact?.rewriteTarget;
  const isRewriteTargetSelected =
    !!rewriteTarget &&
    composeSelection.sourceProperty === rewriteTarget.sourceProperty &&
    normalizeSelectionText(composeSelection.data) ===
      normalizeSelectionText(rewriteTarget.selectedText);
  // With nothing selected a body rewrite still inserts at the cursor; a
  // subject rewrite has no cursor target, only its passage.
  const isSelectionChanged =
    !!rewriteTarget &&
    !isRewriteTargetSelected &&
    (hasSelection || rewriteTarget.sourceProperty === "subject");
  const isReadMode =
    !!mailItem &&
    mailItem.itemKind !== "appointment" &&
    !mailItem.isComposeMode;
  // Identity of the Outlook item open when the user SENT the request that
  // produced this draft (stamped on fresh completions only). When it no
  // longer matches the currently open item, the draft must not open a reply
  // — the user switched emails since. AddinChat only marks a completion
  // fresh when its send-time identity is KNOWN (identity-unknown
  // completions degrade to history-like drafts instead); a fresh completion
  // WITHOUT an identity would mean that invariant broke, so it still fails
  // closed (stale), never unguarded.
  const expectedItemIdentity = artifact?.itemIdentity;
  const isStaleForCurrentItem = artifact?.isFreshCompletion
    ? !expectedItemIdentity || itemIdentity !== expectedItemIdentity
    : !!expectedItemIdentity && itemIdentity !== expectedItemIdentity;
  const neverAllowed = useNeverAllowedActions("outlook");

  const readActions = useMemo<OutlookEmailClientAction[]>(
    () =>
      // Gate on the REACTIVE read-item signal (`isReadMode`, synced to the live
      // item by OutlookMailItemProvider) plus the host-static capability check
      // — NOT the live `isReadReplySupported()`, which reads Office state
      // outside this dep array and could cache an empty result when the item
      // was momentarily unavailable (e.g. a pinned-pane reload), permanently
      // hiding the reply buttons. Execution re-checks the live item in
      // openReplyForm, so offering optimistically here fails closed on click.
      // EMAIL kind only: an appointment action is never a reply button.
      isReadMode && isReplyFormHostSupported()
        ? offerableEmailClientActions(artifact?.allowedClientActions).filter(
            (action) => !neverAllowed.has(action),
          )
        : [],
    [isReadMode, artifact, neverAllowed],
  );
  const proposedAction =
    artifact?.proposedClientAction &&
    (readActions as string[]).includes(artifact.proposedClientAction)
      ? (artifact.proposedClientAction as OutlookEmailClientAction)
      : undefined;
  const proposal = useOutlookProposalState(
    artifact?.messageId,
    EMAIL_CLIENT_ACTIONS,
    (answer) => {
      const draft = outlookEmailDraft(answer, artifact ?? undefined);
      return "missing" in draft && draft.missing === "ambiguous";
    },
  );
  // Only the block the proposal opens says where it stands.
  const ownProposal = useOutlookProposalState(
    artifact?.messageId,
    EMAIL_CLIENT_ACTIONS,
    (answer) => {
      const draft = outlookEmailDraft(answer, artifact ?? undefined);
      return "missing" in draft
        ? draft.missing === "ambiguous"
        : draft.content.trim() !== content.trim();
    },
  );

  const [status, setStatus] = useState<
    "idle" | "inserting" | "done" | "copied" | "error"
  >("idle");
  const [errorKind, setErrorKind] = useState<
    | "insert"
    | "subject"
    | "reply"
    | "tooLarge"
    | "staleItem"
    | "draftPreservation"
    | "replaceDraft"
    | "replyWithoutFiles"
  >("insert");
  // A refused replacement says so for this answer and item only.
  const changedKey = `${artifact?.messageId}:${itemIdentity}`;
  const [changedFor, setChangedFor] = useState<string | null>(null);
  const draftChanged = changedFor === changedKey;
  const [busyAction, setBusyAction] = useState<OutlookEmailClientAction | null>(
    null,
  );
  // Which reply button flips to the ~2s "Opened!" swap — the add-in's
  // standard transient success feedback (like Copy's "Copied!"). Only
  // meaningful while `status` is "done"; overwritten by the next open.
  const [openedAction, setOpenedAction] =
    useState<OutlookEmailClientAction | null>(null);
  const isBusy = status === "inserting";
  const previewHtml = useMemo(
    () => (isHtml ? sanitizeHtmlPreview(content, { isStreaming }) : null),
    [content, isHtml, isStreaming],
  );

  // Single pending status-reset timer: a new schedule cancels the previous
  // one (a stale 2s success timer must not clear a newer 4s error early),
  // and unmount cancels outright.
  const statusResetRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scheduleStatusReset = useCallback((delayMs: number) => {
    if (statusResetRef.current) {
      clearTimeout(statusResetRef.current);
    }
    statusResetRef.current = setTimeout(() => setStatus("idle"), delayMs);
  }, []);
  useEffect(
    () => () => {
      if (statusResetRef.current) {
        clearTimeout(statusResetRef.current);
      }
    },
    [],
  );

  const showError = useCallback(
    (kind: typeof errorKind, delayMs: number) => {
      setErrorKind(kind);
      setStatus("error");
      scheduleStatusReset(delayMs);
    },
    [scheduleStatusReset],
  );

  const handleInsert = useCallback(async () => {
    const subjectTarget =
      rewriteTarget?.sourceProperty === "subject" ? rewriteTarget : undefined;
    setStatus("inserting");
    try {
      if (subjectTarget) {
        await replaceComposeSubjectText(
          subjectTarget.selectedText,
          content,
          isHtml,
        );
      } else {
        await replaceComposeSelection(content, isHtml);
      }
      setStatus("done");
      scheduleStatusReset(2000);
    } catch (err) {
      console.warn("Failed to insert into compose body:", err);
      showError(
        subjectTarget ? "subject" : "insert",
        subjectTarget ? 4000 : 2000,
      );
    }
  }, [content, isHtml, rewriteTarget, scheduleStatusReset, showError]);

  const handleReplaceDraft = useCallback(async () => {
    if (isStreaming || !draftTarget) return;
    setStatus("inserting");
    try {
      await replaceComposeDraft(rawContent, draftTarget);
      setChangedFor(null);
      setStatus("done");
      scheduleStatusReset(2000);
    } catch (error) {
      if (error instanceof DraftChangedError) {
        setChangedFor(changedKey);
        setStatus("idle");
        return;
      }
      console.warn("Failed to replace the draft:", error);
      showError(
        error instanceof DraftPreservationError
          ? "draftPreservation"
          : "replaceDraft",
        4000,
      );
    }
  }, [
    isStreaming,
    draftTarget,
    rawContent,
    changedKey,
    scheduleStatusReset,
    showError,
  ]);

  // A click IS the consent: the reply form is the native review surface
  // (recipients visible there, nothing sent until Outlook's Send). The
  // stale-item guard keeps a click from acting on the wrong email.
  const handleReplyAction = useCallback(
    async (action: OutlookEmailClientAction) => {
      if (isStaleForCurrentItem) {
        showError("staleItem", 4000);
        return;
      }
      setBusyAction(action);
      setStatus("inserting");
      // Recorded before the form is open: the server's call arriving meanwhile must not open a
      // second one.
      const unmark = markOutlookFormOpened(artifact?.messageId, action);
      try {
        const opened = await openReplyWithStagedFiles(
          action,
          content,
          !!isHtml,
          artifact?.messageId,
        );
        setOpenedAction(action);
        if (opened === "opened_without_files")
          showError("replyWithoutFiles", 6000);
        else {
          setStatus("done");
          scheduleStatusReset(2000);
        }
      } catch (err) {
        unmark();
        console.warn("Failed to open reply form:", err);
        showError(
          err instanceof ReplyBodyTooLargeError ? "tooLarge" : "reply",
          4000,
        );
      } finally {
        setBusyAction(null);
      }
    },
    [
      artifact?.messageId,
      content,
      isHtml,
      isStaleForCurrentItem,
      scheduleStatusReset,
      showError,
    ],
  );

  const handleCopy = useCallback(() => {
    void copyEmailToClipboard(content, isHtml ?? false)
      .then(() => {
        setStatus("copied");
        scheduleStatusReset(2000);
      })
      .catch(() => {
        // ignore clipboard errors
      });
  }, [content, isHtml, scheduleStatusReset]);

  const composeLabel = (idleLabel: string) =>
    status === "done"
      ? t({
          id: "officeAddin.emailRenderer.done",
          message: "Done!",
        })
      : status === "inserting"
        ? draftTarget
          ? t({
              id: "officeAddin.emailRenderer.replacing",
              message: "Replacing...",
            })
          : t({
              id: "officeAddin.emailRenderer.inserting",
              message: "Inserting...",
            })
        : idleLabel;

  const replyActionLabel = (action: OutlookEmailClientAction) =>
    action === "outlook.reply_all"
      ? t({
          id: "officeAddin.emailRenderer.replyAll",
          message: "Reply All",
        })
      : t({
          id: "officeAddin.emailRenderer.reply",
          message: "Reply",
        });

  const showReadReplyActions = isReadMode && readActions.length > 0;
  // Proposed action first (primary), then the remaining offerable actions.
  const orderedReadActions = proposedAction
    ? [
        proposedAction,
        ...readActions.filter((action) => action !== proposedAction),
      ]
    : readActions;

  return (
    <div className="my-2 rounded-[var(--theme-radius-message)] border border-theme-border bg-theme-bg-primary p-3">
      {isHtml ? (
        <div
          className="mb-2 text-sm [&_a]:text-theme-fg-accent [&_a]:underline [&_blockquote]:border-l-2 [&_blockquote]:border-theme-border [&_blockquote]:pl-3 [&_ol]:list-decimal [&_ol]:pl-5 [&_p]:my-2 [&_ul]:list-disc [&_ul]:pl-5"
          // Sanitized with DOMPurify before rendering.
          // eslint-disable-next-line react/no-danger
          dangerouslySetInnerHTML={{ __html: previewHtml ?? "" }}
        />
      ) : (
        <div className="mb-2 whitespace-pre-wrap text-sm">{content}</div>
      )}
      <div className="card-actions flex flex-wrap gap-2">
        {showReadReplyActions
          ? orderedReadActions.map((action, index) => (
              <Button
                key={action}
                variant={
                  // Once the proposal went to the chat, no draft button is the main one.
                  index === 0 && proposedAction && !proposal
                    ? "primary"
                    : "secondary"
                }
                onClick={() => void handleReplyAction(action)}
                // The server's call is opening this draft's reply; a click would open a second.
                disabled={isBusy || ownProposal?.kind === "applying"}
              >
                {busyAction === action
                  ? t({
                      id: "officeAddin.emailRenderer.opening",
                      message: "Opening...",
                    })
                  : status === "done" && openedAction === action
                    ? t({
                        id: "officeAddin.emailRenderer.opened",
                        message: "Opened!",
                      })
                    : replyActionLabel(action)}
              </Button>
            ))
          : !isReadMode &&
            // A complete draft inserted at the cursor would repeat the whole email.
            (draftTarget ? (
              <Button
                variant="primary"
                onClick={() => void handleReplaceDraft()}
                disabled={isBusy || !!isStreaming}
              >
                {composeLabel(
                  t({
                    id: "officeAddin.emailRenderer.replaceDraft",
                    message: "Replace draft",
                  }),
                )}
              </Button>
            ) : (
              !isCompleteDraft(rawContent) && (
                <Button
                  variant="secondary"
                  onClick={() => void handleInsert()}
                  disabled={isBusy || isSelectionChanged}
                >
                  {composeLabel(
                    hasSelection || isSelectionChanged
                      ? t({
                          id: "officeAddin.emailRenderer.replaceSelection",
                          message: "Replace Selection",
                        })
                      : t({
                          id: "officeAddin.emailRenderer.insertAtCursor",
                          message: "Insert at Cursor",
                        }),
                  )}
                </Button>
              )
            ))}
        <Button variant="secondary" onClick={handleCopy} disabled={isBusy}>
          {status === "copied"
            ? t({
                id: "officeAddin.emailRenderer.copied",
                message: "Copied!",
              })
            : t({
                id: "officeAddin.emailRenderer.copy",
                message: "Copy",
              })}
        </Button>
      </div>
      {showReadReplyActions && (
        <OutlookReplyFiles
          messageId={artifact?.messageId}
          className="mt-1 break-words text-xs text-theme-fg-secondary"
        />
      )}
      {ownProposal && (
        <OutlookProposalStatus
          state={ownProposal}
          kind="reply"
          openedHere={EMAIL_CLIENT_ACTIONS.some((action) =>
            outlookFormOpened(artifact?.messageId, action),
          )}
        />
      )}
      {isSelectionChanged && !isReadMode && (
        <p className="mt-1 text-xs text-theme-fg-secondary">
          {t({
            id: "officeAddin.emailRenderer.selectionChanged",
            message:
              "The selection changed after your request. Select the original passage again to replace it, or copy the text.",
          })}
        </p>
      )}
      {draftChanged && draftTarget && (
        <p role="status" className="mt-1 text-xs text-theme-fg-secondary">
          {t({
            id: "officeAddin.emailRenderer.draftChanged",
            message:
              "Your draft changed after this suggestion. Send your request again to include your edits.",
          })}
        </p>
      )}
      {status === "error" && (
        <p role="alert" className="mt-1 text-xs text-theme-error-fg">
          {errorKind === "tooLarge"
            ? t({
                id: "officeAddin.emailRenderer.replyTooLarge",
                message:
                  "Draft is too large to prefill a reply. Use Copy and paste it into a reply instead.",
              })
            : errorKind === "staleItem"
              ? t({
                  id: "officeAddin.emailRenderer.replyStaleItem",
                  message:
                    "This draft was written for a different email. Open that email again, or use Copy.",
                })
              : errorKind === "reply"
                ? t({
                    id: "officeAddin.emailRenderer.replyFailed",
                    message:
                      "Failed to open the reply form. Make sure the received email is still open, or use Copy.",
                  })
                : errorKind === "subject"
                  ? t({
                      id: "officeAddin.emailRenderer.subjectReplaceFailed",
                      message:
                        "Couldn't replace the selected text in the subject. Use Copy and edit the subject yourself.",
                    })
                  : errorKind === "draftPreservation"
                    ? t({
                        id: "officeAddin.emailRenderer.draftPreservation",
                        message:
                          "Replacing the whole draft could remove pictures or earlier messages. Select only the passage you want to rewrite.",
                      })
                    : errorKind === "replaceDraft"
                      ? t({
                          id: "officeAddin.emailRenderer.replaceDraftFailed",
                          message:
                            "Couldn't replace the draft. Make sure it is still open and try again.",
                        })
                      : errorKind === "replyWithoutFiles"
                        ? t({
                            id: "officeAddin.outlook.proposal.replyOpenedWithoutFiles",
                            message:
                              "Reply opened in Outlook without the files. Attach them there.",
                          })
                        : t({
                            id: "officeAddin.emailRenderer.insertFailed",
                            message: "Failed to insert into compose body.",
                          })}
        </p>
      )}
    </div>
  );
}
