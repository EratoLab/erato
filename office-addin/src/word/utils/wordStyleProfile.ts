import { wordNumberText, wordPackageReader } from "./wordPackageParts";

import type { WordAuthoringSnapshot } from "@erato/frontend/word-review";

/**
 * The author's style, measured in code from the capture: language and spelling, headings, sentence
 * length, number, date and currency formats, defined terms and lists. Deterministic: the same
 * capture gives the same line, ties go to the first occurrence. It quotes the document only in
 * short examples (at most 24 characters) and defined terms (at most 40), and is never logged.
 */

export const WORD_STYLE_PROFILE_MAX_TOKENS = 150;
const EXAMPLE_CHARS = 24;
const TERM_CHARS = 40;
const MAX_TERMS = 6;

/** The same conservative estimate the benchmark caps its profile with. */
export const estimateWordTokens = (text: string) => Math.ceil(text.length / 3);

const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const attr = (e: Element | undefined, name = "val") =>
  e?.getAttributeNS(W, name) ?? "";
const child = (e: Element | undefined, local: string) =>
  Array.from(e?.children ?? []).find(
    (c) => c.namespaceURI === W && c.localName === local,
  );
const flat = (text: string) => text.replace(/\s+/gu, " ").trim();
const example = (text: string) =>
  `"${Array.from(flat(text)).slice(0, EXAMPLE_CHARS).join("")}"`;

const STOP_DE = new Set(
  "der die das und ist nicht mit von zu den des im für auf dem eine ein sich auch als wird werden bei nach oder".split(
    " ",
  ),
);
const STOP_EN = new Set(
  "the and of to is in that for with as are this be by on it an or which shall will from".split(
    " ",
  ),
);
const ISE =
  "organi|reali|summari|recogni|prioriti|stabili|optimi|utili|capitali|standardi|minimi|maximi|finali|digitali|authori|centrali|normali|moderni|characteri|speciali|amorti|harmoni|mobili|moneti|categori|emphasi|criticis|apologi";
const BRITISH = new RegExp(
  `\\b(?:${ISE})s(?:e|ed|es|ing|ation|ations)\\b|\\b(?:programme|programmes|centre|centres|behaviour|favour|labour|colour|defence|catalogue|modelling|travelled|cancelled|fulfilment|analyse|analysed|licence)\\b`,
  "gi",
);
const AMERICAN = new RegExp(
  `\\b(?:${ISE})z(?:e|ed|es|ing|ation|ations)\\b|\\b(?:program|programs|center|centers|behavior|favor|labor|color|defense|catalog|modeling|traveled|canceled|fulfillment|analyze|analyzed)\\b`,
  "gi",
);
const SMALL_EN = new Set(
  "a an and as at but by for from in into of on or per the to vs with without than via over under up down out off is are be".split(
    " ",
  ),
);

const HEADING_NUMBERS: [string, RegExp][] = [
  ["decimal", /^\d+(\.\d+)*\.?\s/u],
  ["paragraph", /^§\s?\d+/u],
  ["roman", /^[IVXLC]+\.\s/u],
  ["letter", /^[A-Z]\.\s/u],
  ["article", /^(Art(\.|ikel)?|Article|Clause|Ziffer|Section)\s\d+/u],
  ["annex", /^(Anhang|Anlage|Appendix|Schedule|Annex)\s\S+/u],
];

