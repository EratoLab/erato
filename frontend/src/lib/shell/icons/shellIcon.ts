import type { SHELL_ICONS } from "./iconDrawings";
import type { ShellMenuIcon } from "@/lib/shell/contract/systemMenus";

export type ShellIconName = keyof typeof SHELL_ICONS;

/** An icon a description names; the page draws it before it is sent. */
export type ShellIcon =
  | { name: ShellIconName }
  /**
   * An id `ResolvedIcon` understands: a facet's, a model's or a theme's
   * icon; `fallback` is drawn where the id names none.
   */
  | { iconId: string; fallback?: ShellIconName };

/** An icon as the app receives it: the page's drawing, as a PNG. */
export type DrawnIcon = ShellMenuIcon;

/* eslint-disable lingui/no-unlocalized-strings -- map keys */
export const iconKey = (icon: ShellIcon): string =>
  "name" in icon
    ? `name:${icon.name}`
    : `iconId:${icon.iconId}:${icon.fallback ?? ""}`;
/* eslint-enable lingui/no-unlocalized-strings */
