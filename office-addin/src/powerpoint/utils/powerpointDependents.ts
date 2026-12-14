import { FOOTER_KINDS } from "./powerpointLayoutFrame";
import { placeholdersOf, readShapes } from "./powerpointLayouts";
import { TITLE_PLACEHOLDER_TYPES } from "./powerpointPackage";
import { shapeKey } from "./powerpointShapeChanges";
import {
  capText,
  failed,
  normalizePowerPointText,
  powerpointParagraphSpans,
  readEach,
  TEXT_TYPES,
} from "./powerpointShapeRead";

/**
 * A place in the deck that a slide move or delete may have left wrong: an agenda line, or a
 * "see slide N" reference that no longer names the slide it named before the change.
 */
export interface PowerPointDependent {
  slide: number;
  shape: string;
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
 * case-insensitively before the number. After the plural, a list or range of numbers.
 */
const NUMBERS = String.raw`\d{1,3}(?:\s*(?:[-–—]|,(?:\s*(?:and|und|or|oder))?|&|and|und|or|oder|to|bis)\s*\d{1,3})*`;
const REFERENCE = new RegExp(
  String.raw`\b(?:(?:slides|folien)\s+(${NUMBERS})|(?:slide|folie)\s+(\d{1,3}))\b`,
  "gi",
);
const numbersOf = (match: RegExpMatchArray) =>
  (match[1] ?? match[2] ?? "").match(/\d{1,3}/g)?.map(Number) ?? [];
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
  /** Paragraphs the change empties, which may be gone after the write. */
  emptied?: readonly number[];
}

/** Each paragraph's partner as checked, in order, by its text with the numbers left out. */
function alignByText(was: readonly string[], is: readonly string[]) {
  const keys = was.map(unnumbered);
  let from = 0;
  return is.map((paragraph) => {
    const at = keys.indexOf(unnumbered(paragraph), from);
    if (at < 0) return undefined;
    from = at + 1;
    return at;
  });
}

/**
 * The references in text the change wrote, each number with the number as checked it continues
 * where that is clear, and the slides that references as checked named and nothing continues.
 * A paragraph continues the one at its place as checked (or where reorder_paragraphs or an
 * emptied paragraph puts it), else the next with the same text but for its numbers. In it, a
 * reference continues the one with the same words around it, else the only one left on either
 * side.
 */
export function continuedReferences(
  written: WrittenText,
  raw: string,
  before: readonly string[],
) {
  const was = paragraphsOf(written.raw);
  const is = paragraphsOf(raw);
  const kept = was.flatMap((_, j) => (written.emptied?.includes(j) ? [] : [j]));
  const source: (number | undefined)[] =
    is.length === was.length
      ? is.map((_, i) =>
          written.order?.length === is.length ? written.order[i] : i,
        )
      : is.length === kept.length
        ? kept
        : alignByText(was, is);
  const wasReferences = was.map(referencesIn);
  const used = wasReferences.map((references) => references.map(() => false));
  const reads = is.flatMap((paragraph, i) => {
    const references = referencesIn(paragraph);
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
      if (open.length === 1 && free.length === 1) take(open[0], free[0]);
    }
    return references.map((reference, k) => {
      const other = partner[k] === undefined ? null : theirs[partner[k]];
      return {
        reference,
        named: reference.numbers.map((_, n): Named | null => {
          const number = other?.numbers[n];
          return number === undefined
            ? null
            : { number, slideId: before[number - 1] };
        }),
      };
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
  /**
   * A number the change wrote that continues none as checked: new where no reference as checked
   * is left over, or where it names a slide the change made; else it cannot be told right.
   */
  const newNumber = (
    number: number,
    at: string | undefined,
    left: ReadonlySet<string>,
  ) => {
    if (!at)
      return `names slide ${number}, which the presentation does not have`;
    if (created.has(at) || left.size === 0) return null;
    const was = before[number - 1];
    return was && left.has(was)
      ? staleNumber(number, was)
      : `names slide ${number} in text the change reworded, so the slide it should name is not known`;
  };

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
    const base = {
      slide: order.indexOf(slideId) + 1,
      shape: shape.name,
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
      for (const {
        reference: { text, numbers },
        named,
      } of reads)
        listReference(
          text,
          numbers
            .map((number, n) => {
              const at = order[number - 1];
              const id = at && (replacedBy.get(at) ?? at);
              return named[n]
                ? wrongNumber(number, named[n], id)
                : newNumber(number, at, left);
            })
            .find(Boolean),
        );
      return;
    }
    for (const match of normalizePowerPointText(raw).matchAll(REFERENCE))
      listReference(
        match[0],
        numbersOf(match)
          .map((number) => {
            const target = before[number - 1];
            return target ? staleNumber(number, target) : null;
          })
          .find(Boolean),
      );
  });
  return out;
}
