import { t } from "@lingui/core/macro";

import type { MenuEntry } from "./menuEntry";

export const ACCOUNT_MENU_ID = {
  settings: "settings",
  // eslint-disable-next-line lingui/no-unlocalized-strings -- entry id
  signOut: "signOut",
} as const;

export interface AccountMenuState {
  /** The server lets this person sign out here (the auth feature's `showLogout`). */
  showLogout: boolean;
}

/**
 * The account button's menu on a wide screen, and in a phone app's panel that
 * cannot draw the account as a button. On a phone the button opens Settings,
 * whose list ends with Sign out.
 */
export function describeAccountMenu({
  showLogout,
}: AccountMenuState): MenuEntry[] {
  return [
    {
      id: ACCOUNT_MENU_ID.settings,
      label: t({ id: "profile.menu.preferences", message: "Settings" }),
      icon: { name: "settings" },
    },
    ...(showLogout
      ? [
          {
            id: ACCOUNT_MENU_ID.signOut,
            label: t`Sign out`,
            icon: { name: "signOut" as const },
          },
        ]
      : []),
  ];
}
