"use client";

import { useCallback, useSyncExternalStore } from "react";

import { useAppLayout } from "@/lib/shell/appLayout";
import { HOVERING_POINTER, TOUCH_POINTER } from "@/styles/pointerQueries";

// Define breakpoints based on Tailwind's default breakpoints
export const breakpoints = {
  sm: 640,
  md: 768,
  lg: 1024,
  xl: 1280,
  "2xl": 1536,
};

export type Breakpoint = keyof typeof breakpoints;

export type ResponsiveState = {
  width: number;
  height: number;
  isMobile: boolean;
  isTablet: boolean;
  isDesktop: boolean;
  breakpoint: Breakpoint | null;
  isBelow: (breakpoint: Breakpoint) => boolean;
  isAbove: (breakpoint: Breakpoint) => boolean;
};

function computeState(width: number, height: number): ResponsiveState {
  let currentBreakpoint: Breakpoint | null = null;
  let prevBreakpointValue = 0;

  for (const [key, value] of Object.entries(breakpoints)) {
    if (width >= value && value > prevBreakpointValue) {
      currentBreakpoint = key as Breakpoint;
      prevBreakpointValue = value;
    }
  }

  return {
    width,
    height,
    isMobile: width < breakpoints.md,
    isTablet: width >= breakpoints.md && width < breakpoints.lg,
    isDesktop: width >= breakpoints.lg,
    breakpoint: currentBreakpoint,
    isBelow: (breakpoint: Breakpoint) => width < breakpoints[breakpoint],
    isAbove: (breakpoint: Breakpoint) => width >= breakpoints[breakpoint],
  };
}

// Stable fallback used before a window exists (and as the server snapshot).
const FALLBACK_STATE = computeState(1024, 768);

// useSyncExternalStore compares snapshots with Object.is and would loop forever
// if getSnapshot returned a fresh object every call, so cache the last computed
// state and only rebuild it when the viewport actually changes.
let cachedState: ResponsiveState = FALLBACK_STATE;

function getResponsiveSnapshot(): ResponsiveState {
  if (typeof window === "undefined") {
    return FALLBACK_STATE;
  }
  const width = window.innerWidth;
  const height = window.innerHeight;
  if (width !== cachedState.width || height !== cachedState.height) {
    cachedState = computeState(width, height);
  }
  return cachedState;
}

function getServerResponsiveSnapshot(): ResponsiveState {
  return FALLBACK_STATE;
}

function subscribeToResize(onStoreChange: () => void): () => void {
  if (typeof window === "undefined") {
    return () => {};
  }
  window.addEventListener("resize", onStoreChange);
  return () => window.removeEventListener("resize", onStoreChange);
}

/**
 * Viewport-derived responsive state. Backed by useSyncExternalStore so the
 * first committed render already reflects the real viewport (no desktop→mobile
 * flash) and reads stay tearing-free under concurrent rendering.
 */
export function useResponsive(): ResponsiveState {
  return useSyncExternalStore(
    subscribeToResize,
    getResponsiveSnapshot,
    getServerResponsiveSnapshot,
  );
}

// Below a Tailwind breakpoint: `md:` applies at >=768px, so anything matching
// "(max-width: 767.98px)" is the layout without it. The .98 fractional bound
// keeps sub-pixel widths (e.g. 767.5) on the narrow side.
const belowQuery = (breakpoint: Breakpoint) =>
  // eslint-disable-next-line lingui/no-unlocalized-strings -- CSS media query, not user-facing
  `(max-width: ${breakpoints[breakpoint] - 0.02}px)`;

function useMediaQuery(query: string): boolean {
  const subscribe = useCallback(
    (onStoreChange: () => void) => {
      if (typeof window === "undefined") {
        return () => {};
      }
      const mql = window.matchMedia(query);
      mql.addEventListener("change", onStoreChange);
      return () => mql.removeEventListener("change", onStoreChange);
    },
    [query],
  );
  return useSyncExternalStore(
    subscribe,
    () => typeof window !== "undefined" && window.matchMedia(query).matches,
    () => false,
  );
}

/**
 * Lean boolean selector for "is the viewport below this breakpoint". Prefer
 * it over `useResponsive().isBelow` in components that only need the flag: it
 * re-renders only when the boundary is crossed, not on every resize pixel,
 * and (like useResponsive) is first-paint-correct. In the app's regular
 * arrangement (the phone's layout, `useAppLayout`) every breakpoint is above,
 * whatever the width, as the CSS reads it.
 */
export function useIsBelow(breakpoint: Breakpoint): boolean {
  const below = useMediaQuery(belowQuery(breakpoint));
  return useAppLayout() === "regular" || below;
}

/**
 * A finger is the main pointer. Unlike "no hovering pointer" it is false where
 * no pointer is reported at all, as in a headless browser.
 */
export function useIsTouchPointer(): boolean {
  return useMediaQuery(TOUCH_POINTER);
}

/** A mouse or trackpad that hovers is the main pointer: the opposite of the
 * `no-hover:` variant. */
export function useHasHoveringPointer(): boolean {
  return useMediaQuery(HOVERING_POINTER);
}

/** Below `sm` without a hovering pointer, as the `no-hover:` variant reads it. */
export function useIsNarrowTouchScreen(): boolean {
  const isNarrow = useIsBelow("sm");
  const hasHoveringPointer = useMediaQuery(HOVERING_POINTER);
  return isNarrow && !hasHoveringPointer;
}

/** Below the `md` breakpoint: the mobile (single-column) layout. */
export function useIsMobile(): boolean {
  return useIsBelow("md");
}
