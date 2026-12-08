import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import {
  observePopoverViewport,
  resolvePopoverViewport,
} from "@/lib/popoverViewport";

import { PopoverPanel } from "./PopoverPanel";

import type React from "react";
import type { RefObject } from "react";

// A row with a flyout, and an option inside one: the two levels a menu with
// sub-menus navigates, which the arrow keys must never mix.
// eslint-disable-next-line lingui/no-unlocalized-strings -- CSS selector, not user-facing
export const DROPDOWN_ROW_SELECTOR = "[data-dropdown-row]:not(:disabled)";
// eslint-disable-next-line lingui/no-unlocalized-strings -- CSS selector, not user-facing
export const DROPDOWN_OPTION_SELECTOR = "[data-dropdown-option]:not(:disabled)";

const SUBMENU_HOVER_DELAY_MS = 150;
// The flyout overlaps the parent panel so the pointer never crosses a gap on
// its way in (a gap would fire the row's pointerleave and close the flyout).
const SUBMENU_OVERLAP_PX = 4;

interface FlyoutBounds {
  minTop: number;
  maxTop: number;
  maxHeight: number;
}

/**
 * The open flyout of a menu with sub-menus: which row it belongs to, the
 * hover intent that opens and closes it, the keys that move between the two
 * levels, and where it sits. The flyout is drawn inside the menu's own panel,
 * absolutely positioned beside its row: a nested popover would count as
 * "outside" for the panel's dismiss handler and close it.
 */
