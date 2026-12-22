import { FOOTER_KINDS } from "./powerpointLayoutFrame";
import { placeholdersOf, readShapes } from "./powerpointLayouts";
import { TITLE_PLACEHOLDER_TYPES } from "./powerpointPackage";
import { shapeKey } from "./powerpointShapeChanges";
import { shapeLabel, shapeLabelModelText } from "./powerpointShapeLabel";
import {
  capText,
  failed,
  normalizePowerPointText,
  powerpointParagraphSpans,
  readEach,
  TEXT_TYPES,
} from "./powerpointShapeRead";

import type { ShapeLabel } from "./powerpointShapeLabel";

/**
 * A place in the deck that a slide move or delete may have left wrong: an agenda line, or a
 * "see slide N" reference that no longer names the slide it named before the change.
 */
export interface PowerPointDependent {
  slide: number;
  /** What the shape is, in English for the model: "the text “Agenda …”". */
  shape: string;
  /** The same as data, which the card shows in the conversation's language. */
  label: ShapeLabel;
  shapeId: string;
  kind: "agenda" | "reference";
  text: string;
  why: string;
  /**
   * For an agenda out of order whose lines are a plain list: reorder_paragraphs' order that
   * matches the slides again.
   */
  order?: number[];
}

/**
 * The words before a slide number in a reference, English and German as a small base; matched
 * case-insensitively before the number. A range may follow ("slide 2–4"), and after the plural a
 * list ("slides 2, 3 and 5").
 */
const TO = String.raw`\s*(?:[-–—]|to|bis)\s*`;
const LIST = String.raw`\d{1,3}(?:\s*(?:[-–—]|,(?:\s*(?:and|und|or|oder))?|&|and|und|or|oder|to|bis)\s*\d{1,3})*`;
const REFERENCE = new RegExp(
  String.raw`\b(?:(?:slides|folien)\s+(${LIST})|(?:slide|folie)\s+(\d{1,3}(?:${TO}\d{1,3})?))\b`,
  "gi",
);
const MAX_RANGE = 50;
/** The slides a reference covers, by number: "slides 2–4" covers 2, 3 and 4. */
const numbersOf = (match: RegExpMatchArray) =>
  [
    ...(match[1] ?? match[2] ?? "").matchAll(
      new RegExp(String.raw`(\d{1,3})(?:${TO}(\d{1,3}))?`, "gi"),
    ),
  ].flatMap((ends) => {
    const from = Number(ends[1]);
    const to = ends[2] === undefined ? from : Number(ends[2]);
    if (to === from) return [from];
    return to > from && to - from <= MAX_RANGE
      ? Array.from({ length: to - from + 1 }, (_, i) => from + i)
      : [from, to];
  });
const MAX_DEPENDENTS = 10;
/** A number typed at the start of a line, as "1." or "2)". */
const TYPED_NUMBER = /^\s*\d{1,2}[.)]/;
const MAX_TEXT = 120;
/** A title this short also starts unrelated lines, so it must match a line exactly. */
const MIN_PREFIX = 6;

/** A heading as an agenda line shows it: no numbering, bullets, page numbers or dot leaders. */
const heading = (text: string) =>
  normalizePowerPointText(text)
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^(?:\d{1,2}[.)]|[•\-–])\s*/, "")
    .replace(/[\s.…]+\d{1,3}$/, "")
    .trim()
    .toLowerCase();

const sameHeading = (line: string, title: string) =>
  line === title ||
  (title.length >= MIN_PREFIX &&
    line.length >= MIN_PREFIX &&
    (line.startsWith(title) || title.startsWith(line)));

const increasing = (values: readonly number[]) =>
  values.every((value, i) => i === 0 || values[i - 1] < value);

const paragraphsOf = (raw: string) =>
  powerpointParagraphSpans(raw).map(({ start, length }) =>
    normalizePowerPointText(raw.slice(start, start + length)),
  );

const numberless = (text: string) =>
  text
    .replace(/\d{1,3}/g, "#")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();

/** A paragraph with its slide numbers left out, to find it again after a renumbering. */
const unnumbered = (paragraph: string) =>
  numberless(paragraph.replace(REFERENCE, (match) => numberless(match)));

const words = (text: string) => text.toLowerCase().split(/\s+/).filter(Boolean);

interface Reference {
  /** As the text has it, e.g. "slides 3–4". */
  text: string;
  numbers: number[];
  /** The reference without its numbers, with up to three words on either side in its paragraph. */
  around: string;
}

