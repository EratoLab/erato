import { t } from "@lingui/core/macro";
import { useCallback, useEffect, useImperativeHandle, useRef } from "react";

import { useRovingMenuFocus } from "@/hooks/ui/useRovingMenuFocus";
import { useIsNarrowTouchScreen } from "@/hooks/useResponsive";

import { assistantPickRowProps } from "./AssistantPickRowParts";
import { ADD_MENU_ITEM_SELECTOR } from "./ChatInputAddMenu";
import { dragDirection } from "./useSidebarDrawerSwipe";
import { AnchoredPopover } from "../Controls/AnchoredPopover";
import { PopoverChrome, PopoverSeparator } from "../Controls/PopoverPanel";
import { Row } from "../Controls/Row";
import { SearchIcon } from "../icons";

import type { MentionableAssistant } from "@/hooks/chat/useMentionableAssistants";
import type {
  KeyboardEvent as ReactKeyboardEvent,
  Ref,
  RefObject,
} from "react";

const MENU_CONTENT_SELECTOR = '[data-ui="chat-input-mention-menu-content"]';

export interface AssistantMentionPopoverHandle {
  /**
   * True when the open picker consumed the key, in which case the composer
   * must not act on it — notably Enter, which would otherwise send.
   */
  handleComposerKeyDown: (
    event: ReactKeyboardEvent<HTMLTextAreaElement>,
  ) => boolean;
}

export interface AssistantMentionPopoverProps {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  assistants: MentionableAssistant[];
  /** Ids the draft already hands to; their rows carry a checkmark on a phone. */
  chosenIds?: ReadonlySet<string>;
  onSelect: (assistant: MentionableAssistant) => void;
  onBrowse: () => void;
  /**
   * Called when the panel closes while it holds focus, which only happens after
   * the user arrowed into it, and focus went down with it. Focus belongs back
   * in the composer; a dialog opened from the panel keeps it.
   */
  onRestoreFocus: () => void;
  /**
   * The caret is in a field outside the page, the host app's composer bar,
   * which keeps it while the panel is open.
   */
  caretOutsidePage?: boolean;
  ref?: Ref<AssistantMentionPopoverHandle>;
}

/**
 * A tap on the page takes the caret, and the keyboard with it, from a field
 * outside the page. While `enabled` the panel's one-finger touches are
 * cancelled: a tap clicks its row and a drag scrolls the rows, so the
 * keyboard stays up.
 */
function useTapsLeaveCaretOutside(
  panelRef: RefObject<HTMLDivElement | null>,
  enabled: boolean,
) {
  useEffect(() => {
    const panel = panelRef.current;
    if (!enabled || !panel) return;
    const rows =
      panel.querySelector<HTMLElement>(MENU_CONTENT_SELECTOR) ?? panel;
    let touch: {
      x: number;
      y: number;
      lastY: number;
      dragged: boolean;
      row: HTMLElement | null;
    } | null = null;
    // A touch whose start is cancelled may never make its row `:active`, so
    // the row under the finger is marked by hand for the pressed look.
    const release = () => {
      delete touch?.row?.dataset.pressed;
    };
    const onStart = (event: TouchEvent) => {
      release();
      if (event.touches.length !== 1) {
        touch = null;
        return;
      }
      event.preventDefault();
      const { clientX, clientY } = event.touches[0];
      const target = event.target instanceof Element ? event.target : null;
      touch = {
        x: clientX,
        y: clientY,
        lastY: clientY,
        dragged: false,
        row: target?.closest<HTMLElement>(ADD_MENU_ITEM_SELECTOR) ?? null,
      };
      if (touch.row) touch.row.dataset.pressed = "";
    };
    const onMove = (event: TouchEvent) => {
      if (!touch || event.touches.length !== 1) return;
      const { clientX, clientY } = event.touches[0];
      touch.dragged ||=
        dragDirection(clientX - touch.x, clientY - touch.y) !== null;
      if (touch.dragged) release();
      rows.scrollTop += touch.lastY - clientY;
      touch.lastY = clientY;
    };
    const onEnd = () => {
      release();
      const tap = touch;
      touch = null;
      if (tap?.row && !tap.dragged) tap.row.click();
    };
    const onCancel = () => {
      release();
      touch = null;
    };
    panel.addEventListener("touchstart", onStart, { passive: false });
    panel.addEventListener("touchmove", onMove);
    panel.addEventListener("touchend", onEnd);
    panel.addEventListener("touchcancel", onCancel);
    return () => {
      panel.removeEventListener("touchstart", onStart);
      panel.removeEventListener("touchmove", onMove);
      panel.removeEventListener("touchend", onEnd);
      panel.removeEventListener("touchcancel", onCancel);
      release();
    };
  }, [enabled, panelRef]);
}

/**
 * Suggestion list for an in-progress `@` mention. The panel is anchored to the
 * composer shell rather than the caret: `AnchoredPopover` measures a real
 * button, and a caret has no element to measure.
 *
 * Unlike every other popover, this one opens while the user is typing, so it
 * must leave the caret alone: `manageFocus` is off and focus only ever enters
 * the panel on an explicit arrow key.
 */
