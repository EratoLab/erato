import clsx from "clsx";
import { useRef } from "react";

import { useIsNarrowScreen } from "@/hooks/ui";
import { useColumnRoom } from "@/lib/shell/panel/columnRoom";
import { useNativeColumn } from "@/lib/shell/panel/nativeColumn";

import { ERATO_GEOMETRY_CLASS } from "../styles/geometryClassNames";

// WebKit before 15.5 has no `inert`; there aria-hidden at least keeps
// VoiceOver out of the page.
const SUPPORTS_INERT =
  typeof HTMLElement !== "undefined" && "inert" in HTMLElement.prototype;

/** Whether the sidebar is open on a narrow screen, where it pushes the page aside. */
export function useSidebarPushesPage(sidebarCollapsed: boolean): boolean {
  return useIsNarrowScreen() && !sidebarCollapsed;
}

/**
 * Props for the page rendered beside `ChatHistorySidebar`; pass `ref` to the
 * sidebar's `pageRef` as well, so a drag can move the page. From the sm
 * breakpoint up the page makes room for the sidebar with a margin; below it
 * the open sidebar pushes the page aside, and the page is out of reach for
 * Tab and screen readers until it comes back. Beside the app's column on a
 * wide page (`useNativeColumn`) the margin is the column's width instead,
 * and the app is told the room the page makes for it as it moves.
 */
export function useSidebarPage(
  sidebarCollapsed: boolean,
  collapsedMode: "hidden" | "slim",
) {
  const ref = useRef<HTMLDivElement>(null);
  const pushable = useIsNarrowScreen();
  const pushed = pushable && !sidebarCollapsed;
  const column = useNativeColumn().drawn;
  useColumnRoom(ref, column);
  return {
    ref,
    className: clsx(
      ERATO_GEOMETRY_CLASS.sidebarPageGeometry,
      // Only the side margin: the app's chat moves its top margin into the
      // status bar when its first message arrives, which must not slide.
      "transition-[margin-left,transform] duration-300 ease-in-out motion-reduce:transition-none",
      column &&
        "sm:ml-[max(0px,calc(var(--app-column-left,0px)-var(--safe-area-left)))]",
      !column &&
        !sidebarCollapsed &&
        "sm:ml-[var(--sidebar-width-override,var(--theme-layout-sidebar-width))]",
      !column &&
        sidebarCollapsed &&
        collapsedMode === "slim" &&
        "sm:ml-[var(--theme-layout-sidebar-slim-width)]",
    ),
    "data-sidebar-pushable": pushable ? "" : undefined,
    "data-sidebar-pushed": pushed ? "" : undefined,
    inert: pushed || undefined,
    "aria-hidden": pushed && !SUPPORTS_INERT ? true : undefined,
  };
}
