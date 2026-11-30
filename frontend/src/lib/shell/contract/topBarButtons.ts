/* eslint-disable lingui/no-unlocalized-strings -- the contract's capability, method and event names */
import { requestShell } from "./shellRequest";

import type { AppMessage, Kind, Request } from "./topBarButtons.v1.generated";

/**
 * `topBarButtons: 1`: its names here, its shapes typed from
 * `topBarButtons.v1.schema.json` next to this file (`pnpm shell:types`).
 * Normative is the schema; the catalogue tests check documents against it.
 */
export const TOP_BAR_BUTTONS_CAPABILITY = "topBarButtons";
export const TOP_BAR_BUTTONS_VERSION = 1;

export const TOP_BAR_BUTTONS_METHOD = {
  set: "topBarButtons.set",
  hide: "topBarButtons.hide",
} as const satisfies Record<string, Request["method"]>;

export const TOP_BAR_BUTTONS_EVENT = {
  tapped: "topBarButtons.tapped",
} as const satisfies Record<
  string,
  Extract<AppMessage, { event: string }>["event"]
>;

/** The buttons, by what each is for. */
export const TOP_BAR_BUTTON_KIND = {
  panel: "panel",
  share: "share",
} as const satisfies Record<string, Kind>;

export type { Box as TopBarButtonBox } from "./shapes.v1.generated";
export type {
  Buttons as TopBarButtons,
  Button as TopBarButton,
  Kind as TopBarButtonKind,
  Request as TopBarButtonsRequest,
  AppMessage as TopBarButtonsAppMessage,
} from "./topBarButtons.v1.generated";

/** A `topBarButtons` call, its parameters typed by the contract. */
export const requestTopBarButtons = requestShell<Request>();
