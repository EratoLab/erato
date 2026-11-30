import { useStandingBox } from "@/lib/shell/piece/useStandingBox";

import type { ShellComposerSlot } from "@/lib/shell/contract/composerBar";
import type { StandingBox } from "@/lib/shell/piece/useStandingBox";
import type { RefObject } from "react";

/** The app places the bar by the box's sides and bottom edge only. */
const samePlace = (a: StandingBox, b: StandingBox) =>
  a.x === b.x && a.width === b.width && a.y + a.height === b.y + b.height;

/**
 * Where the page's own composer is, for the host app's bar to take its place:
 * the box of `element`, in whole CSS pixels of the viewport, while `wanted`;
 * undefined until it has stood still once. The same object while the bar's
 * place holds.
 */
export function useComposerSlot(
  wanted: boolean,
  element: RefObject<HTMLElement | null>,
): ShellComposerSlot | undefined {
  return useStandingBox(wanted, element, samePlace);
}
