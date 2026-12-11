import { t } from "@lingui/core/macro";
import * as reactQuery from "@tanstack/react-query";
import { useEffect, useMemo } from "react";
import { useParams } from "react-router-dom";

import { Chat } from "@/components/ui/Chat/Chat";
import { ChatEmptyState } from "@/components/ui/Chat/ChatEmptyState";
import { runChatAction } from "@/components/ui/Chat/chatActionFeedback";
import { Alert } from "@/components/ui/Feedback/Alert";
import { SpinnerIcon } from "@/components/ui/Feedback/SpinnerIcon";
import { seedGenerationStatusFromListing } from "@/hooks/chat/store/generationStatusStore";
import { useChatHeader } from "@/hooks/chat/useChatHeader";
import {
  useAvailableModels,
  useGetAssistant,
  useGetChatAssistant,
  useRecentChats,
} from "@/lib/generated/v1betaApi/v1betaApiComponents";
import { useStartHold } from "@/lib/startHolds";
import { useChatSession } from "@/providers/ChatProvider";
import {
  useAssistantsFeature,
  usePinnedChatsFeature,
} from "@/providers/FeatureConfigProvider";
import { extractTextFromContent } from "@/utils/adapters/contentPartAdapter";
import {
  isDelegatedRun,
  mapRecentChatToSession,
} from "@/utils/chat/recentChatSession";
import { createLogger } from "@/utils/debugLogger";
import { transformEmailFencesForCopy } from "@/utils/emailClipboard";

import type {
  AssistantFile,
  FileUploadItem,
} from "@/lib/generated/v1betaApi/v1betaApiSchemas";
import type { ChatSession } from "@/types/chat";
import type { MessageAction } from "@/types/message-controls";

const logger = createLogger("UI", "AssistantChatSpacePage");

/**
 * The window this page narrows to one assistant client-side; `recent_chats`
 * cannot filter by assistant, so an assistant whose chats fall outside it
 * shows fewer rows.
 */
const ASSISTANT_CHATS_PAGE_SIZE = 50;

const byMostRecent = (a: ChatSession, b: ChatSession) =>
  new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();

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
            // Preserve preview-only assistant files so erato-file:// links can
            // still resolve inside chat, while hiding the download action when
            // no dedicated download URL is available.
            download_url: downloadUrl ?? "",
            ...(previewUrl ? { preview_url: previewUrl } : {}),
            file_capability: file.file_capability,
            is_sharepoint_file: file.is_sharepoint_file,
          } as FileUploadItem,
        ]
      : [];
  });

