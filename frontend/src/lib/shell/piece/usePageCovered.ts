import { useEffect, useState } from "react";

import type { RefObject } from "react";

/** What the page shows over the rest of itself: dialogs, sheets, settings pages. */
const COVERS =
  '[role="dialog"], [role="alertdialog"], [aria-modal="true"], [data-ui="modal-overlay"]';

const coveredFor = (element: Element | null): boolean => {
  if (element?.closest("[inert]")) return true;
  for (const cover of document.querySelectorAll(COVERS)) {
    if (element && cover.contains(element)) continue;
    if (cover.getClientRects().length > 0) return true;
  }
  return false;
};

/**
 * Whether the page shows something of its own over the rest (a dialog, a
 * sheet, a settings page over the chat), or `element` sits in a part made
 * inert: a native piece drawn over or beside the page would then stay in
 * front of it. Checked again as such things come and go.
 */
export function usePageCovered(
  wanted: boolean,
  element?: RefObject<Element | null>,
): boolean {
  const [covered, setCovered] = useState(false);

  useEffect(() => {
    if (!wanted) return;
    let frame = 0;
    const check = () => {
      frame = 0;
      setCovered(coveredFor(element?.current ?? null));
    };
    const schedule = () => {
      if (!frame) frame = window.requestAnimationFrame(check);
    };
    check();
    // Dialogs mount through portals on the body; `inert` and roles can change
    // anywhere below it.
    const portals = new MutationObserver(schedule);
    portals.observe(document.body, { childList: true });
    const marks = new MutationObserver(schedule);
    marks.observe(document.documentElement, {
      subtree: true,
      attributes: true,
      attributeFilter: ["inert", "role", "aria-modal", "hidden", "data-ui"],
    });
    return () => {
      window.cancelAnimationFrame(frame);
      portals.disconnect();
      marks.disconnect();
    };
  }, [wanted, element]);

  return wanted && covered;
}
