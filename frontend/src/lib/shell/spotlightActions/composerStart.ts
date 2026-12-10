import { create } from "zustand";

import type { SpotlightStart } from "./describeSpotlightActions";

/**
 * How long a start waits for the new chat's composer to be ready. A cold
 * start loads the page and its models first; a start much later than that
 * would surprise the person in whatever chat they opened meanwhile.
 */
const START_WAITS_MS = 30_000;

interface ComposerStartState {
  /** A start chosen in the phone's search, for the next new chat's composer. */
  pending: { start: SpotlightStart; at: number } | null;
}

export const useComposerStartStore = create<ComposerStartState>(() => ({
  pending: null,
}));

/** Asks the new chat's composer to start `start` once it is ready. */
export function requestComposerStart(start: SpotlightStart, now = Date.now()) {
  useComposerStartStore.setState({ pending: { start, at: now } });
}

/** The waiting start, once, or null when none waits or it waited too long. */
export function takeComposerStart(now = Date.now()): SpotlightStart | null {
  const { pending } = useComposerStartStore.getState();
  if (!pending) return null;
  useComposerStartStore.setState({ pending: null });
  return now - pending.at <= START_WAITS_MS ? pending.start : null;
}
