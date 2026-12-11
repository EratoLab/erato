import {
  VIEWPORT_PADDING_FALLBACK_PX,
  resolvePopoverLengths,
} from "@/components/ui/Controls/PopoverPanel";

/** Edges in viewport px, each already moved in by the padding. */
export interface PopoverViewport {
  padding: number;
  top: number;
  right: number;
  bottom: number;
  left: number;
  /** The layout viewport's height, for panels anchored by `bottom`. */
  layoutHeight: number;
  /** The `extra` lengths, resolved in the same layout pass. */
  extra: number[];
}

/**
 * The part of the window a popover may use. Where the page runs under the
 * status bar, the home bar or a landscape notch, a panel kept only off the
 * window edge ends up behind them; an on-screen keyboard covers the bottom of
 * the window without making it shorter, and only the visual viewport shows
 * where the visible part begins and ends.
 */
export function resolvePopoverViewport(
  paddingValue: string,
  referenceElement: HTMLElement | null | undefined,
  extra: ReadonlyArray<{ value: string; fallback: number }> = [],
): PopoverViewport {
  const [padding, safeTop, safeRight, safeBottom, safeLeft, ...resolved] =
    resolvePopoverLengths(
      [
        { value: paddingValue, fallback: VIEWPORT_PADDING_FALLBACK_PX },
        { value: "var(--safe-area-top)", fallback: 0 },
        { value: "var(--safe-area-right)", fallback: 0 },
        { value: "var(--safe-area-bottom)", fallback: 0 },
        { value: "var(--safe-area-left)", fallback: 0 },
        ...extra,
      ],
      referenceElement,
    );
  const layoutHeight = window.innerHeight;
  const visualViewport = window.visualViewport;
  // A phone browser can also slide the page up under the keyboard.
  const visibleTop = Math.max(0, visualViewport?.offsetTop ?? 0);
  const visibleBottom = visualViewport
    ? Math.min(layoutHeight, visualViewport.offsetTop + visualViewport.height)
    : layoutHeight;
  return {
    padding,
    top: visibleTop + safeTop + padding,
    right: window.innerWidth - safeRight - padding,
    bottom: visibleBottom - safeBottom - padding,
    left: safeLeft + padding,
    layoutHeight,
    extra: resolved,
  };
}

/** Listeners to a change of the safe area, and what watches it for them. */
const safeAreaListeners = new Set<() => void>();
let safeAreaWatch: { observer: ResizeObserver; probes: HTMLElement[] } | null =
  null;

/**
 * The safe area can change without the window changing size: an app moving
 * from one side of a split screen to the other trades an inset on one side
 * for the same inset on the other, and the page moves with nothing around it
 * changing size. Two hidden boxes sized by the insets (left and top, right
 * and bottom) change size when one does.
 */
function observeSafeArea(onChange: () => void): () => void {
  if (typeof ResizeObserver === "undefined") {
    return () => {};
  }
  // Its own entry, so one callback given twice is not taken away twice.
  const listener = () => onChange();
  safeAreaListeners.add(listener);
  if (!safeAreaWatch) {
    const probes = [
      ["left", "top"],
      ["right", "bottom"],
    ].map(([across, down]) => {
      const probe = document.createElement("div");
      probe.setAttribute("aria-hidden", "true");
      probe.dataset.safeAreaProbe = across;
      Object.assign(probe.style, {
        position: "fixed",
        left: "0",
        top: "0",
        visibility: "hidden",
        pointerEvents: "none",
        width: `calc(1px + var(--safe-area-${across}, 0px))`,
        height: `calc(1px + var(--safe-area-${down}, 0px))`,
      });
      document.body.appendChild(probe);
      return probe;
    });
    const observer = new ResizeObserver(() => {
      safeAreaListeners.forEach((listener) => listener());
    });
    probes.forEach((probe) => observer.observe(probe));
    safeAreaWatch = { observer, probes };
  }
  return () => {
    safeAreaListeners.delete(listener);
    if (safeAreaListeners.size === 0 && safeAreaWatch) {
      safeAreaWatch.observer.disconnect();
      safeAreaWatch.probes.forEach((probe) => probe.remove());
      safeAreaWatch = null;
    }
  };
}

/**
 * Calls `onChange` on what moves a popover's usable area: a resize, a scroll,
 * the on-screen keyboard coming or going, and the safe area changing.
 */
export function observePopoverViewport(onChange: () => void): () => void {
  const visualViewport = window.visualViewport;
  window.addEventListener("resize", onChange);
  window.addEventListener("scroll", onChange, true);
  visualViewport?.addEventListener("resize", onChange);
  visualViewport?.addEventListener("scroll", onChange);
  const stopSafeArea = observeSafeArea(onChange);
  return () => {
    window.removeEventListener("resize", onChange);
    window.removeEventListener("scroll", onChange, true);
    visualViewport?.removeEventListener("resize", onChange);
    visualViewport?.removeEventListener("scroll", onChange);
    stopSafeArea();
  };
}
