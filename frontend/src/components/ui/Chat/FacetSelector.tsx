import { t } from "@lingui/core/macro";
import clsx from "clsx";
import { useCallback, useMemo, useState } from "react";

import { Button } from "@/components/ui/Controls/Button";

import { DropdownMenu } from "../Controls/DropdownMenu";
import { AtSignIcon, ChevronDownIcon, ResolvedIcon, ToolsIcon } from "../icons";
import { isAddMenuPageItem, isAddMenuToolItem } from "./ChatInputAddMenu";
import { getFacetDisplayName } from "./facetDisplayName";

import type { AddMenuSection } from "./ChatInputAddMenu";
import type { DropdownMenuItem } from "../Controls/DropdownMenu";
import type { FacetInfo } from "@/lib/generated/v1betaApi/v1betaApiSchemas";

interface FacetSelectorProps {
  facets: FacetInfo[];
  selectedFacetIds: string[];
  onSelectionChange: (selectedFacetIds: string[]) => void;
  onlySingleFacet: boolean;
  /** Default for facets that do not set `show_indicator_with_display_name`. */
  showFacetIndicatorWithDisplayName: boolean;
  /** Keep the dropdown open after toggling facets or connectors. */
  keepOpenOnSelect?: boolean;
  /**
   * Extra group appended below the tools — the same section the mobile "+"
   * menu renders, so both hosts offer the same row into the assistant dialog.
   */
  assistantSection?: AddMenuSection;
  /**
   * The connectors row (its summary, opening the connectors dialog) rendered
   * between the facets and the assistants — again the same section the "+"
   * menu shows.
   */
  mcpToolsSection?: AddMenuSection;
  /** Disable the whole control (composer lock). */
  disabled?: boolean;
  /**
   * Extra gate for the facet rows alone (enforced facet settings). The
   * assistants and connectors groups stay live: a chat whose tools are
   * locked may still delegate or pause writes.
   */
  toolsDisabled?: boolean;
  className?: string;
}

export { getFacetDisplayName };

