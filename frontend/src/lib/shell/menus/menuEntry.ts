import { drawIcons, namedIcons } from "@/lib/shell/icons/namedIcons";
import { everyValue } from "@/utils/everyValue";

import type { ShellAnchor } from "@/lib/hostShell";
import type {
  ConfirmParams,
  ShellMenuItem,
} from "@/lib/shell/contract/systemMenus";
import type { Named } from "@/lib/shell/icons/namedIcons";
import type { DrawnIcon, ShellIcon } from "@/lib/shell/icons/shellIcon";

/** Asked before the entry takes effect, in the web menu and the app's alike. */
export interface MenuConfirm {
  title: string;
  message?: string;
  confirmLabel: string;
  cancelLabel: string;
}

/** How the page's own menu draws an entry, beyond the wire's fields. */
export interface MenuEntryWebDrawing {
  /** The entry opens a dialog, so the web menu goes at once. */
  closesImmediately?: boolean;
  /** Its subtitle may take two lines. */
  twoLineSubtitle?: boolean;
  /**
   * A tick on a sub-menu row, which a system menu cannot draw: the web marks
   * the row's subject as the chosen one (the selected model) with it, where
   * the wire's subtitle has to say so in words.
   */
  ticked?: boolean;
  /** The web's subtitle where the wire's says what `ticked` shows. */
  subtitle?: string;
}

/**
 * One entry of a menu as data: what the web menu and the system menu both
 * draw. The wire's fields, with icons named instead of drawn, the
 * confirmation the page asks before the pick takes effect, and how the web
 * menu draws it; the last two are never sent.
 */
export interface MenuEntry extends Omit<ShellMenuItem, "icon" | "children"> {
  icon?: ShellIcon;
  children?: MenuEntry[];
  confirm?: MenuConfirm;
  web?: MenuEntryWebDrawing;
}

/**
 * What a builder returns: the entries, or `null` when this menu stays web
 * (a customer kit draws part of it, which a system menu cannot show).
 */
export type MenuDescription = MenuEntry[] | null;

/** Every distinct icon the entries name, for drawing them once each. */
export const menuIcons = (entries: readonly MenuEntry[]): ShellIcon[] =>
  namedIcons(menuItems(entries));

/**
 * The wire's fields an entry sends as it holds them, every one the contract
 * types besides the drawn icon and the children; nothing else of an entry
 * reaches the app.
 */
/* eslint-disable lingui/no-unlocalized-strings -- the wire's field names */
const WIRE_FIELDS = everyValue<
  Exclude<keyof ShellMenuItem, "icon" | "children">
>()(
  "id",
  "label",
  "subtitle",
  "state",
  "selection",
  "disabled",
  "disabledReason",
  "keepOpen",
  "inline",
);
/* eslint-enable lingui/no-unlocalized-strings */

/**
 * The wire's items with their icons still named, for a description that
 * holds a menu and draws its icons at once (`drawIcons`).
 */
export function menuItems(
  entries: readonly MenuEntry[],
): Named<ShellMenuItem>[] {
  return entries.map((entry) => {
    const item: Named<ShellMenuItem> = { id: entry.id };
    for (const field of WIRE_FIELDS) {
      if (entry[field] !== undefined) {
        Object.assign(item, { [field]: entry[field] });
      }
    }
    if (entry.icon) item.icon = entry.icon;
    if (entry.children) item.children = menuItems(entry.children);
    return item;
  });
}

/** The wire's items, with what is drawn of their icons. */
export const toShellMenuItems = (
  entries: readonly MenuEntry[],
  drawIcon: (icon: ShellIcon) => DrawnIcon | undefined,
): ShellMenuItem[] => drawIcons(menuItems(entries), drawIcon);

export function findMenuEntry(
  entries: readonly MenuEntry[],
  id: string,
): MenuEntry | undefined {
  for (const entry of entries) {
    if (entry.id === id) return entry;
    const found = entry.children && findMenuEntry(entry.children, id);
    if (found) return found;
  }
  return undefined;
}

/** The one action of an entry's confirmation; the cancel button is the app's. */
export const CONFIRM_ACTION_ID = "confirm";

/** The action sheet the app shows for an entry's confirmation. */
export function confirmParams(
  confirm: MenuConfirm,
  anchor?: ShellAnchor,
): ConfirmParams {
  return {
    title: confirm.title,
    ...(confirm.message ? { message: confirm.message } : {}),
    ...(anchor ? { anchor } : {}),
    cancelLabel: confirm.cancelLabel,
    actions: [{ id: CONFIRM_ACTION_ID, label: confirm.confirmLabel }],
  };
}
