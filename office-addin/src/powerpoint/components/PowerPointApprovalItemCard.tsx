import { useConversationMessage } from "@erato/frontend/library";
import { plural, t } from "@lingui/core/macro";

import { PowerPointChangeList, useChatLanguage } from "./PowerPointChangeList";
import { toolUseOf } from "../../core/clientActions/chainedCall";
import { cap } from "../utils/powerpointApprovalPreview";
import {
  readCardReceipt,
  receiptLanguage,
} from "../utils/powerpointCardReceipt";
import { cardQuote } from "../utils/powerpointCardText";
import {
  POWERPOINT_APPLY_CHANGES_TOOL,
  POWERPOINT_NAMESPACE,
} from "../utils/powerpointClientTools";
import {
  isDefaultShapeName,
  readShapeLabel,
  shapeLabelText,
} from "../utils/powerpointShapeLabel";
import { POWERPOINT_FLAG_TARGETS } from "../utils/powerpointWriteGuard";

import type { ShapeLabel } from "../utils/powerpointShapeLabel";
import type { PowerPointFlagTarget } from "../utils/powerpointWriteGuard";
import type { ApprovalItemCardProps } from "@erato/frontend/library";

const MAX_SHOWN_CHARACTERS = 300;

interface ShownFlag {
  slide?: number;
  kind: PowerPointFlagTarget;
  /** The shape as the card names it; a receipt from before labels gives a name it chose. */
  shape?: ShapeLabel | string;
  excerpt?: string;
  proposed: string;
  reason?: string;
  /** A check after the write found it; the card words it. */
  check?: "bullet_changed";
  /** The shape's id, so a card names it as it names the shape's changes. */
  shapeId?: string;
}

/**
 * The shape a stored flag or dependent names: its label, else a name from a receipt made before
 * labels, unless that is one of PowerPoint's own ("Chart 0"), which the card never shows.
 */
function shownShape(
  label: unknown,
  name: unknown,
): ShapeLabel | string | undefined {
  const read = readShapeLabel(label);
  if (read) return read;
  return typeof name === "string" && name && !isDefaultShapeName(name)
    ? name
    : undefined;
}

const shapeText = (shape: ShapeLabel | string) =>
  typeof shape === "string" ? cardQuote(shape) : shapeLabelText(shape);

const object = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const text = (value: unknown) =>
  typeof value === "string" && value ? value : undefined;

/** The flags of the change's receipt, as the stored answer has them. */
export function receiptFlags(output: unknown): ShownFlag[] {
  const result = object(output) && object(output.result) ? output.result : null;
  const flags = result && Array.isArray(result.flags) ? result.flags : [];
  return flags.flatMap((flag): ShownFlag[] => {
    if (
      !object(flag) ||
      typeof flag.proposed !== "string" ||
      !(POWERPOINT_FLAG_TARGETS as readonly unknown[]).includes(flag.kind)
    )
      return [];
    const shape = shownShape(flag.label, flag.shape);
    return [
      {
        ...(typeof flag.slide === "number" ? { slide: flag.slide } : {}),
        kind: flag.kind as PowerPointFlagTarget,
        ...(shape ? { shape } : {}),
        ...(text(flag.excerpt) ? { excerpt: text(flag.excerpt) } : {}),
        proposed: flag.proposed,
        ...(text(flag.reason) ? { reason: text(flag.reason) } : {}),
        ...(flag.check === "bullet_changed"
          ? { check: "bullet_changed" as const }
          : {}),
        ...(text(flag.shapeId) ? { shapeId: text(flag.shapeId) } : {}),
      },
    ];
  });
}

interface ShownDependent {
  slide: number;
  shape?: ShapeLabel | string;
  kind: "agenda" | "reference";
  text: string;
  shapeId?: string;
}

/**
 * One label per shape on a card: a flag or dependent on a shape whose changes the card lists is
 * named as those are (the label from before the change), not by its text after it. `labelOf` maps
 * "<slide>|<shape id>" to that label, slides numbered as the flags and dependents number them.
 */
export function sameLabels<
  T extends { slide?: number; shape?: ShapeLabel | string; shapeId?: string },
>(shown: readonly T[], labelOf: ReadonlyMap<string, ShapeLabel>): T[] {
  return shown.map((item) => {
    const label =
      item.slide !== undefined && item.shapeId !== undefined
        ? labelOf.get(`${item.slide}|${item.shapeId}`)
        : undefined;
    return label ? { ...item, shape: label } : item;
  });
}

