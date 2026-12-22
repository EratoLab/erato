import { plural, t } from "@lingui/core/macro";

import { cardQuote } from "./powerpointCardText";
import { shapeLabelText } from "./powerpointShapeLabel";

import type { CardItem } from "./powerpointCardItems";
import type {
  ChartNotWritten,
  RoundTripUnavailable,
  ValidationWarning,
} from "./powerpointChangeValidation";
import type { ShapeLabel } from "./powerpointShapeLabel";

/** What a change does to the slides it creates beyond their phrases. */
export type CardNote =
  | "footer"
  | "titleFooter"
  | "noFooter"
  | "tidy"
  /** Slides whose notes, chart data or hidden state change: each is replaced by an updated copy. */
  | { kind: "copies"; slides: number[] }
  /** Placeholders of new slides that get a larger box or a smaller size for their text. */
  | { kind: "fitted"; count: number }
  /**
   * Titles or sublines evened out at these sizes. `deck`: the deck has slides on the same layouts;
   * `smaller`: the new ones need less than the deck's; `slides`: the deck's slides that change to
   * match; `grown`: the deck's slides whose box gets taller.
   */
  | {
      kind: "evened";
      role: "title" | "subline";
      sizes: number[];
      deck: boolean;
      smaller: boolean;
      slides: number[];
      grown: number[];
    };

const MAX_LISTED_SLIDES = 12;

function slideList(slides: readonly number[]): string {
  const shown = slides.slice(0, MAX_LISTED_SLIDES).join(", ");
  return slides.length > MAX_LISTED_SLIDES ? `${shown}, …` : shown;
}

function evenedHead(note: Extract<CardNote, { kind: "evened" }>): string {
  const sizes = note.sizes.map((size) => `${size} pt`).join(", ");
  const title = note.role === "title";
  if (!note.deck)
    return title
      ? t({
          id: "officeAddin.powerpoint.changes.note.evenTitlesNew",
          message: `New slides on the same layouts share one title size (${sizes}).`,
        })
      : t({
          id: "officeAddin.powerpoint.changes.note.evenSublinesNew",
          message: `New slides on the same layouts share one subline size (${sizes}).`,
        });
  if (note.smaller)
    return title
      ? t({
          id: "officeAddin.powerpoint.changes.note.evenTitlesSmaller",
          message: `Titles of the new slides need a smaller size than the deck's titles on the same layouts (${sizes}).`,
        })
      : t({
          id: "officeAddin.powerpoint.changes.note.evenSublinesSmaller",
          message: `Sublines of the new slides need a smaller size than the deck's sublines on the same layouts (${sizes}).`,
        });
  return title
    ? t({
        id: "officeAddin.powerpoint.changes.note.evenTitles",
        message: `Titles of the new slides take the size and place of the deck's titles on the same layouts (${sizes}).`,
      })
    : t({
        id: "officeAddin.powerpoint.changes.note.evenSublines",
        message: `Sublines of the new slides take the size and place of the deck's sublines on the same layouts (${sizes}).`,
      });
}

function evenedText(note: Extract<CardNote, { kind: "evened" }>): string {
  const parts = [evenedHead(note)];
  const count = note.slides.length;
  const slides = slideList(note.slides);
  if (count > 0)
    parts.push(
      note.role === "title"
        ? t({
            id: "officeAddin.powerpoint.changes.note.evenDeckTitles",
            message: plural(count, {
              1: `The title of slide ${slides} changes to match.`,
              other: `The titles of slides ${slides} change to match.`,
            }),
          })
        : t({
            id: "officeAddin.powerpoint.changes.note.evenDeckSublines",
            message: plural(count, {
              1: `The subline of slide ${slides} changes to match.`,
              other: `The sublines of slides ${slides} change to match.`,
            }),
          }),
    );
  const grownCount = note.grown.length;
  const grown = slideList(note.grown);
  if (grownCount > 0)
    parts.push(
      t({
        id: "officeAddin.powerpoint.changes.note.evenGrown",
        message: plural(grownCount, {
          1: `On slide ${grown}, a box also gets taller to hold its text.`,
          other: `On slides ${grown}, boxes also get taller to hold their text.`,
        }),
      }),
    );
  return parts.join(" ");
}

