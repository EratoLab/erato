import { t } from "@lingui/core/macro";
import clsx from "clsx";
import {
  useState,
  useRef,
  useCallback,
  useId,
  useMemo,
  memo,
  useEffect,
  Fragment,
} from "react";

import { useRovingMenuFocus } from "@/hooks/ui/useRovingMenuFocus";
import { useKeyboard } from "@/hooks/useKeyboard";

import { AnchoredPopover } from "./AnchoredPopover";
import { Button } from "./Button";
import {
  DROPDOWN_OPTION_SELECTOR,
  DROPDOWN_ROW_SELECTOR,
  DropdownSubmenuPanel,
  useDropdownSubmenu,
} from "./DropdownSubmenu";
import {
  PopoverChrome,
  PopoverSectionHeader,
  PopoverSeparator,
} from "./PopoverPanel";
import { Row } from "./Row";
import { ConfirmationDialog } from "../Modal/ConfirmationDialog";
import { MoreVertical, CheckIcon, ChevronRightIcon } from "../icons";

import type { AnchoredPopoverTriggerProps } from "./AnchoredPopover";
import type { ButtonGeometry, ButtonVariant } from "./Button";
import type { DropdownSubmenuState } from "./DropdownSubmenu";
import type { NativeMenu } from "@/lib/shell/systemMenus/useSystemMenu";
import type React from "react";

/** What every row shares, whether it acts or opens a sub-menu. */
interface DropdownMenuItemBase {
  id?: string;
  label: React.ReactNode;
  icon?: React.ReactNode;
  disabled?: boolean;
  testId?: string;
  /** Optional secondary muted line under the label. */
  description?: React.ReactNode;
  /** Limit the description to two lines with an ellipsis. */
  truncateDescription?: boolean;
  /** Group label rendered above this row, opening a new section. */
  sectionHeader?: React.ReactNode;
  /**
   * Open a new section with a divider above this row and no label. Ignored on
   * the first row; `sectionHeader` draws its own divider.
   */
  separatorBefore?: boolean;
}

/** A row that does something when picked. */
export interface DropdownMenuActionItem extends DropdownMenuItemBase {
  onClick: () => void;
  variant?: "default" | "danger";
  shortcut?: string;
  confirmAction?: boolean;
  confirmTitle?: string;
  confirmMessage?: string;
  confirmButtonVariant?: ButtonVariant;
  /**
   * Button labels of the confirmation. Needed when the row's own action is
   * itself "Cancel", which the dialog's default dismiss label would echo.
   */
  confirmButtonText?: string;
  confirmCancelButtonText?: string;
  /**
   * A tick at the row's end. Without `checkable` it is only a mark and the
   * row stays a `menuitem`; with it the row states itself as checked.
   */
  checked?: boolean;
  /**
   * The row is one choice of several (`radio`, a `menuitemradio`) or an
   * on/off switch (`checkbox`, a `menuitemcheckbox`), and says so with
   * `aria-checked`; its tick has a place whether on or off, so a column of
   * choices stays aligned.
   */
  checkable?: "radio" | "checkbox";
  /**
   * Skip the close delay. Required of any row that opens a dialog, so the menu
   * is gone before the dialog takes focus instead of lingering over it.
   */
  closesImmediately?: boolean;
  /** Keep this menu open after selection; confirmation and dialogs still close it. */
  keepOpenOnSelect?: boolean;
  submenu?: never;
}

/**
 * The choices a sub-menu row opens beside itself. One level deep: its rows
 * act, they do not open further sub-menus. A pick closes the whole menu
 * unless the row keeps it open.
 */
export interface DropdownSubmenu {
  items: DropdownMenuActionItem[];
  /** The current value, shown muted at the row's end before its chevron. */
  value?: React.ReactNode;
  /** The flyout's accessible name; defaults to the row's label where that is text. */
  label?: string;
  /** Test id of the flyout panel. */
  testId?: string;
}

