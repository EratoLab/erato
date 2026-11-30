import { toast, type ToastAction } from "@erato/frontend/library";
import { t } from "@lingui/core/macro";

/** The same persistent two-choice surface used by the voice-mode picker. */
export function showDraftChangedToast({
  dedupeKey,
  onUpdate,
  onReplace,
}: {
  dedupeKey: string;
  onUpdate?: () => void;
  onReplace: () => void;
}): () => void {
  // Toast actions dismiss after an animation. A new conflict must not inherit
  // the old toast's pending dismissal timer.
  const id = `${dedupeKey}:${globalThis.crypto.randomUUID()}`;
  let settled = false;
  const choose = (action: () => void) => () => {
    if (settled) return;
    settled = true;
    toast.dismiss(id);
    action();
  };
  const actions: ToastAction[] = [];
  if (onUpdate) {
    actions.push({
      id: "update",
      label: t({
        id: "officeAddin.draftChanged.update",
        message: "Update draft",
      }),
      variant: "primary",
      onClick: choose(onUpdate),
    });
  }
  actions.push({
    id: "replace",
    label: t({
      id: "officeAddin.draftChanged.replace",
      message: "Replace anyway",
    }),
    variant: "secondary",
    onClick: choose(onReplace),
  });
  toast.custom({
    id,
    dedupeKey,
    variant: "warning",
    hideIcon: true,
    title: t({
      id: "officeAddin.draftChanged.title",
      message: "Your draft has changed",
    }),
    description: onUpdate
      ? t({
          id: "officeAddin.draftChanged.description",
          message:
            "Update the suggestion using your current draft, or replace your edits with this suggestion.",
        })
      : t({
          id: "officeAddin.draftChanged.replaceDescription",
          message:
            "Replacing will discard your text edits since this suggestion was created.",
        }),
    actions,
    onDismiss: () => {
      settled = true;
    },
  });
  return () => {
    settled = true;
    toast.dismiss(id);
  };
}
