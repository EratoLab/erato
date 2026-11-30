import { TOP_BAR_BUTTON_KIND } from "@/lib/shell/contract/topBarButtons";
import { shellText } from "@/lib/shell/text";

import type {
  TopBarButton,
  TopBarButtonBox,
  TopBarButtonKind,
  TopBarButtons,
} from "@/lib/shell/contract/topBarButtons";
import type { Named } from "@/lib/shell/icons/namedIcons";
import type { ShellIconName } from "@/lib/shell/icons/shellIcon";

/** One of the page's round buttons over its top, measured where it stands. */
export interface TopBarButtonState {
  kind: TopBarButtonKind;
  label: string;
  box: TopBarButtonBox;
  /** How many chats need the person, shown on the button. */
  badge?: number;
  /** What the button controls is on (a chat's shared link is live). */
  active?: boolean;
}

export interface TopBarButtonsState {
  /** In the order the buttons stand, left to right. */
  buttons: TopBarButtonState[];
  colors: { accent: string; onAccent: string };
  /** A customer kit's own content in the top row: the whole row stays web. */
  kitRow?: boolean;
  /** A dialog, a sheet or a settings page of the page's is over it. */
  covered?: boolean;
}

const ICONS: Record<TopBarButtonKind, ShellIconName> = {
  [TOP_BAR_BUTTON_KIND.panel]: "panel",
  [TOP_BAR_BUTTON_KIND.share]: "share",
};

const BADGE_MAX = 999;

/**
 * The page's round buttons over its top as the app draws them, or null
 * where the page shows its own: none stands, a kit fills the row, or
 * something of the page's covers it.
 */
export function describeTopBarButtons(
  state: TopBarButtonsState,
): Named<TopBarButtons> | null {
  if (state.kitRow || state.covered || state.buttons.length === 0) return null;
  return {
    buttons: state.buttons.map(
      ({ kind, label, box, badge, active }): Named<TopBarButton> => ({
        kind,
        label: shellText(label),
        icon: { name: ICONS[kind] },
        box,
        ...(badge && badge > 0 ? { badge: Math.min(badge, BADGE_MAX) } : {}),
        ...(active ? { active: true as const } : {}),
      }),
    ),
    colors: state.colors,
  };
}