/**
 * A row that opens a sub-menu: on hover, click, or ArrowRight. It has none of
 * an action row's own fields, declared absent so code that reads one off any
 * `DropdownMenuItem` (a kit's, a conformance check's) still compiles.
 */
export type DropdownMenuSubmenuItem = DropdownMenuItemBase & {
  submenu: DropdownSubmenu;
  /**
   * A tick beside the label: the row's subject is the chosen one (the
   * selected model, whose sub-menu holds its levels). A mark, not state; the
   * row stays a `menuitem` that opens its sub-menu.
   */
  checked?: boolean;
} & {
  [Field in Exclude<
    keyof DropdownMenuActionItem,
    keyof DropdownMenuItemBase | "submenu" | "checked"
  >]?: never;
};

export type DropdownMenuItem = DropdownMenuActionItem | DropdownMenuSubmenuItem;

export interface DropdownMenuProps {
  items: DropdownMenuItem[];
  className?: string;
  align?: "left" | "right";
  triggerIcon?: React.ReactNode;
  triggerButtonVariant?: ButtonVariant;
  /** Geometry of the trigger button; "icon" yields a square, centered control. */
  triggerButtonGeometry?: ButtonGeometry;
  triggerButtonClassName?: string;
  /**
   * Accessible name of the trigger. A trigger that shows a value (a group's
   * common decision) names itself after that value; the default names the
   * bare kebab.
   */
  triggerAriaLabel?: string;
  id?: string;
  preferredOrientation?: {
    vertical: "top" | "bottom";
    horizontal: "left" | "right";
  };
  matchContentWidth?: boolean;
  noWrapItems?: boolean;
  autoFocusFirstItem?: boolean;
  /** Callback fired when dropdown open state changes */
  onOpenChange?: (isOpen: boolean) => void;
  /** Panel theme hook; override to keep a menu out of the family's rules. */
  dataUi?: string;
  /** The host app's system menu for the same entries; see AnchoredPopover. */
  nativeMenu?: NativeMenu;
  /**
   * Draw the trigger yourself instead of the default Button, for a trigger
   * that carries more than an icon (a badge, its own variant). Spread
   * `triggerProps` onto the button: they wire it to the menu.
   */
  renderTrigger?: (
    triggerProps: AnchoredPopoverTriggerProps,
    state: { isOpen: boolean },
  ) => React.ReactNode;
}

// Navigable rows for roving focus and initial keyboard focus: the menu's own
// rows while no flyout is open, only the flyout's while one is, so the arrow
// keys never jump between the two levels. Natively-disabled rows are skipped.
// Keyed on markers this menu sets and not on Row's `data-row-item`, which
// cannot tell the levels apart.

/** Which level a row belongs to: the menu's own, or an open flyout's. */
type RowLevel = "menu" | "flyout";

const levelMarker = (level: RowLevel) =>
  level === "menu"
    ? { "data-dropdown-row": "" }
    : { "data-dropdown-option": "" };

function ItemLabel({
  item,
  noWrap,
}: {
  item: DropdownMenuItemBase;
  noWrap: boolean;
}) {
  return (
    <span className={clsx("min-w-0 flex-1", noWrap && "whitespace-nowrap")}>
      {item.description ? (
        <>
          <span className="block">{item.label}</span>
          {/* Descriptions wrap by default; callers can request a two-line limit.
              The cap keeps a wordy description from widening every row. */}
          <span
            className={clsx(
              "max-w-[36ch] whitespace-normal break-words text-xs font-normal text-theme-fg-muted",
              item.truncateDescription ? "line-clamp-2" : "block",
            )}
          >
            {item.description}
          </span>
        </>
      ) : (
        item.label
      )}
    </span>
  );
}

