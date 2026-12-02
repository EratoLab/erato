/* eslint-disable lingui/no-unlocalized-strings -- fixture data standing in for what the page shows */
import { TOP_BAR_BUTTON_KIND } from "@/lib/shell/contract/topBarButtons";
import { everyValue } from "@/utils/everyValue";

import type {
  TopBarButtonState,
  TopBarButtonsState,
} from "../describeTopBarButtons";

const panel: TopBarButtonState = {
  kind: TOP_BAR_BUTTON_KIND.panel,
  label: "expand sidebar",
  box: { x: 16, y: 67, width: 40, height: 40 },
};

const share: TopBarButtonState = {
  kind: TOP_BAR_BUTTON_KIND.share,
  label: "Share",
  box: { x: 337, y: 67, width: 40, height: 40 },
};

const base: TopBarButtonsState = {
  buttons: [panel, share],
  colors: { accent: "#0b5b6b", onAccent: "#ffffff" },
};

const fixture = (
  more: Partial<TopBarButtonsState> = {},
): TopBarButtonsState => ({ ...base, ...more });

/** Every state of the page that changes what the row holds. */
export const TOP_BAR_BUTTONS_FIXTURES: Record<string, TopBarButtonsState> = {
  conversation: fixture(),
  // An empty chat, or a page other than a chat: no Share.
  panelOnly: fixture({ buttons: [panel] }),
  waiting: fixture({
    buttons: [
      { ...panel, label: "expand sidebar, 3 chats need attention", badge: 3 },
      share,
    ],
  }),
  manyWaiting: fixture({
    buttons: [{ ...panel, badge: 1200 }, share],
  }),
  shared: fixture({
    buttons: [panel, { ...share, label: "Shared", active: true }],
  }),
  darkTheme: fixture({ colors: { accent: "#7dd3fc", onAccent: "#0b1220" } }),
  // A customer kit's own content in the top row: the whole row stays web.
  kitRow: fixture({ kitRow: true }),
  // A dialog over the page, or no floating button on it.
  noneShown: fixture({ buttons: [] }),
};

/** The state's own fields; each takes more than one value across the fixtures. */
export const TOP_BAR_BUTTONS_STATE_KEYS = everyValue<
  keyof TopBarButtonsState
>()("buttons", "colors", "kitRow");
