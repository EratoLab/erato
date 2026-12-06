import { t } from "@lingui/core/macro";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";

import { useClientToolFileApprovalStore } from "@/hooks/chat/store/clientToolFileApprovalStore";
import {
  fetchUpdateProfilePreferences,
  profileQuery,
} from "@/lib/generated/v1betaApi/v1betaApiComponents";

import { ActionConfirmationCard } from "./ActionConfirmationCard";
import { TaskChatLink } from "./TaskChatLink";
import { Card } from "../Container/Card";
import { Alert } from "../Feedback/Alert";
import {
  FilePreviewContent,
  previewWidthClass,
  resolvePreviewKind,
} from "../FilePreview/FilePreviewContent";
import { OutlookSourceAction } from "../FilePreview/OutlookSourceAction";
import { AttachmentTile } from "../FileUpload/AttachmentTile";
import { ModalBase } from "../Modal/ModalBase";

import type { ClientToolFileApprovalRequest } from "@/hooks/chat/store/clientToolFileApprovalStore";
import type { ClientToolFileApproval } from "@/lib/generated/v1betaApi/v1betaApiSchemas";

/** The same inline consent component as MCP, attached to the originating
 * message: for a delegated task's call, the message whose turn started it. */
export function ClientToolFileApprovals({
  messageId,
  taskBriefsByChatId,
}: {
  messageId: string;
  /** The brief of each task this message started, by the task's chat. */
  taskBriefsByChatId?: ReadonlyMap<string, string | undefined>;
}) {
  const requests = useClientToolFileApprovalStore((state) => state.requests);
  const blocked = useClientToolFileApprovalStore(
    (state) => state.blockedAfterReview,
  );
  return (
    <>
      {blocked
        .filter((notice) => notice.messageId === messageId)
        .map((notice) => (
          <BlockedAfterReviewNotice
            key={notice.toolCallId}
            fileNames={notice.fileNames}
          />
        ))}
      {requests
        .filter(
          (request) =>
            (request.context.hostGrant?.ownerMessageId ??
              request.context.messageId) === messageId,
        )
        .map((request) => (
          <ClientToolFileApprovalCard
            key={request.id}
            request={request}
            taskBrief={
              request.context.hostGrant
                ? taskBriefsByChatId?.get(
                    request.context.hostGrant.requestingChatId,
                  )
                : undefined
            }
          />
        ))}
    </>
  );
}

/** A deployment default of never allow reads the same as a saved one. Names
 * the setting with the label the file setting shows: the same catalog entry as
 * mcpToolDecisionLabel("never"), without importing the settings control, which
 * would put it on the component-kit surface. */
function BlockedAfterReviewNotice({ fileNames }: { fileNames: string[] }) {
  const names = fileNames.join(", ");
  const neverAllow = t({
    id: "preferences.dialog.mcpServers.approvals.never.label",
    message: "Never allow",
  });
  return (
    <Alert
      type="warning"
      role="status"
      geometryVariant="message"
      data-testid="client-tool-file-blocked-after-review"
    >
      {t({
        id: "chat.fileApproval.blockedAfterReview",
        message: `Shared in the Erato desktop app but not uploaded: ${names}. File uploads from this device are set to “${neverAllow}”.`,
      })}
    </Alert>
  );
}

