import { payloadField } from "@/lib/shell/contract/shellPayload";
import {
  requestSystemMenus,
  SYSTEM_MENUS_METHOD,
} from "@/lib/shell/contract/systemMenus";
import {
  CONFIRM_ACTION_ID,
  confirmParams,
  findMenuEntry,
} from "@/lib/shell/menus/menuEntry";

import type { HostShell, ShellAnchor } from "@/lib/hostShell";
import type { MenuConfirm, MenuEntry } from "@/lib/shell/menus/menuEntry";

/**
 * The system's question for `confirm`: true where the person agreed, false
 * where they did not, null where the app asked nothing (another question or
 * a sheet was up).
 */
export async function askToConfirm(
  shell: HostShell,
  confirm: MenuConfirm,
  anchor?: ShellAnchor,
): Promise<boolean | null> {
  let answer: unknown;
  try {
    answer = await requestSystemMenus(
      shell,
      SYSTEM_MENUS_METHOD.confirm,
      confirmParams(confirm, anchor),
    );
  } catch {
    return null;
  }
  return payloadField(answer, "chosen") === CONFIRM_ACTION_ID;
}

/**
 * The entry a pick in a menu the app drew takes effect for, after the
 * confirmation the entry asks for; null where the entry is gone (the page
 * changed while the menu was open), is disabled, or the person did not
 * agree. Any menu the app draws, its own or inside a piece, picks this way:
 * a piece that holds a menu is offered only with `systemMenus`, whose
 * `confirm` asks. `anchor` is read only for that.
 */
export async function chooseMenuEntry(
  shell: HostShell,
  entries: readonly MenuEntry[],
  itemId: string,
  anchor?: () => ShellAnchor | undefined,
): Promise<MenuEntry | null> {
  const entry = findMenuEntry(entries, itemId);
  if (!entry || entry.disabled) return null;
  if (!entry.confirm) return entry;
  // Not asked is not agreed: the person can pick it again.
  return (await askToConfirm(shell, entry.confirm, anchor?.())) ? entry : null;
}