/** A note about what the change does beyond its items, in the active language. */
export function powerpointNoteText(note: CardNote): string {
  if (typeof note === "object") {
    if (note.kind === "evened") return evenedText(note);
    if (note.kind === "copies") {
      const count = note.slides.length;
      const slides = slideList(note.slides);
      return t({
        id: "officeAddin.powerpoint.changes.note.copies",
        message: plural(count, {
          1: `Slide ${slides} is replaced by an updated copy, as PowerPoint takes speaker notes, chart data and hidden slides only that way.`,
          other: `Slides ${slides} are replaced by updated copies, as PowerPoint takes speaker notes, chart data and hidden slides only that way.`,
        }),
      });
    }
    const count = note.count;
    return t({
      id: "officeAddin.powerpoint.changes.note.fitted",
      message: plural(count, {
        1: "Text that would run past its box gets a larger box or a smaller size (# placeholder).",
        other:
          "Text that would run past its box gets a larger box or a smaller size (# placeholders).",
      }),
    });
  }
  switch (note) {
    case "footer":
      return t({
        id: "officeAddin.powerpoint.changes.note.footer",
        message: "New slides get the footer the deck's slides carry.",
      });
    case "titleFooter":
      return t({
        id: "officeAddin.powerpoint.changes.note.titleFooter",
        message: "New slides get a footer from the title slide.",
      });
    case "noFooter":
      return t({
        id: "officeAddin.powerpoint.changes.note.noFooter",
        message: "New slides get no footer, as the deck's slides carry none.",
      });
    case "tidy":
      return t({
        id: "officeAddin.powerpoint.changes.note.tidy",
        message: "Placeholders the new slides leave empty are left off.",
      });
  }
}

/** A warning as the card shows it: on a slide by its position before the change, shapes by label. */
export type CardWarning =
  | {
      kind:
        | "replace_losses"
        | "copy_losses"
        | "layout_leaves_text"
        | "copy_risk"
        | "notes_format";
      slide: number;
    }
  | {
      kind:
        | "mixed_format"
        | "link_removed"
        | "line_break_goes"
        | "height_from_text"
        | "format_stays"
        | "merge_joins_text"
        | "keep_out";
      slide: number;
      shape: ShapeLabel;
    }
  | { kind: "overlap"; slide: number; shape: ShapeLabel; other: ShapeLabel }
  /** New slides after this one were made on another master's design and take the deck's. */
  | { kind: "other_design"; slide: number; file: string; deck: string }
  | {
      kind: "copy_links";
      slide: number;
      references: { slides: number[]; shows: string[] } | null;
    }
  | {
      kind: "round_trip_unavailable";
      slide: number;
      reason: RoundTripUnavailable;
    }
  | {
      kind: "chart_not_written";
      slide: number;
      shape: ShapeLabel;
      reason: ChartNotWritten;
    };

/** What the decision place shows for a change, and the kinds of operation it uses. */
export interface PowerPointApprovalPreview {
  /** In the interface's language: the card's heading. */
  title: string;
  /**
   * The model's sentence about the change, in the conversation's language; empty where it gave
   * none. The pane's own count of the changes is not in it: the card shows that in a line of its
   * own, in the language the card's text is in, so the two never mix within a sentence.
   */
  summary: string;
  actions: string[];
  decide_on_screen: boolean;
  /** The conversation's language, which the card shows the change's own text in. */
  language: string;
  intent: string;
  /** Every change the user approves, as data; rendered when shown. */
  items: CardItem[];
  notes: CardNote[];
  warnings: CardWarning[];
  undo_steps: number;
  mac: boolean;
}

const MAX_TITLE_CHARACTERS = 200;
const MAX_INTENT_CHARACTERS = 150;
const MAX_QUOTE_CHARACTERS = 60;

