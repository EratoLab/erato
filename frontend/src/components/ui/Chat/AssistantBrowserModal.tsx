import { t } from "@lingui/core/macro";
import clsx from "clsx";
import { useCallback, useMemo, useState } from "react";

import { Input } from "@/components/ui/Input/Input";
import { useFuzzySearch } from "@/hooks/search/useFuzzySearch";
import { useIsNarrowTouchScreen } from "@/hooks/useResponsive";

import { assistantPickRowProps } from "./AssistantPickRowParts";
import { Card } from "../Container/Card";
import { Row } from "../Controls/Row";
import { ModalBase } from "../Modal/ModalBase";

import type { AssistantToolsMenuDescriptionDisplay } from "@/app/env";
import type { MentionableAssistant } from "@/hooks/chat/useMentionableAssistants";
import type React from "react";

// Descriptions are searched only where they are shown, so a match is always
// on text the user can see.
const NAME_KEYS = ["name"];
const NAME_AND_DESCRIPTION_KEYS = ["name", "description"];

// No fill of its own — the well sits on the modal shell. The inset is off the
// size scale and is what publishes the concentric corner the rows read.
const WELL_CARD_STYLE = {
  "--card-bg": "transparent",
  // eslint-disable-next-line lingui/no-unlocalized-strings
  "--card-inset": "0.25rem",
} as React.CSSProperties;

export interface AssistantBrowserModalProps {
  isOpen: boolean;
  onClose: (reason: "dismiss" | "select") => void;
  assistants: MentionableAssistant[];
  /**
   * The ones the user turns to most, listed first while nothing is searched;
   * the same list the "@" picker opens with.
   */
  suggested?: MentionableAssistant[];
  /** How much of each description shows, as in the composer's menus. */
  descriptionDisplay?: AssistantToolsMenuDescriptionDisplay;
  /** Ids the draft already hands to; their rows carry a checkmark on a phone. */
  chosenIds?: ReadonlySet<string>;
  onSelect: (assistant: MentionableAssistant) => void;
}

/**
 * The assistant dialog behind the composer's "Ask an assistant…" row: every
 * accessible assistant, the ones the user turns to most first. Picking one
 * mentions it, as typing "@" does; the chat itself keeps its assistant.
 * Filtering is client-side over names and descriptions: the list is already
 * loaded for the picker, so a round trip per keystroke would only add latency.
 */
export function AssistantBrowserModal({
  isOpen,
  onClose,
  assistants,
  suggested = [],
  descriptionDisplay = "truncated",
  chosenIds,
  onSelect,
}: AssistantBrowserModalProps) {
  // On a phone the sheet lists them as the system does: one inset group,
  // initials, a checkmark, hairlines (`data-pick-row` in globals.css).
  const phoneRows = useIsNarrowTouchScreen();
  const [searchQuery, setSearchQuery] = useState("");
  // Without a query the search hands the list back as it is, so this order
  // is what an empty search shows.
  const orderedAssistants = useMemo(() => {
    const suggestedIds = new Set(suggested.map((assistant) => assistant.id));
    return [
      ...suggested,
      ...assistants.filter((assistant) => !suggestedIds.has(assistant.id)),
    ];
  }, [assistants, suggested]);
  const matches = useFuzzySearch({
    items: orderedAssistants,
    keys: descriptionDisplay === "none" ? NAME_KEYS : NAME_AND_DESCRIPTION_KEYS,
    query: searchQuery,
    // A single character is a legitimate filter here: the list is short and the
    // user is narrowing it, not searching prose.
    minMatchCharLength: 1,
  });

  const closeAndReset = useCallback(() => {
    setSearchQuery("");
    onClose("dismiss");
  }, [onClose]);

  const handleSelect = (assistant: MentionableAssistant) => {
    onSelect(assistant);
    setSearchQuery("");
    onClose("select");
  };

  return (
    <ModalBase
      isOpen={isOpen}
      onClose={closeAndReset}
      title={t({
        id: "chatInput.mentions.dialogTitle",
        message: "Ask an assistant",
      })}
      contentClassName="max-w-lg"
    >
      <p className="mb-3 text-sm text-theme-fg-secondary">
        {t({
          id: "chatInput.mentions.dialogDescription",
          message:
            "Hands your message to the assistant you pick. This chat stays as it is.",
        })}
      </p>
      {/* Single return keeps the input mounted across every result state, so
          typing never loses focus. */}
      <div className="mb-3">
        <Input
          type="search"
          // Focused in the opening commit, so a key typed right after opening
          // cannot reach the composer behind the overlay.
          autoFocus // eslint-disable-line jsx-a11y/no-autofocus -- the dialog exists to search
          value={searchQuery}
          onChange={(event) => setSearchQuery(event.target.value)}
          placeholder={t({
            id: "chatInput.mentions.searchPlaceholder",
            message: "Search assistants...",
          })}
          aria-label={t({
            id: "chatInput.mentions.searchPlaceholder",
            message: "Search assistants...",
          })}
          data-testid="chat-input-mention-browse-search"
        />
      </div>

      <Card
        variant="surface"
        // A phone's sheet scrolls as a whole, as a system sheet's list does.
        className={phoneRows ? undefined : "max-h-64 overflow-y-auto"}
        style={phoneRows ? undefined : WELL_CARD_STYLE}
        data-pick-list={phoneRows ? "" : undefined}
      >
        {matches.length === 0 ? (
          <div className="py-8 text-center">
            <p className="text-sm text-theme-fg-muted">
              {t({
                id: "chatInput.mentions.noResults",
                message: "No assistants match your search",
              })}
            </p>
          </div>
        ) : (
          // On a desktop inset by the row corner rather than divided by
          // hairlines: once a row paints a rounded hover fill, a full-bleed
          // rule between two of them cuts across the corner it just drew. A
          // phone's rows are square and take inset hairlines instead.
          <div className={clsx("flex flex-col", !phoneRows && "gap-0.5")}>
            {matches.map((assistant) => {
              const lines = (
                <>
                  <span
                    className="w-full truncate font-medium text-theme-fg-primary"
                    data-ui="assistant-pick-title"
                  >
                    {assistant.name}
                  </span>
                  {assistant.description && descriptionDisplay !== "none" && (
                    <span
                      data-ui="assistant-pick-subtitle"
                      className={clsx(
                        "w-full text-sm text-theme-fg-secondary",
                        descriptionDisplay === "truncated" &&
                          "line-clamp-2 whitespace-normal break-words",
                      )}
                    >
                      {assistant.description}
                    </span>
                  )}
                  {/* A phone row leaves out the owner, the least telling
                      line, to stay near the system's title and subtitle. */}
                  {assistant.ownerEmail && !phoneRows && (
                    <span className="w-full truncate text-xs text-theme-fg-muted">
                      {assistant.ownerEmail}
                    </span>
                  )}
                </>
              );
              return (
                <Row
                  key={assistant.id}
                  variant="list"
                  onClick={() => handleSelect(assistant)}
                  data-testid={`chat-input-mention-browse-option-${assistant.id}`}
                  {...assistantPickRowProps(assistant, phoneRows, chosenIds)}
                  className={
                    phoneRows
                      ? "w-full items-center"
                      : "w-full flex-col items-start gap-1 px-3 py-2"
                  }
                >
                  {phoneRows ? (
                    <span className="flex min-w-0 flex-1 flex-col">
                      {lines}
                    </span>
                  ) : (
                    lines
                  )}
                </Row>
              );
            })}
          </div>
        )}
      </Card>
    </ModalBase>
  );
}
