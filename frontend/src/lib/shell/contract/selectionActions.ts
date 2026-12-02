/* eslint-disable lingui/no-unlocalized-strings -- the contract's capability, method and event names */
import type { AppMessage, Request } from "./selectionActions.v1.generated";

/**
 * `selectionActions: 1`: its names here, its shapes typed from
 * `selectionActions.v1.schema.json` next to this file (`pnpm shell:types`).
 * Normative is the schema; the catalogue tests check documents against it.
 */
export const SELECTION_ACTIONS_CAPABILITY = "selectionActions";
export const SELECTION_ACTIONS_VERSION = 1;

export const SELECTION_ACTIONS_METHOD = {
  set: "selectionActions.set",
  hide: "selectionActions.hide",
} as const satisfies Record<string, Request["method"]>;

export const SELECTION_ACTIONS_EVENT = {
  chosen: "selectionActions.chosen",
} as const satisfies Record<
  string,
  Extract<AppMessage, { event: string }>["event"]
>;

export type {
  Action as SelectionAction,
  Actions as SelectionActions,
  Request as SelectionActionsRequest,
  AppMessage as SelectionActionsAppMessage,
} from "./selectionActions.v1.generated";
