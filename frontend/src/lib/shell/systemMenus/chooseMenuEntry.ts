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
import type { MenuEntry } from "@/lib/shell/menus/menuEntry";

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
  let answer: unknown;
  try {
    answer = await requestSystemMenus(
      shell,
      SYSTEM_MENUS_METHOD.confirm,
      confirmParams(entry.confirm, anchor?.()),
    );
  } catch {
    // Not asked is not agreed: the person can pick it again.
    return null;
  }
  return payloadField(answer, "chosen") === CONFIRM_ACTION_ID ? entry : null;
}
