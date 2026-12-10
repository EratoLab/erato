import clsx from "clsx";
import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import type { ReactNode, RefObject } from "react";

/** Matches the `duration-300` transition class below, for callers that need
 * to defer work (e.g. unmounting children) until the collapse has landed. */
export const COLLAPSE_DURATION_MS = 300;

export interface CollapseProps {
  /** When true, the children are rendered at full height. */
  isOpen: boolean;
  /** Optional class on the inner overflow-clipping wrapper. */
  className?: string;
  /**
   * Open and close at once while the content is taller than the viewport.
   * Mid-animation the grid row is a fraction of the box it sits in, so a tall
   * body shows a blank band of up to a quarter of its height.
   */
  instantWhenTall?: boolean;
  children: ReactNode;
}

const HasOpenedContext = createContext(true);

/**
 * Renders its children only once the enclosing `Collapse` has been opened, and
 * keeps them after. For content too large to keep in the page while folded.
 */
export const DeferUntilOpened = ({ children }: { children: ReactNode }) =>
  useContext(HasOpenedContext) ? children : null;

const isTallerThanViewport = (element: HTMLElement): boolean =>
  element.offsetHeight > window.innerHeight;

const useTallerThanViewport = (
  ref: RefObject<HTMLDivElement | null>,
  enabled: boolean,
  hasOpened: boolean,
): { isTall: boolean; awaitsMeasure: boolean } => {
  const [isTall, setIsTall] = useState(false);
  const [isMeasured, setIsMeasured] = useState(hasOpened);
  // Content mounted by the first open is measured before its row opens, in a
  // commit before paint: a browser that keeps a started transition running
  // (Firefox) would otherwise animate a tall body and show the blank band.
  const awaitsMeasure = enabled && hasOpened && !isMeasured;

  useLayoutEffect(() => {
    const element = ref.current;
    if (awaitsMeasure && element) {
      setIsTall(isTallerThanViewport(element));
      setIsMeasured(true);
    }
  }, [ref, awaitsMeasure]);

  useEffect(() => {
    const element = ref.current;
    if (!enabled || !element || typeof ResizeObserver === "undefined") {
      return;
    }
    const observer = new ResizeObserver(() => {
      setIsTall(isTallerThanViewport(element));
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref, enabled]);

  return { isTall, awaitsMeasure };
};

/**
 * Pure-CSS expand/collapse based on `grid-template-rows: 0fr ↔ 1fr` and an
 * `overflow-hidden` clipper child. The grid row track size resolves against
 * `1fr` of the children's intrinsic height — so there's no JS measurement and
 * the animation always lands at the exact height the content wants.
 */
export const Collapse = ({
  isOpen,
  className,
  instantWhenTall = false,
  children,
}: CollapseProps) => {
  const contentRef = useRef<HTMLDivElement>(null);
  const [hasOpened, setHasOpened] = useState(isOpen);
  if (isOpen && !hasOpened) {
    setHasOpened(true);
  }
  const { isTall, awaitsMeasure } = useTallerThanViewport(
    contentRef,
    instantWhenTall,
    hasOpened,
  );

  return (
    <div
      className={clsx(
        "grid",
        !isTall &&
          "transition-[grid-template-rows] duration-300 ease-out motion-reduce:transition-none",
      )}
      style={{ gridTemplateRows: isOpen && !awaitsMeasure ? "1fr" : "0fr" }}
    >
      <div className={clsx("min-w-0 overflow-hidden", className)}>
        <HasOpenedContext.Provider value={hasOpened}>
          {instantWhenTall ? <div ref={contentRef}>{children}</div> : children}
        </HasOpenedContext.Provider>
      </div>
    </div>
  );
};
