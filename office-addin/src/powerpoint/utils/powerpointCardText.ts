import { i18n } from "@lingui/core";
import { plural, t } from "@lingui/core/macro";

import { cardChangeCount, cardSlideCount } from "./powerpointCardItems";
import { shapeLabelText } from "./powerpointShapeLabel";

import type { CardItem, CardPlace, CardSpan } from "./powerpointCardItems";
import type { PowerPointAlignment } from "./powerpointChanges";
import type { FontWrite } from "./powerpointShapeChanges";

/*
 * The card's words for a change, in the active language: callers that show a change in the
 * conversation's language run these inside `inLocale`. Nothing here is stored; the receipt keeps
 * the items, and these render them when shown.
 */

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

/** What a format operation changes, in the card's words. */
export function formatList(
  font: FontWrite,
  alignment: PowerPointAlignment | null | undefined,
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
    const name = font.name;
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
  if (alignment) parts.push(alignmentText(alignment));
  return parts.join(", ");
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

/** A text quoted as the active language quotes: “…” in English, „…“ in German. */
export const cardQuote = (text: string) =>
  t({ id: "officeAddin.powerpoint.card.quote", message: `“${text}”` });

/** A slide's heading on the card, by its position before the change. */
export const cardSlideHeading = (slide: number) =>
  t({ id: "officeAddin.powerpoint.card.slide", message: `Slide ${slide}` });

function placeText(place: CardPlace): string {
  if (place === "start")
    return t({
      id: "officeAddin.powerpoint.card.atStart",
      message: "at the start",
    });
  if (place === "end")
    return t({
      id: "officeAddin.powerpoint.card.atEnd",
      message: "at the end",
    });
  const slide = place;
  return t({
    id: "officeAddin.powerpoint.card.afterSlide",
    message: `after slide ${slide}`,
  });
}

function rowText(row: CardSpan): string {
  if (row.header) return row.header;
  const number = row.index + 1;
  return t({ id: "officeAddin.powerpoint.card.row", message: `row ${number}` });
}

function columnText(column: CardSpan): string {
  if (column.header) return column.header;
  const number = column.index + 1;
  return t({
    id: "officeAddin.powerpoint.card.column",
    message: `column ${number}`,
  });
}

/** Rows and columns as the user counts them, from 1. */
const spanOf = (from: number, count: number) =>
  count === 1 ? `${from + 1}` : `${from + 1}–${from + count}`;

/** Slide numbers as a run ("5–6") where they follow each other, else listed ("4, 9"). */
const placesText = (places: readonly number[]) =>
  places.every((place, k) => place === places[0] + k)
    ? spanOf(places[0] - 1, places.length)
    : places.join(", ");

/** A number in the active language's way of writing it. */
function numberText(value: number | null | undefined): string {
  if (value === null || value === undefined) return "–";
  try {
    return new Intl.NumberFormat(i18n.locale || "en", {
      maximumFractionDigits: 10,
      useGrouping: false,
    }).format(value);
  } catch {
    return String(value);
  }
}

/** A slide size in points, in the active language's numbers: "960 × 540 pt". */
function sizeText(size: { width: number; height: number }): string {
  const width = numberText(Math.round(size.width * 10) / 10);
  const height = numberText(Math.round(size.height * 10) / 10);
  return t({
    id: "officeAddin.powerpoint.card.size",
    message: `${width} × ${height} pt`,
  });
}

const change = (from: string, to: string) =>
  t({
    id: "officeAddin.powerpoint.card.change",
    message: `“${from}” → “${to}”`,
  });

function tableText(item: Extract<CardItem, { kind: "table" }>): string {
  const count = item.count;
  const at = spanOf(item.index, 1);
  switch (item.action) {
    case "add_rows":
      return item.end
        ? t({
            id: "officeAddin.powerpoint.card.addRowsEnd",
            message: plural(count, {
              1: "Add # row at the end",
              other: "Add # rows at the end",
            }),
          })
        : t({
            id: "officeAddin.powerpoint.card.addRows",
            message: plural(count, {
              1: `Add # row above row ${at}`,
              other: `Add # rows above row ${at}`,
            }),
          });
    case "add_columns":
      return item.end
        ? t({
            id: "officeAddin.powerpoint.card.addColumnsEnd",
            message: plural(count, {
              1: "Add # column at the end",
              other: "Add # columns at the end",
            }),
          })
        : t({
            id: "officeAddin.powerpoint.card.addColumns",
            message: plural(count, {
              1: `Add # column before column ${at}`,
              other: `Add # columns before column ${at}`,
            }),
          });
    case "delete_rows": {
      const rows = spanOf(item.index, count);
      return t({
        id: "officeAddin.powerpoint.card.deleteRows",
        message: plural(count, {
          1: `Delete row ${rows}`,
          other: `Delete rows ${rows}`,
        }),
      });
    }
    case "delete_columns": {
      const columns = spanOf(item.index, count);
      return t({
        id: "officeAddin.powerpoint.card.deleteColumns",
        message: plural(count, {
          1: `Delete column ${columns}`,
          other: `Delete columns ${columns}`,
        }),
      });
    }
    case "merge_cells": {
      const area = item.area ?? { row: 0, column: 0, rows: 1, columns: 1 };
      const rows = spanOf(area.row, area.rows);
      const columns = spanOf(area.column, area.columns);
      return t({
        id: "officeAddin.powerpoint.card.mergeCells",
        message: `Merge the cells of rows ${rows}, columns ${columns}`,
      });
    }
    case "split_cell": {
      const area = item.area ?? { row: 0, column: 0, rows: 1, columns: 1 };
      const row = area.row + 1;
      const column = area.column + 1;
      const rows = area.rows;
      const columns = area.columns;
      return t({
        id: "officeAddin.powerpoint.card.splitCell",
        message: `Split the cell in row ${row}, column ${column} into ${rows} × ${columns} cells`,
      });
    }
  }
}

function chartText(item: Extract<CardItem, { kind: "chart" }>): string {
  const name = item.name ?? "";
  const at = item.at ?? "";
  const from = item.old ?? "";
  const to = item.new ?? "";
  switch (item.what) {
    case "value": {
      const before = numberText(item.from);
      const after = numberText(item.to);
      return t({
        id: "officeAddin.powerpoint.card.chartValue",
        message: `${name} · ${at}: ${before} → ${after}`,
      });
    }
    case "categories":
      return t({
        id: "officeAddin.powerpoint.card.chartCategories",
        message: `Categories: “${from}” → “${to}”`,
      });
    case "series":
      return t({
        id: "officeAddin.powerpoint.card.chartSeries",
        message: `Series name: “${from}” → “${to}”`,
      });
    case "new_series":
      return t({
        id: "officeAddin.powerpoint.card.chartNewSeries",
        message: `New series “${name}”: ${to}`,
      });
    case "title":
      return to
        ? t({
            id: "officeAddin.powerpoint.card.chartTitle",
            message: `Chart title: “${from}” → “${to}”`,
          })
        : t({
            id: "officeAddin.powerpoint.card.chartNoTitle",
            message: `Remove the chart title “${from}”`,
          });
    case "axis_title":
      if (!to)
        return name === "category"
          ? t({
              id: "officeAddin.powerpoint.card.chartNoCategoryAxis",
              message: "Remove the category axis title",
            })
          : t({
              id: "officeAddin.powerpoint.card.chartNoValueAxis",
              message: "Remove the value axis title",
            });
      return name === "category"
        ? t({
            id: "officeAddin.powerpoint.card.chartCategoryAxis",
            message: `Category axis title: “${to}”`,
          })
        : t({
            id: "officeAddin.powerpoint.card.chartValueAxis",
            message: `Value axis title: “${to}”`,
          });
    case "label":
      return t({
        id: "officeAddin.powerpoint.card.chartLabel",
        message: `Data label ${name} · ${at}: “${to}”`,
      });
  }
}

function newSlidesText(item: Extract<CardItem, { kind: "new_slides" }>) {
  const place = placeText(item.after);
  const count = item.count;
  const own = item.layouts.length > 1;
  const titled = item.titles.some(Boolean);
  const layout = item.layouts[0] ?? "";
  const title = item.titles[0] ?? "";
  if (count === 1)
    return titled
      ? t({
          id: "officeAddin.powerpoint.card.newSlide",
          message: `New slide “${title}” ${place} (layout ${layout})`,
        })
      : t({
          id: "officeAddin.powerpoint.card.newSlideUntitled",
          message: `New slide ${place} (layout ${layout})`,
        });
  if (own) {
    const slides = item.layouts
      .map((name, k) =>
        item.titles[k] ? `${cardQuote(item.titles[k])} (${name})` : `(${name})`,
      )
      .join(", ");
    return t({
      id: "officeAddin.powerpoint.card.newSlidesOwnLayouts",
      message: `${count} new slides ${place}, each on its own layout: ${slides}`,
    });
  }
  const titles = item.titles
    .filter(Boolean)
    .map((title) => cardQuote(title))
    .join(", ");
  return titled
    ? t({
        id: "officeAddin.powerpoint.card.newSlides",
        message: `${count} new slides ${place} (layout ${layout}): ${titles}`,
      })
    : t({
        id: "officeAddin.powerpoint.card.newSlidesUntitled",
        message: `${count} new slides ${place} (layout ${layout})`,
      });
}

/** One item's line on the card; a shape's items follow its label, which is not repeated. */
export function cardItemText(
  item: CardItem,
  {
    renumber,
  }: {
    /** The result card: slides numbered as they are after the change; null for one that went. */
    renumber?: (slide: number) => number | null;
  } = {},
): string {
  const at = (place: CardPlace): CardPlace =>
    typeof place === "number" && renumber ? (renumber(place) ?? place) : place;
  // Only spaces, line breaks or invisible characters change: quoting both would read the same.
  if (item.spacing && "old" in item && typeof item.old === "string") {
    const old = item.old;
    if (item.kind === "cell") {
      const row = rowText(item.row);
      const column = columnText(item.column);
      return t({
        id: "officeAddin.powerpoint.card.spacingCell",
        message: `${row} · ${column}: spacing only in “${old}”`,
      });
    }
    if (item.kind === "notes")
      return t({
        id: "officeAddin.powerpoint.card.spacingNotes",
        message: `Speaker notes: spacing only in “${old}”`,
      });
    return t({
      id: "officeAddin.powerpoint.card.spacing",
      message: `Spacing only in “${old}”`,
    });
  }
  switch (item.kind) {
    case "text":
      if (!item.new) {
        const old = item.old;
        return t({
          id: "officeAddin.powerpoint.card.removeText",
          message: `Remove “${old}”`,
        });
      }
      return change(item.old, item.new);
    case "paragraph": {
      const old = item.old;
      if (!item.new)
        return t({
          id: "officeAddin.powerpoint.card.emptyParagraph",
          message: `Empty the paragraph “${old}”`,
        });
      if (item.level !== undefined) {
        const to = item.new;
        const level = item.level;
        return t({
          id: "officeAddin.powerpoint.card.paragraphLevel",
          message: `“${old}” → “${to}” at indent level ${level}`,
        });
      }
      return change(item.old, item.new);
    }
    case "level": {
      const old = item.old;
      const level = item.level;
      return t({
        id: "officeAddin.powerpoint.card.level",
        message: `“${old}” to indent level ${level}`,
      });
    }
    case "fill": {
      const to = item.new;
      return t({
        id: "officeAddin.powerpoint.card.fill",
        message: `Fill in “${to}”`,
      });
    }
    case "cell": {
      const row = rowText(item.row);
      const column = columnText(item.column);
      const from = item.old;
      const to = item.new;
      if (!to)
        return t({
          id: "officeAddin.powerpoint.card.emptyCell",
          message: `${row} · ${column}: empty “${from}”`,
        });
      if (!from)
        return t({
          id: "officeAddin.powerpoint.card.fillCell",
          message: `${row} · ${column}: “” → “${to}”`,
        });
      return t({
        id: "officeAddin.powerpoint.card.cell",
        message: `${row} · ${column}: “${from}” → “${to}”`,
      });
    }
    case "format": {
      const looks = formatList(item.font, item.alignment);
      if (item.old === undefined)
        return t({
          id: "officeAddin.powerpoint.card.formatShape",
          message: `Format the whole text: ${looks}`,
        });
      const text = item.old;
      return t({
        id: "officeAddin.powerpoint.card.formatText",
        message: `Format “${text}”: ${looks}`,
      });
    }
    case "alt_text": {
      if (item.new) {
        const text = item.new;
        return t({
          id: "officeAddin.powerpoint.card.altText",
          message: `Alt text “${text}”`,
        });
      }
      if (item.decorative)
        return t({
          id: "officeAddin.powerpoint.card.decorative",
          message: "Mark as decorative",
        });
      if (item.decorative === false)
        return t({
          id: "officeAddin.powerpoint.card.notDecorative",
          message: "Mark as not decorative",
        });
      return t({
        id: "officeAddin.powerpoint.card.clearAltText",
        message: "Clear the alt text",
      });
    }
    case "link": {
      const what = item.old;
      const address = item.new;
      if (address === null)
        return what
          ? t({
              id: "officeAddin.powerpoint.card.unlinkText",
              message: `Remove the link from “${what}”`,
            })
          : t({
              id: "officeAddin.powerpoint.card.unlink",
              message: "Remove the link",
            });
      return what
        ? t({
            id: "officeAddin.powerpoint.card.linkText",
            message: `Link “${what}” to ${address}`,
          })
        : t({
            id: "officeAddin.powerpoint.card.link",
            message: `Link to ${address}`,
          });
    }
    case "reorder": {
      const texts = item.texts.map((text) => cardQuote(text)).join(", ");
      return t({
        id: "officeAddin.powerpoint.card.reorder",
        message: `Paragraphs in a new order: ${texts}`,
      });
    }
    case "delete_shape":
      return t({
        id: "officeAddin.powerpoint.card.deleteShape",
        message: "Delete from the slide",
      });
    case "z_order":
      switch (item.position) {
        case "front":
          return t({
            id: "officeAddin.powerpoint.card.bringToFront",
            message: "Bring to the front",
          });
        case "back":
          return t({
            id: "officeAddin.powerpoint.card.sendToBack",
            message: "Send to the back",
          });
        case "forward":
          return t({
            id: "officeAddin.powerpoint.card.bringForward",
            message: "Bring forward",
          });
        case "backward":
          return t({
            id: "officeAddin.powerpoint.card.sendBackward",
            message: "Send backward",
          });
      }
      return "";
    case "place": {
      const placed =
        item.moves && item.sizes
          ? t({
              id: "officeAddin.powerpoint.card.moveAndResize",
              message: "Move and resize",
            })
          : item.moves
            ? t({
                id: "officeAddin.powerpoint.card.moveShape",
                message: "Move",
              })
            : item.sizes
              ? t({
                  id: "officeAddin.powerpoint.card.resizeShape",
                  message: "Resize",
                })
              : "";
      if (item.rotation === undefined) return placed;
      const degrees = item.rotation;
      return placed
        ? t({
            id: "officeAddin.powerpoint.card.placedAndTurned",
            message: `${placed}, turned to ${degrees}°`,
          })
        : t({
            id: "officeAddin.powerpoint.card.turnShape",
            message: `Turn to ${degrees}°`,
          });
    }
    case "table":
      return tableText(item);
    case "chart":
      return chartText(item);
    case "add_table": {
      const rows = item.rows;
      const columns = item.columns;
      if (item.first) {
        const first = item.first;
        return t({
          id: "officeAddin.powerpoint.card.addTableNamed",
          message: `Add a table of ${rows} × ${columns} cells: “${first}”`,
        });
      }
      return t({
        id: "officeAddin.powerpoint.card.addTable",
        message: `Add an empty table of ${rows} × ${columns} cells`,
      });
    }
    case "add_text_box": {
      const text = item.new;
      return t({
        id: "officeAddin.powerpoint.card.addTextBox",
        message: `Add a text box “${text}”`,
      });
    }
    case "notes": {
      const from = item.old;
      const to = item.new;
      if (!to)
        return t({
          id: "officeAddin.powerpoint.card.removeNotes",
          message: `Remove the speaker notes “${from}”`,
        });
      // The new notes' paragraph count, so a quote cut short is not taken for all of them; a
      // receipt stored before the count was kept shows none.
      const count = item.paragraphs;
      if (count === undefined)
        return from
          ? t({
              id: "officeAddin.powerpoint.card.notes",
              message: `Speaker notes: “${from}” → “${to}”`,
            })
          : t({
              id: "officeAddin.powerpoint.card.addNotes",
              message: `Speaker notes: “${to}”`,
            });
      if (!from)
        return t({
          id: "officeAddin.powerpoint.card.addNotesParagraphs",
          message: plural(count, {
            one: `Speaker notes (# paragraph): “${to}”`,
            other: `Speaker notes (# paragraphs): “${to}”`,
          }),
        });
      return t({
        id: "officeAddin.powerpoint.card.notesParagraphs",
        message: plural(count, {
          one: `Speaker notes (# paragraph): “${from}” → “${to}”`,
          other: `Speaker notes (# paragraphs): “${from}” → “${to}”`,
        }),
      });
    }
    case "hidden":
      return item.hidden
        ? t({
            id: "officeAddin.powerpoint.card.hide",
            message: "Hide in the slide show",
          })
        : t({
            id: "officeAddin.powerpoint.card.unhide",
            message: "Show in the slide show again",
          });
    case "layout": {
      const layout = item.layout;
      return t({
        id: "officeAddin.powerpoint.card.layout",
        message: `New layout: ${layout}`,
      });
    }
    case "delete_slide": {
      // On the result card the slide is gone: it is named by the place it had.
      if (renumber) {
        const slide = item.slide;
        const title = item.title ?? "";
        return title
          ? t({
              id: "officeAddin.powerpoint.card.deletedSlide",
              message: `Former slide ${slide} (“${title}”) deleted`,
            })
          : t({
              id: "officeAddin.powerpoint.card.deletedSlideUntitled",
              message: `Former slide ${slide} deleted`,
            });
      }
      if (!item.title)
        return t({
          id: "officeAddin.powerpoint.card.deleteSlideUntitled",
          message: "Delete this slide",
        });
      const title = item.title;
      return t({
        id: "officeAddin.powerpoint.card.deleteSlide",
        message: `Delete this slide (“${title}”)`,
      });
    }
    case "replace_slide": {
      if (!item.new)
        return t({
          id: "officeAddin.powerpoint.card.replaceSlideUntitled",
          message: "Replace this slide with a new one",
        });
      const title = item.new;
      return t({
        id: "officeAddin.powerpoint.card.replaceSlide",
        message: `Replace this slide with “${title}”`,
      });
    }
    case "leftover_slide":
      return item.kept
        ? t({
            id: "officeAddin.powerpoint.card.leftoverSlideKept",
            message:
              "This slide, which an earlier slide master change left behind, holds content: it stays",
          })
        : t({
            id: "officeAddin.powerpoint.card.leftoverSlide",
            message:
              "Delete the empty slide an earlier slide master change left behind",
          });
    case "master": {
      const name = item.name;
      const file = item.file;
      return t({
        id: "officeAddin.powerpoint.card.master",
        message: `Use the slide master “${name}” from ${file}`,
      });
    }
    case "slide_size": {
      const from = sizeText(item.from);
      const to = sizeText(item.to);
      return t({
        id: "officeAddin.powerpoint.card.slideSize",
        message: `Change the slide size from ${from} to ${to}, scaling the slides' content with it`,
      });
    }
    case "remove_masters": {
      const count = item.names.length;
      const names = item.names.map((name) => cardQuote(name)).join(", ");
      return t({
        id: "officeAddin.powerpoint.card.removeMasters",
        message: plural(count, {
          1: `Remove the master ${names} once no slide uses it`,
          other: `Remove the masters ${names} once no slide uses them`,
        }),
      });
    }
    case "remove_paragraph": {
      if (!item.old)
        return t({
          id: "officeAddin.powerpoint.card.removeBlankLine",
          message: "Remove a blank line",
        });
      const old = item.old;
      return t({
        id: "officeAddin.powerpoint.card.removeParagraph",
        message: `Remove the paragraph “${old}”`,
      });
    }
    case "unknown":
      return t({
        id: "officeAddin.powerpoint.card.unknown",
        message:
          "Another change, which this version of the pane cannot describe",
      });
    case "duplicate": {
      const title = item.title ?? "";
      if (item.after === item.slide && !renumber)
        return title
          ? t({
              id: "officeAddin.powerpoint.card.duplicateNext",
              message: `Copy this slide (“${title}”) right after it`,
            })
          : t({
              id: "officeAddin.powerpoint.card.duplicateNextUntitled",
              message: "Copy this slide right after it",
            });
      const place = placeText(at(item.after));
      return title
        ? t({
            id: "officeAddin.powerpoint.card.duplicate",
            message: `Copy this slide (“${title}”) ${place}`,
          })
        : t({
            id: "officeAddin.powerpoint.card.duplicateUntitled",
            message: `Copy this slide ${place}`,
          });
    }
    case "move": {
      const count = item.count;
      const from = spanOf(item.from - 1, count);
      // Done, the slides are where the checks found them, which is the plan unless the deck
      // changed between the card and Apply.
      const now = renumber
        ? Array.from({ length: count }, (_, k) => renumber(item.from + k))
        : [];
      const to = now.every((place): place is number => place !== null)
        ? now.length > 0 && now.some((place, k) => place !== item.to + k)
          ? placesText(now)
          : spanOf(item.to - 1, count)
        : spanOf(item.to - 1, count);
      // One slide by the exact count, so a language with one plural form says it right too.
      return t({
        id: "officeAddin.powerpoint.card.move",
        message: plural(count, {
          1: `Slide ${from} becomes slide ${to}`,
          other: `Slides ${from} become slides ${to}, in that order`,
        }),
      });
    }
    case "more": {
      const count = item.count;
      return t({
        id: "officeAddin.powerpoint.card.more",
        message: plural(count, {
          1: "# further change is too much to list here.",
          other: "# further changes are too many to list here.",
        }),
      });
    }
    case "new_slides": {
      const text = newSlidesText({ ...item, after: at(item.after) });
      if (!item.master) return text;
      const master = item.master;
      return t({
        id: "officeAddin.powerpoint.changes.layoutsOfMaster",
        message: `${text} (master ${master})`,
      });
    }
  }
}

/** A shape's heading over its items on the card. */
export { shapeLabelText as cardShapeText };

/** The sentence that ends a summary: what the items add up to. */
export function cardCountText(items: readonly CardItem[]): string {
  const changes = cardChangeCount(items);
  const slides = cardSlideCount(items);
  return slides === 1
    ? t({
        id: "officeAddin.powerpoint.card.countOneSlide",
        message: plural(changes, {
          1: "# change on 1 slide.",
          other: "# changes on 1 slide.",
        }),
      })
    : t({
        id: "officeAddin.powerpoint.card.countSlides",
        message: plural(changes, {
          1: `# change on ${slides} slides.`,
          other: `# changes on ${slides} slides.`,
        }),
      });
}

/** A shape's label where another shape on the slide has the same: "Chart (2 of 2)". */
export function cardNthLabel(label: string, nth: number, of: number): string {
  return t({
    id: "officeAddin.powerpoint.card.nthLabel",
    message: `${label} (${nth} of ${of})`,
  });
}

/** The result card's heading over changes the checks did not confirm, in the interface's language. */
export const cardUnconfirmedHeading = () =>
  t({
    id: "officeAddin.powerpoint.card.unconfirmedHeading",
    message: "Not confirmed – please check",
  });

/** The result card's heading over changes the checks found not made, in the interface's language. */
export const cardNotMadeHeading = () =>
  t({
    id: "officeAddin.powerpoint.card.notMadeHeading",
    message: "Not made",
  });

/** "Show all N changes", the button that opens a long list. */
export const cardShowAllText = (count: number) =>
  t({
    id: "officeAddin.powerpoint.card.showAll",
    message: plural(count, {
      1: "Show the change",
      other: "Show all # changes",
    }),
  });

/** The button that closes it again. */
export const cardShowFewerText = () =>
  t({ id: "officeAddin.powerpoint.card.showFewer", message: "Show fewer" });