export const cap = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max - 1)}…` : text;
const quote = (text: string) => cap(text, MAX_QUOTE_CHARACTERS);

export function powerpointIsMac(): boolean {
  return String(globalThis.Office?.context?.diagnostics?.platform) === "Mac";
}

export function powerpointChangeTitle(presentationName: string): string {
  const name = cap(presentationName, MAX_TITLE_CHARACTERS - 10);
  return name
    ? t({
        id: "officeAddin.powerpoint.changes.title",
        message: `Change “${name}”`,
      })
    : t({
        id: "officeAddin.powerpoint.changes.titleUnnamed",
        message: "Change the presentation",
      });
}

export function powerpointUndoText(steps: number, mac: boolean): string {
  // eslint-disable-next-line lingui/no-unlocalized-strings -- key names
  const key = mac ? "⌘Z" : "Ctrl+Z";
  return t({
    id: "officeAddin.powerpoint.changes.undo",
    message: plural(steps, {
      1: `To undo: click on the slide, then press ${key} once.`,
      other: `To undo: click on the slide, then press ${key} # times.`,
    }),
  });
}

export function powerpointFlagsText(count: number): string {
  return t({
    id: "officeAddin.powerpoint.changes.flags",
    message: plural(count, {
      1: "PowerPoint cannot make # change from here: check it by hand.",
      other: "PowerPoint cannot make # changes from here: check them by hand.",
    }),
  });
}

/** A warning under its slide on the card, in the active language. */
/** The warnings about a slide's copy that say the same for every slide replaced by one. */
export type SharedWarningKind = "copy_losses" | "copy_risk" | "copy_links";

/** A copy warning that several slides share, said once for all of them. */
export function powerpointSharedWarningText(
  kind: SharedWarningKind,
  slides: readonly number[],
): string {
  const list = slideList([...slides].sort((a, b) => a - b));
  switch (kind) {
    case "copy_losses":
      return t({
        id: "officeAddin.powerpoint.card.warningShared.copyLosses",
        message: `The copies of slides ${list} may lack their speaker notes and comments.`,
      });
    case "copy_risk":
      return t({
        id: "officeAddin.powerpoint.card.warningShared.copyRisk",
        message: `Comments on slides ${list} may not come along to the copies.`,
      });
    case "copy_links":
      return t({
        id: "officeAddin.powerpoint.card.warningShared.copyLinksUnknown",
        message: `Links, zooms and custom shows that lead to slides ${list} will no longer reach them once the copies replace them.`,
      });
  }
}

/** Which shared copy warning a warning is, if any. */
export function sharedWarningKind(
  warning: CardWarning,
): SharedWarningKind | null {
  if (warning.kind === "copy_losses" || warning.kind === "copy_risk")
    return warning.kind;
  return warning.kind === "copy_links" && !warning.references
    ? "copy_links"
    : null;
}

