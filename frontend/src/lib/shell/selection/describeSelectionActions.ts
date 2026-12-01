/* eslint-disable lingui/no-unlocalized-strings -- the actions' ids and icon names */
import { shellText } from "@/lib/shell/text";

import { explainSelectionLabel, quoteSelectionLabel } from "./selectionTexts";

import type {
  SelectionAction,
  SelectionActions,
} from "@/lib/shell/contract/selectionActions";
import type { Named } from "@/lib/shell/icons/namedIcons";

/** What can be done with the passage of a finished message marked now. */
export interface SelectionActionsState {
  quote: boolean;
  explain: boolean;
  /** Too long a passage to explain: Explain shows, but cannot be tapped. */
  explainTooLong?: boolean;
}

export const SELECTION_ACTION_ID = {
  quote: "quote",
  explain: "explain",
} as const;

export type SelectionActionId =
  (typeof SELECTION_ACTION_ID)[keyof typeof SELECTION_ACTION_ID];

/**
 * The actions the app puts first in its menu for marked text, or null where
 * none applies.
 */
export function describeSelectionActions(
  state: SelectionActionsState,
): Named<SelectionActions> | null {
  const actions: Named<SelectionAction>[] = [];
  if (state.quote)
    actions.push({
      id: SELECTION_ACTION_ID.quote,
      label: shellText(quoteSelectionLabel()),
      icon: { name: "quoteSelection" },
    });
  if (state.explain)
    actions.push({
      id: SELECTION_ACTION_ID.explain,
      label: shellText(explainSelectionLabel()),
      icon: { name: "explainSelection" },
      ...(state.explainTooLong ? { disabled: true } : {}),
    });
  return actions.length > 0 ? { actions } : null;
}
