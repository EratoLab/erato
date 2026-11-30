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

interface Standing extends TopBarButtonState {
  tap: () => void;
}

/** The page's buttons that stand where the app may draw them, by kind. */
const standing = createValueStore<ReadonlyMap<TopBarButtonKind, Standing>>(
  new Map(),
);
/** The kinds the app draws now. */
const drawnKinds = createValueStore<ReadonlySet<TopBarButtonKind>>(new Set());

/** Left to right, as the row stands. */
const ORDER = Object.values(TOP_BAR_BUTTON_KIND);

const offered = () =>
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
  const [isOffered] = useState(offered);
  const wanted = isOffered && button !== null;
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
    const next = new Map(standing.get());
    next.set(kind, {
      kind,
      label,
      box,
      ...(badge ? { badge } : {}),
      ...(active ? { active } : {}),
      tap: () => tap.current?.(),
    });
    standing.set(next);
    return () => {
      const rest = new Map(standing.get());
      rest.delete(kind);
      standing.set(rest);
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
  const [isOffered] = useState(offered);
  const buttons = useValueStore(standing);
  const colors = useAccentColors(isOffered);
  // A dialog or a settings page over the chat: the buttons would float on top.
  const covered = usePageCovered(isOffered && buttons.size > 0);

  const described = useMemo(() => {
    if (!isOffered || !colors) return null;
    return describeTopBarButtons({
      buttons: ORDER.flatMap((kind) => {
        const button = buttons.get(kind);
        if (!button) return [];
        const { tap: _, ...state } = button;
        return [state];
      }),
      colors,
      kitRow,
      covered,
    });
  }, [isOffered, colors, buttons, kitRow, covered]);

  const { drawn } = useDescribedPiece({
    capability: TOP_BAR_BUTTONS_CAPABILITY,
    version: TOP_BAR_BUTTONS_VERSION,
    described,
    events: {
      [TOP_BAR_BUTTONS_EVENT.tapped]: (payload) => {
        const kind = payloadText(payload, "kind");
        if (kind)
          standing
            .get()
            .get(kind as TopBarButtonKind)
            ?.tap();
      },
    },
  });

  useEffect(() => {
    drawnKinds.set(
      drawn && described
        ? new Set(described.buttons.map((button) => button.kind))
        : new Set(),
    );
  }, [drawn, described]);
  useEffect(() => () => drawnKinds.set(new Set()), []);
}
