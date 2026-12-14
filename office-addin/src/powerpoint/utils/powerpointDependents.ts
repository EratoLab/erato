import { FOOTER_KINDS } from "./powerpointLayoutFrame";
import { placeholdersOf, readShapes } from "./powerpointLayouts";
import { TITLE_PLACEHOLDER_TYPES } from "./powerpointPackage";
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
 * A place in the deck that a slide move or delete may have made wrong: an agenda line or a
 * "see slide N" reference. The model fixes it with a later change or names it to the user.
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
 * case-insensitively before the number.
 */
const SLIDE_WORDS = ["slides", "slide", "folien", "folie"];
const REFERENCE = new RegExp(
  `\\b(?:${SLIDE_WORDS.join("|")})\\s+(\\d{1,3})\\b`,
  "gi",
);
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

/**
 * After a change that moved, deleted or put slides before others, the agenda lines and slide
 * references that no longer match: agendas whose lines named a slide that moved out of their
 * order or was deleted, and "slide N" references whose slide went elsewhere or is gone. Reads the
 * deck's text once; nothing is written.
 */
export async function findDependents(
  context: PowerPoint.RequestContext,
  {
    before,
    order,
    titles,
    created,
    replaced = new Map(),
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
    const lines = powerpointParagraphSpans(raw).map(({ start, length }) =>
      normalizePowerPointText(raw.slice(start, start + length)),
    );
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
    for (const match of normalizePowerPointText(raw).matchAll(REFERENCE)) {
      const number = Number(match[1]);
      const target = before[number - 1];
      if (!target) continue;
      const why = deleted.has(target)
        ? `names slide ${number}, which was deleted`
        : now(target) + 1 !== number
          ? `names slide ${number}, which is now slide ${now(target) + 1}`
          : null;
      if (why)
        add({
          ...base,
          kind: "reference",
          text: capText(match[0], MAX_TEXT),
          why,
        });
    }
  });
  return out;
}
