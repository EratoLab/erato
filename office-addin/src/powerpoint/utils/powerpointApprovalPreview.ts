import { plural, t } from "@lingui/core/macro";

import { END, START } from "./powerpointChanges";

import type {
  DeckState,
  DraftOp,
  ValidationWarning,
} from "./powerpointChangeValidation";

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

const cap = (text: string, max: number) =>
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
    case "layout_leaves_text":
      return t({
        id: "officeAddin.powerpoint.changes.warning.layoutLeavesText",
        message: `Slide ${position}: text in placeholders the new layout lacks stays where it is.`,
      });
  }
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

function phrase(
  op: DraftOp,
  positions: ReadonlyMap<string, number>,
  titles: ReadonlyMap<string, string | null>,
): string {
  switch (op.op) {
    case "insert_slides": {
      const place = where(op.anchor, positions);
      const layout = op.layout.name;
      const title = op.file.titles.find(Boolean);
      const count = op.file.slideCount;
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
      const title = op.file.titles.find(Boolean);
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
      const title = titles.get(op.slideId);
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
  }
}

/** Existing slides the change names, and the new slides it makes. */
function changedSlideCount(ops: readonly DraftOp[]): number {
  const existing = new Set(
    ops.flatMap((op) => ("slideId" in op ? [op.slideId] : [])),
  );
  const made = ops.reduce(
    (n, op) =>
      n +
      (op.op === "insert_slides"
        ? op.file.slideCount
        : op.op === "add_slide"
          ? 1
          : 0),
    0,
  );
  return existing.size + made;
}

const sentence = (text: string) => (/[.!?…]$/.test(text) ? text : `${text}.`);

/**
 * Title and plain-words summary of a change in the pane's language: the intent, one phrase per
 * operation in list order with slide numbers as before the change, the first warning, and how to
 * undo it. At most 500 characters; phrases past that are counted.
 */
export function powerpointApprovalPreview({
  intent,
  ops,
  deck,
  warnings,
  undoSteps,
  actions,
  presentationName,
  mac,
}: {
  intent: string;
  ops: readonly DraftOp[];
  deck: DeckState;
  warnings: readonly ValidationWarning[];
  undoSteps: number;
  actions: string[];
  presentationName: string;
  mac: boolean;
}): PowerPointApprovalPreview {
  const positions = new Map(deck.slides.map((slide, i) => [slide.id, i + 1]));
  const titles = new Map(deck.slides.map((slide) => [slide.id, slide.title]));
  const head = `${sentence(cap(intent.replace(/\s+/g, " "), MAX_INTENT_CHARACTERS))} ${t(
    {
      id: "officeAddin.powerpoint.changes.count",
      message: plural(changedSlideCount(ops), {
        one: "Change # slide:",
        other: "Change # slides:",
      }),
    },
  )}`;
  const first = warnings[0];
  const tail = [
    first
      ? powerpointWarningText(first, positions.get(first.slideId) ?? 0)
      : "",
    powerpointUndoText(undoSteps, mac),
  ]
    .filter(Boolean)
    .join(" ");
  const phrases = ops.map((op) => phrase(op, positions, titles));
  const compose = (shown: number) => {
    const left = phrases.length - shown;
    const listed = phrases.slice(0, shown).join("; ");
    const more =
      left > 0
        ? `${listed ? "; " : ""}${t({
            id: "officeAddin.powerpoint.changes.more",
            message: `and ${left} more`,
          })}`
        : "";
    return `${head} ${listed}${more}. ${tail}`;
  };
  let shown = phrases.length;
  let summary = compose(shown);
  while (summary.length > MAX_SUMMARY_CHARACTERS && shown > 0)
    summary = compose(--shown);
  return {
    title: powerpointChangeTitle(presentationName),
    summary: cap(summary, MAX_SUMMARY_CHARACTERS),
    actions,
    decide_on_screen: false,
  };
}
