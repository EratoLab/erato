import { t } from "@lingui/core/macro";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useDebounce } from "use-debounce";

import { Button } from "@/components/ui/Controls/Button";
import { ModalBase } from "@/components/ui/Modal/ModalBase";
import {
  useListTransferRecipients,
  useTransferAssistantOwnership,
} from "@/lib/generated/v1betaApi/v1betaApiComponents";
import { useAssistantsFeature } from "@/providers/FeatureConfigProvider";

import type { TransferRecipient } from "@/lib/generated/v1betaApi/v1betaApiSchemas";

export function TransferOwnershipDialog({
  assistant,
  onClose,
  onTransferred,
}: {
  assistant: { id: string; name: string };
  onClose: () => void;
  onTransferred?: () => void;
}) {
  const [query, setQuery] = useState("");
  const [search] = useDebounce(query.trim(), 250);
  const [recipient, setRecipient] = useState<TransferRecipient>();
  const pathParams = { assistantId: assistant.id };
  const users = useListTransferRecipients({
    pathParams,
    queryParams: { query: search },
  });
  const transfer = useTransferAssistantOwnership();
  const client = useQueryClient();
  const { enableEditSharing } = useAssistantsFeature();
  const transferLabel = t({
    id: "assistant.transfer.action",
    message: "Transfer ownership",
  });
  const recipientName = recipient?.name;
  const assistantName = assistant.name;
  const role = enableEditSharing
    ? t({ id: "assistant.transfer.editor", message: "editor" })
    : t({ id: "assistant.transfer.viewer", message: "viewer" });
  function confirm() {
    if (!recipient || transfer.isPending) return;
    transfer.mutate(
      { pathParams, body: { recipient_user_id: recipient.id } },
      {
        onSuccess: () => {
          onClose();
          onTransferred?.();
          for (const key of ["assistants", "share-grants", "assistant-hub"]) {
            void client.invalidateQueries({ queryKey: ["api", "v1beta", key] });
          }
        },
      },
    );
  }
  return (
    <ModalBase
      isOpen
      onClose={() => {
        if (!transfer.isPending) onClose();
      }}
      title={
        recipient
          ? t({
              id: "assistant.transfer.confirmTitle",
              message: "Give up ownership of this assistant?",
            })
          : transferLabel
      }
    >
      {recipient ? (
        <p>
          {t({
            id: "assistant.transfer.confirmMessage",
            message: `If you continue, ${recipientName} will become the owner of ${assistantName}. You will no longer own this assistant. You will have ${role} access.`,
          })}
        </p>
      ) : (
        <div className="space-y-3">
          <label className="block">
            {t({
              id: "assistant.transfer.search",
              message: "Search for the new owner",
            })}
            <input
              type="search"
              className="block w-full rounded border border-theme-border bg-theme-bg-primary p-2"
              value={query}
              maxLength={100}
              onChange={(event) => setQuery(event.target.value)}
            />
          </label>
          {users.isError ? (
            <p role="alert">
              {t({
                id: "assistant.transfer.lookupError",
                message: "Could not load users.",
              })}
            </p>
          ) : users.isLoading || query.trim() !== search ? (
            <p>{t({ id: "sharing.loading", message: "Loading..." })}</p>
          ) : !users.data?.length ? (
            <p>
              {t({
                id: "assistant.transfer.empty",
                message: "No matching users.",
              })}
            </p>
          ) : (
            <ul className="max-h-60 overflow-y-auto">
              {users.data.map((user) => (
                <li key={user.id}>
                  <Button variant="ghost" onClick={() => setRecipient(user)}>
                    {user.name}
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {transfer.isError && (
        <p role="alert">
          {t({
            id: "assistant.transfer.error",
            message: "Could not transfer ownership.",
          })}
        </p>
      )}
      <div className="mt-4 flex justify-end gap-2">
        <Button
          variant="secondary"
          disabled={transfer.isPending}
          onClick={onClose}
        >
          {t({ id: "common.cancel", message: "Cancel" })}
        </Button>
        {recipient && (
          <Button
            variant="danger"
            disabled={transfer.isPending}
            onClick={confirm}
          >
            {transferLabel}
          </Button>
        )}
      </div>
    </ModalBase>
  );
}
