import {
  powerpointFlagsText,
  powerpointNoteText,
  powerpointSharedWarningText,
  powerpointUndoText,
  powerpointWarningText,
  sharedWarningKind,
} from "./powerpointApprovalPreview";
import { cardGroups } from "./powerpointCardItems";
import {
  cardItemText,
  cardNthLabel,
  cardSlideHeading,
} from "./powerpointCardText";
import { shapeLabelText } from "./powerpointShapeLabel";

import type { CardNote } from "./powerpointApprovalPreview";
import type { CardItem } from "./powerpointCardItems";
import type { CardReceipt } from "./powerpointCardReceipt";

/** A longer list shows the items that must stay in view, a few others, and "Show all N changes". */
export const COLLAPSE_OVER = 8;
const SHOWN_COLLAPSED = 5;

const words = (text: string) => text.split(/\s+/).filter(Boolean).length;
const lines = (text: string) =>
  text.split(/\n/).filter((line) => line.trim()).length;

/**
 * Whether an edit takes anything away: fewer words or fewer lines (paragraphs, list items) than
 * before, as "A / B / C" → "B" does. A text replaced by one as long does not.
 */
export function removesContent(old: string, now: string): boolean {
  return words(now) < words(old) || lines(now) < lines(old);
}

/**
 * Whether a list may keep an item behind "Show all N changes": only an ordinary edit of a text or
 * a cell that takes nothing away, and filling an empty placeholder. Notes, chart data, hidden
 * slides, layouts, links, indent levels, anything a change removes, shortens or deletes, and
 * slides that go or are replaced stay in view, as do flags, which "Check this" lists apart.
 */
export function mayCollapse(item: CardItem): boolean {
  switch (item.kind) {
    case "text":
    case "paragraph":
    case "cell":
      return !!item.new && !removesContent(item.old, item.new);
    case "fill":
      return true;
    default:
      return false;
  }
}

/** The items a list shows: all, or while shortened every one that must stay and a few others. */
export function shownItems(
  items: readonly CardItem[],
  all: boolean,
): CardItem[] {
  if (all || items.length <= COLLAPSE_OVER) return [...items];
  let others = 0;
  return items.filter((item) =>
    mayCollapse(item) ? others++ < SHOWN_COLLAPSED : true,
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

export interface CardViewOptions {
  /**
   * The result card: slides numbered as they are after the change, null for one that went. The
   * approval card numbers them as they are while it asks, before the change.
   */
  renumber?: (slide: number) => number | null;
  /**
   * Whether the items are worded as done (the result card's made changes: "Former slide 8
   * deleted", moves to where the slides are now) or as planned (the approval card, and changes not
   * made or not confirmed). Default: done where `renumber` is given.
   */
  done?: boolean;
  /** The undo steps to name; null names none. Default: the receipt's prediction. */
  undoSteps?: number | null;
  /** Whether the notes about created slides and the warnings show. Default: yes. */
  notes?: boolean;
  warnings?: boolean;
}

/**
 * The card's words for a change, in the active language: its items by slide, each shape's under
 * its label, every warning under its slide (also while the list is shortened), then the notes.
 */
export function powerpointCardView(
  receipt: CardReceipt,
  items: readonly CardItem[],
  flagCount: number,
  {
    renumber,
    done = !!renumber,
    undoSteps = receipt.undoSteps,
    notes = true,
    warnings = true,
  }: CardViewOptions = {},
): CardView {
  // A slide that went is named with the deck's items where the change is done; where it is only
  // planned, by the number it had.
  const slideOf = (item: CardItem) =>
    item.slide === null
      ? null
      : !renumber
        ? item.slide
        : done
          ? renumber(item.slide)
          : (renumber(item.slide) ?? item.slide);
  const groups: CardViewGroup[] = cardGroups(items, slideOf).map((group) => ({
    slide: group.slide,
    heading: group.slide === null ? null : cardSlideHeading(group.slide),
    entries: group.entries.map((entry) => ({
      label: entry.shape
        ? entry.of
          ? cardNthLabel(shapeLabelText(entry.shape), entry.nth ?? 1, entry.of)
          : shapeLabelText(entry.shape)
        : null,
      lines: entry.items.map((item) =>
        cardItemText(item, done ? { renumber } : {}),
      ),
    })),
    warnings: [],
  }));
  // A copy warning several slides share is said once, with the copies' note, for all of them.
  const shown = warnings ? receipt.warnings : [];
  const counts = new Map<string, number>();
  for (const warning of shown) {
    const kind = sharedWarningKind(warning);
    if (kind) counts.set(kind, (counts.get(kind) ?? 0) + 1);
  }
  const shared = new Map<ReturnType<typeof sharedWarningKind>, number[]>();
  for (const warning of shown) {
    const slide = renumber ? renumber(warning.slide) : warning.slide;
    if (slide === null) continue;
    const kind = sharedWarningKind(warning);
    if (kind && (counts.get(kind) ?? 0) > 1) {
      shared.set(kind, [...(shared.get(kind) ?? []), slide]);
      continue;
    }
    let group = groups.find((candidate) => candidate.slide === slide);
    if (!group) {
      group = {
        slide,
        heading: cardSlideHeading(slide),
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
      ...[...shared].flatMap(([kind, slides]) =>
        kind ? [powerpointSharedWarningText(kind, slides)] : [],
      ),
      ...(notes
        ? receipt.notes.map((note) =>
            powerpointNoteText(
              renumber && done ? renumberedNote(note, renumber) : note,
            ),
          )
        : []),
      ...(flagCount > 0 ? [powerpointFlagsText(flagCount)] : []),
      ...(undoSteps !== null && undoSteps > 0
        ? [powerpointUndoText(undoSteps, receipt.mac)]
        : []),
    ],
  };
}

/** A note's slides as they are after the change: the result card names them where they are now. */
export function renumberedNote(
  note: CardNote,
  renumber: (slide: number) => number | null,
): CardNote {
  if (typeof note !== "object" || note.kind === "fitted") return note;
  const now = (slides: number[]) =>
    slides.map((slide) => renumber(slide) ?? slide);
  return note.kind === "copies"
    ? { ...note, slides: now(note.slides) }
    : { ...note, slides: now(note.slides), grown: now(note.grown) };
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
