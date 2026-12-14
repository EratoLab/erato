import { useConversationMessage } from "@erato/frontend/library";
import { plural, t } from "@lingui/core/macro";

import { toolUseOf } from "../../core/clientActions/chainedCall";
import { cap } from "../utils/powerpointApprovalPreview";
import {
  POWERPOINT_APPLY_CHANGES_TOOL,
  POWERPOINT_NAMESPACE,
} from "../utils/powerpointClientTools";
import { POWERPOINT_FLAG_TARGETS } from "../utils/powerpointWriteGuard";

import type { PowerPointFlagTarget } from "../utils/powerpointWriteGuard";
import type { ApprovalItemCardProps } from "@erato/frontend/library";

const MAX_SHOWN_CHARACTERS = 300;

interface ShownFlag {
  slide?: number;
  kind: PowerPointFlagTarget;
  shape?: string;
  excerpt?: string;
  proposed: string;
  reason?: string;
  /** A check after the write found it; the card words it. */
  check?: "bullet_changed";
}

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
    return [
      {
        ...(typeof flag.slide === "number" ? { slide: flag.slide } : {}),
        kind: flag.kind as PowerPointFlagTarget,
        ...(text(flag.shape) ? { shape: text(flag.shape) } : {}),
        ...(text(flag.excerpt) ? { excerpt: text(flag.excerpt) } : {}),
        proposed: flag.proposed,
        ...(text(flag.reason) ? { reason: text(flag.reason) } : {}),
        ...(flag.check === "bullet_changed"
          ? { check: "bullet_changed" as const }
          : {}),
      },
    ];
  });
}

interface ShownDependent {
  slide: number;
  shape: string;
  kind: "agenda" | "reference";
  text: string;
}

/** The agenda lines and slide references an apply's result says it left out of date. */
export function resultDependents(output: unknown): ShownDependent[] {
  const result = object(output) && object(output.result) ? output.result : null;
  const items =
    result && Array.isArray(result.dependents) ? result.dependents : [];
  return items.flatMap((item): ShownDependent[] =>
    object(item) &&
    typeof item.slide === "number" &&
    typeof item.shape === "string" &&
    typeof item.text === "string" &&
    (item.kind === "agenda" || item.kind === "reference")
      ? [
          {
            slide: item.slide,
            shape: item.shape,
            kind: item.kind,
            text: item.text,
          },
        ]
      : [],
  );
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
      one: `Slide ${slide}: # empty text placeholder`,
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
      one: "# more slide to check",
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

function where(flag: ShownFlag): string {
  const label = targetLabel(flag.kind);
  const named = flag.shape ? `${label} “${flag.shape}”` : label;
  return flag.slide === undefined ? named : onSlide(flag.slide, named);
}

export function PowerPointCheckThis({
  flags,
  dependents = [],
  unchecked = false,
  openChecks = null,
}: {
  flags: readonly ShownFlag[];
  dependents?: readonly ShownDependent[];
  /** The agenda and slide-reference check did not run. */
  unchecked?: boolean;
  openChecks?: ShownOpenChecks | null;
}) {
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
      <ul className="list-disc space-y-1 ps-5">
        {flags.map((flag, i) => (
          <li key={i} dir="auto" className="[overflow-wrap:anywhere]">
            <span className="text-theme-fg-primary">{where(flag)}</span>
            {flag.check === "bullet_changed" ? (
              <span>
                {`: ${t({
                  id: "officeAddin.powerpoint.flags.bulletChanged",
                  message:
                    "removing a paragraph changed the bullet of the line next to it. Set it back by hand (Home > Bullets).",
                })}`}
              </span>
            ) : null}
            {flag.excerpt ? (
              <span>{` “${shorten(flag.excerpt)}” →`}</span>
            ) : null}
            {flag.proposed ? (
              <span className="whitespace-pre-wrap">{` “${shorten(flag.proposed)}”`}</span>
            ) : null}
            {flag.reason ? (
              <span className="block text-xs">{shorten(flag.reason)}</span>
            ) : null}
          </li>
        ))}
        {dependents.map((item, i) => (
          <li
            key={`dependent-${i}`}
            dir="auto"
            className="[overflow-wrap:anywhere]"
          >
            <span className="text-theme-fg-primary">
              {onSlide(item.slide, `“${item.shape}”`)}
            </span>
            <span>{` “${shorten(item.text)}”`}</span>
            <span className="block text-xs">{dependentHint(item.kind)}</span>
          </li>
        ))}
        {unchecked ? (
          <li dir="auto" className="[overflow-wrap:anywhere]">
            {dependentsUnchecked()}
          </li>
        ) : null}
        {openCheckLines(openChecks).map((line, i) => (
          <li key={`open-${i}`} dir="auto" className="[overflow-wrap:anywhere]">
            {line}
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * A PowerPoint change in the decision place: the generic card, with what the change does not
 * write listed under "Check this". The list comes from the change's receipt in the stored answer,
 * so it stays after the decision and a reload.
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
  const flags = proposal
    ? receiptFlags(toolUseOf(message?.content, proposal)?.output)
    : [];
  if (flags.length === 0) return <>{renderDefault()}</>;
  return <>{renderDefault({ note: <PowerPointCheckThis flags={flags} /> })}</>;
}
