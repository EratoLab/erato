/* eslint-disable lingui/no-unlocalized-strings -- the contract's capability, method and event names */
import type { AppMessage, Request } from "./spotlightActions.v1.generated";

/**
 * `spotlightActions: 1`: its names here, its shapes typed from
 * `spotlightActions.v1.schema.json` next to this file (`pnpm shell:types`).
 * Normative is the schema; the catalogue tests check documents against it.
 */
export const SPOTLIGHT_ACTIONS_CAPABILITY = "spotlightActions";
export const SPOTLIGHT_ACTIONS_VERSION = 1;

export const SPOTLIGHT_ACTIONS_METHOD = {
  set: "spotlightActions.set",
  clear: "spotlightActions.clear",
  take: "spotlightActions.take",
} as const satisfies Record<string, Request["method"]>;

export const SPOTLIGHT_ACTIONS_EVENT = {
  chosen: "spotlightActions.chosen",
} as const satisfies Record<
  string,
  Extract<AppMessage, { event: string }>["event"]
>;

export type {
  Action as SpotlightAction,
  SetParams as SpotlightActionsSetParams,
  SetResult as SpotlightActionsSetResult,
  TakeResult as SpotlightActionsTakeResult,
  Chosen as SpotlightActionChosen,
  Request as SpotlightActionsRequest,
  AppMessage as SpotlightActionsAppMessage,
} from "./spotlightActions.v1.generated";
