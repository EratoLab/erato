import { slideTitle } from "./powerpointDeckMarkdown";
import { escapeDeckText } from "./powerpointDeckText";
import {
  TOP_INDENT_LEVEL,
  isTitleRole,
  normalizePowerPointText,
  powerpointParagraphSpans,
} from "./powerpointShapeRead";

import type { DeckSlide } from "./powerpointDeckSnapshot";
import type { PowerPointReadSupport } from "./powerpointReadSupport";
import type { PowerPointShapeOut } from "./powerpointShapeRead";

/**
 * The author's style in a few phrases, so new text matches the deck: computed from the read text
 * alone, the same text always giving the same line. Every rule is a heuristic and says only what
 * most of the deck does; a deck with too little text gets no profile.
 */

export type SlideRole = "cover" | "divider" | "content";

const DIVIDER_LAYOUTS = /section|divider|abschnitt|kapitel|trenn/i;
const COVER_LAYOUTS = /title slide|titelfolie/i;
const BODY_ROLES = new Set([
  "Body",
  "Content",
  "VerticalBody",
  "VerticalContent",
]);
const FOOTER_ROLES = new Set(["Footer", "Date", "SlideNumber", "Header"]);

type ProfileSlide = Pick<DeckSlide, "shapes" | "raws" | "layout" | "position">;

/** Cover and divider titles are topics by nature, so only content slides count for titles. */
export function slideRole(slide: ProfileSlide): SlideRole {
  if (
    slide.shapes.some((shape) => shape.role === "CenterTitle") ||
    (slide.position === 1 && COVER_LAYOUTS.test(slide.layout))
  )
    return "cover";
  return DIVIDER_LAYOUTS.test(slide.layout) ? "divider" : "content";
}

export interface StyleInputs {
  titles: string[];
  bullets: { text: string; level: number; numbered: boolean }[];
  /** Each paragraph and table cell with its slide; footers left out, as the header names them. */
  texts: { slide: number; text: string; title: boolean }[];
}

const NUMBERED = /^(Arabic|Roman|Alpha)|^Numbered$/;

function paragraphsOf(
  shape: PowerPointShapeOut,
  raws: ReadonlyMap<PowerPointShapeOut, string>,
): string[] {
  const raw = raws.get(shape) ?? shape.text ?? "";
  return powerpointParagraphSpans(raw).map(({ start, length }) =>
    normalizePowerPointText(raw.slice(start, start + length))
      .replace(/\n/g, " ")
      .trim(),
  );
}

export function styleInputs(
  slides: readonly ProfileSlide[],
  support: PowerPointReadSupport,
): StyleInputs {
  const inputs: StyleInputs = { titles: [], bullets: [], texts: [] };
  for (const slide of slides) {
    const title = slideTitle(slide, support);
    if (title.text && slideRole(slide) === "content")
      inputs.titles.push(title.text);
    const visit = (shape: PowerPointShapeOut) => {
      if (FOOTER_ROLES.has(shape.role ?? "")) return;
      for (const child of shape.children ?? []) visit(child);
      if (shape.table)
        for (const row of shape.table.values)
          for (const cell of row) {
            const text = normalizePowerPointText(cell)
              .replace(/\n/g, " ")
              .trim();
            if (text)
              inputs.texts.push({ slide: slide.position, text, title: false });
          }
      const paragraphs = paragraphsOf(shape, slide.raws);
      const isTitle = shape === title.shape || isTitleRole(shape.role);
      for (const text of paragraphs)
        if (text)
          inputs.texts.push({ slide: slide.position, text, title: isTitle });
      if (isTitle) return;
      const body = support.placeholderRole
        ? BODY_ROLES.has(shape.role ?? "")
        : shape.type === "Placeholder";
      const filled = paragraphs.filter(Boolean).length;
      if (!(body || (shape.type === "TextBox" && filled >= 2))) return;
      paragraphs.forEach((text, i) => {
        if (!text) return;
        const format = shape.paragraphs?.[i];
        inputs.bullets.push({
          text,
          level: format?.level ?? TOP_INDENT_LEVEL,
          numbered: NUMBERED.test(format?.bullet ?? ""),
        });
      });
    };
    slide.shapes.forEach(visit);
  }
  return inputs;
}

export interface StyleProfile {
  language: string | null;
  titles: {
    action: number;
    words: [number, number];
    casing: string | null;
    period: boolean;
  } | null;
  bullets: {
    levels: number;
    words: [number, number];
    period: boolean;
    numbered: boolean;
  } | null;
  numbers: string[];
  minus: string | null;
  periods: string[];
  date: string | null;
  terms: string[];
  tone: string;
}

