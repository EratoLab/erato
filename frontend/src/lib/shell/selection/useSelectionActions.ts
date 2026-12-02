import { useLayoutEffect, useMemo, useRef, useState } from "react";

import { hostShellWithCapability } from "@/lib/hostShell";
import {
  SELECTION_ACTIONS_CAPABILITY,
  SELECTION_ACTIONS_EVENT,
  SELECTION_ACTIONS_VERSION,
} from "@/lib/shell/contract/selectionActions";
import { payloadText } from "@/lib/shell/contract/shellPayload";
import { useDescribedPiece } from "@/lib/shell/piece/useDescribedPiece";

import { describeSelectionActions } from "./describeSelectionActions";

import type { SelectionActionsState } from "./describeSelectionActions";

const offered = () =>
  hostShellWithCapability(
    SELECTION_ACTIONS_CAPABILITY,
    SELECTION_ACTIONS_VERSION,
  ) !== null;

/** Whether a host app puts the actions on marked text in its own menu. */
export const offersSelectionActions = offered;

/**
 * The actions on marked message text, for a host app that puts them first
 * in its own menu for marked text (`selectionActions`): `state` while a
 * passage of a finished message is marked, null otherwise. A tap comes
 * back as `onChosen` with the action's id. True while the app takes the
 * actions: the page then draws no toolbar of its own, also before the app's
 * first answer, unless the app declined them.
 */
export function useSelectionActions(
  state: SelectionActionsState | null,
  onChosen: (id: string) => void,
): boolean {
  const [isOffered] = useState(offered);
  const quote = state?.quote ?? false;
  const explain = state?.explain ?? false;
  const explainTooLong = state?.explainTooLong ?? false;
  const described = useMemo(
    () =>
      isOffered
        ? describeSelectionActions({ quote, explain, explainTooLong })
        : null,
    [isOffered, quote, explain, explainTooLong],
  );
  const chosen = useRef(onChosen);
  useLayoutEffect(() => {
    chosen.current = onChosen;
  });
  const { refused } = useDescribedPiece({
    capability: SELECTION_ACTIONS_CAPABILITY,
    version: SELECTION_ACTIONS_VERSION,
    described,
    events: {
      [SELECTION_ACTIONS_EVENT.chosen]: (payload) => {
        const id = payloadText(payload, "id");
        if (id) chosen.current(id);
      },
    },
  });
  return isOffered && !refused;
}