/** The agenda lines and slide references an apply's result says it left out of date. */
export function resultDependents(output: unknown): ShownDependent[] {
  const result = object(output) && object(output.result) ? output.result : null;
  const items =
    result && Array.isArray(result.dependents) ? result.dependents : [];
  return items.flatMap((item): ShownDependent[] => {
    if (
      !object(item) ||
      typeof item.slide !== "number" ||
      typeof item.text !== "string" ||
      (item.kind !== "agenda" && item.kind !== "reference")
    )
      return [];
    // A receipt from before labels gives PowerPoint's name, which the card leaves out.
    const shape = shownShape(item.label, item.shape);
    return [
      {
        slide: item.slide,
        ...(shape ? { shape } : {}),
        kind: item.kind,
        text: item.text,
        ...(text(item.shapeId) ? { shapeId: text(item.shapeId) } : {}),
      },
    ];
  });
}

/** Whether an apply's result says its agendas and slide references were not checked. */
export function resultDependentsUnchecked(output: unknown): boolean {
  const result = object(output) && object(output.result) ? output.result : null;
  return result?.dependentsUnchecked === true;
}

interface ShownOpenChecks {
  slides: { slide: number; empty: number; noFooter: boolean }[];
  more: number;
}

const count = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value) && value > 0;

/**
 * What the slides an apply created or laid out anew leave to check, from its result's openChecks:
 * empty text placeholders and missing footer lines, by slide. Null where it names none.
 */
export function resultOpenChecks(output: unknown): ShownOpenChecks | null {
  const result = object(output) && object(output.result) ? output.result : null;
  const open = result && object(result.openChecks) ? result.openChecks : null;
  if (!open) return null;
  const slides = new Map<number, ShownOpenChecks["slides"][number]>();
  const at = (slide: number) => {
    const entry = slides.get(slide) ?? { slide, empty: 0, noFooter: false };
    slides.set(slide, entry);
    return entry;
  };
  if (object(open.emptyPlaceholders))
    for (const [key, value] of Object.entries(open.emptyPlaceholders)) {
      const slide = Number(key);
      if (/^\d+$/.test(key) && count(slide) && count(value))
        at(slide).empty = value;
    }
  if (Array.isArray(open.noFooter))
    for (const slide of open.noFooter)
      if (count(slide)) at(slide).noFooter = true;
  const more = count(open.moreSlides) ? open.moreSlides : 0;
  if (slides.size === 0 && more === 0) return null;
  return {
    slides: [...slides.values()].sort((a, b) => a.slide - b.slide),
    more,
  };
}

const emptyPlaceholders = (slide: number, empty: number) =>
  t({
    id: "officeAddin.powerpoint.openChecks.emptyPlaceholders",
    message: plural(empty, {
      1: `Slide ${slide}: # empty text placeholder`,
      other: `Slide ${slide}: # empty text placeholders`,
    }),
  });

const noFooter = (slide: number) =>
  t({
    id: "officeAddin.powerpoint.openChecks.noFooter",
    message: `Slide ${slide} has no footer line`,
  });

const moreSlides = (more: number) =>
  t({
    id: "officeAddin.powerpoint.openChecks.moreSlides",
    message: plural(more, {
      1: "# more slide to check",
      other: "# more slides to check",
    }),
  });

/** The note names this many slides' open checks and counts the rest. */
const MAX_OPEN_CHECK_SLIDES = 10;

/** The lines of what the slides leave to check, in slide order. */
function openCheckLines(open: ShownOpenChecks | null): string[] {
  if (!open) return [];
  const listed = open.slides.slice(0, MAX_OPEN_CHECK_SLIDES);
  const more = open.more + open.slides.length - listed.length;
  return [
    ...listed.flatMap(({ slide, empty, noFooter: missing }) => [
      ...(empty > 0 ? [emptyPlaceholders(slide, empty)] : []),
      ...(missing ? [noFooter(slide)] : []),
    ]),
    ...(more > 0 ? [moreSlides(more)] : []),
  ];
}

function dependentHint(kind: ShownDependent["kind"]): string {
  return kind === "agenda"
    ? t({
        id: "officeAddin.powerpoint.dependents.agenda",
        message: "This list may no longer match the order of the slides.",
      })
    : t({
        id: "officeAddin.powerpoint.dependents.reference",
        message: "This slide number may no longer lead to the right slide.",
      });
}

