import { chatMessagesQuery, useMessagingStore } from "@erato/frontend/library";
import { hashKey, useQueryClient } from "@tanstack/react-query";
import {
  createElement,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import { documentChatKey } from "./documentChatMap";

import type { DocumentChatMap } from "./documentChatMap";
import type {
  AddinSessionController,
  AddinSessionControllerProps,
} from "../AddinChatProviderCore";
import type { ComponentType } from "react";

export interface DocumentSessionOptions {
  chats: DocumentChatMap;
  /** The document's URL at pane load, or anything without one for an unsaved document. */
  identity: () => string | null;
  /** The URL the document has now, which a save or Save As changes. */
  readLiveUrl: () => Promise<string | null>;
  /** The single current-chat key older builds shared across every document. */
  legacyCurrentChatKey?: string;
  /** Told the shown chat after every change, before effects run. */
  onShownChat?: (chatId: string | null) => void;
}

interface DocumentOpening {
  documentKey: string | null;
  chatId: string | null;
}

/** The history GET answers 404 for a chat that is gone or no longer accessible. */
function isChatNotFound(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "status" in error &&
    error.status === 404
  );
}

function removeStoredKey(key: string | undefined): void {
  if (key === undefined) return;
  try {
    localStorage.removeItem(key);
  } catch {
    // Storage may be blocked; the stale key is then unreadable anyway.
  }
}

/**
 * One chat per document: a pane resumes the chat last used with the file it
 * opens, so a copy, a file at another path or an unsaved document starts a
 * new chat. The open chat lives in pane state, so two panes never move each
 * other's chat.
 */
export function createDocumentSessionController(
  options: DocumentSessionOptions,
): ComponentType<AddinSessionControllerProps> {
  const { chats, identity, readLiveUrl, legacyCurrentChatKey, onShownChat } =
    options;

  async function openDocument(): Promise<DocumentOpening> {
    const documentKey = await documentChatKey(identity());
    const chatId = documentKey ? chats.read(documentKey) : null;
    if (documentKey && chatId) chats.record(documentKey, chatId);
    return { documentKey, chatId };
  }

  async function liveDocumentKey(): Promise<string | null> {
    const url = await readLiveUrl();
    return url === null ? null : documentChatKey(url);
  }

  function DocumentSessionController({
    children,
    opening,
  }: AddinSessionControllerProps & { opening: DocumentOpening }) {
    const { documentKey } = opening;
    const queryClient = useQueryClient();
    const [currentChatId, setCurrentChatId] = useState(opening.chatId);
    const [newChatCounter, setNewChatCounter] = useState(0);
    const currentChatIdRef = useRef(opening.chatId);
    const clearNewlyCreatedChatIdRef = useRef<() => void>(() => {});

    // An unsaved document gets its URL on first save, and after Save As the pane edits the new
    // file, so chats are recorded under the URL the host reports now, not the one at pane load.
    const currentKeyRef = useRef(documentKey);
    const rememberChat = useCallback(() => {
      void liveDocumentKey().then((liveKey) => {
        if (liveKey !== null) currentKeyRef.current = liveKey;
        const key = currentKeyRef.current;
        const latest = currentChatIdRef.current;
        if (key !== null && latest !== null) chats.record(key, latest);
      });
    }, []);

    const beginNewChat = useCallback(() => {
      currentChatIdRef.current = null;
      setNewChatCounter((value) => value + 1);
      setCurrentChatId(null);
    }, []);
    const selectChat = useCallback(
      (chatId: string) => {
        currentChatIdRef.current = chatId;
        setCurrentChatId(chatId);
        rememberChat();
      },
      [rememberChat],
    );

    useLayoutEffect(() => {
      onShownChat?.(currentChatId);
    }, [currentChatId]);

    useLayoutEffect(() => {
      const onFocus = () => {
        if (currentChatIdRef.current !== null) rememberChat();
      };
      globalThis.addEventListener("focus", onFocus);
      return () => globalThis.removeEventListener("focus", onFocus);
    }, [rememberChat]);

    useEffect(() => {
      if (currentChatId === null) return;
      const { queryKey } = chatMessagesQuery({
        pathParams: { chatId: currentChatId },
      });
      const queryHash = hashKey(queryKey);
      let handled = false;
      const check = () => {
        const state = queryClient.getQueryState(queryKey);
        if (handled || state?.status !== "error") return;
        if (!isChatNotFound(state.error)) return;
        handled = true;
        for (const key of new Set([documentKey, currentKeyRef.current])) {
          if (key !== null) chats.forget(key, currentChatId);
        }
        beginNewChat();
        const messaging = useMessagingStore.getState();
        messaging.abortActiveSSE();
        messaging.clearUserMessages();
        messaging.resetStreaming();
        clearNewlyCreatedChatIdRef.current();
      };
      check();
      // Only "updated": observer events fire synchronously inside other components' renders.
      return queryClient.getQueryCache().subscribe((event) => {
        if (event.type === "updated" && event.query.queryHash === queryHash) {
          check();
        }
      });
    }, [beginNewChat, currentChatId, documentKey, queryClient]);

    const controller: AddinSessionController = {
      currentChatId,
      effectiveChatId: currentChatId,
      newChatCounter,
      beginNewChat,
      selectChat,
      adoptNewChatId: selectChat,
      clearNewlyCreatedChatIdRef,
    };
    return children(controller);
  }

  return function DocumentSessionOpener(props: AddinSessionControllerProps) {
    const [opening, setOpening] = useState<DocumentOpening | null>(null);

    useEffect(() => {
      removeStoredKey(legacyCurrentChatKey);
      let cancelled = false;
      void openDocument().then((next) => {
        if (!cancelled) setOpening(next);
      });
      return () => {
        cancelled = true;
      };
    }, []);

    // Rendering before the lookup settles would flash a new chat, then swap.
    if (opening === null) return null;
    return createElement(DocumentSessionController, { ...props, opening });
  };
}
