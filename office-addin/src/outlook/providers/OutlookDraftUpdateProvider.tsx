import {
  extractTextFromContent,
  useChatSession,
} from "@erato/frontend/library";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";

import { getLiveOutlookItemIdentity } from "./OutlookMailItemProvider";
import { useAvailableActionFacetArgs } from "../../core/clientActions/useAvailableActionFacets";
import {
  isAppointmentCompose,
  isMessageRead,
  resolveSupportedMailboxItem,
} from "../sessionPolicy/outlookAnchor";
import { withOutlookItemIdentity } from "../utils/outlookActionFacet";
import {
  readComposeRecipients,
  serializeComposeRecipients,
} from "../utils/outlookComposeRecipients";
import { readComposeDraftSnapshot } from "../utils/outlookDraftReplacement";

import type { AddinChatController } from "../../core/AddinChatCore";
import type { OutlookHostArtifact } from "../utils/outlookClientActions";
import type { ReactNode } from "react";

export interface OutlookDraftUpdate {
  canUpdateDraft: (messageId: string) => boolean;
  updateDraft: (
    messageId: string,
    expectedItemIdentity: string,
  ) => Promise<void>;
}

const OutlookDraftUpdateContext = createContext<OutlookDraftUpdate | null>(
  null,
);

export const useOutlookDraftUpdate = (): OutlookDraftUpdate | null =>
  useContext(OutlookDraftUpdateContext);

/** Refresh the request's draft without touching the user's chat composer. */
export function OutlookDraftUpdateProvider({
  controller,
  messages,
  children,
}: {
  controller: AddinChatController;
  messages: AddinChatController["messages"];
  children: ReactNode;
}) {
  const chat = useChatSession();
  const availableFacetArgs = useAvailableActionFacetArgs();
  const current = useRef({
    controller,
    messages,
    chat,
    availableFacetArgs,
  });
  current.current = {
    controller,
    messages,
    chat,
    availableFacetArgs,
  };
  const mounted = useRef(true);
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const chatId = controller.currentChatId;

  const available = useCallback(
    (messageId: string) => {
      const state = current.current;
      const owner = state.controller;
      const message = state.messages[messageId];
      const artifact: OutlookHostArtifact | undefined = message?.hostArtifact;
      const previous = message?.previous_message_id
        ? state.messages[message.previous_message_id]
        : undefined;
      return (
        mounted.current &&
        !!chatId &&
        owner.currentChatId === chatId &&
        state.chat.currentChatId === chatId &&
        owner.controlsContext.canEdit === true &&
        !owner.composerLocked &&
        !owner.isPendingResponse &&
        !owner.isMessagingLoading &&
        !owner.editingMessageId &&
        owner.messageOrder.at(-1) === messageId &&
        message?.role === "assistant" &&
        previous?.role === "user" &&
        previous.action_facet_id === "outlook_review_draft" &&
        !!artifact?.draftTarget &&
        !!artifact.itemIdentity &&
        artifact.itemIdentity === getLiveOutlookItemIdentity() &&
        state.availableFacetArgs.has("outlook_review_draft")
      );
    },
    [chatId],
  );

  const canUpdateDraft = useCallback(
    (messageId: string) => !busy && !pending.current && available(messageId),
    [available, busy],
  );

  const updateDraft = useCallback(
    async (messageId: string, expectedItemIdentity: string) => {
      if (pending.current || !available(messageId))
        throw new Error("Draft update is no longer available");
      const initial = current.current;
      const message = initial.messages[messageId];
      const artifact = message.hostArtifact as OutlookHostArtifact;
      const previous = initial.messages[message.previous_message_id!];
      const rawItem = Office.context.mailbox.item;
      const item = resolveSupportedMailboxItem(rawItem);
      const assertCurrent = () => {
        if (
          !available(messageId) ||
          artifact.itemIdentity !== expectedItemIdentity ||
          getLiveOutlookItemIdentity() !== expectedItemIdentity ||
          Office.context.mailbox.item !== rawItem ||
          current.current.messages[messageId]?.previous_message_id !==
            previous.id
        )
          throw new Error("The draft or chat changed before the update");
      };
      assertCurrent();
      if (!item || isMessageRead(item) || isAppointmentCompose(item))
        throw new Error("Draft update requires a message compose item");
      pending.current = true;
      setBusy(true);
      try {
        const snapshot = await readComposeDraftSnapshot(expectedItemIdentity);
        assertCurrent();
        const recipients = initial.availableFacetArgs
          .get("outlook_review_draft")
          ?.has("recipients")
          ? serializeComposeRecipients(await readComposeRecipients(item))
          : undefined;
        assertCurrent();
        const actionFacet = withOutlookItemIdentity(
          {
            id: "outlook_review_draft",
            args: {
              full_body: snapshot.bodyText,
              body_format: "text",
              ...(recipients !== undefined ? { recipients } : {}),
            },
          },
          expectedItemIdentity,
          current.current.availableFacetArgs,
        );
        // Editing creates a user row with the fresh facet. Regeneration alone keeps
        // the old user row, from which Outlook stamps its replacement snapshot.
        current.current.controller.hostCallbacksRef.current.beforeSend?.(
          expectedItemIdentity,
        );
        await current.current.chat.editMessage(
          previous.id,
          extractTextFromContent(previous.content),
          previous.input_files_ids ?? [],
          current.current.controller.activeSelectedFacetIds,
          actionFacet,
        );
      } finally {
        pending.current = false;
        if (mounted.current) setBusy(false);
      }
    },
    [available],
  );

  return (
    <OutlookDraftUpdateContext.Provider value={{ canUpdateDraft, updateDraft }}>
      {children}
    </OutlookDraftUpdateContext.Provider>
  );
}