const MenuItem = memo(
  ({
    item,
    onSelect,
    noWrap = false,
    level,
    onPointerEnter,
  }: {
    item: DropdownMenuActionItem;
    onSelect: (e: React.MouseEvent) => void;
    noWrap?: boolean;
    level: RowLevel;
    onPointerEnter?: () => void;
  }) => {
    const checkable = item.checkable;
    return (
      <Row
        variant="menu"
        tone={item.variant === "danger" ? "error" : "neutral"}
        className={noWrap ? "whitespace-nowrap" : undefined}
        onClick={onSelect}
        disabled={item.disabled}
        // A choice that is unavailable stays in the arrow-key walk, so a
        // keyboard user still meets it and hears why.
        disabledMode={checkable ? "aria" : "native"}
        role={
          checkable === "radio"
            ? "menuitemradio"
            : checkable === "checkbox"
              ? "menuitemcheckbox"
              : "menuitem"
        }
        checked={checkable ? item.checked === true : undefined}
        tabIndex={-1}
        data-testid={item.testId}
        onPointerEnter={onPointerEnter}
        {...levelMarker(level)}
        leading={
          item.icon && (
            <span className="size-4 shrink-0" aria-hidden="true">
              {item.icon}
            </span>
          )
        }
        // A shortcut and a check are both end-of-row marks, and Row hands the
        // end of the row to one node. Without `checkable`, `checked` is a tick
        // and not state: the row stays a `menuitem`, on which `aria-checked`
        // would be invalid. A checkable row always holds its tick's place.
        trailing={
          item.shortcut || item.checked || checkable ? (
            <>
              {item.shortcut && (
                <span className="text-xs text-theme-fg-muted">
                  {item.shortcut}
                </span>
              )}
              {(item.checked === true || checkable !== undefined) && (
                <span
                  className={clsx(
                    "text-theme-fg-primary",
                    !item.checked && "opacity-0",
                  )}
                >
                  <CheckIcon className="size-4" />
                </span>
              )}
            </>
          ) : undefined
        }
      >
        <ItemLabel item={item} noWrap={noWrap} />
      </Row>
    );
  },
);

// eslint-disable-next-line lingui/no-unlocalized-strings
MenuItem.displayName = "MenuItem";

/** A row that opens its sub-menu beside it, showing the current value. */
function SubmenuRow({
  item,
  itemKey,
  submenu,
}: {
  item: DropdownMenuSubmenuItem;
  itemKey: string;
  submenu: DropdownSubmenuState;
}) {
  return (
    <Row
      variant="menu"
      ref={submenu.rowRef(itemKey)}
      role="menuitem"
      aria-haspopup="menu"
      // Row keeps an expanded row lit for as long as its flyout is up.
      expanded={submenu.openKey === itemKey}
      disabled={item.disabled}
      tabIndex={-1}
      data-testid={item.testId}
      data-dropdown-row=""
      data-dropdown-submenu={itemKey}
      onClick={() => submenu.clickRow(itemKey)}
      onPointerEnter={() => submenu.hoverRow(itemKey)}
      onPointerLeave={submenu.hoverAway}
      leading={
        item.icon && (
          <span className="size-4 shrink-0" aria-hidden="true">
            {item.icon}
          </span>
        )
      }
      trailing={
        <ChevronRightIcon className="size-3 shrink-0 text-theme-fg-muted" />
      }
    >
      {/* One line, as the sidebar filter's rows: a long label truncates
          before the value does. */}
      <span className="flex min-w-0 flex-1 items-center gap-2">
        <span className="min-w-0 truncate">{item.label}</span>
        {item.checked && (
          <span className="shrink-0 text-theme-fg-primary">
            <CheckIcon className="size-4" />
          </span>
        )}
      </span>
      {item.submenu.value != null && (
        <span className="min-w-0 max-w-48 shrink truncate text-xs text-theme-fg-muted">
          {item.submenu.value}
        </span>
      )}
    </Row>
  );
}

interface ItemSection<T> {
  key: string;
  header?: React.ReactNode;
  items: { item: T; index: number }[];
}

