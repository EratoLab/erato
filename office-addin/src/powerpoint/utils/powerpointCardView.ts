import {
  powerpointFlagsText,
  powerpointNoteText,
  powerpointUndoText,
  powerpointWarningText,
} from "./powerpointApprovalPreview";
import { cardGroups } from "./powerpointCardItems";
import { cardItemText, cardSlideHeading } from "./powerpointCardText";
import { shapeLabelText } from "./powerpointShapeLabel";

import type { CardItem } from "./powerpointCardItems";
import type { CardReceipt } from "./powerpointCardReceipt";

/** A longer list shows this many items first, and "Show all N changes" for the rest. */
export const COLLAPSE_OVER = 8;
const SHOWN_COLLAPSED = 5;
/** Items a shortened list always shows: what goes for good. */
const ALWAYS_SHOWN = new Set<CardItem["kind"]>([
  "delete_slide",
  "replace_slide",
  "delete_shape",
]);

/** The items a list shows: all, or while shortened the first few and every one that goes for good. */
export function shownItems(
  items: readonly CardItem[],
  all: boolean,
): CardItem[] {
  if (all || items.length <= COLLAPSE_OVER) return [...items];
  let others = 0;
  return items.filter((item) =>
    ALWAYS_SHOWN.has(item.kind) ? true : others++ < SHOWN_COLLAPSED,
  );
}

export interface CardViewGroup {
  slide: number | null;
  heading: string | null;
  entries: { label: string | null; lines: string[] }[];
  warnings: string[];
}

export interface CardView {
  groups: CardViewGroup[];
  /** The change's notes, the count of what the user makes by hand, and how to undo it. */
  tail: string[];
}

/**
 * The card's words for a change, in the active language: its items by slide, each shape's under
 * its label, every warning under its slide (also while the list is shortened), then the notes.
 */
export function powerpointCardView(
  receipt: CardReceipt,
  items: readonly CardItem[],
  flagCount: number,
): CardView {
  const groups: CardViewGroup[] = cardGroups(items).map((group) => ({
    slide: group.slide,
    heading: group.slide === null ? null : cardSlideHeading(group.slide),
    entries: group.entries.map((entry) => ({
      label: entry.shape ? shapeLabelText(entry.shape) : null,
      lines: entry.items.map(cardItemText),
    })),
    warnings: [],
  }));
  for (const warning of receipt.warnings) {
    let group = groups.find((candidate) => candidate.slide === warning.slide);
    if (!group) {
      group = {
        slide: warning.slide,
        heading: cardSlideHeading(warning.slide),
        entries: [],
        warnings: [],
      };
      groups.push(group);
    }
    const text = powerpointWarningText(warning);
    if (text) group.warnings.push(text);
  }
  groups.sort((a, b) =>
    a.slide === null ? -1 : b.slide === null ? 1 : a.slide - b.slide,
  );
  return {
    groups,
    tail: [
      ...receipt.notes.map(powerpointNoteText),
      ...(flagCount > 0 ? [powerpointFlagsText(flagCount)] : []),
      ...(receipt.undoSteps > 0
        ? [powerpointUndoText(receipt.undoSteps, receipt.mac)]
        : []),
    ],
  };
}

/** The view as plain lines, in reading order: what a screen reader or a test reads off the card. */
export function cardViewLines(view: CardView): string[] {
  return [
    ...view.groups.flatMap((group) => [
      ...(group.heading ? [group.heading] : []),
      ...group.entries.flatMap((entry) =>
        entry.label
          ? [entry.label, ...entry.lines.map((line) => `  ${line}`)]
          : entry.lines,
      ),
      ...group.warnings,
    ]),
    ...view.tail,
  ];
}
