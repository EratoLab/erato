import { useSyncExternalStore } from "react";

/**
 * The arrangement the native app picks for its window, which the page follows
 * in place of its width (the shell contract's `layout`): "regular", the
 * phone's layout with the chat list as a drawer, or "wide", with the chat list
 * as a column. The app sets it on the root element from before the first
 * paint and keeps it current; the CSS reads the same attribute
 * (postcss/appLayout.mjs). Null in a browser, and in an app that does not
 * set it: the page goes by its width alone.
 */
export type AppLayout = "regular" | "wide";

const ATTRIBUTE = "data-app-layout";

export function appLayout(): AppLayout | null {
  if (typeof document === "undefined") return null;
  const value = document.documentElement.getAttribute(ATTRIBUTE);
  return value === "regular" || value === "wide" ? value : null;
}

function subscribe(onChange: () => void): () => void {
  if (
    typeof document === "undefined" ||
    typeof MutationObserver === "undefined"
  ) {
    return () => {};
  }
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: [ATTRIBUTE],
  });
  return () => observer.disconnect();
}

export function useAppLayout(): AppLayout | null {
  return useSyncExternalStore(subscribe, appLayout, () => null);
}
