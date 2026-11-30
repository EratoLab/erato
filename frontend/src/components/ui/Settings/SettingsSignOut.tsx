import { t } from "@lingui/core/macro";
import { useState } from "react";

import { hostShellWithCapability, shellAnchor } from "@/lib/hostShell";
import {
  SYSTEM_MENUS_CAPABILITY,
  SYSTEM_MENUS_VERSION,
} from "@/lib/shell/contract/systemMenus";
import { confirmLabels } from "@/lib/shell/menus/confirmLabels";
import { ACCOUNT_MENU_ID } from "@/lib/shell/menus/describeAccountMenu";
import { chooseMenuEntry } from "@/lib/shell/systemMenus/chooseMenuEntry";

import { Card } from "../Container/Card";
import { Row } from "../Controls/Row";
import { ConfirmationDialog } from "../Modal/ConfirmationDialog";

import type { MenuConfirm, MenuEntry } from "@/lib/shell/menus/menuEntry";
import type React from "react";

const signOutConfirm = (): MenuConfirm => ({
  title: t`Sign out`,
  message: t({
    id: "profile.signOut.confirmMessage",
    message: "Are you sure you want to sign out?",
  }),
  confirmLabel: t`Sign out`,
  cancelLabel: confirmLabels().cancelLabel,
});

/**
 * The phone's settings list ends with Sign out, asked first: in the app the
 * system's own question, in a browser the page's.
 */
export function SettingsSignOut({ onSignOut }: { onSignOut: () => void }) {
  const [asking, setAsking] = useState(false);
  const confirm = signOutConfirm();

  const ask = (event: React.MouseEvent<HTMLElement>) => {
    const shell = hostShellWithCapability(
      SYSTEM_MENUS_CAPABILITY,
      SYSTEM_MENUS_VERSION,
    );
    if (!shell) {
      setAsking(true);
      return;
    }
    const row = event.currentTarget;
    const entry: MenuEntry = {
      id: ACCOUNT_MENU_ID.signOut,
      label: confirm.title,
      confirm,
    };
    void chooseMenuEntry(shell, [entry], entry.id, () => shellAnchor(row)).then(
      (agreed) => {
        if (agreed) onSignOut();
      },
    );
  };

  return (
    <Card variant="surface" size="xs" data-ui="settings-sign-out">
      <Row
        variant="list"
        onClick={ask}
        className="min-h-[44px] w-full items-center px-3 py-2 text-base text-theme-error-fg"
      >
        {confirm.title}
      </Row>
      <ConfirmationDialog
        isOpen={asking}
        onClose={() => setAsking(false)}
        onConfirm={() => {
          setAsking(false);
          onSignOut();
        }}
        title={confirm.title}
        message={confirm.message}
        confirmButtonText={confirm.confirmLabel}
        cancelButtonText={confirm.cancelLabel}
        confirmButtonVariant="danger"
      />
    </Card>
  );
}
