import { useLayoutEffect, useState } from "react";

import { useHasHoveringPointer } from "@/hooks/useResponsive";
import { topBarButtonsOffered } from "@/lib/shell/topBar/useTopBarButtons";

/** On the root while the corner spot applies; globals.css places by it. */
const CORNER_ATTRIBUTE = "data-sidebar-corner";

/**
 * The app's corner spot for the sidebar's toggle: in a host app that draws
 * the page's top buttons (`topBarButtons`), on a wide screen held in the hand
 * (the unfolded iPhone Duo). For the left app of Split View the app stands
 * the button 29 pt from the top and the left; the page stands its toggle on
 * the same spot, open, collapsed or a slim rail, so the button stays still
 * from the left half to full screen. Sets the root attribute the stylesheet
 * places by, so the two never disagree.
 */
export function useSidebarCorner({
  wide,
  toggles,
}: {
  wide: boolean;
  /** The page lets the person open and collapse it. */
  toggles: boolean;
}): boolean {
  const [offered] = useState(topBarButtonsOffered);
  const hovering = useHasHoveringPointer();
  const corner = offered && wide && !hovering && toggles;
  useLayoutEffect(() => {
    if (!corner) {
      return;
    }
    const root = document.documentElement;
    root.setAttribute(CORNER_ATTRIBUTE, "");
    return () => root.removeAttribute(CORNER_ATTRIBUTE);
  }, [corner]);
  return corner;
}
