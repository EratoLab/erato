import { powerpointLimit } from "./powerpointLimits";

/** One footer placeholder a slide carries, and its text. */
export interface SlideFooter {
  text: string;
  /** The footer holds a field (a date, a slide number), so its text is not the footer's own. */
  field?: boolean;
  /** A hidden slide, such as an example slide of a template: it never tells the deck's footer. */
  hidden?: boolean;
}

/**
 * What a master's visible slides say a new slide's footer is: `text`, none (most carry an empty
 * one), or nothing to go by ("keep": no slide tells, no majority, or a footer with a field).
 */
export type FooterDecision =
  | { kind: "text"; text: string }
  | { kind: "none" }
  | { kind: "keep"; field?: boolean };

/**
 * The deck's footer by the footer source rule, as the design interpreter applies it too (its
 * footer-rule.js): the text most visible slides carry ("slides"), else the first line of the title
 * slide's subtitle or title where a content layout shows a footer ("title slide"), else none.
 */
export interface DeckFooter {
  text: string | null;
  source: "slides" | "title slide" | "none";
  /** The footer most visible slides carry holds a field, which stays as PowerPoint shows it. */
  field?: true;
}

const collapse = (text: string) =>
  text
    .split("\n")
    .map((line) => line.replace(/\s+/g, " ").trim())
    .join("\n")
    .trim();

/** Footers compare on this: white space and line breaks collapsed, case ignored. */
export const footerKey = (text: string) =>
  text.replace(/\s+/g, " ").trim().toLowerCase();

/**
 * The texts of `samples` (the layouts' and master's own footer or date texts) that no visible slide
 * shows: only those are samples. PowerPoint's Header and Footer "Apply to All" writes a deck's real
 * footer into its layouts too, so a layout's text the visible slides show is the deck's.
 */
export function sampleTexts(
  samples: readonly string[],
  slides: readonly SlideFooter[],
): string[] {
  const shown = new Set(
    slides.flatMap((slide) =>
      !slide.hidden && !slide.field && slide.text.trim()
        ? [footerKey(slide.text)]
        : [],
    ),
  );
  return [
    ...new Set(
      samples.filter((text) => text.trim() && !shown.has(footerKey(text))),
    ),
  ];
}

/** The footers that tell the deck's: visible slides', none that reads as one of `samples`. */
export const tellingFooters = (
  slides: readonly SlideFooter[],
  samples: readonly string[] = [],
) => {
  const sample = new Set(samples.map(footerKey).filter(Boolean));
  return slides.filter(
    (slide) =>
      !slide.hidden && (slide.field || !sample.has(footerKey(slide.text))),
  );
};

/**
 * The footer more than `footer_majority_percent` of the visible slides' footer placeholders carry,
 * empty ones counted; "none" where that share is empty. Hidden slides and footers that read as one
 * of `samples` (`sampleTexts`: the layouts' and master's own footer texts no visible slide shows)
 * do not tell. Footers count as one where they compare equal (`footerKey`), spelled as the first
 * that carries it, its line breaks kept.
 */
export function footerDecision(
  slides: readonly SlideFooter[],
  samples: readonly string[] = [],
): FooterDecision {
  const told = tellingFooters(slides, samples);
  if (told.length === 0) return { kind: "keep" };
  const groups = new Map<string, { count: number; decision: FooterDecision }>();
  for (const slide of told) {
    const text = collapse(slide.text);
    const decision: FooterDecision = slide.field
      ? { kind: "keep", field: true }
      : text
        ? { kind: "text", text }
        : { kind: "none" };
    const key = slide.field
      ? `field:${footerKey(text)}`
      : text
        ? `text:${footerKey(text)}`
        : "none";
    const group = groups.get(key) ?? { count: 0, decision };
    group.count += 1;
    groups.set(key, group);
  }
  const share = powerpointLimit("footer_majority_percent");
  const winners = [...groups.values()]
    .filter(({ count }) => count * 100 > share * told.length)
    .sort((a, b) => b.count - a.count);
  if (winners.length === 0 || winners[1]?.count === winners[0].count)
    return { kind: "keep" };
  return winners[0].decision;
}

/** What is never the deck's footer: the layouts' and master's own texts, and those only hidden slides carry. */
export interface FooterSources {
  samples: readonly string[];
  hiddenOnly: readonly string[];
}