function referencesIn(paragraph: string): Reference[] {
  const matches = [...paragraph.matchAll(REFERENCE)];
  return matches.map((match, k) => {
    const previous = matches[k - 1];
    const next = matches[k + 1];
    const lead = paragraph.slice(
      previous ? previous.index + previous[0].length : 0,
      match.index,
    );
    const tail = paragraph.slice(
      match.index + match[0].length,
      next ? next.index : paragraph.length,
    );
    return {
      text: match[0],
      numbers: numbersOf(match),
      around: [
        ...words(lead).slice(-3),
        numberless(match[0]),
        ...words(tail).slice(0, 3),
      ].join(" "),
    };
  });
}

interface Named {
  number: number;
  /** The slide the number named in the order before the change. */
  slideId: string | undefined;
}

/** A shape's text as the change checked it, and where the change puts its paragraphs. */
export interface WrittenText {
  raw: string;
  /** reorder_paragraphs' order: for each new place, the paragraph as checked that goes there. */
  order?: readonly number[];
  /** Paragraphs the change removes, as checked. */
  removed?: readonly number[];
}

/**
 * The references in text the change wrote, each with the slide numbers of the reference as checked
 * it continues where that is clear, and the slides that references as checked covered and nothing
 * continues.
 * A paragraph with references continues one as checked with the same words but for its numbers,
 * the one at its place first, else the one at its place (or where reorder_paragraphs or a removed
 * paragraph puts it). In it, a reference continues the one with the same words around it, else the
 * only one left on either side, unless the paragraphs were re-sorted and it stands at its place
 * only.
 */
export function continuedReferences(
  written: WrittenText,
  raw: string,
  before: readonly string[],
) {
  const was = paragraphsOf(written.raw);
  const is = paragraphsOf(raw);
  const wasReferences = was.map(referencesIn);
  const isReferences = is.map(referencesIn);
  const kept = was.flatMap((_, j) => (written.removed?.includes(j) ? [] : [j]));
  const place: (number | undefined)[] =
    is.length === was.length
      ? is.map((_, i) =>
          written.order?.length === is.length ? written.order[i] : i,
        )
      : is.length === kept.length
        ? kept
        : [];
  const source: (number | undefined)[] = is.map(() => undefined);
  const taken = new Set<number>();
  const pair = (i: number, j: number) => {
    source[i] = j;
    taken.add(j);
  };
  const named = (i: number) => isReferences[i].length > 0;
  const sameWords = (i: number, j: number) =>
    wasReferences[j].length > 0 && unnumbered(is[i]) === unnumbered(was[j]);
  is.forEach((_, i) => {
    const j = place[i];
    if (named(i) && j !== undefined && sameWords(i, j)) pair(i, j);
  });
  is.forEach((_, i) => {
    if (!named(i) || source[i] !== undefined) return;
    const j = was.findIndex((_, j) => !taken.has(j) && sameWords(i, j));
    if (j >= 0) pair(i, j);
  });
  const resorted = source.some((j, i) => j !== undefined && j !== place[i]);
  const byPlace = new Set<number>();
  is.forEach((_, i) => {
    const j = place[i];
    if (!named(i) || source[i] !== undefined || j === undefined || taken.has(j))
      return;
    pair(i, j);
    byPlace.add(i);
  });

  const used = wasReferences.map((references) => references.map(() => false));
  const reads = isReferences.flatMap((references, i) => {
    const j = source[i];
    const theirs = j === undefined ? [] : wasReferences[j];
    const partner: (number | undefined)[] = references.map(() => undefined);
    if (j !== undefined) {
      const take = (k: number, m: number) => {
        partner[k] = m;
        used[j][m] = true;
      };
      references.forEach((reference, k) => {
        const m = theirs.findIndex(
          (other, n) => !used[j][n] && other.around === reference.around,
        );
        if (m >= 0) take(k, m);
      });
      const open = references.flatMap((_, k) =>
        partner[k] === undefined ? [k] : [],
      );
      const free = theirs.flatMap((_, m) => (used[j][m] ? [] : [m]));
      if (
        open.length === 1 &&
        free.length === 1 &&
        !(resorted && byPlace.has(i))
      )
        take(open[0], free[0]);
    }
    return references.map((reference, k) => {
      const m = partner[k];
      return { reference, was: m === undefined ? null : theirs[m].numbers };
    });
  });
  const left = new Set(
    wasReferences.flatMap((references, j) =>
      references.flatMap((reference, m) =>
        used[j][m]
          ? []
          : reference.numbers.flatMap((number) => before[number - 1] ?? []),
      ),
    ),
  );
  return { reads, left };
}

/**
 * After a change that moved, deleted or put slides before others, the agenda lines and slide
 * references that no longer match: agendas whose lines named a slide that moved out of their
 * order or was deleted, and "slide N" references that no longer name the slide they named before
 * the change. Text the change left counts slides in the old order; text it wrote counts them in
 * the new one. Reads the deck's text once; nothing is written.
 */
