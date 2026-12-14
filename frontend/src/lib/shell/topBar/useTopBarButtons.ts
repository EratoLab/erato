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
import { useStartHold } from "@/lib/startHolds";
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
/**
 * The kinds the page wants the app to draw, from the moment it shows them:
 * a button's place takes a few frames to stand, and a covering app's start
 * waits for the app's own button meanwhile.
 */
const wantedKinds = createValueStore<ReadonlySet<TopBarButtonKind>>(new Set());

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
    if (!wanted) return;
    wantedKinds.set(new Set(wantedKinds.get()).add(kind));
    return () => {
      const rest = new Set(wantedKinds.get());
      rest.delete(kind);
      wantedKinds.set(rest);
    };
  }, [kind, wanted]);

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

  const { drawnAs, answered } = useDescribedPiece({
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

  // A covering app's start shows the app's own buttons, never the page's
  // first: it waits until the app draws each button the page shows, from
  // before its place has stood, unless the app draws none of them (it
  // cannot, or its answer failed).
  const wanted = useValueStore(wantedKinds);
  const awaitingApp =
    colors !== null &&
    !kitRow &&
    !(answered && drawnAs === null) &&
    [...wanted].some(
      (kind) => !drawnAs?.buttons.some((button) => button.kind === kind),
    );
  // eslint-disable-next-line lingui/no-unlocalized-strings -- a name, never shown
  useStartHold("topBarButtons", awaitingApp);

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
