import { footerDecision } from "./powerpointFooterRule";
import { FOOTER_KINDS } from "./powerpointLayoutFrame";
import { placeholdersOf, readShapes } from "./powerpointLayouts";
import { runPowerPoint } from "./powerpointRun";
import {
  failed,
  normalizePowerPointText,
  readEach,
} from "./powerpointShapeRead";

import type { FooterDecision, SlideFooter } from "./powerpointFooterRule";

/** Placeholder types a created slide leaves off where nothing fills them. */
export const LEFT_OFF_WHEN_EMPTY = new Set([
  "Body",
  "VerticalBody",
  "Subtitle",
]);

/** Slides per master whose footers are read, from the start of the deck. */
const MAX_FOOTER_SLIDES = 200;

export interface MasterFooters {
  decision: FooterDecision;
  /** The footer, date and slide-number types (Office.js wording) the master's slides carry with text. */
  carried: string[];
}

export interface DeckFooters {
  /** By master id. */
  masters: Map<string, MasterFooters>;
  /** By slide id, for the slides new ones follow: its master and footer, null where it carries none. */
  anchors: Map<string, { masterId: string; footer: string | null }>;
}

export const noDeckFooters = (): DeckFooters => ({
  masters: new Map(),
  anchors: new Map(),
});

/**
 * Each master's footer decision from its live slides on layouts with a footer placeholder, the
 * footer kinds they carry, and the footers of the slides new ones follow.
 */
export async function readDeckFooters(
  masterIds: ReadonlySet<string>,
  anchorIds: ReadonlySet<string>,
  timeoutMs?: number,
): Promise<DeckFooters> {
  if (masterIds.size === 0) return noDeckFooters();
  return runPowerPoint(async (context) => {
    const slides = context.presentation.slides.load(
      "items/id,items/slideMaster/id,items/layout/id",
    );
    await context.sync();
    const counted = new Map<string, number>();
    const evidence = slides.items.filter((slide) => {
      const master = slide.slideMaster.id;
      const seen = counted.get(master) ?? 0;
      if (!masterIds.has(master) || seen >= MAX_FOOTER_SLIDES) return false;
      counted.set(master, seen + 1);
      return true;
    });
    const read = [
      ...new Set([
        ...evidence,
        ...slides.items.filter((slide) => anchorIds.has(slide.id)),
      ]),
    ];
    const layouts = [
      ...new Map(
        evidence.map((slide) => [
          slide.layout.id,
          { id: slide.layout.id, masterId: slide.slideMaster.id },
        ]),
      ).values(),
    ];
    const lists = await readShapes(
      context,
      [
        ...read.map((slide) => slide.shapes),
        ...layouts.map(
          (layout) =>
            context.presentation.slideMasters
              .getItem(layout.masterId)
              .layouts.getItem(layout.id).shapes,
        ),
      ],
      true,
      false,
    );
    const withFooter = new Set(
      layouts.flatMap((layout, i) => {
        const list = lists[read.length + i];
        return list &&
          placeholdersOf(list).some((shape) => shape.type === "Footer")
          ? [layout.id]
          : [];
      }),
    );
    const shapes = read.flatMap((slide, i) => {
      const list = lists[i];
      return list
        ? placeholdersOf(list)
            .filter((shape) => shape.type && FOOTER_KINDS[shape.type])
            .map((shape) => ({ slide, shape }))
        : [];
    });
    const texts = await readEach(context, shapes, ({ shape }) => {
      const range = shape.proxy
        .getTextFrameOrNullObject()
        .textRange.load("text");
      return () => range.text;
    });
    /** By slide id and type; null where PowerPoint refused a text. */
    const kinds = new Map<string, Map<string, string | null>>();
    shapes.forEach(({ slide, shape }, i) => {
      const own = kinds.get(slide.id) ?? new Map<string, string | null>();
      const text = texts[i];
      if (!own.has(shape.type!))
        own.set(
          shape.type!,
          failed(text) ? null : normalizePowerPointText(text).trim(),
        );
      kinds.set(slide.id, own);
    });

    const footers = noDeckFooters();
    for (const id of masterIds) {
      const own = evidence.filter((slide) => slide.slideMaster.id === id);
      const told = own.flatMap((slide): SlideFooter[] => {
        if (!withFooter.has(slide.layout.id)) return [];
        const kind = kinds.get(slide.id);
        if (kind?.get("Footer") === null) return [];
        return [{ text: kind?.get("Footer") ?? null }];
      });
      const carried = Object.keys(FOOTER_KINDS).filter((type) =>
        own.some((slide) => !!kinds.get(slide.id)?.get(type)),
      );
      footers.masters.set(id, { decision: footerDecision(told), carried });
    }
    for (const slide of read)
      if (anchorIds.has(slide.id))
        footers.anchors.set(slide.id, {
          masterId: slide.slideMaster.id,
          footer: kinds.get(slide.id)?.get("Footer") || null,
        });
    return footers;
  }, timeoutMs);
}

/**
 * A created slide's footer: the master's decided text, left off where its slides carry none, else
 * the footer of the slide it follows; null keeps PowerPoint's. A decision on a footer with a field
 * keeps PowerPoint's, as plain text would replace the field.
 */
export function footerPlan(
  footers: DeckFooters,
  masterId: string,
  anchorSlideId: string | null,
): { write: string } | { leaveOff: true } | null {
  const master = footers.masters.get(masterId);
  if (!master) return null;
  const { decision } = master;
  if (decision.kind === "text") return { write: decision.text };
  if (decision.kind === "none") return { leaveOff: true };
  if (decision.field) return null;
  const anchor = anchorSlideId ? footers.anchors.get(anchorSlideId) : undefined;
  return anchor?.masterId === masterId && anchor.footer
    ? { write: anchor.footer }
    : null;
}