export function powerpointWarningText(warning: CardWarning): string {
  switch (warning.kind) {
    case "replace_losses":
      return t({
        id: "officeAddin.powerpoint.card.warning.replaceLosses",
        message:
          "The old slide's speaker notes, comments, animations, transitions and hidden state may go with it.",
      });
    case "copy_losses":
      return t({
        id: "officeAddin.powerpoint.card.warning.copyLosses",
        message: "The copy may lack the slide's speaker notes and comments.",
      });
    case "layout_leaves_text":
      return t({
        id: "officeAddin.powerpoint.card.warning.layoutLeavesText",
        message: "Text in placeholders the new layout lacks stays where it is.",
      });
    case "other_design": {
      const file = cardQuote(quote(warning.file));
      const deck = cardQuote(quote(warning.deck));
      return t({
        id: "officeAddin.powerpoint.card.warning.otherDesign",
        message: `The new slides after this one were made with the design ${file} and take this presentation's design ${deck}.`,
      });
    }
    case "mixed_format": {
      const shape = shapeLabelText(warning.shape);
      return t({
        id: "officeAddin.powerpoint.card.warning.mixedFormat",
        message: `${shape}: the mixed formatting in the changed text becomes one style.`,
      });
    }
    case "link_removed": {
      const shape = shapeLabelText(warning.shape);
      return t({
        id: "officeAddin.powerpoint.card.warning.linkRemoved",
        message: `${shape}: the link on the changed text is removed.`,
      });
    }
    case "line_break_goes": {
      const shape = shapeLabelText(warning.shape);
      return t({
        id: "officeAddin.powerpoint.card.warning.lineBreakGoes",
        message: `${shape}: the line break in the rewritten paragraph goes.`,
      });
    }
    case "height_from_text": {
      const shape = shapeLabelText(warning.shape);
      return t({
        id: "officeAddin.powerpoint.card.warning.heightFromText",
        message: `${shape}: PowerPoint sets its height from its text.`,
      });
    }
    case "format_stays": {
      const shape = shapeLabelText(warning.shape);
      return t({
        id: "officeAddin.powerpoint.card.warning.formatStays",
        message: `${shape}: the moved paragraphs take the formatting of the places they move to.`,
      });
    }
    case "merge_joins_text": {
      const shape = shapeLabelText(warning.shape);
      return t({
        id: "officeAddin.powerpoint.card.warning.mergeJoinsText",
        message: `${shape}: several of the merged cells hold text, which PowerPoint may not all keep.`,
      });
    }
    case "overlap": {
      const shape = shapeLabelText(warning.shape);
      const other = shapeLabelText(warning.other);
      return t({
        id: "officeAddin.powerpoint.card.warning.overlap",
        message: `${shape}: will overlap ${other}.`,
      });
    }
    case "keep_out": {
      const shape = shapeLabelText(warning.shape);
      return t({
        id: "officeAddin.powerpoint.card.warning.keepOut",
        message: `${shape}: will reach into an area the layout keeps clear.`,
      });
    }
    case "copy_risk":
      return t({
        id: "officeAddin.powerpoint.card.warning.copyRisk",
        message: "Comments on this slide may not come along to the copy.",
      });
    case "copy_links": {
      const { references } = warning;
      if (!references)
        return t({
          id: "officeAddin.powerpoint.card.warning.copyLinksUnknown",
          message:
            "Links, zooms and custom shows that lead to this slide will no longer reach it once the copy replaces it.",
        });
      const slides = slideList(references.slides);
      const shows = references.shows
        .map((name) => cardQuote(quote(name)))
        .join(", ");
      if (references.slides.length > 0 && references.shows.length > 0)
        return t({
          id: "officeAddin.powerpoint.card.warning.copyLinksBoth",
          message: `Links or zooms on slides ${slides} and the custom shows ${shows} will no longer reach this slide once the copy replaces it.`,
        });
      return references.slides.length > 0
        ? t({
            id: "officeAddin.powerpoint.card.warning.copyLinksSlides",
            message: `Links or zooms on slides ${slides} will no longer reach this slide once the copy replaces it.`,
          })
        : t({
            id: "officeAddin.powerpoint.card.warning.copyLinksShows",
            message: `The custom shows ${shows} will no longer include this slide once the copy replaces it.`,
          });
    }
    case "notes_format":
      return t({
        id: "officeAddin.powerpoint.card.warning.notesFormat",
        message: "The mixed formatting of the speaker notes becomes one style.",
      });
    case "round_trip_unavailable":
      switch (warning.reason) {
        case "export":
          return t({
            id: "officeAddin.powerpoint.card.warning.roundTripUnavailable",
            message:
              "PowerPoint did not hand over the slide, so its notes, chart data or hidden state are not changed from here.",
          });
        case "comments":
          return t({
            id: "officeAddin.powerpoint.card.warning.roundTripComments",
            message:
              "The slide has comments, which a copy of the slide would not keep, so its notes, chart data or hidden state are not changed from here.",
          });
        case "notes_unknown":
          return t({
            id: "officeAddin.powerpoint.card.warning.roundTripNotesUnknown",
            message:
              "PowerPoint does not show whether the slide has speaker notes, which a copy of the slide could lose, so its notes, chart data or hidden state are not changed from here.",
          });
        case "links_out":
          return t({
            id: "officeAddin.powerpoint.card.warning.roundTripLinksOut",
            message:
              "The slide leads to other slides through a zoom, action button or link, which a copy of the slide would lose, so its notes, chart data or hidden state are not changed from here.",
          });
      }
      break;
    case "chart_not_written": {
      const shape = shapeLabelText(warning.shape);
      switch (warning.reason) {
        case "linked":
          return t({
            id: "officeAddin.powerpoint.card.warning.chartLinked",
            message: `${shape}: takes its data from a workbook outside the presentation, so its data is not changed from here.`,
          });
        case "chart_type":
          return t({
            id: "officeAddin.powerpoint.card.warning.chartType",
            message: `${shape}: PowerPoint keeps its data out of the pane's reach, so it is not changed from here.`,
          });
        case "formulas":
          return t({
            id: "officeAddin.powerpoint.card.warning.chartFormulas",
            message: `${shape}: formulas in its data sheet calculate its values, so they are not changed from here.`,
          });
        case "layout":
          return t({
            id: "officeAddin.powerpoint.card.warning.chartLayout",
            message: `${shape}: its data is laid out in a way the pane cannot write, so it is not changed from here.`,
          });
        case "sheet":
          return t({
            id: "officeAddin.powerpoint.card.warning.chartSheet",
            message: `${shape}: its data sheet holds other values than the slide shows, so its data is not changed from here.`,
          });
        case "too_large":
          return t({
            id: "officeAddin.powerpoint.card.warning.chartTooLarge",
            message: `${shape}: it has too many points to edit safely, so its data is not changed from here.`,
          });
      }
    }
  }
  return "";
}

