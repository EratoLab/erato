import { t } from "@lingui/core/macro";
import { useQueryClient } from "@tanstack/react-query";
import * as reactQuery from "@tanstack/react-query";
import clsx from "clsx";
import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";

import { AssistantForm } from "@/components/ui/Assistant/AssistantForm";
import { TransferOwnershipDialog } from "@/components/ui/Assistant/TransferOwnershipDialog";
import { ASSISTANT_SAVE_TOAST_KEY } from "@/components/ui/Assistant/assistantSaveToast";
import { Card } from "@/components/ui/Container/Card";
import { PageHeader } from "@/components/ui/Container/PageHeader";
import { Button } from "@/components/ui/Controls/Button";
import { Alert } from "@/components/ui/Feedback/Alert";
import { SpinnerIcon } from "@/components/ui/Feedback/SpinnerIcon";
import { SharingDialog, SharingErrorBoundary } from "@/components/ui/Sharing";
import { toast } from "@/components/ui/Toast";
import { usePageErrorToast } from "@/components/ui/Toast/usePageErrorToast";
import { CheckCircleIcon, ShareIcon } from "@/components/ui/icons";
import { usePageAlignment } from "@/hooks/ui";
import {
  useAssistantHubConfig,
  useAvailableModels,
  useGetAssistant,
  useUpdateAssistant,
  listAssistantsQuery,
  getAssistantQuery,
} from "@/lib/generated/v1betaApi/v1betaApiComponents";
import { useAssistantsFeature } from "@/providers/FeatureConfigProvider";

import type { AssistantFormData } from "@/components/ui/Assistant/AssistantForm";
import type {
  AssistantFile,
  FileUploadItem,
} from "@/lib/generated/v1betaApi/v1betaApiSchemas";

const getPreviewUrl = (
  file: Pick<AssistantFile, "preview_url">,
): string | undefined =>
  typeof file.preview_url === "string" ? file.preview_url : undefined;

const toFileUploadItems = (files: AssistantFile[]): FileUploadItem[] =>
  files.flatMap((file) => {
    const downloadUrl = file.download_url;
    const previewUrl = getPreviewUrl(file);

    return downloadUrl || previewUrl
      ? [
          {
            id: file.id,
            filename: file.filename,
            external_id_ews_id: file.external_id_ews_id,
            // Preserve preview-only assistant files so existing previews keep
            // working even when downloads are unavailable to the current user.
            download_url: downloadUrl ?? "",
            ...(previewUrl ? { preview_url: previewUrl } : {}),
            file_capability: file.file_capability,
            is_sharepoint_file: file.is_sharepoint_file,
          } as FileUploadItem,
        ]
      : [];
  });

