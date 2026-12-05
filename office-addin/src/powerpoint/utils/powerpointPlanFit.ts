import { LEFT_OFF_WHEN_EMPTY } from "./powerpointDeckFooters";
import { FOOTER_KINDS } from "./powerpointLayoutFrame";
import { powerpointFitSetting } from "./powerpointLimits";
import { TITLE_PLACEHOLDER_TYPES } from "./powerpointPackage";
import { fitText } from "./powerpointTextFit";
import { unknownFace } from "./powerpointTextMetrics";

import type { Box, Size, Zone } from "./powerpointLayoutFrame";
import type { LayoutPlaceholder } from "./powerpointLayouts";
import type { PptxTextStyle } from "./powerpointPackage";
import type { FitOutcome } from "./powerpointTextFit";

const isTitle = (type: string | null) =>
  !!type && TITLE_PLACEHOLDER_TYPES.has(type);

/**
 * The smallest size the fit may write: the larger of the configured floor and the configured share
 * of the inherited size, never above the inherited size. Text the layout already sets below the
 * text floor (a caption, a small field) takes the small-text floor.
 */
export function fitFloor(type: string | null, inherited: number): number {
  const share = powerpointFitSetting("min_size_share_permille") / 1000;
  const configured = isTitle(type)
    ? powerpointFitSetting("min_title_pt")
    : inherited < powerpointFitSetting("min_text_pt")
      ? powerpointFitSetting("min_small_text_pt")
      : powerpointFitSetting("min_text_pt");
  return Math.min(inherited, Math.max(configured, share * inherited));
}

/** The floor's keys with their values, as a refusal names them. */
export function floorKeys(type: string | null, inherited: number): string {
  const key = isTitle(type)
    ? "min_title_pt"
    : inherited < powerpointFitSetting("min_text_pt")
      ? "min_small_text_pt"
      : "min_text_pt";
  return `powerpoint_fit.${key} = ${powerpointFitSetting(key)}, min_size_share_permille = ${powerpointFitSetting("min_size_share_permille")}`;
}

export interface PlacedText {
  placeholder: LayoutPlaceholder;
  paragraphs: string[];
}

/**
 * What a text on a slide created from a layout may not grow into: the keep-out zones and the
 * placeholders that stay with something in them. Unfilled text placeholders a change with fills
 * leaves off, an unfilled title and the footers do not count.
 */
export function createdObstacles(
  own: LayoutPlaceholder,
  layoutPlaceholders: readonly LayoutPlaceholder[],
  written: ReadonlySet<LayoutPlaceholder>,
  zones: readonly Zone[],
): Box[] {
  return [
    ...zones.map((zone) => zone.box),
    ...layoutPlaceholders
      .filter(
        (other) =>
          other !== own &&
          (written.has(other) ||
            !other.type ||
            (!FOOTER_KINDS[other.type] &&
              !isTitle(other.type) &&
              !LEFT_OFF_WHEN_EMPTY.has(other.type))),
      )
      .map((other) => other.box),
  ];
}

/** Each written text's fit on a slide created from a layout. */
export function fitCreatedSlide(
  texts: readonly PlacedText[],
  layoutPlaceholders: readonly LayoutPlaceholder[],
  zones: readonly Zone[],
  slide: Size,
): Map<LayoutPlaceholder, FitOutcome> {
  const written = new Set(texts.map(({ placeholder }) => placeholder));
  const outcomes = new Map<LayoutPlaceholder, FitOutcome>();
  for (const { placeholder, paragraphs } of texts) {
    const style = placeholder.style;
    if (!style || (placeholder.type && FOOTER_KINDS[placeholder.type]))
      continue;
    outcomes.set(
      placeholder,
      fitText({
        paragraphs,
        style,
        size: style.size,
        box: placeholder.box,
        obstacles: createdObstacles(
          placeholder,
          layoutPlaceholders,
          written,
          zones,
        ),
        slide,
        floor: fitFloor(placeholder.type, style.size),
        slackLines: powerpointFitSetting("slack_lines"),
      }),
    );
  }
  return outcomes;
}

const inches = (pt: number) => `${Math.round((pt / 72) * 100) / 100} in`;
const points = (pt: number) => `${Math.round(pt * 10) / 10} pt`;

export function placeholderWord(placeholder: LayoutPlaceholder): string {
  return isTitle(placeholder.type)
    ? "the title"
    : placeholder.type === "Subtitle"
      ? "the subtitle"
      : `placeholder ${placeholder.key}`;
}

/** The refusal of text that does not fit even at its floor: measured numbers and a character budget. */
export function tooLongMessage(
  placeholder: LayoutPlaceholder,
  style: PptxTextStyle,
  outcome: Extract<FitOutcome, { kind: "too_long" }>,
): string {
  const face = unknownFace(style.face);
  return `${placeholderWord(placeholder)} needs ${outcome.lines} lines (${inches(outcome.neededPt)}) at ${points(outcome.floor)}, the smallest size allowed (${floorKeys(placeholder.type, style.size)}), and its box with the free space around it holds ${inches(outcome.roomPt)}: shorten it to about ${outcome.chars} characters.${face ? ` Its typeface ${face} is not one the pane has measures for, so this is a cautious estimate (powerpoint_fit.face_factors can declare it).` : ""}`;
}

/** What a fit writes: a size where it shrank, a box where it grew. */
export function fitWrites(outcome: FitOutcome | undefined): {
  size?: number;
  box?: Box;
} {
  if (!outcome) return {};
  if (outcome.kind === "grown") return { box: outcome.box };
  if (outcome.kind === "shrunk")
    return { size: outcome.size, ...(outcome.box ? { box: outcome.box } : {}) };
  return {};
}
