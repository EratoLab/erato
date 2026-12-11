import { QueryClientContext } from "@tanstack/react-query";
import { useContext, useEffect, useSyncExternalStore } from "react";

import type { QueryClient } from "@tanstack/react-query";

/**
 * Some requests serve nothing the first screen shows: the "+" menu's live
 * listing of connectors (which probes every server and takes seconds), the
 * voice's settings, the sidebar's warning dot, reminders. Asked while the
 * page starts, they queue at the server with the requests the first screen
 * waits for, and so hold a host app's start cover (`startScreen`) too. They
 * wait for the start to be over instead.
 *
 * The start is over when the page told a covering host it is drawn. Without
 * such a host (a browser, the Office add-in), it is over once no query has
 * been fetching for two frames, at the latest `START_LIMIT_MS` after the
 * first one asked. A covering host's page that never reports (it leaves, or
 * shows no layout) lets them go after `COVERED_START_LIMIT_MS`.
 */

/** Without a covering host: the longest a deferred request waits. */
export const START_LIMIT_MS = 3000;
/** With a covering host whose page never reports. */
export const COVERED_START_LIMIT_MS = 8000;

let over = false;
let reportExpected = false;
let watching = false;
const listeners = new Set<() => void>();

/** A covering host will hear the page's report, which ends the start. */
export function expectStartReport(): void {
  reportExpected = true;
}

/** Whether a covering host waits for the page's report. */
export function isStartReportExpected(): boolean {
  return reportExpected;
}

/** The start is over: deferred requests may go. Once per page load. */
export function markStartOver(): void {
  if (over) return;
  over = true;
  for (const listener of [...listeners]) listener();
}

/** Whether the start is over. */
export function isStartOver(): boolean {
  return over;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * Starts watching for the end of the start, once. With a covering host the
 * report ends it (`markStartOver`); otherwise the query cache going quiet.
 */
function watchStart(queryClient: QueryClient | undefined): void {
  if (over || watching) return;
  if (reportExpected) {
    watching = true;
    setTimeout(markStartOver, COVERED_START_LIMIT_MS);
    return;
  }
  if (queryClient) watchQueries(queryClient);
}

/** Ends the start once no query has been fetching for two frames. */
function watchQueries(queryClient: QueryClient): void {
  watching = true;
  const limit = setTimeout(finish, START_LIMIT_MS);
  let frame = 0;
  const unsubscribe = queryClient.getQueryCache().subscribe(check);
  function finish() {
    clearTimeout(limit);
    window.cancelAnimationFrame(frame);
    unsubscribe();
    markStartOver();
  }
  function check() {
    if (over) {
      finish();
      return;
    }
    window.cancelAnimationFrame(frame);
    // Called again when a query's state changes.
    if (queryClient.isFetching() > 0) return;
    frame = window.requestAnimationFrame(() => {
      frame = window.requestAnimationFrame(() => {
        if (queryClient.isFetching() === 0) finish();
      });
    });
  }
  check();
}

/**
 * Whether the start is over, for a request the first screen does not need:
 * pass it as the query's gate. Turns true once and stays true.
 */
export function useStartIsOver(): boolean {
  const queryClient = useContext(QueryClientContext);
  const isOver = useSyncExternalStore(subscribe, isStartOver, isStartOver);
  // Without a covering host and without a query cache there is no start to
  // wait for.
  const nothingToWaitFor = !reportExpected && !queryClient;
  useEffect(() => {
    if (!isOver) watchStart(queryClient);
  }, [isOver, queryClient]);
  return isOver || nothingToWaitFor;
}

/** For tests: a new page load. */
export function resetStartPhase(): void {
  over = false;
  reportExpected = false;
  watching = false;
  listeners.clear();
}
