 
import { paintedOver, themeColor } from "@/lib/shell/colors";

import type { Divider } from "@/lib/shell/contract/chatListPanel.v1.generated";

/** The widest line the contract takes. */
const WIDEST_LINE = 8;

/**
 * The page's own sidebar: what its theme shows there, its stylesheet
 * included (a theme may set a variable on the sidebar alone), is read off it.
 */
const sidebar = (): HTMLElement | null =>
  document.querySelector<HTMLElement>('[data-ui="sidebar"]');

/**
 * The sidebar's background as the page paints it: a see-through one over the
 * app's own background. Undefined without the sidebar or a colour to read.
 */
export function sidebarBackground(): string | undefined {
  const element = sidebar();
  if (!element) return undefined;
  const base =
    themeColor("--theme-shell-app") ??
    themeColor("--theme-bg-primary") ??
    "#ffffff";
  return paintedOver([base, window.getComputedStyle(element).backgroundColor]);
}

/**
 * The line the sidebar draws at its right edge, as it shows over
 * `background`. Undefined where the theme draws none: no border there, none
 * wide, or one that shows as the background itself (a transparent colour).
 */
export function sidebarEdge(background: string): Divider | undefined {
  const element = sidebar();
  if (!element) return undefined;
  const style = window.getComputedStyle(element);
  if (
    style.borderRightStyle === "none" ||
    style.borderRightStyle === "hidden"
  ) {
    return undefined;
  }
  const width = Number.parseFloat(style.borderRightWidth);
  if (!(width > 0)) return undefined;
  const color = paintedOver([background, style.borderRightColor]);
  if (!color || color === background) return undefined;
  return { color, width: Math.min(width, WIDEST_LINE) };
}