const dependentsUnchecked = () =>
  t({
    id: "officeAddin.powerpoint.dependents.unchecked",
    message:
      "Agendas and slide references were not checked against the new slide order.",
  });

function targetLabel(target: PowerPointFlagTarget): string {
  switch (target) {
    case "speaker_notes":
      return t({
        id: "officeAddin.powerpoint.flags.target.speakerNotes",
        message: "Speaker notes",
      });
    case "chart":
      return t({
        id: "officeAddin.powerpoint.flags.target.chart",
        message: "Chart",
      });
    case "smartart":
      return t({
        id: "officeAddin.powerpoint.flags.target.smartArt",
        message: "SmartArt",
      });
    case "comment":
      return t({
        id: "officeAddin.powerpoint.flags.target.comment",
        message: "Comment",
      });
    case "hidden":
      return t({
        id: "officeAddin.powerpoint.flags.target.hidden",
        message: "Hidden slide",
      });
    case "section":
      return t({
        id: "officeAddin.powerpoint.flags.target.section",
        message: "Section",
      });
    case "transition":
      return t({
        id: "officeAddin.powerpoint.flags.target.transition",
        message: "Transition or animation",
      });
    case "header_footer":
      return t({
        id: "officeAddin.powerpoint.flags.target.headerFooter",
        message: "Header & Footer",
      });
    case "picture":
      return t({
        id: "officeAddin.powerpoint.flags.target.picture",
        message: "Picture",
      });
    case "picture_text":
      return t({
        id: "officeAddin.powerpoint.flags.target.pictureText",
        message: "Text in a picture or object",
      });
    case "field":
      return t({
        id: "officeAddin.powerpoint.flags.target.field",
        message: "Date or slide number",
      });
    case "layout_text":
      return t({
        id: "officeAddin.powerpoint.flags.target.layoutText",
        message: "Text from the layout or master",
      });
    case "other":
      return t({
        id: "officeAddin.powerpoint.flags.target.other",
        message: "Other",
      });
  }
}

const shorten = (value: string) => cap(value, MAX_SHOWN_CHARACTERS);

const onSlide = (slide: number, named: string) =>
  t({
    id: "officeAddin.powerpoint.flags.onSlide",
    message: `Slide ${slide}: ${named}`,
  });

/** A chart or SmartArt flag names its shape alone: "Chart “Revenue”", not "Chart: Chart …". */
const SAME_KIND: Partial<Record<PowerPointFlagTarget, string>> = {
  chart: "chart",
  smartart: "smartart",
};

function where(flag: ShownFlag): string {
  const label = targetLabel(flag.kind);
  // A check's own flag (a bullet a removal changed) and a chart or SmartArt one name the shape alone.
  if (
    flag.shape &&
    typeof flag.shape !== "string" &&
    (flag.check !== undefined || SAME_KIND[flag.kind] === flag.shape.kind)
  ) {
    const named = shapeLabelText(flag.shape);
    return flag.slide === undefined ? named : onSlide(flag.slide, named);
  }
  const shape = flag.shape ? shapeText(flag.shape) : null;
  // A receipt from before labels names the shape as its author did: “Revenue chart”.
  const named = !shape
    ? label
    : typeof flag.shape === "string"
      ? `${label} ${shape}`
      : t({
          id: "officeAddin.powerpoint.flags.targetShape",
          message: `${label}: ${shape}`,
        });
  return flag.slide === undefined ? named : onSlide(flag.slide, named);
}

/**
 * What the user checks by hand. The heading is in the interface's language; the lines are about
 * the change, so they are in the conversation's (`language`, from the change's receipt).
 */
