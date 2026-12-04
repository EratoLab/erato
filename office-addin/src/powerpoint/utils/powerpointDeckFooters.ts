import { FOOTER_KINDS } from "./powerpointLayoutFrame";
import { placeholdersOf, readShapes } from "./powerpointLayouts";
import { runPowerPoint } from "./powerpointRun";
import {
  failed,
  normalizePowerPointText,
  readEach,
} from "./powerpointShapeRead";
import { declaredFooter } from "./powerpointTemplateFile";

/** Placeholder types a created slide leaves off where nothing fills them. */
export const LEFT_OFF_WHEN_EMPTY = new Set([
  "Body",
  "VerticalBody",
  "Subtitle",
]);

/** Slides per master whose footers are read, from the start of the deck. */
const MAX_FOOTER_SLIDES = 200;

export interface DeckFooters {
  /** The footer most of the master's slides carry; null where none carries one. */
  declared: string | null;
  /** The footer, date and slide-number types (Office.js wording) the master's slides carry. */
  carried: string[];
}

/** Each master's declared footer and the footer kinds its slides carry, from the live slides. */
export async function readDeckFooters(
  masterIds: ReadonlySet<string>,
): Promise<Map<string, DeckFooters>> {
  if (masterIds.size === 0) return new Map();
  return runPowerPoint(async (context) => {
    const slides = context.presentation.slides.load(
      "items/id,items/slideMaster/id",
    );
    await context.sync();
    const counted = new Map<string, number>();
    const chosen = slides.items.filter((slide) => {
      const master = slide.slideMaster.id;
      const seen = counted.get(master) ?? 0;
      if (!masterIds.has(master) || seen >= MAX_FOOTER_SLIDES) return false;
      counted.set(master, seen + 1);
      return true;
    });
    const lists = await readShapes(
      context,
      chosen.map((slide) => slide.shapes),
      true,
      false,
    );
    const shapes = lists.flatMap((list, i) =>
      list
        ? placeholdersOf(list)
            .filter((shape) => shape.type && FOOTER_KINDS[shape.type])
            .map((shape) => ({ master: chosen[i].slideMaster.id, shape }))
        : [],
    );
    const texts = await readEach(context, shapes, ({ shape }) => {
      const range = shape.proxy
        .getTextFrameOrNullObject()
        .textRange.load("text");
      return () => range.text;
    });
    const footers = new Map<string, DeckFooters>();
    const footerTexts = new Map<string, string[]>();
    for (const id of masterIds) {
      footers.set(id, { declared: null, carried: [] });
      footerTexts.set(id, []);
    }
    shapes.forEach(({ master, shape }, i) => {
      const entry = footers.get(master)!;
      if (!entry.carried.includes(shape.type!)) entry.carried.push(shape.type!);
      const text = texts[i];
      if (shape.type === "Footer" && !failed(text))
        footerTexts.get(master)!.push(normalizePowerPointText(text));
    });
    for (const [id, entry] of footers)
      entry.declared = declaredFooter(footerTexts.get(id)!);
    return footers;
  });
}