/** Runs of rows, each opened by a `sectionHeader` or `separatorBefore`. */
function sectionsOf<T extends DropdownMenuItemBase>(
  items: readonly T[],
): ItemSection<T>[] {
  const grouped: ItemSection<T>[] = [];
  items.forEach((item, index) => {
    const isNewSection =
      grouped.length === 0 ||
      item.sectionHeader != null ||
      item.separatorBefore === true;
    if (isNewSection) {
      grouped.push({
        key: item.id ?? String(index),
        header: item.sectionHeader,
        items: [],
      });
    }
    grouped[grouped.length - 1].items.push({ item, index });
  });
  return grouped;
}

/**
 * The runs drawn with their dividers and headers. A labelled run is a group,
 * not just a styled line: without the wrapper the label is orphan text a
 * menu reader never reaches.
 */
function Sections<T extends DropdownMenuItemBase>({
  sections,
  idPrefix,
  renderRow,
}: {
  sections: ItemSection<T>[];
  idPrefix: string;
  renderRow: (item: T, index: number) => React.ReactNode;
}) {
  return (
    <>
      {sections.map((section, sectionIndex) => {
        const rows = section.items.map(({ item, index }) =>
          renderRow(item, index),
        );
        if (section.header == null) {
          return (
            <Fragment key={section.key}>
              {sectionIndex > 0 && <PopoverSeparator />}
              {rows}
            </Fragment>
          );
        }
        // eslint-disable-next-line lingui/no-unlocalized-strings -- internal DOM id suffix
        const headerId = `${idPrefix}-section-${sectionIndex}`;
        return (
          <Fragment key={section.key}>
            {sectionIndex > 0 && <PopoverSeparator />}
            <div role="group" aria-labelledby={headerId}>
              <PopoverSectionHeader id={headerId}>
                {section.header}
              </PopoverSectionHeader>
              {rows}
            </div>
          </Fragment>
        );
      })}
    </>
  );
}

const isSubmenuItem = (
  item: DropdownMenuItem,
): item is DropdownMenuSubmenuItem => item.submenu !== undefined;

const itemKeyOf = (item: DropdownMenuItem, index: number) =>
  item.id ?? String(index);

