import clsx from "clsx";
import { useState } from "react";

import {
  hasActiveFilters,
  useChatHistoryFilterStore,
} from "@/hooks/chat/store/chatHistoryFilterStore";
import {
  applyFilterMenuChoice,
  describeFilterMenu,
  filterMenuChoice,
} from "@/lib/shell/menus/describeFilterMenu";
import { filterMenuDropdownItems } from "@/lib/shell/menus/web/filterMenuDropdownItems";
import { panelTexts } from "@/lib/shell/panel/panelTexts";
import { useSystemMenu } from "@/lib/shell/systemMenus/useSystemMenu";

import { useChatHistoryFilterMenu } from "./useChatHistoryFilterMenu";
import { Button } from "../Controls/Button";
import { DropdownMenu } from "../Controls/DropdownMenu";
import { FilterSortIcon } from "../icons";

import type {
  ChatHistoryFilterStoreHook,
  ChatHistorySource,
} from "@/hooks/chat/store/chatHistoryFilterStore";

export interface ChatHistoryFilterMenuProps {
  /** Shows the assistant-scoped entries (Type row, group-by-Type option). */
  assistantsEnabled: boolean;
  /**
   * Shows the "Delegated runs" row. Composes with `assistantsEnabled`: a
   * deployment without assistants has no delegation either.
   */
  delegationEnabled: boolean;
  /**
   * Sources chats can come from in this deployment. The "Source" row shows
   * only when one of them is an integration (anything besides the web app and
   * older chats).
   */
  availableSources?: readonly ChatHistorySource[];
  className?: string;
  /**
   * Filter store instance the menu reads and writes. Defaults to the web
   * sidebar's singleton; surfaces with their own persistence (the add-in
   * drawer) pass their own. Must stay the same instance for the component's
   * lifetime.
   */
  store?: ChatHistoryFilterStoreHook;
}

const EMPTY_SOURCES: readonly ChatHistorySource[] = [];

/**
 * Filter/sort menu for the sidebar chat list: a sliders trigger opening a
 * small menu of sub-menu rows (Type / Status / Group by) plus a reset action.
 * One description draws it twice: as the app's system menu where it offers
 * one, and otherwise as the shared `DropdownMenu`, whose sub-menu rows open
 * their choices beside them.
 */
export function ChatHistoryFilterMenu({
  assistantsEnabled,
  delegationEnabled,
  availableSources = EMPTY_SOURCES,
  className,
  store = useChatHistoryFilterStore,
}: ChatHistoryFilterMenuProps) {
  const [isOpen, setIsOpen] = useState(false);
  const filterCapabilities = {
    assistantsEnabled,
    delegationEnabled,
    availableSources,
  };
  const { filters, setters, pick } = useChatHistoryFilterMenu(
    filterCapabilities,
    store,
  );

  const description = describeFilterMenu(filters, filterCapabilities);
  const nativeMenu = useSystemMenu({
    id: "chat-history-filter",
    mode: "show",
    entries: description,
    onChoose: pick,
    onToggle: pick,
  });
  // A web pick flips a source as its row shows it; the app's toggles say
  // which way, so those go through `pick`.
  const items = filterMenuDropdownItems(description, (id) => {
    const choice = filterMenuChoice(id);
    if (choice) applyFilterMenuChoice(choice, setters);
  });

  return (
    <DropdownMenu
      items={items}
      nativeMenu={nativeMenu}
      dataUi="chat-history-filter-menu"
      preferredOrientation={{ vertical: "bottom", horizontal: "right" }}
      onOpenChange={setIsOpen}
      renderTrigger={(triggerProps) => (
        <Button
          {...triggerProps}
          variant="sidebar-icon"
          size="sm"
          aria-label={panelTexts.filter()}
          data-testid="chat-history-filter-menu-trigger"
          className={clsx(
            "relative",
            isOpen &&
              "bg-[var(--theme-shell-sidebar-hover)] text-theme-fg-primary",
            className,
          )}
          icon={<FilterSortIcon className="size-4" />}
        >
          {hasActiveFilters(filters) && (
            <span
              aria-hidden="true"
              data-testid="chat-history-filter-menu-active-indicator"
              className="absolute right-0.5 top-0.5 size-1.5 rounded-full bg-theme-action-primary-bg"
            />
          )}
        </Button>
      )}
    />
  );
}