export default function AssistantEditPage() {
  const showError = usePageErrorToast();
  const navigate = useNavigate();
  const { enabled, usageViewEnabled } = useAssistantsFeature();
  const queryClient = useQueryClient();
  const { id } = useParams<{ id: string }>();
  const { containerClasses, horizontalPadding } =
    usePageAlignment("assistants");
  const [transferOpen, setTransferOpen] = useState(false);
  const [isSharingDialogOpen, setIsSharingDialogOpen] = useState(false);

  // Fetch assistant data
  const {
    data: assistant,
    isLoading: isLoadingAssistant,
    error: loadError,
  } = useGetAssistant(
    id ? { pathParams: { assistantId: id } } : reactQuery.skipToken,
  );

  // Fetch available models
  const { data: modelsData } = useAvailableModels({});
  const availableModels = modelsData ?? [];
  const { data: hubConfig } = useAssistantHubConfig({});

  // Update assistant mutation
  const { mutateAsync: updateAssistant, isPending } = useUpdateAssistant();

  useEffect(() => {
    document.title = `${t({ id: "assistant.edit.title", message: "Edit Assistant" })} - ${t({ id: "branding.page_title_suffix" })}`;
  }, []);

  // Handle form submission
  const handleSubmit = async (formData: AssistantFormData) => {
    if (!id) return;

    toast.dismissKey(ASSISTANT_SAVE_TOAST_KEY);
    try {
      // Build the request body with proper typing
      // Note: Generated types are incomplete, so we use type assertion
      const requestBody = {
        name: formData.name,
        prompt: formData.prompt,
        welcome_message: formData.welcomeMessage,
        starter_prompts: formData.starterPrompts,
        ...(formData.description && { description: formData.description }),
        ...((formData.defaultModel?.chat_provider_id ?? null) !==
          (assistant?.default_chat_provider ?? null) && {
          default_chat_provider:
            formData.defaultModel?.chat_provider_id ?? null,
        }),
        facet_ids: formData.facetIds,
        enforce_facet_settings: formData.enforceFacetSettings,
        // Always include file_ids to allow clearing files when empty
        file_ids: formData.files.map((f) => f.id),
        // Always sent: an empty list clears the restriction back to
        // "all servers" (omitting the field would leave it unchanged)
        mcp_server_ids: formData.mcpServerIds,
      } as unknown as Parameters<typeof updateAssistant>[0]["body"];

      const savedAssistant = await updateAssistant({
        pathParams: { assistantId: id },
        body: requestBody,
      });

      // Leaving aborts a refetch of this page's assistant and restores the
      // pre-save copy, so it is seeded; the list key prefixes it, hence "none".
      queryClient.setQueryData(
        getAssistantQuery({ pathParams: { assistantId: id } }).queryKey,
        savedAssistant,
      );
      void queryClient.invalidateQueries({
        queryKey: listAssistantsQuery({}).queryKey,
        refetchType: "none",
      });

      toast.success({
        dedupeKey: ASSISTANT_SAVE_TOAST_KEY,
        title: t({
          id: "assistant.edit.success",
          message: "Assistant updated successfully!",
        }),
      });
      navigate("/assistants/created");
    } catch (error) {
      console.error("Failed to update assistant:", error);
      showError({
        dedupeKey: ASSISTANT_SAVE_TOAST_KEY,
        title: t({
          id: "assistant.edit.error",
          message: "Failed to update assistant. Please try again.",
        }),
      });
    }
  };

  const handleCancel = () => {
    toast.dismissKey(ASSISTANT_SAVE_TOAST_KEY);
    navigate("/assistants/created");
  };

  // Loading state
  if (isLoadingAssistant) {
    return (
      <div className="flex h-full flex-col bg-theme-bg-secondary">
        <PageHeader
          density="compact"
          title={t({ id: "assistant.edit.title", message: "Edit Assistant" })}
        />
        <div className="flex flex-1 items-center justify-center">
          <div className="text-center">
            <SpinnerIcon
              size="xl"
              label={t({
                id: "assistant.loading",
                message: "Loading assistant...",
              })}
            />
          </div>
        </div>
      </div>
    );
  }

  // Error loading assistant
  if (loadError || !assistant) {
    return (
      <div className="flex h-full flex-col bg-theme-bg-secondary">
        <PageHeader
          density="compact"
          title={t({ id: "assistant.edit.title", message: "Edit Assistant" })}
        />
        <div className="flex-1 overflow-auto">
          <div className="mx-auto max-w-4xl p-6">
            <Alert type="error">
              {t({
                id: "assistant.error.load",
                message: "Failed to load assistant. Please try again.",
              })}
            </Alert>
          </div>
        </div>
      </div>
    );
  }

  // Check if user has permission to edit
  if (!assistant.can_edit) {
    return (
      <div className="flex h-full flex-col bg-theme-bg-secondary">
        <PageHeader
          density="compact"
          title={t({ id: "assistant.edit.title", message: "Edit Assistant" })}
        />
        <div className="flex-1 overflow-auto">
          <div className="mx-auto max-w-4xl p-6">
            <Alert type="error">
              {t({
                id: "assistant.edit.permissionDenied",
                message:
                  "You don't have permission to edit this assistant. Only the owner can modify assistant settings.",
              })}
            </Alert>
            <div className="mt-4">
              <Button variant="secondary" onClick={handleCancel}>
                {t({
                  id: "assistant.action.backToAssistants",
                  message: "Back to Assistants",
                })}
              </Button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // Find the selected model from available models
  const defaultChatProvider = assistant.default_chat_provider;
  const selectedModel =
    defaultChatProvider != null
      ? (availableModels.find(
          (m: { chat_provider_id: string }) =>
            m.chat_provider_id === defaultChatProvider,
        ) ?? null)
      : null;

  // Prepare initial form data
  const initialData: Partial<AssistantFormData> = {
    name: assistant.name,
    description: assistant.description ?? "",
    welcomeMessage: assistant.welcome_message ?? "",
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- Tolerate cached assistant responses from before welcome content was introduced.
    starterPrompts: assistant.starter_prompts ?? [],
    prompt: assistant.prompt,
    defaultModel: selectedModel,
    facetIds: assistant.facet_ids ?? [],
    enforceFacetSettings: assistant.enforce_facet_settings,
    files: toFileUploadItems(assistant.files),
    mcpServerIds: assistant.mcp_server_ids ?? [],
  };

  return (
    <div className="flex h-full flex-col bg-theme-bg-secondary">
      {/* Page Header */}
      <PageHeader
        density="compact"
        title={t({ id: "assistant.edit.title", message: "Edit Assistant" })}
        subtitle={t({
          id: "assistant.edit.subtitle",
          message: "Update your assistant's configuration and settings",
        })}
      />

      {/* Content */}
      <div className={clsx("flex-1 overflow-auto", horizontalPadding)}>
        <div className={clsx("py-6", containerClasses)}>
          <div className="mb-4 flex justify-end gap-2">
            {enabled && usageViewEnabled && (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => navigate(`/assistants/${id}/usage`)}
              >
                {t({
                  id: "assistant.usage.title",
                  message: "Assistants usage view",
                })}
              </Button>
            )}
            {assistant.can_transfer_ownership && hubConfig?.enabled && (
              <Button
                variant="secondary"
                size="sm"
                icon={<CheckCircleIcon className="size-4" />}
                onClick={() => navigate(`/assistant-hub/submit/${id}`)}
              >
                {t({
                  id: "assistantHub.action.submit",
                  message: "Submit to Hub",
                })}
              </Button>
            )}
            {assistant.can_transfer_ownership && (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setTransferOpen(true)}
              >
                {t({
                  id: "assistant.transfer.action",
                  message: "Transfer ownership",
                })}
              </Button>
            )}
            {assistant.can_share && (
              <Button
                variant="secondary"
                size="sm"
                icon={<ShareIcon className="size-4" />}
                onClick={() => setIsSharingDialogOpen(true)}
              >
                {t({ id: "sharing.button.share", message: "Share" })}
              </Button>
            )}
          </div>

          <Card variant="surface" size="xl">
            <AssistantForm
              mode="edit"
              assistantId={id}
              hasInitialSharepointFiles={assistant.files.some(
                (file) => file.is_sharepoint_file,
              )}
              initialData={initialData}
              availableModels={availableModels}
              isSubmitting={isPending}
              onSubmit={handleSubmit}
              onCancel={handleCancel}
            />
          </Card>
        </div>
      </div>

      {/* Sharing dialog */}
      {transferOpen && (
        <TransferOwnershipDialog
          assistant={assistant}
          onClose={() => setTransferOpen(false)}
          onTransferred={() => navigate("/assistants")}
        />
      )}
      {id && assistant.can_share && (
        <SharingErrorBoundary onReset={() => setIsSharingDialogOpen(false)}>
          <SharingDialog
            isOpen={isSharingDialogOpen}
            onClose={() => setIsSharingDialogOpen(false)}
            resourceType="assistant"
            resourceId={id}
            resourceName={assistant.name}
            hasSharepointFiles={assistant.files.some(
              (file) => file.is_sharepoint_file,
            )}
          />
        </SharingErrorBoundary>
      )}
    </div>
  );
}
