import { t } from "@lingui/core/macro";

import { confirmLabels } from "./confirmLabels";

import type { MenuConfirm, MenuEntry } from "./menuEntry";

export const ACCOUNT_MENU_ID = {
  settings: "settings",
  // eslint-disable-next-line lingui/no-unlocalized-strings -- entry id
  signOut: "signOut",
} as const;

export interface AccountMenuState {
  /** The server lets this person sign out here (the auth feature's `showLogout`). */
  showLogout: boolean;
}

/** What the account's Settings are called; on a phone the account says it. */
export const settingsLabel = () =>
  t({ id: "profile.menu.preferences", message: "Settings" });

/** Sign out asks first, wherever it is. */
export const signOutConfirm = (): MenuConfirm => ({
  title: t`Sign out`,
  message: t({
    id: "profile.signOut.confirmMessage",
    message: "Are you sure you want to sign out?",
  }),
  confirmLabel: t`Sign out`,
  cancelLabel: confirmLabels().cancelLabel,
});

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
      label: settingsLabel(),
      icon: { name: "settings" },
    },
    ...(showLogout
      ? [
          {
            id: ACCOUNT_MENU_ID.signOut,
            label: t`Sign out`,
            icon: { name: "signOut" as const },
            confirm: signOutConfirm(),
          },
        ]
      : []),
  ];
}