export const DropdownMenu = memo(
  ({
    items,
    className,
    align = "right",
    triggerIcon = <MoreVertical className="size-4" />,
    triggerButtonVariant = "ghost",
    triggerButtonGeometry,
    triggerButtonClassName,
    triggerAriaLabel,
    id,
    preferredOrientation,
    matchContentWidth = false,
    noWrapItems = false,
    autoFocusFirstItem = true,
    onOpenChange,
    dataUi = "dropdown-panel",
    nativeMenu,
    renderTrigger,
  }: DropdownMenuProps) => {
    const [isOpen, setIsOpenState] = useState(false);

    // Custom setIsOpen that also calls onOpenChange
    const setIsOpen = useCallback(
      (open: boolean) => {
        setIsOpenState(open);
        onOpenChange?.(open);
      },
      [onOpenChange],
    );
    const [isProcessingClick, setIsProcessingClick] = useState(false);
    const clickTimeoutRef = useRef<NodeJS.Timeout | undefined>(undefined);
    const menuRef = useRef<HTMLDivElement>(null);
    const baseId = useId();
    const [confirmingItem, setConfirmingItem] =
      useState<DropdownMenuActionItem | null>(null);

    const hasSubmenus = items.some(isSubmenuItem);
    const submenu = useDropdownSubmenu({
      panelRef: menuRef,
      menuOpen: isOpen,
    });

    const closeMenu = useCallback(() => {
      if (isProcessingClick) return;
      // Escape inside a flyout closes the flyout alone; the panel's own key
      // handler does that, after this native listener has run.
      if (submenu.isOpen()) return;
      setIsOpen(false);
    }, [isProcessingClick, setIsOpen, submenu]);

    const handleMenuItemClick = useCallback(
      (item: DropdownMenuActionItem, e: React.MouseEvent) => {
        e.preventDefault();
        e.stopPropagation();

        // A choice that is unavailable but still in the arrow-key walk.
        if (item.disabled) return;

        // If confirmation is needed, set the state and return
        if (item.confirmAction) {
          setConfirmingItem(item);
          setIsOpen(false); // Close the dropdown immediately
          return;
        }

        if (item.closesImmediately) {
          setIsOpen(false);
          item.onClick();
          return;
        }

        if (item.keepOpenOnSelect) {
          item.onClick();
          return;
        }

        // Original behavior for non-confirmable items
        setIsProcessingClick(true);
        if (clickTimeoutRef.current) {
          clearTimeout(clickTimeoutRef.current);
        }

        try {
          item.onClick();
        } finally {
          // Close menu slightly delayed for non-confirm items, so a selection
          // stays visible for a beat (the tick moves) before it goes.
          clickTimeoutRef.current = setTimeout(() => {
            setIsProcessingClick(false);
            setIsOpen(false);
          }, 100);
        }
      },
      [setIsOpen], // Dependencies: setConfirmingItem, setIsProcessingClick are implicit via scope
    );

    const handleConfirmAction = useCallback(() => {
      if (confirmingItem) {
        // We might want setIsProcessingClick around this if onClick is async
        confirmingItem.onClick(); // Execute the original action
        setConfirmingItem(null); // Close the confirmation dialog
        setIsOpen(false); // Close the dropdown menu
      }
    }, [confirmingItem, setIsOpen]);

    const handleCancelConfirm = useCallback(() => {
      setConfirmingItem(null); // Just close the confirmation dialog
    }, []);

    const sections = useMemo(() => sectionsOf(items), [items]);

    // ArrowUp/Down/Home/End roving nav across enabled items (WAI-ARIA
    // menu-button pattern). Escape-close + focus-return live in AnchoredPopover;
    // we keep Escape here too so closeMenu can guard against an in-flight click.
    useRovingMenuFocus({
      containerRef: menuRef,
      enabled: isOpen,
      itemSelector: submenu.openKey
        ? DROPDOWN_OPTION_SELECTOR
        : DROPDOWN_ROW_SELECTOR,
    });

    useKeyboard({
      target: menuRef,
      enabled: isOpen,
      onEscape: closeMenu,
    });

    useEffect(() => {
      return () => {
        if (clickTimeoutRef.current) {
          clearTimeout(clickTimeoutRef.current);
        }
      };
    }, []);

    const openItemIndex = submenu.openKey
      ? items.findIndex(
          (item, index) => itemKeyOf(item, index) === submenu.openKey,
        )
      : -1;
    const openItem = openItemIndex >= 0 ? items[openItemIndex] : undefined;
    const openSubmenu =
      openItem && isSubmenuItem(openItem) ? openItem : undefined;

    return (
      <>
        <AnchoredPopover
          id={id}
          isOpen={isOpen}
          onOpenChange={setIsOpen}
          nativeMenu={nativeMenu}
          className={className}
          role="menu"
          ariaHasPopup="menu"
          preferredOrientation={{
            vertical: preferredOrientation?.vertical ?? "bottom",
            horizontal: preferredOrientation?.horizontal ?? align,
          }}
          initialFocusSelector={
            autoFocusFirstItem ? DROPDOWN_ROW_SELECTOR : undefined
          }
          panelRef={menuRef}
          width={matchContentWidth ? "content" : "min"}
          dataUi={dataUi}
          trigger={(triggerProps) =>
            renderTrigger ? (
              renderTrigger(triggerProps, { isOpen })
            ) : (
              <Button
                ref={triggerProps.ref}
                id={triggerProps.id}
                type={triggerProps.type}
                size="sm"
                variant={triggerButtonVariant}
                geometry={triggerButtonGeometry}
                onClick={triggerProps.onClick}
                onKeyDown={triggerProps.onKeyDown}
                className={clsx(
                  "flex min-w-fit items-center justify-center",
                  triggerButtonClassName,
                )}
                aria-label={triggerAriaLabel ?? t`Open menu`}
                aria-expanded={triggerProps["aria-expanded"]}
                aria-haspopup={triggerProps["aria-haspopup"]}
                aria-controls={triggerProps["aria-controls"]}
              >
                {triggerIcon}
              </Button>
            )
          }
        >
          {/* With sub-menus, one unpositioned wrapper holds the rows and the
              flyout, so keydown from either bubbles here and the flyout's
              absolute coordinates resolve against the popover panel, matching
              the rows' offsetTop. It must not scroll then: offsetTop ignores an
              ancestor's scrollTop, so scrolled rows would drift away from the
              flyout anchored to them. */}
          <PopoverChrome
            column={false}
            scroll={!hasSubmenus}
            // eslint-disable-next-line lingui/no-unlocalized-strings -- theming hook name
            dataUi={`${dataUi}-content`}
            onKeyDown={hasSubmenus ? submenu.onPanelKeyDown : undefined}
          >
            <Sections
              sections={sections}
              idPrefix={baseId}
              renderRow={(item, index) => {
                const key = itemKeyOf(item, index);
                if (isSubmenuItem(item)) {
                  return (
                    <SubmenuRow
                      key={key}
                      item={item}
                      itemKey={key}
                      submenu={submenu}
                    />
                  );
                }
                return (
                  <MenuItem
                    key={key}
                    item={item}
                    level="menu"
                    noWrap={noWrapItems}
                    onPointerEnter={hasSubmenus ? submenu.hoverAway : undefined}
                    onSelect={(e: React.MouseEvent) =>
                      handleMenuItemClick(item, e)
                    }
                  />
                );
              }}
            />
            {openSubmenu && (
              <DropdownSubmenuPanel
                state={submenu}
                // eslint-disable-next-line lingui/no-unlocalized-strings -- theming hook name
                dataUi={`${dataUi}-submenu`}
                testId={openSubmenu.submenu.testId}
                label={
                  openSubmenu.submenu.label ??
                  (typeof openSubmenu.label === "string"
                    ? openSubmenu.label
                    : undefined)
                }
              >
                <Sections
                  sections={sectionsOf(openSubmenu.submenu.items)}
                  // eslint-disable-next-line lingui/no-unlocalized-strings -- internal DOM id suffix
                  idPrefix={`${baseId}-flyout`}
                  renderRow={(item, index) => (
                    <MenuItem
                      key={item.id ?? String(index)}
                      item={item}
                      level="flyout"
                      noWrap={noWrapItems}
                      onSelect={(e: React.MouseEvent) =>
                        handleMenuItemClick(item, e)
                      }
                    />
                  )}
                />
              </DropdownSubmenuPanel>
            )}
          </PopoverChrome>
        </AnchoredPopover>

        {/* Render Confirmation Dialog if needed */}
        {confirmingItem && (
          <ConfirmationDialog
            isOpen={true}
            onClose={handleCancelConfirm}
            onConfirm={handleConfirmAction}
            title={confirmingItem.confirmTitle ?? t`Confirm Action`}
            message={
              confirmingItem.confirmMessage ??
              t`Are you sure you want to proceed?`
            }
            confirmButtonVariant={
              confirmingItem.confirmButtonVariant ??
              (confirmingItem.variant === "danger" ? "danger" : "primary")
            }
            confirmButtonText={confirmingItem.confirmButtonText}
            cancelButtonText={confirmingItem.confirmCancelButtonText}
          />
        )}
      </>
    );
  },
);

// eslint-disable-next-line lingui/no-unlocalized-strings
DropdownMenu.displayName = "DropdownMenu";