const AMOUNTS: [RegExp, string][] = [
  [/\d[\d.]*(,\d+)?\sMio\.\sEUR\b/u, "Mio. EUR"],
  [/\d[\d.]*(,\d+)?\sMio\.\s€/u, "Mio. €"],
  [/\d[\d.]*(,\d+)?\sMrd\.\sEUR\b/u, "Mrd. EUR"],
  [/\d[\d.]*(,\d+)?\sMrd\.\s€/u, "Mrd. €"],
  [/\b\d{1,3}(\.\d{3})+(,\d+)?\s?€/u, "X.XXX €"],
  [/\b\d+,\d{2}\s?€/u, "X,XX €"],
  [/\bEUR\s\d[\d.,]*\s?(m|bn)\b/u, "EUR Xm"],
  [/\bEUR\s\d[\d.,]*\s(million|billion)\b/u, "EUR X million"],
  [/€\s?\d[\d.,]*\s?(m|bn)\b/u, "€Xm"],
  [/€\s?\d[\d.,]*\s(million|billion)\b/u, "€X million"],
  [/£\s?\d[\d.,]*/u, "£X"],
  [/\$\s?\d[\d.,]*/u, "$X"],
  [/\b\d[\d.,]*\s(USD|EUR|GBP|CHF)\b/u, "X USD"],
  [/\b(EUR|USD|GBP|CHF)\s\d[\d.,]*/u, "EUR X"],
];

const MONTHS_DE =
  "Januar|Februar|März|April|Mai|Juni|Juli|August|September|Oktober|November|Dezember";
const MONTHS_EN =
  "January|February|March|April|May|June|July|August|September|October|November|December";
const DATES: [string, RegExp][] = [
  ["dd.mm.yyyy", /\b\d{1,2}\.\d{1,2}\.\d{4}\b/u],
  [
    "d. Monat yyyy",
    new RegExp(`\\b\\d{1,2}\\.\\s(${MONTHS_DE})\\s\\d{4}\\b`, "u"),
  ],
  [
    "Month d, yyyy",
    new RegExp(`\\b(${MONTHS_EN})\\s\\d{1,2},\\s\\d{4}\\b`, "u"),
  ],
  ["d Month yyyy", new RegExp(`\\b\\d{1,2}\\s(${MONTHS_EN})\\s\\d{4}\\b`, "u")],
  ["yyyy-mm-dd", /\b\d{4}-\d{2}-\d{2}\b/u],
  ["slash", /\b\d{1,2}\/\d{1,2}\/\d{4}\b/u],
];

const ABBREVIATIONS =
  /\b(z\. ?B|d\. ?h|bzw|Nr|Abs|ca|Mio|Mrd|Vj|ggf|inkl|vgl|e\.g|i\.e|No|Art|Dr|Mr|Ms|etc|S|Ziff)\./gu;

