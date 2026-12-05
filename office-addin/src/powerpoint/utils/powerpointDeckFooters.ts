import { deckFooter, footerDecision, footerKey } from "./powerpointFooterRule";
import { FOOTER_KINDS } from "./powerpointLayoutFrame";
import { placeholdersOf, readShapes } from "./powerpointLayouts";
import { runPowerPoint } from "./powerpointRun";
import {
  failed,
  normalizePowerPointText,
  readEach,
} from "./powerpointShapeRead";

import type {
  DeckFooter,
  FooterDecision,
  SlideFooter,
} from "./powerpointFooterRule";
import type { MasterFooter } from "./powerpointTemplateFile";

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
  /** The deck's footer by the footer source rule; absent where the file was not read. */
  footer?: DeckFooter;
  /** The footer, date and slide-number types (Office.js wording) the master's slides carry with text. */
  carried: string[];
}

export interface DeckFooters {
  /** By master id. */
  masters: Map<string, MasterFooters>;
  /**
   * By slide id, for the slides new ones follow: its master and footer, null where it carries none,
   * is hidden, or shows a sample text.
   */
  anchors: Map<string, { masterId: string; footer: string | null }>;
}

/** What only the presentation file tells: Office.js does not say which slides are hidden. */
export interface DeckFooterFacts {
  /** Hidden slides by sldId, the number before "#" in an Office.js slide id. */
  hidden: ReadonlySet<string>;
  /** By Office.js master id. */
  masters: ReadonlyMap<
    string,
    Pick<MasterFooter, "samples" | "title" | "contentFooter">
  >;
}

const sldIdOf = (slideId: string) => /^(\d+)(?:#|$)/.exec(slideId)?.[1] ?? "";

export const noDeckFooters = (): DeckFooters => ({
  masters: new Map(),
  anchors: new Map(),
});

/**
 * Each master's footer decision from its live visible slides on layouts with a footer placeholder,
 * the footer kinds they carry, and the footers of the slides new ones follow. Without `facts` no
 * slide tells, as hidden ones cannot be told apart.
 */
export async function readDeckFooters(
  masterIds: ReadonlySet<string>,
  anchorIds: ReadonlySet<string>,
  facts: DeckFooterFacts | null,
  timeoutMs?: number,
): Promise<DeckFooters> {
  if (masterIds.size === 0) return noDeckFooters();
  return runPowerPoint(async (context) => {
    const slides = context.presentation.slides.load(
      "items/id,items/slideMaster/id,items/layout/id",
    );
    await context.sync();
    const hidden = (slide: PowerPoint.Slide) =>
      !facts || facts.hidden.has(sldIdOf(slide.id));
    const counted = new Map<string, number>();
    const evidence = slides.items.filter((slide) => {
      const master = slide.slideMaster.id;
      const seen = counted.get(master) ?? 0;
      if (!masterIds.has(master) || seen >= MAX_FOOTER_SLIDES || hidden(slide))
        return false;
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
      const file = facts?.masters.get(id);
      const decision = footerDecision(told, file?.samples);
      footers.masters.set(id, {
        decision,
        ...(file
          ? { footer: deckFooter(decision, file.title, file.contentFooter) }
          : {}),
        carried,
      });
    }
    for (const slide of read) {
      if (!anchorIds.has(slide.id)) continue;
      const footer = kinds.get(slide.id)?.get("Footer");
      const sample = facts?.masters
        .get(slide.slideMaster.id)
        ?.samples.some(
          (text) => footer && footerKey(text) === footerKey(footer),
        );
      footers.anchors.set(slide.id, {
        masterId: slide.slideMaster.id,
        footer: !hidden(slide) && !sample ? footer || null : null,
      });
    }
    return footers;
  }, timeoutMs);
}

export type FooterPlan =
  | { write: string; titleSlide?: true }
  | { leaveOff: true }
  | null;

/**
 * A created slide's footer by the footer source rule: the text the master's visible slides carry.
 * An inserted slide (`carried` its own footer text) keeps a footer it carries and otherwise stays
 * as it is. An added slide where the slides do not tell takes the footer of the slide it follows,
 * else the title slide's line, else is left off. A footer with a field, or a deck whose file was
 * not read, keeps PowerPoint's (null).
 */
export function footerPlan(
  footers: DeckFooters,
  masterId: string,
  anchorSlideId: string | null,
  carried?: string | null,
): FooterPlan {
  const master = footers.masters.get(masterId);
  if (!master?.footer || master.footer.field || carried?.trim()) return null;
  const { decision, footer } = master;
  if (footer.source === "slides" && footer.text) return { write: footer.text };
  if (carried !== undefined) return null;
  const anchor =
    decision.kind === "keep" && anchorSlideId
      ? footers.anchors.get(anchorSlideId)
      : undefined;
  if (anchor?.masterId === masterId && anchor.footer)
    return { write: anchor.footer };
  return footer.text
    ? { write: footer.text, titleSlide: true }
    : { leaveOff: true };
}
