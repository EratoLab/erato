import { useEffect } from "react";

import { isStartOver, isStartReportExpected } from "@/lib/startPhase";

/**
 * What a host app's start cover (`startScreen`) waits for besides the frame:
 * the first screen's essentials. Each part of the page that needs one holds
 * the report while it is missing: the composer while the app's bar has not
 * answered, the chat list panel likewise, the top bar's buttons until the
 * app draws them, the profile, the models and the tools a send uses, the
 * assistant of an assistant's page, a reopened chat's messages and details,
 * and where the shell keeps pages, the organization's start choice. Other
 * data on its way does not hold it.
 *
 * Holds count only while a covering host waits for the report; in a browser
 * or the Office add-in they are never taken.
 */

const holds = new Map<object, string>();
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of [...listeners]) listener();
}

/** Holds the report until the returned function is called. */
export function holdStart(name: string): () => void {
  const token = {};
  holds.set(token, name);
  notify();
  return () => {
    if (holds.delete(token)) notify();
  };
}

/** What holds the report now, by name; empty once nothing does. */
export function startHolds(): string[] {
  return [...holds.values()];
}

/** Called whenever a hold is taken or let go. */
export function onStartHoldsChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * Holds a covering host's report while `holding` and the component is
 * mounted. An essential that failed to load holds nothing: its error is
 * the screen.
 */
export function useStartHold(name: string, holding: boolean): void {
  useEffect(() => {
    if (!holding || !isStartReportExpected() || isStartOver()) return;
    return holdStart(name);
  }, [name, holding]);
}

/** For tests: a new page load. */
export function resetStartHolds(): void {
  holds.clear();
  listeners.clear();
}