const STOPWORDS: Record<string, string[]> = {
  English: [
    "the",
    "and",
    "of",
    "to",
    "in",
    "is",
    "for",
    "with",
    "on",
    "are",
    "by",
    "from",
    "this",
    "that",
    "our",
    "we",
  ],
  German: [
    "der",
    "die",
    "das",
    "und",
    "mit",
    "für",
    "von",
    "den",
    "ist",
    "im",
    "zu",
    "auf",
    "des",
    "wir",
    "nicht",
    "sind",
    "eine",
    "ein",
  ],
  French: [
    "le",
    "les",
    "et",
    "des",
    "du",
    "pour",
    "avec",
    "est",
    "une",
    "dans",
    "sur",
    "nous",
    "au",
    "aux",
  ],
  Spanish: [
    "el",
    "los",
    "las",
    "y",
    "del",
    "para",
    "con",
    "es",
    "una",
    "en",
    "por",
    "que",
    "al",
  ],
  Italian: [
    "il",
    "della",
    "delle",
    "e",
    "per",
    "con",
    "è",
    "una",
    "nel",
    "dei",
    "gli",
    "che",
  ],
  Dutch: [
    "het",
    "een",
    "en",
    "van",
    "voor",
    "met",
    "zijn",
    "wij",
    "niet",
    "op",
    "ook",
    "naar",
  ],
};
const BRITISH =
  /\b(colour|favour|behaviour|organisation|organise|analyse|centre|programme|licence|labour|realise|recognise|prioritise|optimise|utilise|modelling|travelling)s?\b/gi;
const AMERICAN =
  /\b(color|favor|behavior|organization|organize|analyze|center|program|license|labor|realize|recognize|prioritize|optimize|utilize|modeling|traveling)s?\b/gi;

