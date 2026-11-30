import { useState } from "react";

import { hostShellWithCapability, shellAnchor } from "@/lib/hostShell";
import {
  SYSTEM_MENUS_CAPABILITY,
  SYSTEM_MENUS_VERSION,
} from "@/lib/shell/contract/systemMenus";
import { signOutConfirm } from "@/lib/shell/menus/describeAccountMenu";
import { askToConfirm } from "@/lib/shell/systemMenus/chooseMenuEntry";

import { Card } from "../Container/Card";
import { Row } from "../Controls/Row";
import { ConfirmationDialog } from "../Modal/ConfirmationDialog";

import type React from "react";

/**
 * The phone's settings list ends with Sign out, asked first: in the app the
 * system's own question, in a browser (or where the app asks nothing) the
 * page's.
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
    void askToConfirm(shell, confirm, shellAnchor(event.currentTarget)).then(
      (agreed) => {
        if (agreed === null) setAsking(true);
        else if (agreed) onSignOut();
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