export function useDropdownSubmenu({
  panelRef,
  menuOpen,
}: {
  panelRef: RefObject<HTMLDivElement | null>;
  /** The menu is open; closing it closes the flyout too. */
  menuOpen: boolean;
}) {
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [anchorTop, setAnchorTop] = useState(0);
  const [side, setSide] = useState<"right" | "left">("right");
  // Panel-relative, so the flyout stays inside the screen's usable area.
  const [bounds, setBounds] = useState<FlyoutBounds | null>(null);
  // The flyout shifts up by its own top padding so its first option aligns
  // with the anchor row; measured (before paint) because that padding is the
  // themable dropdown chrome token, not a constant.
  const [padTop, setPadTop] = useState(0);

  const flyoutRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const rowRefs = useRef<Record<string, HTMLElement | null>>({});
  const openTimerRef = useRef<ReturnType<typeof setTimeout>>(undefined);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout>>(undefined);
  const focusOptionsOnOpenRef = useRef(false);
  // A click on the row of a hover-opened flyout must keep it open (the usual
  // "hover, read, then click" gesture), not toggle it away.
  const openedByHoverRef = useRef(false);
  // Read by key handlers outside React's event order (see `isOpen`).
  const openKeyRef = useRef<string | null>(null);
  openKeyRef.current = openKey;

  const clearTimers = useCallback(() => {
    clearTimeout(openTimerRef.current);
    clearTimeout(closeTimerRef.current);
  }, []);

  const open = useCallback(
    (key: string, { focusOptions = false } = {}) => {
      clearTimers();
      openedByHoverRef.current = false;
      focusOptionsOnOpenRef.current = focusOptions;
      setAnchorTop(rowRefs.current[key]?.offsetTop ?? 0);
      setOpenKey(key);
    },
    [clearTimers],
  );

  const close = useCallback(() => {
    clearTimers();
    openedByHoverRef.current = false;
    setOpenKey(null);
  }, [clearTimers]);

  useEffect(() => {
    if (!menuOpen) close();
  }, [menuOpen, close]);
  useEffect(() => clearTimers, [clearTimers]);

  const scheduleClose = useCallback(() => {
    clearTimeout(closeTimerRef.current);
    closeTimerRef.current = setTimeout(
      () => setOpenKey(null),
      SUBMENU_HOVER_DELAY_MS,
    );
  }, []);

  const cancelClose = useCallback(() => {
    clearTimeout(closeTimerRef.current);
  }, []);

  /** Pointer on a row that has a flyout: open it after the hover delay. */
  const hoverRow = useCallback(
    (key: string) => {
      clearTimers();
      openTimerRef.current = setTimeout(() => {
        open(key);
        openedByHoverRef.current = true;
      }, SUBMENU_HOVER_DELAY_MS);
    },
    [clearTimers, open],
  );

  // Leaving a flyout row (or entering a row without one) retires any pending
  // open and closes the flyout after the grace delay — long enough to travel
  // into the flyout itself, whose pointerenter cancels the close.
  const hoverAway = useCallback(() => {
    clearTimeout(openTimerRef.current);
    scheduleClose();
  }, [scheduleClose]);

  const clickRow = useCallback(
    (key: string) => {
      if (openKeyRef.current !== key) {
        open(key);
      } else if (openedByHoverRef.current) {
        // First click after a hover-open just confirms it; the next one
        // toggles closed.
        openedByHoverRef.current = false;
      } else {
        close();
      }
    },
    [close, open],
  );

  const rowRef = useCallback(
    (key: string) => (element: HTMLElement | null) => {
      rowRefs.current[key] = element;
    },
    [],
  );

  // Flip the flyout to the left when it would overrun the usable area's
  // right edge, and keep it between that area's top and bottom.
  const place = useCallback(() => {
    const panel = panelRef.current;
    const flyout = flyoutRef.current;
    if (!panel || !flyout) {
      return;
    }

    const viewport = resolvePopoverViewport(
      "var(--theme-layout-dropdown-viewport-margin)",
      panel,
    );
    const panelRect = panel.getBoundingClientRect();
    setPadTop(
      Number.parseFloat(window.getComputedStyle(flyout).paddingTop) || 0,
    );
    const width = flyout.offsetWidth;
    const overflowsRight =
      panelRect.right - SUBMENU_OVERLAP_PX + width > viewport.right;
    const fitsLeft =
      panelRect.left + SUBMENU_OVERLAP_PX - width >= viewport.left;
    setSide(overflowsRight && fitsLeft ? "left" : "right");

    // Its whole height, also while a shorter area caps and scrolls it.
    const scroller = scrollRef.current;
    const fullHeight =
      flyout.offsetHeight +
      (scroller ? scroller.scrollHeight - scroller.clientHeight : 0);
    setBounds({
      minTop: viewport.top - panelRect.top,
      maxTop: viewport.bottom - panelRect.top - fullHeight,
      maxHeight: Math.max(0, viewport.bottom - viewport.top),
    });
  }, [panelRef]);

  // Before paint, and again when the keyboard or a rotation moves the edges;
  // a keyboard open focuses the selected option.
  useLayoutEffect(() => {
    if (!openKey) {
      return;
    }
    place();

    if (focusOptionsOnOpenRef.current) {
      focusOptionsOnOpenRef.current = false;
      const flyout = flyoutRef.current;
      const target =
        flyout?.querySelector<HTMLElement>('[aria-checked="true"]') ??
        flyout?.querySelector<HTMLElement>(DROPDOWN_OPTION_SELECTOR);
      target?.focus();
    }

    // After the panel's own move, which was asked for first.
    return observePopoverViewport(() => requestAnimationFrame(place));
  }, [openKey, place]);

  /**
   * ArrowRight on a row opens its flyout; ArrowLeft or Escape inside one
   * closes it and returns to its row. For Escape this also halts the native
   * event at React's delegation root (the portal container), so the popover's
   * document-level Escape listener never fires and the menu itself stays open.
   */
  const onPanelKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLElement>) => {
      if (event.key === "ArrowRight") {
        const row = (event.target as HTMLElement).closest<HTMLElement>(
          "[data-dropdown-submenu]",
        );
        const key = row?.dataset.dropdownSubmenu;
        if (key) {
          event.preventDefault();
          event.stopPropagation();
          open(key, { focusOptions: true });
        }
        return;
      }
      if (
        (event.key === "ArrowLeft" || event.key === "Escape") &&
        openKeyRef.current
      ) {
        event.preventDefault();
        event.stopPropagation();
        const row = rowRefs.current[openKeyRef.current];
        close();
        row?.focus();
      }
    },
    [close, open],
  );

  const style: React.CSSProperties = {
    // The top bound wins when the area is shorter than the flyout, whose rows
    // then scroll.
    top: Math.max(
      bounds?.minTop ?? Number.MIN_SAFE_INTEGER,
      Math.min(
        Math.max(0, anchorTop - padTop),
        bounds?.maxTop ?? Number.MAX_SAFE_INTEGER,
      ),
    ),
    maxHeight: bounds?.maxHeight,
    ...(side === "right"
      ? { left: `calc(100% - ${SUBMENU_OVERLAP_PX}px)` }
      : { right: `calc(100% - ${SUBMENU_OVERLAP_PX}px)` }),
  };

  return {
    openKey,
    /**
     * A flyout is open. Read when a key handler outside React's event order
     * (a native listener on the panel) must leave Escape to the flyout.
     */
    isOpen: () => openKeyRef.current !== null,
    rowRef,
    hoverRow,
    hoverAway,
    clickRow,
    onPanelKeyDown,
    flyout: { ref: flyoutRef, scrollRef, style, cancelClose, scheduleClose },
  };
}

export type DropdownSubmenuState = ReturnType<typeof useDropdownSubmenu>;

/**
 * The flyout panel itself: a popover panel of the menu's family beside its
 * row, whose rows scroll inside it — scrolling the panel itself would carry
 * the glass fill (its `::before`) away with them.
 */
export function DropdownSubmenuPanel({
  state,
  label,
  dataUi,
  testId,
  children,
}: {
  state: DropdownSubmenuState;
  label?: string;
  dataUi: string;
  testId?: string;
  children: React.ReactNode;
}) {
  const { ref, scrollRef, style, cancelClose, scheduleClose } = state.flyout;
  return (
    <PopoverPanel
      ref={ref}
      positioned="absolute"
      width="content"
      padded
      role="menu"
      aria-label={label}
      data-testid={testId}
      dataUi={dataUi}
      className="z-10 flex flex-col"
      style={style}
      onPointerEnter={cancelClose}
      onPointerLeave={scheduleClose}
    >
      <div
        ref={scrollRef}
        className="flex min-h-0 flex-col overflow-y-auto overscroll-contain"
      >
        {children}
      </div>
    </PopoverPanel>
  );
}
