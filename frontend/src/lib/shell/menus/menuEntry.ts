import { everyValue } from "@/utils/everyValue";

import type { ShellAnchor } from "@/lib/hostShell";
import type {
  ConfirmParams,
  ShellMenuIcon,
  ShellMenuItem,
} from "@/lib/shell/contract/systemMenus";

/** The page's own icons a menu entry can name; each drawing resolves them. */
export type MenuIconName =
  | "pin"
  | "unpin"
  | "share"
  | "rename"
  | "archive"
  | "unarchive"
  | "settings"
  | "signOut"
  | "uploadComputer"
  | "uploadCloud"
  /** What a tool without an icon of its own is drawn with. */
  | "tool"
  /** The chat list's own rows, where the theme names no icon. */
  | "newChat"
  | "search"
  | "assistants"
  | "scheduled";

export type MenuIcon =
  | { name: MenuIconName }
  /**
   * An id `ResolvedIcon` understands: a facet's, a model's or a theme's
   * icon; `fallback` is drawn where the id names none.
   */
  | { iconId: string; fallback?: MenuIconName };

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
}

/**
 * One entry of a menu as data: what the web menu and the system menu both
 * draw. The wire's fields, with icons named instead of drawn, the
 * confirmation the page asks before the pick takes effect, and how the web
 * menu draws it; the last two are never sent.
 */
export interface MenuEntry extends Omit<ShellMenuItem, "icon" | "children"> {
  icon?: MenuIcon;
  children?: MenuEntry[];
  confirm?: MenuConfirm;
  web?: MenuEntryWebDrawing;
}

/**
 * What a builder returns: the entries, or `null` when this menu stays web
 * (a customer kit draws part of it, which a system menu cannot show).
 */
export type MenuDescription = MenuEntry[] | null;

/* eslint-disable lingui/no-unlocalized-strings -- map keys */
export const iconKey = (icon: MenuIcon): string =>
  "name" in icon
    ? `name:${icon.name}`
    : `iconId:${icon.iconId}:${icon.fallback ?? ""}`;
/* eslint-enable lingui/no-unlocalized-strings */

/** Every distinct icon the entries name, for drawing them once each. */
export function menuIcons(entries: readonly MenuEntry[]): MenuIcon[] {
  const icons = new Map<string, MenuIcon>();
  const visit = (entry: MenuEntry) => {
    if (entry.icon) icons.set(iconKey(entry.icon), entry.icon);
    entry.children?.forEach(visit);
  };
  entries.forEach(visit);
  return [...icons.values()];
}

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
 * The wire's items. An icon without a drawing is left out rather than sent
 * empty, so a failed drawing costs the picture, not the menu.
 */
export function toShellMenuItems(
  entries: readonly MenuEntry[],
  drawIcon: (icon: MenuIcon) => ShellMenuIcon | undefined,
): ShellMenuItem[] {
  return entries.map((entry) => {
    const item: ShellMenuItem = { id: entry.id };
    for (const field of WIRE_FIELDS) {
      if (entry[field] !== undefined) {
        Object.assign(item, { [field]: entry[field] });
      }
    }
    const drawn = entry.icon ? drawIcon(entry.icon) : undefined;
    if (drawn) item.icon = drawn;
    if (entry.children) {
      item.children = toShellMenuItems(entry.children, drawIcon);
    }
    return item;
  });
}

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