const TERM_PATTERNS_EN = [
  /\((?:the |each a |together the )?["“]([^"”]{2,40})["”]\)/gu,
  /^["“]([^"”]{2,40})["”] (?:means|shall mean|has the meaning)/gmu,
  /\(hereinafter(?: referred to as)? ["“]([^"”]{2,40})["”]\)/gu,
];
const TERM_PATTERNS_DE = [
  /\((?:nachfolgend|im Folgenden|nachstehend)?\s*(?:der|die|das)?\s*[„"»]([^“"«]{2,40})[“"«]\)/gu,
  /^[„"]([^“"]{2,40})[“"] (?:bezeichnet|bedeutet)/gmu,
];
/** A defined term is a short name, never a sentence or markup. */
const TERM_SHAPE = /^[\p{L}\p{N}][\p{L}\p{N} \-&.]{0,38}[\p{L}\p{N}.]$/u;

const BULLETS: Record<string, string> = {
  "\uF0B7": "•",
  "\uF0A7": "▪",
  "\uF0D8": "➢",
  "\uF0FC": "✓",
  o: "o",
};

interface ProfileInputs {
  lang?: string;
  /** numId → level → its lvlText and numFmt. */
  numbering: Map<string, Map<number, { text: string; format: string }>>;
}

function profileInputs(snapshot: WordAuthoringSnapshot): ProfileInputs {
  const pkg = wordPackageReader(snapshot.ooxml);
  const styles = pkg.part("/word/styles.xml");
  // Word's proofing tags runs with their language between captures; only the document's defaults
  // and the Normal style say which language it is written in.
  const defaults = styles
    ? attr(
        child(
          child(child(child(styles, "docDefaults"), "rPrDefault"), "rPr"),
          "lang",
        ),
      )
    : "";
  const normal = styles
    ? Array.from(styles.getElementsByTagNameNS(W, "style")).find(
        (s) =>
          attr(s, "type") === "paragraph" &&
          ["1", "true", "on"].includes(attr(s, "default")),
      )
    : undefined;
  const lang = defaults || attr(child(child(normal, "rPr"), "lang"));
  const numbering = new Map<
    string,
    Map<number, { text: string; format: string }>
  >();
  const part = pkg.part("/word/numbering.xml");
  if (part) {
    const abstracts = new Map(
      Array.from(part.getElementsByTagNameNS(W, "abstractNum")).map((a) => [
        attr(a, "abstractNumId"),
        a,
      ]),
    );
    for (const num of Array.from(part.getElementsByTagNameNS(W, "num"))) {
      const abstract = abstracts.get(attr(child(num, "abstractNumId")));
      if (!abstract) continue;
      numbering.set(
        attr(num, "numId"),
        new Map(
          Array.from(abstract.getElementsByTagNameNS(W, "lvl")).map((lvl) => [
            Number(attr(lvl, "ilvl")),
            {
              text: attr(child(lvl, "lvlText")),
              format: attr(child(lvl, "numFmt")),
            },
          ]),
        ),
      );
    }
  }
  return { ...(lang ? { lang } : {}), numbering };
}

const words = (text: string) =>
  flat(text)
    .split(" ")
    .filter((t) => /[\p{L}\p{N}]/u.test(t)).length;

function percentile(values: number[], q: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[
    Math.max(
      0,
      Math.min(sorted.length - 1, Math.round(q * (sorted.length - 1))),
    )
  ];
}

/** The most frequent key; a tie goes to the key seen first. */
function majority<T extends string>(items: readonly T[]): T | undefined {
  const counts = new Map<T, number>();
  for (const item of items) counts.set(item, (counts.get(item) ?? 0) + 1);
  let best: T | undefined;
  for (const [key, count] of counts)
    if (best === undefined || count > counts.get(best)!) best = key;
  return best;
}

function casing(
  title: string,
  german: boolean,
): "sentence" | "title" | "upper" {
  const tokens = title.match(/[\p{L}][\p{L}\-’'&]*/gu) ?? [];
  const letters = Array.from(title).filter((c) => /\p{L}/u.test(c));
  if (
    letters.length > 4 &&
    letters.filter((c) => c === c.toUpperCase() && c !== c.toLowerCase())
      .length /
      letters.length >
      0.8
  )
    return "upper";
  if (german || tokens.length < 2) return "sentence";
  const rest = tokens
    .slice(1)
    .filter(
      (t) =>
        !SMALL_EN.has(t.toLowerCase()) && t.length > 2 && t !== t.toUpperCase(),
    );
  return rest.length >= 2 &&
    rest.filter((t) => t[0] === t[0].toUpperCase()).length / rest.length >= 0.6
    ? "title"
    : "sentence";
}

/** A numbering level's text as it reads for its first item: "%1.%2" reads "1.1". */
const levelExample = (level: { text: string; format: string } | undefined) =>
  level?.text
    ? level.text.replace(/%\d/g, () => wordNumberText(1, level.format) ?? "1")
    : undefined;

export interface WordStyleProfileData {
  language?: string;
  headings?: {
    numbering: string;
    case: string;
    period: boolean;
    words: [number, number];
  };
  /** Body paragraphs that start with a typed number such as "4.1", with what follows it. */
  clauses?: string;
  sentenceWords?: number;
  numbers?: {
    amount?: string;
    percent?: string;
    pp?: string;
    thousands?: string;
    /** A figure written in words with the digits after it, such as "thirty (30)". */
    inWords?: string;
  };
  dates?: string[];
  lists?: {
    kind: string;
    pattern?: string;
    levels: number;
    ending: string;
    words?: [number, number];
    /** Most items start with a label and a colon. */
    label?: boolean;
  };
  terms?: string[];
  tone?: { person: "first person" | "impersonal"; shall: boolean };
}

/** What follows a typed number: a tab or a space, as the benchmark's profile writes it. */
const separatorOf = (prefix: string) =>
  prefix.endsWith("\t") ? "<TAB>" : "<space>";
const NUMBER_WORDS =
  "one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|eins|ein|eine|zwei|drei|vier|fünf|sechs|sieben|acht|neun|zehn|elf|zwölf|zwanzig|dreißig|vierzig|fünfzig|sechzig|siebzig|achtzig|neunzig|hundert|tausend";
const IN_WORDS = new RegExp(
  `(?<![\\p{L}])(?:${NUMBER_WORDS})(?:[ -](?:and |und )?(?:${NUMBER_WORDS}))*[ \\u00A0]\\(\\d[\\d,.]*\\)`,
  "giu",
);
const FIRST_PERSON =
  /(?<![\p{L}])(?:we|our|us|wir|unser\p{L}*|uns)(?![\p{L}])/giu;
const SHALL = /(?<![\p{L}])shall(?![\p{L}])/giu;
const LABEL = /^\p{Lu}[\p{L}\p{N}_ &-]{2,30}:\s/u;
const CLAUSE = /^\d{1,3}(\.\d{1,3})+[\t ]/u;

/** What the profile line says, as data; the tests read it. */
export function wordStyleProfileData(
  snapshot: WordAuthoringSnapshot,
): WordStyleProfileData {
  const inputs = profileInputs(snapshot);
  const blocks = snapshot.blocks.filter(
    (b) =>
      !/^(TOC|Verzeichnis|TableofFigures|Abbildungsverzeichnis)/i.test(
        b.styleRef ?? "",
      ) &&
      !b.objects?.some(
        (o) =>
          o.kind === "field" &&
          typeof o.instruction === "string" &&
          /^\s*TOC\b/i.test(o.instruction),
      ),
  );
  const texts = blocks.map((b) => b.text).filter((t) => t.trim());
  const all = texts.join("\n");
  const data: WordStyleProfileData = {};

  // Language.
  const tokens = all.toLowerCase().match(/[\p{L}]+/gu) ?? [];
  const de = tokens.filter((t) => STOP_DE.has(t)).length;
  const en = tokens.filter((t) => STOP_EN.has(t)).length;
  const tagged = inputs.lang?.toLowerCase().slice(0, 2);
  let primary = tagged;
  if (
    !primary ||
    (primary === "de" ? en > 3 * de : primary === "en" ? de > 3 * en : false)
  )
    primary = de || en ? (de >= en ? "de" : "en") : primary;
  const german = primary === "de";
  if (primary === "de")
    data.language = `German (${tagged === "de" ? inputs.lang : "de-DE"})`;
  else if (primary === "en") {
    const british = (all.match(BRITISH) ?? []).length;
    const american = (all.match(AMERICAN) ?? []).length;
    const spelling =
      british >= 3 && british > american
        ? "British"
        : american >= 3 && american > british
          ? "American"
          : undefined;
    const region =
      tagged === "en"
        ? inputs.lang
        : spelling === "British"
          ? "en-GB"
          : spelling === "American"
            ? "en-US"
            : "en";
    data.language = `English (${region}${spelling ? `, ${spelling} spelling` : ""})`;
  } else if (inputs.lang) data.language = inputs.lang;

  // Headings, levels 1 to 4.
  const headings = blocks.filter(
    (b) =>
      b.text.trim() &&
      ((b.type === "heading" && (b.level ?? 9) <= 4) ||
        (b.type === "list-item" && (b.outlineLevel ?? 9) <= 4)),
  );
  if (headings.length) {
    const numbered = headings.filter((b) => b.list);
    let numbering = "unnumbered";
    const titles = headings.map((b) => flat(b.text));
    if (numbered.length * 2 >= headings.length) {
      const numId = majority(
        numbered.map((b) => b.list!.replace(/^existing-/, "")),
      );
      const levels = numId ? inputs.numbering.get(numId) : undefined;
      const examples = [
        levelExample(levels?.get(0)),
        levelExample(levels?.get(1)),
      ]
        .filter((e): e is string => !!e)
        .map((e) => `"${e}"`);
      numbering = `Word-numbered${examples.length ? ` ${examples.join(" / ")}` : ""}`;
    } else {
      const classes = titles.map(
        (t) => HEADING_NUMBERS.find(([, rx]) => rx.test(t))?.[0] ?? "none",
      );
      const kind = majority(classes);
      if (kind && kind !== "none") {
        const rx = HEADING_NUMBERS.find(([name]) => name === kind)![1];
        const prefixes: string[] = [];
        const separators: string[] = [];
        for (const [k, t] of titles.entries()) {
          const level = headings[k].level ?? headings[k].outlineLevel ?? 1;
          const match = rx.exec(t)?.[0].trim();
          if (match && !prefixes[level - 1]) prefixes[level - 1] = match;
          // The flat title folds a tab into a space; the block text keeps it.
          const raw = rx.exec(headings[k].text.trimStart())?.[0];
          if (raw && /\s$/u.test(raw)) separators.push(separatorOf(raw));
        }
        const separator = majority(separators) ?? "";
        numbering = `typed ${[prefixes[0], prefixes[1]]
          .filter(Boolean)
          .map(
            (p) =>
              `"${Array.from(p).slice(0, EXAMPLE_CHARS).join("")}${separator}"`,
          )
          .join(" / ")}`;
      }
    }
    const stripped = titles.map((t) => {
      const rx = HEADING_NUMBERS.find(([, r]) => r.test(t))?.[1];
      return rx ? flat(t.replace(rx, "")) : t;
    });
    const counts = stripped.map(words).filter((n) => n > 0);
    data.headings = {
      numbering,
      case: majority(stripped.map((t) => casing(t, german))) ?? "sentence",
      period:
        stripped.filter((t) => /[.]$/.test(t)).length * 2 > stripped.length,
      words: counts.length
        ? [percentile(counts, 0.1), percentile(counts, 0.9)]
        : [0, 0],
    };
  }

  // Numbered clauses: body paragraphs that start with a typed "4.1", and what follows it.
  const clauses = blocks.flatMap((b) => {
    if (b.type === "heading" || b.outlineLevel) return [];
    const m = CLAUSE.exec(b.text.trimStart());
    return m ? [m[0]] : [];
  });
  if (clauses.length >= 2) {
    const separator = majority(clauses.map(separatorOf))!;
    const first = clauses.find((c) => separatorOf(c) === separator)!;
    data.clauses = `"${first.trim()}${separator}"`;
  }

  // Sentences.
  const sentenceCounts: number[] = [];
  for (const b of blocks) {
    if (
      (b.type !== "paragraph" && b.type !== "list-item") ||
      b.outlineLevel ||
      /caption|beschriftung/i.test(b.styleRef ?? "") ||
      words(b.text) < 4
    )
      continue;
    const guarded = flat(b.text).replace(ABBREVIATIONS, (m) =>
      m.replace(/\./g, "\u2024"),
    );
    for (const sentence of guarded.split(/(?<=[.!?])\s+(?=[\p{Lu}])/u)) {
      const n = words(sentence);
      if (n) sentenceCounts.push(n);
    }
  }
  if (sentenceCounts.length)
    data.sentenceWords = percentile(sentenceCounts, 0.5);

  // Numbers.
  const numbers: NonNullable<WordStyleProfileData["numbers"]> = {};
  const amounts: string[] = [];
  const firstAmount = new Map<string, string>();
  for (const text of texts)
    for (const [rx, name] of AMOUNTS) {
      const global = new RegExp(rx.source, "gu");
      for (const m of text.matchAll(global)) {
        amounts.push(name);
        if (!firstAmount.has(name)) firstAmount.set(name, m[0]);
      }
    }
  const amount = majority(amounts);
  if (amount) numbers.amount = example(firstAmount.get(amount)!);
  const spaced = all.match(/\d[ \u00A0\u202F]%/gu)?.length ?? 0;
  const tight = all.match(/\d%/gu)?.length ?? 0;
  if (spaced || tight) {
    const rx =
      spaced >= tight
        ? /[+−-]?\d+([.,]\d+)?[ \u00A0\u202F]%/u
        : /[+−-]?\d+([.,]\d+)?%/u;
    const m = rx.exec(all);
    if (m) numbers.percent = example(m[0]);
  }
  const pp = all.match(
    /[+−-]?\d+([.,]\d+)?\s?(Pp\.|pp\b|Prozentpunkte|percentage points?)/gu,
  );
  if (pp && pp.length >= 2) numbers.pp = example(pp[0]);
  const thousands: [string, number][] = [
    [".", all.match(/\b\d{1,3}(\.\d{3})+(?![\d.])/gu)?.length ?? 0],
    [",", all.match(/\b\d{1,3}(,\d{3})+(?![\d,])/gu)?.length ?? 0],
    [" ", all.match(/\b\d{1,3}([\u00A0\u202F ]\d{3})+\b/gu)?.length ?? 0],
    ["'", all.match(/\b\d{1,3}('\d{3})+\b/gu)?.length ?? 0],
  ];
  const separator = thousands.reduce(
    (best, entry) => (entry[1] > best[1] ? entry : best),
    ["", 0] as [string, number],
  );
  if (separator[1]) numbers.thousands = separator[0];
  const inWords = all.match(IN_WORDS);
  if (inWords && inWords.length >= 3) numbers.inWords = example(inWords[0]);
  if (Object.keys(numbers).length) data.numbers = numbers;

  // Dates.
  const dateHits: { name: string; at: number; text: string }[] = [];
  for (const [name, rx] of DATES) {
    const matches = [...all.matchAll(new RegExp(rx.source, "gu"))];
    if (!matches.length) continue;
    let label = name;
    if (name === "slash") {
      const parts = matches.map((m) => m[0].split("/").map(Number));
      label = parts.some((p) => p[0] > 12)
        ? "dd/mm/yyyy"
        : parts.some((p) => p[1] > 12)
          ? "mm/dd/yyyy"
          : "dd/mm/yyyy";
    }
    dateHits.push({ name: label, at: matches.length, text: matches[0][0] });
  }
  dateHits.sort((a, b) => b.at - a.at);
  if (dateHits.length)
    data.dates = dateHits.slice(0, 2).map((d) => example(d.text));

  // Lists.
  const items = blocks.filter((b) => b.type === "list-item" && !b.outlineLevel);
  if (items.length) {
    const bullets = items.filter((b) => b.ordered === false);
    const isBullets = bullets.length * 2 >= items.length;
    const group = isBullets ? bullets : items.filter((b) => b.ordered);
    const numId = majority(group.map((b) => b.list!.replace(/^existing-/, "")));
    const level = numId ? inputs.numbering.get(numId)?.get(0) : undefined;
    let pattern: string | undefined;
    if (isBullets) {
      const glyph = level?.text ?? "•";
      pattern = `"${BULLETS[glyph] ?? glyph}"`;
    } else {
      const shown = levelExample(level);
      if (shown) pattern = `"${shown}"`;
    }
    data.lists = {
      kind: isBullets ? "bullets" : "numbered",
      ...(pattern ? { pattern } : {}),
      levels: Math.max(...items.map((b) => b.level ?? 0)) + 1,
      ending: listEnding(items.map((b) => flat(b.text))),
      ...listItems(items.map((b) => flat(b.text))),
    };
  } else {
    const typed = blocks.filter((b) => /^[•\-–▪]\s/u.test(b.text));
    if (typed.length >= 2)
      data.lists = {
        kind: "bullets",
        pattern: `"${majority(typed.map((b) => b.text[0]))}"`,
        levels: 1,
        ending: listEnding(typed.map((b) => flat(b.text))),
        ...listItems(typed.map((b) => flat(b.text).replace(/^\S+\s/u, ""))),
      };
  }

  // Tone: the benchmark's thresholds.
  data.tone = {
    person:
      (all.match(FIRST_PERSON)?.length ?? 0) >= 3
        ? "first person"
        : "impersonal",
    shall: (all.match(SHALL)?.length ?? 0) >= 5,
  };

  // Defined terms.
  const terms: string[] = [];
  const seen = new Set<string>();
  const patterns = german
    ? [...TERM_PATTERNS_DE, ...TERM_PATTERNS_EN]
    : TERM_PATTERNS_EN;
  const found: { at: number; term: string }[] = [];
  let offset = 0;
  for (const text of texts) {
    for (const rx of patterns)
      for (const m of text.matchAll(rx))
        found.push({ at: offset + (m.index ?? 0), term: m[1].trim() });
    offset += text.length + 1;
  }
  found.sort((a, b) => a.at - b.at);
  for (const { term } of found) {
    if (
      terms.length >= MAX_TERMS ||
      Array.from(term).length > TERM_CHARS ||
      term.split(/\s+/).length > 4 ||
      !TERM_SHAPE.test(term) ||
      seen.has(term.toLowerCase())
    )
      continue;
    seen.add(term.toLowerCase());
    terms.push(term);
  }
  if (terms.length) data.terms = terms;
  return data;
}

/** How long list items are, shortest to longest as the benchmark's profile measures them, and
 * whether most start with "Label: ". */
function listItems(
  texts: readonly string[],
): Pick<NonNullable<WordStyleProfileData["lists"]>, "words" | "label"> {
  const filled = texts.filter(Boolean);
  const counts = filled.map(words).filter((n) => n > 0);
  return {
    ...(counts.length
      ? { words: [Math.min(...counts), Math.max(...counts)] }
      : {}),
    ...(filled.length &&
    filled.filter((t) => LABEL.test(t)).length * 2 >= filled.length
      ? { label: true }
      : {}),
  };
}

function listEnding(texts: readonly string[]): string {
  const filled = texts.filter(Boolean);
  if (!filled.length) return "without period";
  const semicolon = filled.filter((t) => /;(\s*(and|or|und|oder))?$/u.test(t));
  if (semicolon.length * 2 >= filled.length) {
    const joiner = filled.find((t) => /;\s*(and|or|und|oder)$/u.test(t));
    return `end with ";"${joiner ? `, last but one "; ${/;\s*(\S+)$/u.exec(joiner)![1]}"` : ""}`;
  }
  return filled.filter((t) => /\.$/u.test(t)).length * 2 > filled.length
    ? "end with a period"
    : "without period";
}

function render(data: WordStyleProfileData, german: boolean): string {
  const quote = (term: string) => (german ? `„${term}“` : `"${term}"`);
  const parts: string[] = [];
  if (data.language) parts.push(`Style: ${data.language}.`);
  if (data.headings) {
    const h = data.headings;
    parts.push(
      `Headings: ${[
        h.numbering,
        `${h.case} case`,
        h.period ? "period" : "no period",
        ...(h.words[1]
          ? [
              h.words[0] === h.words[1]
                ? `${h.words[0]} word${h.words[0] === 1 ? "" : "s"}`
                : `${h.words[0]}–${h.words[1]} words`,
            ]
          : []),
      ].join(", ")}.`,
    );
  }
  if (data.clauses) parts.push(`Clauses: typed ${data.clauses}.`);
  if (data.sentenceWords)
    parts.push(`Sentences: ~${data.sentenceWords} words.`);
  if (data.numbers) {
    const n = data.numbers;
    const items = [
      n.amount,
      n.percent,
      n.pp,
      n.thousands ? `thousands "${n.thousands}"` : undefined,
      n.inWords,
    ].filter(Boolean);
    if (items.length) parts.push(`Numbers: ${items.join(", ")}.`);
  }
  if (data.dates?.length) parts.push(`Dates: ${data.dates.join(", ")}.`);
  if (data.lists) {
    const l = data.lists;
    parts.push(
      `Lists: ${[
        l.pattern
          ? l.kind === "bullets"
            ? `${l.pattern} bullets`
            : `numbered ${l.pattern}`
          : l.kind,
        `${l.levels} level${l.levels === 1 ? "" : "s"}`,
        ...(l.words
          ? [
              l.words[0] === l.words[1]
                ? `${l.words[0]} word${l.words[0] === 1 ? "" : "s"}`
                : `${l.words[0]}–${l.words[1]} words`,
            ]
          : []),
        `items ${l.ending}`,
        ...(l.label ? ['"Label: text"'] : []),
      ].join(", ")}.`,
    );
  }
  if (data.terms?.length)
    parts.push(`Terms: ${data.terms.map(quote).join(", ")}.`);
  if (data.tone)
    parts.push(
      `Tone: ${data.tone.person}${data.tone.shall ? ', "shall"' : ""}.`,
    );
  return parts.join(" ");
}

/** Cuts the profile to WORD_STYLE_PROFILE_MAX_TOKENS: terms from the end, then the second date,
 * then percentage points, then the numbered list's pattern, then the heading and item lengths. */
function capped(data: WordStyleProfileData, german: boolean): string {
  const fits = () =>
    estimateWordTokens(render(data, german)) <= WORD_STYLE_PROFILE_MAX_TOKENS;
  while (!fits() && data.terms?.length) {
    data.terms = data.terms.slice(0, -1);
    if (!data.terms.length) delete data.terms;
  }
  if (!fits() && data.dates && data.dates.length > 1)
    data.dates = data.dates.slice(0, 1);
  if (!fits() && data.numbers?.pp) delete data.numbers.pp;
  if (!fits() && data.lists?.kind === "numbered") delete data.lists.pattern;
  if (!fits() && data.headings) data.headings.words = [0, 0];
  if (!fits() && data.lists?.words) delete data.lists.words;
  let line = render(data, german);
  // Still over: whole sentences come off the end.
  while (estimateWordTokens(line) > WORD_STYLE_PROFILE_MAX_TOKENS) {
    const cut = line.lastIndexOf(". ", line.length - 2);
    if (cut < 0) return "";
    line = line.slice(0, cut + 1);
  }
  return line;
}

const profiles = new WeakMap<WordAuthoringSnapshot, string>();
const measured = new WeakMap<WordAuthoringSnapshot, WordStyleProfileData>();

function measuredData(snapshot: WordAuthoringSnapshot): WordStyleProfileData {
  let data = measured.get(snapshot);
  if (!data) {
    data = wordStyleProfileData(snapshot);
    measured.set(snapshot, data);
  }
  return data;
}

/** The profile line of a capture, computed once; "" when there is nothing to say. */
export function wordStyleProfile(snapshot: WordAuthoringSnapshot): string {
  let line = profiles.get(snapshot);
  if (line === undefined) {
    try {
      const data = JSON.parse(
        JSON.stringify(measuredData(snapshot)),
      ) as WordStyleProfileData;
      line = capped(data, data.language?.startsWith("German") ?? false);
    } catch {
      line = "";
    }
    profiles.set(snapshot, line);
  }
  return line;
}

/** The language the profile reads the capture in, "de" or "en"; undefined when it reads neither. */
export function wordStyleLanguage(
  snapshot: WordAuthoringSnapshot,
): "de" | "en" | undefined {
  try {
    const language = measuredData(snapshot).language ?? "";
    return language.startsWith("German")
      ? "de"
      : language.startsWith("English")
        ? "en"
        : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Gives a later copy of the same answer the profile its first copy had: the later copy holds the
 * model's own edits, and only a new request measures the author's style again.
 */
export function keepWordStyleProfile(
  snapshot: WordAuthoringSnapshot,
  line: string,
): void {
  profiles.set(snapshot, line);
}

const delivered = new WeakMap<WordAuthoringSnapshot, Set<string>>();

/** The profile for the first section, target or table-cell read of a capture by each requester;
 * undefined for every later one, which already has it. */
export function wordStyleProfileForRead(
  snapshot: WordAuthoringSnapshot,
  requester: string,
): string | undefined {
  const done = delivered.get(snapshot) ?? new Set<string>();
  if (done.has(requester)) return undefined;
  const line = wordStyleProfile(snapshot);
  if (!line) return undefined;
  done.add(requester);
  delivered.set(snapshot, done);
  return line;
}
