import { ShellIconView } from "@/lib/shell/icons/ShellIconView";

import type {
  DropdownMenuActionItem,
  DropdownMenuItem,
} from "@/components/ui/Controls/DropdownMenu";
import type { MenuEntry } from "@/lib/shell/menus/menuEntry";
import type React from "react";

interface MenuEntryDropdownOptions {
  /** What a pick of each entry does, by id. */
  onSelect?: Readonly<Record<string, (() => void) | undefined>>;
  /**
   * What a pick of any other entry does, for a menu whose picks one function
   * applies. An entry neither handles is left out.
   */
  choose?: (id: string) => void;
  /**
   * The row's test id, by entry id or worked out from the entry and the
   * sub-menu it sits in. For a sub-menu entry it names the row.
   */
  testIds?:
    | Readonly<Record<string, string | undefined>>
    | ((entry: MenuEntry, submenu?: MenuEntry) => string | undefined);
  /** The test id of a sub-menu's flyout panel. */
  submenuTestId?: (entry: MenuEntry) => string | undefined;
  /**
   * The web's own drawing of an entry's label, where it shows more than the
   * label and icon (a model with its provider's icon); undefined draws those.
   * A drawn label stands for the subtitle too.
   */
  draw?: (entry: MenuEntry) => React.ReactNode;
}

/** How a row opens a run: under a header, or (header absent) a divider. */
type RunStart = { header?: string } | undefined;

const opening = (start: RunStart) =>
  start
    ? start.header
      ? { sectionHeader: start.header }
      : { separatorBefore: true }
    : {};

/**
 * The web drawing of a description for `DropdownMenu`: entries; inline
 * sections as runs with a header or a divider; and a sub-menu as a row that
 * opens its flyout, showing its subtitle as the current value (and its web
 * tick, `web.ticked`). Inside a
 * sub-menu, a choice's entries (`selection`) become radio or checkbox rows
 * whose tick is their state; a tick outside a choice stays a mark. One
 * sub-menu level deep, as `DropdownMenu` draws it.
 */
export function menuEntryDropdownItems(
  entries: readonly MenuEntry[],
  {
    onSelect = {},
    choose,
    testIds = {},
    submenuTestId,
    draw = () => undefined,
  }: MenuEntryDropdownOptions,
): DropdownMenuItem[] {
  const testIdOf = (entry: MenuEntry, submenu?: MenuEntry) =>
    typeof testIds === "function" ? testIds(entry, submenu) : testIds[entry.id];

  const actionItem = (
    entry: MenuEntry,
    start: RunStart,
    context: { submenu?: MenuEntry; choice?: MenuEntry["selection"] },
  ): DropdownMenuActionItem | undefined => {
    const onClick =
      onSelect[entry.id] ?? (choose ? () => choose(entry.id) : undefined);
    if (!onClick) return undefined;
    const drawn = draw(entry);
    const description =
      entry.disabled && entry.disabledReason
        ? entry.disabledReason
        : drawn === undefined
          ? entry.subtitle
          : undefined;
    const confirm = entry.confirm;
    const testId = testIdOf(entry, context.submenu);
    return {
      id: entry.id,
      label: drawn ?? entry.label,
      icon:
        drawn === undefined && entry.icon ? (
          <ShellIconView icon={entry.icon} />
        ) : undefined,
      onClick,
      ...(entry.disabled ? { disabled: true } : {}),
      ...(entry.state === "on" ? { checked: true } : {}),
      ...(context.choice && entry.state
        ? {
            checkable:
              context.choice === "single"
                ? ("radio" as const)
                : ("checkbox" as const),
          }
        : {}),
      ...(entry.keepOpen ? { keepOpenOnSelect: true } : {}),
      ...(entry.web?.closesImmediately ? { closesImmediately: true } : {}),
      ...(entry.web?.twoLineSubtitle ? { truncateDescription: true } : {}),
      ...(description ? { description } : {}),
      ...(testId ? { testId } : {}),
      ...(confirm
        ? {
            confirmAction: true,
            confirmTitle: confirm.title,
            confirmMessage: confirm.message,
            confirmButtonText: confirm.confirmLabel,
            confirmCancelButtonText: confirm.cancelLabel,
          }
        : {}),
      ...opening(start),
    };
  };

  /** A sub-menu's entries, its inline sections drawn as runs inside it. */
  const flyoutItems = (submenu: MenuEntry): DropdownMenuActionItem[] => {
    const items: DropdownMenuActionItem[] = [];
    const visit = (
      list: readonly MenuEntry[],
      choice: MenuEntry["selection"],
      first: RunStart,
    ) =>
      list.forEach((entry, index) => {
        const start = index === 0 ? first : undefined;
        if (entry.children) {
          if (!entry.inline) {
            throw new Error(
              `menuEntryDropdownItems: "${entry.id}" is a sub-menu inside a sub-menu, which DropdownMenu does not draw`,
            );
          }
          visit(entry.children, entry.selection, { header: entry.label });
          return;
        }
        const item = actionItem(entry, start, { submenu, choice });
        if (item) items.push(item);
      });
    visit(submenu.children ?? [], submenu.selection, undefined);
    return items;
  };

  const items: DropdownMenuItem[] = [];
  const pushEntry = (entry: MenuEntry, start: RunStart) => {
    if (entry.children && entry.inline) {
      entry.children.forEach((child, index) =>
        pushEntry(child, index === 0 ? { header: entry.label } : undefined),
      );
      return;
    }
    if (entry.children) {
      const flyout = flyoutItems(entry);
      if (flyout.length === 0) return;
      const testId = testIdOf(entry);
      const flyoutTestId = submenuTestId?.(entry);
      const drawn = draw(entry);
      items.push({
        id: entry.id,
        label: drawn ?? entry.label,
        icon:
          drawn === undefined && entry.icon ? (
            <ShellIconView icon={entry.icon} />
          ) : undefined,
        ...(entry.disabled ? { disabled: true } : {}),
        ...(entry.disabled && entry.disabledReason
          ? { description: entry.disabledReason }
          : {}),
        ...(entry.web?.ticked ? { checked: true } : {}),
        ...(testId ? { testId } : {}),
        submenu: {
          items: flyout,
          // The web's own subtitle where the wire's says in words what the
          // web shows as a tick.
          value: entry.web?.subtitle ?? entry.subtitle,
          ...(entry.label ? { label: entry.label } : {}),
          ...(flyoutTestId ? { testId: flyoutTestId } : {}),
        },
        ...opening(start),
      });
      return;
    }
    const item = actionItem(entry, start, {});
    if (item) items.push(item);
  };
  entries.forEach((entry) => pushEntry(entry, undefined));
  return items;
}

/**
 * The same drawing for a menu that never has a sub-menu, typed as action
 * rows, so code that edits them (a kit's row menu) can set any action field.
 */
export function menuEntryActionItems(
  entries: readonly MenuEntry[],
  options: MenuEntryDropdownOptions,
): DropdownMenuActionItem[] {
  return menuEntryDropdownItems(entries, options).map((item) => {
    if (item.submenu) {
      throw new Error(
        `menuEntryActionItems: "${item.id ?? ""}" is a sub-menu; draw it with menuEntryDropdownItems`,
      );
    }
    return item;
  });
}
