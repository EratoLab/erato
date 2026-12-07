import {
  buildHeadingOutline,
  cutToUtf8Bytes,
  DOCUMENT_TEXT_BUDGET_BYTES,
  normalizeParagraphText,
  renderPrefix,
} from "./buildWordDocumentArgs";
import {
  WORD_PART_LIMITS,
  wordCutText,
  wordParagraphParts,
} from "./wordReadParts";

import type {
  WordDocumentArgs,
  WordDocumentBuild,
  WordDocumentCoverage,
  WordParagraphRead,
} from "./buildWordDocumentArgs";
import type { WordPartParagraph } from "./wordReadParts";
import type { WordAuthoringSnapshot } from "@erato/frontend/word-review";

/**
 * The review excerpt (`document_text`) with the parts of the file beside Word's paragraphs: header
 * and footer lines per section, a table of contents as one range line, and field, note, picture,
 * chart and text-box lines after their paragraph. A paragraph's own line is Word's text as it is,
 * so a comment can quote it exactly; a part line's anchor (`[2.f1|REF, ro]`) is never a paragraph
 * number. Only the review facet gets it, only on the Track Changes fallback, where the capture has
 * the file but no paragraph edits can be applied. The 60 KB budget still holds: part lines have a
 * budget of their own, long notes are cut with a marker, and a trailer says what was not sent.
 */

const TRAILER_BYTES = 256;
const PART_LINE_BYTES = 8_192;
const TIGHT_AFTER_BYTES = 4_096;

export const WORD_EXCERPT_PARTS_UNREAD =
  "[parts] not read: headers, footers, notes, fields and pictures (the document file could not be read)";
const UNALIGNED =
  "listed without paragraph numbers: Word's paragraphs did not match the file";

export interface WordExcerptBuild {
  args: WordDocumentArgs;
  coverage: WordDocumentCoverage;
  renderedOrdinals: ReadonlySet<number>;
  partialOrdinal: number | null;
}

const encoder = new TextEncoder();
const utf8 = (value: string) => encoder.encode(value).length;
const letters = (text: string) =>
  Array.from(text.matchAll(/\p{L}/gu), (m) => m[0])
    .slice(0, 64)
    .join("");

/** The OOXML paragraphs line up with Word's: as many, and the letters of every paragraph with a
 * part the same. Word's paragraphs may count text-box paragraphs differently on some hosts. */
function aligned(
  file: readonly WordPartParagraph[],
  paragraphs: readonly WordParagraphRead[],
): boolean {
  return (
    file.length === paragraphs.length &&
    file.every(
      (p, k) =>
        (!p.lines.length && !p.marks && !p.table) ||
        p.letters === letters(paragraphs[k].text),
    )
  );
}

/** A part line's anchor after its paragraph's number: `2.f1`, `2.fn1`, `4.img1`. */
const TAGS: Record<WordPartParagraph["lines"][number]["kind"], string> = {
  field: "f",
  "table-field": "f",
  note: "fn",
  image: "img",
  chart: "chart",
  "text-box": "box",
  smartart: "art",
  object: "obj",
  control: "ctl",
};
const tagOf = (part: WordPartParagraph["lines"][number]) =>
  part.kind === "note" && part.label.startsWith("endnote")
    ? "en"
    : TAGS[part.kind];

const kindName = (label: string) =>
  /^(footnote|endnote)/.exec(label)?.[1] ??
  (/picture/.test(label)
    ? "picture"
    : /^chart/.test(label)
      ? "chart"
      : /^(TOC|TOF|TOA)$/.test(label)
        ? "table of contents"
        : /header|footer/.test(label)
          ? "header or footer"
          : label.split(" ")[0]);