export default function AssistantChatSpacePage() {
  const { assistantId, chatId } = useParams<{
    assistantId: string;
    chatId?: string;
  }>();
  const startAssistant = useGetAssistant(
    assistantId && !chatId
      ? { pathParams: { assistantId } }
      : reactQuery.skipToken,
    {
      retry: (count, error) => error?.status !== 404 && count < 2,
      refetchOnMount: "always",
    },
  );
  const chatAssistant = useGetChatAssistant(
    chatId ? { pathParams: { chatId } } : reactQuery.skipToken,
  );
  const {
    data: assistant,
    isLoading: isLoadingAssistant,
    error: assistantError,
  } = chatId ? chatAssistant : startAssistant;

  // Fetch available models to find the assistant's default model
  const { data: availableModels = [] } = useAvailableModels({});

  const { delegationEnabled } = useAssistantsFeature();

  // Own list request rather than the sidebar's: this space also shows the
  // delegated runs every listing hides, and the sidebar's own filters must not
  // reach in here.
  const { data: recentChats, isLoading: isLoadingChats } = useRecentChats(
    assistantId
      ? {
          queryParams: {
            limit: ASSISTANT_CHATS_PAGE_SIZE,
            type: "assistant",
            include_delegated: true,
          },
        }
      : reactQuery.skipToken,
  );

  // Get chat context
  const { currentChatId, mountKey, pinChat, pinnedChats, getTranscript } =
    useChatSession();
  const { enabled: pinnedChatsEnabled, maxItems: pinnedChatsLimit } =
    usePinnedChatsFeature();

  // Use chatId from URL if available, otherwise use currentChatId from context
  const effectiveChatId = chatId ?? currentChatId;

  useEffect(() => {
    if (assistant) {
      document.title = `${assistant.name} - ${t({ id: "branding.page_title_suffix" })}`;
    } else {
      document.title = `${t({ id: "branding.assistant_name", message: "Assistant" })} - ${t({ id: "branding.page_title_suffix" })}`;
    }
  }, [assistant]);

  // Find the assistant's default model from available models
  const assistantDefaultModel = useMemo(() => {
    if (!assistant?.default_chat_provider || availableModels.length === 0) {
      return null;
    }
    return (
      availableModels.find(
        (model) => model.chat_provider_id === assistant.default_chat_provider,
      ) ?? null
    );
  }, [assistant?.default_chat_provider, availableModels]);

  const chatsOfAssistant = useMemo(
    () =>
      recentChats?.chats.filter((chat) => chat.assistant_id === assistantId) ??
      [],
    [recentChats?.chats, assistantId],
  );

  const [assistantChats, delegatedRuns] = useMemo(() => {
    const own: ChatSession[] = [];
    const delegated: ChatSession[] = [];
    for (const chat of chatsOfAssistant) {
      (isDelegatedRun(chat) ? delegated : own).push(
        mapRecentChatToSession(chat),
      );
    }
    return [own.sort(byMostRecent), delegated.sort(byMostRecent)];
  }, [chatsOfAssistant]);

  // Delegated runs are hidden from every listing, so nothing else seeds their
  // running or parked markers into the status store.
  useEffect(() => {
    seedGenerationStatusFromListing(chatsOfAssistant.filter(isDelegatedRun));
  }, [chatsOfAssistant]);

  // Handle message actions
  const handleMessageAction = async (action: MessageAction) => {
    logger.log("Handling message action in AssistantChatSpacePage:", action);

    if (action.type === "copy") {
      const messageToCopy = getTranscript().messages[action.messageId];
      const textContent = transformEmailFencesForCopy(
        extractTextFromContent(messageToCopy.content),
      );
      if (textContent) {
        try {
          await navigator.clipboard.writeText(textContent);
          if (typeof navigator.vibrate === "function") {
            navigator.vibrate(50);
          }
          return true;
        } catch (error) {
          console.error("Failed to copy to clipboard:", error);
          return false;
        }
      }
    }

    return false;
  };

  logger.log(
    `AssistantChatSpacePage render. assistantId: ${assistantId ?? "null"}, chatId from URL: ${chatId ?? "null"}, currentChatId: ${currentChatId ?? "null"}, effectiveChatId: ${effectiveChatId ?? "null"}`,
  );

  // This is the route a delegated run opens on: the trace's "open run" link
  // and the assistant space's delegated-runs segment both land here.
  const { header: chatHeader, composerLocked } = useChatHeader(effectiveChatId);

  // A start link asks again on every visit (an assistant archived since must
  // not open). A cached assistant shows meanwhile, and goes if the answer
  // says it is gone; a cached failure waits for the new answer.
  const loadingAssistant =
    isLoadingAssistant ||
    (!chatId &&
      startAssistant.isFetching &&
      !startAssistant.isFetchedAfterMount &&
      (startAssistant.isError || startAssistant.data === undefined));
  // A covering app's start shows the assistant, not this spinner.
  useStartHold("assistant", loadingAssistant);

  // Loading state
  if (loadingAssistant) {
    return (
      <div className="flex size-full flex-col">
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

  // Error state. An assistant already shown stays when asking again fails
  // for a reason other than its being gone (a dropped connection, a server
  // error): the person may be typing or in a first turn in it.
  if (!assistant || assistantError?.status === 404) {
    return (
      <div className="flex size-full flex-col">
        <div className="flex flex-1 items-center justify-center p-6">
          <Alert type="error">
            {assistantError?.status === 404
              ? t({
                  id: "assistant.unavailable",
                  message: "Assistant unavailable",
                })
              : t({
                  id: "assistant.error.load",
                  message: "Failed to load assistant. Please try again.",
                })}
          </Alert>
        </div>
      </div>
    );
  }

  const emptyStateFor = (part: "upper" | "lower") => (
    <ChatEmptyState
      variant="assistant"
      part={part}
      assistant={assistant}
      pastChats={assistantChats}
      delegatedRuns={delegatedRuns}
      delegationEnabled={delegationEnabled}
      isLoadingChats={isLoadingChats}
      onChatPin={
        pinnedChatsEnabled
          ? (chatId, isPinned) => {
              void runChatAction(isPinned ? "pin" : "unpin", chatId, () =>
                pinChat(chatId, isPinned),
              );
            }
          : undefined
      }
      pinnedChatsCount={pinnedChats.length}
      pinnedChatsLimit={pinnedChatsLimit}
    />
  );

  // Render chat interface with assistant welcome screen
  return (
    <div className="flex size-full flex-col">
      <Chat
        key={mountKey}
        controlsContext={{
          currentUserId: "user1",
          dialogOwnerId: "user1",
          isSharedDialog: false,
        }}
        className="h-full"
        showAvatars={true}
        showTimestamps={true}
        layout="default"
        topContent={chatHeader}
        composerDisabled={composerLocked}
        emptyStateComponent={emptyStateFor("upper")}
        emptyStateBelowComponent={emptyStateFor("lower")}
        onMessageAction={handleMessageAction}
        // Only pass assistantId when creating a NEW chat (no chatId in URL)
        // For existing chats, the assistant context is already stored in the chat
        assistantId={chatId ? undefined : assistantId}
        initialModelOverride={assistantDefaultModel}
        assistantFiles={toFileUploadItems(assistant.files)}
        assistantConfiguredFacetIds={assistant.facet_ids ?? []}
        assistantFacetSettingsEnforced={assistant.enforce_facet_settings}
      />
    </div>
  );
}