const WORD = /[\p{L}\p{N}][\p{L}\p{N}&'’-]*/gu;
const words = (text: string) => text.match(WORD) ?? [];

const MONTHS_EN =
  "January|February|March|April|May|June|July|August|September|October|November|December";
const MONTHS_DE =
  "Januar|Februar|März|April|Mai|Juni|Juli|August|September|Oktober|November|Dezember";
const MONTHS = `${MONTHS_EN}|${MONTHS_DE}|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Okt|Nov|Dec|Dez`;

const DATE_PATTERNS: { pattern: RegExp; british?: boolean }[] = [
  {
    pattern: new RegExp(`\\b\\d{1,2}\\.?\\s(?:${MONTHS})\\.?\\s\\d{4}\\b`, "g"),
    british: true,
  },
  {
    pattern: new RegExp(`\\b(?:${MONTHS})\\.?\\s\\d{1,2},\\s\\d{4}\\b`, "g"),
    british: false,
  },
  { pattern: /\b\d{1,2}\.\d{1,2}\.(?:\d{4}|\d{2})\b/g },
  { pattern: /\b\d{4}-\d{2}-\d{2}\b/g },
  { pattern: /\b\d{1,2}\/\d{1,2}\/(?:\d{4}|\d{2})\b/g },
];

const NUMBER_PATTERNS = [
  // Currency before or after the number, with an optional scale.
  /(?:[€$£¥]|\b(?:EUR|USD|CHF|GBP)\b)\s?[+\-−–]?\d[\d.,']*(?:\s?(?:m|bn|k|mn|Mio\.?|Mrd\.?|million|billion|thousand)\b)?|\b\d[\d.,']*\s?(?:(?:m|bn|k|mn|Mio\.?|Mrd\.?|Tsd\.?)\s?)?(?:[€$£¥]|\b(?:EUR|USD|CHF|GBP)\b)/g,
  /(?<![\p{L}\p{N}.,])[+\-−–]?\d[\d.,]*\s?%(?!-)/gu,
  /(?<![\p{L}\p{N}.,])[+\-−–]?\d[\d.,]*\s?(?:pp\.?|PP|Pp\.|%-?Pkt\.?|bps|bp|Prozentpunkte)(?![\p{L}])/gu,
];
const PERIOD_PATTERNS = [
  /\b(?:Q[1-4]|H[12])\s?(?:\d{4}|'\d{2}|\/\d{2})\b/g,
  /\b(?:FY|GJ)\s?'?\d{2,4}\b/g,
  /\b\d{1,2}M(?:\s\d{4})?\b/g,
  /\b(?:YTD|LTM|TTM)\b/g,
];
const MINUS = [
  { sign: "−", pattern: /(?:^|[\s(])−\d/g },
  { sign: "-", pattern: /(?:^|[\s(])-\d/g },
  { sign: "–", pattern: /(?:^|[\s(])–\d/g },
];

const ACTION_VERBS: Record<string, RegExp> = {
  English:
    /\b(is|are|was|were|be|been|has|have|had|will|would|can|could|must|should|need|needs|grows?|grew|rises?|rose|falls?|fell|drives?|drove|reach(?:es|ed)?|remains?|shows?|improves?|improved|increases?|increased|decreases?|decreased|declines?|declined|delivers?|delivered|outperforms?|exceeds?|exceeded|doubles?|doubled|leads?|led|makes?|keeps?|stays?|requires?|enables?|helps?|lifts?|lags?|jumps?|drops?|dropped|slows?|slowed|accelerates?|expands?|shrinks?|wins?|won|loses?|lost|costs?|pays?|saves?|beats?)\b/i,
  German:
    /\b(ist|sind|war|waren|wird|werden|wurde|hat|haben|kann|können|muss|müssen|soll|sollen|steigt|stieg|sinkt|sank|wächst|wuchs|liegt|lag|bleibt|blieb|braucht|zeigt|erreicht|übertrifft|verbessert|verdoppelt|treibt|führt|fällt|fiel|sichert|ermöglicht|kostet|spart|gewinnt|verliert)\b/i,
  French:
    /\b(est|sont|a|ont|sera|seront|augmente|baisse|progresse|reste|atteint|dépasse|double|permet|croît)\b/i,
};
const ANY_VERB = new RegExp(
  Object.values(ACTION_VERBS)
    .map((pattern) => pattern.source)
    .join("|"),
  "i",
);
const WE = /\b(we|our|ours|us|wir|unser\p{L}*|uns|nous|notre|nos)\b/giu;
const YOU = /\b(you|your|yours|vous|votre|vos)\b|\b(Ihnen|Ihre[mnrs]?|Ihr)\b/gu;
const STOP_CAPS = new Set([
  "The",
  "A",
  "An",
  "And",
  "Or",
  "Of",
  "In",
  "On",
  "For",
  "To",
  "With",
  "By",
  "At",
  "From",
  "Der",
  "Die",
  "Das",
  "Und",
  "Mit",
  "Für",
  "Von",
  "Im",
  "Am",
  ...MONTHS.split("|"),
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
]);
const NOT_TERMS =
  /^(?:Q[1-4]|H[12]|FY\d*|I{1,3}|IV|VI{0,3}|IX|X|YTD|LTM|TTM|\d+M)$/;
const MAX_TERMS = 5;
const MAX_TERM_CHARACTERS = 40;

const by = <T>(items: readonly T[], key: (item: T) => string) => {
  const counts = new Map<string, { count: number; first: T }>();
  for (const item of items) {
    const k = key(item);
    const entry = counts.get(k);
    if (entry) entry.count += 1;
    else counts.set(k, { count: 1, first: item });
  }
  // Ties go to the earlier one, so the same deck always gives the same answer.
  return [...counts.values()].sort((a, b) => b.count - a.count);
};

function range(values: readonly number[]): [number, number] {
  const sorted = [...values].sort((a, b) => a - b);
  const at = (q: number) => sorted[Math.round(q * (sorted.length - 1))];
  return [at(0.25), at(0.75)];
}

function language(
  texts: readonly string[],
): { name: string; british: number } | null {
  const scores = new Map<string, number>();
  let british = 0;
  for (const text of texts) {
    const lower = words(text).map((word) => word.toLowerCase());
    for (const [name, list] of Object.entries(STOPWORDS))
      scores.set(
        name,
        (scores.get(name) ?? 0) +
          lower.filter((word) => list.includes(word)).length,
      );
    british += (text.match(BRITISH) ?? []).length;
    british -= (text.match(AMERICAN) ?? []).length;
  }
  const ranked = [...scores.entries()].sort((a, b) => b[1] - a[1]);
  const [best, second] = ranked;
  if (!best || best[1] < 5 || best[1] < 1.5 * (second?.[1] ?? 0)) return null;
  return { name: best[0], british };
}

function casing(titles: readonly string[], lang: string | null): string | null {
  const kinds = titles.map((title) => {
    const letters = title.replace(/[^\p{L}]/gu, "");
    if (letters.length >= 3 && letters === letters.toUpperCase())
      return "upper case";
    const rest = words(title)
      .slice(1)
      .filter((word) => /^\p{L}{4,}/u.test(word));
    const capital = rest.filter((word) => /^\p{Lu}/u.test(word)).length;
    return rest.length >= 2 && capital / rest.length >= 0.8
      ? "Title Case"
      : "sentence case";
  });
  const [top] = by(kinds, (kind) => kind);
  if (!top) return null;
  // German capitalises nouns, so only upper case says something there.
  if (lang === "German" && top.first !== "upper case") return null;
  return top.count * 2 >= kinds.length ? top.first : "mixed casing";
}

const endsWithPeriod = (text: string) =>
  /[.;]$/.test(text) && !/\.\.\.$|…$/.test(text);

function examples(texts: readonly string[], pattern: RegExp): string | null {
  const found = texts.flatMap((text) =>
    [...text.matchAll(pattern)].map((m) => m[0].trim()),
  );
  const [top] = by(found, (example) => example.replace(/\d+/g, "9"));
  return top ? top.first : null;
}

function terms(
  texts: StyleInputs["texts"],
  lang: string | null,
  titleCase: boolean,
): string[] {
  const slidesOf = new Map<string, { slides: Set<number>; first: number }>();
  let order = 0;
  const add = (term: string, slide: number) => {
    if (term.length > MAX_TERM_CHARACTERS) return;
    const entry = slidesOf.get(term) ?? {
      slides: new Set<number>(),
      first: order++,
    };
    entry.slides.add(slide);
    slidesOf.set(term, entry);
  };
  for (const { slide, text, title } of texts) {
    const list = words(text);
    const upper =
      text.replace(/[^\p{L}]/gu, "") ===
      text.replace(/[^\p{L}]/gu, "").toUpperCase();
    for (const word of list) {
      if (NOT_TERMS.test(word)) continue;
      if (
        !upper &&
        /^\p{Lu}[\p{Lu}\p{N}&]{1,5}$/u.test(word) &&
        /\p{Lu}.*\p{Lu}/u.test(word)
      )
        add(word, slide);
      else if (/^\p{Ll}+\p{Lu}|^\p{Lu}\p{Ll}+\p{Lu}/u.test(word))
        add(word, slide);
    }
    if (lang === "German" || upper || (title && titleCase)) continue;
    for (let i = 0; i < list.length - 1; i++) {
      const capital = (word: string) =>
        /^\p{Lu}[\p{Ll}\p{N}]+$/u.test(word) && !STOP_CAPS.has(word);
      if (!capital(list[i]) || !capital(list[i + 1])) continue;
      const three = i + 2 < list.length && capital(list[i + 2]);
      add(list.slice(i, three ? i + 3 : i + 2).join(" "), slide);
      i += three ? 2 : 1;
    }
  }
  return [...slidesOf.entries()]
    .filter(([, entry]) => entry.slides.size >= 3)
    .sort(
      (a, b) => b[1].slides.size - a[1].slides.size || a[1].first - b[1].first,
    )
    .slice(0, MAX_TERMS)
    .map(([term]) => term);
}

export function styleProfile(inputs: StyleInputs): StyleProfile | null {
  const all = inputs.texts.map(({ text }) => text);
  const lang = language(all);
  let languageName = lang?.name ?? null;
  const dates = DATE_PATTERNS.flatMap(({ pattern, british }) =>
    all.flatMap((text) =>
      [...text.matchAll(pattern)].map((m) => ({
        text: m[0],
        british,
        pattern,
      })),
    ),
  );
  if (languageName === "English") {
    const british =
      (lang?.british ?? 0) +
      dates.filter((d) => d.british === true).length -
      dates.filter((d) => d.british === false).length;
    if (british > 0) languageName = "English (British)";
    else if (british < 0) languageName = "English (American)";
  }
  const titleCount = inputs.titles.length;
  const titleCasing =
    titleCount >= 3 ? casing(inputs.titles, lang?.name ?? null) : null;
  const verbs = (lang && ACTION_VERBS[lang.name]) ?? ANY_VERB;
  const titles =
    titleCount >= 3
      ? {
          action: Math.round(
            (100 *
              inputs.titles.filter(
                (title) => words(title).length >= 4 && verbs.test(title),
              ).length) /
              titleCount,
          ),
          words: range(inputs.titles.map((title) => words(title).length)),
          casing: titleCasing,
          period: inputs.titles.filter(endsWithPeriod).length * 2 >= titleCount,
        }
      : null;
  const bullets =
    inputs.bullets.length >= 5
      ? {
          levels: new Set(inputs.bullets.map((bullet) => bullet.level)).size,
          words: range(
            inputs.bullets.map((bullet) => words(bullet.text).length),
          ),
          period:
            inputs.bullets.filter((bullet) => endsWithPeriod(bullet.text))
              .length *
              2 >=
            inputs.bullets.length,
          numbered:
            inputs.bullets.filter((bullet) => bullet.numbered).length * 2 >=
            inputs.bullets.length,
        }
      : null;
  const numbers = NUMBER_PATTERNS.flatMap((pattern) => {
    const example = examples(all, pattern);
    return example ? [example] : [];
  });
  const minusCounts = MINUS.map(({ sign, pattern }) => ({
    sign,
    count: all.reduce((n, text) => n + (text.match(pattern) ?? []).length, 0),
  })).sort((a, b) => b.count - a.count);
  const minus = minusCounts[0].count >= 2 ? minusCounts[0].sign : null;
  const periods = PERIOD_PATTERNS.flatMap((pattern) => {
    const example = examples(all, pattern);
    return example ? [example] : [];
  }).slice(0, 2);
  const [topDate] = by(dates, (date) => date.pattern.source);
  const wordCount = all.reduce((n, text) => n + words(text).length, 0);
  const we = all.reduce((n, text) => n + (text.match(WE) ?? []).length, 0);
  const you = all.reduce((n, text) => n + (text.match(YOU) ?? []).length, 0);
  const voiced = (count: number) => count >= 3 && count >= wordCount * 0.004;
  const tone =
    voiced(we) && voiced(you)
      ? "speaks as we and to the audience"
      : voiced(we)
        ? "speaks as we"
        : voiced(you)
          ? "speaks to the audience"
          : "impersonal";
  const found = terms(
    inputs.texts,
    lang?.name ?? null,
    titleCasing === "Title Case",
  );
  if (!languageName && !titles && !bullets && numbers.length === 0) return null;
  return {
    language: languageName,
    titles,
    bullets,
    numbers,
    minus,
    periods,
    date: topDate ? topDate.first.text : null,
    terms: found,
    tone,
  };
}

const quoted = (text: string) => `'${escapeDeckText(text)}'`;
const span = ([lo, hi]: [number, number]) =>
  lo === hi ? `${lo} word${lo === 1 ? "" : "s"}` : `${lo}–${hi} words`;

/** At most `maxChars` (about 110 tokens); the least telling parts go first when it is longer. */
export function styleProfileText(
  profile: StyleProfile | null,
  maxChars = 450,
): string | null {
  if (!profile) return null;
  const parts: { text: string; rank: number }[] = [];
  if (profile.language) parts.push({ text: `${profile.language}.`, rank: 6 });
  if (profile.titles) {
    const {
      action,
      words: length,
      casing: titleCasing,
      period,
    } = profile.titles;
    parts.push({
      // As the measured profile: a share of action titles from half up, else "topic".
      text: `Titles: ${action >= 50 ? `${action}% action` : "topic"}, ${span(length)}${titleCasing ? `, ${titleCasing}` : ""}, ${period ? "end with a period" : "no period"}.`,
      rank: 5,
    });
  }
  if (profile.bullets) {
    const { levels, words: length, period, numbered } = profile.bullets;
    parts.push({
      text: `Bullets: ${levels} level${levels === 1 ? "" : "s"}, ${span(length)}, ${period ? "end with a period" : "no period"}${numbered ? ", numbered" : ""}.`,
      rank: 4,
    });
  }
  const numberBits = [
    ...profile.numbers.map(quoted),
    ...(profile.minus ? [`minus ${quoted(profile.minus)}`] : []),
    ...(profile.periods.length > 0
      ? [profile.periods.map(escapeDeckText).join("/")]
      : []),
  ];
  if (numberBits.length > 0 || profile.date)
    parts.push({
      text: `Numbers: ${numberBits.join(", ") || "none typical"}${profile.date ? `; dates ${quoted(profile.date)}` : ""}.`,
      rank: 3,
    });
  if (profile.terms.length > 0)
    parts.push({
      text: `Terms: ${profile.terms.map(escapeDeckText).join(", ")}.`,
      rank: 1,
    });
  parts.push({ text: `Tone: ${profile.tone}.`, rank: 2 });
  const kept = [...parts];
  const text = () => kept.map((part) => part.text).join(" ");
  while (text().length > maxChars && kept.length > 1) {
    const lowest = kept.reduce((low, part) =>
      part.rank < low.rank ? part : low,
    );
    kept.splice(kept.indexOf(lowest), 1);
  }
  const line = text();
  return line.length > maxChars ? `${line.slice(0, maxChars - 1)}…` : line;
}
