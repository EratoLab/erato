import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

/**
 * Set by the composer on a phone held in the hand: staged files, and the
 * context chips beside them, stand in one row that swipes sideways, as in the
 * iOS chat apps, instead of wrapping into bands that grow the composer. The
 * look is the phone layer in globals.css; this only changes the structure, so
 * a kit's own preview is untouched.
 */
export const StagedAttachmentRowContext = createContext(false);

export const useStagedAttachmentRow = () =>
  useContext(StagedAttachmentRowContext);

/**
 * The row's scroll state, as data attributes the stylesheet fades the cut
 * edges by. A row that grows scrolls to its end, where the newest file is.
 */
export function useStagedRowScroll<T extends HTMLElement>(count: number) {
  // State rather than a ref object: the row mounts and unmounts with its
  // files, and the observer has to follow the element it is given.
  const [row, setRow] = useState<T | null>(null);
  const [edges, setEdges] = useState({ start: false, end: false });
  const previousCount = useRef(count);

  const read = useCallback(() => {
    if (!row) {
      return;
    }
    const start = row.scrollLeft > 1;
    const end = row.scrollLeft + row.clientWidth < row.scrollWidth - 1;
    setEdges((current) =>
      current.start === start && current.end === end ? current : { start, end },
    );
  }, [row]);

  useLayoutEffect(() => {
    if (row && count > previousCount.current) {
      row.scrollLeft = row.scrollWidth;
    }
    previousCount.current = count;
    read();
  });

  useLayoutEffect(() => {
    if (!row) {
      return;
    }
    const observer = new ResizeObserver(read);
    observer.observe(row);
    return () => observer.disconnect();
  }, [row, read]);

  return {
    ref: setRow,
    onScroll: read,
    "data-fade-start": edges.start ? "true" : undefined,
    "data-fade-end": edges.end ? "true" : undefined,
  };
}
