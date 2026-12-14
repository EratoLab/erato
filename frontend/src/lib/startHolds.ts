import { useEffect } from "react";

import { isStartOver, isStartReportExpected } from "@/lib/startPhase";
import { createValueStore } from "@/utils/chat/valueStore";

/**
 * What a host app's start cover waits for besides the frame: each part of the
 * first screen holds the report while an essential it needs is missing
 * (`useStartHold`); other data does not. Holds count only while a covering
 * host waits for the report; in a browser or the Office add-in they are never
 * taken.
 */

let holds = createValueStore<ReadonlyMap<object, string>>(new Map());

/** Holds the report until the returned function is called. */
export function holdStart(name: string): () => void {
  const token = {};
  holds.set(new Map(holds.get()).set(token, name));
  return () => {
    if (!holds.get().has(token)) return;
    const next = new Map(holds.get());
    next.delete(token);
    holds.set(next);
  };
}

/** What holds the report now, by name; empty once nothing does. */
export function startHolds(): string[] {
  return [...holds.get().values()];
}

/** Called whenever a hold is taken or let go. */
export function onStartHoldsChange(listener: () => void): () => void {
  return holds.subscribe(listener);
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
  holds = createValueStore<ReadonlyMap<object, string>>(new Map());
}