export function AssistantMentionPopover({
  isOpen,
  onOpenChange,
  assistants,
  chosenIds,
  onSelect,
  onBrowse,
  onRestoreFocus,
  caretOutsidePage = false,
  ref,
}: AssistantMentionPopoverProps) {
  // On a phone the rows are a list of the system's: initials, a checkmark,
  // hairlines between them (`data-pick-row` in globals.css).
  const phoneRows = useIsNarrowTouchScreen();
  const panelRef = useRef<HTMLDivElement>(null);
  const panelHasFocusRef = useRef(false);
  const wasOpenRef = useRef(false);
  const { focusEdge } = useRovingMenuFocus({
    containerRef: panelRef,
    enabled: isOpen,
    itemSelector: ADD_MENU_ITEM_SELECTOR,
  });
  useTapsLeaveCaretOutside(panelRef, isOpen && caretOutsidePage);

  useEffect(() => {
    if (isOpen && !wasOpenRef.current) {
      panelHasFocusRef.current = false;
    }
    if (!isOpen && wasOpenRef.current && panelHasFocusRef.current) {
      panelHasFocusRef.current = false;
      if (
        document.activeElement === null ||
        document.activeElement === document.body
      ) {
        onRestoreFocus();
      }
    }
    wasOpenRef.current = isOpen;
  }, [isOpen, onRestoreFocus]);

  const handleComposerKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLTextAreaElement>) => {
      if (!isOpen) {
        return false;
      }
      switch (event.key) {
        case "ArrowDown":
          event.preventDefault();
          focusEdge("first");
          return true;
        case "ArrowUp":
          event.preventDefault();
          focusEdge("last");
          return true;
        case "Enter":
        case "Tab": {
          if (event.shiftKey || assistants.length === 0) {
            return false;
          }
          event.preventDefault();
          onSelect(assistants[0]);
          return true;
        }
        case "Escape":
          event.preventDefault();
          onOpenChange(false);
          return true;
        default:
          return false;
      }
    },
    [assistants, focusEdge, isOpen, onOpenChange, onSelect],
  );

  useImperativeHandle(ref, () => ({ handleComposerKeyDown }), [
    handleComposerKeyDown,
  ]);

  // Enter already activates the focused row natively; Tab is the mention
  // convention for "take this one" and would otherwise leave the panel.
  const handlePanelKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Tab" || event.shiftKey) {
      return;
    }
    const focusedRow = document.activeElement;
    if (
      focusedRow instanceof HTMLElement &&
      panelRef.current?.contains(focusedRow)
    ) {
      event.preventDefault();
      focusedRow.click();
    }
  };

  return (
    <AnchoredPopover
      isOpen={isOpen}
      onOpenChange={onOpenChange}
      panelRef={panelRef}
      role="menu"
      ariaHasPopup="menu"
      preferredOrientation={{ vertical: "top", horizontal: "left" }}
      width="wide"
      dataUi="chat-input-mention-menu"
      manageFocus={false}
      ariaLabel={t({
        id: "chatInput.mentions.pickerLabel",
        message: "Assistant suggestions",
      })}
      // The anchor is geometry, not a control: it is never focused and
      // activating it would do nothing, so it stays out of the a11y tree and
      // the panel is named directly instead.
      trigger={(triggerProps) => (
        <button
          {...triggerProps}
          tabIndex={-1}
          aria-hidden="true"
          className="sr-only"
          data-testid="chat-input-mention-anchor"
        />
      )}
    >
      <PopoverChrome
        onKeyDown={handlePanelKeyDown}
        onFocus={() => {
          panelHasFocusRef.current = true;
        }}
        dataUi="chat-input-mention-menu-content"
      >
        {assistants.map((assistant) => (
          <Row
            key={assistant.id}
            variant="menu"
            role="menuitem"
            tabIndex={-1}
            data-testid={`chat-input-mention-option-${assistant.id}`}
            {...assistantPickRowProps(assistant, phoneRows, chosenIds)}
            onClick={() => onSelect(assistant)}
          >
            {/* The body is written out rather than handed to Row's
                `description` slot: the name truncates whether or not the
                assistant has a description, and Row drops the wrapper when
                there is none. */}
            <span className="min-w-0 flex-1">
              <span className="block truncate" data-ui="assistant-pick-title">
                {assistant.name}
              </span>
              {assistant.description && (
                <span
                  className="block truncate text-xs text-theme-fg-muted"
                  data-ui="assistant-pick-subtitle"
                >
                  {assistant.description}
                </span>
              )}
            </span>
          </Row>
        ))}
        {!phoneRows && <PopoverSeparator />}
        <Row
          variant="menu"
          role="menuitem"
          tabIndex={-1}
          data-testid="chat-input-mention-browse"
          data-pick-row={phoneRows ? "" : undefined}
          leading={
            phoneRows ? (
              <span
                aria-hidden="true"
                className="flex shrink-0 items-center justify-center text-theme-fg-accent"
                data-ui="assistant-pick-icon"
              >
                <SearchIcon className="size-5" />
              </span>
            ) : null
          }
          onClick={onBrowse}
        >
          <span className="min-w-0 flex-1">
            <span className="block truncate">
              {t({
                id: "chatInput.mentions.browse",
                message: "Browse assistants…",
              })}
            </span>
          </span>
        </Row>
      </PopoverChrome>
    </AnchoredPopover>
  );
}