export const FacetSelector = ({
  facets,
  selectedFacetIds,
  onSelectionChange,
  onlySingleFacet,
  showFacetIndicatorWithDisplayName,
  keepOpenOnSelect = false,
  assistantSection,
  mcpToolsSection,
  disabled = false,
  toolsDisabled = false,
  className = "",
}: FacetSelectorProps) => {
  // Keep this! Meant as placeholder for docs.
  const _facetDisplayNameMarker = t`facets.<facet-id>.displayName`;
  const [isDropdownOpen, setIsDropdownOpen] = useState(false);

  const selectedFacetIdsSet = useMemo(
    () => new Set(selectedFacetIds),
    [selectedFacetIds],
  );

  const selectedFacets = useMemo(() => {
    return facets.filter((facet) => selectedFacetIdsSet.has(facet.id));
  }, [facets, selectedFacetIdsSet]);

  const toggleFacetSelection = useCallback(
    (facetId: string) => {
      if (disabled || toolsDisabled) {
        return;
      }

      if (selectedFacetIdsSet.has(facetId)) {
        onSelectionChange(selectedFacetIds.filter((id) => id !== facetId));
        return;
      }

      if (onlySingleFacet) {
        onSelectionChange([facetId]);
        return;
      }

      const nextSelectedFacetIdsSet = new Set(selectedFacetIds);
      nextSelectedFacetIdsSet.add(facetId);

      // Keep output in backend-provided facet order.
      onSelectionChange(
        facets
          .map((facet) => facet.id)
          .filter((id) => nextSelectedFacetIdsSet.has(id)),
      );
    },
    [
      disabled,
      toolsDisabled,
      facets,
      onSelectionChange,
      onlySingleFacet,
      selectedFacetIds,
      selectedFacetIdsSet,
    ],
  );

  const dropdownItems: DropdownMenuItem[] = useMemo(() => {
    const facetItems = facets.map((facet) => {
      return {
        id: facet.id,
        label: getFacetDisplayName(facet),
        icon: <ResolvedIcon iconId={facet.icon} className="size-4" />,
        onClick: () => toggleFacetSelection(facet.id),
        keepOpenOnSelect,
        checked: selectedFacetIdsSet.has(facet.id),
        disabled: toolsDisabled,
      };
    });

    const items: DropdownMenuItem[] = [...facetItems];
    for (const section of [mcpToolsSection, assistantSection]) {
      if (!section) {
        continue;
      }
      // The group label is only worth a row when there is something above it
      // to separate the group from; a group without one gets a divider.
      section.items.forEach((item, index) => {
        // These sections hold actions and toggles; a page has no place here.
        if (isAddMenuPageItem(item)) return;
        const opensGroup = index === 0 && items.length > 0;
        const sectionHeader = opensGroup ? section.header : undefined;
        const separatorBefore = opensGroup && section.header == null;
        items.push(
          isAddMenuToolItem(item)
            ? {
                id: item.id,
                label: item.label,
                description: item.description,
                icon: item.icon,
                onClick: item.onToggle,
                keepOpenOnSelect,
                checked: item.checked,
                disabled: item.disabled,
                sectionHeader,
                separatorBefore,
              }
            : {
                id: item.id,
                label: item.label,
                description: item.description,
                icon: item.icon,
                truncateDescription: item.truncateDescription,
                onClick: item.onSelect,
                disabled: item.disabled,
                closesImmediately: item.closesImmediately,
                sectionHeader,
                separatorBefore,
              },
        );
      });
    }
    return items;
  }, [
    assistantSection,
    facets,
    mcpToolsSection,
    keepOpenOnSelect,
    selectedFacetIdsSet,
    toggleFacetSelection,
    toolsDisabled,
  ]);

  if (facets.length === 0 && !assistantSection && !mcpToolsSection) {
    return null;
  }

  // Without facets or connectors the control carries assistants alone, so the
  // trigger has to say so — the delegation surface must stay reachable on a
  // facet-less deployment.
  const isAssistantsOnly = facets.length === 0 && !mcpToolsSection;
  // Locked tools leave the menu worth opening only for the injected groups;
  // with none every row is dead, so the trigger goes inert instead.
  const isMenuInert =
    disabled || (toolsDisabled && !assistantSection && !mcpToolsSection);

  return (
    <div
      className={clsx(
        "flex items-center gap-1",
        isMenuInert && "cursor-not-allowed opacity-50",
        className,
      )}
    >
      <div className={clsx(isMenuInert && "pointer-events-none")}>
        <DropdownMenu
          items={dropdownItems}
          align="right"
          onOpenChange={setIsDropdownOpen}
          matchContentWidth
          noWrapItems
          triggerIcon={
            <div className="flex items-center gap-1 px-2">
              {isAssistantsOnly ? (
                <AtSignIcon className="size-4" />
              ) : (
                <ToolsIcon className="size-4" />
              )}
              <span className="text-sm font-medium">
                {isAssistantsOnly
                  ? t({
                      id: "chatInput.mentions.sectionHeader",
                      message: "Assistants",
                    })
                  : t`Tools`}
              </span>
              <ChevronDownIcon
                className={clsx(
                  "size-3 shrink-0 text-[var(--theme-fg-secondary)] transition-transform duration-200",
                  isDropdownOpen && "rotate-180",
                )}
              />
            </div>
          }
          id="facet-selector-dropdown"
        />
      </div>

      <div className="flex items-center gap-1">
        {selectedFacets.map((facet) => {
          const facetDisplayName = getFacetDisplayName(facet);
          const showDisplayName =
            facet.show_indicator_with_display_name ??
            showFacetIndicatorWithDisplayName;

          return (
            <Button
              key={facet.id}
              type="button"
              variant="ghost"
              size="sm"
              disabled={disabled || toolsDisabled}
              onClick={() => toggleFacetSelection(facet.id)}
              icon={<ResolvedIcon iconId={facet.icon} className="size-4" />}
              data-testid={`selected-facet-${facet.id}`}
              aria-label={t({
                id: "chat.facetSelector.deselectFacet.title",
                message: `Deselect ${facetDisplayName}`,
              })}
              title={t({
                id: "chat.facetSelector.deselectFacet.title",
                message: `Deselect ${facetDisplayName}`,
              })}
              className={clsx(
                "max-w-[180px] border border-transparent bg-theme-bg-secondary px-2 hover:bg-theme-bg-hover",
                showDisplayName && "gap-1",
              )}
            >
              {showDisplayName && (
                <span className="truncate text-xs font-medium">
                  {facetDisplayName}
                </span>
              )}
            </Button>
          );
        })}
      </div>
    </div>
  );
};