/**
 * Rule 1's exception: why a footer given for a slide is not the deck's, a sample text ("sample") or
 * one only hidden slides carry ("hidden"); null where it may be the deck's.
 */
export function notTheDecks(
  text: string,
  sources: FooterSources | undefined,
): "sample" | "hidden" | null {
  const key = footerKey(text);
  if (!key || !sources) return null;
  if (sources.samples.some((sample) => footerKey(sample) === key))
    return "sample";
  if (sources.hiddenOnly.some((hidden) => footerKey(hidden) === key))
    return "hidden";
  return null;
}

/** The footer texts hidden slides carry and no visible one does, white space collapsed. */
export function hiddenOnlyFooters(slides: readonly SlideFooter[]): string[] {
  const shown = new Set(
    slides.flatMap((slide) =>
      !slide.hidden && slide.text ? [footerKey(slide.text)] : [],
    ),
  );
  const texts = new Map<string, string>();
  for (const slide of slides) {
    const key = slide.hidden && slide.text ? footerKey(slide.text) : "";
    if (key && !shown.has(key) && !texts.has(key))
      texts.set(key, slide.text.replace(/\s+/g, " ").trim());
  }
  return [...texts.values()];
}

/**
 * Rules 2 to 4 of the footer source rule: the text the visible slides decide; else `titleLine`
 * (the title slide's subtitle or title) where `contentFooter` (a content layout shows a footer
 * placeholder); else none.
 */
export function deckFooter(
  decision: FooterDecision,
  titleLine: string | null,
  contentFooter: boolean,
): DeckFooter {
  if (decision.kind === "text")
    return { text: decision.text, source: "slides" };
  if (decision.kind === "keep" && decision.field)
    return { text: null, source: "slides", field: true };
  return titleLine && contentFooter
    ? { text: titleLine, source: "title slide" }
    : { text: null, source: "none" };
}

/** The deck's footer as the read tools and the template file report it. */
export function deckFooterOut(footer: DeckFooter): {
  text: string | null;
  from: string;
} {
  const from =
    footer.source === "title slide"
      ? "the first line of the title slide's subtitle, else its title, as the visible slides carry no footer of their own; give a footer to change it"
      : footer.source === "none"
        ? "nothing: the visible slides carry no footer of their own and no title slide gives one; give a footer where slides need one"
        : footer.field
          ? "most of the visible slides carry a footer with a field, which stays as PowerPoint shows it"
          : "the footer most of the visible slides carry";
  return { text: footer.text, from };
}

/** The deck's date as the presentation read reports it. */
export function deckDateOut(decision: FooterDecision): {
  text: string | null;
  field?: true;
  from: string;
} {
  if (decision.kind === "text")
    return {
      text: decision.text,
      from: "the date most of the visible slides show",
    };
  if (decision.kind === "keep" && decision.field)
    return {
      text: null,
      field: true,
      from: "most of the visible slides show the date field, which PowerPoint keeps current",
    };
  return {
    text: null,
    from:
      decision.kind === "none"
        ? "most of the visible slides show no date"
        : "nothing: the visible slides do not tell",
  };
}

/**
 * The footer the design tools get as the deck's own (`deck.footer`, a frame's footer): the text the
 * visible slides carry, up to `characters_per_footer`. Never a title slide's line: the design tools
 * take that from the call's own title slide.
 */
export const packageFooter = (footer: DeckFooter | null | undefined) =>
  footer?.source === "slides" &&
  footer.text &&
  footer.text.length <= powerpointLimit("characters_per_footer")
    ? footer.text
    : null;

/** The deck's footer as the template file's result reports it. */
export function templateFooterOut(
  footer: DeckFooter,
  declared: string | null,
): { text: string | null; from: string; declared?: false } {
  if (footer.source === "title slide")
    return {
      text: footer.text,
      from: "the first line of the open deck's title slide subtitle, else its title, as its visible slides carry no footer of their own. The file does not declare it, so render_deck takes the line of the call's own title slide; give footer to change it",
      declared: false,
    };
  return {
    ...deckFooterOut(footer),
    ...(footer.text && !declared ? { declared: false as const } : {}),
  };
}