export function PowerPointCheckThis({
  flags,
  dependents = [],
  unchecked = false,
  openChecks = null,
  language = null,
}: {
  flags: readonly ShownFlag[];
  dependents?: readonly ShownDependent[];
  /** The agenda and slide-reference check did not run. */
  unchecked?: boolean;
  openChecks?: ShownOpenChecks | null;
  language?: string | null;
}) {
  const chat = useChatLanguage(language);
  if (!chat.ready) return null;
  const lines = chat.compose(() => ({
    flags: flags.map((flag) => ({
      where: where(flag),
      // A check after the write found it: the card words it, about the shape the flag names.
      check:
        flag.check === "bullet_changed"
          ? `: ${t({
              id: "officeAddin.powerpoint.flags.bulletChanged",
              message:
                "removing a paragraph changed the bullet of the line next to it. Set it back by hand (Home > Bullets).",
            })}`
          : null,
      excerpt: flag.excerpt ? ` ${cardQuote(shorten(flag.excerpt))} →` : null,
      proposed: flag.proposed ? ` ${cardQuote(shorten(flag.proposed))}` : null,
      reason: flag.reason ? shorten(flag.reason) : null,
    })),
    dependents: dependents.map((item) => ({
      where: onSlide(
        item.slide,
        item.shape ? shapeText(item.shape) : cardQuote(shorten(item.text)),
      ),
      text: item.shape ? ` ${cardQuote(shorten(item.text))}` : "",
      hint: dependentHint(item.kind),
    })),
    // The pane's own line about the change: in the conversation's language like the rest.
    unchecked: unchecked ? dependentsUnchecked() : null,
    open: openCheckLines(openChecks),
  }));
  return (
    <div
      className="space-y-1 text-sm text-theme-fg-secondary"
      data-testid="powerpoint-check-this"
    >
      <p className="font-medium text-theme-fg-primary">
        {t({
          id: "officeAddin.powerpoint.flags.heading",
          message: "Check this",
        })}
      </p>
      <ul className="list-disc space-y-1 ps-5" lang={chat.lang}>
        {lines.flags.map((flag, i) => (
          <li key={i} dir="auto" className="[overflow-wrap:anywhere]">
            <span className="text-theme-fg-primary">{flag.where}</span>
            {flag.check ? <span>{flag.check}</span> : null}
            {flag.excerpt ? <span>{flag.excerpt}</span> : null}
            {flag.proposed ? (
              <span className="whitespace-pre-wrap">{flag.proposed}</span>
            ) : null}
            {flag.reason ? (
              <span className="block text-xs">{flag.reason}</span>
            ) : null}
          </li>
        ))}
        {lines.dependents.map((item, i) => (
          <li
            key={`dependent-${i}`}
            dir="auto"
            className="[overflow-wrap:anywhere]"
          >
            <span className="text-theme-fg-primary">{item.where}</span>
            {item.text ? <span>{item.text}</span> : null}
            <span className="block text-xs">{item.hint}</span>
          </li>
        ))}
        {lines.unchecked ? (
          <li dir="auto" className="[overflow-wrap:anywhere]">
            {lines.unchecked}
          </li>
        ) : null}
        {lines.open.map((line, i) => (
          <li key={`open-${i}`} dir="auto" className="[overflow-wrap:anywhere]">
            {line}
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * A PowerPoint change in the decision place: the generic card with its buttons, and under its
 * summary every change by slide, then what the change does not write under "Check this". Both come
 * from the change's receipt in the stored answer, so they stay after the decision and a reload.
 * The decisions stay disabled until the list is drawn.
 */
export function PowerPointApprovalItemCard({
  item,
  serverId,
  messageId,
  renderDefault,
}: ApprovalItemCardProps) {
  const message = useConversationMessage(messageId);
  const proposal =
    serverId === POWERPOINT_NAMESPACE &&
    item.tool_name === POWERPOINT_APPLY_CHANGES_TOOL
      ? item.follows?.proposal_call_id
      : undefined;
  const output = proposal
    ? toolUseOf(message?.content, proposal)?.output
    : undefined;
  const flags = receiptFlags(output);
  const receipt = readCardReceipt(output);
  // Apply waits until the user can read every change: the list draws once the conversation's
  // catalog is there, or the interface's after the timeout.
  const chat = useChatLanguage(receipt?.language);
  if (flags.length === 0 && !receipt) return <>{renderDefault()}</>;
  return (
    <>
      {renderDefault({
        busy: !chat.ready,
        note: (
          <div className="space-y-2">
            {receipt ? (
              <PowerPointChangeList
                receipt={receipt}
                flagCount={flags.length}
                language={chat}
              />
            ) : null}
            {flags.length > 0 ? (
              <PowerPointCheckThis
                flags={flags}
                language={receiptLanguage(output)}
              />
            ) : null}
          </div>
        ),
      })}
    </>
  );
}
