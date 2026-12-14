import { plural, t } from "@lingui/core/macro";

import { END, isRoundTripOp, START } from "./powerpointChanges";

import type {
  DeckState,
  DraftOp,
  ValidationWarning,
} from "./powerpointChangeValidation";
import type { PowerPointAlignment } from "./powerpointChanges";
import type { FontWrite } from "./powerpointShapeChanges";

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
              one: `The title of slide ${slides} changes to match.`,
              other: `The titles of slides ${slides} change to match.`,
            }),
          })
        : t({
            id: "officeAddin.powerpoint.changes.note.evenDeckSublines",
            message: plural(count, {
              one: `The subline of slide ${slides} changes to match.`,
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
          one: `On slide ${grown}, a box also gets taller to hold its text.`,
          other: `On slides ${grown}, boxes also get taller to hold their text.`,
        }),
      }),
    );
  return parts.join(" ");
}

function noteText(note: CardNote): string {
  if (typeof note === "object") {
    if (note.kind === "evened") return evenedText(note);
    if (note.kind === "copies") {
      const count = note.slides.length;
      const slides = slideList(note.slides);
      return t({
        id: "officeAddin.powerpoint.changes.note.copies",
        message: plural(count, {
          one: `Slide ${slides} is replaced by an updated copy, as PowerPoint takes speaker notes, chart data and hidden slides only that way.`,
          other: `Slides ${slides} are replaced by updated copies, as PowerPoint takes speaker notes, chart data and hidden slides only that way.`,
        }),
      });
    }
    const count = note.count;
    return t({
      id: "officeAddin.powerpoint.changes.note.fitted",
      message: plural(count, {
        one: "Text that would run past its box gets a larger box or a smaller size (# placeholder).",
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

/** What the decision place shows for a change, and the kinds of operation it uses. */
export interface PowerPointApprovalPreview {
  title: string;
  summary: string;
  actions: string[];
  decide_on_screen: boolean;
}

const MAX_TITLE_CHARACTERS = 200;
const MAX_SUMMARY_CHARACTERS = 500;
const MAX_INTENT_CHARACTERS = 150;
const MAX_QUOTE_CHARACTERS = 40;
const MAX_LAYOUT_LIST_CHARACTERS = 120;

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
  const key = mac ? "⌘Z" : "Ctrl+Z";
  return t({
    id: "officeAddin.powerpoint.changes.undo",
    message: plural(steps, {
      one: `To undo: click on the slide, then press ${key} once.`,
      other: `To undo: click on the slide, then press ${key} # times.`,
    }),
  });
}

export function powerpointWarningText(
  warning: ValidationWarning,
  position: number,
): string {
  switch (warning.kind) {
    case "replace_losses":
      return t({
        id: "officeAddin.powerpoint.changes.warning.replaceLosses",
        message: `Slide ${position}: the old slide's speaker notes, comments, animations, transitions and hidden state may go with it.`,
      });
    case "copy_losses":
      return t({
        id: "officeAddin.powerpoint.changes.warning.copyLosses",
        message: `Slide ${position}: the copy may lack the slide's speaker notes and comments.`,
      });
    case "layout_leaves_text":
      return t({
        id: "officeAddin.powerpoint.changes.warning.layoutLeavesText",
        message: `Slide ${position}: text in placeholders the new layout lacks stays where it is.`,
      });
    case "mixed_format": {
      const shape = quote(warning.shape);
      return t({
        id: "officeAddin.powerpoint.changes.warning.mixedFormat",
        message: `Slide ${position}: the mixed formatting in the changed text of “${shape}” becomes one style.`,
      });
    }
    case "link_removed": {
      const shape = quote(warning.shape);
      return t({
        id: "officeAddin.powerpoint.changes.warning.linkRemoved",
        message: `Slide ${position}: the link on the changed text of “${shape}” is removed.`,
      });
    }
    case "line_break_goes": {
      const shape = quote(warning.shape);
      return t({
        id: "officeAddin.powerpoint.changes.warning.lineBreakGoes",
        message: `Slide ${position}: the line break in the rewritten paragraph of “${shape}” goes.`,
      });
    }
    case "height_from_text": {
      const shape = quote(warning.shape);
      return t({
        id: "officeAddin.powerpoint.changes.warning.heightFromText",
        message: `Slide ${position}: PowerPoint sets the height of “${shape}” from its text.`,
      });
    }
    case "format_stays": {
      const shape = quote(warning.shape);
      return t({
        id: "officeAddin.powerpoint.changes.warning.formatStays",
        message: `Slide ${position}: the moved paragraphs of “${shape}” take the formatting of the places they move to.`,
      });
    }
    case "merge_joins_text": {
      const shape = quote(warning.shape);
      return t({
        id: "officeAddin.powerpoint.changes.warning.mergeJoinsText",
        message: `Slide ${position}: several of the cells merged in “${shape}” hold text, which PowerPoint may not all keep.`,
      });
    }
    case "overlap": {
      const shape = quote(warning.shape);
      const other = quote(warning.other);
      return t({
        id: "officeAddin.powerpoint.changes.warning.overlap",
        message: `Slide ${position}: “${shape}” will overlap “${other}”.`,
      });
    }
    case "keep_out": {
      const shape = quote(warning.shape);
      return t({
        id: "officeAddin.powerpoint.changes.warning.keepOut",
        message: `Slide ${position}: “${shape}” will reach into an area the layout keeps clear.`,
      });
    }
    case "copy_risk":
      return t({
        id: "officeAddin.powerpoint.changes.warning.copyRiskComments",
        message: `Slide ${position}: comments on it may not come along to the copy.`,
      });
    case "copy_links": {
      const { references } = warning;
      if (!references)
        return t({
          id: "officeAddin.powerpoint.changes.warning.copyLinksUnknown",
          message: `Slide ${position}: links, zooms and custom shows that lead to it will no longer reach it once the copy replaces it.`,
        });
      const slides = slideList(references.slides);
      const shows = references.shows
        .map((name) => `“${quote(name)}”`)
        .join(", ");
      if (references.slides.length > 0 && references.shows.length > 0)
        return t({
          id: "officeAddin.powerpoint.changes.warning.copyLinksBoth",
          message: `Slide ${position}: links or zooms on slides ${slides} and the custom shows ${shows} will no longer reach it once the copy replaces it.`,
        });
      return references.slides.length > 0
        ? t({
            id: "officeAddin.powerpoint.changes.warning.copyLinksSlides",
            message: `Slide ${position}: links or zooms on slides ${slides} will no longer reach it once the copy replaces it.`,
          })
        : t({
            id: "officeAddin.powerpoint.changes.warning.copyLinksShows",
            message: `Slide ${position}: the custom shows ${shows} will no longer include it once the copy replaces it.`,
          });
    }
    case "notes_format":
      return t({
        id: "officeAddin.powerpoint.changes.warning.notesFormat",
        message: `Slide ${position}: the mixed formatting of the speaker notes becomes one style.`,
      });
    case "round_trip_unavailable":
      switch (warning.reason) {
        case "export":
          return t({
            id: "officeAddin.powerpoint.changes.warning.roundTripUnavailable",
            message: `Slide ${position}: PowerPoint did not hand over the slide, so its notes, chart data or hidden state are not changed from here.`,
          });
        case "comments":
          return t({
            id: "officeAddin.powerpoint.changes.warning.roundTripComments",
            message: `Slide ${position} has comments, which a copy of the slide would not keep, so its notes, chart data or hidden state are not changed from here.`,
          });
        case "notes_unknown":
          return t({
            id: "officeAddin.powerpoint.changes.warning.roundTripNotesUnknown",
            message: `Slide ${position}: PowerPoint does not show whether it has speaker notes, which a copy of the slide could lose, so its notes, chart data or hidden state are not changed from here.`,
          });
        case "links_out":
          return t({
            id: "officeAddin.powerpoint.changes.warning.roundTripLinksOut",
            message: `Slide ${position} leads to other slides through zooms, action buttons or links, which a copy of the slide would not keep, so its notes, chart data or hidden state are not changed from here.`,
          });
      }
      break;
    case "chart_not_written": {
      const shape = quote(warning.shape);
      switch (warning.reason) {
        case "linked":
          return t({
            id: "officeAddin.powerpoint.changes.warning.chartLinked",
            message: `Slide ${position}: “${shape}” takes its data from a workbook outside the presentation, so its data is not changed from here.`,
          });
        case "chart_type":
          return t({
            id: "officeAddin.powerpoint.changes.warning.chartType",
            message: `Slide ${position}: PowerPoint keeps the data of “${shape}” out of the pane's reach, so it is not changed from here.`,
          });
        case "formulas":
          return t({
            id: "officeAddin.powerpoint.changes.warning.chartFormulas",
            message: `Slide ${position}: formulas in the data sheet of “${shape}” calculate its values, so they are not changed from here.`,
          });
        case "layout":
          return t({
            id: "officeAddin.powerpoint.changes.warning.chartLayout",
            message: `Slide ${position}: the data of “${shape}” is laid out in a way the pane cannot write, so it is not changed from here.`,
          });
        case "sheet":
          return t({
            id: "officeAddin.powerpoint.changes.warning.chartSheet",
            message: `Slide ${position}: the data sheet of “${shape}” holds other values than the slide shows, so its data is not changed from here.`,
          });
        case "too_large":
          return t({
            id: "officeAddin.powerpoint.changes.warning.chartTooLarge",
            message: `Slide ${position}: “${shape}” has too many points to edit safely, so its data is not changed from here.`,
          });
      }
    }
  }
}

/** The chart points a card lists one by one; the rest are counted. */
const MAX_CHART_POINTS_LISTED = 3;

const pointValue = (value: number | null | undefined) =>
  value === null || value === undefined
    ? "–"
    : String(Number(value.toPrecision(12)));

/** Each point the change gives another value, as "series · category: old → new". */
export function chartPointChanges(
  op: Extract<DraftOp, { op: "set_chart_data" }>,
): string[] {
  const { edit, before } = op;
  const categories = edit.categories ?? before.categories;
  const out: string[] = [];
  for (const s of edit.series ?? []) {
    if (!s.values) continue;
    const old = before.series[s.index]?.values ?? [];
    const name = quote(
      (before.series[s.index]?.name ?? String(s.index + 1)).replace(
        /\s+/g,
        " ",
      ),
    );
    for (let i = 0; i < Math.max(old.length, s.values.length); i++) {
      const from = old[i] ?? null;
      const to = s.values[i] ?? null;
      if (
        from === to ||
        (from !== null &&
          to !== null &&
          Math.abs(from - to) <= 1e-9 * Math.max(1, Math.abs(from)))
      )
        continue;
      const category = quote(
        (categories[i] ?? String(i + 1)).replace(/\s+/g, " "),
      );
      out.push(
        `${name} · ${category}: ${pointValue(from)} → ${pointValue(to)}`,
      );
    }
  }
  return out;
}

/** What a chart change touches, in the card's words: each changed point, up to a few, then a count. */
function chartParts(
  op: Extract<DraftOp, { op: "set_chart_data" }>,
  listed = MAX_CHART_POINTS_LISTED,
): string {
  const { edit, before } = op;
  const parts: string[] = [];
  const points = chartPointChanges(op);
  if (points.length > 0) {
    const shown = points.slice(0, listed);
    const left = points.length - shown.length;
    parts.push(
      [
        ...shown,
        ...(left > 0
          ? [
              t({
                id: "officeAddin.powerpoint.changes.chart.morePoints",
                message: plural(left, {
                  one: "# more value",
                  other: "# more values",
                }),
              }),
            ]
          : []),
      ].join(", "),
    );
  }
  if (edit.categories) {
    const from = before.categories.length;
    const to = edit.categories.length;
    parts.push(
      from === to
        ? t({
            id: "officeAddin.powerpoint.changes.chart.categories",
            message: "categories",
          })
        : t({
            id: "officeAddin.powerpoint.changes.chart.categoryCount",
            message: `categories (${from} → ${to})`,
          }),
    );
  }
  if ((edit.series ?? []).some((s) => s.name !== undefined))
    parts.push(
      t({
        id: "officeAddin.powerpoint.changes.chart.names",
        message: "series names",
      }),
    );
  for (const added of (edit.addSeries ?? []).slice(0, 2)) {
    const name = quote(added.name);
    parts.push(
      t({
        id: "officeAddin.powerpoint.changes.chart.newSeries",
        message: `a new series “${name}”`,
      }),
    );
  }
  if (edit.title === null)
    parts.push(
      t({
        id: "officeAddin.powerpoint.changes.chart.noTitle",
        message: "no title",
      }),
    );
  else if (edit.title !== undefined) {
    const title = quote(edit.title);
    parts.push(
      t({
        id: "officeAddin.powerpoint.changes.chart.title",
        message: `the title “${title}”`,
      }),
    );
  }
  if (edit.axisTitles)
    parts.push(
      t({
        id: "officeAddin.powerpoint.changes.chart.axisTitles",
        message: "axis titles",
      }),
    );
  if (edit.dataLabels?.length)
    parts.push(
      t({
        id: "officeAddin.powerpoint.changes.chart.labels",
        message: "data labels",
      }),
    );
  return parts.join(", ");
}

function where(anchor: string, positions: ReadonlyMap<string, number>) {
  if (anchor === START)
    return t({
      id: "officeAddin.powerpoint.changes.atStart",
      message: "at the start",
    });
  if (anchor === END)
    return t({
      id: "officeAddin.powerpoint.changes.atEnd",
      message: "at the end",
    });
  const position = positions.get(anchor) ?? 0;
  return t({
    id: "officeAddin.powerpoint.changes.afterSlide",
    message: `after slide ${position}`,
  });
}

/** Layout names in order of first use, each with its count where it repeats. */
function layoutList(layouts: readonly { name: string }[]): string {
  const counts = new Map<string, number>();
  for (const { name } of layouts) counts.set(name, (counts.get(name) ?? 0) + 1);
  return cap(
    [...counts]
      .map(([name, count]) => (count === 1 ? name : `${name} ×${count}`))
      .join(", "),
    MAX_LAYOUT_LIST_CHARACTERS,
  );
}

/** In a deck with several masters, the layouts slides keep from their file name their master. */
function ofMaster(
  layouts: string,
  masterId: string | undefined,
  masters: ReadonlyMap<string, string>,
): string {
  if (masters.size < 2 || !masterId) return layouts;
  const master = quote(masters.get(masterId) ?? "");
  return t({
    id: "officeAddin.powerpoint.changes.layoutsOfMaster",
    message: `${layouts} (master ${master})`,
  });
}

function alignmentText(alignment: PowerPointAlignment): string {
  switch (alignment) {
    case "left":
      return t({
        id: "officeAddin.powerpoint.changes.format.left",
        message: "aligned left",
      });
    case "center":
      return t({
        id: "officeAddin.powerpoint.changes.format.center",
        message: "centred",
      });
    case "right":
      return t({
        id: "officeAddin.powerpoint.changes.format.right",
        message: "aligned right",
      });
    case "justify":
      return t({
        id: "officeAddin.powerpoint.changes.format.justify",
        message: "justified",
      });
  }
}

/** A flagged set_link that would have removed a link. */
export const unlinkText = () =>
  t({
    id: "officeAddin.powerpoint.flags.unlink",
    message: "remove the link",
  });

/** A flagged reorder_paragraphs whose texts were not read, by paragraph numbers from 1. */
export function paragraphOrderText(order: readonly number[]): string {
  const list = order.map((from) => from + 1).join(", ");
  return t({
    id: "officeAddin.powerpoint.flags.paragraphOrder",
    message: `paragraphs in the order ${list}`,
  });
}

/** What a format operation changes, in the card's words. */
export function formatList(
  font: FontWrite,
  alignment: PowerPointAlignment | null,
): string {
  const parts: string[] = [];
  if (font.bold !== undefined)
    parts.push(
      font.bold
        ? t({
            id: "officeAddin.powerpoint.changes.format.bold",
            message: "bold",
          })
        : t({
            id: "officeAddin.powerpoint.changes.format.notBold",
            message: "not bold",
          }),
    );
  if (font.italic !== undefined)
    parts.push(
      font.italic
        ? t({
            id: "officeAddin.powerpoint.changes.format.italic",
            message: "italic",
          })
        : t({
            id: "officeAddin.powerpoint.changes.format.notItalic",
            message: "not italic",
          }),
    );
  if (font.underline !== undefined)
    parts.push(
      font.underline
        ? t({
            id: "officeAddin.powerpoint.changes.format.underlined",
            message: "underlined",
          })
        : t({
            id: "officeAddin.powerpoint.changes.format.notUnderlined",
            message: "not underlined",
          }),
    );
  if (font.name !== undefined) {
    const name = quote(font.name);
    parts.push(
      t({
        id: "officeAddin.powerpoint.changes.format.font",
        message: `font ${name}`,
      }),
    );
  }
  if (font.size !== undefined) {
    const size = font.size;
    parts.push(
      t({
        id: "officeAddin.powerpoint.changes.format.size",
        message: `${size} pt`,
      }),
    );
  }
  if (font.color !== undefined) {
    const color = font.color;
    parts.push(
      t({
        id: "officeAddin.powerpoint.changes.format.color",
        message: `colour ${color}`,
      }),
    );
  }
  if (alignment !== null) parts.push(alignmentText(alignment));
  return parts.join(", ");
}

/** Rows and columns as the user counts them, from 1. */
const span = (from: number, count: number) =>
  count === 1 ? `${from + 1}` : `${from + 1}–${from + count}`;

function tablePhrase(
  op: Extract<DraftOp, { op: "edit_table_structure" }>,
  position: number,
): string {
  const name = quote(op.shape.name);
  const count = op.count;
  const at = span(op.index, 1);
  const end =
    op.index >= (op.action === "add_rows" ? op.before.rows : op.before.columns);
  switch (op.action) {
    case "add_rows":
      return end
        ? t({
            id: "officeAddin.powerpoint.changes.addRowsEnd",
            message: plural(count, {
              one: `on slide ${position} add # row at the end of “${name}”`,
              other: `on slide ${position} add # rows at the end of “${name}”`,
            }),
          })
        : t({
            id: "officeAddin.powerpoint.changes.addRows",
            message: plural(count, {
              one: `on slide ${position} add # row above row ${at} of “${name}”`,
              other: `on slide ${position} add # rows above row ${at} of “${name}”`,
            }),
          });
    case "add_columns":
      return end
        ? t({
            id: "officeAddin.powerpoint.changes.addColumnsEnd",
            message: plural(count, {
              one: `on slide ${position} add # column at the end of “${name}”`,
              other: `on slide ${position} add # columns at the end of “${name}”`,
            }),
          })
        : t({
            id: "officeAddin.powerpoint.changes.addColumns",
            message: plural(count, {
              one: `on slide ${position} add # column before column ${at} of “${name}”`,
              other: `on slide ${position} add # columns before column ${at} of “${name}”`,
            }),
          });
    case "delete_rows": {
      const rows = span(op.index, count);
      return t({
        id: "officeAddin.powerpoint.changes.deleteRows",
        message: plural(count, {
          one: `on slide ${position} delete row ${rows} of “${name}”`,
          other: `on slide ${position} delete rows ${rows} of “${name}”`,
        }),
      });
    }
    case "delete_columns": {
      const columns = span(op.index, count);
      return t({
        id: "officeAddin.powerpoint.changes.deleteColumns",
        message: plural(count, {
          one: `on slide ${position} delete column ${columns} of “${name}”`,
          other: `on slide ${position} delete columns ${columns} of “${name}”`,
        }),
      });
    }
    case "merge_cells": {
      const area = op.area!;
      const rows = span(area.row, area.rows);
      const columns = span(area.column, area.columns);
      return t({
        id: "officeAddin.powerpoint.changes.mergeCells",
        message: `on slide ${position} merge the cells of rows ${rows}, columns ${columns} of “${name}”`,
      });
    }
    case "split_cell": {
      const area = op.area!;
      const row = area.row + 1;
      const column = area.column + 1;
      const rows = area.rows;
      const columns = area.columns;
      return t({
        id: "officeAddin.powerpoint.changes.splitCell",
        message: `on slide ${position} split the cell in row ${row}, column ${column} of “${name}” into ${rows} × ${columns} cells`,
      });
    }
  }
}

/** `short` leaves the titles out of the phrases for slides that go. */
function phrase(
  op: DraftOp,
  positions: ReadonlyMap<string, number>,
  titles: ReadonlyMap<string, string | null>,
  masters: ReadonlyMap<string, string>,
  short = false,
): string {
  switch (op.op) {
    case "insert_slides": {
      const place = where(op.anchor, positions);
      const masterId = op.layouts[0]?.masterId;
      const first = op.layouts[0]?.name ?? "";
      const layout = op.ownLayouts ? ofMaster(first, masterId, masters) : first;
      const title = op.file.titles.find(Boolean);
      const count = op.file.slideCount;
      if (count > 1 && op.ownLayouts) {
        const layouts = ofMaster(layoutList(op.layouts), masterId, masters);
        return title
          ? t({
              id: "officeAddin.powerpoint.changes.insertManyOwnLayouts",
              message: `insert ${count} slides (“${quote(title)}”, …) ${place}, each on its own layout: ${layouts}`,
            })
          : t({
              id: "officeAddin.powerpoint.changes.insertManyOwnLayoutsUntitled",
              message: `insert ${count} slides ${place}, each on its own layout: ${layouts}`,
            });
      }
      if (count === 1)
        return title
          ? t({
              id: "officeAddin.powerpoint.changes.insertOne",
              message: `insert “${quote(title)}” ${place} (layout ${layout})`,
            })
          : t({
              id: "officeAddin.powerpoint.changes.insertOneUntitled",
              message: `insert a slide ${place} (layout ${layout})`,
            });
      return title
        ? t({
            id: "officeAddin.powerpoint.changes.insertMany",
            message: `insert ${count} slides (“${quote(title)}”, …) ${place}`,
          })
        : t({
            id: "officeAddin.powerpoint.changes.insertManyUntitled",
            message: `insert ${count} slides ${place}`,
          });
    }
    case "add_slide": {
      const place = where(op.anchor, positions);
      const layout = op.layout.name;
      return op.title
        ? t({
            id: "officeAddin.powerpoint.changes.add",
            message: `add “${quote(op.title)}” ${place} (layout ${layout})`,
          })
        : t({
            id: "officeAddin.powerpoint.changes.addUntitled",
            message: `add a slide ${place} (layout ${layout})`,
          });
    }
    case "replace_slide": {
      const position = positions.get(op.slideId) ?? 0;
      const title = short ? undefined : op.file.titles.find(Boolean);
      return title
        ? t({
            id: "officeAddin.powerpoint.changes.replace",
            message: `replace slide ${position} with “${quote(title)}”`,
          })
        : t({
            id: "officeAddin.powerpoint.changes.replaceUntitled",
            message: `replace slide ${position} with a new slide`,
          });
    }
    case "delete_slide": {
      const position = positions.get(op.slideId) ?? 0;
      const title = short ? null : titles.get(op.slideId);
      return title
        ? t({
            id: "officeAddin.powerpoint.changes.delete",
            message: `delete slide ${position} (“${quote(title)}”)`,
          })
        : t({
            id: "officeAddin.powerpoint.changes.deleteUntitled",
            message: `delete slide ${position}`,
          });
    }
    case "move_slide": {
      const position = positions.get(op.slideId) ?? 0;
      if (op.anchor === START)
        return t({
          id: "officeAddin.powerpoint.changes.moveToStart",
          message: `move slide ${position} to the start`,
        });
      if (op.anchor === END)
        return t({
          id: "officeAddin.powerpoint.changes.moveToEnd",
          message: `move slide ${position} to the end`,
        });
      const place = where(op.anchor, positions);
      return t({
        id: "officeAddin.powerpoint.changes.move",
        message: `move slide ${position} ${place}`,
      });
    }
    case "change_layout": {
      const position = positions.get(op.slideId) ?? 0;
      const layout = op.layout.name;
      return t({
        id: "officeAddin.powerpoint.changes.layout",
        message: `give slide ${position} the layout ${layout}`,
      });
    }
    case "replace_text": {
      const position = positions.get(op.slideId) ?? 0;
      const from = quote(op.old);
      const to = quote(op.text);
      return op.text
        ? t({
            id: "officeAddin.powerpoint.changes.replaceText",
            message: `on slide ${position} change “${from}” to “${to}”`,
          })
        : t({
            id: "officeAddin.powerpoint.changes.removeText",
            message: `on slide ${position} remove “${from}”`,
          });
    }
    case "set_paragraph": {
      const position = positions.get(op.slideId) ?? 0;
      const from = quote(op.old.replace(/[\r\n\v]+/g, " "));
      const to = quote(op.text.replace(/\n+/g, " "));
      const level = op.level ?? 0;
      if (!op.rewrite)
        return t({
          id: "officeAddin.powerpoint.changes.levelParagraph",
          message: `on slide ${position} put “${from}” at indent level ${level}`,
        });
      if (op.level !== null)
        return t({
          id: "officeAddin.powerpoint.changes.rewriteParagraphLevel",
          message: `on slide ${position} rewrite “${from}” as “${to}” at indent level ${level}`,
        });
      return op.text
        ? t({
            id: "officeAddin.powerpoint.changes.rewriteParagraph",
            message: `on slide ${position} rewrite “${from}” as “${to}”`,
          })
        : t({
            id: "officeAddin.powerpoint.changes.emptyParagraph",
            message: `on slide ${position} empty the paragraph “${from}”`,
          });
    }
    case "set_format": {
      const position = positions.get(op.slideId) ?? 0;
      const looks = formatList(op.font, op.alignment);
      if (op.scope === "shape") {
        const name = quote(op.shape.name);
        return t({
          id: "officeAddin.powerpoint.changes.formatShape",
          message: `on slide ${position} format the text of “${name}”: ${looks}`,
        });
      }
      const text = quote(op.old.replace(/[\r\n\v]+/g, " "));
      return t({
        id: "officeAddin.powerpoint.changes.formatText",
        message: `on slide ${position} format “${text}”: ${looks}`,
      });
    }
    case "set_alt_text": {
      const position = positions.get(op.slideId) ?? 0;
      const name = quote(op.shape.name);
      // The description is the alt text proper; a cleared one is no title set.
      const said = op.description !== null ? op.description : op.title;
      if (said) {
        const text = quote(said.replace(/\s+/g, " "));
        return t({
          id: "officeAddin.powerpoint.changes.altText",
          message: `on slide ${position} set the alt text of “${name}” to “${text}”`,
        });
      }
      if (op.decorative)
        return t({
          id: "officeAddin.powerpoint.changes.decorative",
          message: `on slide ${position} mark “${name}” as decorative`,
        });
      if (op.decorative === false)
        return t({
          id: "officeAddin.powerpoint.changes.notDecorative",
          message: `on slide ${position} mark “${name}” as not decorative`,
        });
      return t({
        id: "officeAddin.powerpoint.changes.clearAltText",
        message: `on slide ${position} clear the alt text of “${name}”`,
      });
    }
    case "set_link": {
      const position = positions.get(op.slideId) ?? 0;
      const what = quote(op.range ? op.range.old : op.shape.name);
      if (op.address === null)
        return t({
          id: "officeAddin.powerpoint.changes.unlink",
          message: `on slide ${position} remove the link from “${what}”`,
        });
      const address = quote(op.address.replace(/^mailto:/i, ""));
      return t({
        id: "officeAddin.powerpoint.changes.link",
        message: `on slide ${position} link “${what}” to ${address}`,
      });
    }
    case "edit_table_structure":
      return tablePhrase(op, positions.get(op.slideId) ?? 0);
    case "add_table": {
      const position = positions.get(op.slideId) ?? 0;
      const rows = op.rows;
      const columns = op.columns;
      const first = op.values?.flat().find((text) => text.trim());
      if (first) {
        const text = quote(first.replace(/\s+/g, " "));
        return t({
          id: "officeAddin.powerpoint.changes.addTableNamed",
          message: `on slide ${position} add a table of ${rows} × ${columns} cells (“${text}”, …)`,
        });
      }
      return t({
        id: "officeAddin.powerpoint.changes.addTable",
        message: `on slide ${position} add an empty table of ${rows} × ${columns} cells`,
      });
    }
    case "fill_placeholder": {
      const position = positions.get(op.slideId) ?? 0;
      const role = op.shape.placeholderType;
      if (role === "Title" || role === "CenterTitle")
        return t({
          id: "officeAddin.powerpoint.changes.fillTitle",
          message: `fill the title on slide ${position}`,
        });
      if (role === "Subtitle")
        return t({
          id: "officeAddin.powerpoint.changes.fillSubtitle",
          message: `fill the subtitle on slide ${position}`,
        });
      const name = quote(op.shape.name);
      return t({
        id: "officeAddin.powerpoint.changes.fillNamed",
        message: `fill “${name}” on slide ${position}`,
      });
    }
    case "place_shape": {
      const position = positions.get(op.slideId) ?? 0;
      const name = quote(op.shape.name);
      const moves = "left" in op.write || "top" in op.write;
      const sizes = "width" in op.write || "height" in op.write;
      const degrees = op.rotation ?? 0;
      const placed =
        moves && sizes
          ? t({
              id: "officeAddin.powerpoint.changes.moveAndResizeShape",
              message: `move and resize “${name}” on slide ${position}`,
            })
          : moves
            ? t({
                id: "officeAddin.powerpoint.changes.moveShape",
                message: `move “${name}” on slide ${position}`,
              })
            : sizes
              ? t({
                  id: "officeAddin.powerpoint.changes.resizeShape",
                  message: `resize “${name}” on slide ${position}`,
                })
              : null;
      if (op.rotation === null) return placed ?? "";
      return placed
        ? t({
            id: "officeAddin.powerpoint.changes.placedAndTurned",
            message: `${placed}, turned to ${degrees}°`,
          })
        : t({
            id: "officeAddin.powerpoint.changes.turnShape",
            message: `turn “${name}” on slide ${position} to ${degrees}°`,
          });
    }
    case "duplicate_slide": {
      const position = positions.get(op.slideId) ?? 0;
      const title = titles.get(op.slideId);
      const place = where(op.anchor, positions);
      const named = title ? quote(title) : null;
      if (op.anchor === op.slideId)
        return named
          ? t({
              id: "officeAddin.powerpoint.changes.duplicateNext",
              message: `copy slide ${position} (“${named}”) right after it`,
            })
          : t({
              id: "officeAddin.powerpoint.changes.duplicateNextUntitled",
              message: `copy slide ${position} right after it`,
            });
      return named
        ? t({
            id: "officeAddin.powerpoint.changes.duplicate",
            message: `copy slide ${position} (“${named}”) ${place}`,
          })
        : t({
            id: "officeAddin.powerpoint.changes.duplicateUntitled",
            message: `copy slide ${position} ${place}`,
          });
    }
    case "reorder_paragraphs": {
      const position = positions.get(op.slideId) ?? 0;
      const name = quote(op.shape.name);
      const first = op.texts
        .slice(0, 2)
        .map((text) => `“${quote(text.replace(/\s+/g, " "))}”`)
        .join(", ");
      return t({
        id: "officeAddin.powerpoint.changes.reorderParagraphs",
        message: `on slide ${position} reorder the paragraphs of “${name}”: ${first}, …`,
      });
    }
    case "delete_shape": {
      const position = positions.get(op.slideId) ?? 0;
      const name = quote(op.shape.name);
      return t({
        id: "officeAddin.powerpoint.changes.deleteShape",
        message: `delete “${name}” on slide ${position}`,
      });
    }
    case "set_z_order": {
      const position = positions.get(op.slideId) ?? 0;
      const name = quote(op.shape.name);
      switch (op.position) {
        case "front":
          return t({
            id: "officeAddin.powerpoint.changes.bringToFront",
            message: `bring “${name}” on slide ${position} to the front`,
          });
        case "back":
          return t({
            id: "officeAddin.powerpoint.changes.sendToBack",
            message: `send “${name}” on slide ${position} to the back`,
          });
        case "forward":
          return t({
            id: "officeAddin.powerpoint.changes.bringForward",
            message: `bring “${name}” on slide ${position} forward`,
          });
        case "backward":
          return t({
            id: "officeAddin.powerpoint.changes.sendBackward",
            message: `send “${name}” on slide ${position} backward`,
          });
      }
      return "";
    }
    case "add_text_box": {
      const position = positions.get(op.slideId) ?? 0;
      const text = quote(op.text.replace(/\s+/g, " ").trim());
      return t({
        id: "officeAddin.powerpoint.changes.addTextBox",
        message: `on slide ${position} add a text box “${text}”`,
      });
    }
    case "set_notes": {
      const position = positions.get(op.slideId) ?? 0;
      const first = op.paragraphs.find((text) => text.trim());
      if (!first)
        return t({
          id: "officeAddin.powerpoint.changes.removeNotes",
          message: `remove the speaker notes of slide ${position}`,
        });
      const text = quote(first.replace(/\s+/g, " ").trim());
      // The notes are replaced whole: where they take several paragraphs, the card says how many,
      // so a quote of the first is not taken for all of them.
      const count = op.paragraphs.filter((paragraph) =>
        paragraph.trim(),
      ).length;
      if (count > 1)
        return t({
          id: "officeAddin.powerpoint.changes.setNotesParagraphs",
          message: `replace the speaker notes of slide ${position} with ${count} paragraphs, starting “${text}”`,
        });
      return t({
        id: "officeAddin.powerpoint.changes.setNotes",
        message: `give slide ${position} the speaker notes “${text}”`,
      });
    }
    case "hide_slide": {
      const position = positions.get(op.slideId) ?? 0;
      return t({
        id: "officeAddin.powerpoint.changes.hideSlide",
        message: `hide slide ${position} in the slide show`,
      });
    }
    case "unhide_slide": {
      const position = positions.get(op.slideId) ?? 0;
      return t({
        id: "officeAddin.powerpoint.changes.unhideSlide",
        message: `show slide ${position} in the slide show again`,
      });
    }
    case "set_chart_data": {
      const position = positions.get(op.slideId) ?? 0;
      const name = quote(op.chart.name);
      const parts = chartParts(op, short ? 1 : MAX_CHART_POINTS_LISTED);
      return t({
        id: "officeAddin.powerpoint.changes.chartData",
        message: `on slide ${position} change “${name}”: ${parts}`,
      });
    }
    case "edit_table": {
      const position = positions.get(op.slideId) ?? 0;
      const cells = op.cells.length;
      const written = op.cells.find((cell) => cell.text.trim());
      const to = written ? quote(written.text.trim().replace(/\s+/g, " ")) : "";
      if (cells === 1 && written)
        return t({
          id: "officeAddin.powerpoint.changes.tableCell",
          message: `on slide ${position} set a table cell to “${to}”`,
        });
      if (cells === 1) {
        const from = quote(op.cells[0].old.replace(/\s+/g, " "));
        return t({
          id: "officeAddin.powerpoint.changes.emptyTableCell",
          message: `on slide ${position} empty the table cell “${from}”`,
        });
      }
      if (written)
        return t({
          id: "officeAddin.powerpoint.changes.tableCellsNamed",
          message: plural(cells, {
            one: `on slide ${position} set # table cell (“${to}”, …)`,
            other: `on slide ${position} set # table cells (“${to}”, …)`,
          }),
        });
      return t({
        id: "officeAddin.powerpoint.changes.tableCells",
        message: plural(op.cells.length, {
          one: `change # table cell on slide ${position}`,
          other: `change # table cells on slide ${position}`,
        }),
      });
    }
  }
}

/**
 * The last resort for a summary that cannot name every notes, chart and hidden-state operation:
 * one line per slide that says what is written there ("slide 3: speaker notes, data of 2 charts,
 * hidden"), on the first of its operations; the others on that slide add nothing.
 */
function slideLines(
  ops: readonly DraftOp[],
  phrases: readonly string[],
  positions: ReadonlyMap<string, number>,
): string[] {
  const first = new Map<string, number>();
  const parts = new Map<string, string[]>();
  ops.forEach((op, i) => {
    if (!isRoundTripOp(op.op) || !("slideId" in op)) return;
    if (!first.has(op.slideId)) first.set(op.slideId, i);
    parts.set(op.slideId, [...(parts.get(op.slideId) ?? []), op.op]);
  });
  return phrases.map((text, i) => {
    const op = ops[i];
    if (!isRoundTripOp(op.op) || !("slideId" in op)) return text;
    if (first.get(op.slideId) !== i) return "";
    const kinds = parts.get(op.slideId) ?? [];
    const charts = kinds.filter((kind) => kind === "set_chart_data").length;
    const what = [
      ...(kinds.includes("set_notes")
        ? [
            t({
              id: "officeAddin.powerpoint.changes.slideLine.notes",
              message: "speaker notes",
            }),
          ]
        : []),
      ...(charts > 0
        ? [
            t({
              id: "officeAddin.powerpoint.changes.slideLine.charts",
              message: plural(charts, {
                one: "data of # chart",
                other: "data of # charts",
              }),
            }),
          ]
        : []),
      ...(kinds.includes("hide_slide")
        ? [
            t({
              id: "officeAddin.powerpoint.changes.slideLine.hidden",
              message: "hidden in the slide show",
            }),
          ]
        : []),
      ...(kinds.includes("unhide_slide")
        ? [
            t({
              id: "officeAddin.powerpoint.changes.slideLine.shown",
              message: "shown in the slide show again",
            }),
          ]
        : []),
    ].join(", ");
    const position = positions.get(op.slideId) ?? 0;
    return t({
      id: "officeAddin.powerpoint.changes.slideLine",
      message: `slide ${position}: ${what}`,
    });
  });
}

/** Existing slides the change names, and the new slides it makes. */
function changedSlideCount(ops: readonly DraftOp[]): number {
  // A copied slide itself stays as it is.
  const existing = new Set(
    ops.flatMap((op) =>
      "slideId" in op && op.op !== "duplicate_slide" ? [op.slideId] : [],
    ),
  );
  const made = ops.reduce(
    (n, op) =>
      n +
      (op.op === "insert_slides"
        ? op.file.slideCount
        : op.op === "add_slide" || op.op === "duplicate_slide"
          ? 1
          : 0),
    0,
  );
  return existing.size + made;
}

const sentence = (text: string) => (/[.!?…]$/.test(text) ? text : `${text}.`);

/**
 * Operations the summary always names one by one: those that remove or replace a slide, and those
 * that write notes, chart data or the hidden state through an updated copy of the slide.
 */
const GOES = new Set([
  "delete_slide",
  "replace_slide",
  "set_notes",
  "set_chart_data",
  "hide_slide",
  "unhide_slide",
]);
const WARNING_RANK: Record<ValidationWarning["kind"], number> = {
  replace_losses: 0,
  copy_losses: 0,
  overlap: 1,
  keep_out: 1,
  link_removed: 2,
  mixed_format: 2,
  line_break_goes: 2,
  layout_leaves_text: 3,
  height_from_text: 3,
  format_stays: 2,
  copy_risk: 0,
  copy_links: 1,
  round_trip_unavailable: 1,
  chart_not_written: 1,
  notes_format: 2,
  merge_joins_text: 1,
};

export function powerpointFlagsText(count: number): string {
  return t({
    id: "officeAddin.powerpoint.changes.flags",
    message: plural(count, {
      one: "PowerPoint cannot make # change from here: check it by hand.",
      other: "PowerPoint cannot make # changes from here: check them by hand.",
    }),
  });
}

/**
 * Title and plain-words summary of a change in the pane's language: the intent, one phrase per
 * operation in list order with slide numbers as before the change, warnings, and how to undo it.
 * At most 500 characters. Deletes and replacements and the first warning always stay; other
 * phrases, then further warnings, go in while they fit, and the rest are counted. `shown` are
 * the warnings the summary names.
 */
export function powerpointApprovalPreview({
  intent,
  ops,
  deck,
  warnings,
  undoSteps,
  flags = 0,
  actions,
  presentationName,
  mac,
  notes = [],
}: {
  intent: string;
  ops: readonly DraftOp[];
  deck: DeckState;
  warnings: readonly ValidationWarning[];
  undoSteps: number;
  /** Writes the pane does not make, listed for the user to check by hand. */
  flags?: number;
  actions: string[];
  presentationName: string;
  mac: boolean;
  notes?: readonly CardNote[];
}): { preview: PowerPointApprovalPreview; shown: ValidationWarning[] } {
  const positions = new Map(deck.slides.map((slide, i) => [slide.id, i + 1]));
  const titles = new Map(deck.slides.map((slide) => [slide.id, slide.title]));
  const intentLine = intent.replace(/\s+/g, " ").trim();
  const countText = t({
    id: "officeAddin.powerpoint.changes.count",
    message: plural(changedSlideCount(ops), {
      one: "Change # slide:",
      other: "Change # slides:",
    }),
  });
  // The intent gives way first: it is cut, down to nothing, before any operation that must stay
  // goes unnamed.
  let intentRoom = MAX_INTENT_CHARACTERS;
  const headOf = (room: number) =>
    room >= 8 && intentLine
      ? `${sentence(cap(intentLine, room))} ${countText}`
      : countText;
  const entries = warningEntries(warnings, positions);
  const ranked = entries.map((entry) => entry.warnings[0]);
  const warningTexts = entries.map((entry) => entry.text);
  const undo = [
    ...notes.map(noteText),
    ...(undoSteps > 0 ? [powerpointUndoText(undoSteps, mac)] : []),
  ].join(" ");
  const flagged = flags > 0 ? powerpointFlagsText(flags) : "";
  const full = ops.map((op) => phrase(op, positions, titles, deck.masters));
  const short = ops.map((op) =>
    phrase(op, positions, titles, deck.masters, true),
  );
  const compose = (
    phrases: readonly string[],
    kept: ReadonlySet<number>,
    shown: number,
    withUndo = true,
  ) => {
    const left = phrases.length - kept.size;
    const listed = phrases.filter((text, i) => kept.has(i) && text).join("; ");
    const more =
      left > 0
        ? `${listed ? "; " : ""}${t({
            id: "officeAddin.powerpoint.changes.more",
            message: `and ${left} more`,
          })}`
        : "";
    const unshown = ranked.length - shown;
    const tail = [
      flagged,
      ...warningTexts.slice(0, shown),
      unshown > 0
        ? t({
            id: "officeAddin.powerpoint.changes.moreWarnings",
            message: plural(unshown, {
              one: "There is # more warning.",
              other: "There are # more warnings.",
            }),
          })
        : "",
      withUndo ? undo : "",
    ]
      .filter(Boolean)
      .join(" ");
    return `${headOf(intentRoom)} ${listed}${more}. ${tail}`;
  };
  const fits = (text: string) => text.length <= MAX_SUMMARY_CHARACTERS;
  // Notes, chart data and the hidden state are named, every one, whatever else gives way: the
  // intent, then the warnings, then the long phrases, then deletes and replacements, then the
  // phrases themselves, which shrink to one line per slide.
  const always = ops.flatMap((op, i) => (isRoundTripOp(op.op) ? [i] : []));
  const goes = ops.flatMap((op, i) =>
    GOES.has(op.op) && !isRoundTripOp(op.op) ? [i] : [],
  );
  let kept = new Set([...always, ...goes]);
  let shown = Math.min(1, ranked.length);
  let phrases: readonly string[] = fits(compose(full, kept, shown))
    ? full
    : short;
  const shrinkIntent = () => {
    while (!fits(compose(phrases, kept, shown)) && intentRoom >= 8)
      intentRoom = intentRoom > 40 ? intentRoom - 10 : intentRoom - 1;
  };
  shrinkIntent();
  if (!fits(compose(phrases, kept, shown))) {
    shown = 0;
    shrinkIntent();
  }
  if (!fits(compose(phrases, kept, shown)) && phrases === full) {
    phrases = short;
    intentRoom = MAX_INTENT_CHARACTERS;
    shrinkIntent();
  }
  while (!fits(compose(phrases, kept, shown)) && goes.length > 0)
    kept.delete(goes.pop()!);
  if (!fits(compose(phrases, kept, shown)))
    phrases = slideLines(ops, phrases, positions);
  intentRoom = MAX_INTENT_CHARACTERS;
  shrinkIntent();
  // The shortest phrases first, so a long chart phrase does not hide the notes or the text change
  // after it; they are listed in the change's order all the same.
  const byLength = ops
    .map((_, i) => i)
    .sort((a, b) => phrases[a].length - phrases[b].length);
  for (const i of byLength) {
    if (kept.has(i) || GOES.has(ops[i].op)) continue;
    const next = new Set([...kept, i]);
    if (fits(compose(phrases, next, shown))) kept = next;
  }
  while (shown < ranked.length && fits(compose(phrases, kept, shown + 1)))
    shown += 1;
  // The copies note and the undo line close the summary and are never cut: where even the shortest
  // summary is too long, the text before them is cut instead.
  const whole = compose(phrases, kept, shown);
  const summary = fits(whole)
    ? whole
    : undo && undo.length < MAX_SUMMARY_CHARACTERS - 1
      ? `${cap(compose(phrases, kept, shown, false), MAX_SUMMARY_CHARACTERS - undo.length - 1)} ${undo}`
      : cap(whole, MAX_SUMMARY_CHARACTERS);
  return {
    preview: {
      title: powerpointChangeTitle(presentationName),
      summary,
      actions,
      decide_on_screen: false,
    },
    shown: entries
      .slice(0, shown)
      .filter((entry) => summary.includes(entry.text))
      .flatMap((entry) => entry.warnings),
  };
}

/** Warnings the same for every copied slide where the file was not read (Mac): one sentence for all. */
const groupKey = (warning: ValidationWarning): string | null =>
  warning.kind === "copy_risk"
    ? "copy_risk"
    : warning.kind === "copy_links" && !warning.references
      ? "copy_links"
      : null;

function groupedWarningText(key: string, slides: string): string {
  return key === "copy_risk"
    ? t({
        id: "officeAddin.powerpoint.changes.warning.copyRiskCommentsMany",
        message: `Slides ${slides}: comments on them may not come along to the copies.`,
      })
    : t({
        id: "officeAddin.powerpoint.changes.warning.copyLinksUnknownMany",
        message: `Slides ${slides}: links, zooms and custom shows that lead to them will no longer reach them once the copies replace them.`,
      });
}

/**
 * The card's warnings in rank order, each with its text. The warnings a slide copy brings on every
 * slide alike are grouped into one sentence naming all their slides, so a change of several slides
 * does not spend the summary on repeating them.
 */
function warningEntries(
  warnings: readonly ValidationWarning[],
  positions: ReadonlyMap<string, number>,
): { text: string; warnings: ValidationWarning[] }[] {
  const ranked = [...warnings].sort(
    (a, b) => WARNING_RANK[a.kind] - WARNING_RANK[b.kind],
  );
  const groups = new Map<string, ValidationWarning[]>();
  for (const warning of ranked) {
    const key = groupKey(warning);
    if (key) groups.set(key, [...(groups.get(key) ?? []), warning]);
  }
  const entries: { text: string; warnings: ValidationWarning[] }[] = [];
  const done = new Set<string>();
  for (const warning of ranked) {
    const key = groupKey(warning);
    const group = key ? groups.get(key)! : [];
    if (key && group.length > 1) {
      if (done.has(key)) continue;
      done.add(key);
      const slides = [
        ...new Set(group.map((w) => positions.get(w.slideId) ?? 0)),
      ].sort((a, b) => a - b);
      entries.push({
        text: groupedWarningText(key, slideList(slides)),
        warnings: group,
      });
    } else
      entries.push({
        text: powerpointWarningText(
          warning,
          positions.get(warning.slideId) ?? 0,
        ),
        warnings: [warning],
      });
  }
  return entries;
}
