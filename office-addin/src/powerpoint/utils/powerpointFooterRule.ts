import { powerpointLimit } from "./powerpointLimits";

/** One slide on a layout that has a footer placeholder: its footer, null where it carries none. */
export interface SlideFooter {
  text: string | null;
  /** The footer holds a field (a date, a slide number), so its text is not the footer's own. */
  field?: boolean;
}

/**
 * What a master's slides say a new slide's footer is: `text`, none, or nothing to go by ("keep":
 * too few slides, no majority, or a footer with a field), where PowerPoint's own footer stays.
 */
export type FooterDecision =
  | { kind: "text"; text: string }
  | { kind: "none" }
  | { kind: "keep"; field?: boolean };

const collapse = (text: string) =>
  text
    .split("\n")
    .map((line) => line.replace(/\s+/g, " ").trim())
    .join("\n")
    .trim();

/**
 * The footer more than `footer_majority_percent` of the slides carry, slides without one counted,
 * once at least `footer_evidence_slides` slides tell; "none" where that share carries none.
 */
export function footerDecision(slides: readonly SlideFooter[]): FooterDecision {
  if (
    slides.length === 0 ||
    slides.length < powerpointLimit("footer_evidence_slides")
  )
    return { kind: "keep" };
  const groups = new Map<string, { count: number; decision: FooterDecision }>();
  for (const slide of slides) {
    const text = slide.text === null ? "" : collapse(slide.text);
    const decision: FooterDecision = slide.field
      ? { kind: "keep", field: true }
      : text
        ? { kind: "text", text }
        : { kind: "none" };
    const key = slide.field ? `field:${text}` : text ? `text:${text}` : "none";
    const group = groups.get(key) ?? { count: 0, decision };
    group.count += 1;
    groups.set(key, group);
  }
  const share = powerpointLimit("footer_majority_percent");
  const winners = [...groups.values()]
    .filter(({ count }) => count * 100 > share * slides.length)
    .sort((a, b) => b.count - a.count);
  if (winners.length === 0 || winners[1]?.count === winners[0].count)
    return { kind: "keep" };
  return winners[0].decision;
}

/** The footer the design tools get: the decided text up to `characters_per_footer`, else none. */
export const packageFooter = (decision: FooterDecision | undefined) =>
  decision?.kind === "text" &&
  decision.text.length <= powerpointLimit("characters_per_footer")
    ? decision.text
    : null;
