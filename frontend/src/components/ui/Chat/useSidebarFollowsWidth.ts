import { useLayoutEffect } from "react";

type Width = "narrow" | "wide";

/** The width the sidebar was last set for, across the pages that mount it. */
let setFor: Width | null = null;

/**
 * For tests: forget the width, as on a fresh start, or take it as set for
 * `width` already, as in an app that has been running at that width.
 */
export function forgetSidebarWidth(width: Width | null = null) {
  setFor = width;
}

/**
 * In a host app the window changes width as the device does (an iPhone Duo
 * unfolded, folded or put in Split View). Each time the layout turns wide,
 * at the start too, the sidebar opens beside the page, where there is room
 * for it; each time it turns narrow, at the start too, the sidebar closes,
 * as the phone's drawer starts shut (the open state is kept across starts,
 * and a wide start leaves it open). In between, it stays as the person leaves
 * it, also when another page mounts the sidebar again. Applied before the
 * page is drawn, so neither width shows the other's state first.
 *
 * Returns the state to render: already the new width's while the change is
 * on its way, so no render of the old state is committed at the new width,
 * where a control that belongs to neither would go and come back.
 */
export function useSidebarFollowsWidth({
  enabled,
  narrow,
  collapsed,
  toggle,
}: {
  enabled: boolean;
  narrow: boolean;
  collapsed: boolean;
  toggle: (() => void) | undefined;
}): boolean {
  const width: Width = narrow ? "narrow" : "wide";
  useLayoutEffect(() => {
    if (!enabled || !toggle) {
      return;
    }
    if (width === setFor) {
      return;
    }
    setFor = width;
    if (collapsed === (width === "wide")) {
      toggle();
    }
  }, [enabled, width, collapsed, toggle]);
  return enabled && toggle && width !== setFor ? width === "narrow" : collapsed;
}