function ClientToolFileApprovalCard({
  request,
  taskBrief,
}: {
  request: ClientToolFileApprovalRequest;
  taskBrief?: string;
}) {
  const task = request.context.hostGrant?.requestingChatId;
  const brief =
    taskBrief ??
    t({
      id: "delegatedTaskApproval.unnamedTask",
      message: "A task this response started",
    });
  const selected = request.selected;
  const toggleFile = (file: File) => {
    useClientToolFileApprovalStore.setState((state) => ({
      requests: state.requests.map((item) => {
        if (item.id !== request.id) return item;
        const next = new Set(item.selected);
        if (next.has(file)) next.delete(file);
        else next.add(file);
        return { ...item, selected: next };
      }),
    }));
  };
  const queryClient = useQueryClient();
  const [saving, setSaving] = useState(false);
  /** Saves the same setting as the Settings row, then answers with it every
   * card still waiting, in any chat. A failed save answers only this card. */
  const decideStanding = async (
    decision: Exclude<ClientToolFileApproval, "ask">,
  ) => {
    const answer = (waiting: ClientToolFileApprovalRequest) =>
      waiting.finish(
        decision === "always_allow" ? waiting.selected : new Set(),
      );
    setSaving(true);
    let saved = true;
    try {
      await fetchUpdateProfilePreferences({
        body: { client_tool_file_approval: decision },
      });
      void queryClient.invalidateQueries({
        queryKey: profileQuery({}).queryKey,
      });
    } catch {
      saved = false;
    }
    setSaving(false);
    for (const waiting of useClientToolFileApprovalStore.getState().requests)
      if (saved || waiting.id === request.id) answer(waiting);
  };
  const [preview, setPreview] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string>();
  useEffect(() => {
    if (!preview) {
      setPreviewUrl(undefined);
      return;
    }
    const url = URL.createObjectURL(preview);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [preview]);
  return (
    <ActionConfirmationCard
      title={t({
        id: "chat.fileApproval.title",
        message: "Allow these files to be uploaded?",
      })}
      description={
        <>
          {task !== undefined && (
            <p
              className="text-sm text-theme-fg-secondary"
              data-testid="client-tool-file-approval-task"
            >
              {t({
                id: "chat.fileApproval.requestedByTask",
                message: `Requested by a task: ${brief}`,
              })}{" "}
              <TaskChatLink
                childChatId={task}
                testId="client-tool-file-approval-open-task"
              >
                {t({
                  id: "chat.fileApproval.openTask",
                  message: "Open the task",
                })}
              </TaskChatLink>
            </p>
          )}
          <p className="text-sm text-theme-fg-secondary">
            {t({
              id: "chat.fileApproval.description",
              message:
                "Selected files will be uploaded to Erato and their contents shared with the AI provider. Preview files before deciding.",
            })}
          </p>
          <div className="flex flex-col gap-2">
            {request.files.map((file, index) => (
              <Card
                key={index}
                variant="selectable"
                control="checkbox"
                tone="muted"
                nested
                selected={selected.has(file)}
                bodyClassName="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-center"
              >
                <AttachmentTile
                  file={file}
                  variant="bare"
                  className="min-w-0 flex-1"
                  onActivate={() => setPreview(file)}
                  selection={{
                    selected: selected.has(file),
                    onToggle: () => toggleFile(file),
                  }}
                />
                {request.outlookProvenance?.has(file) && (
                  <div className="shrink-0">
                    <OutlookSourceAction
                      provenance={request.outlookProvenance.get(file)}
                    />
                  </div>
                )}
              </Card>
            ))}
          </div>
          {preview && previewUrl && (
            <ModalBase
              isOpen
              onClose={() => setPreview(null)}
              title={`${t`Preview:`} ${preview.name}`}
              contentClassName={previewWidthClass(
                resolvePreviewKind(preview.name, preview.type),
              )}
            >
              <FilePreviewContent
                filename={preview.name}
                mimeType={preview.type}
                url={previewUrl}
              />
              <div className="mt-4 flex justify-center">
                <OutlookSourceAction
                  key={request.files.indexOf(preview)}
                  provenance={request.outlookProvenance?.get(preview)}
                />
              </div>
            </ModalBase>
          )}
        </>
      }
      onAllowOnce={() => request.finish(selected)}
      allowOnceLabel={t({
        id: "chat.fileApproval.approve",
        message: "Upload selected files",
      })}
      onDeny={() => request.finish(new Set())}
      denyLabel={t({ id: "chat.fileApproval.reject", message: "Reject all" })}
      standingLabel={t({
        id: "chat.fileApproval.standing",
        message: "File uploads from this device:",
      })}
      // eslint-disable-next-line lingui/no-unlocalized-strings -- API enum value
      onAlwaysAllow={() => void decideStanding("always_allow")}
      // eslint-disable-next-line lingui/no-unlocalized-strings -- API enum value
      onNeverAllow={() => void decideStanding("never_allow")}
      isBusy={saving}
      scrollIntoViewOnMount
      data-testid="client-tool-file-approval"
    />
  );
}