/** The excerpt with parts; `snapshot` is the capture the paragraphs were read with. */
export function wordExcerptWithParts(
  paragraphs: readonly WordParagraphRead[],
  snapshot: WordAuthoringSnapshot | undefined,
): WordExcerptBuild {
  const readable = !!snapshot && snapshot.issue === "tracking";
  const data = readable ? wordParagraphParts(snapshot) : undefined;
  const file = data?.paragraphs ?? [];
  const lined = !!data && aligned(file, paragraphs);
  const budget = DOCUMENT_TEXT_BUDGET_BYTES - TRAILER_BYTES;

  const lines: string[] = [];
  const renderedOrdinals = new Set<number>();
  let used = 0;
  let consumed = 0;
  let paragraphLines = 0;
  let hasContent = false;
  let blocked: WordParagraphRead | null = null;
  let partBytes = 0;
  let headerBytes = 0;
  let total = 0;
  let sent = 0;
  const notSent = new Map<string, number>();
  let cutAfter: number | null = null;
  const cost = (unit: readonly string[]) =>
    unit.reduce(
      (sum, line, k) => sum + utf8(line) + (lines.length || k ? 1 : 0),
      0,
    );
  const push = (unit: readonly string[]) => {
    used += cost(unit);
    lines.push(...unit);
  };
  const missed = (label: string, after: number) => {
    const kind = kindName(label);
    notSent.set(kind, (notSent.get(kind) ?? 0) + 1);
    cutAfter ??= after;
  };

  // Headers and footers: each section's lines where they differ from the section before.
  const shown = new Map<string, string>();
  const headerLines = (section: number, after: number): string[] => {
    const out: string[] = [];
    for (const use of data?.sections[section] ?? []) {
      if (shown.get(use.label) === use.storyId) continue;
      shown.set(use.label, use.storyId);
      total++;
      const line = `[s${section + 1}|${use.label}, ro] ${wordCutText(use.text, WORD_PART_LIMITS.storyBytes)}`;
      if (headerBytes + utf8(line) + 1 > WORD_PART_LIMITS.headerFooterBytes) {
        missed(use.label, after);
        continue;
      }
      headerBytes += utf8(line) + 1;
      out.push(line);
    }
    return out;
  };
  const partLine = (anchor: string, part: WordPartParagraph["lines"][number]) =>
    `[${anchor}|${part.label}, ro] ${
      part.kind === "note"
        ? wordCutText(
            part.text,
            partBytes > TIGHT_AFTER_BYTES
              ? WORD_PART_LIMITS.noteBytesTight
              : WORD_PART_LIMITS.noteBytes,
          )
        : part.text
    }`.trimEnd();

  if (data) {
    const top = lined
      ? headerLines(0, 0)
      : data.sections.flatMap((_, k) => headerLines(k, 0));
    if (top.length) push(top);
    sent += top.length;
    for (const p of file) {
      total += p.lines.length + (p.table ? 1 : 0);
    }
  }

  let section = 0;
  for (let k = 0; k < paragraphs.length; k++) {
    const paragraph = paragraphs[k];
    const part = lined ? file[k] : undefined;
    if (lined && k > 0 && file[k - 1]?.sectionEnd) {
      section++;
      const unit = headerLines(section, consumed);
      if (unit.length && used + cost(unit) <= budget) {
        push(unit);
        sent += unit.length;
      } else for (const line of unit) missed(line, consumed);
    }
    if (part?.table) {
      const last =
        paragraphs[
          Math.min(paragraphs.length - 1, k + part.table.paragraphs - 1)
        ];
      const line = `[${paragraph.ordinal}–${last.ordinal}|${part.table.label}, ro] ${part.table.text}`;
      if (used + cost([line]) > budget) {
        blocked = paragraph;
        break;
      }
      push([line]);
      sent++;
      hasContent = true;
      consumed = last.ordinal;
      // The range's paragraphs are not rendered, so they cannot be written.
      for (let j = k + 1; j < k + part.table.paragraphs && j < file.length; j++)
        for (const item of file[j].lines) missed(item.label, consumed);
      k += part.table.paragraphs - 1;
      continue;
    }
    // Word's own text: a quote copied from it is found again when a comment is placed.
    const normalized = normalizeParagraphText(paragraph.text);
    const own: string[] = [];
    const ownLabels: string[] = [];
    const over: string[] = [];
    const counts = new Map<string, number>();
    let ownBytes = 0;
    for (const item of part?.lines ?? []) {
      const tag = tagOf(item);
      counts.set(tag, (counts.get(tag) ?? 0) + 1);
      const line = partLine(
        `${paragraph.ordinal}.${tag}${counts.get(tag)}`,
        item,
      );
      if (partBytes + ownBytes + utf8(line) + 1 > PART_LINE_BYTES) {
        over.push(item.label);
        continue;
      }
      own.push(line);
      ownLabels.push(item.label);
      ownBytes += utf8(line) + 1;
    }
    if (!normalized && !own.length) {
      for (const label of over) missed(label, paragraph.ordinal);
      consumed = paragraph.ordinal;
      continue;
    }
    if (normalized) hasContent = true;
    const text = normalized ? renderPrefix(paragraph) + normalized : undefined;
    const unit = [...(text ? [text] : []), ...own];
    if (used + cost(unit) <= budget) {
      push(unit);
      sent += own.length;
      partBytes += ownBytes;
      for (const label of over) missed(label, paragraph.ordinal);
    } else if (text && used + cost([text]) <= budget) {
      push([text]);
      for (const label of [...ownLabels, ...over])
        missed(label, paragraph.ordinal);
    } else {
      blocked = paragraph;
      break;
    }
    if (text) {
      renderedOrdinals.add(paragraph.ordinal);
      paragraphLines++;
    }
    consumed = paragraph.ordinal;
  }

  let truncationNote = "";
  let partialOrdinal: number | null = null;
  if (blocked !== null && paragraphLines === 0) {
    // As today: a prefix of an oversized first paragraph, so the context is not empty.
    const prefix = renderPrefix(blocked);
    const partial = cutToUtf8Bytes(
      normalizeParagraphText(blocked.text),
      budget - used - utf8(prefix) - (lines.length ? 1 : 0),
    );
    if (partial.length > 0) {
      push([prefix + partial]);
      partialOrdinal = blocked.ordinal;
      consumed = blocked.ordinal;
      truncationNote = `Paragraph ${blocked.ordinal} is included only in part, because it alone exceeds the send limit.`;
    }
  }
  // Parts of paragraphs not sent are not sent either.
  if (lined)
    file.forEach((p, k) => {
      if (paragraphs[k].ordinal <= consumed) return;
      for (const item of p.lines) missed(item.label, consumed);
      if (p.table) missed(p.table.label, consumed);
    });

  // Without alignment the parts follow the last paragraph, without paragraph numbers.
  if (data && !lined && blocked === null)
    for (const p of file)
      for (const item of [
        ...(p.table
          ? [
              {
                kind: "field" as const,
                label: p.table.label,
                text: p.table.text,
              },
            ]
          : []),
        ...p.lines,
      ]) {
        const line = partLine("–", item);
        if (
          partBytes + utf8(line) + 1 > PART_LINE_BYTES ||
          used + cost([line]) > budget
        ) {
          missed(item.label, consumed);
          continue;
        }
        partBytes += utf8(line) + 1;
        push([line]);
        sent++;
      }
  else if (data && !lined)
    for (const p of file) {
      if (p.table) missed(p.table.label, consumed);
      for (const item of p.lines) missed(item.label, consumed);
    }

  const trailer = !readable
    ? WORD_EXCERPT_PARTS_UNREAD
    : data?.note && !file.length
      ? `[parts] not read: ${data.note}`
      : total
        ? [
            `[parts] ${sent} of ${total} sent`,
            ...(notSent.size
              ? [
                  `not sent: ${[...notSent]
                    .map(([kind, n]) => `${n} ${kind}${n === 1 ? "" : "s"}`)
                    .join(
                      ", ",
                    )} after paragraph ${cutAfter ?? consumed} (send limit)`,
                ]
              : []),
            ...(lined ? [] : [UNALIGNED]),
            ...(data?.note ? [data.note] : []),
          ].join("; ")
        : data?.note
          ? `[parts] ${data.note}`
          : "";
  if (trailer) {
    const line = cutToUtf8Bytes(trailer, TRAILER_BYTES);
    used += utf8(line) + (lines.length ? 1 : 0);
    lines.push(line);
  }

  const truncated = consumed < paragraphs.length;
  return {
    args: {
      document_text: lines.join("\n"),
      heading_outline:
        truncated || truncationNote
          ? buildHeadingOutline(paragraphs, consumed)
          : "",
      paragraphs_sent: String(consumed),
      paragraphs_total: String(paragraphs.length),
      truncation_note: truncationNote,
    },
    coverage: {
      paragraphsSent: consumed,
      paragraphsTotal: paragraphs.length,
      truncated,
      partialParagraph: truncationNote.length > 0,
      hasContent,
    },
    renderedOrdinals,
    partialOrdinal,
  };
}

const excerpts = new WeakMap<WordDocumentBuild, WordExcerptBuild>();

/** The build with the parts excerpt in place of today's, computed once per build. */
export function withWordExcerptParts(
  build: WordDocumentBuild,
): WordDocumentBuild {
  if (!build.paragraphs) return build;
  let excerpt = excerpts.get(build);
  if (!excerpt) {
    excerpt = wordExcerptWithParts(build.paragraphs, build.authoring);
    excerpts.set(build, excerpt);
  }
  return { ...build, ...excerpt };
}