/** A checked warning as the card keeps it: its slide by position, its shapes by label. */
export function cardWarning(
  warning: ValidationWarning,
  slide: number,
): CardWarning {
  switch (warning.kind) {
    case "overlap":
      return {
        kind: warning.kind,
        slide,
        shape: warning.shape,
        other: warning.other,
      };
    case "keep_out":
    case "mixed_format":
    case "link_removed":
    case "line_break_goes":
    case "height_from_text":
    case "format_stays":
    case "merge_joins_text":
      return { kind: warning.kind, slide, shape: warning.shape };
    case "copy_links":
      return { kind: warning.kind, slide, references: warning.references };
    case "round_trip_unavailable":
      return { kind: warning.kind, slide, reason: warning.reason };
    case "chart_not_written":
      return {
        kind: warning.kind,
        slide,
        shape: warning.shape,
        reason: warning.reason,
      };
    case "other_design":
      return {
        kind: warning.kind,
        slide,
        file: warning.file,
        deck: warning.deck,
      };
    default:
      return { kind: warning.kind, slide };
  }
}

const sentence = (text: string) => (/[.!?…]$/.test(text) ? text : `${text}.`);

/** The intent as the summary starts with it: one line, at most MAX_INTENT_CHARACTERS. */
export const intentSentence = (intent: string) =>
  sentence(cap(intent.replace(/\s+/g, " ").trim(), MAX_INTENT_CHARACTERS));

/** The summary over the card: the model's sentence, without anything the pane adds. */
export const powerpointSummaryText = (intent: string) =>
  intent.trim() ? intentSentence(intent) : "";

/**
 * What the decision place shows for a change. The title is in the interface's language; the
 * summary is the model's sentence. Every item, warning and note goes along as data, so the card
 * shows them all, with their count, in the conversation's language when it is drawn.
 */
export function powerpointApprovalPreview({
  intent,
  items,
  warnings,
  undoSteps,
  actions,
  presentationName,
  mac,
  notes = [],
  language,
}: {
  intent: string;
  items: CardItem[];
  warnings: CardWarning[];
  undoSteps: number;
  actions: string[];
  presentationName: string;
  mac: boolean;
  notes?: CardNote[];
  language: string;
}): PowerPointApprovalPreview {
  return {
    title: powerpointChangeTitle(presentationName),
    summary: powerpointSummaryText(intent),
    actions,
    decide_on_screen: false,
    language,
    intent: cap(intent.replace(/\s+/g, " ").trim(), MAX_INTENT_CHARACTERS),
    items,
    notes,
    warnings,
    undo_steps: undoSteps,
    mac,
  };
}
