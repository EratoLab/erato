import { useEffect, useLayoutEffect, useRef } from "react";
import { create } from "zustand";

import type { SpotlightStart } from "./describeSpotlightActions";

/**
 * How long a start waits for the new chat's composer to be ready. A cold
 * start loads the page and its models first; a start much later than that
 * would surprise the person.
 */
const START_WAITS_MS = 30_000;

/* eslint-disable-next-line lingui/no-unlocalized-strings -- a route */
export const NEW_CHAT_PATH = "/chat/new";

interface PendingStart {
  start: SpotlightStart;
  at: number;
  /**
   * The navigation to the new chat that was opened for it. Unset until that
   * navigation is on screen; only that chat's composer may take the start.
   */
  visit?: string;
}

interface ComposerStartState {
  pending: PendingStart | null;
}

export const useComposerStartStore = create<ComposerStartState>(() => ({
  pending: null,
}));

/**
 * Asks the composer of the new chat about to be opened to start `start`.
 * Called before that chat opens, so no composer already on screen takes it.
 */
export function requestComposerStart(start: SpotlightStart, now = Date.now()) {
  useComposerStartStore.setState({ pending: { start, at: now } });
}

export function dropComposerStart() {
  useComposerStartStore.setState({ pending: null });
}

/**
 * Follows each navigation (`visit` is the location's key): the first one
 * after the request is the new chat opened for it, and the start belongs to
 * it; any later one leaves that chat, and the start goes.
 */
export function followComposerStartRoute(pathname: string, visit: string) {
  const { pending } = useComposerStartStore.getState();
  if (!pending) return;
  if (pending.visit === undefined && pathname === NEW_CHAT_PATH) {
    useComposerStartStore.setState({ pending: { ...pending, visit } });
  } else if (pending.visit !== visit) {
    dropComposerStart();
  }
}

/** The waiting start, once, or null when none waits or it waited too long. */
export function takeComposerStart(now = Date.now()): SpotlightStart | null {
  const { pending } = useComposerStartStore.getState();
  if (pending?.visit === undefined) return null;
  dropComposerStart();
  return now - pending.at <= START_WAITS_MS ? pending.start : null;
}

export interface ComposerStartInput {
  /** The composer's chat; a start goes only to a new chat's. */
  chatId: string | null | undefined;
  /** It could start each of them by hand now. */
  ready: boolean;
  /** The microphone is off, so dictation can start. */
  microphoneOff: boolean;
  startConversation: () => void;
  startDictation: () => void;
  startTranscript: () => void;
}

/**
 * Starts in a new chat's composer what the person chose in the phone's
 * search, once the composer could start it by hand.
 */
export function useComposerStart(input: ComposerStartInput): void {
  const latest = useRef(input);
  useLayoutEffect(() => {
    latest.current = input;
  });
  const waiting = useComposerStartStore(
    (state) => state.pending?.visit !== undefined,
  );
  const { chatId, ready } = input;
  useEffect(() => {
    if (!waiting || chatId || !ready) return;
    const start = takeComposerStart();
    const current = latest.current;
    if (start === "voice") current.startConversation();
    else if (start === "transcribe") current.startTranscript();
    else if (start === "dictate" && current.microphoneOff)
      current.startDictation();
  }, [waiting, chatId, ready]);
}
