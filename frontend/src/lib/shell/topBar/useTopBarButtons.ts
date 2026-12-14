import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import { hostShellWithCapability } from "@/lib/hostShell";
import { payloadText } from "@/lib/shell/contract/shellPayload";
import {
  TOP_BAR_BUTTON_KIND,
  TOP_BAR_BUTTONS_CAPABILITY,
  TOP_BAR_BUTTONS_EVENT,
  TOP_BAR_BUTTONS_VERSION,
} from "@/lib/shell/contract/topBarButtons";
import { useDescribedPiece } from "@/lib/shell/piece/useDescribedPiece";
import { usePageCovered } from "@/lib/shell/piece/usePageCovered";
import { useStandingBox } from "@/lib/shell/piece/useStandingBox";
import { useAccentColors } from "@/lib/shell/useThemeColors";
import {
  createValueStore,
  useValueStore,
  useValueStoreSelector,
} from "@/utils/chat/valueStore";

import { describeTopBarButtons } from "./describeTopBarButtons";

import type { TopBarButtonState } from "./describeTopBarButtons";
import type { TopBarButtonKind } from "@/lib/shell/contract/topBarButtons";
import type { RefObject } from "react";

/** What a button of the page's tells the app about itself. */
export interface TopBarButtonOptions {
  label: string;
  badge?: number;
  active?: boolean;
  /** What the page's own button does on a click. */
  onTap: () => void;
}

/** The page's buttons the app may draw now, by kind, as they stand. */
const shownButtons = createValueStore<
  ReadonlyMap<TopBarButtonKind, { state: TopBarButtonState; tap: () => void }>
>(new Map());
/** The kinds the app said it draws. */
const drawnKinds = createValueStore<ReadonlySet<TopBarButtonKind>>(new Set());

/** Left to right, as the row stands. */
const ORDER = Object.values(TOP_BAR_BUTTON_KIND);

/** The host app draws the page's round top buttons (`topBarButtons`). */
export const topBarButtonsOffered = () =>
  hostShellWithCapability(
    TOP_BAR_BUTTONS_CAPABILITY,
    TOP_BAR_BUTTONS_VERSION,
  ) !== null;

/**
 * One of the page's round buttons over its top, for the host app to draw as
 * its own: `button` while the page shows it, null otherwise. True while the
 * app draws it; the page's own then keeps its place, unseen.
 */
export function useTopBarButton(
  kind: TopBarButtonKind,
  element: RefObject<HTMLElement | null>,
  button: TopBarButtonOptions | null,
): boolean {
  const [isOffered] = useState(topBarButtonsOffered);
  // Under a dialog, a sheet or the pushed page of the web drawer, the app's
  // button would float on top: the page's own shows there.
  const covered = usePageCovered(isOffered && button !== null, element);
  const wanted = isOffered && button !== null && !covered;
  const box = useStandingBox(wanted, element);
  const tap = useRef(button?.onTap);
  useLayoutEffect(() => {
    tap.current = button?.onTap;
  });
  const label = button?.label;
  const badge = button?.badge;
  const active = button?.active;

  useEffect(() => {
    if (!box || label === undefined) return;
    const next = new Map(shownButtons.get());
    next.set(kind, {
      state: { kind, label, box, badge, active },
      tap: () => tap.current?.(),
    });
    shownButtons.set(next);
    return () => {
      const rest = new Map(shownButtons.get());
      rest.delete(kind);
      shownButtons.set(rest);
    };
  }, [kind, box, label, badge, active]);

  const drawn = useValueStoreSelector(
    drawnKinds,
    (kinds) => kinds.has(kind),
    Object.is,
  );
  return wanted && box !== undefined && drawn;
}

/**
 * Describes the page's round buttons over its top to a host app that draws
 * them (`topBarButtons`), and does what a tap on one asks. Mount it once.
 * `kitRow`: a customer kit puts its own content in the row, which then stays
 * the page's.
 */
export function useNativeTopBarButtons({ kitRow }: { kitRow: boolean }) {
  const [isOffered] = useState(topBarButtonsOffered);
  const buttons = useValueStore(shownButtons);
  const colors = useAccentColors(isOffered);

  const described = useMemo(() => {
    if (!isOffered || !colors) return null;
    return describeTopBarButtons({
      buttons: ORDER.flatMap((kind) => {
        const button = buttons.get(kind);
        return button ? [button.state] : [];
      }),
      colors,
      kitRow,
    });
  }, [isOffered, colors, buttons, kitRow]);

  const { drawnAs } = useDescribedPiece({
    capability: TOP_BAR_BUTTONS_CAPABILITY,
    version: TOP_BAR_BUTTONS_VERSION,
    described,
    events: {
      [TOP_BAR_BUTTONS_EVENT.tapped]: (payload) => {
        const kind = payloadText(payload, "kind") as TopBarButtonKind;
        shownButtons.get().get(kind)?.tap();
      },
    },
  });

  // Only what the app said it draws: a button the page added since keeps
  // showing until then.
  useEffect(() => {
    drawnKinds.set(new Set(drawnAs?.buttons.map((button) => button.kind)));
  }, [drawnAs]);
  useEffect(() => () => drawnKinds.set(new Set()), []);
}

/**
 * `useNativeTopBarButtons` in a component of its own, so a button's change
 * (a badge's count) renders only this, not the one it is mounted in.
 */
export function NativeTopBarButtons({ kitRow }: { kitRow: boolean }) {
  useNativeTopBarButtons({ kitRow });
  return null;
}
