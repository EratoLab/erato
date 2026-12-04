import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

/**
 * Set by a composer that asks for it, on a phone held in the hand, around
 * its own preview only: staged files, and the context chips beside them, stand in one
 * row that swipes sideways, as in the iOS chat apps, instead of wrapping into
 * bands that grow the composer. The look is the phone layer in globals.css.
 */
export const StagedAttachmentRowContext = createContext(false);

export const useStagedAttachmentRow = () =>
  useContext(StagedAttachmentRowContext);

/**
 * The row's scroll state, as data attributes the stylesheet fades the cut
 * edges by. A row that gains an item scrolls to its end, where the newest
 * file is. `count` is every item in the row.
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
  }, [row, count, read]);

  // The tiles too, as they come and go: one that settles to its size after
  // an upload or a picture's load changes what is cut off without resizing
  // the row.
  useLayoutEffect(() => {
    if (!row) {
      return;
    }
    const resizes = new ResizeObserver(read);
    resizes.observe(row);
    for (const child of Array.from(row.children)) {
      resizes.observe(child);
    }
    const arrivals = new MutationObserver((records) => {
      for (const record of records) {
        for (const node of Array.from(record.addedNodes)) {
          if (node instanceof Element) {
            resizes.observe(node);
          }
        }
        for (const node of Array.from(record.removedNodes)) {
          if (node instanceof Element) {
            resizes.unobserve(node);
          }
        }
      }
    });
    arrivals.observe(row, { childList: true });
    return () => {
      arrivals.disconnect();
      resizes.disconnect();
    };
  }, [row, read]);

  return {
    ref: setRow,
    onScroll: read,
    "data-fade-start": edges.start ? "true" : undefined,
    "data-fade-end": edges.end ? "true" : undefined,
  };
}
