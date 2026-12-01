/* eslint-disable lingui/no-unlocalized-strings -- the state's field names */
import { everyValue } from "@/utils/everyValue";

import type { SelectionActionsState } from "../describeSelectionActions";

/** Every state of the marked text that changes what the app's menu holds. */
export const SELECTION_ACTIONS_FIXTURES: Record<string, SelectionActionsState> =
  {
    // A passage of a finished answer.
    answer: { quote: true, explain: true },
    // Too long a passage to explain.
    longPassage: { quote: true, explain: true, explainTooLong: true },
    // A passage of the person's own message: nothing to explain.
    ownMessage: { quote: true, explain: false },
    // A composer that takes no quote (an empty chat's), on an answer.
    explainOnly: { quote: false, explain: true },
    // Marked text nothing applies to.
    nothing: { quote: false, explain: false },
  };

/** The state's own fields; each takes more than one value across the fixtures. */
export const SELECTION_ACTIONS_STATE_KEYS = everyValue<
  keyof SelectionActionsState
>()("quote", "explain", "explainTooLong");