export async function findDependents(
  context: PowerPoint.RequestContext,
  {
    before,
    order,
    titles,
    created,
    replaced = new Map(),
    written = new Map(),
  }: {
    /** The slide order the change was checked on. */
    before: readonly string[];
    /** The slide order after the write. */
    order: readonly string[];
    /** Titles of the moved and deleted slides as checked. */
    titles: ReadonlyMap<string, string | null>;
    /** Slides the change made, whose text is new. */
    created: ReadonlySet<string>;
    /** Replaced slides by their old id, with the id of the slide that took their place. */
    replaced?: ReadonlyMap<string, string>;
    /** The text as checked of the shapes the change writes or adds, by `shapeKey`. */
    written?: ReadonlyMap<string, WrittenText>;
  },
): Promise<PowerPointDependent[]> {
  // A replaced slide stays, under its replacement's id and place.
  const current = (id: string) => replaced.get(id) ?? id;
  const replacedBy = new Map([...replaced].map(([old, id]) => [id, old]));
  const deleted = new Set(before.filter((id) => !order.includes(current(id))));
  const remaining = order.flatMap((id) =>
    replacedBy.has(id) ? [replacedBy.get(id)!] : created.has(id) ? [] : [id],
  );
  const was = (id: string) => before.indexOf(id);
  const now = (id: string) => order.indexOf(current(id));
  const shifted = before.some((id, i) => !deleted.has(id) && now(id) !== i);
  if (deleted.size === 0 && !shifted) return [];
  // A slide moved when its place among the slides that stayed changed.
  const kept = before.filter((id) => !deleted.has(id));
  const keptAfter = remaining.filter((id) => kept.includes(id));
  const moved = new Set(kept.filter((id, i) => keptAfter[i] !== id));
  /** A number as it was before the change, read in the old order. */
  const staleNumber = (number: number, target: string) =>
    deleted.has(target)
      ? `names slide ${number}, which was deleted`
      : now(target) + 1 !== number
        ? `names slide ${number}, which is now slide ${now(target) + 1}`
        : null;
  /** A number the change wrote, against the slide its reference named as checked. */
  const wrongNumber = (
    number: number,
    meant: Named | undefined,
    id: string | undefined,
  ) => {
    if (!meant?.slideId || id === meant.slideId) return null;
    if (number === meant.number) return staleNumber(number, meant.slideId);
    return deleted.has(meant.slideId)
      ? `names slide ${number}, but the slide it named was deleted`
      : `names slide ${number}, but the slide it named is now slide ${now(meant.slideId) + 1}`;
  };
  /** The slide a number names now, by its id before the change. */
  const namedNow = (number: number) => {
    const at = order[number - 1];
    return at && (replacedBy.get(at) ?? at);
  };
  /**
   * A number the change wrote that continues none as checked. It passes where it names a slide
   * the change made, or one that keeps its number and that no reference left over named else.
   */
  const newNumber = (number: number, left: ReadonlySet<string>) => {
    const at = order[number - 1];
    if (!at)
      return `names slide ${number}, which the presentation does not have`;
    if (created.has(at)) return null;
    const id = namedNow(number);
    return id === before[number - 1] && (left.size === 0 || left.has(id))
      ? null
      : `names slide ${number} in text the change rewrote: check this reference`;
  };
  /**
   * Whether a list or range now covers the slides it covered as checked, less deleted ones;
   * slides the change made may join it.
   */
  const sameSlides = (was: readonly number[], numbers: readonly number[]) => {
    const meant = new Set(
      was.flatMap((number) => {
        const id = before[number - 1];
        return id && !deleted.has(id) ? [id] : [];
      }),
    );
    if (numbers.some((number) => !order[number - 1])) return false;
    const covered = new Set(
      numbers.flatMap((number) =>
        created.has(order[number - 1]) ? [] : [namedNow(number)],
      ),
    );
    return (
      covered.size === meant.size && [...covered].every((id) => meant.has(id))
    );
  };
  const otherSlides = (text: string) =>
    `${text} no longer covers the slides it covered before the change`;

  const slides = order.map((id) => context.presentation.slides.getItem(id));
  const lists = await readShapes(
    context,
    slides.map((slide) => slide.shapes),
    true,
    false,
  );
  const shapes = order.flatMap((slideId, i) =>
    created.has(slideId)
      ? []
      : (lists[i] ?? [])
          .filter((shape) => TEXT_TYPES.has(shape.shapeType))
          .map((shape) => ({ slideId, shape })),
  );
  const texts = await readEach(context, shapes, ({ shape }) => {
    const range = shape.proxy.getTextFrameOrNullObject().textRange.load("text");
    return () => range.text;
  });
  const titleOf = new Map<string, string>();
  order.forEach((slideId, i) => {
    const title = placeholdersOf(lists[i] ?? []).find(
      (shape) => !!shape.type && TITLE_PLACEHOLDER_TYPES.has(shape.type),
    );
    const at = title ? shapes.findIndex((item) => item.shape === title) : -1;
    const text = at >= 0 ? texts[at] : undefined;
    if (typeof text === "string" && heading(text))
      titleOf.set(slideId, heading(text));
  });
  for (const [slideId, title] of titles)
    if (title && (deleted.has(slideId) || replaced.has(slideId)))
      titleOf.set(slideId, heading(title));

  const out: PowerPointDependent[] = [];
  const add = (dependent: PowerPointDependent) => {
    if (out.length < MAX_DEPENDENTS) out.push(dependent);
  };
  shapes.forEach(({ slideId, shape }, i) => {
    const raw = texts[i];
    if (failed(raw) || typeof raw !== "string" || !raw) return;
    // A footer or slide number reads "Slide 3" of its own slide, not of another.
    if (
      shape.type &&
      (TITLE_PLACEHOLDER_TYPES.has(shape.type) || FOOTER_KINDS[shape.type])
    )
      return;
    const label = shapeLabel({
      name: shape.name,
      type: shape.shapeType,
      placeholderType: shape.type,
      raw,
    });
    const base = {
      slide: order.indexOf(slideId) + 1,
      shape: shapeLabelModelText(label),
      label,
      shapeId: shape.id,
    };
    const lines = paragraphsOf(raw);
    const named = lines.flatMap((line, paragraph) => {
      const own = heading(line);
      if (!own) return [];
      // A line that is a title exactly names that slide, not one whose title it starts.
      const others = [...titleOf].filter(([id]) => id !== slideId);
      const target =
        others.find(([, title]) => own === title) ??
        others.find(([, title]) => sameHeading(own, title));
      return target ? [{ paragraph, slide: target[0], line }] : [];
    });
    const distinct = new Set(named.map((item) => item.slide));
    if (
      distinct.size >= 2 &&
      named.some((item) => moved.has(item.slide) || deleted.has(item.slide))
    ) {
      for (const item of named.filter((entry) => deleted.has(entry.slide)))
        add({
          ...base,
          kind: "agenda",
          text: capText(item.line, MAX_TEXT),
          why: `lists slide ${was(item.slide) + 1}, which was deleted`,
        });
      const stay = named.filter((item) => !deleted.has(item.slide));
      if (
        increasing(stay.map((item) => was(item.slide))) &&
        !increasing(stay.map((item) => now(item.slide)))
      ) {
        const places = stay.map((item) => item.paragraph);
        const sorted = [...stay].sort((a, b) => now(a.slide) - now(b.slide));
        const reordered = lines.map((_, index) => index);
        places.forEach((place, k) => (reordered[place] = sorted[k].paragraph));
        // Moving whole paragraphs fixes a plain list only: typed numbers would move along, and
        // sub-points between the lines would stay under other headings.
        const first = Math.min(...places);
        const last = Math.max(...places);
        const plain =
          !stay.some((item) => TYPED_NUMBER.test(item.line)) &&
          lines.every(
            (line, index) =>
              index < first ||
              index > last ||
              places.includes(index) ||
              !line.trim(),
          );
        add({
          ...base,
          kind: "agenda",
          text: capText(stay.map((item) => item.line).join(" | "), MAX_TEXT),
          why: "lists the slides in an order that no longer matches the presentation",
          ...(plain ? { order: reordered } : {}),
        });
      }
    }
    const listReference = (text: string, why: string | null | undefined) => {
      if (why)
        add({ ...base, kind: "reference", text: capText(text, MAX_TEXT), why });
    };
    const asChecked = written.get(shapeKey(slideId, shape.id));
    if (
      asChecked !== undefined &&
      normalizePowerPointText(asChecked.raw) !== normalizePowerPointText(raw)
    ) {
      // The change wrote this text in the new order.
      const { reads, left } = continuedReferences(asChecked, raw, before);
      for (const { reference, was } of reads) {
        const { text, numbers } = reference;
        listReference(
          text,
          was === null
            ? numbers.map((number) => newNumber(number, left)).find(Boolean)
            : was.length === 1 && numbers.length === 1
              ? wrongNumber(
                  numbers[0],
                  { number: was[0], slideId: before[was[0] - 1] },
                  namedNow(numbers[0]),
                )
              : sameSlides(was, numbers)
                ? null
                : otherSlides(text),
        );
      }
      return;
    }
    for (const match of normalizePowerPointText(raw).matchAll(REFERENCE)) {
      const numbers = numbersOf(match).filter((number) => before[number - 1]);
      const stale = numbers
        .map((number) => staleNumber(number, before[number - 1]))
        .find(Boolean);
      listReference(
        match[0],
        numbers.length > 1 && sameSlides(numbers, numbers)
          ? null
          : (stale ?? (numbers.length > 1 ? otherSlides(match[0]) : null)),
      );
    }
  });
  return out;
}
