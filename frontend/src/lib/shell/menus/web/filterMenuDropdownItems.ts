import { menuEntryDropdownItems } from "./dropdownItems";
import { filterMenuChoice } from "../describeFilterMenu";

import type { MenuEntry } from "../menuEntry";
import type { DropdownMenuItem } from "@/components/ui/Controls/DropdownMenu";

// Test ids, never shown.
/* eslint-disable lingui/no-unlocalized-strings */
const TEST_ID = "chat-history-filter-menu";

/**
 * The web drawing of the history filter's description for `DropdownMenu`:
 * each filter a row with its value that opens its choices beside it, the
 * reset an action. Test ids name a row by its key and a choice by its row
 * and value.
 */
export function filterMenuDropdownItems(
  entries: readonly MenuEntry[],
  choose: (id: string) => void,
): DropdownMenuItem[] {
  return menuEntryDropdownItems(entries, {
    choose,
    testIds: (entry, submenu) => {
      if (entry.children) return `${TEST_ID}-row-${entry.id}`;
      if (!submenu) return `${TEST_ID}-${entry.id}`;
      const choice = filterMenuChoice(entry.id);
      const value = choice && "value" in choice ? choice.value : entry.id;
      return `${TEST_ID}-option-${submenu.id}-${value}`;
    },
    submenuTestId: () => `${TEST_ID}-submenu`,
  });
}
/* eslint-enable lingui/no-unlocalized-strings */
