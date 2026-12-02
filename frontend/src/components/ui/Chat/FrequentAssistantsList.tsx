import { skipToken } from "@tanstack/react-query";
import { memo } from "react";
import { useNavigate } from "react-router-dom";

import {
  assistantMenuLabel,
  sidebarAssistants,
  useAssistantPins,
} from "@/hooks/useAssistantPins";
import { useFrequentAssistants } from "@/lib/generated/v1betaApi/v1betaApiComponents";
import { getAssistantUrl } from "@/utils/chat/urlUtils";
import { createLogger } from "@/utils/debugLogger";

import { DropdownMenu } from "../Controls/DropdownMenu";
import { SpinnerIcon } from "../Feedback/SpinnerIcon";

const logger = createLogger("UI", "FrequentAssistantsList");

/** How many the list shows; the panel asks the same, so both share one query. */
export const FREQUENT_ASSISTANTS_LIMIT = 5;

export interface FrequentAssistantsListProps {
  /** Callback when an assistant is clicked to start a new chat */
  onAssistantSelect?: (assistantId: string) => void;
  /** Maximum number of assistants to display */
  limit?: number;
  showRecent?: boolean;
  /** Whether to render a divider after the list content */
  showBottomDivider?: boolean;
}

/**
 * FrequentAssistantsList component
 *
 * Displays frequently used assistants in the sidebar.
 * Clicking an assistant starts a new chat with that assistant's configuration.
 */
export const FrequentAssistantsList = memo<FrequentAssistantsListProps>(
  ({
    onAssistantSelect,
    limit = FREQUENT_ASSISTANTS_LIMIT,
    showBottomDivider = false,
    showRecent = true,
  }) => {
    const navigate = useNavigate();

    const { pins, menu, open } = useAssistantPins();
    const { data, isLoading } = useFrequentAssistants(
      showRecent
        ? {
            queryParams: { limit: limit + pins.length },
          }
        : skipToken,
    );
    const assistants = sidebarAssistants(
      pins,
      showRecent ? (data?.assistants ?? []) : [],
      limit,
    );

    // Handle assistant click - navigate to assistant's chat space
    const handleAssistantClick = (assistantId: string) => {
      logger.log(
        "[ASSISTANTS_FLOW] Assistant clicked, navigating to chat space:",
        assistantId,
      );
      if (onAssistantSelect) {
        onAssistantSelect(assistantId);
        return;
      }
      navigate(getAssistantUrl(assistantId));
    };

    // If there is no content, render nothing (prevents extra separators)
    const hasVisibleContent = isLoading || assistants.length > 0;
    if (!hasVisibleContent) {
      return null;
    }

    return (
      <>
        {/* Loading state */}
        {isLoading && (
          <div className="flex justify-center py-4">
            <SpinnerIcon size="md" />
          </div>
        )}

        {assistants.map((assistant) => (
          <div key={assistant.id} className="flex items-center py-1">
            <button
              type="button"
              className="sidebar-label-col-geometry min-w-0 flex-1 truncate rounded-[var(--theme-radius-control)] py-2 pr-3 text-left font-medium text-theme-fg-primary hover:bg-theme-bg-hover"
              title={assistant.name}
              onClick={() => void open(assistant.id, handleAssistantClick)}
            >
              {assistant.name}
            </button>
            <DropdownMenu
              triggerAriaLabel={assistantMenuLabel(assistant.name)}
              items={menu(assistant.id).items}
            />
          </div>
        ))}

        {showBottomDivider && (
          <div className="my-1 border-t border-theme-border transition-opacity duration-200" />
        )}
      </>
    );
  },
);

// eslint-disable-next-line lingui/no-unlocalized-strings
FrequentAssistantsList.displayName = "FrequentAssistantsList";
