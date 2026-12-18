import { Button, Card } from "@erato/frontend/library";
import { t } from "@lingui/core/macro";
import { useState } from "react";

import { useWordWrite } from "../providers/WordWriteProvider";
import {
  revertWordTemplate,
  wordTemplateBackup,
} from "../utils/wordApplyTemplate";

import type { ApprovalItemCardProps } from "@erato/frontend/library";

type RevertState =
  | "idle"
  | "confirm"
  | "running"
  | "reverted"
  | "stale"
  | "failed";

/**
 * The template step's card: the server's own card for the decision, and once the template is
 * applied, Revert from the template's own backup, which later writes don't replace. Revert runs
 * only while the document is exactly as the template left it.
 */
export function WordTemplateApprovalCard(props: ApprovalItemCardProps) {
  const { item, status, renderDefault } = props;
  const { operationInProgress } = useWordWrite();
  const [state, setState] = useState<RevertState>("idle");
  const submissionCallId = item.follows?.proposal_call_id ?? "";
  const backup = wordTemplateBackup(submissionCallId);
  if (status === "pending" || (!backup && state === "idle"))
    return <>{renderDefault()}</>;
  const revert = async () => {
    setState("running");
    const outcome = await revertWordTemplate(submissionCallId);
    setState(
      outcome === "reverted"
        ? "reverted"
        : outcome === "stale"
          ? "stale"
          : "failed",
    );
  };
  return (
    <div className="space-y-2" data-testid="word-template-card">
      {renderDefault()}
      {state === "idle" && (
        <div className="word-review__actions">
          <Button
            type="button"
            variant="secondary"
            disabled={operationInProgress}
            onClick={() => setState("confirm")}
            data-testid="word-template-revert"
          >
            {t({
              id: "officeAddin.word.template.revert",
              message: "Revert template",
            })}
          </Button>
        </div>
      )}
      {state === "confirm" && (
        <Card variant="surface" tone="warning" size="sm" nested role="group">
          <strong>
            {t({
              id: "officeAddin.word.template.revertWarning",
              message:
                "Bring back the document as it was before the template? Text, theme, headers and page setup come back; the template's styles stay in the Styles gallery. Right after applying, Undo in Word (twice) is the cleaner way back. Revert works only while nothing was written after the template.",
            })}
          </strong>
          <div className="word-review__actions">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setState("idle")}
            >
              {t({ id: "officeAddin.word.template.keep", message: "Keep" })}
            </Button>
            <Button
              type="button"
              variant="danger"
              disabled={operationInProgress}
              onClick={() => void revert()}
            >
              {t({
                id: "officeAddin.word.template.revertConfirm",
                message: "Revert",
              })}
            </Button>
          </div>
        </Card>
      )}
      {state === "running" && (
        <p className="word-review__hint" role="status">
          {t({
            id: "officeAddin.word.template.reverting",
            message: "Reverting…",
          })}
        </p>
      )}
      {state === "reverted" && (
        <p className="word-review__hint" role="status">
          {t({
            id: "officeAddin.word.template.reverted",
            message:
              "The text, theme, headers and page setup are back. The template's styles stay in the Styles gallery.",
          })}
        </p>
      )}
      {state === "stale" && (
        <p className="word-review__hint" role="status">
          {t({
            id: "officeAddin.word.template.revertStale",
            message:
              "The document changed after the template was applied. Revert the later changes first, or use Undo in Word.",
          })}
        </p>
      )}
      {state === "failed" && (
        <p className="word-review__hint" role="status">
          {t({
            id: "officeAddin.word.template.revertFailed",
            message: "Word did not take the revert. Use Undo in Word instead.",
          })}
        </p>
      )}
    </div>
  );
}
